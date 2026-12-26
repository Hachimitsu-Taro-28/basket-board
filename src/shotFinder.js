// シュートを見つける：解析の結果と追跡の結果から、だれが・いつ打って・入ったかを決める（画面には触らない部分）
//
// AIは「打つ姿」をほとんど見落とすが、空中のボールはよく見える。そこで、ボールがリングのそばに来た時から時間をさかのぼり、
// 「この人がこの時に放したら、ボールはこう飛ぶはず」という道すじが、見えたボールにいちばん合う人を探す。
// 飛び方だけでは決まらないことも多いので、ボールの持ち主と、どちらのチームの攻撃か（試合の流れと、選手の並び方）も合わせて見る。
import { attackSide } from './attack.js';
import { buildPossession } from './possession.js';
import { NET_HIDDEN, RIM, courtCamera } from './rimWatch.js';
import { distToRim, longest, shortest, zoneAt } from './shots.js';

const RIM_W = 0.45; // リングの幅（m）
const SAME_BALL = 0.25; // m。これより近い2つは同じボール
// 動画のこの割合（と枚数）より多く、同じ所（m）に見えるものは、ボールではない（ゴールの板の模様や、建物の見間違いなど）
const ALWAYS_THERE = 0.15, ALWAYS_MIN = 8, SAME_SPOT = 0.12;
const CLEARER = 2; // そこで、いつもよりこの倍はっきり見えたら、本物のボールが通ったとみる

// リングのそばのボール。場所は、リングの中心からの u（横）・v（下）で、リングの幅の何倍か
const NEAR = { x: 3, up: 4, down: 1.4, s: 0.25 }; // リングのそばと、そこで数えるボールの自信
const ARRIVED = { x: 1.6, up: 1.6, down: 0.9 }; // ここまで来たら、リングに届いた時とみる
const HOLDER_FAR = 3; // m。リングからこれより遠い人が持っているボールは、リングのそばに見えても数えない
const CLEAR = 0.4; // 自信がこれ以上なら、はっきり見えたボール
const FALLEN = { x: 4, down: 9 }; // はっきり見えたボールが、リングのそばより下の、この範囲にあれば、落ちてきたとみる
const ABOVE = 1, PASS_SEC = 0.7; // リングよりこれだけ高い所に見えて、この時間（秒）のうちに下に見えたら、間にリングの所を通ったとみる
const HIGH = 0.5, HIGH_SEC = 1.4, NET_SWUNG = 0.14; // リングよりこれだけ高い所に見えてからこの時間（秒）のうちに、ネットがこれだけ揺れたら、シュート
const DROPPED = { x: 1, from: 0.5, to: 5 }; // ネットがそれだけ揺れて、すぐ下のこの範囲にボールがはっきり見えたら、見えないうちに通り抜けたとみる
const ONE_VISIT = 1.1; // 秒。この間に続けて見えたボールは、1本のシュート
const HELD_UP = 0.4; // 秒。リングのすぐ下で打つ人は、届く前にもリングのそばでボールを持っている。その分、届いた時刻に幅を持たせる

const LOOK_BACK = 2.4; // 秒。リングに来る前の、この時間の中で放した人を探す
const HIDDEN_SEC = 2.4; // 見えなかったのがこの時間（秒）までなら、その間は、前後の場所の間にいたとみる（ゴール下では、ほかの選手の陰に入ることが多い）
const MAX_DIST = 11; // m
const HAND_Z = 2.3; // m。放す高さ
const GRAVITY = 9.8;
const ON_PATH = 0.6; // m。道すじからこれより離れたボールは、合わないとみる
// 手がかりの重み：打つ姿勢・持つ姿・手元のボール・直前まで持っていそうだったか（possession.js の likely）・試合の流れ（gameFlow）
const HINT = { shot: 1, have: 0.3, hand: 0.5, holder: 0.2, flow: 0.3 };
const LEAST = { holder: -1, flow: -2.5 }; // 持ち主と流れは、これより悪くはみない（ボールの飛び方がはっきり合う人を、くつがえさないように）
const SURE = { best: 0.4, lead: 0.18 }; // いちばん合う人の点と、2番目の人との差。どちらかがこれより小さければ、打った人に自信がない

