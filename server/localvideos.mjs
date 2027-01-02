// "Local": an anime source whose shows and films are video files in a folder on this server. It answers the same
// requests an anime source of the extension runner does (server/runner.mjs passes them here), so the library, updates,
// history, sync, casting and the app treat it like any other.
//
//   LOCAL_VIDEOS   the folder (default: videos/ beside RUNNER_DATA, so data/videos). The source is there once it exists.
//
//   videos/A film.mp4                     a film; A film.jpg is its cover
//   videos/A show/A show - 01.mkv         a show with its episodes, also in folders (Season 1/…)
//   videos/A show/cover.jpg               its cover (or poster, or folder)
//   …/A show - 01.en.srt                  subtitles, named as the video
//
// shortcut: files are sent as they are, never converted: a browser plays only the kinds it knows (the app plays more).
// Convert with ffmpeg when that gets in people's way.
import { randomUUID } from 'node:crypto';
import { createReadStream, existsSync } from 'node:fs';
import { readdir, readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, relative, resolve, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';

export const LOCAL_ID = '80970';
const PKG = 'tachiyomiweb.local';
const DIR = resolve(process.env.LOCAL_VIDEOS ?? join(dirname(resolve(process.env.RUNNER_DATA ?? 'data/runner')), 'videos'));
const VIDEOS = { '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mkv': 'video/x-matroska', '.webm': 'video/webm', '.mov': 'video/quicktime', '.avi': 'video/x-msvideo', '.ts': 'video/mp2t' };
const IMAGES = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const SUBTITLES = new Set(['.srt', '.ass', '.ssa', '.vtt', '.sub', '.smi', '.ttml']);
const PAGE = 60;

const here = () => existsSync(DIR);

/** As the runner lists its extensions. */
export const localExtensions = () =>
  here()
    ? [{ pkg: PKG, name: 'Local', versionName: 'Built in', versionCode: 1, libVersion: '', lang: 'all', nsfw: false, kind: 'anime', repoUrl: null, iconUrl: null,
        sources: [{ id: LOCAL_ID, name: 'Local', lang: 'all', supportsLatest: true, configurable: false, baseUrl: null, pkg: PKG, kind: 'anime' }] }]
    : [];

class Missing extends Error {}

const ext = (f) => extname(f).toLowerCase();
const stem = (f) => f.slice(0, f.length - extname(f).length);
const inOrder = new Intl.Collator('en', { numeric: true, sensitivity: 'base' }).compare;
const last = (path) => path.slice(path.lastIndexOf('/') + 1);
/** "My.Film.2020" -> "My Film 2020" */
const nice = (name) => (name.includes(' ') ? name : name.replace(/[._]+/g, ' ')).trim() || name;

/** Every file by its path from the folder ("/A show/01.mkv"), grouped by what's at the top: "/A show" or "/A film.mp4". */
async function shows() {
  if (!here()) throw new Missing('This server has no folder for videos');
  const files = (await readdir(DIR, { recursive: true, withFileTypes: true }))
    .filter((e) => e.isFile())
    .map((e) => `/${relative(DIR, join(e.parentPath, e.name)).split(sep).join('/')}`)
    .filter((f) => !f.includes('/.'));
  const out = new Map();
  for (const f of files.filter((x) => VIDEOS[ext(x)]).sort(inOrder)) {
    const url = `/${f.split('/')[1]}`;
    if (!out.has(url)) out.set(url, { url, film: url === f, title: nice(url === f ? stem(last(f)) : last(url)), videos: [], images: [] });
    out.get(url).videos.push(f);
  }
  for (const f of files.filter((x) => IMAGES[ext(x)])) {
    const top = `/${f.split('/')[1]}`;
    for (const s of top === f ? [...out.values()].filter((x) => x.film && stem(x.url) === stem(f)) : [out.get(top)]) s?.images.push(f);
  }
  return { list: [...out.values()], files };
}

const cover = (s) => s.images.find((f) => s.film || (f.split('/').length === 3 && /^(cover|poster|folder)$/i.test(stem(last(f))))) ?? null;
const toAnime = (s) => ({ url: s.url, title: s.title, genre: [], status: 0, thumbnailUrl: cover(s), fetchType: 'episodes' });
const changed = (f) => stat(join(DIR, f)).then((x) => x.mtimeMs, () => 0);

/** The episode's number as its file name says it, or null. */
export function episodeNumber(name) {
  const plain = nice(name).replace(/\[[^\]]*\]|\([^)]*\)/g, ' ').trim();
  const m = /\bS\d{1,2}\s*E(\d+(?:\.\d+)?)/i.exec(plain) ?? /\b(?:episode|ep?)\s*(\d+(?:\.\d+)?)\b/i.exec(plain) ?? / - (\d+(?:\.\d+)?)(?:v\d)?(?=\s|$)/.exec(plain) ?? /^(\d+(?:\.\d+)?)(?=\s|$)/.exec(plain);
  return m ? Number(m[1]) : null;
}

