// AniList and MyAnimeList on the website: the server keeps the sign-ins and does the updating (server/tracking.mjs).
import { createStore } from './store';

export type TrackService = 'anilist' | 'mal';
export type TrackKind = 'manga' | 'anime';
export type TrackStatus = 'current' | 'completed' | 'paused' | 'dropped' | 'planning';
export interface TrackerInfo {
  name: string;
  /** an admin has set it up */
  configured: boolean;
  /** the account signed in there */
  user: string | null;
  error: string | null;
  /** admins only */
  clientId?: string;
}
export interface TrackerState {
  services: Record<TrackService, TrackerInfo>;
  admin: boolean;
  callback: string;
}
export interface TrackLink {
  id: number;
  title: string;
  url: string;
  total: number;
  status: TrackStatus;
  progress: number;
  score: number;
  /** not sent yet: the tracker didn't take it */
  waiting?: boolean;
  error: string | null;
}
export type TrackLinks = Partial<Record<TrackService, TrackLink>>;
export interface TrackResult {
  id: number;
  title: string;
  url: string;
  cover: string | null;
  year: number | null;
  format: string | null;
  total: number;
}

export const trackerStore = createStore<TrackerState | null>(null);

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/__track${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data as T;
}
const keep = (s: TrackerState) => (trackerStore.set(() => s), s);

export const loadTrackers = () => call<TrackerState>('GET', '').then(keep);
export const setTrackerClients = (ids: Partial<Record<TrackService, string>>) => call<TrackerState>('POST', '/config', ids).then(keep);
export const signOutTracker = (s: TrackService) => call<TrackerState>('DELETE', `/account/${s}`).then(keep);
export const searchTracker = (service: TrackService, kind: TrackKind, q: string) =>
  call<{ results: TrackResult[] }>('GET', `/search?${new URLSearchParams({ service, kind, q })}`).then((r) => r.results);

/** One entry of someone's whole list there; titles: every name it goes by */
export interface TrackListEntry extends TrackResult {
  titles: string[];
  status: TrackStatus;
  progress: number;
  score: number;
}
export const trackerList = (service: TrackService, kind: TrackKind) => call<{ entries: TrackListEntry[] }>('GET', `/list?${new URLSearchParams({ service, kind })}`).then((r) => r.entries);
export const importTrackLink = (service: TrackService, kind: TrackKind, id: string, { titles: _, cover: __, ...entry }: TrackListEntry) => call('POST', '/import', { service, kind, id, entry });

const links = (r: { links: TrackLinks }) => r.links;
export const getTrackLinks = (kind: TrackKind, id: string) => call<{ links: TrackLinks }>('GET', `/links?${new URLSearchParams({ kind, id })}`).then(links);
export const linkTracker = (service: TrackService, kind: TrackKind, id: string, remoteId: number) => call<{ links: TrackLinks }>('POST', '/links', { service, kind, id, remoteId }).then(links);
export const updateTrack = (service: TrackService, kind: TrackKind, id: string, patch: Partial<Pick<TrackLink, 'status' | 'progress' | 'score'>>) =>
  call<{ links: TrackLinks }>('PATCH', '/links', { service, kind, id, ...patch }).then(links);
export const unlinkTracker = (service: TrackService, kind: TrackKind, id: string) => call<{ links: TrackLinks }>('DELETE', `/links?${new URLSearchParams({ service, kind, id })}`).then(links);
/** An entry moved to another source keeps its links (nothing to do when it had none, or the server is away). */
export const moveTrackLinks = (kind: TrackKind, from: string, to: string) => call('POST', '/move', { kind, from, to }).catch(() => {});

const PENDING = 'tw.track.pending';
/** Goes to the tracker's own page to allow access; it sends the browser back to Settings → Tracking. */
export async function signInTracker(service: TrackService) {
  const r = await call<{ url: string; state: string }>('POST', '/start', { service, origin: location.origin });
  localStorage.setItem(PENDING, r.state);
  location.href = r.url;
}
/** Back from the tracker: finishes the sign-in with what it put in the address. Null when this isn't that. */
export function finishTracker(): Promise<TrackerState> | null {
  const hash = new URLSearchParams(location.hash.slice(1));
  const query = new URLSearchParams(location.search);
  const token = hash.get('access_token');
  const code = query.get('code');
  const refused = query.get('error') ?? hash.get('error');
  if (!token && !code && !refused) return null;
  const state = localStorage.getItem(PENDING) ?? '';
  localStorage.removeItem(PENDING);
  // the token must not stay in the address bar or the history
  history.replaceState(history.state, '', location.pathname);
  if (refused) return Promise.reject(new Error('Access was not allowed'));
  if (code && query.get('state') !== state) return Promise.reject(new Error('That sign-in was started somewhere else: try again'));
  return call<TrackerState>('POST', '/finish', token ? { state, token, expiresIn: hash.get('expires_in') } : { state, code }).then(keep);
}
