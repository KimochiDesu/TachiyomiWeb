// Library sync: one copy of each synced record per user, merged field by field (newest change wins).
//
// Storage: SYNC_DATA/users/<name>/journal.jsonl, one line per record version; the last line for a
// record wins. The journal is rewritten (compacted) when it grows well past the number of records.
// Each user's store has its own id, so a device that signs in to another account starts over.
//
// POST /sync  { server, since, changes: [{ t, id, op: 'put'|'del', ts, fields, full }], tables?, limit? }
//   -> { server, user, now, cursor, more, records: [{ t, id, d }] }   (d = null for deleted records)
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { join, resolve } from 'node:path';
import { NAME_RE, readUsers } from './users.mjs';

const ROOT = resolve(process.env.SYNC_DATA ?? 'data/sync');
const TABLES = new Set(['manga', 'chapters', 'history', 'categories', 'savedSearches', 'feed']);
const MAX_BODY = 32 * 1024 * 1024;
const MAX_CHANGES = 5000;
const DEFAULT_LIMIT = 2000;

const key = (t, id) => `${t}\u0000${typeof id}\u0000${id}`;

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
    for (const line of readFileSync(this.journal, 'utf8').split('\n')) {
      if (!line) continue;
      try {
        const r = JSON.parse(line);
        this.records.set(key(r.t, r.id), r);
        if (r.s > this.seq) this.seq = r.s;
        this.lines++;
      } catch {
        // a torn last line after a crash: ignore it
      }
    }
  }

  save(changed) {
    if (!changed.length) return;
    appendFileSync(this.journal, changed.map((r) => JSON.stringify(r)).join('\n') + '\n');
    this.lines += changed.length;
    if (this.lines < this.records.size * 2 + 1000) return;
    const tmp = `${this.journal}.tmp`;
    writeFileSync(tmp, [...this.records.values()].map((r) => JSON.stringify(r)).join('\n') + '\n');
    renameSync(tmp, this.journal);
    this.lines = this.records.size;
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
export function commitChanges(store, changes) {
  const changed = [];
  const touched = [];
  for (const c of changes) {
    const r = store.apply(c, touched);
    if (r) changed.push(r);
  }
  store.save([...touched.filter((r) => !changed.includes(r)), ...changed]);
  return changed;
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
    if (path !== '/sync' || req.method !== 'POST') return send(res, 404, { error: 'Not found' });

    const body = await readJson(req);
    const changes = Array.isArray(body.changes) ? body.changes : [];
    if (changes.length > MAX_CHANGES) return send(res, 413, { error: `Send at most ${MAX_CHANGES} changes at a time` });
    // a client that last synced with a different (reset, or another account's) store starts over
    if (body.server && body.server !== store.id) return send(res, 409, { error: 'Server data was reset', server: store.id });

    const changed = [];
    const touched = [];
    for (const c of changes) {
      const r = store.apply(c, touched);
      if (r) changed.push(r);
    }
    store.save([...touched.filter((r) => !changed.includes(r)), ...changed]);

    const since = Number(body.since) || 0;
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
