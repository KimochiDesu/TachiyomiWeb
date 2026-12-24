// Sequels, side stories and spin-offs of what people finished (everything out so far read or watched), from AniList.
// Each finished series is looked up once a week by its title; when something new shows up, or something announced
// starts, those who finished it are told. AniList gets titles only, not whose.
//   GET  /__sequels            { alerts, checking, items: [{ of, kind, relation, id, title, status, year, url, cover, news }] }
//                              what follows the things I finished and isn't in my library; news: when it was new
//   POST /__sequels { alerts } my notifications about them
// Kept in <SYNC_DATA>/sequels.json: { "<kind>:<title>": { at, title, related } }. SEQUEL_CHECKS=0 turns the lookups off.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fold } from './covergame.mjs';
import { storeFor } from './sync.mjs';
import { pushToAccount, readPrefs, updatePrefs } from './updater.mjs';
import { listUsers } from './users.mjs';

const FILE = () => resolve(process.env.SYNC_DATA ?? 'data/sync', 'sequels.json');
const API = process.env.ANILIST_API ?? 'https://graphql.anilist.co';
const PACE_MS = Number(process.env.SEQUEL_PACE_MS ?? 3000); // AniList allows 30 requests a minute
const PER_RUN = 100;
const WEEK = 7 * 864e5;
const RELATIONS = { SEQUEL: 'Sequel', SIDE_STORY: 'Side story', SPIN_OFF: 'Spin-off' };
const NEWS_FOR = 60 * 864e5;
const QUERY = `query ($q: String, $t: MediaType) { Media(search: $q, type: $t, format_not: NOVEL) { title { romaji english native } synonyms
  relations { edges { relationType node { id type format status isAdult siteUrl startDate { year } title { userPreferred romaji english native } coverImage { medium } } } } } }`;

let data;
function load() {
  if (data) return data;
  try {
    data = JSON.parse(readFileSync(FILE(), 'utf8'));
  } catch {
    data = {};
  }
  return data;
}
function save() {
  writeFileSync(`${FILE()}.tmp`, JSON.stringify(data));
  renameSync(`${FILE()}.tmp`, FILE());
}

/** An account's library: every title in it, and what's finished: key -> { kind, title }. */
function libraryOf(name) {
  const done = new Map();
  const favorites = [];
  for (const { t, d } of storeFor(name).records.values()) {
    if (!d) continue;
    if (t === 'chapters' || t === 'episodes') {
      const id = d.mangaId ?? d.animeId;
      done.set(id, !!(d.read ?? d.seen) && (done.get(id) ?? true));
    } else if ((t === 'manga' || t === 'anime') && d.favorite === 1 && d.title) favorites.push({ kind: t, id: d.id, title: d.title });
  }
  const finished = new Map(favorites.filter((f) => done.get(f.id)).map((f) => [`${f.kind}:${fold(f.title)}`, f]));
  return { titles: new Set(favorites.map((f) => `${f.kind}:${fold(f.title)}`)), finished };
}
const inLibrary = (lib, r) => r.names.some((n) => lib.titles.has(`${r.kind}:${n}`));

async function lookUp({ kind, title }) {
  const r = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query: QUERY, variables: { q: title, t: kind === 'anime' ? 'ANIME' : 'MANGA' } }),
    signal: AbortSignal.timeout(15_000),
  });
  if (r.status === 404) return [];
  if (!r.ok) throw new Error(`AniList answered ${r.status}`);
  const m = (await r.json()).data?.Media;
  // its best guess can be another series
  if (!m || ![...Object.values(m.title), ...(m.synonyms ?? [])].some((t) => t && fold(t) === fold(title))) return [];
  return (m.relations?.edges ?? [])
    .filter(({ relationType, node: n }) => RELATIONS[relationType] && !n.isAdult && n.format !== 'MUSIC' && n.format !== 'NOVEL' && n.status !== 'CANCELLED' && n.type === (kind === 'anime' ? 'ANIME' : 'MANGA'))
    .map(({ relationType, node: n }) => ({
      id: n.id,
      kind,
      relation: RELATIONS[relationType],
      title: n.title.userPreferred,
      names: [...new Set(Object.values(n.title).filter(Boolean).map(fold))],
      status: n.status,
      year: n.startDate?.year ?? null,
      url: n.siteUrl,
      cover: n.coverImage?.medium ?? null,
    }));
}

