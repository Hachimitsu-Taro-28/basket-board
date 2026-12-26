import test from 'node:test';
import assert from 'node:assert/strict';
import { giveNumbers } from '../src/numbers.js';

// t0〜t1 秒に x の所にいた、同じチームの1人（1秒に3コマ）
const player = (t0, t1, { shirt = null, x = 5, label } = {}) => {
  const pts = [];
  for (let fi = Math.round(t0 * 3); fi <= Math.round(t1 * 3); fi++) pts.push({ fi, di: 0, t: fi / 3, x, y: 5 });
  return { team: 'a', pts, start: pts[0].t, end: pts[pts.length - 1].t, shirt, label: label ?? null, manualLabel: label != null };
};
const numbers = (list, size = 5, saved) => { giveNumbers(list, size, saved); return list.map((c) => c.label); };

test('a player whose track breaks keeps the number, even when a scrap with the same shirt lies over the break', () => {
  const [first, scrap, second] = numbers([player(0, 38, { shirt: 7 }), player(39, 53, { shirt: 7 }), player(48, 110, { shirt: 7 })]);
  assert.equal(first, 1);
  assert.equal(second, 1);
  assert.notEqual(scrap, 1);
});

test('three-a-side teams use 1 to 3 before 4, even when the number was given up only just now', () => {
  const all = [player(0, 27), player(0, 60, { x: 8 }), player(0, 60, { x: 11 }), player(27.4, 60)];
  assert.deepEqual(numbers(all, 3), [1, 2, 3, 1]);
});

test('five-a-side teams wait half a second before giving a number to someone else', () => {
  const all = [player(0, 27), player(0, 60, { x: 8 }), player(27.4, 60, { x: 14 })];
  assert.deepEqual(numbers(all, 5), [1, 2, 3]);
});

test('a number given by hand is kept, and the same shirt takes it over', () => {
  const all = [player(0, 20, { shirt: 7 }), player(0, 60, { shirt: 9, x: 8 }), player(30, 60, { shirt: 7, label: 5 })];
  assert.deepEqual(numbers(all), [5, 1, 5]);
});

test('numbers in a saved file are kept', () => {
  const all = [player(0, 20), player(0, 20, { x: 8 })];
  all[1].pts.forEach((p) => { p.di = 1; });
  assert.deepEqual(numbers(all, 5, Array(61).fill('a4,a2')), [4, 2]);
});
