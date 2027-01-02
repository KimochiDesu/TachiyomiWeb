// Anime sources from Aniyomi extensions, run by this site's server (runner/…/AnimeRoutes.kt).
// Videos are played through the server too: it fetches them with the extension's headers, and rewrites
// HLS playlists so every segment comes through it.
import { MangaStatus } from '../db';
import type { Filter, FilterValues } from './types';
import { call, convertFilters, filterChanges, isSourceCoverUrl, onRunnerExtensions, type RFilter, type RunnerSourceInfo, type Slot } from './runner';
import { sourceShown } from '../lib/nsfw';

/** "Local": the videos in a folder on the server (server/localvideos.mjs). */
export const LOCAL_VIDEOS = '80970';

/** HEVC, also with 10 bit colors: what the server needn't convert for this browser. */
const playsHevc = () => !!globalThis.MediaSource?.isTypeSupported?.('video/mp4; codecs="hvc1.2.4.L120.90"');

export interface SAnime {
  url: string;
  title: string;
  author?: string;
  artist?: string;
  description?: string;
  genres: string[];
  status: MangaStatus;
  thumbnailUrl?: string;
  backgroundUrl?: string;
  fetchType: 'episodes' | 'seasons';
}

export interface SEpisode {
  url: string;
  name: string;
  episodeNumber: number;
  dateUpload: number;
  scanlator?: string;
  fillermark?: boolean;
  summary?: string;
  previewUrl?: string;
}

export interface AnimesPage {
  animes: SAnime[];
  hasNextPage: boolean;
}

export interface VideoOption {
  token: string;
  title: string;
  resolution?: number | null;
  bitrate?: number | null;
  preferred: boolean;
  subtitles: number;
  audioTracks: number;
  /** of the server's own videos: the one a TV plays */
  tv?: boolean;
}

export interface HosterInfo {
  name: string;
  token: string;
  lazy: boolean;
  videos?: VideoOption[] | null;
  error?: string | null;
}

export interface Track {
  url: string;
  lang: string;
}

export interface PlayInfo {
  /** full url on this site */
  url: string;
  type: 'hls' | 'dash' | 'file';
  title: string;
  subtitles: Track[];
  audioTracks: Track[];
  timestamps: { start: number; end: number; name: string; type: string }[];
}

interface AnimeDto {
  url: string;
  title: string;
  artist?: string | null;
  author?: string | null;
  description?: string | null;
  genre?: string[];
  status?: number;
  thumbnailUrl?: string | null;
  backgroundUrl?: string | null;
  fetchType?: 'episodes' | 'seasons';
}

interface EpisodeDto {
  url: string;
  name: string;
  dateUpload?: number;
  episodeNumber?: number;
  scanlator?: string | null;
  fillermark?: boolean;
  summary?: string | null;
  previewUrl?: string | null;
}

export function animeCoverUrl(sourceId: string, url: string | undefined | null) {
  if (!url) return undefined;
  if (!isSourceCoverUrl(url)) return url;
  return `/ext/anime/${sourceId}/cover?url=${encodeURIComponent(url)}`;
}

export class AnimeSource {
  readonly id: string;
  readonly name: string;
  readonly lang: string;
  readonly supportsLatest: boolean;
  readonly homepage?: string;
  private slots: Slot[] | null = null;
  private webUrls = new Map<string, string>();

  constructor(
    readonly info: RunnerSourceInfo,
    readonly nsfw: boolean,
  ) {
    this.id = info.id;
    this.name = info.name;
    this.lang = info.lang;
    this.supportsLatest = info.supportsLatest;
    this.homepage = info.baseUrl ?? undefined;
  }

  private path(action: string) {
    return `/anime/${this.id}/${action}`;
  }

  toAnime(a: AnimeDto): SAnime {
    return {
      url: a.url,
      title: a.title,
      author: a.author ?? undefined,
      artist: a.artist ?? undefined,
      description: a.description ?? undefined,
      genres: [...new Set((a.genre ?? []).map((g) => g.trim()).filter(Boolean))],
      status: a.status ?? 0,
      thumbnailUrl: animeCoverUrl(this.id, a.thumbnailUrl),
      backgroundUrl: animeCoverUrl(this.id, a.backgroundUrl),
      fetchType: a.fetchType ?? 'episodes',
    };
  }

  private async page(res: Promise<{ animes: AnimeDto[]; hasNextPage: boolean }>): Promise<AnimesPage> {
    const r = await res;
    return { animes: r.animes.map((a) => this.toAnime(a)), hasNextPage: r.hasNextPage };
  }

  getPopular(page: number) {
    return this.page(call(`${this.path('popular')}?page=${page}`));
  }

