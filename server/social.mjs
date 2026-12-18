// People on the same server: sharing series with each other, who's online, and chat.
//   GET    /__social/state                   accounts (with online), series shared with me, conversations
//   GET    /__social/events?tab=<id>&visible=1  live updates (server-sent events); while it's open you show as online
//   POST   /__social/visible                 { tab, visible }  the website's tab came on screen or went away
//   POST   /__social/mute                    { with: userId|'everyone', muted }  a conversation that doesn't notify
//   POST   /__social/share                   { to: [userId], items: [series], note }
//   POST   /__social/shares/seen             { ids? }  (none: all)
//   POST   /__social/shares/<id>/react       { reaction: 'like'|'added'|null }  the person it was sent to answers
//   DELETE /__social/shares/<id>
//   GET    /__social/messages?with=<userId|everyone>   { messages, read }  read: when the other person last read it
//   POST   /__social/messages                { to: userId|'everyone', text }
//   POST   /__social/typing                  { to: userId|'everyone' }  (event 'typing' to them, for a few seconds)
//   POST   /__social/report                  { user, message?, reason }  to the server's admins
//   GET    /__social/reports                 admins: the reports
//   POST   /__social/reports/<id>            admins: { action: 'dismiss'|'resolve'|'delete-message' }
//   POST   /__social/party                   { to: [userId], series, episode: { url, name, number }, state?, note? }  a watch party
//   GET    /__social/party/<id>
//   POST   /__social/party/<id>/join | leave
//   POST   /__social/party/<id>/remind       { minutes }  an invited person: tell me again later (event 'party-remind', push)
//   POST   /__social/party/<id>/state        { playing, position, episode? }  play, pause, seek or a new episode
//   POST   /__social/party/<id>/chat         { text }  a message to the party (event 'party-chat'; not kept)
// Watch parties live in memory only: the people in one see each other's play, pause and seek (events 'party',
// 'party-state', 'party-invite', 'party-end').
// Notifications: a share, a chat message or a watch party invite also reaches the person's devices as a web push
// (the subscriptions of server/updater.mjs), unless one of their website tabs is on screen (it shows a toast there) or
// the conversation is muted. A burst from one conversation (or of shares from one person) makes one notification a
// minute at most: the next one says how many are waiting ("3 new messages"). Mutes are kept per account, as the
// other person's id or 'everyone', and given in /state, so the website and the app share them.
// Accounts are referred to by their id, which stays the same when an account is renamed.
// Kept in <SYNC_DATA>/social.json. Needs accounts: without them there's nobody to share with.
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { listUsers } from './users.mjs';
import { pushToAccount } from './updater.mjs';

const FILE = () => resolve(process.env.SYNC_DATA ?? 'data/sync', 'social.json');
const MAX_TEXT = 2000;
const MAX_NOTE = 500;
const MAX_ITEMS = 50;
const KEEP_SHARES = 300; // per person
const KEEP_MESSAGES = 500; // per conversation
const KEEP_REPORTS = 500;
const MAX_REASON = 500;
const REACTIONS = ['like', 'added'];
const MESSAGES_PER_MINUTE = 30;
const EVERYONE = 'everyone';

let data;
let saveTimer;
/** userId -> open event streams */
const streams = new Map();
/** userId -> last time seen on the site */
const lastSeen = new Map();
const sent = new Map(); // userId -> recent message times
/** id -> watch party { id, host, members: Set, invited: Set, series, episode, state: { playing, position, at, by } } */
const parties = new Map();
const PARTY_IDLE = 6 * 3600e3;
/** userId -> (website tab id -> on screen) */
const tabs = new Map();
const PUSH_GAP = 60_000;
/** `${to}|${topic}` -> { last, waiting, timer, make, still } */
const pushes = new Map();
/** `${from}|${to}` -> when they last said they're typing */
const typingAt = new Map();
const nowMs = () => Date.now();

function load() {
  if (data) return data;
  try {
    data = JSON.parse(readFileSync(FILE(), 'utf8'));
  } catch {
    data = {};
  }
  data.shares ??= [];
  data.messages ??= {};
  data.reads ??= {};
  data.lastSeen ??= {};
  data.mutes ??= {};
  data.reports ??= [];
  for (const [id, t] of Object.entries(data.lastSeen)) lastSeen.set(id, t);
  return data;
}

