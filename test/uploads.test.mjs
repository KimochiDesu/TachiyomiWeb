// npm test: what admins put on the server from the website (server/uploads.mjs).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-uploads-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), RUNNER_ENABLED: '0' });
delete process.env.LOCAL_VIDEOS;
const { handleAdmin } = await import('../server/admin.mjs');
const { handleRunner } = await import('../server/runner.mjs');
const server = http.createServer((q, r) => {
  q.user = { id: 'x', name: 'x', admin: q.headers.who === 'admin' };
  const path = new URL(q.url, 'http://x').pathname;
  return path.startsWith('/__admin') ? handleAdmin(q, r, path) : handleRunner(q, r);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });
const ask = async (method, path, query, body, who = 'admin') => {
  const r = await fetch(`http://127.0.0.1:${server.address().port}${path}?${new URLSearchParams(query)}`, { method, body, headers: { who } });
  const text = await r.text();
  return { status: r.status, text, json: text.startsWith('{') || text.startsWith('[') ? JSON.parse(text) : null };
};
const send = (name, show, size, at, body, who) => ask('POST', '/__admin/videos', { name, show, size, at }, body, who);

test('a video comes in parts, goes on where it broke off, and can be deleted', async () => {
  const all = Buffer.from('0123456789');
  assert.equal((await send('Ep 1.mkv', 'Show', 10, 0, undefined, 'someone')).status, 403);
  assert.deepEqual((await send('Ep 1.mkv', 'Show', 10, 0)).json, { at: 0 });
  assert.deepEqual((await send('Ep 1.mkv', 'Show', 10, 0, all.subarray(0, 6))).json, { at: 6 });
  // not listed while it's half there, and a part that's there isn't added twice
  assert.deepEqual((await ask('GET', '/__admin/videos')).json.files, []);
  assert.deepEqual((await send('Ep 1.mkv', 'Show', 10, 0, all.subarray(0, 6))).json, { at: 6 });
  assert.deepEqual((await send('Ep 1.mkv', 'Show', 10, 6, all.subarray(6))).json, { at: 10 });
  assert.equal(readFileSync(join(dir, 'videos/Show/Ep 1.mkv'), 'utf8'), '0123456789');
  assert.match((await send('Ep 1.mkv', 'Show', 10, 0, all)).json.error, /already/);
  assert.equal((await send('More.mp4', '', 3, 0, all)).status, 400);
  assert.deepEqual((await ask('GET', '/__admin/videos')).json.files, [{ path: 'Show/Ep 1.mkv', size: 10 }]);
  assert.equal((await ask('DELETE', '/__admin/videos', { path: '../users.json' })).status, 400);
  assert.deepEqual((await ask('DELETE', '/__admin/videos', { path: 'Show/Ep 1.mkv' })).json.files, []);
  assert.ok(!existsSync(join(dir, 'videos/Show')));
});

test('names stay in the folder, and only videos and what belongs to them come in', async () => {
  for (const [name, show] of [['../../x.mkv', '..\\..'], ['/etc/x.mkv', '/'], ['x.exe', ''], ['.mkv', ''], ['', '']]) {
    const r = await send(name, show, 1, 0, 'x');
    assert.ok(r.status === 400 || !(await ask('GET', '/__admin/videos')).json.files.some((f) => /\.\.|^\//.test(f.path)), name);
  }
  assert.ok(!existsSync(join(dir, 'x.mkv')) && !existsSync(join(dir, '../x.mkv')));
});

test('subtitles of an episode: admins change them, everyone gets them', async () => {
  const at = '/ext/anime/123/subtitles', episode = '/show/1?x=1';
  const vtt = 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n';
  const add = (body, who) => ask('POST', at, { episode }, JSON.stringify(body), who);
  assert.equal((await add({ name: 'Mine', vtt }, 'someone')).status, 403);
  assert.equal((await add({ name: 'Bad', vtt: '<script>' })).status, 400);
  const { id } = (await add({ name: 'Mine', vtt })).json;
  assert.deepEqual((await ask('GET', at, { episode }, undefined, 'someone')).json, [{ id, name: 'Mine' }]);
  assert.equal((await ask('GET', at, { episode, id }, undefined, 'someone')).text, vtt);
  assert.equal((await ask('GET', at, { episode, id: '../users.json' })).status, 404);
  assert.deepEqual((await ask('GET', at, { episode: '/show/2' })).json, []);
  // the synced one in place of it
  assert.equal((await add({ id, name: 'Mine, synced', vtt: vtt.replace('Hi', 'Ho') })).json.id, id);
  assert.deepEqual((await ask('GET', at, { episode })).json, [{ id, name: 'Mine, synced' }]);
  assert.equal((await ask('DELETE', at, { episode, id }, undefined, 'someone')).status, 403);
  // for a TV, moved in time: by its address alone
  const built = existsSync('dist/subtitles.mjs');
  const [path, query] = (await ask('POST', at, { cast: 1 }, JSON.stringify({ vtt, shift: built ? 2 : 0 }), 'someone')).json.url.split('?');
  assert.match((await ask('GET', `/ext/anime/123/${path}`, query)).text, built ? /00:00:03\.000 --> 00:00:04\.000\nHi/ : /Hi/);
  assert.equal((await ask('POST', at, { cast: 1 }, JSON.stringify({ vtt: '<script>' }))).status, 400);
  await ask('DELETE', at, { episode, id });
  assert.deepEqual((await ask('GET', at, { episode })).json, []);
});
