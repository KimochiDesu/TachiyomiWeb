// npm test: cover of the day, quiet hours, and your manga's anime.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-games-'));
const users = { ann: { id: 'a1', name: 'ann', admin: true }, bo: { id: 'b1', name: 'bo' }, cy: { id: 'c1', name: 'cy' } };
const title = (t) => ({ userPreferred: t, romaji: t, english: null, native: null });
const al = { adapted: false };
const anilist = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const edges = al.adapted ? [{ relationType: 'ADAPTATION', node: { id: 9, type: 'ANIME', format: 'TV', status: 'NOT_YET_RELEASED', isAdult: false, siteUrl: 'https://anilist.co/anime/9', startDate: { year: 2027 }, title: title('Big Quest TV'), coverImage: { medium: null } } }] : [];
  res.end(JSON.stringify({ data: { Media: { title: title('Big Quest'), synonyms: [], relations: { edges } } } }));
});
await new Promise((ok) => anilist.listen(0, '127.0.0.1', ok));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), PLAN_TICK_MS: '20', SEQUEL_PACE_MS: '1', ANILIST_API: `http://127.0.0.1:${anilist.address().port}` });
writeFileSync(process.env.USERS_FILE, JSON.stringify({ users }));
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
registerHooks({ load: (url, ctx, next) => (url.endsWith('/server/runner.mjs') ? { format: 'module', shortCircuit: true, source: `export const safeSources = async () => new Set(['1']); export const runnerCover = async () => ({ type: 'image/png', body: Buffer.from('${png}', 'base64') }); export const runnerCall = async () => ({}); export const sourceNames = async () => new Map(); export const runnerInfo = () => ({}); export const recentFailures = () => []; export const whenReady = async () => true;` } : next(url, ctx)) });

const { handleSocial, startSocial } = await import('../server/social.mjs');
const { afterDay } = await import('../server/games.mjs');
const { commitChanges, storeFor } = await import('../server/sync.mjs');
const { handleUpdates, isQuiet, onNotification, pushToAccount, releaseHeld, summaryOf } = await import('../server/updater.mjs');
const { runSequels } = await import('../server/sequels.mjs');
const told = [];
onNotification((name, n) => told.push(`${name}: ${n.title}`));
const srv = http.createServer((req, res) => {
  req.user = users[req.headers['x-as']];
  const path = new URL(req.url, 'http://x').pathname;
  void (path.startsWith('/__account') ? handleUpdates(req, res, path) : handleSocial(req, res, path));
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
after(async () => {
  for (const s of [srv, anilist]) s.closeAllConnections(), s.close();
  await wait(700); // the last save
  rmSync(dir, { recursive: true, force: true });
});
const call = async (as, method, path, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method, headers: { 'x-as': as, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const post = (as, path, body) => call(as, 'POST', `/__social${path}`, body);
const get = (as, path) => call(as, 'GET', `/__social${path}`);
let ts = Date.now();
const put = (name, t, id, fields) => commitChanges(storeFor(name), [{ t, id, op: 'put', ts: ++ts, full: true, fields: { id, ...fields } }]);
startSocial();
put('ann', 'manga', '1::/q', { favorite: 1, sourceId: '1', title: 'Big Quest', url: '/q', thumbnailUrl: 'https://site/c.png', genres: ['Action'] });
put('ann', 'chapters', '1::/q/1', { mangaId: '1::/q', read: false, lastPageRead: 4 });

test('cover of the day: the same for all, six tries, and a streak', async () => {
  const first = await get('ann', '/daily');
  assert.deepEqual([first.tries, first.done, first.title, first.max], [[], false, undefined, 6]);
  assert.equal((await get('bo', '/daily')).image, first.image);
  assert.equal((await post('bo', '/daily', { guess: ' ' })).status, 400);
  for (let i = 0; i < 3; i++) await post('bo', '/daily', { guess: 'Nope' });
  assert.equal((await get('bo', '/daily')).hint, 'B__ Q____');
  const won = await post('ann', '/daily', { guess: 'big quest' });
  assert.deepEqual([won.won, won.title, won.streak], [true, 'Big Quest', 1]);
  assert.equal((await post('ann', '/daily', { guess: 'big quest' })).status, 400);
  // not told who had it before being done
  assert.deepEqual((await get('bo', '/daily')).players, []);
  let last;
  for (let i = 0; i < 3; i++) last = await post('bo', '/daily', { guess: 'Nope' });
  assert.deepEqual([last.done, last.won, last.title, last.streak, last.players.length], [true, false, 'Big Quest', 0, 2]);
  assert.deepEqual(afterDay({ streak: 4, best: 4, last: 'mon' }, 'tue', 'mon', true), { streak: 5, best: 5, last: 'tue' });
  assert.deepEqual(afterDay({ streak: 4, best: 7, last: 'sat' }, 'tue', 'mon', true), { streak: 1, best: 7, last: 'tue' });
});

test('quiet hours: held, then one summary', async () => {
  const at = (h) => new Date(`2026-01-10T${h}:00Z`);
  const night = { from: '22:00', to: '07:00', zone: 'UTC' };
  assert.deepEqual(['21:59', '22:00', '03:00', '07:00'].map((h) => isQuiet(night, at(h))), [false, true, true, false]);
  assert.equal(isQuiet({ ...night, zone: 'Asia/Manila' }, at('15:00')), true);
  assert.equal(isQuiet({ from: '13:00', to: '14:00', zone: 'UTC' }, at('15:00')), false);
  const set = (quiet) => call('bo', 'POST', '/__account/updates', { quiet });
  assert.equal((await set({ from: '9:00', to: '10:00', zone: 'UTC' })).status, 400);
  assert.equal((await set({ from: '09:00', to: '10:00', zone: 'Mars' })).status, 400);
  const hm = (ms) => new Date(Date.now() + ms).toISOString().slice(11, 16);
  await set({ from: hm(-3600e3), to: hm(3600e3), zone: 'UTC' });
  told.length = 0;
  await pushToAccount('bo', { title: 'One', body: '', url: '/a', tag: 'x' });
  await pushToAccount('bo', { title: 'One again', body: '', url: '/a', tag: 'x' });
  await pushToAccount('bo', { title: 'Two', body: '', url: '/b', tag: 'y' });
  await releaseHeld();
  assert.deepEqual(told, []);
  assert.equal((await set(null)).quiet, null);
  await releaseHeld();
  await releaseHeld();
  assert.deepEqual(told, ['bo: 2 notifications while it was quiet']);
  // what the app asks for: its kinds only, the newest of each tag
  for (const [pref, tag] of [['airing', 'a'], ['airing', 'a'], ['sequels', 'b'], ['social', 'c']]) await pushToAccount('bo', { title: tag, body: '', url: '/', tag }, pref);
  assert.deepEqual((await call('bo', 'GET', '/__account/updates')).news.map((n) => n.tag), ['a', 'b']);
  assert.equal(summaryOf([{ title: 'Two' }, { title: 'One' }].map((x) => ({ ...x, url: '/' }))).body, 'One · Two');
});

test('a manga being read gets an anime', async () => {
  told.length = 0;
  await runSequels();
  assert.deepEqual(told, []);
  al.adapted = true;
  // a series is looked up once a week
  const now = Date.now;
  Date.now = () => now() + 8 * 864e5;
  await runSequels();
  Date.now = now;
  assert.deepEqual(told, ['ann: Big Quest is getting an anime']);
});
