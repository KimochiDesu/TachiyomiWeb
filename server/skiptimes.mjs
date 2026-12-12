// Opening and ending times for a show's episode, from AniSkip (the community database Aniyomi's skip intro uses),
// for sources that don't give them.
//   GET /skiptimes?title=<title>&episode=<number>&length=<seconds>  →  { times: [{ start, end, name, type }] }
// The show's MyAnimeList id comes from AniList's search. The server asks (browsers can't always) and keeps the
// answers: ids for a week, times for a day.

const USER_AGENT = 'TachiyomiWeb/1.0 (+https://github.com/KimochiDesu/TachiyomiWeb)';
const TIMEOUT = 10000;
const DAY = 24 * 3600e3;
const MAX_CACHED = 2000;

const ids = new Map(); // title -> { at, id }
const times = new Map(); // `${id}:${episode}` -> { at, times }

function remember(map, key, value) {
  if (map.size >= MAX_CACHED) map.delete(map.keys().next().value);
  map.set(key, { at: Date.now(), ...value });
}

async function getJson(url, init = {}) {
  const r = await fetch(url, {
    ...init,
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...init.headers },
    signal: AbortSignal.timeout(TIMEOUT),
  });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return r.json();
}

/** The MyAnimeList id of the anime with this title (AniList's best match), or null. */
export async function malId(title) {
  const key = title.toLowerCase();
  const hit = ids.get(key);
  if (hit && Date.now() - hit.at < 7 * DAY) return hit.id;
  const query = `query ($search: String) { Media(search: $search, type: ANIME) { idMal } }`;
  const data = await getJson('https://graphql.anilist.co/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ query, variables: { search: title } }),
  });
  const id = data?.data?.Media?.idMal ?? null;
  remember(ids, key, { id });
  return id;
}

const NAMES = { op: 'Opening', ed: 'Ending', 'mixed-op': 'Opening', 'mixed-ed': 'Ending', recap: 'Recap' };

async function skipTimes(id, episode, length) {
  const key = `${id}:${episode}`;
  const hit = times.get(key);
  if (hit && Date.now() - hit.at < DAY) return hit.times;
  const types = ['op', 'ed', 'mixed-op', 'mixed-ed', 'recap'].map((t) => `types[]=${t}`).join('&');
  const data = await getJson(`https://api.aniskip.com/v2/skip-times/${id}/${episode}?${types}&episodeLength=${length || 0}`);
  const list = (data?.found ? data.results : []) ?? [];
  const out = list
    .map((r) => ({
      start: Number(r?.interval?.startTime),
      end: Number(r?.interval?.endTime),
      name: '',
      type: NAMES[r?.skipType] ?? 'Opening',
    }))
    .filter((t) => Number.isFinite(t.start) && Number.isFinite(t.end) && t.end > t.start)
    .sort((a, b) => a.start - b.start);
  remember(times, key, { times: out });
  return out;
}

export async function handleSkipTimes(req, res) {
  const send = (status, body) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  };
  if (req.method !== 'GET') return send(405, { error: 'Method not allowed' });
  const params = new URL(req.url, 'http://localhost').searchParams;
  const title = params.get('title')?.trim().slice(0, 300);
  const episode = Number(params.get('episode'));
  const length = Math.round(Number(params.get('length')) || 0);
  if (!title || !(episode > 0) || episode > 100000) return send(400, { error: 'Missing title or episode' });
  try {
    const id = await malId(title);
    if (!id) return send(200, { times: [] });
    send(200, { times: await skipTimes(id, Math.floor(episode), length) });
  } catch (e) {
    send(200, { times: [], error: String(e?.message ?? e) });
  }
}
