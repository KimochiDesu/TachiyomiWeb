// Sequels, side stories and spin-offs of what people finished (everything out so far read or watched), and the anime
// made of the manga they read, from AniList. Each of those series is looked up once a week by its title; when something new shows up, or something announced
// starts, those who finished (or read) it are told. AniList gets titles only, not whose.
//   GET  /__sequels            { alerts, checking, items: [{ of, kind, relation, id, title, status, year, url, cover, news }] }
//                              what follows the things I finished (relation 'Anime': made of a manga I read) and isn't
//                              in my library; news: when it was new
//   POST /__sequels { alerts } my notifications about them
// Kept in <SYNC_DATA>/sequels.json: { "<kind>:<title>": { at, title, related } }. SEQUEL_CHECKS=0 turns the lookups off.
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fold } from './covergame.mjs';
import { storeFor } from './sync.mjs';
import { pushToAccount, readPrefs, updatePrefs } from './updater.mjs';
import { listUsers } from './users.mjs';
import { nsfwTest } from './nsfw.mjs';

const FILE = () => resolve(process.env.SYNC_DATA ?? 'data/sync', 'sequels.json');
const API = process.env.ANILIST_API ?? 'https://graphql.anilist.co';
const PACE_MS = Number(process.env.SEQUEL_PACE_MS ?? 3000); // AniList allows 30 requests a minute
const PER_RUN = 100;
const WEEK = 7 * 864e5;
const RELATIONS = { SEQUEL: 'Sequel', SIDE_STORY: 'Side story', SPIN_OFF: 'Spin-off' };
const ANIME = 'Anime';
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

/** An account's library: every title in it, and what's looked up: key -> { kind, title, done }, done: finished. */
function libraryOf(name) {
  const done = new Map();
  const started = new Set();
  const favorites = [];
  const nsfw = nsfwTest(name);
  for (const { t, d } of storeFor(name).records.values()) {
    if (!d) continue;
    if (t === 'chapters' || t === 'episodes') {
      const id = d.mangaId ?? d.animeId;
      done.set(id, !!(d.read ?? d.seen) && (done.get(id) ?? true));
      if (t === 'chapters' && (d.read || d.lastPageRead > 0)) started.add(id);
    } else if ((t === 'manga' || t === 'anime') && d.favorite === 1 && d.title) favorites.push({ kind: t, id: d.id, title: d.title, nsfw: nsfw(d, t) });
  }
  const followed = new Map(favorites.filter((f) => !f.nsfw && (done.get(f.id) || started.has(f.id))).map((f) => [`${f.kind}:${fold(f.title)}`, { ...f, done: !!done.get(f.id) }]));
  return { titles: new Set(favorites.map((f) => `${f.kind}:${fold(f.title)}`)), followed };
}
const inLibrary = (lib, r) => r.names.some((n) => lib.titles.has(`${r.kind}:${n}`));
const isAnimeOf = (r) => r.relation === ANIME;
/** a sequel is for who finished the series, its anime for whoever reads it */
const concerns = (f, r) => f && (f.done || isAnimeOf(r));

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
    .filter(({ relationType, node: n }) => {
      const adaptation = kind === 'manga' && relationType === 'ADAPTATION' && n.type === 'ANIME';
      return (adaptation || (RELATIONS[relationType] && n.type === (kind === 'anime' ? 'ANIME' : 'MANGA'))) && !n.isAdult && n.format !== 'MUSIC' && n.format !== 'NOVEL' && n.status !== 'CANCELLED';
    })
    .map(({ relationType, node: n }) => ({
      id: n.id,
      kind: n.type === 'ANIME' ? 'anime' : 'manga',
      relation: RELATIONS[relationType] ?? ANIME,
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
  const wanted = new Map(libs.flatMap((l) => [...l.lib.followed]));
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
    // (lookups from before anime were followed: theirs aren't news either)
    const news = old ? newsIn(old.related, related).filter((r) => old.anime || !isAnimeOf(r)) : [];
    for (const r of related) r.news = news.includes(r) ? Date.now() : (old?.related.find((x) => x.id === r.id)?.news ?? 0);
    data[key] = { at: Date.now(), title: series.title, related, anime: true };
    save();
    for (const r of news) {
      for (const { name, lib } of libs) {
        if (!concerns(lib.followed.get(key), r) || inLibrary(lib, r)) continue;
        const out = r.status !== 'NOT_YET_RELEASED';
        const text = isAnimeOf(r)
          ? { title: out ? `The anime of ${series.title} started` : `${series.title} is getting an anime`, body: r.title }
          : { title: `${r.title} ${out ? 'is out' : 'was announced'}`, body: `${r.relation} of ${series.title}, which you finished` };
        pushToAccount(name, { ...text, url: isAnimeOf(r) ? '/more/sequels?list=anime' : '/more/sequels', tag: `sequel-${r.id}` }, 'sequels').catch((e) => console.warn('push:', e.message));
      }
    }
    await new Promise((ok) => setTimeout(ok, PACE_MS));
  }
  // what nobody reads or has finished any more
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
    for (const [key, f] of lib.followed) {
      for (const { names, ...r } of data[key]?.related ?? []) {
        if (items.has(r.id) || !concerns(f, r) || inLibrary(lib, { ...r, names })) continue;
        items.set(r.id, { of: f.title, ...r, news: Date.now() - r.news < NEWS_FOR ? r.news : 0 });
      }
    }
    return send(res, 200, {
      alerts: readPrefs(name).sequels !== false,
      off: process.env.SEQUEL_CHECKS === '0',
      finished: lib.followed.size,
      checked: [...lib.followed.keys()].filter((k) => data[k]).length,
      items: [...items.values()].sort((a, b) => b.news - a.news || (b.year ?? 9999) - (a.year ?? 9999) || a.title.localeCompare(b.title)),
    });
  } catch (e) {
    return send(res, 400, { error: e.message });
  }
}
