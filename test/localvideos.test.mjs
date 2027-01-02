// npm test: "Local", the videos in a folder on the server (server/localvideos.mjs).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-local-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'none.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), RUNNER_ENABLED: '0' });
delete process.env.LOCAL_VIDEOS;
const { byteRange, episodeNumber, LOCAL_ID, localCall, localExtensions } = await import('../server/localvideos.mjs');
const { handleRunner, runnerCall } = await import('../server/runner.mjs');
const server = http.createServer((q, r) => void handleRunner(q, r));
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true }); });
const at = `http://127.0.0.1:${server.address().port}/ext/anime/${LOCAL_ID}/`;
const src = `/anime/${LOCAL_ID}`;
const put = (path, text = 'x') => { const f = join(dir, 'videos', path); mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, text); };

test('without the folder there is no such source', async () => {
  assert.deepEqual(localExtensions(), []);
  assert.equal((await fetch(`${at}popular`)).status, 404);
});

test('films and shows are listed, with covers, episodes in order and search', async () => {
  put('My.Film.2020.mp4', '0123456789'); put('My.Film.2020.jpg', 'film');
  put('A show/cover.jpg', 'show'); put('A show/[Group] A show - 10.mkv'); put('A show/[Group] A show - 2 (1080p).mkv'); put('A show/notes.txt');
  put('Two seasons/Season 1/S01E01.mkv'); put('Two seasons/Season 2/S02E01.mkv');
  put('.hidden/x.mp4'); put('No videos/a.txt'); put('secret.txt', 'hidden');
  assert.equal(localExtensions()[0].sources[0].id, LOCAL_ID);
  const { animes } = await runnerCall(`${src}/popular?page=1`);
  assert.deepEqual(animes.map((a) => [a.title, a.thumbnailUrl]), [['A show', '/A show/cover.jpg'], ['My Film 2020', '/My.Film.2020.jpg'], ['Two seasons', null]]);
  assert.deepEqual((await localCall(`${src}/search`, { page: 1, query: 'FILM' })).animes.map((a) => a.url), ['/My.Film.2020.mp4']);
  const eps = async (url) => (await localCall(`${src}/anime`, { anime: { url } })).episodes.map((e) => [e.name, e.episodeNumber]);
  assert.deepEqual(await eps('/A show'), [['[Group] A show - 10', 10], ['[Group] A show - 2 (1080p)', 2]]);
  assert.deepEqual(await eps('/Two seasons'), [['Season 2: S02E01', 2], ['Season 1: S01E01', 1]]);
  assert.deepEqual(await eps('/My.Film.2020.mp4'), [['My Film 2020', 1]]);
});

test('a video plays, also from the middle; nothing outside the list can be asked for', async () => {
  const post = (op, body) => fetch(at + op, { method: 'POST', body: JSON.stringify(body) });
  const [h] = await (await post('videos', { episode: { url: '/My.Film.2020.mp4' } })).json();
  const play = await (await post('play', { token: h.videos[0].token })).json();
  const all = await fetch(at + play.url);
  assert.deepEqual([all.status, all.headers.get('content-type'), await all.text()], [200, 'video/mp4', '0123456789']);
  const part = await fetch(at + play.url, { headers: { Range: 'bytes=3-5' } });
  assert.deepEqual([part.status, part.headers.get('content-range'), await part.text()], [206, 'bytes 3-5/10', '345']);
  assert.equal((await fetch(at + play.url, { headers: { Range: 'bytes=10-' } })).status, 416);
  // a TV asks what it is first
  const head = await fetch(at + play.url, { method: 'HEAD' });
  assert.deepEqual([head.status, head.headers.get('content-type'), head.headers.get('content-length'), await head.text()], [200, 'video/mp4', '10', '']);
  assert.equal((await fetch(`${at}videos`, { method: 'HEAD' })).status, 405);
  assert.equal(await (await fetch(`${at}cover?url=${encodeURIComponent('/A show/cover.jpg')}`)).text(), 'show');
  for (const url of ['/secret.txt', '/../none.json', '/A show/../secret.txt', '/A show']) {
    assert.equal((await post('videos', { episode: { url } })).status, 404, url);
    assert.equal((await fetch(`${at}cover?url=${encodeURIComponent(url)}`)).status, 404, url);
  }
  assert.equal((await fetch(`${at}stream?t=made-up`)).status, 404);
});

test('subtitles beside a video come as WebVTT', { skip: !existsSync('dist/subtitles.mjs') && 'needs npm run build' }, async () => {
  put('My.Film.2020.en.srt', '1\n00:00:01,000 --> 00:00:02,000\nHello\n');
  const [h] = await localCall(`${src}/videos`, { episode: { url: '/My.Film.2020.mp4' } });
  const play = await localCall(`${src}/play`, { token: h.token });
  assert.equal(play.subtitles[0].lang, 'en');
  assert.match(await (await fetch(at + play.subtitles[0].url)).text(), /^WEBVTT[^]*00:00:01\.000 --> 00:00:02\.000\nHello/);
});

test('numbers in file names, and parts of a file', () => {
  const names = { 'Show S02E05 1080p': 5, 'Show.S01E12.mkv': 12, 'Show - 07v2 [x]': 7, '03 The start': 3, 'Show Episode 11': 11, 'Film 2020': null };
  for (const [name, n] of Object.entries(names)) assert.equal(episodeNumber(name), n, name);
  assert.deepEqual([byteRange('bytes=-4', 10), byteRange('bytes=8-99', 10), byteRange(undefined, 10), byteRange('bytes=5-2', 10)], [[6, 9], [8, 9], undefined, null]);
});
