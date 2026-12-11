// Recommendations for a title, as TachiyomiSY's "See recommendations" shows them: AniList's and MyAnimeList's
// community recommendations, and MangaUpdates' community recommendations and similar titles.
//   GET /recs?title=<title>              →  { rows: [{ id, name, category }] }   the rows there are
//   GET /recs?title=<title>&source=<id>  →  { id, name, category, items: [{ title, cover, url }], error? }
// The server asks the sites (some don't answer browsers), all at once, and keeps each answer for a day.

const USER_AGENT = 'TachiyomiWeb/1.0 (+https://github.com/KimochiDesu/TachiyomiWeb)';
const TIMEOUT = 15000;
const KEEP = 24 * 3600e3;
const MAX_CACHED = 500;

const cache = new Map(); // `${id}\u0000${title}` -> { at, items }

class NoResults extends Error {}

async function getJson(url, init = {}) {
  const r = await fetch(url, {
    ...init,
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...init.headers },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (r.status === 404) throw new NoResults();
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return r.json();
}

const has = (s, search) => typeof s === 'string' && s.toLowerCase().includes(search.toLowerCase());

// ---------- AniList ----------
function aniListTitle(m) {
  const t = m.title ?? {};
  const jp = m.countryOfOrigin === 'JP';
  const synonym = m.synonyms?.[0];
  if (t.english) return t.english;
  if (jp && t.romaji) return t.romaji;
  if (synonym) return synonym;
  if (!jp && t.romaji) return t.romaji;
  return t.native ?? '';
}

async function aniList(title) {
  const query = `query Recommendations($search: String!) {
    Page { media(search: $search, type: MANGA) {
      title { romaji english native } synonyms
      recommendations { edges { node { mediaRecommendation {
        countryOfOrigin siteUrl title { romaji english native } synonyms coverImage { large }
      } } } }
    } }
  }`;
  const data = await getJson('https://graphql.anilist.co/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { search: title } }),
  });
  // only entries that really carry this title (AniList's search also returns loose matches)
  const media = (data?.data?.Page?.media ?? []).filter(
    (m) => has(m.title?.romaji, title) || has(m.title?.english, title) || has(m.title?.native, title) || (m.synonyms ?? []).some((s) => has(s, title)),
  );
  if (!media.length) throw new NoResults();
  return media
    .flatMap((m) => m.recommendations?.edges ?? [])
    .map((e) => e?.node?.mediaRecommendation)
    .filter(Boolean)
    .map((r) => ({ title: aniListTitle(r), cover: r.coverImage?.large ?? '', url: r.siteUrl ?? '' }));
}

// ---------- MangaUpdates ----------
const mangaUpdatesSeries = new Map(); // title -> Promise<series>

function mangaUpdatesFor(title) {
  let p = mangaUpdatesSeries.get(title);
  if (!p) {
    p = (async () => {
      const found = await getJson('https://api.mangaupdates.com/v1/series/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ search: title, stype: 'title' }),
      });
      const id = found?.results?.[0]?.record?.series_id;
      if (!id) throw new NoResults();
      return getJson(`https://api.mangaupdates.com/v1/series/${id}`);
    })();
    mangaUpdatesSeries.set(title, p);
    // both MangaUpdates rows use the same answer; forget it once they have it
    p.finally(() => setTimeout(() => mangaUpdatesSeries.delete(title), 60e3)).catch(() => {});
  }
  return p;
}

const mangaUpdatesRow = (field) => async (title) => {
  const series = await mangaUpdatesFor(title);
  return (series?.[field] ?? []).map((r) => ({
    title: r.series_name ?? '',
    cover: r.series_image?.url?.original ?? '',
    url: r.series_url ?? '',
  }));
};

// ---------- MyAnimeList ----------
// Read from MyAnimeList's own pages (the search, then the title's recommendations page): Jikan, the API the
// app uses, only reads these same pages and is often unreachable.
async function getHtml(url) {
  const r = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0 (compatible; TachiyomiWeb)', Accept: 'text/html' },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (r.status === 404) throw new NoResults();
  if (!r.ok) throw new Error(`myanimelist.net answered ${r.status}`);
  return r.text();
}

const decode = (s) =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

async function myAnimeList(title) {
  const search = await getHtml(`https://myanimelist.net/manga.php?cat=manga&q=${encodeURIComponent(title.slice(0, 100))}`);
  const id = /class="hoverinfo_trigger fw-b"\s+href="https:\/\/myanimelist\.net\/manga\/(\d+)\//.exec(search)?.[1];
  if (!id) throw new NoResults();
  const page = await getHtml(`https://myanimelist.net/manga/${id}/x/userrecs`);
  const items = [];
  // each recommendation: <div class="picSurround"><a href="URL" …><img … data-src="small cover"> … <a href="URL"><strong>Title</strong>
  const block = /<div class="picSurround"><a href="(https:\/\/myanimelist\.net\/manga\/\d+\/[^"]*)"[\s\S]*?data-src="([^"]+)"[\s\S]*?<a href="\1"><strong>([^<]*)<\/strong>/g;
  for (const m of page.matchAll(block)) {
    // the list shows 50×70 covers; the full one is the same picture without the /r/50x70 part
    const cover = m[2].replace(/\/r\/\d+x\d+\//, '/').replace(/\?.*$/, '');
    items.push({ title: decode(m[3].trim()), cover, url: m[1] });
  }
  return items;
}

// Sorted by name, then category, as in the app
const SOURCES = [
  { id: 'anilist', name: 'AniList', category: 'Community recommendations', get: aniList },
  { id: 'mangaupdates-community', name: 'MangaUpdates', category: 'Community recommendations', get: mangaUpdatesRow('recommendations') },
  { id: 'mangaupdates-similar', name: 'MangaUpdates', category: 'Similar titles', get: mangaUpdatesRow('category_recommendations') },
  { id: 'myanimelist', name: 'MyAnimeList', category: 'Community recommendations', get: myAnimeList },
];

async function row(source, title) {
  const key = `${source.id}\u0000${title.toLowerCase()}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < KEEP) return { ...pick(source), items: hit.items };
  try {
    const seen = new Set();
    const items = (await source.get(title)).filter((i) => i.title && !seen.has(i.title.toLowerCase()) && seen.add(i.title.toLowerCase()));
    cache.set(key, { at: Date.now(), items });
    if (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value);
    return { ...pick(source), items };
  } catch (e) {
    if (e instanceof NoResults) {
      cache.set(key, { at: Date.now(), items: [] });
      return { ...pick(source), items: [] };
    }
    const unreachable = e?.name === 'TimeoutError' || e?.message === 'fetch failed';
    return { ...pick(source), items: [], error: unreachable ? `Couldn't reach ${source.name}` : String(e?.message ?? e) };
  }
}

const pick = ({ id, name, category }) => ({ id, name, category });

export async function handleRecs(req, res) {
  const send = (status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
  const params = new URL(req.url, 'http://localhost').searchParams;
  const title = params.get('title')?.trim().slice(0, 300);
  if (!title) return send(400, { error: 'Missing title' });
  const id = params.get('source');
  if (!id) return send(200, { rows: SOURCES.map(pick) });
  const source = SOURCES.find((s) => s.id === id);
  if (!source) return send(404, { error: 'No such source' });
  send(200, await row(source, title));
}
