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

// 入ったか：届いたころにネットが揺れたか。揺れが小さいときは、ネットの所にボールが見えたかも合わせて決める
// ボールが見えただけでは決めない（ネットの手前や奥を通り過ぎただけのことがある）
function wentIn({ frames, fps, balls, rim, cam }, hit) {
  const at = Math.round(hit * fps), third = Math.round(fps / 3);
  let sway = 0, seen = false;
  for (let i = Math.max(0, at - third); i <= Math.min(frames.length - 1, at + 4 * third); i++) {
    sway = Math.max(sway, frames[i].net || 0);
    seen ||= balls[i].some((b) => b.s >= BALL_IN_NET && inNet((b.x - rim.x) / cam.m, (b.y - rim.y) / cam.m));
  }
  if (sway >= NET_MADE || (seen && sway >= NET_MISS)) return true;
  return seen || sway >= NET_MISS ? null : false;
}

// ================= 直した記録と合わせる =================
// 直した記録：{ id, t, by, made, sure, hit?, zone?, reb?, ast?, off? }。直した時に見えていた中身を、丸ごと残す
//   hit：自動で見つけたものを直したとき（手で足したものには無い）　zone：内外を手で選んだとき　off：シュートではない
//   reb・ast：リバウンドを取った人・パスした人を手で選んだとき（その人の枠。null は「なし」）
const SAME_SHOT = 0.7; // 秒。これより近い自動の結果は、直した記録と同じシュート

// → 時刻順の一覧 [{ id, t, hit, by, chain, team, label, x, y, zone: 'in' / 'out' / 'ft', made, sure, hand: 直した・足したものか, reb?, ast? }]
// 打った人が選手でなくなっていたら（無効・不明・見間違い）、team と label は null
export function mergeShots(auto, saved, tracking) {
  // 自動の結果と記録を、時刻の近いものどうしから1対1で組にする。組になった自動の結果は、記録に置きかわる
  const pairs = auto.flatMap((s) => saved.map((r) => ({ s, r, gap: Math.abs(r.hit === undefined ? r.t - s.t : r.hit - s.hit) })));
  const replaced = new Set(), used = new Set();
  for (const { s, r, gap } of pairs.sort((p, q) => p.gap - q.gap)) {
    if (gap > SAME_SHOT || replaced.has(s) || used.has(r)) continue;
    replaced.add(s);
    used.add(r);
  }
  return [
    ...auto.filter((s) => !replaced.has(s)).map((s) => ({ ...s, hand: false })),
    ...saved.filter((r) => !r.off).map((r) => ({ ...r, hand: true })),
  ].map((s) => withPlayer(s, tracking)).sort((p, q) => p.t - q.t);
}

// 番号の付いた、どちらかのチームの選手か（無効・不明・見間違いとして消した人は違う）
export const isPlayer = (chain, tracking) => !!chain && (chain.team === 'a' || chain.team === 'b') && chain.label != null && tracking.visible(chain);

function withPlayer({ id, t, hit, by, zone, made, sure, hand, reb, ast }, tracking) {
  const chain = tracking.keyToChain.get(by) ?? null;
  const i = chain ? chain.pts.findIndex((p) => p.key === by) : -1;
  const known = isPlayer(chain, tracking);
  const x = chain ? chain.sx[i] : null, y = chain ? chain.sy[i] : null;
  const d = chain ? distToRim({ x, y }) : 0;
  return {
    id, t, by, chain, x, y, made, hand,
    hit: Math.max(t, hit ?? t + (shortest(d) + longest(d)) / 2), // 手で足したものは、距離からの目安
    team: known ? chain.team : null, label: known ? chain.label : null,
    zone: zone ?? (chain ? zoneAt(chain, i) : null),
    sure: known && sure,
    ...(reb !== undefined && { reb }), ...(ast !== undefined && { ast }),
  };
}

// 「？」の付くシュートか（入ったか分からない、または打った人が怪しい）
export const isUnsure = (shot) => shot.made == null || !shot.sure;

// 一覧の1本 shot を change のとおりに直した、新しい記録の並び
export function changeShot(saved, shot, change) {
  const old = saved.find((r) => r.id === shot.id);
  const { id, t, hit, by, made, sure } = shot;
  const next = { ...(old ?? { id, t, hit, by, made, sure }), ...change };
  const rest = saved.filter((r) => r !== old);
  return next.off && next.hit === undefined ? rest : [...rest, next]; // 手で足したものは、記録ごと消す
}

// 見つからなかったシュートを足す。t：打った時刻、by：打った人の枠
export function addShot(saved, { t, by }) {
  const id = `m${1 + Math.max(0, ...saved.map((r) => (r.id[0] === 'm' ? Number(r.id.slice(1)) : 0)))}`;
  return { id, saved: [...saved, { id, t, by, made: null, sure: true }] };
}

