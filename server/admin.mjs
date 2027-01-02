// The admin page's server side: one look at the whole server (accounts, storage, the extension runner, sources that
// fail, backups, extension updates) and the invite links. Admins only.
//
//   GET    /__admin/overview                   everything the admin page shows
//   POST   /__admin/backup                     make a backup now
//   GET    /__admin/extension-updates          see server/extupdates.mjs
//   POST   /__admin/extension-updates          { enabled?, hours? }
//   POST   /__admin/extension-updates/run
//   POST   /__admin/source-checks              { enabled }: see server/sourcecheck.mjs
//   POST   /__admin/source-checks/run
//   POST   /__admin/books                      { limitMb }: see server/books.mjs
//   *      /__admin/videos                     the videos in Local: see server/uploads.mjs
//   GET    /__admin/invites                    see server/invites.mjs
//   POST   /__admin/invites                    { uses?, days?, note?, group? }
//   DELETE /__admin/invites/<id>
//   POST   /__admin/groups                     { name, people: [userId] }  a new group: people see only their own (and admins)
//   POST   /__admin/groups/<id>                { name, people? }  renames it, sets who's in it ("main": the name only)
//   DELETE /__admin/groups/<id>                its people go back to the main one
//   GET    /__admin/problems                   see server/problems.mjs
//   GET    /__admin/errors                     see server/problems.mjs
import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { freemem, totalmem } from 'node:os';
import { VIDEO_CACHE } from './convert.mjs';
import { LOCAL_DIR } from './localvideos.mjs';
import { deleteVideo, listVideos, SUBTITLES_DIR, uploadVideo } from './uploads.mjs';
import { BOOKS_DIR, booksStatus, setBooks } from './books.mjs';
import { listBackups, makeBackup } from './backups.mjs';
import { extensionUpdatesStatus, runExtensionUpdates, setExtensionUpdates } from './extupdates.mjs';
import { createInvite, listInvites, openInviteCount, revokeInvite } from './invites.mjs';
import { hiddenIn, setHidden } from './hidden.mjs';
import { installedExtensions, recentFailures, runnerInfo, serverExtensions, sourceNames } from './runner.mjs';
import { adminErrors, adminProblems } from './problems.mjs';
import { circlesChanged, forgetCircle, presence } from './social.mjs';
import { runSourceChecks, setSourceChecks, sourceChecksStatus } from './sourcecheck.mjs';
import { updateStatus } from './updater.mjs';
import { listCircles, listUsers, removeCircle, saveCircle, USERS_FILE, UserError } from './users.mjs';
import { VERSION } from './version.mjs';

const started = Date.now();

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function readJson(req) {
  let size = 0;
  const parts = [];
  for await (const c of req) {
    size += c.length;
    if (size > 16 * 1024) throw new UserError('Too large');
    parts.push(c);
  }
  return JSON.parse(Buffer.concat(parts).toString() || '{}');
}

// ---------- storage ----------
async function sizeOf(path) {
  let total = 0;
  let files = 0;
  const walk = async (p) => {
    let st;
    try {
      st = await stat(p);
    } catch {
      return;
    }
    if (st.isFile()) {
      total += st.size;
      files++;
    } else if (st.isDirectory()) {
      for (const f of await readdir(p).catch(() => [])) await walk(join(p, f));
    }
  };
  await walk(path);
  return { size: total, files };
}

let storageCache = null; // { at, value }
async function storage() {
  if (storageCache && Date.now() - storageCache.at < 10 * 60e3) return storageCache.value;
  const data = dirname(USERS_FILE);
  const runner = resolve(process.env.RUNNER_DATA ?? 'data/runner');
  const parts = [
    ['Libraries and sync', resolve(process.env.SYNC_DATA ?? 'data/sync')],
    ['Extensions', join(runner, 'extensions')],
    ['Extension settings and cookies', join(runner, 'prefs')],
    ['Cover cache', resolve(process.env.COVER_CACHE ?? join(dirname(runner), 'cover-cache'))],
    ['Backups', resolve(process.env.BACKUP_DIR ?? join(data, 'backups'))],
    ['Profile pictures', join(data, 'avatars')],
    ['Books', BOOKS_DIR],
    ['Videos', LOCAL_DIR],
    ['Videos converted for browsers', VIDEO_CACHE],
    ['Uploaded subtitles', SUBTITLES_DIR],
  ];
  const value = [];
  for (const [label, path] of parts) if (existsSync(path)) value.push({ label, ...(await sizeOf(path)) });
  storageCache = { at: Date.now(), value };
  return value;
}

// ---------- sources that fail ----------
async function failingSources() {
  const failures = recentFailures(24);
  if (!failures.length) return [];
  const names = await sourceNames().catch(() => new Map());
  const by = new Map();
  for (const f of failures) {
    const k = `${f.kind}:${f.sourceId}`;
    const g = by.get(k) ?? { kind: f.kind, sourceId: f.sourceId, name: names.get(f.sourceId) ?? null, count: 0, last: 0, lastError: null, ops: {} };
    g.count++;
    g.ops[f.op] = (g.ops[f.op] ?? 0) + 1;
    if (f.at > g.last) Object.assign(g, { last: f.at, lastError: f.error });
    by.set(k, g);
  }
  return [...by.values()].sort((a, b) => b.count - a.count).slice(0, 20);
}

