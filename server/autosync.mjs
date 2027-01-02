// Moves subtitles into time with a video, for the website's and the app's player: POST /ext/anime/<source>/autosync
// { own: [[start, end], …], refs: [[[start, end], …], …], stream? } (seconds) -> { shift, scale, with }.
// A line at t belongs at t * scale + shift. It compares when lines show with another subtitle of the same video, which is
// quick and exact in any language, or else with when there are voices in the sound (needs ffmpeg).
//
// shortcut: one shift for the whole video. Subtitles made for a TV broadcast, with other breaks in the middle, fit only up
// to the first of those; look for a shift per part when that comes up.
import { soundLevels, canConvert } from './convert.mjs';

/** seconds in a step of the comparison */
export const STEP = 0.05;
const MAX_SHIFT = 120;
/** films run at 23.976, 24 or 25 pictures a second, and subtitles made for another one drift */
const SCALES = [1, 25 / 23.976, 23.976 / 25, 25 / 24, 24 / 25, 24 / 23.976, 23.976 / 24];
/** how far the best place must stand out from the others */
const SURE = 6;

/** What's around it taken away (10 s on each side), so loud and quiet parts count the same. */
function even(levels) {
  const sum = new Float64Array(levels.length + 1);
  levels.forEach((v, i) => (sum[i + 1] = sum[i] + v));
  const w = Math.round(10 / STEP);
  return levels.map((v, i) => {
    const a = Math.max(0, i - w), b = Math.min(levels.length, i + w + 1);
    return v - (sum[b] - sum[a]) / (b - a);
  });
}

/** Where `cues` fit best on `signal` (a value per STEP, high where there's talking): { shift, scale, sure }, or null. */
export function fit(cues, signal) {
  const n = signal.length;
  const mean = signal.reduce((a, b) => a + b, 0) / n;
  const sum = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) sum[i + 1] = sum[i] + signal[i] - mean;
  const most = Math.round(MAX_SHIFT / STEP);
  let best = null;
  for (const scale of SCALES) {
    const at = cues.map(([a, b]) => [Math.round((a * scale) / STEP), Math.round((b * scale) / STEP)]);
    const scores = new Float64Array(2 * most + 1);
    for (let s = -most; s <= most; s++) {
      let total = 0, count = 0;
      for (const [a, b] of at) {
        const from = Math.min(n, Math.max(0, a + s)), to = Math.min(n, Math.max(0, b + s));
        total += sum[to] - sum[from];
        count += to - from;
      }
      // nearly nothing left on the video is no fit
      scores[s + most] = count > 200 ? total / Math.sqrt(count) : 0;
    }
    let top = 0;
    for (let i = 1; i < scores.length; i++) if (scores[i] > scores[top]) top = i;
    // how it does everywhere else
    const far = scores.filter((_, i) => Math.abs(i - top) > 3 / STEP);
    const m = far.reduce((a, b) => a + b, 0) / far.length;
    const sd = Math.sqrt(far.reduce((a, b) => a + (b - m) ** 2, 0) / far.length) || 1;
    const found = { shift: (top - most) * STEP, scale, score: scores[top], sure: (scores[top] - m) / sd };
    // another speed only when it's clearly better
    if (!best || found.score > best.score * (best.scale === 1 ? 1.03 : 1)) best = found;
  }
  return best;
}

const signalOf = (cues) => {
  const out = new Float64Array(Math.ceil(Math.max(...cues.map((c) => c[1])) / STEP) + 1);
  for (const [a, b] of cues) out.fill(1, Math.round(a / STEP), Math.round(b / STEP));
  return out;
};

const DAY = 86_400;
const timing = (x) => {
  if (!Array.isArray(x) || x.length > 20_000) return [];
  return x.filter((c) => Array.isArray(c) && c.length === 2 && c.every((t) => Number.isFinite(t) && t >= 0 && t < DAY) && c[1] > c[0] && c[1] - c[0] < 60);
};

/** The timing in WebVTT, for the subtitles the server finds itself. */
export const vttTiming = (vtt) =>
  [...vtt.matchAll(/^(?:(\d+):)?(\d\d):(\d\d\.\d{3}) --> (?:(\d+):)?(\d\d):(\d\d\.\d{3})/gm)].map(([, h, m, s, h2, m2, s2]) => [(h ?? 0) * 3600 + m * 60 + +s, (h2 ?? 0) * 3600 + m2 * 60 + +s2]);

let listening = 0;
/** `sound`: what ffmpeg can open for the sound, with its options, or null. */
export async function autosync(body, sound) {
  const own = timing(body?.own);
  if (own.length < 10) return { error: 'These subtitles have too few lines to compare' };
  const refs = (Array.isArray(body.refs) ? body.refs.slice(0, 6) : []).map(timing).filter((r) => r.length >= 10);
  const done = (r, how) => ({ shift: Math.round(r.shift * 100) / 100, scale: r.scale, with: how });
  const found = refs.map((r) => fit(own, signalOf(r))).sort((a, b) => b.sure - a.sure)[0];
  if (found?.sure >= SURE) return done(found, 'subtitles');
  if (!sound || !(await canConvert())) {
    return { error: refs.length ? "These don't line up with the video's other subtitles" : 'This video has no other subtitles to compare with' };
  }
  if (listening >= 2) return { error: 'The server is busy. Try again in a minute' };
  listening++;
  try {
    const levels = await soundLevels(sound, STEP);
    if (levels.length * STEP < 60) return { error: "The server couldn't listen to this video" };
    const heard = fit(own, even(levels));
    return heard.sure >= SURE ? done(heard, 'sound') : { error: "Couldn't tell where these subtitles belong: they may be for another video" };
  } finally {
    listening--;
  }
}