// 入ったシュートのあとは、ふつう相手のボールになる。入れたのと同じチームが次も持っていたら、打った人を怪しいとみる
// runs：ボールを持っていた人の順番（possession.js） → 怪しいものに「？」（sure: false）を付けた一覧
const NEXT_FROM = 1, NEXT_TO = 5, NEXT_HOLD = 1; // 秒。入ってからこの間に、この長さ以上続けて持っていた最初の人を見る
export function doubtScorers(shots, runs) {
  const nextTeam = ({ hit }) => runs.find((r) => r.t0 < hit + NEXT_TO && r.t1 - Math.max(r.t0, hit + NEXT_FROM) > NEXT_HOLD - 1e-6)?.chain.team;
  const known = shots.filter((s) => s.made && s.team && s.zone !== 'ft').map((s) => ({ s, next: nextTeam(s) })).filter((q) => q.next);
  const same = known.filter(({ s, next }) => next === s.team);
  if (same.length * 2 >= known.length) return shots; // 入れたチームが続けて攻める決まりの練習
  const doubtful = new Set(same.map(({ s }) => s).filter((s) => !s.hand));
  return shots.map((s) => (doubtful.has(s) ? { ...s, sure: false } : s));
}

// ================= 打った場所と、本数 =================
const THREE_R = 6.75, THREE_SIDE = 6.6; // 3P線：リングからの距離と、コーナーの直線までの横の距離（m）
const FT_LINE = { x: RIM.x, y: 5.95 }, FT_NEAR = 0.7; // フリースローを打つ所と、そこからの距離（m）
const STILL_SEC = 2, STILL_M = 0.35; // フリースローの前は、この時間（秒）、この距離（m）より動いていない

// 選手 chain の i 番目の枠の場所 → 'in'（3P線の内）/ 'out'（外）/ 'ft'（フリースロー）
export function zoneAt({ pts, sx, sy }, i) {
  const x = sx[i], y = sy[i];
  if (Math.hypot(x - FT_LINE.x, y - FT_LINE.y) <= FT_NEAR) {
    const before = pts.map((p, k) => k).filter((k) => k <= i && pts[i].t - pts[k].t <= STILL_SEC + 0.01);
    const seen = pts[i].t - pts[before[0]].t;
    if (seen >= STILL_SEC * 0.75 && before.every((k) => Math.hypot(sx[k] - x, sy[k] - y) <= STILL_M)) return 'ft';
  }
  return distToRim({ x, y }) > THREE_R || Math.abs(x - RIM.x) > THREE_SIDE ? 'out' : 'in';
}

// 点の数え方：3P線の内・外・フリースローの、1本の点
export const POINTS = { normal: { in: 2, out: 3, ft: 1 }, three: { in: 1, out: 2, ft: 1 } }; // three：3対3

const emptyRow = (team, label) => ({ team, label, points: 0, made: 0, tries: 0, in: [0, 0], out: [0, 0], ft: [0, 0], reb: [0, 0], ast: 0 });

// 選手ごと（チームと番号でまとめる）とチームごとの数字
//   made・tries：入った本数・打った本数（フリースローは混ぜない）　in・out・ft：3P線の内・外・フリースローの [入った, 打った]
//   reb：リバウンド [全部, 打ったのと同じチームが取った数]　ast：アシスト（どちらも credits.js の credit から）
// 入ったか分からないものは数えない。「？」の人も、いちばんありそうな人に数える
// → { rows: [行], totals: { a: 行, b: 行 }, hasFt: フリースローがあるか }
export function shotStats(shots, rule = POINTS.normal) {
  const rows = new Map(), totals = { a: emptyRow('a', null), b: emptyRow('b', null) };
  const count = ({ team, label }, add) => {
    if (!team) return;
    const key = team + label;
    if (!rows.has(key)) rows.set(key, emptyRow(team, label));
    add(rows.get(key));
    add(totals[team]);
  };
  for (const s of shots) {
    const { team, zone, made, credit } = s;
    if (made == null) continue;
    count(s, (row) => {
      row.points += made ? rule[zone] : 0;
      row[zone][0] += made;
      row[zone][1]++;
      if (zone === 'ft') return;
      row.made += made;
      row.tries++;
    });
    if (credit) count(credit, (row) => {
      if (credit.kind === 'ast') { row.ast++; return; }
      row.reb[0]++;
      row.reb[1] += credit.team === team;
    });
  }
  const list = [...rows.values()].sort((p, q) => p.team.localeCompare(q.team) || p.label - q.label);
  return { rows: list, totals, hasFt: list.some((r) => r.ft[1] > 0) };
}

// 表の数字から、そこに数えたシュートへ戻るために：shot は、who の行（label が null なら、そのチームの合計）の column の数に入っているか
// column：'points' 入ったもの・'shots' と 'rate' フリースロー以外・'in'・'out'・'ft'・'reb'・'ast'。なければ、打ったもの全部（入ったか分からないものも）
const COUNTED = {
  points: (s) => s.made, shots: (s) => s.zone !== 'ft', rate: (s) => s.zone !== 'ft',
  in: (s) => s.zone === 'in', out: (s) => s.zone === 'out', ft: (s) => s.zone === 'ft',
};
export function countedIn(shot, who, column) {
  const credited = column === 'reb' || column === 'ast', one = credited ? shot.credit : shot;
  if (!one || one.team !== who.team || (who.label !== null && one.label !== who.label)) return false;
  if (credited) return one.kind === column;
  return !column || (shot.made != null && COUNTED[column](shot));
}
