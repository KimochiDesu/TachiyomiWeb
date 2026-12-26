import { useLiveQuery } from 'dexie-react-hooks';
import { useEffect, useMemo } from 'react';
import { db, type Chapter, type Manga } from '../db';
import { createStore } from './store';
import { libraryManga } from './nsfw';

export interface LibraryEntry {
  manga: Manga;
  total: number;
  unread: number;
  read: number;
  bookmarks: number;
  downloaded: number;
  /** some chapter is read, or partly read */
  started: boolean;
  lastRead: number;
  latestUpload: number;
  latestFetch: number;
}

/*
 * The library's numbers (unread, total, last read…) come from every chapter and history record of every series in it:
 * tens of thousands of records for a big library. Reading them all on every visit, and again after every change,
 * made the library slow to show and kept megabytes of chapters in memory.
 *
 * So the numbers per series are kept here (and on the device, for the next visit) and shown at once. A series is
 * counted again only when one of its chapters or history records changes in this tab (the table hooks below), and
 * everything is recounted in the background, a few series at a time, when the library is opened (another tab may
 * have changed things).
 */
interface Stats {
  total: number;
  unread: number;
  bookmarks: number;
  started: boolean;
  latestUpload: number;
  latestFetch: number;
  lastRead: number;
}

const STORAGE_KEY = 'tw.library.stats.v1';
const stats = new Map<string, Stats>(readStored());
const statsStore = createStore(0); // bumped when numbers change

function readStored(): [string, Stats][] {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '[]');
  } catch {
    return [];
  }
}

let saveTimer: ReturnType<typeof setTimeout> | undefined;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify([...stats]));
    } catch {
      // storage full: the numbers are recounted next time instead
    }
  }, 2000);
}

/** Counts the given series again from their chapters and history. */
async function recount(ids: string[]) {
  const CHUNK = 40;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const part = ids.slice(i, i + CHUNK);
    const [chapters, history] = await Promise.all([
      db.chapters.where('mangaId').anyOf(part).toArray(),
      db.history.where('mangaId').anyOf(part).toArray(),
    ]);
    const fresh = new Map<string, Stats>(part.map((id) => [id, { total: 0, unread: 0, bookmarks: 0, started: false, latestUpload: 0, latestFetch: 0, lastRead: 0 }]));
    for (const c of chapters) {
      const s = fresh.get(c.mangaId);
      if (!s) continue;
      s.total++;
      if (!c.read) s.unread++;
      if (c.bookmark) s.bookmarks++;
      if (c.read || c.lastPageRead > 0) s.started = true;
      if (c.dateUpload > s.latestUpload) s.latestUpload = c.dateUpload;
      if (c.dateFetch > s.latestFetch) s.latestFetch = c.dateFetch;
    }
    for (const h of history) {
      const s = fresh.get(h.mangaId);
      if (s && h.lastRead > s.lastRead) s.lastRead = h.lastRead;
    }
    let changed = false;
    for (const [id, s] of fresh) {
      const old = stats.get(id);
      if (!old || JSON.stringify(old) !== JSON.stringify(s)) {
        stats.set(id, s);
        changed = true;
      }
    }
    if (changed) statsStore.set((v) => v + 1);
  }
  save();
}

// ---------- recounting a series when its chapters or history change ----------
const dirty = new Set<string>();
let dirtyTimer: ReturnType<typeof setTimeout> | undefined;
function markDirty(mangaId: string | undefined) {
  if (!mangaId) return;
  dirty.add(mangaId);
  clearTimeout(dirtyTimer);
  // after the write has finished (a read waits for a write to the same table anyway)
  dirtyTimer = setTimeout(() => {
    const ids = [...dirty];
    dirty.clear();
    recount(ids).catch((e) => console.warn('library numbers', e));
  }, 300);
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function watch<T extends { mangaId: string }>(table: any) {
  table.hook('creating', (_key: unknown, obj: T) => void markDirty(obj.mangaId));
  table.hook('updating', (mods: Record<string, unknown>, _key: unknown, obj: T) => {
    markDirty(obj.mangaId);
    if (typeof mods.mangaId === 'string') markDirty(mods.mangaId);
    return undefined;
  });
  table.hook('deleting', (_key: unknown, obj: T | undefined) => void markDirty(obj?.mangaId));
}
watch(db.chapters);
watch(db.history);

// ---------- recounting everything in the background when the library is opened ----------
let fullRecount: Promise<void> | undefined;
let lastFull = 0;
async function recountAll() {
  const manga = await db.manga.where('favorite').equals(1).toArray();
  const ids = manga.flatMap((m) => [m.id, ...(m.merged ?? [])]);
  // series that left the library don't need their numbers kept
  const keep = new Set(ids);
  let removed = false;
  for (const id of stats.keys())
    if (!keep.has(id)) {
      stats.delete(id);
      removed = true;
    }
  if (removed) save();
  // series never counted first, so they get numbers soonest
  await recount([...ids.filter((id) => !stats.has(id)), ...ids.filter((id) => stats.has(id))]);
}
function refreshInBackground() {
  if (fullRecount || Date.now() - lastFull < 30_000) return;
  lastFull = Date.now();
  fullRecount = recountAll()
    .catch((e) => console.warn('library numbers', e))
    .finally(() => (fullRecount = undefined));
}

/** All library entries with their chapter numbers, kept live. */
export function useLibrary(): LibraryEntry[] | undefined {
  const version = statsStore.use();
  // the series themselves and finished downloads: small, read live
  const base = useLiveQuery(async () => {
    const [manga, downloads] = await Promise.all([libraryManga(), db.downloads.where('status').equals('done').toArray()]);
    const downloaded = new Map<string, number>();
    for (const d of downloads) downloaded.set(d.mangaId, (downloaded.get(d.mangaId) ?? 0) + 1);
    return { manga, downloaded };
  }, []);
  useEffect(() => {
    refreshInBackground();
    const onVisible = () => document.visibilityState === 'visible' && refreshInBackground();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, []);

  return useMemo(() => {
    if (!base) return undefined;
    return base.manga.map((m) => {
      const ids = [m.id, ...(m.merged ?? [])];
      const e: LibraryEntry = { manga: m, total: 0, unread: 0, read: 0, bookmarks: 0, downloaded: 0, started: false, lastRead: 0, latestUpload: 0, latestFetch: 0 };
      for (const id of ids) {
        const s = stats.get(id);
        if (s) {
          e.total += s.total;
          e.unread += s.unread;
          e.bookmarks += s.bookmarks;
          e.started ||= s.started;
          e.lastRead = Math.max(e.lastRead, s.lastRead);
          e.latestUpload = Math.max(e.latestUpload, s.latestUpload);
          e.latestFetch = Math.max(e.latestFetch, s.latestFetch);
        }
        e.downloaded += base.downloaded.get(id) ?? 0;
      }
      e.read = e.total - e.unread;
      if (m.sourceId === '0') e.downloaded = e.total;
      return e;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, version]);
}

/** The chapters of library entries, read when needed (continue reading, downloads), not kept with the library. */
export async function entryChapters(manga: Manga): Promise<Chapter[]> {
  return db.chapters
    .where('mangaId')
    .anyOf([manga.id, ...(manga.merged ?? [])])
    .toArray();
}
