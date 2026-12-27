// npm test: bugs found by going through the code (1.7.4), each with the situation that caused it.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-bugs-'));
const envIn = (d) => ({ USERS_FILE: join(d, 'users.json'), SYNC_DATA: join(d, 'sync'), RUNNER_DATA: join(d, 'runner'), BACKUP_DIR: join(d, 'backups'), RUNNER_ENABLED: '0' });
Object.assign(process.env, envIn(dir));
const users = await import('../server/users.mjs');
const { commitChanges, forgetStore, handleSync, storeFor } = await import('../server/sync.mjs');
const { handleSocial } = await import('../server/social.mjs');
const { saveChapters } = await import('../server/updater.mjs');
const { makeBackup } = await import('../server/backups.mjs');
for (const n of ['ann', 'bo']) users.addUser(n, 'a-test-password');

const srv = http.createServer((req, res) => {
  const path = new URL(req.url, 'http://x').pathname;
  req.user = users.getUser(String(req.headers['x-as']));
  void (path.startsWith('/sync') ? handleSync(req, res) : handleSocial(req, res, path));
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${srv.address().port}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
after(async () => {
  srv.closeAllConnections();
  srv.close();
  await wait(700); // Social's last save
  rmSync(dir, { recursive: true, force: true });
});
const post = async (as, path, body, type = 'application/json') => {
  const r = await fetch(base + path, { method: 'POST', headers: { 'x-as': as, 'Content-Type': type }, body: Buffer.isBuffer(body) ? body : JSON.stringify(body) });
  return { status: r.status, ...(await r.json()) };
};

const M = 'src::/m';
const put = (name, t, id, fields, ts = Date.now()) => commitChanges(storeFor(name), [{ t, id, op: 'put', ts, full: true, fields: { id, ...fields } }]);

/** The whole server on a free port, with its own data folder. */
async function startServer(d) {
  const probe = http.createServer();
  await new Promise((ok) => probe.listen(0, '127.0.0.1', ok));
  const port = probe.address().port;
  await new Promise((ok) => probe.close(ok));
  const child = spawn(process.execPath, ['server.mjs'], { env: { ...process.env, ...envIn(d), PORT: String(port), BACKUPS: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  const gone = new Promise((ok) => child.once('exit', ok));
  await new Promise((ok) => {
    for (const s of [child.stdout, child.stderr]) s.on('data', (b) => (out += b).includes('running at') && ok());
    void gone.then(ok);
  });
  /** the status of a raw request (fetch would tidy up the address) */
  const status = (path) =>
    new Promise((ok) => http.get({ host: '127.0.0.1', port, path }, (r) => (r.resume(), ok(r.statusCode))).on('error', () => ok('no answer')));
  return { status, stop: async () => (child.kill(), await gone) };
}

test('an address that cannot be read does not stop the server', async () => {
  const d = join(dir, 'whole');
  mkdirSync(d);
  const s = await startServer(d);
  try {
    assert.equal(await s.status('/%E0%A4%A'), 400);
    assert.equal(await s.status('//'), 400);
    assert.equal(await s.status('/'), 200);
  } finally {
    await s.stop();
  }
});

test('an accounts file that cannot be read lets nobody in', async () => {
  const d = join(dir, 'broken');
  mkdirSync(d);
  writeFileSync(join(d, 'users.json'), '{"users": {"ann"');
  const s = await startServer(d);
  try {
    assert.notEqual(await s.status('/'), 200);
  } finally {
    await s.stop();
  }
  assert.equal(readFileSync(join(d, 'users.json'), 'utf8'), '{"users": {"ann"'); // and it's left as it was
});

test('a new account with a removed account\'s name starts empty', async () => {
  users.addUser('cy', 'a-test-password');
  put('cy', 'manga', M, { title: 'Private' });
  const kept = users.removeUser('cy');
  forgetStore('cy');
  assert.match(readFileSync(join(kept, 'journal.jsonl'), 'utf8'), /Private/); // still on disk for the admin
  users.addUser('cy', 'a-test-password');
  assert.equal(storeFor('cy').records.size, 0);
});

test('names like "constructor" are just unknown names', async () => {
  assert.equal(await users.verifyPassword('constructor', 'x'), null);
  assert.equal(users.getUser('constructor'), null);
});

test('a change saved after a crash cut the last line survives the next start', () => {
  put('bo', 'manga', 'a', { title: 'A' });
  const journal = join(storeFor('bo').dir, 'journal.jsonl');
  appendFileSync(journal, '{"t":"manga","id":"half'); // cut off
  forgetStore('bo');
  put('bo', 'manga', 'b', { title: 'B' });
  forgetStore('bo');
  assert.deepEqual([...storeFor('bo').records.values()].map((r) => r.id), ['a', 'b']);
});

test('after a backup is put back, a device that is ahead starts over', async () => {
  put('bo', 'manga', 'c', { title: 'C' });
  const store = storeFor('bo');
  const ask = (since, changes = []) => post('bo', '/sync', { server: store.id, since, changes });
  assert.equal((await ask(store.seq)).status, 200);
  const lost = { t: 'manga', id: 'x', op: 'put', ts: Date.now(), full: true, fields: { id: 'x' } };
  assert.equal((await ask(store.seq + 5, [lost])).status, 409);
  assert.equal(store.records.size, 3); // nothing half done
  // the Android app asks for no records this way
  assert.equal((await ask(9223372036854775807)).status, 200);
});

test('a library update keeps what was read while it ran', () => {
  put('ann', 'manga', M, { title: 'Series', favorite: 1, initialized: true, sourceId: 'src', url: '/m' });
  put('ann', 'chapters', `${M}||/1`, { mangaId: M, url: '/1', name: 'Ch 1', chapterNumber: 1, read: true });
  const store = storeFor('ann');
  const rec = (t, id) => store.records.get(`${t}\u0000string\u0000${id}`)?.d;
  const h = { name: 'ann', manga: rec('manga', M), chapters: [rec('chapters', `${M}||/1`)] };
  // meanwhile a phone found chapter 2 and read it
  put('ann', 'chapters', `${M}||/2`, { mangaId: M, url: '/2', name: 'Ch 2', chapterNumber: 2, read: true, lastPageRead: 9 });
  const list = [2, 1].map((n) => ({ url: `/${n}`, name: `Ch ${n}`, chapterNumber: n, dateUpload: 5 }));
  assert.deepEqual(saveChapters(h, list, Date.now() + 5), []);
  assert.equal(rec('chapters', `${M}||/2`).read, true);
  assert.deepEqual(saveChapters(h, [{ url: '/3', name: 'Ch 3', chapterNumber: 3 }, ...list], Date.now() + 6), ['Ch 3']);
  // and one taken out of the library meanwhile gets no chapters back
  commitChanges(store, [{ t: 'manga', id: M, op: 'del', ts: Date.now() + 10 }]);
  assert.deepEqual(saveChapters(h, [{ url: '/4', name: 'Ch 4', chapterNumber: 4 }], Date.now() + 11), []);
  assert.equal(rec('chapters', `${M}||/4`), undefined);
});

test('a picture stays yours when the message you answer is gone', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
  const { id } = await post('ann', '/__social/images', png, 'image/png');
  assert.equal((await post('ann', '/__social/messages', { to: 'everyone', text: 'look', image: id, replyTo: 'gone' })).status, 404);
  assert.equal((await post('ann', '/__social/messages', { to: 'everyone', text: 'look', image: id })).status, 200);
});

test('the last message is saved when the server stops', async () => {
  const code = `const u = await import('./server/users.mjs'); u.addUser('ann', 'a-test-password'); const me = u.getUser('ann');
    const { handleSocial } = await import('./server/social.mjs'); const http = await import('node:http');
    const s = http.createServer((q, r) => { q.user = me; handleSocial(q, r, q.url); }).listen(0, '127.0.0.1', async () => {
      await fetch('http://127.0.0.1:' + s.address().port + '/__social/messages', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ to: 'everyone', text: 'last words' }) });
      process.exit(0); });`;
  const d = join(dir, 'stop');
  mkdirSync(d);
  await new Promise((ok) => spawn(process.execPath, ['--input-type=module', '-e', code], { env: { ...process.env, ...envIn(d) } }).once('exit', ok));
  const find = (p) => readdirSync(p, { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? find(join(p, f.name)) : [join(p, f.name)]));
  assert.ok(find(d).some((f) => readFileSync(f, 'utf8').includes('last words')));
});

test('backups have the invites, tracker settings and signed-in browsers too', async () => {
  const names = ['trackers.json', 'invites.json', 'browsers.json'];
  for (const n of names) if (!existsSync(join(dir, n))) writeFileSync(join(dir, n), '{}');
  const made = await makeBackup({ force: true });
  for (const n of names) assert.ok(existsSync(join(made, `${n}.gz`)), n);
});

test('two tabs that change the same series both keep their change', async () => {
  const { mergePending } = await import('../src/lib/pending.ts');
  const p = (fields, ts, op = 'put') => ({ t: 'manga', id: 'a', op, fields, ts });
  assert.deepEqual(mergePending(p(['notes'], 1), p(['categories'], 2)), p(['notes', 'categories'], 2));
  assert.equal(mergePending(p('all', 5), p(['notes'], 2)).fields, 'all');
  assert.deepEqual(mergePending(p(['notes'], 3), p('all', 2, 'del')), p(['notes'], 3)); // changed after it was deleted
});