function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    const file = FILE();
    if (!existsSync(dirname(file))) mkdirSync(dirname(file), { recursive: true });
    data.lastSeen = Object.fromEntries(lastSeen);
    writeFileSync(`${file}.tmp`, JSON.stringify(data));
    renameSync(`${file}.tmp`, file);
  }, 500);
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readJson(req) {
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return Promise.reject(new Error('Send JSON'));
  return new Promise((ok, fail) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > 256 * 1024) {
        fail(new Error('Too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => {
      try {
        ok(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        fail(new Error('Invalid JSON'));
      }
    });
    req.on('error', fail);
  });
}

const accounts = () => listUsers();
const online = (id) => (streams.get(id)?.size ?? 0) > 0;

function person(u) {
  return { id: u.id, name: u.name, displayName: u.displayName || '', avatar: u.avatar || 0, online: online(u.id), lastSeen: lastSeen.get(u.id) ?? 0 };
}

function emit(userId, event) {
  for (const res of streams.get(userId) ?? []) res.write(`data: ${JSON.stringify(event)}\n\n`);
}

function emitAll(event, except) {
  for (const id of streams.keys()) if (id !== except) emit(id, event);
}

/** Remember that this account is using the site (any signed-in request). */
export function touchSocial(user) {
  if (user?.id) lastSeen.set(user.id, Date.now());
}

const looking = (id) => [...(tabs.get(id)?.values() ?? [])].some(Boolean);
const isMuted = (me, other) => (data.mutes[me] ?? []).includes(other);
const nameOf = (id) => {
  const u = accounts().find((x) => x.id === id);
  return u ? u.displayName || u.name : 'Someone';
};

/** Sends unless one of their website tabs is on screen; whether it went out. */
function deliver(to, message) {
  if (looking(to)) return false;
  const u = accounts().find((x) => x.id === to);
  if (!u) return false;
  pushToAccount(u.name, { ...message, renotify: true }).catch((e) => console.warn('push:', e.message));
  return true;
}

/**
 * A notification for `to` about `topic`: the first one goes out now; more within a minute wait, then go out as one
 * (made by `make` at that time, when `still` says it's still worth it: not read or muted in the meantime).
 */
function notify(to, topic, make, still = () => true) {
  const key = `${to}|${topic}`;
  const now = Date.now();
  const p = pushes.get(key);
  if (!p || now - p.last >= PUSH_GAP) {
    if (pushes.size > 2000) for (const [k, v] of pushes) if (!v.timer && now - v.last >= PUSH_GAP) pushes.delete(k);
    // what wasn't sent (seen on screen) doesn't hold the next one back
    if (still() && deliver(to, make())) pushes.set(key, { last: now, waiting: false, timer: null });
    else pushes.delete(key);
    return;
  }
  Object.assign(p, { waiting: true, make, still });
  p.timer ??= setTimeout(() => {
    p.timer = null;
    p.last = Date.now();
    if (p.waiting && p.still()) deliver(to, p.make());
    p.waiting = false;
  }, p.last + PUSH_GAP - now);
}

/** unread messages of a conversation, for one of its people */
function unreadOf(me, key) {
  const read = data.reads[me]?.[key] ?? 0;
  return (data.messages[key] ?? []).filter((m) => m.at > read && m.from !== me).length;
}

function notifyMessage(to, other, key, message) {
  if (isMuted(to, other)) return;
  const everyone = other === EVERYONE;
  notify(
    to,
    `m:${key}`,
    () => {
      const n = unreadOf(to, key);
      const last = (data.messages[key] ?? []).filter((m) => m.from !== to).at(-1) ?? message;
      return {
        title: everyone ? (n > 1 ? 'Everyone' : `${nameOf(last.from)} · Everyone`) : nameOf(other),
        body: n > 1 ? `${n} new messages` : last.text.slice(0, 200),
        url: `/social?tab=chat&with=${encodeURIComponent(other)}`,
        tag: `chat-${other}`,
      };
    },
    () => !isMuted(to, other) && unreadOf(to, key) > 0,
  );
}

function notifyShares(to, from) {
  const unseen = () => data.shares.filter((s) => s.to === to && s.from === from && !s.seen);
  notify(
    to,
    `s:${from}`,
    () => {
      const list = unseen();
      const one = list.length === 1 ? list[0] : null;
      return {
        title: `${nameOf(from)} recommended${one ? '' : ` ${list.length} series`}`,
        body: one ? `${one.series.title}${one.note ? ` · “${one.note.slice(0, 120)}”` : ''}` : list.slice(0, 4).map((s) => s.series.title).join(', '),
        url: '/social',
        tag: `share-${from}`,
      };
    },
    () => unseen().length > 0,
  );
}

