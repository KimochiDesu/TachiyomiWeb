// Sync for the Android app (TachiyomiSY's "SyncYomi" protocol), on top of the library sync in sync.mjs.
//
// The app downloads the whole library as one SY backup (protobuf), merges it with its own and uploads
// the result. Merging on the app is decided by a `version` on every manga, chapter and category (the
// higher one wins) and by `lastModifiedAt` (seconds) for things one side doesn't have. Here the backup is
// built from the account's sync records, and an upload is turned back into record changes, so the
// app and the website share one library.
//
//   POST /api/sync/login    { name, password, device } -> { token, name }   (signs a device in)
//   POST /api/sync/logout   signs the device out (forgets its token)
//   GET  /api/sync/whoami   -> { name, displayName }
//   GET  /api/sync/content  -> backup, ETag (304 with If-None-Match, 404 when the account has no library yet)
//   HEAD /api/sync/content  -> only the ETag (304 with a current If-None-Match)
//   GET  /api/sync/events   -> server-sent events { cursor, origin } when the library changes, except by this device
//   PUT  /api/sync/content  backup, If-Match: ETag -> ETag (412 when the library changed since the download)
//   POST /api/sync/event    the app's sync events (ignored)
//   (the backup also carries the saved searches and the Browse → Feed tab, fields 600 and 700/701)
//
// Only the changes (Tachiyomi Web's app; answers carry X-TW-Delta: 1 so it knows this server can):
//   GET with X-TW-Since: <an earlier ETag>  -> a backup with only the entries changed since then, marked
//     partial (702) and listing the entries removed since (703: { 1 source, 2 url }); everything else in
//     it (categories, saved searches, feed) is whole. Without the header, or for an ETag of another
//     library, the whole backup.
//   PUT a backup marked partial (702): the entries in it are the ones that changed; the ones listed in
//     703 left the library; the rest stay as they are.
// Removed history: an entry (104) with last read 0 and the time it was removed (4) was deleted; the newer of
// reading and removing wins. Saved searches: a backup that says so (704) carries the whole list, so the ones
// missing from it were deleted. 850 in an entry is when its custom info last changed here.
//   GET  /api/sync/novels     -> { sources: [{ id, name, lang, baseUrl, iconUrl, filters }], local }
//   GET  /api/sync/extensions -> { extensions: [{ pkg, name, versionName, versionCode, lang, nsfw, repoUrl }] }
// Requests carry the device's token in X-API-Token. Without accounts, everything belongs to "local".
//
// Next to the journal, syncyomi.json remembers the version the app last sent for each record and the
// record's sequence number at that point: a record changed on the server since then is sent with the
// next version, so the app takes it.
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { accountsEnabled, clientAddress, recordFailure, tooManyFailures } from './access.mjs';
import { fromSy, toSy } from './filters.mjs';
import { LOCAL_ID, localExtensions } from './localvideos.mjs';
import { novelSources } from './novels.mjs';
import { hiddenFrom } from './hidden.mjs';
import { serverExtensions, sourceFilters } from './runner.mjs';
import { createHash } from 'node:crypto';
import { commitChanges, openSyncEvents, storeFor } from './sync.mjs';
import { addAppToken, getUser, removeAppToken, userForAppToken, verifyPassword } from './users.mjs';

const MAX_UPLOAD = 256 * 1024 * 1024;
// SYNC_DEBUG=1 logs every download and upload (size, whole or only the changes)
const debug = (...a) => process.env.SYNC_DEBUG === '1' && console.log('App sync:', ...a);
const LOCAL_SOURCE = '0';
/** First sync of a chapter: progress on either side wins over no progress. */
const READ_VERSION = 1_000_000;

// ---------- protobuf ----------
export function decode(buf) {
  const out = new Map();
  let pos = 0;
  const varint = () => {
    let r = 0n;
    let shift = 0n;
    for (;;) {
      const b = buf[pos++];
      if (b === undefined) throw new Error('Truncated backup');
      r |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return r;
      shift += 7n;
    }
  };
  while (pos < buf.length) {
    const k = Number(varint());
    const field = k >>> 3;
    const wire = k & 7;
    let v;
    if (wire === 0) v = varint();
    else if (wire === 1) (v = buf.subarray(pos, pos + 8)), (pos += 8);
    else if (wire === 2) {
      const len = Number(varint());
      v = buf.subarray(pos, pos + len);
      pos += len;
    } else if (wire === 5) (v = buf.subarray(pos, pos + 4)), (pos += 4);
    else throw new Error(`Unsupported wire type ${wire}`);
    if (pos > buf.length) throw new Error('Truncated backup');
    if (!out.has(field)) out.set(field, []);
    out.get(field).push(v);
  }
  return out;
}
const isBytes = (v) => v instanceof Uint8Array;
const str = (m, f) => {
  const v = m.get(f)?.[0];
  return isBytes(v) ? Buffer.from(v.buffer, v.byteOffset, v.length).toString('utf8') : undefined;
};
const strs = (m, f) => (m.get(f) ?? []).filter(isBytes).map((v) => Buffer.from(v.buffer, v.byteOffset, v.length).toString('utf8'));
const num = (m, f, d = 0) => {
  const v = m.get(f)?.[0];
  return typeof v === 'bigint' ? Number(BigInt.asIntN(64, v)) : d;
};
const big = (m, f) => {
  const v = m.get(f)?.[0];
  return typeof v === 'bigint' ? BigInt.asIntN(64, v).toString() : '0';
};
const bool = (m, f, d = false) => {
  const v = m.get(f)?.[0];
  return typeof v === 'bigint' ? v !== 0n : d;
};
const float = (m, f) => {
  const v = m.get(f)?.[0];
  // 32-bit: 134.1 arrives as 134.10000610351562, so take the shortest number with the same value
  return isBytes(v) && v.length === 4 ? Number(Buffer.from(v.buffer, v.byteOffset, 4).readFloatLE(0).toPrecision(7)) : 0;
};
const msgs = (m, f) => (m.get(f) ?? []).filter(isBytes).map(decode);
/** repeated int64, packed or not */
const longs = (m, f) => {
  const out = [];
  for (const v of m.get(f) ?? []) {
    if (typeof v === 'bigint') out.push(BigInt.asIntN(64, v));
    else {
      let pos = 0;
      while (pos < v.length) {
        let r = 0n;
        let shift = 0n;
        for (;;) {
          const b = v[pos++];
          r |= BigInt(b & 0x7f) << shift;
          if (!(b & 0x80)) break;
          shift += 7n;
        }
        out.push(BigInt.asIntN(64, r));
      }
    }
  }
  return out;
};

