// The letters at the side of the library, and its tags.
import type { TriState } from '../db';

/** Where each letter begins in a list sorted by name: [['#', 0], ['A', 12], …], in the list's own order. */
export function firstOfLetters(titles: string[]): [string, number][] {
  const out = new Map<string, number>();
  titles.forEach((t, i) => {
    const c = t.trim().normalize('NFD').charAt(0).toUpperCase();
    const letter = /[A-Z]/.test(c) ? c : '#';
    if (!out.has(letter)) out.set(letter, i);
  });
  return [...out];
}

/** All tags, the most used first; the same tag in other capitals is one. */
export function tagsOf(lists: string[][]): { tag: string; n: number }[] {
  const out = new Map<string, { tag: string; n: number }>();
  for (const list of lists)
    for (const k of new Set(list.map((t) => t.trim().toLowerCase()).filter(Boolean))) {
      const e = out.get(k) ?? { tag: list.find((t) => t.trim().toLowerCase() === k)!.trim(), n: 0 };
      e.n++;
      out.set(k, e);
    }
  return [...out.values()].sort((a, b) => b.n - a.n || a.tag.localeCompare(b.tag));
}

/** All of the tags wanted (1), none of those left out (2). */
export function fitsTags(tags: string[], filter: Record<string, TriState>) {
  const want = Object.entries(filter);
  if (!want.length) return true;
  const has = new Set(tags.map((t) => t.trim().toLowerCase()));
  return want.every(([t, v]) => v === 0 || has.has(t) === (v === 1));
}
