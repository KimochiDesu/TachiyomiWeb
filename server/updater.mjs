// Library updates on the server: every account's library is checked for new chapters on a schedule, with no tab open,
// and devices are told by a notification (web push). New chapters go into the account's synced library, so the website
// and the Android app both get them at their next sync.
//
// Only series read (or added) in the last few months are checked (3 by default, as the website's own updates), and
// a series in several accounts' libraries is fetched once for all of them: light on the sources and the runner.
//
// Per account, in SYNC_DATA/users/<name>/updates.json: { enabled, hours, months, skipCompleted, social, lastRun, lastResult,
// push: [subscriptions] }. The same subscriptions also get Social's notifications (server/social.mjs) unless social is false.
// The server's VAPID keys (for web push) are made once in SYNC_DATA/vapid.json.
//
//   GET  /__account/updates            { enabled, hours, months, skipCompleted, social, lastRun, lastResult, running, pushKey, pushCount,
//                                      news: [{ at, title, body, url, tag }] }  news: for the app, which has no web push
//   POST /__account/updates            { enabled?, hours?, months?, skipCompleted?, social?, quiet? }   change them
//                                      quiet: { from: '22:00', to: '07:00', zone } or null: nothing is sent in those hours;
//                                      one summary goes out when they end (kept meanwhile as held)
//   POST /__account/updates/run        check now
//   POST /__account/push               { subscription }   this browser wants notifications
//   POST /__account/push/remove        { endpoint }
//   POST /__account/push/test          send a test notification to this account's devices
//
// SERVER_UPDATES=0 turns the scheduled updates off for the whole server.
import { createCipheriv, createECDH, createPrivateKey, generateKeyPairSync, hkdfSync, randomBytes, sign } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { runnerCall } from './runner.mjs';
import { commitChanges, key, storeFor } from './sync.mjs';
import { getUser, NAME_RE } from './users.mjs';
import { hiddenFrom } from './hidden.mjs';
import { nsfwTest } from './nsfw.mjs';

const ROOT = resolve(process.env.SYNC_DATA ?? 'data/sync');
const DEFAULTS = { enabled: true, hours: 12, months: 3, skipCompleted: true, social: true };
const HOURS = [6, 12, 24, 48, 168];
const MONTHS = [0, 1, 3, 6, 12];
const PER_SOURCE = 2; // requests at a time to one source
const AT_ONCE = 4; // and in all
const COMPLETED = 2;
const LOCAL_SOURCE = '0';

// ---------- per-account settings ----------
const fileOf = (name) => join(ROOT, 'users', name, 'updates.json');

export function readPrefs(name) {
  try {
    return { ...DEFAULTS, push: [], ...JSON.parse(readFileSync(fileOf(name), 'utf8')) };
  } catch {
    return { ...DEFAULTS, push: [] };
  }
}

function writePrefs(name, prefs) {
  mkdirSync(join(ROOT, 'users', name), { recursive: true });
  const tmp = `${fileOf(name)}.tmp`;
  writeFileSync(tmp, JSON.stringify(prefs, null, 1));
  renameSync(tmp, fileOf(name));
}

export function updatePrefs(name, patch) {
  const p = { ...readPrefs(name), ...patch };
  writePrefs(name, p);
  return p;
}

/** Accounts that have a synced library. */
function accounts() {
  try {
    return readdirSync(join(ROOT, 'users')).filter((n) => NAME_RE.test(n) && existsSync(join(ROOT, 'users', n, 'journal.jsonl')));
  } catch {
    return [];
  }
}

// ---------- chapters, as the website's syncChapters (src/lib/library.ts) ----------
/** The chapter number from its name; the same as src/lib/chapterNumber.ts. */
function recognizeChapterNumber(name, mangaTitle) {
  let s = ` ${String(name).toLowerCase()} `.replace(/,/g, ' ');
  if (mangaTitle) s = s.split(String(mangaTitle).toLowerCase()).join(' ');
  const tagged = s.match(/(?:\bch(?:apter|ap)?|\bep(?:isode)?|\bepi)\.?\s*(\d+(?:\.\d+)?)/);
  if (tagged) return parseFloat(tagged[1]);
  s = s.replace(/\b(?:vol(?:ume)?|v|season|s)\.?\s*\d+(?:\.\d+)?/g, ' ');
  const any = s.match(/(\d+(?:\.\d+)?)/);
  return any ? parseFloat(any[1]) : -1;
}

