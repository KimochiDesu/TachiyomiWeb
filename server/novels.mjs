// Light novels: LNReader's plugins (https://github.com/lnreader/lnreader-plugins) as sources beside the extensions.
//
// A plugin runs in a process of its own (server/novelhost.mjs). Its source answers the same requests a manga source
// of the extension runner does (server/runner.mjs passes them here), so the library, updates, history, sync and
// downloads treat a novel like any other series. A novel source's id is a negative number: Tachiyomi's are never.
//
// Kept in RUNNER_DATA/novels/<plugin id>/: plugin.json, index.js and store.json (its settings and what it remembers).
import { fork } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { BlockList, isIP } from 'node:net';
import { join, resolve } from 'node:path';

const DATA = join(resolve(process.env.RUNNER_DATA ?? 'data/runner'), 'novels');
const HOST = resolve('dist/novelhost.mjs');
const PREFIX = 'lnreader.';
const TIMEOUT = 90_000;
const MAX_PLUGIN = 4 * 1024 * 1024;
const MAX_IMAGE = 15 * 1024 * 1024;

export const isNovelSource = (id) => String(id).startsWith('-');
export const isNovelPkg = (pkg) => typeof pkg === 'string' && pkg.startsWith(PREFIX);
/** -(the first 63 bits of the id's hash): fits the number the apps and backups keep a source as */
export const novelSourceId = (pluginId) => `-${(createHash('sha256').update(`lnreader/${pluginId}`).digest().readBigUInt64BE() >> 1n) || 1n}`;
/** "2.5.0" -> 2005000, to tell which is newer */
export const versionCode = (v) => String(v ?? '').split('.').slice(0, 3).reduce((n, x, i) => n + (parseInt(x, 10) || 0) * [1e6, 1e3, 1][i], 0);

const folder = (id) => {
  if (!/^[\w-][\w.-]{0,99}$/.test(id)) throw new Error('Not a plugin id');
  return join(DATA, id);
};
function writeFile(file, text) {
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}
const readJson = (file, otherwise) => {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return otherwise;
  }
};

/** plugin id -> what plugin.json says, plus sourceId */
let installed = null;
function plugins() {
  if (installed) return installed;
  installed = new Map();
  for (const id of existsSync(DATA) ? readdirSync(DATA) : []) {
    const info = readJson(join(DATA, id, 'plugin.json'), null);
    if (info?.id === id) installed.set(id, { ...info, sourceId: novelSourceId(id) });
  }
  return installed;
}
const bySource = (sourceId) => [...plugins().values()].find((p) => p.sourceId === String(sourceId));

/** The installed plugins, as the runner lists its extensions. */
export function novelExtensions() {
  return [...plugins().values()].map((p) => ({
    pkg: PREFIX + p.id,
    name: p.name,
    versionName: p.version,
    versionCode: versionCode(p.version),
    libVersion: '',
    lang: p.lang,
    nsfw: false,
    kind: 'novel',
    repoUrl: p.repoUrl ?? null,
    iconUrl: p.iconUrl ?? null,
    sources: [{ id: p.sourceId, name: p.name, lang: p.lang, supportsLatest: true, configurable: !!p.configurable, baseUrl: p.site, pkg: PREFIX + p.id, kind: 'novel' }],
  }));
}

const filtersOf = new Map(); // "id version" -> its filter list, the same until it's updated

/** The installed novel sources, for the app (server/syncyomi.mjs). */
export async function novelSources() {
  return Promise.all(
    [...plugins().values()].map(async (p) => {
      const key = `${p.id} ${p.version}`;
      if (!filtersOf.has(key)) await ask('filters', p.id).then((f) => filtersOf.set(key, f), () => {});
      return { id: p.sourceId, name: p.name, lang: p.lang, baseUrl: p.site, iconUrl: p.iconUrl ?? null, filters: filtersOf.get(key) ?? [] };
    }),
  );
}

