// シュートを見つける計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { findShots } from '../src/shotFinder.js';
import { emptyFrames } from '../src/range.js';
import { BACK, SIDE } from './camera.js';

const close = (a, b, d, note) => assert.ok(Math.abs(a - b) <= d, `${note || ''} ${a} ≠ ${b}`);
const HOOP = { x: 7.5, y: 1.575, z: 3.05 };

// from の人が t 秒に放し、fly 秒でリングに届くボール。放す前の hold 秒は、手の中に見えている
// 届いたあとは、ネットの中へ落ちるか（through）、横へはねる → (時刻) => [コートの x, y, 高さ, 自信]
function thrown(from, t, fly, { through = false, s = 0.6, hold = 0.7 } = {}) {
  return (now) => {
    const q = (now - t) / fly, late = now - t - fly;
    if (now < t - hold || late > 0.6) return null;
    if (q < 0) return [...from, 1.4, s];
    if (late > 0) return through ? [HOOP.x, HOOP.y, HOOP.z - 0.1 - 4.9 * late * late, s] : [HOOP.x + 2.5 * late, HOOP.y, HOOP.z + 0.2 - 4.9 * late * late, s];
    return [from[0] + (HOOP.x - from[0]) * q, from[1] + (HOOP.y - from[1]) * q, 2.3 + 0.75 * q + 4.9 * fly * fly * q * (1 - q), s];
  };
}

// 解析の結果と追跡の結果を作る
// people：名前 → { at: [x, y], team（ふつうは a）, label, shot・have: { コマ: 強さ }, gone: 隠れて見えないコマ }
// balls：thrown か、[x, y, 高さ, 自信]（ずっとそこに見えるもの）を返す関数の並び
// frame：コマ → 足すもの（net・rb など。rb は [x, y, 高さ, 自信] の並び）、shift：コマ → カメラが動いた分（px）
// rim：結果に入れるリングの場所（true はカメラに映った所、false は記録なし）
// skip：動画のこのコマから後だけを調べたことにする（答えの時刻と枠の番号は、調べ始めから数えたものに直す）
function play({ sec = 8, fps = 3, people, balls = [], frame = {}, shift = () => [0, 0], cam = BACK, rim = true, hidden = [], edits, skip = 0 }) {
  const n = Math.round(sec * fps) + 1;
  const inVideo = ([x, y, z, s], [dx, dy]) => { const p = cam.project(x, y, z); return [Math.round(p.x + dx), Math.round(p.y + dy), s]; };
  const frames = Array.from({ length: n }, (_, i) => {
    const move = shift(i), seen = balls.map((b) => b(i / fps)).filter(Boolean).map((b) => inVideo(b, move));
    const { rb, ...rest } = frame[i] || {};
    return {
      t: i / fps, dets: [], ...(seen.length ? { balls: seen } : {}), ...rest, ...(rb ? { rb: rb.map((b) => inVideo(b, move)) } : {}),
      ...(move[0] || move[1] ? { rim: [Math.round(cam.RIM.x + move[0]), Math.round(cam.RIM.y + move[1])] } : {}),
    };
  });
  const chains = Object.entries(people).map(([name, q], k) => {
    const pts = frames.flatMap((f, i) => {
      if (q.gone?.includes(i)) return [];
      const [dx, dy] = shift(i), [x0, y0, x1, y1] = cam.person(...q.at);
      f.dets.push({ b: [x0 + dx, y0 + dy, x1 + dx, y1 + dy].map(Math.round), s: 0.9, ...(q.shot?.[i] ? { j: q.shot[i] } : {}), ...(q.have?.[i] ? { h: q.have[i] } : {}) });
      return [{ key: `${i}:${f.dets.length - 1}`, fi: i, di: f.dets.length - 1, t: i / fps, x: q.at[0], y: q.at[1] }];
    });
    return { name, team: q.team ?? 'a', label: q.label === undefined ? k + 1 : q.label, pts, sx: pts.map((p) => p.x), sy: pts.map((p) => p.y), start: 0, end: pts.at(-1).t };
  });
  const result = { fps, hoops: true, frames, ...(rim !== false ? { rim: rim === true ? [Math.round(cam.RIM.x), Math.round(cam.RIM.y)] : rim } : {}) };
  const tracking = { chains, visible: (c) => !hidden.includes(c.name) };
  if (skip) {
    result.first = skip;
    result.frames = [...emptyFrames(skip, fps), ...frames.map((f) => ({ ...f, t: f.t + skip / fps }))];
    for (const c of chains) {
      for (const p of c.pts) { p.fi += skip; p.key = `${p.fi}:${p.di}`; p.t += skip / fps; }
      c.start += skip / fps; c.end += skip / fps;
    }
  }
  const byKey = new Map(chains.flatMap((c) => c.pts.map((p) => [p.key, c.name])));
  return findShots(result, tracking, cam.calibration, edits).map((s) => ({ ...s, who: byKey.get(s.by) }));
}

