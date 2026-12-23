// Source checks: once a day every source someone here has series from is tried the way a reader uses it, and the
// admins hear when one stops working (or works again). A site can change so that nothing fails and yet every chapter
// comes back empty, which the log of failed requests never shows, so a check opens a chapter and counts its pages.
//
// For each source: a series from someone's library, its chapter list, then the pages of a chapter (for anime: the
// episode list, then an episode's servers). A second series is tried before a source counts as broken, and a broken
// one is checked again an hour later before anyone is told: sites have bad minutes.
//
// Kept in RUNNER_DATA/source-checks.json: { enabled, lastRun, sources: { "<kind>:<id>": { … } } }. Source names and
// what went wrong only: not whose series was used.
//   POST /__admin/source-checks       { enabled }
//   POST /__admin/source-checks/run   check now
// SOURCE_CHECKS=0 turns it off for the whole server.
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runnerCall, sourceNames } from './runner.mjs';
import { storeFor } from './sync.mjs';
import { pushToAccount } from './updater.mjs';
import { listUsers, NAME_RE } from './users.mjs';

const OFF = process.env.SOURCE_CHECKS === '0';
const DATA = resolve(process.env.RUNNER_DATA ?? 'data/runner');
const FILE = join(DATA, 'source-checks.json');
const USERS = join(resolve(process.env.SYNC_DATA ?? 'data/sync'), 'users');
const DAY = 24 * 36e5;
const AGAIN_MS = 60 * 60_000;
const AT_ONCE = 2;
const TIMEOUT_MS = 60_000;
/** failed checks in a row before anyone is told */
const SURE = 2;

function read() {
  try {
    return { enabled: true, lastRun: 0, sources: {}, ...JSON.parse(readFileSync(FILE, 'utf8')) };
  } catch {
    return { enabled: true, lastRun: 0, sources: {} };
  }
}
function write(s) {
  mkdirSync(DATA, { recursive: true });
  writeFileSync(`${FILE}.tmp`, JSON.stringify(s, null, 1));
  renameSync(`${FILE}.tmp`, FILE);
}

