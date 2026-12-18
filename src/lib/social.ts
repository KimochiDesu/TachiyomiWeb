// Social: series people on the same server recommended to you, who's online, and chat (server/social.mjs).
import { useEffect } from 'react';
import type { Anime, Manga } from '../db';
import { animeSourceName } from '../sources/anime';
import { sourceName } from '../sources';
import { accountStore } from './account';
import { createStore, toast } from './store';

export const EVERYONE = 'everyone';

export interface Person {
  id: string;
  name: string;
  displayName: string;
  avatar: number;
  online: boolean;
  lastSeen: number;
}

export interface SharedSeries {
  sourceId: string;
  url: string;
  title: string;
  thumbnailUrl?: string;
  author?: string;
  sourceName?: string;
  kind?: 'manga' | 'anime';
}

export interface Share {
  id: string;
  from: string;
  to: string;
  series: SharedSeries;
  note: string;
  at: number;
  seen: boolean;
  /** how the person it was sent to answered */
  reaction?: 'like' | 'added' | null;
}

export interface Message {
  id: string;
  from: string;
  text: string;
  at: number;
}

export interface Conversation {
  /** a person's id, or EVERYONE */
  with: string;
  last: Message;
  unread: number;
  /** read receipts: when the other person last read it (0 for everyone) */
  theirRead?: number;
}

export interface SocialState {
  available: boolean;
  loaded: boolean;
  me: string;
  people: Person[];
  shares: Share[];
  sent: Share[];
  conversations: Conversation[];
  /** messages of conversations opened in this tab */
  threads: Record<string, Message[]>;
  /** the conversation on screen (its new messages count as read) */
  open: string | null;
  /** watch parties you're invited to and haven't joined */
  invites: Party[];
  /** conversations that don't notify (a person's id, or EVERYONE); shared with the app through the server */
  mutes: string[];
  /** who's typing where: conversation -> { from, until } */
  typing: Record<string, { from: string; until: number }>;
}

/** Watching an episode together: play, pause and seek reach everyone in it. */
export interface PartyEpisode {
  url: string;
  name: string;
  number: number;
}
export interface PartyState {
  playing: boolean;
  position: number;
  /** server time of the change */
  at: number;
  by: string;
}
export interface Party {
  id: string;
  host: string;
  members: string[];
  invited: string[];
  series: SharedSeries;
  episode: PartyEpisode;
  state: PartyState;
  /** the host's message with the invite */
  note?: string;
}

/** A report to the server's admins about an account, or one of its messages. */
export interface Report {
  id: string;
  from: string;
  user: string;
  message: { id: string; text: string; at: number; conversation: string } | null;
  reason: string;
  at: number;
  status: 'open' | 'resolved' | 'dismissed';
  by?: string;
  done?: number;
}
export type PartyEvent =
  | { type: 'party'; party: Party }
  | { type: 'party-state'; id: string; episode: PartyEpisode; state: PartyState }
  | { type: 'party-end'; id: string }
  | { type: 'party-chat'; id: string; message: Message };

const partyListeners = new Set<(e: PartyEvent) => void>();
/** The watch page follows its party's changes with this. */
export function onPartyEvent(fn: (e: PartyEvent) => void) {
  partyListeners.add(fn);
  return () => void partyListeners.delete(fn);
}

export async function startParty(to: string[], series: SharedSeries, episode: PartyEpisode, state?: { playing: boolean; position: number }, note?: string): Promise<Party> {
  return (await call<{ party: Party }>('POST', '/party', { to, series, episode, state, note })).party;
}
/** An invite you can't take now: the server tells you again in a few minutes, if the party is still on. */
export function remindParty(id: string, minutes = 10) {
  socialStore.set((p) => ({ ...p, invites: p.invites.filter((x) => x.id !== id) }));
  return call('POST', `/party/${id}/remind`, { minutes });
}
export async function joinParty(id: string): Promise<Party> {
  socialStore.set((p) => ({ ...p, invites: p.invites.filter((x) => x.id !== id) }));
  return (await call<{ party: Party }>('POST', `/party/${id}/join`)).party;
}
export function leaveParty(id: string) {
  return call('POST', `/party/${id}/leave`).catch(() => {});
}
export function sendPartyState(id: string, playing: boolean, position: number, episode?: PartyEpisode) {
  return call('POST', `/party/${id}/state`, { playing, position, episode }).catch(() => {});
}
export async function sendPartyChat(id: string, text: string): Promise<Message> {
  return (await call<{ message: Message }>('POST', `/party/${id}/chat`, { text })).message;
}
export function dismissInvite(id: string) {
  socialStore.set((p) => ({ ...p, invites: p.invites.filter((x) => x.id !== id) }));
}

