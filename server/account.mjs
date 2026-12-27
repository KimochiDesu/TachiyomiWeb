// Account settings for the signed-in user (Settings → Account), and account management for admins.
//
//   GET    /__account                     { me, users? }   users only for admins
//   POST   /__account/password            { current, password }        change your password
//   POST   /__account/name                { current, name }            change your sign-in name
//   POST   /__account/profile             { displayName }
//   PUT    /__account/avatar              image body (PNG, JPEG or WebP ≤ 512 KB; animated GIF, WebP or PNG ≤ 10 MB)
//   DELETE /__account/avatar
//   GET    /__account/avatar/<id>         anyone signed in
// Admins:
//   POST   /__account/users               { name, password, admin }    add an account
//   POST   /__account/users/<name>        { password?, admin?, name? }  reset password, change admin, rename
//   DELETE /__account/users/<name>
//
// Changing your own password or name signs your other devices out; this device gets a new sign-in.
import { removeBooksOf } from './books.mjs';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clientAddress, issueSession, recordFailure, tooManyFailures } from './access.mjs';
import { listBrowsers, signOutBrowsers } from './browsers.mjs';
import { circlesChanged } from './social.mjs';
import { forgetStore } from './sync.mjs';
import {
  AVATAR_DIR,
  UserError,
  addUser,
  getUser,
  listAppTokens,
  listUsers,
  readUsers,
  removeAppTokens,
  removeUser,
  renameUser,
  sees,
  setAdmin,
  setAvatarVersion,
  setDisplayName,
  setPassword,
  verifyPassword,
} from './users.mjs';

const MAX_AVATAR = 512 * 1024;
/** animated pictures are stored as they are, so they stay animated: they get more room */
const MAX_GIF = 10 * 1024 * 1024;

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

export function readBody(req, max) {
  return new Promise((ok, fail) => {
    const chunks = [];
    let size = 0;
    const onData = (c) => {
      size += c.length;
      if (size > max) {
        // answer, and let the rest of the upload drain instead of cutting the connection
        req.off('data', onData);
        req.resume();
        fail(new UserError(`Too large (at most ${max >= 1024 * 1024 ? `${Math.round(max / 1024 / 1024)} MB` : `${Math.round(max / 1024)} KB`})`));
      } else chunks.push(c);
    };
    req.on('data', onData);
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', fail);
  });
}

async function readJson(req) {
  // only same-site pages can send JSON without a preflight, so this also stops cross-site form posts
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new UserError('Send JSON');
  try {
    return JSON.parse((await readBody(req, 16 * 1024)).toString('utf8') || '{}');
  } catch (e) {
    throw e instanceof UserError ? e : new UserError('Invalid JSON');
  }
}

export function imageType(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'image/png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (buf.length > 13 && /^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return 'image/gif';
  return null;
}

/** GIFs, animated WebPs (from Giphy, Tenor, Discord…) and animated PNGs: kept as they are, so more room */
export function isAnimated(buf, type) {
  if (type === 'image/gif') return true;
  // VP8X header with the animation flag
  if (type === 'image/webp') return buf.toString('latin1', 12, 16) === 'VP8X' && (buf[20] & 0x02) !== 0;
  // APNG: an acTL chunk before the image data
  if (type === 'image/png') {
    for (let i = 8; i + 8 <= buf.length; ) {
      const len = buf.readUInt32BE(i);
      const chunk = buf.toString('latin1', i + 4, i + 8);
      if (chunk === 'acTL') return true;
      if (chunk === 'IDAT') return false;
      i += 12 + len;
    }
  }
  return false;
}

/** Checks the signed-in user's current password, with the same guessing limit as the sign-in page. */
async function confirmPassword(req, current) {
  const addr = clientAddress(req);
  if (tooManyFailures(addr)) throw new UserError('Too many attempts. Try again in a few minutes.');
  const ok = await verifyPassword(req.user.name, current);
  if (!ok) {
    recordFailure(addr);
    throw new UserError('Your current password is wrong');
  }
}

/** What's signed in to an account: the Android app's phones, and browsers (one of them says it's here). */
const devices = (user) => [...listAppTokens(user.name), ...listBrowsers(user.id, readUsers().users[user.name].v ?? 1, user.sid)];

/** Renaming moves the synced library on disk: close it here first. */
function rename(oldName, newName) {
  forgetStore(oldName);
  return renameUser(oldName, newName);
}

