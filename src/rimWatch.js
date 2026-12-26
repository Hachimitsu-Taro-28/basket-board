// リングのまわりを見張る計算：リングの場所の見当・もう一度AIに見せるコマの選び方・ネットの揺れ
// 動画やAIには触らない部分（絵は、画素の数の並びで受け取る）
import { COURT } from './court.js';

export const RIM = { ...COURT.hoop, z: 3.05 }; // リングの中心（コート上の場所と高さ、m）
const BODY = 1.72; // 選手の背の高さの中央値（m）。リングの場所の見当に使う

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];

// ================= 場所 =================
// コートの (x, y)・高さ z（m）が、動画のどこに映るか。床は位置合わせから、高さは動画に映ったリング rim から求める
// （高さ1mの長さは、カメラからの奥行き＝射影の w に反比例する）
// → { m: リングの所での1mの長さ（px）, at(x, y, z) → { x, y, m } }。計算できなければ null
export function courtCamera(calibration, rim) {
  const foot = calibration.courtToVideo(RIM);
  if (!foot || foot.w <= 0) return null;
  const tall = ((foot.y - rim.y) / RIM.z) * foot.w;
  const lean = ((rim.x - foot.x) / RIM.z) * foot.w; // カメラの傾きで、高いほど横へずれる分
  if (!(tall > 0)) return null;
  return {
    m: tall / foot.w,
    at(x, y, z) {
      const p = calibration.courtToVideo({ x, y });
      if (!p || p.w <= 0) return null;
      return { x: p.x + (lean * z) / p.w, y: p.y - (tall * z) / p.w, m: tall / p.w };
    },
  };
}

// リングが映っていそうな場所。people：人の枠 [x0, y0, x1, y1]（背の高さの中央値を 1.72m とみなす）
export function guessRim(people, calibration) {
  const foot = calibration.courtToVideo(RIM);
  const tall = [];
  for (const [x0, y0, x1, y1] of people) {
    const c = calibration.videoToCourt({ x: (x0 + x1) / 2, y: y1 });
    if (!c || !(c.x >= 0 && c.x <= 15 && c.y >= 0 && c.y <= 12)) continue;
    tall.push(((y1 - y0) / BODY) * calibration.courtToVideo(c).w);
  }
  if (!foot || foot.w <= 0 || !tall.length) return null;
  const m = median(tall) / foot.w;
  return { x: foot.x, y: foot.y - RIM.z * m, m };
}

// near から reach（px）以内で、いちばん自信のあるリング
export function chooseRim(rims, near, reach) {
  return rims.filter((r) => Math.hypot(r.x - near.x, r.y - near.y) <= reach).sort((a, b) => b.score - a.score)[0] ?? null;
}

// 見張るための小さい絵（3.2m四方。リングは上から62%の所）と、AIにもう一度見せる絵（5m四方。動画の端では中へ寄せる）の、
// 動画の上の範囲。w・h：動画の大きさ
export const SMALL = 128; // 小さい絵の大きさ（px）
const SMALL_M = 3.2, RIM_AT = 0.62, ZOOM_M = 5, ZOOM_UP = 0.5;
export const smallArea = (rim, m) => ({ x: rim.x - (SMALL_M * m) / 2, y: rim.y - SMALL_M * m * RIM_AT, size: SMALL_M * m });
export function zoomArea(rim, m, w, h) {
  const size = ZOOM_M * m, inside = (v, max) => Math.max(0, Math.min(v, max - size));
  return { x: inside(rim.x - size / 2, w), y: inside(rim.y - size / 2 - ZOOM_UP * m, h), size };
}

// ================= 小さい絵の計算 =================
const N = SMALL, PX = SMALL / SMALL_M; // PX：小さい絵での1m
const CX = N / 2, CY = N * RIM_AT; // 小さい絵の中のリング

// 画面から読んだ画素（RGBA）を、ノイズを少しぼかした RGB の並びにする
export function shrink(rgba) {
  const out = new Uint8Array(N * N * 3);
  for (let y = 0; y < N; y++) {
    const up = Math.max(0, y - 1) * N, mid = y * N, down = Math.min(N - 1, y + 1) * N;
    for (let x = 0; x < N; x++) {
      const l = Math.max(0, x - 1), r = Math.min(N - 1, x + 1);
      for (let c = 0; c < 3; c++) {
        const at = (row, col) => rgba[(row + col) * 4 + c];
        const sum = at(up, l) + at(up, r) + at(down, l) + at(down, r) + 2 * (at(up, x) + at(mid, l) + at(mid, r) + at(down, x)) + 4 * at(mid, x);
        out[(mid + x) * 3 + c] = (sum + 8) >> 4;
      }
    }
  }
  return out;
}

