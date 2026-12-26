// Made for you: what people recommend for the series you read and watch most. AniList gets their titles, one by one.
import { db } from '../db';
import { getLike, type Show } from './anilist';
import { readHistory, watchHistory } from './nsfw';

// AniList takes 30 questions a minute from a whole server
const SEEDS = 6;

/** The titles you opened most in the last half year, or ever when that's too few. */
async function mostOpened(kind: 'manga' | 'anime'): Promise<string[]> {
  const all = kind === 'manga' ? (await readHistory()).map((h) => ({ id: h.mangaId, at: h.lastRead })) : (await watchHistory()).map((h) => ({ id: h.animeId, at: h.lastWatched }));
  const count = (list: typeof all) => {
    const n = new Map<string, number>();
    for (const x of list) n.set(x.id, (n.get(x.id) ?? 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  };
  const lately = count(all.filter((x) => Date.now() - x.at < 183 * 864e5));
  const ids = lately.length >= 3 ? lately : count(all);
  // the source's own title: AniList doesn't know the one you gave it
  const series = await (kind === 'manga' ? db.manga : db.anime).bulkGet(ids.slice(0, SEEDS));
  return series.flatMap((s) => (s ? [s.title] : []));
}

export async function loadForYou(kind: 'manga' | 'anime'): Promise<{ title: string; items: Show[] }[]> {
  const titles = await mostOpened(kind);
  const got = await Promise.allSettled(titles.map((t) => getLike(kind, t)));
  const failed = got.find((g) => g.status === 'rejected');
  if (failed && !got.some((g) => g.status === 'fulfilled')) throw (failed as PromiseRejectedResult).reason;
  return got.flatMap((g, i) => (g.status === 'fulfilled' && g.value.length ? [{ title: titles[i], items: g.value }] : []));
}