const convKey = (a, b) => (b === EVERYONE ? EVERYONE : [a, b].sort().join(':'));
/** the other person of a conversation, as the given account sees it */
const otherOf = (key, me) => (key === EVERYONE ? EVERYONE : key.split(':').find((x) => x !== me) ?? me);

function cleanSeries(s) {
  const str = (v, max) => (typeof v === 'string' && v.length <= max ? v : undefined);
  const sourceId = str(s?.sourceId, 40);
  const url = str(s?.url, 2000);
  const title = str(s?.title, 300);
  if (!sourceId || !/^-?\d+$/.test(sourceId) || !url || !title) return null;
  return {
    sourceId,
    url,
    title,
    thumbnailUrl: str(s.thumbnailUrl, 4000),
    author: str(s.author, 300),
    sourceName: str(s.sourceName, 100),
    kind: s.kind === 'anime' ? 'anime' : 'manga',
  };
}

function conversations(me) {
  const out = [];
  const reads = data.reads[me] ?? {};
  for (const [key, list] of Object.entries(data.messages)) {
    if (key !== EVERYONE && !key.split(':').includes(me)) continue;
    const last = list.at(-1);
    if (!last) continue;
    const read = reads[key] ?? 0;
    const other = otherOf(key, me);
    // read receipts: when the other person last read it (not for everyone)
    const theirRead = other === EVERYONE ? 0 : (data.reads[other]?.[key] ?? 0);
    out.push({ with: other, last, unread: list.filter((m) => m.at > read && m.from !== me).length, theirRead });
  }
  return out.sort((a, b) => b.last.at - a.last.at);
}

function cleanEpisode(e) {
  if (typeof e?.url !== 'string' || e.url.length > 2000) return null;
  return { url: e.url, name: typeof e.name === 'string' ? e.name.slice(0, 300) : '', number: Number.isFinite(e.number) ? e.number : -1 };
}

function partyView(p) {
  return { id: p.id, host: p.host, members: [...p.members], invited: [...p.invited], series: p.series, episode: p.episode, state: p.state, note: p.note ?? '' };
}

function emitParty(p, event, except) {
  for (const id of p.members) if (id !== except) emit(id, event);
}

function leaveParty(p, me) {
  p.members.delete(me);
  if (!p.members.size) {
    parties.delete(p.id);
    for (const t of p.reminders?.values() ?? []) clearTimeout(t);
    for (const id of p.invited) emit(id, { type: 'party-end', id: p.id });
  } else {
    if (p.host === me) p.host = [...p.members][0];
    emitParty(p, { type: 'party', party: partyView(p) });
  }
}

function sweepParties() {
  const now = Date.now();
  for (const p of parties.values()) if (now - p.touched > PARTY_IDLE) parties.delete(p.id);
}

