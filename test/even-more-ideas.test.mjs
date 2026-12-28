// npm test: ranges, the bar, and credits.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inLastPart, isCredits } from '../src/lib/credits.ts';
import { rangeOf } from '../src/lib/range.ts';
import { chosenTabs, USUAL_TABS } from '../src/lib/tabs.ts';

test('from one to another', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual([rangeOf(ids, 'b', 'd'), rangeOf(ids, 'd', 'b'), rangeOf(ids, null, 'c'), rangeOf(ids, 'gone', 'c')], [['b', 'c', 'd'], ['b', 'c', 'd'], ['c'], ['c']]);
});

test('the bar always has More', () => {
  assert.deepEqual(chosenTabs(['/social', '/gone', '/library']).map((t) => t.to), ['/social', '/library', '/more']);
  assert.deepEqual(chosenTabs(USUAL_TABS).map((t) => t.to), USUAL_TABS);
});

test('credits', () => {
  // no times for the ending: the last 90 s, but not of a short
  assert.deepEqual([inLastPart([], 1340, 1420), inLastPart([], 1300, 1420), inLastPart([], 150, 180), inLastPart([{ start: 1300, end: 1390, type: 'ed' }], 1400, 1420), inLastPart([], 0, NaN)], [true, false, false, false, false]);
  assert.deepEqual([isCredits({ start: 1300, end: 1390, type: 'ed' }, 1420), isCredits({ start: 1200, end: 1290, type: 'ed' }, 1420), isCredits({ start: 0, end: 90, type: 'op' }, 100), isCredits({ start: 1300, end: 1390, type: 'x', name: 'Ending' }, 1400)], [true, false, false, true]);
});
