// Sources from Tachiyomi/Mihon extensions that run on this site's server (the extension runner).
// The browser talks to them through /ext/*; covers and page images are fetched by the server
// with the extension's own HTTP client, so sites that need special headers or cookies still work.
import { isNovelSource } from '../lib/novels';
import { originRepo, repoExtension, type ExtensionKind } from '../lib/repos';
import { createStore, errorMessage } from '../lib/store';
import type { Filter, FilterValues, MangasPage, SChapter, SManga, Source } from './types';

export interface RunnerSourceInfo {
  id: string;
  name: string;
  lang: string;
  supportsLatest: boolean;
  configurable: boolean;
  baseUrl?: string | null;
  pkg: string;
  /** 'anime' for Aniyomi sources */
  kind?: ExtensionKind;
}

export interface RunnerExtension {
  pkg: string;
  name: string;
  versionName: string;
  versionCode: number;
  libVersion: string;
  lang: string;
  nsfw: boolean;
  kind?: ExtensionKind;
  sources: RunnerSourceInfo[];
  /** the repo the server installed it from (null: unknown) */
  repoUrl?: string | null;
}

export interface RunnerState {
  /** null until the first status check finishes */
  available: boolean | null;
  status?: string;
  error?: string;
  extensions: RunnerExtension[];
  /** pkg -> what is being done to it right now */
  busy: Record<string, 'install' | 'uninstall'>;
}

const CACHE_KEY = 'tachiyomi-web.runner-extensions';
function cachedExtensions(): RunnerExtension[] {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) ?? '[]');
  } catch {
    return [];
  }
}

export const runnerStore = createStore<RunnerState>({ available: null, extensions: cachedExtensions(), busy: {} });