const FIVE = { A: { at: [4, 6] }, B: { at: [9.5, 5] }, C: { at: [11.5, 8] }, D: { at: [6.2, 3], team: 'b' }, E: { at: [1, 2], team: 'b' } };

test('the thrower is found among the others, with the moment of the release', () => {
  for (const [who, fly] of [['A', 1.1], ['B', 0.9], ['C', 1.3], ['D', 0.6], ['E', 1.2]]) {
    for (const t of [3, 3.1, 3.2]) {
      const list = play({ people: FIVE, balls: [thrown(FIVE[who].at, t, fly)] });
      assert.deepEqual(list.map((s) => [s.who, s.sure]), [[who, true]], `${who} ${t}`);
      close(list[0].t, t, 0.15, `${who} ${t} 放した時刻`);
      close(list[0].hit, t + fly, 0.3, `${who} ${t} 届いた時刻`);
    }
  }
});

test('the way the ball flew is enough to tell who threw it', () => {
  const people = { A: FIVE.A, B: FIVE.B, D: { ...FIVE.D, team: 'a' } }; // 相手がいないので、並び方からは何も分からない
  for (const [who, fly] of [['A', 1.1], ['B', 0.9], ['D', 0.6]]) {
    assert.deepEqual(play({ people, balls: [thrown(FIVE[who].at, 3.1, fly, { hold: 0 })] }).map((s) => [s.who, s.sure]), [[who, true]], who);
  }
});

test('a dunk and a three from the corner are found too', () => {
  const people = { ...FIVE, F: { at: [7.4, 2.4] }, G: { at: [14.4, 1.6] } };
  assert.deepEqual(play({ people, balls: [thrown([7.4, 2.4], 3.1, 0.4)] }).map((s) => s.who), ['F']);
  assert.deepEqual(play({ people, balls: [thrown([14.4, 1.6], 3.1, 1.3)] }).map((s) => s.who), ['G']);
});

test('every shot of a video is found once, in order', () => {
  const list = play({ sec: 20, people: FIVE, balls: [thrown([4, 6], 3.1, 1.1), thrown([11.5, 8], 9.2, 1.3), thrown([9.5, 5], 14.5, 0.9)] });
  assert.deepEqual(list.map((s) => s.who), ['A', 'C', 'B']);
  assert.equal(new Set(list.map((s) => s.id)).size, 3);
});

test('a throw that arrives at the very end of the video is found', () => {
  assert.deepEqual(play({ people: FIVE, balls: [thrown([4, 6], 6.9, 1.1)] }).map((s) => s.who), ['A']);
});

test('the same shots are found when the video was looked at 2 or 5 times a second', () => {
  for (const fps of [2, 5]) {
    const [s, more] = play({ fps, people: FIVE, balls: [thrown([4, 6], 3.1, 1.2)] });
    assert.equal(s.who, 'A', `${fps}`); assert.equal(more, undefined);
    close(s.t, 3.1, 0.2, `${fps}`);
  }
});

