// Videos of the source "Local" (server/localvideos.mjs) that a browser or TV can't play, turned into HLS with ffmpeg
// while they're watched. Video a browser knows is only put in another wrapper (quick); other kinds (HEVC on most
// devices) are made into H.264, and sound into AAC. What's made is kept for the next time, up to a limit.
//
//   FFMPEG             the program (default: ffmpeg on the PATH, ffprobe beside it). Without it nothing is converted.
//   LOCAL_CACHE        where converted videos are kept (default: video-cache/ beside RUNNER_DATA)
//   LOCAL_CACHE_GB     how much they may take (default 10); the ones not watched longest go first
//   LOCAL_VAAPI        a graphics chip to make H.264 with, like /dev/dri/renderD128: many times faster than the processor
//
// shortcut: one video has one converter. Two people far apart in the same one, still being made, take turns with it;
// give each their own when that happens.
// shortcut: HDR colors are not worked out again, so an HDR film looks pale; add a tonemap filter when someone has those.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { readFile, statfs } from 'node:fs/promises';
import { setPriority } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const FFMPEG = process.env.FFMPEG || 'ffmpeg';
const FFPROBE = FFMPEG.replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1');
const VAAPI = process.env.LOCAL_VAAPI;
export const VIDEO_CACHE = resolve(process.env.LOCAL_CACHE ?? join(dirname(resolve(process.env.RUNNER_DATA ?? 'data/runner')), 'video-cache'));
const MAX_BYTES = Number(process.env.LOCAL_CACHE_GB ?? 10) * 1024 ** 3;
/** left free on the disk whatever the limit says */
const SPARE = 2 * 1024 ** 3;
/** seconds in a piece */
const PIECE = 6;
const AT_ONCE = 2;
/** a converter nobody watches stops */
const IDLE = 3 * 60_000;
const WAIT = 25_000;
// a file that only says it is a video (a playlist, say) must not make ffmpeg open other files or addresses
const INPUT = ['-protocol_whitelist', 'file', '-format_whitelist', 'matroska,webm,mov,mp4,m4a,3gp,3g2,mj2,avi,mpegts'];
const TEXT = new Set(['subrip', 'ass', 'ssa', 'webvtt', 'mov_text', 'text']);

const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
let found;
export const canConvert = () => (found ??= run(FFPROBE, ['-version']).then(() => run(FFMPEG, ['-version'])).then(() => true, () => false));

const languages = new Intl.DisplayNames(['en'], { type: 'language' });
function trackName(s, i) {
  const { language, title } = Object.fromEntries(Object.entries(s.tags ?? {}).map(([k, v]) => [k.toLowerCase(), v]));
  let name = '';
  try {
    if (language && language !== 'und') name = languages.of(language);
  } catch {}
  return [name, title && title !== name ? (name ? `(${title})` : title) : ''].filter(Boolean).join(' ') || `Track ${i + 1}`;
}

const probed = new Map();
/** What's in a video file, or null when that can't be told. */
export async function probe(file) {
  if (!(await canConvert())) return null;
  const key = `${file} ${statSync(file).mtimeMs}`;
  if (!probed.has(key)) {
    if (probed.size > 2000) probed.clear();
    const ask = run(FFPROBE, ['-v', 'error', ...INPUT, '-show_streams', '-show_format', '-of', 'json', `file:${file}`], { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 }).then(({ stdout }) => {
      const { streams = [], format = {} } = JSON.parse(stdout);
      // a cover inside the file is a "video" too
      const video = streams.find((s) => s.codec_type === 'video' && !s.disposition?.attached_pic);
      const audio = streams.filter((s) => s.codec_type === 'audio');
      const inside = streams.filter((s) => s.codec_type === 'subtitle' && TEXT.has(s.codec_name)).map((s, i) => ({ stream: s.index, codec: s.codec_name, lang: trackName(s, i) }));
      // songs and signs only: after the ones with everything that's said
      const part = (s) => /sign|song|forced/i.test(s.lang);
      // the picture's own length where it's told: subtitles can go on after it. MKV says it as "00:23:40.0200"
      const told = Object.entries(video?.tags ?? {}).find(([k]) => /^duration/i.test(k))?.[1]?.split(':').reduce((n, x) => n * 60 + Number(x), 0);
      const duration = Number(video?.duration) || told || Number(format.duration);
      return video && duration > 0
        ? { video, audio, subtitles: [...inside.filter((s) => !part(s)), ...inside.filter(part)], duration, rate: Number(format.bit_rate) || 5e6 }
        : null;
    }, () => null);
    probed.set(key, ask);
  }
  return probed.get(key);
}