/** Newest first, as sources list them. */
async function episodes(s) {
  const named = s.videos.map((f) => episodeNumber(stem(last(f))));
  // a number that's missing or there twice (several seasons): count them instead
  const sure = s.videos.length > 1 && !named.includes(null) && new Set(named).size === named.length;
  const list = s.videos.map(async (f, i) => {
    const folder = f.split('/').slice(2, -1).join(' / ');
    return { url: f, name: [folder, nice(stem(last(f)))].filter(Boolean).join(': '), episodeNumber: sure ? named[i] : i + 1, dateUpload: Math.round(await changed(f)) };
  });
  return (await Promise.all(list)).reverse();
}

async function page({ n, query = '', latest }) {
  let { list } = await shows();
  const q = query.trim().toLowerCase();
  if (q) list = list.filter((s) => s.title.toLowerCase().includes(q));
  if (latest) {
    const at = new Map(await Promise.all(list.map(async (s) => [s, Math.max(...(await Promise.all(s.videos.map(changed))))])));
    list.sort((a, b) => at.get(b) - at.get(a));
  }
  return { animes: list.slice((n - 1) * PAGE, n * PAGE).map(toAnime), hasNextPage: list.length > n * PAGE };
}

// ---------- playing ----------
/** play token -> the video and its subtitles. A TV loads them with only this (server.mjs castRequest). */
const playing = new Map();
function tokenFor(video, subtitles) {
  const token = randomUUID();
  playing.set(token, { video, subtitles });
  if (playing.size > 5000) playing.delete(playing.keys().next().value);
  return token;
}
function played(token) {
  const p = playing.get(token);
  if (!p) throw new Missing('That video has expired: open the episode again');
  // the ones in use stay longest
  playing.delete(token);
  playing.set(token, p);
  return p;
}

async function videos(url) {
  const { list, files } = await shows();
  if (!list.some((s) => s.videos.includes(url))) throw new Missing("That video isn't in the server's folder any more");
  const base = `${stem(url)}.`;
  const subtitles = files.filter((f) => SUBTITLES.has(ext(f)) && f.startsWith(base)).sort(inOrder).map((f) => ({ file: f, lang: stem(f).slice(base.length) || 'Subtitles' }));
  const token = tokenFor(url, subtitles);
  return [{ name: 'Local', token, lazy: false, videos: [{ token, title: ext(url).slice(1).toUpperCase(), preferred: true, subtitles: subtitles.length, audioTracks: 0 }] }];
}