/** What's news in a series' relations: one that wasn't there, or that started. */
export function newsIn(before, now) {
  return now.filter((r) => {
    const old = before.find((x) => x.id === r.id);
    return !old || (old.status === 'NOT_YET_RELEASED' && r.status !== 'NOT_YET_RELEASED');
  });
}

let running = null;
async function run() {
  load();
  const libs = listUsers().map((u) => ({ name: u.name, lib: libraryOf(u.name) }));
  const wanted = new Map(libs.flatMap((l) => [...l.lib.finished]));
  const due = [...wanted].filter(([k]) => Date.now() - (data[k]?.at ?? 0) > WEEK).sort((a, b) => (data[a[0]]?.at ?? 0) - (data[b[0]]?.at ?? 0));
  for (const [key, series] of due.slice(0, PER_RUN)) {
    let related;
    try {
      related = await lookUp(series);
    } catch (e) {
      // busy or down: the rest at the next run
      console.warn('sequels:', e.message);
      break;
    }
    const old = data[key];
    // the first look only learns what there is
    const news = old ? newsIn(old.related, related) : [];
    for (const r of related) r.news = news.includes(r) ? Date.now() : (old?.related.find((x) => x.id === r.id)?.news ?? 0);
    data[key] = { at: Date.now(), title: series.title, related };
    save();
    for (const r of news) {
      for (const { name, lib } of libs) {
        if (!lib.finished.has(key) || inLibrary(lib, r)) continue;
        const out = r.status !== 'NOT_YET_RELEASED';
        pushToAccount(name, { title: `${r.title} ${out ? 'is out' : 'was announced'}`, body: `${r.relation} of ${series.title}, which you finished`, url: '/more/sequels', tag: `sequel-${r.id}` }, 'sequels').catch((e) => console.warn('push:', e.message));
      }
    }
    await new Promise((ok) => setTimeout(ok, PACE_MS));
  }
  // what nobody has finished any more
  for (const k of Object.keys(data)) if (!wanted.has(k) && Date.now() - data[k].at > 2 * WEEK) delete data[k];
  save();
}
export function runSequels() {
  running ??= run()
    .catch((e) => console.warn('sequels:', e.message))
    .finally(() => (running = null));
  return running;
}
export function startSequels() {
  if (process.env.SEQUEL_CHECKS === '0') return;
  setTimeout(runSequels, 5 * 60e3).unref();
  setInterval(runSequels, 30 * 60e3).unref();
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
export async function handleSequels(req, res) {
  const name = req.user?.name ?? 'local';
  try {
    if (req.method === 'POST') {
      if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) return send(res, 400, { error: 'Send JSON' });
      let body = '';
      for await (const c of req) if ((body += c).length > 1000) return send(res, 400, { error: 'Too large' });
      const b = JSON.parse(body);
      if (typeof b.alerts === 'boolean') updatePrefs(name, { sequels: b.alerts });
    } else if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
    load();
    const lib = libraryOf(name);
    const items = new Map();
    for (const [key, f] of lib.finished) {
      for (const { names, ...r } of data[key]?.related ?? []) {
        if (items.has(r.id) || inLibrary(lib, { ...r, names })) continue;
        items.set(r.id, { of: f.title, ...r, news: Date.now() - r.news < NEWS_FOR ? r.news : 0 });
      }
    }
    return send(res, 200, {
      alerts: readPrefs(name).sequels !== false,
      off: process.env.SEQUEL_CHECKS === '0',
      finished: lib.finished.size,
      checked: [...lib.finished.keys()].filter((k) => data[k]).length,
      items: [...items.values()].sort((a, b) => b.news - a.news || (b.year ?? 9999) - (a.year ?? 9999) || a.title.localeCompare(b.title)),
    });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
}
