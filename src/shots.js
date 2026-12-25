// シュート：解析の結果と追跡の結果から、だれが・いつ打って・入ったかを見つける（画面には触らない部分）
//
// AIは「打つ姿」をほとんど見落とすが、空中のボールはよく見える。そこで、ボールがリングのそばに来た時から時間をさかのぼり、
// 「この人がこの時に放したら、ボールはこう飛ぶはず」という道すじが、見えたボールにいちばん合う人を探す。
import { RIM, courtCamera } from './rimWatch.js';

// ================= 見つける =================
const RIM_W = 0.45; // リングの幅（m）
const SAME_BALL = 0.25; // m。これより近い2つは同じボール
const ALWAYS_THERE = 0.15, ALWAYS_MIN = 8; // 動画のこの割合（と枚数）より多く同じ所に見えるものは、ボールではない（建物の見間違いなど）
const CLEARER = 1.5; // そこで、いつもよりこの倍はっきり見えたら、本物のボールが通ったとみる
const NEAR = { x: 3, up: 4, down: 1.4, s: 0.25 }; // リングのそば（リングの幅の何倍か）と、そこで数えるボールの自信
const ARRIVED = { x: 1.6, up: 1.6, down: 0.9 }; // ここまで来たら、リングに届いた時とみる
const HOLDER_FAR = 3; // m。リングからこれより遠い人が持っているボールは、リングのそばに見えても数えない
const ONE_VISIT = 1.1; // 秒。この間に続けて見えたボールは、1本のシュート
const LOOK_BACK = 2.4; // 秒。リングに来る前の、この時間の中で放した人を探す
const MAX_DIST = 11; // m
const HAND_Z = 2.3; // m。放す高さ
const GRAVITY = 9.8;
const ON_PATH = 0.6; // m。道すじからこれより離れたボールは、合わないとみる
const TEAM_SEC = 4; // 秒。直前にどちらのチームが持っていたかを見る長さ
const HINT = { shot: 1, have: 0.3, hand: 0.5, team: 0.3 }; // 手がかりの重み：打つ姿勢・持つ姿・手元のボール・直前に持っていたチーム
const SURE = 0.15; // 2番目の人との差がこれより小さければ、打った人に自信がない
const NET_MADE = 0.08, NET_MISS = 0.05; // ネットの揺れ：これ以上なら入った、これより小さければ外れ（間は分からない）
const BALL_IN_NET = 0.35; // ネットの所のボールは、この自信以上のものだけを数える（AIがネットをボールと見間違えることがあるため）

const inNet = (x, y) => Math.abs(x) <= 0.32 && y >= 0.05 && y <= 0.62; // リングからの m（y は下へ）
// dメートルのシュートが飛ぶ時間（秒）の範囲
const shortest = (d) => 0.25 + 0.11 * d, longest = (d) => 0.8 + 0.1 * d;

// → 時刻順の [{ id, t: 放した時刻, hit: リングに届いた時刻, by: 打った人の枠 "枚目:何人目", made: true / false / null（分からない）, sure }]
export function findShots(result, tracking, calibration) {
  const cam = result?.rim ? courtCamera(calibration, { x: result.rim[0], y: result.rim[1] }) : null;
  if (!cam) return [];
  const view = {
    ...result, cam, rim: { x: result.rim[0], y: result.rim[1] },
    moved: result.frames.map((f) => (f.rim ? [f.rim[0] - result.rim[0], f.rim[1] - result.rim[1]] : [0, 0])), // カメラが動いた分（px）
  };
  view.balls = seenBalls(view);
  view.players = seenPlayers(view, tracking);
  view.held = heldByTeam(view);

  const out = [];
  let from = 0; // 前のシュートより後だけを探す
  for (const visit of rimVisits(view)) {
    const best = bestShooter(view, visit, from);
    from = visit.last + 1;
    if (best) out.push({ id: `s${visit.first}`, t: best.t, hit: best.hit, by: best.key, made: wentIn(view, best.hit), sure: best.gap >= SURE });
  }
  return out;
}

