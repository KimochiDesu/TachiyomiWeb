// Invite links: an admin makes a link, and whoever opens it picks a name and password and has an account, without the
// admin typing anyone's password. A link works for a set number of accounts (1 by default) until it expires (7 days by
// default), and an admin can take it back. Invites are kept next to the accounts file, in invites.json.
//
//   GET  /__invite/<token>     the page that makes the account (no sign-in needed)
//   POST /__invite/<token>     { name, password, password2 }  makes it and signs this device in to it
// For admins (server/admin.mjs):
//   GET    /__admin/invites            the open invites (and the ones used up or expired in the last week)
//   POST   /__admin/invites            { uses?, days?, note?, group? }  a new invite: { invite } with its token
//   DELETE /__admin/invites/<id>       takes it back
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { addUser, listCircles, MAIN_CIRCLE, USERS_FILE, UserError } from './users.mjs';

const FILE = () => join(dirname(USERS_FILE), 'invites.json');
const USES = [1, 2, 3, 5, 10, 25];
const DAYS = [1, 3, 7, 14, 30];
const KEEP_OLD = 7 * 864e5;
const TOKEN_RE = /^[A-Za-z0-9_-]{20,64}$/;
// where the Android app is downloaded (APP_DOWNLOAD_URL to point elsewhere)
const APP_URL = process.env.APP_DOWNLOAD_URL || 'https://github.com/KimochiDesu/TachiyomiWeb/releases/latest';
// where the Windows app (the viewer, not the server) is downloaded (DESKTOP_DOWNLOAD_URL to point elsewhere)
const DESKTOP_URL = process.env.DESKTOP_DOWNLOAD_URL || 'https://github.com/KimochiDesu/TachiyomiWeb/releases/latest';

/** This server's address as the person opening the link reached it (behind a proxy too). */
function serverAddress(req) {
  const https = req.headers['x-forwarded-proto'] === 'https' || String(req.headers['cf-visitor'] ?? '').includes('https') || !!req.socket.encrypted;
  const host = String(req.headers['x-forwarded-host'] ?? req.headers.host ?? '').split(',')[0].trim();
  return /^[\w.-]+(:\d+)?$/.test(host) ? `${https ? 'https' : 'http'}://${host}` : '';
}

function read() {
  try {
    const d = JSON.parse(readFileSync(FILE(), 'utf8'));
    return Array.isArray(d.invites) ? d : { invites: [] };
  } catch {
    return { invites: [] };
  }
}

function write(d) {
  mkdirSync(dirname(FILE()), { recursive: true });
  // drop invites that stopped working more than a week ago
  const now = Date.now();
  d.invites = d.invites.filter((i) => isOpen(i, now) || now - (i.closedAt ?? i.expires) < KEEP_OLD);
  writeFileSync(`${FILE()}.tmp`, JSON.stringify(d, null, 1), { mode: 0o600 });
  renameSync(`${FILE()}.tmp`, FILE());
}

const isOpen = (i, now = Date.now()) => !i.revoked && i.used.length < i.uses && i.expires > now;

/** An invite as admins see it. */
const view = (i) => ({
  id: i.id,
  token: i.token,
  note: i.note,
  group: i.group ?? MAIN_CIRCLE,
  uses: i.uses,
  used: i.used,
  created: i.created,
  createdBy: i.createdBy,
  expires: i.expires,
  revoked: !!i.revoked,
  open: isOpen(i),
});

export function listInvites() {
  return read()
    .invites.map(view)
    .sort((a, b) => Number(b.open) - Number(a.open) || b.created - a.created);
}

export function openInviteCount() {
  return read().invites.filter((i) => isOpen(i)).length;
}

export function createInvite(by, { uses, days, note, group = MAIN_CIRCLE } = {}) {
  if (!listCircles().some((c) => c.id === group)) throw new UserError("That group isn't there anymore");
  const d = read();
  if (d.invites.filter((i) => isOpen(i)).length >= 50) throw new UserError('There are already 50 open invites: take some back first');
  const i = {
    id: randomBytes(6).toString('base64url'),
    token: randomBytes(18).toString('base64url'),
    note: String(note ?? '').trim().slice(0, 80),
    group,
    uses: USES.includes(Number(uses)) ? Number(uses) : 1,
    used: [],
    created: Date.now(),
    createdBy: by,
    expires: Date.now() + (DAYS.includes(Number(days)) ? Number(days) : 7) * 864e5,
  };
  d.invites.push(i);
  write(d);
  return view(i);
}

export function revokeInvite(id) {
  const d = read();
  const i = d.invites.find((x) => x.id === id);
  if (!i) return false;
  i.revoked = true;
  i.closedAt = Date.now();
  write(d);
  return true;
}

