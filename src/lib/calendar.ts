// The release calendar: when each series in the library is likely to have its next chapter or episode, from how often
// it has come out so far (the typical gap between its recent release days). Only a guess: series that ended, are on
// hiatus, haven't come out for a long while or have too few dated releases are left out. For anime that airs within a
// week, AniList knows the exact times: those replace the guess.
import { db, MangaStatus } from '../db';
import { foldTitle, getAiring } from './anilist';

export const DAY = 864e5;
const LOOK_BACK = 12; // release days used for the gap
const MIN_RELEASES = 3;
const MAX_GAP = 60; // days
const ENDED = new Set([MangaStatus.Completed, MangaStatus.Cancelled, MangaStatus.PublishingFinished, MangaStatus.Licensed, MangaStatus.OnHiatus]);

export const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export interface Upcoming {
  kind: 'manga' | 'anime';
  id: string;
  title: string;
  cover?: string;
  /** typical days between releases */
  interval: number;
  /** the day of the latest release */
  last: number;
  /** the latest chapter or episode number, when known */
  lastNumber: number;
  /** how many releases the guess is from */
  releases: number;
  /** anime: when its episodes air, from two days ago to a week from now (soonest first) */
  exact?: { at: number; episode: number }[];
}

/** The typical gap in days between release days, and the last one; null when there's too little to go on. */
export function releasePattern(dates: number[]): { interval: number; last: number; releases: number } | null {
  const days = [...new Set(dates.filter((t) => t > 0).map(startOfDay))].sort((a, b) => a - b).slice(-LOOK_BACK);
  if (days.length < MIN_RELEASES) return null;
  const gaps = days
    .slice(1)
    .map((d, i) => Math.round((d - days[i]) / DAY))
    .filter((g) => g > 0)
    .sort((a, b) => a - b);
  if (!gaps.length) return null;
  const interval = gaps[Math.floor(gaps.length / 2)];
  if (interval > MAX_GAP) return null;
  return { interval: Math.max(1, interval), last: days[days.length - 1], releases: days.length };
}

/** Whether a series is still worth showing: not more than three releases (and three weeks) late. */
const stillComing = (u: { interval: number; last: number }, now: number) => now - u.last <= Math.max(3 * u.interval, 21) * DAY;

/** The expected release days of `u` from `from` up to `to` (start-of-day times). */
export function releaseDays(u: Pick<Upcoming, 'interval' | 'last' | 'exact'>, from: number, to: number): number[] {
  if (u.exact?.length) {
    const days = [...new Set(u.exact.map((x) => startOfDay(x.at)))];
    const last = days[days.length - 1];
    return [...days.filter((d) => d >= from && d <= to), ...releaseDays({ interval: u.interval, last }, Math.max(from, last + DAY), to)];
  }
  const out: number[] = [];
  let k = Math.max(1, Math.ceil((from - u.last) / (u.interval * DAY)));
  for (let t = u.last + k * u.interval * DAY; t <= to && out.length < 62; k++, t = u.last + k * u.interval * DAY) out.push(startOfDay(t + DAY / 2));
  return out;
}

/** The next one from today on. */
export const nextRelease = (u: Pick<Upcoming, 'interval' | 'last' | 'exact'>) => releaseDays(u, startOfDay(Date.now()), Date.now() + 400 * DAY)[0];

const dateOf = (x: { dateUpload: number; dateFetch: number }) => x.dateUpload || x.dateFetch;

export async function loadUpcoming(): Promise<Upcoming[]> {
  const now = Date.now();
  const out: Upcoming[] = [];
  const manga = (await db.manga.where('favorite').equals(1).toArray()).filter((m) => !ENDED.has(m.custom?.status ?? m.status));
  if (manga.length) {
    const byManga = new Map<string, { dates: number[]; top: number }>();
    await db.chapters
      .where('mangaId')
      .anyOf(manga.map((m) => m.id))
      .each((c) => {
        const e = byManga.get(c.mangaId) ?? { dates: [], top: -1 };
        e.dates.push(dateOf(c));
        if (c.chapterNumber > e.top) e.top = c.chapterNumber;
        byManga.set(c.mangaId, e);
      });
    for (const m of manga) {
      const e = byManga.get(m.id);
      const p = e && releasePattern(e.dates);
      if (!p || !stillComing(p, now)) continue;
      out.push({ kind: 'manga', id: m.id, title: m.custom?.title || m.title, cover: m.custom?.cover ? `idb-cover:custom:${m.id}` : m.thumbnailUrl, ...p, lastNumber: e.top });
    }
  }
  const shows = (await db.anime.where('favorite').equals(1).toArray()).filter((a) => a.fetchType !== 'seasons');
  // without AniList (an older server, or it's down) the guess stays
  const byName = new Map<string, { at: number; episode: number }[]>();
  if (shows.length) for (const x of await getAiring().catch(() => [])) for (const n of x.names) byName.set(n, [...(byName.get(n) ?? []), { at: x.at, episode: x.episode }]);
  const exactOf = (title: string) => byName.get(foldTitle(title));
  const anime = shows.filter((a) => !ENDED.has(a.status) || exactOf(a.title));
  if (anime.length) {
    const byAnime = new Map<string, { dates: number[]; top: number }>();
    await db.episodes
      .where('animeId')
      .anyOf(anime.map((a) => a.id))
      .each((ep) => {
        const e = byAnime.get(ep.animeId) ?? { dates: [], top: -1 };
        e.dates.push(dateOf(ep));
        if (ep.episodeNumber > e.top) e.top = ep.episodeNumber;
        byAnime.set(ep.animeId, e);
      });
    for (const a of anime) {
      const e = byAnime.get(a.id);
      const p = e && releasePattern(e.dates);
      const exact = exactOf(a.title);
      if (!exact && (!p || !stillComing(p, now))) continue;
      out.push({ kind: 'anime', id: a.id, title: a.title, cover: a.thumbnailUrl, ...(p ?? { interval: 7, last: 0, releases: 0 }), lastNumber: e?.top ?? -1, exact });
    }
  }
  return out;
}

export function intervalText(days: number) {
  if (days === 1) return 'daily';
  if (days === 7) return 'weekly';
  if (days === 14) return 'every 2 weeks';
  if (days % 7 === 0) return `every ${days / 7} weeks`;
  if (days >= 28 && days <= 31) return 'monthly';
  return `every ${days} days`;
}
