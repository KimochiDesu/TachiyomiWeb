// npm test: the remote, following an author, errors by themselves, MyAnimeList's songs and fillers, and counting genres.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { byGenre } from '../src/lib/days.ts';

const dir = mkdtempSync(join(tmpdir(), 'tw-thirty-'));
const users = { ann: { id: 'a1', name: 'ann', admin: true }, bo: { id: 'b1', name: 'bo' }, cy: { id: 'c1', name: 'cy' } };
const al = { works: ['First'] };
const title = (t) => ({ userPreferred: t, romaji: t, english: null, native: null });
const anilist = http.createServer(async (req, res) => {
  for await (const _ of req);
  const nodes = al.works.map((t, i) => ({ id: 10 + i, type: 'MANGA', format: 'MANGA', status: 'RELEASING', isAdult: false, siteUrl: `https://anilist.co/manga/${10 + i}`, startDate: { year: 2020 + i }, title: title(t), coverImage: { medium: null, large: null }, genres: [] }));
  const staff = { id: 5, name: { userPreferred: 'Pen Name', full: 'Pen Name', native: null, alternative: [] }, siteUrl: 'https://anilist.co/staff/5', staffMedia: { nodes, edges: nodes.map((node) => ({ staffRole: 'Story & Art', node })) } };
  res.end(JSON.stringify({ data: { Page: { staff: [staff], media: nodes }, Staff: staff, Media: { ...nodes[0], staff: { nodes: [staff], edges: [{ role: 'Story & Art', node: staff }] } } } }));
});
await new Promise((ok) => anilist.listen(0, '127.0.0.1', ok));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), PROBLEMS_DIR: join(dir, 'problems'), FOLLOW_PACE_MS: '1', ANILIST_API: `http://127.0.0.1:${anilist.address().port}` });
writeFileSync(process.env.USERS_FILE, JSON.stringify({ users }));
registerHooks({ load: (url, ctx, next) => (url.endsWith('/server/runner.mjs') ? { format: 'module', shortCircuit: true, source: `export const safeSources = async () => new Set(['1']); export const runnerCover = async () => null; export const runnerCall = async () => ({}); export const sourceNames = async () => new Map(); export const runnerInfo = () => ({}); export const recentFailures = () => []; export const whenReady = async () => true;` } : next(url, ctx)) });

const { handleSocial } = await import('../server/social.mjs');
const { handleFollows } = await import('../server/follows.mjs');
const { handleSeenError, adminErrors } = await import('../server/problems.mjs');
const { marksIn, songsIn } = await import('../server/mal.mjs');
const srv = http.createServer((req, res) => {
  req.user = users[req.headers['x-as']];
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/__follows') return void handleFollows(req, res);
  if (path === '/__problem/auto') return void handleSeenError(req, res);
  if (path === '/__admin/errors') return void adminErrors(req, res);
  void handleSocial(req, res, path);
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
after(async () => {
  for (const s of [srv, anilist]) s.closeAllConnections(), s.close();
  await new Promise((r) => setTimeout(r, 700)); // the last save
  rmSync(dir, { recursive: true, force: true });
});
const call = async (as, method, path, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method, headers: { 'x-as': as, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const post = (as, path, body) => call(as, 'POST', `/__social${path}`, body);

test('following an author', async () => {
  const got = await call('ann', 'POST', '/__follows', { name: 'Pen Name', title: 'First', on: true });
  assert.deepEqual(got.items.map((a) => [a.name, a.works.map((w) => [w.title, w.fresh])]), [['Pen Name', [['First', 0]]]]);
  assert.deepEqual((await call('bo', 'GET', '/__follows')).items, []);
  assert.deepEqual((await call('ann', 'POST', '/__follows', { name: 'Pen Name', on: false })).items, []);
});

test('errors by themselves: the same one counts up, without secrets', async () => {
  for (const as of ['ann', 'bo']) await call(as, 'POST', '/__problem/auto', { text: 'TypeError: x\n at y token=abc123456', version: '1.7.1', page: '/reader' });
  const { items } = await call('ann', 'GET', '/__admin/errors');
  assert.deepEqual([items.length, items[0].count, items[0].who], [1, 2, ['bo', 'ann']]);
  assert.ok(!items[0].text.includes('abc123456'));
  await call('ann', 'DELETE', '/__admin/errors');
  assert.deepEqual((await call('ann', 'GET', '/__admin/errors')).items, []);
});

test("songs, fillers and recaps on MyAnimeList's pages", () => {
  const song = (name, by, eps) => `<td width="84%"><span class="theme-song-index">1:</span> "${name}"<span class="theme-song-artist"> by ${by}</span> <span class="theme-song-episode">(${eps})</span><input type="hidden">`;
  assert.deepEqual(songsIn(`${song('Go &amp; Run', 'Band', 'eps 1-12')}<div class="theme-songs js-theme-songs ending">${song('Rest', 'Solo', 'eps 1-12')}`), [
    { kind: 'opening', name: 'Go & Run', artist: 'Band', episodes: 'eps 1-12' },
    { kind: 'ending', name: 'Rest', artist: 'Solo', episodes: 'eps 1-12' },
  ]);
  const row = (n, word) => `<tr class="episode-list-data"><td data-raw="${n}">${word ? `<span class="icon-episode-type-bg">${word}</span>` : ''}</td></tr>`;
  assert.deepEqual(marksIn(row(1) + row(2, 'Filler') + row(3, 'Recap')), { filler: [2], recap: [3], rows: 3 });
});

test('the remote', async () => {
  assert.equal((await post('ann', '/remote', { state: 'x'.repeat(4000) })).status, 400);
  assert.equal((await post('ann', '/remote', { hello: true })).status, 200);
});

test('small helpers', () => {
  assert.deepEqual(byGenre([{ genres: ['Action', 'action ', ''], n: 2 }, { genres: ['Drama'], n: 3 }, { genres: ['Drama'], n: 0 }]), [{ name: 'Drama', n: 3 }, { name: 'action', n: 2 }]);
});
