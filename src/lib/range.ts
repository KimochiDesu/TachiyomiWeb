import { useRef, type Dispatch, type MouseEvent, type SetStateAction } from 'react';

/** Everything from one to the other in a list, in its order; only the second one when the first isn't in it (or there's none). */
export function rangeOf(ids: string[], from: string | null, to: string): string[] {
  const [a, b] = [from === null ? -1 : ids.indexOf(from), ids.indexOf(to)];
  return a < 0 || b < 0 ? [to] : ids.slice(Math.min(a, b), Math.max(a, b) + 1);
}

/** Selects or unselects one; with Shift held, everything between the last one and this one is added. */
export function useToggle(ids: string[], set: Dispatch<SetStateAction<Set<string>>>) {
  const last = useRef<string | null>(null);
  return (id: string, e?: MouseEvent) => {
    const from = last.current;
    last.current = id;
    set((s) => {
      const n = new Set(s);
      if (e?.shiftKey) rangeOf(ids, s.size ? from : null, id).forEach((x) => n.add(x));
      else if (!n.delete(id)) n.add(id);
      return n;
    });
  };
}
