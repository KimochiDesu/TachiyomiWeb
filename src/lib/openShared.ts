import { animePath, upsertAnime } from './anime';
import { upsertNetworkManga } from './library';
import { mangaPath } from './routes';
import type { SharedSeries } from './social';

/** The page of a series someone shared (it's made known to this browser first). */
export async function openShared(s: SharedSeries): Promise<string> {
  const series = { url: s.url, title: s.title, thumbnailUrl: s.thumbnailUrl, author: s.author } as any;
  return s.kind === 'anime' ? animePath((await upsertAnime(s.sourceId, series)).id) : mangaPath((await upsertNetworkManga(s.sourceId, series)).id);
}