export const socialStore = createStore<SocialState>({
  available: false,
  loaded: false,
  me: '',
  people: [],
  shares: [],
  sent: [],
  conversations: [],
  threads: {},
  open: null,
  invites: [],
  mutes: [],
  typing: {},
});

async function call<T = any>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/__social${path}`, {
    method,
    credentials: 'same-origin',
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}

export function personName(p: Pick<Person, 'name' | 'displayName'> | undefined) {
  return p ? p.displayName || p.name : 'Someone';
}

export function personById(id: string) {
  return socialStore.get().people.find((p) => p.id === id);
}

export async function loadSocial() {
  try {
    const s = await call('GET', '/state');
    socialStore.set((prev) => ({ ...prev, ...s, invites: s.invites ?? [], mutes: s.mutes ?? [], available: true, loaded: true }));
  } catch {
    socialStore.set((prev) => ({ ...prev, available: false, loaded: true }));
  }
}

let events: EventSource | null = null;

function onEvent(e: MessageEvent) {
  let ev: any;
  try {
    ev = JSON.parse(e.data);
  } catch {
    return;
  }
  const s = socialStore.get();
  switch (ev.type) {
    case 'hello':
      // (re)connected: catch up on anything missed while away (a reconnect reuses the first address: say again whether this tab is on screen)
      loadSocial();
      call('POST', '/visible', { tab: TAB, visible: !!onScreen() }).catch(() => {});
      break;
    case 'presence':
      socialStore.set((p) => ({ ...p, people: p.people.map((x) => (x.id === ev.id ? { ...x, online: ev.online, lastSeen: ev.lastSeen } : x)) }));
      break;
    case 'share': {
      const same = (x: Share) => x.id === ev.share.id || (x.from === ev.share.from && x.series.sourceId === ev.share.series.sourceId && x.series.url === ev.share.series.url);
      // sending the same series again replaces the earlier one
      socialStore.set((p) => ({ ...p, shares: [ev.share, ...p.shares.filter((x) => !same(x))] }));
      const from = personName(personById(ev.share.from));
      toast(`${from} recommended ${ev.share.series.title}`);
      break;
    }
    case 'seen':
      loadSocial();
      break;
    case 'party-invite': {
      socialStore.set((p) => ({ ...p, invites: [ev.party, ...p.invites.filter((x) => x.id !== ev.party.id)] }));
      toast(`${personName(personById(ev.from))} invited you to watch ${ev.party.series.title} together (see Social)`);
      break;
    }
    case 'party-end':
      socialStore.set((p) => ({ ...p, invites: p.invites.filter((x) => x.id !== ev.id) }));
      partyListeners.forEach((fn) => fn(ev));
      break;
    case 'party':
    case 'party-state':
    case 'party-chat':
      partyListeners.forEach((fn) => fn(ev));
      break;
    case 'typing': {
      socialStore.set((p) => ({ ...p, typing: { ...p.typing, [ev.with]: { from: ev.from, until: Date.now() + 6000 } } }));
      setTimeout(() => socialStore.set((p) => (p.typing[ev.with]?.until ?? 0) <= Date.now() ? { ...p, typing: withoutKey(p.typing, ev.with) } : p), 6100);
      break;
    }
    case 'seen-by':
      socialStore.set((p) => ({ ...p, conversations: p.conversations.map((c) => (c.with === ev.with ? { ...c, theirRead: ev.at } : c)) }));
      break;
    case 'share-reaction': {
      const set = (x: Share) => (x.id === ev.id ? { ...x, reaction: ev.reaction } : x);
      socialStore.set((p) => ({ ...p, shares: p.shares.map(set), sent: p.sent.map(set) }));
      const sh = s.sent.find((x) => x.id === ev.id);
      if (sh && ev.by !== s.me && ev.reaction) toast(`${personName(personById(ev.by))} ${ev.reaction === 'added' ? 'added' : 'liked'} ${sh.series.title}`);
      break;
    }
    case 'message-deleted':
      socialStore.set((p) => ({ ...p, threads: p.threads[ev.with] ? { ...p.threads, [ev.with]: p.threads[ev.with].filter((m) => m.id !== ev.id) } : p.threads }));
      loadSocial();
      break;
    case 'party-remind':
      socialStore.set((p) => ({ ...p, invites: [ev.party, ...p.invites.filter((x) => x.id !== ev.party.id)] }));
      toast(`The watch party of ${ev.party.series.title} is still on (see Social)`);
      break;
    case 'report':
      toast(`${personName(personById(ev.report.from))} reported ${personName(personById(ev.report.user))} (Settings → Account)`);
      break;
    case 'mutes':
      socialStore.set((p) => ({ ...p, mutes: ev.mutes ?? [] }));
      break;
    case 'read':
      socialStore.set((p) => ({ ...p, conversations: p.conversations.map((c) => (c.with === ev.with ? { ...c, unread: 0 } : c)) }));
      break;
    case 'message': {
      const key: string = ev.with;
      const mine = ev.message.from === s.me;
      const watching = s.open === key && document.visibilityState === 'visible';
      socialStore.set((p) => {
        const thread = p.threads[key];
        const threads = thread && !thread.some((m) => m.id === ev.message.id) ? { ...p.threads, [key]: [...thread, ev.message] } : p.threads;
        const old = p.conversations.find((c) => c.with === key);
        const unread = mine || watching ? 0 : (old?.unread ?? 0) + 1;
        const conversations = [{ ...old, with: key, last: ev.message, unread }, ...p.conversations.filter((c) => c.with !== key)];
        // whoever sent it isn't typing any more
        const typing = p.typing[key]?.from === ev.message.from ? withoutKey(p.typing, key) : p.typing;
        return { ...p, threads, conversations, typing };
      });
      if (watching && !mine) call('GET', `/messages?with=${encodeURIComponent(key)}`).catch(() => {});
      // a muted conversation still counts as unread, but quietly
      if (!mine && !watching && !s.mutes.includes(key)) {
        const who = personName(personById(ev.message.from));
        toast(key === EVERYONE ? `${who} (everyone): ${ev.message.text.slice(0, 60)}` : `${who}: ${ev.message.text.slice(0, 60)}`);
      }
      break;
    }
  }
}

/** This tab, to the server: while one of your tabs is on screen, Social's notifications don't go to your devices. */
const TAB = Math.random().toString(36).slice(2, 12);
const onScreen = () => (document.visibilityState === 'visible' ? 1 : 0);

/** Connects while signed in to a server with accounts; you show as online while a tab is open. */
export function startSocial() {
  document.addEventListener('visibilitychange', () => {
    if (events) call('POST', '/visible', { tab: TAB, visible: !!onScreen() }).catch(() => {});
  });
  const go = () => {
    const a = accountStore.get();
    if (!a.loaded || !a.me || events) return;
    events = new EventSource(`/__social/events?tab=${TAB}&visible=${onScreen()}`);
    events.onmessage = onEvent;
    events.onerror = () => {
      // without accounts (or signed out) the stream is refused: stop trying
      if (events?.readyState === EventSource.CLOSED) events = null;
    };
  };
  go();
  accountStore.subscribe(go);
}

export function useSocial() {
  return socialStore.use();
}

/** Unseen recommendations and unread messages, for the tab's badge. */
export function useSocialBadge() {
  const s = socialStore.use();
  return s.shares.filter((x) => !x.seen).length + s.conversations.reduce((n, c) => n + c.unread, 0);
}

export function seriesOf(m: Manga): SharedSeries {
  return {
    sourceId: m.sourceId,
    url: m.url,
    title: m.custom?.title || m.title,
    thumbnailUrl: m.thumbnailUrl,
    author: m.custom?.author || m.author,
    sourceName: sourceName(m.sourceId),
  };
}

/** An anime, shared the same way (opens in Anime for the person it's sent to). */
export function animeSeriesOf(a: Anime): SharedSeries {
  return {
    sourceId: a.sourceId,
    url: a.url,
    title: a.title,
    thumbnailUrl: a.thumbnailUrl,
    author: a.author,
    sourceName: animeSourceName(a.sourceId),
    kind: 'anime',
  };
}

export async function shareSeries(to: string[], items: SharedSeries[], note: string) {
  const r = await call<{ sent: number }>('POST', '/share', { to, items, note });
  loadSocial();
  return r.sent;
}

export function markSharesSeen(ids?: string[]) {
  socialStore.set((p) => ({ ...p, shares: p.shares.map((s) => (!ids || ids.includes(s.id) ? { ...s, seen: true } : s)) }));
  return call('POST', '/shares/seen', ids ? { ids } : {}).catch(() => {});
}

export async function dismissShare(id: string) {
  socialStore.set((p) => ({ ...p, shares: p.shares.filter((s) => s.id !== id), sent: p.sent.filter((s) => s.id !== id) }));
  await call('DELETE', `/shares/${encodeURIComponent(id)}`).catch(() => {});
}

function withoutKey<T>(o: Record<string, T>, k: string) {
  const c = { ...o };
  delete c[k];
  return c;
}

export async function openThread(withId: string) {
  socialStore.set((p) => ({ ...p, open: withId, conversations: p.conversations.map((c) => (c.with === withId ? { ...c, unread: 0 } : c)) }));
  const r = await call<{ messages: Message[]; read?: number }>('GET', `/messages?with=${encodeURIComponent(withId)}`);
  socialStore.set((p) => ({
    ...p,
    threads: { ...p.threads, [withId]: r.messages },
    conversations: p.conversations.map((c) => (c.with === withId ? { ...c, theirRead: r.read ?? c.theirRead } : c)),
  }));
}

let typingSent = 0;
/** While writing: the other person sees "typing…" (at most every 3 seconds). */
export function sendTyping(to: string) {
  if (Date.now() - typingSent < 3000) return;
  typingSent = Date.now();
  call('POST', '/typing', { to }).catch(() => {});
}

/** Answer a recommendation: 👍, or "added it" (the person who sent it sees it, and is told). */
export async function reactToShare(id: string, reaction: 'like' | 'added' | null) {
  socialStore.set((p) => ({ ...p, shares: p.shares.map((x) => (x.id === id ? { ...x, reaction, seen: true } : x)) }));
  await call('POST', `/shares/${encodeURIComponent(id)}/react`, { reaction });
}

/** Tell the server's admins about an account, or one of its messages. */
export function reportUser(user: string, reason: string, message?: string) {
  return call('POST', '/report', { user, reason, message });
}

export async function getReports(): Promise<Report[]> {
  return (await call<{ reports: Report[] }>('GET', '/reports')).reports;
}

export async function actOnReport(id: string, action: 'dismiss' | 'resolve' | 'delete-message'): Promise<Report> {
  return (await call<{ report: Report }>('POST', `/reports/${encodeURIComponent(id)}`, { action })).report;
}

export function isMuted(withId: string) {
  return socialStore.get().mutes.includes(withId);
}

/** Mutes or unmutes a conversation: it still counts as unread, but doesn't notify (here, on other devices or in the app). */
export async function setMuted(withId: string, muted: boolean) {
  const before = socialStore.get().mutes;
  socialStore.set((p) => ({ ...p, mutes: muted ? [...p.mutes.filter((x) => x !== withId), withId] : p.mutes.filter((x) => x !== withId) }));
  try {
    const r = await call<{ mutes: string[] }>('POST', '/mute', { with: withId, muted });
    socialStore.set((p) => ({ ...p, mutes: r.mutes }));
  } catch (e) {
    socialStore.set((p) => ({ ...p, mutes: before }));
    throw e;
  }
}

export function closeThread() {
  socialStore.set((p) => ({ ...p, open: null }));
}

export async function sendMessage(to: string, text: string) {
  const r = await call<{ message: Message }>('POST', '/messages', { to, text });
  socialStore.set((p) => {
    const thread = p.threads[to] ?? [];
    return thread.some((m) => m.id === r.message.id) ? p : { ...p, threads: { ...p.threads, [to]: [...thread, r.message] } };
  });
}

/** Load the state once a screen that shows it is open. */
export function useLoadSocial() {
  useEffect(() => {
    loadSocial();
  }, []);
}

export function lastSeenText(p: Person) {
  if (p.online) return 'Online';
  if (!p.lastSeen) return 'Not seen yet';
  const mins = Math.round((Date.now() - p.lastSeen) / 60000);
  if (mins < 1) return 'Seen just now';
  if (mins < 60) return `Seen ${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `Seen ${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `Seen ${days} d ago` : `Seen ${new Date(p.lastSeen).toLocaleDateString()}`;
}
