// バスケ専用AIの出力を読み取る計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readPeople, whoseNumber } from '../src/hoops.js';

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

test('weak people and other things (empty classes) are dropped', () => {
  assert.deepEqual(read([{ p: { 4: 0.3 }, b: A }, { p: { 50: 0.9 }, b: A }]), { people: [], balls: [], rims: [], numbers: [] });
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

test('shirt numbers come with their centre, size and score, one per place, the surest first', () => {
  const { people, numbers } = read([{ p: { 3: 0.3 }, b: [0.5, 0.45, 0.02, 0.05] }, { p: { 3: 0.8 }, b: [0.505, 0.45, 0.02, 0.05] }, { p: { 3: 0.4 }, b: [0.7, 0.45, 0.02, 0.05] }, { p: { 3: 0.1 }, b: [0.9, 0.45, 0.02, 0.05] }], 1000, 500);
  assert.deepEqual(people, []);
  assert.deepEqual(numbers.map((q) => [q.x, q.y, q.w, q.h].map(Math.round)), [[505, 225, 20, 25], [700, 225, 20, 25]]);
  near(numbers[0].score, 0.8);
});

test('a shirt number belongs to the person whose upper body it is on', () => {
  const person = (xmin, ymin, xmax, ymax) => ({ xmin, ymin, xmax, ymax });
  const people = [person(100, 100, 180, 300), person(400, 100, 480, 300)];
  assert.equal(whoseNumber({ x: 440, y: 160 }, people), 1);
  assert.equal(whoseNumber({ x: 440, y: 280 }, people), -1); // 足のあたり
  assert.equal(whoseNumber({ x: 300, y: 160 }, people), -1); // だれもいない所
});

test('a number where two people overlap is used only when it is clear whose it is', () => {
  const person = (xmin, ymin, xmax, ymax) => ({ xmin, ymin, xmax, ymax });
  const back = person(100, 90, 180, 280), front = person(150, 100, 230, 310);
  assert.equal(whoseNumber({ x: 176, y: 160 }, [back, front]), 1); // 手前の人の真ん中に近い
  assert.equal(whoseNumber({ x: 156, y: 160 }, [back, front]), -1); // うしろの人の真ん中に近いが、手前の人の枠の中でもある
});
