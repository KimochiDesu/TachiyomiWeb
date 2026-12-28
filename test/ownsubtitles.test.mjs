import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toVtt } from '../src/lib/ownSubtitles.ts';

test('drawings and repeated cues go, words stay (WebVTT and SRT)', () => {
  const cue = (dot, words) => `00:04:04${dot}970 --> 00:04:08${dot}270\n${words}`;
  const box = '<b>m 0 0 l 295 0 295 30 0 30</b>';
  const want = ['WEBVTT', cue('.', '<b>Sign</b>'), cue('.', 'm, 3 items')].join('\n\n');
  assert.equal(toVtt(['WEBVTT', cue('.', '<b>Sign</b>'), cue('.', box), cue('.', '<b>Sign</b>'), cue('.', 'm, 3 items')].join('\r\n\r\n')).trim(), want);
  assert.equal(toVtt([`1\n${cue(',', '<b>Sign</b>')}`, `2\n${cue(',', box)}`, `3\n${cue(',', 'm, 3 items')}`].join('\n\n')).trim(), want);
});

test('ASS spaces are read, signs go to the top', () => {
  const cue = (words, place = '') => `00:07:17.000 --> 00:07:20.000${place}\n${words}`;
  const raw = ['WEBVTT', cue('<b>From\\h\\hGrid</b>'), cue('One\\N\\NTwo'), cue('Three')].join('\n\n');
  assert.equal(toVtt(raw), ['WEBVTT', cue('<b>From Grid</b>', ' line:0'), cue('One Two'), cue('Three')].join('\n\n'));
});
