// npm test: "View as": an admin tries out someone's rights. It only ever takes rights away, and shows nobody's own things.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-viewas-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), RUNNER_ENABLED: '0' });
const users = await import('../server/users.mjs');
const { checkAccess } = await import('../server/access.mjs');
const { handleAccount } = await import('../server/account.mjs');
const { handleAdmin } = await import('../server/admin.mjs');
const { handleNsfw } = await import('../server/nsfw.mjs');
const { handleRunner } = await import('../server/runner.mjs');
const { handleSocial } = await import('../server/social.mjs');
const { setHidden } = await import('../server/hidden.mjs');
const id = {};
for (const n of ['ann', 'bo', 'cy', 'dee']) id[n] = users.addUser(n, 'a-test-password', n === 'dee').id; // ann, the first, is an admin too
const b = users.saveCircle(null, { name: 'B', people: [id.cy] }).id;
setHidden(b, ['x.one'], [{ pkg: 'x.one', sources: [{ id: 5 }] }]);

const srv = http.createServer(async (req, res) => {
  if (!(await checkAccess(req, res))) return;
  const path = new URL(req.url, 'http://x').pathname;
  const go = path.startsWith('/__admin') ? handleAdmin : path.startsWith('/ext') ? handleRunner : path.startsWith('/__social') ? handleSocial : path === '/__account/nsfw' ? handleNsfw : handleAccount;
  void users.viewingAs(req.user, () => go(req, res, path));
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
after(async () => {
  srv.closeAllConnections();
  srv.close();
  await new Promise((r) => setTimeout(r, 700)); // the last save
  rmSync(dir, { recursive: true, force: true });
});
const at = `http://127.0.0.1:${srv.address().port}`;
const signIn = async (name) => (await fetch(`${at}/__login`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ name, password: 'a-test-password' }) })).headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
const cookie = { ann: await signIn('ann'), bo: await signIn('bo') };
const call = async (as, view, path, body) => {
  const r = await fetch(at + path, { method: body ? 'POST' : 'GET', headers: { cookie: `${cookie[as]}; tw_view=${id[view] ?? view}`, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  const text = await r.text();
  return { status: r.status, body: text && JSON.parse(text) };
};
const people = async (as, view) => (await call(as, view, '/__social/state')).body.people.map((p) => p.name).sort();

test('an admin has that person’s rights, and stays themselves', async () => {
  const me = (await call('ann', 'cy', '/__me')).body;
  assert.deepEqual([me.name, me.admin, me.viewAs], ['ann', false, 'cy']);
  assert.equal((await call('ann', 'cy', '/__admin/overview')).status, 403);
  assert.equal((await call('ann', 'cy', '/ext/extensions/install', { url: 'x' })).status, 403);
  assert.equal((await call('ann', 'cy', '/ext/sources/5/popular')).status, 403); // hidden from cy's group
  assert.deepEqual((await call('ann', 'cy', '/__account/nsfw')).body.hidden.pkgs, ['x.one']);
  assert.deepEqual((await call('ann', 'bo', '/__account/nsfw')).body.hidden.pkgs, []);
  const account = (await call('ann', 'cy', '/__account')).body;
  assert.deepEqual([account.me.name, account.me.admin, account.users], ['ann', false, undefined]);
  assert.equal((await call('ann', 'cy', `/__account/users/ann`, { admin: true })).status, 403);
  assert.deepEqual(await people('ann', 'cy'), ['ann', 'cy', 'dee']); // cy's group and the admins, not bo
  assert.equal((await call('ann', 'cy', '/__social/state')).body.admin, false);
});

test('in Social it is only for looking', async () => {
  assert.equal((await call('ann', 'cy', '/__social/messages', { to: id.cy, text: 'hi' })).status, 403);
  assert.equal((await call('ann', 'cy', '/__social/events')).status, 204);
});

test('nothing sticks: at the same moment and afterwards the admin is an admin', async () => {
  const both = await Promise.all(Array.from({ length: 20 }, (_, i) => people('ann', i % 2 ? 'cy' : 'none')));
  both.forEach((p, i) => assert.equal(p.length, i % 2 ? 3 : 4));
  assert.equal((await call('ann', 'none', '/__me')).body.admin, true);
  assert.equal(users.getUser('ann').admin, true);
});

test('never more rights: not for someone who is no admin, and an admin can’t be viewed as', async () => {
  for (const view of ['ann', 'cy']) {
    const me = (await call('bo', view, '/__me')).body;
    assert.deepEqual([me.name, me.admin, me.viewAs], ['bo', false, undefined]);
    assert.deepEqual(await people('bo', view), ['ann', 'bo', 'dee']);
  }
  assert.equal((await call('ann', 'dee', '/__me')).body.viewAs, undefined);
});
