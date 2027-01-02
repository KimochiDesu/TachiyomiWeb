// Starts Tachiyomi Web's extension runner (a Java program that runs Tachiyomi/Mihon extensions)
// and relays /ext/* requests to it. The runner only listens on 127.0.0.1 and needs a token
// that only this process knows.
//
// Environment:
//   RUNNER_ENABLED   set to 0 to turn the runner off
//   RUNNER_HOME      folder of the built runner (default ./runner/build/install/runner)
//   RUNNER_JAVA      java executable (default: JAVA_HOME, ./.tools/jdk-*, then "java" on PATH)
//   RUNNER_PORT      local port for the runner (default 4590)
//   RUNNER_DATA      where extensions, their settings and cookies are kept (default ./data/runner)
//   RUNNER_MEMORY    Java heap limit (default 512m)
//   FLARESOLVERR_URL optional FlareSolverr endpoint for sites behind Cloudflare's browser check
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { delimiter, join, resolve } from 'node:path';
import { isLoopback } from './access.mjs';
import { hiddenFrom, keepHidden } from './hidden.mjs';
import { keepTags } from './nsfw.mjs';
import { getCover, putCover } from './covers.mjs';
import { autosync } from './autosync.mjs';
import { handleSubtitles, tvSubtitle } from './uploads.mjs';
import { handleLocal, LOCAL_ID, localCall, localExtensions, localForSync } from './localvideos.mjs';
import { isNovelSource, novelCall, novelExtensions, novelImage } from './novels.mjs';

const ENABLED = process.env.RUNNER_ENABLED !== '0';
const HOME = resolve(process.env.RUNNER_HOME ?? 'runner/build/install/runner');
const PORT = Number(process.env.RUNNER_PORT ?? 4590);
const DATA = resolve(process.env.RUNNER_DATA ?? 'data/runner');
const TOKEN = randomBytes(24).toString('hex');
const MAX_BODY = 4 * 1024 * 1024;

const state = { status: 'stopped', error: '', startedAt: 0, restarts: 0 };
let child = null;
let readyWaiters = [];

function findJava() {
  const exe = process.platform === 'win32' ? 'java.exe' : 'java';
  if (process.env.RUNNER_JAVA) return process.env.RUNNER_JAVA;
  if (process.env.JAVA_HOME && existsSync(join(process.env.JAVA_HOME, 'bin', exe))) return join(process.env.JAVA_HOME, 'bin', exe);
  const tools = resolve('.tools');
  if (existsSync(tools)) {
    const jdk = readdirSync(tools).find((d) => d.startsWith('jdk-'));
    if (jdk && existsSync(join(tools, jdk, 'bin', exe))) return join(tools, jdk, 'bin', exe);
  }
  return exe;
}

function settle(ok) {
  const waiters = readyWaiters;
  readyWaiters = [];
  waiters.forEach((w) => w(ok));
}

export function startRunner() {
  if (!ENABLED) {
    state.status = 'disabled';
    state.error = 'The extension runner is turned off (RUNNER_ENABLED=0)';
    return;
  }
  if (child) return;
  const cpFile = join(HOME, 'classpath.txt');
  if (!existsSync(cpFile)) {
    state.status = 'missing';
    state.error = 'The extension runner is not built yet. Run "npm run build:runner" (needs a Java 21 JDK).';
    return;
  }
  const classpath = readFileSync(cpFile, 'utf8')
    .split(/\r?\n/)
    .filter(Boolean)
    .map((p) => join(HOME, p))
    .join(delimiter);
  mkdirSync(DATA, { recursive: true });
  state.status = 'starting';
  state.error = '';
  const java = findJava();
  child = spawn(java, [`-Xmx${process.env.RUNNER_MEMORY ?? '512m'}`, '-Djava.awt.headless=true', `-Drunner.data=${DATA}`, '-cp', classpath, 'tachiyomiweb.runner.MainKt'], {
    env: { ...process.env, RUNNER_TOKEN: TOKEN, RUNNER_PORT: String(PORT), RUNNER_HOST: '127.0.0.1', RUNNER_DATA: DATA, RUNNER_WATCH_STDIN: '1' },
    // stdin stays open while this process lives; the runner exits when it closes
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    for (const line of chunk.split(/\r?\n/)) {
      if (!line) continue;
      if (line.startsWith('RUNNER_READY')) {
        state.status = 'running';
        state.startedAt = Date.now();
        settle(true);
      }
      console.log(`[runner] ${line}`);
    }
  });
  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => process.stderr.write(`[runner] ${chunk}`));
  child.on('error', (e) => {
    state.status = 'failed';
    state.error = e.code === 'ENOENT' ? 'Java was not found. Install Java 21 or set RUNNER_JAVA.' : e.message;
  });
  child.on('exit', (code) => {
    child = null;
    settle(false);
    if (state.status === 'stopping') return;
    state.status = 'failed';
    state.error ||= `The extension runner stopped (exit code ${code})`;
    state.restarts++;
    const wait = Math.min(60_000, 2_000 * 2 ** Math.min(state.restarts, 5));
    setTimeout(() => {
      if (!child) startRunner();
    }, wait);
  });
}

