import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { test } from 'node:test';
import { toVtt } from '../src/lib/ownSubtitles.ts';

// The same files are read by the runner's and the app's converter (SubtitlesTest.kt): both must make the same of them.
const dir = new URL('./subtitles/', import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), 'utf8').replaceAll('\r\n', '\n');
for (const name of readdirSync(dir).filter((n) => !n.endsWith('.want'))) {
  test(`subtitles: ${name}`, () => {
    const got = toVtt(read(name));
    if (process.env.WRITE_WANT) writeFileSync(new URL(`${name}.want`, dir), got);
    assert.equal(got, read(`${name}.want`));
    assert.equal(toVtt(got), got); // clean ones stay as they are
  });
}