/** The changes that bring an account's chapters of one series up to the source's list; and the new ones. */
function chapterChanges(manga, existing, list, now) {
  const byUrl = new Map(existing.map((c) => [c.url, c]));
  const seen = new Set();
  const changes = [];
  const added = [];
  list.forEach((sc, i) => {
    if (!sc?.url || seen.has(sc.url)) return;
    seen.add(sc.url);
    const old = byUrl.get(sc.url);
    const number = sc.chapterNumber >= 0 ? sc.chapterNumber : recognizeChapterNumber(sc.name ?? '', manga.title);
    const fields = {
      name: sc.name ?? sc.url,
      scanlator: sc.scanlator ?? undefined,
      chapterNumber: number,
      dateUpload: sc.dateUpload || old?.dateUpload || now,
      sourceOrder: i,
    };
    if (!old) {
      let read = false;
      // a re-uploaded chapter with the same number keeps its read state (Tachiyomi behaviour)
      if (number >= 0 && existing.some((c) => c.chapterNumber === number && c.read && !seen.has(c.url))) read = true;
      const id = `${manga.id}||${sc.url}`;
      changes.push({
        t: 'chapters',
        id,
        op: 'put',
        ts: now,
        full: true,
        fields: { id, mangaId: manga.id, url: sc.url, ...fields, dateFetch: now + (list.length - i), read, bookmark: false, lastPageRead: 0 },
      });
      added.push(fields.name);
    } else if (
      old.name !== fields.name ||
      (old.scanlator ?? undefined) !== fields.scanlator ||
      old.sourceOrder !== fields.sourceOrder ||
      old.chapterNumber !== fields.chapterNumber ||
      old.dateUpload !== fields.dateUpload
    ) {
      changes.push({ t: 'chapters', id: old.id, op: 'put', ts: now, fields });
    }
  });
  for (const c of existing) if (!seen.has(c.url)) changes.push({ t: 'chapters', id: c.id, op: 'del', ts: now });
  return { changes, added };
}

/** An account's library entries due for a check under its settings. */
function dueSeries(store, prefs, now, nsfw) {
  const manga = [];
  const chapters = new Map();
  const lastRead = new Map();
  for (const r of store.records.values()) {
    if (!r.d) continue;
    if (r.t === 'manga' && r.d.favorite === 1 && r.d.sourceId !== LOCAL_SOURCE) manga.push(r.d);
    else if (r.t === 'chapters') {
      const list = chapters.get(r.d.mangaId);
      list ? list.push(r.d) : chapters.set(r.d.mangaId, [r.d]);
    } else if (r.t === 'history') lastRead.set(r.d.mangaId, Math.max(lastRead.get(r.d.mangaId) ?? 0, r.d.lastRead ?? 0));
  }
  const since = prefs.months > 0 ? now - prefs.months * 30 * 864e5 : 0;
  // entries merged into another are updated with it
  const merged = new Set(manga.flatMap((m) => m.merged ?? []));
  const byId = new Map();
  for (const r of store.records.values()) if (r.t === 'manga' && r.d) byId.set(r.id, r.d);
  const out = [];
  for (const m of manga) {
    if (merged.has(m.id)) continue;
    if (prefs.skipCompleted && (m.custom?.status ?? m.status) === COMPLETED) continue;
    const ids = [m.id, ...(m.merged ?? [])];
    const read = Math.max(0, ...ids.map((id) => lastRead.get(id) ?? 0));
    if (since && read < since && (m.dateAdded ?? 0) < since) continue;
    for (const id of ids) {
      const e = id === m.id ? m : byId.get(id);
      if (e && e.sourceId !== LOCAL_SOURCE) out.push({ manga: e, chapters: chapters.get(e.id) ?? [], title: m.custom?.title || m.title, quiet: nsfw(m) || nsfw(e) });
    }
  }
  return out;
}