test('a ball seen only in the enlarged picture is used as well', () => {
  const ball = thrown([4, 6], 3.1, 1.1);
  const frame = Object.fromEntries([8, 9, 10, 11, 12, 13].map((i) => [i, { rb: [ball(i / 3)] }]));
  assert.deepEqual(play({ people: FIVE, frame }).map((s) => s.who), ['A']);
});

// A と B（相手）は重なって立っているので、ボールの飛び方では見分けられない
// どちらのチームの攻めにも見えない並び：同じ所に立つ A・B と、相手から離れている C・D
const PAIR = { A: { at: [4, 6], label: 1 }, B: { at: [4, 6], team: 'b', label: 1 }, C: { at: [11.5, 8], label: 2 }, D: { at: [14.5, 1.6], team: 'b', label: 2 } };
const fromPair = (t) => thrown([4, 6], t, 1.1, { hold: 0 });

test('two players standing together could both have thrown it; the shooting posture decides', () => {
  assert.equal(play({ people: PAIR, balls: [fromPair(3.1)] })[0].sure, false);
  for (const who of ['A', 'B']) {
    const [s] = play({ people: { ...PAIR, [who]: { ...PAIR[who], shot: { 9: 0.8 } } }, balls: [fromPair(3.1)] });
    assert.deepEqual([s.who, s.sure], [who, true]);
  }
});

test('a player who was hidden for a moment while throwing is found too', () => {
  const by = (gone) => play({ people: { ...FIVE, A: { ...FIVE.A, gone } }, balls: [thrown([4, 6], 3.1, 1.1, { hold: 0 })] }).map((s) => [s.who, s.sure, Math.abs(s.t - 3.1) < 0.2]);
  assert.deepEqual(by([9]), [['A', true, true]]);
  assert.deepEqual(by([9, 10]), [['A', true, true]]);
  assert.deepEqual(by([8, 9]), [['A', true, true]]);
  assert.deepEqual(by([5, 6, 7, 8, 9, 10]), [['A', true, true]]); // 2秒あまり、ほかの選手のうしろにいた
});

test('a player who was away for longer did not throw it', () => {
  const gone = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14];
  assert.deepEqual(play({ people: { A: { ...FIVE.A, gone } }, balls: [thrown([4, 6], 3.1, 1.1, { hold: 0 })] }), []);
});

test('two pieces of the same player do not make the shooter unsure', () => {
  const people = { A: { at: [4, 6], label: 4 }, E: { at: [1, 2], label: 4 }, C: { at: [11, 7], team: 'b' } };
  assert.equal(play({ people, balls: [thrown([4, 6], 3.1, 1.1, { hold: 0 })] })[0].sure, true);
});

test('only numbered players of the two teams can have shot', () => {
  const ball = [thrown([4, 6], 3.1, 1.1)];
  for (const who of [{ team: 'ref' }, { team: 'none' }, { label: null }]) assert.deepEqual(play({ people: { A: { at: [4, 6], ...who } }, balls: ball }), []);
  assert.deepEqual(play({ people: { A: { at: [4, 6] } }, hidden: ['A'], balls: ball }), []);
});

test('a ball that never comes near the ring is no shot', () => {
  const pass = (t) => (t > 3 && t < 4 ? [4 + (t - 3) * 6, 7, 1.8, 0.8] : null);
  assert.deepEqual(play({ people: FIVE, balls: [pass] }), []);
});

test('a ball in the hands of someone standing behind the ring is no shot', () => {
  // 横から見ると、(12.4, -0.3) の人が胸の高さで持つボールは、リングのすぐ下に重なって見える
  const held = (t) => (t > 3 && t < 5 ? [12.4, -0.3, 1.5, 0.7] : null);
  assert.deepEqual(play({ cam: SIDE, people: { ...FIVE, F: { at: [12.4, -0.3] } }, balls: [held] }), []);
  assert.equal(play({ cam: SIDE, people: FIVE, balls: [held] }).length, 1); // 人がいなければ、リングに来たボール
});

