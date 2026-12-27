import test from 'node:test';
import assert from 'node:assert/strict';
import { giveNumbers } from '../src/numbers.js';

// t0〜t1 秒に x の所にいた、同じチームの1人（1秒に3コマ）
const player = (t0, t1, { shirt = null, x = 5, label } = {}) => {
  const pts = [];
  for (let fi = Math.round(t0 * 3); fi <= Math.round(t1 * 3); fi++) pts.push({ fi, di: 0, t: fi / 3, x, y: 5 });
  return { team: 'a', pts, start: pts[0].t, end: pts[pts.length - 1].t, shirt, label: label ?? null, manualLabel: label != null };
};
const numbers = (list, size = 5, saved, shirts) => { giveNumbers(list, size, saved, shirts); return list.map((c) => c.label); };

test('players whose shirts can be read get the number on the shirt', () => {
  assert.deepEqual(numbers([player(0, 20, { shirt: 16 }), player(0, 20, { shirt: 7, x: 8 }), player(20.4, 40, { shirt: 16 })], 3, undefined, [7, 16]), [16, 7, 16]);
});

test('a player whose track breaks keeps the shirt number, even when a scrap with the same shirt lies over the break', () => {
  const [first, scrap, second] = numbers([player(0, 38, { shirt: 7 }), player(39, 53, { shirt: 7 }), player(48, 110, { shirt: 7 })], 3, undefined, [7, 8, 9]);
  assert.equal(first, 7);
  assert.equal(second, 7);
  assert.notEqual(scrap, 7);
});

test('a player whose shirt cannot be read gets the shirt nobody else wears then', () => {
  const all = [player(0, 60, { shirt: 7 }), player(0, 20, { shirt: 8, x: 8 }), player(0, 60, { shirt: 9, x: 11 }), player(20.4, 60, { x: 8 })];
  assert.deepEqual(numbers(all, 3, undefined, [7, 8, 9]), [7, 8, 9, 8]);
});

test('among several free shirts, the one last seen nearby is taken', () => {
  const all = [player(0, 60, { shirt: 7 }), player(0, 20, { shirt: 8, x: 1 }), player(0, 20, { shirt: 9, x: 11 }), player(20.4, 60, { x: 11 }), player(20.4, 60, { x: 1 })];
  assert.deepEqual(numbers(all, 3, undefined, [7, 8, 9]), [7, 8, 9, 9, 8]);
});

test('when fewer shirts than players are known, the others get small numbers that are on no shirt', () => {
  const all = [player(0, 60, { shirt: 1 }), player(0, 60, { shirt: 3, x: 8 }), player(0, 60, { x: 11 }), player(0, 60, { x: 14 })];
  assert.deepEqual(numbers(all, 3, undefined, [1, 3]), [1, 3, 2, 4]);
});

test('someone found while the track of a player has a gap can be that player', () => {
  const twelve = player(0, 60, { shirt: 12 }), four = player(0, 60, { shirt: 4, x: 11 });
  twelve.pts = twelve.pts.filter((p) => p.t <= 20 || p.t >= 40); // 20〜40秒は見えていない
  assert.deepEqual(numbers([twelve, four, player(20.4, 39.6), player(24, 36, { x: 11 })], 3, undefined, [4, 10, 12]), [12, 4, 12, 10]);
});

test('number 0 is a shirt number like any other', () => {
  assert.deepEqual(numbers([player(0, 20, { shirt: 0 }), player(0, 20, { shirt: 5, x: 8 }), player(20.4, 30)], 3, undefined, [0, 5]), [0, 5, 0]);
});

test('three-a-side teams use 1 to 3 before 4, even when the number was given up only just now', () => {
  const all = [player(0, 27), player(0, 60, { x: 8 }), player(0, 60, { x: 11 }), player(27.4, 60)];
  assert.deepEqual(numbers(all, 3), [1, 2, 3, 1]);
});

test('five-a-side teams wait half a second before giving a number to someone else', () => {
  const all = [player(0, 27), player(0, 60, { x: 8 }), player(27.4, 60, { x: 14 })];
  assert.deepEqual(numbers(all, 5), [1, 2, 3]);
});

test('a number given by hand is kept, and does not change the numbers of others with the same shirt', () => {
  const all = [player(0, 20, { shirt: 7 }), player(0, 60, { shirt: 9, x: 8 }), player(30, 60, { shirt: 7, label: 5 })];
  assert.deepEqual(numbers(all, 3, undefined, [7, 9]), [7, 9, 5]);
});

test('a number given by hand is taken away from the player who only seemed to wear it', () => {
  const all = [player(0, 60, { shirt: 7 }), player(0, 20, { x: 8, label: 7 })];
  const [other, told] = numbers(all, 3, undefined, [7, 9]);
  assert.equal(told, 7);
  assert.notEqual(other, 7);
});

test('numbers in a saved file are kept', () => {
  const all = [player(0, 20), player(0, 20, { x: 8 })];
  all[1].pts.forEach((p) => { p.di = 1; });
  assert.deepEqual(numbers(all, 5, Array(61).fill('a4,a2')), [4, 2]);
});

test('in a saved file, a shirt that can be read counts more than the saved number', () => {
  const all = [player(0, 20, { shirt: 7 }), player(0, 30, { x: 8 })];
  all[1].pts.forEach((p) => { p.di = 1; });
  assert.deepEqual(numbers(all, 3, Array(91).fill('a9,a7'), [7, 9]), [7, 9]);
  const later = [player(0, 20, { shirt: 7 }), player(0, 30, { x: 8 })];
  later[1].pts.forEach((p) => { p.di = 1; });
  assert.deepEqual(numbers(later, 3, Array(91).fill('a9,a2'), [7, 9]), [7, 2]);
});
