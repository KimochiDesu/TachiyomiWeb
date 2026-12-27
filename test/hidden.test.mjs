// npm test: extensions hidden from a group of people (server/hidden.mjs).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-hidden-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), RUNNER_ENABLED: '0' });
const users = await import('../server/users.mjs');
const { hiddenFrom, keepHidden, setHidden } = await import('../server/hidden.mjs');
const { handleAdmin } = await import('../server/admin.mjs');
const { handleNsfw } = await import('../server/nsfw.mjs');
const { handleRunner } = await import('../server/runner.mjs');
const { novelCall, novelSourceId } = await import('../server/novels.mjs');
for (const n of ['ann', 'bo', 'cy']) users.addUser(n, 'a-test-password');
const srv = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  req.user = users.getUser(String(req.headers['x-as']));
  void (path.startsWith('/__admin') ? handleAdmin(req, res, path) : path.startsWith('/ext') ? handleRunner(req, res) : handleNsfw(req, res));
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
after(() => { srv.closeAllConnections(); srv.close(); rmSync(dir, { recursive: true, force: true }); });
const call = async (as, method, path, body) => {
  const r = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method, headers: { 'x-as': as, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json() };
};
const id = (n) => users.getUser(n).id;
let b;

test('only for the people of that group, and never for admins', async () => {
  b = (await call('ann', 'POST', '/__admin/groups', { name: 'B', people: [id('cy')] })).body.id;
  setHidden(b, ['x.one'], [{ pkg: 'x.one', sources: [{ id: 5 }] }, { pkg: 'x.two', sources: [{ id: 6 }] }]);
  assert.deepEqual((await call('cy', 'GET', '/__account/nsfw')).body.hidden, { pkgs: ['x.one'], sources: ['5'] });
  assert.deepEqual((await call('bo', 'GET', '/__account/nsfw')).body.hidden, { pkgs: [], sources: [] });
  assert.equal(hiddenFrom({ name: 'cy', admin: true }).pkgs.size, 0);
  // the runner is off here: 503 is what gets through to it
  for (const [as, path, status] of [['cy', '/ext/sources/5/popular', 403], ['cy', '/ext/anime/5/videos', 403], ['cy', '/ext/sources/5/preferences', 403], ['cy', '/ext/sources', 403], ['cy', '/ext/sources/6/popular', 503], ['bo', '/ext/sources/5/popular', 503], ['ann', '/ext/sources/5/popular', 503]]) assert.equal((await call(as, 'GET', path)).status, status, `${as} ${path}`);
});

test('an update with more sources stays hidden, and so does one that cannot be looked up now', async () => {
  keepHidden([{ pkg: 'x.one', sources: [{ id: 5 }, { id: 7 }] }]);
  assert.deepEqual([...hiddenFrom({ name: 'cy' }).sources], ['5', '7']);
  assert.deepEqual((await call('ann', 'POST', `/__admin/groups/${b}`, { name: 'B', hidden: ['x.one'] })).body.groups[1].hidden, ['x.one']);
  assert.deepEqual([...hiddenFrom({ name: 'cy' }).sources], ['5', '7']);
  assert.equal((await call('ann', 'POST', `/__admin/groups/${b}`, { name: 'B', hidden: ['x.none'] })).status, 400);
  assert.equal((await call('ann', 'POST', `/__admin/groups/${b}`, { name: 'B', hidden: 'x.one' })).status, 400);
  assert.equal((await call('cy', 'POST', `/__admin/groups/${b}`, { name: 'B', hidden: [] })).status, 403);
  assert.deepEqual([...hiddenFrom({ name: 'cy' }).pkgs], ['x.one']);
});

test('left out of the list, from the main group too, until it is shown or the group is gone', { skip: !existsSync('dist/novelhost.mjs') && 'needs npm run build' }, async (t) => {
  const real = globalThis.fetch;
  const plugin = "exports.default = { id: 'demo', name: 'Demo', site: 'https://demo.example/', version: '1.0.0', popularNovels: async () => [], searchNovels: async () => [], parseNovel: async () => ({}), parseChapter: async () => '' };";
  t.mock.method(globalThis, 'fetch', async (u, o) => {
    if (String(u) === 'https://repo.example/p.json') return Response.json([{ id: 'demo', name: 'Demo', lang: 'English', version: '1.0.0', url: 'https://repo.example/demo.js' }]);
    if (String(u) === 'https://repo.example/demo.js') return new Response(plugin);
    return real(u, o);
  });
  await novelCall('/extensions/install', { pkg: 'lnreader.demo', repoUrl: 'https://repo.example/p.json' });
  const list = async (as) => (await call(as, 'GET', '/ext/extensions')).body.map((e) => e.pkg);
  assert.deepEqual((await call('ann', 'POST', '/__admin/groups/main', { name: 'A', hidden: ['lnreader.demo'] })).body.groups[0].hidden, ['lnreader.demo']);
  assert.deepEqual([await list('ann'), await list('bo'), await list('cy')], [['lnreader.demo'], [], ['lnreader.demo']]);
  assert.equal((await call('bo', 'GET', `/ext/sources/${novelSourceId('demo')}/popular`)).status, 403);
  assert.equal((await call('cy', 'GET', `/ext/sources/${novelSourceId('demo')}/popular`)).status, 200);
  await call('ann', 'POST', '/__admin/groups/main', { name: 'A' }); // a name alone hides nothing less
  assert.deepEqual(await list('bo'), []);
  await call('ann', 'POST', '/__admin/groups/main', { name: 'A', hidden: [] });
  assert.deepEqual(await list('bo'), ['lnreader.demo']);
  await call('ann', 'DELETE', `/__admin/groups/${b}`);
  assert.equal(hiddenFrom({ name: 'cy' }).pkgs.size, 0);
  await novelCall('/extensions/uninstall', { pkg: 'lnreader.demo' });
});
