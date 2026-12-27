// Runs LNReader's plugins (JavaScript light novel sources). It is a process of its own (server/novels.mjs starts it),
// bundled into dist/novelhost.mjs by the build, with Node's permission model on: a plugin reaches the internet, but no
// files, no other programs and none of the server's secrets.
//
// Messages in: { id, op, plugin, args }, out: { id, result } or { id, error }, and { plugin, store } when a plugin
// changed what it keeps.
import { gcm } from '@noble/ciphers/aes.js';
import { bytesToUtf8, utf8ToBytes } from '@noble/ciphers/utils.js';
import { load } from 'cheerio';
import dayjs from 'dayjs';
import { Parser } from 'htmlparser2';
import protobuf from 'protobufjs';
import { decode, encode } from 'urlencode';
import * as pluginError from './novelerrors.mjs';

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';
const SOLVER = process.env.FLARESOLVERR_URL;
const FETCH_TIMEOUT = 30_000;

// ---------- cookies: a browser's, so a site that sets one on its first page answers the second ----------
const jar = new Map(); // domain -> Map(name -> value)
/** the browser a site's check was passed with: its cookie works only with that one */
const agents = new Map(); // host -> user agent
function keepCookie(domain, name, value) {
  const d = domain.replace(/^\./, '').toLowerCase();
  if (!jar.has(d)) jar.set(d, new Map());
  jar.get(d).set(name, value);
}
function cookiesFor(host) {
  const out = new Map();
  for (const [d, list] of jar) if (host === d || host.endsWith(`.${d}`)) for (const [k, v] of list) out.set(k, v);
  return [...out].map(([k, v]) => `${k}=${v}`).join('; ');
}

async function request(url, init) {
  const host = new URL(url).hostname;
  const headers = new Headers({ Accept: '*/*', 'Accept-Language': 'en-US,en;q=0.9', 'User-Agent': USER_AGENT });
  for (const [k, v] of new Headers(init.headers ?? {})) headers.set(k, v);
  if (agents.has(host)) headers.set('User-Agent', agents.get(host));
  const cookie = [headers.get('cookie'), cookiesFor(host)].filter(Boolean).join('; ');
  if (cookie) headers.set('cookie', cookie);
  const res = await fetch(url, { ...init, headers, signal: init.signal ?? AbortSignal.timeout(FETCH_TIMEOUT) });
  for (const c of res.headers.getSetCookie()) {
    const [pair, ...attrs] = c.split(';');
    const i = pair.indexOf('=');
    const own = new URL(res.url || url).hostname;
    const asked = attrs.map((a) => a.trim().match(/^domain=\.?(.+)$/i)?.[1]?.toLowerCase()).find(Boolean);
    // a site sets cookies for itself and its parent, not for others
    if (i > 0) keepCookie(asked && asked.includes('.') && `.${own}`.endsWith(`.${asked}`) ? asked : own, pair.slice(0, i).trim(), pair.slice(i + 1).trim());
  }
  return res;
}

/** Whether Cloudflare answered with its browser check instead of the page. */
async function challenged(res) {
  if (![403, 429, 503].includes(res.status)) return false;
  if (res.headers.get('cf-mitigated') === 'challenge') return true;
  return pluginError.isChallengeHtml(await res.clone().text());
}

const solving = new Map(); // host -> the check being passed
function solve(url) {
  const host = new URL(url).hostname;
  if (!solving.has(host)) {
    const job = fetch(SOLVER, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cmd: 'request.get', url, maxTimeout: 60_000 }),
      signal: AbortSignal.timeout(70_000),
    })
      .then((r) => r.json())
      .then((r) => {
        if (r.status !== 'ok') throw new Error(r.message);
        for (const c of r.solution.cookies ?? []) keepCookie(c.domain ?? host, c.name, c.value);
        if (r.solution.userAgent) agents.set(host, r.solution.userAgent);
      })
      .finally(() => solving.delete(host));
    solving.set(host, job);
  }
  return solving.get(host);
}

async function fetchApi(url, init = {}) {
  const res = await request(url, init);
  if (!SOLVER || !(await challenged(res))) return res;
  try {
    await solve(url);
  } catch {
    return res;
  }
  return request(url, init);
}

