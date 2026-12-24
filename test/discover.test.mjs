// npm test: made for you, the journal, and missing chapters.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gapsOf, journal } from '../src/lib/days.ts';
import { blend } from '../src/lib/discover.ts';

const s = (id) => ({ id, score: 80 });

test('made for you: what several of your series lead to comes first, and never what you have', () => {
  const got = blend([{ title: 'A', items: [s(1), s(2), s(3)] }, { title: 'B', items: [s(9), s(3), s(1)] }], (x) => x.id === 9);
  assert.deepEqual(got.map((x) => x.show.id), [1, 3, 2]);
  assert.deepEqual(got[0].because, ['A', 'B']);
  assert.deepEqual(got[1].because, ['B', 'A']);
  assert.equal(blend([{ title: 'A', items: [s(1), s(2)] }], () => false, 1).length, 1);
});

test('the journal: a month for each beginning and end', () => {
  const at = (m, d) => new Date(2026, m - 1, d).getTime();
  const got = journal([{ id: 'a', first: at(1, 31), last: at(3, 2), over: true }, { id: 'b', first: at(3, 1), last: at(3, 9), over: false }, { id: 'c', first: 0, last: 0, over: true }]);
  assert.deepEqual(got.map((m) => [new Date(m.month).getMonth() + 1, m.began.map((x) => x.id).join(), m.finished.map((x) => x.id).join()]), [[3, 'b', 'a'], [1, 'a', '']]);
});

test('missing chapters', () => {
  assert.deepEqual(gapsOf([1, 2, 2, 3.5, 4, 8, 10, -1]), [[5, 7], [9, 9]]);
  assert.deepEqual(gapsOf([0, 1, 2]), []);
  assert.deepEqual(gapsOf([40, 41]), [[1, 39]]);
  assert.deepEqual(gapsOf([]), []);
});
