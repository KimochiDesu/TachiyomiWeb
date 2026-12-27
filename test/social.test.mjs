// npm test: pinned messages, planned watch parties and guess the cover in chat, badges, and sequel alerts.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-social-'));
const users = { ann: { id: 'a1', name: 'ann', admin: true }, bo: { id: 'b1', name: 'bo' }, cy: { id: 'c1', name: 'cy' } };
const al = { status: 'NOT_YET_RELEASED', extra: false, asked: 0 };
const node = (id, title, status) => ({ id, type: 'ANIME', format: 'TV', status, isAdult: false, siteUrl: `https://anilist.co/anime/${id}`, startDate: { year: 2026 }, title: { userPreferred: title, romaji: title, english: null, native: null }, coverImage: { medium: null } });
const anilist = http.createServer((req, res) => {
  al.asked++;
  const edges = [{ relationType: 'SEQUEL', node: node(2, 'Show Two', al.status) }, { relationType: 'CHARACTER', node: node(3, 'Cameo', 'FINISHED') }, { relationType: 'SPIN_OFF', node: node(4, 'Show Here', 'FINISHED') }];
  if (al.extra) edges.push({ relationType: 'SIDE_STORY', node: node(5, 'Show OVA', 'FINISHED') });
  res.end(JSON.stringify({ data: { Media: { title: { romaji: 'SHOW!', english: null, native: null }, synonyms: [], relations: { edges } } } }));
});
await new Promise((ok) => anilist.listen(0, '127.0.0.1', ok));
Object.assign(process.env, { USERS_FILE: join(dir, 'users.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), GAME_STEP_MS: '60', PLAN_TICK_MS: '20', AWAY_MS: '50', SEQUEL_PACE_MS: '1', ANILIST_API: `http://127.0.0.1:${anilist.address().port}` });
writeFileSync(process.env.USERS_FILE, JSON.stringify({ users }));
// a runner whose covers are a tiny PNG
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
registerHooks({ load: (url, ctx, next) => (url.endsWith('/server/runner.mjs') ? { format: 'module', shortCircuit: true, source: `export const safeSources = async () => new Set(['1']); export const runnerCover = async (k, s, url) => { if (url !== 'https://site/c.png') { console.log('ODD COVER', url); throw new Error('odd'); } return { type: 'image/png', body: Buffer.from('${png}', 'base64') }; }; export const runnerCall = async () => ({}); export const sourceNames = async () => new Map(); export const runnerInfo = () => ({}); export const recentFailures = () => []; export const whenReady = async () => true;` } : next(url, ctx)) });

const { handleSocial, startSocial } = await import('../server/social.mjs');
const { commitChanges, storeFor } = await import('../server/sync.mjs');
const { onNotification } = await import('../server/updater.mjs');
const { badgeArt } = await import('../server/badgeart.mjs');
const { countLibrary } = await import('../server/badges.mjs');
const { hintOf, isName, isTitle } = await import('../server/covergame.mjs');
const { handleSequels, runSequels } = await import('../server/sequels.mjs');
const told = [];
onNotification((name, n) => told.push(`${name}: ${n.title}`));
const srv = http.createServer((req, res) => {
  req.user = users[req.headers['x-as']];
  const path = new URL(req.url, 'http://x').pathname;
  void (path === '/__sequels' ? handleSequels(req, res) : handleSocial(req, res, path));
});
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
after(async () => {
  for (const s of [srv, anilist]) { s.closeAllConnections(); s.close(); }
  await wait(700); // the last save
  rmSync(dir, { recursive: true, force: true });
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const call = async (as, method, path, body) => { const r = await fetch(`http://127.0.0.1:${srv.address().port}${path}`, { method, headers: { 'x-as': as, 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, ...(await r.json()) }; };
const post = (as, path, body) => call(as, 'POST', `/__social${path}`, body);
const thread = async (as, w) => (await call(as, 'GET', `/__social/messages?with=${w}`)).messages;
const until = async (fn) => { for (let i = 0; i < 100; i++) { const v = await fn(); if (v) return v; await wait(20); } assert.fail('never happened'); };
let ts = Date.now();
const put = (name, t, id, fields) => commitChanges(storeFor(name), [{ t, id, op: 'put', ts: ++ts, full: true, fields: { id, ...fields } }]);
startSocial();

test('online on the website, in the app, or both', async () => {
  const open = async (as, q = '') => {
    const stop = new AbortController();
    const r = await fetch(`http://127.0.0.1:${srv.address().port}/__social/events${q}`, { headers: { 'x-as': as }, signal: stop.signal });
    const heard = [];
    (async () => { for await (const c of r.body.pipeThrough(new TextDecoderStream())) for (const l of c.split('\n')) if (l.startsWith('data:')) heard.push(JSON.parse(l.slice(5))); })().catch(() => {});
    return { heard: () => heard.filter((e) => e.type === 'presence' && e.id === 'b1').map((e) => `${e.online} ${e.on}`), close: () => stop.abort() };
  };
  const ann = await open('ann', '?tab=x&visible=1');
  const web = await open('bo', '?tab=t1&visible=1');
  const second = await open('bo', '?tab=t2&visible=0'); // nothing new to tell
  const app = await open('bo');
  await until(() => ann.heard().length === 2);
  assert.deepEqual((await call('ann', 'GET', '/__social/state')).people.find((p) => p.id === 'b1').on, ['web', 'app']);
  web.close();
  second.close();
  await until(() => ann.heard().length === 3);
  app.close();
  await until(() => ann.heard().length === 4);
  assert.deepEqual(ann.heard(), ['true web', 'true web,app', 'true app', 'false ']);
  ann.close();
});

test('pinned messages: by either person, and kept', async () => {
  const { message } = await post('bo', '/messages', { to: 'a1', text: 'Keep me' });
  assert.equal((await post('ann', `/messages/${message.id}/pin`, { with: 'b1', pinned: true })).status, 200);
  assert.equal((await thread('bo', 'a1'))[0].pinned.by, 'a1');
  await post('bo', `/messages/${message.id}/pin`, { with: 'a1', pinned: false });
  assert.equal((await thread('ann', 'b1'))[0].pinned, undefined);
});

test('a planned watch party: answers, reminders for those going, and a time to come', async () => {
  const series = { sourceId: '1', url: '/s', title: 'Show', kind: 'anime' };
  assert.equal((await post('ann', '/plan', { to: 'everyone', series, when: Date.now() - 1000 })).status, 400);
  assert.equal((await post('ann', '/plan', { to: 'everyone', series: { title: 'x' }, when: Date.now() + 1e6 })).status, 400);
  const { message } = await post('ann', '/plan', { to: 'everyone', series, when: Date.now() + 400, note: 'bring snacks' });
  assert.equal(message.text, 'Watch Show together: bring snacks');
  assert.equal((await call('bo', 'GET', '/__social/state')).plans[0].message.id, message.id);
  told.length = 0;
  await post('bo', `/messages/${message.id}/going`, { with: 'everyone', going: false });
  await until(() => told.length);
  await wait(60);
  // Bo isn't going, and nobody is told twice
  assert.deepEqual(told, ['ann: Time to watch together']);
});

test('guess the cover: gets clearer, first right title wins, over after the last step', async () => {
  assert.equal((await post('bo', '/game', { to: 'everyone' })).status, 400);
  put('ann', 'manga', '1::/x', { title: 'Adult One', favorite: 1, sourceId: '1', url: '/x', genres: ['Hentai'], thumbnailUrl: 'https://site/bad.png' });
  put('ann', 'manga', '1::/y', { title: 'No genres', favorite: 1, sourceId: '1', url: '/y', thumbnailUrl: 'https://site/bad.png' });
  put('ann', 'manga', '9::/z', { title: 'Adult site', favorite: 1, sourceId: '9', url: '/z', genres: ['Office', 'Romance'], thumbnailUrl: 'https://site/bad.png' });
  put('ann', 'manga', '1::/m', { title: 'Frieren: Beyond the End', favorite: 1, sourceId: '1', url: '/m', genres: ['Fantasy'], thumbnailUrl: '/ext/sources/1/cover?url=https%3A%2F%2Fsite%2Fc.png' });
  const { message } = await post('bo', '/game', { to: 'everyone' });
  assert.ok(message.game.image);
  assert.ok(!JSON.stringify(message).includes('Frieren'));
  assert.equal((await post('ann', '/game', { to: 'everyone' })).status, 400); // one at a time
  const now = async () => (await thread('bo', 'everyone')).find((m) => m.id === message.id).game;
  const g = await until(async () => { const x = await now(); return x.hint && x; });
  assert.equal(g.hint, 'F______: B_____ t__ E__');
  await post('bo', '/messages', { to: 'everyone', text: 'naruto?' });
  assert.ok(!(await now()).done);
  await post('ann', '/messages', { to: 'everyone', text: 'friren' });
  const end = await now();
  assert.deepEqual([end.done, end.winner, end.title, end.hint], [true, 'a1', 'Frieren: Beyond the End', undefined]);
  assert.equal((await call('bo', 'GET', '/__social/badges/a1')).badges.find((b) => b.id === 'covers').have, 1);
  // nobody knows it
  const two = (await post('bo', '/game', { to: 'everyone' })).message;
  const over = await until(async () => { const x = (await thread('bo', 'everyone')).find((m) => m.id === two.id).game; return x.done && x; });
  assert.deepEqual([over.title, over.winner], ['Frieren: Beyond the End', undefined]);
  const file = join(dir, 'sync', 'social-images', two.game.image);
  assert.ok(existsSync(file));
  await call('bo', 'DELETE', `/__social/messages/${two.id}?with=everyone`);
  assert.ok(!existsSync(file));
});

test('titles: subtitles, accents and small typos; hints', () => {
  for (const g of ['one punch man', 'One-Punch Man!', 'one punh man']) assert.ok(isTitle(g, 'One Punch Man'), g);
  assert.ok(isTitle('pokemon', 'Pokémon (2023)'));
  for (const g of ['one piece', 'man', '', '!!']) assert.ok(!isTitle(g, 'One Punch Man'), g);
  assert.ok(!isTitle('bleech', 'Blue')); 
  assert.equal(hintOf('One Piece 2'), 'O__ P____ 2');
});

test('badges: counted from the library, and drawn at every level', () => {
  for (const id of ['chapters', 'episodes', 'streak', 'finished', 'library', 'covers'])
    for (const level of [0, 1, 2, 3, 4]) for (const [d, color, opacity] of badgeArt(id, level)) assert.ok(/^M[\d\sA-Z.-]+Z$/.test(d) && /^#[0-9a-f]{6}$/.test(color) && opacity > 0 && opacity <= 1, `${id} ${level} ${d} ${color}`);
  const noon = new Date(2026, 0, 10, 12).getTime();
  const n = countLibrary([
    { t: 'manga', d: { id: 'a', favorite: 1, status: 2 } }, { t: 'manga', d: { id: 'b', favorite: 1, status: 2 } }, { t: 'manga', d: { id: 'c', favorite: 0, status: 2 } }, { t: 'manga', d: null },
    { t: 'chapters', d: { mangaId: 'a', read: true } }, { t: 'chapters', d: { mangaId: 'a', read: true } }, { t: 'chapters', d: { mangaId: 'b', read: false } }, { t: 'chapters', d: { mangaId: 'b', read: true } }, { t: 'episodes', d: { animeId: 'z', seen: true } },
    ...[0, 1, 2, 5].map((d) => ({ t: 'history', d: { lastRead: noon + d * 864e5 } })),
  ]);
  assert.deepEqual(n, { chapters: 3, episodes: 1, streak: 3, finished: 1, library: 2 });
});

test('sequels: learned quietly, told when new or started, not what is in the library', async () => {
  put('bo', 'anime', '1::/show', { title: 'Show', favorite: 1, sourceId: '1', url: '/show' });
  put('bo', 'episodes', 'e1', { animeId: '1::/show', episodeNumber: 1, seen: false });
  put('bo', 'anime', '1::/here', { title: 'Show here', favorite: 1, sourceId: '1', url: '/here' });
  told.length = al.asked = 0;
  await runSequels();
  assert.equal(al.asked, 0); // nothing finished
  put('bo', 'episodes', 'e1', { animeId: '1::/show', episodeNumber: 1, seen: true });
  await runSequels();
  const list = await call('bo', 'GET', '/__sequels');
  assert.deepEqual([list.items.map((i) => i.title), list.items[0].news, told], [['Show Two'], 0, []]);
  assert.equal((await call('ann', 'GET', '/__sequels')).items.length, 0);
  await runSequels();
  assert.equal(al.asked, 1); // once a week
  const again = async () => { const real = Date.now; const later = real() + 8 * 864e5; Date.now = () => later; try { await runSequels(); } finally { Date.now = real; } };
  Object.assign(al, { status: 'RELEASING', extra: true });
  await again();
  assert.deepEqual(told, ['bo: Show Two is out', 'bo: Show OVA is out']);
  assert.equal((await call('bo', 'POST', '/__sequels', { alerts: false })).alerts, false);
});

test('editing a message: your own, marked, and not a poll', async () => {
  const { message } = await post('bo', '/messages', { to: 'everyone', text: 'Helo' });
  const edit = (as, id, text) => call(as, 'PATCH', `/__social/messages/${id}`, { with: 'everyone', text });
  assert.equal((await edit('ann', message.id, 'Mine now')).status, 403);
  assert.equal((await edit('bo', message.id, '  ')).status, 400);
  assert.equal((await edit('bo', message.id, 'Hello @ann')).status, 200);
  const m = (await thread('ann', 'everyone')).find((x) => x.id === message.id);
  assert.equal(m.text, 'Hello @ann');
  assert.ok(m.edited);
  assert.deepEqual(m.mentions, ['a1']);
  const poll = (await post('bo', '/messages', { to: 'everyone', text: 'Which?', poll: ['a', 'b'] })).message;
  assert.equal((await edit('bo', poll.id, 'Other')).status, 400);
});

test('groups: only the people in it read, write and see its pictures; the owner removes; the last one leaving deletes it', async () => {
  assert.equal((await post('ann', '/groups', { name: ' ', members: ['b1'] })).status, 400);
  assert.equal((await post('ann', '/groups', { name: 'Alone', members: [] })).status, 400);
  const { group } = await post('ann', '/groups', { name: 'Movie night', members: ['b1', 'nobody'] });
  assert.deepEqual(group.members, ['a1', 'b1']);
  const up = await fetch(`http://127.0.0.1:${srv.address().port}/__social/images`, { method: 'POST', headers: { 'x-as': 'ann', 'Content-Type': 'application/octet-stream' }, body: Buffer.from(png, 'base64') }).then((r) => r.json());
  told.length = 0;
  const { message } = await post('ann', '/messages', { to: group.id, text: 'Hi @bo and @cy', image: up.id });
  assert.deepEqual(message.mentions, ['b1']);
  assert.deepEqual(told, ['bo: ann mentioned you']);
  const picture = (as) => fetch(`http://127.0.0.1:${srv.address().port}/__social/images/${up.id}`, { headers: { 'x-as': as } }).then((r) => r.status);
  assert.equal(await picture('bo'), 200);
  assert.equal((await thread('bo', group.id)).length, 1);
  assert.equal((await call('bo', 'GET', '/__social/state')).conversations.find((c) => c.with === group.id).last.id, message.id);
  // Cy isn't in it: nothing works
  assert.equal(await picture('cy'), 404);
  assert.equal((await call('cy', 'GET', `/__social/messages?with=${group.id}`)).status, 404);
  assert.equal((await post('cy', '/messages', { to: group.id, text: 'x' })).status, 404);
  assert.equal((await post('cy', `/messages/${message.id}/pin`, { with: group.id, pinned: true })).status, 404);
  assert.equal((await post('cy', `/groups/${group.id}`, { add: ['c1'] })).status, 404);
  const state = await call('cy', 'GET', '/__social/state');
  assert.ok(!state.groups.length && !state.conversations.some((c) => c.with === group.id));
  // Bo adds Cy, but only Ann renames and removes
  assert.deepEqual((await post('bo', `/groups/${group.id}`, { add: ['c1'] })).group.members, ['a1', 'b1', 'c1']);
  assert.equal((await thread('cy', group.id)).length, 1);
  assert.equal((await post('bo', `/groups/${group.id}`, { remove: ['c1'] })).status, 403);
  assert.equal((await post('bo', `/groups/${group.id}`, { name: 'Mine' })).status, 403);
  assert.deepEqual((await post('ann', `/groups/${group.id}`, { remove: ['c1'], name: 'Films' })).group, { ...group, name: 'Films' });
  assert.equal((await call('cy', 'GET', `/__social/messages?with=${group.id}`)).status, 404);
  // Ann leaves: Bo runs it, then leaves too
  assert.equal((await post('ann', `/groups/${group.id}`, { remove: ['a1'] })).group.owner, 'b1');
  assert.equal((await post('bo', `/groups/${group.id}`, { remove: ['b1'] })).group, null);
  assert.equal((await call('bo', 'GET', `/__social/messages?with=${group.id}`)).status, 404);
  assert.equal(existsSync(join(dir, 'sync', 'social-images', up.id)), false);
});

test('favorites on a profile: six at most, only real series', async () => {
  const s = (n) => ({ sourceId: '1', url: `/${n}`, title: `S${n}`, kind: 'manga' });
  assert.equal((await post('bo', '/favorites', { series: [{ title: 'no source' }, ...[1, 2, 3, 4, 5, 6, 7].map(s)] })).favorites.length, 5);
  assert.equal((await call('ann', 'GET', '/__social/badges/b1')).favorites[0].title, 'S1');
  await post('bo', '/favorites', { series: [] });
  assert.deepEqual((await call('ann', 'GET', '/__social/badges/b1')).favorites, []);
});

test('scoreboard: best first', async () => {
  const { scores } = await call('cy', 'GET', '/__social/scores');
  assert.ok(scores.length && scores.every((x, i) => !i || scores[i - 1].wins >= x.wins));
});

test('announcements: from admins, until each person closes it', async () => {
  assert.equal((await post('bo', '/announcement', { text: 'Hi' })).status, 403);
  told.length = 0;
  await post('ann', '/announcement', { text: 'Restart at ten' });
  assert.deepEqual(told.sort(), ['bo: Announcement from ann', 'cy: Announcement from ann']);
  const { announcement } = await call('bo', 'GET', '/__social/state');
  assert.equal(announcement.text, 'Restart at ten');
  assert.equal(announcement.seen, undefined);
  await post('bo', '/announcement/seen', { id: announcement.id });
  assert.equal((await call('bo', 'GET', '/__social/state')).announcement, null);
  assert.ok((await call('cy', 'GET', '/__social/state')).announcement);
  assert.deepEqual(await call('ann', 'GET', '/__social/announcement'), { status: 200, text: 'Restart at ten', closed: 1, people: 3 });
  await post('ann', '/announcement', { text: '' });
  assert.equal((await call('cy', 'GET', '/__social/state')).announcement, null);
});

test('guess the character: any of their names, in either order', () => {
  for (const g of ['luffy', 'Monkey D. Luffy', 'monkey d luffy']) assert.ok(isName(g, 'Monkey D. Luffy'), g);
  assert.ok(isName('Lawliet L', 'L Lawliet'));
  assert.ok(!isName('d', 'Monkey D. Luffy') && !isName('zoro', 'Monkey D. Luffy'));
});

test('a line about yourself, forwarding, and a picture for a group', async () => {
  assert.equal((await post('bo', '/status', { text: 'x'.repeat(81) })).status, 400);
  await post('bo', '/status', { text: '  Reading   One Piece ' });
  assert.equal((await call('ann', 'GET', '/__social/state')).people.find((p) => p.id === 'b1').status, 'Reading One Piece');
  await post('bo', '/status', { text: '' });
  assert.equal((await call('ann', 'GET', '/__social/state')).people.find((p) => p.id === 'b1').status, '');

  const upload = async (as) => (await (await fetch(`http://127.0.0.1:${srv.address().port}/__social/images`, { method: 'POST', headers: { 'x-as': as }, body: Buffer.from(png, 'base64') })).json()).id;
  const image = await upload('ann');
  const { message } = await post('ann', '/messages', { to: 'b1', text: 'Look', image });
  // only by someone who can read it, and with a picture of its own
  assert.equal((await post('cy', '/forward', { with: 'a1', id: message.id, to: 'b1' })).status, 404);
  const sent = (await post('bo', '/forward', { with: 'a1', id: message.id, to: 'c1' })).message;
  assert.deepEqual([sent.text, sent.forwarded, sent.from], ['Look', true, 'b1']);
  assert.notEqual(sent.image, image);
  await call('ann', 'DELETE', `/__social/messages/${message.id}?with=b1`);
  const seen = await fetch(`http://127.0.0.1:${srv.address().port}/__social/images/${sent.image}`, { headers: { 'x-as': 'cy' } });
  assert.equal(seen.status, 200);
  await seen.arrayBuffer();

  const { group } = await post('ann', '/groups', { name: 'Pictures', members: ['b1'] });
  assert.equal((await post('bo', `/groups/${group.id}`, { image: await upload('bo') })).status, 403);
  assert.equal((await post('ann', `/groups/${group.id}`, { image: sent.image })).status, 400);
  const own = await upload('ann');
  assert.equal((await post('ann', `/groups/${group.id}`, { image: own })).group.image, own);
  assert.equal((await post('ann', `/groups/${group.id}`, { image: null })).group.image, undefined);
  assert.ok(!existsSync(join(dir, 'sync', 'social-images', own)));
});

test('a comment about a chapter, and its replies', async () => {
  const series = { kind: 'manga', id: '1::/x', title: 'Berserk', sourceId: '1' };
  const say = (b) => post('ann', '/comments', { kind: 'manga', title: 'Berserk', series, text: 'Wow', ...b });
  const { comment, key } = await say({ chapter: 12.5 });
  assert.deepEqual([comment.chapter, comment.spoiler], [12.5, true]);
  const reply = (await say({ parent: comment.id, chapter: 3 })).comment;
  assert.deepEqual([reply.chapter, reply.spoiler], [12.5, true]);
  assert.deepEqual([(await say({ chapter: 'x' })).comment.chapter, (await say({ chapter: -1 })).comment.spoiler], [undefined, undefined]);
  // editing can't uncover it
  const edited = await call('ann', 'PATCH', `/__social/comments/${comment.id}`, { key, text: 'Wow!', spoiler: false });
  assert.equal(edited.comment?.spoiler, true, JSON.stringify(edited));
});
