// npm test: groups of people (Admin → Groups): each sees only its own people and the admins, everywhere names appear.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-groups-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner') });
const users = await import('../server/users.mjs');
const { handleSocial } = await import('../server/social.mjs');
const { handleAdmin } = await import('../server/admin.mjs');
const { handleAccount } = await import('../server/account.mjs');
const { handleInvite, createInvite } = await import('../server/invites.mjs');
const { onNotification } = await import('../server/updater.mjs');
// ann is the admin; bo and cy stay in the main group, dee and eve go to the other
const id = {};
for (const n of ['ann', 'bo', 'cy', 'dee', 'eve']) id[n] = users.addUser(n, 'a-test-password').id;
const told = [];
onNotification((name, n) => told.push(`${name}: ${n.title}`));

const srv = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  if (path.startsWith('/__invite/')) return void handleInvite(req, res, path.slice(10), { signIn() {}, tooMany: () => false, recordFailure() {}, nameOf: () => '' });
  req.user = users.getUser(String(req.headers['x-as']));
  void (path.startsWith('/__admin') ? handleAdmin(req, res, path) : path.startsWith('/__account') ? handleAccount(req, res) : handleSocial(req, res, path));
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${srv.address().port}`;
after(async () => {
  srv.closeAllConnections();
  srv.close();
  await wait(700); // the last save
  rmSync(dir, { recursive: true, force: true });
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (as, method, path, body) => {
  const r = await fetch(base + path, { method, headers: { 'x-as': as, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};
const post = (as, path, body) => call(as, 'POST', `/__social${path}`, body);
const get = (as, path) => call(as, 'GET', `/__social${path}`);
const state = (as) => get(as, '/state');
const names = async (as) => (await state(as)).people.map((p) => p.name).join(' ');
const texts = async (as, w) => (await get(as, `/messages?with=${encodeURIComponent(w)}`)).messages?.map((m) => m.text);
const series = { sourceId: '1', url: '/s', title: 'Show', kind: 'anime' };
const comments = '/comments?kind=anime&title=Show';
/** everything the server tells someone while `fn` runs */
async function heard(as, fn) {
  const stop = new AbortController();
  const r = await fetch(`${base}/__social/events`, { headers: { 'x-as': as }, signal: stop.signal });
  let out = '';
  const reading = (async () => { for await (const c of r.body) out += Buffer.from(c); })().catch(() => {});
  await fn();
  await wait(80);
  stop.abort();
  await reading;
  return out;
}
let b; // the second group

test('one group: everyone sees everyone, as before', async () => {
  assert.equal(await names('bo'), 'ann bo cy dee eve');
  assert.deepEqual((await state('ann')).groups, []);
  await post('dee', '/messages', { to: 'everyone', text: 'before' });
  await post('dee', '/messages', { to: id.bo, text: 'hello bo' });
  await post('bo', '/share', { to: [id.dee], items: [series] });
  await post('bo', '/groups', { name: 'Mixed', members: [id.cy, id.dee] });
  const c = await post('dee', '/comments', { kind: 'anime', title: 'Show', text: 'from dee', series });
  await post('bo', '/comments', { kind: 'anime', title: 'Show', text: 'bo answers', parent: c.comment.id });
});

test('only admins make them, and names are their own', async () => {
  assert.equal((await call('bo', 'POST', '/__admin/groups', { name: 'X', people: [] })).status, 403);
  const made = await call('ann', 'POST', '/__admin/groups', { name: 'Group B', people: [id.dee, id.eve, id.ann] });
  assert.deepEqual(made.groups.map((g) => g.name), ['Group A', 'Group B']);
  b = made.id;
  assert.equal((await call('ann', 'POST', '/__admin/groups', { name: 'group b', people: [] })).status, 400);
  assert.equal((await call('ann', 'POST', '/__admin/groups', { name: ' ' })).status, 400);
  assert.equal((await call('ann', 'POST', `/__admin/groups/${b}`, { name: 'Cousins' })).groups[1].name, 'Cousins'); // people stay
  assert.equal((await call('ann', 'POST', '/__admin/groups/main', { name: 'Friends' })).groups[0].name, 'Friends');
});

test('people: their own group and the admins; admins everyone', async () => {
  assert.equal(await names('bo'), 'ann bo cy');
  assert.equal(await names('dee'), 'ann dee eve');
  assert.equal(await names('ann'), 'ann bo cy dee eve');
});

test('what the two sides had together is hidden, both ways', async () => {
  for (const [me, other] of [['bo', 'dee'], ['dee', 'bo']]) {
    const s = await state(me);
    assert.ok(!JSON.stringify([s.people, s.conversations.filter((c) => c.with !== 'everyone'), s.shares, s.sent, s.groups]).includes(id[other]), me);
    assert.equal((await get(me, `/messages?with=${id[other]}`)).status, 404);
    for (const [path, body] of [['/messages', { to: id[other], text: 'x' }], ['/typing', { to: id[other] }], ['/share', { to: [id[other]], items: [series] }], ['/party', { to: [id[other]], series, episode: { url: '/e' } }], ['/plan', { to: id[other], series, when: Date.now() + 1e6 }], ['/note', { user: id[other], text: 'x' }], ['/report', { user: id[other] }], ['/mute', { with: id[other], muted: true }], ['/groups', { name: 'x', members: [id[other]] }]])
      assert.ok((await post(me, path, body)).status >= 400, `${me} ${path}`);
    assert.equal((await get(me, `/badges/${id[other]}`)).status, 404);
  }
  assert.deepEqual((await state('bo')).groups[0].members, [id.bo, id.cy]);
  assert.equal((await state('dee')).groups.length, 0);
});

test('comments: hidden with the replies to them, and nobody hears of the others’', async () => {
  assert.deepEqual((await get('bo', comments)).comments, []);
  assert.deepEqual((await get('cy', '/comments/feed')).comments, []);
  assert.deepEqual((await get('ann', comments)).comments.map((c) => c.text), ['from dee', 'bo answers']);
  const { comment, key } = await post('ann', '/comments', { kind: 'anime', title: 'Show', text: 'admin' });
  await post('bo', '/comments', { kind: 'anime', title: 'Show', text: 'bo to ann', parent: comment.id });
  told.length = 0;
  const seen = await heard('bo', async () => {
    await post('dee', '/comments', { kind: 'anime', title: 'Show', text: 'dee to ann @bo', parent: comment.id });
    await post('dee', `/comments/${comment.id}/react`, { key, emoji: '👍' });
    await post('dee', '/status', { text: 'busy' });
    await (await fetch(`${base}/__social/events`, { headers: { 'x-as': 'dee' } })).body.cancel();
  });
  assert.ok(!seen.includes(id.dee) && !seen.includes('busy'), seen);
  assert.ok(!told.some((t) => t.startsWith('bo')), told.join());
  assert.deepEqual((await get('bo', comments)).comments.map((c) => [c.text, c.reactions ?? {}]), [['admin', {}], ['bo to ann', {}]]);
  assert.deepEqual((await get('eve', comments)).comments.map((c) => c.text), ['from dee', 'admin', 'dee to ann @bo']);
});

test('each group has its own Everyone; admins are in both', async () => {
  told.length = 0;
  await post('dee', '/messages', { to: 'everyone', text: 'only us @bo @eve' });
  assert.deepEqual(told.sort(), ['ann: dee · Everyone · Cousins', 'eve: dee mentioned you']);
  assert.deepEqual(await texts('eve', 'everyone'), ['only us @bo @eve']);
  assert.deepEqual(await texts('bo', 'everyone'), ['before']);
  const other = (await state('ann')).groups.find((g) => g.everyone);
  assert.equal(other.name, 'Everyone · Cousins');
  await post('ann', '/messages', { to: other.id, text: 'hi cousins' });
  assert.deepEqual(await texts('dee', 'everyone'), ['only us @bo @eve', 'hi cousins']);
  for (const [who, w] of [['bo', other.id], ['dee', 'everyone:main'], ['ann', 'everyone:nope']]) {
    assert.equal((await post(who, '/messages', { to: w, text: 'in' })).status, 404, `${who} ${w}`);
    assert.equal((await get(who, `/messages?with=${w}`)).status, 404);
  }
  assert.equal((await post('ann', `/groups/${other.id}`, { remove: [id.ann] })).status, 400);
});

test('group chats and watch parties never mix the two', async () => {
  assert.equal((await post('ann', '/groups', { name: 'x', members: [id.bo, id.dee] })).status, 400);
  assert.equal((await post('ann', '/party', { to: [id.bo, id.dee], series, episode: { url: '/e' } })).status, 400);
  const { group } = await post('ann', '/groups', { name: 'y', members: [id.dee] });
  assert.equal((await post('ann', `/groups/${group.id}`, { add: [id.bo] })).status, 400);
  assert.deepEqual((await post('ann', `/groups/${group.id}`, { add: [id.eve] })).group.members, [id.ann, id.dee, id.eve]);
});

test('scores and pictures too', async () => {
  assert.equal((await fetch(`${base}/__account/avatar/${id.dee}`, { headers: { 'x-as': 'bo' } })).status, 404);
  await fetch(`${base}/__account/avatar`, { method: 'PUT', headers: { 'x-as': 'dee' }, body: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
  const avatar = async (as) => (await fetch(`${base}/__account/avatar/${id.dee}`, { headers: { 'x-as': as } })).status;
  assert.deepEqual([await avatar('eve'), await avatar('ann'), await avatar('bo')], [200, 200, 404]);
});

test('an invite puts someone in a group, unless it is gone', async () => {
  const join = (token, name) => fetch(`${base}/__invite/${token}`, { method: 'POST', redirect: 'manual', body: new URLSearchParams({ name, password: 'a-test-password', password2: 'a-test-password' }) }).then((r) => r.status);
  assert.equal(await join(createInvite(id.ann, { group: b }).token, 'fay'), 303);
  assert.equal(await names('fay'), 'ann dee eve fay');
  assert.equal(await join(createInvite(id.ann).token, 'gus'), 303);
  assert.equal(await names('gus'), 'ann bo cy gus');
  assert.throws(() => createInvite(id.ann, { group: 'nope' }));
  const late = createInvite(id.ann, { group: b });
  // moved back: what was hidden is there again; the group's own chat goes with it
  assert.equal((await call('ann', 'DELETE', `/__admin/groups/${b}`)).groups.length, 1);
  assert.equal(await join(late.token, 'hal'), 400);
  assert.equal(await names('bo'), 'ann bo cy dee eve fay gus');
  assert.deepEqual(await texts('dee', id.bo), ['hello bo']);
  assert.deepEqual(await texts('dee', 'everyone'), ['before']);
  assert.equal((await state('dee')).groups.find((g) => g.name === 'Mixed').members.length, 3);
  assert.equal((await state('bo')).sent.length, 1);
});
