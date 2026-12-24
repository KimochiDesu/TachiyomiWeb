// npm test: tracking, backups and source checks, against made-up trackers and a made-up extension runner.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-test-'));
const listen = (fn) => new Promise((ok) => { const s = http.createServer(fn); s.listen(0, '127.0.0.1', () => ok(s)); });
const bodyOf = async (req) => { const p = []; for await (const c of req) p.push(c); return Buffer.concat(p).toString(); };

// ---------- made-up trackers ----------
const al = { entries: {}, total: 12, down: false, saves: 0 };
const ml = { entries: {}, refreshes: 0, valid: 'mal-1' };
const trackers = await listen(async (req, res) => {
  const body = await bodyOf(req);
  const json = (o, s = 200) => (res.writeHead(s, { 'Content-Type': 'application/json' }), res.end(JSON.stringify(o)));
  if (req.url === '/al') {
    if (al.down) return json({}, 500);
    if (req.headers.authorization !== 'Bearer al-good') return json({ errors: [{ message: 'Invalid token' }] }, 400);
    const { query, variables: v } = JSON.parse(body);
    if (query.includes('Viewer')) return json({ data: { Viewer: { id: 1, name: 'AlUser' } } });
    if (query.includes('MediaListCollection')) {
      const entry = (id, format, status, progress) => ({ status, progress, score: 80, media: { id, format, siteUrl: `https://anilist.co/manga/${id}`, title: { userPreferred: `S${id}` }, names: { romaji: `S${id}`, english: 'English', native: null }, synonyms: ['Other'], chapters: 20 } });
      // on a custom list too, and a novel
      return json({ data: { MediaListCollection: { lists: [{ entries: [entry(50, 'MANGA', 'CURRENT', 5), entry(51, 'NOVEL', 'CURRENT', 1)] }, { entries: [entry(50, 'MANGA', 'CURRENT', 5)] }] } } });
    }
    if (query.startsWith('mutation')) {
      al.saves++;
      const e = (al.entries[v.id] ??= { status: 'PLANNING', progress: 0, score: 0 });
      if (v.status) e.status = v.status;
      if (v.progress !== undefined) e.progress = v.progress;
      if (v.score !== undefined) e.score = v.score;
      return json({ data: {} });
    }
    const media = { id: v.id ?? 7, siteUrl: 'https://anilist.co/manga/7', title: { userPreferred: 'Series' }, chapters: al.total };
    return json({ data: query.includes('Page') ? { Page: { media: [media] } } : { Media: { ...media, mediaListEntry: al.entries[v.id] ?? null } } });
  }
  if (req.url === '/auth/token') {
    const p = new URLSearchParams(body);
    if (p.get('grant_type') === 'refresh_token') { ml.refreshes++; ml.valid = 'mal-2'; return json({ access_token: 'mal-2', refresh_token: 'r2', expires_in: 9e5 }); }
    if (p.get('code') === 'web-app') return json({ error: 'invalid_client', message: 'Client authentication failed' }, 401);
    return p.get('code') === 'good' && p.get('code_verifier').length >= 43 ? json({ access_token: 'mal-1', refresh_token: 'r1', expires_in: 60 }) : json({ error: 'invalid_grant' }, 400);
  }
  if (req.headers.authorization !== `Bearer ${ml.valid}`) return json({}, 401);
  if (req.url === '/mal/users/@me') return json({ name: 'MalUser' });
  if (req.method === 'PATCH') { const p = new URLSearchParams(body); const e = (ml.entries[3] ??= { score: 0, num_watched: 0 }); if (p.has('status')) e.status = p.get('status'); if (p.has('num_watched_episodes')) e.num_episodes_watched = Number(p.get('num_watched_episodes')); return json(e); }
  if (req.url.startsWith('/mal/users/@me/animelist')) {
    const next = !req.url.includes('offset=500');
    return json({ data: [{ node: { id: next ? 3 : 4, title: 'Show', alternative_titles: { en: 'The Show', synonyms: [] }, num_episodes: 24 }, list_status: { status: 'plan_to_watch', score: 7, num_episodes_watched: 2 } }], paging: next ? { next: 'x' } : {} });
  }
  json({ id: 3, title: 'Show', num_episodes: 24, my_list_status: ml.entries[3] });
});
const tBase = `http://127.0.0.1:${trackers.address().port}`;

Object.assign(process.env, {
  USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), BACKUP_COPY_DIR: join(dir, 'second', 'disk'), BACKUP_KEEP: '2',
  ANILIST_API: `${tBase}/al`, MAL_API: `${tBase}/mal`, MAL_AUTH: `${tBase}/auth`, TRACK_SETTLE_MS: '20',
});
writeFileSync(process.env.USERS_FILE, '{}');
const { storeFor, commitChanges } = await import('../server/sync.mjs');
const { advance, handleTracking } = await import('../server/tracking.mjs');
const { listBackups, makeBackup } = await import('../server/backups.mjs');