export class Writer {
  chunks = [];
  len = 0;
  push(b) {
    this.chunks.push(b);
    this.len += b.length;
  }
  varint(v) {
    if (typeof v === 'number' && v >= 0 && v < 0x80000000) {
      const out = [];
      while (v > 0x7f) {
        out.push((v & 0x7f) | 0x80);
        v >>>= 7;
      }
      out.push(v);
      return this.push(Buffer.from(out));
    }
    let n = BigInt.asUintN(64, BigInt(v));
    const out = [];
    while (n > 0x7fn) {
      out.push(Number((n & 0x7fn) | 0x80n));
      n >>= 7n;
    }
    out.push(Number(n));
    this.push(Buffer.from(out));
  }
  tag(f, wire) {
    this.varint(f * 8 + wire);
  }
  int(f, v, force = false) {
    if (v === undefined || v === null) return this;
    const n = typeof v === 'string' ? BigInt(v) : typeof v === 'number' ? Math.trunc(v) : v;
    if ((n === 0 || n === 0n) && !force) return this;
    this.tag(f, 0);
    this.varint(n);
    return this;
  }
  bool(f, v, force = false) {
    if (!v && !force) return this;
    this.tag(f, 0);
    this.varint(v ? 1 : 0);
    return this;
  }
  str(f, s) {
    if (s === undefined || s === null) return this;
    const b = Buffer.from(String(s), 'utf8');
    this.tag(f, 2);
    this.varint(b.length);
    this.push(b);
    return this;
  }
  float(f, v) {
    const b = Buffer.alloc(4);
    b.writeFloatLE(v || 0);
    this.tag(f, 5);
    this.push(b);
    return this;
  }
  msg(f, w) {
    this.tag(f, 2);
    this.varint(w.len);
    for (const c of w.chunks) this.push(c);
    return this;
  }
  finish() {
    return Buffer.concat(this.chunks, this.len);
  }
}

// ---------- flags (as in src/lib/backup.ts) ----------
const MODE_TO_FLAG = { default: 0, ltr: 1, rtl: 2, vertical: 3, webtoon: 4, continuous: 5 };
const FLAG_TO_MODE = Object.fromEntries(Object.entries(MODE_TO_FLAG).map(([k, v]) => [v, k]));
const DEFAULT_CHAPTER_SETTINGS = { unread: 0, downloaded: 0, bookmarked: 0, sortBy: 'source', desc: true, display: 'name' };

function chapterFlagsFrom(s) {
  if (!s) return 0;
  let f = 0;
  const tri = (v, inc, exc) => (v === 1 ? inc : v === 2 ? exc : 0);
  f |= tri(s.unread, 0x2, 0x4);
  f |= tri(s.downloaded, 0x8, 0x10);
  f |= tri(s.bookmarked, 0x20, 0x40);
  f |= { source: 0, number: 0x100, upload: 0x200, alpha: 0x300 }[s.sortBy] ?? 0;
  if (!s.desc) f |= 0x1;
  if (s.display === 'number') f |= 0x100000;
  return f;
}

function chapterSettingsFrom(f) {
  const tri = (inc, exc) => (f & inc ? 1 : f & exc ? 2 : 0);
  const sort = f & 0x300;
  return {
    unread: tri(0x2, 0x4),
    downloaded: tri(0x8, 0x10),
    bookmarked: tri(0x20, 0x40),
    sortBy: sort === 0x100 ? 'number' : sort === 0x200 ? 'upload' : sort === 0x300 ? 'alpha' : 'source',
    desc: !(f & 0x1),
    display: f & 0x100000 ? 'number' : 'name',
  };
}

// covers of extension sources are loaded through the server's runner (src/sources/runner.ts)
const wrapCover = (sourceId, url) =>
  !url || sourceId === LOCAL_SOURCE || !/^https?:\/\//i.test(url) ? url : `/ext/sources/${sourceId}/cover?url=${encodeURIComponent(url)}`;
const unwrapCover = (url) => {
  const m = url?.match(/^\/ext\/sources\/-?\d+\/cover\?url=(.*)$/);
  return m ? decodeURIComponent(m[1]) : url;
};

