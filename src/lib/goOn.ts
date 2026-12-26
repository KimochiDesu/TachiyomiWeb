// "Go on here": what you were reading or watching on another device a little while ago (the history syncs).
import { db, displayTitle } from '../db';
import { watchPath } from './anime';
import { readerPath } from './routes';
import { shownNow } from './nsfw';

const KEY = 'openedHere';
const WITHIN_MS = 6 * 3600e3;

/** This device opened a chapter or an episode. */
export function openedHere(id: string) {
  localStorage.setItem(KEY, JSON.stringify({ id, at: Date.now() }));
}

/** Whether the newest thing in the history came from elsewhere: opened after what was opened here, and not long ago. */
export function fromElsewhere(newest: { id: string; at: number } | undefined, here: { id: string; at: number } | null, now: number) {
  if (!newest || now - newest.at > WITHIN_MS || newest.at > now + 60e3) return false;
  // nothing noted here yet: it could well be this device. Leaving a chapter notes its time once more, just after the next one was opened
  return !!here && newest.id !== here.id && newest.at > here.at + 10e3;
}

export interface GoOn {
  id: string;
  at: number;
  title: string;
  part: string;
  to: string;
}
export async function loadGoOn(): Promise<GoOn | null> {
  const shown = await shownNow();
  const h = await db.history.orderBy('lastRead').reverse().filter((x) => shown(x.mangaId)).first();
  const w = await db.animeHistory.orderBy('lastWatched').reverse().filter((x) => shown(x.animeId)).first();
  const read = h && (!w || h.lastRead >= w.lastWatched);
  const newest = read ? { id: h.chapterId, at: h.lastRead } : w && { id: w.episodeId, at: w.lastWatched };
  let here = null;
  try {
    here = JSON.parse(localStorage.getItem(KEY) ?? 'null');
  } catch {
    // as if nothing was opened here
  }
  if (!here) openedHere('');
  if (!newest || !fromElsewhere(newest, here, Date.now())) return null;
  if (read) {
    const c = await db.chapters.get(h.chapterId);
    // a series merged into another is shown as that one
    const m = (await db.manga.filter((x) => !!x.merged?.includes(h.mangaId)).first()) ?? (await db.manga.get(h.mangaId));
    return c && m ? { ...newest, title: displayTitle(m), part: c.name, to: readerPath(c.id) } : null;
  }
  const e = await db.episodes.get(w!.episodeId);
  const a = await db.anime.get(w!.animeId);
  return e && a ? { ...newest, title: a.title, part: e.name, to: watchPath(e.id) } : null;
}
