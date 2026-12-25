// シュートの印の番号を書く場所のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { labelBox, labelSpots } from '../src/shotLabels.js';

const boxes = (marks) => labelSpots(marks).map((spot, i) => labelBox(marks[i], spot));
const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));
const markBox = ({ x, y }) => ({ x0: x - 0.3, x1: x + 0.3, y0: y - 0.3, y1: y + 0.3 });

test('a mark on its own has its number at the upper right', () => {
  const [b] = boxes([{ x: 5, y: 5, text: '3' }]);
  assert.ok(b.x0 > 5.2 && b.y1 < 5, JSON.stringify(b));
});

test('two marks on the same spot: both numbers can be read', () => {
  const marks = [{ x: 7.5, y: 6, text: '2' }, { x: 7.5, y: 6, text: '3' }];
  const [a, b] = boxes(marks);
  assert.equal(overlap(a, b), 0);
});

test('three marks close together: no number covers another', () => {
  const list = boxes([{ x: 8.5, y: 8.8, text: '3' }, { x: 8.6, y: 8.9, text: '3？' }, { x: 8.7, y: 8.8, text: '3' }, { x: 9.1, y: 8.4, text: '3？' }]);
  list.forEach((a, i) => list.slice(i + 1).forEach((b) => assert.equal(overlap(a, b), 0)));
});

test('a number moves to a free corner when another mark is at its upper right', () => {
  const marks = [{ x: 7, y: 8.2, text: '3' }, { x: 7.5, y: 7.8, text: '5' }];
  const [b] = boxes(marks);
  assert.equal(overlap(b, markBox(marks[1])), 0);
});

test('a number near the right edge stays inside the board', () => {
  const [b] = boxes([{ x: 15.2, y: 2, text: '12？' }]);
  assert.ok(b.x1 <= 15.8, JSON.stringify(b));
});
