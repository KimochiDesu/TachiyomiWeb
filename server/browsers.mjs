// The browsers signed in to each account, for Settings → Account → Devices. A browser's sign-in is a signed cookie
// (access.mjs) that nobody has to remember; this file only notes which ones are in use, and which were signed out.
// Kept in browsers.json next to users.json: { userId: { sign-in id: { device, created, seen, v, out? } } }
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { USERS_FILE } from './users.mjs';

const FILE = join(dirname(USERS_FILE), 'browsers.json');
/** when a browser was last here is written down at most this often */
const SEEN_EVERY = 3600e3;
/** as long as a sign-in lasts (access.mjs): after that its cookie is no good anyway */
const KEEP = 366 * 864e5;
const MAX = 100;

let data = {};
try {
  data = JSON.parse(readFileSync(FILE, 'utf8'));
} catch {}

function save() {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    writeFileSync(`${FILE}.tmp`, JSON.stringify(data));
    renameSync(`${FILE}.tmp`, FILE);
  } catch (e) {
    console.error(`Could not save ${FILE}: ${e.message}`);
  }
}

/** "Chrome on Windows", from what the browser says it is. */
export function browserName(ua = '') {
  const browser = [[/Edg(e|A|iOS)?\//, 'Edge'], [/OPR\/|Opera/, 'Opera'], [/SamsungBrowser/, 'Samsung Internet'], [/HuaweiBrowser/, 'Huawei Browser'], [/Firefox|FxiOS/, 'Firefox'], [/Chrome|CriOS/, 'Chrome'], [/Safari/, 'Safari']].find(([r]) => r.test(ua))?.[1] ?? 'A browser';
  const on = [[/Android/, 'Android'], [/iPhone/, 'iPhone'], [/iPad/, 'iPad'], [/Windows/, 'Windows'], [/CrOS/, 'a Chromebook'], [/Mac OS X/, 'Mac'], [/Linux/, 'Linux']].find(([r]) => r.test(ua))?.[1];
  return on ? `${browser} on ${on}` : browser;
}

export const isSignedOut = (userId, sid) => !!(Object.hasOwn(data, userId) && data[userId][sid]?.out);

/** Notes that this browser is here; [user]: { id, v } */
export function browserSeen(user, sid, ua) {
  const now = Date.now();
  const mine = (data[user.id] ??= {});
  const b = mine[sid];
  if (b && now - b.seen < SEEN_EVERY) return;
  mine[sid] = { device: browserName(ua), created: b?.created ?? now, seen: now, v: user.v };
  const old = Object.entries(mine).filter(([, x]) => now - x.seen > KEEP || (x.v !== user.v && !x.out));
  // signed-out ones stay as long as their cookie would work
  const extra = Object.entries(mine).filter(([, x]) => !x.out).sort((a, c) => c[1].seen - a[1].seen).slice(MAX);
  for (const [id] of [...old, ...extra]) delete mine[id];
  save();
}

/** The account's browsers, the latest here first; [here]: the sign-in id of the one asking. */
export const listBrowsers = (userId, v, here) =>
  Object.entries(data[userId] ?? {})
    .filter(([, b]) => !b.out && b.v === v)
    .sort((a, b) => b[1].seen - a[1].seen)
    .map(([sid, b]) => ({ device: b.device, created: b.created, seen: b.seen, browser: true, here: sid === here }));

export function signOutBrowser(userId, sid) {
  const b = data[userId]?.[sid];
  if (!b) return;
  // kept until its cookie would have run out
  Object.assign(b, { out: true, seen: Date.now() });
  save();
}

/** Signs every browser out but the one asking. */
export function signOutBrowsers(userId, except) {
  for (const sid of Object.keys(data[userId] ?? {})) if (sid !== except) Object.assign(data[userId][sid], { out: true, seen: Date.now() });
  save();
}