/** What the source answers to a request with JSON; null when it isn't for it. */
export function localCall(path, body) {
  const url = new URL(path, 'http://localhost');
  const [, kind, id, op] = url.pathname.split('/');
  if (kind !== 'anime' || id !== LOCAL_ID) return null;
  return answer(op, url.searchParams, body ?? {});
}
async function answer(op, params, body) {
  const n = Math.max(1, Math.trunc(Number(body.page ?? params.get('page'))) || 1);
  if (op === 'popular' || op === 'latest') return page({ n, latest: op === 'latest' });
  if (op === 'search') return page({ n, query: String(body.query ?? '') });
  if (op === 'filters' || op === 'preferences') return [];
  if (op === 'anime') {
    const s = (await shows()).list.find((x) => x.url === body.anime?.url);
    if (!s) throw new Missing("It isn't in the server's folder any more");
    return { anime: toAnime(s), episodes: body.episodes === false ? [] : await episodes(s), seasons: [], webUrl: null };
  }
  if (op === 'videos') return videos(String(body.episode?.url));
  if (op === 'play') {
    const token = String(body.token);
    const p = played(token);
    return { url: `stream?t=${token}`, type: 'file', title: last(p.video), subtitles: p.subtitles.map((s, i) => ({ url: `subtitle?t=${token}&i=${i}`, lang: s.lang })), audioTracks: [], timestamps: [] };
  }
  throw new Missing('Not found');
}

/** "bytes=5-" of a file of `size` bytes -> [first, last]; undefined: all of it, null: not a part it has. */
export function byteRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header ?? '');
  if (!m || (!m[1] && !m[2])) return undefined;
  const from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const to = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return from <= to && from < size ? [from, to] : null;
}

async function sendFile(req, res, file, type) {
  const { size } = await stat(file);
  const range = byteRange(req.headers.range, size);
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'X-Content-Type-Options': 'nosniff' };
  if (range === null) {
    res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
    return void res.end();
  }
  const [start, end] = range ?? [0, size - 1];
  res.writeHead(range ? 206 : 200, { ...headers, 'Content-Length': end - start + 1, 'Cache-Control': type.startsWith('image/') ? 'private, max-age=86400' : 'no-store', ...(range && { 'Content-Range': `bytes ${start}-${end}/${size}` }) });
  // a player that seeks drops its request: nothing went wrong
  if (size) await pipeline(createReadStream(file, { start, end }), res).catch(() => {});
  else res.end();
}

let converter;
async function sendSubtitle(res, { subtitles }, i) {
  const s = subtitles[i];
  if (!s) throw new Missing('No such subtitles');
  // src/lib/ownSubtitles.ts, put there by the build
  converter ??= await import(new URL('../dist/subtitles.mjs', import.meta.url));
  const text = converter.toVtt(converter.decode(await readFile(join(DIR, s.file))));
  res.writeHead(200, { 'Content-Type': 'text/vtt; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(text);
}

/** Answers a request for the source (server/runner.mjs, after its checks); false when it isn't for it. */
export async function handleLocal(req, res, url, path, readBody) {
  const [, kind, id, op] = path.split('/');
  if (kind !== 'anime' || id !== LOCAL_ID) return false;
  const json = (status, o) => {
    res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(o));
  };
  try {
    if (op === 'stream' || op === 'subtitle') {
      const p = played(url.searchParams.get('t'));
      if (op === 'subtitle') await sendSubtitle(res, p, Number(url.searchParams.get('i')));
      else await sendFile(req, res, join(DIR, p.video), VIDEOS[ext(p.video)]);
    } else if (op === 'cover') {
      // only a picture that is one of a show's: a made-up path gets nowhere
      const file = url.searchParams.get('url');
      if (!(await shows()).list.some((s) => s.images.includes(file))) throw new Missing('No such picture');
      await sendFile(req, res, join(DIR, file), IMAGES[ext(file)]);
    } else json(200, await localCall(path + url.search, req.method === 'POST' ? JSON.parse((await readBody(req)).toString() || '{}') : undefined));
  } catch (e) {
    if (res.headersSent) return res.destroy(), true;
    const gone = e instanceof Missing || e.code === 'ENOENT';
    if (!gone) console.warn('local videos:', e.message);
    json(gone ? 404 : 500, { error: e instanceof Missing ? e.message : gone ? "That file isn't in the server's folder any more" : "The server couldn't read its video folder" });
  }
  return true;
}
