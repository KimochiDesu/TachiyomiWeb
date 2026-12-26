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
  /** when you first and last read or watched it; 0: never */
  first: number;
  last: number;
  started: boolean;
  /** it has ended and nothing is left */
  over: boolean;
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

export interface Chaptered {
  /** the first and the last time it was opened; 0: never */
  first: number;
  last: number;
  /** it has ended and nothing is left */
  over: boolean;
}

/** What you began and what you finished in each month, the newest month first. */
export function journal<T extends Chaptered>(list: T[]): { month: number; began: T[]; finished: T[] }[] {
  const months = new Map<number, { month: number; began: T[]; finished: T[] }>();
  const at = (t: number) => {
    const month = new Date(new Date(t).getFullYear(), new Date(t).getMonth(), 1).getTime();
    const m = months.get(month) ?? { month, began: [], finished: [] };
    months.set(month, m);
    return m;
  };
  for (const x of list) {
    if (x.first) at(x.first).began.push(x);
    if (x.over && x.last) at(x.last).finished.push(x);
  }
  for (const m of months.values()) {
    m.began.sort((a, b) => b.first - a.first);
    m.finished.sort((a, b) => b.last - a.last);
  }
  return [...months.values()].sort((a, b) => b.month - a.month);
}

/** The numbers that aren't there between the first and the last: [[12, 14], [20, 20]]. 10.5 counts as 10. */
export function gapsOf(numbers: number[]): [number, number][] {
  const have = [...new Set(numbers.filter((n) => n >= 0).map(Math.floor))].sort((a, b) => a - b);
  // a source that begins at chapter 40 has the first 39 missing too
  if (have[0] > 1) have.unshift(0);
  return have.slice(1).flatMap((n, i): [number, number][] => (n - have[i] > 1 ? [[have[i] + 1, n - 1]] : []));
}

/** When you read and watch: how often in each hour and on each weekday (from Monday), and the busiest day. */
export function habits(times: number[]) {
  const hours = Array<number>(24).fill(0);
  const weekdays = Array<number>(7).fill(0);
  const days = new Map<number, number>();
  for (const t of times) {
    if (t <= 0) continue;
    const d = new Date(t);
    hours[d.getHours()]++;
    weekdays[(d.getDay() + 6) % 7]++;
    days.set(startOfDay(t), (days.get(startOfDay(t)) ?? 0) + 1);
  }
  const top = (list: number[]) => list.indexOf(Math.max(...list));
  const best = [...days].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0];
  return { hours, weekdays, hour: top(hours), weekday: top(weekdays), best: best ? { at: best[0], n: best[1] } : null };
}

/** How many chapters and episodes of each genre, the most first. A series counts in each of its genres. */
export function byGenre(series: { genres: string[]; n: number }[]): { name: string; n: number }[] {
  const all = new Map<string, { name: string; n: number }>();
  for (const s of series)
    // the sources write the same genre in different ways
    for (const [key, name] of new Map(s.genres.map((g) => [g.trim().toLowerCase(), g.trim()]))) {
      if (!key) continue;
      const e = all.get(key) ?? { name, n: 0 };
      e.n += s.n;
      all.set(key, e);
    }
  return [...all.values()].filter((g) => g.n).sort((a, b) => b.n - a.n || a.name.localeCompare(b.name));
}
