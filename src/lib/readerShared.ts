// What the manga reader and the novel reader both do.
import { useEffect, useRef } from 'react';
import { db, type Chapter, type Manga } from '../db';
import { getSource } from '../sources';
import { getSettings } from '../settings';
import { withoutDuplicates } from './chapterVersions';
import { getMangaChapters, readingOrder, refreshManga } from './library';

/** Fetch the entry's chapter list again and find this chapter in it: by link, else by number. */
export async function refreshChapterFor(m: Manga, ch: Chapter): Promise<Chapter | undefined> {
  const owner = ch.mangaId === m.id ? m : await db.manga.get(ch.mangaId);
  if (!owner || !getSource(owner.sourceId)) return undefined;
  await refreshManga(owner, { details: false });
  const same = await db.chapters.get(ch.id);
  if (same) return same;
  if (ch.chapterNumber < 0) return undefined;
  const list = await db.chapters.where('mangaId').equals(owner.id).toArray();
  const twins = list.filter((c) => c.chapterNumber === ch.chapterNumber);
  return twins.find((c) => (c.scanlator ?? '') === (ch.scanlator ?? '')) ?? twins[0];
}

/** A chapter with the entry it's read in and that one's chapters, oldest first. */
export async function openChapter(chapterId: string) {
  const chapter = await db.chapters.get(chapterId);
  if (!chapter) throw new Error('Chapter not found');
  // a merged chapter belongs to its own entry, but navigation follows the library entry it's merged into
  const manga = (await db.manga.filter((x) => !!x.merged?.includes(chapter.mangaId)).first()) ?? (await db.manga.get(chapter.mangaId));
  if (!manga) throw new Error('Entry not found');
  return { chapter, manga, order: readingOrder(manga, await getMangaChapters(manga)) };
}

export async function recordHistory(ch: Chapter) {
  if (getSettings().incognito) return;
  const prev = await db.history.get(ch.id);
  await db.history.put({ chapterId: ch.id, mangaId: ch.mangaId, lastRead: Date.now(), timeRead: prev?.timeRead ?? 0 });
}

/** Counts the time a chapter is open, in the history. Returns when counting began, to begin again. */
export function useReadingTime(chapterId: string, incognito: boolean) {
  const openedAt = useRef(Date.now());
  useEffect(() => {
    const flush = () => {
      if (incognito || !chapterId) return;
      const elapsed = Date.now() - openedAt.current;
      openedAt.current = Date.now();
      if (elapsed > 1000 && elapsed < 6 * 3600e3)
        db.history.get(chapterId).then((h) => h && db.history.update(chapterId, { timeRead: h.timeRead + elapsed, lastRead: Date.now() }));
    };
    const vis = () => (document.hidden ? flush() : (openedAt.current = Date.now()));
    document.addEventListener('visibilitychange', vis);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      flush();
    };
  }, [chapterId, incognito]);
  return openedAt;
}

export function useKeepScreenOn(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | undefined;
    const req = () => navigator.wakeLock.request('screen').then((l) => (lock = l)).catch(() => {});
    req();
    const vis = () => !document.hidden && req();
    document.addEventListener('visibilitychange', vis);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      lock?.release().catch(() => {});
    };
  }, [on]);
}

/** The chapter before or after one, as the settings want: other versions of it are passed over, and read ones going on. */
export function neighbourOf(order: Chapter[], c: Chapter | undefined, dir: 1 | -1) {
  const st = getSettings();
  const list = c && st.skipDuplicates ? withoutDuplicates(order, c) : order;
  const i0 = c ? list.findIndex((x) => x.id === c.id) : -1;
  if (i0 < 0) return undefined;
  for (let i = i0 + dir; i >= 0 && i < list.length; i += dir) {
    if (!st.skipRead || !list[i].read || dir === -1) return list[i];
  }
  return undefined;
}