// コマごとの、見えたボール { x, y, s }。全体の絵と拡大した絵で見つけたものを合わせ、カメラが動いた分を戻して、
// いつも同じ所に見えるものを除く
function seenBalls({ frames, moved, cam }) {
  const near = SAME_BALL * cam.m;
  const list = frames.map((f, i) => {
    const out = (f.balls || []).map(([x, y, s]) => ({ i, x, y, s }));
    for (const [x, y, s] of f.rb || []) {
      const same = out.find((b) => Math.hypot(b.x - x, b.y - y) < near);
      if (same) same.s = Math.max(same.s, s);
      else out.push({ i, x, y, s });
    }
    for (const b of out) { b.x -= moved[i][0]; b.y -= moved[i][1]; }
    return out;
  });
  // 近くのボールをすぐ取り出せるように、動画の上のます目に分けておく
  const cells = new Map(), cell = (v) => Math.floor(v / near);
  for (const b of list.flat()) {
    const key = `${cell(b.x)},${cell(b.y)}`;
    if (!cells.has(key)) cells.set(key, []);
    cells.get(key).push(b);
  }
  const enough = Math.max(ALWAYS_MIN, frames.length * ALWAYS_THERE);
  // その場所にいつも見えているものの、はっきり度（いつも見えているものがなければ 0）
  const usualAt = (x, y) => {
    const there = new Map(); // コマ → そこに見えた、いちばんはっきりしたもの
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const q of cells.get(`${cell(x) + dx},${cell(y) + dy}`) || []) {
        if (Math.hypot(q.x - x, q.y - y) < near) there.set(q.i, Math.max(there.get(q.i) || 0, q.s));
      }
    }
    if (there.size < enough) return 0;
    return [...there.values()].sort((p, q) => p - q)[Math.floor(there.size * 0.8)];
  };
  const known = new Map(); // 同じ場所を何度も調べないように、覚えておく
  return list.map((balls) => balls.filter((b) => {
    const key = `${b.x},${b.y}`;
    if (!known.has(key)) known.set(key, usualAt(b.x, b.y));
    return b.s > CLEARER * known.get(key);
  }));
}

// コマごとの、番号の付いた両チームの選手 { key, chain, x, y: コート上の場所, box, shot, have, hand: 手元のボール }
function seenPlayers({ frames, moved, balls }, tracking) {
  const out = frames.map(() => []);
  for (const chain of tracking.chains) {
    if ((chain.team !== 'a' && chain.team !== 'b') || chain.label == null || !tracking.visible(chain)) continue;
    chain.pts.forEach(({ key }, i) => {
      const [fi, di] = key.split(':').map(Number);
      const d = frames[fi].dets[di], [mx, my] = moved[fi];
      const box = [d.b[0] - mx, d.b[1] - my, d.b[2] - mx, d.b[3] - my];
      const w = box[2] - box[0], h = box[3] - box[1];
      const inHand = balls[fi].filter((b) => {
        const across = Math.abs(b.x - (box[0] + box[2]) / 2) / w, down = (b.y - box[1]) / h;
        return across < 0.75 && down > -0.35 && down < 1;
      });
      out[fi].push({ key, chain, x: chain.sx[i], y: chain.sy[i], box, shot: d.j || 0, have: d.h || 0, hand: Math.max(0, ...inHand.map((b) => b.s)) });
    });
  }
  return out;
}

// コマごとの、直前の数秒にチームaがbよりどれだけ多く持っていたか（-1〜1）
function heldByTeam({ players, fps }) {
  const top = (list, team) => Math.max(0, ...list.filter((p) => p.chain.team === team).map((p) => Math.max(p.have, p.hand)));
  const lead = players.map((list) => top(list, 'a') - top(list, 'b'));
  const back = Math.round(TEAM_SEC * fps);
  return lead.map((_, i) => Math.max(-1, Math.min(1, lead.slice(Math.max(0, i - back), i + 1).reduce((a, b) => a + b, 0))));
}

const distToRim = (p) => Math.hypot(p.x - RIM.x, p.y - RIM.y);

// ボールがリングのそばに来ていた間 { first, last: 何枚目から何枚目まで, hit: リングに届いたコマ（分からなければ null） }
function rimVisits({ frames, balls, players, rim, cam }) {
  const w = RIM_W * cam.m, visits = [];
  frames.forEach((f, i) => {
    const holders = players[i].filter((p) => distToRim(p) > HOLDER_FAR);
    const inHands = ({ x, y }) => holders.some(({ box: [x0, y0, x1, y1] }) => {
      const dx = 0.2 * (x1 - x0), dy = 0.1 * (y1 - y0);
      return x > x0 - dx && x < x1 + dx && y > y0 - dy && y < y1;
    });
    const near = balls[i].map((b) => ({ ...b, u: (b.x - rim.x) / w, v: (b.y - rim.y) / w }))
      .filter((b) => Math.abs(b.u) <= NEAR.x && b.v >= -NEAR.up && b.v <= NEAR.down && b.s >= (inNet(b.u * RIM_W, b.v * RIM_W) ? BALL_IN_NET : NEAR.s) && !inHands(b))
      .sort((p, q) => q.s - p.s)[0];
    if (!near) return;
    const hit = Math.abs(near.u) <= ARRIVED.x && near.v >= -ARRIVED.up && near.v <= ARRIVED.down ? i : null;
    const v = visits.at(-1);
    if (v && f.t - frames[v.last].t <= ONE_VISIT) { v.last = i; v.hit ??= hit; }
    else visits.push({ first: i, last: i, hit });
  });
  return visits;
}

