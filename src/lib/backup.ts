// Tachiyomi / Mihon / TachiyomiSY compatible backups (.tachibk = gzip(protobuf)).
import { chapterId, db, mangaId, MangaStatus, type Chapter, type Manga, type ReadingMode } from '../db';
import { getSettings, replaceSettings } from '../settings';
import { knownSource } from '../sources';
import { runnerCoverUrl, unwrapCoverUrl } from '../sources/runner';

const WEB_SETTINGS_FIELD = 31000;

/** Covers of sources that aren't built into the web app are fetched by the server's extension runner. */
function coverForSource(sourceId: string, url: string | undefined) {
  const s = knownSource(sourceId);
  if (!url || (s && !s.remote)) return url;
  return runnerCoverUrl(sourceId, url);
}

// ---------- minimal protobuf ----------
type Field = bigint | Uint8Array;
type Msg = Map<number, Field[]>;

function decode(buf: Uint8Array): Msg {
  const out: Msg = new Map();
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
    const key = Number(varint());
    const field = key >>> 3;
    const wire = key & 7;
    let v: Field;
    if (wire === 0) v = varint();
    else if (wire === 1) (v = buf.subarray(pos, pos + 8)), (pos += 8);
    else if (wire === 2) {
      const len = Number(varint());
      v = buf.subarray(pos, pos + len);
      pos += len;
    } else if (wire === 5) (v = buf.subarray(pos, pos + 4)), (pos += 4);
    else throw new Error(`Unsupported wire type ${wire}`);
    if (!out.has(field)) out.set(field, []);
    out.get(field)!.push(v);
  }
  return out;
}

const td = new TextDecoder();
const te = new TextEncoder();
const str = (m: Msg, f: number) => {
  const v = m.get(f)?.[0];
  return v instanceof Uint8Array ? td.decode(v) : undefined;
};
const strs = (m: Msg, f: number) => (m.get(f) ?? []).filter((v): v is Uint8Array => v instanceof Uint8Array).map((v) => td.decode(v));
const num = (m: Msg, f: number, d = 0) => {
  const v = m.get(f)?.[0];
  return typeof v === 'bigint' ? Number(BigInt.asIntN(64, v)) : d;
};
const big = (m: Msg, f: number) => {
  const v = m.get(f)?.[0];
  return typeof v === 'bigint' ? BigInt.asIntN(64, v).toString() : '0';
};
const bool = (m: Msg, f: number, d = false) => {
  const v = m.get(f)?.[0];
  return typeof v === 'bigint' ? v !== 0n : d;
};
const float = (m: Msg, f: number) => {
  const v = m.get(f)?.[0];
  // 32-bit: 10.1 arrives as 10.100000381469727, so take the shortest number with the same value
  if (v instanceof Uint8Array && v.length === 4) return Number(new DataView(v.buffer, v.byteOffset, 4).getFloat32(0, true).toPrecision(7));
  return 0;
};
const msgs = (m: Msg, f: number) => (m.get(f) ?? []).filter((v): v is Uint8Array => v instanceof Uint8Array).map(decode);
/** repeated int64, packed or not */
const longs = (m: Msg, f: number): number[] => {
  const out: number[] = [];
  for (const v of m.get(f) ?? []) {
    if (typeof v === 'bigint') out.push(Number(v));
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
        out.push(Number(r));
      }
    }
  }
  return out;
};

