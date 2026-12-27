import {
  chapterId,
  db,
  DEFAULT_CHAPTER_SETTINGS,
  mangaId,
  MangaStatus,
  type Chapter,
  type ChapterSettings,
  type Manga,
  pageId,
} from '../db';
import { getSettings, setSettings } from '../settings';
import { getSource, localSource, sourceName } from '../sources';
import { isSourceCoverUrl, runnerCoverUrl } from '../sources/runner';
import type { SChapter, SManga } from '../sources/types';
import { chapterNum, recognizeChapterNumber } from './chapterNumber';
import { chapterVersions, withoutDuplicates } from './chapterVersions';
import { enqueueDownloads } from './downloads';
import { createStore, errorMessage, toast } from './store';
import { moveTrackLinks } from './tracking';
import { markLocalOnly } from './sync';

/**
 * Covers stored as direct links (from the old built-in MangaDex source, which used /proxy) load through the
 * source's extension on the server instead, like every other cover. Runs at start; the change syncs.
 */
export async function wrapDirectCoverUrls() {
  const direct = await db.manga.filter((m) => !!m.thumbnailUrl && isSourceCoverUrl(m.thumbnailUrl) && m.sourceId !== localSource.id).toArray();
  if (!direct.length) return;
  await db.transaction('rw', db.manga, async () => {
    for (const m of direct) await db.manga.update(m.id, { thumbnailUrl: runnerCoverUrl(m.sourceId, m.thumbnailUrl) });
  });
}

/*
 * A library cover that doesn't load is often an old address: sources move their covers to new image sites.
 * Its details are fetched again from the source (as the app's library update does with "update covers"),
 * which gives the current address. Once a day per entry at most, two at a time.
 */
const coverRepairs: Manga[] = [];
const coverQueued = new Set<string>();
let coverRepairsRunning = 0;
const COVER_REPAIR_KEY = 'tw.coverRepair.v1';
const DAY = 24 * 3600e3;
function coverTries(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(COVER_REPAIR_KEY) ?? '{}');
  } catch {
    return {};
  }
}
export function repairCover(manga: Manga) {
  if (manga.custom?.cover || manga.sourceId === localSource.id || !getSource(manga.sourceId)) return;
  if (coverQueued.has(manga.id) || Date.now() - (coverTries()[manga.id] ?? 0) < DAY) return;
  coverQueued.add(manga.id);
  coverRepairs.push(manga);
  pumpCoverRepairs();
}
function pumpCoverRepairs() {
  while (coverRepairsRunning < 2 && coverRepairs.length) {
    const m = coverRepairs.shift()!;
    // noted as tried when it starts (not when queued: a queue lost to a reload is tried again next time)
    const tries = coverTries();
    const now = Date.now();
    for (const [k, t] of Object.entries(tries)) if (now - t > DAY) delete tries[k];
    tries[m.id] = now;
    try {
      localStorage.setItem(COVER_REPAIR_KEY, JSON.stringify(tries));
    } catch {}
    coverRepairsRunning++;
    repairOneCover(m)
      .catch((e) => console.warn(`cover of ${m.title}:`, errorMessage(e)))
      .finally(() => {
        coverRepairsRunning--;
        coverQueued.delete(m.id);
        pumpCoverRepairs();
      });
  }
}

async function repairOneCover(m: Manga) {
  // the entry's details first: the usual case, a source that moved its covers
  const fresh = await refreshManga(m, { chapters: false })
    .then(() => db.manga.get(m.id))
    .catch(() => undefined);
  if (fresh && fresh.thumbnailUrl !== m.thumbnailUrl) return;
  // the entry's own link is dead too (the site moved): the same series found by its exact title gives the cover.
  // Only the cover is taken; the entry, its link and reading progress stay as they are.
  const source = getSource(m.sourceId);
  if (!source) return;
  const norm = (t: string) => t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const want = new Set([m.title, m.custom?.title].filter(Boolean).map((t) => norm(t!)));
  const page = await source.search(1, m.title, {});
  const hit = page.mangas.find((r) => want.has(norm(r.title)) && r.thumbnailUrl && r.thumbnailUrl !== m.thumbnailUrl);
  if (hit) await db.manga.update(m.id, { thumbnailUrl: hit.thumbnailUrl });
}