test('something that always looks like a ball beside the ring is no shot', () => {
  const lamp = (t) => (Math.round(t * 3) % 2 ? [8.2, 1.6, 3.3, 0.45] : null);
  assert.deepEqual(play({ sec: 20, people: FIVE, balls: [lamp] }), []);
  // 本物のボールがその前を通ったときは、見つかる
  assert.deepEqual(play({ sec: 20, people: FIVE, balls: [lamp, thrown([11.5, 8], 9.1, 1.3)] }).map((s) => s.who), ['C']);
});

test('the net, now and then taken for a ball, is no shot', () => {
  const net = (s) => (t) => (Math.round(t * 3) % 8 === 5 ? [7.5, 1.575, 2.8, s] : null);
  assert.deepEqual(play({ people: FIVE, balls: [net(0.31)] }), []);
  assert.equal(play({ people: FIVE, balls: [net(0.5)] }).length, 3); // はっきり見えたら、ボール
});

test('made or missed: by the net, by the net together with the ball in it, or unknown', () => {
  const at = (frame, ball = {}) => play({ people: FIVE, frame, balls: [thrown([4, 6], 3.1, 1.1, ball)] })[0].made; // 届くのは4.2秒（12.6枚目）
  assert.equal(at({}), false);
  assert.equal(at({ 14: { net: 0.3 } }), true);
  assert.equal(at({ 14: { net: 0.04 } }), false);
  assert.equal(at({ 14: { net: 0.06 } }), null);
  assert.equal(at({ 14: { net: 0.06, rb: [[7.5, 1.575, 2.7, 0.4]] } }), true);
  assert.equal(at({ 14: { rb: [[7.5, 1.575, 2.7, 0.3]] } }), false); // はっきり見えないものは数えない
  assert.equal(at({ 5: { net: 0.4 }, 22: { net: 0.4 } }), false); // 前後のほかの時間の揺れは関係ない
});

test('a net that could not be seen after the ball arrived leaves it unknown', () => {
  const at = (frame) => play({ people: FIVE, frame, balls: [thrown([4, 6], 3.1, 1.1)] })[0].made; // 届くのは4.2秒（12.6枚目）
  const unseen = (...list) => Object.fromEntries(list.map((i) => [i, { net: -1 }]));
  assert.equal(at(unseen(13, 14)), null);
  assert.equal(at(unseen(13, 14, 15, 16)), null);
  assert.equal(at(unseen(12, 13)), false); // 届いたすぐあとだけなら、そのあとの、動いていないネットは見えている
  assert.equal(at({ ...unseen(13, 14), 15: { net: 0.3 } }), true);
});

// ネットの手前や奥を通り過ぎただけのボールも、動画ではネットの所に見える
test('a ball seen at a net that does not move is left unknown', () => {
  const [s] = play({ people: FIVE, balls: [thrown([4, 6], 3.1, 1.1, { through: true })] });
  assert.deepEqual([s.who, s.made], ['A', null]);
});

test('a camera that moves does not change the result', () => {
  const [s, more] = play({ people: FIVE, frame: { 14: { net: 0.06 } }, balls: [thrown([4, 6], 3.1, 1.1, { through: true })], shift: (i) => (i > 10 ? [25, -12] : [0, 0]) });
  assert.deepEqual([s.who, s.made, more], ['A', true, undefined]);
});

test('without a ring there are no shots', () => {
  const balls = [thrown([4, 6], 3.1, 1.1)];
  assert.deepEqual(play({ people: FIVE, balls, rim: null }), []);
  assert.deepEqual(play({ people: FIVE, balls, rim: false }), []); // 前の版の結果
  assert.deepEqual(play({ people: FIVE, balls, rim: [700, 700] }), []); // 床より下（位置合わせが合っていない）
});