const call = (path, body) => {
  let t;
  return Promise.race([
    runnerCall(path, body),
    new Promise((_, no) => {
      t = setTimeout(() => no(new Error('The site took too long to answer')), TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(t));
};

/** The sources of everyone's library: "<kind>:<id>" -> { kind, sourceId, count, series: newest updated first }. */
function librarySources() {
  const by = new Map();
  let names = [];
  try {
    names = readdirSync(USERS).filter((n) => NAME_RE.test(n) && existsSync(join(USERS, n, 'journal.jsonl')));
  } catch {}
  for (const n of names) {
    for (const r of storeFor(n).records.values()) {
      if ((r.t !== 'manga' && r.t !== 'anime') || r.d?.favorite !== 1 || r.d.sourceId === '0' || r.d.fetchType === 'seasons') continue;
      const k = `${r.t}:${r.d.sourceId}`;
      const s = by.get(k) ?? { kind: r.t, sourceId: r.d.sourceId, series: new Map() };
      const old = s.series.get(r.d.url);
      if (!old || (r.d.lastUpdate ?? 0) > old.at) s.series.set(r.d.url, { url: r.d.url, title: r.d.title ?? '', at: r.d.lastUpdate ?? 0 });
      by.set(k, s);
    }
  }
  for (const s of by.values()) {
    s.count = s.series.size;
    s.series = [...s.series.values()].sort((a, b) => b.at - a.at);
  }
  return by;
}

/** Tries one series the way a reader would. Throws what is wrong. */
async function trySeries(kind, sourceId, s) {
  if (kind === 'anime') {
    const r = await call(`/anime/${sourceId}/anime`, { anime: { url: s.url, title: s.title } });
    const ep = r.episodes?.[Math.floor(r.episodes.length / 2)];
    if (!ep) throw new Error('It lists no episodes');
    const servers = await call(`/anime/${sourceId}/videos`, { episode: ep });
    if (!servers?.length) throw new Error('Its episodes have no videos');
    return;
  }
  const r = await call(`/sources/${sourceId}/manga`, { manga: { url: s.url, title: s.title }, details: false, chapters: true });
  const list = r.chapters ?? [];
  if (!list.length) throw new Error('It lists no chapters');
  // the newest chapters can be locked for a while: one from the middle too, and the oldest
  let error;
  for (const c of new Set([list[Math.floor(list.length / 2)], list.at(-1), list[0]])) {
    try {
      const pages = await call(`/sources/${sourceId}/pages`, { chapter: { url: c.url, name: c.name ?? '' } });
      if (pages?.length) return;
      error ??= new Error('Its chapters come back without pages (often a changed site)');
    } catch (e) {
      error ??= e;
    }
  }
  throw error;
}

async function checkSource(src) {
  let error;
  for (const s of src.series.slice(0, 2)) {
    try {
      await trySeries(src.kind, src.sourceId, s);
      return null;
    } catch (e) {
      error ??= e.message;
    }
  }
  return String(error).slice(0, 300);
}

function tellAdmins(broken, working) {
  const say = (list, one, many) => ({ title: list.length === 1 ? `${list[0].name} ${one}` : `${list.length} sources ${many}`, body: list.length === 1 ? (list[0].error ?? 'Its chapters open again.') : list.map((s) => s.name).join(', ').slice(0, 200) });
  const messages = [];
  if (broken.length) messages.push({ ...say(broken, 'stopped working', 'stopped working'), url: '/more/admin', tag: 'source-broken' });
  if (working.length) messages.push({ ...say(working, 'works again', 'work again'), url: '/more/admin', tag: 'source-works' });
  for (const u of listUsers().filter((x) => x.admin)) for (const m of messages) pushToAccount(u.name, m).catch((e) => console.warn('push:', e.message));
}

let running = null;
async function run(only) {
  const names = await sourceNames();
  // the runner is still starting, or has stopped: that says nothing about the sources
  if (!names.size) return;
  const all = librarySources();
  const queue = [...all].filter(([k, s]) => names.has(String(s.sourceId)) && (!only || only.has(k)));
  const broken = [];
  const working = [];
  await Promise.all(
    Array.from({ length: AT_ONCE }, async () => {
      for (let next = queue.shift(); next; next = queue.shift()) {
        const [k, src] = next;
        const error = await checkSource(src);
        const s = read();
        const old = s.sources[k];
        const now = Date.now();
        const entry = { kind: src.kind, sourceId: src.sourceId, name: names.get(String(src.sourceId)), count: src.count, ok: !error, error, at: now, fails: error ? (old?.fails ?? 0) + 1 : 0, since: error ? (old?.since ?? now) : null, told: !!old?.told };
        if (error && entry.fails >= SURE && !entry.told) {
          entry.told = true;
          broken.push(entry);
        } else if (!error && entry.told) {
          entry.told = false;
          working.push(entry);
        }
        s.sources[k] = entry;
        write(s);
      }
    }),
  );
  const s = read();
  if (!only) {
    s.lastRun = Date.now();
    // sources nobody has series from any more
    for (const k of Object.keys(s.sources)) if (!all.has(k) || !names.has(String(s.sources[k].sourceId))) delete s.sources[k];
    const bad = Object.values(s.sources).filter((x) => !x.ok).length;
    console.log(`Source check: ${Object.keys(s.sources).length} sources, ${bad} not working`);
  }
  write(s);
  tellAdmins(broken, working);
}

export function runSourceChecks(only) {
  running ??= run(only)
    .catch((e) => console.warn('source check:', e.message))
    .finally(() => (running = null));
  return running;
}

export function sourceChecksStatus() {
  const s = read();
  return { enabled: s.enabled, off: OFF, running: !!running, lastRun: s.lastRun, sources: Object.values(s.sources).sort((a, b) => Number(a.ok) - Number(b.ok) || b.count - a.count) };
}
export function setSourceChecks(patch) {
  const s = read();
  if (typeof patch.enabled === 'boolean') s.enabled = patch.enabled;
  write(s);
  return sourceChecksStatus();
}

export function startSourceChecks() {
  if (OFF) return;
  const started = Date.now();
  setInterval(() => {
    const s = read();
    if (!s.enabled || running || Date.now() - started < 10 * 60_000) return;
    if (Date.now() - s.lastRun >= DAY) return void runSourceChecks();
    const doubtful = Object.entries(s.sources).filter(([, x]) => !x.ok && x.fails < SURE && Date.now() - x.at >= AGAIN_MS);
    if (doubtful.length) runSourceChecks(new Set(doubtful.map(([k]) => k)));
  }, 5 * 60_000).unref();
}
