import { db, pageId, type Chapter, type Manga } from '../db';
import { getSettings } from '../settings';
import { getSource } from '../sources';
import { proxied } from './net';
import { createStore, errorMessage, toast } from './store';

export const downloaderState = createStore<{ paused: boolean; active?: string; waiting?: boolean }>({ paused: false });

// ---- only on Wi-Fi ----
const connection = (navigator as { connection?: EventTarget & { type?: string } }).connection;
/** Chrome on Android says what it's connected with; other browsers don't. */
export const knowsConnection = connection?.type !== undefined;
let anyway = false;
/** On mobile data, with downloads set to wait for Wi-Fi. */
export const waitsForWifi = () => getSettings().wifiOnly && !anyway && connection?.type === 'cellular';
connection?.addEventListener('change', () => processQueue());
/** This time also on mobile data (until the page is closed). */
export function downloadAnyway() {
  anyway = true;
  processQueue();
}

export async function enqueueDownloads(chapters: Chapter[]) {
  const now = Date.now();
  const existing = await db.downloads.bulkGet(chapters.map((c) => c.id));
  const add = chapters
    .filter((c, i) => {
      if (c.mangaId.startsWith('0::')) return false; // local source is always on device
      const d = existing[i];
      return !d || d.status === 'error';
    })
    .map((c, i) => ({
      chapterId: c.id,
      mangaId: c.mangaId,
      status: 'queued' as const,
      progress: 0,
      total: 0,
      queuedAt: now + i,
    }));
  if (!add.length) return;
  await db.downloads.bulkPut(add);
  processQueue();
}

export async function cancelDownload(chId: string) {
  await deleteDownloads([chId]);
}

export async function deleteDownloads(chIds: string[]) {
  const ids = chIds.filter((id) => !id.startsWith('0::'));
  if (!ids.length) return;
  await db.transaction('rw', [db.downloads, db.pages], async () => {
    await db.downloads.bulkDelete(ids);
    await db.pages.where('chapterId').anyOf(ids).delete();
  });
}

export async function clearQueue() {
  const queued = await db.downloads.where('status').anyOf('queued', 'error', 'downloading', 'paused').primaryKeys();
  await deleteDownloads(queued);
}

export function pauseDownloads(paused: boolean) {
  downloaderState.set((s) => ({ ...s, paused }));
  if (!paused) processQueue();
}

export async function reorderQueue(chIds: string[]) {
  const base = Date.now() - chIds.length - 1e9;
  await db.transaction('rw', db.downloads, async () => {
    for (let i = 0; i < chIds.length; i++) await db.downloads.update(chIds[i], { queuedAt: base + i });
  });
}

let running = false;
async function processQueue() {
  if (running) return;
  running = true;
  try {
    for (;;) {
      if (downloaderState.get().paused || waitsForWifi()) break;
      const next = await db.downloads.where('status').anyOf('queued', 'downloading').sortBy('queuedAt');
      const d = next[0];
      if (!d) break;
      downloaderState.set((s) => ({ ...s, active: d.chapterId }));
      try {
        await downloadChapter(d.chapterId);
      } catch (e) {
        if (await db.downloads.get(d.chapterId)) {
          await db.downloads.update(d.chapterId, { status: 'error', error: errorMessage(e) });
        }
      }
    }
  } finally {
    running = false;
    downloaderState.set((s) => ({ ...s, active: undefined, waiting: waitsForWifi() }));
  }
}

async function downloadChapter(chId: string) {
  const chapter = await db.chapters.get(chId);
  const manga = chapter && (await db.manga.get(chapter.mangaId));
  if (!chapter || !manga) {
    await db.downloads.delete(chId);
    return;
  }
  const source = getSource(manga.sourceId);
  if (!source) throw new Error('Source not installed');
  const urls = await source.getPageList(chapter.url);
  await db.downloads.update(chId, { status: 'downloading', total: urls.length, progress: 0 });
  let next = 0;
  let done = 0;
  const parallel = Math.max(1, Math.min(6, getSettings().parallelPages));
  const worker = async () => {
    while (next < urls.length) {
      const i = next++;
      const id = pageId(chId, i);
      if (await db.pages.get(id)) {
        done++;
        continue;
      }
      if (!(await db.downloads.get(chId))) throw new Error('cancelled');
      if (downloaderState.get().paused || waitsForWifi()) throw new Error('paused');
      const blob = await fetchImage(urls[i]);
      await db.pages.put({ id, chapterId: chId, index: i, blob });
      done++;
      if (await db.downloads.get(chId)) await db.downloads.update(chId, { progress: done });
    }
  };
  try {
    await Promise.all(Array.from({ length: parallel }, worker));
  } catch (e) {
    const msg = errorMessage(e);
    if (msg === 'cancelled') return;
    if (msg === 'paused') {
      await db.downloads.update(chId, { status: 'queued' });
      return;
    }
    throw e;
  }
  if (await db.downloads.get(chId)) await db.downloads.update(chId, { status: 'done', progress: urls.length });
}

async function fetchImage(url: string, tries = 3): Promise<Blob> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(proxied(url)!);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.blob();
    } catch (e) {
      if (attempt >= tries) throw e;
      await new Promise((r) => setTimeout(r, 800 * attempt));
    }
  }
}

/** Resume work that was interrupted by closing the page. */
export function resumeDownloads() {
  processQueue();
}

export async function downloadMangaChapters(manga: Manga, chapters: Chapter[]) {
  await enqueueDownloads(chapters);
  toast(`Queued ${chapters.length} chapter${chapters.length === 1 ? '' : 's'} of ${manga.custom?.title || manga.title}`);
}

// ---------------- Page sources for the reader ----------------

export async function isOnDevice(chId: string) {
  if (chId.startsWith('0::')) return true;
  const d = await db.downloads.get(chId);
  return d?.status === 'done';
}

/** Page references for a chapter: stored pages if downloaded/local, otherwise source urls. */
export async function getChapterPages(manga: Manga, chapter: Chapter): Promise<string[]> {
  if (await isOnDevice(chapter.id)) {
    const count = await db.pages.where('chapterId').equals(chapter.id).count();
    if (count) return Array.from({ length: count }, (_, i) => `idb-page:${pageId(chapter.id, i)}`);
  }
  if (getSettings().downloadedOnly && !chapter.id.startsWith('0::')) throw new Error('Downloaded only mode is on and this chapter is not downloaded');
  const source = getSource(chapter.mangaId.split('::')[0]);
  if (!source) throw new Error('Source not installed');
  return source.getPageList(chapter.url);
}