function findOpen(token) {
  if (!TOKEN_RE.test(token)) return null;
  const i = read().invites.find((x) => x.token === token);
  return i && isOpen(i) ? i : null;
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

function page(res, status, { token, message = '', name = '', by = '', closed = false, address = '' }) {
  res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
  const body = closed
    ? `<img src="/icon.svg" alt=""><h1>This invite doesn't work anymore</h1><div class="sub">It was used, taken back or has expired. Ask whoever sent it for a new one.</div><a href="/">Sign in</a>`
    : `<img src="/icon.svg" alt=""><h1>Join Tachiyomi Web</h1><div class="sub">${by ? `${esc(by)} invited you. ` : ''}Pick a name and a password for your account.</div>
<input name="name" placeholder="Name" autocomplete="username" autocapitalize="none" autocorrect="off" spellcheck="false" value="${esc(name)}" required maxlength="32">
<input type="password" name="password" placeholder="Password (8 characters or more)" autocomplete="new-password" required minlength="8">
<input type="password" name="password2" placeholder="Password again" autocomplete="new-password" required minlength="8">
<button>Make my account</button><p>${esc(message)}</p><a href="/">I already have an account</a>
<div class="box"><b>On your phone or computer</b>
${address ? `<div>Server address</div><div class="addr"><code id="addr">${esc(address)}</code><button type="button" class="copy" onclick="navigator.clipboard.writeText(document.getElementById('addr').textContent).then(()=>this.textContent='Copied')">Copy</button></div>` : ''}
<div>Use the website in any browser, or get an app and sign in with ${address ? 'this address and ' : ''}the name and password you pick here.</div>
<a class="dl" href="${esc(APP_URL)}" target="_blank" rel="noopener">Download the Android app</a><div class="hint">Install the TachiyomiWeb-v….apk from the latest release.</div>
<a class="dl" href="${esc(DESKTOP_URL)}" target="_blank" rel="noopener">Download for Windows</a><div class="hint">Unzip TachiyomiWeb-Desktop-Windows-v….zip from the latest release and run TachiyomiWeb.exe: it asks for the server address on first start.</div></div>`;
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#1b1b1f"><meta name="robots" content="noindex"><title>Join · Tachiyomi Web</title><style>
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#1b1b1f;color:#e4e1e6;font:16px system-ui,sans-serif}
form{width:min(340px,90vw);display:grid;gap:14px;text-align:center}img{width:88px;height:88px;margin:0 auto 4px}h1{font-size:22px;font-weight:500;margin:0}
.sub{color:#c8c5d0;font-size:14px;margin-bottom:6px}a{color:#adc6ff;font-size:14px}
input{width:100%;padding:14px 16px;border-radius:12px;border:1px solid #47464f;background:#121316;color:inherit;font:inherit}input:focus{outline:2px solid #adc6ff;border-color:transparent}
button{padding:13px;border:0;border-radius:24px;background:#adc6ff;color:#102f60;font:inherit;font-weight:600;cursor:pointer}p{color:#ffb4ab;margin:0;min-height:1.2em}
.box{margin-top:10px;padding:14px 16px;border-radius:16px;background:#26252b;text-align:left;display:grid;gap:8px;font-size:14px;color:#c8c5d0}.box b{color:#e4e1e6;font-size:15px}
.addr{display:flex;gap:8px;align-items:center}.addr code{flex:1;padding:8px 10px;border-radius:8px;background:#121316;color:#e4e1e6;font-size:14px;overflow-wrap:anywhere}
.copy{padding:8px 14px;font-size:13px}.dl{display:block;text-align:center;padding:11px;border-radius:24px;border:1px solid #8f909a;color:#adc6ff;text-decoration:none;font-weight:600}.hint{font-size:12px;color:#918f9a}</style></head>
<body><form method="post" action="/__invite/${esc(token)}">${body}</form></body></html>`);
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

/**
 * /__invite/<token>: answers the request itself. `signIn(user)` signs the device in to the new account (it sets the
 * cookies); `failures` slows down guessing (the same limits as the sign-in page).
 */
export async function handleInvite(req, res, token, { signIn, tooMany, recordFailure, nameOf }) {
  const invite = findOpen(token);
  if (!invite) {
    recordFailure();
    return page(res, 404, { token, closed: true });
  }
  const by = nameOf(invite.createdBy);
  const address = serverAddress(req);
  if (req.method !== 'POST') return page(res, 200, { token, by, address });
  if (tooMany()) return page(res, 429, { token, by, address, message: 'Too many attempts. Try again in a few minutes.' });
  const form = await readForm(req);
  const name = String(form.get('name') ?? '').trim().toLowerCase().slice(0, 64);
  const password = String(form.get('password') ?? '');
  if (password !== String(form.get('password2') ?? '')) return page(res, 400, { token, by, address, name, message: "The passwords aren't the same" });
  // read again: someone else may have used the last place meanwhile
  const d = read();
  const fresh = d.invites.find((x) => x.id === invite.id);
  if (!fresh || !isOpen(fresh)) return page(res, 410, { token, closed: true });
  let user;
  try {
    user = addUser(name, password, false, fresh.group);
  } catch (e) {
    if (e instanceof UserError) return page(res, 400, { token, by, address, name, message: e.message });
    throw e;
  }
  fresh.used.push(user.name);
  if (!isOpen(fresh)) fresh.closedAt = Date.now();
  write(d);
  console.log(`Accounts: "${user.name}" joined with an invite from ${by || 'an admin'}`);
  signIn(user);
  res.writeHead(303, { Location: '/' });
  res.end();
}
