import { useEffect, useRef, useState } from 'react';

/**
 * How many of a long list to draw: a first screenful, then more as the end comes near (a big library opens at
 * once instead of drawing every cover first). Starts over when `reset` changes (another tab, search or sort).
 * Put the returned ref on an element after the list.
 */
export function useProgressive(total: number, reset: unknown, step = 60) {
  const [shown, setShown] = useState(step);
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => setShown(step), [reset, step]);
  const more = shown < total;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more) return;
    const io = new IntersectionObserver((e) => e.some((x) => x.isIntersecting) && setShown((n) => n + step), { rootMargin: '1500px 0px' });
    io.observe(el);
    return () => io.disconnect();
  }, [more, step, shown]);
  return { shown: Math.min(shown, total), sentinel, atLeast: (n: number) => setShown((s) => Math.max(s, n)) };
}
