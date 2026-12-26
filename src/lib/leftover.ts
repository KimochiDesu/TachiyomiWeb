// What's left of the series you've begun: which of them you can finish now, and which you left behind.
import { db, MangaStatus } from '../db';
import type { Leftover } from './days';
import { countLeft, paceOf } from './timeLeft';
import { libraryAnime, libraryManga, readHistory, watchHistory } from './nsfw';

function add<T>(map: Map<string, T[]>, key: string, value: T) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

const ENDED = new Set([MangaStatus.Completed, MangaStatus.PublishingFinished, MangaStatus.Cancelled]);

export async function loadLeftovers(): Promise<Leftover[]> {
  const manga = await libraryManga();
  // a merged entry's chapters count for the one it's merged into
  const owner = new Map<string, string>();
  for (const m of manga) for (const id of m.merged ?? []) owner.set(id, m.id);
  for (const m of manga) owner.set(m.id, m.id);
  const items = new Map<string, { number: number; done: boolean }[]>();
  const done = new Set<string>();
  await db.chapters.where('mangaId').anyOf([...owner.keys()]).each((c) => {
    const id = owner.get(c.mangaId)!;
    add(items, id, { number: c.chapterNumber, done: c.read });
    if (c.read) done.add(c.id);
  });
  const first = new Map<string, number>();
  const last = new Map<string, number>();
  const own = new Map<string, number[]>();
  const all: { at: number; time: number }[] = [];
  for (const h of await readHistory()) {
    const id = owner.get(h.mangaId) ?? h.mangaId;
    first.set(id, Math.min(first.get(id) ?? Infinity, h.lastRead));
    last.set(id, Math.max(last.get(id) ?? 0, h.lastRead));
    // under 20 seconds: only opened
    if (h.timeRead <= 20_000 || !done.has(h.chapterId)) continue;
    add(own, id, h.timeRead);
    all.push({ at: h.lastRead, time: h.timeRead });
  }
  const usual = all.sort((a, b) => b.at - a.at).slice(0, 300).map((x) => x.time);
  const out: Leftover[] = manga.map((m) => {
    const list = items.get(m.id) ?? [];
    const left = countLeft(list);
    return {
      kind: 'manga',
      id: m.id,
      title: m.custom?.title || m.title,
      cover: m.custom?.cover ? `idb-cover:custom:${m.id}` : m.thumbnailUrl,
      left,
      ms: left * paceOf(own.get(m.id) ?? [], usual),
      first: first.get(m.id) ?? 0,
      last: last.get(m.id) ?? 0,
      started: list.some((c) => c.done),
      over: !left && list.length > 0 && ENDED.has(m.custom?.status ?? m.status),
    };
  });
  const seen = new Map<string, number>();
  const begun = new Map<string, number>();
  for (const h of await watchHistory()) {
    begun.set(h.animeId, Math.min(begun.get(h.animeId) ?? Infinity, h.lastWatched));
    seen.set(h.animeId, Math.max(seen.get(h.animeId) ?? 0, h.lastWatched));
  }
  const episodes = new Map<string, { number: number; done: boolean; seconds: number }[]>();
  await db.episodes.each((e) => add(episodes, e.animeId, { number: e.episodeNumber, done: e.seen, seconds: e.totalSeconds }));
  for (const a of await libraryAnime()) {
    const list = episodes.get(a.id) ?? [];
    const left = countLeft(list);
    const known = list.filter((e) => e.seconds > 0).map((e) => e.seconds);
    // shortcut: a show you never opened counts as 24 minutes an episode (one episode may be a film: left out); ask AniList for the length if that's too rough
    const seconds = paceOf([], known) || (list.length > 1 ? 24 * 60 : 0);
    out.push({ kind: 'anime', id: a.id, title: a.title, cover: a.thumbnailUrl, left, ms: left * seconds * 1000, first: begun.get(a.id) ?? 0, last: seen.get(a.id) ?? 0, started: list.some((e) => e.done), over: !left && list.length > 0 && ENDED.has(a.status) });
  }
  return out;
}
