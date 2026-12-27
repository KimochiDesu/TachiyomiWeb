import Dexie, { type Table } from 'dexie';

export type TriState = 0 | 1 | 2; // 0 = ignore, 1 = include, 2 = exclude

export enum MangaStatus {
  Unknown = 0,
  Ongoing = 1,
  Completed = 2,
  Licensed = 3,
  PublishingFinished = 4,
  Cancelled = 5,
  OnHiatus = 6,
}

export const STATUS_LABEL: Record<number, string> = {
  0: 'Unknown',
  1: 'Ongoing',
  2: 'Completed',
  3: 'Licensed',
  4: 'Publishing finished',
  5: 'Cancelled',
  6: 'On hiatus',
};

export type ReadingMode = 'default' | 'ltr' | 'rtl' | 'vertical' | 'webtoon' | 'continuous';

export interface ChapterSettings {
  unread: TriState;
  downloaded: TriState;
  bookmarked: TriState;
  sortBy: 'source' | 'number' | 'upload' | 'alpha';
  desc: boolean;
  display: 'name' | 'number';
}

export const DEFAULT_CHAPTER_SETTINGS: ChapterSettings = {
  unread: 0,
  downloaded: 0,
  bookmarked: 0,
  sortBy: 'source',
  desc: true,
  display: 'name',
};

/** SY "edit info" overrides. */
export interface CustomInfo {
  title?: string;
  author?: string;
  artist?: string;
  description?: string;
  genres?: string[];
  status?: MangaStatus;
  cover?: boolean; // a custom cover blob is stored in `covers`
}

export interface Manga {
  id: string; // `${sourceId}::${url}`
  sourceId: string;
  url: string;
  title: string;
  author?: string;
  artist?: string;
  description?: string;
  genres: string[];
  status: MangaStatus;
  thumbnailUrl?: string;
  favorite: 0 | 1;
  dateAdded: number;
  lastUpdate: number; // last time new chapters were found
  lastFetched: number; // last time details/chapters were fetched
  initialized: boolean;
  categories: number[];
  /** the ones it was in when it left the library (lib/nsfw.ts) */
  leftCategories?: number[];
  readingMode?: ReadingMode;
  chapterSettings?: ChapterSettings;
  custom?: CustomInfo;
  merged?: string[]; // SY merged entries: ids of other manga whose chapters are shown here
  notes?: string;
  /** its place in Up next; 0 or none: not in it */
  queued?: number;
}

export interface Chapter {
  id: string; // `${mangaId}||${url}`
  mangaId: string;
  url: string;
  name: string;
  scanlator?: string;
  chapterNumber: number;
  dateUpload: number;
  dateFetch: number;
  sourceOrder: number; // 0 = newest
  read: boolean;
  bookmark: boolean;
  lastPageRead: number;
  externalUrl?: string;
}

export interface Category {
  id?: number;
  name: string;
  order: number;
  hidden?: boolean;
  /** it fills itself with what fits (lib/smartCategories.ts) */
  rule?: CategoryRule | null;
  /** its series show only in the NSFW view (lib/nsfw.ts) */
  nsfw?: boolean;
}

export interface CategoryRule {
  /** any of these */
  genres?: string[];
  /** none of these */
  not?: string[];
  status?: number;
}

export interface History {
  chapterId: string;
  mangaId: string;
  lastRead: number;
  timeRead: number; // ms
}

// ---------- anime (Aniyomi extensions) ----------

export interface Anime {
  id: string; // `${sourceId}::${url}`
  sourceId: string;
  url: string;
  title: string;
  author?: string;
  artist?: string;
  description?: string;
  genres: string[];
  status: MangaStatus;
  thumbnailUrl?: string;
  backgroundUrl?: string;
  /** 'seasons': this entry groups other entries (its seasons) instead of having episodes */
  fetchType?: 'episodes' | 'seasons';
  favorite: 0 | 1;
  dateAdded: number;
  lastUpdate: number;
  lastFetched: number;
  initialized: boolean;
  categories: number[];
  /** the ones it was in when it left the library (lib/nsfw.ts) */
  leftCategories?: number[];
  /** newest first, or oldest first */
  episodeOrder?: 'desc' | 'asc';
  /** its place in Up next; 0 or none: not in it */
  queued?: number;
}

export interface Episode {
  id: string; // `${animeId}||${url}`
  animeId: string;
  url: string;
  name: string;
  scanlator?: string;
  episodeNumber: number;
  dateUpload: number;
  dateFetch: number;
  sourceOrder: number; // 0 = newest
  seen: boolean;
  bookmark: boolean;
  /** where watching stopped, in seconds */
  lastSecondSeen: number;
  totalSeconds: number;
  fillermark?: boolean;
  summary?: string;
  previewUrl?: string;
}

