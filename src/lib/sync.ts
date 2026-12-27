// Keeps the library, reading progress, history, categories, saved searches and feed in sync
// across devices through this site's server (/sync). Downloads, local-source files, covers you
// picked yourself and settings stay on each device.
//
// Every write to a synced table is noted in an outbox (which fields changed, and when). A sync
// sends those fields and receives what other devices changed since the last sync. The server
// merges field by field: the newest change to a field wins.
import Dexie from 'dexie';
import { db, type Category, type FeedItem, type SavedSearch } from '../db';
import { getSettings, setSettings } from '../settings';
import { createStore, errorMessage } from './store';

type TableName = 'manga' | 'chapters' | 'history' | 'categories' | 'savedSearches' | 'feed' | 'anime' | 'episodes' | 'animeHistory' | 'animeCategories' | 'pageMarks';
const TABLES: TableName[] = ['manga', 'chapters', 'history', 'categories', 'savedSearches', 'feed', 'anime', 'episodes', 'animeHistory', 'animeCategories', 'pageMarks'];
const PK: Record<TableName, string> = {
  manga: 'id',
  chapters: 'id',
  history: 'chapterId',
  categories: 'id',
  savedSearches: 'id',
  feed: 'id',
  anime: 'id',
  episodes: 'id',
  animeHistory: 'episodeId',
  pageMarks: 'id',
  animeCategories: 'id',
};
const AUTO_ID = new Set<TableName>(['categories', 'savedSearches', 'feed']);
const LOCAL_ONLY = Symbol.for('tachiyomi-web.local-only');
/** a whole record sent with this time only fills in what the server doesn't have yet */
const ENSURE_TS = 1;
const BATCH = 3000;

type Id = string | number;
interface Pending {
  t: TableName;
  id: Id;
  op: 'put' | 'del';
  fields: string[] | 'all';
  ts: number;
}
interface Change {
  t: TableName;
  id: Id;
  op: 'put' | 'del';
  ts: number;
  fields?: Record<string, unknown>;
  full?: boolean;
}
interface SyncResponse {
  server: string;
  now: number;
  cursor: number;
  more: boolean;
  records: { t: TableName; id: Id; d: Record<string, any> | null }[];
}

export interface SyncState {
  status: 'off' | 'unavailable' | 'idle' | 'syncing' | 'error';
  lastSync: number;
  error?: string;
  pending: number;
}
export const syncStore = createStore<SyncState>({ status: 'idle', lastSync: Number(localStorage.getItem('tw.sync.last') ?? 0), pending: 0 });

// ---------- clock ----------
let clockOffset = Number(localStorage.getItem('tw.sync.offset') ?? 0);
/** Date.now() moved to the server's clock, so devices with a wrong clock still order changes correctly */
const now = () => Date.now() + clockOffset;

// ---------- outbox ----------
const OUTBOX_KEY = 'tw.sync.outbox';
const k = (t: string, id: Id) => `${t}\u0000${typeof id}\u0000${id}`;
const outbox = new Map<string, Pending>();

function readStoredOutbox(): Pending[] {
  try {
    return JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? '[]');
  } catch {
    return [];
  }
}
function mergeStoredOutbox() {
  for (const p of readStoredOutbox()) {
    const cur = outbox.get(k(p.t, p.id));
    if (!cur || cur.ts < p.ts) outbox.set(k(p.t, p.id), p);
  }
}
let persistTimer: ReturnType<typeof setTimeout> | undefined;
function writeOutbox() {
  clearTimeout(persistTimer);
  persistTimer = undefined;
  mergeStoredOutbox();
  localStorage.setItem(OUTBOX_KEY, JSON.stringify([...outbox.values()]));
  syncStore.set((s) => ({ ...s, pending: outbox.size }));
}
function persistOutbox() {
  clearTimeout(persistTimer);
  persistTimer = setTimeout(writeOutbox, 300);
}
// A change made just before the tab closes or reloads must not be lost (it would never reach the server):
// write the waiting changes at once when the page goes away
const flushOutbox = () => persistTimer !== undefined && writeOutbox();
window.addEventListener('pagehide', flushOutbox);
document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushOutbox());
mergeStoredOutbox();
syncStore.set((s) => ({ ...s, pending: outbox.size }));