const mangaKey = (sourceId, url) => `${sourceId}::${url}`;
const chapterKey = (mangaId, url) => `${mangaId}||${url}`;
const seconds = (ms) => Math.floor((ms || 0) / 1000);
const newestField = (r) => Math.max(0, ...Object.values(r.ft ?? {}));
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Ids like the website's, so categories made in the app never collide with the website's. */
const randomId = () => 2 ** 31 + Math.floor(Math.random() * (2 ** 52 - 2 ** 31));

// ---------- per-account state ----------
function stateFile(store) {
  return join(store.dir, 'syncyomi.json');
}

function readState(store) {
  try {
    const s = JSON.parse(readFileSync(stateFile(store), 'utf8'));
    if (s && typeof s === 'object') return { ver: s.ver ?? {}, cat: s.cat ?? {} };
  } catch {}
  return { ver: {}, cat: {} };
}

function writeState(store, state) {
  const file = stateFile(store);
  writeFileSync(`${file}.tmp`, JSON.stringify(state));
  renameSync(`${file}.tmp`, file);
}

// "-n": the library with its novels (below)
const etagOf = (store, novels) => `"${store.id}-${store.seq}${novels ? '-n' : ''}"`;

/** An app from before they were added has no novels: it isn't sent them, and its not having them isn't a removal. Newer ones say so. */
const isNovel = (r) => String(r.d?.sourceId ?? r.d?.mangaId ?? r.id).startsWith('-');
const wantsNovels = (req) => req.headers['x-tw-novels'] === '1';

function live(store, novels) {
  const manga = new Map();
  const chapters = new Map(); // mangaId -> records
  const history = new Map(); // mangaId -> records
  const categories = [];
  const savedSearches = [];
  const feed = [];
  for (const r of store.records.values()) {
    if (!r.d || (!novels && isNovel(r))) continue;
    if (r.t === 'manga') manga.set(r.id, r);
    else if (r.t === 'chapters') (chapters.get(r.d.mangaId) ?? chapters.set(r.d.mangaId, []).get(r.d.mangaId)).push(r);
    else if (r.t === 'history') (history.get(r.d.mangaId) ?? history.set(r.d.mangaId, []).get(r.d.mangaId)).push(r);
    else if (r.t === 'categories') categories.push(r);
    else if (r.t === 'savedSearches') savedSearches.push(r);
    else if (r.t === 'feed') feed.push(r);
  }
  return { manga, chapters, history, categories, savedSearches, feed };
}

/** The sequence number in an ETag of this library, or null; also when it was with novels and this is without, or the other way. */
function seqOf(store, etag, novels) {
  const m = /^"([0-9a-f]+)-(\d+)(-n)?"$/.exec(etag ?? '');
  if (!m || m[1] !== store.id || !!m[3] !== novels) return null;
  const seq = Number(m[2]);
  return seq <= store.seq ? seq : null;
}

/** The entry a chapter belongs to, from its id (a deleted chapter or history has nothing else), or null. */
function mangaOfChapter(store, id) {
  // chapter ids are `${mangaId}||${url}`, and a url may itself contain "||"
  for (let i = id.indexOf('||'); i > 0; i = id.indexOf('||', i + 1)) {
    const mangaId = id.slice(0, i);
    if (store.records.has(`manga\u0000string\u0000${mangaId}`)) return mangaId;
  }
  return null;
}

/**
 * The entries changed since `since` (their record, a chapter or their history) and the ones removed since,
 * as [source, url]; null when a removal can't be told apart (then the whole backup is sent).
 */
function changedSince(store, since) {
  const changed = new Set();
  const removed = [];
  for (const r of store.records.values()) {
    if (r.s <= since) continue;
    if (r.t === 'manga') {
      if (r.d) changed.add(r.id);
      else {
        const at = String(r.id).indexOf('::');
        if (at <= 0) return null;
        removed.push([String(r.id).slice(0, at), String(r.id).slice(at + 2)]);
      }
    } else if (r.t === 'chapters' || r.t === 'history') {
      const mangaId = r.d?.mangaId ?? mangaOfChapter(store, String(r.id));
      if (mangaId === null) return null;
      changed.add(mangaId);
    }
  }
  return { changed, removed };
}