/**
 * Saves a source's chapter list into an account's library ({ name, manga, chapters } from dueSeries); returns the new
 * ones. A run takes minutes: what was read, found or removed meanwhile counts, not what dueSeries saw at its start.
 */
export function saveChapters(h, list, at) {
  const store = storeFor(h.name);
  const now = (t, id) => store.records.get(key(t, id))?.d;
  const manga = now('manga', h.manga.id);
  if (!manga || (h.manga.favorite === 1 && manga.favorite !== 1)) return [];
  const ids = new Set([...h.chapters.map((c) => c.id), ...list.map((c) => `${manga.id}||${c.url}`)]);
  const { changes, added } = chapterChanges(manga, [...ids].map((id) => now('chapters', id)).filter(Boolean), list, at);
  const patch = { lastFetched: at };
  if (added.length && manga.initialized) patch.lastUpdate = at;
  changes.push({ t: 'manga', id: manga.id, op: 'put', ts: at, fields: patch });
  commitChanges(store, changes, 'server-update');
  return added;
}

// ---------- the run ----------
let running = null;

/** Checks the due accounts (or the ones named): each series once, however many accounts have it. */
export function runUpdates(only) {
  if (running) return running;
  running = doRun(only).finally(() => (running = null));
  return running;
}

async function doRun(only) {
  const now = Date.now();
  const due = (only ?? accounts()).filter((name) => {
    const p = readPrefs(name);
    return only || (p.enabled && now - (p.lastRun ?? 0) >= p.hours * 3600e3 - 60e3);
  });
  if (!due.length) return;
  // series key -> who has it
  const wanted = new Map();
  for (const name of due) {
    const store = storeFor(name);
    const hidden = hiddenFrom(getUser(name)).sources;
    for (const s of dueSeries(store, readPrefs(name), now, nsfwTest(name))) {
      if (hidden.has(String(s.manga.sourceId))) continue;
      const k = `${s.manga.sourceId}\u0000${s.manga.url}`;
      const w = wanted.get(k) ?? { sourceId: s.manga.sourceId, url: s.manga.url, holders: [] };
      w.holders.push({ name, ...s });
      wanted.set(k, w);
    }
  }
  const results = Object.fromEntries(due.map((n) => [n, { checked: 0, newChapters: 0, failed: 0, series: [] }]));
  const bySource = new Map();
  for (const w of wanted.values()) bySource.set(w.sourceId, [...(bySource.get(w.sourceId) ?? []), w]);

  let active = 0;
  const waiting = [];
  const slot = () => (active < AT_ONCE ? (active++, Promise.resolve()) : new Promise((r) => waiting.push(r)));
  const release = () => (waiting.length ? waiting.shift()() : active--);

  const fetchOne = async (w) => {
    await slot();
    try {
      const r = await runnerCall(`/sources/${w.sourceId}/manga`, { manga: { url: w.url, title: '' }, details: false, chapters: true });
      const list = (r?.chapters ?? []).map((c) => ({ url: c.url, name: c.name, scanlator: c.scanlator ?? undefined, chapterNumber: c.chapterNumber ?? -1, dateUpload: c.dateUpload ?? 0 }));
      const at = Date.now();
      for (const h of w.holders) {
        const res = results[h.name];
        res.checked++;
        if (!list.length) continue; // an empty list is more likely a broken source than a series without chapters
        const added = saveChapters(h, list, at);
        // new chapters of what the NSFW filter hides aren't told about
        if (added.length && h.manga.initialized && h.chapters.length && !h.quiet) {
          res.newChapters += added.length;
          res.series.push({ title: h.title, count: added.length });
        }
      }
    } catch {
      for (const h of w.holders) {
        results[h.name].checked++;
        results[h.name].failed++;
      }
    } finally {
      release();
    }
  };
  await Promise.all(
    [...bySource.values()].map(async (list) => {
      const queue = [...list];
      await Promise.all(Array.from({ length: Math.min(PER_SOURCE, queue.length) }, async () => {
        for (let w = queue.shift(); w; w = queue.shift()) await fetchOne(w);
      }));
    }),
  );

  for (const name of due) {
    const r = results[name];
    const prefs = updatePrefs(name, { lastRun: now, lastResult: { at: Date.now(), checked: r.checked, newChapters: r.newChapters, failed: r.failed, series: [...r.series].sort((a, b) => b.count - a.count).slice(0, 10) } });
    if (r.newChapters) await notify(name, prefs, r).catch((e) => console.warn('push:', e.message));
  }
  const total = Object.values(results);
  console.log(
    `Library update: ${due.length} account${due.length === 1 ? '' : 's'}, ${wanted.size} series checked, ` +
      `${total.reduce((a, r) => a + r.newChapters, 0)} new chapters, ${total.reduce((a, r) => a + r.failed, 0)} failed`,
  );
}

