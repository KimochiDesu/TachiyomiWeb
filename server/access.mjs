// Sign-in for the site.
//
// With accounts (see users.mjs), every request needs a signed-in user: browsers and the apps sign in
// on a small login page with a name and password and get a cookie that lasts a year and renews itself
// while the device keeps using the site. Scripts can send HTTP Basic auth (name:password) instead.
// The signed-in user is put on req.user = { name, admin }.
//
// Without accounts (no users file and no WEB_PASSWORD) the site is open to anyone who can reach it,
// as one shared user "local"; only requests from this machine count as admin then.
//
// A WEB_PASSWORD from before accounts existed becomes the admin account on first start.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { browserSeen, isSignedOut, signOutBrowser } from './browsers.mjs';
import { handleInvite } from './invites.mjs';
import { LOCAL_ID } from './localvideos.mjs';
import { getUser, listUsers, migrateFromPassword, readUsers, userForAppToken, verifyPassword } from './users.mjs';

const COOKIE = 'tw_session';
/** not secret: the account's permanent id, so the page knows which account it's signed in to before it talks to the server */
const USER_COOKIE = 'tw_user';
/** an admin trying out what this account (its id) may see and do ("View as", src/lib/account.ts); it only takes rights away */
const VIEW_COOKIE = 'tw_view';
const SESSION_DAYS = 365;
const RENEW_AFTER_DAYS = 7;
const DAY = 864e5;

const migrated = migrateFromPassword();
if (migrated) console.log(`Accounts: made the admin account "${migrated}" with the old WEB_PASSWORD. Add more with: node server/users.mjs add <name>`);

export const isLoopback = (addr = '') => addr === '::1' || addr.startsWith('127.') || addr.startsWith('::ffff:127.');

/** True when sign-in is required. */
export function accountsEnabled() {
  const data = readUsers();
  return !!data && Object.keys(data.users ?? {}).length > 0;
}

const sign = (secret, payload) => createHmac('sha256', Buffer.from(secret, 'hex')).update(payload).digest('base64url');

/** [sid]: the sign-in it renews, so it stays the same one in the list of devices */
function newSession(secret, user, sid = randomBytes(9).toString('base64url')) {
  const payload = `${user.name}.${user.v}.${Date.now() + SESSION_DAYS * DAY}.${sid}`;
  return `${payload}.${sign(secret, payload)}`;
}

/** Returns { name, admin, exp } for a valid session token, else null. */
function readSession(data, token) {
  const i = token.lastIndexOf('.');
  if (i < 0) return null;
  const payload = token.slice(0, i);
  const given = Buffer.from(token.slice(i + 1));
  const want = Buffer.from(sign(data.secret, payload));
  if (given.length !== want.length || !timingSafeEqual(given, want)) return null;
  const [name, v, exp, sid] = payload.split('.');
  const u = data.users[name];
  if (!u || String(u.v ?? 1) !== v || !(Number(exp) > Date.now()) || isSignedOut(u.id, sid)) return null;
  return { name, id: u.id, admin: !!u.admin, v: u.v ?? 1, exp: Number(exp), sid };
}

function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      try {
        out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
      } catch {}
    }
  }
  return out;
}

const isSecure = (req) => req.headers['x-forwarded-proto'] === 'https' || !!req.headers['cf-visitor']?.includes('https');

function sessionCookies(req, token, id) {
  const attrs = `Path=/; Max-Age=${SESSION_DAYS * 86400}; SameSite=Lax${isSecure(req) ? '; Secure' : ''}`;
  return [`${COOKIE}=${token}; HttpOnly; ${attrs}`, `${USER_COOKIE}=${id}; ${attrs}`];
}

/** Signs this device in again as `user` ({ name, id, v }): after its own password or name changed. */
export function issueSession(req, res, user) {
  res.setHeader('Set-Cookie', sessionCookies(req, newSession(readUsers().secret, user), user.id));
}
const clearCookies = [`${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax`, `${USER_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`, `${VIEW_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`];

// slow down password guessing: 10 failures per address per 15 minutes
const failures = new Map();
export const clientAddress = (req) => String(req.headers['cf-connecting-ip'] ?? req.socket.remoteAddress ?? '');
export function tooManyFailures(addr) {
  const f = failures.get(addr);
  if (!f || f.until < Date.now()) return false;
  return f.count >= 10;
}
export function recordFailure(addr) {
  const f = failures.get(addr);
  if (!f || f.until < Date.now()) failures.set(addr, { count: 1, until: Date.now() + 15 * 60e3 });
  else f.count++;
  if (failures.size > 10_000) failures.clear();
}

