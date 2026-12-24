// npm test: what the Android app's token opens, and what it doesn't.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-access-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner') });
writeFileSync(process.env.USERS_FILE, JSON.stringify({ users: { ann: { id: 'a1', name: 'ann' } } }));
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
  for (const path of ['/ext/extensions', '/proxy?url=x', '/__anilistx', '/__reminders']) assert.equal(await ask(path), false, path);
  assert.equal(await ask('/__anilist/airing', token, 'POST'), false);
  assert.equal(await ask('/__anilist/airing', 'not a token'), false);
});
