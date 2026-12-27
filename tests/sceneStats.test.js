// 場面の分析の計算部分のテスト（npm test で実行）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeScene, initialScene, collectTracks, computeStats, heatGrid, pathParts } from '../src/sceneStats.js';

const close = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) <= eps, `${a} ≠ ${b}`);
const track = (player, team, label, pts) => ({ player, team, label, samples: pts.map(([t, x, y]) => ({ t, x, y })) });

test('normalizeScene swaps an inverted scene', () => {
  assert.deepEqual(normalizeScene(8, 3, 20), { t0: 3, t1: 8 });
});

test('normalizeScene clamps to the video and keeps a minimum length', () => {
  assert.deepEqual(normalizeScene(-1, 30, 20), { t0: 0, t1: 20 });
  assert.deepEqual(normalizeScene(5, 5, 20), { t0: 5, t1: 5.5 });
});

test('collectTracks samples each analysis frame and drops ref/none', () => {
  const A = { id: 'A' }, R = { id: 'R' }, N = { id: 'N' };
  const positionsAt = (t) => [
    { chain: A, team: 'a', label: 3, x: t, y: 1 },
    { chain: R, team: 'ref', label: null, x: 5, y: 5 },
    { chain: N, team: 'none', label: null, x: 6, y: 6 },
  ];
  const tracks = collectTracks(positionsAt, 0, 2, 2);
  assert.equal(tracks.length, 1);
  assert.equal(tracks[0].player, 'a3');
  assert.equal(tracks[0].team, 'a');
  assert.equal(tracks[0].label, 3);
  assert.deepEqual(tracks[0].samples.map((s) => s.t), [0, 0.5, 1, 1.5, 2]);
  assert.deepEqual(tracks[0].samples.map((s) => s.x), [0, 0.5, 1, 1.5, 2]);
});

test('computeStats sums distance and speeds', () => {
  const tr = track('A', 'a', 1, [[0, 0, 0], [0.5, 1, 0], [1, 2, 0], [1.5, 3, 0], [2, 4, 0]]);
  const { rows, totals } = computeStats([tr]);
  close(rows[0].distance, 4);
  close(rows[0].maxSpeed, 7.2);
  close(rows[0].avgSpeed, 7.2);
  close(totals.a.distance, 4);
  assert.equal(totals.b.distance, 0);
});

test('computeStats ignores movement across a gap', () => {
  const tr = track('A', 'a', 1, [[0, 0, 0], [0.5, 1, 0], [2.0, 10, 0]]);
  const { rows } = computeStats([tr], { maxGap: 1.0 });
  close(rows[0].distance, 1);
  close(rows[0].maxSpeed, 7.2);
});

test('nearestOpp averages the closest opponent per sample', () => {
  const a = track('a', 'a', 1, [[0, 0, 0], [1, 0, 0]]);
  const b1 = track('b1', 'b', 1, [[0, 3, 4], [1, 3, 4]]);
  const b2 = track('b2', 'b', 2, [[0, 6, 8]]);
  const { rows } = computeStats([a, b1, b2]);
  const row = (c) => rows.find((r) => r.player === c);
  close(row('a').nearestOpp, 5);
  close(row('b1').nearestOpp, 5);
  close(row('b2').nearestOpp, 10);
});

test('nearestOpp is null without opponents', () => {
  const { rows } = computeStats([track('a', 'a', 1, [[0, 0, 0], [1, 1, 0]])]);
  assert.equal(rows[0].nearestOpp, null);
});

test('computeStats with no tracks', () => {
  assert.deepEqual(computeStats([]), { rows: [], totals: { a: { distance: 0 }, b: { distance: 0 } } });
});

test('computeStats gives zero speed for a single sample', () => {
  const { rows } = computeStats([track('a', 'a', 1, [[0, 1, 1]])]);
  assert.equal(rows[0].distance, 0);
  assert.equal(rows[0].avgSpeed, 0);
  assert.equal(rows[0].maxSpeed, 0);
});

