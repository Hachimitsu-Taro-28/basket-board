// だれがいつボールを持っていたか・パス・シュートを、追跡の結果とAIの手がかりから計算する（画面には触らない部分）
//
// AIは、ボールが体で隠れると見失う。そこで「次の人が持っているのを見るまでは、前の人が持ち続けている」とみなす。
// 1コマだけの見間違いで持ち主が入れ替わらないよう、動画全体を通していちばんつじつまの合う順番を選ぶ。
import { lookedCount } from './range.js';
import { isPlayer, placeOf, playerOf, releasedAt } from './shots.js';

// 手がかりの強さ [AIの自信がこれ以上なら, 強さ]。持ち主の分かっている動画で、正しい人と別の人に出た回数を数えて決めた。
// 自信が 0.2 に届かないものは、どちらにも同じくらい出るので使わない
const HAVE = [[0.7, 3.4], [0.2, 1.2]]; // ボールを持つ姿
const SHOOT = [[0.45, 1.2]]; // 打つ姿勢
const BALL_HIGH = [[0.6, 2.6], [0.45, 2], [0.3, 1.6], [0.2, 1.2]]; // 胸や腰の高さに見えたボール
const BALL_LOW = [[0.6, 1.4], [0.45, 1]]; // 脚や足もとに見えたボール（自信の低いものは、見間違いが多い）
const BESIDE = 0.8; // ボールが体の枠の少し横にあるときに、強さにかける割合
const CLEAR = 0.45; // 自信がこれ以上なら、ボールがはっきり見えている
const NOT_THERE = 1.2; // はっきり見えたボールが手の届かない所にある人は、これだけ「持っていない」ほうへ
const LOOSE = 0.6, HIDDEN = 0.3; // 「だれも持っていない」ことの強さ。はっきり見えていれば足し、見えなければ（体で隠れているはず）引く
const CHANGE = 1.2; // ボールを放すとき・受けるときの、それぞれの不利（大きいほど、弱い手がかりでは替わらない）
const STEAL = 0.8; // 相手のチームに渡るときの、さらなる不利
const USUAL_FPS = 3; // これより細かく見ると、同じ見間違いが何コマも続く。その分、替わるときの不利を大きくする

const MIN_SHOT = 0.4;
const MAX_GAP = 2.5; // 秒。手がかりがこれより長く途切れたら「分からない」にする
const TAIL = 1; // 秒。最後の手がかりのあと、持っているとみなす時間
const JUMP_PASS = 0.7; // 秒。シュートの姿勢のあと、これ以内に味方が持ったらジャンプしてのパス
const MANUAL_REACH = 0.7; // 秒。手直しの前後この時間は、AIの手がかりを使わない
const FIRM = 0.3; // 秒。最初の手がかりから最後までがこれより短いと、1コマだけの見間違いかもしれない
const EPS = 1e-6;

const samePlayer = (a, b) => playerOf(a) === playerOf(b);
const strength = (table, sure = 0) => table.find(([least]) => sure >= least)?.[1] ?? 0;

// いつも同じ所に見える「ボール」（看板や、座っている人の頭など）を除いた、コマごとのボール
function movingBalls(result) {
  const { frames, videoW = 1000 } = result;
  const cell = (v) => Math.round((v * 200) / videoW), seen = new Map(); // 画面の幅の0.5%ごとのマス → 見えたコマ
  const around = ([x, y]) => [-1, 0, 1].flatMap((i) => [-1, 0, 1].map((j) => `${cell(x) + i},${cell(y) + j}`));
  frames.forEach((f, i) => (f.balls || []).forEach(([x, y]) => {
    const at = `${cell(x)},${cell(y)}`;
    if (!seen.has(at)) seen.set(at, new Set());
    seen.get(at).add(i);
  }));
  const often = Math.max(8, lookedCount(result) * 0.12);
  return frames.map((f) => (f.balls || []).filter((b) => around(b).reduce((n, at) => n + (seen.get(at)?.size ?? 0), 0) <= often));
}

// 1人の枠 d の、ボールを持っている手がかりの強さ。clear：そのコマに、はっきり見えるボールがあるか
function hintOf(d, balls, clear) {
  const [x0, y0, x1, y1] = d.b;
  let ball = 0, reach = false;
  for (const [x, y, s] of balls) {
    const side = Math.max(x0 - x, 0, x - x1) / (x1 - x0), down = (y - y0) / (y1 - y0); // down：0＝頭の上、1＝足もと
    if (side > 0.6 || down < -0.4 || down > 1.1) continue;
    if (s >= CLEAR) reach = true;
    if (side <= 0.25 && down >= 0.05) ball = Math.max(ball, strength(down < 0.55 ? BALL_HIGH : BALL_LOW, s) * (side ? BESIDE : 1));
  }
  return strength(HAVE, d.h) + strength(SHOOT, d.j) + ball - (clear && !reach ? NOT_THERE : 0);
}

