// 解析する範囲を選ぶ計算と、一部だけを調べた結果の扱いのテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyFrames, firstRange, framesIn, lookedCount, moveRange, partOf, wasLooked } from '../src/range.js';
import { attackSide } from '../src/attack.js';
import { splitAttacks } from '../src/attacks.js';
import { buildPossession } from '../src/possession.js';
import { buildTracks } from '../src/tracking.js';

test('the first range is one minute from the time on screen', () => {
  assert.deepEqual(firstRange(0, 166.4), { from: 0, to: 60 });
  assert.deepEqual(firstRange(45.7, 166.4), { from: 45, to: 105 });
  assert.deepEqual(firstRange(130, 166.4), { from: 130, to: 166.4 });
  assert.deepEqual(firstRange(166.4, 166.4), { from: 106, to: 166.4 }); // 最後まで再生したあと：最後の1分
  assert.deepEqual(firstRange(20, 21), { from: 0, to: 21 });
});

test('either end can be moved, and the range stays at least five seconds long', () => {
  const r = { from: 45, to: 105 };
  assert.deepEqual(moveRange(r, 'from', 60, 166.4), { from: 60, to: 105 });
  assert.deepEqual(moveRange(r, 'to', 167, 166.4), { from: 45, to: 166.4 }); // つまみは1秒ごとなので、端は動画の長さに合わせる
  assert.deepEqual(moveRange(r, 'from', 103, 166.4), { from: 103, to: 108 }); // もう片方がずれる
  assert.deepEqual(moveRange(r, 'to', 47, 166.4), { from: 42, to: 47 });
  assert.deepEqual(moveRange(r, 'from', 166, 166.4), { from: 161, to: 166.4 });
  assert.deepEqual(moveRange(r, 'to', 2, 166.4), { from: 0, to: 5 });
  assert.deepEqual(moveRange({ from: 0, to: 3.2 }, 'from', 2, 3.2), { from: 0, to: 3.2 }); // 5秒もない動画は、いつも全体
});

test('the pictures to look at are the same ones as when the whole video is analysed', () => {
  assert.deepEqual(framesIn(null, 14.1, 3), { first: 0, last: 42 });
  assert.deepEqual(framesIn({ from: 45, to: 105 }, 166.4, 3), { first: 135, last: 315 });
  assert.deepEqual(framesIn({ from: 45, to: 166.4 }, 166.4, 3), { first: 135, last: 499 });
  assert.deepEqual(framesIn({ from: 0, to: 14.1 }, 14.1, 3), framesIn(null, 14.1, 3));
});

const result = (first, last, duration = 20) => ({ fps: 3, duration, frames: [...emptyFrames(first, 3), ...Array.from({ length: last - first + 1 }, (_, i) => ({ t: (first + i) / 3, dets: [{}] }))], ...(first ? { first } : {}) });

test('a result knows which part was looked at', () => {
  assert.equal(partOf(result(0, 60)), null); // 全体
  assert.equal(partOf({ fps: 3, frames: [{ t: 0, dets: [] }] }), null); // 長さの記録がない、古い結果
  assert.deepEqual(partOf(result(15, 45)), { from: 5, to: 15 });
  assert.deepEqual(partOf(result(0, 45)), { from: 0, to: 15 });
  assert.deepEqual(partOf(result(15, 60)), { from: 5, to: 20 }); // 最後まで
  assert.equal(lookedCount(result(15, 45)), 31);
  assert.deepEqual([4.7, 4.9, 5, 15, 15.2, 15.5].map((t) => wasLooked(result(15, 45), t)), [false, true, true, true, true, false]);
  assert.ok([0, 19.99, 20].every((t) => wasLooked(result(0, 60), t)));
});

// ---------- 範囲の前の空のコマは、数えない ----------
const SKIP = 600; // コマ。範囲の前に、長い空きがある
// 解析の結果を、動画の途中（SKIP コマ目から）だけを調べたものにする
const later = ({ frames, ...rest }) => ({ ...rest, first: SKIP, frames: [...emptyFrames(SKIP, 3), ...frames.map((f) => ({ ...f, t: f.t + SKIP / 3 }))] });
const none = { chains: [], visible: () => true };
const calibration = { videoToCourt: ({ x, y }) => ({ x: x / 100, y: y / 100 }) };

test('attacks start where the part starts', () => {
  const frames = Array.from({ length: 60 }, (_, i) => ({ t: i / 3 })), side = (t) => (t % 200 < 10 ? 1 : -1);
  const list = (r) => splitAttacks(r, [], [], side).map((p) => [p.team, p.t0, p.t1, p.end]);
  const want = list({ fps: 3, frames });
  assert.equal(want.length, 2);
  assert.deepEqual(list(later({ fps: 3, frames })), want.map(([team, t0, t1, end]) => [team, t0 + SKIP / 3, t1 + SKIP / 3, end]));
});

