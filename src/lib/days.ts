// Days and time: what you opened on which day, and what fits in the time you have.
export const startOfDay = (t: number) => {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

export interface Leftover {
  kind: 'manga' | 'anime';
  id: string;
  title: string;
  cover?: string;
  /** chapters or episodes not read or seen */
  left: number;
  /** how long they'd take you; 0 when that isn't known */
  ms: number;
  /** when you last read or watched it; 0: never */
  last: number;
  started: boolean;
}

/** What fits in the time you have: what you've begun first, then what uses the time best. */
export const fitting = (list: Leftover[], ms: number) =>
  list.filter((x) => x.left > 0 && x.ms > 0 && x.ms <= ms).sort((a, b) => Number(b.started) - Number(a.started) || b.ms - a.ms);

/** Begun, more to read, and not opened for `days`: the longest forgotten last. */
export const leftBehind = (list: Leftover[], days: number, now = Date.now()) =>
  list.filter((x) => x.started && x.left > 0 && x.last > 0 && now - x.last > days * 864e5).sort((a, b) => b.last - a.last);

/** A year of days, by weeks from Monday: [[{ at, n }]], the last week up to today. */
export function yearOfDays(times: number[], now = Date.now()) {
  const count = new Map<number, number>();
  for (const t of times) if (t > 0) count.set(startOfDay(t), (count.get(startOfDay(t)) ?? 0) + 1);
  const today = new Date(startOfDay(now));
  const monday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - ((today.getDay() + 6) % 7));
  return Array.from({ length: 53 }, (_, w) =>
    Array.from({ length: 7 }, (_, d) => new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() - (52 - w) * 7 + d).getTime())
      .filter((at) => at <= today.getTime())
      .map((at) => ({ at, n: count.get(at) ?? 0 })),
  );
}

/** What was opened on this date in earlier months and years: a year ago (or more) first, else half a year or a month. */
export function onThisDay<T extends { at: number }>(list: T[], now = Date.now()): { ago: string; items: T[] }[] {
  const n = new Date(now);
  const back = (months: number) => {
    const d = new Date(n.getFullYear(), n.getMonth() - months, n.getDate());
    // the 31st of a month that has 30 days
    return d.getDate() === n.getDate() ? d.getTime() : NaN;
  };
  const text = (m: number) => (m % 12 ? (m === 1 ? 'A month ago' : `${m} months ago`) : m === 12 ? 'A year ago' : `${m / 12} years ago`);
  return [12, 24, 36, 48, 60, 6, 3, 1]
    .map((m) => ({ ago: text(m), items: list.filter((x) => startOfDay(x.at) === back(m)).sort((a, b) => b.at - a.at) }))
    .filter((x) => x.items.length);
}
