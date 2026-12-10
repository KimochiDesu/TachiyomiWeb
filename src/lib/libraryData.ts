import { useLiveQuery } from 'dexie-react-hooks';
import { db, type Chapter, type Manga } from '../db';

export interface LibraryEntry {
  manga: Manga;
  total: number;
  unread: number;
  read: number;
  bookmarks: number;
  downloaded: number;
  lastRead: number;
  latestUpload: number;
  latestFetch: number;
  chapters: Chapter[];
}

/** All library entries with their chapter statistics, kept live. */
export function useLibrary(): LibraryEntry[] | undefined {
  return useLiveQuery(async () => {
    const manga = await db.manga.where('favorite').equals(1).toArray();
    const ids = manga.flatMap((m) => [m.id, ...(m.merged ?? [])]);
    const [chapters, downloads, history] = await Promise.all([
      db.chapters.where('mangaId').anyOf(ids).toArray(),
      db.downloads.where('status').equals('done').toArray(),
      db.history.where('mangaId').anyOf(ids).toArray(),
    ]);
    const done = new Set(downloads.map((d) => d.chapterId));
    const byManga = new Map<string, Chapter[]>();
    for (const c of chapters) {
      if (!byManga.has(c.mangaId)) byManga.set(c.mangaId, []);
      byManga.get(c.mangaId)!.push(c);
    }
    const lastRead = new Map<string, number>();
    for (const h of history) lastRead.set(h.mangaId, Math.max(lastRead.get(h.mangaId) ?? 0, h.lastRead));
    return manga.map((m) => {
      const list = [m.id, ...(m.merged ?? [])].flatMap((id) => byManga.get(id) ?? []);
      let unread = 0,
        bookmarks = 0,
        downloaded = 0,
        latestUpload = 0,
        latestFetch = 0;
      for (const c of list) {
        if (!c.read) unread++;
        if (c.bookmark) bookmarks++;
        if (m.sourceId === '0' || done.has(c.id)) downloaded++;
        latestUpload = Math.max(latestUpload, c.dateUpload);
        latestFetch = Math.max(latestFetch, c.dateFetch);
      }
      const lr = Math.max(0, ...[m.id, ...(m.merged ?? [])].map((id) => lastRead.get(id) ?? 0));
      return {
        manga: m,
        total: list.length,
        unread,
        read: list.length - unread,
        bookmarks,
        downloaded,
        lastRead: lr,
        latestUpload,
        latestFetch,
        chapters: list,
      };
    });
  }, []);
}