export async function handleAccount(req, res) {
  try {
    if (!req.user?.id) return send(res, 404, { error: 'This server has no accounts' });
    const url = new URL(req.url, 'http://localhost');
    const parts = url.pathname.split('/').filter(Boolean).slice(1); // after "__account"
    const me = () => getUser(req.user.name);
    const m = req.method;

    if (!parts.length && m === 'GET')
      return send(res, 200, { me: me(), apps: devices(req.user), users: req.user.admin ? listUsers() : undefined });

    // phones signed in to the Android app (server/syncyomi.mjs), and every browser but this one
    if (parts[0] === 'apps' && parts[1] === 'signout' && m === 'POST') {
      await readJson(req);
      removeAppTokens(req.user.name);
      signOutBrowsers(req.user.id, req.user.sid);
      return send(res, 200, { apps: devices(req.user) });
    }

    if (parts[0] === 'password' && m === 'POST') {
      const body = await readJson(req);
      await confirmPassword(req, body.current);
      const u = setPassword(req.user.name, body.password);
      issueSession(req, res, u);
      return send(res, 200, { me: me() });
    }

    if (parts[0] === 'name' && m === 'POST') {
      const body = await readJson(req);
      await confirmPassword(req, body.current);
      const u = rename(req.user.name, body.name);
      req.user.name = u.name;
      issueSession(req, res, u);
      return send(res, 200, { me: me() });
    }

    if (parts[0] === 'profile' && m === 'POST') {
      const body = await readJson(req);
      setDisplayName(req.user.name, body.displayName);
      return send(res, 200, { me: me() });
    }

    if (parts[0] === 'avatar' && parts.length === 1) {
      const file = join(AVATAR_DIR(), req.user.id);
      if (m === 'PUT') {
        const buf = await readBody(req, MAX_GIF);
        const type = imageType(buf);
        if (!type) throw new UserError('Use a PNG, JPEG, WebP or GIF image');
        if (!isAnimated(buf, type) && buf.length > MAX_AVATAR) throw new UserError('Too large (at most 512 KB)');
        mkdirSync(AVATAR_DIR(), { recursive: true });
        writeFileSync(`${file}.tmp`, buf);
        renameSync(`${file}.tmp`, file);
        setAvatarVersion(req.user.name, Date.now());
        return send(res, 200, { me: me() });
      }
      if (m === 'DELETE') {
        rmSync(file, { force: true });
        setAvatarVersion(req.user.name, 0);
        return send(res, 200, { me: me() });
      }
    }

    if (parts[0] === 'avatar' && parts.length === 2 && m === 'GET') {
      const id = parts[1];
      const file = join(AVATAR_DIR(), id);
      if (!/^u_[A-Za-z0-9_-]{6,32}$/.test(id) || !sees(req.user.id, id) || !existsSync(file)) return send(res, 404, { error: 'No picture' });
      const buf = readFileSync(file);
      res.writeHead(200, { 'Content-Type': imageType(buf) ?? 'application/octet-stream', 'Cache-Control': 'private, max-age=31536000', 'X-Content-Type-Options': 'nosniff' });
      return res.end(buf);
    }

    if (parts[0] === 'users') {
      if (!req.user.admin) return send(res, 403, { error: 'Only an admin can manage accounts' });
      if (parts.length === 1 && m === 'POST') {
        const body = await readJson(req);
        addUser(body.name, body.password, !!body.admin);
        return send(res, 200, { users: listUsers() });
      }
      const target = decodeURIComponent(parts[1] ?? '').toLowerCase();
      if (parts.length === 2 && m === 'POST') {
        const body = await readJson(req);
        const self = target === req.user.name;
        let u = getUser(target);
        if (!u) throw new UserError(`There's no account "${target}"`);
        if (body.admin !== undefined && !!body.admin !== u.admin) {
          u = setAdmin(target, !!body.admin);
          circlesChanged([u.id]); // admins see everyone
        }
        if (body.password) u = setPassword(target, body.password);
        if (body.name && body.name !== target) u = rename(target, body.name);
        if (self && (body.password || (body.name && body.name !== target))) {
          req.user.name = u.name;
          issueSession(req, res, u);
        }
        return send(res, 200, { users: listUsers(), me: me() });
      }
      if (parts.length === 2 && m === 'DELETE') {
        if (target === req.user.name) throw new UserError("You can't remove your own account here");
        const victim = getUser(target);
        removeUser(target);
        forgetStore(target);
        if (victim) rmSync(join(AVATAR_DIR(), victim.id), { force: true });
        removeBooksOf(victim?.id);
        return send(res, 200, { users: listUsers() });
      }
    }
    send(res, 404, { error: 'Not found' });
  } catch (e) {
    if (e instanceof UserError) return send(res, 400, { error: e.message });
    console.error('account:', e);
    send(res, 500, { error: 'Something went wrong' });
  }
}
