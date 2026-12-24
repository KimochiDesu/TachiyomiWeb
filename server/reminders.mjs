// "Tell me when it airs": a notification at the minute each new episode of an anime airs, until it ends.
//   GET  /__reminders                 { items: [{ id, title, cover, url, names, next: { at, episode } | null }] }  mine
//   POST /__reminders { id, on }      the anime's id on AniList
// The next times come from AniList (it gets the anime's ids, not whose), again after each episode and a few times a
// day: broadcasts move. Kept in <SYNC_DATA>/reminders.json: { shows: { id: show }, people: { accountId: [id] } }.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { nextOf } from './anilist.mjs';
import { pushToAccount } from './updater.mjs';
import { listUsers } from './users.mjs';

const FILE = () => resolve(process.env.SYNC_DATA ?? 'data/sync', 'reminders.json');
const TICK_MS = Number(process.env.REMINDER_TICK_MS ?? 30_000);
const CHECK_MS = Number(process.env.REMINDER_CHECK_MS ?? 6 * 3600e3);
const RETRY_MS = 10 * 60e3;
const LATE_MS = 3 * 3600e3; // the server was off: older than this isn't news
const MAX_SHOWS = 200; // per person
const LOCAL = 'local'; // without accounts

let data;
function load() {
  if (data) return data;
  try {
    data = JSON.parse(readFileSync(FILE(), 'utf8'));
  } catch {
    data = {};
  }
  data.shows ??= {};
  data.people ??= {};
  return data;
}
function save() {
  writeFileSync(`${FILE()}.tmp`, JSON.stringify(data));
  renameSync(`${FILE()}.tmp`, FILE());
}

const followers = (id) => Object.keys(data.people).filter((p) => data.people[p].includes(id));

function tell(show) {
  const { at, episode } = show.next;
  if (Date.now() - at > LATE_MS) return;
  const names = new Map(listUsers().map((u) => [u.id, u.name]));
  for (const p of followers(show.id)) {
    const name = p === LOCAL ? LOCAL : names.get(p);
    if (!name) continue;
    pushToAccount(name, { title: `${show.title}: episode ${episode} just aired`, body: 'Sources usually have it a little later.', url: '/anime/season?list=reminders', tag: `airs-${show.id}` }, 'airing').catch((e) => console.warn('push:', e.message));
  }
}

let busy = false;
let checked = 0;
let waitUntil = 0;
export async function runReminders() {
  load();
  if (busy) return;
  busy = true;
  try {
    const wanted = Object.values(data.shows).filter((s) => followers(s.id).length);
    if (wanted.length < Object.keys(data.shows).length) {
      data.shows = Object.fromEntries(wanted.map((s) => [s.id, s]));
      save();
    }
    const aired = wanted.filter((s) => s.next && s.next.at <= Date.now());
    for (const s of aired) {
      tell(s);
      s.told = s.next.episode;
      s.next = null;
      s.stale = true;
    }
    if (aired.length) save();
    const due = Date.now() - checked >= CHECK_MS ? wanted : wanted.filter((s) => s.stale);
    if (!due.length || Date.now() < waitUntil) return;
    let found;
    try {
      found = await nextOf(due.map((s) => s.id));
    } catch (e) {
      waitUntil = Date.now() + RETRY_MS;
      throw e;
    }
    if (due.length === wanted.length) checked = Date.now();
    for (const n of found) {
      const s = data.shows[n.id];
      if (!s) continue;
      const next = n.next && n.next.episode > (s.told ?? 0) ? n.next : null;
      // AniList can take a while to move on to the next episode: ask again at the next check
      Object.assign(s, n, { next, stale: false });
      if (n.over && !next) for (const p of Object.keys(data.people)) data.people[p] = data.people[p].filter((x) => x !== s.id);
    }
    save();
  } finally {
    busy = false;
  }
}
export function startReminders() {
  setInterval(() => runReminders().catch((e) => console.warn('reminders:', e.message)), TICK_MS).unref();
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
const view = ({ id, title, cover, url, names, next }) => ({ id, title, cover, url, names, next });

export async function handleReminders(req, res) {
  const me = req.user?.id ?? LOCAL;
  try {
    load();
    if (req.method === 'POST') {
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 400, { error: 'Send JSON' });
      let body = '';
      for await (const c of req) if ((body += c).length > 1000) return send(res, 400, { error: 'Too large' });
      const { id, on } = JSON.parse(body);
      if (!Number.isInteger(id) || id < 1 || typeof on !== 'boolean') return send(res, 400, { error: 'Which anime?' });
      const mine = (data.people[me] ?? []).filter((x) => x !== id);
      if (on) {
        if (mine.length >= MAX_SHOWS) return send(res, 400, { error: `At most ${MAX_SHOWS} anime` });
        const show = data.shows[id] ?? (await nextOf([id])).find((s) => s.id === id);
        if (!show) return send(res, 404, { error: "AniList doesn't know it" });
        if (show.over && !show.next) return send(res, 400, { error: 'It has ended: nothing more airs' });
        data.shows[id] ??= show;
        mine.push(id);
      }
      data.people[me] = mine;
      save();
    } else if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    const items = (data.people[me] ?? []).map((id) => data.shows[id]).filter(Boolean).map(view);
    return send(res, 200, { items: items.sort((a, b) => (a.next?.at ?? Infinity) - (b.next?.at ?? Infinity) || a.title.localeCompare(b.title)) });
  } catch (e) {
    return send(res, e.name === 'SyntaxError' ? 400 : 502, { error: e.name === 'TimeoutError' ? "AniList didn't answer" : e.message });
  }
}
