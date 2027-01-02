// npm test: what the Android app's token opens, and what it doesn't.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-access-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner') });
writeFileSync(process.env.USERS_FILE, JSON.stringify({ secret: 'ab'.repeat(32), users: { ann: { id: 'a1', name: 'ann' } } }));
const { checkAccess } = await import('../server/access.mjs');
const { addAppToken } = await import('../server/users.mjs');
const server = http.createServer(async (req, res) => {
  if (await checkAccess(req, res)) res.end(`in as ${req.user?.name}`);
});
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
after(() => {
  server.close();
  rmSync(dir, { recursive: true, force: true });
});

test('the app token', async () => {
  const token = addAppToken('ann', 'phone');
  const ask = (path, t = token, method = 'GET') =>
    fetch(`http://127.0.0.1:${server.address().port}${path}`, { method, redirect: 'manual', headers: { 'X-API-Token': t } }).then(async (r) => (r.status === 200 && (await r.text()) === 'in as ann'));
  for (const path of ['/__social', '/__social/state', '/sync', '/__anilist/airing', '/__anilist/series?kind=anime&title=x']) assert.equal(await ask(path), true, path);
  for (const path of ['/ext/extensions', '/proxy?url=x', '/__anilistx', '/__remindersx']) assert.equal(await ask(path), false, path);
  assert.equal(await ask('/__anilist/airing', token, 'POST'), false);
  assert.equal(await ask('/__anilist/airing', 'not a token'), false);
  for (const p of ['/__follows', '/__sequels', '/__reminders', '/__admin/overview']) assert.equal(await ask(p), true, p);
  // an episode's videos for a TV, not the rest of the extensions
  assert.equal(await ask('/ext/anime/12/play', token, 'POST'), true);
  // the server's own videos, which the app browses too
  assert.equal(await ask('/ext/anime/80970/popular?page=1'), true);
  assert.equal(await ask('/ext/anime/12/popular?page=1'), false);
  assert.equal(await ask('/ext/anime/12/stream'), false);
  assert.equal(await ask('/ext/anime/12/preferences', token, 'POST'), false);
});

test('browsers are listed, and can be signed out', async () => {
  const { addUser } = await import('../server/users.mjs');
  const { browserName, listBrowsers, signOutBrowsers } = await import('../server/browsers.mjs');
  const { id, v = 1 } = addUser('ben', 'a long password');
  const at = `http://127.0.0.1:${server.address().port}`;
  const signIn = async (ua) => {
    const r = await fetch(`${at}/__login`, { method: 'POST', redirect: 'manual', headers: { 'user-agent': ua }, body: new URLSearchParams({ name: 'ben', password: 'a long password' }) });
    return { 'user-agent': ua, cookie: r.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') };
  };
  const isIn = (headers, path = '/__me') => fetch(at + path, { headers, redirect: 'manual' }).then((r) => r.status === 200);
  const pc = await signIn('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/140.0 Safari/537.36');
  const phone = await signIn('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/140.0 Mobile Safari/537.36');
  assert.ok((await isIn(pc)) && (await isIn(phone)));
  const list = listBrowsers(id, v);
  assert.deepEqual(list.map((b) => b.device).sort(), ['Chrome on Android', 'Chrome on Windows']);
  const sid = (h) => h.cookie.match(/tw_session=([^;]+)/)[1].split('.')[3];
  signOutBrowsers(id, sid(pc));
  assert.ok(await isIn(pc));
  assert.equal(await isIn(phone), false);
  assert.deepEqual(listBrowsers(id, v, sid(pc)).map((b) => b.here), [true]);
  // signing out here takes it off the list, and its cookie is no good anymore
  await isIn(pc, '/__logout');
  assert.equal(await isIn(pc), false);
  assert.equal(listBrowsers(id, v).length, 0);
  assert.equal(browserName('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1'), 'Safari on iPhone');
});
