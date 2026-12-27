// Library sync: one copy of each synced record per user, merged field by field (newest change wins).
//
// Storage: SYNC_DATA/users/<name>/journal.jsonl, one line per record version; the last line for a
// record wins. The journal is rewritten (compacted) at start and when it grows well past the number of
// records. On disk a record's field times are stored as one shared time (f) plus the fields that differ.
// Each user's store has its own id, so a device that signs in to another account starts over.
//
// POST /sync  { server, since, changes: [{ t, id, op: 'put'|'del', ts, fields, full }], tables?, limit? }
//   -> { server, user, now, cursor, more, records: [{ t, id, d }] }   (d = null for deleted records)
// GET /sync/events  server-sent events: { cursor, origin } whenever the account's library changes (from the
//   app or another tab; origin is the X-Sync-Client header of the tab that changed it), so open tabs pull at once
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { NAME_RE, readUsers } from './users.mjs';

const ROOT = resolve(process.env.SYNC_DATA ?? 'data/sync');
const TABLES = new Set(['manga', 'chapters', 'history', 'categories', 'savedSearches', 'feed', 'anime', 'episodes', 'animeHistory', 'animeCategories', 'pageMarks']);
const MAX_BODY = 32 * 1024 * 1024;
const MAX_CHANGES = 5000;
const DEFAULT_LIMIT = 2000;

export const key = (t, id) => `${t}\u0000${typeof id}\u0000${id}`;

/** A record as a journal line: the most common field time once (f), and only the field times that differ. */
function serialize(r) {
  const times = Object.entries(r.ft ?? {});
  if (times.length < 2) return JSON.stringify(r);
  const count = new Map();
  for (const [, t] of times) count.set(t, (count.get(t) ?? 0) + 1);
  let f = times[0][1];
  for (const [t, n] of count) if (n > count.get(f)) f = t;
  const ft = {};
  // fields without a value keep their time explicitly (it can't be told from d)
  for (const [k, t] of times) if (t !== f || !r.d || !(k in r.d)) ft[k] = t;
  return JSON.stringify({ ...r, ft, f });
}

/** The other way: every field with a value gets the shared time unless it has its own. */
function deserialize(line) {
  const r = JSON.parse(line);
  if (r.f !== undefined) {
    for (const k of Object.keys(r.d ?? {})) if (!(k in r.ft)) r.ft[k] = r.f;
    delete r.f;
  }
  return r;
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.journal = join(dir, 'journal.jsonl');
    /** key -> { t, id, d, ft, dt, s }  (data, field times, delete time, sequence) */
    this.records = new Map();
    this.seq = 0;
    this.lines = 0;
    mkdirSync(dir, { recursive: true });
    const idFile = join(dir, 'server-id');
    if (!existsSync(idFile)) writeFileSync(idFile, randomBytes(8).toString('hex'));
    this.id = readFileSync(idFile, 'utf8').trim();
    if (!existsSync(this.journal)) return;
    const text = readFileSync(this.journal, 'utf8');
    // cut off by a crash: written again below, or the next change would be glued to its last line and lost
    const torn = text !== '' && !text.endsWith('\n');
    for (const line of text.split('\n')) {
      if (!line) continue;
      try {
        const r = deserialize(line);
        this.records.set(key(r.t, r.id), r);
        if (r.s > this.seq) this.seq = r.s;
        this.lines++;
      } catch {
        // a torn last line after a crash: ignore it
      }
    }
    // superseded lines, or lines in the older (longer) format: rewrite it now
    if (torn || this.lines > this.records.size * 1.2 + 1000 || !this.compact) this.rewrite();
  }

  /** Whether the journal is in the compact format (checked on the first line). */
  get compact() {
    let fd;
    try {
      fd = openSync(this.journal, 'r');
      const buf = Buffer.alloc(8192);
      const first = buf.subarray(0, readSync(fd, buf, 0, buf.length, 0)).toString('utf8').split('\n')[0];
      return !first || !first.includes('"ft":{"') || first.includes('"f":');
    } catch {
      return true;
    } finally {
      if (fd !== undefined) closeSync(fd);
    }
  }

  /** Writes the journal again with one line per record. */
  rewrite() {
    const tmp = `${this.journal}.tmp`;
    const records = [...this.records.values()].sort((a, b) => a.s - b.s);
    writeFileSync(tmp, records.map(serialize).join('\n') + (records.length ? '\n' : ''));
    renameSync(tmp, this.journal);
    this.lines = this.records.size;
  }

  save(changed) {
    if (!changed.length) return;
    appendFileSync(this.journal, changed.map(serialize).join('\n') + '\n');
    this.lines += changed.length;
    if (this.lines >= this.records.size * 1.5 + 1000) this.rewrite();
  }

  /** Merges one change; returns the record if it changed. Records whose field times moved without a value change go to `touched`. */
  apply(c, touched) {
    if (!c || !TABLES.has(c.t) || !validId(c.id) || !Number.isFinite(c.ts)) return null;
    const k = key(c.t, c.id);
    const rec = this.records.get(k);
    if (c.op === 'del') {
      if (!rec || !rec.d) return null;
      const newest = Math.max(0, ...Object.values(rec.ft));
      if (c.ts < newest) return null; // edited elsewhere after this delete
      const next = { t: c.t, id: c.id, d: null, ft: {}, dt: c.ts, s: ++this.seq };
      this.records.set(k, next);
      return next;
    }
    if (c.op !== 'put' || !c.fields || typeof c.fields !== 'object') return null;
    let next;
    if (!rec || !rec.d) {
      // only a whole record can create (or bring back) a record
      if (!c.full || (rec && c.ts <= rec.dt)) return null;
      next = { t: c.t, id: c.id, d: {}, ft: {}, dt: 0, s: 0 };
    } else next = { ...rec, d: { ...rec.d }, ft: { ...rec.ft } };
    let changed = !rec || !rec.d;
    for (const [f, v] of Object.entries(c.fields)) {
      if (f === '__proto__' || f === 'constructor' || f === 'prototype') continue;
      if (c.ts < (next.ft[f] ?? 0)) continue;
      if (JSON.stringify(next.d[f]) !== JSON.stringify(v)) changed = true;
      next.d[f] = v;
      next.ft[f] = c.ts;
    }
    if (!changed) {
      // newer field times, same values: keep the times, but nobody needs to download it again
      this.records.set(k, next);
      touched.push(next);
      return null;
    }
    next.s = ++this.seq;
    this.records.set(k, next);
    return next;
  }
}