async function fetchText(url, init, encoding) {
  try {
    const res = await fetchApi(url, init);
    return res.ok ? new TextDecoder(encoding).decode(await res.arrayBuffer()) : '';
  } catch {
    return '';
  }
}

/** One gRPC-web call: a 5 byte head (0 and the length) before the message, both ways. */
async function fetchProto(proto, url, init) {
  const { root } = protobuf.parse(proto.proto);
  const type = root.lookupType(proto.requestType);
  if (type.verify(proto.requestData)) throw new Error('Invalid Proto');
  const message = type.encode(proto.requestData).finish();
  const body = Buffer.alloc(5 + message.length);
  body.writeUInt32BE(message.length, 1);
  body.set(message, 5);
  const res = Buffer.from(await (await fetchApi(url, { method: 'POST', ...init, body })).arrayBuffer());
  if (res.length < 5) throw new Error(pluginError.PluginError.InvalidResponse);
  return root.lookupType(proto.responseType).decode(res.subarray(5, 5 + res.readUInt32BE(1)));
}

// ---------- what plugins can import (as LNReader's pluginManager.ts) ----------
const NovelStatus = {
  Unknown: 'Unknown',
  Ongoing: 'Ongoing',
  Completed: 'Completed',
  Licensed: 'Licensed',
  PublishingFinished: 'Publishing Finished',
  Cancelled: 'Cancelled',
  OnHiatus: 'On Hiatus',
  STUB: 'STUB',
  Inactive: 'Inactive',
};
const FilterTypes = { TextInput: 'Text', Picker: 'Picker', CheckboxGroup: 'Checkbox', Switch: 'Switch', ExcludableCheckboxGroup: 'XCheckbox', MultiText: 'MultiText' };
const isUrlAbsolute = (url) => /^(?:[a-z][a-z\d+.-]*:)?\/\//i.test(url ?? '');

const packages = {
  htmlparser2: { Parser },
  cheerio: { load },
  dayjs,
  urlencode: { encode, decode },
  '@libs/novelStatus': { NovelStatus },
  '@libs/pluginError': pluginError,
  '@libs/fetch': {
    fetchApi,
    fetchText,
    fetchProto,
    fetchViaWebview: () => Promise.reject(new Error('This source needs a browser window, which the server does not have')),
  },
  '@libs/isAbsoluteUrl': { isUrlAbsolute },
  '@libs/filterInputs': { FilterTypes },
  '@libs/defaultCover': { defaultCover: '' },
  '@libs/aes': { gcm },
  '@libs/utils': { utf8ToBytes, bytesToUtf8 },
};

const plugins = new Map(); // id -> { plugin, store, code }

function storageOf(id, store) {
  const changed = () => process.send({ plugin: id, store });
  return {
    storage: {
      set(key, value, expires) {
        store[key] = { created: new Date(), value, expires: expires instanceof Date ? expires.getTime() : expires };
        changed();
      },
      get(key, raw) {
        const item = Object.hasOwn(store, key) ? store[key] : undefined;
        if (item?.expires && Date.now() > item.expires) return void this.delete(key);
        return raw ? item : item?.value;
      },
      delete(key) {
        delete store[key];
        changed();
      },
      clearAll() {
        for (const k of Object.keys(store)) delete store[k];
        changed();
      },
      getAllKeys: () => Object.keys(store),
    },
    // what a site keeps in a browser: there is none here
    localStorage: { get: () => undefined },
    sessionStorage: { get: () => undefined },
  };
}

function start(id, code, store) {
  const kept = storageOf(id, store);
  const module = { exports: {} };
  const plugin = Function('require', 'module', `const exports = module.exports;\n${code};\nreturn module.exports.default`)(
    (name) => (name === '@libs/storage' ? kept : packages[name]),
    module,
  );
  if (!plugin || plugin.id !== id || typeof plugin.parseNovel !== 'function' || typeof plugin.parseChapter !== 'function') throw new Error("This file isn't the LNReader plugin it says it is");
  plugins.set(id, { plugin, store, code });
  return plugin;
}

