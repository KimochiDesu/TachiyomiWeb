// npm test: your own shortcuts, and where a remote's arrows go in TV mode.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyProblem, usualKey, withKey } from '../src/lib/keys.ts';
import { nextBox } from '../src/lib/spatial.ts';

test('your own shortcuts', () => {
  assert.equal(usualKey('reader', 'n', {}), 'n');
  let keys = withKey({}, 'reader', 'n', 'x');
  // the new key does it, the old one nothing, the player isn't touched
  assert.deepEqual([usualKey('reader', 'x', keys), usualKey('reader', 'n', keys), usualKey('player', 'x', keys)], ['n', '', 'x']);
  assert.equal(usualKey('reader', 'ArrowLeft', keys), 'ArrowLeft');
  // a key that's free again can be given to another
  assert.equal(keyProblem('reader', 'p', 'n', keys), null);
  assert.match(keyProblem('reader', 'p', 'x', keys), /next chapter already/);
  for (const k of [' ', '?', 'Enter', 'F5']) assert.ok(keyProblem('reader', 'p', k, {}));
  keys = withKey(withKey(keys, 'reader', 'p', 'n'), 'reader', 'n', 'n');
  assert.deepEqual(keys, { 'reader.p': 'n' });
});

test('arrows go to the nearest thing that way', () => {
  const box = (x, y, w = 100, h = 100) => ({ left: x, top: y, right: x + w, bottom: y + h });
  // a grid of 3 by 2, and a wide button under it
  const grid = [box(0, 0), box(110, 0), box(220, 0), box(0, 110), box(110, 110), box(220, 110), box(0, 220, 320, 40)];
  const go = (i, dir) => {
    const others = grid.filter((_, j) => j !== i);
    const n = nextBox(grid[i], others, dir);
    return n < 0 ? -1 : grid.indexOf(others[n]);
  };
  assert.deepEqual(['left', 'right', 'up', 'down'].map((d) => go(1, d)), [0, 2, -1, 4]);
  assert.deepEqual(['up', 'down', 'right'].map((d) => go(4, d)), [1, 6, 5]);
  assert.equal(go(6, 'up'), 4);
  assert.equal(go(2, 'right'), -1);
});
