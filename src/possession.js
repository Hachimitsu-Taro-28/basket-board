// だれがいつボールを持っていたか・パス・シュートを、追跡の結果とAIの手がかりから計算する（画面には触らない部分）
//
// AIは、ボールが体で隠れると見失う。そこで「次の人が持っているのを見るまでは、前の人が持ち続けている」とみなす。
// 1コマだけの見間違いで持ち主が入れ替わらないよう、動画全体を通していちばんつじつまの合う順番を選ぶ。

const SWITCH_COST = 0.7; // 持ち主が替わるときの不利（大きいほど、弱い手がかりでは替わらない）
const MIN_HINT = 0.35; // これより弱い手がかりは使わない
const BALL_WEIGHT = 0.6; // 「ボールが体の近くに見えた」は、「持っている姿」より弱い手がかりとして使う
const MIN_SHOT = 0.4;
const MAX_GAP = 3; // 秒。手がかりがこれより長く途切れたら「分からない」にする
const TAIL = 1; // 秒。最後の手がかりのあと、持っているとみなす時間
const JUMP_PASS = 0.7; // 秒。シュートの姿勢のあと、これ以内に味方が持ったらジャンプしてのパス
const MANUAL_REACH = 0.7; // 秒。手直しの前後この時間は、AIの手がかりを使わない
const EPS = 1e-6;

const samePlayer = (a, b) => a === b || (a.team === b.team && a.label === b.label);

// ボールが体のそばに見えている人（何人もいれば手がかりを分け合う）
function nearBall(dets, [x, y, s]) {
  const near = dets.filter(({ b: [x0, y0, x1, y1] }) => {
    const w = x1 - x0, h = y1 - y0;
    return x > x0 - 0.35 * w && x < x1 + 0.35 * w && y > y0 && y < y1 + 0.05 * h;
  });
  return near.map((d) => [d, (BALL_WEIGHT * s) / near.length]);
}

