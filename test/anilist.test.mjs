// npm test: AniList lookups (names, what's kept, when it's busy), seasons, and categories that fill themselves.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, test } from 'node:test';
import { fits, hasRule, sorted } from '../src/lib/categoryRules.ts';
import { foldTitle, inText, moveSeason, seasonName } from '../src/lib/anilist.ts';

const media = (id, romaji, more = {}) => ({ id, siteUrl: `https://anilist.co/anime/${id}`, title: { userPreferred: romaji, romaji, english: null, native: null }, synonyms: [], isAdult: false, ...more });
const al = { asked: 0, status: 200 };
const api = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const { query, variables: v } = JSON.parse(body);
  al.asked++;
  res.statusCode = al.status;
  const Page = query.includes('airingSchedules')
    ? { pageInfo: { hasNextPage: v.p === 1 }, airingSchedules: [{ airingAt: 1000 + v.p, episode: v.p, media: media(v.p, `Show ${v.p}`, { isAdult: v.p === 2 }) }] }
    : query.includes('characters')
      ? { media: [media(1, 'Another'), media(2, 'My Show', { description: 'A<br><i>b</i> &amp; c', trailer: { site: 'youtube', id: 'abc"onload=1' }, characters: { edges: [{ role: 'MAIN', node: { name: { userPreferred: 'Hero' } }, voiceActors: [] }] } })] }
      : { pageInfo: { hasNextPage: false }, media: [media(3, `${v.s} ${v.y}`)] };
  res.end(JSON.stringify({ data: { Page } }));
});
await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
process.env.ANILIST_API = `http://127.0.0.1:${api.address().port}`;
const { handleAniList } = await import('../server/anilist.mjs');
const { fold } = await import('../server/covergame.mjs');
const srv = http.createServer((req, res) => void handleAniList(req, res, new URL(req.url, 'http://x').pathname));
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
after(() => [api, srv].forEach((s) => (s.closeAllConnections(), s.close())));
const get = async (p) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/__anilist/${p}`); return { status: r.status, ...(await r.json()) }; };

test('a series: only one with that very name, as plain text, asked once', async () => {
  const { show } = await get('series?kind=anime&title=my%20SHOW!%20(Dub)');
  assert.equal(show.id, 2);
  assert.equal(show.description, 'A\nb & c');
  assert.equal(show.trailer, null, 'not a video id');
  assert.deepEqual(show.characters, [{ name: 'Hero', image: null, main: true, voice: null }]);
  const n = al.asked;
  await get('series?kind=anime&title=My%20Show');
  assert.equal(al.asked, n);
  assert.equal((await get('series?kind=anime&title=Show')).show, null);
});

test('what airs: every page, without adult ones', async () => {
  const { items } = await get('airing');
  assert.deepEqual(items, [{ at: 1001_000, episode: 1, id: 1, title: 'Show 1', names: ['show 1'] }]);
});

test('seasons: checked, and an error is said and not kept', async () => {
  assert.equal((await get('season?year=2026&season=MONSOON')).status, 400);
  al.status = 429;
  assert.match((await get('season?year=2026&season=FALL')).error, /busy/);
  al.status = 200;
  assert.equal((await get('season?year=2026&season=FALL')).items[0].title, 'FALL 2026');
  assert.deepEqual(moveSeason({ year: 2026, season: 'FALL' }, 1), { year: 2027, season: 'WINTER' });
  assert.deepEqual(moveSeason({ year: 2026, season: 'WINTER' }, -1), { year: 2025, season: 'FALL' });
  assert.equal(seasonName({ year: 2026, season: 'FALL' }), 'Fall 2026');
});

test('titles fold the same on the website and the server; times read well', () => {
  for (const t of ['Pokémon: Évolutions!', 'ナルト 疾風伝', 'Re:ZERO  -Starting Life-']) assert.equal(foldTitle(t), fold(t));
  assert.equal(foldTitle('Show (Dub)'), 'show');
  assert.equal(inText(3 * 3600e3, 0), 'in 3 hours');
  assert.equal(inText(0, 60e3), '1 minute ago');
  assert.equal(inText(2 * 864e5, 0), 'in 2 days');
  assert.equal(inText(39 * 3600e3, 0), 'in 39 hours');
  assert.equal(inText(61 * 3600e3, 0), 'in 2 days');
});

test('a category that fills itself: any wanted genre, none left out, your own details first', () => {
  const s = { genres: ['Action', 'Horror'], status: 1, categories: [5, 9] };
  assert.ok(fits({ genres: ['action', 'Comedy'] }, s));
  assert.ok(!fits({ genres: ['Action'], not: ['horror'] }, s));
  assert.ok(fits({ genres: ['Action'], not: ['Horror'] }, { ...s, custom: { genres: ['Action'] } }));
  assert.ok(!fits({ status: 2 }, s));
  assert.ok(!hasRule({}) && !hasRule(null) && hasRule({ status: 0 }));
  // 5 is chosen by hand and stays; 9 no longer fits; 7 does
  const smart = [{ id: 9, rule: { status: 2 } }, { id: 7, rule: { genres: ['Action'] } }];
  assert.deepEqual(sorted(s, smart), [5, 7]);
  assert.equal(sorted({ ...s, categories: [7, 5] }, smart), null);
});