// ---------- the process the plugins run in ----------
let child = null;
let starting = null;
let nextId = 1;
const calls = new Map(); // id -> { ok, fail, timer }

function send(op, plugin, args, ms = TIMEOUT) {
  const to = child;
  return new Promise((ok, fail) => {
    const id = nextId++;
    const timer = setTimeout(() => {
      calls.delete(id);
      fail(new Error('The source took too long to answer'));
      // busy with a loop that never ends, rather than waiting for a slow site: start over
      if (op !== 'ping') send('ping', null, null, 5_000).catch(() => to?.kill());
    }, ms);
    timer.unref();
    calls.set(id, { ok, fail, timer });
    to.send({ id, op, plugin, args }, (e) => {
      if (!e || !calls.delete(id)) return;
      clearTimeout(timer);
      fail(e);
    });
  });
}

const saving = new Map(); // plugin id -> timer
function keepStore(id, store) {
  if (!plugins().has(id)) return;
  clearTimeout(saving.get(id));
  saving.set(id, setTimeout(() => plugins().has(id) && writeFile(join(folder(id), 'store.json'), JSON.stringify(store)), 300).unref());
}

const codeOf = (id) => ({ code: readFileSync(join(folder(id), 'index.js'), 'utf8'), store: readJson(join(folder(id), 'store.json'), {}) });

function host() {
  if (child) return starting;
  // without it a plugin could read the server's files
  if (!process.allowedNodeEnvironmentFlags.has('--permission')) return Promise.reject(new Error('Novels need Node.js 22.13 or newer'));
  if (!existsSync(HOST)) return Promise.reject(new Error('Novels need the built website: run npm run build'));
  const me = fork(HOST, [], {
    // Node 25 and newer also close the network unless told
    execArgv: ['--permission', `--allow-fs-read=${HOST}`, ...(process.allowedNodeEnvironmentFlags.has('--allow-net') ? ['--allow-net'] : []), '--max-old-space-size=256', '--disable-warning=ExperimentalWarning', '--disable-warning=SecurityWarning'],
    // none of the server's own settings and secrets
    env: Object.fromEntries(['SYSTEMROOT', 'FLARESOLVERR_URL', 'TZ', 'NODE_EXTRA_CA_CERTS'].flatMap((k) => (process.env[k] ? [[k, process.env[k]]] : []))),
    serialization: 'advanced',
    stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    windowsHide: true,
  });
  child = me;
  starting = new Promise((ok, fail) => {
    me.on('message', (m) => {
      if (m?.ready) {
        // one that doesn't load says so when it's asked for something
        return void Promise.all([...plugins().keys()].map(async (id) => send('load', id, codeOf(id)).catch((e) => console.warn(`novels: ${id}: ${e.message}`)))).then(ok, ok);
      }
      if (m?.store) return keepStore(m.plugin, m.store);
      const c = calls.get(m?.id);
      if (!c) return;
      calls.delete(m.id);
      clearTimeout(c.timer);
      m.error === undefined ? c.ok(m.result) : c.fail(new Error(m.error));
    });
    const gone = () => {
      if (child !== me) return;
      child = null;
      const e = new Error('The novel sources stopped: try again');
      for (const c of calls.values()) (clearTimeout(c.timer), c.fail(e));
      calls.clear();
      fail(e);
    };
    me.on('error', gone);
    me.on('exit', gone);
  });
  starting.catch(() => {});
  // it doesn't keep a finished script or test open
  me.unref();
  me.channel?.unref();
  return starting;
}
process.once('exit', () => child?.kill());

async function ask(op, plugin, args) {
  await host();
  return send(op, plugin, args);
}

// ---------- installing ----------
async function limited(res, max) {
  const chunks = [];
  let size = 0;
  for await (const c of res.body ?? []) {
    size += c.length;
    if (size > max) throw new Error('The file is too big');
    chunks.push(c);
  }
  return Buffer.concat(chunks);
}
const isHttps = (u) => typeof u === 'string' && u.length < 1000 && /^https:\/\/\S+$/.test(u);