// Everything sent to an account also goes to its open pages (Social's live connection, see server/social.mjs): the
// Windows app shows them itself, as web push doesn't reach an app's web view.
const live = new Set();
/** Called with every notification for an account, whether or not one of its devices signed up for web push. */
export const onNotification = (fn) => live.add(fn);
const tellLive = (name, message) => {
  for (const fn of live) {
    try {
      fn(name, message);
    } catch {}
  }
};

async function notify(name, prefs, r) {
  const top = [...r.series].sort((a, b) => b.count - a.count);
  const body = top
    .slice(0, 4)
    .map((s) => `${s.title}${s.count > 1 ? ` (${s.count})` : ''}`)
    .join(', ') + (top.length > 4 ? ` and ${top.length - 4} more` : '');
  await tell(name, prefs, { title: `${r.newChapters} new chapter${r.newChapters === 1 ? '' : 's'}`, body, url: '/updates', tag: 'library-update' });
}

// ---------- web push (RFC 8291 encryption, RFC 8292 VAPID), with node's crypto ----------
const b64u = (buf) => Buffer.from(buf).toString('base64url');

let vapid;
function vapidKeys() {
  if (vapid) return vapid;
  const file = join(ROOT, 'vapid.json');
  let jwk;
  try {
    jwk = JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    jwk = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' });
    mkdirSync(ROOT, { recursive: true });
    writeFileSync(file, JSON.stringify(jwk), { mode: 0o600 });
  }
  const publicRaw = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x, 'base64url'), Buffer.from(jwk.y, 'base64url')]);
  vapid = { key: createPrivateKey({ key: jwk, format: 'jwk' }), publicKey: b64u(publicRaw) };
  return vapid;
}

function vapidHeader(endpoint) {
  const { key, publicKey } = vapidKeys();
  const head = b64u(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
  const claims = b64u(
    JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: process.env.PUSH_CONTACT || 'https://github.com/KimochiDesu/TachiyomiWeb' }),
  );
  const sig = sign('sha256', Buffer.from(`${head}.${claims}`), { key, dsaEncoding: 'ieee-p1363' });
  return `vapid t=${head}.${claims}.${b64u(sig)}, k=${publicKey}`;
}

