// Social: series people on the same server recommended to you, who's online, and chat (server/social.mjs).
import type { ExtensionKind } from './repos';
import { plainText } from './marks';
import { useEffect } from 'react';
import type { Anime, Manga } from '../db';
import { animeSourceName } from '../sources/anime';
import { sourceName } from '../sources';
import { accountStore } from './account';
import { createStore, toast } from './store';
import { inDesktopApp, showLiveNotification } from './serverUpdates';
import type { RemoteMessage } from './remote';

export const EVERYONE = 'everyone';

export interface Person {
  id: string;
  name: string;
  displayName: string;
  avatar: number;
  online: boolean;
  /** where: 'web', 'app' or both */
  on?: string[];
  lastSeen: number;
  /** a line they wrote about themselves */
  status?: string;
}

export interface SharedSeries {
  sourceId: string;
  url: string;
  title: string;
  thumbnailUrl?: string;
  author?: string;
  sourceName?: string;
  /** 'book': someone's own books (lib/books.ts), added by whoever gets them */
  kind?: 'manga' | 'anime' | 'book';
  /** a book's files on the server, and their size in bytes */
  books?: string[];
  size?: number;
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

export interface Poll {
  /** votes: who chose it */
  options: { text: string; votes: string[] }[];
  closed?: number;
}

/** a planned watch party: going has everyone who answered */
export interface Plan {
  series: SharedSeries;
  when: number;
  going: Record<string, boolean>;
}

/** Guess the cover: it gets clearer with every step; the title and who had it once it's done */
export interface CoverGame {
  /** none: guess the series */
  kind?: 'character';
  image: string;
  step: number;
  hint?: string;
  done?: boolean;
  title?: string;
  /** the series a character is from */
  from?: string;
  winner?: string;
}

export interface Badge {
  id: string;
  name: string;
  what: string;
  levels: number[];
  /** the drawing on a 64 x 64 field: [path, color, opacity], in order */
  art: [string, string, number][];
  have: number;
  /** how many of the levels are reached */
  level: number;
  next: number | null;
}

export interface Message {
  id: string;
  from: string;
  text: string;
  at: number;
  /** when it was last edited */
  edited?: number | null;
  /** in Everyone and groups: the people it @mentions */
  mentions?: string[] | null;
  /** a picture: its id (imageUrl) */
  image?: string;
  /** emoji (or :name: of the server's own) -> who reacted */
  reactions?: Record<string, string[]>;
  /** a poll: text is its question */
  poll?: Poll;
  plan?: Plan;
  game?: CoverGame;
  pinned?: { by: string; at: number } | null;
  /** sent on from another conversation */
  forwarded?: boolean;
  /** what it replies to (a short copy) */
  reply?: { id: string; from: string; text: string };
}

/** One of the server's own emojis, used as :name: */
export interface CustomEmoji {
  name: string;
  image: string;
}

/** A group chat; its id is used wherever a person's is */
export interface Group {
  id: string;
  name: string;
  owner: string;
  members: string[];
  image?: string;
  /** for admins: the Everyone chat of another group of people (Admin → Groups of people) */
  everyone?: boolean;
}

export interface Conversation {
  /** a person's or a group's id, or EVERYONE */
  with: string;
  last: Message;
  unread: number;
  /** unread messages that @mention you (Everyone) */
  mentions?: number;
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
  /** the groups you're in */
  groups: Group[];
  /** from the admins, until you close it */
  announcement: { id: string; text: string; by: string; at: number } | null;
  /** messages of conversations opened in this tab */
  threads: Record<string, Message[]>;
  /** the conversation on screen (its new messages count as read) */
  open: string | null;
  /** watch parties you're invited to and haven't joined */
  invites: Party[];
  /** planned watch parties still to come, in your conversations */
  plans: { with: string; message: Message }[];
  /** conversations that don't notify (a person's id, or EVERYONE); shared with the app through the server */
  mutes: string[];
  /** your own notes about other people (only you see them): person id -> text */
  notes: Record<string, string>;
  /** who's typing where: conversation -> { from, until } */
  typing: Record<string, { from: string; until: number }>;
  /** the server's own emojis */
  emojis: CustomEmoji[];
  admin?: boolean;
  /** admins: extensions people asked for and nobody installed or dismissed yet */
  openExtensionRequests?: number;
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
  message: { id: string; text: string; at: number; conversation: string; commentKey?: string; series?: string } | null;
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

const remoteListeners = new Set<(m: RemoteMessage) => void>();
/** What your other tabs and devices say about a player and its remote (lib/remote.ts). */
export function onRemote(fn: (m: RemoteMessage) => void) {
  remoteListeners.add(fn);
  return () => void remoteListeners.delete(fn);
}
/** "Open on your phone" was pressed on another device, or this one just connected (lib/openOnPhone.ts). */
export const openListeners = new Set<() => void>();
export const sendOpen = (series: SharedSeries) => call('POST', '/open', { series });
export const takeOpen = (): Promise<{ series: SharedSeries | null }> => call('POST', '/open/take', {});
export const sendRemote = (m: RemoteMessage) => call('POST', '/remote', m);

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
  groups: [],
  announcement: null,
  threads: {},
  open: null,
  invites: [], plans: [],
  mutes: [],
  notes: {},
  typing: {},
  emojis: [],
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

export const groupById = (id: string) => socialStore.get().groups.find((g) => g.id === id);
/** Everyone or a group: more people than the two of you */
export const isShared = (withId: string) => withId === EVERYONE || !!groupById(withId);
export const convTitle = (withId: string) => (withId === EVERYONE ? 'Everyone' : (groupById(withId)?.name ?? personName(personById(withId))));

export async function loadSocial() {
  try {
    const s = await call('GET', '/state');
    // the open conversation is being read: this answer may be from just before the server knew
    const seen = (c: Conversation, open: string | null) => (c.with === open && document.visibilityState === 'visible' ? { ...c, unread: 0, mentions: 0 } : c);
    socialStore.set((prev) => ({ ...prev, ...s, conversations: s.conversations.map((c: Conversation) => seen(c, prev.open)), invites: s.invites ?? [], plans: s.plans ?? [], mutes: s.mutes ?? [], notes: s.notes ?? {}, emojis: s.emojis ?? [], available: true, loaded: true }));
  } catch {
    socialStore.set((prev) => ({ ...prev, available: false, loaded: true }));
  }
}

let events: EventSource | null = null;

/** What other people do, said in a pop-up; never over a chapter or an episode (the Social badge has it afterwards). */
const tell: typeof toast = (...a) => {
  if (!/^\/(reader|watch)\//.test(location.pathname)) toast(...a);
};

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
      openListeners.forEach((fn) => fn());
      break;
    case 'open':
      openListeners.forEach((fn) => fn());
      break;
    case 'presence':
      socialStore.set((p) => ({ ...p, people: p.people.map((x) => (x.id === ev.id ? { ...x, online: ev.online, on: ev.on, lastSeen: ev.lastSeen } : x)) }));
      break;
    case 'remote':
      remoteListeners.forEach((fn) => fn(ev.msg));
      break;
    case 'status':
      socialStore.set((p) => ({ ...p, people: p.people.map((x) => (x.id === ev.id ? { ...x, status: ev.status } : x)) }));
      break;
    case 'share': {
      const same = (x: Share) => x.id === ev.share.id || (x.from === ev.share.from && x.series.sourceId === ev.share.series.sourceId && x.series.url === ev.share.series.url);
      // sending the same series again replaces the earlier one
      socialStore.set((p) => ({ ...p, shares: [ev.share, ...p.shares.filter((x) => !same(x))] }));
      const from = personName(personById(ev.share.from));
      tell(`${from} recommended ${ev.share.series.title}`);
      break;
    }
    case 'seen':
      loadSocial();
      break;
    case 'party-invite': {
      socialStore.set((p) => ({ ...p, invites: [ev.party, ...p.invites.filter((x) => x.id !== ev.party.id)] }));
      tell(`${personName(personById(ev.from))} invited you to watch ${ev.party.series.title} together (see Social)`);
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
      if (sh && ev.by !== s.me && ev.reaction) tell(`${personName(personById(ev.by))} ${ev.reaction === 'added' ? 'added' : 'liked'} ${sh.series.title}`);
      break;
    }
    case 'message-reaction':
      socialStore.set((p) => {
        const t = p.threads[ev.with];
        return t ? { ...p, threads: { ...p.threads, [ev.with]: t.map((m) => (m.id === ev.id ? { ...m, reactions: ev.reactions } : m)) } } : p;
      });
      break;
    case 'message-poll':
      setPoll(ev.with, ev.id, ev.poll);
      break;
    case 'message-changed': {
      const patched = (m: Message) => (m.id === ev.id ? { ...m, ...ev.patch } : m);
      socialStore.set((p) => ({
        ...p,
        threads: p.threads[ev.with] ? { ...p.threads, [ev.with]: p.threads[ev.with].map(patched) } : p.threads,
        conversations: p.conversations.map((c) => (c.with === ev.with ? { ...c, last: patched(c.last) } : c)),
        plans: p.plans.map((x) => ({ ...x, message: patched(x.message) })),
      }));
      break;
    }
    case 'plan-remind':
      toast(ev.started ? `Time to watch ${ev.message.plan.series.title} together (see Social)` : `Watching ${ev.message.plan.series.title} together in a few minutes`, undefined, 8000);
      break;
    case 'groups':
      socialStore.set((p) => ({ ...p, groups: ev.groups ?? [] }));
      loadSocial();
      break;
    case 'announcement':
      socialStore.set((p) => ({ ...p, announcement: ev.announcement ?? null }));
      break;
    case 'emojis':
      socialStore.set((p) => ({ ...p, emojis: ev.emojis ?? [] }));
      break;
    case 'message-deleted':
      socialStore.set((p) => ({ ...p, threads: p.threads[ev.with] ? { ...p.threads, [ev.with]: p.threads[ev.with].filter((m) => m.id !== ev.id) } : p.threads }));
      loadSocial();
      break;
    case 'party-remind':
      socialStore.set((p) => ({ ...p, invites: [ev.party, ...p.invites.filter((x) => x.id !== ev.party.id)] }));
      toast(`The watch party of ${ev.party.series.title} is still on (see Social)`);
      break;
    case 'extension-request': {
      const r: ExtensionRequest = ev.request;
      const had = extensionRequestStore.get().list.find((x) => x.id === r.id);
      extensionRequestStore.set((p) => ({ ...p, list: [r, ...p.list.filter((x) => x.id !== r.id)] }));
      if (s.admin && r.status === 'open') tell(`${r.name} was requested (Browse → Extensions)`);
      else if (!s.admin && r.status === 'installed' && had?.status !== 'installed') tell(`${r.name} is installed: you asked for it`);
      break;
    }
    case 'report':
      tell(`${personName(personById(ev.report.from))} reported ${personName(personById(ev.report.user))} (Settings → Account)`);
      break;
    case 'mutes':
      socialStore.set((p) => ({ ...p, mutes: ev.mutes ?? [] }));
      break;
    case 'comment':
      upsertComment(ev.key, ev.comment);
      commentChanges.set((n) => n + 1);
      break;
    case 'notify':
      showLiveNotification(ev.notification);
      break;
    case 'comment-deleted':
      commentChanges.set((n) => n + 1);
      commentsStore.set((all) => (all[ev.key] ? { ...all, [ev.key]: all[ev.key].filter((x) => x.id !== ev.id) } : all));
      break;
    case 'comment-reaction':
      commentsStore.set((all) => (all[ev.key] ? { ...all, [ev.key]: all[ev.key].map((x) => (x.id === ev.id ? { ...x, reactions: ev.reactions } : x)) } : all));
      break;
    case 'notes':
      socialStore.set((p) => ({ ...p, notes: ev.notes ?? {} }));
      break;
    case 'read':
      socialStore.set((p) => ({ ...p, conversations: p.conversations.map((c) => (c.with === ev.with ? { ...c, unread: 0, mentions: 0 } : c)) }));
      break;
    case 'message': {
      const key: string = ev.with;
      const mine = ev.message.from === s.me;
      const watching = s.open === key && document.visibilityState === 'visible';
      const mentionsMe = !!ev.message.mentions?.includes(s.me);
      socialStore.set((p) => {
        const thread = p.threads[key];
        const threads = thread && !thread.some((m) => m.id === ev.message.id) ? { ...p.threads, [key]: [...thread, ev.message] } : p.threads;
        const old = p.conversations.find((c) => c.with === key);
        const unread = mine || watching ? 0 : (old?.unread ?? 0) + 1;
        const mentions = mine || watching ? 0 : (old?.mentions ?? 0) + (mentionsMe ? 1 : 0);
        const conversations = [{ ...old, with: key, last: ev.message, unread, mentions }, ...p.conversations.filter((c) => c.with !== key)];
        // whoever sent it isn't typing any more
        const typing = p.typing[key]?.from === ev.message.from ? withoutKey(p.typing, key) : p.typing;
        return { ...p, threads, conversations, typing };
      });
      if (ev.message.plan) loadSocial();
      if (watching && !mine) call('GET', `/messages?with=${encodeURIComponent(key)}`).catch(() => {});
      // a muted conversation still counts as unread, but quietly (a mention is always said)
      if (!mine && !watching && mentionsMe) tell(`${personName(personById(ev.message.from))} mentioned you: ${(plainText(ev.message.text) || 'Picture').slice(0, 60)}`);
      else if (!mine && !watching && !s.mutes.includes(key)) {
        const who = personName(personById(ev.message.from));
        const said = (plainText(ev.message.text) || 'Picture').slice(0, 60);
        tell(isShared(key) ? `${who} (${convTitle(key)}): ${said}` : `${who}: ${said}`);
      }
      break;
    }
  }
}

/** This tab, to the server: while one of your tabs is on screen, Social's notifications don't go to your devices. */
const TAB = Math.random().toString(36).slice(2, 12);
// in the Windows app, a window behind others still counts as visible: there only the focused window is on screen
// (the app says when its window gains or loses focus: its web view always thinks it has it)
const onScreen = () => {
  if (document.visibilityState !== 'visible') return 0;
  if (!inDesktopApp()) return 1;
  const f = (window as { __twFocused?: boolean }).__twFocused;
  return (f ?? document.hasFocus()) ? 1 : 0;
};

/** Connects while signed in to a server with accounts; you show as online while a tab is open. */
export function startSocial() {
  const report = () => {
    if (events) call('POST', '/visible', { tab: TAB, visible: !!onScreen() }).catch(() => {});
  };
  document.addEventListener('visibilitychange', report);
  if (inDesktopApp()) {
    addEventListener('tw-focus', report);
  }
  const go = () => {
    const a = accountStore.get();
    if (!a.loaded || !a.me || events) return;
    events = new EventSource(`/__social/events?tab=${TAB}&visible=${onScreen()}`);
    events.onmessage = onEvent;
    events.onerror = () => {
      // it reconnects by itself, except after an answer like 502 (the server restarting)
      if (events?.readyState !== EventSource.CLOSED) return;
      events = null;
      setTimeout(go, 15_000);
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

/** Adds a shared book to your own ones; it arrives as those from your other devices do. Throws when there's no room. */
export async function addSharedBook(id: string) {
  await call('POST', `/shares/${encodeURIComponent(id)}/react`, { reaction: 'added' });
  socialStore.set((p) => ({ ...p, shares: p.shares.map((x) => (x.id === id ? { ...x, reaction: 'added', seen: true } : x)) }));
}

/** Tell the server's admins about an account, or one of its messages. */
export function reportUser(user: string, reason: string, message?: string, comment?: { id: string; key: string }) {
  return call('POST', '/report', { user, reason, message, ...(comment ? { comment: comment.id, commentKey: comment.key } : {}) });
}

/** A comment on a series. Replies (parent set) are one level deep. */
export interface Comment {
  id: string;
  from: string;
  text: string;
  at: number;
  parent?: string;
  spoiler?: boolean;
  /** the number of the chapter it's about: covered until you've read that far */
  chapter?: number;
  /** when it was last edited */
  edited?: number;
  /** removed, but kept for its replies */
  deleted?: boolean;
  mentions?: string[];
  reactions?: Record<string, string[]>;
}

/** A comment in Social's Comments tab: with its series. */
export interface FeedComment {
  key: string;
  title: string;
  kind: 'manga' | 'anime';
  thumbnailUrl: string | null;
  /** opens the series at its comments */
  link: string;
  comment: Comment;
}

/** goes up with every comment posted, edited or deleted anywhere (the Comments tab reloads) */
export const commentChanges = createStore(0);

export const loadCommentFeed = () => call<{ comments: FeedComment[] }>('GET', '/comments/feed').then((r) => r.comments);

/** A series' thread key, as the server makes it: its kind and its title, folded (case, accents, punctuation). */
export function threadKeyOf(kind: 'manga' | 'anime', title: string) {
  const folded = title.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return `${kind}:${folded}`;
}

/** the comment threads loaded in this tab: thread key -> comments (kept current by the server's events) */
export const commentsStore = createStore<Record<string, Comment[]>>({});

const upsertComment = (key: string, c: Comment) =>
  commentsStore.set((all) => {
    const list = all[key];
    if (!list) return all;
    const i = list.findIndex((x) => x.id === c.id);
    return { ...all, [key]: i < 0 ? [...list, c] : list.map((x) => (x.id === c.id ? c : x)) };
  });

/** Loads a series' comments: its thread key (one thread per kind and title, whatever the source). */
export async function loadComments(kind: 'manga' | 'anime', title: string): Promise<string> {
  const r = await call<{ key: string; comments: Comment[] }>('GET', `/comments?${new URLSearchParams({ kind, title })}`);
  commentsStore.set((all) => ({ ...all, [r.key]: r.comments }));
  return r.key;
}

export async function postComment(kind: 'manga' | 'anime', title: string, series: SharedSeries, text: string, opts: { parent?: string; spoiler?: boolean; chapter?: number } = {}) {
  const r = await call<{ key: string; comment: Comment }>('POST', '/comments', { kind, title, series, text, ...opts });
  upsertComment(r.key, r.comment);
  return r.comment;
}

// ---- cover of the day ----
export interface Daily {
  day: string;
  next: number;
  max: number;
  image: string;
  tries: string[];
  done: boolean;
  won: boolean;
  title?: string;
  hint?: string;
  streak: number;
  best: number;
  players: { id: string; tries: number; won: boolean }[];
}
export const getDaily = () => call<Daily>('GET', '/daily');
export const guessDaily = (guess: string) => call<Daily>('POST', '/daily', { guess });

export async function editComment(key: string, id: string, text: string, spoiler: boolean) {
  const r = await call<{ comment: Comment }>('PATCH', `/comments/${encodeURIComponent(id)}`, { key, text, spoiler });
  upsertComment(key, r.comment);
}

export async function deleteComment(key: string, id: string) {
  await call('DELETE', `/comments/${encodeURIComponent(id)}?${new URLSearchParams({ key })}`);
}

export async function reactToComment(key: string, id: string, emoji: string) {
  const r = await call<{ reactions: Record<string, string[]> }>('POST', `/comments/${encodeURIComponent(id)}/react`, { key, emoji });
  commentsStore.set((all) => (all[key] ? { ...all, [key]: all[key].map((x) => (x.id === id ? { ...x, reactions: r.reactions } : x)) } : all));
}

export async function getReports(): Promise<Report[]> {
  return (await call<{ reports: Report[] }>('GET', '/reports')).reports;
}

export async function actOnReport(id: string, action: 'dismiss' | 'resolve' | 'delete-message'): Promise<Report> {
  return (await call<{ report: Report }>('POST', `/reports/${encodeURIComponent(id)}`, { action })).report;
}

/** Someone asking the server's admins to install an extension (only admins may install them). */
export interface ExtensionRequest {
  id: string;
  kind: ExtensionKind;
  pkg: string;
  name: string;
  lang: string;
  version: string;
  iconUrl: string;
  repoUrl: string;
  at: number;
  status: 'open' | 'installed' | 'dismissed';
  done?: number;
  doneBy?: string;
  /** how many people asked */
  asked: number;
  /** admins: who asked, and what they wrote */
  by?: string[];
  notes?: Record<string, string>;
  /** others: whether you asked, and what you wrote */
  mine?: boolean;
  note?: string;
}

export const extensionRequestStore = createStore<{ list: ExtensionRequest[]; loaded: boolean }>({ list: [], loaded: false });

export async function loadExtensionRequests() {
  try {
    const { requests } = await call<{ requests: ExtensionRequest[] }>('GET', '/extension-requests');
    extensionRequestStore.set({ list: requests, loaded: true });
  } catch {
    extensionRequestStore.set((p) => ({ ...p, loaded: true }));
  }
}

/** Loads the requests once a screen that shows them opens (and Social is there: it needs accounts). */
export function useExtensionRequests() {
  const st = extensionRequestStore.use();
  useEffect(() => {
    loadExtensionRequests();
  }, []);
  return st.list;
}

export async function requestExtension(
  e: { kind?: ExtensionKind; pkg: string; name: string; lang: string; version: string; iconUrl?: string; repoUrl: string },
  note = '',
) {
  const { request } = await call<{ request: ExtensionRequest }>('POST', '/extension-requests', {
    kind: e.kind ?? 'manga', pkg: e.pkg, name: e.name, lang: e.lang, version: e.version, iconUrl: e.iconUrl, repoUrl: e.repoUrl, note,
  });
  extensionRequestStore.set((p) => ({ ...p, list: [request, ...p.list.filter((x) => x.id !== request.id)] }));
  return request;
}

export async function actOnExtensionRequest(id: string, action: 'installed' | 'dismiss' | 'withdraw') {
  const res = await call<{ request?: ExtensionRequest }>('POST', `/extension-requests/${encodeURIComponent(id)}`, { action });
  extensionRequestStore.set((p) => ({
    ...p,
    list: res.request ? p.list.map((x) => (x.id === id ? res.request! : x)) : p.list.filter((x) => x.id !== id),
  }));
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

/** Your personal note about someone (empty removes it); only you see it, on all your devices. */
export async function setNote(personId: string, text: string) {
  const r = await call<{ notes: Record<string, string> }>('POST', '/note', { user: personId, text });
  socialStore.set((p) => ({ ...p, notes: r.notes }));
}

// ---- what you were writing, kept per conversation in this browser ----
const DRAFTS = 'tw-drafts';
function readDrafts(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(DRAFTS) ?? '{}');
  } catch {
    return {};
  }
}
/** `account|conversation` -> text */
export const draftStore = createStore<Record<string, string>>(readDrafts());
const draftKey = (withId: string) => `${socialStore.get().me}|${withId}`;
export const draftOf = (withId: string) => draftStore.get()[draftKey(withId)] ?? '';
export function setDraft(withId: string, text: string) {
  const key = draftKey(withId);
  if ((draftStore.get()[key] ?? '') === text.trimStart()) return;
  draftStore.set((p) => (text.trim() ? { ...p, [key]: text } : withoutKey(p, key)));
  try {
    localStorage.setItem(DRAFTS, JSON.stringify(draftStore.get()));
  } catch {
    // storage is full or off: it stays until the page is reloaded
  }
}

export function closeThread() {
  socialStore.set((p) => ({ ...p, open: null }));
}

const setPoll = (withId: string, id: string, poll: Poll) =>
  socialStore.set((p) => {
    const t = p.threads[withId];
    return t ? { ...p, threads: { ...p.threads, [withId]: t.map((m) => (m.id === id ? { ...m, poll } : m)) } } : p;
  });
/** Votes for an option of a poll (null: takes the vote back). */
export const votePoll = (withId: string, id: string, option: number | null) =>
  call<{ poll: Poll }>('POST', `/messages/${id}/vote`, { with: withId, option }).then((r) => setPoll(withId, id, r.poll));
export const closePoll = (withId: string, id: string) => call<{ poll: Poll }>('POST', `/messages/${id}/close`, { with: withId }).then((r) => setPoll(withId, id, r.poll));

/** what a message looks like in a list */
export const messagePreview = (m: Message) => (m.poll ? `Poll: ${m.text}` : plainText(m.text) || (m.image ? 'Picture' : ''));

// what these change comes back over the live connection ('message', 'message-changed')
export const pinMessage = (withId: string, id: string, pinned: boolean) => call('POST', `/messages/${id}/pin`, { with: withId, pinned });
export const answerPlan = (withId: string, id: string, going: boolean | null) => call('POST', `/messages/${id}/going`, { with: withId, going });
export const planParty = (to: string, series: SharedSeries, when: number, note: string) => call('POST', '/plan', { to, series, when, note });
export const startGame = (to: string, kind?: CoverGame['kind']) => call('POST', '/game', { to, kind });
export const forwardMessage = (withId: string, id: string, to: string) => call('POST', '/forward', { with: withId, id, to });
export const setStatus = (text: string) => call('POST', '/status', { text });
export const getBadges = (id: string) => call<{ badges: Badge[]; favorites?: SharedSeries[] }>('GET', `/badges/${encodeURIComponent(id)}`);
export const setFavorites = (series: SharedSeries[]) => call<{ favorites: SharedSeries[] }>('POST', '/favorites', { series }).then((r) => r.favorites);
export type Score = { id: string; wins: number };
/** covers and characters guessed, best first */
export const getScores = () => call<{ scores: Score[]; characters?: Score[] }>('GET', '/scores');
export const editMessage = (withId: string, id: string, text: string) => call('PATCH', `/messages/${id}`, { with: withId, text });
export const makeGroup = async (name: string, members: string[]) => {
  const { group } = await call<{ group: Group }>('POST', '/groups', { name, members });
  socialStore.set((p) => ({ ...p, groups: [...p.groups.filter((g) => g.id !== group.id), group] }));
  return group;
};
export const changeGroup = (id: string, change: { name?: string; add?: string[]; remove?: string[]; image?: string | null }) => call('POST', `/groups/${id}`, change);
export const announce = (text: string) => call('POST', '/announcement', { text });
export const getAnnouncement = () => call<{ text: string; closed: number; people: number }>('GET', '/announcement');
export function closeAnnouncement(id: string) {
  socialStore.set((p) => ({ ...p, announcement: null }));
  return call('POST', '/announcement/seen', { id }).catch(() => {});
}

export async function sendMessage(to: string, text: string, image?: string, replyTo?: string, poll?: string[]) {
  const r = await call<{ message: Message }>('POST', '/messages', { to, text, image, replyTo, poll });
  socialStore.set((p) => {
    const thread = p.threads[to] ?? [];
    return thread.some((m) => m.id === r.message.id) ? p : { ...p, threads: { ...p.threads, [to]: [...thread, r.message] } };
  });
}

export const imageUrl = (id: string) => `/__social/images/${id}`;
export const emojiUrl = (name: string) => {
  const e = socialStore.get().emojis.find((x) => x.name === name);
  return e ? imageUrl(e.image) : null;
};

/** Up to this size (longest side) pictures are sent as they are; bigger ones are made smaller first. */
const MAX_SIDE = 2048;

/** Uploads a picture to send (GIFs and animated pictures as they are; big photos made smaller): its id. */
export async function uploadImage(file: Blob): Promise<string> {
  let body: Blob = file;
  if (file.type !== 'image/gif' && file.size > 400 * 1024) {
    try {
      const bmp = await createImageBitmap(file);
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      if (scale < 1 || file.size > 1.5 * 1024 * 1024) {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(bmp.width * scale);
        canvas.height = Math.round(bmp.height * scale);
        canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
        const type = file.type === 'image/png' ? 'image/webp' : 'image/jpeg';
        const smaller = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, type, 0.86));
        if (smaller && smaller.size < file.size) body = smaller;
      }
      bmp.close();
    } catch {
      // not something the browser can draw: the server says if it's not a picture
    }
  }
  const res = await fetch('/__social/images', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/octet-stream' }, body });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data.id;
}

export function reactToMessage(withId: string, id: string, emoji: string) {
  return call<{ reactions: Record<string, string[]> }>('POST', `/messages/${id}/react`, { with: withId, emoji }).then((r) => {
    socialStore.set((p) => {
      const t = p.threads[withId];
      return t ? { ...p, threads: { ...p.threads, [withId]: t.map((m) => (m.id === id ? { ...m, reactions: r.reactions } : m)) } } : p;
    });
  });
}

export async function deleteMessage(withId: string, id: string) {
  await call('DELETE', `/messages/${id}?with=${encodeURIComponent(withId)}`);
  socialStore.set((p) => (p.threads[withId] ? { ...p, threads: { ...p.threads, [withId]: p.threads[withId].filter((m) => m.id !== id) } } : p));
}

/** An emoji picture: at most 128 px (GIFs as they are, so they still move). */
async function emojiSized(file: Blob): Promise<Blob> {
  if (file.type === 'image/gif') return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 128 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bmp.width * scale));
    canvas.height = Math.max(1, Math.round(bmp.height * scale));
    canvas.getContext('2d')!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    bmp.close();
    return (await new Promise<Blob | null>((ok) => canvas.toBlob(ok, 'image/png'))) ?? file;
  } catch {
    return file;
  }
}

