// npm test: letters and tags, a trip, a marathon, when you read, blind dates and marks in messages.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { habits } from '../src/lib/days.ts';
import { withoutNames } from '../src/lib/discover.ts';
import { evenings, marathonMs } from '../src/lib/marathon.ts';
import { parseMarks, plainText } from '../src/lib/marks.ts';
import { firstOfLetters, fitsTags, tagsOf } from '../src/lib/shelf.ts';
import { chapterLeftText } from '../src/lib/timeLeft.ts';
import { fillTrip } from '../src/lib/trip.ts';

test('letters, and tags', () => {
  assert.deepEqual(firstOfLetters(['3-gatsu', 'Akira', 'apple', 'Émile', 'Fruits', '進撃']), [['#', 0], ['A', 1], ['E', 3], ['F', 4]]);
  assert.deepEqual(tagsOf([['Action', 'action'], ['ACTION', 'Drama'], []]), [{ tag: 'Action', n: 2 }, { tag: 'Drama', n: 1 }]);
  const fits = (f) => fitsTags(['Action', 'Drama '], f);
  assert.deepEqual([fits({}), fits({ action: 1, drama: 1 }), fits({ action: 1, horror: 1 }), fits({ drama: 2 }), fits({ horror: 2 })], [true, true, false, false, true]);
});

test('a trip takes a chapter of each in turn until the time is full', () => {
  const got = fillTrip([{ id: 'a', each: 10, chapters: [1, 2, 3, 4] }, { id: 'b', each: 5, chapters: [7] }, { id: 'c', each: 5, chapters: [] }], 30);
  assert.deepEqual(got.map((x) => [x.id, x.chapters]), [['a', [1, 2, 3]], ['b', [7]]]);
  assert.deepEqual(fillTrip([], 30), []);
  // all of it, when there isn't enough
  assert.equal(fillTrip([{ id: 'a', each: 1, chapters: [1, 2] }], 1e9)[0].chapters.length, 2);
});

test('a marathon', () => {
  const p = { episodes: 4, seconds: 1440, speed: 1, skip: false, breaks: false };
  assert.equal(marathonMs(p), 4 * 1440e3);
  assert.equal(marathonMs({ ...p, skip: true, speed: 2 }), 4 * 630e3);
  assert.equal(marathonMs({ ...p, breaks: true }) - marathonMs(p), 600e3);
  assert.equal(marathonMs({ ...p, episodes: 3, breaks: true }), 3 * 1440e3);
  assert.deepEqual(evenings({ ...p, episodes: 12 }, 2), { each: 5, days: 3 });
  assert.deepEqual(evenings({ ...p, seconds: 9000 }, 1), { each: 0, days: 0 });
});

test('when you read', () => {
  const at = (d, h) => new Date(2026, 5, d, h).getTime(); // June 1st 2026 is a Monday
  const got = habits([0, at(1, 22), at(1, 22), at(8, 9)]);
  assert.deepEqual([got.hour, got.weekday, got.best], [22, 0, { at: new Date(2026, 5, 1).getTime(), n: 2 }]);
  assert.equal(habits([]).best, null);
});

test('a blind date keeps its name to itself', () => {
  assert.equal(withoutNames('In Dr. Stone: New World, dr. stone returns. Stones too.', ['Dr. Stone: New World', null]), 'In ▇▇▇, ▇▇▇ returns. Stones too.');
  assert.equal(withoutNames('Nothing', [null]), 'Nothing');
});

test('marks in messages', () => {
  assert.deepEqual(parseMarks('a **b *c*** d'), ['a ', { mark: 'bold', of: ['b ', { mark: 'italic', of: ['c'] }] }, ' d']);
  assert.deepEqual(parseMarks('2 * 3 * 4 and ** alone'), ['2 * 3 * 4 and ** alone']);
  assert.deepEqual(parseMarks('||he *dies*||'), [{ mark: 'spoiler', of: ['he ', { mark: 'italic', of: ['dies'] }] }]);
  assert.equal(plainText('**So** ||he dies||, ~~no~~'), 'So (spoiler), no');
  assert.deepEqual(parseMarks(''), []);
});

test('time left in a chapter', () => {
  assert.deepEqual([chapterLeftText(0, 9), chapterLeftText(10e3, 3), chapterLeftText(10e3, 24)], ['', ' · under a minute left', ' · 4 min left']);
});
