// npm test: polls in chat.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-polls-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner') });
const users = { ann: { id: 'a1', name: 'ann', admin: true }, bo: { id: 'b1', name: 'bo' }, cy: { id: 'c1', name: 'cy' } };
writeFileSync(process.env.USERS_FILE, JSON.stringify({ users }));
const { handleSocial } = await import('../server/social.mjs');
const srv = http.createServer((req, res) => {
  req.user = users[req.headers['x-as']];
  void handleSocial(req, res, new URL(req.url, 'http://x').pathname);
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
after(() => { srv.closeAllConnections(); srv.close(); try { rmSync(dir, { recursive: true, force: true }); } catch {} });
const post = async (as, path, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/__social${path}`, { method: 'POST', headers: { 'x-as': as, 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };

test('a poll: one vote each, taken back or moved, ended by whoever made it or an admin', async () => {
  assert.equal((await post('bo', '/messages', { to: 'a1', text: 'Tonight?', poll: ['One', ' One '] })).status, 400);
  assert.equal((await post('bo', '/messages', { to: 'a1', text: '', poll: ['One', 'Two'] })).status, 400);
  const first = await post('bo', '/messages', { to: 'a1', text: 'Tonight?', poll: ['One', 'Two', ''] });
  assert.equal(first.status, 200, first.error);
  const { message } = first;
  const at = `/messages/${message.id}`;
  const votes = (r) => r.poll.options.map((o) => o.votes);
  assert.deepEqual(votes(await post('ann', `${at}/vote`, { with: 'b1', option: 0 })), [['a1'], []]);
  assert.deepEqual(votes(await post('ann', `${at}/vote`, { with: 'b1', option: 1 })), [[], ['a1']]);
  assert.deepEqual(votes(await post('ann', `${at}/vote`, { with: 'b1', option: null })), [[], []]);
  for (const option of [2, -1, 'length', undefined]) assert.equal((await post('ann', `${at}/vote`, { with: 'b1', option })).status, 400);
  // someone outside the conversation
  assert.equal((await post('cy', `${at}/vote`, { with: 'b1', option: 0 })).status, 404);

  const all = (await post('ann', '/messages', { to: 'everyone', text: 'Which?', poll: ['One', 'Two'] })).message;
  assert.equal((await post('bo', `/messages/${all.id}/close`, { with: 'everyone' })).status, 403);
  assert.ok((await post('ann', `/messages/${all.id}/close`, { with: 'everyone' })).poll.closed);
  assert.equal((await post('bo', `/messages/${all.id}/vote`, { with: 'everyone', option: 0 })).status, 400);
});