function validId(id) {
  return (typeof id === 'string' && id.length > 0 && id.length < 4096) || (Number.isSafeInteger(id) && id > 0);
}

/** name -> Store */
const stores = new Map();

export function storeFor(name) {
  if (!NAME_RE.test(name)) throw new Error('Invalid user');
  let s = stores.get(name);
  if (s) return s;
  const dir = join(ROOT, 'users', name);
  // the library synced before accounts existed belongs to the first admin (or "local" without accounts)
  const owner = readUsers()?.legacySyncOwner ?? 'local';
  if (name === owner && !existsSync(dir) && existsSync(join(ROOT, 'journal.jsonl'))) {
    mkdirSync(dir, { recursive: true });
    for (const f of ['journal.jsonl', 'server-id']) if (existsSync(join(ROOT, f))) renameSync(join(ROOT, f), join(dir, f));
    console.log(`Sync: moved the existing library to the account "${name}"`);
  }
  s = new Store(dir);
  stores.set(name, s);
  return s;
}

/** Before an account is renamed: its store is opened again under the new name. */
export function forgetStore(name) {
  stores.delete(name);
}

/** Applies changes ({ t, id, op, ts, fields, full }) to a store and saves them; returns the changed records. */
export function commitChanges(store, changes, origin = 'app') {
  const changed = [];
  const touched = [];
  for (const c of changes) {
    const r = store.apply(c, touched);
    if (r) changed.push(r);
  }
  store.save([...touched.filter((r) => !changed.includes(r)), ...changed]);
  announce(store, changed, origin);
  tellCommitted(store, changed);
  return changed;
}

/** Told about every change to any account's library, once it's saved: (store, changed records). */
const committed = new Set();
export const onCommitted = (fn) => committed.add(fn);
function tellCommitted(store, changed) {
  if (!changed.length) return;
  for (const fn of committed) {
    try {
      fn(store, changed);
    } catch (e) {
      console.warn('after a sync:', e.message);
    }
  }
}

// ---------- live updates ----------
/** store -> open event streams */
const listeners = new Map();
const MAX_LISTENERS = 50;

