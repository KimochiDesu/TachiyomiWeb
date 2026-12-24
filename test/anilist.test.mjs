// npm test: AniList lookups (names, what's kept, when it's busy), seasons, and categories that fill themselves.
import assert from 'node:assert/strict';
import http from 'node:http';
import { after, test } from 'node:test';
import { fits, hasRule, sorted } from '../src/lib/categoryRules.ts';
import { mainColor, paletteFrom } from '../src/lib/palette.ts';
import { foldTitle, inText, matches, moveSeason, seasonName } from '../src/lib/anilist.ts';

const media = (id, romaji, more = {}) => ({ id, siteUrl: `https://anilist.co/anime/${id}`, title: { userPreferred: romaji, romaji, english: null, native: null }, synonyms: [], isAdult: false, ...more });
const al = { asked: 0, status: 200 };
const api = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const { query, variables: v } = JSON.parse(body);
  al.asked++;
  al.last = v;
  res.statusCode = al.status;
  const Page = query.includes('airingSchedules')
    ? { pageInfo: { hasNextPage: v.p === 1 }, airingSchedules: [{ airingAt: 1000 + v.p, episode: v.p, media: media(v.p, `Show ${v.p}`, { isAdult: v.p === 2 }) }] }
    : query.includes('characters')
      ? { media: [media(1, 'Another'), media(2, 'My Show', { description: 'A<br><i>b</i> &amp; c', trailer: { site: 'youtube', id: 'abc"onload=1' }, characters: { edges: [{ role: 'MAIN', node: { name: { userPreferred: 'Hero' } }, voiceActors: [] }] } })] }
      : query.includes('id_in')
        ? { pageInfo: { hasNextPage: false }, media: (v.ids ?? []).map((id) => STORY[id]).filter(Boolean) }
        : { pageInfo: { hasNextPage: false }, media: [media(3, `${v.s} ${v.y}`)] };
  res.end(JSON.stringify({ data: { Page } }));
});
// 21 came first, 20 after it; 22 is another story's cameo, 23 an adaptation
const rel = (type, id, t = 'ANIME') => ({ relationType: type, node: { id, type: t } });
const STORY = {
  20: media(20, 'Two', { type: 'ANIME', startDate: { year: 2020 }, relations: { edges: [rel('PREQUEL', 21), rel('CHARACTER', 22), rel('ADAPTATION', 23, 'MANGA')] } }),
  21: media(21, 'One', { type: 'ANIME', startDate: { year: 2019, month: 4 }, relations: { edges: [rel('SEQUEL', 20), rel('SIDE_STORY', 24)] } }),
  24: media(24, 'Later', { type: 'ANIME', startDate: {}, relations: { edges: [] } }),
};
await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
process.env.ANILIST_API = `http://127.0.0.1:${api.address().port}`;
const { aboutOf, handleAniList } = await import('../server/anilist.mjs');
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
  assert.deepEqual(show.characters, [{ id: null, name: 'Hero', image: null, main: true, portrait: null, voice: null }]);
  const n = al.asked;
  await get('series?kind=anime&title=My%20Show');
  assert.equal(al.asked, n);
  assert.equal((await get('series?kind=anime&title=Show')).show, null);
});

test('watch order: follows the story both ways, oldest first, undated last', async () => {
  assert.equal((await get('order?id=x')).status, 400);
  assert.deepEqual((await get('order?id=20')).items.map((x) => x.title), ['One', 'Two', 'Later']);
});

test('a character: spoilers apart, plain text', () => {
  assert.deepEqual(aboutOf('__Height:__ 170 &amp; up\n~!Dies!~ [Friend](https://x) of B'), [{ text: 'Height: 170 & up' }, { text: 'Dies', spoiler: true }, { text: 'Friend of B' }]);
  assert.deepEqual(aboutOf(null), []);
});

test('quick search: every word, best match first', () => {
  const list = ['My One Piece', 'One Piece', 'Piece of One', 'Pokémon'];
  assert.deepEqual(matches(list, (x) => x, 'one piece', 5), ['One Piece', 'My One Piece', 'Piece of One']);
  assert.deepEqual(matches(list, (x) => x, 'pokemon', 5), ['Pokémon']);
  assert.deepEqual(matches(list, (x) => x, ' ', 5), []);
});

test('a theme from any color is readable; the main color of a picture', () => {
  const light = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((n, v, i) => n + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => (Math.max(light(a), light(b)) + 0.05) / (Math.min(light(a), light(b)) + 0.05);
  for (const c of ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#000000', '#ffffff', '#ff00ff', '#7f5a3c', 'nonsense'])
    for (const p of Object.values(paletteFrom(c))) {
      for (const x of p) assert.match(x, /^#[0-9a-f]{6}$/, c);
      for (const [a, b] of [[0, 1], [0, 6], [4, 3], [7, 6], [9, 10]]) assert.ok(contrast(p[a], p[b]) >= 4.5, `${c} ${a} on ${b}: ${contrast(p[a], p[b])}`);
    }
  const px = (...colors) => colors.flatMap(([n, ...rgb]) => Array(n).fill([...rgb, 255]).flat());
  assert.equal(mainColor(px([70, 255, 255, 255], [20, 200, 30, 30], [10, 20, 40, 220])), '#c81e1e');
  assert.equal(mainColor(px([100, 128, 128, 128])), null);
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
