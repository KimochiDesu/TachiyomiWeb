// Mihon / Tachiyomi extension repositories (index.pb or legacy index.min.json).
// Extensions are compiled code a browser can't run. Repos also publish .jar builds, which the
// server's extension runner can load; extensions with a built-in web version run in the browser.
import { db } from '../db';
import { getSettings, setSettings } from '../settings';
import { createStore, errorMessage } from './store';

export interface RepoSource {
  id: string;
  name: string;
  lang: string;
  baseUrl?: string;
}

export interface RepoExtension {
  name: string;
  pkg: string;
  lang: string;
  version: string;
  versionCode: number;
  apkUrl?: string;
  /** Desktop .jar build, run by the server's extension runner. */
  jarUrl?: string;
  iconUrl?: string;
  nsfw: boolean;
  /** 'anime' for Aniyomi extensions, 'novel' for LNReader plugins */
  kind?: ExtensionKind;
  sources: RepoSource[];
  repoUrl: string;
}

export interface RepoIndex {
  url: string;
  name: string;
  shortName?: string;
  website?: string;
  icon?: string;
  fingerprint?: string;
  extensions: RepoExtension[];
  /** Parser version; cached indexes from older versions are fetched again. */
  format?: number;
}
const FORMAT = 4;

/** Repo packages that have a web-native implementation, mapped to the built-in extension id. */
export const WEB_IMPLEMENTATIONS: Record<string, string> = {};

// ---------- protobuf ----------
type Msg = Map<number, (bigint | Uint8Array)[]>;
function decode(b: Uint8Array): Msg {
  const out: Msg = new Map();
  let p = 0;
  const varint = () => {
    let r = 0n;
    let s = 0n;
    for (;;) {
      const x = b[p++];
      if (x === undefined) throw new Error('Truncated repo index');
      r |= BigInt(x & 127) << s;
      if (!(x & 128)) return r;
      s += 7n;
    }
  };
  while (p < b.length) {
    const key = Number(varint());
    const f = key >>> 3;
    const w = key & 7;
    let v: bigint | Uint8Array;
    if (w === 0) v = varint();
    else if (w === 2) {
      const l = Number(varint());
      v = b.subarray(p, p + l);
      p += l;
    } else if (w === 1) (v = b.subarray(p, p + 8)), (p += 8);
    else if (w === 5) (v = b.subarray(p, p + 4)), (p += 4);
    else throw new Error(`Unsupported wire type ${w}`);
    if (!out.has(f)) out.set(f, []);
    out.get(f)!.push(v);
  }
  return out;
}
const td = new TextDecoder();
const str = (m: Msg, f: number) => {
  const v = m.get(f)?.[0];
  return v instanceof Uint8Array ? td.decode(v) : undefined;
};
const num = (m: Msg, f: number) => {
  const v = m.get(f)?.[0];
  return typeof v === 'bigint' ? v : 0n;
};
const msgs = (m: Msg, f: number) => (m.get(f) ?? []).filter((v): v is Uint8Array => v instanceof Uint8Array).map(decode);

function langFromPkg(pkg: string) {
  // eu.kanade.tachiyomi.extension.<lang>.<name>
  return pkg.split('.')[4] ?? 'all';
}

function parsePb(bytes: Uint8Array, url: string): RepoIndex {
  const root = decode(bytes);
  const links = msgs(root, 4)[0];
  const extensions: RepoExtension[] = [];
  for (const list of msgs(root, 101)) {
    for (const e of msgs(list, 1)) {
      const urls = msgs(e, 3)[0];
      const pkg = str(e, 2) ?? '';
      extensions.push({
        name: str(e, 1) ?? pkg,
        pkg,
        lang: langFromPkg(pkg),
        version: str(e, 6) ?? '',
        versionCode: Number(num(e, 5)),
        apkUrl: urls && str(urls, 1),
        jarUrl: urls && str(urls, 501),
        iconUrl: urls && str(urls, 2),
        nsfw: Number(num(e, 7)) === 3,
        sources: msgs(e, 8).map((s) => ({ id: num(s, 1).toString(), name: str(s, 2) ?? '', lang: str(s, 3) ?? '', baseUrl: str(s, 4) })),
        repoUrl: url,
      });
    }
  }
  return {
    url,
    name: str(root, 1) ?? new URL(url).pathname.split('/')[1],
    shortName: str(root, 2),
    fingerprint: str(root, 3),
    website: links && str(links, 1),
    icon: str(root, 5),
    extensions,
    format: FORMAT,
  };
}