// ---------- 続けざまのシュート・見えないうちに届いたシュート ----------
test('a ball that came down and went up again is a second shot', () => {
  const people = { ...FIVE, F: { at: [8.6, 2.6] } };
  const list = play({ people, balls: [thrown([4, 6], 3, 1.1), thrown([8.6, 2.6], 5.05, 0.5, { hold: 0.4 })] });
  assert.deepEqual(list.map((s) => s.who), ['A', 'F']);
  close(list[1].t, 5.05, 0.25); close(list[1].hit, 5.55, 0.25);
});

test('a ball seen beside the ring in the hands of a player under it has not arrived yet', () => {
  // 守る人（D・E・G）のうしろへ、F が1人だけ抜け出した
  const people = { A: { at: [4, 6] }, B: { at: [11.5, 6] }, D: { at: [6.2, 3], team: 'b' }, E: { at: [10.3, 4.4], team: 'b' }, G: { at: [5, 4.6], team: 'b' }, F: { at: [7.9, 2] } };
  const up = (t) => (t > 2.9 && t < 3.05 ? [7.9, 2, 2.75, 0.6] : null); // 打つ直前、リングの横まで持ち上げた
  const [s, more] = play({ people, balls: [up, thrown([7.9, 2], 3.05, 0.35, { hold: 0 })] });
  assert.deepEqual([s.who, more], ['F', undefined]);
  close(s.t, 3.05, 0.15); close(s.hit, 3.4, 0.2);
});

test('a ball seen above the ring and next below it went past the ring', () => {
  const ball = thrown([1, 2], 3.1, 1.2, { through: true }); // 4.3秒に届く
  const [s, more] = play({ people: FIVE, balls: [(t) => (Math.abs(t - 4.3) < 0.2 ? null : ball(t))] });
  assert.deepEqual([s?.who, more], ['E', undefined]);
  close(s.t, 3.1, 0.2); close(s.hit, 4.3, 0.35);
});

test('a ball that passes high above the floor, away from the ring, is no shot', () => {
  const lob = (t) => (t > 3 && t < 4.2 ? [1 + 3 * (t - 3), 6, 2.5 + 7 * (t - 3) - 4.9 * (t - 3) ** 2, 0.8] : null);
  assert.deepEqual(play({ people: FIVE, balls: [lob] }), []);
});

test('a net that swings after the ball went up is a shot, one that somebody touches is not', () => {
  const up = (ball) => (t) => (t < 3.9 ? ball(t) : null); // リングに着く前に見失った
  const frame = { 13: { net: 0.2 }, 14: { net: 0.3 } };
  const [s, more] = play({ people: FIVE, frame, balls: [up(thrown([4, 6], 3.1, 1.1))] });
  assert.deepEqual([s?.who, s?.made, more], ['A', true, undefined]);
  assert.deepEqual(play({ people: FIVE, frame }), []);
  assert.deepEqual(play({ people: FIVE, frame, balls: [(t) => (t > 3 && t < 5 ? [9.5, 5, 1.2, 0.7] : null)] }), []); // ドリブルの最中
});

test('a net that swings right above a falling ball is a shot, even when the ball was not seen on its way', () => {
  const ball = thrown([9.5, 5], 3.05, 0.9, { through: true }); // 3.95秒に届く
  const [s, more] = play({ people: FIVE, frame: { 12: { net: 0.2 } }, balls: [(t) => (t > 3 && t < 4.2 ? null : ball(t))] });
  assert.deepEqual([s?.who, s?.made, more], ['B', true, undefined]);
  close(s.hit, 3.95, 0.35);
});

test('a ball that goes high, hits the ring and jumps up again is one shot', () => {
  const people = { ...FIVE, F: { at: [7.2, 6.5] } };
  const up = thrown([7.2, 6.5], 3, 1.4, { hold: 0 }); // 4.4秒に届くが、3.7秒までしか見えない
  const jump = (t) => (t > 4.6 && t < 5.5 ? [7.5 - 2.2 * (t - 4.4), 1.575, 3.05 + 4.6 * (t - 4.4) - 4.9 * (t - 4.4) ** 2, 0.7] : null);
  assert.deepEqual(play({ people, balls: [(t) => (t < 3.8 ? up(t) : null), jump] }).map((s) => s.who), ['F']);
});