/** Insert or refresh a manga seen while browsing (like Tachiyomi's networkToLocalManga). */
export async function upsertNetworkManga(sourceId: string, s: SManga): Promise<Manga> {
  const id = mangaId(sourceId, s.url);
  const existing = await db.manga.get(id);
  if (existing) {
    if (!existing.favorite && (existing.title !== s.title || (s.thumbnailUrl && existing.thumbnailUrl !== s.thumbnailUrl))) {
      const patch = { title: s.title, thumbnailUrl: s.thumbnailUrl ?? existing.thumbnailUrl };
      await db.manga.update(id, patch);
      return { ...existing, ...patch };
    }
    return existing;
  }
  const m: Manga = {
    id,
    sourceId,
    url: s.url,
    title: s.title,
    author: s.author,
    artist: s.artist,
    description: s.description,
    genres: s.genres ?? [],
    status: s.status ?? MangaStatus.Unknown,
    thumbnailUrl: s.thumbnailUrl,
    favorite: 0,
    dateAdded: 0,
    lastUpdate: 0,
    lastFetched: 0,
    initialized: false,
    categories: [],
  };
  await db.manga.put(m);
  return m;
}

/** Sync a source's chapter list into the database. Returns newly found chapters. */
export async function syncChapters(manga: Manga, list: SChapter[]): Promise<Chapter[]> {
  const now = Date.now();
  const existing = await db.chapters.where('mangaId').equals(manga.id).toArray();
  // more likely a broken source than a series without chapters: what's read and bookmarked must not go with them
  if (!list.length && existing.length && manga.sourceId !== localSource.id) throw new Error('The source sent no chapters: yours are kept');
  const byUrl = new Map(existing.map((c) => [c.url, c]));
  const seen = new Set<string>();
  const toPut: Chapter[] = [];
  const added: Chapter[] = [];
  // chapters the source no longer lists: a source that changes its chapter links lists them again under new ones
  const listed = new Set(list.map((sc) => sc.url));
  const gone = existing.filter((c) => !listed.has(c.url));
  const moved = new Map<string, string>(); // old chapter id -> new chapter id
  list.forEach((sc, i) => {
    if (seen.has(sc.url)) return;
    seen.add(sc.url);
    const old = byUrl.get(sc.url);
    const ch: Chapter = {
      id: chapterId(manga.id, sc.url),
      mangaId: manga.id,
      url: sc.url,
      name: sc.name,
      scanlator: sc.scanlator,
      // sources that give no number: the one in the chapter's name, as the apps do
      chapterNumber: sc.chapterNumber >= 0 ? sc.chapterNumber : recognizeChapterNumber(sc.name, manga.title),
      dateUpload: sc.dateUpload || old?.dateUpload || now,
      // newer chapters get a slightly later fetch time so they sort first in Updates
      dateFetch: old?.dateFetch ?? now + (list.length - i),
      sourceOrder: i,
      read: old?.read ?? false,
      bookmark: old?.bookmark ?? false,
      lastPageRead: old?.lastPageRead ?? 0,
      externalUrl: sc.externalUrl,
    };
    // A re-uploaded chapter, or one whose link changed, keeps its read state, bookmark and page (Tachiyomi keeps read)
    if (!old && ch.chapterNumber >= 0) {
      const same = gone.filter((c) => c.chapterNumber === ch.chapterNumber && !moved.has(c.id));
      const twin = same.find((c) => (c.scanlator ?? '') === (ch.scanlator ?? '')) ?? same[0];
      if (twin) {
        moved.set(twin.id, ch.id);
        ch.read = twin.read;
        ch.bookmark = twin.bookmark;
        ch.lastPageRead = twin.lastPageRead;
        ch.dateFetch = twin.dateFetch;
      }
    }
    if (!old && ![...moved.values()].includes(ch.id)) added.push(ch);
    if (
      !old ||
      old.name !== ch.name ||
      old.scanlator !== ch.scanlator ||
      old.sourceOrder !== ch.sourceOrder ||
      old.chapterNumber !== ch.chapterNumber ||
      old.dateUpload !== ch.dateUpload
    )
      toPut.push(ch);
  });
  const removed = existing.filter((c) => !seen.has(c.url)).map((c) => c.id);
  await db.transaction('rw', db.chapters, db.history, db.pageMarks, async () => {
    if (toPut.length) await db.chapters.bulkPut(toPut);
    if (removed.length) await db.chapters.bulkDelete(removed);
    // reading history and page bookmarks follow a chapter to its new link
    for (const [from, to] of moved) {
      for (const p of await db.pageMarks.where('chapterId').equals(from).toArray()) {
        await db.pageMarks.delete(p.id);
        await db.pageMarks.put({ ...p, id: pageId(to, p.page), chapterId: to });
      }
      const h = await db.history.get(from);
      if (!h) continue;
      await db.history.delete(from);
      await db.history.put({ ...h, chapterId: to });
    }
  });
  return added;
}