const SOUND = new Set(['aac', 'mp3', 'opus', 'vorbis', 'flac']);
const plainH264 = (v) => v.codec_name === 'h264' && ['yuv420p', 'yuvj420p'].includes(v.pix_fmt);
/** Whether a browser plays the file as it is: what it has to know, and one that doesn't says so by failing. */
export const playsAsIs = ({ video, audio }, hevc) =>
  audio.length < 2 && audio.every((a) => SOUND.has(a.codec_name)) && (plainH264(video) || ['vp8', 'vp9', 'av1'].includes(video.codec_name) || (hevc && video.codec_name === 'hevc'));
/** What TVs play for sure. */
export const playsOnTv = ({ video, audio }) => audio.length < 2 && audio.every((a) => a.codec_name === 'aac') && plainH264(video);

/** 'copy': H.264 as it is, 'hevc': HEVC as it is, 'make': new H.264 */
export const modeFor = ({ video }, hevc) => (plainH264(video) ? 'copy' : hevc && video.codec_name === 'hevc' ? 'hevc' : 'make');

// ---------- the graphics chip ----------
let chip;
/** Whether the chip really makes H.264 here: drivers and permissions are easily missing. */
const chipWorks = () =>
  (chip ??= !VAAPI
    ? Promise.resolve(false)
    : run(FFMPEG, ['-v', 'error', '-vaapi_device', VAAPI, '-f', 'lavfi', '-i', 'testsrc=s=640x360:d=0.5', '-vf', 'format=nv12,hwupload', '-c:v', 'h264_vaapi', '-f', 'null', '-'], { timeout: 20_000 }).then(
        () => true,
        (e) => (console.warn('local videos: the graphics chip is not used:', String(e.stderr || e.message).trim().split('\n').pop()), false),
      ));

// ---------- making ----------
/** folder -> what's being made or was: { dir, file, info, mode, proc, from, used, done } */
const making = new Map();
const pad = (n) => String(n).padStart(5, '0');
const pieces = (info) => Math.max(1, Math.ceil((info.duration - 0.1) / PIECE));
/** Several sounds (a dub) are streams of their own, to choose from; else the sound is with the picture. */
const streams = (info) => (info.audio.length > 1 ? ['v', ...info.audio.map((_, i) => `a${i}`)] : ['v']);