const pixelDiff = (a, i, b, j) => Math.max(Math.abs(a[i] - b[j]), Math.abs(a[i + 1] - b[j + 1]), Math.abs(a[i + 2] - b[j + 2]));

// ---------- カメラの小さな揺れを合わせる ----------
const NET = { x0: Math.round(CX - 0.32 * PX), x1: Math.round(CX + 0.32 * PX), y0: Math.round(CY + 0.05 * PX), y1: Math.round(CY + 0.62 * PX) };
const SHIFT = 4; // カメラの小さな揺れは、この画素数までずらして合わせる

// 比べる画素（ネットとその下は、揺れや落ちたボールで変わるので使わない）
const FIXED = [];
for (let y = 6; y < N - 6; y += 2) for (let x = 6; x < N - 6; x += 2) if (y < NET.y0 - 4 || x < NET.x0 - 12 || x >= NET.x1 + 12) FIXED.push((y * N + x) * 3);
const SHIFTS = [];
for (let dy = -SHIFT; dy <= SHIFT; dy++) for (let dx = -SHIFT; dx <= SHIFT; dx++) SHIFTS.push({ dx, dy });
SHIFTS.sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));

const level = (p) => FIXED.reduce((sum, i) => sum + p[i] + p[i + 1] + p[i + 2], 0) / (3 * FIXED.length);

// b を何画素ずらすと a にいちばん重なるか → { move: 並びの中での、ずれの数, least: そのときの違いの合計 }
function bestShift(a, b) {
  const light = level(a) - level(b); // 全体の明るさの違いは、ずれとみない
  let best = 0, least = Infinity;
  for (const { dx, dy } of SHIFTS) {
    const move = (dy * N + dx) * 3;
    let sum = 0;
    for (let k = 0; k < FIXED.length && sum < least; k++) {
      const i = FIXED[k], j = i - move;
      sum += Math.min(120, Math.abs(a[i] - b[j] - light) + Math.abs(a[i + 1] - b[j + 1] - light) + Math.abs(a[i + 2] - b[j + 2] - light));
    }
    if (sum < least) { least = sum; best = move; }
  }
  return { move: best, least };
}

// ---------- リングを追いかける ----------
// ボールがリングに重なると、AIは少しずれた所にリングを見る。カメラが動いていないのに付いていくと、絵がずれてネットが揺れたように見えてしまう。
// そこで、違う所に見えたときは、前のコマの絵と比べて、カメラが本当に動いたときだけ付いていく。
// ゆっくり動いたときは絵の違いが小さくて分からないので、続けて同じ所に見えたときも付いていく
const RIM_MOVED = 0.1; // m。これより離れて見えたら、違う所とみる
const SAME_PLACE = 3; // 続けてこの回数見えたら、付いていく

// start：リングの場所、m：1mの長さ（px） → コマごとに呼ぶ (rims, picture) => { rim, small }
// rims：そのコマに見えたリング、picture(rim)：リングが rim にあるとしたときの、まわりの小さい絵
export function followRing(start, m) {
  let rim = start, before = null, aside = [];
  const far = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) > RIM_MOVED * m;
  return (rims, picture) => {
    let small = picture(rim);
    const seen = chooseRim(rims, rim, m);
    if (seen && far(seen, rim)) {
      aside = [...aside.filter((p) => !far(p, seen)), seen];
      const there = picture(seen);
      if (aside.length >= SAME_PLACE || (before && bestShift(there, before).least < bestShift(small, before).least)) {
        rim = { x: seen.x, y: seen.y };
        small = there;
        aside = [];
      }
    } else if (seen) aside = [];
    if (seen || !before) before = small; // 見えなかったコマのあいだに動いたかもしれないので、見えたコマの絵を残しておく
    return { rim, small };
  };
}

// ---------- 動き ----------
// このコマにだけ現れた、ボールくらいの大きさの変化の強さ。前のコマと後のコマの両方と違う所だけを見る。
// 明るさのように、まわり全体が変わった分は引く
const BALL_PX = Math.round(0.2 * PX) / 2, AROUND_PX = Math.round(0.6 * PX) / 2;
export function motion(prev, cur, next) {
  const others = [prev, next].filter(Boolean).map((o) => ({ o, move: bestShift(cur, o).move }));
  if (!others.length) return 0;
  const from = SHIFT, to = N - SHIFT; // 端は、ずらすと相手の絵の外に出るので見ない
  const row = N + 1, sum = new Int32Array(row * row); // 左上からの合計（四角の中の平均をすぐに出すため）
  for (let y = from; y < to; y++) {
    let line = 0;
    for (let x = from; x < to; x++) {
      const i = (y * N + x) * 3;
      let least = 255;
      for (const { o, move } of others) least = Math.min(least, pixelDiff(cur, i, o, i - move));
      line += least;
      sum[(y + 1) * row + x + 1] = sum[y * row + x + 1] + line;
    }
  }
  const mean = (x, y, half) => {
    const x0 = Math.max(from, x - half), x1 = Math.min(to, x + half), y0 = Math.max(from, y - half), y1 = Math.min(to, y + half);
    return (sum[y1 * row + x1] - sum[y0 * row + x1] - sum[y1 * row + x0] + sum[y0 * row + x0]) / ((x1 - x0) * (y1 - y0));
  };
  let top = 0;
  for (let y = from; y < to; y++) for (let x = from; x < to; x++) top = Math.max(top, mean(x, y, BALL_PX) - mean(x, y, AROUND_PX));
  return top;
}