  getLatest(page: number) {
    return this.page(call(`${this.path('latest')}?page=${page}`));
  }

  async getFilters(): Promise<Filter[]> {
    const { filters, slots } = convertFilters(await call<RFilter[]>(this.path('filters')));
    this.slots = slots;
    return filters;
  }

  async search(page: number, query: string, values: FilterValues) {
    if (!this.slots && Object.keys(values).length) await this.getFilters();
    const filters = this.slots ? filterChanges(this.slots, values) : [];
    return this.page(call(this.path('search'), { page, query, filters }));
  }

  /** Details and episodes (or seasons) in one call. */
  async getAnime(url: string, title: string, opts: { details?: boolean; episodes?: boolean; fetchType?: 'episodes' | 'seasons' } = {}) {
    const r = await call<{ anime: AnimeDto; episodes: EpisodeDto[]; seasons: AnimeDto[]; webUrl?: string | null }>(this.path('anime'), {
      anime: { url, title, fetchType: opts.fetchType ?? 'episodes' },
      details: opts.details ?? true,
      episodes: opts.episodes ?? true,
    });
    if (r.webUrl) this.webUrls.set(url, r.webUrl);
    return {
      anime: this.toAnime(r.anime),
      episodes: r.episodes.map(
        (e): SEpisode => ({
          url: e.url,
          name: e.name,
          episodeNumber: e.episodeNumber ?? -1,
          dateUpload: e.dateUpload ?? 0,
          scanlator: e.scanlator ?? undefined,
          fillermark: e.fillermark || undefined,
          summary: e.summary ?? undefined,
          previewUrl: e.previewUrl ? animeCoverUrl(this.id, e.previewUrl) : undefined,
        }),
      ),
      seasons: r.seasons.map((a) => this.toAnime(a)),
    };
  }

  /** The servers (hosters) of an episode, each with its videos (lazy ones list theirs when asked). */
  async getHosters(episode: { url: string; name: string }) {
    const list = await call<HosterInfo[]>(this.path('videos'), { episode: { url: episode.url, name: episode.name }, ...(this.id === LOCAL_VIDEOS && { hevc: playsHevc() }) });
    // extensions without servers get one unnamed server from Aniyomi ("no_hoster_list")
    return list.map((h) => (h.name === 'no_hoster_list' ? { ...h, name: list.length === 1 ? '' : 'Videos' } : h));
  }

  loadHoster(token: string) {
    return call<HosterInfo>(this.path('hoster'), { token });
  }

  /** `tv`: to cast it (one of the server's own videos) */
  async play(token: string, tv?: boolean): Promise<PlayInfo> {
    const p = await call<PlayInfo>(this.path('play'), { token, tv });
    const base = `/ext/anime/${this.id}/`;
    return {
      ...p,
      url: base + p.url,
      subtitles: p.subtitles.map((t) => ({ ...t, url: base + t.url })),
      audioTracks: p.audioTracks.map((t) => ({ ...t, url: base + t.url })),
    };
  }

  /** Where subtitles shown at `own` belong in the video playing (server/autosync.mjs). */
  autosync(play: PlayInfo, own: number[][], refs: number[][][]) {
    const token = new URL(play.url, location.href).searchParams.get('t');
    return call<{ shift: number; scale: number }>(this.path('autosync'), { token, hls: play.type === 'hls', own, refs });
  }

  getWebUrl(url: string) {
    if (this.webUrls.has(url)) return this.webUrls.get(url);
    if (/^https?:\/\//.test(url)) return url;
    return this.info.baseUrl ? this.info.baseUrl + url : undefined;
  }
}

const sources = new Map<string, AnimeSource>();

onRunnerExtensions((extensions) => {
  const keep = new Set<string>();
  for (const e of extensions)
    for (const info of e.sources) {
      if (info.kind !== 'anime') continue;
      keep.add(info.id);
      const old = sources.get(info.id);
      if (!old || JSON.stringify(old.info) !== JSON.stringify(info) || old.nsfw !== e.nsfw) sources.set(info.id, new AnimeSource(info, e.nsfw));
    }
  for (const id of [...sources.keys()]) if (!keep.has(id)) sources.delete(id);
});

export function animeSource(id: string) {
  return sources.get(id);
}

export function animeSources() {
  return [...sources.values()].filter((s) => sourceShown(s.id)).sort((a, b) => a.name.localeCompare(b.name));
}

export function animeSourceName(id: string) {
  const s = sources.get(id);
  return s ? `${s.name}${s.lang && s.lang !== 'all' ? ` (${s.lang.toUpperCase()})` : ''}` : `Source not installed (${id})`;
}
