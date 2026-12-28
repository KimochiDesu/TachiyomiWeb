// npm test: the NSFW filter (tags, who may set them, what it hides) and "Open on your phone".
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-nsfw-'));
const users = { ann: { id: 'a1', name: 'ann', admin: true }, bo: { id: 'b1', name: 'bo' } };
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner') });
writeFileSync(process.env.USERS_FILE, JSON.stringify({ users }));
registerHooks({ load: (url, ctx, next) => (url.endsWith('/server/runner.mjs') ? { format: 'module', shortCircuit: true, source: `export const safeSources = async () => new Set(['1']); export const runnerCover = async () => null; export const runnerCall = async () => ({}); export const sourceNames = async () => new Map(); export const runnerInfo = () => ({}); export const recentFailures = () => []; export const whenReady = async () => true;` } : next(url, ctx)) });
const { handleSocial } = await import('../server/social.mjs');
const { handleNsfw, keepTags, nsfwTest } = await import('../server/nsfw.mjs');
const { handleUpNext } = await import('../server/upnext.mjs');
const { commitChanges, storeFor } = await import('../server/sync.mjs');
const srv = http.createServer((req, res) => {
  req.user = users[req.headers['x-as']];
  const path = new URL(req.url, 'http://x').pathname;
  if (path === '/__account/nsfw') return void handleNsfw(req, res);
  if (path === '/__account/upnext') return void handleUpNext(req, res);
  void handleSocial(req, res, path);
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
after(async () => {
  srv.closeAllConnections();
  srv.close();
  await new Promise((r) => setTimeout(r, 700)); // the last save
  rmSync(dir, { recursive: true, force: true });
});
const call = async (as, method, path, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method, headers: { 'x-as': as, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const tag = (as, body) => call(as, 'POST', '/__account/nsfw', body);

test('extensions: admins tag them for everyone, and new sources of theirs follow', async () => {
  assert.equal((await tag('bo', { pkg: 'x.y', sources: ['7'], on: true })).status, 403);
  assert.deepEqual((await tag('ann', { pkg: 'x.y', sources: ['7'], on: true })).sources, ['7']);
  keepTags([{ pkg: 'x.y', sources: [{ id: '7' }, { id: '8' }] }, { pkg: 'z', sources: [{ id: '9' }] }]);
  assert.deepEqual((await call('bo', 'GET', '/__account/nsfw')).sources, ['7', '8']);
  assert.ok(nsfwTest('bo')({ sourceId: '8' }));
  assert.deepEqual((await tag('ann', { pkg: 'x.y', on: false })).sources, []);
});

test('categories: each account its own; what left the library stays hidden', async () => {
  const put = (t, id, fields) => ({ t, id, op: 'put', ts: Date.now(), fields, full: true });
  commitChanges(storeFor('bo'), [put('categories', 5, { id: 5, name: 'Late', order: 1 }), put('manga', '1::/a', { id: '1::/a', sourceId: '1', url: '/a', favorite: 1, categories: [5] }), put('manga', '1::/b', { id: '1::/b', sourceId: '1', url: '/b', favorite: 0, categories: [], leftCategories: [5] })]);
  assert.equal((await tag('bo', { category: 'Nope', on: true })).status, 404);
  const got = await tag('bo', { category: 'Late', on: true });
  assert.deepEqual([got.categories, got.left], [['Late'], [{ source: '1', url: '/b' }]]);
  assert.deepEqual((await call('ann', 'GET', '/__account/nsfw')).categories, []);
  assert.ok(nsfwTest('bo')({ sourceId: '1', categories: [5] }));
  assert.ok(!nsfwTest('bo')({ sourceId: '1', categories: [] }));
});

test('only read, not in the library: hidden where it plainly belongs to the tagged ones', () => {
  const add = (s, id, fields) => ({ t: 'manga', id: `${s}::/${id}`, op: 'put', ts: Date.now(), full: true, fields: { id: `${s}::/${id}`, sourceId: s, url: `/${id}`, ...fields } });
  const lib = (s, n, categories) => Array.from({ length: n }, (_, i) => add(s, i, { favorite: 1, categories }));
  // 30: all tagged; 32: one that isn't
  commitChanges(storeFor('bo'), [...lib('30', 3, [5]), ...lib('32', 4, [5]), add('32', 'normal', { favorite: 1, categories: [] })]);
  const read = (sourceId, genres) => nsfwTest('bo')({ sourceId, favorite: 0, categories: [], genres });
  assert.deepEqual(['30', '32', '33'].map((s) => read(s)), [true, false, false]);
  assert.ok(read('33', ['Hentai']));
  assert.ok(!nsfwTest('ann')({ sourceId: '33', favorite: 0, genres: ['Hentai'] })); // nothing tagged: no filter
});

test('open on your phone: the last one sent, once, and only your own', async () => {
  const series = (title) => ({ sourceId: '1', url: `/${title}`, title, kind: 'manga' });
  for (const t of ['A', 'B']) assert.equal((await call('bo', 'POST', '/__social/open', { series: series(t) })).status, 200);
  assert.equal((await call('bo', 'POST', '/__social/open', { series: { ...series('L'), sourceId: '0' } })).status, 400);
  assert.equal((await call('bo', 'GET', '/__social/state')).open.series.title, 'B');
  assert.equal((await call('ann', 'POST', '/__social/open/take', {})).series, null);
  assert.equal((await call('bo', 'POST', '/__social/open/take', {})).series.title, 'B');
  assert.equal((await call('bo', 'POST', '/__social/open/take', {})).series, null);
});

test('up next, for the app: in your order, what is tagged NSFW apart', async () => {
  const add = (id, fields) => ({ t: 'manga', id: `2::/${id}`, op: 'put', ts: Date.now(), full: true, fields: { id: `2::/${id}`, sourceId: '2', url: `/${id}`, title: id, favorite: 1, ...fields } });
  commitChanges(storeFor('ann'), [add('x', { categories: [] }), add('y', { categories: [] }), add('gone', { favorite: 0 })]);
  const put = (url, place) => call('ann', 'POST', '/__account/upnext', { kind: 'manga', sourceId: '2', url, place });
  assert.equal((await put('/gone', 5)).status, 404);
  assert.equal((await put('/x', -1)).status, 400);
  await put('/x', 20);
  assert.deepEqual((await put('/y', 10)).items.map((i) => i.title), ['y', 'x']);
  assert.deepEqual((await call('ann', 'GET', '/__account/upnext?nsfw=1')).items, []);
  assert.deepEqual((await put('/y', 0)).items.map((i) => i.title), ['x']);
  assert.deepEqual((await call('bo', 'GET', '/__account/upnext')).items, []);
});
