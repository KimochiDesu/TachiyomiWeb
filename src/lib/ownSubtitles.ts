// A subtitle file of your own in the player: browsers show only WebVTT, so the other kinds are turned into it here,
// just as the runner does for the extensions' ones. The reasons are told there (runner/…/subtitles/Subtitles.kt);
// test/subtitles holds what both must make of tricky files.

/** Times in milliseconds; `settings` are WebVTT's own (where the words go). */
interface Cue {
  start: number;
  end: number;
  settings: string;
  body: string;
}

const TIME = String.raw`(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[.,](\d{1,3}))?`;
const TIME_ONLY = new RegExp(`^${TIME}$`);
const TIME_LINE = new RegExp(String.raw`^\s*${TIME}\s*-->\s*${TIME}(.*)$`);
const SBV_LINE = new RegExp(`^${TIME},${TIME}$`);
const MICRO_DVD = /^\{(\d+)\}\{(\d+)\}(.*)$/;
const TAG = /<[^>]*>/g;
/** "m 0 0 l 57 0 57 8 0 8": a box behind a sign that a converter upstream kept as words. */
const DRAWING = /^m\s+-?[\d.]+\s+-?[\d.]+(\s+([mnlbspc]|-?[\d.]+))*$/i;

const toMs = ([h, m, s, f]: (string | undefined)[]) => ((+(h ?? 0) * 60 + +m!) * 60 + +s!) * 1000 + +(f ?? '').padEnd(3, '0');
const ms = (t = '') => {
  const m = TIME_ONLY.exec(t.trim());
  return m ? toMs(m.slice(1)) : undefined;
};
const pad = (n: number, w = 2) => String(Math.trunc(n)).padStart(w, '0');
const stamp = (t: number) => `${pad(t / 3600000)}:${pad((t / 60000) % 60)}:${pad((t / 1000) % 60)}.${pad(t % 1000, 3)}`;

/** SSA's own numbers for where words go (1-3 bottom, 5-7 top, 9-11 middle), as ASS's. */
const ssaAlign = (a: number) => (a >= 9 ? a - 5 : a >= 5 ? a + 2 : a);