export function stopRunner() {
  if (!child) return;
  state.status = 'stopping';
  child.kill();
}
process.once('exit', stopRunner);
for (const sig of ['SIGINT', 'SIGTERM']) process.once(sig, () => (stopRunner(), process.exit(0)));

function whenReady(ms = 30_000) {
  if (state.status === 'running') return Promise.resolve(true);
  if (state.status !== 'starting') return Promise.resolve(false);
  return new Promise((r) => {
    readyWaiters.push(r);
    setTimeout(() => r(state.status === 'running'), ms);
  });
}

function readBody(req) {
  return new Promise((resolveBody, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('Request too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolveBody(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}


const ALLOWED =
  /^\/(health|extensions(\/(install|uninstall|origins))?|sources(\/-?\d+\/(popular|latest|search|filters|manga|pages|text|image|cover|preferences))?|anime-sources|anime\/-?\d+\/(popular|latest|search|filters|anime|videos|hoster|play|stream|subtitles?|autosync|cover|preferences))$/;

/**
 * A setting as an account that isn't an admin sees it: read-only, and a text setting without its value (an address,
 * user name or password), nor a summary that shows it (extensions often repeat the value there, or mask it).
 * Choices (lists, switches) keep theirs.
 */
function withoutSecrets(p) {
  const out = { ...p, enabled: false };
  if (p?.type !== 'text') return out;
  const value = typeof p.value === 'string' ? p.value : '';
  const summary = typeof p.summary === 'string' ? p.summary : '';
  const showsValue = (value && summary.includes(value)) || /^[•*●·\u2022\s]+$/.test(summary);
  return { ...out, value: null, default: null, summary: showsValue ? null : p.summary, hidden: true };
}

/** Handles /ext/status and relays /ext/<runner path> to the runner. */
// ---------- where each extension came from ----------
// The repository each installed extension was installed from (pkg -> index URL), so the Android app can
// install the same extensions (server/syncyomi.mjs). The website sends it with each install, and fills it
// in for extensions installed before this was kept (POST /ext/extensions/origins).
const ORIGINS = () => join(DATA, 'origins.json');
function readOrigins() {
  try {
    return JSON.parse(readFileSync(ORIGINS(), 'utf8'));
  } catch {
    return {};
  }
}
function writeOrigins(origins) {
  mkdirSync(DATA, { recursive: true });
  writeFileSync(`${ORIGINS()}.tmp`, JSON.stringify(origins, null, 1));
  renameSync(`${ORIGINS()}.tmp`, ORIGINS());
}
const isRepoUrl = (u) => typeof u === 'string' && u.length < 500 && /^https?:\/\/\S+$/.test(u);

/** The extensions installed on this server with the repository each came from (unknown: repoUrl null). */
export async function serverExtensions() {
  if (!(await whenReady(15_000))) throw new Error(state.error || 'The extension runner is not running');
  const res = await fetch(`http://127.0.0.1:${PORT}/extensions`, { headers: { 'x-runner-token': TOKEN } });
  if (!res.ok) throw new Error(`Extension runner error: HTTP ${res.status}`);
  const origins = readOrigins();
  return (await res.json()).map((e) => ({
    pkg: e.pkg,
    name: e.name,
    versionName: e.versionName,
    versionCode: e.versionCode,
    lang: e.lang,
    nsfw: !!e.nsfw,
    repoUrl: origins[e.pkg] ?? null,
  }));
}

// the runner's full extension list (with sources), each with the repo it came from
async function listWithOrigins() {
  const res = await fetch(`http://127.0.0.1:${PORT}/extensions`, { headers: { 'x-runner-token': TOKEN } });
  if (!res.ok) throw new Error(`Extension runner error: HTTP ${res.status}`);
  const origins = readOrigins();
  const list = await res.json();
  keepTags(list);
  keepHidden(list);
  return [...list.map((e) => ({ ...e, repoUrl: origins[e.pkg] ?? null })), ...builtIn()];
}

/** What needs no runner: light novels and the videos in a folder here. */
const builtIn = () => [...novelExtensions(), ...localExtensions()];

/** Every installed extension with its sources; without the runner (or Java) those that don't need it. */
export async function installedExtensions() {
  if (await whenReady(15_000)) return listWithOrigins();
  if (builtIn().length) return builtIn();
  throw new Error(state.error || 'The extension runner is not running');
}

/** Source id -> name, for every source of the installed extensions (manga and anime). */
export async function sourceNames() {
  if (!(await whenReady(5_000))) return new Map();
  return new Map((await listWithOrigins()).flatMap((e) => (e.sources ?? []).map((s) => [String(s.id), s.name])));
}

/** The sources (ids) of the installed extensions that aren't marked 18+. */
export async function safeSources() {
  if (!(await whenReady(5_000))) return new Set();
  return new Set((await listWithOrigins()).filter((e) => !e.nsfw).flatMap((e) => (e.sources ?? []).map((s) => String(s.id))));
}

/** A source's filter list as the runner describes it (src/sources/runner.ts RFilter[]), or null if it can't say. */
const filterCache = new Map(); // sourceId -> { at, list }
export async function sourceFilters(sourceId) {
  if (!/^-?\d+$/.test(String(sourceId))) return null;
  const hit = filterCache.get(sourceId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.list;
  try {
    if (!(await whenReady(5_000))) return null;
    const res = await fetch(`http://127.0.0.1:${PORT}/sources/${sourceId}/filters`, {
      headers: { 'x-runner-token': TOKEN },
      signal: AbortSignal.timeout(15_000),
    });
    const list = res.ok ? await res.json() : null;
    filterCache.set(sourceId, { at: Date.now(), list: Array.isArray(list) ? list : null });
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

/** cover address -> the fetch in progress, shared by everyone asking for it meanwhile */
const coversFetching = new Map();

/** Fetches a cover through the runner and keeps it; { body, type }, or throws. */
async function fetchCover(path, search, coverUrl) {
  const sourceId = path.split('/')[2];
  if (isNovelSource(sourceId)) {
    const img = await novelImage(sourceId, coverUrl);
    putCover(coverUrl, img.type, img.body).catch((e) => console.warn('cover cache:', e.message));
    return img;
  }
  if (!(await whenReady())) throw new Error('runner not running');
  const upstream = await fetch(`http://127.0.0.1:${PORT}${path}${search}`, { headers: { 'x-runner-token': TOKEN } });
  if (!upstream.ok) throw new Error(`cover: ${upstream.status}`);
  const type = upstream.headers.get('content-type') ?? 'image/jpeg';
  const body = Buffer.from(await upstream.arrayBuffer());
  putCover(coverUrl, type, body).catch((e) => console.warn('cover cache:', e.message));
  return { body, type };
}

/** A series' cover for the server's own use (link previews): the kept copy, or fetched through the runner. */
export async function runnerCover(kind, sourceId, coverUrl) {
  const kept = await getCover(coverUrl).catch(() => null);
  if (kept && !kept.stale) return kept;
  const path = kind === 'anime' ? `/anime/${sourceId}/cover` : `/sources/${sourceId}/cover`;
  try {
    let pending = coversFetching.get(coverUrl);
    if (!pending) {
      pending = fetchCover(path, `?url=${encodeURIComponent(coverUrl)}`, coverUrl).finally(() => coversFetching.delete(coverUrl));
      coversFetching.set(coverUrl, pending);
    }
    return await pending;
  } catch (e) {
    if (kept) return kept;
    throw e;
  }
}

/** The runner's state for the admin page: status, when it started, restarts and how much memory it uses. */
export function runnerInfo() {
  let memory = null;
  try {
    // Linux (the Docker image): the Java process' resident memory
    const m = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${child?.pid}/status`, 'utf8'));
    if (m) memory = Number(m[1]) * 1024;
  } catch {}
  return { status: state.status, error: state.error || null, startedAt: state.startedAt, restarts: state.restarts, memory, memoryLimit: process.env.RUNNER_MEMORY ?? '512m' };
}

// ---------- requests that failed ----------
// The last source requests the runner couldn't answer (a site that's down, changed or blocks the server), for the
// admin page. Only the source, what was asked and when: not the series or who asked.
const failures = [];
const OPS = /^\/(sources|anime)\/(-?\d+)\/(\w+)$/;
function recordFailure(path, status, error) {
  const m = OPS.exec(path);
  if (!m || m[3] === 'cover' || m[3] === 'image') return;
  failures.unshift({ at: Date.now(), kind: m[1] === 'anime' ? 'anime' : 'manga', sourceId: m[2], op: m[3], status, error: error ? String(error).slice(0, 200) : null });
  failures.length = Math.min(failures.length, 300);
}
/** The failures of the last `hours`, newest first. */
export function recentFailures(hours = 24) {
  const since = Date.now() - hours * 36e5;
  return failures.filter((f) => f.at >= since);
}

/** For the server's own jobs (library updates): a JSON call to the runner, as the website makes it. */
export async function runnerCall(path, body) {
  const own = localCall(path, body) ?? novelCall(path, body);
  if (own) return own;
  if (!(await whenReady())) throw new Error(state.error || 'The extension runner is not running');
  const r = await fetch(`http://127.0.0.1:${PORT}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'x-runner-token': TOKEN, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await r.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = undefined;
  }
  if (!r.ok) throw new Error(data?.error ?? `${r.status} ${text.slice(0, 200)}`);
  return data;
}

/** Requests for a novel source or plugin (server/novels.mjs), after the checks above; false when it isn't one. */
async function handleNovels(req, res, url, path, admin) {
  const sourceId = path.split('/')[2];
  const op = path.split('/')[3];
  const source = path.startsWith('/sources/') && isNovelSource(sourceId);
  // covers go the way of all covers, for the kept copies
  if (source && op === 'cover' && url.searchParams.get('full') !== '1') return false;
  if (source && (op === 'image' || op === 'cover')) {
    const img = await novelImage(sourceId, url.searchParams.get('url') ?? '');
    res.writeHead(200, { 'Content-Type': img.type, 'Content-Length': img.body.length, 'Cache-Control': 'private, max-age=604800', 'X-Content-Type-Options': 'nosniff' });
    res.end(img.body);
    return true;
  }
  if (!source && !/^\/extensions\/(un)?install$/.test(path)) return false;
  let body;
  if (req.method === 'POST') {
    const raw = await readBody(req);
    req.rawBody = raw; // an extension's install reads it again below
    body = JSON.parse(raw.toString() || '{}');
  }
  const answer = novelCall(path + url.search, body);
  if (!answer) return false;
  const result = await answer;
  sendJson(res, 200, op === 'preferences' && !admin && Array.isArray(result) ? result.map(withoutSecrets) : result);
  return true;
}

export async function handleRunner(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname.replace(/^\/ext/, '') || '/';
  try {
    if (path === '/status') {
      if (state.status === 'starting') await whenReady(15_000);
      return sendJson(res, 200, { available: state.status === 'running', status: state.status, error: state.error || undefined });
    }
    if (!ALLOWED.test(path)) return sendJson(res, 404, { error: 'Not found' });
    // a TV asks what kind of file a piece of a video is (HEAD) before it gets it: refused, it waits and asks again
    const head = req.method === 'HEAD' && /^\/anime\/-?\d+\/(stream|subtitle)$/.test(path);
    if (req.method !== 'GET' && req.method !== 'POST' && !head && !(req.method === 'DELETE' && path.endsWith('/subtitles'))) return sendJson(res, 405, { error: 'Method not allowed' });
    // Installing an extension runs its code on this machine: only admins may (without accounts: only from this machine).
    const admin = req.user ? req.user.admin : isLoopback(req.socket.remoteAddress);
    if (path.startsWith('/extensions/') && !admin) {
      return sendJson(res, 403, { error: 'Only an admin can install or remove extensions.' });
    }
    // An extension's settings are kept once for the whole server (a Jellyfin login, say): every account browses with
    // them, so only admins change them, and other accounts see them without what was typed in (a password).
    const isPrefs = /^\/(sources|anime)\/-?\d+\/preferences$/.test(path);
    if (isPrefs && req.method === 'POST' && !admin) {
      return sendJson(res, 403, { error: 'Only an admin can change extension settings.' });
    }
    const hidden = hiddenFrom(req.user);
    const [, , sourceId, op] = path.split('/');
    // covers still show: what others share or talk about has them
    if (hidden.sources.has(sourceId) && op !== 'cover') return sendJson(res, 403, { error: "This extension isn't available to you on this server" });
    if (hidden.sources.size && /^\/(anime-)?sources$/.test(path)) return sendJson(res, 403, { error: 'Ask for /ext/extensions' });
    if (op === 'subtitles' && path.startsWith('/anime/')) return await handleSubtitles(req, res, { source: sourceId, query: url.searchParams, admin, read: readBody });
    const forTv = op === 'subtitle' && path.startsWith('/anime/') && tvSubtitle(url.searchParams.get('t'));
    if (forTv) {
      res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-store' });
      return void res.end(forTv);
    }
    if (op === 'autosync' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)).toString() || '{}');
      // the video's own address here, by its play token: nothing else is opened
      const t = /^[0-9a-f-]{36}$/.test(body.token) ? body.token : null;
      const local = sourceId === LOCAL_ID;
      // the app doesn't know the subtitles inside one of the server's own videos: it sends no `refs` for those
      const here = t && local ? await localForSync(t, !body.refs) : null;
      const at = t && !local ? { url: `http://127.0.0.1:${req.socket.localPort}/ext/anime/${sourceId}/stream?t=${t}`, hls: body.hls === true } : null;
      const r = await autosync({ own: body.own, refs: body.refs ?? here?.refs }, here?.sound ?? at);
      return sendJson(res, r.error ? 422 : 200, r);
    }
    if (await handleLocal(req, res, url, path, readBody)) return;
    if (await handleNovels(req, res, url, path, admin)) return;
    if (isPrefs && !admin) {
      try {
        if (!(await whenReady())) return sendJson(res, 503, { error: state.error || 'The extension runner is not running' });
        const upstream = await fetch(`http://127.0.0.1:${PORT}${path}`, { headers: { 'x-runner-token': TOKEN } });
        const prefs = await upstream.json();
        return sendJson(res, upstream.status, upstream.ok && Array.isArray(prefs) ? prefs.map(withoutSecrets) : prefs);
      } catch (e) {
        return sendJson(res, 502, { error: `Extension runner error: ${e.cause?.code ?? e.message}` });
      }
    }
    if (path === '/extensions' && req.method === 'GET') {
      // the installed extensions with the repo each came from, so every account sees their icons (even without
      // that repo in its own list)
      try {
        return sendJson(res, 200, (await installedExtensions()).filter((e) => !hidden.pkgs.has(e.pkg)));
      } catch (e) {
        return sendJson(res, 502, { error: e.message });
      }
    }
    if (path === '/extensions/origins' && req.method === 'POST') {
      // { pkg: repoUrl } for extensions whose repository isn't known yet; known ones stay as they are
      const given = JSON.parse((await readBody(req)).toString() || '{}');
      const origins = readOrigins();
      let added = 0;
      for (const [pkg, url] of Object.entries(given ?? {})) {
        if (typeof pkg === 'string' && pkg.length < 200 && isRepoUrl(url) && !origins[pkg]) {
          origins[pkg] = url;
          added++;
        }
      }
      if (added) writeOrigins(origins);
      return sendJson(res, 200, { added });
    }
    // covers the server already has (manga and anime) are served from disk, without the runner or the source's site
    // (the server keeps the card-size covers; full=1, the original for the full-size view, is passed through)
    const isCover = req.method === 'GET' && /^\/(sources|anime)\/-?\d+\/cover$/.test(path) && url.searchParams.get('full') !== '1';
    if (isCover) {
      const coverUrl = url.searchParams.get('url');
      const sendCover = (c) => {
        res.writeHead(200, { 'Content-Type': c.type, 'Content-Length': c.body.length, 'Cache-Control': 'private, max-age=604800' });
        res.end(c.body);
      };
      const kept = await getCover(coverUrl).catch(() => null);
      if (kept && !kept.stale) return sendCover(kept);
      // one fetch per cover at a time: accounts (and tabs) asking for the same one at once share it
      let pending = coversFetching.get(coverUrl);
      if (!pending) {
        pending = fetchCover(path, url.search, coverUrl).finally(() => coversFetching.delete(coverUrl));
        coversFetching.set(coverUrl, pending);
      }
      const fresh = await pending.catch(() => null);
      if (fresh) return sendCover(fresh);
      // the site doesn't answer: the last copy is better than no cover
      if (kept) return sendCover(kept);
      if (!(await whenReady())) return sendJson(res, 503, { error: state.error || 'The extension runner is not running' });
      return sendJson(res, 502, { error: 'Cover not available' });
    }
    if (!(await whenReady())) return sendJson(res, 503, { error: state.error || 'The extension runner is not running' });

    const body = req.method === 'POST' ? (req.rawBody ?? (await readBody(req))) : undefined;
    // remember the repository an extension is installed from, and forget it when it's removed
    let origin;
    if (path === '/extensions/install' || path === '/extensions/uninstall') {
      try {
        const b = JSON.parse(body?.toString() || '{}');
        origin = { pkg: b.pkg, repoUrl: b.repoUrl };
      } catch {}
    }
    // video players ask for byte ranges (seeking): passed on to the video host through the runner
    const range = typeof req.headers.range === 'string' ? { Range: req.headers.range } : {};
    // a player that seeks drops its request: stop fetching the rest of the video too
    const abort = new AbortController();
    res.on('close', () => !res.writableFinished && abort.abort());
    const upstream = await fetch(`http://127.0.0.1:${PORT}${path}${url.search}`, {
      method: head ? 'GET' : req.method,
      headers: { 'x-runner-token': TOKEN, ...range, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body,
      signal: abort.signal,
    });
    const isImage = /\/(image|cover)$/.test(path);
    const headers = { 'Cache-Control': isImage && upstream.ok ? 'private, max-age=604800' : 'no-store' };
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges']) {
      const v = upstream.headers.get(h);
      if (v) headers[h] = v;
    }
    if (upstream.ok && typeof origin?.pkg === 'string') {
      const origins = readOrigins();
      if (path === '/extensions/install' && isRepoUrl(origin.repoUrl)) origins[origin.pkg] = origin.repoUrl;
      if (path === '/extensions/uninstall') delete origins[origin.pkg];
      writeOrigins(origins);
    }
    if (upstream.status >= 500) {
      // read the error to keep it (a short JSON answer); the person who asked gets it as it was
      const text = await upstream.text().catch(() => '');
      let error = text;
      try {
        error = JSON.parse(text).error ?? text;
      } catch {}
      recordFailure(path, upstream.status, error);
      res.writeHead(upstream.status, headers);
      return void res.end(text);
    }
    res.writeHead(upstream.status, headers);
    if (head) abort.abort();
    if (head || !upstream.body) return res.end();
    const reader = upstream.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!res.write(value)) await new Promise((r) => res.once('drain', r));
    }
    res.end();
  } catch (e) {
    if (e.name === 'AbortError') return void res.end();
    recordFailure(path, 502, e.cause?.code ?? e.message);
    if (!res.headersSent) sendJson(res, 502, { error: `Extension runner error: ${e.cause?.code ?? e.message}` });
    else res.end();
  }
}