const NET_MADE = 0.08, NET_MISS = 0.05; // ネットの揺れ：これ以上なら入った、これより小さければ外れ（間は分からない）
const BALL_IN_NET = 0.35; // ネットの所のボールは、この自信以上のものだけを数える（AIがネットをボールと見間違えることがあるため）
const CLEAR_NETS = 3; // この動画で、ネットがはっきり（NET_SWUNG 以上）揺れたシュートがこの数あれば、揺れないときは外れとみる

const inNet = (x, y) => Math.abs(x) <= 0.32 && y >= 0.05 && y <= 0.62; // リングからの m（y は下へ）
const arrivedAt = (u, v) => Math.abs(u) <= ARRIVED.x && v >= -ARRIVED.up && v <= ARRIVED.down;

// edits：手直し（だれがボールを持っていたか、を直したものだけを使う）
// → 時刻順の [{ id, t: 放した時刻, hit: リングに届いた時刻, by: 打った人の枠 "枚目:何人目", made: true / false / null（分からない）, sure }]
export function findShots(result, tracking, calibration, edits = {}) {
  const cam = result?.rim ? courtCamera(calibration, { x: result.rim[0], y: result.rim[1] }) : null;
  if (!cam) return [];
  const view = {
    ...result, cam, rim: { x: result.rim[0], y: result.rim[1] },
    moved: result.frames.map((f) => (f.rim ? [f.rim[0] - result.rim[0], f.rim[1] - result.rim[1]] : [0, 0])), // カメラが動いた分（px）
    possession: buildPossession(result, tracking, edits, []),
  };
  view.balls = seenBalls(view);
  view.players = seenPlayers(view, tracking);

  const found = [];
  let from = 0; // 前のシュートより後だけを探す
  for (const visit of rimVisits(view)) {
    const throwers = findThrowers(view, visit, from);
    from = visit.last + 1;
    if (throwers.length) found.push({ id: `s${visit.first}`, throwers, net: netAt(view, throwers[0].hit) });
  }
  const netWorks = found.filter((s) => s.net.sway >= NET_SWUNG).length >= CLEAR_NETS;
  for (const s of found) s.made = wentIn(s.net, netWorks);

  const side = attackSide(result, tracking);
  const flow = gameFlow(found, view.possession.runs, (t) => side[Math.min(side.length - 1, Math.round(t * result.fps))]);
  return found.map(({ id, throwers }, n) => {
    const [best, second] = throwers.map((p) => ({ ...p, score: p.score + HINT.flow * Math.max(LEAST.flow, flow[n][p.chain.team]) })).sort((p, q) => q.score - p.score);
    return { id, t: best.t, hit: best.hit, by: best.key, made: wentIn(netAt(view, best.hit), netWorks), sure: best.score >= SURE.best && best.score - (second?.score ?? 0) >= SURE.lead };
  });
}

