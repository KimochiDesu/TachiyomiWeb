// The NSFW filter: series in a category you tagged, or from an extension the admins tagged (server/nsfw.mjs), are left
// out of the library, history and the rest, and so is what you only read where it plainly belongs to those. The NSFW view (hold the logo in More) shows those instead, until this tab is reloaded.
import { db, type Anime, type AnimeHistory, type History, type Manga } from '../db';
import { createStore } from './store';

const KEY = 'tw.nsfw-sources';
function kept(): string[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? '[]');
  } catch {
    return [];
  }
}
/** on: the NSFW view; sources: those of the tagged extensions, as last heard (so nothing flashes up before the server answers) */
export const nsfwStore = createStore<{ on: boolean; sources: string[] }>({ on: false, sources: kept() });
/** extensions (pkg) the admins hide from your group (server/hidden.mjs): not even offered to ask for */
export const hiddenStore = createStore<string[]>([]);

async function call(body?: unknown) {
  const r = await fetch('/__account/nsfw', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await r.json();
  if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
  localStorage.setItem(KEY, JSON.stringify(data.sources));
  if (String(data.hidden?.pkgs ?? []) !== String(hiddenStore.get())) hiddenStore.set(data.hidden?.pkgs ?? []);
  if (String(data.sources) !== String(nsfwStore.get().sources)) nsfwStore.set((s) => ({ ...s, sources: data.sources }));
}
/** Said when something is tagged: the only place that tells the way. */
export const HIDDEN = 'is hidden now. To see it, hold the logo at the top of More';
/** What the admins tagged; without this site's server, what was known stays. */
export const loadNsfw = () => call().catch(() => {});
export const tagExtension = (pkg: string, sources: string[], on: boolean) => call({ pkg, sources, on });

/** Whether a source shows in Browse and searches: a tagged one only in the NSFW view. */
export const sourceShown = (id: string) => nsfwStore.get().on || !nsfwStore.get().sources.includes(id);

type Series = Pick<Manga, 'id' | 'categories' | 'leftCategories' | 'merged'>;
/** Which series (by id) show now; `series`: those in a tagged category. */
export function shownIn(on: boolean, sources: string[], series: Pick<Series, 'id' | 'merged'>[]) {
  const from = new Set(sources);
  const ids = new Set(series.flatMap((s) => [s.id, ...(s.merged ?? [])]));
  return (id: string) => (ids.has(id) || from.has(id.slice(0, id.indexOf('::')))) === on;
}
/** In a tagged category, or in one when it left the library: its history stays hidden. */
export const inTagged = (tags: Set<number>, s: Pick<Series, 'categories' | 'leftCategories'>) => [...(s.categories ?? []), ...(s.leftCategories ?? [])].some((c) => tags.has(c));

/** Of these series, the tagged ones and those outside the library that belong to them (the same as in server/nsfw.mjs). */
function hiddenOf<T extends Pick<Manga, 'sourceId' | 'favorite' | 'genres' | 'categories' | 'leftCategories'>>(tags: Set<number>, all: T[]) {
  const count = new Map<string, number>(); // source -> series in the library, -Infinity with one that isn't tagged
  for (const s of all) if (s.favorite) count.set(s.sourceId, (count.get(s.sourceId) ?? 0) + (inTagged(tags, s) ? 1 : -Infinity));
  return all.filter((s) => inTagged(tags, s) || (!s.favorite && ((count.get(s.sourceId) ?? 0) > 0 || s.genres?.some((g) => /hentai/i.test(g)))));
}

const tagsOf = async (anime: boolean) => new Set((await (anime ? db.animeCategories : db.categories).toArray()).filter((c) => c.nsfw).map((c) => c.id!));
export async function shownNow() {
  const { on, sources } = nsfwStore.get();
  const [manga, anime] = [await tagsOf(false), await tagsOf(true)];
  return shownIn(on, sources, [
    ...(manga.size ? hiddenOf(manga, await db.manga.toArray()) : []),
    ...(anime.size ? hiddenOf(anime, await db.anime.toArray()) : []),
  ]);
}

// what the screens show: the library and the history, without the series the filter hides
export async function libraryManga(): Promise<Manga[]> {
  const shown = await shownNow();
  return (await db.manga.where('favorite').equals(1).toArray()).filter((m) => shown(m.id));
}
export async function libraryAnime(): Promise<Anime[]> {
  const shown = await shownNow();
  return (await db.anime.where('favorite').equals(1).toArray()).filter((a) => shown(a.id));
}
/** newest first */
export async function readHistory(): Promise<History[]> {
  const shown = await shownNow();
  return (await db.history.orderBy('lastRead').reverse().toArray()).filter((h) => shown(h.mangaId));
}
/** newest first */
export async function watchHistory(): Promise<AnimeHistory[]> {
  const shown = await shownNow();
  return (await db.animeHistory.orderBy('lastWatched').reverse().toArray()).filter((h) => shown(h.animeId));
}
