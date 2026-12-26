// Authors people follow: when AniList lists something new of theirs, those who follow them are told.
//   GET  /__follows                       { items: [{ name, title, url, works: [entry + { fresh }] }] }  mine
//   POST /__follows { name, title, on }   title: a series of theirs, to tell apart people with the same name
// Kept in <SYNC_DATA>/follows.json: { people: { accountId: [key] }, authors: { key: { name, title, url, at, works } } }.
// Each author is looked up once a week; AniList gets the author's name, not who follows them.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { lookAuthor } from './anilist.mjs';
import { fold } from './covergame.mjs';
import { pushToAccount } from './updater.mjs';
import { listUsers } from './users.mjs';

const FILE = () => resolve(process.env.SYNC_DATA ?? 'data/sync', 'follows.json');
const WEEK = 7 * 864e5;
const PACE_MS = Number(process.env.FOLLOW_PACE_MS ?? 3000);
const FRESH_MS = 60 * 864e5;
const MAX_FOLLOWS = 100; // per person
const LOCAL = 'local';

let data;
function load() {
  if (data) return data;
  try {
    data = JSON.parse(readFileSync(FILE(), 'utf8'));
  } catch {
    data = {};
  }
  data.people ??= {};
  data.authors ??= {};
  return data;
}
function save() {
  mkdirSync(dirname(FILE()), { recursive: true });
  writeFileSync(`${FILE()}.tmp`, JSON.stringify(data));
  renameSync(`${FILE()}.tmp`, FILE());
}
const followers = (key) => Object.keys(data.people).filter((p) => data.people[p].includes(key));

/** Looks an author up and returns what's new since the last time (nothing the first time). */
async function check(key) {
  const a = data.authors[key];
  const found = await lookAuthor(a.name, a.title);
  const first = !a.at;
  a.at = Date.now();
  if (!found) return save(), [];
  a.url = found.url;
  const had = new Map((a.works ?? []).map((w) => [w.id, w]));
  // AniList's list is by how known they are and has at most 50: what drops out of it stays here
  const works = found.works.map((w) => ({ ...w, fresh: had.get(w.id)?.fresh ?? (first ? 0 : Date.now()) }));
  const news = first ? [] : works.filter((w) => !had.has(w.id));
  a.works = [...works, ...[...had.values()].filter((w) => !works.some((x) => x.id === w.id))];
  save();
  return news;
}

let running = null;
async function run() {
  load();
  for (const key of Object.keys(data.authors)) {
    if (!followers(key).length) {
      delete data.authors[key];
      save();
      continue;
    }
    if (Date.now() - (data.authors[key].at ?? 0) < WEEK) continue;
    const news = await check(key);
    const names = new Map(listUsers().map((u) => [u.id, u.name]));
    for (const p of news.length ? followers(key) : []) {
      const name = p === LOCAL ? LOCAL : names.get(p);
      if (!name) continue;
      const by = data.authors[key].name;
      pushToAccount(name, { title: news.length === 1 ? `New from ${by}: ${news[0].title}` : `${news.length} new series from ${by}`, body: news.length === 1 ? 'You follow them' : news.map((w) => w.title).slice(0, 4).join(', '), url: '/more/authors', tag: `author-${key}` }, 'authors').catch((e) => console.warn('push:', e.message));
    }
    await new Promise((ok) => setTimeout(ok, PACE_MS));
  }
}
export function runFollows() {
  running ??= run()
    .catch((e) => console.warn('follows:', e.message))
    .finally(() => (running = null));
  return running;
}
export function startFollows() {
  setTimeout(runFollows, 8 * 60e3).unref();
  setInterval(runFollows, 60 * 60e3).unref();
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
export async function handleFollows(req, res) {
  const me = req.user?.id ?? LOCAL;
  try {
    load();
    if (req.method === 'POST') {
      let body = '';
      for await (const c of req) if ((body += c).length > 2000) return send(res, 400, { error: 'Too large' });
      const b = JSON.parse(body);
      const name = typeof b.name === 'string' ? b.name.trim().slice(0, 100) : '';
      const key = fold(name);
      if (!key) return send(res, 400, { error: 'Which author?' });
      const mine = data.people[me] ?? [];
      if (!b.on) data.people[me] = mine.filter((k) => k !== key);
      else if (!mine.includes(key)) {
        if (mine.length >= MAX_FOLLOWS) return send(res, 400, { error: `At most ${MAX_FOLLOWS} authors` });
        data.authors[key] ??= { name, title: typeof b.title === 'string' ? b.title.slice(0, 300) : '' };
        data.people[me] = [...mine, key];
      }
      save();
      // a first look, so the list isn't empty (AniList busy: the next run does it)
      if (b.on && !data.authors[key].at) await check(key).catch(() => {});
    } else if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    const items = (data.people[me] ?? []).map((k) => data.authors[k]).filter(Boolean).map((a) => ({
      name: a.name,
      title: a.title,
      url: a.url ?? null,
      works: (a.works ?? []).map((w) => ({ ...w, fresh: Date.now() - w.fresh < FRESH_MS ? w.fresh : 0 })).sort((x, y) => y.fresh - x.fresh || (y.year ?? 9999) - (x.year ?? 9999)),
    }));
    return send(res, 200, { items });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
}
