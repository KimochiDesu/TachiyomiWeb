// "About 6 hours to finish": what's left of a series at your own pace.

/** The middle value: one chapter left open for an hour doesn't count for much. */
export function median(list: number[]) {
  const s = [...list].sort((a, b) => a - b);
  return s.length ? (s[(s.length - 1) >> 1] + s[s.length >> 1]) / 2 : 0;
}

/** Your usual time for one: this series' own when a few are known, else all of them. */
export const paceOf = (own: number[], all: number[]) => median(own.length >= 3 ? own : all);

/** How many are left, with a number uploaded by several groups counted once (and not if it was read in another version). */
export function countLeft(items: { number: number; done: boolean }[]) {
  const done = new Set(items.filter((i) => i.done && i.number >= 0).map((i) => i.number));
  const left = new Set<number>();
  let unnumbered = 0;
  for (const i of items) {
    if (i.done) continue;
    if (i.number < 0) unnumbered++;
    else if (!done.has(i.number)) left.add(i.number);
  }
  return left.size + unnumbered;
}

export function timeLeftText(ms: number) {
  const min = ms / 60e3;
  if (min < 1) return '';
  if (min < 55) return `about ${min < 10 ? Math.round(min) : Math.round(min / 5) * 5} min to finish`;
  const h = min < 600 ? Math.round(min / 30) / 2 : Math.round(min / 60);
  return `about ${h.toLocaleString()} hour${h === 1 ? '' : 's'} to finish`;
}

/** " · 4 min left" beside the page number; nothing when the pace isn't known. */
export function chapterLeftText(msPerPage: number, pagesLeft: number) {
  if (!msPerPage) return '';
  const min = (msPerPage * pagesLeft) / 60e3;
  return min < 1 ? ' · under a minute left' : ` · ${Math.round(min)} min left`;
}
