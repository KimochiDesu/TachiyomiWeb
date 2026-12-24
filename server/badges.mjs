// Badges on a profile, counted from the account's synced library (so what's read in the app counts too), and shown to
// everyone on the server: only how many, never what.
//   GET /__social/badges/<userId>  { badges: [{ id, name, what, have, level, levels, next, art }] }, art: server/badgeart.mjs
import { badgeArt } from './badgeart.mjs';
import { storeFor } from './sync.mjs';

const DAY = 864e5;
const KEEP = 5 * 60e3;
const BADGES = [
  { id: 'chapters', name: 'Reader', what: 'chapters read', levels: [100, 1000, 5000, 20000] },
  { id: 'episodes', name: 'Watcher', what: 'episodes watched', levels: [50, 250, 1000, 5000] },
  { id: 'streak', name: 'On a roll', what: 'days in a row', levels: [7, 30, 100, 365] },
  { id: 'finished', name: 'Finisher', what: 'series finished', levels: [5, 25, 100, 300] },
  { id: 'library', name: 'Collector', what: 'series in the library', levels: [25, 100, 300, 1000] },
  { id: 'covers', name: 'Cover expert', what: 'covers guessed', levels: [5, 25, 100, 300] },
];
const COMPLETED = 2; // Tachiyomi's status

/** What the badges count, from a library's records. */
export function countLibrary(records) {
  const n = { chapters: 0, episodes: 0, streak: 0, finished: 0, library: 0 };
  const done = new Map(); // series id -> everything read or seen so far
  const days = new Set();
  const favorites = [];
  // shortcut: days are the server's, not each person's time zone; send the zone along if that matters
  const day = (t) => days.add(Math.floor((t - new Date(t).getTimezoneOffset() * 6e4) / DAY));
  for (const { t, d } of records) {
    if (!d) continue;
    if (t === 'chapters' || t === 'episodes') {
      const id = d.mangaId ?? d.animeId;
      const yes = !!(d.read ?? d.seen);
      if (yes) n[t]++;
      done.set(id, yes && (done.get(id) ?? true));
    } else if (t === 'history' && d.lastRead > 0) day(d.lastRead);
    else if (t === 'animeHistory' && d.lastWatched > 0) day(d.lastWatched);
    else if ((t === 'manga' || t === 'anime') && d.favorite === 1) favorites.push(d);
  }
  n.library = favorites.length;
  n.finished = favorites.filter((d) => (d.custom?.status ?? d.status) === COMPLETED && done.get(d.id)).length;
  for (const d of days) {
    if (days.has(d - 1)) continue;
    let k = 1;
    while (days.has(d + k)) k++;
    n.streak = Math.max(n.streak, k);
  }
  return n;
}

const kept = new Map(); // account -> { at, n }
export function badgesOf(name, covers = 0) {
  let k = kept.get(name);
  if (!k || Date.now() - k.at > KEEP) kept.set(name, (k = { at: Date.now(), n: countLibrary(storeFor(name).records.values()) }));
  const n = { ...k.n, covers };
  return BADGES.map((b) => {
    const level = b.levels.filter((x) => n[b.id] >= x).length;
    return { ...b, have: n[b.id], level, next: b.levels[level] ?? null, art: badgeArt(b.id, level) };
  });
}
