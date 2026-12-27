import { test } from 'node:test';
import assert from 'node:assert/strict';
import { waitForNew } from '../src/freshFrame.js';

// 写すたびに、並べた絵を順に返す（最後の絵は続く）
function camera(...pictures) {
  let i = 0, pauses = 0;
  return { look: () => Uint8ClampedArray.from(pictures[Math.min(i, pictures.length - 1)]), pause: async () => { i++; pauses++; }, get pauses() { return pauses; } };
}
const OLD = [1, 2, 3], NEW = [1, 2, 4];

test('新しい絵なら、待たない', async () => {
  const c = camera(NEW);
  assert.equal(await waitForNew(c.look, Uint8ClampedArray.from(OLD), c.pause), true);
  assert.equal(c.pauses, 0);
});

test('まだ前の絵なら、変わるまで待つ', async () => {
  const c = camera(OLD, OLD, NEW);
  assert.equal(await waitForNew(c.look, Uint8ClampedArray.from(OLD), c.pause), true);
  assert.equal(c.pauses, 2);
});

test('動きのない動画でも、いつまでも待たない', async () => {
  const c = camera(OLD);
  assert.equal(await waitForNew(c.look, Uint8ClampedArray.from(OLD), c.pause, 5), false);
  assert.equal(c.pauses, 5);
});
