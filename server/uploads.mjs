// What admins put on the server from the website: videos for the source "Local" (the Admin page), and subtitle files
// for any episode (the player), which then show for everyone, on the website and in the app.
//   GET    /__admin/videos                                   { files: [{ path, size }], free }
//   POST   /__admin/videos?name=…&show=…&size=…&at=…         a part of a file, from byte `at` → { at } (how much is there)
//          an empty one only asks how much is there, to go on from that. Cloudflare takes no more than 100 MB at once.
//   DELETE /__admin/videos?path=…
//   GET    /ext/anime/<source>/subtitles?episode=<url>       [{ id, name }]
//   GET    /ext/anime/<source>/subtitles?episode=<url>&id=…  the file, as WebVTT
//   POST   /ext/anime/<source>/subtitles?episode=<url>       { name, vtt, id? } → { id }; id: in place of that one (admins)
//   DELETE /ext/anime/<source>/subtitles?episode=<url>&id=…  (admins)
//   POST   /ext/anime/<source>/subtitles?cast=1              { vtt, shift?, scale? } → { url }: where a TV gets them, for a while
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { readdir, stat, statfs } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { IMAGES, LOCAL_DIR, SUBTITLES, VIDEOS } from './localvideos.mjs';
import { USERS_FILE, UserError } from './users.mjs';

export const SUBTITLES_DIR = resolve(dirname(USERS_FILE), 'subtitles');
const SPARE = 2 * 1024 ** 3;
const DAY = 86_400_000;
const PART = '.part-';

// ---------- videos ----------
/** A name as it can be a file or folder here, or an error: no paths, nothing hidden, nothing Windows refuses. */
function plainName(name, what) {
  const s = String(name ?? '').normalize('NFC').replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, ' ').trim().replace(/^\.+|[. ]+$/g, '');
  if (!s || Buffer.byteLength(s) > 200) throw new UserError(`That ${what} can't be used: choose a shorter or plainer name`);
  return s;
}

export async function listVideos() {
  const files = [];
  if (existsSync(LOCAL_DIR)) {
    for (const e of await readdir(LOCAL_DIR, { recursive: true, withFileTypes: true })) {
      const at = join(e.parentPath, e.name);
      if (e.isFile() && !relative(LOCAL_DIR, at).split(sep).some((p) => p.startsWith('.'))) files.push({ path: relative(LOCAL_DIR, at).split(sep).join('/'), size: (await stat(at)).size });
    }
  }
  const disk = await statfs(existsSync(LOCAL_DIR) ? LOCAL_DIR : dirname(USERS_FILE)).catch(() => null);
  return { files: files.sort((a, b) => a.path.localeCompare(b.path, 'en', { numeric: true })), free: disk && disk.bavail * disk.bsize };
}

const busy = new Set();
export async function uploadVideo(req, q) {
  const name = plainName(q.get('name'), 'file name');
  const kind = extname(name).toLowerCase();
  if (!VIDEOS[kind] && !IMAGES[kind] && !SUBTITLES.has(kind)) throw new UserError(`${kind || 'This kind of file'} isn't a video, subtitle or picture this takes`);
  const folder = q.get('show')?.trim() ? join(LOCAL_DIR, plainName(q.get('show'), 'show name')) : LOCAL_DIR;
  const size = Number(q.get('size')), at = Number(q.get('at'));
  if (!Number.isSafeInteger(size) || size < 1 || !Number.isSafeInteger(at) || at < 0) throw new UserError('That upload makes no sense');
  const file = join(folder, name);
  if (existsSync(file)) throw new UserError(`${name} is on the server already`);
  const part = join(LOCAL_DIR, PART + createHash('sha256').update(`${file} ${size}`).digest('hex').slice(0, 32));
  if (busy.has(part)) throw new UserError('This file is being uploaded already');
  busy.add(part);
  try {
    mkdirSync(folder, { recursive: true });
    // uploads nobody finished
    for (const f of readdirSync(LOCAL_DIR)) if (f.startsWith(PART) && Date.now() - statSync(join(LOCAL_DIR, f)).mtimeMs > 3 * DAY) rmSync(join(LOCAL_DIR, f), { force: true });
    let there = statSync(part, { throwIfNoEntry: false })?.size ?? 0;
    if (at !== there || req.headers['content-length'] === '0') return (req.resume(), { at: there });
    const disk = await statfs(LOCAL_DIR);
    if (disk.bavail * disk.bsize < size - there + SPARE) throw new UserError("There isn't enough space on the server's disk for this");
    const limit = new Transform({
      transform(chunk, _, next) {
        there += chunk.length;
        next(there > size ? new UserError('More came than the file has') : null, chunk);
      },
    });
    // a part that breaks off stays as far as it came
    await pipeline(req, limit, createWriteStream(part, { flags: 'a' }));
    if (there === size) renameSync(part, file);
    return { at: there };
  } finally {
    busy.delete(part);
  }
}

