import type { Chapter } from '../db';

type Version = Pick<Chapter, 'id' | 'mangaId' | 'name' | 'scanlator' | 'chapterNumber'>;

/** "Vol. 2", "Season 2", "S2": what a chapter's number starts over in */
function part(name: string) {
  const m = /\b(?:vol(?:ume)?|season|s)[ .]*(\d+)/i.exec(name);
  return m ? Number(m[1]) : undefined;
}

/**
 * Groups the versions of each chapter (the same number from other scanlators, or uploaded twice), in the order of
 * the list. When one scanlator has a number in several volumes or seasons, its numbers start over there and those
 * are different chapters. Chapters without a number stand alone.
 */
export function chapterVersions<T extends Version>(list: T[]): T[][] {
  const byNumber = new Map<number, T[]>();
  for (const c of list) {
    if (c.chapterNumber < 0) continue;
    const same = byNumber.get(c.chapterNumber);
    if (same) same.push(c);
    else byNumber.set(c.chapterNumber, [c]);
  }
  const startsOver = new Set<number>();
  for (const [n, same] of byNumber) {
    const parts = new Map<string, number>();
    for (const c of same) {
      const p = part(c.name);
      if (p === undefined) continue;
      const who = `${c.mangaId}|${c.scanlator ?? ''}`;
      if (parts.has(who) && parts.get(who) !== p) startsOver.add(n);
      parts.set(who, p);
    }
  }
  const groups = new Map<string, T[]>();
  for (const c of list) {
    const n = c.chapterNumber;
    const key = n < 0 ? c.id : `${n}|${startsOver.has(n) ? (part(c.name) ?? '') : ''}`;
    const g = groups.get(key);
    if (g) g.push(c);
    else groups.set(key, [c]);
  }
  return [...groups.values()];
}

/** One version of each chapter: the one being read, or else from its scanlator when they have it. */
export function withoutDuplicates<T extends Version>(list: T[], current: Version): T[] {
  return chapterVersions(list).map(
    (g) =>
      g.find((c) => c.id === current.id) ??
      g.find((c) => c.mangaId === current.mangaId && (c.scanlator ?? '') === (current.scanlator ?? '')) ??
      g[0],
  );
}
