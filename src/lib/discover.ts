// Made for you: worked out here, from what AniList says about series.
import type { Show } from './anilist';

export interface Suggestion {
  show: Show;
  /** the series of yours it was recommended for, the strongest reason first */
  because: string[];
}

/** One list out of several: what many of your series lead to, and what stands high on their lists, comes first. */
export function blend(lists: { title: string; items: Show[] }[], have: (s: Show) => boolean, max = 60): Suggestion[] {
  const all = new Map<number, { show: Show; score: number; because: { title: string; points: number }[] }>();
  for (const { title, items } of lists)
    items.forEach((show, i) => {
      if (have(show)) return;
      const points = 1 / (1 + i * 0.2);
      const x = all.get(show.id) ?? { show, score: 0, because: [] };
      x.score += points;
      x.because.push({ title, points });
      all.set(show.id, x);
    });
  return [...all.values()]
    .sort((a, b) => b.score - a.score || (b.show.score ?? 0) - (a.show.score ?? 0))
    .slice(0, max)
    .map(({ show, because }) => ({ show, because: because.sort((a, b) => b.points - a.points).map((b) => b.title) }));
}

export function shuffle<T>(list: T[], random = Math.random): T[] {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** A description without the names of the series, so that it doesn't give itself away. */
export function withoutNames(text: string, names: (string | null | undefined)[]) {
  const parts = names
    // "Title: Subtitle" goes by its first half too
    .flatMap((n) => (n ? [n, n.split(/\s*[:–—-]\s+/)[0]] : []))
    .filter((n) => n.length > 2)
    .sort((a, b) => b.length - a.length)
    .map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return parts.length ? text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${[...new Set(parts)].join('|')})(?![\\p{L}\\p{N}])`, 'giu'), '▇▇▇') : text;
}