// visit のボールを打った人。from 枚目より前は見ない → { key, t: 放した時刻, hit: 届いた時刻, gap: 2番目の人との差 } か null
function bestShooter(view, visit, from) {
  const { frames, players, held } = view;
  const t0 = frames[visit.first].t;
  const arrive = visit.hit == null ? [t0 - 0.1, frames[visit.last].t + 0.7] : [frames[visit.hit].t - 0.45, frames[visit.hit].t + 0.1];
  let best = null;
  const top = new Map(); // 選手 → いちばん合う点
  for (let i = from; i <= visit.first; i++) {
    if (t0 - frames[i].t > LOOK_BACK) continue;
    for (const p of players[i]) {
      const fit = distToRim(p) <= MAX_DIST ? bestThrow(view, p, i, arrive) : null;
      if (!fit) continue;
      const at = (j) => players[j]?.find((q) => q.chain === p.chain); // 前後のコマの、同じ人
      const before = at(i - 1), after = at(i + 1);
      const hint = HINT.shot * Math.max(p.shot, after?.shot || 0) + HINT.have * Math.max(p.have, before?.have || 0)
        + HINT.hand * Math.max(p.hand, before?.hand || 0) + HINT.team * (p.chain.team === 'a' ? held[i] : -held[i]);
      const score = hint + fit.score, name = p.chain.team + p.chain.label;
      if (!(top.get(name) >= score)) top.set(name, score);
      if (!best || score > best.score) best = { ...fit, score, key: p.key, name };
    }
  }
  if (!best) return null;
  const others = [...top].filter(([name]) => name !== best.name).map(([, score]) => score);
  return { ...best, gap: best.score - (others.length ? Math.max(...others) : 0) };
}

// i 枚目にいた選手 p が、そのコマから次のコマまでの間に放したとして、見えたボールにいちばん合う放し方
// arrive：リングに届いた時刻の範囲 → { t: 放した時刻, hit: 届いた時刻, score } か null（どう投げても届かない）
function bestThrow({ frames, balls, fps, cam }, p, i, [a0, a1]) {
  const dist = distToRim(p);
  let best = null;
  for (let k = 0; k < 4; k++) {
    const t = frames[i].t + k / (4 * fps);
    for (let hit = a0; hit <= a1 + 0.01; hit += 0.08) {
      const fly = hit - t, off = Math.max(0, shortest(dist) - fly, fly - longest(dist));
      if (fly < 0.2 || off > 0.4) continue;
      let score = -off;
      for (let j = i + 1; j < frames.length && frames[j].t < hit; j++) {
        const q = (frames[j].t - t) / fly;
        const at = q > 0 && cam.at(p.x + (RIM.x - p.x) * q, p.y + (RIM.y - p.y) * q, HAND_Z + (RIM.z - HAND_Z) * q + (GRAVITY / 2) * fly * fly * q * (1 - q));
        if (at) score += onPath(balls[j], at);
      }
      if (!best || score > best.score) best = { t, hit, score };
    }
  }
  return best;
}

// 道すじの上の点 at に、ボールが見えているか。合うボールがあれば＋、はっきり見えたボールが別の所にあれば−
function onPath(balls, at) {
  let fit = 0, elsewhere = 0;
  for (const b of balls) {
    const r = Math.hypot(b.x - at.x, b.y - at.y) / at.m;
    if (r < ON_PATH) fit = Math.max(fit, b.s * (1 - r / ON_PATH));
    else if (b.s > 0.4) elsewhere = b.s;
  }
  return fit || (elsewhere ? -0.3 * elsewhere : -0.05);
}

// 入ったか：届いたころにネットが揺れたか、ネットの所にボールが見えたか
function wentIn({ frames, fps, balls, rim, cam }, hit) {
  const at = Math.round(hit * fps), third = Math.round(fps / 3);
  let sway = 0;
  for (let i = Math.max(0, at - third); i <= Math.min(frames.length - 1, at + 4 * third); i++) {
    if (balls[i].some((b) => b.s >= BALL_IN_NET && inNet((b.x - rim.x) / cam.m, (b.y - rim.y) / cam.m))) return true;
    sway = Math.max(sway, frames[i].net || 0);
  }
  return sway >= NET_MADE ? true : sway < NET_MISS ? false : null;
}