export interface AnimeHistory {
  episodeId: string;
  animeId: string;
  lastWatched: number;
}

/** A page bookmarked in the reader. */
export interface PageMark {
  id: string; // `${chapterId}##${page}`
  mangaId: string; // the library entry it was read under
  chapterId: string;
  page: number; // from 0
  chapterName: string;
  added: number;
  /** a small copy of the page (data: address) */
  thumb?: string;
}

export type DownloadStatus = 'queued' | 'downloading' | 'done' | 'error' | 'paused';

export interface Download {
  chapterId: string;
  mangaId: string;
  status: DownloadStatus;
  progress: number;
  total: number;
  queuedAt: number;
  error?: string;
}

export interface StoredPage {
  id: string; // `${chapterId}##${index}`
  chapterId: string;
  index: number;
  blob: Blob;
}

export interface StoredCover {
  id: string; // manga id, or `local::<slug>`
  blob: Blob;
}

export interface LocalSeries {
  url: string; // slug
  title: string;
  author?: string;
  artist?: string;
  description?: string;
  genres: string[];
  status: MangaStatus;
  dateAdded: number;
  chapters: { url: string; name: string; number: number; pages: number; date: number }[];
  /** its books that are on the server too, by their id there (lib/books.ts) */
  books?: string[];
}

export interface SavedSearch {
  id?: number;
  sourceId: string;
  name: string;
  query: string;
  filters: Record<string, unknown>;
  inFeed?: boolean;
}

export interface FeedItem {
  id?: number;
  sourceId: string;
  savedSearchId?: number; // undefined = latest
  order: number;
}

export interface RepoCache {
  url: string;
  fetchedAt: number;
  data: import('./lib/repos').RepoIndex;
}

class TachiyomiDB extends Dexie {
  repoCache!: Table<RepoCache, string>;
  manga!: Table<Manga, string>;
  chapters!: Table<Chapter, string>;
  categories!: Table<Category, number>;
  history!: Table<History, string>;
  downloads!: Table<Download, string>;
  pages!: Table<StoredPage, string>;
  covers!: Table<StoredCover, string>;
  localSeries!: Table<LocalSeries, string>;
  savedSearches!: Table<SavedSearch, number>;
  feed!: Table<FeedItem, number>;
  anime!: Table<Anime, string>;
  episodes!: Table<Episode, string>;
  animeHistory!: Table<AnimeHistory, string>;
  /** the anime library's own categories (as Aniyomi keeps them apart from manga ones); ids are big random numbers */
  animeCategories!: Table<Category, number>;
  pageMarks!: Table<PageMark, string>;

  constructor() {
    super('tachiyomi-web');
    this.version(1).stores({
      manga: 'id, favorite, sourceId, dateAdded',
      chapters: 'id, mangaId, dateFetch, dateUpload',
      categories: '++id, order',
      history: 'chapterId, mangaId, lastRead',
      downloads: 'chapterId, mangaId, status, queuedAt',
      pages: 'id, chapterId',
      covers: 'id',
      localSeries: 'url',
      savedSearches: '++id, sourceId',
      feed: '++id, order',
    });
    this.version(2).stores({ repoCache: 'url' });
    this.version(3).stores({
      anime: 'id, favorite, sourceId, dateAdded',
      episodes: 'id, animeId, dateFetch, dateUpload',
      animeHistory: 'episodeId, animeId, lastWatched',
    });
    this.version(4).stores({ animeCategories: 'id, order' });
    this.version(5).stores({ pageMarks: 'id, mangaId, chapterId, added' });
  }
}

export const db = new TachiyomiDB();

export const mangaId = (sourceId: string, url: string) => `${sourceId}::${url}`;
export const chapterId = (mId: string, url: string) => `${mId}||${url}`;
export const animeId = (sourceId: string, url: string) => `${sourceId}::${url}`;
export const episodeId = (aId: string, url: string) => `${aId}||${url}`;
export const pageId = (chId: string, index: number) => `${chId}##${index}`;

export function displayTitle(m: Pick<Manga, 'title' | 'custom'>) {
  return m.custom?.title || m.title;
}
export function displayInfo(m: Manga) {
  return {
    title: m.custom?.title || m.title,
    author: m.custom?.author ?? m.author,
    artist: m.custom?.artist ?? m.artist,
    description: m.custom?.description ?? m.description,
    genres: m.custom?.genres ?? m.genres,
    status: m.custom?.status ?? m.status,
  };
}
