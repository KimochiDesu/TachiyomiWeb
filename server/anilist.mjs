// What AniList knows that sources don't: a season's anime, exact air times, trailers, characters and voice actors.
//   GET /__anilist/season?year=2026&season=WINTER   { items: [show] }  the season's most popular (150 at most)
//   GET /__anilist/airing                           { items: [{ at, episode, id, title, names }] }  what airs from two days
//                                                   ago to a week from now; the website matches its library to it by name
//   GET /__anilist/series?kind=anime|manga&title=<title>   { show: null | { …show, characters, related } }
//   GET /__anilist/order?id=<id>                    { items: [entry] }  it and what belongs with it, oldest first
//   GET /__anilist/character?id=<id>                { character: { name, native, image, facts, about, url, shows } }
//   GET /__anilist/find?kind=anime|manga&tags=<a,b>   { items: [show] }  series that have all of these genres and tags,
//                                                   the best known first
//   GET /__anilist/author?name=<name>&title=<title> { author: null | { name, url, works: [{ role, …entry }] } }  title: of a
//                                                   series of theirs, to tell apart people with the same name
//   GET /__anilist/birthdays                        { items: [{ id, name, image, in: [{ kind, title, names }] }] }  whose
//                                                   birthday it is today, and the series they're in
//   GET /__anilist/chart?kind=anime|manga&list=trending|top|popular|soon|gems|short&year=<year>   { items: [show] }  year:
//                                                   for top and popular only
//   GET /__anilist/like?kind=anime|manga&title=<title>   { items: [show] }  what people who liked it recommend
//   GET /__anilist/studio?name=<name>               { studio: null | { name, url, works: [entry] } }
//   GET /__anilist/reviews?id=<id>                  { items: [{ id, by, summary, about, score, helpful, votes, at, url }] }
//   GET /__anilist/songs?id=<id>                    { items: [{ kind, name, artist, episodes, sample }] }  an anime's songs
//   GET /__anilist/filler?id=<id>                   { filler: [number], recap: [number] }  (both from MyAnimeList)
//   GET /__anilist/voice?id=<id>                    { voice: { name, image, url, roles } }  who else a voice actor plays
// AniList gets a series' title when someone opens its page, never whose. Answers are kept in memory (KEEP), and an old
// one is better than none when AniList is busy or down.
import { fold } from './covergame.mjs';
import { marksOf, songsOf } from './mal.mjs';

