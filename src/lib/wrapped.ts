// A year in review ("wrapped"): what was read and watched in a year, from the history on this device, and a picture
// of it to save or send in Social. History keeps one row per chapter or episode (when it was last opened), so each
// counts once, in the year it was last opened. The app counts the same way (TwWrapped.kt).
import { db } from '../db';
import { formatDuration } from './format';
import { coverRef } from './images';
import { proxied } from './net';
import { readHistory, watchHistory } from './nsfw';

const DAY = 86_400_000;
const TOP = 5;
export const MONTHS = Array.from({ length: 12 }, (_, i) => new Date(2024, i, 1).toLocaleDateString([], { month: 'short' }));
const dayOf = (t: number) => Math.floor((t - new Date(t).getTimezoneOffset() * 60_000) / DAY);

export interface TopSeries {
  kind: 'manga' | 'anime';
  id: string;
  title: string;
  cover?: string;
  /** chapters or episodes */
  count: number;
  ms: number;
}

/** Monday to Sunday, in your language */
export const WEEKDAYS = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString([], { weekday: 'short' }));

export interface Wrapped {
  /** "2026", or "week" */
  name: string;
  /** the first day of it */
  from: number;
  chapters: number;
  episodes: number;
  series: number;
  readMs: number;
  watchMs: number;
  days: number;
  streak: number;
  /** chapters and episodes together: for each month from January, or for each day from Monday */
  bars: number[];
  genres: string[];
  manga: TopSeries[];
  anime: TopSeries[];
}

/** The years with anything in the history, newest first (this year always). */
export async function wrappedYears(): Promise<number[]> {
  const years = new Set([new Date().getFullYear()]);
  for (const h of await readHistory()) if (h.lastRead > 0) years.add(new Date(h.lastRead).getFullYear());
  for (const h of await watchHistory()) if (h.lastWatched > 0) years.add(new Date(h.lastWatched).getFullYear());
  return [...years].sort((a, b) => b - a);
}

/** A year, or the week that many weeks ago (0: this one). */
export async function loadWrapped(what: { year: number } | { week: number }, now = new Date()): Promise<Wrapped> {
  const week = 'week' in what;
  const day = (n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + n).getTime();
  const from = week ? day(-7 * what.week) : new Date(what.year, 0, 1).getTime();
  const to = week ? day(7 - 7 * what.week) : new Date(what.year + 1, 0, 1).getTime();
  const within = (t: number) => t >= from && t < to;
  const read = (await readHistory()).filter((h) => within(h.lastRead));
  const watched = (await watchHistory()).filter((h) => within(h.lastWatched));
  const chapters = await db.chapters.bulkGet(read.map((h) => h.chapterId));
  const episodes = await db.episodes.bulkGet(watched.map((h) => h.episodeId));

  const bars = Array<number>(week ? 7 : 12).fill(0);
  const days = new Set<number>();
  const bySeries = new Map<string, { kind: 'manga' | 'anime'; id: string; count: number; ms: number }>();
  const add = (kind: 'manga' | 'anime', id: string, at: number, done: boolean, ms: number) => {
    days.add(dayOf(at));
    const key = `${kind}|${id}`;
    const s = bySeries.get(key) ?? { kind, id, count: 0, ms: 0 };
    s.ms += ms;
    if (done) {
      s.count++;
      bars[week ? (new Date(at).getDay() + 6) % 7 : new Date(at).getMonth()]++;
    }
    bySeries.set(key, s);
  };
  let chapterCount = 0;
  let episodeCount = 0;
  let readMs = 0;
  let watchMs = 0;
  read.forEach((h, i) => {
    const done = !!chapters[i]?.read;
    if (done) chapterCount++;
    readMs += h.timeRead;
    add('manga', h.mangaId, h.lastRead, done, h.timeRead);
  });
  watched.forEach((h, i) => {
    const e = episodes[i];
    const ms = (e ? (e.seen ? e.totalSeconds || e.lastSecondSeen : e.lastSecondSeen) : 0) * 1000;
    if (e?.seen) episodeCount++;
    watchMs += ms;
    add('anime', h.animeId, h.lastWatched, !!e?.seen, ms);
  });

  let streak = 0;
  for (const d of days) {
    if (days.has(d - 1)) continue;
    let n = 1;
    while (days.has(d + n)) n++;
    streak = Math.max(streak, n);
  }

  // titles, covers and genres of the series with something finished
  const all = [...bySeries.values()].filter((s) => s.count > 0).sort((a, b) => b.count - a.count || b.ms - a.ms);
  const genres = new Map<string, { name: string; n: number }>();
  const top: TopSeries[] = [];
  for (const s of all) {
    const m = s.kind === 'manga' ? await db.manga.get(s.id) : undefined;
    const rec = m ?? (s.kind === 'anime' ? await db.anime.get(s.id) : undefined);
    if (!rec) continue;
    top.push({ ...s, title: m?.custom?.title || rec.title, cover: m ? coverRef(m) : rec.thumbnailUrl });
    for (const g of new Set((rec.genres ?? []).map((x) => x.trim()).filter(Boolean))) {
      const k = g.toLowerCase();
      const e = genres.get(k) ?? { name: g, n: 0 };
      e.n++;
      genres.set(k, e);
    }
  }
  return {
    name: week ? 'week' : String(what.year),
    from,
    chapters: chapterCount,
    episodes: episodeCount,
    series: all.length,
    readMs,
    watchMs,
    days: days.size,
    streak,
    bars,
    genres: [...genres.values()].sort((a, b) => b.n - a.n || a.name.localeCompare(b.name)).slice(0, TOP).map((g) => g.name),
    manga: top.filter((s) => s.kind === 'manga').slice(0, TOP),
    anime: top.filter((s) => s.kind === 'anime').slice(0, TOP),
  };
}