/** Fetch details and chapters from the source. */
export async function refreshManga(manga: Manga, opts: { details?: boolean; chapters?: boolean } = {}) {
  const { details = true, chapters = true } = opts;
  const source = getSource(manga.sourceId);
  if (!source) throw new Error(`${sourceName(manga.sourceId)}: install it from Browse → Extensions`);
  let current = manga;
  if (details) {
    const d = await source.getMangaDetails(manga.url);
    const patch: Partial<Manga> = {
      title: d.title || manga.title,
      author: d.author,
      artist: d.artist,
      description: d.description,
      genres: d.genres ?? [],
      status: d.status ?? MangaStatus.Unknown,
      thumbnailUrl: d.thumbnailUrl ?? manga.thumbnailUrl,
      initialized: true,
      lastFetched: Date.now(),
    };
    await db.manga.update(manga.id, patch);
    current = { ...manga, ...patch };
  }
  let added: Chapter[] = [];
  if (chapters) {
    const list = await source.getChapterList(manga.url);
    added = await syncChapters(current, list);
    const patch: Partial<Manga> = { lastFetched: Date.now() };
    if (added.length && manga.initialized) patch.lastUpdate = Date.now();
    if (!manga.lastUpdate) patch.lastUpdate = Date.now();
    await db.manga.update(manga.id, patch);
  }
  return { manga: current, added };
}