function readForm(req) {
  return new Promise((resolve) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (c) => {
      body += c;
      if (body.length > 4096) req.destroy();
    });
    req.on('end', () => resolve(new URLSearchParams(body)));
    req.on('error', () => resolve(new URLSearchParams()));
  });
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function loginPage(res, status, message = '', next = '/', name = '') {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#1b1b1f"><title>Sign in · Tachiyomi Web</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b1b1f;color:#e4e1e6;font:16px system-ui,sans-serif}
form{width:min(340px,90vw);display:grid;gap:14px;text-align:center}img{width:88px;height:88px;margin:0 auto 4px}h1{font-size:22px;font-weight:500;margin:0 0 8px}
input{width:100%;padding:14px 16px;border-radius:12px;border:1px solid #47464f;background:#121316;color:inherit;font:inherit}input:focus{outline:2px solid #adc6ff;border-color:transparent}
button{padding:13px;border:0;border-radius:24px;background:#adc6ff;color:#102f60;font:inherit;font-weight:600;cursor:pointer}p{color:#ffb4ab;margin:0;min-height:1.2em}</style></head>
<body><form method="post" action="/__login"><img src="/icon.svg" alt=""><h1>Tachiyomi Web</h1>
<input name="name" placeholder="Name" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(name)}" ${name ? '' : 'autofocus'} required>
<input type="password" name="password" placeholder="Password" autocomplete="current-password" ${name ? 'autofocus' : ''} required>
<input type="hidden" name="next" value="${esc(next)}"><button>Sign in</button><p>${esc(message)}</p></form></body></html>`);
}

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

// Basic auth runs scrypt, so remember good answers for a few minutes
const basicCache = new Map();

/** Resolves true when the request may continue (req.user is set); otherwise answers it itself. */
export async function checkAccess(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const data = readUsers();

  if (!data || !Object.keys(data.users ?? {}).length) {
    req.user = { name: 'local', admin: isLoopback(req.socket.remoteAddress) };
    if (url.pathname === '/__me') {
      sendJson(res, 200, { name: null, admin: req.user.admin, accounts: false });
      return false;
    }
    if (url.pathname === '/__login' || url.pathname === '/__logout') {
      res.writeHead(303, { Location: '/' });
      res.end();
      return false;
    }
    return true;
  }

  if (url.pathname === '/__login' && req.method === 'POST') {
    const addr = clientAddress(req);
    if (tooManyFailures(addr)) {
      loginPage(res, 429, 'Too many attempts. Try again in a few minutes.');
      return false;
    }
    const form = await readForm(req);
    const next = form.get('next') ?? '/';
    const safeNext = /^\/(?![/\\]|__)/.test(next) ? next : '/';
    const name = (form.get('name') ?? '').trim().toLowerCase().slice(0, 64);
    const user = await verifyPassword(name, form.get('password'));
    if (!user) {
      recordFailure(addr);
      loginPage(res, 401, 'Wrong name or password', safeNext, name);
      return false;
    }
    res.writeHead(303, { Location: safeNext, 'Set-Cookie': sessionCookies(req, newSession(data.secret, user), user.id) });
    res.end();
    return false;
  }
  // an invite link (server/invites.mjs): makes an account without being signed in
  if (url.pathname.startsWith('/__invite/') && (req.method === 'GET' || req.method === 'POST')) {
    const addr = clientAddress(req);
    await handleInvite(req, res, url.pathname.slice('/__invite/'.length), {
      signIn: (user) => res.setHeader('Set-Cookie', sessionCookies(req, newSession(readUsers().secret, user), user.id)),
      tooMany: () => tooManyFailures(addr),
      recordFailure: () => recordFailure(addr),
      nameOf: (id) => {
        const u = listUsers().find((x) => x.id === id);
        return u ? u.displayName || u.name : '';
      },
    });
    return false;
  }
  if (url.pathname === '/__logout') {
    const was = readSession(data, cookies(req)[COOKIE] ?? '');
    if (was) signOutBrowser(was.id, was.sid);
    res.writeHead(303, { Location: '/', 'Set-Cookie': clearCookies });
    res.end();
    return false;
  }

  const c = cookies(req);
  let user = c[COOKIE] ? readSession(data, c[COOKIE]) : null;
  if (user) {
    browserSeen(user, user.sid, req.headers['user-agent']);
    // keep devices that are in use signed in: a fresh year, at most once a week
    if (user.exp - Date.now() < (SESSION_DAYS - RENEW_AFTER_DAYS) * DAY || c[USER_COOKIE] !== user.id) {
      res.setHeader('Set-Cookie', sessionCookies(req, newSession(data.secret, user, user.sid), user.id));
    }
  } else if (req.headers['x-api-token'] && (url.pathname === '/__account' || url.pathname.startsWith('/__account/') ||
    (req.method === 'GET' && /^\/ext\/(sources|anime)\/-?\d+\/cover$/.test(url.pathname)) ||
    // novels: the app reads them through this server (their source ids are negative)
    /^\/ext\/sources\/-\d+\/(popular|latest|search|manga|text|image)$/.test(url.pathname) ||
    // and the videos in this server's own folder (server/localvideos.mjs)
    (url.pathname.startsWith(`/ext/anime/${LOCAL_ID}/`) && /\/(popular|latest|search|anime|videos|play)$/.test(url.pathname)) ||
    // and the subtitles admins put on the server (server/uploads.mjs), and lining some up with a video (server/autosync.mjs)
    ((req.method === 'GET' || url.searchParams.get('cast')) && /^\/ext\/anime\/-?\d+\/subtitles$/.test(url.pathname)) ||
    /^\/ext\/anime\/-?\d+\/autosync$/.test(url.pathname) ||
    // the app's anime library syncs with the website's sync (server/sync.mjs), for its own account
    url.pathname === '/sync' || url.pathname === '/sync/status' || url.pathname === '/sync/events' ||
    // and Social (shares, watch parties) and the skip-intro times, for its anime
    url.pathname === '/__social' || url.pathname.startsWith('/__social/') || url.pathname === '/skiptimes' ||
    // and what AniList knows about series (server/anilist.mjs)
    (req.method === 'GET' && url.pathname.startsWith('/__anilist/')) ||
    // sequels, episode reminders and followed authors
    ['/__sequels', '/__reminders', '/__follows'].includes(url.pathname) ||
    // the admin page (admins only, as everything there: server/admin.mjs)
    url.pathname.startsWith('/__admin/') ||
    // an episode's videos, to play on a TV: the TV gets them from here (server.mjs, castRequest)
    (req.method === 'POST' && /^\/ext\/anime\/-?\d+\/(videos|hoster|play)$/.test(url.pathname)) ||
    // and problem reports (server/problems.mjs)
    (req.method === 'POST' && url.pathname === '/__problem'))) {
    // the Android app's token (server/syncyomi.mjs) works for the account settings, covers (for those its
    // phone can't load: a source it doesn't have, a site that turns phones away), novels, the server's own videos, the anime sync, Social, skip
    // times, AniList and what comes from it, the admin page, videos for a TV and problem reports, nothing else
    user = userForAppToken(String(req.headers['x-api-token']));
  } else {
    const header = req.headers.authorization ?? '';
    if (header.startsWith('Basic ')) {
      const id = createHash('sha256').update(header).digest('hex');
      const hit = basicCache.get(id);
      if (hit && hit.until > Date.now() && data.users[hit.user.name]?.v === hit.user.v) user = hit.user;
      else {
        const given = Buffer.from(header.slice(6), 'base64').toString('utf8');
        const i = given.indexOf(':');
        const addr = clientAddress(req);
        if (i > 0 && !tooManyFailures(addr)) {
          user = await verifyPassword(given.slice(0, i), given.slice(i + 1));
          if (user) {
            if (basicCache.size > 1000) basicCache.clear();
            basicCache.set(id, { user, until: Date.now() + 5 * 60e3 });
          } else recordFailure(addr);
        }
      }
    }
  }

  if (user) {
    req.user = { name: user.name, id: user.id, admin: user.admin, sid: user.sid };
    const as = user.admin && user.sid && c[VIEW_COOKIE] ? listUsers().find((u) => u.id === c[VIEW_COOKIE] && !u.admin) : null;
    if (as) Object.assign(req.user, { admin: false, viewAs: { name: as.displayName || as.name, circle: as.circle } });
    if (url.pathname === '/__me') {
      const u = getUser(user.name);
      sendJson(res, 200, { name: u.name, id: u.id, admin: req.user.admin, displayName: u.displayName, avatar: u.avatar, accounts: true, viewAs: as?.displayName || as?.name });
      return false;
    }
    return true;
  }

  // the login page shows the icon
  if (url.pathname === '/icon.svg') return true;
  if (req.method === 'GET' && (req.headers.accept ?? '').includes('text/html')) {
    // a stale name cookie would make the app think it's still signed in
    if (c[USER_COOKIE]) res.setHeader('Set-Cookie', clearCookies);
    loginPage(res, 401, '', url.pathname + url.search);
    return false;
  }
  sendJson(res, 401, { error: 'Sign in required' });
  return false;
}