// ---------- いつも見えるもの ----------
test('something that always looks like a ball hides only what is right on it', () => {
  const lamp = (t) => (Math.round(t * 3) % 2 ? [7.9, 1.6, 3.3, 0.45] : null);
  const only = (t) => (Math.abs(t - 4.33) < 0.1 ? [7.7, 1.6, 3.25, 0.5] : t < 3.9 ? thrown([4, 6], 3.1, 1.1)(t) : null); // 0.2mとなりを通った
  assert.deepEqual(play({ sec: 20, people: FIVE, balls: [lamp, only] }).map((s) => s.who), ['A']);
});

test('something that looks like a ball only now and then, but always on the same spot, is no shot either', () => {
  const bolt = (every) => (now) => (Math.round(now * 3) % every === 0 ? [HOOP.x - 0.1, HOOP.y, HOOP.z + 0.3, 0.35] : null);
  assert.deepEqual(play({ sec: 40, people: FIVE, balls: [bolt(11)] }), []); // 11コマに1回（9%）
});
test('when only a part of the video was looked at, the part before it does not count', () => {
  const people = { A: FIVE.A, D: FIVE.D };
  assert.deepEqual(play({ sec: 30, people, skip: 900, balls: [(t) => (Math.round(t * 3) % 6 === 0 ? [7.5, 1.6, 3.2, 0.5] : null)] }), []); // 時々、同じ所がボールに見える
  const [s] = play({ people, skip: 900, balls: [thrown(FIVE.A.at, 3.1, 1.1)] });
  assert.equal(s.who, 'A');
  close(s.t, 303.1, 0.15);
});

test('something that always looks like a ball is no shot when it now and then looks clearer', () => {
  const lamp = (t) => (Math.round(t * 3) % 2 ? [8.2, 1.6, 3.3, Math.round(t * 3) % 15 === 7 ? 0.55 : 0.32] : null);
  assert.deepEqual(play({ sec: 20, people: FIVE, balls: [lamp] }), []);
});

// ---------- 入ったか ----------
test('where the net is known to move clearly, a ball in front of a still net is a miss', () => {
  const times = [3.1, 9.1, 15.1, 21.1], balls = times.map((t) => thrown([4, 6], t, 1.1, { through: true })); // 届くのは4.2秒（12.6枚目）と、その6秒ごと
  const made = (n) => play({ sec: 26, people: FIVE, balls, frame: Object.fromEntries(times.slice(0, n).map((_, k) => [14 + 18 * k, { net: 0.3 }])) }).map((s) => s.made);
  assert.deepEqual(made(3), [true, true, true, false]);
  assert.deepEqual(made(2), [true, true, null, null]); // 揺れの分かった数が少ないうちは、決めない
});

// ---------- ボールの持ち主と、試合の流れ ----------
// first（A・B と離れた所の人）が times に打ったあと、A と B の所から t 秒に打たれたシュート。made：first のシュートが入ったか → [打った人, 自信]
function afterwards(first, times, t, made) {
  const frame = made ? Object.fromEntries(times.map((s) => [Math.round((s + 1.6) * 3), { net: 0.3 }])) : {};
  const list = play({ sec: t + 5, people: PAIR, frame, balls: [...times.map((s) => thrown(PAIR[first].at, s, 1.3)), fromPair(t)] });
  assert.deepEqual(list.slice(0, -1).map((s) => [s.who, s.made]), times.map(() => [first, made]));
  return [list.at(-1).who, list.at(-1).sure];
}

test('after a basket the other team attacks', () => {
  assert.deepEqual(afterwards('C', [3.1], 11.1, true), ['B', true]);
  assert.deepEqual(afterwards('D', [3.1], 11.1, true), ['A', true]);
});

