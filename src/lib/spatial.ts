// Which thing on the screen a remote's arrow goes to next.
export type Direction = 'up' | 'down' | 'left' | 'right';
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

/** The nearest box that way (its place in the list), or -1. One straight ahead wins over a closer one to the side. */
export function nextBox(from: Box, boxes: Box[], dir: Direction) {
  const across = dir === 'left' || dir === 'right';
  const ahead = dir === 'right' || dir === 'down';
  // a box as [start, end] along the way and across it
  const along = (b: Box) => (across ? [b.left, b.right] : [b.top, b.bottom]);
  const beside = (b: Box) => (across ? [b.top, b.bottom] : [b.left, b.right]);
  const [s, e] = along(from);
  const [bs, be] = beside(from);
  let best = -1;
  let least = Infinity;
  boxes.forEach((b, i) => {
    const [s2, e2] = along(b);
    const middle = (s2 + e2) / 2;
    if (ahead ? middle <= e - 1 && s2 < e - 1 : middle >= s + 1 && e2 > s + 1) return;
    const gap = Math.max(0, ahead ? s2 - e : s - e2);
    const [bs2, be2] = beside(b);
    const off = Math.max(0, bs2 - be, bs - be2);
    const slant = Math.abs((bs2 + be2) / 2 - (bs + be) / 2);
    const cost = gap + off * 4 + slant * 0.1;
    if (cost < least) (least = cost), (best = i);
  });
  return best;
}