function isLocalSourceId(t: TableName, id: Id, obj?: any) {
  if (t === 'manga' || t === 'chapters') return String(id).startsWith('0::');
  if (t === 'history' || t === 'pageMarks') return String(obj?.mangaId ?? id).startsWith('0::');
  return false;
}

function note(t: TableName, id: Id, op: 'put' | 'del', fields: string[] | 'all', obj?: any) {
  if (id === undefined || id === null || isLocalSourceId(t, id, obj)) return;
  const key = k(t, id);
  const cur = outbox.get(key);
  let merged: string[] | 'all' = fields;
  if (op === 'put' && cur?.op === 'put' && cur.fields !== 'all' && fields !== 'all') merged = [...new Set([...cur.fields, ...fields])];
  else if (op === 'put' && cur?.op === 'put' && cur.fields === 'all') merged = 'all';
  outbox.set(key, { t, id, op, fields: merged, ts: now() });
  persistOutbox();
  scheduleSync(3000);
}

function isLocalOnly(tx: any) {
  for (let t = tx; t; t = t.parent) if (t[LOCAL_ONLY]) return true;
  return false;
}

/** Writes inside the current transaction stay on this device (cache clean-up, applying synced data). */
export function markLocalOnly() {
  const tx = Dexie.currentTransaction as any;
  if (tx) tx[LOCAL_ONLY] = true;
}

/** Big random ids, so categories etc. made on different devices never collide. */
export const randomId = () => 2 ** 31 + Math.floor(Math.random() * (2 ** 52 - 2 ** 31));

for (const t of TABLES) {
  const table = db.table(t);
  table.hook('creating', function (primKey, obj, tx) {
    let id = primKey as Id | undefined;
    if (AUTO_ID.has(t) && id === undefined) {
      id = randomId();
      obj[PK[t]] = id;
    }
    if (!isLocalOnly(tx)) note(t, id ?? obj[PK[t]], 'put', 'all', obj);
    return AUTO_ID.has(t) && primKey === undefined ? id : undefined;
  });
  table.hook('updating', function (mods, primKey, obj, tx) {
    if (!isLocalOnly(tx)) note(t, primKey as Id, 'put', [...new Set(Object.keys(mods).map((m) => m.split('.')[0]))], obj);
    return undefined;
  });
  table.hook('deleting', function (primKey, obj, tx) {
    if (!isLocalOnly(tx)) note(t, primKey as Id, 'del', 'all', obj);
  });
}

// ---------- talking to the server ----------
let serverId = localStorage.getItem('tw.sync.server') ?? '';
let cursor = Number(localStorage.getItem('tw.sync.cursor') ?? 0);

class SyncHttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

async function post(body: object): Promise<SyncResponse> {
  const t0 = Date.now();
  const res = await fetch('/sync', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Sync-Client': CLIENT_ID },
    body: JSON.stringify(body),
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) location.reload(); // signed out: the reload shows the sign-in page
  if (!res.ok) throw new SyncHttpError(res.status, data.error ?? `HTTP ${res.status}`);
  const t1 = Date.now();
  clockOffset = data.now - (t0 + t1) / 2;
  localStorage.setItem('tw.sync.offset', String(Math.round(clockOffset)));
  return data;
}