// ---------- filters and settings, as the website's sheet and settings screen want them ----------
const optionsOf = (f) => f.options ?? [];
function describeFilters(filters) {
  return Object.values(filters ?? {}).map((f) => {
    const name = f.label ?? '';
    switch (f.type) {
      case FilterTypes.Picker:
        return { type: 'select', name, values: optionsOf(f).map((o) => o.label), state: Math.max(0, optionsOf(f).findIndex((o) => o.value === f.value)) };
      case FilterTypes.Switch:
        return { type: 'checkbox', name, state: !!f.value };
      case FilterTypes.CheckboxGroup:
        return { type: 'group', name, filters: optionsOf(f).map((o) => ({ type: 'checkbox', name: o.label, state: (f.value ?? []).includes(o.value) })) };
      case FilterTypes.ExcludableCheckboxGroup:
        return {
          type: 'group',
          name,
          filters: optionsOf(f).map((o) => ({ type: 'tristate', name: o.label, state: f.value?.include?.includes(o.value) ? 1 : f.value?.exclude?.includes(o.value) ? 2 : 0 })),
        };
      case FilterTypes.MultiText:
        return { type: 'text', name: `${name} (separate with commas)`, state: (f.value ?? []).join(', ') };
      default:
        return { type: 'text', name, state: String(f.value ?? '') };
    }
  });
}
/** The plugin's filters with the changes from the sheet ([{ position, value, group }], see src/sources/runner.ts). */
function filterValues(filters, changes = []) {
  const out = {};
  Object.entries(filters ?? {}).forEach(([key, f], i) => {
    const c = changes.find((x) => x.position === i);
    let value = f.value;
    if (c) {
      const picked = (n) => (c.group ?? []).filter((g) => (n === true ? g.value === true : g.value === n)).map((g) => optionsOf(f)[g.position]?.value).filter((v) => v !== undefined);
      if (f.type === FilterTypes.Picker) value = optionsOf(f)[c.value]?.value ?? value;
      else if (f.type === FilterTypes.Switch) value = !!c.value;
      else if (f.type === FilterTypes.CheckboxGroup) value = picked(true);
      else if (f.type === FilterTypes.ExcludableCheckboxGroup) value = { include: picked(1), exclude: picked(2) };
      else if (f.type === FilterTypes.MultiText) value = String(c.value ?? '').split(',').map((s) => s.trim()).filter(Boolean);
      else value = String(c.value ?? '');
    }
    out[key] = { type: f.type, value };
  });
  return out;
}
const SETTING_TYPES = { Switch: 'switch', Select: 'list', CheckboxGroup: 'multiselect' };
function describeSettings({ plugin, store }) {
  return Object.entries(plugin.pluginSettings ?? {}).map(([key, s]) => ({
    type: SETTING_TYPES[s.type] ?? 'text',
    key,
    title: s.label,
    summary: null,
    visible: true,
    enabled: true,
    value: store[key]?.value ?? s.value,
    default: s.value,
    entries: s.options?.map((o) => o.label),
    entryValues: s.options?.map((o) => o.value),
  }));
}

// ---------- the site's data, as the extension runner sends it ----------
const STATUS = { Ongoing: 1, Completed: 2, Licensed: 3, 'Publishing Finished': 4, Cancelled: 5, 'On Hiatus': 6 };
const novelOf = (n) => ({ url: n.path, title: n.name ?? '', thumbnailUrl: n.cover || null });
const page = (list) => ({ mangas: (list ?? []).filter((n) => n?.path).map(novelOf), hasNextPage: !!list?.length });
const text = (v) => (v == null || v === '' ? null : String(v));
function dateOf(v) {
  const t = v ? Date.parse(v) : 0;
  return Number.isFinite(t) && t > 0 && t <= Date.now() + 864e5 ? t : 0;
}
const webUrl = (plugin, path, isNovel) => {
  try {
    return plugin.resolveUrl?.(path, isNovel) ?? new URL(path, plugin.site).href;
  } catch {
    return null;
  }
};