/** LNReader's lists name the language in itself; also in server/novels.mjs */
const PLUGIN_LANGS: Record<string, string> = { العربية: 'ar', বাংলা: 'bn', '中文, 汉语, 漢語': 'zh', English: 'en', Français: 'fr', 'Bahasa Indonesia': 'id', 日本語: 'ja', '조선말, 한국어': 'ko', Polski: 'pl', Português: 'pt', Русский: 'ru', Español: 'es', ไทย: 'th', Türkçe: 'tr', Українська: 'uk', 'Tiếng Việt': 'vi' };
/** An LNReader plugin list (plugins.min.json): light novel sources. */
function parseNovelPlugins(data: any[], url: string): RepoIndex {
  return {
    url,
    name: new URL(url).pathname.split('/').filter(Boolean).slice(0, 2).join('/') || url,
    format: FORMAT,
    extensions: data.map((p) => {
      const [a = 0, b = 0, c = 0] = String(p.version ?? '').split('.').map((x) => parseInt(x, 10) || 0);
      return {
        name: String(p.name ?? p.id),
        pkg: `lnreader.${p.id}`,
        lang: PLUGIN_LANGS[String(p.lang ?? '').replace(/[\u200e\u200f]/g, '').trim()] ?? 'all',
        version: String(p.version ?? ''),
        versionCode: a * 1e6 + b * 1e3 + c,
        // the server reads the plugin's address from this list itself
        apkUrl: p.url,
        iconUrl: p.iconUrl,
        nsfw: false,
        kind: 'novel' as const,
        sources: [],
        repoUrl: url,
      };
    }),
  };
}

function parseJson(data: any[], url: string): RepoIndex {
  if (data[0]?.site && data[0]?.url) return parseNovelPlugins(data, url);
  const base = url.replace(/\/[^/]*$/, '');
  return {
    url,
    name: new URL(url).pathname.split('/').filter(Boolean)[0] ?? url,
    format: FORMAT,
    extensions: data.map((e) => ({
      name: String(e.name ?? e.pkg).replace(/^(Tachiyomi|Aniyomi): /, ''),
      pkg: e.pkg,
      lang: e.lang ?? langFromPkg(e.pkg),
      version: e.version ?? '',
      versionCode: e.code ?? 0,
      apkUrl: e.apk ? `${base}/apk/${e.apk}` : undefined,
      iconUrl: `${base}/icon/${e.pkg}.png`,
      nsfw: e.nsfw === 1 || e.nsfw === true,
      kind: String(e.pkg).includes('.animeextension.') ? ('anime' as const) : ('manga' as const),
      sources: (e.sources ?? []).map((s: any) => ({ id: String(s.id), name: s.name, lang: s.lang, baseUrl: s.baseUrl })),
      repoUrl: url,
    })),
  };
}

export async function fetchRepo(url: string): Promise<RepoIndex> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  let bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
    bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  }
  const first = bytes.find((b) => b > 32);
  if (first === 0x5b /* [ */) return parseJson(JSON.parse(td.decode(bytes)), url);
  return parsePb(bytes, url);
}

export type ExtensionKind = 'manga' | 'anime' | 'novel';

/** What the screens call each kind's repos, and where they are. */
export const REPO_WORDS: Record<ExtensionKind, { title: string; what: string; path: string; where: string; example: string }> = {
  manga: { title: 'Extension repos', what: 'a Mihon/Tachiyomi extension repo', path: '/browse/repos', where: 'manga ones, listed under Browse', example: 'https://raw.githubusercontent.com/…/repo/index.pb' },
  anime: { title: 'Anime extension repos', what: 'an Aniyomi extension repo', path: '/anime/repos', where: 'anime ones, listed under Browse → Anime', example: 'https://raw.githubusercontent.com/…/repo/index.min.json' },
  novel: { title: 'Novel extension repos', what: 'an LNReader plugin list', path: '/browse/novel-repos', where: 'novel ones, listed under Browse → Novels', example: 'https://raw.githubusercontent.com/…/plugins.min.json' },
};

/** What a repo holds: manga, anime (Aniyomi) or novels (LNReader), or null while it's unknown or mixed (then it's listed with both). */
export function repoKind(index: RepoIndex | undefined): ExtensionKind | null {
  const kinds = new Set((index?.extensions ?? []).map((e) => e.kind ?? 'manga'));
  return kinds.size === 1 ? [...kinds][0] : null;
}