// ---------- download: records -> backup ----------
/** The app's backup of the library; with `delta` ({ changed, removed }) only those entries, marked partial. */
function buildBackup(store, state, delta = null, lists = new Map(), novels = false) {
  const { manga, chapters, history, categories, savedSearches, feed } = live(store, novels);
  const removedHistory = new Map(); // mangaId -> [url, when]
  for (const r of store.records.values()) {
    if (r.t !== 'history' || r.d || !(r.dt > 0)) continue;
    const mangaId = mangaOfChapter(store, String(r.id));
    if (mangaId === null || (delta && !delta.changed.has(mangaId))) continue;
    const list = removedHistory.get(mangaId) ?? removedHistory.set(mangaId, []).get(mangaId);
    list.push([String(r.id).slice(mangaId.length + 2), r.dt]);
  }
  const versionOf = (k, r, first) => {
    const e = state.ver[k];
    if (!e) return first;
    return r.s > e[1] ? e[0] + 1 : e[0];
  };

  const root = new Writer();
  // categories are referred to by their order in backups: send them as 0..n-1, as the app numbers them
  // (otherwise every sync would renumber them)
  const sorted = categories.sort((a, b) => (a.d.order ?? 0) - (b.d.order ?? 0) || a.id - b.id);
  const orderOf = new Map();
  sorted.forEach((r, i) => {
    orderOf.set(r.id, i);
    root.msg(
      2,
      new Writer()
        .str(1, r.d.name ?? 'Category')
        .int(2, i, true)
        .int(601, versionOf(`g:${r.id}`, r, 1))
        .int(602, state.cat[r.id] ?? r.id)
        .int(603, seconds(newestField(r))),
    );
  });

  const sources = new Set();
  for (const r of manga.values()) {
    const m = r.d;
    if (m.sourceId === LOCAL_SOURCE) continue;
    if (delta && !delta.changed.has(m.id)) continue;
    const hist = history.get(m.id) ?? [];
    // the library, entries the app already knows, and entries with reading history
    if (m.favorite !== 1 && !state.ver[`m:${m.id}`] && !hist.length) continue;
    sources.add(m.sourceId);
    const w = new Writer()
      .int(1, m.sourceId, true)
      .str(2, m.url ?? '')
      .str(3, m.title ?? '')
      .str(4, m.artist)
      .str(5, m.author)
      .str(6, m.description);
    for (const g of m.genres ?? []) w.str(7, g);
    w.int(8, m.status).str(9, unwrapCover(m.thumbnailUrl)).int(13, m.dateAdded);
    const chs = (chapters.get(m.id) ?? []).sort((a, b) => (a.d.sourceOrder ?? 0) - (b.d.sourceOrder ?? 0));
    const urlOf = new Map();
    for (const cr of chs) {
      const c = cr.d;
      urlOf.set(cr.id, c.url);
      const progress = c.read || c.lastPageRead > 0 || c.bookmark;
      w.msg(
        16,
        new Writer()
          .str(1, c.url ?? '')
          .str(2, c.name ?? c.url ?? '')
          .str(3, c.scanlator)
          .bool(4, c.read)
          .bool(5, c.bookmark)
          .int(6, c.lastPageRead)
          .int(7, c.dateFetch)
          .int(8, c.dateUpload)
          .float(9, c.chapterNumber ?? -1)
          .int(10, c.sourceOrder)
          .int(11, seconds(newestField(cr)))
          .int(12, versionOf(`c:${cr.id}`, cr, progress ? READ_VERSION : 0)),
      );
    }
    for (const id of m.categories ?? []) if (orderOf.has(id)) w.int(17, orderOf.get(id), true);
    w.bool(100, m.favorite === 1, true).int(101, chapterFlagsFrom(m.chapterSettings));
    if (m.readingMode && m.readingMode !== 'default') w.int(103, MODE_TO_FLAG[m.readingMode]);
    for (const h of hist) {
      const url = urlOf.get(h.id) ?? (h.id.startsWith(`${m.id}||`) ? h.id.slice(m.id.length + 2) : undefined);
      // lastRead is required by the app: an entry without it would make the whole download unreadable
      if (url !== undefined && h.d.lastRead > 0) w.msg(104, new Writer().str(1, url).int(2, h.d.lastRead, true).int(3, h.d.timeRead));
    }
    for (const [url, at] of removedHistory.get(m.id) ?? []) w.msg(104, new Writer().str(1, url).int(2, 0, true).int(4, at));
    w.int(106, seconds(newestField(r)))
      .int(107, seconds(r.ft?.favorite))
      .int(109, versionOf(`m:${m.id}`, r, m.favorite === 1 ? 1 : 0));
    if (m.notes) w.str(110, m.notes);
    w.bool(111, m.initialized);
    const c = m.custom;
    if (c?.status !== undefined) w.int(602, c.status);
    if (c?.title) w.str(800, c.title);
    if (c?.artist !== undefined) w.str(801, c.artist);
    if (c?.author !== undefined) w.str(802, c.author);
    if (c?.description !== undefined) w.str(804, c.description);
    for (const g of c?.genres ?? []) w.str(805, g);
    w.int(850, r.ft?.custom);
    root.msg(1, w);
  }
  for (const id of sources) root.msg(101, new Writer().str(1, id).int(2, id, true));

  // saved searches: the app's filter format is kept in syFilters, or made from the website's filters
  const searchName = new Map();
  for (const r of savedSearches) {
    const s = r.d;
    searchName.set(r.id, s.name);
    const syFilters = s.syFilters ?? toSy(lists.get(s.sourceId), s.filters) ?? '';
    root.msg(600, new Writer().str(1, s.name ?? 'Saved search').str(2, s.query ?? '').str(3, syFilters).int(4, s.sourceId, true));
  }
  // the Browse → Feed tab (fields 700/701 are Tachiyomi Web's own; the app merges them with its feed)
  for (const r of feed.sort((a, b) => (a.d.order ?? 0) - (b.d.order ?? 0) || a.id - b.id)) {
    const f = r.d;
    if (f.savedSearchId !== undefined && f.savedSearchId !== null && !searchName.has(f.savedSearchId)) continue;
    const w = new Writer().int(1, f.sourceId, true);
    if (f.savedSearchId !== undefined && f.savedSearchId !== null) w.str(2, searchName.get(f.savedSearchId));
    root.msg(700, w);
  }
  root.bool(701, true, true);
  if (delta) {
    root.bool(702, true, true);
    for (const [source, url] of delta.removed) if (source !== LOCAL_SOURCE && (novels || !source.startsWith('-'))) root.msg(703, new Writer().int(1, source, true).str(2, url));
  }
  return root.finish();
}