const groups = () => listCircles().map((g) => ({ ...g, hidden: hiddenIn(g.id) }));

async function overview() {
  const users = listUsers().map((u) => ({ id: u.id, name: u.name, displayName: u.displayName, avatar: u.avatar, admin: u.admin, created: u.created, group: u.circle, ...presence(u.id), updates: updateStatus(u.name) }));
  let extensions = null;
  try {
    const list = await serverExtensions();
    extensions = { count: list.length, anime: list.filter((e) => e.pkg.includes('.animeextension.')).length, unknownRepo: list.filter((e) => !e.repoUrl).length };
  } catch {}
  // to choose which a group doesn't have
  const installed = (await installedExtensions().catch(() => [])).map(({ pkg, name, lang, kind }) => ({ pkg, name, lang, kind }));
  const mem = process.memoryUsage();
  return {
    server: { version: VERSION, startedAt: started, node: process.version, platform: process.platform, memory: mem.rss, heap: mem.heapUsed, systemFree: freemem(), systemTotal: totalmem() },
    runner: runnerInfo(),
    users,
    groups: groups(),
    installed,
    online: users.filter((u) => u.online).length,
    extensions,
    extensionUpdates: extensionUpdatesStatus(),
    failing: await failingSources(),
    sourceChecks: sourceChecksStatus(),
    storage: await storage(),
    books: booksStatus(),
    backups: listBackups(),
    invites: openInviteCount(),
  };
}

/** /__admin/*: answers the request. */
export async function handleAdmin(req, res, path) {
  if (!req.user?.admin) return send(res, 403, { error: 'Only admins see this' });
  try {
    if (path === '/__admin/overview' && req.method === 'GET') return send(res, 200, await overview());
    if (path === '/__admin/backup' && req.method === 'POST') {
      const done = await makeBackup({ force: true });
      storageCache = null;
      return send(res, done === null ? 409 : 200, done === null ? { error: "The backup wasn't made: one may be under way already (the server's log says more)" } : { ok: true, backups: listBackups() });
    }
    if (path === '/__admin/extension-updates') {
      if (req.method === 'GET') return send(res, 200, extensionUpdatesStatus());
      if (req.method === 'POST') return send(res, 200, setExtensionUpdates(await readJson(req)));
    }
    if (path === '/__admin/extension-updates/run' && req.method === 'POST') {
      void runExtensionUpdates();
      return send(res, 202, extensionUpdatesStatus());
    }
    if (path === '/__admin/source-checks' && req.method === 'POST') return send(res, 200, setSourceChecks(await readJson(req)));
    if (path === '/__admin/source-checks/run' && req.method === 'POST') {
      void runSourceChecks();
      return send(res, 202, sourceChecksStatus());
    }
    if (path === '/__admin/books' && req.method === 'POST') return send(res, 200, setBooks(await readJson(req)));
    if (path === '/__admin/videos') {
      const q = new URL(req.url, 'http://localhost').searchParams;
      if (req.method === 'POST') return send(res, 200, await uploadVideo(req, q));
      if (req.method === 'DELETE') await deleteVideo(q.get('path'));
      storageCache = null;
      return send(res, 200, await listVideos());
    }
    if (path === '/__admin/errors') return adminErrors(req, res);
    if (path === '/__admin/problems' || path.startsWith('/__admin/problems/')) return adminProblems(req, res, path);
    if (path === '/__admin/invites') {
      if (req.method === 'GET') return send(res, 200, { invites: listInvites() });
      if (req.method === 'POST') return send(res, 200, { invite: createInvite(req.user.id, await readJson(req)) });
    }
    const g = /^\/__admin\/groups(?:\/(main|[a-f0-9]{12}))?$/.exec(path);
    if (g && req.method === 'POST') {
      const b = await readJson(req);
      const hide = b.hidden;
      if (hide !== undefined && !(Array.isArray(hide) && hide.every((p) => typeof p === 'string' && /^[\w.-]{1,200}$/.test(p)))) throw new UserError('Which extensions?');
      const installed = hide?.length ? await installedExtensions().catch(() => []) : [];
      const { id, moved } = saveCircle(g[1], b);
      circlesChanged(moved);
      if (hide) setHidden(id, hide, installed);
      return send(res, 200, { id, groups: groups() });
    }
    if (g?.[1] && req.method === 'DELETE') {
      circlesChanged(removeCircle(g[1]));
      forgetCircle(g[1]);
      setHidden(g[1], [], []);
      return send(res, 200, { groups: groups() });
    }
    const m = /^\/__admin\/invites\/([\w-]{1,20})$/.exec(path);
    if (m && req.method === 'DELETE') return send(res, revokeInvite(m[1]) ? 200 : 404, { invites: listInvites() });
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    if (e instanceof UserError || e instanceof SyntaxError) return send(res, 400, { error: e.message });
    console.error('admin:', e);
    return send(res, 500, { error: e.message });
  }
}