export const countText = (s: TopSeries) => {
  const what = s.kind === 'anime' ? 'episode' : 'chapter';
  return `${s.count.toLocaleString()} ${what}${s.count === 1 ? '' : 's'}`;
};

/** The month or day with the most, or null when there's nothing. */
export function busiest(w: Wrapped): number | null {
  const max = Math.max(...w.bars);
  return max > 0 ? w.bars.indexOf(max) : null;
}

// ---------- the picture ----------

async function loadCover(ref: string | undefined): Promise<ImageBitmap | null> {
  if (!ref) return null;
  try {
    if (ref.startsWith('idb-cover:')) {
      const c = await db.covers.get(ref.slice(10));
      return c?.blob ? await createImageBitmap(c.blob) : null;
    }
    const url = proxied(ref);
    if (!url) return null;
    const r = await fetch(url, { signal: AbortSignal.timeout(10_000) });
    return r.ok ? await createImageBitmap(await r.blob()) : null;
  } catch {
    return null; // drawn without its cover
  }
}

/** The year or week as a 1080 × 1350 picture, in the site's colors. Series in `hidden` are left out of it. */
export async function wrappedPicture(w: Wrapped, hidden: Set<string>): Promise<Blob> {
  const W = 1080;
  const H = 1350;
  const PAD = 72;
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => css.getPropertyValue(`--${name}`).trim();
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  const font = (size: number, weight = 400) => (g.font = `${weight} ${size}px Roboto, "Segoe UI", system-ui, sans-serif`);
  /** one line, cut with … when it doesn't fit */
  const text = (s: string, x: number, y: number, max: number) => {
    let t = s;
    if (g.measureText(t).width > max) {
      const chars = [...s];
      while (chars.length && g.measureText(chars.join('') + '…').width > max) chars.pop();
      t = chars.join('').trimEnd() + '…';
    }
    g.fillText(t, x, y);
  };

  g.fillStyle = color('background');
  g.fillRect(0, 0, W, H);
  g.fillStyle = color('primary');
  font(34, 500);
  text('Tachiyomi Web', PAD, 100, W - 2 * PAD);
  g.fillStyle = color('on-surface');
  font(96, 700);
  text(`My ${w.name}`, PAD, 200, W - 2 * PAD);

  // the numbers, two by two
  const stats: [string, string][] = [];
  if (w.chapters || !w.episodes) stats.push([w.chapters.toLocaleString(), w.chapters === 1 ? 'chapter read' : 'chapters read']);
  if (w.episodes) stats.push([w.episodes.toLocaleString(), w.episodes === 1 ? 'episode watched' : 'episodes watched']);
  const both = w.readMs > 0 && w.watchMs > 0;
  stats.push([formatDuration(w.readMs + w.watchMs), both ? 'reading and watching' : w.watchMs > 0 ? 'watching' : 'reading']);
  stats.push([w.streak.toLocaleString(), w.streak === 1 ? 'day streak' : 'days in a row']);
  if (stats.length < 4) stats.push([w.series.toLocaleString(), 'series']);
  const gap = 24;
  const bw = (W - 2 * PAD - gap) / 2;
  const bh = 144;
  const top0 = 244;
  stats.forEach(([value, label], i) => {
    const x = PAD + (i % 2) * (bw + gap);
    const y = top0 + Math.floor(i / 2) * (bh + gap);
    g.fillStyle = color('surface-container-high');
    g.beginPath();
    g.roundRect(x, y, bw, bh, 28);
    g.fill();
    g.fillStyle = color('primary');
    font(56, 700);
    text(value, x + 32, y + 74, bw - 64);
    g.fillStyle = color('on-surface-variant');
    font(28);
    text(label, x + 32, y + 116, bw - 64);
  });

  // the top series, manga and anime together
  const top = [...w.manga, ...w.anime]
    .filter((s) => !hidden.has(s.id))
    .sort((a, b) => b.count - a.count || b.ms - a.ms)
    .slice(0, TOP);
  const covers = await Promise.all(top.map((s) => loadCover(s.cover)));
  let y = top0 + 2 * (bh + gap) + 48;
  if (top.length) {
    g.fillStyle = color('on-surface');
    font(40, 700);
    text('Top series', PAD, y, W - 2 * PAD);
    y += 28;
    const cw = 78;
    const ch = 110;
    top.forEach((s, i) => {
      g.save();
      g.beginPath();
      g.roundRect(PAD, y, cw, ch, 12);
      g.clip();
      g.fillStyle = color('surface-container-high');
      g.fillRect(PAD, y, cw, ch);
      const c = covers[i];
      if (c) {
        const k = Math.max(cw / c.width, ch / c.height);
        g.drawImage(c, PAD + (cw - c.width * k) / 2, y + (ch - c.height * k) / 2, c.width * k, c.height * k);
      }
      g.restore();
      g.fillStyle = color('on-surface');
      font(34, 500);
      text(s.title, PAD + cw + 28, y + 48, W - 2 * PAD - cw - 28);
      g.fillStyle = color('on-surface-variant');
      font(27);
      text(countText(s), PAD + cw + 28, y + 88, W - 2 * PAD - cw - 28);
      y += ch + 14;
    });
  }
  if (w.genres.length) {
    g.fillStyle = color('on-surface-variant');
    font(28);
    text(w.genres.join(' · '), PAD, H - 44, W - 2 * PAD);
  }
  covers.forEach((c) => c?.close());
  return await new Promise((ok, fail) => canvas.toBlob((b) => (b ? ok(b) : fail(new Error("Couldn't make the picture"))), 'image/png'));
}
