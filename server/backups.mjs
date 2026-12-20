// Nightly backups of the server's data: accounts (users.json), profile pictures, every account's library
// (the sync journals) and the extension runner's extensions and settings. Each backup is a folder
// BACKUP_DIR/<date>/ holding the same files, gzipped; the newest BACKUP_KEEP are kept.
//
//   BACKUPS=0            turns them off
//   BACKUP_DIR           where they go (default: backups/ next to users.json, so data/backups)
//   BACKUP_KEEP          how many to keep (default 7)
//   BACKUP_HOUR          the hour (0-23, server time) to make them (default 4)
//
// To restore one, stop the server, gunzip the files back into the data folder, and start it again.
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGzip } from 'node:zlib';

const USERS_FILE = resolve(process.env.USERS_FILE ?? 'data/users.json');
const DATA = dirname(USERS_FILE);
const DIR = resolve(process.env.BACKUP_DIR ?? join(DATA, 'backups'));
const KEEP = Math.max(1, Number(process.env.BACKUP_KEEP) || 7);
const HOUR = Math.min(23, Math.max(0, Number(process.env.BACKUP_HOUR ?? 4) || 0));
const SOURCES = () => [
  USERS_FILE,
  join(DATA, 'avatars'),
  resolve(process.env.SYNC_DATA ?? 'data/sync'),
  // extensions and their settings; the runner's cache is left out
  ...['extensions', 'prefs', 'origins.json'].map((f) => join(resolve(process.env.RUNNER_DATA ?? 'data/runner'), f)),
];

/** Every file under a path (a file or a folder), skipping the backups folder itself. */
function filesUnder(path) {
  if (!existsSync(path) || path === DIR || path.startsWith(DIR + '/') || path.startsWith(DIR + '\\')) return [];
  const st = statSync(path);
  if (st.isFile()) return path.endsWith('.tmp') ? [] : [path];
  if (!st.isDirectory()) return [];
  return readdirSync(path).flatMap((f) => filesUnder(join(path, f)));
}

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
        const base = file.startsWith(DATA) ? DATA : dirname(source);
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
    prune();
    return target;
  } catch (e) {
    console.error('Backup failed:', e);
    return null;
  } finally {
    running = false;
  }
}

function prune() {
  const all = readdirSync(DIR)
    .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f))
    .sort();
  for (const old of all.slice(0, Math.max(0, all.length - KEEP))) rmSync(join(DIR, old), { recursive: true, force: true });
}

/** Starts the daily schedule: a backup at BACKUP_HOUR, and one at start if today's is missing and that hour has passed. */
/** The backups there are, newest first: { name, at, size }, and when the next one is made (0: off). */
export function listBackups() {
  const list = [];
  try {
    for (const name of readdirSync(DIR)) {
      const dir = join(DIR, name);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(name) || !statSync(dir).isDirectory()) continue;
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
  return { backups: list, keep: KEEP, nextAt: off ? 0 : next.getTime(), off };
}

export function startBackups() {
  if (process.env.BACKUPS === '0') return;
  const check = () => {
    if (new Date().getHours() >= HOUR) void makeBackup();
  };
  setTimeout(check, 60_000); // not during start-up
  setInterval(check, 30 * 60_000).unref();
}