/** An admin's Install or Update: { pkg, repoUrl }. What to download is read from the repo's own list. */
async function install({ pkg, repoUrl }) {
  if (!isHttps(repoUrl)) throw new Error('Which repo is it from?');
  const list = await (await fetch(repoUrl, { signal: AbortSignal.timeout(30_000) })).json();
  const item = Array.isArray(list) ? list.find((x) => PREFIX + x.id === pkg) : null;
  if (!item || !isHttps(item.url)) throw new Error('The repo no longer lists it');
  const dir = folder(item.id);
  const res = await fetch(item.url, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`Couldn't download it: HTTP ${res.status}`);
  const code = (await limited(res, MAX_PLUGIN)).toString('utf8');
  // it must load before it takes the place of the one that works
  let loaded;
  try {
    loaded = await ask('load', item.id, { code, store: readJson(join(dir, 'store.json'), {}) });
  } catch (e) {
    if (plugins().has(item.id)) await ask('load', item.id, codeOf(item.id)).catch(() => {});
    throw e;
  }
  mkdirSync(dir, { recursive: true });
  const info = {
    id: item.id,
    name: String(item.name ?? loaded.name),
    site: String(loaded.site ?? item.site ?? ''),
    lang: langCode(item.lang),
    version: String(loaded.version ?? item.version ?? ''),
    iconUrl: isHttps(item.iconUrl) ? item.iconUrl : undefined,
    configurable: loaded.configurable,
    repoUrl,
  };
  writeFile(join(dir, 'index.js'), code);
  writeFile(join(dir, 'plugin.json'), JSON.stringify(info, null, 1));
  plugins().set(item.id, { ...info, sourceId: novelSourceId(item.id) });
  return novelExtensions().find((e) => e.pkg === pkg);
}

async function uninstall({ pkg }) {
  const id = pkg.slice(PREFIX.length);
  if (!plugins().has(id)) throw new Error('It is not installed');
  plugins().delete(id);
  if (child) await ask('unload', id).catch(() => {});
  rmSync(folder(id), { recursive: true, force: true });
  return { ok: true };
}

/** LNReader's lists name the language in itself; also in src/lib/repos.ts */
const LANGS = { العربية: 'ar', বাংলা: 'bn', '中文, 汉语, 漢語': 'zh', English: 'en', Français: 'fr', 'Bahasa Indonesia': 'id', 日本語: 'ja', '조선말, 한국어': 'ko', Polski: 'pl', Português: 'pt', Русский: 'ru', Español: 'es', ไทย: 'th', Türkçe: 'tr', Українська: 'uk', 'Tiếng Việt': 'vi' };
const langCode = (name) => LANGS[String(name ?? '').replace(/[\u200e\u200f]/g, '').trim()] ?? 'all';

/** Newer versions in the repos the plugins came from, installed (server/extupdates.mjs runs it). */
export async function updateNovelPlugins(onUpdate) {
  const lists = new Map();
  for (const p of [...plugins().values()]) {
    if (!p.repoUrl) continue;
    if (!lists.has(p.repoUrl)) lists.set(p.repoUrl, fetch(p.repoUrl, { signal: AbortSignal.timeout(30_000) }).then((r) => r.json()).catch(() => []));
    const found = await lists.get(p.repoUrl);
    const item = Array.isArray(found) ? found.find((x) => x.id === p.id) : null;
    if (!item || versionCode(item.version) <= versionCode(p.version)) continue;
    const entry = { at: Date.now(), pkg: PREFIX + p.id, name: p.name, from: p.version, to: item.version };
    try {
      await install({ pkg: entry.pkg, repoUrl: p.repoUrl });
      onUpdate({ ...entry, ok: true });
    } catch (e) {
      onUpdate({ ...entry, ok: false, error: String(e.message).slice(0, 300) });
    }
  }
}