// shots：シュートの一覧（shots.js の mergeShots）。あれば、これに載っているものだけをシュートとする
//   無い（null）ときは、AIが見た「打つ姿勢」から決める（リングを見張っていない、前の版の解析）
// → { runs: [{ chain, t0, t1, shot, last: 最後に見えた時刻, firm: 確かか }], passes: [{ from, to, t, x0, y0, x1, y1 }], holderAt(t),
//     likely(i, chain): i 枚目までを見て、その人が持っていそうな度合い（いちばんありそうな人が 0、ほかはマイナス）,
//     touching(i): i 枚目で、ボールに触れていそうな人と、手がかりの強さ [[chain, 強さ]] }
// ボールを調べていない解析結果なら null
export function buildPossession(result, tracking, edits = {}, shots = null) {
  if (!result || !result.hoops) return null;
  const { frames, fps } = result;
  // 番号のない人（コートの外で待っている人など）は、手で「持っている」と決めたときだけ
  const chosen = (c) => (c.team === 'a' || c.team === 'b') && tracking.visible(c) && c.pts.some((p) => edits[p.key]?.ball);
  const chains = tracking.chains.filter((c) => isPlayer(c, tracking) || chosen(c));

  // ---------- 1. 各時刻の、選手ごとの手がかり ----------
  const hints = frames.map(() => new Map()); // 選手（何人目か）→ { v: 強さ, shot: シュートの姿勢か, at: その時の位置 }
  const manual = [];
  const balls = movingBalls(result);
  const clear = balls.map((list) => list.some((b) => b[2] >= CLEAR));
  const nobody = balls.map((list, i) => (clear[i] ? LOOSE : list.some((b) => strength(BALL_HIGH, b[2])) ? 0 : -HIDDEN));
  chains.forEach((c, k) => c.pts.forEach((p, i) => {
    const [fi, di] = p.key.split(':').map(Number);
    const d = frames[fi].dets[di];
    const at = { x: c.sx[i], y: c.sy[i] };
    const fix = edits[p.key]?.ball;
    if (fix != null) manual.push({ fi, k, on: fix, at });
    const v = hintOf(d, balls[fi], clear[fi]);
    if (v) hints[fi].set(k, { v, shot: !shots && d.j >= MIN_SHOT && d.j > (d.h || 0), at });
  }));
  for (const m of manual) {
    const reach = Math.floor(MANUAL_REACH * fps + EPS);
    for (let i = Math.max(0, m.fi - reach); i <= Math.min(frames.length - 1, m.fi + reach); i++) {
      if (m.on) hints[i].clear(); else hints[i].delete(m.k);
    }
  }
  // 一覧のシュート：放すまで打った人が持ち、リングに届くまではだれも持っていない
  const landed = new Set(); // シュートが届いたコマ。ここからは、どちらのチームのボールでもない
  for (const s of shots || []) {
    frames.forEach((f, i) => {
      if (f.t > s.t - EPS && f.t < s.hit + EPS) { hints[i].clear(); nobody[i] = 50; }
    });
    landed.add(frames.findIndex((f) => f.t > s.hit - EPS));
    const k = s.team ? chains.indexOf(s.chain) : -1;
    if (k < 0) continue;
    const i = s.chain.pts.findIndex((p) => p.key === s.by), fi = Math.min(releasedAt(s, fps), frames.length - 1);
    hints[fi].set(k, { v: 60, shot: true, end: s.t, at: placeOf(s.chain, i, s.t) });
    nobody[fi] = 0;
  }
  for (const m of manual) if (m.on) { hints[m.fi].set(m.k, { v: 100, shot: false, hand: true, at: m.at }); nobody[m.fi] = 0; }

  // ---------- 2. いちばんつじつまの合う持ち主の順番 ----------
  // 状態は、0・1＝だれも持っていない（前に持っていたのが a・b）、2〜＝選手
  const teamOf = chains.map((c) => (c.team === 'a' ? 0 : 1)), change = CHANGE * Math.max(1, fps / USUAL_FPS);
  let score = new Float64Array(chains.length + 2);
  const back = [], scores = [];
  frames.forEach((f, i) => {
    const free = [{ v: score[0], from: 0 }, { v: score[1], from: 1 }]; // チームごとの、手を離れたあとの点
    teamOf.forEach((g, k) => { if (score[k + 2] - change > free[g].v) free[g] = { v: score[k + 2] - change, from: k + 2 }; });
    if (landed.has(i)) free.fill(free[0].v >= free[1].v ? free[0] : free[1]);
    const next = new Float64Array(score.length), from = free.map((q) => q.from);
    free.forEach((q, g) => { next[g] = q.v + nobody[i]; });
    teamOf.forEach((g, k) => {
      const other = free[1 - g].v - STEAL, q = free[g].v >= other ? { v: free[g].v, from: free[g].from } : { v: other, from: free[1 - g].from };
      const keep = score[k + 2] + EPS >= q.v - change;
      next[k + 2] = (keep ? score[k + 2] : q.v - change) + (hints[i].get(k)?.v ?? 0);
      from.push(keep ? k + 2 : q.from);
    });
    score = next;
    scores.push(next);
    back.push(from);
  });
  // 手がかりのあった所だけを { 選手, 時刻 } として取り出す
  const seen = [], held = []; // held：コマごとの持ち主（-1 か -2 は、だれも持っていない）
  let k = score.indexOf(Math.max(...score));
  for (let i = frames.length - 1; i >= 0; i--) {
    held[i] = k - 2;
    const h = hints[i].get(k - 2);
    if (h?.v > 0) seen.unshift({ k: k - 2, t: frames[i].t, ...h });
    k = back[i][k];
  }
  // だれが打ったか分からないシュートは、そこで持ち主が途切れたことにする
  for (const s of shots || []) if (!s.team) seen.push({ k: -1, t: s.t, shot: true });
  seen.sort((p, q) => p.t - q.t);

  // ---------- 3. 持っていた時間・シュート・パス ----------
  const groups = [];
  for (const s of seen) {
    const g = groups[groups.length - 1];
    const shotBefore = shots && g?.last.shot; // 打ったあとに同じ人が拾っても、別の「持っている」にする
    if (g && !shotBefore && g.last.k === s.k && s.t - g.last.t <= MAX_GAP + EPS) Object.assign(g, { last: s, hand: g.hand || s.hand });
    else groups.push({ first: s, last: s, hand: s.hand });
  }
  const end = frames.length ? frames[frames.length - 1].t : 0;
  const runs = [], passes = [];
  groups.forEach(({ first, last, hand }, i) => {
    const chain = chains[first.k];
    if (!chain) return;
    const next = groups[i + 1]?.first;
    const to = next && chains[next.k];
    const gap = next ? next.t - last.t : Infinity;
    // ボールが手を離れて、はっきり見えた時刻
    const gone = frames.find((f, j) => f.t > last.t + EPS && clear[j] && held[j] < 0)?.t ?? Infinity;
    const jumpPass = !shots && to && to.team === chain.team && to !== chain && gap <= JUMP_PASS + EPS;
    const shot = last.shot && !jumpPass;
    // 見失った選手は、いなくなってから少しの間だけ持っているとみなす
    const kept = !shot && gap <= MAX_GAP + EPS && next.t <= chain.end + TAIL + EPS;
    // シュートは、放した時（一覧がなければ、その姿が見えたコマ）までを持っている時間とする。帯に見えるよう、1コマ分より短くはしない
    const t1 = kept ? Math.min(next.t, gone) : shot ? Math.max(last.end ?? last.t, first.t + 1 / fps) : Math.min(gone, last.t + (gap > MAX_GAP ? TAIL : MAX_GAP), chain.end + TAIL, end, next ? next.t : Infinity);
    runs.push({ chain, t0: first.t, t1, shot, last: last.t, firm: !!hand || last.t - first.t >= FIRM - EPS });
    if (kept && to?.team === chain.team && !samePlayer(to, chain)) {
      passes.push({ from: chain, to, t: next.t, x0: last.at.x, y0: last.at.y, x1: next.at.x, y1: next.at.y });
    }
  });

  return {
    runs,
    passes,
    holderAt: (t) => runs.find((r) => t >= r.t0 - EPS && t < r.t1 - EPS)?.chain || null,
    likely: (i, chain) => (chains.includes(chain) ? scores[i][chains.indexOf(chain) + 2] - Math.max(...scores[i]) : -Infinity),
    touching: (i) => [...(hints[i] ?? [])].filter(([, h]) => h.v > 0).map(([k, h]) => [chains[k], h.v]),
  };
}

