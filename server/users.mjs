// User accounts, kept in USERS_FILE (default ./data/users.json):
//   { secret, legacySyncOwner, users: { name: { id, salt, hash, admin, v, created } } }
// Passwords are stored as scrypt hashes. `secret` signs sign-in cookies; `v` is bumped when a
// password or name changes, which signs that user's other devices out. `id` never changes, so a
// device can tell a renamed account from a different one.
//
// Accounts can be managed in the app (Settings → Account) or from a terminal on the server:
//   node server/users.mjs list
//   node server/users.mjs add <name> [--admin]
//   node server/users.mjs passwd <name>
//   node server/users.mjs rename <old> <new>
//   node server/users.mjs admin <name> on|off
//   node server/users.mjs remove <name>
// In Docker: docker exec -it tachiyomi-web node server/users.mjs add <name>
import { AsyncLocalStorage } from 'node:async_hooks';
import { existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { createHash, randomBytes, scrypt as scryptCb, scryptSync, timingSafeEqual } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const USERS_FILE = resolve(process.env.USERS_FILE ?? 'data/users.json');
export const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const SYNC_USERS = () => resolve(process.env.SYNC_DATA ?? 'data/sync', 'users');
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

/** A mistake by whoever asked (bad name, taken name, short password…): safe to show them. */
export class UserError extends Error {}

let cache = null;
let cacheMtime = -1;
let checkedAt = 0;

const newId = () => 'u_' + randomBytes(9).toString('base64url');

/** The accounts file, re-read when it changes (at most once a second). Null when there are no accounts. */
export function readUsers() {
  const t = Date.now();
  if (cache && t - checkedAt < 1000) return cache;
  checkedAt = t;
  let mtime;
  try {
    mtime = statSync(USERS_FILE).mtimeMs;
  } catch (e) {
    if (e.code !== 'ENOENT') throw e; // there, but out of reach: not the same as "no accounts"
    cache = null;
    cacheMtime = -1;
    return null;
  }
  if (mtime !== cacheMtime) {
    try {
      const data = JSON.parse(readFileSync(USERS_FILE, 'utf8'));
      cache = data;
      cacheMtime = mtime;
      // accounts from before ids existed get one
      if (Object.values(data.users ?? {}).some((u) => !u.id)) {
        for (const u of Object.values(data.users)) u.id ??= newId();
        writeUsers(data);
      }
    } catch (e) {
      console.error(`Could not read ${USERS_FILE}: ${e.message}`);
      // never "no accounts": that would let everyone in, and the next change would write over the file
      if (!cache) {
        checkedAt = 0;
        throw new Error(`The accounts file can't be read: ${e.message}`);
      }
    }
  }
  return cache;
}

function writeUsers(data) {
  mkdirSync(dirname(USERS_FILE), { recursive: true });
  const tmp = `${USERS_FILE}.tmp`;
  writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  renameSync(tmp, USERS_FILE);
  cache = data;
  cacheMtime = statSync(USERS_FILE).mtimeMs;
  checkedAt = Date.now();
}

function emptyFile() {
  return { secret: randomBytes(32).toString('hex'), legacySyncOwner: null, users: {} };
}

/** Changes the accounts file: `fn` gets a copy, which is written only if `fn` doesn't throw. */
function update(fn) {
  const current = readUsers();
  const data = current ? structuredClone(current) : emptyFile();
  const out = fn(data);
  writeUsers(data);
  return out;
}

export function hashPassword(password) {
  const salt = randomBytes(16).toString('hex');
  const hash = scryptSync(password, salt, 64, SCRYPT).toString('hex');
  return { salt, hash };
}

const scrypt = (password, salt) =>
  new Promise((ok, fail) => scryptCb(password, salt, 64, SCRYPT, (err, key) => (err ? fail(err) : ok(key))));

const DUMMY = { salt: '00'.repeat(16), hash: '00'.repeat(64) };

const publicUser = (name, u) => ({ name, id: u.id, admin: !!u.admin, v: u.v ?? 1, displayName: u.displayName ?? '', avatar: u.avatar ?? 0 });

/** An account by its name: "constructor" isn't one just because every object has it. */
const own = (all, name) => (all && Object.hasOwn(all, name) ? all[name] : undefined);

/** Checks a name and password; returns { name, id, admin, v } or null. Takes the same time for unknown names. */
export async function verifyPassword(name, password) {
  const data = readUsers();
  const n = String(name ?? '').trim().toLowerCase();
  const u = own(data?.users, n);
  const rec = u ?? DUMMY;
  const key = await scrypt(String(password ?? ''), rec.salt);
  const ok = timingSafeEqual(key, Buffer.from(rec.hash, 'hex'));
  return u && ok ? publicUser(n, u) : null;
}

// "View as" (More → Admin → Accounts): while an admin tries out what someone else may see and do, their own account
// counts as a normal one of that person's group. Only within their own requests (server.mjs), and nothing is saved.
const viewing = new AsyncLocalStorage(); // { id, circle }
export const viewingAs = (user, fn) => (user?.viewAs ? viewing.run({ id: user.id, circle: user.viewAs.circle }, fn) : fn());
const asViewed = (u) => (u && viewing.getStore()?.id === u.id ? { ...u, admin: false, circle: viewing.getStore().circle } : u);

/** { name, id, admin, v } for an account, or null */
export function getUser(name) {
  const u = asViewed(own(readUsers()?.users, name));
  return u ? publicUser(name, u) : null;
}

export function listUsers() {
  return Object.entries(readUsers()?.users ?? {})
    .map(([name, u]) => [name, asViewed(u)])
    .map(([name, u]) => ({ name, id: u.id, admin: !!u.admin, created: u.created ?? 0, displayName: u.displayName ?? '', avatar: u.avatar ?? 0, circle: u.circle ?? MAIN_CIRCLE }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- groups of people ----------
// People see only those in their own group, and the admins; admins see everyone (server/social.mjs). Called "circles"
// here: "groups" are the group chats. Everyone is in the main one until an admin moves them.
export const MAIN_CIRCLE = 'main';
const MAX_CIRCLES = 20;

/** [{ id, name }], the main one first */
export function listCircles() {
  const data = readUsers();
  return [{ id: MAIN_CIRCLE, name: data?.mainCircle ?? 'Group A' }, ...Object.entries(data?.circles ?? {}).map(([id, name]) => ({ id, name }))];
}

/** Whether these two accounts (ids) may know of each other. One that's gone hides nobody. */
export function sees(a, b) {
  if (a === b) return true;
  const all = Object.values(readUsers()?.users ?? {});
  const [x, y] = [a, b].map((id) => asViewed(all.find((u) => u.id === id)));
  return !x || !y || !!x.admin || !!y.admin || (x.circle ?? MAIN_CIRCLE) === (y.circle ?? MAIN_CIRCLE);
}

/**
 * Makes a group (no `id`) or changes one: its name, and who's in it (`people`: ids; whoever is left out goes back to the
 * main one). Admins aren't put in groups. Returns { id, moved: the ids of who changed groups }.
 */
export function saveCircle(id, { name, people }) {
  const n = String(name ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!n || n.length > 40) throw new UserError('Give the group a name of at most 40 characters');
  if (people !== undefined && !Array.isArray(people)) throw new UserError('Choose who is in the group');
  if (listCircles().some((c) => c.id !== id && c.name.toLowerCase() === n.toLowerCase())) throw new UserError(`There's already a group called "${n}"`);
  return update((data) => {
    if (id === MAIN_CIRCLE) {
      data.mainCircle = n;
      return { id, moved: [] };
    }
    data.circles ??= {};
    if (id && !Object.hasOwn(data.circles, id)) throw new UserError("That group isn't there anymore");
    if (!id && Object.keys(data.circles).length >= MAX_CIRCLES) throw new UserError(`At most ${MAX_CIRCLES} groups`);
    const key = id ?? randomBytes(6).toString('hex');
    data.circles[key] = n;
    const moved = [];
    for (const u of people ? Object.values(data.users) : []) {
      if (u.admin || people.includes(u.id) === (u.circle === key)) continue;
      if (u.circle === key) delete u.circle;
      else u.circle = key;
      moved.push(u.id);
    }
    return { id: key, moved };
  });
}

/** Deletes a group; its people go back to the main one. Returns their ids. */
export function removeCircle(id) {
  return update((data) => {
    if (!Object.hasOwn(data.circles ?? {}, id)) throw new UserError("That group isn't there anymore");
    delete data.circles[id];
    const back = Object.values(data.users).filter((u) => u.circle === id);
    for (const u of back) delete u.circle;
    return back.map((u) => u.id);
  });
}

function checkName(name) {
  const n = String(name ?? '').trim().toLowerCase();
  if (!NAME_RE.test(n)) throw new UserError('Names are 1–32 characters: a–z, 0–9, - and _, starting with a letter or digit');
  return n;
}

export function checkPassword(password) {
  const p = String(password ?? '');
  if (p.length < 8) throw new UserError('Use at least 8 characters');
  if (p.length > 200) throw new UserError('Use at most 200 characters');
  return p;
}

const existing = (data, name) => {
  const n = String(name ?? '').toLowerCase();
  if (!own(data.users, n)) throw new UserError(`There's no account "${n}"`);
  return n;
};
const admins = (data) => Object.values(data.users).filter((u) => u.admin).length;

export function addUser(name, password, admin = false, circle = MAIN_CIRCLE) {
  const n = checkName(name);
  const p = checkPassword(password);
  return update((data) => {
    if (data.users[n]) throw new UserError(`"${n}" is already taken`);
    if (circle !== MAIN_CIRCLE && !Object.hasOwn(data.circles ?? {}, circle)) throw new UserError('The group this invite was for is gone. Ask for a new link.');
    const first = Object.keys(data.users).length === 0;
    data.users[n] = { id: newId(), ...hashPassword(p), admin: admin || first, v: 1, created: Date.now(), ...(circle !== MAIN_CIRCLE && { circle }) };
    if (first && !data.legacySyncOwner) data.legacySyncOwner = n;
    return publicUser(n, data.users[n]);
  });
}

/** Sets a new password and signs the account's devices out. Returns the updated user. */
export function setPassword(name, password) {
  const p = checkPassword(password);
  return update((data) => {
    const n = existing(data, name);
    data.users[n] = { ...data.users[n], ...hashPassword(p), v: (data.users[n].v ?? 1) + 1 };
    return publicUser(n, data.users[n]);
  });
}

/** Renames an account and moves its synced library along. Returns the updated user. */
export function renameUser(name, newName) {
  const to = checkName(newName);
  return update((data) => {
    const n = existing(data, name);
    if (to === n) return publicUser(n, data.users[n]);
    if (data.users[to]) throw new UserError(`"${to}" is already taken`);
    const from = resolve(SYNC_USERS(), n);
    const dest = resolve(SYNC_USERS(), to);
    if (existsSync(from)) {
      if (existsSync(dest)) throw new UserError(`Old sync data for "${to}" is still on the server; remove ${dest} first`);
      renameSync(from, dest);
    }
    data.users[to] = { ...data.users[n], v: (data.users[n].v ?? 1) + 1 };
    delete data.users[n];
    if (data.legacySyncOwner === n) data.legacySyncOwner = to;
    return publicUser(to, data.users[to]);
  });
}

export function setAdmin(name, on) {
  return update((data) => {
    const n = existing(data, name);
    if (!on && data.users[n].admin && admins(data) === 1) throw new UserError("There has to be at least one admin");
    data.users[n].admin = !!on;
    return publicUser(n, data.users[n]);
  });
}

/** Display name shown in the app (the sign-in name stays as it is). */
export function setDisplayName(name, displayName) {
  const d = String(displayName ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (d.length > 40) throw new UserError('Use at most 40 characters');
  return update((data) => {
    const n = existing(data, name);
    data.users[n].displayName = d;
    return publicUser(n, data.users[n]);
  });
}

/** Marks the account's profile picture as changed (version = time), or removed (0). */
export function setAvatarVersion(name, version) {
  return update((data) => {
    const n = existing(data, name);
    data.users[n].avatar = version;
    return publicUser(n, data.users[n]);
  });
}

export const AVATAR_DIR = () => resolve(dirname(USERS_FILE), 'avatars');

// ---------- app sign-ins ----------
// The Android app signs in once with name and password and then syncs with a token. Only a hash of
// each token is kept. Tokens stop working when the account's password or name changes (`v`).
const MAX_APPS = 20;
const tokenHash = (token) => createHash('sha256').update(token).digest();

/** Creates a token for one device of an account; returns it (it isn't stored, only its hash). */
export function addAppToken(name, device) {
  const token = 'twa_' + randomBytes(32).toString('base64url');
  update((data) => {
    const u = data.users[existing(data, name)];
    const v = u.v ?? 1;
    u.apps = (u.apps ?? []).filter((a) => a.v === v).slice(-(MAX_APPS - 1));
    u.apps.push({ hash: tokenHash(token).toString('hex'), device: String(device ?? '').slice(0, 60), created: Date.now(), v });
  });
  return token;
}

/** The account a token belongs to ({ name, id, admin, v, ... }), or null. */
export function userForAppToken(token) {
  if (typeof token !== 'string' || !token.startsWith('twa_') || token.length > 100) return null;
  const hash = tokenHash(token);
  for (const [name, u] of Object.entries(readUsers()?.users ?? {})) {
    for (const a of u.apps ?? []) {
      if (a.v === (u.v ?? 1) && timingSafeEqual(Buffer.from(a.hash, 'hex'), hash)) return publicUser(name, u);
    }
  }
  return null;
}

/** Devices signed in to the app: [{ device, created }] */
export function listAppTokens(name) {
  const data = readUsers();
  const u = data?.users?.[String(name).toLowerCase()];
  return (u?.apps ?? []).filter((a) => a.v === (u.v ?? 1)).map((a) => ({ device: a.device, created: a.created }));
}

/** Signs one device out of the app (the token it sends). */
export function removeAppToken(token) {
  if (typeof token !== 'string' || !token.startsWith('twa_') || token.length > 100) return false;
  const hash = tokenHash(token).toString('hex');
  let found = false;
  update((data) => {
    for (const u of Object.values(data.users)) {
      const before = u.apps?.length ?? 0;
      if (before) u.apps = u.apps.filter((a) => a.hash !== hash);
      if ((u.apps?.length ?? 0) !== before) found = true;
    }
  });
  return found;
}

/** Signs every device out of the app. */
export function removeAppTokens(name) {
  return update((data) => {
    delete data.users[existing(data, name)].apps;
  });
}

/** Removes an account. Its synced library stays on disk (returned path), out of the way of a new account with that name. */
export function removeUser(name) {
  return update((data) => {
    const n = existing(data, name);
    if (data.users[n].admin && admins(data) === 1) throw new UserError("You can't remove the last admin");
    delete data.users[n];
    const from = resolve(SYNC_USERS(), n);
    const kept = `${from}.removed-${Date.now()}`;
    if (existsSync(from)) renameSync(from, kept);
    return kept;
  });
}

/**
 * First start with accounts: an existing WEB_PASSWORD becomes an admin account (WEB_ADMIN, default "admin"),
 * which also takes over the library that was synced before accounts existed.
 */
export function migrateFromPassword() {
  const pass = process.env.WEB_PASSWORD ?? '';
  if (!pass || existsSync(USERS_FILE)) return null;
  const name = (process.env.WEB_ADMIN ?? 'admin').toLowerCase();
  if (!NAME_RE.test(name)) throw new Error(`WEB_ADMIN "${name}" is not a valid user name`);
  const data = emptyFile();
  data.users[name] = { id: newId(), ...hashPassword(pass), admin: true, v: 1, created: Date.now() };
  data.legacySyncOwner = name;
  writeUsers(data);
  return name;
}

// ---------- command line ----------

function readPassword(prompt) {
  return new Promise((ok) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      // piped in: first line
      let buf = '';
      stdin.setEncoding('utf8');
      stdin.on('data', (c) => (buf += c));
      // Windows PowerShell puts a byte-order mark in front of piped text
      stdin.on('end', () => ok(buf.replace(/^﻿/, '').split(/\r?\n/)[0]));
      return;
    }
    process.stdout.write(prompt);
    let pw = '';
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    const onData = (ch) => {
      for (const c of ch) {
        if (c === '\r' || c === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          process.stdout.write('\n');
          return ok(pw);
        }
        if (c === '\u0003') process.exit(130);
        if (c === '\u007f' || c === '\b') pw = pw.slice(0, -1);
        else pw += c;
      }
    };
    stdin.on('data', onData);
  });
}

async function askNewPassword() {
  const a = await readPassword('New password: ');
  if (process.stdin.isTTY) {
    const b = await readPassword('Again: ');
    if (a !== b) throw new UserError("The passwords don't match");
  }
  return checkPassword(a);
}

async function cli(args) {
  const [cmd, name, extra] = args;
  switch (cmd) {
    case 'list': {
      const users = listUsers();
      if (!users.length) console.log('No accounts yet. Add one: node server/users.mjs add <name> --admin');
      for (const u of users) console.log(`${u.name}${u.admin ? '  (admin)' : ''}`);
      return;
    }
    case 'add': {
      checkName(name);
      const u = addUser(name, await askNewPassword(), args.includes('--admin'));
      return console.log(`Added ${u.name}${u.admin ? ' (admin)' : ''}`);
    }
    case 'passwd': {
      if (!getUser(String(name ?? '').toLowerCase())) throw new UserError(`There's no account "${name}"`);
      const u = setPassword(name, await askNewPassword());
      return console.log(`Changed the password of ${u.name}; their devices are signed out`);
    }
    case 'rename': {
      const u = renameUser(name, extra);
      return console.log(`Renamed ${String(name).toLowerCase()} to ${u.name} (sign in again with the new name)`);
    }
    case 'admin': {
      if (extra !== 'on' && extra !== 'off') throw new UserError('Use: admin <name> on|off');
      const u = setAdmin(name, extra === 'on');
      return console.log(`${u.name} is ${u.admin ? 'now' : 'no longer'} an admin`);
    }
    case 'remove': {
      const dir = removeUser(name);
      return console.log(`Removed ${String(name).toLowerCase()}. Their synced library stays in ${dir} until you delete it.`);
    }
    default:
      console.log('Usage: node server/users.mjs list | add <name> [--admin] | passwd <name> | rename <old> <new> | admin <name> on|off | remove <name>');
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  cli(process.argv.slice(2)).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
