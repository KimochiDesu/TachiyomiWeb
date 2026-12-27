// Switching source: when a chapter or episode won't load (the site is down, changed or blocks the server), the same
// series is looked up on the other installed sources, and each close match is checked for that chapter or episode.
// It can then be read or watched there just this once, or the library entry moves there for good (as Migrate does).
import { isNovelSource } from './novels';
import { db, displayTitle, type Anime, type Chapter, type Episode, type Manga } from '../db';
import { getEnabledSources, sourceName } from '../sources';
import { animeSource, animeSourceName, animeSources, type SAnime } from '../sources/anime';
import type { SManga } from '../sources/types';
import { migrateAnime, refreshAnime, upsertAnime } from './anime';
import { getMangaChapters, migrateManga, refreshManga, upsertNetworkManga } from './library';
import { MIGRATE_OPTIONS, norm } from './migrateBroken';

const AT_ONCE = 3;
const SEARCH_TIMEOUT = 25_000;
const CHECK_TIMEOUT = 30_000;

export type Kind = 'manga' | 'anime';

export interface Alternative {
  key: string;
  sourceId: string;
  sourceName: string;
  hit: SManga | SAnime;
  /** the same title (ignoring case, spaces and punctuation) */
  exact: boolean;
  /** whether it has the chapter/episode: unknown until checked */
  has?: 'yes' | 'no' | 'checking' | 'error';
  /** the closest number it has, when it doesn't have the one asked for */
  newest?: number;
}

export interface SearchProgress {
  done: number;
  total: number;
  found: Alternative[];
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return Promise.race([p, new Promise<T>((_, fail) => setTimeout(() => fail(new Error('No answer in time')), ms))]);
}

/** How alike two titles are: 2 the same, 1 one contains the other, 0 not alike. */
function likeness(a: string, b: string) {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return 0;
  if (x === y) return 2;
  if (x.length > 3 && y.length > 3 && (x.includes(y) || y.includes(x))) return 1;
  return 0;
}

/**
 * Searches the other sources for `title` (and its other names, when given), a few at a time. Calls `onProgress` as
 * results come in; the best matches first.
 */
export async function findAlternatives(kind: Kind, titles: string[], skipSourceId: string, onProgress: (p: SearchProgress) => void, signal: AbortSignal) {
  const sources =
    kind === 'manga'
      ? getEnabledSources(isNovelSource(skipSourceId))
          .filter((s) => !s.isLocal && s.id !== skipSourceId)
          .map((s) => ({ id: s.id, name: sourceName(s.id), search: (q: string) => s.search(1, q, {}).then((r) => r.mangas as (SManga | SAnime)[]) }))
      : animeSources()
          .filter((s) => s.id !== skipSourceId)
          .map((s) => ({ id: s.id, name: animeSourceName(s.id), search: (q: string) => s.search(1, q, {}).then((r) => r.animes as (SManga | SAnime)[]) }));
  const wanted = [...new Set(titles.map((t) => t.trim()).filter(Boolean))];
  const found: Alternative[] = [];
  let done = 0;
  const report = () =>
    onProgress({
      done,
      total: sources.length,
      found: [...found].sort((a, b) => Number(b.exact) - Number(a.exact) || a.sourceName.localeCompare(b.sourceName)),
    });
  report();
  const queue = [...sources];
  const worker = async () => {
    for (let s = queue.shift(); s && !signal.aborted; s = queue.shift()) {
      try {
        const hits = await withTimeout(s.search(wanted[0]), SEARCH_TIMEOUT);
        let best: { hit: SManga | SAnime; score: number } | undefined;
        for (const h of hits) {
          if ((h as SAnime).fetchType === 'seasons') continue;
          const score = Math.max(...wanted.map((t) => likeness(t, h.title)));
          if (score > (best?.score ?? 0)) best = { hit: h, score };
          if (score === 2) break;
        }
        if (best && !signal.aborted) found.push({ key: `${s.id}:${best.hit.url}`, sourceId: s.id, sourceName: s.name, hit: best.hit, exact: best.score === 2 });
      } catch {
        // a source that fails or doesn't answer is left out
      }
      done++;
      if (!signal.aborted) report();
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, worker));
}

