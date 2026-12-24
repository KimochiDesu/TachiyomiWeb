// What AniList knows about series (server/anilist.mjs): seasons, exact air times, trailers and characters.

export interface Show {
  id: number;
  url: string;
  title: string;
  english: string | null;
  /** every name it goes by, folded (foldTitle) */
  names: string[];
  cover: string | null;
  format: string | null;
  episodes: number | null;
  status: string;
  genres: string[];
  /** out of 100 */
  score: number | null;
  studio: string | null;
  description: string;
  /** a YouTube video's id */
  trailer: string | null;
  next: { at: number; episode: number } | null;
}
export interface Character {
  name: string;
  image: string | null;
  main: boolean;
  voice: { name: string; image: string | null; url: string } | null;
}
export interface Airing {
  at: number;
  episode: number;
  id: number;
  title: string;
  names: string[];
}

export const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'] as const;
export type Season = (typeof SEASONS)[number];

async function get<T>(path: string): Promise<T> {
  const r = await fetch(`/__anilist/${path}`);
  const data = await r.json().catch(() => ({ error: "This server can't ask AniList" }));
  if (!r.ok || data.error) throw new Error(data.error ?? `HTTP ${r.status}`);
  return data;
}
export const getSeason = (year: number, season: Season) => get<{ items: Show[] }>(`season?year=${year}&season=${season}`).then((r) => r.items);
export const getAiring = () => get<{ items: Airing[] }>('airing').then((r) => r.items);
export const getShow = (kind: 'anime' | 'manga', title: string) =>
  get<{ show: (Show & { characters: Character[] }) | null }>(`series?${new URLSearchParams({ kind, title })}`).then((r) => r.show);

/** As the server folds names, without what sources add to a title ("(Dub)"). */
export const foldTitle = (t: string) =>
  t
    .replace(/\s*[([](?:dub(?:bed)?|sub(?:bed)?|uncensored|official|tv)[)\]]/gi, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** "in 3 hours", "in 2 days", "3 hours ago" */
export function inText(at: number, now = Date.now()) {
  const min = Math.round(Math.abs(at - now) / 60e3);
  const [n, unit] = min < 60 ? [min, 'minute'] : min < 48 * 60 ? [Math.round(min / 60), 'hour'] : [Math.floor(min / 1440), 'day'];
  if (!n) return 'now';
  const text = `${n} ${unit}${n === 1 ? '' : 's'}`;
  return at > now ? `in ${text}` : `${text} ago`;
}

export const FORMAT: Record<string, string> = { TV: 'TV', TV_SHORT: 'TV short', MOVIE: 'Movie', SPECIAL: 'Special', OVA: 'OVA', ONA: 'Web series', MUSIC: 'Music video' };
export const seasonOf = (d: Date) => ({ year: d.getFullYear(), season: SEASONS[Math.floor(d.getMonth() / 3)] });
export function moveSeason(s: { year: number; season: Season }, by: number) {
  const n = s.year * 4 + SEASONS.indexOf(s.season) + by;
  return { year: Math.floor(n / 4), season: SEASONS[n % 4] };
}
export const seasonName = (s: { year: number; season: Season }) => `${s.season[0]}${s.season.slice(1).toLowerCase()} ${s.year}`;
