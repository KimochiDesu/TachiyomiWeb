// npm test: the Android app's sync (server/syncyomi.mjs): what is deleted on one side stays deleted on both.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-app-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'none.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), RUNNER_ENABLED: '0' });
const { storeFor, commitChanges } = await import('../server/sync.mjs');
const { decode, handleSyncYomi, Writer } = await import('../server/syncyomi.mjs');
const server = http.createServer((q, r) => void handleSyncYomi(q, r));
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });
const url = `http://127.0.0.1:${server.address().port}/api/sync/content`;

const store = storeFor('local');
const M = '1::/m';
const H = `${M}||/1`;
const T0 = Date.now() - 86400e3;
const web = (t, id, op, fields) => commitChanges(store, [{ t, id, op, ts: Date.now(), full: true, fields }], 'web');
const history = () => store.records.get(`history\u0000string\u0000${H}`)?.d ?? null;
const text = (v) => Buffer.from(v).toString();
async function download() {
  const r = await fetch(url, { headers: { 'X-API-Token': 'local' } });
  const root = decode(Buffer.from(await r.arrayBuffer()));
  const m = decode(root.get(1)[0]);
  return { etag: r.headers.get('etag'), root, m, history: (m.get(104) ?? []).map((b) => { const h = decode(b); return { url: text(h.get(1)[0]), read: Number(h.get(2)[0]), removed: Number(h.get(4)?.[0] ?? 0) }; }) };
}
/** what the app would send: one entry with a chapter; h = { read, removed } */
async function upload({ h, custom = {}, searches, whole = true }) {
  const { etag } = await download();
  const m = new Writer().int(1, 1).str(2, '/m').str(3, 'M').bool(100, true, true).int(109, 1).msg(16, new Writer().str(1, '/1').str(2, 'Ch 1').float(9, 1).int(12, 1));
  if (h) m.msg(104, new Writer().str(1, '/1').int(2, h.read ?? 0, true).int(3, 5).int(4, h.removed));
  for (const [f, v] of Object.entries(custom)) m.str(Number(f), v);
  const root = new Writer().msg(1, m);
  for (const s of searches ?? []) root.msg(600, new Writer().str(1, s).str(2, '').str(3, '[]').int(4, 1));
  if (searches && whole) root.bool(704, true);
  const r = await fetch(url, { method: 'PUT', headers: { 'X-API-Token': 'local', 'If-Match': etag }, body: root.finish() });
  assert.equal(r.status, 200);
}
web('manga', M, 'put', { id: M, sourceId: '1', url: '/m', title: 'M', favorite: 1, categories: [], genres: [], custom: { title: 'Mine', author: 'Me', cover: true } });
web('chapters', H, 'put', { id: H, mangaId: M, url: '/1', name: 'Ch 1', chapterNumber: 1, read: true });
const read = (at) => web('history', H, 'put', { chapterId: H, mangaId: M, lastRead: at, timeRead: 5 });

test('history deleted in the app is deleted on the website', async () => {
  read(T0);
  await upload({ h: { removed: T0 + 1000 } });
  assert.equal(history(), null);
});
test('deleted on the website: the app is told, and its old copy does not bring it back', async () => {
  read(Date.now());
  web('history', H, 'del');
  const d = await download();
  assert.equal(d.history.length, 1);
  assert.equal(d.history[0].read, 0);
  assert.ok(d.history[0].removed >= T0);
  await upload({ h: { read: T0 } });
  assert.equal(history(), null);
});
test('read again after deleting: it is history again, on either side', async () => {
  const at = Date.now() + 1000;
  await upload({ h: { read: at } });
  assert.equal(history().lastRead, at);
  await upload({ h: { removed: at - 500 } }); // the app deleted it before it was read here
  assert.equal(history().lastRead, at);
});
test("an older app's blank entries neither delete nor add history", async () => {
  const before = history().lastRead;
  await upload({ h: { read: 0 } });
  assert.equal(history().lastRead, before);
  web('history', H, 'del');
  await upload({ h: { read: 0 } });
  assert.equal(history(), null);
});
test('custom info: a field cleared in the app is cleared here, the own cover stays', async () => {
  await upload({ custom: { 800: 'Mine' } });
  assert.deepEqual(store.records.get(`manga\u0000string\u0000${M}`).d.custom, { title: 'Mine', cover: true });
});
test('saved searches: deleted when the app sends its whole list, never for an older app', async () => {
  const names = () => [...store.records.values()].filter((r) => r.t === 'savedSearches' && r.d).map((r) => r.d.name).sort();
  await upload({ searches: ['a', 'b'] });
  assert.deepEqual(names(), ['a', 'b']);
  await upload({ searches: ['a'], whole: false });
  assert.deepEqual(names(), ['a', 'b']);
  await upload({ searches: ['a'] });
  assert.deepEqual(names(), ['a']);
});