function encrypt(sub, payload) {
  const uaPublic = Buffer.from(sub.keys.p256dh, 'base64url');
  const auth = Buffer.from(sub.keys.auth, 'base64url');
  const ecdh = createECDH('prime256v1');
  const asPublic = ecdh.generateKeys();
  const shared = ecdh.computeSecret(uaPublic);
  const ikm = Buffer.from(hkdfSync('sha256', shared, auth, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32));
  const salt = randomBytes(16);
  const cek = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));
  const cipher = createCipheriv('aes-128-gcm', cek, nonce);
  const body = Buffer.concat([cipher.update(Buffer.concat([Buffer.from(payload), Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
  const head = Buffer.alloc(21);
  salt.copy(head, 0);
  head.writeUInt32BE(4096, 16);
  head[20] = asPublic.length;
  return Buffer.concat([head, asPublic, body]);
}

async function pushOne(sub, message) {
  const r = await fetch(sub.endpoint, {
    method: 'POST',
    headers: { Authorization: vapidHeader(sub.endpoint), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: '86400', Urgency: 'normal' },
    body: encrypt(sub, JSON.stringify(message)),
    signal: AbortSignal.timeout(15_000),
  });
  return r.status;
}

/** Sends to every device of an account; forgets the ones the push service says are gone. Returns how many got it. */
async function pushAll(name, prefs, message) {
  let sent = 0;
  const gone = [];
  for (const sub of prefs.push ?? []) {
    try {
      const status = await pushOne(sub, message);
      if (status === 404 || status === 410) gone.push(sub.endpoint);
      else if (status < 300) sent++;
    } catch {}
  }
  if (gone.length) updatePrefs(name, { push: readPrefs(name).push.filter((s) => !gone.includes(s.endpoint)) });
  return sent;
}

// ---------- quiet hours ----------
const MAX_HELD = 50;
const minutes = (t) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
/** Whether it's between the two times where this person lives. */
export function isQuiet(q, now = new Date()) {
  if (!q) return false;
  const at = minutes(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: q.zone }).format(now));
  const from = minutes(q.from);
  const to = minutes(q.to);
  return from <= to ? at >= from && at < to : at >= from || at < to;
}
function cleanQuiet(q) {
  const time = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  if (!time(q?.from) || !time(q?.to) || q.from === q.to) throw new Error('Choose when it starts and when it ends');
  try {
    new Intl.DateTimeFormat('en', { timeZone: q.zone });
  } catch {
    throw new Error('Unknown time zone');
  }
  return { from: q.from, to: q.to, zone: q.zone };
}
/** One notification for all that came in during quiet hours. */
export function summaryOf(held) {
  if (held.length === 1) return held[0];
  const titles = held.map((m) => m.title);
  const same = held.every((m) => m.url === held[0].url);
  return { title: `${held.length} notifications while it was quiet`, body: titles.slice(-4).reverse().join(' · ') + (titles.length > 4 ? ` · and ${titles.length - 4} more` : ''), url: same ? held[0].url : '/', tag: 'quiet' };
}
/** Sends it now, or keeps it for when their quiet hours end. */
async function tell(name, prefs, message) {
  if (isQuiet(prefs.quiet)) {
    // a newer one about the same thing replaces it, as it would on the screen
    const { title, body, url, tag } = message;
    updatePrefs(name, { held: [...(readPrefs(name).held ?? []).filter((m) => !tag || m.tag !== tag), { title, body, url, tag }].slice(-MAX_HELD) });
    return 0;
  }
  tellLive(name, message);
  return prefs.push?.length ? pushAll(name, prefs, message) : 0;
}
export async function releaseHeld() {
  for (const name of existsSync(join(ROOT, 'users')) ? readdirSync(join(ROOT, 'users')) : []) {
    const prefs = readPrefs(name);
    if (!prefs.held?.length || isQuiet(prefs.quiet)) continue;
    updatePrefs(name, { held: [] });
    await tell(name, prefs, summaryOf(prefs.held)).catch((e) => console.warn('push:', e.message));
  }
}

/** What the Android app hears about in its own check (TwSocialNotifier): it has no web push. Social has its own way. */
const FOR_APP = ['airing', 'sequels', 'authors'];
const MAX_NEWS = 20;
/** A notification to every device of an account that signed up for them (Social's, in server/social.mjs). */
export async function pushToAccount(name, message, pref = 'social') {
  let prefs = readPrefs(name);
  if (prefs[pref] === false) return 0;
  if (FOR_APP.includes(pref)) {
    const { title, body, url, tag } = message;
    prefs = updatePrefs(name, { news: [...(prefs.news ?? []).filter((n) => n.tag !== tag), { at: Date.now(), title, body, url, tag }].slice(-MAX_NEWS) });
  }
  return tell(name, prefs, message);
}

// ---------- HTTP ----------
function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

async function readJson(req) {
  let size = 0;
  const parts = [];
  for await (const c of req) {
    size += c.length;
    if (size > 64 * 1024) throw new Error('Too large');
    parts.push(c);
  }
  return JSON.parse(Buffer.concat(parts).toString() || '{}');
}

const validSub = (s) =>
  s && typeof s.endpoint === 'string' && /^https:\/\//.test(s.endpoint) && s.endpoint.length < 1000 && typeof s.keys?.p256dh === 'string' && typeof s.keys?.auth === 'string';

function status(name) {
  const p = readPrefs(name);
  return {
    enabled: p.enabled && process.env.SERVER_UPDATES !== '0',
    hours: p.hours,
    months: p.months,
    skipCompleted: p.skipCompleted,
    social: p.social !== false,
    quiet: p.quiet ?? null,
    news: isQuiet(p.quiet) ? [] : (p.news ?? []),
    lastRun: p.lastRun ?? 0,
    lastResult: p.lastResult ?? null,
    running: !!running,
    pushKey: vapidKeys().publicKey,
    pushCount: p.push.length,
  };
}

/** An account's library updates as the admin page shows them. */
export function updateStatus(name) {
  const p = readPrefs(name);
  return { enabled: p.enabled && process.env.SERVER_UPDATES !== '0', lastRun: p.lastRun ?? 0, lastResult: p.lastResult ? { ...p.lastResult, series: undefined } : null, devices: p.push.length };
}

/** /__account/updates and /__account/push; true when it handled the request. */
export async function handleUpdates(req, res, path) {
  if (!/^\/__account\/(updates|push)(\/|$)/.test(path)) return false;
  const name = req.user?.name ?? 'local';
  try {
    if (path === '/__account/updates' && req.method === 'GET') return send(res, 200, status(name)), true;
    if (req.method !== 'POST') return send(res, 405, { error: 'Method not allowed' }), true;
    const body = await readJson(req);
    if (path === '/__account/updates') {
      const patch = {};
      if (typeof body.enabled === 'boolean') patch.enabled = body.enabled;
      if (HOURS.includes(body.hours)) patch.hours = body.hours;
      if (MONTHS.includes(body.months)) patch.months = body.months;
      if (typeof body.skipCompleted === 'boolean') patch.skipCompleted = body.skipCompleted;
      if (typeof body.social === 'boolean') patch.social = body.social;
      if (body.quiet !== undefined) patch.quiet = body.quiet && cleanQuiet(body.quiet);
      updatePrefs(name, patch);
      return send(res, 200, status(name)), true;
    }
    if (path === '/__account/updates/run') {
      void runUpdates([name]).catch((e) => console.error('Library update failed:', e));
      return send(res, 202, status(name)), true;
    }
    if (path === '/__account/push') {
      if (!validSub(body.subscription)) return send(res, 400, { error: 'Not a push subscription' }), true;
      const { endpoint, keys } = body.subscription;
      const p = readPrefs(name);
      updatePrefs(name, { push: [...p.push.filter((s) => s.endpoint !== endpoint), { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } }].slice(-20) });
      return send(res, 200, status(name)), true;
    }
    if (path === '/__account/push/remove') {
      updatePrefs(name, { push: readPrefs(name).push.filter((s) => s.endpoint !== body.endpoint) });
      return send(res, 200, status(name)), true;
    }
    if (path === '/__account/push/test') {
      const sent = await pushAll(name, readPrefs(name), { title: 'Tachiyomi Web', body: 'Notifications work: new chapters, recommendations and messages will show up like this.', url: '/updates', tag: 'test' });
      return send(res, 200, { sent }), true;
    }
    return send(res, 404, { error: 'Not found' }), true;
  } catch (e) {
    send(res, 400, { error: e.message });
    return true;
  }
}

/** Starts the schedule: a look every 10 minutes for accounts that are due. */
export function startUpdater() {
  setInterval(() => void releaseHeld(), 60e3).unref();
  if (process.env.SERVER_UPDATES === '0') return;
  vapidKeys();
  const tick = () => runUpdates().catch((e) => console.error('Library update failed:', e));
  setTimeout(tick, 2 * 60e3);
  setInterval(tick, 10 * 60e3).unref();
}
