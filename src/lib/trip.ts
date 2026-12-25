// Ready for a trip: which chapters to take along so that there's enough to read.
export interface Taking<C> {
  id: string;
  /** how long one chapter takes you, in ms */
  each: number;
  /** not read yet, in reading order */
  chapters: C[];
}

/** One chapter of each series in turn, the first series first, until the time is full: [{ id, chapters }]. */
export function fillTrip<C>(list: Taking<C>[], ms: number): { id: string; each: number; chapters: C[] }[] {
  const out = list.map((x) => ({ id: x.id, each: x.each, chapters: [] as C[] }));
  let left = ms;
  for (let i = 0, any = true; any; i++) {
    any = false;
    for (const [k, x] of list.entries()) {
      if (left <= 0) return out.filter((o) => o.chapters.length);
      if (i >= x.chapters.length || x.each <= 0) continue;
      out[k].chapters.push(x.chapters[i]);
      left -= x.each;
      any = true;
    }
  }
  return out.filter((o) => o.chapters.length);
}
