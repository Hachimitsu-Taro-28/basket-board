// バスケ専用AIの出力を読み取る計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDetections, summarizeFrames, KINDS } from '../src/hoops.js';

const N = 91;
const logit = (p) => Math.log(p / (1 - p));
// [{ k: 区分の番号, p: 自信, b: [中心x, 中心y, 幅, 高さ]（0〜1） }] から、AIの生の出力を作る
function raw(list) {
  const logits = new Float32Array(list.length * N).fill(-9), boxes = new Float32Array(list.length * 4);
  list.forEach(({ k, p, b }, i) => { logits[i * N + k] = logit(p); boxes.set(b, i * 4); });
  return [logits, boxes, N];
}
const kinds = (l) => l.map((d) => d.kind);

test('readDetections turns raw output into boxes in video pixels', () => {
  const [d] = readDetections(...raw([{ k: 4, p: 0.9, b: [0.5, 0.5, 0.1, 0.2] }]), 1000, 500);
  assert.equal(d.kind, 'player');
  assert.ok(Math.abs(d.s - 0.9) < 1e-3);
  assert.deepEqual(d.b.map(Math.round), [450, 200, 550, 300]);
});

test('readDetections drops weak results and unknown kinds', () => {
  assert.deepEqual(readDetections(...raw([{ k: 4, p: 0.3, b: [0.5, 0.5, 0.1, 0.1] }, { k: 50, p: 0.9, b: [0.5, 0.5, 0.1, 0.1] }]), 100, 100), []);
});

test('one person found as both player and ball holder counts once, as the surer kind', () => {
  const b = [0.5, 0.5, 0.1, 0.2];
  assert.deepEqual(kinds(readDetections(...raw([{ k: 4, p: 0.5, b }, { k: 5, p: 0.8, b }]), 1000, 1000)), ['holder']);
});

test('a ball in front of a player and two separate players are all kept', () => {
  const list = [{ k: 4, p: 0.9, b: [0.5, 0.5, 0.1, 0.2] }, { k: 1, p: 0.8, b: [0.5, 0.5, 0.02, 0.02] }, { k: 4, p: 0.8, b: [0.57, 0.5, 0.1, 0.2] }];
  assert.deepEqual(kinds(readDetections(...raw(list), 1000, 1000)).sort(), ['ball', 'player', 'player']);
});

test('summarizeFrames counts frames with a holder or ball, and people per frame', () => {
  const d = (kind) => ({ kind, s: 0.9, b: [0, 0, 1, 1] });
  assert.deepEqual(summarizeFrames([[d('player'), d('holder'), d('referee')], [d('player'), d('ball')], [d('shooter')], []]),
    { frames: 4, holder: 2, ball: 1, players: 1 });
  assert.deepEqual(summarizeFrames([]), { frames: 0, holder: 0, ball: 0, players: 0 });
});

test('every kind has a label and a colour', () => {
  for (const k of Object.values(KINDS)) assert.ok(k.kind && k.label && k.color);
});
