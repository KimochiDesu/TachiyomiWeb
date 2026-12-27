import { db, mangaId } from '../db';
import { LOCAL_SOURCE_ID } from '../sources/local';
import { animePath, upsertAnime } from './anime';
import { upsertNetworkManga } from './library';
import { mangaPath } from './routes';
import type { SharedSeries } from './social';

/** The page of a series someone shared (it's made known to this browser first). */
export async function openShared(s: SharedSeries): Promise<string> {
  if (s.kind === 'book') {
    const here = (await db.localSeries.toArray()).find((l) => l.books?.some((b) => s.books?.includes(b)));
    if (!here) throw new Error('This book isn’t in your library on this device');
    return mangaPath(mangaId(LOCAL_SOURCE_ID, here.url));
  }
  const series = { url: s.url, title: s.title, thumbnailUrl: s.thumbnailUrl, author: s.author } as any;
  return s.kind === 'anime' ? animePath((await upsertAnime(s.sourceId, series)).id) : mangaPath((await upsertNetworkManga(s.sourceId, series)).id);
}