// shots：シュートの一覧（shots.js の mergeShots）。あれば、これに載っているものだけをシュートとする
//   無い（null）ときは、AIが見た「打つ姿勢」から決める（リングを見張っていない、前の版の解析）
// → { runs: [{ chain, t0, t1, shot }], passes: [{ from, to, t, x0, y0, x1, y1 }], holderAt(t) }
// ボールを調べていない解析結果なら null
export function buildPossession(result, tracking, edits = {}, shots = null) {
  if (!result || !result.hoops) return null;
  const { frames, fps } = result;
  const chains = tracking.chains.filter((c) => (c.team === 'a' || c.team === 'b') && tracking.visible(c));

  // ---------- 1. 各時刻の、選手ごとの手がかり ----------
  const hints = frames.map(() => new Map()); // 選手（何人目か）→ { v: 強さ, shot: シュートの姿勢か, p: その時の位置 }
  const manual = [];
  const ballHint = new Map();
  for (const f of frames) for (const ball of f.balls || []) for (const [d, v] of nearBall(f.dets, ball)) ballHint.set(d, Math.max(ballHint.get(d) || 0, v));
  chains.forEach((c, k) => c.pts.forEach((p, i) => {
    const [fi, di] = p.key.split(':').map(Number);
    const d = frames[fi].dets[di];
    const at = { x: c.sx[i], y: c.sy[i] };
    const fix = edits[p.key]?.ball;
    if (fix != null) manual.push({ fi, k, on: fix, at });
    const have = d.h || 0, shot = d.j || 0;
    const v = Math.max(have, shot, ballHint.get(d) || 0);
    if (v >= MIN_HINT) hints[fi].set(k, { v, shot: !shots && shot >= MIN_SHOT && shot > have, at });
  }));
  for (const m of manual) {
    const reach = Math.floor(MANUAL_REACH * fps + EPS);
    for (let i = Math.max(0, m.fi - reach); i <= Math.min(frames.length - 1, m.fi + reach); i++) {
      if (m.on) hints[i].clear(); else hints[i].delete(m.k);
    }
  }
  // 一覧のシュート：放すまで打った人が持ち、リングに届くまではだれも持っていない
  for (const s of shots || []) {
    frames.forEach((f, i) => { if (f.t > s.t - EPS && f.t < s.hit + EPS) hints[i].clear(); });
    const k = s.team ? chains.indexOf(s.chain) : -1;
    if (k < 0) continue;
    const i = s.chain.pts.findIndex((p) => p.key === s.by);
    hints[Number(s.by.split(':')[0])].set(k, { v: 50, shot: true, end: s.t, at: { x: s.chain.sx[i], y: s.chain.sy[i] } });
  }
  for (const m of manual) if (m.on) hints[m.fi].set(m.k, { v: 100, shot: false, at: m.at });

  // ---------- 2. いちばんつじつまの合う持ち主の順番 ----------
  let score = new Array(chains.length).fill(0);
  const back = [];
  for (const h of hints) {
    let top = 0;
    for (let k = 1; k < score.length; k++) if (score[k] > score[top]) top = k;
    const from = new Array(score.length);
    score = score.map((s, k) => {
      const sw = score[top] - SWITCH_COST;
      from[k] = s + EPS >= sw ? k : top;
      return Math.max(s, sw) + (h.get(k)?.v || 0);
    });
    back.push(from);
  }
  // 手がかりのあった所だけを { 選手, 時刻 } として取り出す
  const seen = [];
  let k = score.indexOf(Math.max(...score));
  for (let i = frames.length - 1; i >= 0 && chains.length; i--) {
    const h = hints[i].get(k);
    if (h) seen.unshift({ k, t: frames[i].t, ...h });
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
    if (g && !shotBefore && g.last.k === s.k && s.t - g.last.t <= MAX_GAP + EPS) g.last = s;
    else groups.push({ first: s, last: s });
  }
  const end = frames.length ? frames[frames.length - 1].t : 0;
  const runs = [], passes = [];
  groups.forEach(({ first, last }, i) => {
    const chain = chains[first.k];
    if (!chain) return;
    const next = groups[i + 1]?.first;
    const to = next && chains[next.k];
    const gap = next ? next.t - last.t : Infinity;
    const jumpPass = !shots && to && to.team === chain.team && to !== chain && gap <= JUMP_PASS + EPS;
    const shot = last.shot && !jumpPass;
    // 見失った選手は、いなくなってから少しの間だけ持っているとみなす
    const kept = !shot && gap <= MAX_GAP + EPS && next.t <= chain.end + TAIL + EPS;
    // シュートは、放した時（一覧がなければ、その姿が見えたコマ）までを持っている時間とする。帯に見えるよう、1コマ分より短くはしない
    const t1 = kept ? next.t : shot ? Math.max(last.end ?? last.t, first.t + 1 / fps) : Math.min(last.t + (gap > MAX_GAP ? TAIL : MAX_GAP), chain.end + TAIL, end, next ? next.t : Infinity);
    runs.push({ chain, t0: first.t, t1, shot });
    if (kept && to?.team === chain.team && !samePlayer(to, chain)) {
      passes.push({ from: chain, to, t: next.t, x0: last.at.x, y0: last.at.y, x1: next.at.x, y1: next.at.y });
    }
  });

  return {
    runs,
    passes,
    holderAt: (t) => runs.find((r) => t >= r.t0 - EPS && t < r.t1 - EPS)?.chain || null,
  };
}

// 場面の間の、持っていた時間（秒）・パスの本数と、帯に並べる区間（分からない時間は chain が null）
export function ballStats(possession, t0, t1) {
  if (!possession) return null;
  const parts = [], hold = new Map(), passes = new Map();
  let at = t0;
  for (const r of possession.runs) {
    const a = Math.max(t0, r.t0), b = Math.min(t1, r.t1);
    if (b - a < EPS) continue;
    if (a - at > EPS) parts.push({ chain: null, t0: at, t1: a, shot: false });
    parts.push({ chain: r.chain, t0: a, t1: b, shot: r.shot && r.t1 <= t1 + EPS });
    hold.set(r.chain, (hold.get(r.chain) || 0) + b - a);
    at = b;
  }
  if (t1 - at > EPS) parts.push({ chain: null, t0: at, t1, shot: false });
  const passList = possession.passes.filter((p) => p.t >= t0 - EPS && p.t <= t1 + EPS);
  for (const p of passList) passes.set(p.from, (passes.get(p.from) || 0) + 1);
  return { parts, hold, passes, passList };
}