/** Writes records from the server into this device's database, keeping changes not sent yet. */
async function applyRecords(records: SyncResponse['records']) {
  if (!records.length) return;
  await db.transaction('rw', TABLES.map((t) => db.table(t)), async () => {
    markLocalOnly();
    for (const t of TABLES) {
      const mine = records.filter((r) => r.t === t);
      if (!mine.length) continue;
      const table = db.table(t);
      const local = await table.bulkGet(mine.map((r) => r.id));
      const puts: any[] = [];
      const dels: Id[] = [];
      mine.forEach((r, i) => {
        const pending = outbox.get(k(t, r.id));
        if (r.d === null) {
          if (!pending) dels.push(r.id);
          return;
        }
        if (pending && (pending.op === 'del' || pending.fields === 'all')) return; // ours goes up next
        const rec = { ...r.d, [PK[t]]: r.id };
        if (pending && local[i]) for (const f of pending.fields as string[]) rec[f] = (local[i] as any)[f];
        puts.push(rec);
      });
      if (puts.length) await table.bulkPut(puts);
      if (dels.length) await table.bulkDelete(dels);
    }
  });
}

/** Turns outbox entries into changes, leaving out what other devices don't need. */
async function buildChanges(entries: Pending[]): Promise<Change[]> {
  const changes: Change[] = [];
  const byTable = (t: TableName) => entries.filter((e) => e.t === t);
  const current = new Map<string, any>();
  for (const t of TABLES) {
    const list = byTable(t).filter((e) => e.op === 'put');
    if (!list.length) continue;
    const recs = await db.table(t).bulkGet(list.map((e) => e.id));
    list.forEach((e, i) => recs[i] && current.set(k(t, e.id), recs[i]));
  }
  // what makes a manga or chapter worth syncing: in the library, read progress, or history
  const mangaIds = new Set<string>();
  for (const e of entries) {
    if (e.t === 'manga') mangaIds.add(String(e.id));
    if (e.t === 'chapters') mangaIds.add(String(current.get(k('chapters', e.id))?.mangaId ?? ''));
    if (e.t === 'history') mangaIds.add(String(current.get(k('history', e.id))?.mangaId ?? ''));
  }
  mangaIds.delete('');
  const ids = [...mangaIds];
  // the same for anime: in the library, watch progress, or history
  const animeIds = new Set<string>();
  for (const e of entries) {
    if (e.t === 'anime') animeIds.add(String(e.id));
    if (e.t === 'episodes') animeIds.add(String(current.get(k('episodes', e.id))?.animeId ?? ''));
    if (e.t === 'animeHistory') animeIds.add(String(current.get(k('animeHistory', e.id))?.animeId ?? ''));
  }
  animeIds.delete('');
  const aIds = [...animeIds];
  const animeParents = new Map((await db.anime.bulkGet(aIds)).map((a, i) => [aIds[i], a]));
  const animeWithHistory = new Set((await db.animeHistory.where('animeId').anyOf(aIds).toArray()).map((h) => h.animeId));
  const episodeHistory = new Set(
    (await db.animeHistory.bulkGet(entries.filter((e) => e.t === 'episodes').map((e) => String(e.id)))).filter(Boolean).map((h) => h!.episodeId),
  );
  const parents = new Map((await db.manga.bulkGet(ids)).map((m, i) => [ids[i], m]));
  const withHistory = new Set((await db.history.where('mangaId').anyOf(ids).toArray()).map((h) => h.mangaId));
  const chapterHistory = new Set(
    (await db.history.bulkGet(entries.filter((e) => e.t === 'chapters').map((e) => String(e.id)))).filter(Boolean).map((h) => h!.chapterId),
  );
  const ensured = new Set<string>();
  const ensure = (t: TableName, rec: any) => {
    if (!rec || ensured.has(k(t, rec[PK[t]]))) return;
    ensured.add(k(t, rec[PK[t]]));
    changes.push({ t, id: rec[PK[t]], op: 'put', ts: ENSURE_TS, full: true, fields: rec });
  };

  for (const e of entries) {
    if (e.op === 'del') {
      changes.push({ t: e.t, id: e.id, op: 'del', ts: e.ts });
      continue;
    }
    const rec = current.get(k(e.t, e.id));
    if (!rec) continue; // written and removed again before it was sent
    if (e.t === 'manga') {
      const keep = rec.favorite === 1 || withHistory.has(rec.id) || (e.fields !== 'all' && e.fields.includes('favorite'));
      if (!keep) continue;
      if (rec.favorite === 1 && e.fields !== 'all' && e.fields.includes('favorite')) {
        // just added to the library: its chapters go up too
        for (const c of await db.chapters.where('mangaId').equals(rec.id).toArray()) ensure('chapters', c);
      }
    }
    if (e.t === 'chapters') {
      const parent = parents.get(rec.mangaId);
      const progressChanged = e.fields !== 'all' && e.fields.some((f) => f === 'read' || f === 'bookmark' || f === 'lastPageRead');
      const keep = parent?.favorite === 1 || rec.read || rec.bookmark || rec.lastPageRead > 0 || chapterHistory.has(rec.id) || progressChanged;
      if (!keep) continue;
      if (parent && parent.favorite !== 1) ensure('manga', parent);
    }
    if (e.t === 'history') {
      ensure('manga', parents.get(rec.mangaId));
      ensure('chapters', await db.chapters.get(rec.chapterId));
    }
    if (e.t === 'pageMarks') {
      // the page opens on other devices too, also from a series that isn't in the library
      ensure('manga', await db.manga.get(rec.mangaId));
      const ch = await db.chapters.get(rec.chapterId);
      if (ch && ch.mangaId !== rec.mangaId) ensure('manga', await db.manga.get(ch.mangaId));
      ensure('chapters', ch);
    }
    if (e.t === 'anime') {
      const keep = rec.favorite === 1 || animeWithHistory.has(rec.id) || (e.fields !== 'all' && e.fields.includes('favorite'));
      if (!keep) continue;
      if (rec.favorite === 1 && e.fields !== 'all' && e.fields.includes('favorite')) {
        for (const ep of await db.episodes.where('animeId').equals(rec.id).toArray()) ensure('episodes', ep);
      }
    }
    if (e.t === 'episodes') {
      const parent = animeParents.get(rec.animeId);
      const progressChanged = e.fields !== 'all' && e.fields.some((f) => f === 'seen' || f === 'bookmark' || f === 'lastSecondSeen');
      const keep = parent?.favorite === 1 || rec.seen || rec.bookmark || rec.lastSecondSeen > 0 || episodeHistory.has(rec.id) || progressChanged;
      if (!keep) continue;
      if (parent && parent.favorite !== 1) ensure('anime', parent);
    }
    if (e.t === 'animeHistory') {
      ensure('anime', animeParents.get(rec.animeId));
      ensure('episodes', await db.episodes.get(rec.episodeId));
    }
    const full = e.fields === 'all';
    const fields = full ? rec : Object.fromEntries((e.fields as string[]).map((f) => [f, rec[f] ?? null]));
    changes.push({ t: e.t, id: e.id, op: 'put', ts: e.ts, full, fields });
  }
  return changes;
}

