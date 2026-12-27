// npm test: light novels (server/novels.mjs, novelhost.mjs, and their part in the app's sync).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-novels-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'none.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), RUNNER_ENABLED: '0' });
const { isInside, isNovelSource, novelCall, novelExtensions, novelSourceId, novelSources } = await import('../server/novels.mjs');
const { storeFor, commitChanges } = await import('../server/sync.mjs');
const { decode, handleSyncYomi, Writer } = await import('../server/syncyomi.mjs');
const server = http.createServer((q, r) => void handleSyncYomi(q, r));
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });

test('source ids are below 0, always the same, and only novels have them', () => {
  assert.equal(novelSourceId('demo'), novelSourceId('demo'));
  assert.ok(BigInt(novelSourceId('demo')) < 0n);
  assert.ok(isNovelSource(novelSourceId('demo')) && !isNovelSource('123') && !isNovelSource('0'));
});

test("pictures can't come from the server's own network", () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '192.168.1.1', '169.254.169.254', '::1', 'fd00::1', '::ffff:127.0.0.1']) assert.ok(isInside(ip), ip);
  for (const ip of ['1.1.1.1', '2606:4700::1111']) assert.ok(!isInside(ip), ip);
});

// a plugin that also tries what it mustn't
const secret = join(dir, 'secret.txt');
writeFileSync(secret, 'hidden');
const PLUGIN = `
const { FilterTypes } = require('@libs/filterInputs');
const tries = (f) => { try { return String(f()); } catch (e) { return 'refused ' + e.code; } };
exports.default = {
  id: 'demo', name: 'Demo', site: 'https://demo.example/', version: '1.2.3',
  filters: { sort: { type: FilterTypes.Picker, label: 'Sort', value: 'new', options: [{ label: 'New', value: 'new' }, { label: 'Old', value: 'old' }] } },
  popularNovels: async (page, { filters }) => [{ name: filters.sort.value + page, path: 'n/1' }],
  searchNovels: async () => [
    { path: 'read', name: tries(() => process.getBuiltinModule('fs').readFileSync(${JSON.stringify(secret)}, 'utf8')) },
    { path: 'run', name: tries(() => process.getBuiltinModule('child_process').execSync('echo hidden')) },
  ],
  parseNovel: async (path) => ({ path, name: 'One', status: 'Ongoing', chapters: [{ name: 'First', path: 'c/1' }, { name: 'Second', path: 'c/2' }] }),
  parseChapter: async (path) => '<p>text of ' + path + '</p>',
};`;

test('a plugin is installed, browsed and read, and gets no further than its site', { skip: !existsSync('dist/novelhost.mjs') && 'needs npm run build' }, async (t) => {
  const real = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', async (u, o) => {
    if (String(u) === 'https://repo.example/plugins.min.json') return Response.json([{ id: 'demo', name: 'Demo', lang: 'English', version: '1.2.3', url: 'https://repo.example/demo.js' }]);
    if (String(u) === 'https://repo.example/demo.js') return new Response(PLUGIN);
    return real(u, o);
  });
  await novelCall('/extensions/install', { pkg: 'lnreader.demo', repoUrl: 'https://repo.example/plugins.min.json' });
  const src = `/sources/${novelSourceId('demo')}`;
  assert.equal(novelExtensions()[0].lang, 'en');
  assert.equal((await novelCall(`${src}/popular?page=2`)).mangas[0].title, 'new2');
  assert.equal((await novelCall(`${src}/search`, { page: 1, query: '', filters: [{ position: 0, value: 1 }] })).mangas[0].title, 'old1');
  const { chapters, manga } = await novelCall(`${src}/manga`, { manga: { url: 'n/1' } });
  assert.deepEqual(chapters.map((c) => [c.url, c.chapterNumber]), [['c/2', 2], ['c/1', 1]]);
  assert.equal(manga.status, 1);
  assert.equal((await novelCall(`${src}/text?url=c%2F1`)).html, '<p>text of c/1</p>');
  // what the app gets
  assert.deepEqual((await novelSources()).map((s) => [s.id, s.filters[0].type]), [[novelSourceId('demo'), 'select']]);
  // files and other programs are out of reach
  const tried = (await novelCall(`${src}/search`, { page: 1, query: 'x' })).mangas.map((m) => m.title);
  assert.deepEqual(tried, ['refused ERR_ACCESS_DENIED', 'refused ERR_ACCESS_DENIED']);
  await novelCall('/extensions/uninstall', { pkg: 'lnreader.demo' });
  assert.deepEqual(novelExtensions(), []);
});

test("the app's sync: novels only for an app that says it has them, and an older one never removes them", async () => {
  const url = `http://127.0.0.1:${server.address().port}/api/sync/content`;
  const store = storeFor('local');
  const put = (t, id, fields) => commitChanges(store, [{ t, id, op: 'put', ts: Date.now(), full: true, fields }], 'web');
  put('manga', '1::/m', { id: '1::/m', sourceId: '1', url: '/m', title: 'M', favorite: 1, categories: [], genres: [] });
  put('manga', '-5::/n', { id: '-5::/n', sourceId: '-5', url: '/n', title: 'N', favorite: 1, categories: [], genres: [] });
  const get = async (novels, more = {}) => {
    const r = await fetch(url, { headers: { 'X-API-Token': 'local', ...(novels && { 'X-TW-Novels': '1' }), ...more } });
    const root = r.status === 200 ? decode(Buffer.from(await r.arrayBuffer())) : null;
    return { status: r.status, etag: r.headers.get('etag'), partial: !!root?.get(702), sources: (root?.get(1) ?? []).map((m) => String(BigInt.asIntN(64, BigInt(decode(m).get(1)[0])))), removed: root?.get(703)?.length ?? 0 };
  };
  const send = (novels, etag, sources) => {
    const root = new Writer();
    for (const s of sources) root.msg(1, new Writer().int(1, s).str(2, s < 0 ? '/n' : '/m').str(3, 'X').bool(100, true, true).int(109, 1));
    return fetch(url, { method: 'PUT', headers: { 'X-API-Token': 'local', 'If-Match': etag, ...(novels && { 'X-TW-Novels': '1' }) }, body: root.finish() });
  };
  const inLibrary = () => store.records.get('manga\u0000string\u0000-5::/n').d.favorite;

  const old = await get(false);
  assert.deepEqual(old.sources, ['1']);
  assert.equal((await send(false, old.etag, [1])).status, 200);
  assert.equal(inLibrary(), 1);

  // the same phone after its update: its version of the library had no novels, so it gets all of it
  const before = (await get(false)).etag;
  const now = await get(true, { 'If-None-Match': before, 'X-TW-Since': before });
  assert.deepEqual([now.status, now.partial, now.sources], [200, false, ['1', '-5']]);
  assert.equal((await get(true, { 'If-None-Match': now.etag })).status, 304);
  assert.equal((await send(true, now.etag, [1, -5])).status, 200);
  assert.equal(inLibrary(), 1);

  // and one that has them can remove them
  assert.equal((await send(true, (await get(true)).etag, [1])).status, 200);
  assert.equal(inLibrary(), 0);

  // gone from the website: only the app that had it is told
  const [a, b] = [(await get(true)).etag, (await get(false)).etag];
  commitChanges(store, [{ t: 'manga', id: '-5::/n', op: 'del', ts: Date.now() }], 'web');
  assert.equal((await get(true, { 'X-TW-Since': a })).removed, 1);
  assert.equal((await get(false, { 'X-TW-Since': b })).removed, 0);
});