export async function getMangaChapters(manga: Manga): Promise<Chapter[]> {
  const ids = [manga.id, ...(manga.merged ?? [])];
  const all = await db.chapters.where('mangaId').anyOf(ids).toArray();
  return all;
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function sortChapters(list: Chapter[], s: ChapterSettings = DEFAULT_CHAPTER_SETTINGS, merged = false): Chapter[] {
  const by = merged && s.sortBy === 'source' ? 'number' : s.sortBy;
  const cmp = (a: Chapter, b: Chapter) => {
    switch (by) {
      case 'source':
        return b.sourceOrder - a.sourceOrder; // ascending = oldest first
      case 'number':
        return a.chapterNumber - b.chapterNumber || a.dateUpload - b.dateUpload;
      case 'upload':
        return a.dateUpload - b.dateUpload;
      case 'alpha':
        return collator.compare(a.name, b.name);
    }
  };
  const sorted = [...list].sort(cmp);
  return s.desc ? sorted.reverse() : sorted;
}

/** Chapters in reading order (oldest first). */
export function readingOrder(manga: Manga, list: Chapter[]) {
  const s = manga.chapterSettings ?? DEFAULT_CHAPTER_SETTINGS;
  return sortChapters(list, { ...s, desc: false }, !!manga.merged?.length);
}

export function nextUnread(manga: Manga, list: Chapter[]): Chapter | undefined {
  let order = readingOrder(manga, list);
  if (getSettings().skipDuplicates) {
    // a chapter read in one version is read; the others follow the scanlator read last
    const last = order.filter((c) => c.read || c.lastPageRead > 0).at(-1);
    const read = new Set(
      chapterVersions(order)
        .filter((g) => g.some((c) => c.read))
        .flatMap((g) => g.map((c) => c.id)),
    );
    const started = order.find((c) => !read.has(c.id) && c.lastPageRead > 0);
    if (started) return started;
    if (last) order = withoutDuplicates(order, last);
    return order.find((c) => !read.has(c.id));
  }
  const started = order.find((c) => !c.read && c.lastPageRead > 0);
  return started ?? order.find((c) => !c.read);
}

export async function setFavorite(manga: Manga, favorite: boolean, categories?: number[]) {
  if (favorite) {
    await db.manga.update(manga.id, { favorite: 1, dateAdded: Date.now(), categories: categories ?? manga.categories ?? [] });
    if (!manga.initialized || !(await db.chapters.where('mangaId').equals(manga.id).count())) {
      refreshManga({ ...manga, favorite: 1 }).catch(() => {});
    }
  } else {
    await db.manga.update(manga.id, { favorite: 0, categories: [], leftCategories: manga.categories ?? [] });
  }
}

export async function setMangaCategories(ids: string[], categories: number[]) {
  await db.transaction('rw', db.manga, async () => {
    for (const id of ids) await db.manga.update(id, { categories });
  });
}

export async function markChapters(ids: string[], patch: Partial<Pick<Chapter, 'read' | 'bookmark'>>) {
  await db.transaction('rw', db.chapters, async () => {
    for (const id of ids) {
      const p: Partial<Chapter> = { ...patch };
      if (patch.read === false) p.lastPageRead = 0;
      await db.chapters.update(id, p);
    }
  });
  if (patch.read && getSettings().removeAfterRead) {
    const { deleteDownloads } = await import('./downloads');
    await deleteDownloads(ids);
  }
}

export async function markMangaRead(mangaIds: string[], read: boolean) {
  const chapters = await db.chapters.where('mangaId').anyOf(mangaIds).toArray();
  await markChapters(
    chapters.map((c) => c.id),
    { read },
  );
}

export async function updateChapterSettings(manga: Manga, patch: Partial<ChapterSettings>) {
  await db.manga.update(manga.id, { chapterSettings: { ...(manga.chapterSettings ?? DEFAULT_CHAPTER_SETTINGS), ...patch } });
}

/** Takes series out of the library, and offers to put them back as they were. */
export async function removeFromLibrary(list: Manga[]) {
  await db.transaction('rw', db.manga, async () => {
    for (const m of list) await db.manga.update(m.id, { favorite: 0, categories: [], leftCategories: m.categories ?? [] });
  });
  toast(list.length === 1 ? 'Removed from library' : `Removed ${list.length} series`, {
    label: 'Undo',
    run: () =>
      void db.transaction('rw', db.manga, async () => {
        for (const m of list) await db.manga.update(m.id, { favorite: 1, categories: m.categories, dateAdded: m.dateAdded });
      }),
  });
}

/** Remove everything about non-library manga (Settings → Data → Clear database). */
export async function clearNonLibrary(): Promise<number> {
  const victims = await db.manga.where('favorite').equals(0).primaryKeys();
  // keep entries merged into library manga
  const favs = await db.manga.where('favorite').equals(1).toArray();
  const keep = new Set(favs.flatMap((m) => m.merged ?? []));
  // and those with bookmarked pages
  for (const p of await db.pageMarks.toArray()) keep.add(p.mangaId).add(p.chapterId.split('||')[0]);
  const del = victims.filter((id) => !keep.has(id));
  await db.transaction('rw', [db.manga, db.chapters, db.history, db.covers], async () => {
    markLocalOnly(); // a clean-up of this device's cache, not something other devices should copy
    await db.chapters.where('mangaId').anyOf(del).delete();
    await db.history.where('mangaId').anyOf(del).delete();
    await db.covers.bulkDelete(del.map((id) => `custom:${id}`));
    await db.manga.bulkDelete(del);
  });
  return del.length;
}

// ---------------- Library update ----------------

export interface UpdateState {
  running: boolean;
  current?: string;
  done: number;
  total: number;
  newChapters: number;
  errors: { title: string; error: string }[];
}
export const libraryUpdate = createStore<UpdateState>({ running: false, done: 0, total: 0, newChapters: 0, errors: [] });
let cancelUpdate = false;

export function cancelLibraryUpdate() {
  cancelUpdate = true;
}

let updateStarting = false;
export async function updateLibrary(categoryId?: number, opts: { quiet?: boolean } = {}) {
  if (libraryUpdate.get().running || updateStarting) return;
  updateStarting = true;
  try {
    await runLibraryUpdate(categoryId, opts.quiet);
  } finally {
    updateStarting = false;
  }
}

async function runLibraryUpdate(categoryId: number | undefined, quiet = false) {
  const st = getSettings();
  let list = await db.manga.where('favorite').equals(1).toArray();
  if (categoryId !== undefined) {
    list = list.filter((m) => (categoryId === 0 ? !m.categories.length : m.categories.includes(categoryId)));
  } else if (st.updateCategories.length) {
    list = list.filter((m) =>
      m.categories.length ? m.categories.some((c) => st.updateCategories.includes(c)) : st.updateCategories.includes(0),
    );
  }
  const counts = new Map<string, { unread: number; read: number }>();
  if (st.updateSkipUnread || st.updateSkipNotStarted) {
    const chapters = await db.chapters.where('mangaId').anyOf(list.map((m) => m.id)).toArray();
    for (const c of chapters) {
      const v = counts.get(c.mangaId) ?? { unread: 0, read: 0 };
      c.read ? v.read++ : v.unread++;
      counts.set(c.mangaId, v);
    }
  }
  // smart update: series not read (nor added) in the last N months aren't checked, to spare the sources and this
  // server; their page still refreshes when opened
  let recent: Set<string> | undefined;
  if (st.updateReadWithinMonths > 0) {
    const since = Date.now() - st.updateReadWithinMonths * 30 * 864e5;
    recent = new Set(list.filter((m) => m.dateAdded >= since).map((m) => m.id));
    await db.history.where('lastRead').aboveOrEqual(since).each((h) => void recent!.add(h.mangaId));
  }
  list = list.filter((m) => {
    if (!getSource(m.sourceId) || m.sourceId === '0') return m.sourceId === '0';
    if (recent && !recent.has(m.id)) return false;
    if (st.updateSkipCompleted && (m.custom?.status ?? m.status) === MangaStatus.Completed) return false;
    const c = counts.get(m.id);
    if (st.updateSkipUnread && c && c.unread > 0) return false;
    if (st.updateSkipNotStarted && (!c || c.read === 0)) return false;
    return true;
  });
  // what was read most lately goes first, so its new chapters show up first
  const lastRead = new Map<string, number>();
  await db.history.where('mangaId').anyOf(list.map((m) => m.id)).each((h) => {
    if (h.lastRead > (lastRead.get(h.mangaId) ?? 0)) lastRead.set(h.mangaId, h.lastRead);
  });
  if (quiet && categoryId === undefined && st.updateByRhythm) list = await dueByRhythm(list, lastRead);
  list.sort((a, b) => (lastRead.get(b.id) ?? 0) - (lastRead.get(a.id) ?? 0) || a.title.localeCompare(b.title));

  cancelUpdate = false;
  libraryUpdate.set({ running: true, done: 0, total: list.length, newChapters: 0, errors: [] });
  const newOnes: Chapter[] = [];
  for (const m of list) {
    if (cancelUpdate) break;
    libraryUpdate.set((s) => ({ ...s, current: m.custom?.title || m.title }));
    try {
      const { added } = await refreshManga(m, { details: !m.initialized || Date.now() - m.lastFetched > 7 * 864e5 });
      if (m.initialized) newOnes.push(...added);
      libraryUpdate.set((s) => ({ ...s, newChapters: s.newChapters + (m.initialized ? added.length : 0) }));
    } catch (e) {
      libraryUpdate.set((s) => ({ ...s, errors: [...s.errors, { title: m.title, error: errorMessage(e) }] }));
    }
    libraryUpdate.set((s) => ({ ...s, done: s.done + 1 }));
  }
  setSettings({ lastLibraryUpdate: Date.now() });
  const final = libraryUpdate.get();
  libraryUpdate.set({ ...final, running: false, current: undefined });
  if (st.downloadNewChapters && newOnes.length) enqueueDownloads(newOnes);
  if (quiet && !final.newChapters) return;
  if (!list.length) return void toast('Nothing to update');
  toast(
    cancelUpdate
      ? 'Library update cancelled'
      : final.newChapters
        ? `Library updated: ${final.newChapters} new chapter${final.newChapters === 1 ? '' : 's'}`
        : `Library updated${final.errors.length ? `, ${final.errors.length} failed` : ''}`,
  );
}

/**
 * For automatic updates: the series due a check. Each one is checked about as often as its chapters come out
 * (half the usual gap between its last chapters, from 12 hours to a week); series read in the last 3 days, new
 * ones and those without dates are always checked.
 */
async function dueByRhythm(list: Manga[], lastRead: Map<string, number>) {
  const now = Date.now();
  const HOUR = 3600e3;
  const due: Manga[] = [];
  for (const m of list) {
    if (!m.initialized || !m.lastFetched || now - (lastRead.get(m.id) ?? 0) < 3 * 24 * HOUR) {
      due.push(m);
      continue;
    }
    const dates = (await db.chapters.where('mangaId').equals(m.id).toArray())
      .map((c) => c.dateUpload)
      .filter((d) => d > 0)
      .sort((a, b) => b - a)
      .slice(0, 6);
    const gaps = dates.slice(1).map((d, i) => dates[i] - d).filter((g) => g > HOUR).sort((a, b) => a - b);
    if (!gaps.length) {
      due.push(m);
      continue;
    }
    const usual = gaps[Math.floor(gaps.length / 2)];
    const wait = Math.min(7 * 24 * HOUR, Math.max(12 * HOUR, usual / 2));
    if (now - m.lastFetched >= wait) due.push(m);
  }
  return due;
}

/** Run the update on launch when the update interval has elapsed. */
export function maybeAutoUpdate() {
  const { updateInterval, lastLibraryUpdate } = getSettings();
  if (!updateInterval) return;
  if (Date.now() - lastLibraryUpdate > updateInterval * 3600e3) {
    setTimeout(async () => {
      // when the server updates the library itself, this browser has nothing to add
      const server = await import('./serverUpdates').then((m) => m.getServerUpdates());
      if (server?.enabled) return;
      updateLibrary(undefined, { quiet: true });
    }, 4000);
  }
}

// ---------------- Migration (SY) ----------------

export interface MigrateOptions {
  chapters: boolean;
  categories: boolean;
  customInfo: boolean;
  deleteDownloads: boolean;
  removeOld: boolean; // migrate (true) vs copy (false)
}

/**
 * Read state, bookmarks and history of one entry onto another, chapter by chapter number (the number in the
 * chapter's name when its source gives none). Returns how many chapters were marked.
 */
export async function copyReadProgress(from: Manga, to: Manga): Promise<number> {
  const fromChapters = await db.chapters.where('mangaId').equals(from.id).toArray();
  const toChapters = await db.chapters.where('mangaId').equals(to.id).toArray();
  const numFrom = (c: Chapter) => chapterNum(c, from.title);
  const numTo = (c: Chapter) => chapterNum(c, to.title);
  const maxRead = Math.max(-1, ...fromChapters.filter((c) => c.read).map(numFrom));
  const bookmarked = new Set(fromChapters.filter((c) => c.bookmark).map(numFrom));
  const updates = toChapters
    .filter((c) => numTo(c) >= 0 && ((numTo(c) <= maxRead && !c.read) || (bookmarked.has(numTo(c)) && !c.bookmark)))
    .map((c) => ({ ...c, read: c.read || numTo(c) <= maxRead, bookmark: c.bookmark || bookmarked.has(numTo(c)) }));
  await db.chapters.bulkPut(updates);
  // move history to the chapter with the same number
  const hist = await db.history.where('mangaId').equals(from.id).toArray();
  for (const h of hist) {
    const oldCh = fromChapters.find((c) => c.id === h.chapterId);
    const newCh = oldCh && toChapters.find((c) => numTo(c) === numFrom(oldCh));
    if (newCh) await db.history.put({ ...h, chapterId: newCh.id, mangaId: to.id });
  }
  return updates.length;
}

export async function migrateManga(from: Manga, to: Manga, opts: MigrateOptions) {
  const { manga: target } = await refreshManga(to);
  const fromChapters = await db.chapters.where('mangaId').equals(from.id).toArray();
  if (opts.chapters) await copyReadProgress(from, target);
  await db.manga.update(target.id, {
    favorite: 1,
    dateAdded: from.dateAdded || Date.now(),
    categories: opts.categories ? from.categories : [],
    custom: opts.customInfo ? from.custom : target.custom,
    readingMode: from.readingMode,
    chapterSettings: from.chapterSettings,
    notes: from.notes || target.notes,
    queued: from.queued || target.queued,
  });
  if (opts.customInfo && from.custom?.cover) {
    const cover = await db.covers.get(`custom:${from.id}`);
    if (cover) await db.covers.put({ id: `custom:${target.id}`, blob: cover.blob });
  }
  if (opts.deleteDownloads) {
    const { deleteDownloads } = await import('./downloads');
    await deleteDownloads(fromChapters.map((c) => c.id));
  }
  if (opts.removeOld) await db.manga.update(from.id, { favorite: 0, categories: [], leftCategories: from.categories ?? [] });
  await moveTrackLinks('manga', from.id, target.id);
}