class Writer {
  private parts: number[] = [];
  private varint(v: bigint) {
    v = BigInt.asUintN(64, v);
    while (v > 0x7fn) {
      this.parts.push(Number((v & 0x7fn) | 0x80n));
      v >>= 7n;
    }
    this.parts.push(Number(v));
  }
  private tag(f: number, wire: number) {
    this.varint(BigInt((f << 3) | wire));
  }
  int(f: number, v: number | bigint | string | undefined, force = false) {
    if (v === undefined) return this;
    const b = BigInt(typeof v === 'number' ? Math.trunc(v) : v);
    if (b === 0n && !force) return this;
    this.tag(f, 0);
    this.varint(b);
    return this;
  }
  bool(f: number, v: boolean | undefined, force = false) {
    if (v === undefined || (!v && !force)) return this;
    this.tag(f, 0);
    this.varint(v ? 1n : 0n);
    return this;
  }
  bytes(f: number, v: Uint8Array) {
    this.tag(f, 2);
    this.varint(BigInt(v.length));
    for (const b of v) this.parts.push(b);
    return this;
  }
  str(f: number, v: string | undefined | null) {
    if (v === undefined || v === null) return this;
    return this.bytes(f, te.encode(v));
  }
  float(f: number, v: number) {
    const b = new Uint8Array(4);
    new DataView(b.buffer).setFloat32(0, v, true);
    this.tag(f, 5);
    for (const x of b) this.parts.push(x);
    return this;
  }
  msg(f: number, w: Writer) {
    return this.bytes(f, w.finish());
  }
  finish() {
    return Uint8Array.from(this.parts);
  }
}

// ---------- flag mapping ----------
const MODE_TO_FLAG: Record<ReadingMode, number> = { default: 0, ltr: 1, rtl: 2, vertical: 3, webtoon: 4, continuous: 5 };
const FLAG_TO_MODE = Object.fromEntries(Object.entries(MODE_TO_FLAG).map(([k, v]) => [v, k])) as Record<number, ReadingMode>;

function chapterFlagsFrom(m: Manga): number {
  const s = m.chapterSettings;
  if (!s) return 0;
  let f = 0;
  const tri = (v: number, inc: number, exc: number) => (v === 1 ? inc : v === 2 ? exc : 0);
  f |= tri(s.unread, 0x2, 0x4);
  f |= tri(s.downloaded, 0x8, 0x10);
  f |= tri(s.bookmarked, 0x20, 0x40);
  f |= { source: 0, number: 0x100, upload: 0x200, alpha: 0x300 }[s.sortBy];
  if (!s.desc) f |= 0x1;
  if (s.display === 'number') f |= 0x100000;
  return f;
}