// AIにもう一度見せるコマを選ぶ：動きがあり、しかも直近20秒の中で大きいほうから25%まで
const MIN_MOTION = 12, RECENT_SEC = 20, SHARE = 0.25;
export function createChooser(fps) {
  const recent = [];
  return (value) => {
    recent.push(value);
    if (recent.length > RECENT_SEC * fps + 1) recent.shift();
    if (!(value > MIN_MOTION)) return false;
    return recent.filter((v) => v > value).length < Math.max(fps, recent.length * SHARE);
  };
}

// ---------- ネットの揺れ ----------
const NET_DIFF = 28; // 画素の色がこれより違えば「変わった」
const BALL_R = 0.2 * PX, MIN_BALL = 0.25;

// ネットの場所のうち、1秒前（before）とも1秒後（after）とも変わった所の割合（0〜1）
// balls：そのあたりに見えたボール [x, y, 自信]（リングからの m）。ボールの写った所は除く
export function netSway(cur, before, after, balls) {
  const others = [before, after].map((o) => ({ o, move: bestShift(cur, o).move }));
  const round = balls.filter((b) => b[2] >= MIN_BALL).map(([x, y]) => [CX + x * PX, CY + y * PX]);
  let all = 0, left = 0, moved = 0;
  for (let y = NET.y0; y < NET.y1; y++) {
    for (let x = NET.x0; x < NET.x1; x++) {
      all++;
      if (round.some(([bx, by]) => Math.hypot(x - bx, y - by) <= BALL_R)) continue;
      left++;
      const i = (y * N + x) * 3;
      if (others.every(({ o, move }) => pixelDiff(cur, i, o, i - move) > NET_DIFF)) moved++;
    }
  }
  return moved / (left >= all * 0.3 ? left : all); // ほとんどボールで隠れているときは、残りだけで決めない
}

// ================= コマを順に見ていく =================
// add：コマを1枚ずつ渡す { frame, small, rim, m, look }。look() は、そのコマのリングのまわりを拡大してAIに見せ、
// ボール [[x, y, 自信], …]（動画のpx）を返す。前後のコマと比べるので、1枚あとに呼ぶ
// 分かったことは frame に足す：rb＝拡大で見つけたボール、net＝ネットの揺れ
const MIN_NET = 0.02; // これより小さい揺れは記録しない
export function watchRim({ fps }) {
  const far = Math.max(1, Math.round(fps)); // 1秒
  const choose = createChooser(fps);
  const list = []; // 渡されたコマ（使い終わった絵は捨てる）
  let looked = 0, measured = 0; // 拡大するか決めた枚数・揺れを測った枚数

  const ballsOf = ({ frame, rim, m }) => [...(frame.balls || []), ...(frame.rb || [])].map(([x, y, s]) => [(x - rim.x) / m, (y - rim.y) / m, s]);

  async function lookAgain() {
    const e = list[looked];
    if (choose(motion(list[looked - 1]?.small, e.small, list[looked + 1]?.small))) {
      const found = await e.look();
      if (found.length) e.frame.rb = found;
    }
    e.look = null;
    looked++;
  }
  function measure() {
    const i = measured, before = Math.max(0, i - far), after = Math.min(list.length - 1, i + far);
    if (before < i && after > i) {
      const near = [i, before, after].flatMap((j) => ballsOf(list[j]));
      const v = netSway(list[i].small, list[before].small, list[after].small, near);
      if (v >= MIN_NET) list[i].frame.net = Math.round(v * 1000) / 1000;
    }
    if (i - far >= 0) list[i - far].small = null;
    measured++;
  }

  return {
    async add(entry) {
      list.push(entry);
      if (looked < list.length - 1) await lookAgain();
      while (measured + far < looked) measure();
    },
    async finish() {
      while (looked < list.length) await lookAgain();
      while (measured < list.length) measure();
    },
  };
}