/** The numbers (chapter or episode) an alternative has, straight from its source. */
async function numbersOn(kind: Kind, alt: Alternative): Promise<number[]> {
  if (kind === 'manga') {
    const s = getEnabledSources(isNovelSource(alt.sourceId)).find((x) => x.id === alt.sourceId);
    if (!s) throw new Error('Source not installed');
    return (await withTimeout(s.getChapterList(alt.hit.url), CHECK_TIMEOUT)).map((c) => c.chapterNumber);
  }
  const s = animeSource(alt.sourceId);
  if (!s) throw new Error('Source not installed');
  const r = await withTimeout(s.getAnime(alt.hit.url, alt.hit.title, { details: false, episodes: true }), CHECK_TIMEOUT);
  return r.episodes.map((e) => e.episodeNumber);
}

/** Whether `alt` has number `n` (-1: any will do, the series page opens). */
export async function checkAlternative(kind: Kind, alt: Alternative, n: number): Promise<Pick<Alternative, 'has' | 'newest'>> {
  try {
    const numbers = (await numbersOn(kind, alt)).filter((x) => x >= 0);
    if (n < 0) return { has: numbers.length ? 'yes' : 'no' };
    if (numbers.some((x) => Math.abs(x - n) < 1e-6)) return { has: 'yes' };
    return { has: 'no', newest: numbers.length ? Math.max(...numbers) : undefined };
  } catch {
    return { has: 'error' };
  }
}

/** The titles to look for: the one shown, the source's own, and the edited one. */
export function titlesOf(kind: Kind, series: Manga | Anime) {
  return kind === 'manga' ? [displayTitle(series as Manga), series.title] : [series.title];
}

/**
 * Opens chapter `n` of `alt` (adding the entry, as browsing does), and when `move` is set moves the library entry
 * there with its progress and categories. Returns the chapter's id, or null when it isn't there (open the series).
 */
export async function switchManga(from: Manga, chapter: Pick<Chapter, 'chapterNumber' | 'name'>, alt: Alternative, move: boolean): Promise<{ seriesId: string; chapterId: string | null }> {
  const target = await upsertNetworkManga(alt.sourceId, alt.hit as SManga);
  await refreshManga(target, { details: !target.initialized, chapters: true });
  if (move && target.id !== from.id) await migrateManga(from, (await db.manga.get(target.id)) ?? target, MIGRATE_OPTIONS);
  const list = await getMangaChapters(target);
  const n = chapter.chapterNumber;
  const hit = (n >= 0 ? list.find((c) => Math.abs(c.chapterNumber - n) < 1e-6) : undefined) ?? list.find((c) => norm(c.name) === norm(chapter.name));
  return { seriesId: target.id, chapterId: hit?.id ?? null };
}

/** As switchManga, for an episode. */
export async function switchAnime(from: Anime, episode: Pick<Episode, 'episodeNumber' | 'name'>, alt: Alternative, move: boolean): Promise<{ seriesId: string; episodeId: string | null }> {
  const hit = alt.hit as SAnime;
  let target: Anime;
  if (move && from.favorite) target = await migrateAnime(from, alt.sourceId, hit);
  else {
    target = await upsertAnime(alt.sourceId, hit);
    await refreshAnime(target, { details: !target.initialized, episodes: true });
  }
  const list = await db.episodes.where('animeId').equals(target.id).toArray();
  const n = episode.episodeNumber;
  const ep = (n >= 0 ? list.find((e) => Math.abs(e.episodeNumber - n) < 1e-6) : undefined) ?? list.find((e) => norm(e.name) === norm(episode.name));
  return { seriesId: target.id, episodeId: ep?.id ?? null };
}
