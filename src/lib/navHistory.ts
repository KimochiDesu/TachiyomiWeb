// Which page each entry of this tab's history is, so "back to X" can step back to X when it's the entry
// before, instead of opening X again on top (then Back/Escape from X would return to where we just were).
import type { NavigateFunction } from 'react-router-dom';

const KEY = 'navHistory';

function read(): Record<number, string> {
  try {
    return JSON.parse(sessionStorage.getItem(KEY) || '{}');
  } catch {
    return {};
  }
}

// compare paths whether or not they're percent-encoded
const norm = (p: string) => {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};

const idx = (): number => window.history.state?.idx ?? 0;

/** Notes the page now showing (call on every location change). */
export function recordLocation(path: string) {
  const all = read();
  const i = idx();
  all[i] = norm(path);
  // entries past this one are gone once we've moved somewhere new from here
  for (const k of Object.keys(all)) if (Number(k) > i) delete all[Number(k)];
  sessionStorage.setItem(KEY, JSON.stringify(all));
}

/** Goes to `path`: back one step if that's the page before this one, else in place of this one. */
export function backTo(nav: NavigateFunction, path: string) {
  const i = idx();
  if (i > 0 && read()[i - 1] === norm(path)) nav(-1);
  else nav(path, { replace: true });
}