/** What a line says once its ASS tags are read: the words ('': none), and where on screen they go. */
function read(raw: string, ass = false) {
  let draws = false;
  let an: number | undefined;
  let pos: [number, number] | undefined;
  let text = '';
  for (const part of raw.split(ass ? /(\{[^}]*\})/ : /(\{\\[^}]*\})/)) {
    if (!(ass ? /^\{[^}]*\}$/ : /^\{\\[^}]*\}$/).test(part)) {
      if (!draws) text += part;
      continue;
    }
    const p = [...part.matchAll(/\\p(\d+)/g)].pop();
    if (p) draws = +p[1] > 0;
    const a = /\\a(\d+)/.exec(part);
    if (a) an = ssaAlign(+a[1]);
    const n = /\\an([1-9])/.exec(part);
    if (n) an = +n[1];
    const at = /\\(?:pos|move)\(\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/.exec(part);
    if (at && !isNaN(+at[1]) && !isNaN(+at[2])) pos = [+at[1], +at[2]];
  }
  if (ass) text = text.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const words = text
    .replaceAll('\\h', ' ')
    .replace(/\\[Nn]|<br\s*\/?>/gi, '\n')
    .replace(/&quot;|&#34;/g, '"')
    .replace(/&apos;|&#0?39;/g, "'")
    .replace(/<\/?[BIU]>/g, (t) => t.toLowerCase())
    .replace(/<(?!\/?[a-zA-Z]|\d+:)/g, '&lt;')
    .split('\n')
    .map((l) => l.replace(/[ \t]+/g, ' ').trim())
    .filter(Boolean);
  const bare = words.map((l) => l.replace(TAG, '').replaceAll('&nbsp;', ' ').trim()).filter(Boolean);
  return { words: bare.every((l) => DRAWING.test(l)) ? '' : words.join('\n'), an, pos };
}

/** WebVTT settings that put words where the file does (bottom centre needs none). `pos` in percent. */
function settings(an: number, pos: [number, number] | undefined, words: string) {
  const pct = (v: number) => `${+v.toFixed(2)}%`;
  const height = words.split('\n').length * 6.5;
  const col = an % 3; // 1 left, 2 middle, 0 right
  const x = pos?.[0] ?? (col === 1 ? 5 : col === 0 ? 95 : 50);
  const y = pos?.[1] ?? (an >= 7 ? 0 : an >= 4 ? 50 : 100);
  const top = an >= 7 ? y : an >= 4 ? y - height / 2 : y - height;
  const line = !pos && an <= 3 ? '' : !pos && an >= 7 ? ' line:0' : ` line:${pct(Math.min(Math.max(top, 0), Math.max(0, 100 - height)))}`;
  return line + (x === 50 ? '' : ` position:${pct(Math.min(Math.max(x, 0), 100))}`) + (col === 1 ? ' align:start' : col === 0 ? ' align:end' : '');
}

function cue(start: number | undefined, end: number | undefined, raw: string, given = ''): Cue[] {
  const { words, an } = read(raw);
  if (start === undefined || end === undefined || !words) return [];
  return [{ start, end, settings: given || (an ? settings(an, undefined, words) : ''), body: words }];
}

/** What stands before a WebVTT file's first cue. */
function vttHeader(lines: string[]) {
  const n = lines.findIndex((l) => l.includes('-->'));
  const head = n < 0 ? lines : lines.slice(0, n);
  const named = n > 1 && head[n - 1] !== '';
  return (named ? head.slice(0, -1) : head).join('\n').trim();
}

/** WebVTT and SRT: a line with the times, then the words. */
function timed(lines: string[], vtt: boolean) {
  const at = lines.flatMap((l, i) => (TIME_LINE.test(l) ? [i] : []));
  return at.flatMap((i, n) => {
    const t = TIME_LINE.exec(lines[i])!;
    let words = lines.slice(i + 1, at[n + 1] ?? lines.length);
    if (vtt) words = words.slice(0, words.includes('') ? words.indexOf('') : undefined);
    else if (n + 1 < at.length && /^\s*\d*\s*$/.test(words.at(-1) ?? '')) words = words.slice(0, -1);
    const given = vtt ? t[9].trim().replace('align:middle', 'align:center') : '';
    return cue(toMs(t.slice(1, 5)), toMs(t.slice(5, 9)), words.join('\n'), given && ` ${given}`);
  });
}

const sbv = (lines: string[]) => timed(lines.map((l) => (SBV_LINE.test(l.trim()) ? l.trim().replace(/,(?=\d+:)/, ' --> ') : l)), true);

/** {start frame}{end frame}Words|more words, the frame rate in a first line of {1}{1}. */
function microDvd(lines: string[]) {
  let fps = 23.976;
  return lines.flatMap((l) => {
    const m = MICRO_DVD.exec(l.trim());
    if (!m) return [];
    if (m[1] === m[2]) {
      if (+m[3] > 0) fps = +m[3];
      return [];
    }
    const at = (frame: string) => Math.trunc((+frame * 1000) / fps);
    return cue(at(m[1]), at(m[2]), m[3].replace(/\{[a-zA-Z]:[^}]*\}/g, '').replaceAll('|', '\n'));
  });
}

/** Words marked up as XML or HTML: only the line breaks count. */
const plain = (xml: string) => xml.replace(/\s+/g, ' ').replace(/<(?:\w+:)?br\b[^>]*>/gi, '\n').replace(TAG, '');

function ttml(text: string) {
  const attr = (tag: string, name: string) => new RegExp(`(?:^|[\\s:])${name}\\s*=\\s*["']([^"']*)`).exec(tag)?.[1];
  const fps = +(attr(text, 'frameRate') ?? 0) || 30;
  const each: Record<string, number> = { h: 3600000, m: 60000, s: 1000, ms: 1, f: 1000 / fps, t: 1000 / (+(attr(text, 'tickRate') ?? 0) || 1) };
  const at = (t?: string) => {
    if (t === undefined) return undefined;
    const frames = /^(\d+:\d+:\d+):(\d+)/.exec(t);
    if (frames) return ms(frames[1])! + Math.trunc((+frames[2] * 1000) / fps);
    const n = /^([\d.]+)(h|ms|m|s|f|t)$/.exec(t.trim());
    return n ? Math.trunc(+n[1] * each[n[2]]) : ms(t);
  };
  return [...text.matchAll(/<(?:\w+:)?p\b([^>]*)(?<!\/)>([\s\S]*?)<\/(?:\w+:)?p>/g)].flatMap(([, tag, words]) => {
    const start = at(attr(tag, 'begin'));
    const dur = at(attr(tag, 'dur'));
    return cue(start, at(attr(tag, 'end')) ?? (dur === undefined ? undefined : dur + (start ?? 0)), plain(words));
  });
}

