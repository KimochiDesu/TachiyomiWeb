// Guess the cover: a series from the libraries here whose cover everyone in a chat guesses (server/social.mjs runs it).
// Whose library it came from is never said, and series marked as adult are left out.
// Guess the character: the same with one of the main characters of such a series, from AniList (it gets the title only).
import { lookSeries } from './anilist.mjs';
import { imageType } from './account.mjs';
import { runnerCover, safeSources } from './runner.mjs';
import { storeFor } from './sync.mjs';
import { listUsers } from './users.mjs';
import { nsfwTest } from './nsfw.mjs';

const ADULT = /hentai|adult|smut|ecchi|mature|erotic|porn|18\+|nsfw|gore|lolicon|shotacon/i;
// sources marked 18+ have everything (MangaDex too), and tag adult series in their own words: from those, only what has one of these
const MAINSTREAM = /sh(o|ou|ō)nen|sh(o|ou|ō)jo|seinen|josei|action|adventure|martial arts|sports|isekai/i;
export const fold = (s) => String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** a title without its subtitle: "Mashle: Magic and Muscles" -> "Mashle" */
const mainPart = (t) => t.split(/\s*(?::|\(|\[|\s[-–—~]\s)/)[0];

function distance(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Whether a message is the title: the whole or without its subtitle, one typo allowed for every six letters. */
export function isTitle(guess, title) {
  const g = fold(guess);
  if (!g || g.length > 200) return false;
  return [title, mainPart(title)].map(fold).some((t) => t.length >= 2 && (g === t || distance(g, t) <= Math.floor(t.length / 6)));
}

/** "One Piece" -> "O__ P____" */
export const hintOf = (title) => title.replace(/(?<=[\p{L}\p{N}])[\p{L}\p{N}]/gu, '_');

/** The address on the source's site: the website keeps covers as /ext/…/cover?url=<it>. */
const coverUrl = (u) => (u.startsWith('/ext/') ? new URL(u, 'http://x').searchParams.get('url') : /^https?:/.test(u) ? u : null);

/** Whether a message is a character: the whole name in either order, or one of its names ("Luffy"). */
export function isName(guess, name) {
  const parts = fold(name).split(' ');
  return [name, [...parts].reverse().join(' '), ...parts.filter((p) => p.length >= 3)].some((n) => isTitle(guess, n));
}

/** what can be shown to everyone, of all libraries: [{ kind, sourceId, title, url }] */
async function showable() {
  const safe = await safeSources();
  const all = new Map();
  for (const u of listUsers()) {
    const nsfw = nsfwTest(u.name);
    for (const { t, d } of storeFor(u.name).records.values()) {
      if ((t !== 'manga' && t !== 'anime') || d?.favorite !== 1 || !d.thumbnailUrl || !d.title || nsfw(d, t)) continue;
      const genres = (d.genres ?? []).join(',');
      if (!genres || ADULT.test(genres) || ADULT.test(d.title) || (!safe.has(String(d.sourceId)) && !MAINSTREAM.test(genres))) continue;
      const title = d.title.trim();
      const url = coverUrl(d.thumbnailUrl);
      if (url && title.length <= 70 && /\p{Script=Latin}{2}/u.test(title)) all.set(`${t}:${fold(title)}`, { kind: t, sourceId: d.sourceId, title, url });
    }
  }
  return [...all.values()];
}

const AVATARS = 's4.anilist.co';
/** { title, from, body, type }: a main character and the series they're from, or null when there's none to show. */
export async function pickCharacter() {
  const pool = await showable();
  // titles AniList doesn't know, and characters without a picture: a few tries
  for (let i = 0; i < 8 && pool.length; i++) {
    const [s] = pool.splice(Math.floor(Math.random() * pool.length), 1);
    const show = await lookSeries(s.kind, s.title);
    const main = (show?.characters ?? []).filter((c) => c.main && c.portrait && !c.portrait.endsWith('/default.jpg') && URL.parse(c.portrait)?.host === (process.env.ANILIST_IMAGES ?? AVATARS));
    if (!main.length || show.genres.some((g) => ADULT.test(g))) continue;
    const c = main[Math.floor(Math.random() * main.length)];
    const r = await fetch(c.portrait, { signal: AbortSignal.timeout(15_000) }).catch(() => null);
    const body = r?.ok ? Buffer.from(await r.arrayBuffer()) : null;
    const type = body?.length && imageType(body);
    if (type) return { title: c.name, from: show.title, body, type };
  }
  return null;
}

/** { title, body, type }: a random series and its cover, or null when there's none to show. `not`: titles to leave out. */
export async function pickCover(not = []) {
  const all = await showable();
  const fresh = all.filter((s) => !not.includes(s.title));
  const pool = fresh.length ? fresh : all;
  // a site can be down: a few tries
  for (let i = 0; i < 5 && pool.length; i++) {
    const [s] = pool.splice(Math.floor(Math.random() * pool.length), 1);
    const c = await runnerCover(s.kind, s.sourceId, s.url).catch(() => null);
    const type = c?.body?.length && imageType(c.body);
    if (type) return { title: s.title, body: c.body, type };
  }
  return null;
}