export async function deleteVideo(path) {
  // only one that's in the list: no way out of the folder
  if (!(await listVideos()).files.some((f) => f.path === path)) throw new UserError("That file isn't there any more");
  const file = join(LOCAL_DIR, path);
  rmSync(file);
  const folder = dirname(file);
  if (folder !== LOCAL_DIR && !readdirSync(folder).length) rmSync(folder, { recursive: true });
}

// ---------- subtitles ----------
const folderOf = (source, episode) => join(SUBTITLES_DIR, createHash('sha256').update(`${source} ${episode}`).digest('hex').slice(0, 40));
const listOf = (folder) => (existsSync(join(folder, 'index.json')) ? JSON.parse(readFileSync(join(folder, 'index.json'), 'utf8')) : []);
function keep(folder, list) {
  writeFileSync(join(folder, 'index.json.tmp'), JSON.stringify(list));
  renameSync(join(folder, 'index.json.tmp'), join(folder, 'index.json'));
}

/** token -> WebVTT: subtitles of someone's own for the TV they cast to, which has no sign-in (server.mjs, castRequest). */
const forTvs = new Map();
const TV_LIMIT = 2 * 1024 * 1024;
export const tvSubtitle = (token) => forTvs.get(token);
let retime;

/** Answers /ext/anime/<source>/subtitles, after the checks of server/runner.mjs. */
export async function handleSubtitles(req, res, { source, query, admin, read }) {
  const send = (status, body, type = 'application/json') => {
    res.writeHead(status, { 'Content-Type': `${type}; charset=utf-8`, 'Cache-Control': 'no-store' });
    res.end(type === 'application/json' ? JSON.stringify(body) : body);
  };
  if (query.get('cast') && req.method === 'POST') {
    const { vtt, shift = 0, scale = 1 } = JSON.parse((await read(req)).toString() || '{}');
    if (typeof vtt !== 'string' || !vtt.startsWith('WEBVTT') || vtt.length > TV_LIMIT || !Number.isFinite(shift) || !(scale > 0.5 && scale < 2)) return send(400, { error: "A TV can't show those subtitles" });
    // src/lib/ownSubtitles.ts, put there by the build
    if (shift || scale !== 1) ({ retime } = retime ? { retime } : await import(new URL('../dist/subtitles.mjs', import.meta.url)));
    const token = randomUUID();
    forTvs.set(token, shift || scale !== 1 ? retime(vtt, shift, scale) : vtt);
    if (forTvs.size > 50) forTvs.delete(forTvs.keys().next().value);
    return send(200, { url: `subtitle?t=${token}` });
  }
  const episode = query.get('episode'), id = query.get('id');
  if (!episode || episode.length > 4000) return send(400, { error: 'Which episode?' });
  const folder = folderOf(source, episode);
  const list = listOf(folder);
  if (req.method === 'GET') {
    if (!id) return send(200, list);
    if (!list.some((s) => s.id === id)) return send(404, { error: "Those subtitles aren't on the server any more" });
    return send(200, readFileSync(join(folder, `${id}.vtt`)), 'text/vtt');
  }
  if (!admin) return send(403, { error: 'Only an admin can change the subtitles on the server' });
  if (req.method === 'DELETE') {
    if (list.some((s) => s.id === id)) {
      keep(folder, list.filter((s) => s.id !== id));
      rmSync(join(folder, `${id}.vtt`), { force: true });
    }
    return send(200, { ok: true });
  }
  if (req.method !== 'POST') return send(405, { error: 'Not that way' });
  const b = JSON.parse((await read(req)).toString() || '{}');
  if (typeof b.vtt !== 'string' || !b.vtt.startsWith('WEBVTT') || !b.vtt.includes('-->') || b.vtt.length > 10 * 1024 * 1024) return send(400, { error: 'No subtitles in that file' });
  const old = list.find((s) => s.id === b.id);
  if (!old && list.length >= 20) return send(400, { error: 'This episode has 20 subtitle files already: remove one first' });
  const entry = { id: old?.id ?? randomUUID(), name: String(b.name ?? '').trim().slice(0, 80) || 'Subtitles' };
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, `${entry.id}.vtt`), b.vtt);
  // read anew: another may have come while this one was on its way
  const now = listOf(folder);
  keep(folder, old ? now.map((s) => (s.id === old.id ? entry : s)) : [...now, entry]);
  send(200, { id: entry.id });
}