async function pullAll(since: number) {
  let more = true;
  let from = since;
  while (more) {
    const r = await post({ server: serverId, since: from, changes: [], limit: BATCH });
    await applyRecords(r.records);
    from = r.cursor;
    more = r.more;
  }
  return from;
}

/** First sync of this device (or after the server was reset): merge what's here with what the server has. */
async function join() {
  const status = await fetch('/sync/status', { credentials: 'same-origin' }).then((r) => r.json());
  serverId = status.server;

  // 1. categories, saved searches and feed rows use numeric ids: match ours to the server's by name
  const theirs = await post({ server: serverId, since: 0, changes: [], tables: ['categories', 'savedSearches', 'feed'], limit: 20000 });
  const sCats = theirs.records.filter((r) => r.t === 'categories' && r.d).map((r) => r.d as Category);
  const sSearches = theirs.records.filter((r) => r.t === 'savedSearches' && r.d).map((r) => r.d as SavedSearch);
  const sFeed = theirs.records.filter((r) => r.t === 'feed' && r.d).map((r) => r.d as FeedItem);
  const catMap = new Map<number, number>();
  const searchMap = new Map<number, number>();
  await db.transaction('rw', [db.categories, db.savedSearches, db.feed, db.manga], async () => {
    markLocalOnly();
    for (const c of await db.categories.toArray()) {
      const match = sCats.find((s) => s.name.trim().toLowerCase() === c.name.trim().toLowerCase());
      const id = match?.id ?? (c.id! < 2 ** 31 ? randomId() : c.id!);
      if (id === c.id) continue;
      catMap.set(c.id!, id);
      await db.categories.delete(c.id!);
      await db.categories.put({ ...c, id });
    }
    if (catMap.size) {
      await db.manga
        .filter((m) => m.categories.some((c) => catMap.has(c)))
        .modify((m) => {
          m.categories = m.categories.map((c) => catMap.get(c) ?? c);
        });
    }
    for (const s of await db.savedSearches.toArray()) {
      const match = sSearches.find((x) => x.sourceId === s.sourceId && x.name === s.name);
      const id = match?.id ?? (s.id! < 2 ** 31 ? randomId() : s.id!);
      if (id === s.id) continue;
      searchMap.set(s.id!, id);
      await db.savedSearches.delete(s.id!);
      await db.savedSearches.put({ ...s, id });
    }
    for (const f of await db.feed.toArray()) {
      const savedSearchId = f.savedSearchId === undefined ? undefined : (searchMap.get(f.savedSearchId) ?? f.savedSearchId);
      const match = sFeed.find((x) => x.sourceId === f.sourceId && x.savedSearchId === savedSearchId);
      const id = match?.id ?? (f.id! < 2 ** 31 ? randomId() : f.id!);
      if (id === f.id && savedSearchId === f.savedSearchId) continue;
      await db.feed.delete(f.id!);
      await db.feed.put({ ...f, id, savedSearchId });
    }
  });
  const st = getSettings();
  if (catMap.size)
    setSettings({ defaultCategory: catMap.get(st.defaultCategory) ?? st.defaultCategory, updateCategories: st.updateCategories.map((c) => catMap.get(c) ?? c) });

  // 2. send everything here. Anything the server already has wins, except reading done on this device.
  const t = now();
  const changes: Change[] = [];
  const ensure = (table: TableName, rec: any) => changes.push({ t: table, id: rec[PK[table]], op: 'put', ts: ENSURE_TS, full: true, fields: rec });
  const historyManga = new Set((await db.history.toArray()).map((h) => h.mangaId));
  const historyChapters = new Set((await db.history.toArray()).map((h) => h.chapterId));
  const keepManga = new Set<string>();
  for (const m of await db.manga.toArray()) {
    if (m.sourceId === '0' || (m.favorite !== 1 && !historyManga.has(m.id))) continue;
    keepManga.add(m.id);
    ensure('manga', m);
    if (m.favorite === 1) changes.push({ t: 'manga', id: m.id, op: 'put', ts: m.dateAdded || ENSURE_TS, fields: { favorite: 1, categories: m.categories, dateAdded: m.dateAdded } });
  }
  const favorites = new Set((await db.manga.where('favorite').equals(1).primaryKeys()).map(String));
  await db.chapters.each((c) => {
    if (!keepManga.has(c.mangaId)) return;
    const progress = c.read || c.bookmark || c.lastPageRead > 0;
    if (!favorites.has(c.mangaId) && !progress && !historyChapters.has(c.id)) return;
    ensure('chapters', c);
    if (progress) changes.push({ t: 'chapters', id: c.id, op: 'put', ts: t, fields: { read: c.read, bookmark: c.bookmark, lastPageRead: c.lastPageRead } });
  });
  for (const h of await db.history.toArray()) {
    if (!keepManga.has(h.mangaId)) continue;
    changes.push({ t: 'history', id: h.chapterId, op: 'put', ts: h.lastRead || ENSURE_TS, full: true, fields: { ...h } });
  }
  const historyAnime = new Set((await db.animeHistory.toArray()).map((h) => h.animeId));
  const historyEpisodes = new Set((await db.animeHistory.toArray()).map((h) => h.episodeId));
  const keepAnime = new Set<string>();
  for (const a of await db.anime.toArray()) {
    if (a.favorite !== 1 && !historyAnime.has(a.id)) continue;
    keepAnime.add(a.id);
    ensure('anime', a);
    if (a.favorite === 1) changes.push({ t: 'anime', id: a.id, op: 'put', ts: a.dateAdded || ENSURE_TS, fields: { favorite: 1, categories: a.categories, dateAdded: a.dateAdded } });
  }
  await db.episodes.each((ep) => {
    if (!keepAnime.has(ep.animeId)) return;
    const progress = ep.seen || ep.bookmark || ep.lastSecondSeen > 0;
    const parentFav = changes.some((c) => c.t === 'anime' && c.id === ep.animeId && c.fields?.favorite === 1);
    if (!parentFav && !progress && !historyEpisodes.has(ep.id)) return;
    ensure('episodes', ep);
    if (progress) changes.push({ t: 'episodes', id: ep.id, op: 'put', ts: t, fields: { seen: ep.seen, bookmark: ep.bookmark, lastSecondSeen: ep.lastSecondSeen } });
  });
  for (const h of await db.animeHistory.toArray()) {
    if (!keepAnime.has(h.animeId)) continue;
    changes.push({ t: 'animeHistory', id: h.episodeId, op: 'put', ts: h.lastWatched || ENSURE_TS, full: true, fields: { ...h } });
  }
  for (const c of await db.categories.toArray()) ensure('categories', c);
  for (const c of await db.animeCategories.toArray()) ensure('animeCategories', c);
  for (const s of await db.savedSearches.toArray()) ensure('savedSearches', s);
  for (const f of await db.feed.toArray()) ensure('feed', f);
  for (const m of await db.pageMarks.toArray()) {
    if (isLocalSourceId('pageMarks', m.id, m)) continue;
    ensure('manga', await db.manga.get(m.mangaId));
    ensure('chapters', await db.chapters.get(m.chapterId));
    ensure('pageMarks', m);
  }
  for (let i = 0; i < changes.length; i += BATCH) {
    await post({ server: serverId, since: 0, changes: changes.slice(i, i + BATCH), tables: [] });
  }

  // 3. take the merged library
  cursor = await pullAll(0);
  localStorage.setItem('tw.sync.server', serverId);
  localStorage.setItem('tw.sync.cursor', String(cursor));
}

