// npm test: "about 6 hours to finish" on a series.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { countLeft, median, paceOf, timeLeftText } from '../src/lib/timeLeft.ts';

test('time left on a series', () => {
  assert.equal(median([]), 0);
  assert.equal(median([4, 1, 100]), 4);
  assert.equal(paceOf([1, 1], [9, 9, 9]), 9);
  assert.equal(paceOf([1, 1, 1], [9, 9, 9]), 1);
  const c = (number, done = false) => ({ number, done });
  // chapter 1 read in one version, 2 from two groups, two without a number
  assert.equal(countLeft([c(1, true), c(1), c(2), c(2), c(3), c(-1), c(-1), c(-1, true)]), 4);
  assert.deepEqual([0, 4, 33, 58, 370, 6000].map((m) => timeLeftText(m * 60e3)), ['', 'about 4 min to finish', 'about 35 min to finish', 'about 1 hour to finish', 'about 6 hours to finish', 'about 100 hours to finish']);
});
