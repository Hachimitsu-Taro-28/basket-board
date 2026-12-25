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

// ---------- 1チーム5人まで ----------
// 横に1列に並んだ人たち。colors：それぞれの服の色
const line = (colors, n = 6) => Array.from({ length: n }, (_, i) => ({ t: i / 3, dets: colors.map((c, k) => ({ b: [80 + k * 130, 500, 120 + k * 130, 600], s: 0.9, ...(c.p ? c : { c }) })) }));
const count = (colors) => {
  const out = { a: 0, b: 0, ref: 0, none: 0 };
  for (const p of buildTracks({ fps: 3, frames: line(colors) }, calibration, teams, {}).positionsAt(1)) out[p.team]++;
  return out;
};
const UNSURE = { c: RED, p: [[...RED, 52], [...BLUE, 48]] }; // 赤と青が半分ずつ混ざって見える人（少し赤が多い）

test('the sixth unclear player goes to the team that has room', () => {
  assert.deepEqual(count([RED, RED, RED, RED, RED, UNSURE, BLUE, BLUE]), { a: 5, b: 3, ref: 0, none: 0 });
});

test('six clearly red players stay red (drills with many players)', () => {
  assert.equal(count([RED, RED, RED, RED, RED, RED, BLUE]).a, 6);
});

test('an unclear player is left alone while the team has five or fewer', () => {
  assert.equal(count([RED, RED, RED, RED, UNSURE, BLUE]).a, 5);
});

test('a hidden player is not drawn as a sixth marker, but is drawn when there is room', () => {
  const shown = (reds) => {
    const frames = line([...Array(reds).fill(RED), BLUE], 8);
    frames[3].dets.splice(0, 1); // 左端の赤い人が1コマだけ隠れる
    const p = buildTracks({ fps: 3, frames }, calibration, teams, {}).positionsAt(1);
    return p.filter((q) => q.team === 'a').length;
  };
  assert.equal(shown(5), 5);
  assert.equal(shown(6), 5);
});

test('a player found again just after another left takes that number, not a sixth', () => {
  // 5人のうち1人が消え、次のコマに遠く離れた所で別の1人が見つかる
  const frames = line([RED, RED, RED, RED, RED], 12);
  frames.forEach((f, i) => { if (i >= 6) { f.dets[4].b = [1380, 1200, 1420, 1300]; } });
  const labels = buildTracks({ fps: 3, frames }, calibration, teams, {}).chains.map((c) => c.label).sort();
  assert.deepEqual(labels, [1, 2, 3, 4, 5, 5]);
});