async function syncOnce() {
  if (!serverId || !localStorage.getItem('tw.sync.server')) {
    await join();
  }
  mergeStoredOutbox();
  // send the outbox in batches, taking what changed elsewhere with each one
  do {
    const entries = [...outbox.values()].slice(0, BATCH);
    const changes = await buildChanges(entries);
    const r = await post({ server: serverId, since: cursor, changes, limit: BATCH });
    for (const e of entries) {
      const key = k(e.t, e.id);
      if (outbox.get(key)?.ts === e.ts) outbox.delete(key);
    }
    const stored = readStoredOutbox().filter((p) => {
      const e = entries.find((x) => k(x.t, x.id) === k(p.t, p.id));
      return !e || e.ts !== p.ts;
    });
    localStorage.setItem(OUTBOX_KEY, JSON.stringify(stored));
    await applyRecords(r.records);
    cursor = r.cursor;
    if (r.more) cursor = await pullAll(cursor);
    localStorage.setItem('tw.sync.cursor', String(cursor));
  } while (outbox.size > 0 && [...outbox.values()].some((p) => p.ts < now() - 1000));
}

// ---------- live updates ----------
/** This tab, so it can tell its own changes from the ones made elsewhere. */
const CLIENT_ID = globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
let events: EventSource | null = null;
let live = false;

