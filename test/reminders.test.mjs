// npm test: "tell me when it airs": told once per episode, moved broadcasts, and over when the anime ends.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-remind-'));
const users = { ann: { id: 'a1', name: 'ann' }, bo: { id: 'b1', name: 'bo' } };
const show = { id: 7, siteUrl: 'https://anilist.co/anime/7', status: 'RELEASING', isAdult: false, title: { userPreferred: 'My Show', romaji: 'My Show', english: null, native: null }, synonyms: [], coverImage: { large: null }, nextAiringEpisode: null };
const airs = (at, episode) => (show.nextAiringEpisode = { airingAt: Math.floor(at / 1000), episode });
const api = http.createServer(async (req, res) => {
  let body = '';
  for await (const c of req) body += c;
  const { ids } = JSON.parse(body).variables;
  res.end(JSON.stringify({ data: { Page: { pageInfo: { hasNextPage: false }, media: ids.includes(7) ? [show] : [] } } }));
});
await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), REMINDER_CHECK_MS: '0', ANILIST_API: `http://127.0.0.1:${api.address().port}` });
writeFileSync(process.env.USERS_FILE, JSON.stringify({ users }));
(await import('node:fs')).mkdirSync(join(dir, 'sync'));
const { handleReminders, runReminders } = await import('../server/reminders.mjs');
const { onNotification } = await import('../server/updater.mjs');
const told = [];
onNotification((name, n) => told.push(`${name}: ${n.title}`));
const srv = http.createServer((req, res) => {
  req.user = users[req.headers['x-as']];
  void handleReminders(req, res);
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
after(() => {
  for (const s of [srv, api]) s.closeAllConnections(), s.close();
  rmSync(dir, { recursive: true, force: true });
});
const call = async (as, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}/__reminders`, { method: body ? 'POST' : 'GET', headers: { 'x-as': as, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };

test('reminders', async () => {
  const soon = Date.now() + 3600e3;
  airs(soon, 5);
  assert.equal((await call('ann', { id: 99, on: true })).status, 404);
  assert.equal((await call('ann', { id: '7', on: true })).status, 400);
  assert.equal((await call('ann', { id: 7, on: true })).items[0].next.episode, 5);
  assert.deepEqual((await call('bo')).items, []);
  // it moved up: told when it airs, once, and only those who asked
  airs(Date.now() - 1000, 5);
  await runReminders();
  assert.deepEqual(told, []);
  await runReminders();
  assert.deepEqual(told, ['ann: My Show: episode 5 just aired']);
  // AniList still says 5 for a while
  await runReminders();
  await runReminders();
  assert.equal(told.length, 1);
  assert.equal((await call('ann')).items[0].next, null);
  airs(soon, 6);
  await runReminders();
  assert.equal((await call('ann')).items[0].next.episode, 6);
  // the last one aired
  Object.assign(show, { status: 'FINISHED', nextAiringEpisode: null });
  await runReminders();
  assert.deepEqual((await call('ann')).items, []);
  assert.equal((await call('bo', { id: 7, on: true })).status, 400);
});
