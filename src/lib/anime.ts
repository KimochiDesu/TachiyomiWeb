// The anime library: entries, their episodes, watch progress and history (synced like the manga ones).
import { animeId, db, episodeId, MangaStatus, type Anime, type Episode } from '../db';
import { moveTrackLinks } from './tracking';
import { animeSource, type SAnime, type SEpisode } from '../sources/anime';

export async function upsertAnime(sourceId: string, s: SAnime): Promise<Anime> {
  const id = animeId(sourceId, s.url);
  const existing = await db.anime.get(id);
  if (existing) {
    if (!existing.favorite && (existing.title !== s.title || (s.thumbnailUrl && existing.thumbnailUrl !== s.thumbnailUrl))) {
      const patch = { title: s.title, thumbnailUrl: s.thumbnailUrl ?? existing.thumbnailUrl };
      await db.anime.update(id, patch);
      return { ...existing, ...patch };
    }
    return existing;
  }
  const a: Anime = {
    id,
    sourceId,
    url: s.url,
    title: s.title,
    author: s.author,
    artist: s.artist,
    description: s.description,
    genres: s.genres ?? [],
    status: s.status ?? MangaStatus.Unknown,
    thumbnailUrl: s.thumbnailUrl,
    backgroundUrl: s.backgroundUrl,
    fetchType: s.fetchType,
    favorite: 0,
    dateAdded: 0,
    lastUpdate: 0,
    lastFetched: 0,
    initialized: false,
    categories: [],
  };
  await db.anime.put(a);
  return a;
}

/** Store a source's episode list. Returns the new episodes. */
export async function syncEpisodes(anime: Anime, list: SEpisode[]): Promise<Episode[]> {
  const now = Date.now();
  const existing = new Map((await db.episodes.where('animeId').equals(anime.id).toArray()).map((e) => [e.id, e]));
  // more likely a broken source than a show without episodes
  if (!list.length && existing.size) throw new Error('The source sent no episodes: yours are kept');
  const seen = new Set<string>();
  const puts: Episode[] = [];
  const added: Episode[] = [];
  // a show's first episode list isn't "new episodes" in Updates: it counts from when it joined the library
  const first = existing.size === 0 && anime.dateAdded > 0 ? Math.min(anime.dateAdded, now) : now;
  list.forEach((s, i) => {
    const id = episodeId(anime.id, s.url);
    if (seen.has(id)) return;
    seen.add(id);
    const old = existing.get(id);
    const ep: Episode = {
      id,
      animeId: anime.id,
      url: s.url,
      name: s.name,
      scanlator: s.scanlator,
      episodeNumber: s.episodeNumber,
      dateUpload: s.dateUpload || old?.dateUpload || 0,
      dateFetch: old?.dateFetch ?? first,
      sourceOrder: i,
      seen: old?.seen ?? false,
      bookmark: old?.bookmark ?? false,
      lastSecondSeen: old?.lastSecondSeen ?? 0,
      totalSeconds: old?.totalSeconds ?? 0,
      fillermark: s.fillermark,
      summary: s.summary,
      previewUrl: s.previewUrl,
    };
    if (!old) added.push(ep);
    const changed =
      !old ||
      old.name !== ep.name ||
      old.sourceOrder !== ep.sourceOrder ||
      old.episodeNumber !== ep.episodeNumber ||
      old.scanlator !== ep.scanlator ||
      old.dateUpload !== ep.dateUpload ||
      old.summary !== ep.summary ||
      old.previewUrl !== ep.previewUrl ||
      !!old.fillermark !== !!ep.fillermark;
    if (changed) puts.push(ep);
  });
  // episodes the source dropped go, unless they hold progress
  const gone = [...existing.values()].filter((e) => !seen.has(e.id) && !e.seen && !e.bookmark && !e.lastSecondSeen).map((e) => e.id);
  await db.transaction('rw', db.episodes, db.anime, async () => {
    if (puts.length) await db.episodes.bulkPut(puts);
    if (gone.length) await db.episodes.bulkDelete(gone);
    const patch: Partial<Anime> = { lastFetched: now };
    if (added.length && existing.size) patch.lastUpdate = now;
    await db.anime.update(anime.id, patch);
  });
  return existing.size ? added : [];
}