async function handleParty(req, res, me, parts) {
  const m = req.method;
  sweepParties();
  if (!parts[1] && m === 'POST') {
    const b = await readJson(req);
    const series = cleanSeries(b.series);
    const episode = cleanEpisode(b.episode);
    if (!series || !episode) return send(res, 400, { error: 'Nothing to watch' });
    const ids = new Set(accounts().map((u) => u.id));
    const to = [...new Set(Array.isArray(b.to) ? b.to : [])].filter((id) => typeof id === 'string' && ids.has(id) && id !== me);
    if (!to.length) return send(res, 400, { error: 'Choose who to watch with' });
    if ([...parties.values()].filter((p) => p.host === me).length >= 5) return send(res, 429, { error: 'Too many watch parties' });
    const p = {
      id: randomUUID(),
      host: me,
      members: new Set([me]),
      invited: new Set(to),
      series,
      episode,
      // where the host is now
      state: { playing: !!b.state?.playing, position: Math.max(0, Number(b.state?.position) || 0), at: Date.now(), by: me },
      // a few words with the invite ("starting in 5!")
      note: typeof b.note === 'string' ? b.note.trim().slice(0, 200) : '',
      touched: Date.now(),
    };
    parties.set(p.id, p);
    for (const id of to) {
      emit(id, { type: 'party-invite', party: partyView(p), from: me });
      const ep = episode.name || (episode.number >= 0 ? `Episode ${episode.number}` : '');
      notify(id, `p:${p.id}`, () => ({
        title: `${nameOf(me)} invited you to watch together`,
        body: [series.title, ep].filter(Boolean).join(' · ') + (p.note ? `\n“${p.note}”` : ''),
        url: `/social?party=${encodeURIComponent(p.id)}`,
        tag: `party-${p.id}`,
      }), () => parties.has(p.id) && !p.members.has(id));
    }
    return send(res, 200, { party: partyView(p) });
  }
  const p = parties.get(parts[1]);
  if (!p || !(p.members.has(me) || p.invited.has(me))) return send(res, 404, { error: 'This watch party has ended' });
  p.touched = Date.now();
  if (!parts[2] && m === 'GET') return send(res, 200, { party: partyView(p) });
  if (parts[2] === 'join' && m === 'POST') {
    p.members.add(me);
    emitParty(p, { type: 'party', party: partyView(p) });
    return send(res, 200, { party: partyView(p) });
  }
  if (parts[2] === 'remind' && m === 'POST') {
    if (!p.invited.has(me) || p.members.has(me)) return send(res, 400, { error: "You're already in this watch party" });
    const b = await readJson(req);
    const minutes = Math.min(60, Math.max(1, Math.round(Number(b.minutes) || 10)));
    p.reminders ??= new Map();
    clearTimeout(p.reminders.get(me));
    p.reminders.set(
      me,
      setTimeout(() => {
        p.reminders.delete(me);
        if (!parties.has(p.id) || p.members.has(me)) return;
        emit(me, { type: 'party-remind', party: partyView(p) });
        deliver(me, {
          title: `The watch party is still on`,
          body: `${nameOf(p.host)} · ${p.series.title}${p.members.size ? ` · ${p.members.size} watching` : ''}`,
          url: `/social?party=${encodeURIComponent(p.id)}`,
          tag: `party-${p.id}`,
        });
      }, minutes * 60_000),
    );
    return send(res, 200, { ok: true, minutes });
  }
  if (parts[2] === 'leave' && m === 'POST') {
    leaveParty(p, me);
    return send(res, 200, { ok: true });
  }
  if (parts[2] === 'state' && m === 'POST') {
    if (!p.members.has(me)) return send(res, 403, { error: 'Join the watch party first' });
    const b = await readJson(req);
    const episode = b.episode ? cleanEpisode(b.episode) : null;
    if (episode) p.episode = episode;
    p.state = {
      playing: !!b.playing,
      position: Math.max(0, Number(b.position) || 0),
      at: Date.now(),
      by: me,
    };
    emitParty(p, { type: 'party-state', id: p.id, episode: p.episode, state: p.state }, me);
    return send(res, 200, { ok: true });
  }
  if (parts[2] === 'chat' && m === 'POST') {
    if (!p.members.has(me)) return send(res, 403, { error: 'Join the watch party first' });
    const b = await readJson(req);
    const text = typeof b.text === 'string' ? b.text.trim() : '';
    if (!text) return send(res, 400, { error: 'Write something first' });
    if (text.length > MAX_TEXT) return send(res, 400, { error: `Messages are at most ${MAX_TEXT} characters` });
    const now = Date.now();
    const recent = (sent.get(me) ?? []).filter((t) => now - t < 60_000);
    if (recent.length >= MESSAGES_PER_MINUTE) return send(res, 429, { error: 'Slow down a little' });
    sent.set(me, [...recent, now]);
    const message = { id: randomUUID(), from: me, text, at: now };
    emitParty(p, { type: 'party-chat', id: p.id, message });
    return send(res, 200, { message });
  }
  return send(res, 404, { error: 'Not found' });
}