export async function call<T>(path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/ext${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const text = await res.text();
  let data: any;
  try {
    data = text ? JSON.parse(text) : undefined;
  } catch {
    throw new Error(res.ok ? 'Invalid response from the extension runner' : `HTTP ${res.status} from the extension runner`);
  }
  if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
  return data as T;
}

function setExtensions(extensions: RunnerExtension[]) {
  localStorage.setItem(CACHE_KEY, JSON.stringify(extensions));
  rebuildSources(extensions);
  runnerStore.set((s) => ({ ...s, extensions }));
}

export async function loadRunner() {
  try {
    const st = await call<{ available: boolean; status: string; error?: string }>('/status');
    runnerStore.set((s) => ({ ...s, available: st.available, status: st.status, error: st.error }));
    // without the runner the novel sources are still there
    const list = await call<RunnerExtension[]>('/extensions').catch((e) => (st.available ? Promise.reject(e) : null));
    if (list) setExtensions(list);
  } catch (e) {
    // static hosting without the Node server: no runner
    runnerStore.set((s) => ({ ...s, available: false, status: 'unreachable', error: errorMessage(e) }));
  }
}

async function withBusy<T>(pkg: string, what: 'install' | 'uninstall', fn: () => Promise<T>): Promise<T> {
  runnerStore.set((s) => ({ ...s, busy: { ...s.busy, [pkg]: what } }));
  try {
    return await fn();
  } finally {
    runnerStore.set((s) => {
      const busy = { ...s.busy };
      delete busy[pkg];
      return { ...s, busy };
    });
  }
}

/**
 * Downloads the extension's .jar on the server, checks its signature against the repo's key and loads it.
 * The server remembers the repo, so the Android app can install the same extensions.
 */
export function installRunnerExtension(pkg: string, file: { jarUrl?: string; apkUrl?: string }, fingerprint: string | undefined, repoUrl?: string) {
  return withBusy(pkg, 'install', async () => {
    // a jar when the repo has one; otherwise the APK, which the server turns into one (all anime extensions)
    const ext = await call<RunnerExtension>('/extensions/install', { pkg, ...(file.jarUrl ? { jarUrl: file.jarUrl } : { apkUrl: file.apkUrl }), fingerprint, repoUrl });
    setExtensions([...runnerStore.get().extensions.filter((e) => e.pkg !== pkg), ext].sort((a, b) => a.name.localeCompare(b.name)));
    return ext;
  });
}

/** Tells the server which repo extensions installed before it kept track came from ({ pkg: repoUrl }). */
export function reportRunnerExtensionOrigins(origins: Record<string, string>) {
  return call<{ added: number }>('/extensions/origins', origins);
}

export function uninstallRunnerExtension(pkg: string) {
  return withBusy(pkg, 'uninstall', async () => {
    await call('/extensions/uninstall', { pkg });
    setExtensions(runnerStore.get().extensions.filter((e) => e.pkg !== pkg));
  });
}

// ---------- sources ----------
const sources = new Map<string, RunnerSource>();

function rebuildSources(extensions: RunnerExtension[]) {
  const keep = new Set<string>();
  for (const e of extensions)
    for (const info of e.sources) {
      if (info.kind === 'anime') continue; // see sources/anime.ts
      keep.add(info.id);
      const old = sources.get(info.id);
      // keep the same object when nothing changed, so screens don't reload
      if (!old || JSON.stringify(old.info) !== JSON.stringify(info) || old.nsfw !== e.nsfw) sources.set(info.id, new RunnerSource(info, e.nsfw));
    }
  for (const id of [...sources.keys()]) if (!keep.has(id)) sources.delete(id);
  for (const l of sourceListeners) l(extensions);
}

const sourceListeners = new Set<(e: RunnerExtension[]) => void>();
/** Called with the extension list whenever it changes (anime sources are kept in sources/anime.ts). */
export function onRunnerExtensions(l: (e: RunnerExtension[]) => void) {
  sourceListeners.add(l);
  l(runnerStore.get().extensions);
}

export function runnerSource(id: string): RunnerSource | undefined {
  return sources.get(id);
}
export function runnerSources(): RunnerSource[] {
  return [...sources.values()];
}

/** Cover urls point at the server, which fetches them with the extension's headers. */
export function runnerCoverUrl(sourceId: string, url: string | undefined | null) {
  if (!url) return undefined;
  if (!isSourceCoverUrl(url)) return url;
  return `/ext/sources/${sourceId}/cover?url=${encodeURIComponent(url)}`;
}

/**
 * A cover address from a source, not yet sent through the server: a full link, or one without the site
 * ("/images/covers/a.jpg", "//cdn.site/a.jpg"), which the server completes with the source's site.
 */
export function isSourceCoverUrl(url: string) {
  return /^https?:\/\//i.test(url) || url.startsWith('//') || (url.startsWith('/') && !url.startsWith('/ext/') && !url.startsWith('/proxy'));
}

/** The original cover url (for backups readable by Android apps). */
export function unwrapCoverUrl(url: string | undefined) {
  const m = url?.match(/^\/ext\/sources\/-?\d+\/cover\?url=(.*)$/);
  return m ? decodeURIComponent(m[1]) : url;
}

function b64url(s: string) {
  const bytes = new TextEncoder().encode(s);
  let bin = '';
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

interface MangaDto {
  url: string;
  title: string;
  artist?: string | null;
  author?: string | null;
  description?: string | null;
  genre?: string[];
  status?: number;
  thumbnailUrl?: string | null;
}
interface ChapterDto {
  url: string;
  name: string;
  dateUpload?: number;
  chapterNumber?: number;
  scanlator?: string | null;
}

// Filters as the runner describes them, and how they map to the web filter sheet.
export interface RFilter {
  type: 'header' | 'separator' | 'select' | 'text' | 'checkbox' | 'tristate' | 'sort' | 'group' | 'unknown';
  name: string;
  values?: string[];
  state?: any;
  filters?: RFilter[];
}

/** One filter in the sheet: where it sits in the extension's list (position, and child index inside a group). */
export type Slot = { key: string; position: number; child?: number; kind: RFilter['type']; children?: RFilter['type'][] };

export function convertFilters(list: RFilter[]): { filters: Filter[]; slots: Slot[] } {
  const filters: Filter[] = [];
  const slots: Slot[] = [];
  const one = (f: RFilter, position: number, child?: number) => {
    const key = child === undefined ? `f${position}` : `f${position}.${child}`;
    const slot: Slot = { key, position, child, kind: f.type };
    switch (f.type) {
      case 'header':
        if (f.name) filters.push({ type: 'header', key, name: f.name });
        return;
      case 'select':
        filters.push({ type: 'select', key, name: f.name, options: (f.values ?? []).map((v, i) => ({ value: String(i), label: v })), default: String(f.state ?? 0) });
        break;
      case 'text':
        filters.push({ type: 'text', key, name: f.name, default: f.state || undefined });
        break;
      case 'checkbox':
        filters.push({ type: 'check', key, name: f.name, options: [{ value: '0', label: f.name }], default: f.state ? ['0'] : [] });
        break;
      case 'tristate':
        filters.push({ type: 'tristate', key, name: f.name, options: [{ value: '0', label: f.name }], default: f.state ? { '0': f.state } : undefined });
        break;
      case 'sort':
        filters.push({
          type: 'sort',
          key,
          name: f.name,
          options: (f.values ?? []).map((v, i) => ({ value: String(i), label: v })),
          default: f.state ? { value: String(f.state.index), desc: !f.state.ascending } : undefined,
        });
        break;
      default:
        return;
    }
    slots.push(slot);
  };
  list.forEach((f, position) => {
    if (f.type !== 'group') return one(f, position);
    const kids = f.filters ?? [];
    const key = `f${position}`;
    const simple = kids.length > 0 && kids.every((k) => k.type === 'checkbox' || k.type === 'tristate');
    if (!simple) {
      // a group of other kinds of filters: show its parts one after another under a header
      if (f.name) filters.push({ type: 'header', key: `${key}.h`, name: f.name });
      kids.forEach((k, i) => one(k, position, i));
      return;
    }
    const options = kids.map((k, i) => ({ value: String(i), label: k.name }));
    if (kids.every((k) => k.type === 'checkbox')) {
      filters.push({ type: 'check', key, name: f.name, options, default: kids.flatMap((k, i) => (k.state ? [String(i)] : [])) });
    } else {
      const def: Record<string, 1 | 2> = {};
      kids.forEach((k, i) => {
        if (k.type === 'tristate' && k.state) def[String(i)] = k.state;
        if (k.type === 'checkbox' && k.state) def[String(i)] = 1;
      });
      filters.push({ type: 'tristate', key, name: f.name, options, default: Object.keys(def).length ? def : undefined });
    }
    slots.push({ key, position, kind: 'group', children: kids.map((k) => k.type) });
  });
  return { filters, slots };
}

/** Web filter values -> `[{position, value, group?}]` changes the runner applies to a fresh filter list. */
export function filterChanges(slots: Slot[], values: FilterValues) {
  const changes: { position: number; value?: unknown; group?: { position: number; value: unknown }[] }[] = [];
  const groupChanges = new Map<number, { position: number; value: unknown }[]>();
  const leafValue = (kind: RFilter['type'], v: any): unknown => {
    switch (kind) {
      case 'select':
        return Number(v);
      case 'text':
        return String(v ?? '');
      case 'checkbox':
        return Array.isArray(v) ? v.includes('0') : !!v;
      case 'tristate':
        return Number(v?.['0'] ?? 0);
      case 'sort':
        return v ? { index: Number(v.value), ascending: !v.desc } : null;
    }
  };
  for (const s of slots) {
    const v = values[s.key];
    if (v === undefined) continue;
    if (s.kind === 'group') {
      const group = s.children!.map((kind, i) => {
        if (Array.isArray(v)) return { position: i, value: v.includes(String(i)) };
        const t = Number(v?.[String(i)] ?? 0);
        return { position: i, value: kind === 'checkbox' ? t === 1 : t };
      });
      changes.push({ position: s.position, group });
    } else if (s.child !== undefined) {
      const list = groupChanges.get(s.position) ?? [];
      list.push({ position: s.child, value: leafValue(s.kind, v) });
      groupChanges.set(s.position, list);
    } else changes.push({ position: s.position, value: leafValue(s.kind, v) });
  }
  for (const [position, group] of groupChanges) changes.push({ position, group });
  return changes;
}

export class RunnerSource implements Source {
  readonly id: string;
  readonly name: string;
  readonly lang: string;
  readonly extensionId: string;
  readonly supportsLatest: boolean;
  readonly homepage?: string;
  readonly remote = true;
  private slots: Slot[] | null = null;
  private webUrls = new Map<string, string>();

  constructor(
    readonly info: RunnerSourceInfo,
    readonly nsfw: boolean,
  ) {
    this.id = info.id;
    this.name = info.name;
    this.lang = info.lang;
    this.extensionId = `runner:${info.pkg}`;
    this.supportsLatest = info.supportsLatest;
    this.homepage = info.baseUrl ?? undefined;
  }

  private path(action: string) {
    return `/sources/${this.id}/${action}`;
  }

  private toManga(m: MangaDto): SManga {
    return {
      url: m.url,
      title: m.title,
      author: m.author ?? undefined,
      artist: m.artist ?? undefined,
      description: m.description ?? undefined,
      genres: m.genre ?? [],
      status: m.status ?? 0,
      thumbnailUrl: runnerCoverUrl(this.id, m.thumbnailUrl),
    };
  }

  private async page(res: Promise<{ mangas: MangaDto[]; hasNextPage: boolean }>): Promise<MangasPage> {
    const r = await res;
    return { mangas: r.mangas.map((m) => this.toManga(m)), hasNextPage: r.hasNextPage };
  }

  getPopular(page: number) {
    return this.page(call(`${this.path('popular')}?page=${page}`));
  }

  getLatest(page: number) {
    return this.page(call(`${this.path('latest')}?page=${page}`));
  }

  async getFilters(): Promise<Filter[]> {
    const { filters, slots } = convertFilters(await call<RFilter[]>(this.path('filters')));
    this.slots = slots;
    return filters;
  }

  async search(page: number, query: string, values: FilterValues) {
    if (!this.slots && Object.keys(values).length) await this.getFilters();
    const filters = this.slots ? filterChanges(this.slots, values) : [];
    return this.page(call(this.path('search'), { page, query, filters }));
  }

  private async manga(url: string, details: boolean, chapters: boolean) {
    const r = await call<{ manga: MangaDto; chapters: ChapterDto[]; webUrl?: string | null }>(this.path('manga'), {
      manga: { url, title: '' },
      details,
      chapters,
    });
    if (r.webUrl) this.webUrls.set(url, r.webUrl);
    return r;
  }

  async getMangaDetails(url: string): Promise<SManga> {
    return this.toManga((await this.manga(url, true, false)).manga);
  }

  async getChapterList(url: string): Promise<SChapter[]> {
    const r = await this.manga(url, false, true);
    return r.chapters.map((c) => ({
      url: c.url,
      name: c.name,
      scanlator: c.scanlator ?? undefined,
      chapterNumber: c.chapterNumber ?? -1,
      dateUpload: c.dateUpload ?? 0,
    }));
  }

  async getPageList(chapterUrl: string): Promise<string[]> {
    // a novel's chapter is one page: its text (screens/NovelReader.tsx)
    // shortcut: a downloaded chapter has no pictures without a connection, list them here too when picture novels matter
    if (isNovelSource(this.id)) return [`/ext${this.path('text')}?url=${encodeURIComponent(chapterUrl)}`];
    const pages = await call<{ index: number; url: string; imageUrl?: string | null }[]>(this.path('pages'), { chapter: { url: chapterUrl, name: '' } });
    return pages.map((p) => `/ext${this.path('image')}?d=${b64url(JSON.stringify(p))}`);
  }

  getMangaWebUrl(url: string) {
    if (this.webUrls.has(url)) return this.webUrls.get(url);
    if (/^https?:\/\//.test(url)) return url;
    return this.info.baseUrl ? this.info.baseUrl + url : undefined;
  }

  getChapterWebUrl(url: string) {
    if (/^https?:\/\//.test(url)) return url;
    return this.info.baseUrl ? this.info.baseUrl + url : undefined;
  }
}

// sources from the last known extension list, so entries open before the runner answers
rebuildSources(runnerStore.get().extensions);

// ---------- extension settings ----------
export interface RunnerPreference {
  type: 'switch' | 'checkbox' | 'text' | 'list' | 'multiselect' | 'info';
  key?: string | null;
  title?: string | null;
  summary?: string | null;
  visible: boolean;
  enabled: boolean;
  value: any;
  default: any;
  entries?: string[];
  entryValues?: string[];
  dialogTitle?: string | null;
  dialogMessage?: string | null;
  /** sent to accounts that aren't admins in place of a text setting's value (it may be a password) */
  hidden?: boolean;
}

// anime sources keep their settings under /anime/<id>, manga ones under /sources/<id>
const prefsPath = (sourceId: string, kind?: ExtensionKind) => `/${kind === 'anime' ? 'anime' : 'sources'}/${sourceId}/preferences`;

/**
 * An installed extension's icon: from this account's repos, or else from the index of the repo the server installed
 * it from, so people who didn't add that repo themselves (not admins) see it too. A JSON repo keeps its icons beside
 * the index; a .pb one names each icon, so until its index is loaded there's none (the initials show).
 */
export function extensionIconUrl(pkg: string) {
  // the server's own videos (server/localvideos.mjs)
  if (pkg === 'tachiyomiweb.local') return '/local.svg';
  const listed = repoExtension(pkg)?.iconUrl;
  if (listed) return listed;
  const origin = runnerStore.get().extensions.find((e) => e.pkg === pkg)?.repoUrl;
  if (!origin) return undefined;
  const index = originRepo(origin);
  if (index) return index.extensions.find((e) => e.pkg === pkg)?.iconUrl;
  return /\.json$/i.test(origin) ? `${origin.replace(/\/[^/]*$/, '')}/icon/${pkg}.png` : undefined;
}

export function getRunnerPreferences(sourceId: string, kind?: ExtensionKind) {
  return call<RunnerPreference[]>(prefsPath(sourceId, kind));
}

/**
 * Saves one setting. The runner first waits for work the extension started from it (Jellyfin logs in when the address,
 * user name or password change, then lists the libraries), so the screen that comes back shows its outcome; messages
 * are what the extension said meanwhile, the toasts it would show on Android ("Login failed: ...").
 */
export function setRunnerPreference(sourceId: string, position: number, value: unknown, kind?: ExtensionKind) {
  return call<{ preferences: RunnerPreference[]; messages: string[] }>(prefsPath(sourceId, kind), { position, value, messages: true });
}
