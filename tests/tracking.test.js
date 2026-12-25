// 追跡：バスケ専用AIが「審判」と見分けた人の扱いのテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTracks } from '../src/tracking.js';

const calibration = { videoToCourt: ({ x, y }) => ({ x: x / 100, y: y / 100 }) };
const RED = [50, 60, 40], BLUE = [40, 10, -50];
const teams = { a: [{ c: RED }], b: [{ c: BLUE }], ref: [] };
// 赤い服の人が1人、同じ所に立っている。refs：審判と言われたコマ
function run(refs, edits = {}, n = 9) {
  const frames = Array.from({ length: n }, (_, i) => ({ t: i / 3, dets: [{ b: [480, 500, 520, 600], s: 0.9, c: RED, ...(refs.includes(i) ? { r: 1 } : {}) }] }));
  return buildTracks({ fps: 3, frames }, calibration, teams, edits).chains;
}
const all = [0, 1, 2, 3, 4, 5, 6, 7, 8];

test('a person the AI calls a referee is ignored even in a team colour', () => {
  assert.deepEqual(run(all).map((c) => c.team), ['ref']);
});

test('a player called a referee in a few frames stays one player', () => {
  const chains = run([3, 6]);
  assert.deepEqual(chains.map((c) => [c.team, c.pts.length]), [['a', 9]]);
});

test('a referee can be put back into a team by hand', () => {
  const edits = Object.fromEntries(all.map((i) => [`${i}:0`, { team: 'a' }]));
  assert.deepEqual(run(all, edits).map((c) => c.team), ['a']);
});