/** The added repos shown with one kind of extension (Browse for manga, Anime for anime). */
export function reposOfKind(urls: string[], repos: Record<string, RepoIndex>, kind: ExtensionKind) {
  return urls.filter((url) => (repoKind(repos[url]) ?? kind) === kind);
}

// ---------- state ----------
export interface RepoState {
  repos: Record<string, RepoIndex>;
  errors: Record<string, string>;
  loading: boolean;
}
export const repoStore = createStore<RepoState>({ repos: {}, errors: {}, loading: false });
let sourceIndex = new Map<string, RepoSource & { extension: string }>();

function rebuildIndex() {
  sourceIndex = new Map();
  for (const r of Object.values(repoStore.get().repos))
    for (const e of r.extensions) for (const s of e.sources) sourceIndex.set(s.id, { ...s, extension: e.name });
}

/** The newest listing of a package across the added repos. */
export function repoExtension(pkg: string): RepoExtension | undefined {
  let best: RepoExtension | undefined;
  for (const url of getSettings().extensionRepos)
    for (const e of repoStore.get().repos[url]?.extensions ?? []) if (e.pkg === pkg && (!best || e.versionCode > best.versionCode)) best = e;
  return best;
}

/** Source info from repo indexes, for naming entries whose extension isn't installed. */
export function repoSource(id: string) {
  return sourceIndex.get(id);
}

const DAY = 864e5;
export async function loadRepos(force = false) {
  const urls = getSettings().extensionRepos;
  repoStore.set((s) => ({ ...s, loading: true }));
  const cached = await db.repoCache.bulkGet(urls);
  const repos: Record<string, RepoIndex> = {};
  cached.forEach((c) => c && (repos[c.url] = c.data));
  repoStore.set((s) => ({ ...s, repos }));
  rebuildIndex();
  const errors: Record<string, string> = {};
  await Promise.all(
    urls.map(async (url, i) => {
      if (!force && cached[i] && cached[i]!.data.format === FORMAT && Date.now() - cached[i]!.fetchedAt < DAY) return;
      try {
        const data = await fetchRepo(url);
        repos[url] = data;
        await db.repoCache.put({ url, fetchedAt: Date.now(), data });
      } catch (e) {
        errors[url] = errorMessage(e);
      }
    }),
  );
  repoStore.set({ repos: { ...repos }, errors, loading: false });
  rebuildIndex();
}

/**
 * Indexes of the repos the server's extensions came from that this account hasn't added (people who aren't admins
 * usually have none): read for the extensions' icons, which a .pb index names one by one.
 */
export const originRepoStore = createStore<Record<string, RepoIndex>>({});
const originTried = new Set<string>();

/** A repo's index, from this account's repos or else loaded on first use (undefined meanwhile, or if it fails). */
export function originRepo(url: string): RepoIndex | undefined {
  const known = repoStore.get().repos[url] ?? originRepoStore.get()[url];
  if (!known && !originTried.has(url)) {
    originTried.add(url);
    void (async () => {
      try {
        const cached = await db.repoCache.get(url);
        let data = cached && cached.data.format === FORMAT && Date.now() - cached.fetchedAt < DAY ? cached.data : undefined;
        if (!data) {
          data = await fetchRepo(url);
          await db.repoCache.put({ url, fetchedAt: Date.now(), data });
        }
        originRepoStore.set((s) => ({ ...s, [url]: data }));
      } catch {
        // no icon from it: the extension shows its initials
      }
    })();
  }
  return known;
}

export async function addRepo(url: string): Promise<RepoIndex> {
  const clean = url.trim();
  if (!/^https:\/\/.+\.(pb|json)$/i.test(clean)) throw new Error('Enter the https URL of a repo index (ending in .pb or .json)');
  if (getSettings().extensionRepos.includes(clean)) throw new Error('This repo is already added');
  const data = await fetchRepo(clean);
  if (!data.extensions.length) throw new Error('No extensions found in this repo');
  await db.repoCache.put({ url: clean, fetchedAt: Date.now(), data });
  setSettings({ extensionRepos: [...getSettings().extensionRepos, clean] });
  repoStore.set((s) => ({ ...s, repos: { ...s.repos, [clean]: data } }));
  rebuildIndex();
  return data;
}

export async function removeRepo(url: string) {
  setSettings({ extensionRepos: getSettings().extensionRepos.filter((u) => u !== url) });
  await db.repoCache.delete(url);
  repoStore.set((s) => {
    const repos = { ...s.repos };
    delete repos[url];
    return { ...s, repos };
  });
  rebuildIndex();
}
