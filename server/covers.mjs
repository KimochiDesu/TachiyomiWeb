// The server's own copy of covers. Without it every cover a browser hasn't seen yet is fetched from the source's
// site again, through the extension runner: slow, and sites throttle it. With it a cover is fetched once and then
// served from disk to every browser and device.
//   COVER_CACHE      folder (default <RUNNER_DATA>/../cover-cache, i.e. data/cover-cache)
//   COVER_CACHE_MB   how much it may hold (default 1024); the least recently used covers go first
//   COVER_CACHE_DAYS a cover older than this is fetched again (default 30)
import { createHash } from 'node:crypto';
import { mkdirSync, readdirSync, statSync, unlinkSync, utimesSync } from 'node:fs';
import { readFile, rename, stat, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

const DIR = resolve(process.env.COVER_CACHE ?? join(dirname(resolve(process.env.RUNNER_DATA ?? 'data/runner')), 'cover-cache'));
const MAX_BYTES = Number(process.env.COVER_CACHE_MB ?? 1024) * 1024 * 1024;
const MAX_AGE = Number(process.env.COVER_CACHE_DAYS ?? 30) * 24 * 3600e3;
const MAX_COVER = 5 * 1024 * 1024; // a "cover" bigger than this isn't kept
const TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']);

let ready = false;
function ensureDir() {
  if (!ready) {
    mkdirSync(DIR, { recursive: true });
    ready = true;
  }
}

const keyOf = (coverUrl) => createHash('sha256').update(coverUrl).digest('hex').slice(0, 40);
// the content type goes in the file name: <key>.<type with / as _>
const fileOf = (key, type) => join(DIR, `${key}.${type.replace('/', '_')}`);

/** A kept cover: { body, type, stale }, or null. A stale one (older than COVER_CACHE_DAYS) is fetched again, but
 *  still served when the site doesn't answer. The copy is shared: every account with the series gets it. */
export async function getCover(coverUrl) {
  if (!coverUrl) return null;
  const key = keyOf(coverUrl);
  for (const type of TYPES) {
    const file = fileOf(key, type);
    try {
      const s = await stat(file);
      const stale = Date.now() - s.mtimeMs > MAX_AGE;
      const body = await readFile(file);
      // last use, for clearing out the least used covers
      try {
        utimesSync(file, new Date(), s.mtime);
      } catch {}
      return { body, type, stale };
    } catch {}
  }
  return null;
}

let written = 0;
/** Keeps a cover that was just fetched. */
export async function putCover(coverUrl, type, body) {
  type = (type ?? '').split(';')[0].trim().toLowerCase();
  if (!coverUrl || !TYPES.has(type) || !body?.length || body.length > MAX_COVER) return;
  ensureDir();
  const file = fileOf(keyOf(coverUrl), type);
  const tmp = `${file}.${process.pid}.tmp`;
  await writeFile(tmp, body);
  await rename(tmp, file);
  if (++written % 200 === 1) setTimeout(prune, 1000);
}

/** Removes the least recently used covers while the folder holds more than COVER_CACHE_MB. */
function prune() {
  try {
    const files = readdirSync(DIR)
      .filter((f) => !f.endsWith('.tmp'))
      .map((f) => {
        const s = statSync(join(DIR, f));
        return { f, size: s.size, used: s.atimeMs };
      });
    let total = files.reduce((n, x) => n + x.size, 0);
    if (total <= MAX_BYTES) return;
    files.sort((a, b) => a.used - b.used);
    for (const x of files) {
      if (total <= MAX_BYTES * 0.9) break;
      try {
        unlinkSync(join(DIR, x.f));
        total -= x.size;
      } catch {}
    }
  } catch (e) {
    console.warn('cover cache:', e.message);
  }
}