function chapterSettingsFrom(f: number): Manga['chapterSettings'] {
  const tri = (inc: number, exc: number) => ((f & inc ? 1 : f & exc ? 2 : 0) as 0 | 1 | 2);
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

async function gunzipIfNeeded(file: Blob): Promise<Uint8Array> {
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  if (head[0] === 0x1f && head[1] === 0x8b) {
    const stream = file.stream().pipeThrough(new DecompressionStream('gzip'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  return new Uint8Array(await file.arrayBuffer());
}

// ---------- create ----------
export async function createBackup(): Promise<Blob> {
  const [library, categories, savedSearches] = await Promise.all([
    db.manga.where('favorite').equals(1).toArray(),
    db.categories.orderBy('order').toArray(),
    db.savedSearches.toArray(),
  ]);
  // their place, not `order`: two made on different devices can have the same one, and a restore tells them apart by it
  const catOrder = new Map(categories.map((c, i) => [c.id!, i]));
  const root = new Writer();
  const sources = new Map<string, string>();

  for (const m of library) {
    const chapters = await db.chapters.where('mangaId').equals(m.id).toArray();
    const history = await db.history.where('mangaId').equals(m.id).toArray();
    const chById = new Map(chapters.map((c) => [c.id, c]));
    const w = new Writer()
      .int(1, m.sourceId, true)
      .str(2, m.url)
      .str(3, m.title)
      .str(4, m.artist)
      .str(5, m.author)
      .str(6, m.description);
    m.genres.forEach((g) => w.str(7, g));
    w.int(8, m.status).str(9, unwrapCoverUrl(m.thumbnailUrl)).int(13, m.dateAdded);
    for (const c of chapters.sort((a, b) => a.sourceOrder - b.sourceOrder)) {
      w.msg(
        16,
        new Writer()
          .str(1, c.url)
          .str(2, c.name)
          .str(3, c.scanlator)
          .bool(4, c.read)
          .bool(5, c.bookmark)
          .int(6, c.lastPageRead)
          .int(7, c.dateFetch)
          .int(8, c.dateUpload)
          .float(9, c.chapterNumber)
          .int(10, c.sourceOrder),
      );
    }
    m.categories.forEach((id) => catOrder.has(id) && w.int(17, catOrder.get(id)!, true));
    w.bool(100, true, true).int(101, chapterFlagsFrom(m));
    if (m.readingMode && m.readingMode !== 'default') w.int(103, MODE_TO_FLAG[m.readingMode]);
    for (const h of history) {
      const ch = chById.get(h.chapterId);
      if (ch) w.msg(104, new Writer().str(1, ch.url).int(2, h.lastRead).int(3, h.timeRead));
    }
    if (m.notes) w.str(110, m.notes);
    w.bool(111, m.initialized);
    const c = m.custom;
    if (c?.status !== undefined) w.int(602, c.status);
    if (c?.title) w.str(800, c.title);
    if (c?.artist !== undefined) w.str(801, c.artist);
    if (c?.author !== undefined) w.str(802, c.author);
    if (c?.description !== undefined) w.str(804, c.description);
    c?.genres?.forEach((g) => w.str(805, g));
    root.msg(1, w);
    const src = knownSource(m.sourceId);
    sources.set(m.sourceId, src ? src.name : m.sourceId);
  }
  for (const c of categories) root.msg(2, new Writer().str(1, c.name).int(2, catOrder.get(c.id!)!, true).int(3, c.id));
  for (const [id, name] of sources) root.msg(101, new Writer().str(1, name).int(2, id, true));
  for (const s of savedSearches) {
    root.msg(600, new Writer().str(1, s.name).str(2, s.query).str(3, JSON.stringify(s.filters)).int(4, s.sourceId, true));
  }
  // Tachiyomi Web extra: app settings as JSON in an unused field number (unknown fields are skipped on Android)
  root.str(WEB_SETTINGS_FIELD, JSON.stringify(getSettings()));

  const raw = root.finish();
  const gz = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(gz).blob();
}

// ---------- restore ----------
export interface RestoreResult {
  manga: number;
  chapters: number;
  categories: number;
  missingSources: string[];
}

export async function restoreBackup(file: Blob, onProgress?: (done: number, total: number) => void): Promise<RestoreResult> {
  const root = decode(await gunzipIfNeeded(file));
  const backupManga = msgs(root, 1);
  const backupCats = msgs(root, 2);
  const backupSources = new Map(msgs(root, 101).map((s) => [big(s, 2), str(s, 1) ?? '']));

  // categories: match by name, otherwise create
  const existing = await db.categories.toArray();
  const orderToId = new Map<number, number>();
  let created = 0;
  let maxOrder = Math.max(0, ...existing.map((c) => c.order));
  for (const c of backupCats) {
    const name = str(c, 1) ?? 'Category';
    const order = num(c, 2);
    let cat = existing.find((e) => e.name.toLowerCase() === name.toLowerCase());
    if (!cat) {
      const id = await db.categories.add({ name, order: ++maxOrder });
      cat = { id, name, order: maxOrder };
      existing.push(cat);
      created++;
    }
    orderToId.set(order, cat.id!);
  }

  let chapterCount = 0;
  const missing = new Set<string>();
  let i = 0;
  for (const bm of backupManga) {
    onProgress?.(i++, backupManga.length);
    const sourceId = big(bm, 1);
    if (!knownSource(sourceId)) missing.add(backupSources.get(sourceId) || sourceId);
    const url = str(bm, 2) ?? '';
    const id = mangaId(sourceId, url);
    const old = await db.manga.get(id);
    const viewer = num(bm, 103, num(bm, 14)) & 0x7;
    const customGenres = strs(bm, 805);
    const custom = {
      title: str(bm, 800),
      artist: str(bm, 801),
      author: str(bm, 802),
      description: str(bm, 804),
      genres: customGenres.length ? customGenres : undefined,
      status: bm.has(602) && num(bm, 602) ? (num(bm, 602) as MangaStatus) : undefined,
    };
    const hasCustom = Object.values(custom).some((v) => v !== undefined);
    const cats = longs(bm, 17)
      .map((o) => orderToId.get(o))
      .filter((x): x is number => x !== undefined);
    const manga: Manga = {
      ...(old ?? {}),
      id,
      sourceId,
      url,
      title: str(bm, 3) ?? old?.title ?? url,
      artist: str(bm, 4) ?? old?.artist,
      author: str(bm, 5) ?? old?.author,
      description: str(bm, 6) ?? old?.description,
      genres: strs(bm, 7).length ? strs(bm, 7) : (old?.genres ?? []),
      status: num(bm, 8) as MangaStatus,
      thumbnailUrl: coverForSource(sourceId, str(bm, 9)) ?? old?.thumbnailUrl,
      favorite: bool(bm, 100, true) ? 1 : (old?.favorite ?? 0),
      dateAdded: num(bm, 13) || old?.dateAdded || Date.now(),
      lastUpdate: old?.lastUpdate ?? Date.now(),
      lastFetched: old?.lastFetched ?? 0,
      initialized: old?.initialized ?? bool(bm, 111),
      categories: [...new Set([...(old?.categories ?? []), ...cats])],
      readingMode: FLAG_TO_MODE[viewer] ?? old?.readingMode,
      chapterSettings: bm.has(101) ? chapterSettingsFrom(num(bm, 101)) : old?.chapterSettings,
      custom: hasCustom ? { ...old?.custom, ...custom } : old?.custom,
      notes: str(bm, 110) ?? old?.notes,
    };
    await db.manga.put(manga);

    const oldChapters = new Map((await db.chapters.where('mangaId').equals(id).toArray()).map((c) => [c.url, c]));
    const chapters: Chapter[] = msgs(bm, 16).map((bc) => {
      const cUrl = str(bc, 1) ?? '';
      const o = oldChapters.get(cUrl);
      return {
        id: chapterId(id, cUrl),
        mangaId: id,
        url: cUrl,
        name: str(bc, 2) ?? o?.name ?? cUrl,
        scanlator: str(bc, 3) ?? o?.scanlator,
        read: bool(bc, 4) || !!o?.read,
        bookmark: bool(bc, 5) || !!o?.bookmark,
        lastPageRead: Math.max(num(bc, 6), o?.lastPageRead ?? 0),
        dateFetch: num(bc, 7) || o?.dateFetch || Date.now(),
        dateUpload: num(bc, 8) || o?.dateUpload || 0,
        chapterNumber: bc.has(9) || !o ? float(bc, 9) : o.chapterNumber,
        sourceOrder: num(bc, 10, o?.sourceOrder ?? 0),
      };
    });
    if (chapters.length) await db.chapters.bulkPut(chapters);
    chapterCount += chapters.length;

    const byUrl = new Map(chapters.map((c) => [c.url, c]));
    for (const h of msgs(bm, 104)) {
      const ch = byUrl.get(str(h, 1) ?? '') ?? oldChapters.get(str(h, 1) ?? '');
      if (!ch) continue;
      const prev = await db.history.get(ch.id);
      await db.history.put({
        chapterId: ch.id,
        mangaId: id,
        lastRead: Math.max(num(h, 2), prev?.lastRead ?? 0),
        timeRead: Math.max(num(h, 3), prev?.timeRead ?? 0),
      });
    }
  }

  for (const s of msgs(root, 600)) {
    const sourceId = big(s, 4);
    const name = str(s, 1) ?? 'Saved search';
    if (await db.savedSearches.where('sourceId').equals(sourceId).filter((x) => x.name === name).count()) continue;
    let filters = {};
    try {
      const parsed = JSON.parse(str(s, 3) ?? '{}');
      if (parsed && !Array.isArray(parsed) && typeof parsed === 'object') filters = parsed;
    } catch {}
    await db.savedSearches.add({ sourceId, name, query: str(s, 2) ?? '', filters });
  }

  const webSettings = str(root, WEB_SETTINGS_FIELD);
  if (webSettings) {
    try {
      const restored = JSON.parse(webSettings);
      replaceSettings({ ...getSettings(), ...restored, lastLibraryUpdate: getSettings().lastLibraryUpdate });
    } catch {}
  }

  onProgress?.(backupManga.length, backupManga.length);
  return { manga: backupManga.length, chapters: chapterCount, categories: created, missingSources: [...missing] };
}

export function backupFileName() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `tachiyomi-web_${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}.tachibk`;
}

export function downloadBlob(blob: Blob, name: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