export async function handleSocial(req, res, path) {
  const me = req.user?.id;
  if (!me) return send(res, 404, { error: 'Sharing and chat need accounts on this server' });
  load();
  const url = new URL(req.url, 'http://localhost');
  const parts = path.replace(/^\/__social\/?/, '').split('/').filter(Boolean);
  const m = req.method;
  try {
    if (parts[0] === 'state' && m === 'GET') {
      return send(res, 200, {
        me,
        people: accounts().map(person),
        shares: data.shares.filter((s) => s.to === me).sort((a, b) => b.at - a.at),
        sent: data.shares.filter((s) => s.from === me).sort((a, b) => b.at - a.at).slice(0, 100),
        conversations: conversations(me),
        mutes: data.mutes[me] ?? [],
        // admins see the reports (and how many are open)
        admin: !!req.user?.admin,
        openReports: req.user?.admin ? data.reports.filter((r) => r.status === 'open').length : 0,
        // watch parties you're invited to and not in
        invites: (sweepParties(), [...parties.values()].filter((p) => p.invited.has(me) && !p.members.has(me)).map(partyView)),
      });
    }

    if (parts[0] === 'events' && m === 'GET') {
      let mine = streams.get(me);
      if (!mine) streams.set(me, (mine = new Set()));
      if (mine.size >= 20) return send(res, 429, { error: 'Too many open tabs' });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
      res.write('retry: 5000\ndata: {"type":"hello"}\n\n');
      const cameOnline = mine.size === 0;
      mine.add(res);
      // a website tab says who it is and whether it's on screen (the app doesn't: it notifies by itself)
      const tab = url.searchParams.get('tab');
      const tabId = tab && tab.length <= 64 ? tab : null;
      if (tabId) {
        if (!tabs.has(me)) tabs.set(me, new Map());
        tabs.get(me).set(tabId, url.searchParams.get('visible') === '1');
      }
      lastSeen.set(me, Date.now());
      if (cameOnline) emitAll({ type: 'presence', id: me, online: true, lastSeen: Date.now() }, me);
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      const close = () => {
        clearInterval(ping);
        mine.delete(res);
        if (tabId) {
          tabs.get(me)?.delete(tabId);
          if (!tabs.get(me)?.size) tabs.delete(me);
        }
        lastSeen.set(me, Date.now());
        save();
        // a reload closes and reopens the stream: wait a moment before telling the others
        if (mine.size === 0)
          setTimeout(() => {
            if (online(me)) return;
            emitAll({ type: 'presence', id: me, online: false, lastSeen: lastSeen.get(me) }, me);
            // gone for good: out of any watch party
            for (const p of [...parties.values()]) if (p.members.has(me)) leaveParty(p, me);
          }, 8000);
      };
      req.on('close', close);
      res.on('error', close);
      return;
    }

    if (parts[0] === 'visible' && m === 'POST') {
      const b = await readJson(req);
      const t = tabs.get(me);
      if (t && typeof b.tab === 'string' && t.has(b.tab)) t.set(b.tab, !!b.visible);
      return send(res, 200, { ok: true });
    }

    if (parts[0] === 'typing' && m === 'POST') {
      const b = await readJson(req);
      const to = b.to === EVERYONE ? EVERYONE : accounts().find((u) => u.id === b.to && u.id !== me)?.id;
      if (!to) return send(res, 404, { error: 'No such account' });
      const k = `${me}|${to}`;
      const now = Date.now();
      if (now - (typingAt.get(k) ?? 0) < 2000) return send(res, 200, { ok: true });
      typingAt.set(k, now);
      if (typingAt.size > 5000) typingAt.clear();
      if (to === EVERYONE) emitAll({ type: 'typing', with: EVERYONE, from: me }, me);
      else emit(to, { type: 'typing', with: me, from: me });
      return send(res, 200, { ok: true });
    }

    if (parts[0] === 'report' && m === 'POST') {
      const b = await readJson(req);
      const user = accounts().find((u) => u.id === b.user && u.id !== me);
      if (!user) return send(res, 404, { error: 'No such account' });
      const reason = typeof b.reason === 'string' ? b.reason.trim().slice(0, MAX_REASON) : '';
      // a reported message is copied into the report: the admins see it even if it's gone from the chat later
      let message = null;
      if (typeof b.message === 'string') {
        for (const [key, list] of Object.entries(data.messages)) {
          if (key !== EVERYONE && !key.split(':').includes(me)) continue;
          const found = list.find((x) => x.id === b.message && x.from === user.id);
          if (found) message = { id: found.id, text: found.text, at: found.at, conversation: key === EVERYONE ? EVERYONE : 'direct' };
        }
        if (!message) return send(res, 404, { error: 'No such message' });
      }
      if (data.reports.filter((r) => r.from === me && nowMs() - r.at < 3600e3).length >= 20) return send(res, 429, { error: 'Too many reports: try again later' });
      const report = { id: randomUUID(), from: me, user: user.id, message, reason, at: nowMs(), status: 'open' };
      data.reports.push(report);
      if (data.reports.length > KEEP_REPORTS) data.reports.splice(0, data.reports.length - KEEP_REPORTS);
      save();
      for (const a of accounts().filter((u) => u.admin && u.id !== me)) {
        emit(a.id, { type: 'report', report });
        notify(a.id, 'reports', () => {
          const open = data.reports.filter((r) => r.status === 'open').length;
          return {
            title: open > 1 ? `${open} reports to look at` : `${nameOf(me)} reported ${nameOf(user.id)}`,
            body: open > 1 ? 'People reported messages or accounts in Social' : message ? `“${message.text.slice(0, 140)}”` : reason || 'An account',
            url: '/more/settings/account',
            tag: 'social-reports',
          };
        }, () => data.reports.some((r) => r.status === 'open'));
      }
      return send(res, 200, { ok: true });
    }

    if (parts[0] === 'reports') {
      if (!req.user?.admin) return send(res, 403, { error: 'Only admins see reports' });
      if (!parts[1] && m === 'GET') return send(res, 200, { reports: [...data.reports].sort((a, b2) => b2.at - a.at) });
      const r = data.reports.find((x) => x.id === parts[1]);
      if (!r || m !== 'POST') return send(res, 404, { error: 'No such report' });
      const b = await readJson(req);
      if (b.action === 'delete-message' && r.message) {
        for (const [key, list] of Object.entries(data.messages)) {
          const i = list.findIndex((x) => x.id === r.message.id);
          if (i < 0) continue;
          list.splice(i, 1);
          const people = key === EVERYONE ? [...streams.keys()] : key.split(':');
          for (const id of people) emit(id, { type: 'message-deleted', with: key === EVERYONE ? EVERYONE : otherOf(key, id), id: r.message.id });
        }
        r.status = 'resolved';
      } else if (b.action === 'resolve' || b.action === 'dismiss') {
        r.status = b.action === 'resolve' ? 'resolved' : 'dismissed';
      } else return send(res, 400, { error: 'Unknown action' });
      r.by = me;
      r.done = nowMs();
      save();
      return send(res, 200, { report: r });
    }

    if (parts[0] === 'mute' && m === 'POST') {
      const b = await readJson(req);
      const other = b.with === EVERYONE ? EVERYONE : accounts().find((u) => u.id === b.with && u.id !== me)?.id;
      if (!other) return send(res, 404, { error: 'No such account' });
      const list = (data.mutes[me] ?? []).filter((x) => x !== other);
      if (b.muted) list.push(other);
      if (list.length) data.mutes[me] = list;
      else delete data.mutes[me];
      save();
      emit(me, { type: 'mutes', mutes: list });
      return send(res, 200, { mutes: list });
    }

    if (parts[0] === 'party') return await handleParty(req, res, me, parts);

    if (parts[0] === 'share' && m === 'POST') {
      const b = await readJson(req);
      const ids = new Set(accounts().map((u) => u.id));
      const to = [...new Set(Array.isArray(b.to) ? b.to : [])].filter((id) => typeof id === 'string' && ids.has(id) && id !== me);
      const items = (Array.isArray(b.items) ? b.items : []).slice(0, MAX_ITEMS).map(cleanSeries).filter(Boolean);
      if (!to.length) return send(res, 400, { error: 'Choose who to send it to' });
      if (!items.length) return send(res, 400, { error: 'Nothing to send' });
      const note = typeof b.note === 'string' ? b.note.trim().slice(0, MAX_NOTE) : '';
      const at = Date.now();
      const made = [];
      for (const id of to) {
        for (const series of items) {
          // sending the same series again moves it back to the top instead of listing it twice
          data.shares = data.shares.filter((s) => !(s.to === id && s.from === me && s.series.sourceId === series.sourceId && s.series.url === series.url));
          const share = { id: randomUUID(), from: me, to: id, series, note, at, seen: false };
          data.shares.push(share);
          made.push(share);
          emit(id, { type: 'share', share });
        }
        notifyShares(id, me);
        const theirs = data.shares.filter((s) => s.to === id);
        if (theirs.length > KEEP_SHARES) {
          const drop = new Set(theirs.sort((a, b2) => a.at - b2.at).slice(0, theirs.length - KEEP_SHARES).map((s) => s.id));
          data.shares = data.shares.filter((s) => !drop.has(s.id));
        }
      }
      save();
      return send(res, 200, { sent: made.length });
    }

    if (parts[0] === 'shares' && parts[1] === 'seen' && m === 'POST') {
      const b = await readJson(req);
      const only = Array.isArray(b.ids) ? new Set(b.ids) : null;
      let changed = 0;
      for (const s of data.shares) {
        if (s.to === me && !s.seen && (!only || only.has(s.id))) {
          s.seen = true;
          changed++;
        }
      }
      if (changed) {
        save();
        emit(me, { type: 'seen' });
      }
      return send(res, 200, { changed });
    }

    if (parts[0] === 'shares' && parts[1] && parts[2] === 'react' && m === 'POST') {
      const b = await readJson(req);
      const share = data.shares.find((x) => x.id === parts[1] && x.to === me);
      if (!share) return send(res, 404, { error: 'No such recommendation' });
      const reaction = REACTIONS.includes(b.reaction) ? b.reaction : null;
      if (share.reaction === reaction) return send(res, 200, { share });
      share.reaction = reaction;
      share.seen = true;
      save();
      const ev = { type: 'share-reaction', id: share.id, reaction, by: me };
      emit(me, ev);
      emit(share.from, ev);
      if (reaction)
        notify(share.from, `r:${share.id}`, () => ({
          title: share.reaction === 'added' ? `${nameOf(me)} added your recommendation` : `${nameOf(me)} liked your recommendation`,
          body: share.series.title,
          url: '/social?tab=sent',
          tag: `reaction-${share.id}`,
        }), () => !!share.reaction);
      return send(res, 200, { share });
    }

    if (parts[0] === 'shares' && parts[1] && m === 'DELETE') {
      const before = data.shares.length;
      data.shares = data.shares.filter((s) => !(s.id === parts[1] && (s.to === me || s.from === me)));
      if (data.shares.length !== before) {
        save();
        emit(me, { type: 'seen' });
      }
      return send(res, 200, { ok: true });
    }

    if (parts[0] === 'messages' && m === 'GET') {
      const other = url.searchParams.get('with') ?? EVERYONE;
      if (other !== EVERYONE && !accounts().some((u) => u.id === other)) return send(res, 404, { error: 'No such account' });
      const key = convKey(me, other);
      const list = data.messages[key] ?? [];
      const at = Date.now();
      (data.reads[me] ??= {})[key] = at;
      save();
      emit(me, { type: 'read', with: other });
      // read receipts: the other person sees their messages were read
      if (other !== EVERYONE) emit(other, { type: 'seen-by', with: me, at });
      return send(res, 200, { messages: list.slice(-200), read: other === EVERYONE ? 0 : (data.reads[other]?.[key] ?? 0) });
    }

    if (parts[0] === 'messages' && m === 'POST') {
      const b = await readJson(req);
      const text = typeof b.text === 'string' ? b.text.trim() : '';
      if (!text) return send(res, 400, { error: 'Write something first' });
      if (text.length > MAX_TEXT) return send(res, 400, { error: `Messages are at most ${MAX_TEXT} characters` });
      const to = b.to === EVERYONE ? EVERYONE : accounts().find((u) => u.id === b.to)?.id;
      if (!to) return send(res, 404, { error: 'No such account' });
      const now = Date.now();
      const recent = (sent.get(me) ?? []).filter((t) => now - t < 60_000);
      if (recent.length >= MESSAGES_PER_MINUTE) return send(res, 429, { error: 'Slow down a little' });
      sent.set(me, [...recent, now]);
      const key = convKey(me, to);
      const message = { id: randomUUID(), from: me, text, at: now };
      const list = (data.messages[key] ??= []);
      list.push(message);
      if (list.length > KEEP_MESSAGES) list.splice(0, list.length - KEEP_MESSAGES);
      (data.reads[me] ??= {})[key] = now;
      save();
      if (to === EVERYONE) {
        for (const id of streams.keys()) emit(id, { type: 'message', with: EVERYONE, message });
        for (const u of accounts()) if (u.id !== me) notifyMessage(u.id, EVERYONE, key, message);
      } else {
        emit(to, { type: 'message', with: me, message });
        emit(me, { type: 'message', with: to, message });
        notifyMessage(to, me, key, message);
      }
      return send(res, 200, { message });
    }

    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
}