// ---------- upload: backup -> record changes ----------
/** The filter lists (sourceId -> the runner's list) for these sources, for converting saved searches. */
async function filterLists(sourceIds) {
  const ids = [...new Set(sourceIds)].slice(0, 100);
  const lists = await Promise.all(ids.map((id) => sourceFilters(id)));
  return new Map(ids.map((id, i) => [id, lists[i]]));
}

/** The sources whose saved searches need converting, for a download (website ones) or an upload (the app's). */
function searchSources(store, root = null) {
  const ids = [];
  for (const r of store.records.values()) {
    if (r.t !== 'savedSearches' || !r.d) continue;
    if (root ? r.d.syFilters && isEmpty(r.d.filters) : !r.d.syFilters) ids.push(r.d.sourceId);
  }
  if (root) for (const s of msgs(root, 600)) if (str(s, 3)) ids.push(big(s, 4));
  return ids;
}
const isEmpty = (o) => !o || (typeof o === 'object' && !Object.keys(o).length);

function applyBackup(store, state, root, lists = new Map(), origin = 'app', novels = false) {
  // a partial upload has only the entries that changed (see the top of this file)
  const partial = bool(root, 702);
  const now = Date.now();
  const { manga, chapters, history, categories, savedSearches, feed } = live(store, novels);
  const changes = [];
  /** a put with only the fields that differ, or a whole record when it's new */
  const put = (t, id, prev, fields) => {
    if (!prev) return changes.push({ t, id, op: 'put', ts: now, full: true, fields });
    const diff = {};
    for (const [f, v] of Object.entries(fields)) if (!same(prev.d[f], v)) diff[f] = v;
    if (Object.keys(diff).length) changes.push({ t, id, op: 'put', ts: now, fields: diff });
  };
  const seen = []; // [state key, table, id, version]

  // categories: matched by the app's uid, then by name
  const byId = new Map(categories.map((r) => [r.id, r]));
  const uidToId = new Map(Object.entries(state.cat).map(([id, uid]) => [String(uid), Number(id)]));
  const orderToId = new Map();
  const keptCats = new Set();
  const uploadedCats = [];
  for (const bc of msgs(root, 2)) {
    const name = str(bc, 1) ?? 'Category';
    const uid = big(bc, 602);
    let id = uidToId.get(uid);
    if (id === undefined && uid !== '0' && byId.has(Number(uid))) id = Number(uid);
    if (id === undefined) id = categories.find((r) => !keptCats.has(r.id) && r.d.name === name)?.id;
    if (id === undefined) id = Number.isSafeInteger(Number(uid)) && Number(uid) > 0 && !byId.has(Number(uid)) ? Number(uid) : randomId();
    if (uid !== '0' && uid !== String(id)) state.cat[id] = uid;
    keptCats.add(id);
    orderToId.set(num(bc, 2), id);
    uploadedCats.push({ id, name, order: num(bc, 2), prev: byId.get(id) });
    seen.push([`g:${id}`, 'categories', id, num(bc, 601)]);
  }
  // Only the categories' sequence matters (the app numbers them 0..n-1, the website may not): keep the
  // stored numbers unless the app put them in a different sequence
  const byOrder = (list, key) => [...list].sort((a, b) => key(a) - key(b) || a.id - b.id).map((c) => c.id).join();
  const sameSequence =
    uploadedCats.every((c) => c.prev) && byOrder(uploadedCats, (c) => c.order) === byOrder(uploadedCats, (c) => c.prev.d.order ?? 0);
  for (const c of uploadedCats) {
    if (c.prev) put('categories', c.id, c.prev, sameSequence ? { name: c.name } : { name: c.name, order: c.order });
    else put('categories', c.id, null, { id: c.id, name: c.name, order: c.order });
  }
  for (const r of categories) {
    if (keptCats.has(r.id)) continue;
    changes.push({ t: 'categories', id: r.id, op: 'del', ts: now });
    delete state.cat[r.id];
    delete state.ver[`g:${r.id}`];
  }

  const uploaded = new Set();
  for (const bm of msgs(root, 1)) {
    const sourceId = big(bm, 1);
    if (sourceId === LOCAL_SOURCE) continue;
    const url = str(bm, 2) ?? '';
    const id = mangaKey(sourceId, url);
    uploaded.add(id);
    const prev = manga.get(id);
    const p = prev?.d;
    const viewer = num(bm, 103, num(bm, 14)) & 0x7;
    const customGenres = strs(bm, 805);
    const custom = Object.fromEntries(
      Object.entries({
        title: str(bm, 800),
        artist: str(bm, 801),
        author: str(bm, 802),
        description: str(bm, 804),
        genres: customGenres.length ? customGenres : undefined,
        status: num(bm, 602) || undefined,
      }).filter(([, v]) => v !== undefined),
    );
    const fields = {
      sourceId,
      url,
      title: str(bm, 3) || p?.title || url,
      genres: strs(bm, 7),
      status: num(bm, 8),
      favorite: bool(bm, 100, true) ? 1 : 0,
      dateAdded: num(bm, 13) || p?.dateAdded || now,
      initialized: bool(bm, 111) || !!p?.initialized,
      categories: longs(bm, 17)
        .map((o) => orderToId.get(Number(o)))
        .filter((x) => x !== undefined),
    };
    // removed in the app: the NSFW filter still knows its categories (src/lib/nsfw.ts)
    if (!fields.favorite && p?.favorite) fields.leftCategories = p.categories ?? [];
    for (const [f, n] of [['artist', 4], ['author', 5], ['description', 6]]) {
      const v = str(bm, n);
      if (v !== undefined) fields[f] = v;
    }
    const cover = wrapCover(sourceId, str(bm, 9));
    if (cover) fields.thumbnailUrl = cover;
    const mode = FLAG_TO_MODE[viewer] ?? 'default';
    if (mode !== (p?.readingMode ?? 'default')) fields.readingMode = mode;
    const settings = chapterSettingsFrom(num(bm, 101));
    if (!same(settings, p?.chapterSettings ?? DEFAULT_CHAPTER_SETTINGS)) fields.chapterSettings = settings;
    const notes = str(bm, 110) ?? '';
    if (notes !== (p?.notes ?? '')) fields.notes = notes;
    // the upload has all of the custom info but the website's own cover: what it lacks was cleared in the app
    if (p?.custom?.cover) custom.cover = p.custom.cover;
    if (Object.keys(custom).length || p?.custom) fields.custom = Object.keys(custom).length ? custom : undefined;
    if (!prev) Object.assign(fields, { id, lastUpdate: now, lastFetched: 0 });
    put('manga', id, prev, fields);
    seen.push([`m:${id}`, 'manga', id, num(bm, 109)]);

    // chapters: the upload is the whole list
    const old = new Map((chapters.get(id) ?? []).map((r) => [r.id, r]));
    const byUrl = new Map();
    for (const bc of msgs(bm, 16)) {
      const cUrl = str(bc, 1) ?? '';
      const cid = chapterKey(id, cUrl);
      byUrl.set(cUrl, cid);
      const prevCh = old.get(cid);
      old.delete(cid);
      const cf = {
        name: str(bc, 2) ?? cUrl,
        read: bool(bc, 4),
        bookmark: bool(bc, 5),
        lastPageRead: num(bc, 6),
        dateFetch: num(bc, 7) || prevCh?.d.dateFetch || now,
        dateUpload: num(bc, 8),
        chapterNumber: float(bc, 9),
        sourceOrder: num(bc, 10),
      };
      // the website's number survives a trip through a 32-bit float only approximately
      if (prevCh && Math.fround(prevCh.d.chapterNumber ?? -1) === Math.fround(cf.chapterNumber)) cf.chapterNumber = prevCh.d.chapterNumber;
      const scanlator = str(bc, 3);
      if (scanlator !== undefined || prevCh?.d.scanlator !== undefined) cf.scanlator = scanlator;
      if (!prevCh) Object.assign(cf, { id: cid, mangaId: id, url: cUrl });
      put('chapters', cid, prevCh, cf);
      seen.push([`c:${cid}`, 'chapters', cid, num(bc, 12)]);
    }
    for (const r of old.values()) {
      changes.push({ t: 'chapters', id: r.id, op: 'del', ts: now });
      delete state.ver[`c:${r.id}`];
    }

    const oldHistory = new Map((history.get(id) ?? []).map((r) => [r.id, r]));
    for (const bh of msgs(bm, 104)) {
      const cid = byUrl.get(str(bh, 1) ?? '');
      if (!cid) continue;
      const prevH = oldHistory.get(cid);
      const removedAt = num(bh, 4);
      if (removedAt > 0 && removedAt >= Math.max(num(bh, 2), prevH?.d.lastRead ?? 0)) {
        if (prevH) changes.push({ t: 'history', id: cid, op: 'del', ts: now });
        continue;
      }
      // read before it was removed here: it stays removed (0 is history an older app removed, without saying when)
      if (!prevH && num(bh, 2) <= (store.records.get(`history\u0000string\u0000${cid}`)?.dt ?? 0)) continue;
      const lastRead = Math.max(num(bh, 2), prevH?.d.lastRead ?? 0);
      const timeRead = Math.max(num(bh, 3), prevH?.d.timeRead ?? 0);
      put('history', cid, prevH, prevH ? { lastRead, timeRead } : { chapterId: cid, mangaId: id, lastRead, timeRead });
    }
  }

  // entries the app no longer has were removed from its library there (in a partial upload: the ones it lists)
  const gone = partial
    ? msgs(root, 703)
        .map((k) => manga.get(mangaKey(big(k, 1), str(k, 2) ?? '')))
        .filter((r) => r && !uploaded.has(r.id))
    : [...manga.values()].filter((r) => !uploaded.has(r.id));
  for (const r of gone) {
    if (r.d.sourceId === LOCAL_SOURCE) continue;
    if (r.d.favorite === 1) changes.push({ t: 'manga', id: r.id, op: 'put', ts: now, fields: { favorite: 0 } });
    delete state.ver[`m:${r.id}`];
  }

  // saved searches: the app's are added when the website doesn't have one by that name; an app that sends its
  // whole list (704) has deleted the others (older apps never say, so none are removed for them)
  const searchKey = (sourceId, name) => `${sourceId}\u0001${name}`;
  const searchIds = new Map(savedSearches.map((r) => [searchKey(r.d.sourceId, r.d.name), r.id]));
  const goneSearches = new Set();
  if (bool(root, 704)) {
    const kept = new Set(msgs(root, 600).map((s) => searchKey(big(s, 4), str(s, 1) ?? 'Saved search')));
    for (const r of savedSearches) {
      if (kept.has(searchKey(r.d.sourceId, r.d.name ?? 'Saved search'))) continue;
      goneSearches.add(r.id);
      changes.push({ t: 'savedSearches', id: r.id, op: 'del', ts: now });
    }
  }
  for (const s of msgs(root, 600)) {
    const sourceId = big(s, 4);
    const name = str(s, 1) ?? 'Saved search';
    if (searchIds.has(searchKey(sourceId, name))) continue;
    const id = randomId();
    searchIds.set(searchKey(sourceId, name), id);
    const syFilters = str(s, 3) ?? '';
    const d = { id, sourceId, name, query: str(s, 2) ?? '', filters: {} };
    if (syFilters && syFilters !== '[]') {
      d.syFilters = syFilters;
      d.filters = fromSy(lists.get(sourceId), syFilters) ?? {};
    }
    put('savedSearches', id, null, d);
  }
  // the app's saved searches from before they were converted: give the website their filters
  for (const r of savedSearches) {
    if (goneSearches.has(r.id) || !r.d.syFilters || !isEmpty(r.d.filters)) continue;
    const filters = fromSy(lists.get(r.d.sourceId), r.d.syFilters);
    if (filters && !isEmpty(filters)) put('savedSearches', r.id, r, { filters });
  }

  // the feed: an app that syncs it (701) sends the whole merged list; older apps send none, and the
  // website's stays as it is
  if (bool(root, 701)) {
    const nameOf = new Map(savedSearches.map((r) => [r.id, r.d.name]));
    const feedKey = (sourceId, name) => `${sourceId}\u0001${name ?? ''}`;
    const wanted = new Map();
    for (const f of msgs(root, 700)) {
      const sourceId = big(f, 1);
      const name = str(f, 2);
      wanted.set(feedKey(sourceId, name), { sourceId, name });
    }
    const have = new Set();
    let order = Math.max(-1, ...feed.map((r) => r.d.order ?? 0));
    for (const r of feed) {
      const hasSearch = r.d.savedSearchId !== undefined && r.d.savedSearchId !== null;
      const key = feedKey(r.d.sourceId, hasSearch ? nameOf.get(r.d.savedSearchId) : undefined);
      if (hasSearch && !nameOf.has(r.d.savedSearchId)) continue;
      if (wanted.has(key) && !have.has(key)) have.add(key);
      else changes.push({ t: 'feed', id: r.id, op: 'del', ts: now });
    }
    for (const [key, f] of wanted) {
      if (have.has(key)) continue;
      const savedSearchId = f.name === undefined ? undefined : searchIds.get(searchKey(f.sourceId, f.name));
      if (f.name !== undefined && savedSearchId === undefined) continue;
      const id = randomId();
      const d = { id, sourceId: f.sourceId, order: ++order };
      if (savedSearchId !== undefined) d.savedSearchId = savedSearchId;
      put('feed', id, null, d);
    }
  }

  // Safety net: an upload that would empty a library is refused. The app drops entries it thinks were
  // removed on the phone (older than its last sync), so a phone whose sync state no longer matches the
  // server's (a restored server, a failed first sync) would otherwise take the whole library with it.
  // Emptying it on purpose still works from the website.
  const inLibrary = new Set([...manga.values()].filter((r) => r.d.favorite === 1).map((r) => r.id));
  if (inLibrary.size >= 10) {
    const after = new Set(inLibrary);
    for (const c of changes) {
      if (c.t !== 'manga' || c.fields?.favorite === undefined) continue;
      if (c.fields.favorite === 1) after.add(c.id);
      else after.delete(c.id);
    }
    if (!after.size) {
      console.log(`App sync: ${inLibrary.size} library entries would be removed, refused`);
      throw Object.assign(new Error('This upload would empty your library, so it was refused. Sign out and in again in the app to sync from scratch.'), { status: 409 });
    }
  }

  commitChanges(store, changes, origin);
  for (const [k, t, id, version] of seen) {
    const r = store.records.get(`${t}\u0000${typeof id}\u0000${id}`);
    if (r) state.ver[k] = [version, r.s];
  }
  return { n: changes.length, partial };
}