/** Fetch details and episodes from the source; returns the seasons when the entry is a group of them. */
export async function refreshAnime(anime: Anime, opts: { details?: boolean; episodes?: boolean } = {}) {
  const source = animeSource(anime.sourceId);
  if (!source) throw new Error('This anime source is not installed');
  const r = await source.getAnime(anime.url, anime.title, { details: opts.details ?? true, episodes: opts.episodes ?? true, fetchType: anime.fetchType });
  if (opts.details ?? true) {
    const a = r.anime;
    await db.anime.update(anime.id, {
      title: a.title || anime.title,
      author: a.author,
      artist: a.artist,
      description: a.description,
      genres: a.genres,
      status: a.status,
      thumbnailUrl: a.thumbnailUrl ?? anime.thumbnailUrl,
      backgroundUrl: a.backgroundUrl,
      fetchType: a.fetchType,
      initialized: true,
    });
  }
  if ((opts.episodes ?? true) && r.anime.fetchType !== 'seasons') await syncEpisodes({ ...anime, fetchType: r.anime.fetchType }, r.episodes);
  return { seasons: r.seasons, webUrl: source.getWebUrl(anime.url) };
}

/** Checks every anime in the library for new episodes, a few at a time. Returns how many new ones came. */
export async function updateAnimeLibrary(onProgress?: (done: number, total: number) => void) {
  const list = (await db.anime.where('favorite').equals(1).toArray()).filter((a) => a.fetchType !== 'seasons' && animeSource(a.sourceId));
  let done = 0;
  let found = 0;
  const failed: string[] = [];
  const queue = [...list];
  const worker = async () => {
    for (let a = queue.shift(); a; a = queue.shift()) {
      try {
        const source = animeSource(a.sourceId)!;
        const r = await source.getAnime(a.url, a.title, { details: false, episodes: true, fetchType: a.fetchType });
        found += (await syncEpisodes(a, r.episodes)).length;
      } catch {
        failed.push(a.title);
      }
      onProgress?.(++done, list.length);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  return { found, failed, total: list.length };
}

export async function setAnimeFavorite(anime: Anime, favorite: boolean) {
  if (favorite) {
    await db.anime.update(anime.id, { favorite: 1, dateAdded: Date.now() });
    if (!anime.initialized || !(await db.episodes.where('animeId').equals(anime.id).count())) refreshAnime({ ...anime, favorite: 1 }).catch(() => {});
  } else {
    await db.anime.update(anime.id, { favorite: 0, categories: [], leftCategories: anime.categories ?? [] });
  }
}

export async function markEpisodes(ids: string[], patch: Partial<Pick<Episode, 'seen' | 'bookmark'>>) {
  await db.transaction('rw', db.episodes, async () => {
    for (const id of ids) {
      const extra: Partial<Episode> = patch.seen === false ? { lastSecondSeen: 0 } : {};
      await db.episodes.update(id, { ...patch, ...extra });
    }
  });
}

/** Called while watching: remembers the position, and marks the episode seen near its end. */
export async function saveWatchProgress(ep: Episode, seconds: number, total: number) {
  const finished = total > 0 && seconds / total >= 0.85;
  const patch: Partial<Episode> = { lastSecondSeen: finished ? 0 : Math.floor(seconds), totalSeconds: Math.floor(total) };
  if (finished && !ep.seen) patch.seen = true;
  await db.episodes.update(ep.id, patch);
  await db.animeHistory.put({ episodeId: ep.id, animeId: ep.animeId, lastWatched: Date.now() });
  return finished;
}

export function sortEpisodes(list: Episode[], order: 'desc' | 'asc' = 'desc') {
  const s = [...list].sort((a, b) => a.sourceOrder - b.sourceOrder);
  return order === 'asc' ? s.reverse() : s;
}

/** Oldest unseen episode (the one to watch next). */
export function nextEpisode(list: Episode[]) {
  const oldestFirst = [...list].sort((a, b) => b.sourceOrder - a.sourceOrder);
  return oldestFirst.find((e) => !e.seen);
}

export function episodeLabel(e: Pick<Episode, 'name' | 'episodeNumber'>) {
  return e.name || (e.episodeNumber >= 0 ? `Episode ${e.episodeNumber}` : 'Episode');
}

export function formatSeconds(s: number) {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
}

export const animePath = (id: string) => `/anime/${encodeURIComponent(id)}`;
export const watchPath = (episode: string) => `/watch/${encodeURIComponent(episode)}`;
export const animeSourcePath = (sourceId: string) => `/anime/source/${sourceId}`;

/**
 * Moves a show to another source (as Tachiyomi's migrate): the new entry takes its place in the library with its
 * categories, and the episodes you watched (matched by number) keep their progress. The old one leaves the library.
 */
export async function migrateAnime(old: Anime, sourceId: string, s: SAnime) {
  const target = await upsertAnime(sourceId, s);
  if (target.id === old.id) return target;
  await refreshAnime(target);
  const oldEps = await db.episodes.where('animeId').equals(old.id).toArray();
  const newEps = await db.episodes.where('animeId').equals(target.id).toArray();
  const byNumber = new Map(newEps.filter((e) => e.episodeNumber >= 0).map((e) => [e.episodeNumber, e]));
  const oldHistory = await db.animeHistory.where('animeId').equals(old.id).toArray();
  await db.transaction('rw', db.anime, db.episodes, db.animeHistory, async () => {
    for (const e of oldEps) {
      if (!e.seen && !e.bookmark && !(e.lastSecondSeen > 0)) continue;
      const n = byNumber.get(e.episodeNumber);
      if (!n) continue;
      await db.episodes.update(n.id, {
        seen: n.seen || e.seen,
        bookmark: n.bookmark || e.bookmark,
        lastSecondSeen: n.seen || e.seen ? 0 : Math.max(n.lastSecondSeen ?? 0, e.lastSecondSeen ?? 0),
      });
      const h = oldHistory.find((x) => x.episodeId === e.id);
      if (h) await db.animeHistory.put({ episodeId: n.id, animeId: target.id, lastWatched: h.lastWatched });
    }
    await db.anime.update(target.id, {
      favorite: 1,
      dateAdded: old.dateAdded || Date.now(),
      categories: old.categories ?? [],
      episodeOrder: old.episodeOrder,
      queued: old.queued || target.queued,
    });
    await db.anime.update(old.id, { favorite: 0, categories: [], leftCategories: old.categories ?? [] });
  });
  await moveTrackLinks('anime', old.id, target.id);
  return target;
}

/** The episode a watch party is on, as a local episode id (adds the show and loads its episodes when needed). */
export async function partyEpisodeId(series: { sourceId: string; url: string; title: string; thumbnailUrl?: string; author?: string }, ep: { url: string; number: number }) {
  const a = await upsertAnime(series.sourceId, { url: series.url, title: series.title, thumbnailUrl: series.thumbnailUrl, author: series.author } as SAnime);
  const find = async () => {
    const list = await db.episodes.where('animeId').equals(a.id).toArray();
    return list.find((e) => e.url === ep.url) ?? (ep.number >= 0 ? list.find((e) => e.episodeNumber === ep.number) : undefined);
  };
  let e = await find();
  if (!e) {
    await refreshAnime(a, { details: !a.initialized, episodes: true });
    e = await find();
  } else {
    // this browser may know only the episodes synced with progress: the rest load meanwhile (next, previous)
    void refreshAnime(a, { details: !a.initialized, episodes: true }).catch(() => {});
  }
  if (!e) throw new Error("This episode isn't in the source's list");
  return e.id;
}
