// Nightly backups of the server's data: accounts (users.json), profile pictures, every account's library
// (the sync journals) and the extension runner's extensions and settings. Each backup is a folder
// BACKUP_DIR/<date>/ holding the same files, gzipped; the newest BACKUP_KEEP are kept.
//
//   BACKUPS=0            turns them off
//   BACKUP_DIR           where they go (default: backups/ next to users.json, so data/backups)
//   BACKUP_COPY_DIR      a second place to copy each backup to, best on another disk (default: none)
//   BACKUP_KEEP          how many to keep (default 7), in both places
//   BACKUP_HOUR          the hour (0-23, server time) to make them (default 4)
//
// To restore one, stop the server, gunzip the files back into the data folder, and start it again.
import { cp } from 'node:fs/promises';
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

const USERS_FILE = resolve(process.env.USERS_FILE ?? 'data/users.json');
const DATA = dirname(USERS_FILE);
const DIR = resolve(process.env.BACKUP_DIR ?? join(DATA, 'backups'));
const COPY = process.env.BACKUP_COPY_DIR ? resolve(process.env.BACKUP_COPY_DIR) : null;
const DATED = /^\d{4}-\d{2}-\d{2}$/;
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 7);
const HOUR = Math.min(23, Math.max(0, Number(process.env.BACKUP_HOUR ?? 4) || 0));
const SOURCES = () => [
  USERS_FILE,
  ...['avatars', 'trackers.json', 'invites.json', 'browsers.json', 'subtitles'].map((f) => join(DATA, f)),
  resolve(process.env.SYNC_DATA ?? 'data/sync'),
  // extensions and their settings; the runner's cache is left out
  ...['extensions', 'prefs', 'origins.json'].map((f) => join(resolve(process.env.RUNNER_DATA ?? 'data/runner'), f)),
];

/** keys to people's tracker accounts: they sign in again after a restore */
const LEFT_OUT = new Set(['tracking-auth.json']);

/** Every file under a path (a file or a folder), skipping the backups folder itself. */
function filesUnder(path) {
  if (!existsSync(path) || inside(path, DIR) || (COPY && inside(path, COPY))) return [];
  const st = statSync(path);
  if (st.isFile()) return path.endsWith('.tmp') || LEFT_OUT.has(basename(path)) ? [] : [path];
  if (!st.isDirectory()) return [];
  return readdirSync(path).flatMap((f) => filesUnder(join(path, f)));
}

const inside = (path, dir) => path === dir || path.startsWith(dir + '/') || path.startsWith(dir + '\\');

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

let running = false;

/** Makes today's backup (if there isn't one yet) and removes the oldest beyond BACKUP_KEEP. */
export async function makeBackup({ force = false } = {}) {
  if (running) return null;
  running = true;
  const name = today();
  const target = join(DIR, name);
  try {
    if (existsSync(target) && !force) return null;
    const tmp = `${target}.partial`;
    rmSync(tmp, { recursive: true, force: true });
    mkdirSync(tmp, { recursive: true });
    let files = 0;
    let bytes = 0;
    for (const source of SOURCES()) {
      for (const file of filesUnder(source)) {
        // keep the layout relative to the data folder (or the source's parent when it lives elsewhere)
        const base = inside(file, DATA) ? DATA : dirname(source);
        const out = join(tmp, `${relative(base, file)}.gz`);
        mkdirSync(dirname(out), { recursive: true });
        await pipeline(createReadStream(file), createGzip({ level: 6 }), createWriteStream(out));
        files++;
        bytes += statSync(out).size;
      }
    }
    writeFileSync(
      join(tmp, 'README.txt'),
      `Tachiyomi Web backup from ${new Date().toISOString()}.\n` +
        'To restore: stop the server, gunzip these files into the data folder (keeping the folders), start it again.\n',
    );
    rmSync(target, { recursive: true, force: true });
    renameSync(tmp, target);
    console.log(`Backup: ${files} files, ${(bytes / 1e6).toFixed(1)} MB in ${target}`);
    prune(DIR);
    await copyBackups(name);
    return target;
  } catch (e) {
    console.error('Backup failed:', e);
    return null;
  } finally {
    running = false;
  }
}

function prune(dir) {
  const all = readdirSync(dir)
    .filter((f) => DATED.test(f))
    .sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP))) rmSync(join(dir, old), { recursive: true, force: true });
}

let copyError = null;
/** Copies the backups the second place doesn't have yet (and `again`, just made) there. */
async function copyBackups(again) {
  if (!COPY) return;
  try {
    mkdirSync(COPY, { recursive: true });
    for (const name of readdirSync(DIR).filter((f) => DATED.test(f))) {
      const to = join(COPY, name);
      if (existsSync(to) && name !== again) continue;
      rmSync(`${to}.partial`, { recursive: true, force: true });
      await cp(join(DIR, name), `${to}.partial`, { recursive: true });
      rmSync(to, { recursive: true, force: true });
      renameSync(`${to}.partial`, to);
    }
    prune(COPY);
    copyError = null;
  } catch (e) {
    copyError = e.message;
    console.error(`Backup: couldn't copy to ${COPY}:`, e.message);
  }
}

/** The second place, for the admin page: { dir, count, newest, sameDisk, error }, or null when there is none. */
function copyStatus() {
  if (!COPY) return null;
  try {
    const names = existsSync(COPY) ? readdirSync(COPY).filter((f) => DATED.test(f)).sort() : [];
    // on the same disk it's lost with the first one
    const sameDisk = existsSync(COPY) && existsSync(DIR) && statSync(COPY).dev === statSync(DIR).dev;
    return { dir: COPY, count: names.length, newest: names.at(-1) ?? null, sameDisk, error: copyError };
  } catch (e) {
    return { dir: COPY, count: 0, newest: null, sameDisk: false, error: e.message };
  }
}

/** Starts the daily schedule: a backup at BACKUP_HOUR, and one at start if today's is missing and that hour has passed. */
/** The backups there are, newest first: { name, at, size }, and when the next one is made (0: off). */
export function listBackups() {
  const list = [];
  try {
    for (const name of readdirSync(DIR)) {
      const dir = join(DIR, name);
      if (!DATED.test(name) || !statSync(dir).isDirectory()) continue;
      let size = 0;
      const walk = (p) => {
        for (const f of readdirSync(p)) {
          const st = statSync(join(p, f));
          if (st.isDirectory()) walk(join(p, f));
          else size += st.size;
        }
      };
      walk(dir);
      list.push({ name, at: statSync(dir).mtimeMs, size });
    }
  } catch {}
  list.sort((a, b) => b.name.localeCompare(a.name));
  const off = process.env.BACKUPS === '0';
  const next = new Date();
  next.setHours(HOUR, 0, 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  return { backups: list, keep: KEEP, nextAt: off ? 0 : next.getTime(), off, copy: copyStatus() };
}

export function startBackups() {
  if (process.env.BACKUPS === '0') return;
  const check = () => {
    if (new Date().getHours() >= HOUR) void makeBackup().then((made) => made ?? copyBackups());
  };
  setTimeout(check, 60_000); // not during start-up
  setInterval(check, 30 * 60_000).unref();
}
