// npm test: what you can finish, what you left behind, a year of days, and the calendar file.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fitting, leftBehind, onThisDay, yearOfDays } from '../src/lib/days.ts';
import { toIcs } from '../src/lib/ics.ts';
import { reviewOf } from '../server/anilist.mjs';

const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const now = at(2026, 12, 25, 21);

test('what fits, and what was left behind', () => {
  const x = (id, left, min, started, daysAgo) => ({ id, left, ms: min * 60e3, started, last: daysAgo < 0 ? 0 : now - daysAgo * 864e5 });
  const list = [x('new short', 2, 20, false, -1), x('begun', 3, 30, true, 2), x('long', 90, 900, true, 60), x('unknown', 5, 0, true, 90), x('done', 0, 0, true, 90), x('new', 6, 55, false, -1)];
  assert.deepEqual(fitting(list, 60 * 60e3).map((i) => i.id), ['begun', 'new', 'new short']);
  assert.deepEqual(leftBehind(list, 30, now).map((i) => i.id), ['long', 'unknown']);
  assert.deepEqual(leftBehind(list, 75, now).map((i) => i.id), ['unknown']);
});

test('a year of days ends today and starts on a Monday', () => {
  const weeks = yearOfDays([now, at(2026, 12, 25, 1), at(2026, 12, 24), at(2020, 1, 1), 0], now);
  const days = weeks.flat();
  assert.equal(weeks.length, 53);
  assert.equal(new Date(weeks[0][0].at).getDay(), 1);
  assert.deepEqual(days.slice(-2).map((d) => d.n), [1, 2]);
  // no day is missing or there twice where the clock changes
  assert.equal(new Set(days.map((d) => new Date(d.at).toDateString())).size, 52 * 7 + 5);
});

test('on this day', () => {
  const list = [{ id: 'a', at: at(2025, 12, 25, 1) }, { id: 'b', at: at(2026, 11, 25) }, { id: 'c', at: at(2025, 12, 24) }, { id: 'd', at: at(2023, 12, 25) }, { id: 'e', at: now }];
  assert.deepEqual(onThisDay(list, now).map((x) => [x.ago, x.items.map((i) => i.id).join()]), [['A year ago', 'a'], ['3 years ago', 'd'], ['A month ago', 'b']]);
  // 31 March: there was no 31 February, and the 3rd of March isn't "a month ago"
  assert.deepEqual(onThisDay([{ at: at(2026, 3, 3) }], at(2026, 3, 31)), []);
});

test('the calendar file', () => {
  const ics = toIcs([{ id: 'a1', title: 'One, Two; Three', at: Date.UTC(2026, 0, 2, 15, 30), allDay: false }, { id: 'b', title: 'Ж'.repeat(80), at: at(2026, 12, 31, 0), allDay: true, note: 'a\nb' }], now);
  assert.match(ics, /SUMMARY:One\\, Two\\; Three\r\n/);
  assert.match(ics, /DTSTART:20260102T153000Z\r\nDTEND:20260102T155500Z/);
  assert.match(ics, /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101/);
  assert.match(ics, /DESCRIPTION:a\\nb/);
  for (const l of ics.split('\r\n')) assert.ok(Buffer.byteLength(l) <= 75);
  assert.ok(ics.replace(/\r\n /g, '').includes('Ж'.repeat(80)));
});

test("a review's text without its layout", () => {
  assert.deepEqual(reviewOf('# Story\n~~~__Great__ img220(https://x.y/a_b.jpg)~~~\n>quoted ~!he dies!~ end [site](http://a.b)'), [{ text: 'Story\nGreat \nquoted' }, { text: 'he dies', spoiler: true }, { text: 'end site' }]);
});