// ---------- requests ----------
/** A request as server/runner.mjs gets it, for a novel source or plugin; undefined when it's for the extension runner. */
export function novelCall(path, body) {
  const [address, query] = path.split('?');
  if (address === '/extensions/install' && isNovelPkg(body?.pkg)) return install(body);
  if (address === '/extensions/uninstall' && isNovelPkg(body?.pkg)) return uninstall(body);
  const m = /^\/sources\/(-\d+)\/(\w+)$/.exec(address);
  return m ? sourceCall(m[1], m[2], body, new URLSearchParams(query)) : undefined;
}

async function sourceCall(sourceId, op, body, query) {
  const p = bySource(sourceId);
  if (!p) throw new Error('This novel source is not installed');
  const page = Math.max(1, Number(query.get('page')) || 1);
  switch (op) {
    case 'popular':
    case 'latest':
      return ask('popular', p.id, { page, latest: op === 'latest' });
    case 'search':
      return ask('search', p.id, { page: Math.max(1, Number(body?.page) || 1), query: String(body?.query ?? ''), filters: Array.isArray(body?.filters) ? body.filters : [] });
    case 'filters':
      return ask('filters', p.id);
    case 'manga':
      return ask('novel', p.id, { url: String(body?.manga?.url ?? ''), chapters: body?.chapters !== false });
    // the chapter's text, for whoever asks for pages (the source check): one page when there is any
    case 'pages': {
      const { html } = await ask('chapter', p.id, { url: String(body?.chapter?.url ?? '') });
      return html.replace(/<[^>]*>/g, '').trim() || /<img/i.test(html) ? [{ index: 0, url: body.chapter.url }] : [];
    }
    case 'text':
      return ask('chapter', p.id, { url: query.get('url') ?? '' });
    case 'preferences':
      return body ? { preferences: await ask('setSetting', p.id, { position: body.position, value: body.value }), messages: [] } : ask('settings', p.id);
    default:
      throw new Error('Not found');
  }
}

// ---------- covers and pictures ----------
const inside = new BlockList();
for (const [net, bits] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.168.0.0', 16], ['224.0.0.0', 3]]) inside.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [['::', 127], ['64:ff9b::', 96], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8]]) inside.addSubnet(net, bits, 'ipv6');
/** Whether an address is this machine's or its network's. (IPv4 written as IPv6 is checked by the list as IPv4.) */
export const isInside = (ip) => inside.check(ip, isIP(ip) === 6 ? 'ipv6' : 'ipv4');

/**
 * A picture from a novel's site: { body, type }. The address comes from whoever asks, so it can't lead into the
 * server's own network, except to the source's own site (a library at home, like Komga).
 * shortcut: the name is looked up again by fetch, so a site changing its address in between gets through; pin the
 * address when people you don't trust have accounts.
 */
export async function novelImage(sourceId, address) {
  const p = bySource(sourceId);
  if (!p) throw new Error('This novel source is not installed');
  const headers = await ask('imageHeaders', p.id);
  let url = new URL(address, p.site);
  for (let hop = 0; hop < 5; hop++) {
    if (!/^https?:$/.test(url.protocol)) throw new Error('Not a web address');
    if (url.host !== new URL(p.site).host) {
      const found = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { all: true });
      if (found.some((a) => isInside(a.address))) throw new Error('Not a public address');
    }
    const res = await fetch(url, { headers, redirect: 'manual', signal: AbortSignal.timeout(30_000) });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = new URL(res.headers.get('location'), url);
      continue;
    }
    const type = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // nothing a browser would run as a page of this site
    if (!/^image\/(jpeg|jpg|png|webp|gif|avif|bmp)$/.test(type)) throw new Error('Not a picture');
    return { body: await limited(res, MAX_IMAGE), type };
  }
  throw new Error('Too many redirects');
}
