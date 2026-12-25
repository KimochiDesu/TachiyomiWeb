// Up next: series of your library you want to read or watch next, in your order. The place in the list is a field of the
// series itself, so it syncs with it.
import { db, displayTitle } from '../db';
import { animePath } from './anime';
import { coverRef } from './images';
import { mangaPath } from './routes';
import { toast } from './store';

export interface UpNext {
  kind: 'manga' | 'anime';
  id: string;
  title: string;
  cover?: string;
  to: string;
  /** when it was added, or where it was moved to */
  place: number;
}

export async function loadUpNext(): Promise<UpNext[]> {
  const manga = await db.manga.where('favorite').equals(1).filter((m) => !!m.queued).toArray();
  const anime = await db.anime.where('favorite').equals(1).filter((a) => !!a.queued).toArray();
  return [
    ...manga.map((m): UpNext => ({ kind: 'manga', id: m.id, title: displayTitle(m), cover: coverRef(m), to: mangaPath(m.id), place: m.queued! })),
    ...anime.map((a): UpNext => ({ kind: 'anime', id: a.id, title: a.title, cover: a.thumbnailUrl, to: animePath(a.id), place: a.queued! })),
  ].sort((a, b) => a.place - b.place);
}

export const setPlace = (kind: 'manga' | 'anime', id: string, place: number) => (kind === 'manga' ? db.manga : db.anime).update(id, { queued: place });

export async function toggleUpNext(kind: 'manga' | 'anime', id: string, queued: number | undefined) {
  await setPlace(kind, id, queued ? 0 : Date.now());
  toast(queued ? 'Taken off Up next' : 'Added to Up next: see More');
}