function announce(store, changed, origin) {
  const open = listeners.get(store);
  if (!changed.length || !open?.size) return;
  const from = String(origin ?? '').slice(0, 64);
  const msg = `data: ${JSON.stringify({ cursor: store.seq, origin: from })}\n\n`;
  // a device isn't told about its own changes (the app's stream: see openSyncEvents)
  for (const res of open) if (!res.skipOrigin || res.skipOrigin !== from) res.write(msg);
}

/**
 * The live stream of a store's changes, for the Android app (server/syncyomi.mjs): the same events the website's
 * tabs get, except those of the device itself ([skipOrigin], the origin its uploads are committed with).
 */
export function openSyncEvents(req, res, store, skipOrigin) {
  res.skipOrigin = skipOrigin;
  openEvents(req, res, store);
}

function openEvents(req, res, store) {
  let open = listeners.get(store);
  if (!open) listeners.set(store, (open = new Set()));
  if (open.size >= MAX_LISTENERS) return send(res, 429, { error: 'Too many open tabs' });
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store, no-transform',
    'X-Accel-Buffering': 'no', // proxies: don't hold the stream back
    Connection: 'keep-alive',
  });
  res.write(`retry: 5000\ndata: ${JSON.stringify({ cursor: store.seq, origin: '' })}\n\n`);
  open.add(res);
  // a comment every 25 s keeps proxies (Cloudflare drops idle ones after 100 s) from closing it
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  const close = () => {
    clearInterval(ping);
    open.delete(res);
  };
  req.on('close', close);
  res.on('error', close);
}

/** Forget stores of removed accounts, so a new account with the same name doesn't see stale data in memory. */
function dropRemoved() {
  const users = readUsers()?.users;
  if (!users) return;
  for (const name of stores.keys()) if (name !== 'local' && !users[name]) stores.delete(name);
}

function readJson(req) {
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
    req.on('end', () => {
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch {
        reject(new Error('Invalid JSON'));
      }
    });
    req.on('error', reject);
  });
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

export async function handleSync(req, res) {
  try {
    dropRemoved();
    const user = req.user?.name ?? 'local';
    const store = storeFor(user);
    const path = new URL(req.url, 'http://localhost').pathname.replace(/\/$/, '');
    if (path === '/sync/status') return send(res, 200, { enabled: true, server: store.id, user, now: Date.now(), records: store.records.size });
    if (path === '/sync/events' && req.method === 'GET') return openEvents(req, res, store);
    if (path !== '/sync' || req.method !== 'POST') return send(res, 404, { error: 'Not found' });

    const body = await readJson(req);
    const changes = Array.isArray(body.changes) ? body.changes : [];
    if (changes.length > MAX_CHANGES) return send(res, 413, { error: `Send at most ${MAX_CHANGES} changes at a time` });
    // a client that last synced with a different (reset, or another account's) store starts over
    if (body.server && body.server !== store.id) return send(res, 409, { error: 'Server data was reset', server: store.id });
    // ahead of this store: a backup was put back. (The Android app sends the largest number there is for "no records".)
    const since = Number(body.since) || 0;
    if (since > store.seq && since < Number.MAX_SAFE_INTEGER) return send(res, 409, { error: 'Server data was reset', server: store.id });

    const changed = [];
    const touched = [];
    for (const c of changes) {
      const r = store.apply(c, touched);
      if (r) changed.push(r);
    }
    store.save([...touched.filter((r) => !changed.includes(r)), ...changed]);
    announce(store, changed, req.headers['x-sync-client']);
    tellCommitted(store, changed);

    const limit = Math.min(Math.max(Number(body.limit) || DEFAULT_LIMIT, 1), 20000);
    const tables = Array.isArray(body.tables) ? new Set(body.tables) : null;
    const out = [];
    for (const r of store.records.values()) if (r.s > since && (!tables || tables.has(r.t))) out.push(r);
    out.sort((a, b) => a.s - b.s);
    const page = out.slice(0, limit);
    const more = out.length > limit;
    send(res, 200, {
      server: store.id,
      user,
      now: Date.now(),
      cursor: more ? page[page.length - 1].s : store.seq,
      more,
      accepted: changed.length,
      records: page.map((r) => ({ t: r.t, id: r.id, d: r.d })),
    });
  } catch (e) {
    send(res, 400, { error: e.message });
  }
}
