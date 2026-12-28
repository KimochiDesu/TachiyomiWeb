// A subtitle file of your own in the player: browsers show only WebVTT, so SRT and ASS/SSA are turned into it here
// (the extensions' ones are by the runner: Subtitles.kt).
const pad = (n: number, w = 2) => String(n).padStart(w, '0');

function clean(raw: string) {
  return raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function fromSrt(text: string) {
  const out = ['WEBVTT', ''];
  for (const block of text.trim().split(/\n{2,}/)) {
    const lines = block.split('\n');
    const at = lines.findIndex((l) => l.includes('-->'));
    if (at < 0) continue;
    const time = lines[at].replace(/(\d{1,2}):(\d{2}):(\d{2})[,.](\d{1,3})/g, (_, h, m, s, ms) => `${pad(+h)}:${m}:${s}.${ms.padEnd(3, '0')}`);
    // SRT files carry ASS position tags at times
    const words = lines.slice(at + 1).join('\n').replace(/\{\\[^}]*\}/g, '');
    if (words.trim()) out.push(time, words, '');
  }
  return out.join('\n');
}

function assTime(t: string) {
  const [h = '0', m = '0', s = '0'] = t.trim().split(':');
  const ms = Math.round(parseFloat(s) * 1000);
  return `${pad(+h)}:${pad(+m)}:${pad(Math.floor(ms / 1000))}.${pad(ms % 1000, 3)}`;
}

function fromAss(text: string) {
  let format = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  let events = false;
  const seen = new Set<string>();
  const cues: { start: string; cue: string }[] = [];
  for (const line of text.split('\n')) {
    const l = line.trim();
    if (l.startsWith('[')) events = /^\[events\]/i.test(l);
    else if (events && /^format:/i.test(l)) format = l.slice(7).split(',').map((x) => x.trim().toLowerCase());
    else if (events && /^dialogue:/i.test(l)) {
      const parts = l.slice(9).split(',');
      const get = (k: string) => parts[format.indexOf(k)] ?? '';
      const raw = parts.slice(format.indexOf('text')).join(',');
      if (/\\p[1-9]/.test(raw)) continue; // a drawing, not words
      const words = raw
        .replace(/\{[^}]*\}/g, '')
        .replace(/\\[Nn]/g, '\n')
        .replace(/\\h/g, ' ')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .split('\n')
        .map((x) => x.trim())
        .filter(Boolean)
        .join('\n');
      if (!words) continue;
      const start = assTime(get('start'));
      const cue = `${start} --> ${assTime(get('end'))}${/\\an[789]/.test(raw) ? ' line:0' : ''}\n${words}\n`;
      // signs are often several layers with the same words
      if (!seen.has(cue)) (seen.add(cue), cues.push({ start, cue }));
    }
  }
  return `WEBVTT\n\n${cues.sort((a, b) => (a.start < b.start ? -1 : a.start > b.start ? 1 : 0)).map((c) => c.cue).join('\n')}`;
}

/** "m 0 0 l 57 0 57 8 0 8": a box behind a sign that a converter upstream kept as words. */
const DRAWING = /^m\s+-?[\d.]+\s+-?[\d.]+(\s+([mnlbspc]|-?[\d.]+))*$/i;

/** A cue with no place of its own, whose words start in bold. */
const BOLD = /(-->[ \t]*[\d:.]+)[ \t]*(\n(?:<[^>]*>)*<b>)/;

/**
 * Leaves out cues that are only a drawing, and cues repeated with the same time and words; ASS's own space and line
 * break become a space, and signs (the bold cues, where only some are) go to the top (as Subtitles.kt).
 */
function cleanCues(vtt: string) {
  const seen = new Set<string>();
  const blocks = vtt
    .replace(/(\\[hN])+/g, ' ')
    .split(/\n{2,}/)
    .filter((block) => {
      const lines = block.split('\n');
      const at = lines.findIndex((l) => l.includes('-->'));
      if (at < 0) return true;
      const words = lines.slice(at + 1).map((l) => l.replace(/<[^>]*>/g, '').trim()).filter(Boolean);
      if (words.length && words.every((w) => DRAWING.test(w))) return false;
      const cue = lines.slice(at).join('\n');
      return !seen.has(cue) && !!seen.add(cue);
    });
  const some = blocks.filter((b) => BOLD.test(b)).length * 2 < blocks.filter((b) => b.includes('-->')).length;
  return blocks.map((b) => (some ? b.replace(BOLD, '$1 line:0$2') : b)).join('\n\n');
}

export function toVtt(raw: string): string {
  const text = clean(raw);
  if (/^\s*WEBVTT/.test(text)) return cleanCues(text.trimStart());
  return /^\s*\[(script info|v4\+? styles|events)\]/im.test(text) ? fromAss(text) : cleanCues(fromSrt(text));
}

/** Older files aren't UTF-8: then they are read as Western European (or UTF-16 when they say so). */
function decode(bytes: ArrayBuffer) {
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
}

/** Reads the file into a track for the player. */
export async function readSubtitleFile(file: File): Promise<OwnSubtitle> {
  if (file.size > 10 * 1024 * 1024) throw new Error('That file is too big for subtitles');
  const vtt = toVtt(decode(await file.arrayBuffer()));
  if (!vtt.includes('-->')) throw new Error('No subtitles found in that file. It takes .srt, .ass, .ssa and .vtt files.');
  return { url: URL.createObjectURL(new Blob([vtt], { type: 'text/vtt' })), lang: file.name.replace(/\.[^.]+$/, '').slice(0, 60) };
}
