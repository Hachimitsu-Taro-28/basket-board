// 背番号の数字を読む計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cutPatch, packDigits, PATCH, readDigits, unpackDigits } from '../src/shirtReader.js';

// 太い線で描いた数字（横1・縦1.6 の中の、線の折れ目）
const ring = (cx, cy, rx, ry, from = 0, to = 360) => Array.from({ length: 13 }, (_, i) => {
  const a = ((from + ((to - from) * i) / 12) * Math.PI) / 180;
  return [cx + rx * Math.cos(a), cy + ry * Math.sin(a)];
});
const LINES = {
  1: [[[0.2, 0.35], [0.55, 0.1], [0.55, 1.5]]],
  4: [[[0.7, 1.5], [0.7, 0.1], [0.1, 1.1], [0.95, 1.1]]],
  6: [ring(0.5, 1.1, 0.36, 0.38), [[0.14, 1.1], [0.16, 0.6], [0.35, 0.2], [0.65, 0.12]]],
  7: [[[0.1, 0.12], [0.9, 0.12], [0.45, 1.5]]],
  8: [ring(0.5, 0.45, 0.3, 0.33), ring(0.5, 1.13, 0.36, 0.36)],
};
const toLine = (x, y, [ax, ay], [bx, by]) => {
  const dx = bx - ax, dy = by - ay, r = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(x - ax - r * dx, y - ay - r * dy);
};
// 数字の高さが 1.6 × size px の絵にする（まわりに余白）。→ canvas の getImageData と同じ形
function picture(text, size, ink = 235, cloth = 60) {
  const w = Math.round((text.length + 1) * size), h = Math.round(2.6 * size), data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const px = (x + 0.5) / size - 0.5, py = (y + 0.5) / size - 0.5;
      const far = Math.min(...[...text].flatMap((c, k) => LINES[c].flatMap((line) => line.slice(1).map((p, i) => toLine(px - k, py, line[i], p)))));
      const on = Math.max(0, Math.min(1, (0.13 - far) * size + 0.5)), v = cloth + (ink - cloth) * on;
      data.set([v, v, v, 255], (y * w + x) * 4);
    }
  }
  return { data, width: w, height: h, box: { x: w / 2, y: h / 2, w: text.length * size, h: 1.6 * size } };
}
// いちばん自信のある番号
function best(text, size, ...colors) {
  const { data, width, height, box } = picture(text, size, ...colors);
  const { tens, ones, seen } = readDigits(cutPatch(data, width, height, box));
  const top = (list) => list.indexOf(Math.max(...list));
  return { number: (top(tens) < 10 ? `${top(tens)}` : '') + top(ones), seen };
}

test('reads one and two digit numbers, light on dark and dark on light', () => {
  for (const text of ['7', '8', '6', '47', '16', '48']) {
    assert.equal(best(text, 12).number, text);
    assert.equal(best(text, 12, 50, 220).number, text);
  }
});

test('reads a number however large it is in the video', () => {
  for (const size of [9, 20, 60]) assert.equal(best('47', size).number, '47', `${size}`);
});

test('says that plain cloth has no number', () => {
  const data = new Uint8ClampedArray(40 * 40 * 4).fill(128);
  const { seen } = readDigits(cutPatch(data, 40, 40, { x: 20, y: 20, w: 20, h: 24 }));
  assert.ok(seen < 0.2, `${seen}`);
  assert.ok(best('47', 12).seen > 0.8);
});

test('a number at the edge of the video can still be cut out', () => {
  const patch = cutPatch(new Uint8ClampedArray(20 * 20 * 4).fill(90), 20, 20, { x: 1, y: 19, w: 16, h: 16 });
  assert.equal(patch.length, PATCH * PATCH);
  assert.ok(patch.every((v) => Math.abs(v - 90) < 0.5));
});

test('the readings are kept as a short text and come back nearly the same', () => {
  const tens = [0.01, 0.6, 0.02, 0.3, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01], ones = [0.9, 0.01, 0.01, 0.02, 0.01, 0.01, 0.01, 0.01, 0.01, 0.01];
  const text = packDigits({ tens, ones, seen: 0.8 }), back = unpackDigits(text);
  assert.equal(text.length, 22);
  for (const [p, q] of [[tens, back.tens], [ones, back.ones], [[0.8], [back.seen]]]) p.forEach((v, i) => assert.ok(Math.abs(v - q[i]) < 0.1 * v + 0.005, `${v} ${q[i]}`));
});