async function novel({ plugin }, { url, chapters }) {
  const n = await plugin.parseNovel(url);
  const list = [...(n.chapters ?? [])];
  if (chapters && n.totalPages > 1 && plugin.parsePage) {
    const wanted = Array.from({ length: n.totalPages }, (_, i) => String(i + 1)).slice(list.length ? 1 : 0);
    const pages = [];
    const worker = async () => {
      for (let i = pages.length; i < wanted.length; i = pages.length) {
        pages.push(null);
        // one page missing would look like removed chapters: the whole list fails then
        pages[i] = (await plugin.parsePage(url, wanted[i])).chapters ?? [];
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    list.push(...pages.flat());
  }
  const seen = new Set();
  const all = list.filter((c) => c?.path && !seen.has(c.path) && seen.add(c.path));
  return {
    manga: {
      ...novelOf({ ...n, path: url }),
      author: text(n.author),
      artist: text(n.artist),
      description: text(n.summary),
      genre: String(n.genres ?? '').split(',').map((g) => g.trim()).filter(Boolean),
      status: STATUS[n.status] ?? 0,
    },
    // plugins list the first chapter first, extensions the newest
    chapters: chapters
      ? all.map((c, i) => ({
          url: c.path,
          name: c.name || `Chapter ${i + 1}`,
          chapterNumber: Number.isFinite(c.chapterNumber) ? c.chapterNumber : i + 1,
          dateUpload: dateOf(c.releaseTime),
          scanlator: text(Array.isArray(c.scanlator) ? c.scanlator.join(', ') : c.scanlator),
        })).reverse()
      : [],
    webUrl: webUrl(plugin, url, true),
  };
}

const ops = {
  load({ code, store }, id) {
    const p = start(id, code, store ?? {});
    return { id: p.id, name: p.name, site: p.site, version: p.version, configurable: Object.keys(p.pluginSettings ?? {}).length > 0 };
  },
  unload: (_, id) => void plugins.delete(id),
  popular: async (a, _, p) => page(await p.plugin.popularNovels(a.page, { showLatestNovels: !!a.latest, filters: filterValues(p.plugin.filters) })),
  search: async (a, _, p) =>
    page(a.query ? await p.plugin.searchNovels(a.query, a.page) : await p.plugin.popularNovels(a.page, { showLatestNovels: false, filters: filterValues(p.plugin.filters, a.filters) })),
  filters: (_, __, p) => describeFilters(p.plugin.filters),
  novel: (a, _, p) => novel(p, a),
  chapter: async (a, _, p) => ({ html: String((await p.plugin.parseChapter(a.url)) ?? ''), webUrl: webUrl(p.plugin, a.url, false) }),
  settings: (_, __, p) => describeSettings(p),
  setSetting(a, id, p) {
    const s = describeSettings(p)[a.position];
    if (!s) throw new Error('No such setting');
    p.store[s.key] = { created: new Date(), value: a.value };
    process.send({ plugin: id, store: p.store });
    // most plugins read their settings once, when they start
    start(id, p.code, p.store);
    return describeSettings(plugins.get(id));
  },
  /** what a cover or picture of this source is asked with */
  imageHeaders: (_, __, p) => ({ 'User-Agent': USER_AGENT, Referer: p.plugin.site, ...p.plugin.imageRequestInit?.headers }),
};

process.on('message', async ({ id, op, plugin, args }) => {
  try {
    const p = plugins.get(plugin);
    if (!p && op !== 'load' && op !== 'unload' && op !== 'ping') throw new Error('This novel source is not installed');
    const result = op === 'ping' ? true : await ops[op](args ?? {}, plugin, p);
    process.send({ id, result });
  } catch (e) {
    process.send({ id, error: e?.cause?.code ? `${e.message} (${e.cause.code})` : String(e?.message ?? e) });
  }
});
// a plugin's forgotten promise must not stop the others
process.on('unhandledRejection', (e) => console.error('novel plugin:', e?.message ?? e));
process.on('uncaughtException', (e) => console.error('novel plugin:', e?.message ?? e));
process.on('disconnect', () => process.exit(0));
process.send({ ready: true });