// コマごとの、見えたボール { x, y, s }。全体の絵と拡大した絵で見つけたものを合わせ、カメラが動いた分を戻して、
// いつも同じ所に見えるものを除く
function seenBalls({ frames, moved, cam }) {
  const near = SAME_BALL * cam.m, spot = SAME_SPOT * cam.m;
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
  const cells = new Map(), cell = (v) => Math.floor(v / spot);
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
        if (Math.hypot(q.x - x, q.y - y) < spot) there.set(q.i, Math.max(there.get(q.i) || 0, q.s));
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

// コマごとの、番号の付いた両チームの選手 { key, chain, at: 何番目の枠か, x, y: コート上の場所, box, shot, have, hand: 手元のボール }
// 少しの間だけ見えなかった人も入れる（key と at は、近いほうの見えていた枠）
function seenPlayers({ frames, fps, moved, balls }, tracking) {
  const out = frames.map(() => []);
  const add = (chain, at, fi, { x, y, box, shot = 0, have = 0 }) => {
    const w = box[2] - box[0], h = box[3] - box[1];
    const inHand = balls[fi].filter((b) => {
      const across = Math.abs(b.x - (box[0] + box[2]) / 2) / w, down = (b.y - box[1]) / h;
      return across < 0.75 && down > -0.35 && down < 1;
    });
    out[fi].push({ key: chain.pts[at].key, chain, at, x, y, box, shot, have, hand: Math.max(0, ...inHand.map((b) => b.s)) });
  };
  for (const chain of tracking.chains) {
    if ((chain.team !== 'a' && chain.team !== 'b') || chain.label == null || !tracking.visible(chain)) continue;
    const seen = chain.pts.map(({ key }, at) => {
      const [fi, di] = key.split(':').map(Number);
      const d = frames[fi].dets[di], [mx, my] = moved[fi];
      return { fi, x: chain.sx[at], y: chain.sy[at], box: [d.b[0] - mx, d.b[1] - my, d.b[2] - mx, d.b[3] - my], shot: d.j, have: d.h };
    });
    seen.forEach((p, at) => {
      add(chain, at, p.fi, p);
      const q = seen[at + 1], n = q ? q.fi - p.fi : 0;
      if (n > HIDDEN_SEC * fps) return;
      for (let k = 1; k < n; k++) {
        const mix = (from, to) => from + ((to - from) * k) / n;
        add(chain, k * 2 <= n ? at : at + 1, p.fi + k, { x: mix(p.x, q.x), y: mix(p.y, q.y), box: p.box.map((v, j) => mix(v, q.box[j])) });
      }
    });
  }
  return out;
}

// ================= リングに来たボール =================
// ボールがリングのそばに来ていた間（1本のシュート） → [{ first, last: 何枚目から何枚目まで, arrive: リングに届いた時刻の範囲 }]
// リングのそばに見えたときのほか、見えないうちに通り過ぎたとき（passed）と、ネットが揺れて、ボールが少し前に高く上がっていたか、
// すぐ下に見えたとき（swung）も数える
// ボールが下まで落ちたら、そこで1本は終わり（次に上がってきたボールは、続けて打った別のシュート）
function rimVisits({ frames, fps, balls, players, rim, cam }) {
  const w = RIM_W * cam.m, visits = [], third = Math.max(1, Math.round(fps / 3));
  const seen = balls.map((list) => list.map((b) => ({ ...b, u: (b.x - rim.x) / w, v: (b.y - rim.y) / w })));
  const clearly = (i, x, from, to) => seen[i].some((b) => b.s >= CLEAR && Math.abs(b.u) <= x && b.v > from && b.v <= to);
  let open = false, high = -Infinity; // open：最後の1本がまだ続いているか、high：ボールが最後に高く上がっていた時刻
  frames.forEach(({ t, net = 0 }, i) => {
    const holders = players[i].filter((p) => distToRim(p) > HOLDER_FAR);
    const inHands = ({ x, y }) => holders.some(({ box: [x0, y0, x1, y1] }) => {
      const dx = 0.2 * (x1 - x0), dy = 0.1 * (y1 - y0);
      return x > x0 - dx && x < x1 + dx && y > y0 - dy && y < y1;
    });
    const near = seen[i]
      .filter((b) => Math.abs(b.u) <= NEAR.x && b.v >= -NEAR.up && b.v <= NEAR.down && b.s >= (inNet(b.u * RIM_W, b.v * RIM_W) ? BALL_IN_NET : NEAR.s) && !inHands(b))
      .sort((p, q) => q.s - p.s)[0];
    if (seen[i].some((b) => b.v < -HIGH)) high = t;
    const passed = near ? null : wentPast(frames, seen, i);
    const swung = !near && net >= NET_SWUNG
      && (t - high <= HIGH_SEC || seen.slice(i, i + third + 1).some((_, k) => clearly(i + k, DROPPED.x, DROPPED.from, DROPPED.to)));

    const v = visits.at(-1), soon = v && t - frames[v.last].t <= ONE_VISIT;
    if (near || passed != null || swung) {
      const arrived = !!near && arrivedAt(near.u, near.v);
      if (soon && (open || !near)) {
        if (open) v.last = i;
        if (arrived) v.arrived.push(t);
        if (swung) v.swung ??= t;
      } else {
        visits.push({ first: i, last: i, passed, arrived: arrived ? [t] : [], swung: swung ? t : null });
        open = true;
      }
    } else if (soon && open && clearly(i, NEAR.x, -Infinity, 0)) v.last = i; // もっと高く上がっている間も、同じ1本
    if (!near && clearly(i, FALLEN.x, NEAR.down, FALLEN.down)) open = false;
  });
  return visits.map(({ first, last, passed, arrived, swung }) => {
    const t0 = frames[first].t, before = 0.45, after = 0.1; // 秒。見えたコマより、どれだけ前から後までに届いたとみるか
    const arrive = arrived.length ? [arrived[0] - before, arrived.filter((t) => t <= arrived[0] + HELD_UP).at(-1) + after]
      : passed != null ? [passed, t0]
        : swung === t0 ? [t0 - before, t0 + after]
          : [t0 - after, Math.min(frames[last].t + 0.7, (swung ?? Infinity) + after)]; // そばには来たが、届いた所は見えていない
    return { first, last, arrive };
  });
}

// i 枚目に見えたボールが、少し前にはリングより高い所に見えていて、間にリングの所を通っていれば、その「少し前」の時刻（なければ null）
function wentPast(frames, seen, i) {
  for (let j = i - 1; j >= 0 && frames[i].t - frames[j].t <= PASS_SEC; j--) {
    for (const p of seen[j]) for (const q of seen[i]) {
      if (p.s < CLEAR || q.s < CLEAR || p.v > -ABOVE || q.v < p.v + 1) continue;
      for (let k = 1; k < 10; k++) if (arrivedAt(p.u + ((q.u - p.u) * k) / 10, p.v + ((q.v - p.v) * k) / 10)) return frames[j].t;
    }
  }
  return null;
}

// ================= 打った人 =================
// visit のボールを打ったかもしれない人（1人につき1つ）。from 枚目より前は見ない
// → ありそうな順の [{ chain, at, key, t: 放した時刻, hit: 届いた時刻, score }]
function findThrowers({ frames, players, possession, ...view }, { first, arrive }, from) {
  const t0 = frames[first].t;
  const best = new Map(); // 選手 → いちばん合う放し方
  for (let i = from; i <= first; i++) {
    if (t0 - frames[i].t > LOOK_BACK) continue;
    for (const p of players[i]) {
      const fit = distToRim(p) <= MAX_DIST ? bestThrow({ frames, ...view }, p, i, arrive) : null;
      if (!fit) continue;
      const near = (j) => players[j]?.find((q) => q.chain === p.chain); // 前後のコマの、同じ人
      const before = near(i - 1), after = near(i + 1);
      const score = fit.score + HINT.shot * Math.max(p.shot, after?.shot || 0) + HINT.have * Math.max(p.have, before?.have || 0)
        + HINT.hand * Math.max(p.hand, before?.hand || 0) + HINT.holder * Math.max(LEAST.holder, possession.likely(i, p.chain));
      const name = p.chain.team + p.chain.label;
      if (!(best.get(name)?.score >= score)) best.set(name, { ...fit, score, chain: p.chain, at: p.at, key: p.key });
    }
  }
  return [...best.values()].sort((p, q) => q.score - p.score);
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

// ================= 試合の流れ =================
// 攻めるチームの移り変わりの、起こりにくさ
const TURN = 1.6; // シュートを打たずに、相手に移る
const AFTER_MADE = 2.5; // 入ったあと、入れたチームが続けて攻める（ふつうは、入れられたチームの番）
const DRILL = 3; // 入れたチームが続けて攻める練習とみるのは、そのほうがこれだけよく合うときだけ（1本では、多くても AFTER_MADE の差）
const AFTER_MISS = 0.4; // 外れたあと、同じチームが続ける（リバウンドは守りのほうが取りやすい）
const RIGHT_AWAY = 2, RIGHT_AWAY_SEC = 4; // 外れてこの時間（秒）のうちに、相手が打つ（相手はまず、外へ出すか反対のゴールへ運ぶ）
const FREE_THROW = 1; // フリースローを、直前に打ったのとは別のチームが打つ
const HELD = { firm: 1, weak: 0.4, perSec: 0.35, most: 2.5 }; // 持っていた人のチームが攻めていることの、確かさ
const THROWN = { by: 2, most: 3 }; // 打った人の点の差を、どれだけ「そのチームが攻めている」とみるか
const SIDE = 3; // 打った時の選手の並び方（attack.js）が、はっきりどちらかの攻めのとき（3つの試合の打った時の並び方は、119本のうち113本で当たっていた）

// シュート found のときに攻めていたのは、どちらのチームか。持ち主の並び runs と、前後のシュートを時間の順に並べて、
// 全体でいちばん無理のない筋書きを選ぶ → シュートごとの { a, b }（ありそうなほうが 0、もう一方はマイナス）
// sideAt(t)：t 秒の並び方が、どちらの攻めに見えるか
function gameFlow(found, runs, sideAt) {
  const events = [
    ...runs.map(({ chain, t0, t1, firm }) => {
      const off = -Math.min(HELD.most, (firm ? HELD.firm : HELD.weak) * (1 + HELD.perSec * (t1 - t0)));
      return { t: t0, a: chain.team === 'a' ? 0 : off, b: chain.team === 'b' ? 0 : off };
    }),
    ...found.map(({ throwers, made }, n) => {
      const top = throwers[0], ft = zoneAt(top.chain, top.at) === 'ft';
      const off = (team) => Math.max(-THROWN.most, THROWN.by * ((throwers.find((p) => p.chain.team === team)?.score ?? -Infinity) - top.score));
      const thrown = { a: off('a'), b: off('b') }, side = ft ? 0 : SIDE * sideAt(top.t); // フリースローの間は、並び方では分からない
      return { t: top.t, a: thrown.a + Math.min(0, side), b: thrown.b + Math.min(0, -side), thrown, n, ft, made: made && !ft };
    }),
  ].sort((p, q) => p.t - q.t);
  const usual = bestStory(events, false), again = bestStory(events, true);
  return (again.total - usual.total > DRILL ? again : usual).flow;
}

// again：入れたチームが続けて攻める練習とみるか → { total: 筋書きの点, flow: シュートごとの { a, b } }
function bestStory(events, again) {
  // 出来事 p の次が q のとき [同じチームが攻め続ける, 相手に移る]
  const change = (p, q) => {
    if (p.n == null) return [0, -TURN];
    if (q.ft) return [0, -FREE_THROW];
    if (p.made) return again ? [0, -AFTER_MADE] : [-AFTER_MADE, 0];
    return q.n != null && q.t - p.t < RIGHT_AWAY_SEC ? [0, -RIGHT_AWAY] : [-AFTER_MISS, 0];
  };
  const step = ({ a, b }, [stay, move]) => ({ a: Math.max(a + stay, b + move), b: Math.max(b + stay, a + move) });
  const add = (p, q) => ({ a: p.a + q.a, b: p.b + q.b });
  const past = [], future = []; // それぞれの出来事の、前と後の筋書きの点
  events.forEach((q, i) => { past[i] = i ? step(add(past[i - 1], events[i - 1]), change(events[i - 1], q)) : { a: 0, b: 0 }; });
  for (let i = events.length - 1; i >= 0; i--) {
    const q = events[i + 1];
    future[i] = q ? step(add(future[i + 1], q), change(events[i], q)) : { a: 0, b: 0 };
  }
  let total = 0;
  const flow = [];
  events.forEach((e, i) => {
    const all = add(add(past[i], future[i]), e);
    total = Math.max(all.a, all.b);
    if (e.n == null) return;
    const a = all.a - e.thrown.a, b = all.b - e.thrown.b, top = Math.max(a, b); // だれの投げ方に合うかのほかの、全部の手がかり
    flow[e.n] = { a: a - top, b: b - top };
  });
  return { total, flow };
}

// ================= 入ったか =================
// hit に届いたころの、ネットの揺れ（いちばん大きいもの）と、ネットの所にボールが見えたか、届いてから1秒の半分は、ネットが見えなかったか
function netAt({ frames, fps, balls, rim, cam }, hit) {
  const at = Math.round(hit * fps), third = Math.round(fps / 3);
  let sway = 0, seen = false;
  for (let i = Math.max(0, at - third); i <= Math.min(frames.length - 1, at + 4 * third); i++) {
    sway = Math.max(sway, frames[i].net || 0);
    seen ||= balls[i].some((b) => b.s >= BALL_IN_NET && inNet((b.x - rim.x) / cam.m, (b.y - rim.y) / cam.m));
  }
  const after = frames.slice(at, at + 3 * third + 1);
  return { sway, seen, hidden: after.filter((f) => f.net === NET_HIDDEN).length * 2 >= after.length };
}

// 入ったか。揺れが小さいときは、ネットの所にボールが見えたかも合わせて決める
// ボールが見えただけでは決めない（ネットの手前や奥を通り過ぎただけのことがある）。揺れがよく分かる動画なら、外れとみる
function wentIn({ sway, seen, hidden }, netWorks) {
  if (sway >= NET_MADE || (seen && sway >= NET_MISS)) return true;
  return sway >= NET_MISS || hidden || (seen && !netWorks) ? null : false;
}
