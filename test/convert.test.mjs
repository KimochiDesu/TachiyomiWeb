// npm test: converting the server's own videos for browsers (server/convert.mjs). The part with real videos needs ffmpeg
// (FFMPEG, or on the PATH).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const dir = mkdtempSync(join(tmpdir(), 'tw-convert-'));
Object.assign(process.env, { USERS_FILE: join(dir, 'none.json'), SYNC_DATA: join(dir, 'sync'), RUNNER_DATA: join(dir, 'runner'), RUNNER_ENABLED: '0' });
delete process.env.LOCAL_VIDEOS;
const { canConvert, modeFor, playsAsIs, playsOnTv, probe } = await import('../server/convert.mjs');
// asked before the first test: node ends the file's tests (and clears up) while it waits between two
const able = await canConvert();
const { LOCAL_ID } = await import('../server/localvideos.mjs');
const { handleRunner } = await import('../server/runner.mjs');
const server = http.createServer((q, r) => void handleRunner(q, r));
await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
after(() => { server.closeAllConnections(); server.close(); rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); });
const at = `http://127.0.0.1:${server.address().port}/ext/anime/${LOCAL_ID}/`;
const ask = async (op, body) => (await fetch(at + op, { method: 'POST', body: JSON.stringify(body) })).json();
const ffmpeg = (...a) => execFileSync(process.env.FFMPEG || 'ffmpeg', ['-v', 'error', '-y', ...a]);

test('what is played as it is, copied or made anew', () => {
  const h264 = { codec_name: 'h264', pix_fmt: 'yuv420p' }, hi10 = { codec_name: 'h264', pix_fmt: 'yuv420p10le' }, hevc = { codec_name: 'hevc', pix_fmt: 'yuv420p10le' };
  const aac = { codec_name: 'aac' }, ac3 = { codec_name: 'ac3' };
  const cases = [[h264, [aac], false, true, 'copy'], [h264, [ac3], false, false, 'copy'], [h264, [aac, aac], false, false, 'copy'], [hi10, [aac], true, false, 'make'], [hevc, [aac], false, false, 'make'], [hevc, [aac], true, true, 'hevc'], [hevc, [ac3], true, false, 'hevc']];
  for (const [video, audio, can, plays, mode] of cases) assert.deepEqual([playsAsIs({ video, audio }, can), modeFor({ video }, can)], [plays, mode], JSON.stringify([video, audio, can]));
  assert.ok(playsOnTv({ video: h264, audio: [aac] }) && !playsOnTv({ video: hevc, audio: [aac] }));
});

