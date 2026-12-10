import type { MangaStatus } from '../db';

export interface SManga {
  url: string;
  title: string;
  author?: string;
  artist?: string;
  description?: string;
  genres?: string[];
  status?: MangaStatus;
  thumbnailUrl?: string;
}

export interface SChapter {
  url: string;
  name: string;
  scanlator?: string;
  chapterNumber: number;
  dateUpload: number;
  externalUrl?: string;
}

export interface MangasPage {
  mangas: SManga[];
  hasNextPage: boolean;
}

export interface FilterOption {
  value: string;
  label: string;
}

export type Filter =
  | { type: 'header'; key: string; name: string }
  | { type: 'text'; key: string; name: string; default?: string }
  | { type: 'select'; key: string; name: string; options: FilterOption[]; default?: string }
  | { type: 'sort'; key: string; name: string; options: FilterOption[]; default?: { value: string; desc: boolean } }
  | { type: 'check'; key: string; name: string; options: FilterOption[]; default?: string[] }
  | { type: 'tristate'; key: string; name: string; options: FilterOption[]; groups?: Record<string, string>; default?: Record<string, 1 | 2> };

/** Filter values are keyed by filter key.
 * select -> string, sort -> {value, desc}, check -> string[],
 * tristate -> Record<optionValue, 1 | 2>, text -> string */
export type FilterValues = Record<string, any>;

export interface Source {
  /** Tachiyomi-compatible source id, so Android backups map onto it. */
  id: string;
  name: string;
  lang: string;
  extensionId: string;
  supportsLatest: boolean;
  isLocal?: boolean;
  nsfw?: boolean;
  homepage?: string;
  getPopular(page: number): Promise<MangasPage>;
  getLatest(page: number): Promise<MangasPage>;
  search(page: number, query: string, filters: FilterValues): Promise<MangasPage>;
  getFilters?(): Promise<Filter[]>;
  getMangaDetails(url: string): Promise<SManga>;
  getChapterList(url: string): Promise<SChapter[]>;
  /** Page image urls. http(s) urls go through the proxy, `idb-page:` urls are stored blobs. */
  getPageList(chapterUrl: string): Promise<string[]>;
  /** Runs on the server's extension runner rather than in the browser. */
  remote?: boolean;
  getMangaWebUrl?(url: string): string | undefined;
  getChapterWebUrl?(url: string): string | undefined;
}

export interface Extension {
  id: string;
  name: string;
  version: string;
  description: string;
  langs: string[];
  nsfw: boolean;
  iconText: string;
  iconColor: string;
  createSources(): Source[];
  hasSettings?: boolean;
}
