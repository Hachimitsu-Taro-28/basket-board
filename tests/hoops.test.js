// バスケ専用AIの出力を読み取る計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPeople } from '../src/hoops.js';

const N = 91;
const logit = (p) => Math.log(p / (1 - p));
// [{ p: { 区分の番号: 自信 }, b: [中心x, 中心y, 幅, 高さ]（0〜1） }] から、AIの生の出力を作る
function read(list, w = 1000, h = 1000) {
  const logits = new Float32Array(list.length * N).fill(-9), boxes = new Float32Array(list.length * 4);
  list.forEach(({ p, b }, i) => { for (const k in p) logits[i * N + Number(k)] = logit(p[k]); boxes.set(b, i * 4); });
  return readPeople(logits, boxes, N, w, h);
}
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.01, `${a} ≠ ${b}`);
const A = [0.5, 0.5, 0.1, 0.2];

test('a player becomes a box in picture pixels', () => {
  const { people, balls } = read([{ p: { 4: 0.9 }, b: A }], 1000, 500);
  assert.equal(people.length, 1);
  assert.deepEqual([people[0].xmin, people[0].ymin, people[0].xmax, people[0].ymax].map(Math.round), [450, 200, 550, 300]);
  near(people[0].score, 0.9);
  assert.equal(people[0].ref, false);
  assert.deepEqual(balls, []);
});

test('weak people and other things (number, empty classes) are dropped', () => {
  assert.deepEqual(read([{ p: { 4: 0.3 }, b: A }, { p: { 3: 0.9 }, b: A }, { p: { 50: 0.9 }, b: A }]), { people: [], balls: [], rims: [] });
});

test('a rim comes with its centre, width and score, one per place, the surest first', () => {
  const { people, rims } = read([{ p: { 10: 0.5 }, b: [0.21, 0.2, 0.04, 0.05] }, { p: { 10: 0.8 }, b: [0.2, 0.2, 0.04, 0.05] }, { p: { 10: 0.9 }, b: [0.7, 0.2, 0.03, 0.05] }, { p: { 10: 0.2 }, b: [0.5, 0.9, 0.04, 0.05] }], 1000, 500);
  assert.deepEqual(people, []);
  assert.deepEqual(rims.map((r) => [r.x, r.y, r.w].map(Math.round)), [[700, 100, 30], [200, 100, 40]]);
  near(rims[0].score, 0.9);
  near(rims[1].score, 0.8);
});

test('one person found twice is merged and keeps the weak holder evidence', () => {
  const { people } = read([{ p: { 4: 0.8 }, b: A }, { p: { 5: 0.3 }, b: [0.505, 0.5, 0.1, 0.2] }]);
  assert.equal(people.length, 1);
  near(people[0].score, 0.8);
  near(people[0].have, 0.3);
});

test('holder and shooter evidence are kept apart', () => {
  const [p] = read([{ p: { 5: 0.6, 6: 0.7 }, b: A }]).people;
  near(p.have, 0.6);
  near(p.shot, 0.7);
});

test('a referee is marked only when surer than being a player', () => {
  assert.equal(read([{ p: { 9: 0.9, 4: 0.2 }, b: A }]).people[0].ref, true);
  assert.equal(read([{ p: { 9: 0.5, 4: 0.7 }, b: A }]).people[0].ref, false);
});

test('two people standing side by side stay two', () => {
  assert.equal(read([{ p: { 4: 0.9 }, b: A }, { p: { 4: 0.8 }, b: [0.57, 0.5, 0.1, 0.2] }]).people.length, 2);
});

test('balls come with their centre, width and score, one per place', () => {
  const { balls } = read([{ p: { 1: 0.5 }, b: [0.2, 0.3, 0.02, 0.03] }, { p: { 1: 0.4 }, b: [0.201, 0.3, 0.02, 0.02] }, { p: { 1: 0.05 }, b: [0.8, 0.8, 0.02, 0.02] }]);
  assert.equal(balls.length, 1);
  near(balls[0].x, 200); near(balls[0].y, 300); near(balls[0].w, 20); near(balls[0].score, 0.5);
});
