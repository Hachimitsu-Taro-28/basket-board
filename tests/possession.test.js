// だれがボールを持っているか・パス・シュートの計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPossession, ballStats } from '../src/possession.js';

const FPS = 3;
// script：選手 → { team, from, to, have:{コマ:値}, shot:{}, edit:{コマ:true/false} }。選手は x が100ずつ離れて立つ
function make(n, script, balls = {}) {
  const frames = Array.from({ length: n }, (_, i) => ({ t: i / FPS, dets: [], balls: balls[i] || [] }));
  const edits = {};
  const chains = Object.entries(script).map(([label, s], k) => {
    const pts = [];
    for (let i = s.from ?? 0; i <= (s.to ?? n - 1); i++) {
      const di = frames[i].dets.length;
      frames[i].dets.push({ b: [k * 100, 0, k * 100 + 40, 100], s: 0.9, h: s.have?.[i], j: s.shot?.[i] });
      const key = `${i}:${di}`;
      pts.push({ key, t: i / FPS, x: k, y: 5 });
      if (s.edit && i in s.edit) edits[key] = { ball: s.edit[i] };
    }
    return { team: s.team ?? 'a', label, pts, sx: pts.map((p) => p.x), sy: pts.map((p) => p.y), start: pts[0].t, end: pts[pts.length - 1].t };
  });
  return buildPossession({ hoops: true, fps: FPS, frames }, { chains, visible: () => true }, edits);
}
const runs = (p) => p.runs.map((r) => [r.chain.label, Math.round(r.t0 * FPS), Math.round(r.t1 * FPS), ...(r.shot ? ['shot'] : [])]);
const passes = (p) => p.passes.map((q) => `${q.from.label}>${q.to.label}`);

test('results without ball data give null', () => {
  assert.equal(buildPossession({ fps: 3, frames: [] }, { chains: [], visible: () => true }, {}), null);
});

test('the holder keeps the ball until someone else is seen with it', () => {
  const p = make(16, { A: { have: { 1: 0.8, 2: 0.9 } }, B: { have: { 8: 0.9, 9: 0.8 } } });
  assert.deepEqual(runs(p), [['A', 1, 8], ['B', 8, 12]]);
  assert.deepEqual(passes(p), ['A>B']);
});

test('one weak mistake in the middle does not steal the ball', () => {
  assert.deepEqual(runs(make(12, { A: { have: { 0: 0.8, 3: 0.9, 6: 0.8 } }, B: { have: { 4: 0.5 } } })), [['A', 0, 9]]);
});

test('a quick touch seen clearly in one frame counts as two passes', () => {
  assert.deepEqual(passes(make(12, { A: { have: { 0: 0.9, 1: 0.9 } }, B: { have: { 4: 0.87 } }, C: { have: { 6: 0.9, 7: 0.9 } } })), ['A>B', 'B>C']);
});

test('after more than 3 seconds without a hint it is unknown, and no pass is counted', () => {
  const p = make(30, { A: { have: { 0: 0.9 } }, B: { have: { 15: 0.9 } } });
  assert.deepEqual(runs(p), [['A', 0, 3], ['B', 15, 18]]);
  assert.deepEqual(passes(p), []);
});

test('the ball going to the other team is not a pass', () => {
  const p = make(12, { A: { have: { 0: 0.9 } }, B: { team: 'b', have: { 4: 0.9 } } });
  assert.deepEqual(runs(p).map((r) => r[0]), ['A', 'B']);
  assert.deepEqual(passes(p), []);
});

test('referees and unknown people never hold the ball', () => {
  assert.deepEqual(runs(make(9, { R: { team: 'ref', have: { 1: 0.9 } }, N: { team: 'none', have: { 2: 0.9 } } })), []);
});

test('a shot ends the hold, and a rebound by a team mate is not a pass', () => {
  const p = make(18, { A: { have: { 0: 0.9, 1: 0.9 }, shot: { 3: 0.6 } }, B: { have: { 9: 0.9 } } });
  assert.deepEqual(runs(p), [['A', 0, 3, 'shot'], ['B', 9, 12]]);
  assert.deepEqual(passes(p), []);
});

test('jumping to catch or to pass is not a shot', () => {
  assert.ok(!make(12, { A: { shot: { 0: 0.7 }, have: { 1: 0.5, 2: 0.9 } } }).runs[0].shot);
  const p = make(12, { A: { have: { 0: 0.9 }, shot: { 2: 0.6 } }, B: { have: { 3: 0.9, 4: 0.9 } } });
  assert.ok(!p.runs[0].shot);
  assert.deepEqual(passes(p), ['A>B']);
});

test('a ball seen right at a player is a hint', () => {
  assert.deepEqual(runs(make(9, { A: {}, B: {} }, { 2: [[120, 50, 0.8]], 3: [[120, 50, 0.8]] })).map((r) => r[0]), ['B']);
});

test('a manual fix beats the AI, both on and off', () => {
  const ai = { A: { have: { 0: 0.9, 3: 0.9, 4: 0.9 } }, B: {} };
  assert.deepEqual(runs(make(9, { ...ai, B: { edit: { 3: true } } })).map((r) => r[0]), ['A', 'B']);
  assert.deepEqual(runs(make(9, { A: { have: { 3: 0.9 }, edit: { 3: false } }, B: {} })), []);
});

test('the hold stops when the player is lost from view for good', () => {
  assert.deepEqual(runs(make(18, { A: { have: { 0: 0.9 }, to: 1 }, B: { have: { 8: 0.9 } } })), [['A', 0, 4], ['B', 8, 11]]);
});

test('holderAt tells who has the ball at a time', () => {
  const p = make(16, { A: { have: { 1: 0.8 } }, B: { have: { 8: 0.9 } } });
  assert.equal(p.holderAt(0), null);
  assert.equal(p.holderAt(5 / FPS).label, 'A');
  assert.equal(p.holderAt(8 / FPS).label, 'B');
});

test('ballStats clips to the scene and counts time and passes per player', () => {
  const p = make(16, { A: { have: { 0: 0.8 } }, B: { have: { 6: 0.9 } } });
  const [A, B] = p.runs.map((r) => r.chain);
  const s = ballStats(p, 1, 3);
  assert.deepEqual(s.parts.map((r) => [r.chain?.label ?? null, r.t0, r.t1]), [['A', 1, 2], ['B', 2, 3]]);
  assert.equal(s.hold.get(A), 1);
  assert.equal(s.hold.get(B), 1);
  assert.equal(s.passes.get(A), 1);
  assert.equal(s.passes.get(B), undefined);
  assert.equal(ballStats(p, 2.5, 3).passList.length, 0);
});

test('ballStats fills the time nobody is known to hold the ball with empty parts', () => {
  const s = ballStats(make(16, { A: { have: { 3: 0.8 } } }), 0, 3);
  assert.deepEqual(s.parts.map((r) => [r.chain?.label ?? null, r.t0, r.t1]), [[null, 0, 1], ['A', 1, 2], [null, 2, 3]]);
  assert.equal(ballStats(null, 0, 3), null);
});