/** Listens for changes made in the app or another tab (GET /sync/events) and pulls them at once. */
function listen() {
  if (events || typeof EventSource === 'undefined') return;
  events = new EventSource('/sync/events', { withCredentials: true });
  events.onopen = () => (live = true);
  events.onerror = () => (live = false); // it reconnects by itself; the timer below covers the gap
  events.onmessage = (e) => {
    try {
      const msg = JSON.parse(e.data) as { cursor: number; origin: string };
      if (msg.origin !== CLIENT_ID && msg.cursor > cursor) scheduleSync(150);
    } catch {}
  };
}

// ---------- scheduling ----------
let running: Promise<void> | null = null;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

export function scheduleSync(delay = 0) {
  clearTimeout(timer);
  timer = setTimeout(() => void syncNow(), delay);
}

export async function syncNow(): Promise<void> {
  if (!getSettings().syncEnabled) {
    syncStore.set((s) => ({ ...s, status: 'off' }));
    return;
  }
  if (syncStore.get().status === 'unavailable') return;
  if (running) {
    again = true;
    return running;
  }
  const work = async () => {
    syncStore.set((s) => ({ ...s, status: 'syncing', error: undefined }));
    try {
      await syncOnce();
      const last = Date.now();
      localStorage.setItem('tw.sync.last', String(last));
      syncStore.set((s) => ({ ...s, status: 'idle', lastSync: last, pending: outbox.size }));
    } catch (e) {
      if (e instanceof SyncHttpError && e.status === 409) {
        // the server's data was reset: join again next time
        localStorage.removeItem('tw.sync.server');
        serverId = '';
        cursor = 0;
      }
      syncStore.set((s) => ({ ...s, status: 'error', error: errorMessage(e), pending: outbox.size }));
    }
  };
  // one tab syncs at a time
  const p: Promise<void> = navigator.locks ? navigator.locks.request('tachiyomi-web-sync', work).then(() => undefined) : work();
  running = p.finally(() => {
    running = null;
    if (again) {
      again = false;
      scheduleSync(500);
    }
  });
  return running;
}