test('a shot right after a miss is by the same team', () => {
  assert.deepEqual(afterwards('C', [3.1], 6.4, false), ['A', true]);
  assert.deepEqual(afterwards('D', [3.1], 6.4, false), ['B', true]);
});

test('in a drill where the scoring team keeps the ball, the same team attacks again', () => {
  assert.deepEqual(afterwards('C', [3.1, 9.1, 15.1], 21.1, true), ['A', true]);
  assert.deepEqual(afterwards('D', [3.1, 9.1, 15.1], 21.1, true), ['B', true]);
  // 同じチームが2本続けて入れただけでは、まだ練習とはみない（間に、相手がボールを失ったのかもしれない）
  assert.equal(afterwards('C', [3.1, 9.1], 15.1, true)[0], 'B');
  assert.equal(afterwards('D', [3.1, 9.1], 15.1, true)[0], 'A');
});

test('the flow of the game does not overrule a ball that clearly came from one player', () => {
  const order = [...'CDCDDD'], times = order.map((_, i) => 3.1 + 6 * i); // D のチームが3本続けた（相手は、シュートの前にボールを失った）
  const list = play({ sec: 40, people: PAIR, frame: Object.fromEntries(times.map((t) => [Math.round((t + 1.6) * 3), { net: 0.3 }])), balls: order.map((who, i) => thrown(PAIR[who].at, times[i], 1.3)) });
  assert.deepEqual(list.map((s) => s.who), order);
});

test('the team that had the ball before is the one that shot', () => {
  const have = { 3: 0.8, 4: 0.8, 5: 0.8 };
  for (const [had, who] of [['C', 'A'], ['D', 'B']]) {
    const [s] = play({ people: { ...PAIR, [had]: { ...PAIR[had], have } }, balls: [fromPair(3.1)] });
    assert.deepEqual([s.who, s.sure], [who, true]);
  }
});

test('of two teammates, the one last seen with the ball is the one that shot', () => {
  const mates = { A: PAIR.A, B: { at: [4, 6], label: 3 }, D: PAIR.D }, balls = [fromPair(3.1)];
  const by = (o) => play({ balls, ...o }).map((s) => [s.who, s.sure]);
  assert.equal(play({ people: mates, balls })[0].sure, false);
  for (const who of ['A', 'B']) assert.deepEqual(by({ people: { ...mates, [who]: { ...mates[who], have: { 4: 0.8, 5: 0.8, 6: 0.8 } } } }), [[who, true]]);
  // 「ボールを持っていた」と手で直したときも同じ
  for (const [who, k] of [['A', 0], ['B', 1]]) assert.deepEqual(by({ people: mates, edits: { [`6:${k}`]: { ball: true } } }), [[who, true]]);
});

test('of two opponents standing together, the one of the attacking side is the one that shot', () => {
  // ほかの2組は、守る人がリングとの間にいる。打ったのは、同じ所に立っている A か B
  const out = [[11, 5.5], [7.5, 9]], inn = [[9.9, 4.2], [7.5, 7]];
  for (const [far, near, who] of [['a', 'b', 'A'], ['b', 'a', 'B']]) {
    const people = { A: PAIR.A, B: PAIR.B };
    out.forEach((at, i) => { people[`O${i}`] = { at, team: far, label: 5 + i }; });
    inn.forEach((at, i) => { people[`I${i}`] = { at, team: near, label: 7 + i }; });
    const [s, more] = play({ people, balls: [fromPair(3.1)] });
    assert.deepEqual([s.who, s.sure, more], [who, true, undefined]);
  }
});

test('when hardly anything speaks for the best one, the shooter stays unsure', () => {
  const near = (from, s) => (t) => (Math.abs(t - 4) < 0.05 ? [7.5, 1.575, 3.4, s] : null); // リングの所に、1度だけ見えたボール
  const [weak] = play({ people: { A: FIVE.A }, balls: [near(null, 0.5)] });
  assert.deepEqual([weak.who, weak.sure], ['A', false]);
});
