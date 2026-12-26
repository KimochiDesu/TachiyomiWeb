// Authors you follow: the server looks for new works of theirs once a week (server/follows.mjs).
import type { Entry } from './anilist';
import { createStore } from './store';

export interface Follow {
  name: string;
  title: string;
  url?: string;
  /** fresh: when it turned up, 0 for what was there from the beginning */
  works: (Entry & { fresh: number })[];
}
export const followStore = createStore<Follow[] | null>(null);

async function call(body?: unknown) {
  const r = await fetch('/__follows', body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  const data = await r.json().catch(() => ({ error: `HTTP ${r.status}` }));
  if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
  followStore.set(data.items);
}
export const loadFollows = () => call();
export const setFollow = (name: string, title: string, on: boolean) => call({ name, title, on });