test('heatGrid puts the peak at the visited cell', () => {
  const g = heatGrid(Array.from({ length: 10 }, () => ({ x: 1.2, y: 1.2 })), { cell: 0.5 });
  assert.equal(g.cols, 30);
  assert.equal(g.rows, 28);
  const v = (c, r) => g.values[r * g.cols + c];
  assert.equal(Math.max(...g.values), 1);
  assert.equal(v(2, 2), 1);
  assert.ok(v(3, 2) > 0 && v(3, 2) < 1);
  assert.equal(v(20, 20), 0);
});

test('heatGrid with no points is all zero', () => {
  const g = heatGrid([]);
  assert.ok(g.values.every((x) => x === 0));
});

test('computeStats ignores impossible jumps (tracking glitches)', () => {
  // 0.5秒で8m（16m/秒・57.6km/h）は人には無理なので、追跡の乗り移りとみなして数えない
  const tr = track('A', 'a', 1, [[0, 0, 0], [0.5, 1, 0], [1.0, 9, 0], [1.5, 10, 0]]);
  const { rows } = computeStats([tr]);
  close(rows[0].distance, 2);
  close(rows[0].maxSpeed, 7.2);
  close(rows[0].avgSpeed, 7.2);
});

test('initialScene at the start of the video', () => {
  assert.deepEqual(initialScene(0, 20, 5), { t0: 0, t1: 5 });
  assert.deepEqual(initialScene(2, 20, 5), { t0: 0, t1: 5 });
  assert.deepEqual(initialScene(12, 20, 5), { t0: 7, t1: 12 });
  assert.deepEqual(initialScene(0, 3, 5), { t0: 0, t1: 3 });
});

test('where a player was only guessed to be (hidden for long) is not counted as seen', () => {
  const chain = {}, at = (t) => [{ chain, team: 'a', label: 1, x: t, y: 5, held: t > 0.5 && t < 1.5 }];
  assert.deepEqual(collectTracks(at, 0, 2, 1)[0].samples.map((s) => s.t), [0, 2]);
});

test('a player who was lost and found again is one player, with one row', () => {
  const first = {}, again = {}; // 途中で見失って、見つけ直した（追いかけた線は2本）
  const at = (t) => [{ chain: t < 3 ? first : again, team: 'b', label: 16, x: t, y: 5 }, { chain: at, team: 'a', label: 16, x: t, y: 7 }];
  const tracks = collectTracks(at, 0, 6, 1);
  assert.deepEqual(tracks.map((tr) => [tr.player, tr.samples.length]), [['b16', 7], ['a16', 7]]);
  const { rows } = computeStats(tracks);
  assert.deepEqual(rows.map((r) => [r.player, r.distance, r.nearestOpp]), [['b16', 6, 2], ['a16', 6, 2]]);
});

test('people without a number are not taken for one person', () => {
  const p = {}, q = {}, at = (t) => [{ chain: p, team: 'a', label: null, x: t, y: 5 }, { chain: q, team: 'a', label: null, x: t, y: 9 }];
  assert.deepEqual(collectTracks(at, 0, 2, 1).map((tr) => tr.samples.length), [3, 3]);
});

test('the line of a player is cut where the player was not seen, and where nobody could have run', () => {
  const s = (t, x) => ({ t, x, y: 5 });
  assert.deepEqual(pathParts([s(0, 1), s(1, 2), s(2, 3)]).map((l) => l.length), [3]);
  assert.deepEqual(pathParts([s(0, 1), s(1, 2), s(4, 3), s(5, 4)]).map((l) => l.length), [2, 2]);
  assert.deepEqual(pathParts([s(0, 1), s(0.5, 2), s(1, 12), s(1.5, 13)]).map((l) => l.length), [2, 2]); // 0.5秒で10m
  assert.deepEqual(pathParts([]), []);
});
