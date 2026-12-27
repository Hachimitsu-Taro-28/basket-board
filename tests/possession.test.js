// だれがボールを持っているか・パス・シュートの計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPossession, ballStats } from '../src/possession.js';
import { nearest } from '../src/shots.js';

const FPS = 3;
// script：選手 → { team, from, to, hidden: [見えないコマの、初めと終わり], have:{コマ:値}, shot:{}, edit:{コマ:true/false} }。選手は x が100ずつ離れて立つ
// listed：シュートの一覧 [{ who: 選手（いなければ、だれか分からない）, at: 放したコマ（小数も）, hit: 届いたコマ }]
function make(n, script, balls = {}, listed = null, fps = FPS) {
  const frames = Array.from({ length: n }, (_, i) => ({ t: i / fps, dets: [], balls: balls[i] || [] }));
  const edits = {};
  const chains = Object.entries(script).map(([label, s], k) => {
    const pts = [];
    for (let i = s.from ?? 0; i <= (s.to ?? n - 1); i++) {
      if (s.hidden && i >= s.hidden[0] && i <= s.hidden[1]) continue;
      const di = frames[i].dets.length;
      frames[i].dets.push({ b: [k * 100, 0, k * 100 + 40, 100], s: 0.9, h: s.have?.[i], j: s.shot?.[i] });
      const key = `${i}:${di}`;
      pts.push({ key, t: i / fps, x: k, y: 5 });
      if (s.edit && i in s.edit) edits[key] = { ball: s.edit[i] };
    }
    return { team: s.team ?? 'a', label: s.unnumbered ? null : label, pts, sx: pts.map((p) => p.x), sy: pts.map((p) => p.y), start: pts[0].t, end: pts[pts.length - 1].t };
  });
  const shots = listed && listed.map(({ who, at, hit }) => {
    const chain = chains.find((c) => c.label === who) ?? null;
    return { chain, team: chain && chain.team, by: chain && (chain.pts.find((p) => p.key.startsWith(`${Math.floor(at)}:`)) ?? nearest(chain, at / fps)).key, t: at / fps, hit: hit / fps };
  });
  return buildPossession({ hoops: true, fps, frames }, { chains, visible: () => true }, edits, shots);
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

test('who may be touching the ball in one picture is told with how strong the hint is', () => {
  const p = make(6, { A: { have: { 1: 0.8, 2: 0.3 } }, B: { have: { 2: 0.9, 3: 0.1 } } });
  const at = (i) => p.touching(i).map(([c, v]) => [c.label, v]);
  assert.deepEqual([at(0), at(1), at(3), at(99)], [[], [['A', 3.4]], [], []]);
  assert.deepEqual(at(2), [['A', 1.2], ['B', 3.4]]);
});

test('one weak mistake in the middle does not steal the ball', () => {
  assert.deepEqual(runs(make(12, { A: { have: { 0: 0.8, 3: 0.9, 6: 0.8 } }, B: { have: { 4: 0.5 } } })), [['A', 0, 9]]);
});

test('a quick touch seen clearly in one frame counts as two passes', () => {
  assert.deepEqual(passes(make(12, { A: { have: { 0: 0.9, 1: 0.9 } }, B: { have: { 4: 0.87 } }, C: { have: { 6: 0.9, 7: 0.9 } } })), ['A>B', 'B>C']);
});

test('someone without a number (waiting beside the court) does not hold the ball, unless told by hand', () => {
  const waiting = { unnumbered: true, have: { 4: 0.9, 5: 0.9 } }, A = { have: { 1: 0.8, 2: 0.9 } };
  assert.deepEqual(runs(make(12, { A, W: waiting })).map((r) => r[0]), ['A']);
  assert.deepEqual(runs(make(12, { A, W: { ...waiting, edit: { 4: true } } })).map((r) => r[0]), ['A', null]);
});

test('after more than 2.5 seconds without a hint it is unknown, and no pass is counted', () => {
  const p = make(30, { A: { have: { 0: 0.9 } }, B: { have: { 8: 0.9 } } });
  assert.deepEqual(runs(p), [['A', 0, 3], ['B', 8, 11]]);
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

// ---------- 弱い手がかり ----------
test('a weak hint is enough when nothing speaks against it, but one near the noise is not', () => {
  assert.deepEqual(runs(make(9, { A: { have: { 2: 0.25 } }, B: {} })), [['A', 2, 5]]);
  assert.deepEqual(runs(make(9, { A: { have: { 2: 0.17 } }, B: {} })), []);
});

test('a faint ball counts at the chest, not at the feet', () => {
  assert.deepEqual(runs(make(9, { A: {}, B: {} }, { 2: [[120, 30, 0.25]] })), [['B', 2, 5]]);
  assert.deepEqual(runs(make(9, { A: {}, B: {} }, { 2: [[120, 90, 0.25]] })), []);
  assert.deepEqual(runs(make(9, { A: {}, B: {} }, { 2: [[120, 90, 0.7]] })), [['B', 2, 5]]);
});

test('a ball clearly seen away from everyone ends the hold, and the pass still counts', () => {
  const p = make(12, { A: { have: { 0: 0.9, 1: 0.9 } }, B: { have: { 7: 0.9 } } }, { 4: [[70, -60, 0.8]], 5: [[80, -60, 0.8]] });
  assert.deepEqual(runs(p), [['A', 0, 4], ['B', 7, 10]]);
  assert.deepEqual(passes(p), ['A>B']);
});

test('a ball that is always seen at the same spot is something else', () => {
  const still = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [i * 2, [[120 + (i % 3), 50, 0.9]]]));
  assert.deepEqual(runs(make(40, { A: {}, B: {} }, still)), []);
});

test('when two people look the same, the ball stays with the team that had it', () => {
  const p = make(12, { A: { have: { 0: 0.9, 1: 0.9 } }, C: { team: 'b', have: { 5: 0.9 } }, B: { have: { 5: 0.9 } } });
  assert.deepEqual(runs(p).map((r) => r[0]), ['A', 'B']);
});

test('looking more often does not make a short mistake stronger', () => {
  const script = { A: { have: { 0: 0.9, 1: 0.9, 8: 0.9, 9: 0.9 } }, B: { have: { 4: 0.9, 5: 0.9 } } };
  assert.deepEqual(make(12, script).runs.map((r) => r.chain.label), ['A', 'B', 'A']);
  assert.deepEqual(make(12, script, {}, null, 6).runs.map((r) => r.chain.label), ['A']);
});

test('a manual fix beats the AI, both on and off', () => {
  const ai = { A: { have: { 0: 0.9, 3: 0.9, 4: 0.9 } }, B: {} };
  assert.deepEqual(runs(make(9, { ...ai, B: { edit: { 3: true } } })).map((r) => r[0]), ['A', 'B']);
  assert.deepEqual(runs(make(9, { A: { have: { 3: 0.9 }, edit: { 3: false } }, B: {} })), []);
});

test('the hold stops when the player is lost from view for good', () => {
  assert.deepEqual(runs(make(18, { A: { have: { 0: 0.9 }, to: 1 }, B: { have: { 7: 0.9 } } })), [['A', 0, 4], ['B', 7, 10]]);
});

test('a hold tells when the player was last seen with the ball, and whether one look was all there was', () => {
  const [a, b] = make(16, { A: { have: { 0: 0.9 } }, B: { have: { 6: 0.9, 7: 0.9 } } }).runs;
  assert.deepEqual([a.last, a.t1, a.firm], [0, 2, false]); // 持っているとみなす時間は、次の人が持つまで続く
  assert.deepEqual([b.last, b.firm], [7 / FPS, true]);
  // 細かく見ても、つづけて見えた2コマだけでは足りない（0.3秒より短い）
  assert.equal(make(16, { A: { have: { 0: 0.9, 1: 0.9 } } }, {}, null, 6).runs[0].firm, false);
  // 手で決めたものは確か
  assert.equal(make(9, { A: { edit: { 3: true } } }).runs[0].firm, true);
});

test('holderAt tells who has the ball at a time', () => {
  const p = make(16, { A: { have: { 1: 0.8 } }, B: { have: { 8: 0.9 } } });
  assert.equal(p.holderAt(0), null);
  assert.equal(p.holderAt(5 / FPS).label, 'A');
  assert.equal(p.holderAt(8 / FPS).label, 'B');
});

test('ballStats clips to the scene and counts time and passes per player', () => {
  const p = make(16, { A: { have: { 0: 0.8 } }, B: { have: { 6: 0.9 } } });
  const s = ballStats(p, 1, 3);
  assert.deepEqual(s.parts.map((r) => [r.chain?.label ?? null, r.t0, r.t1]), [['A', 1, 2], ['B', 2, 3]]);
  assert.equal(s.hold.get('aA'), 1);
  assert.equal(s.hold.get('aB'), 1);
  assert.equal(s.passes.get('aA'), 1);
  assert.equal(s.passes.get('aB'), undefined);
  assert.equal(ballStats(p, 2.5, 3).passList.length, 0);
});

test('ballStats adds up a player who was lost and found again', () => {
  const a = { team: 'a', label: 7 }, again = { team: 'a', label: 7 }, b = { team: 'a', label: 8 }, run = (chain, t0, t1, shot = false) => ({ chain, t0, t1, shot });
  const p = { runs: [run(a, 0, 1), run(again, 1, 3), run(b, 3, 4), run(a, 4, 5, true), run(again, 5, 6)], passes: [{ from: a, to: b, t: 3 }, { from: again, to: b, t: 5 }] };
  const s = ballStats(p, 0, 6);
  assert.deepEqual([...s.hold], [['a7', 5], ['a8', 1]]);
  assert.deepEqual([...s.passes], [['a7', 2]]);
  assert.deepEqual(s.parts.map((r) => [r.chain.label, r.t0, r.t1, r.shot]), [[7, 0, 3, false], [8, 3, 4, false], [7, 4, 5, true], [7, 5, 6, false]]); // 帯も1つに。シュートのあとは分ける
});

test('ballStats fills the time nobody is known to hold the ball with empty parts', () => {
  const s = ballStats(make(16, { A: { have: { 3: 0.8 } } }), 0, 3);
  assert.deepEqual(s.parts.map((r) => [r.chain?.label ?? null, r.t0, r.t1]), [[null, 0, 1], ['A', 1, 2], [null, 2, 3]]);
  assert.equal(ballStats(null, 0, 3), null);
});

// ---------- シュートの一覧があるとき ----------
test('with a list of shots, the posture alone is no shot', () => {
  const script = { A: { have: { 0: 0.9, 1: 0.9 }, shot: { 3: 0.6 } }, B: { have: { 9: 0.9 } } };
  const p = make(18, script, {}, []);
  assert.deepEqual(runs(p), [['A', 0, 9], ['B', 9, 12]]);
  assert.deepEqual(passes(p), ['A>B']);
});

test('a listed shot ends the hold at the release, and what follows is no pass', () => {
  const p = make(18, { A: { have: { 0: 0.9, 1: 0.9 } }, B: { have: { 9: 0.9 } } }, {}, [{ who: 'A', at: 3.2, hit: 6 }]);
  assert.deepEqual(runs(p), [['A', 0, 3, 'shot'], ['B', 9, 12]]);
  assert.ok(Math.abs(p.runs[0].t1 - 3.2 / FPS) < 1e-6);
  assert.deepEqual(passes(p), []);
});

test('a catch and shoot is a pass and a shot, even if the AI never saw the shooter with the ball', () => {
  const p = make(18, { A: { have: { 0: 0.9, 1: 0.9 } }, B: {} }, {}, [{ who: 'B', at: 4, hit: 7 }]);
  assert.deepEqual(runs(p), [['A', 0, 4], ['B', 4, 5, 'shot']]);
  assert.deepEqual(passes(p), ['A>B']);
});

test('nobody holds the ball while it is in the air', () => {
  const p = make(18, { A: { have: { 0: 0.9 } }, B: { have: { 4: 0.6, 5: 0.6 } }, C: { team: 'b', have: { 8: 0.9 } } }, {}, [{ who: 'A', at: 3, hit: 6 }]);
  assert.deepEqual(runs(p), [['A', 0, 3, 'shot'], ['C', 8, 11]]);
  assert.equal(p.holderAt(5 / FPS), null);
});

test('the own rebound starts a new hold', () => {
  const p = make(18, { A: { have: { 0: 0.9, 8: 0.9 } }, B: {} }, {}, [{ who: 'A', at: 3, hit: 6 }]);
  assert.deepEqual(runs(p), [['A', 0, 3, 'shot'], ['A', 8, 11]]);
});

test('a manual fix wins at its own time, and the shot next to it stays', () => {
  const p = make(18, { A: { have: { 0: 0.9 } }, B: { edit: { 5: true } } }, {}, [{ who: 'A', at: 3, hit: 6 }]);
  assert.deepEqual(runs(p), [['A', 0, 3, 'shot'], ['B', 5, 8]]);
});

test('a shot by nobody we know ends the hold, and what follows is no pass', () => {
  const p = make(18, { A: { have: { 0: 0.9, 1: 0.9 } }, B: { have: { 8: 0.9 } } }, {}, [{ at: 3, hit: 6 }]);
  assert.deepEqual(runs(p), [['A', 0, 3], ['B', 8, 11]]);
  assert.deepEqual(passes(p), []);
});

test('how likely each player was to have the ball: 0 for the likeliest, less for the others', () => {
  const chains = {}, p = make(12, { A: { have: { 2: 0.8, 3: 0.8 } }, B: {}, C: { team: 'b' } });
  for (const r of p.runs) chains[r.chain.label] = r.chain;
  assert.equal(p.likely(3, chains.A), 0);
  const all = make(12, { A: { have: { 2: 0.8, 3: 0.8 } }, B: { have: { 9: 0.8 } }, C: { team: 'b', have: { 11: 0.9 } } });
  const [A, B, C] = ['A', 'B', 'C'].map((l) => all.runs.find((r) => r.chain.label === l).chain);
  assert.ok(all.likely(5, A) > all.likely(5, B) && all.likely(5, B) > all.likely(5, C)); // 味方へのパスより、相手に取られるほうが起こりにくい
  assert.equal(all.likely(9, B), 0);
  assert.equal(all.likely(5, { team: 'ref' }), -Infinity); // 選手でない人
});

test('a shooter hidden when letting go still holds the ball until that moment, not where they were seen next', () => {
  const p = make(24, { A: { hidden: [6, 11] }, B: { have: { 2: 0.9, 3: 0.9 } } }, {}, [{ who: 'A', at: 10.5, hit: 14 }]);
  assert.deepEqual(runs(p), [['B', 2, 10], ['A', 10, 11, 'shot']]);
  assert.deepEqual(passes(p), ['B>A']);
});

test('a shot added after the last picture by someone unseen does not break anything', () => {
  const p = make(24, { A: { hidden: [20, 23] } }, {}, [{ who: 'A', at: 25, hit: 26 }]);
  assert.deepEqual(runs(p).map((r) => r[0]), ['A']);
});
