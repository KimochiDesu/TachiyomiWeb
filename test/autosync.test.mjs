// npm test: lining subtitles up with a video (server/autosync.mjs). The part that listens needs ffmpeg.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const { autosync } = await import('../server/autosync.mjs');
const { canConvert } = await import('../server/convert.mjs');
// asked before the first test: node ends the file's tests (and clears up) while it waits between two
const able = await canConvert();
const dir = mkdtempSync(join(tmpdir(), 'tw-autosync-'));
after(() => rmSync(dir, { recursive: true, force: true }));

// the same "talk" every run
let seed = 7;
const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const talk = (seconds) => {
  const out = [];
  for (let t = 5 + rnd() * 5; t < seconds - 5; ) {
    const long = 1 + rnd() * 3;
    out.push([t, t + long]);
    t += long + 0.3 + rnd() * (rnd() < 0.2 ? 20 : 4);
  }
  return out;
};
const moved = (lines, shift, scale = 1) => lines.map(([a, b]) => [(a - shift) / scale, (b - shift) / scale]).filter((l) => l[0] >= 0);
// another language: lines start and end a little differently, and some are joined or left out
const other = (lines) => lines.filter(() => rnd() > 0.15).map(([a, b]) => [a + rnd() * 0.3, b + rnd() * 0.5]);

test('fits another subtitle of the video', async () => {
  const lines = talk(1400);
  for (const [shift, scale] of [[0, 1], [12.4, 1], [-63, 1], [3, 25 / 23.976], [-5, 23.976 / 25]]) {
    const r = await autosync({ own: moved(other(lines), shift, scale), refs: [talk(1400), lines] });
    assert.equal(r.with, 'subtitles', JSON.stringify([shift, scale, r]));
    assert.ok(Math.abs(r.shift - shift) < 0.35 && r.scale === scale, JSON.stringify([shift, scale, r]));
  }
});

test('says so when they are for something else', async () => {
  for (let i = 0; i < 5; i++) assert.ok((await autosync({ own: talk(1400), refs: [talk(1400)] })).error);
  for (const own of [undefined, 'x', [[1, 2]], Array(50).fill([NaN, 1]), Array(50).fill([5, 1e9])]) assert.ok((await autosync({ own, refs: [] })).error);
});

test('listens when there is no other subtitle', { skip: !able && 'needs ffmpeg' }, async () => {
  const seconds = 600, rate = 8000;
  const lines = talk(seconds);
  const pcm = Buffer.alloc(44 + seconds * rate * 2);
  pcm.write('RIFF'), pcm.writeUInt32LE(pcm.length - 8, 4), pcm.write('WAVEfmt ', 8), pcm.writeUInt32LE(16, 16), pcm.writeUInt16LE(1, 20), pcm.writeUInt16LE(1, 22);
  pcm.writeUInt32LE(rate, 24), pcm.writeUInt32LE(rate * 2, 28), pcm.writeUInt16LE(2, 32), pcm.writeUInt16LE(16, 34), pcm.write('data', 36), pcm.writeUInt32LE(pcm.length - 44, 40);
  let k = 0;
  for (let i = 0; i < seconds * rate; i++) {
    const t = i / rate;
    while (lines[k] && lines[k][1] < t) k++;
    // syllables over music that comes and goes
    const voice = lines[k] && t >= lines[k][0] ? 5000 * Math.max(0, Math.sin(t * 25)) * Math.sin(t * 2 * Math.PI * 700) : 0;
    const music = (1500 + 1500 * Math.sin(t / 15)) * Math.sin(t * 2 * Math.PI * 440) * (0.6 + 0.4 * Math.sin(t * 12));
    pcm.writeInt16LE(Math.round(voice + music + (rnd() - 0.5) * 600), 44 + i * 2);
  }
  const file = join(dir, 'sound.wav');
  writeFileSync(file, pcm);
  // ffmpeg opens only kinds of video from the folder: a WAV goes in by its address here
  const r = await autosync({ own: moved(lines, -8.2) }, { url: `file:${file}` });
  assert.ok(r.with === 'sound' && Math.abs(r.shift + 8.2) < 0.4, JSON.stringify(r));
});