// 場面の間の、選手ごと（shots.js の playerOf）の持っていた時間（秒）・パスの本数と、帯に並べる区間（分からない時間は chain が null）
export function ballStats(possession, t0, t1) {
  if (!possession) return null;
  const parts = [], hold = new Map(), passes = new Map();
  let at = t0;
  for (const r of possession.runs) {
    const a = Math.max(t0, r.t0), b = Math.min(t1, r.t1);
    if (b - a < EPS) continue;
    if (a - at > EPS) parts.push({ chain: null, t0: at, t1: a, shot: false });
    const last = parts[parts.length - 1], shot = r.shot && r.t1 <= t1 + EPS;
    if (last?.chain && !last.shot && samePlayer(last.chain, r.chain)) Object.assign(last, { t1: b, shot });
    else parts.push({ chain: r.chain, t0: a, t1: b, shot });
    hold.set(playerOf(r.chain), (hold.get(playerOf(r.chain)) || 0) + b - a);
    at = b;
  }
  if (t1 - at > EPS) parts.push({ chain: null, t0: at, t1, shot: false });
  const passList = possession.passes.filter((p) => p.t >= t0 - EPS && p.t <= t1 + EPS);
  for (const p of passList) passes.set(playerOf(p.from), (passes.get(playerOf(p.from)) || 0) + 1);
  return { parts, hold, passes, passList };
}
