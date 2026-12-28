// Production server: serves the built site from ./dist, the source proxy and the extension-server bridge.
//   npm run build && npm start
import http from 'node:http';
import { createReadStream, statSync } from 'node:fs';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { accountsEnabled, checkAccess } from './server/access.mjs';
import { handlePreview, isPreviewBot } from './server/preview.mjs';
import { handleProxy } from './server/proxy.mjs';
import { handleRunner, startRunner } from './server/runner.mjs';
import { handleSync } from './server/sync.mjs';
import { handleAccount } from './server/account.mjs';
import { viewingAs } from './server/users.mjs';
import { startBackups } from './server/backups.mjs';
import { handleSyncYomi } from './server/syncyomi.mjs';
import { handleRecs } from './server/recs.mjs';
import { handleSkipTimes } from './server/skiptimes.mjs';
import { handleUpdates, startUpdater } from './server/updater.mjs';
import { handleVersion, startVersionCheck } from './server/version.mjs';
import { handleSocial, startSocial, touchSocial } from './server/social.mjs';
import { handleAdmin } from './server/admin.mjs';
import { startExtensionUpdates } from './server/extupdates.mjs';
import { handleAniList } from './server/anilist.mjs';
import { handleSequels, startSequels } from './server/sequels.mjs';
import { handleReminders, startReminders } from './server/reminders.mjs';
import { handleFollows, startFollows } from './server/follows.mjs';
import { startSourceChecks } from './server/sourcecheck.mjs';
import { handleProblem, handleSeenError } from './server/problems.mjs';
import { handleTracking, startTracking } from './server/tracking.mjs';
import { handleNsfw } from './server/nsfw.mjs';
import { handleUpNext } from './server/upnext.mjs';
import { handleBooks } from './server/books.mjs';

const PORT = Number(process.env.PORT ?? 8080);
const CAST_PATH = /^\/ext\/anime\/-?\d+\/(stream|subtitle)$/;
const PLAY_TOKEN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** A TV's request for a video it was cast: an anime stream or subtitle with a play token (see below). */
function castRequest(req) {
  if (req.method !== 'GET' && req.method !== 'OPTIONS') return false;
  try {
    const url = new URL(req.url, 'http://localhost');
    return CAST_PATH.test(url.pathname) && PLAY_TOKEN.test(url.searchParams.get('t') ?? '');
  } catch {
    return false;
  }
}
const DIST = resolve('dist');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};

function serveFile(res, file) {
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  res.setHeader('Content-Type', type);
  res.setHeader('Cache-Control', file.includes(`${join('dist', 'assets')}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
  createReadStream(file).on('error', () => res.destroy()).pipe(res);
}

// a request that goes wrong somewhere unexpected must not stop the server for everyone else
process.on('unhandledRejection', (e) => console.error('unexpected error:', e));

/** Answers a request of someone who may use the site. */
async function route(req, res, path) {
  if (path === '/proxy' || path === '/proxy/') return void handleProxy(req, res);
  if (path.startsWith('/ext/')) return void handleRunner(req, res);
  if (path === '/sync' || path.startsWith('/sync/')) return void handleSync(req, res);
  if (path === '/recs') return void handleRecs(req, res);
  if (path.startsWith('/__anilist/')) return void handleAniList(req, res, path);
  if (path === '/__sequels') return void handleSequels(req, res);
  if (path === '/__reminders') return void handleReminders(req, res);
  if (path === '/__follows') return void handleFollows(req, res);
  if (path === '/skiptimes') return void handleSkipTimes(req, res);
  if (path === '/__social' || path.startsWith('/__social/')) return void handleSocial(req, res, path);
  if (path === '/__track' || path.startsWith('/__track/')) return void handleTracking(req, res, path);
  if (path === '/__problem/auto') return void handleSeenError(req, res);
  if (path === '/__problem') return void handleProblem(req, res);
  if (path.startsWith('/__admin/')) return void handleAdmin(req, res, path);
  if (path.startsWith('/__version') && (await handleVersion(req, res, path))) return;
  if (path === '/__account/nsfw') return void handleNsfw(req, res);
  if (path === '/__account/books' || path.startsWith('/__account/books/')) return void handleBooks(req, res);
  if (path === '/__account/upnext') return void handleUpNext(req, res);
  if (path.startsWith('/__account/') && (await handleUpdates(req, res, path))) return;
  if (path === '/__account' || path.startsWith('/__account/')) return void handleAccount(req, res);
  const file = normalize(join(DIST, path));
  if (file.startsWith(DIST + sep)) {
    try {
      if (statSync(file).isFile()) return serveFile(res, file);
    } catch {}
  }
  serveFile(res, join(DIST, 'index.html')); // SPA fallback
}

http
  .createServer(async (req, res) => {
    // a private server: its sign-in page and everything else stay out of search engines
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
    // the Android app syncs with its own token (server/syncyomi.mjs), not the sign-in cookie
    if (req.url.startsWith('/api/sync/')) return void handleSyncYomi(req, res);
    let path;
    try {
      path = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      res.writeHead(400);
      return void res.end('Bad address');
    }
    // Discord, Telegram and the like get a card for the link (server/preview.mjs) instead of the sign-in page
    if (isPreviewBot(req)) {
      try {
        if (await handlePreview(req, res, path)) return;
      } catch (e) {
        console.warn('link preview:', e.message);
      }
    }
    // Casting: the TV (Chromecast, AirPlay) loads the video itself, without the sign-in cookie. A video's stream
    // and subtitles need only its play token: random, given only to someone signed in, and soon forgotten
    // (runner/…/AnimeRoutes.kt). The cast receiver is another site, so it also needs CORS.
    const cast = castRequest(req);
    if (cast) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges');
      if (req.method === 'OPTIONS') {
        res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, HEAD', 'Access-Control-Allow-Headers': 'Range', 'Access-Control-Max-Age': '86400' });
        return void res.end();
      }
      if (req.method === 'GET') return void handleRunner(req, res);
    }
    try {
      if (!(await checkAccess(req, res))) return;
    } catch (e) {
      console.error('sign-in check failed:', e);
      if (!res.headersSent) res.writeHead(500);
      return void res.end();
    }
    touchSocial(req.user);
    viewingAs(req.user, () => route(req, res, path));
  })
  .listen(PORT, () => {
    console.log(`Tachiyomi Web running at http://localhost:${PORT}`);
    startRunner();
    startBackups();
    startUpdater();
    startVersionCheck();
    startExtensionUpdates();
    startSourceChecks();
    startSequels();
    startReminders();
    startFollows();
    startSocial();
    startTracking();
    if (!accountsEnabled())
      console.log('Warning: no accounts yet, so anyone who can reach this port can use the site. Add one: node server/users.mjs add <name>');
  });