/** Admins: a new :name: from a picture */
export async function addEmoji(name: string, file: Blob) {
  const image = await uploadImage(await emojiSized(file));
  const r = await call<{ emojis: CustomEmoji[] }>('POST', '/emojis', { name, image });
  socialStore.set((p) => ({ ...p, emojis: r.emojis }));
}

export async function removeEmoji(name: string) {
  const r = await call<{ emojis: CustomEmoji[] }>('DELETE', `/emojis/${encodeURIComponent(name)}`);
  socialStore.set((p) => ({ ...p, emojis: r.emojis }));
}

/** Load the state once a screen that shows it is open. */
export function useLoadSocial() {
  useEffect(() => {
    loadSocial();
  }, []);
}

export const onlineText = ({ on }: { on?: string[] }) =>
  on?.length === 2 ? 'Online on website and app' : on?.[0] === 'app' ? 'Online in the app' : on?.[0] === 'web' ? 'Online on the website' : 'Online';

export function lastSeenText(p: Person) {
  if (p.online) return onlineText(p);
  if (!p.lastSeen) return 'Not seen yet';
  const mins = Math.round((Date.now() - p.lastSeen) / 60000);
  if (mins < 1) return 'Seen just now';
  if (mins < 60) return `Seen ${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `Seen ${hours} h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `Seen ${days} d ago` : `Seen ${new Date(p.lastSeen).toLocaleDateString()}`;
}
