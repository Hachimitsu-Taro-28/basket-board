// ボールの候補から、つながりのよい1つの道筋を選ぶ計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tiles, mergeBalls, ballPath, summarize } from '../src/ballPath.js';

const c = (x, y, s = 0.5, r = 10) => ({ x, y, r, s });

test('tiles cover the whole picture and overlap', () => {
  const t = tiles(1920, 1080, 3, 2);
  assert.equal(t.length, 6);
  assert.equal(Math.min(...t.map((q) => q.x)), 0);
  assert.equal(Math.max(...t.map((q) => q.x + q.w)), 1920);
  assert.equal(Math.max(...t.map((q) => q.y + q.h)), 1080);
  assert.ok(t[0].x + t[0].w > t[1].x);
  assert.deepEqual(tiles(1920, 1080, 1, 1), [{ x: 0, y: 0, w: 1920, h: 1080 }]);
});

test('mergeBalls keeps one candidate when overlapping tiles both see the ball', () => {
  assert.deepEqual(mergeBalls([c(100, 100, 0.4), c(103, 101, 0.7), c(500, 100, 0.3)]), [c(103, 101, 0.7), c(500, 100, 0.3)]);
});

test('ballPath prefers a smooth path over a one-frame stronger mistake', () => {
  const frames = [0, 1, 2, 3, 4].map((i) => [c(100 + 20 * i, 200, 0.4)]);
  frames[2].push(c(1500, 900, 0.8));
  assert.deepEqual(ballPath(frames, { width: 1920, fps: 10 }).map((p) => p && p.x), [100, 120, 140, 160, 180]);
});

test('ballPath leaves missing frames empty and picks the ball up again', () => {
  const p = ballPath([[c(100, 100)], [], [], [c(160, 100)]], { width: 1920, fps: 10 });
  assert.deepEqual(p.map((q) => q && q.x), [100, null, null, 160]);
});

test('ballPath with no candidates is all empty', () => {
  assert.deepEqual(ballPath([[], []], { width: 1920, fps: 10 }), [null, null]);
  assert.deepEqual(ballPath([], { width: 1920, fps: 10 }), []);
});

test('summarize reports the found share and the longest gap', () => {
  assert.deepEqual(summarize([c(1, 1), null, null, c(1, 1)], 10), { found: 2, total: 4, longestGap: 0.2 });
});