const API = process.env.ANILIST_API ?? 'https://graphql.anilist.co';
const HOUR = 3600e3;
const KEEP = { season: 6 * HOUR, airing: HOUR, series: 24 * HOUR, order: 24 * HOUR, voice: 24 * HOUR, character: 24 * HOUR, birthdays: HOUR, find: 6 * HOUR, author: 24 * HOUR, chart: 6 * HOUR, like: 24 * HOUR, studio: 24 * HOUR, reviews: 24 * HOUR, songs: 7 * 24 * HOUR, filler: 24 * HOUR };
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
  characters(sort: [ROLE, RELEVANCE], perPage: 12) { edges { role node { id name { userPreferred } image { medium large } }
    voiceActors(language: JAPANESE) { id name { userPreferred } image { medium } siteUrl } } } relations { edges { relationType node { type } } } } } }`;
const Q_LIKE = `query ($q: String, $t: MediaType) { Page(perPage: 5) { media(search: $q, type: $t, format_not: NOVEL) { title { userPreferred romaji english native } synonyms
  recommendations(sort: RATING_DESC, perPage: 25) { nodes { rating mediaRecommendation { ${SHOW} type isAdult } } } } } }`;
const ENTRY = `id type format status isAdult siteUrl episodes chapters startDate { year month day } title { userPreferred romaji english native } synonyms coverImage { large }`;
const Q_ORDER = `query ($ids: [Int]) { Page(perPage: ${PER_PAGE}) { media(id_in: $ids) { ${ENTRY} relations { edges { relationType node { id type } } } } } }`;
const Q_VOICE = `query ($id: Int) { Page(perPage: 1) { staff(id: $id) { siteUrl name { userPreferred } image { large }
  characterMedia(sort: POPULARITY_DESC, perPage: ${PER_PAGE}) { edges { characters { name { userPreferred } image { medium } } node { ${ENTRY} } } } } } }`;
const Q_CHARACTER = `query ($id: Int) { Page(perPage: 1) { characters(id: $id) { siteUrl name { userPreferred native alternative } image { large } description(asHtml: false) gender age
  dateOfBirth { month day } media(sort: POPULARITY_DESC, perPage: 25) { edges { characterRole node { ${ENTRY} } } } } } }`;
const Q_BIRTHDAYS = `query ($p: Int) { Page(page: $p, perPage: ${PER_PAGE}) { pageInfo { hasNextPage } characters(isBirthday: true, sort: FAVOURITES_DESC) {
  id name { userPreferred } image { medium } media(sort: POPULARITY_DESC, perPage: 10) { nodes { type isAdult title { userPreferred romaji english native } synonyms } } } } }`;
const Q_FIND = `query ($t: MediaType, $g: [String], $w: [String], $p: Int) { Page(page: $p, perPage: ${PER_PAGE}) { pageInfo { hasNextPage }
  media(type: $t, genre_in: $g, tag_in: $w, minimumTagRank: 50, isAdult: false, format_not_in: [NOVEL, MUSIC], sort: POPULARITY_DESC) { ${SHOW} tags { name rank } } } }`;
const Q_AUTHOR = `query ($q: String) { Page(perPage: 8) { staff(search: $q) { siteUrl name { userPreferred full native alternative }
  staffMedia(type: MANGA, sort: POPULARITY_DESC, perPage: ${PER_PAGE}) { edges { staffRole node { ${ENTRY} } } } } } }`;
const Q_CHART = `query ($t: MediaType, $o: [MediaSort], $s: MediaStatus, $y: String, $sc: Int, $pg: Int, $pl: Int, $cg: Int, $cl: Int, $eg: Int, $el: Int, $first: Boolean = false, $p: Int) {
  Page(page: $p, perPage: ${PER_PAGE}) { pageInfo { hasNextPage } media(type: $t, sort: $o, status: $s, startDate_like: $y, averageScore_greater: $sc, popularity_greater: $pg, popularity_lesser: $pl,
  chapters_greater: $cg, chapters_lesser: $cl, episodes_greater: $eg, episodes_lesser: $el, isAdult: false, format_not_in: [NOVEL, MUSIC]) { ${SHOW} relations @include(if: $first) { edges { relationType } } } } }`;
/** a chart: how AniList sorts it, and what belongs in it */
export const CHARTS = { trending: { o: ['TRENDING_DESC'] }, top: { o: ['SCORE_DESC'] }, popular: { o: ['POPULARITY_DESC'] }, soon: { o: ['POPULARITY_DESC'], s: 'NOT_YET_RELEASED' },
  // well liked by the few who know it, and not the next part of something
  gems: { o: ['SCORE_DESC'], first: true, manga: { sc: 77, pg: 1500, pl: 12000 }, anime: { sc: 74, pg: 5000, pl: 40000 } },
  // up to 30 chapters or 13 episodes
  short: { o: ['POPULARITY_DESC'], s: 'FINISHED', first: true, manga: { cg: 1, cl: 31 }, anime: { eg: 1, el: 14 } } };
const Q_STUDIO = `query ($q: String) { Page(perPage: 8) { studios(search: $q) { name siteUrl media(sort: POPULARITY_DESC, isMain: true, perPage: ${PER_PAGE}) { nodes { ${ENTRY} } } } } }`;
const Q_REVIEWS = `query ($id: Int) { Page(perPage: 10) { reviews(mediaId: $id, sort: RATING_DESC) { id summary body(asHtml: false) score rating ratingAmount createdAt siteUrl user { name } } } }`;
export const GENRES = new Set(['Action', 'Adventure', 'Comedy', 'Drama', 'Fantasy', 'Horror', 'Mahou Shoujo', 'Mecha', 'Music', 'Mystery', 'Psychological', 'Romance', 'Sci-Fi', 'Slice of Life', 'Sports', 'Supernatural', 'Thriller']);
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const Q_NEXT = `query ($ids: [Int], $p: Int) { Page(page: $p, perPage: ${PER_PAGE}) { pageInfo { hasNextPage } media(id_in: $ids) { id siteUrl status isAdult title { userPreferred romaji english native } synonyms coverImage { large } nextAiringEpisode { airingAt episode } } } }`;
/** what belongs to the same story (adaptations and guest appearances don't) */
const STORY = new Set(['PREQUEL', 'SEQUEL', 'PARENT', 'SIDE_STORY', 'SPIN_OFF', 'ALTERNATIVE', 'SUMMARY']);
const inStory = (type) => (e) => STORY.has(e.relationType) && e.node?.type === type;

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

const entryOf = (m) => ({
  id: m.id,
  kind: m.type === 'MANGA' ? 'manga' : 'anime',
  url: m.siteUrl,
  title: m.title.userPreferred,
  english: m.title.english && m.title.english !== m.title.userPreferred ? m.title.english : null,
  names: namesOf(m),
  cover: m.coverImage?.large ?? null,
  format: m.format,
  status: m.status,
  episodes: m.episodes ?? null,
  chapters: m.chapters ?? null,
  year: m.startDate?.year ?? null,
});
/** 20260403, to sort by; what has no date comes last */
const dayOf = (d) => (d?.year ? d.year * 1e4 + (d.month ?? 12) * 100 + (d.day ?? 31) : Infinity);

/** A character's text in pieces: [{ text, spoiler? }]. AniList hides spoilers as ~!…!~; bold and links are Markdown. */
export const aboutOf = (s) =>
  String(s ?? '')
    .split(/~!([\s\S]*?)!~/)
    .map((t, i) => ({
      text: plain(t.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/__|\*\*/g, '')),
      ...(i % 2 && { spoiler: true }),
    }))
    .filter((x) => x.text);

/** A review's text, as a character's: its pictures, videos, headings and centering go. */
export const reviewOf = (s) => aboutOf(String(s ?? '').replace(/(?:img\d*%?|youtube|webm)\([^)]*\)/gi, '').replace(/~~~|~~/g, '').replace(/^[ \t]*(?:#{1,6}|>)[ \t]*/gm, '').replace(/^[ \t]*[-*_]{3,}[ \t]*$/gm, ''));

/** AniList's id -> MyAnimeList's */
const malId = async (id) => (await ask('query ($id: Int) { Page(perPage: 1) { media(id: $id) { idMal } } }', { id })).media?.[0]?.idMal;

const LOOK = {
  songs: async ({ id }) => {
    const mal = await malId(id);
    return mal ? songsOf(mal) : [];
  },
  filler: async ({ id }) => {
    const mal = await malId(id);
    return mal ? marksOf(mal) : { filler: [], recap: [] };
  },
  chart: async ({ kind, list, year }) => {
    const { manga, anime, ...c } = CHARTS[list];
    const all = await pages(Q_CHART, { t: kind === 'anime' ? 'ANIME' : 'MANGA', ...c, ...(kind === 'anime' ? anime : manga), ...(year && { y: `${year}%` }) }, 'media', 2);
    return all.filter((m) => !c.first || !m.relations?.edges?.some((e) => e.relationType === 'PREQUEL' || e.relationType === 'PARENT')).map(showOf);
  },
  like: async ({ kind, title }) => {
    const t = kind === 'anime' ? 'ANIME' : 'MANGA';
    const m = ((await ask(Q_LIKE, { q: title, t })).media ?? []).find((x) => namesOf(x).includes(fold(title)));
    return (m?.recommendations?.nodes ?? []).filter((n) => n.rating > 0 && n.mediaRecommendation?.type === t && !n.mediaRecommendation.isAdult && n.mediaRecommendation.format !== 'NOVEL').map((n) => showOf(n.mediaRecommendation));
  },
  studio: async ({ name }) => {
    const s = ((await ask(Q_STUDIO, { q: name })).studios ?? []).find((x) => fold(x.name) === fold(name));
    return s ? { name: s.name, url: s.siteUrl, works: (s.media?.nodes ?? []).filter((m) => !m.isAdult && m.format !== 'MUSIC').map(entryOf) } : null;
  },
  reviews: async ({ id }) =>
    ((await ask(Q_REVIEWS, { id })).reviews ?? []).map((r) => ({
      id: r.id,
      by: r.user?.name ?? 'Someone',
      summary: plain(r.summary),
      about: reviewOf(r.body),
      score: r.score ?? null,
      helpful: r.rating ?? 0,
      votes: r.ratingAmount ?? 0,
      at: r.createdAt * 1000,
      url: r.siteUrl,
    })),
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
      id: e.node?.id ?? null,
      name: e.node?.name?.userPreferred ?? '',
      image: e.node?.image?.medium ?? null,
      main: e.role === 'MAIN',
      portrait: e.node?.image?.large ?? null,
      voice: e.voiceActors?.[0] ? { id: e.voiceActors[0].id, name: e.voiceActors[0].name.userPreferred, image: e.voiceActors[0].image?.medium ?? null, url: e.voiceActors[0].siteUrl } : null,
    }));
    return { ...showOf(m), characters: characters.filter((c) => c.name), related: (m.relations?.edges ?? []).filter(inStory(kind === 'anime' ? 'ANIME' : 'MANGA')).length };
  },
  // each entry names only its direct relatives: those are asked for theirs, until there's nothing new
  order: async ({ id }) => {
    const all = new Map();
    let ids = [id];
    for (let round = 0; ids.length && round < 5 && all.size < 60; round++) {
      const found = (await ask(Q_ORDER, { ids: ids.slice(0, PER_PAGE) })).media ?? [];
      for (const m of found) all.set(m.id, m);
      ids = [...new Set(found.flatMap((m) => (m.relations?.edges ?? []).filter(inStory(m.type)).map((e) => e.node.id)))].filter((x) => !all.has(x));
    }
    return [...all.values()]
      .filter((m) => !m.isAdult && m.format !== 'MUSIC' && m.format !== 'NOVEL' && m.status !== 'CANCELLED')
      .sort((a, b) => dayOf(a.startDate) - dayOf(b.startDate) || a.id - b.id)
      .map(entryOf);
  },
  character: async ({ id }) => {
    const c = (await ask(Q_CHARACTER, { id })).characters?.[0];
    if (!c) return null;
    const born = c.dateOfBirth?.month ? [MONTHS[c.dateOfBirth.month - 1], c.dateOfBirth.day].filter(Boolean).join(' ') : null;
    const shows = (c.media?.edges ?? []).filter((e) => e.node && !e.node.isAdult && e.node.format !== 'MUSIC');
    return {
      name: c.name.userPreferred,
      native: c.name.native ?? null,
      also: (c.name.alternative ?? []).filter(Boolean).slice(0, 5),
      image: c.image?.large ?? null,
      url: c.siteUrl,
      facts: [born && ['Birthday', born], c.age && ['Age', c.age], c.gender && ['Gender', c.gender]].filter(Boolean),
      about: aboutOf(c.description),
      shows: shows.map((e) => entryOf(e.node)),
    };
  },
  birthdays: async () => {
    const list = await pages(Q_BIRTHDAYS, {}, 'characters', 2);
    return list.map((c) => ({
      id: c.id,
      name: c.name.userPreferred,
      image: c.image?.medium ?? null,
      in: (c.media?.nodes ?? []).filter((m) => !m.isAdult).map((m) => ({ kind: m.type === 'MANGA' ? 'manga' : 'anime', title: m.title.userPreferred, names: namesOf(m) })),
    }));
  },
  find: async ({ kind, tags }) => {
    const genres = tags.filter((t) => GENRES.has(t));
    const words = tags.filter((t) => !GENRES.has(t));
    const list = await pages(Q_FIND, { t: kind === 'anime' ? 'ANIME' : 'MANGA', ...(genres.length && { g: genres }), ...(words.length && { w: words }) }, 'media', 2);
    // AniList may answer with what has only some of them
    const has = (m, t) => (GENRES.has(t) ? m.genres?.includes(t) : m.tags?.some((x) => x.name === t && x.rank >= 50));
    return list.filter((m) => tags.every((t) => has(m, t))).map(showOf);
  },
  author: async ({ name, title }) => {
    const wanted = fold(name);
    const named = ((await ask(Q_AUTHOR, { q: name })).staff ?? []).filter((s) =>
      [s.name.full, s.name.userPreferred, s.name.native, ...(s.name.alternative ?? [])].filter(Boolean).map(fold).some((n) => n === wanted || n.split(' ').reverse().join(' ') === wanted),
    );
    const worksOf = (s) => (s.staffMedia?.edges ?? []).filter((e) => e.node && !e.node.isAdult && e.node.format !== 'NOVEL' && !/assist|translat|letter|touch-up|editing/i.test(e.staffRole ?? ''));
    const s = named.find((x) => worksOf(x).some((e) => namesOf(e.node).includes(fold(title)))) ?? named[0];
    if (!s) return null;
    const works = new Map();
    for (const e of worksOf(s)) if (!works.has(e.node.id)) works.set(e.node.id, { role: e.staffRole, ...entryOf(e.node) });
    return { name: s.name.userPreferred, url: s.siteUrl, works: [...works.values()] };
  },
  voice: async ({ id }) => {
    const v = (await ask(Q_VOICE, { id })).staff?.[0];
    if (!v) return null;
    const roles = (v.characterMedia?.edges ?? [])
      .filter((e) => e.node && !e.node.isAdult && e.characters?.[0])
      .map((e) => ({ character: e.characters[0].name.userPreferred, image: e.characters[0].image?.medium ?? null, show: entryOf(e.node) }));
    return { name: v.name.userPreferred, image: v.image?.large ?? null, url: v.siteUrl, roles };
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

/** An author and their works (server/follows.mjs). */
export const lookAuthor = (name, title) => look('author', `${fold(name)}|${fold(bare(title))}`, { name, title: bare(title) });

/** A series' page on AniList, kept like the website's own lookups. */
export const lookSeries = (kind, title) => look('series', `${kind}:${fold(bare(title))}`, { kind, title: bare(title) });

/** When the next episodes of these air: [{ id, title, cover, url, names, over, next }] */
export async function nextOf(ids) {
  const list = await pages(Q_NEXT, { ids }, 'media', Math.ceil(ids.length / PER_PAGE));
  return list
    .filter((m) => !m.isAdult)
    .map((m) => ({
      id: m.id,
      title: m.title.userPreferred,
      cover: m.coverImage?.large ?? null,
      url: m.siteUrl,
      names: namesOf(m),
      over: m.status === 'FINISHED' || m.status === 'CANCELLED',
      next: m.nextAiringEpisode ? { at: m.nextAiringEpisode.airingAt * 1000, episode: m.nextAiringEpisode.episode } : null,
    }));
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
    if (path === '/__anilist/series' || path === '/__anilist/like') {
      const kind = q.get('kind') === 'manga' ? 'manga' : 'anime';
      const title = bare((q.get('title') ?? '').trim().slice(0, 300));
      if (!fold(title)) return send(res, 400, { error: 'Which series?' });
      if (path.endsWith('like')) return send(res, 200, { items: await look('like', `${kind}:${fold(title)}`, { kind, title }) });
      return send(res, 200, { show: await lookSeries(kind, title) });
    }
    if (path === '/__anilist/birthdays') return send(res, 200, { items: await look('birthdays', '', {}) });
    if (path === '/__anilist/find') {
      const kind = q.get('kind') === 'anime' ? 'anime' : 'manga';
      const tags = [...new Set((q.get('tags') ?? '').split(',').map((t) => t.trim()).filter(Boolean))].sort();
      if (!tags.length || tags.length > 5 || tags.some((t) => !/^[A-Za-z0-9 '+-]{2,40}$/.test(t))) return send(res, 400, { error: 'Choose one to five' });
      return send(res, 200, { items: await look('find', `${kind}:${tags}`, { kind, tags }) });
    }
    if (path === '/__anilist/author') {
      const name = (q.get('name') ?? '').trim().slice(0, 100);
      const title = bare((q.get('title') ?? '').trim().slice(0, 300));
      if (!fold(name)) return send(res, 400, { error: 'Which author?' });
      return send(res, 200, { author: await look('author', `${fold(name)}|${fold(title)}`, { name, title }) });
    }
    if (path === '/__anilist/chart') {
      const kind = q.get('kind') === 'anime' ? 'anime' : 'manga';
      const list = q.get('list');
      if (!Object.hasOwn(CHARTS, list)) return send(res, 400, { error: 'Which chart?' });
      const year = q.has('year') ? Number(q.get('year')) : null;
      if (year !== null && !((list === 'top' || list === 'popular') && Number.isInteger(year) && year >= 1950 && year <= new Date().getFullYear())) return send(res, 400, { error: 'Which year?' });
      return send(res, 200, { items: await look('chart', `${kind}:${list}:${year ?? ''}`, { kind, list, year }) });
    }
    if (path === '/__anilist/studio') {
      const name = (q.get('name') ?? '').trim().slice(0, 100);
      if (!fold(name)) return send(res, 400, { error: 'Which studio?' });
      return send(res, 200, { studio: await look('studio', fold(name), { name }) });
    }
    if (path === '/__anilist/reviews' || path === '/__anilist/order' || path === '/__anilist/voice' || path === '/__anilist/character' || path === '/__anilist/songs' || path === '/__anilist/filler') {
      const id = Number(q.get('id'));
      if (!Number.isInteger(id) || id < 1 || id > 2 ** 31) return send(res, 400, { error: 'Which one?' });
      if (path.endsWith('songs')) return send(res, 200, { items: await look('songs', id, { id }) });
      if (path.endsWith('filler')) return send(res, 200, await look('filler', id, { id }));
      if (path.endsWith('reviews')) return send(res, 200, { items: await look('reviews', id, { id }) });
      if (path.endsWith('order')) return send(res, 200, { items: await look('order', id, { id }) });
      if (path.endsWith('character')) return send(res, 200, { character: await look('character', id, { id }) });
      return send(res, 200, { voice: await look('voice', id, { id }) });
    }
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    return send(res, 502, { error: e.name === 'TimeoutError' ? "AniList didn't answer" : e.message });
  }
}
