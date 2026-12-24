// What AniList knows that sources don't: a season's anime, exact air times, trailers, characters and voice actors.
//   GET /__anilist/season?year=2026&season=WINTER   { items: [show] }  the season's most popular (150 at most)
//   GET /__anilist/airing                           { items: [{ at, episode, id, title, names }] }  what airs from two days
//                                                   ago to a week from now; the website matches its library to it by name
//   GET /__anilist/series?kind=anime|manga&title=<title>   { show: null | { …show, characters } }
// AniList gets a series' title when someone opens its page, never whose. Answers are kept in memory (KEEP), and an old
// one is better than none when AniList is busy or down.
import { fold } from './covergame.mjs';

const API = process.env.ANILIST_API ?? 'https://graphql.anilist.co';
const HOUR = 3600e3;
const KEEP = { season: 6 * HOUR, airing: HOUR, series: 24 * HOUR };
const MAX_KEPT = 1000;
const PER_PAGE = 50;
export const SEASONS = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];

const SHOW = `id siteUrl format episodes chapters status genres averageScore popularity description(asHtml: false)
  title { userPreferred romaji english native } synonyms coverImage { large } trailer { id site }
  nextAiringEpisode { airingAt episode } studios(isMain: true) { nodes { name } }`;
const Q_SEASON = `query ($s: MediaSeason, $y: Int, $p: Int) { Page(page: $p, perPage: ${PER_PAGE}) { pageInfo { hasNextPage }
  media(season: $s, seasonYear: $y, type: ANIME, isAdult: false, sort: POPULARITY_DESC) { ${SHOW} } } }`;
const Q_AIRING = `query ($a: Int, $b: Int, $p: Int) { Page(page: $p, perPage: ${PER_PAGE}) { pageInfo { hasNextPage }
  airingSchedules(airingAt_greater: $a, airingAt_lesser: $b, sort: TIME) { airingAt episode media { id isAdult title { userPreferred romaji english native } synonyms } } } }`;
const Q_SERIES = `query ($q: String, $t: MediaType) { Page(perPage: 5) { media(search: $q, type: $t, format_not: NOVEL) { ${SHOW} isAdult
  characters(sort: [ROLE, RELEVANCE], perPage: 12) { edges { role node { name { userPreferred } image { medium } }
    voiceActors(language: JAPANESE) { name { userPreferred } image { medium } siteUrl } } } } } }`;

async function ask(query, variables) {
  const r = await fetch(API, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15_000),
  });
  if (r.status === 429) throw new Error('AniList is busy: try again in a minute');
  if (!r.ok) throw new Error(`AniList answered ${r.status}`);
  return (await r.json()).data?.Page ?? {};
}

/** every page of a list, up to `max` */
async function pages(query, variables, field, max) {
  const out = [];
  for (let p = 1; p <= max; p++) {
    const page = await ask(query, { ...variables, p });
    out.push(...(page[field] ?? []));
    if (!page.pageInfo?.hasNextPage) break;
  }
  return out;
}

/** AniList's descriptions have a little HTML in them */
export const plain = (s) =>
  String(s ?? '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
const namesOf = (m) => [...new Set([...Object.values(m.title ?? {}), ...(m.synonyms ?? [])].filter(Boolean).map(fold))].filter(Boolean);

const showOf = (m) => ({
  id: m.id,
  url: m.siteUrl,
  title: m.title.userPreferred,
  english: m.title.english && m.title.english !== m.title.userPreferred ? m.title.english : null,
  names: namesOf(m),
  cover: m.coverImage?.large ?? null,
  format: m.format,
  episodes: m.episodes ?? null,
  status: m.status,
  genres: m.genres ?? [],
  score: m.averageScore ?? null,
  studio: m.studios?.nodes?.[0]?.name ?? null,
  description: plain(m.description),
  trailer: m.trailer?.site === 'youtube' && /^[\w-]{6,20}$/.test(m.trailer.id) ? m.trailer.id : null,
  next: m.nextAiringEpisode ? { at: m.nextAiringEpisode.airingAt * 1000, episode: m.nextAiringEpisode.episode } : null,
});

/** a source's title without what sources add to it: "Show (Dub)" -> "Show" */
export const bare = (t) => t.replace(/\s*[([](?:dub(?:bed)?|sub(?:bed)?|uncensored|official|tv)[)\]]/gi, '').trim();

const LOOK = {
  season: async ({ year, season }) => (await pages(Q_SEASON, { s: season, y: year }, 'media', 3)).map(showOf),
  airing: async () => {
    const now = Math.floor(Date.now() / 1000);
    const list = await pages(Q_AIRING, { a: now - 2 * 86400, b: now + 7 * 86400 }, 'airingSchedules', 10);
    return list.filter((x) => x.media && !x.media.isAdult).map((x) => ({ at: x.airingAt * 1000, episode: x.episode, id: x.media.id, title: x.media.title.userPreferred, names: namesOf(x.media) }));
  },
  series: async ({ kind, title }) => {
    const wanted = fold(title);
    // its best guess can be another series: only one that really has this name
    const m = ((await ask(Q_SERIES, { q: title, t: kind === 'anime' ? 'ANIME' : 'MANGA' })).media ?? []).find((x) => namesOf(x).includes(wanted));
    if (!m) return null;
    const characters = (m.characters?.edges ?? []).map((e) => ({
      name: e.node?.name?.userPreferred ?? '',
      image: e.node?.image?.medium ?? null,
      main: e.role === 'MAIN',
      voice: e.voiceActors?.[0] ? { name: e.voiceActors[0].name.userPreferred, image: e.voiceActors[0].image?.medium ?? null, url: e.voiceActors[0].siteUrl } : null,
    }));
    return { ...showOf(m), characters: characters.filter((c) => c.name) };
  },
};

const kept = new Map(); // key -> { at, value, asking }
async function look(what, key, args) {
  const k = `${what}:${key}`;
  let e = kept.get(k);
  if (e && 'value' in e && Date.now() - e.at < KEEP[what]) return e.value;
  if (!e) {
    if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value);
    kept.set(k, (e = { at: 0 }));
  }
  e.asking ??= LOOK[what](args)
    .then((value) => Object.assign(e, { at: Date.now(), value }))
    .finally(() => (e.asking = null));
  try {
    await e.asking;
  } catch (err) {
    if (!('value' in e)) {
      kept.delete(k);
      throw err;
    }
    console.warn('anilist:', err.message);
  }
  return e.value;
}

function send(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

export async function handleAniList(req, res, path) {
  if (req.method !== 'GET') return send(res, 405, { error: 'Method not allowed' });
  const q = new URL(req.url, 'http://localhost').searchParams;
  try {
    if (path === '/__anilist/airing') return send(res, 200, { items: await look('airing', '', {}) });
    if (path === '/__anilist/season') {
      const year = Number(q.get('year'));
      const season = q.get('season');
      if (!SEASONS.includes(season) || !(Number.isInteger(year) && year >= 1950 && year <= new Date().getFullYear() + 2)) return send(res, 400, { error: 'Which season?' });
      return send(res, 200, { items: await look('season', `${year}-${season}`, { year, season }) });
    }
    if (path === '/__anilist/series') {
      const kind = q.get('kind') === 'manga' ? 'manga' : 'anime';
      const title = bare((q.get('title') ?? '').trim().slice(0, 300));
      if (!fold(title)) return send(res, 400, { error: 'Which series?' });
      return send(res, 200, { show: await look('series', `${kind}:${fold(title)}`, { kind, title }) });
    }
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    return send(res, 502, { error: e.name === 'TimeoutError' ? "AniList didn't answer" : e.message });
  }
}
