// Importing someone's AniList or MyAnimeList list: each entry is looked up by its names on one source, and what's found
// joins the library with its chapters or episodes marked up to where the list says, and linked to the tracker.
import { db, displayTitle } from '../db';
import { animeSource, type SAnime } from '../sources/anime';
import { getSource } from '../sources';
import type { SManga } from '../sources/types';
import { getSettings } from '../settings';
import { markEpisodes, refreshAnime, upsertAnime } from './anime';
import { markChapters, refreshManga, setFavorite, upsertNetworkManga } from './library';
import { norm } from './migrateBroken';
import { importTrackLink, type TrackKind, type TrackListEntry, type TrackService } from './tracking';

export type Found = { source: SManga | SAnime } | { existing: string } | null;

/** normalized title -> the id of a library entry */
export async function libraryTitles(kind: TrackKind): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (kind === 'anime') for (const a of await db.anime.where('favorite').equals(1).toArray()) out.set(norm(a.title), a.id);
  else for (const m of await db.manga.where('favorite').equals(1).toArray()) for (const t of [m.title, displayTitle(m)]) out.set(norm(t), m.id);
  return out;
}

/** Finds an entry in the library, or on the source: only by exactly the same name (apart from case and signs). */
export async function findEntry(kind: TrackKind, sourceId: string, e: TrackListEntry, library: Map<string, string>): Promise<Found> {
  const names = new Set(e.titles.map(norm).filter(Boolean));
  for (const n of names) {
    const id = library.get(n);
    if (id) return { existing: id };
  }
  // sources use the romaji or the English name: the first two different names are worth a search
  const tries = [...new Map(e.titles.filter((t) => /\p{Script=Latin}/u.test(t)).map((t) => [norm(t), t])).values()].slice(0, 2);
  for (const q of tries.length ? tries : e.titles.slice(0, 1)) {
    const list: (SManga | SAnime)[] = kind === 'anime' ? (await animeSource(sourceId)!.search(1, q, {})).animes : (await getSource(sourceId)!.search(1, q, {})).mangas;
    const hit = list.find((x) => names.has(norm(x.title)));
    if (hit) return { source: hit };
  }
  return null;
}

/** Adds one found entry. The library's own entries are only linked: what's read there stays as it is. */
export async function addEntry(service: TrackService, kind: TrackKind, sourceId: string, e: TrackListEntry, found: NonNullable<Found>) {
  let id: string;
  if ('existing' in found) id = found.existing;
  else if (kind === 'anime') {
    const a = await upsertAnime(sourceId, found.source as SAnime);
    id = a.id;
    await refreshAnime(a);
    const seen = await db.episodes.where('animeId').equals(id).filter((x) => !x.seen && x.episodeNumber > 0 && x.episodeNumber <= e.progress).primaryKeys();
    await markEpisodes(seen, { seen: true });
    await db.anime.update(id, { favorite: 1, dateAdded: Date.now() });
  } else {
    const m = await upsertNetworkManga(sourceId, found.source as SManga);
    id = m.id;
    const { manga } = await refreshManga(m);
    const read = await db.chapters.where('mangaId').equals(id).filter((x) => !x.read && e.progress > 0 && x.chapterNumber >= 0 && x.chapterNumber <= e.progress).primaryKeys();
    await markChapters(read, { read: true });
    const c = getSettings().defaultCategory;
    await setFavorite({ ...manga, initialized: true }, true, c > 0 ? [c] : []);
  }
  await importTrackLink(service, kind, id, e);
  return id;
}