// ---------- HTTP ----------
function send(res, status, obj, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(obj === undefined ? '' : JSON.stringify(obj));
}

function readBody(req, max) {
  return new Promise((ok, fail) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > max) {
        req.removeAllListeners('data');
        req.resume();
        fail(Object.assign(new Error('Too large'), { status: 413 }));
      } else chunks.push(c);
    });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', fail);
  });
}

/** The origin a device's uploads are committed with, so its own event stream can leave them out. */
const deviceOrigin = (req) => 'device-' + createHash('sha256').update(String(req.headers['x-api-token'] ?? '')).digest('hex').slice(0, 16);

function deviceUser(req) {
  if (!accountsEnabled()) return { name: 'local' };
  return userForAppToken(req.headers['x-api-token']);
}

export async function handleSyncYomi(req, res) {
  try {
    const path = new URL(req.url, 'http://localhost').pathname.replace(/\/$/, '');

    if (path === '/api/sync/login' && req.method === 'POST') {
      if (!(req.headers['content-type'] ?? '').includes('application/json')) return send(res, 415, { error: 'Send JSON' });
      const addr = clientAddress(req);
      if (tooManyFailures(addr)) return send(res, 429, { error: 'Too many attempts. Try again in a few minutes.' });
      let body;
      try {
        body = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8'));
      } catch {
        return send(res, 400, { error: 'Invalid JSON' });
      }
      if (!accountsEnabled()) return send(res, 200, { token: 'local', name: 'local' });
      const user = await verifyPassword(body?.name, body?.password);
      if (!user) {
        recordFailure(addr);
        return send(res, 401, { error: 'Wrong name or password' });
      }
      const token = addAppToken(user.name, body?.device);
      console.log(`App sign-in: ${user.name} on ${String(body?.device ?? 'a device').slice(0, 60)}`);
      return send(res, 200, { token, name: user.name });
    }

    // the app signing out: forget its token
    if (path === '/api/sync/logout' && req.method === 'POST') {
      req.resume();
      if (accountsEnabled()) removeAppToken(req.headers['x-api-token']);
      return send(res, 200, {});
    }

    const user = deviceUser(req);
    if (!user) return send(res, 401, { error: 'Sign in again' });
    const store = storeFor(user.name);

    if (path === '/api/sync/whoami') {
      const u = user.name === 'local' ? null : getUser(user.name);
      return send(res, 200, { name: user.name, displayName: u?.displayName || user.name });
    }
    // Tachiyomi Web: the library's changes as they happen (server-sent events), so the open app syncs at once
    if (path === '/api/sync/events' && req.method === 'GET') return openSyncEvents(req, res, store, deviceOrigin(req));
    if (path === '/api/sync/event') {
      req.resume();
      return send(res, 200, {});
    }
    // the extensions installed on this server, with the repository each came from, for the app to install
    const hidden = hiddenFrom(getUser(user.name));
    if (path === '/api/sync/extensions' && req.method === 'GET') {
      try {
        return send(res, 200, { extensions: (await serverExtensions()).filter((e) => !hidden.pkgs.has(e.pkg)) });
      } catch (e) {
        return send(res, 503, { error: e.message });
      }
    }
    // the novel sources installed on this server: the app browses and reads them through it (/ext/sources/-…)
    // local: whether it also has the source for the videos in its own folder (server/localvideos.mjs)
    if (path === '/api/sync/novels' && req.method === 'GET') return send(res, 200, { sources: (await novelSources()).filter((s) => !hidden.sources.has(String(s.id))), local: localExtensions().length > 0 && !hidden.sources.has(LOCAL_ID) });
    if (path !== '/api/sync/content') return send(res, 404, { error: 'Not found' });

    // Tachiyomi Web: only whether the library changed (304 when the app's ETag is current), for the app's quick
    // automatic syncs that skip building their library copy when neither side changed
    if (req.method === 'HEAD') {
      const etag = etagOf(store, wantsNovels(req));
      res.writeHead(req.headers['if-none-match'] === etag ? 304 : 200, { ETag: etag, 'Cache-Control': 'no-store' });
      return void res.end();
    }
    if (req.method === 'GET') {
      const novels = wantsNovels(req);
      const etag = etagOf(store, novels);
      debug(`download asked: has ${req.headers['if-none-match'] ?? 'none'}, since ${req.headers['x-tw-since'] ?? 'none'}, now ${etag}`);
      if (req.headers['if-none-match'] === etag) {
        debug('download: not modified');
        res.writeHead(304, { ETag: etag, 'X-TW-Delta': '1' });
        return void res.end();
      }
      if (!store.records.size && !existsSync(stateFile(store))) return send(res, 404, { error: 'No library yet' });
      const lists = await filterLists(searchSources(store));
      // after the wait: the backup and its ETag must be of the same moment
      const state = readState(store);
      const since = seqOf(store, req.headers['x-tw-since'], novels);
      const delta = since === null ? null : changedSince(store, since);
      const backup = buildBackup(store, state, delta, lists, novels);
      const gzip = /\bgzip\b/.test(req.headers['accept-encoding'] ?? '');
      debug(`download: ${delta ? `changes only (${delta.changed.size} entries, ${delta.removed.length} removed)` : 'whole library'}, ${backup.length} bytes`);
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store',
        ETag: etagOf(store, novels),
        'X-TW-Delta': '1',
        ...(gzip ? { 'Content-Encoding': 'gzip' } : {}),
      });
      return void res.end(gzip ? gzipSync(backup) : backup);
    }

    if (req.method === 'PUT') {
      let buf = await readBody(req, MAX_UPLOAD);
      if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf, { maxOutputLength: MAX_UPLOAD });
      const root = decode(buf);
      // before the ETag check: from here on nothing waits, so nothing else can change the library meanwhile
      const lists = await filterLists(searchSources(store, root));
      // the library must be the one the app downloaded and merged with
      const novels = wantsNovels(req);
      const etag = etagOf(store, novels);
      const expected = req.headers['if-match'];
      // Without If-Match the app is replacing the library outright: it does that after a 404, and also when
      // it couldn't read the download. Only an empty library may be replaced, so the second can't wipe it.
      if (expected ? expected !== etag : store.records.size > 0) {
        res.writeHead(412, { ETag: etag });
        return void res.end();
      }
      const state = readState(store);
      const { n, partial } = applyBackup(store, state, root, lists, deviceOrigin(req), novels);
      debug(`upload: ${partial ? 'changes only' : 'whole library'}, ${msgs(root, 1).length} entries, ${buf.length} bytes, ${n} changes`);
      writeState(store, state);
      if (n) console.log(`App sync: ${user.name}, ${n} changes${partial ? ' (partial upload)' : ''}`);
      return send(res, 200, { changes: n }, { ETag: etagOf(store, novels) });
    }
    return send(res, 405, { error: 'Method not allowed' });
  } catch (e) {
    if (!res.headersSent) send(res, e.status ?? 500, { error: e.status ? e.message : 'Sync failed' });
    if (!e.status) console.error('App sync failed:', e);
  }
}