function args(s, from, useChip) {
  const { info, mode } = s;
  const make = mode === 'make';
  const a = ['-v', 'error', '-nostdin', '-y', ...(useChip ? ['-hwaccel', 'vaapi', '-hwaccel_device', VAAPI, '-hwaccel_output_format', 'vaapi'] : []), ...INPUT];
  if (from) a.push('-ss', String(from * PIECE));
  a.push('-i', `file:${s.file}`, '-map', `0:${info.video.index}`, ...info.audio.flatMap((x) => ['-map', `0:${x.index}`]), '-sn', '-dn', '-map_chapters', '-1');
  if (!make) a.push('-c:v', 'copy', ...(mode === 'hevc' ? ['-tag:v', 'hvc1'] : []));
  else {
    if (useChip) a.push('-vf', "scale_vaapi=w=-2:h='min(1080,ih)':format=nv12", '-c:v', 'h264_vaapi', '-qp', '23');
    else a.push('-vf', "scale=-2:'min(1080,ih)'", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p');
    a.push('-force_key_frames', `expr:gte(t,n_forced*${PIECE})`);
  }
  info.audio.forEach((x, i) => a.push(...(!make && x.codec_name === 'aac' && x.channels <= 2 ? [`-c:a:${i}`, 'copy'] : [`-c:a:${i}`, 'aac', `-ac:a:${i}`, '2', `-b:a:${i}`, '160k'])));
  if (from) a.push('-output_ts_offset', String(from * PIECE));
  const many = info.audio.length > 1;
  const map = many ? ['v:0,agroup:a,name:v', ...info.audio.map((_, i) => `a:${i},agroup:a,name:a${i}`)].join(' ') : `v:0${info.audio.length ? ',a:0' : ''},name:v`;
  const ext = mode === 'hevc' ? 'm4s' : 'ts';
  a.push('-max_muxing_queue_size', '4096', '-f', 'hls', '-hls_time', String(PIECE), '-hls_playlist_type', 'event', '-hls_flags', 'temp_file', '-start_number', String(from));
  if (mode === 'hevc') a.push('-hls_segment_type', 'fmp4', '-hls_fmp4_init_filename', many ? 'init_%v.mp4' : 'init_v.mp4'); // with one stream ffmpeg keeps the %v
  return [...a, '-var_stream_map', map, '-hls_segment_filename', `%v_%05d.${ext}`, '%v.m3u8'];
}

function stop(s) {
  const p = s.proc;
  s.proc = null;
  p?.kill('SIGKILL');
}

async function start(s, from = 0) {
  // one start at a time: the player asks for several things at once
  s.starting ??= (async () => {
    stop(s);
    const useChip = s.mode === 'make' && !s.noChip && (await chipWorks());
    const proc = spawn(FFMPEG, args(s, from, useChip), { cwd: s.dir, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
    try {
      // the website and the other programs on the server go first
      setPriority(proc.pid, 10);
    } catch {}
    s.proc = proc;
    s.from = from;
    s.error = null;
    let said = '';
    proc.stderr.on('data', (d) => (said = (said + d).slice(-2000)));
    proc.on('error', (e) => (said = e.message));
    proc.on('close', (code) => {
      if (s.proc !== proc) return;
      s.proc = null;
      if (code === 0) {
        // all there only when it was made from the start, or every piece is
        if (from === 0 || pieceNames(s).every((f) => existsSync(join(s.dir, f)))) {
          s.done = true;
          writeFileSync(join(s.dir, 'done'), '');
        }
        return;
      }
      console.warn('local videos: converting failed:', said.trim().split('\n').pop());
      if (useChip) {
        // some kinds the chip doesn't know: the processor does
        s.noChip = true;
        start(s, from).catch(() => {});
      } else s.error = "The server couldn't convert this video";
    });
  })().finally(() => (s.starting = null));
  return s.starting;
}
const pieceNames = (s) => streams(s.info).flatMap((v) => Array.from({ length: pieces(s.info) }, (_, i) => `${v}_${pad(i)}.ts`));

const sizeOf = (dir) => readdirSync(dir).reduce((n, f) => n + (statSync(join(dir, f), { throwIfNoEntry: false })?.size ?? 0), 0);
/** Makes room: the ones not watched longest go, never one in use. */
function prune() {
  const kept = readdirSync(VIDEO_CACHE)
    .map((name) => join(VIDEO_CACHE, name))
    .filter((dir) => !making.has(dir) && /[0-9a-f]{32}$/.test(dir))
    .map((dir) => ({ dir, size: sizeOf(dir), used: statSync(dir).mtimeMs, done: existsSync(join(dir, 'done')) }))
    .sort((a, b) => b.used - a.used);
  let total = [...making.keys()].reduce((n, dir) => n + (existsSync(dir) ? sizeOf(dir) : 0), 0);
  for (const k of kept) if ((total += k.size) > MAX_BYTES || !k.done) rmSync(k.dir, { recursive: true, force: true });
}

setInterval(async () => {
  for (const [dir, s] of making) {
    const full = s.proc && (await statfs(VIDEO_CACHE).then((d) => d.bavail * d.bsize < SPARE / 2, () => false));
    if (Date.now() - s.used < IDLE && !full) continue;
    stop(s);
    making.delete(dir);
    // half a video isn't kept
    if (!s.done) rmSync(dir, { recursive: true, force: true });
  }
}, 30_000).unref();
process.once('exit', () => making.forEach(stop));

/** Where a video is being converted to, started if it isn't there yet. */
export async function conversion(file, info, mode) {
  const dir = join(VIDEO_CACHE, createHash('sha256').update(`${file} ${statSync(file).mtimeMs} ${mode}`).digest('hex').slice(0, 32));
  let s = making.get(dir);
  if (!s) {
    s = { dir, file, info, mode, used: Date.now(), done: existsSync(join(dir, 'done')) };
    if (!s.done && [...making.values()].filter((x) => x.proc || x.starting).length >= AT_ONCE) throw new Error('The server is busy converting other videos. Try again in a while');
    making.set(dir, s);
    s.ready = begin(s);
    s.ready.catch(() => making.delete(dir));
  }
  s.used = Date.now();
  await s.ready;
  return s;
}

async function begin(s) {
  mkdirSync(VIDEO_CACHE, { recursive: true });
  prune();
  if (s.done) return utimesSync(s.dir, new Date(), new Date());
  const disk = await statfs(VIDEO_CACHE);
  if (disk.bavail * disk.bsize < SPARE) throw new Error("The server's disk is too full to convert this video");
  rmSync(s.dir, { recursive: true, force: true });
  mkdirSync(s.dir);
  await start(s);
}

/** Waits until `ready` gives something, or what went wrong. */
async function until(s, ready, ms = WAIT) {
  for (const end = Date.now() + ms; ; await sleep(150)) {
    s.used = Date.now();
    const x = ready();
    if (x) return x;
    if (s.error) throw new Error(s.error);
    if (Date.now() > end) return null;
  }
}

const head = (kind) => `#EXTM3U\n#EXT-X-VERSION:7\n#EXT-X-TARGETDURATION:${PIECE + 1}\n#EXT-X-PLAYLIST-TYPE:${kind}\n`;

/** A list of the conversion (`link` makes the address of another of its files), or null when it has no such one. */
export async function playlist(s, name, link) {
  const { info, mode } = s;
  if (name === 'master.m3u8') {
    const many = info.audio.length > 1;
    const sounds = many ? info.audio.map((a, i) => `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="a",NAME="${i + 1}. ${trackName(a, i).replace(/["\r\n]/g, "'")}",DEFAULT=${i ? 'NO' : 'YES'},AUTOSELECT=YES${/^[a-z]{2,3}$/.test(a.tags?.language ?? '') ? `,LANGUAGE="${a.tags.language}"` : ''},URI="${link('a' + i + '.m3u8')}"\n`).join('') : '';
    const { width, height } = info.video;
    return `#EXTM3U\n#EXT-X-VERSION:7\n${sounds}#EXT-X-STREAM-INF:BANDWIDTH=${Math.round(info.rate)}${width && height ? `,RESOLUTION=${width}x${height}` : ''}${many ? ',AUDIO="a"' : ''}\n${link('v.m3u8')}\n`;
  }
  const stream = name.replace('.m3u8', '');
  if (!streams(info).includes(stream)) return null;
  if (mode === 'make') {
    // every piece is listed from the start, so the whole video can be jumped through; each is made when asked for
    const n = pieces(info);
    return `${head('VOD')}#EXT-X-MEDIA-SEQUENCE:0\n${Array.from({ length: n }, (_, i) => `#EXTINF:${(i < n - 1 ? PIECE : info.duration - PIECE * (n - 1)).toFixed(3)},\n${link(`${stream}_${pad(i)}.ts`)}\n`).join('')}#EXT-X-ENDLIST\n`;
  }
  // only put in another wrapper: soon done, and where it can be cut isn't known before. A long film may still be growing
  await until(s, () => s.done, 12_000);
  const file = join(s.dir, name);
  if (!(await until(s, () => existsSync(file)))) return null;
  const text = await readFile(file, 'utf8');
  return text
    .split('\n')
    .map((l) => (l.startsWith('#EXT-X-MAP') ? l.replace(/URI="([^"]+)"/, (_, f) => `URI="${link(f)}"`) : l && !l.startsWith('#') ? link(l.trim()) : l))
    .join('\n')
    .replace('#EXTM3U\n', '#EXTM3U\n#EXT-X-START:TIME-OFFSET=0\n');
}

/** A piece of the conversion as a file's path, once it's there; null when it doesn't come. */
export async function piece(s, name) {
  const file = join(s.dir, name);
  s.used = Date.now();
  if (existsSync(file)) return file;
  if (s.mode === 'make') {
    const m = /^(\w+)_(\d{5})\.ts$/.exec(name);
    const n = Number(m?.[2]);
    if (!m || !streams(s.info).includes(m[1]) || n >= pieces(s.info)) return null;
    await s.starting;
    // how far it is: the first piece after where it began that isn't there
    let at = s.from ?? 0;
    while (existsSync(join(s.dir, `${m[1]}_${pad(at)}.ts`))) at++;
    // a jump to where it won't be soon: go on from there
    if (!s.proc || n < (s.from ?? 0) || n > at + 3) await start(s, n);
  }
  // made to the end without this one: the video is a little shorter than it says
  return until(s, () => (existsSync(file) ? file : s.proc || s.starting || s.error ? null : 'none')).then((f) => (f === 'none' ? null : f));
}

// ---------- subtitles inside the file ----------
/** The subtitles inside a video, as a file each: taken out together, as the whole video must be read for it. */
const taking = new Map();
export async function insideSubtitles(file, info, stream) {
  const dir = join(VIDEO_CACHE, createHash('sha256').update(`${file} ${statSync(file).mtimeMs} subtitles`).digest('hex').slice(0, 32));
  const nameOf = (s) => join(dir, `${s.stream}.${/^(ass|ssa)$/.test(s.codec) ? 'ass' : 'srt'}`);
  if (!existsSync(join(dir, 'done')) && !taking.has(dir)) {
    mkdirSync(dir, { recursive: true });
    making.set(dir, { dir, used: Infinity });
    const job = run(FFMPEG, ['-v', 'error', '-nostdin', '-y', ...INPUT, '-i', `file:${file}`, ...info.subtitles.flatMap((s) => ['-map', `0:${s.stream}`, '-c:s', /^(ass|ssa)$/.test(s.codec) ? 'copy' : 'srt', nameOf(s)])], { timeout: 10 * 60_000 })
      .then(() => writeFileSync(join(dir, 'done'), ''))
      .finally(() => (taking.delete(dir), making.delete(dir)));
    taking.set(dir, job);
  }
  await taking.get(dir);
  return readFile(nameOf(info.subtitles.find((s) => s.stream === stream)));
}

// ---------- the sound, for lining subtitles up (server/autosync.mjs) ----------
/** How loud voices are (300-3000 Hz, as a logarithm) for each `step` seconds from the start, as far as 50 seconds of work get. */
export async function soundLevels({ file, url, hls }, step) {
  const RATE = 8000;
  const size = Math.round(RATE * step);
  // pieces of a stream have addresses without an ending: newer ffmpegs refuse those unless told, older ones don't know this option
  const inputs = file ? [[...INPUT, '-i', `file:${file}`]] : hls ? [['-extension_picky', '0', '-allowed_extensions', 'ALL', '-i', url], ['-allowed_extensions', 'ALL', '-i', url]] : [['-i', url]];
  for (const input of inputs) {
    const levels = [];
    await new Promise((ok) => {
      const proc = spawn(FFMPEG, ['-v', 'error', '-nostdin', ...(url ? ['-protocol_whitelist', 'http,tcp,crypto,data,file'] : []), ...input, '-map', '0:a:0', '-vn', '-t', url ? '900' : '3600', '-af', 'highpass=f=300,lowpass=f=3000', '-ac', '1', '-ar', String(RATE), '-f', 's16le', 'pipe:1'], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      const late = setTimeout(() => proc.kill('SIGKILL'), 50_000);
      let sum = 0, n = 0, rest = Buffer.alloc(0);
      proc.stdout.on('data', (d) => {
        const b = rest.length ? Buffer.concat([rest, d]) : d;
        for (let i = 0; i + 1 < b.length; i += 2) {
          sum += b.readInt16LE(i) ** 2;
          if (++n === size) {
            levels.push(Math.log(sum / size + 100));
            sum = n = 0;
          }
        }
        rest = b.length % 2 ? b.subarray(-1) : Buffer.alloc(0);
      });
      proc.on('error', ok);
      proc.on('close', () => (clearTimeout(late), ok()));
    });
    if (levels.length) return levels;
  }
  return [];
}