test('MKV files are converted, with every sound and the subtitles inside', { skip: !able && 'needs ffmpeg' }, async () => {
  const videos = join(dir, 'videos');
  mkdirSync(videos);
  // the last line goes on after the video
  writeFileSync(join(dir, 's.srt'), '1\n00:00:01,000 --> 00:00:02,000\nHello\n\n2\n00:00:10,000 --> 00:01:00,000\nBye\n');
  const src = ['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=24:d=20', '-f', 'lavfi', '-i', 'sine=440:d=20', '-f', 'lavfi', '-i', 'sine=880:d=20', '-i', join(dir, 's.srt'), '-i', join(dir, 's.srt')];
  ffmpeg(...src, '-map', '0', '-map', '1', '-map', '2', '-map', '3', '-map', '4', '-c:v', 'libx264', '-g', '48', '-pix_fmt', 'yuv420p', '-c:a', 'ac3', '-c:s:0', 'srt', '-c:s:1', 'ass',
    '-metadata:s:a:0', 'language=jpn', '-metadata:s:a:1', 'language=eng', '-metadata:s:s:0', 'language=eng', '-metadata:s:s:0', 'title=Signs', '-metadata:s:s:1', 'language=eng', join(videos, 'Dub.mkv'));
  ffmpeg(...src.slice(0, 8), '-map', '0', '-map', '1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p10le', '-c:a', 'flac', join(videos, 'Ten.mkv'));
  ffmpeg(...src.slice(0, 12), '-map', '0', '-map', '1', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-c:a', 'ac3', join(videos, 'One.mkv'));
  ffmpeg(...src.slice(0, 12), '-map', '0', '-map', '1', '-map', '2', '-c:v', 'libx265', '-preset', 'ultrafast', '-x265-params', 'log-level=error', '-c:a', 'ac3', join(videos, 'Two.mkv'));
  writeFileSync(join(dir, 'secret.ts'), 'x');
  writeFileSync(join(videos, 'Trick.mkv'), `#EXTM3U\n#EXTINF:5,\n${join(dir, 'secret.ts')}\n`);
  assert.equal(await probe(join(videos, 'Trick.mkv')), null);

  const open = async (name, hevc = false) => {
    const [h] = await ask('videos', { episode: { url: `/${name}` }, hevc });
    const v = h.videos.find((x) => x.preferred);
    assert.equal(v.title, 'Converted');
    const play = await ask('play', { token: v.token });
    return { play, text: async (u) => (await fetch(at + u)).text() };
  };
  const pieces = (list) => list.split('\n').filter((l) => l.startsWith('stream?'));
  assert.ok(Math.abs((await probe(join(videos, 'Dub.mkv'))).duration - 20) < 0.5);
  // the picture is copied; both sounds can be chosen
  const dub = await open('Dub.mkv');
  const master = await dub.text(dub.play.url);
  assert.match(master, /NAME="1\. Japanese"[^]*NAME="2\. English"/);
  const list = await dub.text(master.match(/URI="([^"]+a1\.m3u8)"/)[1]);
  assert.match(list, /#EXT-X-ENDLIST/);
  assert.equal((await fetch(at + pieces(list)[0])).status, 200);
  assert.deepEqual(dub.play.subtitles.map((s) => s.lang), ['English', 'English (Signs)']);
  for (const s of dub.play.subtitles) assert.match(await dub.text(s.url), /^WEBVTT[^]*00:00:01\.000 --> 00:00:02\.000[^\n]*\nHello/);
  // made anew: all listed at once, and the last piece can be had first
  const ten = await open('Ten.mkv');
  const all = pieces(await ten.text(pieces(await ten.text(ten.play.url))[0]));
  assert.equal(all.length, 4);
  const last = Buffer.from(await (await fetch(at + all[3])).arrayBuffer());
  assert.equal(last[0], 0x47);
  for (const p of all) assert.equal((await fetch(at + p)).status, 200);
  for (const bad of ['v_00004.ts', 'v_99999.ts', '..%2Fdone', 'done']) assert.equal((await fetch(`${at}${ten.play.url.replace('master.m3u8', bad)}`)).status, 404, bad);
  assert.equal(readdirSync(join(dir, 'video-cache')).length, 3);
  // HEVC for a browser that knows it: the picture as it is, with its beginning in a file of its own
  for (const name of ['One.mkv', 'Two.mkv']) {
    const v = await open(name, true);
    // cast from there, a TV gets H.264
    const tv = (await ask('videos', { episode: { url: `/${name}` }, hevc: true }))[0].videos.find((x) => x.tv);
    assert.match(await v.text(pieces(await v.text((await ask('play', { token: tv.token, tv: true })).url))[0]), /f=v_00000\.ts/);
    const lists = (await v.text(v.play.url)).match(/stream\?t=[\w-]+&f=\w+\.m3u8/g);
    assert.equal(lists.length, name === 'One.mkv' ? 1 : 3);
    for (const l of lists) {
      const text = await v.text(l);
      for (const f of [text.match(/#EXT-X-MAP:URI="([^"]+)"/)[1], pieces(text)[0]]) assert.equal((await fetch(at + f)).status, 200, `${name} ${f}`);
    }
  }
});
