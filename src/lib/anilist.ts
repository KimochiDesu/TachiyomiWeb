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
  id: number | null;
  name: string;
  image: string | null;
  main: boolean;
  voice: { id: number; name: string; image: string | null; url: string } | null;
}
export type SeriesShow = Show & {
  characters: Character[];
  /** how many series of the same story it has (prequels, sequels, side stories…) */
  related?: number;
};
/** A series in a list: a watch order, or a voice actor's roles */
export interface Entry {
  id: number;
  kind: 'manga' | 'anime';
  url: string;
  title: string;
  english: string | null;
  names: string[];
  cover: string | null;
  format: string | null;
  status: string;
  episodes: number | null;
  chapters: number | null;
  year: number | null;
}
export interface Voice {
  name: string;
  image: string | null;
  url: string;
  /** the best known first */
  roles: { character: string; image: string | null; show: Entry }[];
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
  get<{ show: SeriesShow | null }>(`series?${new URLSearchParams({ kind, title })}`).then((r) => r.show);

/** Series that have all of these genres and tags, the best known first */
export const findShows = (kind: 'anime' | 'manga', tags: string[]) => get<{ items: Show[] }>(`find?${new URLSearchParams({ kind, tags: tags.join(',') })}`).then((r) => r.items);
export type Chart = 'trending' | 'top' | 'popular' | 'soon' | 'gems' | 'short';
/** year: for 'top' and 'popular' only */
export const getChart = (kind: 'anime' | 'manga', list: Chart, year?: string) =>
  get<{ items: Show[] }>(`chart?${new URLSearchParams({ kind, list, ...(year && { year }) })}`).then((r) => r.items);
/** What people who liked it recommend, the most agreed on first */
export const getLike = (kind: 'anime' | 'manga', title: string) => get<{ items: Show[] }>(`like?${new URLSearchParams({ kind, title })}`).then((r) => r.items);
export const getStudio = (name: string) => get<{ studio: { name: string; url: string; works: Entry[] } | null }>(`studio?${new URLSearchParams({ name })}`).then((r) => r.studio);
export interface Review {
  id: number;
  by: string;
  summary: string;
  about: CharacterCard['about'];
  /** out of 100 */
  score: number | null;
  helpful: number;
  votes: number;
  at: number;
  url: string;
}
export const getReviews = (id: number) => get<{ items: Review[] }>(`reviews?id=${id}`).then((r) => r.items);
export interface Author {
  name: string;
  url: string;
  works: (Entry & { role: string })[];
}
/** title: of something they made, to tell apart people with the same name */
export const getAuthor = (name: string, title: string) => get<{ author: Author | null }>(`author?${new URLSearchParams({ name, title })}`).then((r) => r.author);

export interface CharacterCard {
  name: string;
  native: string | null;
  also: string[];
  image: string | null;
  url: string;
  facts: [string, string][];
  about: { text: string; spoiler?: boolean }[];
  shows: Entry[];
}
export interface Birthday {
  id: number;
  name: string;
  image: string | null;
  in: { kind: 'manga' | 'anime'; title: string; names: string[] }[];
}
export interface Song {
  kind: 'opening' | 'ending';
  name: string;
  artist: string | null;
  /** "eps 1-13", as MyAnimeList writes it */
  episodes: string | null;
  /** thirty seconds of it */
  sample: string | null;
}
export const getSongs = (id: number) => get<{ items: Song[] }>(`songs?id=${id}`).then((r) => r.items);
export interface Marks {
  /** numbers of the episodes that aren't in the manga, and of those that tell what was before */
  filler: number[];
  recap: number[];
}
export const getMarks = (id: number) => get<Marks>(`filler?id=${id}`);
export const getCharacter = (id: number) => get<{ character: CharacterCard | null }>(`character?id=${id}`).then((r) => r.character);
export const getBirthdays = () => get<{ items: Birthday[] }>('birthdays').then((r) => r.items);
export const getOrder = (id: number) => get<{ items: Entry[] }>(`order?id=${id}`).then((r) => r.items);
export const getVoice = (id: number) => get<{ voice: Voice | null }>(`voice?id=${id}`).then((r) => r.voice);

/** As the server folds names, without what sources add to a title ("(Dub)"). */
export const foldTitle = (t: string) =>
  t
    .replace(/\s*[([](?:dub(?:bed)?|sub(?:bed)?|uncensored|official|tv)[)\]]/gi, '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Every word typed is in the text; what starts with it comes first. */
export function matches<T>(list: T[], text: (x: T) => string, typed: string, max: number): T[] {
  const q = foldTitle(typed);
  if (!q) return [];
  const words = q.split(' ');
  const rank = (t: string) => (t.startsWith(q) ? 0 : ` ${t}`.includes(` ${q}`) ? 1 : 2);
  return list
    .map((x) => ({ x, t: foldTitle(text(x)) }))
    .filter(({ t }) => words.every((w) => t.includes(w)))
    .sort((a, b) => rank(a.t) - rank(b.t) || a.t.length - b.t.length)
    .slice(0, max)
    .map(({ x }) => x);
}

/** "in 3 hours", "in 2 days", "3 hours ago" */
export function inText(at: number, now = Date.now()) {
  const min = Math.round(Math.abs(at - now) / 60e3);
  const [n, unit] = min < 60 ? [min, 'minute'] : min < 48 * 60 ? [Math.round(min / 60), 'hour'] : [Math.floor(min / 1440), 'day'];
  if (!n) return 'now';
  const text = `${n} ${unit}${n === 1 ? '' : 's'}`;
  return at > now ? `in ${text}` : `${text} ago`;
}

export const FORMAT: Record<string, string> = { TV: 'TV', TV_SHORT: 'TV short', MOVIE: 'Movie', SPECIAL: 'Special', OVA: 'OVA', ONA: 'Web series', MUSIC: 'Music video', MANGA: 'Manga', ONE_SHOT: 'One shot' };
export const seasonOf = (d: Date) => ({ year: d.getFullYear(), season: SEASONS[Math.floor(d.getMonth() / 3)] });
export function moveSeason(s: { year: number; season: Season }, by: number) {
  const n = s.year * 4 + SEASONS.indexOf(s.season) + by;
  return { year: Math.floor(n / 4), season: SEASONS[n % 4] };
}
export const seasonName = (s: { year: number; season: Season }) => `${s.season[0]}${s.season.slice(1).toLowerCase()} ${s.year}`;