/** Each SYNC shows its words until the next one, an empty one clears the screen. */
function sami(text: string) {
  const at = [...text.matchAll(/<sync\s[^>]*?start\s*=\s*["']?(\d+)[^>]*>/gi)];
  return at.flatMap((m, i) => cue(+m[1], +(at[i + 1]?.[1] ?? +m[1] + 4000), plain(text.slice(m.index + m[0].length, at[i + 1]?.index))));
}

function ass(lines: string[]) {
  let section = '';
  let format = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  let styleFormat: string[] = [];
  const styleAlign = new Map<string, number>();
  const res = { playresx: 384, playresy: 288 };
  const cues: Cue[] = [];
  for (const line of lines) {
    const l = line.trim();
    const colon = l.indexOf(':');
    const key = l.slice(0, Math.max(colon, 0)).toLowerCase();
    const rest = l.slice(colon + 1);
    const names = () => rest.split(',').map((x) => x.trim().toLowerCase());
    if (l.startsWith('[')) section = l.toLowerCase();
    else if (section === '[script info]') {
      if ((key === 'playresx' || key === 'playresy') && +rest > 0) res[key] = +rest;
    } else if (section.startsWith('[v4')) {
      if (key === 'format') styleFormat = names();
      if (key !== 'style') continue;
      const align = parseInt(names()[styleFormat.indexOf('alignment')]);
      if (align) styleAlign.set(names()[styleFormat.indexOf('name')], section === '[v4 styles]' ? ssaAlign(align) : align);
    } else if (section === '[events]') {
      if (key === 'format') format = names();
      if (key !== 'dialogue') continue;
      const parts = rest.split(',');
      const get = (k: string) => parts[format.indexOf(k)] ?? '';
      const { words, an, pos } = read(parts.slice(format.length - 1).join(','), true);
      const [start, end] = [ms(get('start')), ms(get('end'))];
      if (start === undefined || end === undefined || !words) continue;
      const at = pos && ([(pos[0] / res.playresx) * 100, (pos[1] / res.playresy) * 100] as [number, number]);
      cues.push({ start, end, settings: settings(an ?? styleAlign.get(get('style').trim().toLowerCase()) ?? 2, at, words), body: words });
    }
  }
  return cues;
}

function finish(header: string, all: Cue[]) {
  // songs whose every letter is a line of its own: a heap of letters ("No!" said during the song stays)
  const short = (c: Cue) => /^[^]{0,2}[^.,!?…。、！？]$/.test(c.body.replace(TAG, ''));
  const letters = new Map<number, string[]>();
  for (const c of all) if (short(c)) letters.set(Math.trunc(c.start / 1000), [...(letters.get(Math.trunc(c.start / 1000)) ?? []), c.body]);
  const heap = (c: Cue) => short(c) && new Set([-1, 0, 1].flatMap((d) => letters.get(Math.trunc(c.start / 1000) + d) ?? [])).size >= 6;
  // signs in several layers, or one line per picture: one is enough
  const last = new Map<string, Cue>();
  const cues: Cue[] = [];
  for (const c of [...all].sort((a, b) => a.start - b.start)) {
    if (c.end <= c.start || heap(c)) continue;
    const same = last.get(c.body);
    if (same && c.start <= same.end + 50) same.end = Math.max(same.end, c.end);
    else (last.set(c.body, c), cues.push(c));
  }
  // where only some cues are bold, those are signs that lost their place: to the top
  const sign = (c: Cue) => /^(?:<[^>]*>)*<b>/.test(c.body) && !c.settings.includes('line:');
  const some = cues.filter(sign).length * 2 < cues.length;
  return `${header}\n\n${cues.map((c) => `${stamp(c.start)} --> ${stamp(c.end)}${c.settings}${some && sign(c) ? ' line:0' : ''}\n${c.body}\n\n`).join('')}`;
}

export function toVtt(raw: string): string {
  const text = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trimStart();
  const lines = text.split('\n');
  if (text.startsWith('WEBVTT')) return finish(vttHeader(lines), timed(lines, true));
  const cues = /^\[events\]/im.test(text)
    ? ass(lines)
    : /^<[^>]*>?[\s\S]{0,2000}?<(?:\w+:)?tt[\s>]|^<(?:\w+:)?tt[\s>]/.test(text)
      ? ttml(text)
      : /<sync\s/i.test(text)
        ? sami(text)
        : MICRO_DVD.test(lines[0])
          ? microDvd(lines)
          : SBV_LINE.test(lines[0].trim())
            ? sbv(lines)
            : timed(lines, false);
  return finish('WEBVTT', cues);
}

/** Older files aren't UTF-8: then they are read as Western European (or UTF-16 when they say so). */
export function decode(bytes: ArrayBuffer | Uint8Array) {
  const b = new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

export interface OwnSubtitle {
  url: string;
  lang: string;
  /** on the server, for everyone */
  id?: string;
}

const LINE_TIMES = /^((?:\d+:)?\d\d:\d\d\.\d{3}) --> ((?:\d+:)?\d\d:\d\d\.\d{3})/gm;
/** When each line of a WebVTT shows, in seconds. */
export const timing = (vtt: string) => [...vtt.matchAll(LINE_TIMES)].map((m) => [ms(m[1])! / 1000, ms(m[2])! / 1000]);
/** The WebVTT with every time `t` (seconds) at `t * scale + shift`. */
export const retime = (vtt: string, shift: number, scale: number) =>
  vtt.replace(LINE_TIMES, (_, a: string, b: string) => [a, b].map((t) => stamp(Math.max(0, Math.round(ms(t)! * scale + shift * 1000)))).join(' --> '));

export const trackOf = (vtt: string, lang: string): OwnSubtitle => ({ url: URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' })), lang });

/** The subtitles admins put on the server for an episode (server/uploads.mjs). */
const serverUrl = (source: string, episode: string, id?: string) => `/ext/anime/${source}/subtitles?${new URLSearchParams({ episode, ...(id && { id }) })}`;
async function ask(url: string, init?: RequestInit) {
  const res = await fetch(url, init);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `HTTP ${res.status}`);
  return data;
}
export const serverSubtitles = async (source: string, episode: string): Promise<OwnSubtitle[]> =>
  (await ask(serverUrl(source, episode))).map((s: { id: string; name: string }) => ({ id: s.id, lang: s.name, url: serverUrl(source, episode, s.id) }));
/** `id`: in place of that one. */
export async function saveSubtitle(source: string, episode: string, s: OwnSubtitle, id?: string): Promise<OwnSubtitle> {
  const vtt = await (await fetch(s.url)).text();
  return { ...s, id: (await ask(serverUrl(source, episode), { method: 'POST', body: JSON.stringify({ name: s.lang, vtt, id }) })).id };
}
/** An address a TV can get them from: it has no sign-in. */
export async function subtitleForTv(source: string, s: OwnSubtitle, shift: number) {
  const r = await fetch(s.url);
  if (!r.ok) throw new Error("Those subtitles couldn't be loaded");
  return `/ext/anime/${source}/${(await ask(`/ext/anime/${source}/subtitles?cast=1`, { method: 'POST', body: JSON.stringify({ vtt: await r.text(), shift }) })).url}`;
}
export const removeSubtitle = (source: string, episode: string, id: string) => ask(serverUrl(source, episode, id), { method: 'DELETE' });

/** Reads the file into a track for the player. */
export async function readSubtitleFile(file: File): Promise<OwnSubtitle> {
  if (file.size > 10 * 1024 * 1024) throw new Error('That file is too big for subtitles');
  const vtt = toVtt(decode(await file.arrayBuffer()));
  if (!vtt.includes('-->')) throw new Error('No subtitles found in that file. It takes .srt, .ass, .ssa, .vtt, .ttml, .smi, .sbv and text .sub files.');
  return trackOf(vtt, file.name.replace(/\.[^.]+$/, '').slice(0, 60));
}
