// The last searches of all sources, in this browser.
import { createStore } from './store';

const KEY = 'recentSearches';
const MAX = 10;
const read = (): string[] => {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};
export const recentStore = createStore<string[]>(read());
recentStore.subscribe(() => localStorage.setItem(KEY, JSON.stringify(recentStore.get())));

/** The newest first; the same words again (in other capitals too) move up. */
export const withSearch = (list: string[], q: string) => [q, ...list.filter((x) => x.toLowerCase() !== q.toLowerCase())].slice(0, MAX);
export function searched(q: string) {
  if (q.trim()) recentStore.set((l) => withSearch(l, q.trim()));
}