/** Called once at start-up. */
let started = false;
export async function startSync(): Promise<void> {
  if (!getSettings().syncEnabled) return syncStore.set((s) => ({ ...s, status: 'off' }));
  syncStore.set((s) => ({ ...s, status: 'idle' }));
  try {
    const res = await fetch('/sync/status', { credentials: 'same-origin' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const st = await res.json();
    if (!st.enabled) throw new Error('disabled');
  } catch {
    // static hosting without the Node server
    return syncStore.set((s) => ({ ...s, status: 'unavailable' }));
  }
  scheduleSync(0);
  if (started) return;
  started = true;
  listen();
  // a fallback for when the live connection is down (or a proxy holds it back)
  let lastPoll = Date.now();
  setInterval(() => {
    if (document.visibilityState !== 'visible' || (live && Date.now() - lastPoll < 60_000)) return;
    lastPoll = Date.now();
    scheduleSync(0);
  }, 15_000);
  // coming back takes what changed elsewhere; leaving sends what is still waiting here
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' || outbox.size > 0) && void syncNow());
  window.addEventListener('online', () => scheduleSync(0));
}

/** "Delete all data" on this device: forget the sync position so the library comes back on the next sync. */
export function resetSyncState() {
  for (const key of ['tw.sync.server', 'tw.sync.cursor', 'tw.sync.outbox', 'tw.sync.last']) localStorage.removeItem(key);
  outbox.clear();
  serverId = '';
  cursor = 0;
}