// a の人が、リングから遠い所に立っている
const standing = (frames, first = 0) => ({ visible: () => true, chains: [['a', 6], ['b', 4]].map(([team, y], k) => {
  const pts = frames.slice(first).map((f, i) => ({ key: `${first + i}:${k}`, t: f.t, x: 7.5, y }));
  return { team, label: 1, pts, sx: pts.map((p) => p.x), sy: pts.map((p) => p.y) };
}) });

test('who is attacking is as clear at the start of the part as at the start of a video', () => {
  const r = { fps: 3, frames: Array.from({ length: 30 }, (_, i) => ({ t: i / 3 })) }, cut = later(r);
  assert.equal(attackSide(r, standing(r.frames))(0), 1);
  assert.equal(attackSide(cut, standing(cut.frames, SKIP))(SKIP / 3), 1);
  assert.equal(attackSide(cut, standing(cut.frames, SKIP))(0), 0); // 調べていない所
});

test('a thing that always looks like a ball is still found when only a part was looked at', () => {
  const frames = Array.from({ length: 60 }, (_, i) => ({ t: i / 3, dets: [{ b: [0, 0, 40, 100], s: 0.9 }], balls: [[20, 30, 0.9]] }));
  const r = { hoops: true, fps: 3, videoW: 1000, frames };
  const holding = (q, first) => {
    const pts = frames.map((f, i) => ({ key: `${first + i}:0`, t: (first + i) / 3, x: 1, y: 5 }));
    return buildPossession(q, { ...none, chains: [{ team: 'a', label: 1, pts, sx: pts.map((p) => p.x), sy: pts.map((p) => p.y), start: pts[0].t, end: pts.at(-1).t }] }, {}, null).runs.length;
  };
  assert.equal(holding(r, 0), 0);
  assert.equal(holding(later(r), SKIP), 0);
});

test('a short extra person is left out by the length of the part, not of the video', () => {
  const RED = [50, 60, 40], BLUE = [40, 10, -50], teams = { a: [{ c: RED }], b: [{ c: BLUE }], ref: [] };
  const box = (k, c) => ({ b: [280 + k * 130, 500, 320 + k * 130, 600], s: 0.9, c });
  // 3対3が20秒。まん中の5秒ほど、赤がもう1人、時々見える（全体の2割より長いので、見間違いとはみない）
  const frames = Array.from({ length: 60 }, (_, i) => ({ t: i / 3, dets: [...[0, 1, 2].map((k) => box(k, RED)), ...[3, 4, 5].map((k) => box(k, BLUE)), ...(i >= 20 && i <= 36 && i % 4 === 0 ? [box(7, RED)] : [])] }));
  const red = (r, t) => buildTracks(r, calibration, teams, {}).positionsAt(t).filter((p) => p.team === 'a').length;
  assert.equal(red({ fps: 3, frames }, 28 / 3), 4);
  assert.equal(red(later({ fps: 3, frames }), (28 + SKIP) / 3), 4);
});

// 6人が動き回って、重なったり、しばらく隠れたりする試合（乱数は、いつも同じ並び）
function game(sec, seed) {
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const people = Array.from({ length: 6 }, (_, k) => ({ x: 3 + random() * 9, y: 3 + random() * 7, to: [7, 6], hidden: k % 2 ? 4 : 0, c: k < 3 ? [50, 60, 40] : [40, 10, -50] }));
  return { fps: 3, frames: Array.from({ length: sec * 3 }, (_, i) => {
    const dets = [];
    for (const p of people) {
      if (random() < 0.12) p.to = [3 + random() * 9, 3 + random() * 7];
      p.x += (p.to[0] - p.x) * 0.25; p.y += (p.to[1] - p.y) * 0.25;
      if (random() < 0.2) p.hidden = 1 + Math.floor(random() * 5); // 隠れて見えないコマの数
      if (p.hidden-- > 0) continue;
      const x = p.x * 100 + random() * 30, y = p.y * 100 + random() * 30;
      dets.push({ b: [x - 25, y - 120, x + 25, y].map(Math.round), s: 0.9, c: p.c });
    }
    return { t: i / 3, dets };
  }) };
}

test('players are followed in the same way when only that part was looked at', () => {
  const teams = { a: [{ c: [50, 60, 40] }], b: [{ c: [40, 10, -50] }], ref: [] };
  const chains = (r, skip) => buildTracks(r, calibration, teams, {}).chains.map((c) => `${c.team}${c.label} ${c.pts.map((p) => `${p.fi - skip}:${p.di}`).join()}`);
  for (const seed of [9, 10, 11]) { // 調べ始めの所を特別に扱わないと、10 で違う人につながる
    const r = game(60, seed);
    assert.deepEqual(chains(later(r), SKIP), chains(r, 0), `試合 ${seed}`);
  }
});