const user = { name: 'ann', admin: true };
const api = await listen((req, res) => { req.user = req.headers['x-plain'] ? { name: 'bo', admin: false } : user; void handleTracking(req, res, new URL(req.url, 'http://x').pathname); });
after(() => { for (const s of [api, trackers]) { s.closeAllConnections(); s.close(); } rmSync(dir, { recursive: true, force: true }); });
const call = async (method, path, body, headers) => { const r = await fetch(`http://127.0.0.1:${api.address().port}/__track${path}`, { method, headers, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const settle = () => new Promise((r) => setTimeout(r, 250));

const M = 'src::/m';
let ts = Date.now();
const put = (t, id, fields) => commitChanges(storeFor('ann'), [{ t, id, op: 'put', ts: ++ts, full: true, fields: { id, ...fields } }]);
const chapter = (n, read, mangaId = M) => put('chapters', `${mangaId}||${n}`, { mangaId, url: `/${n}`, name: `Ch ${n}`, chapterNumber: n, read });

test('advance: only forward, and finishes a series', () => {
  assert.equal(advance({ status: 'current', progress: 9 }, 5, 12), null);
  assert.equal(advance({ status: 'current', progress: 5 }, 13, 12), null);
  assert.deepEqual(advance({ status: 'current', progress: 5 }, 12, 12), { progress: 12, status: 'completed' });
  assert.deepEqual(advance({ status: 'paused', progress: 5 }, 6, 0), { progress: 6, status: 'current' });
  assert.deepEqual(advance(null, 0, 0), { status: 'planning', progress: 0 });
});

test('AniList: set up, sign in, link, follow reading', async () => {
  assert.equal((await call('POST', '/config', { anilist: '123' }, { 'x-plain': '1' })).status, 403);
  assert.equal((await call('POST', '/config', { anilist: 'abc' })).status, 400);
  assert.ok((await call('POST', '/config', { anilist: '123', mal: 'a'.repeat(32) })).services.anilist.configured);
  assert.equal((await call('GET', '', undefined, { 'x-plain': '1' })).services.anilist.clientId, undefined);
  const s = await call('POST', '/start', { service: 'anilist', origin: 'http://site' });
  assert.match(s.url, /client_id=123/);
  // someone else's state doesn't work, and one works once
  assert.equal((await call('POST', '/finish', { state: s.state, token: 'al-good' }, { 'x-plain': '1' })).status, 400);
  assert.equal((await call('POST', '/finish', { state: s.state, token: 'al-good' })).services.anilist.user, 'AlUser');
  assert.equal((await call('POST', '/finish', { state: s.state, token: 'al-good' })).status, 400);

  put('manga', M, { title: 'Series', favorite: 1, sourceId: 'src', url: '/m' });
  for (const n of [1, 2, 3, 3.5, 4]) chapter(n, n < 4);
  assert.equal((await call('GET', '/search?service=anilist&kind=manga&q=ser')).results.length, 1);
  const l = await call('POST', '/links', { service: 'anilist', kind: 'manga', id: M, remoteId: 7 });
  assert.deepEqual([l.links.anilist.progress, l.links.anilist.status, al.entries[7].progress], [3, 'current', 3]);

  chapter(4, true);
  await settle();
  assert.equal(al.entries[7].progress, 4);
  // unread, and reading an old chapter again, change nothing
  const saves = al.saves;
  chapter(4, false);
  chapter(2, true);
  await settle();
  assert.equal(al.saves, saves);

  await call('PATCH', '/links', { service: 'anilist', kind: 'manga', id: M, score: 8 });
  assert.equal(al.entries[7].score, 80);
  // the tracker is down: kept, and sent with the next chapter
  al.down = true;
  chapter(5, true);
  await settle();
  assert.equal((await call('GET', `/links?kind=manga&id=${encodeURIComponent(M)}`)).links.anilist.waiting, true);
  al.down = false;
  chapter(6, true);
  await settle();
  assert.equal(al.entries[7].progress, 6);
  chapter(12, true);
  await settle();
  assert.equal(al.entries[7].status, 'COMPLETED');
  // numbered past the end: left alone, and said
  chapter(40, true);
  await settle();
  const odd = (await call('GET', `/links?kind=manga&id=${encodeURIComponent(M)}`)).links.anilist;
  assert.equal(al.entries[7].progress, 12);
  assert.match(odd.error, /numbered differently/);
});

test('a chapter of a merged entry counts, and links move with a migration', async () => {
  al.total = 0;
  put('manga', 'b::/x', { title: 'Other', favorite: 0, sourceId: 'b', url: '/x' });
  put('manga', M, { title: 'Series', favorite: 1, sourceId: 'src', url: '/m', merged: ['b::/x'] });
  chapter(41, true, 'b::/x');
  await settle();
  assert.equal(al.entries[7].progress, 41);
  assert.equal((await call('POST', '/move', { kind: 'manga', from: M, to: 'c::/new' })).links.anilist.id, 7);
  assert.deepEqual((await call('GET', `/links?kind=manga&id=${encodeURIComponent(M)}`)).links, {});
});

test('MyAnimeList: sign in, renew the sign-in once, follow episodes, signed out', async () => {
  const web = await call('POST', '/start', { service: 'mal', origin: 'http://site' });
  assert.match((await call('POST', '/finish', { state: web.state, code: 'web-app' })).error, /App Type “other”/);
  const s = await call('POST', '/start', { service: 'mal', origin: 'http://site' });
  assert.match(decodeURIComponent(s.url), /redirect_uri=http:\/\/site\/more\/settings\/tracking/);
  assert.equal((await call('POST', '/finish', { state: s.state, code: 'good' })).services.mal.user, 'MalUser');
  const ep = (n, seen) => put('episodes', `e${n}`, { animeId: 'a::1', episodeNumber: n, seen });
  put('anime', 'a::1', { title: 'Show', favorite: 1, sourceId: 'a', url: '1' });
  ep(1, true);
  const both = await Promise.all([1, 2].map(() => call('POST', '/links', { service: 'mal', kind: 'anime', id: 'a::1', remoteId: 3 })));
  assert.deepEqual(both.map((b) => b.status), [200, 200]);
  assert.equal(ml.refreshes, 1);
  ep(2, true);
  await settle();
  assert.deepEqual([ml.entries[3].num_episodes_watched, ml.entries[3].status], [2, 'watching']);
  const mal = (await call('GET', '/list?service=mal&kind=anime')).entries;
  assert.deepEqual(mal.map((e) => [e.id, e.status, e.progress, e.titles]), [[3, 'planning', 2, ['Show', 'The Show']], [4, 'planning', 2, ['Show', 'The Show']]]);
  ml.valid = 'nope';
  ep(3, true);
  await settle();
  assert.match((await call('GET', '')).services.mal.error, /sign in again/);
  assert.equal((await call('DELETE', '/account/mal')).services.mal.user, null);
});

test('backups: copied to the second place, pruned there, without tracker keys', async () => {
  const first = join(dir, 'backups');
  for (const d of ['2020-01-01', '2020-01-02']) { mkdirSync(join(first, d), { recursive: true }); writeFileSync(join(first, d, 'x.gz'), d); }
  const made = await makeBackup();
  const copy = process.env.BACKUP_COPY_DIR;
  assert.deepEqual(readdirSync(copy).sort(), readdirSync(first).sort());
  assert.equal(readdirSync(copy).length, 2);
  const files = readdirSync(made, { recursive: true }).map(String);
  assert.ok(files.some((f) => f.endsWith('tracking.json.gz')));
  assert.ok(!files.some((f) => f.includes('tracking-auth')));
  assert.ok(existsSync(join(dir, 'sync', 'users', 'ann', 'tracking-auth.json')));
  const s = listBackups().copy;
  assert.deepEqual([s.count, s.error, s.sameDisk], [2, null, true]);
  assert.equal(readFileSync(join(copy, '2020-01-02', 'x.gz'), 'utf8'), '2020-01-02');
});

test('import a list: read whole, then linked as it is there', async () => {
  const { entries } = await call('GET', '/list?service=anilist&kind=manga');
  assert.equal(entries.length, 1);
  assert.deepEqual([entries[0].id, entries[0].titles, entries[0].status, entries[0].progress, entries[0].score], [50, ['S50', 'English', 'Other'], 'current', 5, 8]);
  const id = 'src::/imported';
  assert.equal((await call('POST', '/import', { service: 'anilist', kind: 'manga', id, entry: { ...entries[0], url: 'https://elsewhere.example/' } })).status, 400);
  assert.equal((await call('POST', '/import', { service: 'anilist', kind: 'manga', id, entry: entries[0] })).links.anilist.progress, 5);
  await settle();
  // nothing read here: the list isn't touched
  assert.equal(al.entries[50], undefined);
  // linked already: stays
  assert.equal((await call('POST', '/import', { service: 'anilist', kind: 'manga', id, entry: { ...entries[0], id: 60 } })).links.anilist.id, 50);
});
