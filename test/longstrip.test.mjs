// npm test: manhwa open as a long strip, manga in pages.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isStripSeries, isTallPage, looksLikeStrip } from '../src/lib/longStrip.ts';

test('told by tags, by the source, or by the pages', () => {
  assert.ok(isStripSeries(['Action', 'Manhwa']) && isStripSeries(['Manga', 'Long Strip']) && isStripSeries([], 'Webtoons.com'));
  assert.ok(!isStripSeries(['Action', 'Manga'], 'MangaDex') && !isStripSeries(['Manhua']) && !isStripSeries([]));
  assert.ok(isTallPage(800, 5000) && !isTallPage(1080, 1536) && !isTallPage(2000, 1400) && !isTallPage(0, 0));
  assert.ok(looksLikeStrip([false, true, true]) && looksLikeStrip([true, true]));
  assert.ok(!looksLikeStrip([]) && !looksLikeStrip([true]) && !looksLikeStrip([false, false, true, true]));
});
