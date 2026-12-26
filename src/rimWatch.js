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
// 小さい絵の中の範囲。リングからの m（x は中心から左右へ、y は下へ）で指す
const area = (x, top, bottom) => ({ x0: Math.round(CX - x * PX), x1: Math.round(CX + x * PX), y0: Math.round(CY + top * PX), y1: Math.round(CY + bottom * PX) });
const NET = area(0.32, 0.05, 0.62);
const SHIFT = 4; // カメラの小さな揺れは、この画素数までずらして合わせる

// 比べる画素を、every px ごとに選ぶ（ネットとその下は、揺れや落ちたボールで変わるので使わない）
function background(every) {
  const list = [];
  for (let y = 6; y < N - 6; y += every) for (let x = 6; x < N - 6; x += every) if (y < NET.y0 - 4 || x < NET.x0 - 12 || x >= NET.x1 + 12) list.push({ x, y, i: (y * N + x) * 3 });
  return list;
}
const FINE = background(2), COARSE = background(4), FIXED = FINE.map(({ i }) => i);
const SHIFTS = [];
for (let dy = -SHIFT; dy <= SHIFT; dy++) for (let dx = -SHIFT; dx <= SHIFT; dx++) SHIFTS.push({ dx, dy });
SHIFTS.sort((a, b) => Math.hypot(a.dx, a.dy) - Math.hypot(b.dx, b.dy));

const level = (p) => FIXED.reduce((sum, i) => sum + p[i] + p[i + 1] + p[i + 2], 0) / (3 * FIXED.length);
const unlike = (a, i, b, j, light) => Math.min(120, Math.abs(a[i] - b[j] - light) + Math.abs(a[i + 1] - b[j + 1] - light) + Math.abs(a[i + 2] - b[j + 2] - light));

// b を何画素ずらすと a にいちばん重なるか → { move: 並びの中での、ずれの数, least: そのときの違いの合計, far: ずらしきっても足りないか }
function bestShift(a, b) {
  const light = level(a) - level(b); // 全体の明るさの違いは、ずれとみない
  let best = 0, least = Infinity, far = false;
  for (const { dx, dy } of SHIFTS) {
    const move = (dy * N + dx) * 3;
    let sum = 0;
    for (let k = 0; k < FIXED.length && sum < least; k++) {
      const i = FIXED[k];
      sum += unlike(a, i, b, i - move, light);
    }
    if (sum < least) { least = sum; best = move; far = Math.max(Math.abs(dx), Math.abs(dy)) === SHIFT; }
  }
  return { move: best, least, far };
}

// 前のコマの絵 b から、カメラが何画素動いたか → { dx, dy }。大きく（MOVE 画素まで）動いても分かるように、粗く合わせてから細かく合わせる
const MOVE = 16;
function cameraMove(a, b) {
  const light = level(a) - level(b);
  const miss = (list, dx, dy) => { // ずらして重ねたときの、1か所あたりの違い（絵の外に出る所は数えない）
    let sum = 0, n = 0;
    for (const { x, y, i } of list) {
      if (x - dx < 0 || x - dx >= N || y - dy < 0 || y - dy >= N) continue;
      sum += unlike(a, i, b, i - (dy * N + dx) * 3, light);
      n++;
    }
    return sum / n;
  };
  const best = (list, from, reach, step) => {
    let top = from, least = miss(list, from.dx, from.dy);
    for (let dy = from.dy - reach; dy <= from.dy + reach; dy += step) for (let dx = from.dx - reach; dx <= from.dx + reach; dx += step) {
      const now = miss(list, dx, dy);
      if (now < least) { least = now; top = { dx, dy }; }
    }
    return top;
  };
  return best(FINE, best(COARSE, { dx: 0, dy: 0 }, MOVE, 2), 1, 1);
}

// ---------- リングを追いかける ----------
// AIは、リングが小さいと見落とし、ボールが重なると少しずれた所に見る。そこで、カメラの動きは、まわりの絵を前のコマと比べて決める。
// 絵より大きく動いたときと、少しずつずれて絵では分からないときは、AIの見た所に合わせる
const RIM_MOVED = 0.1; // m。これより離れて見えたら、違う所とみる
const SAME_PLACE = 3; // 続けてこの回数見えたら、付いていく

// start：リングの場所、m：1mの長さ（px） → コマごとに呼ぶ (rims, picture) => { rim, small }
// rims：そのコマに見えたリング、picture(rim)：リングが rim にあるとしたときの、まわりの小さい絵
export function followRing(start, m) {
  let rim = start, before = null, aside = [];
  const far = (p, q) => Math.hypot(p.x - q.x, p.y - q.y) > RIM_MOVED * m;
  return (rims, picture) => {
    let small = picture(rim);
    const { dx, dy } = before ? cameraMove(small, before) : { dx: 0, dy: 0 };
    if (dx || dy) {
      rim = { x: rim.x + (dx * m) / PX, y: rim.y + (dy * m) / PX };
      small = picture(rim);
    }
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
    before = small;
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
// 画素の色がこれより違えば「変わった」とみる：ネットの白さと背景の差の share 倍（はっきり写っているほど大きい。min〜max の間）
const NET_DIFF = { share: 0.19, min: 12, max: 28 };
const BALL_R = 0.2 * PX; // ボール1つ分の丸（ぼけた分も入れた半径）
const BALL_PART = 1.6; // 丸で除いた所にも揺れはあるので、残った分をこの倍にして、ネット全体の揺れとみる
const MIN_NET = 0.02; // これより小さい揺れは、揺れとみない（記録もしない）
const UNDER = area(0.45, 0.62, 0.9), COVERED = 0.1; // ネットのすぐ下と、そこもこれより多く変わったら、人が前にいるとみる割合

// ネットの場所のうち、1秒前（before）とも1秒後（after）とも変わった所の割合（0〜1）。見えないときは null
// ボールがネットの前を通っただけのこともあるので、ボール1つで説明がつく分は除く。人が下から手を伸ばしているときと、カメラが動いて
// 前後の絵と重ならないときは、分からない
export function netSway(cur, before, after) {
  const others = [before, after].map((o) => ({ o, ...bestShift(cur, o) }));
  if (others.some((q) => q.far)) return null;
  const diff = Math.max(NET_DIFF.min, Math.min(NET_DIFF.max, NET_DIFF.share * Math.min(contrast(before), contrast(after))));
  const changed = (x, y) => others.every(({ o, move }) => pixelDiff(cur, (y * N + x) * 3, o, (y * N + x) * 3 - move) > diff);
  const sway = Math.min(1, BALL_PART * beyondBall(NET, changed));
  return sway >= MIN_NET && beyondBall(UNDER, changed) > COVERED ? null : sway;
}

// ネットの場所の、明るい所と暗い所の差
function contrast(p) {
  const light = [];
  for (let y = NET.y0; y < NET.y1; y++) for (let x = NET.x0; x < NET.x1; x++) light.push((p[(y * N + x) * 3] + p[(y * N + x) * 3 + 1] + p[(y * N + x) * 3 + 2]) / 3);
  light.sort((a, b) => a - b);
  return light[Math.floor(light.length * 0.95)] - light[Math.floor(light.length * 0.05)];
}

// 範囲の中で changed(x, y) が成り立つ所の割合。ボール1つ分の丸を、いちばん減らせる所に置いて、その外だけを数える
function beyondBall({ x0, x1, y0, y1 }, changed) {
  const w = x1 - x0, all = w * (y1 - y0);
  const rows = []; // 行ごとの、左端からの合計（丸の中の数をすぐに出すため）
  for (let y = y0; y < y1; y++) {
    const sum = [0];
    for (let x = x0; x < x1; x++) sum.push(sum.at(-1) + (changed(x, y) ? 1 : 0));
    rows.push(sum);
  }
  const total = rows.reduce((sum, row) => sum + row[w], 0), inside = (x) => Math.max(0, Math.min(w, x - x0));
  let least = total / all;
  for (let cy = y0 - BALL_R; cy < y1 + BALL_R; cy += 2) for (let cx = x0 - BALL_R; cx < x1 + BALL_R; cx += 2) {
    let left = all, moved = total;
    rows.forEach((sum, i) => {
      const dy = y0 + i - cy;
      if (Math.abs(dy) > BALL_R) return;
      const half = Math.sqrt(BALL_R * BALL_R - dy * dy), from = inside(Math.ceil(cx - half)), to = inside(Math.floor(cx + half) + 1);
      left -= to - from;
      moved -= sum[to] - sum[from];
    });
    least = Math.min(least, moved / left);
  }
  return least;
}

// ================= コマを順に見ていく =================
// リングの近く（m）で見えたボールのうち、この自信以上のものを数える。ただし、直前のこの時間（秒）のうち、この割合より多く
// 同じ所（m）に見えていたら、ボールではない（ゴールの板の模様など）
const CLOSE = { x: 2, up: 2.5, down: 1, s: 0.2 }, SAME_SPOT = 0.12, USUAL_SEC = 3, USUAL = 0.3;
export const NET_HIDDEN = -1; // frame.net がこれなら、ネットは見えなかった（人が前にいたなど）

// add：コマを1枚ずつ渡す { frame, small, rim, m, look }。look() は、そのコマのリングのまわりを拡大してAIに見せ、
// ボール [[x, y, 自信], …]（動画のpx）を返す。前後のコマと比べるので、1枚あとに呼ぶ
// busy：リングの近くにボールが来ているか（1秒前までに来ていたか）。ネットが揺れるのは短い間なので、そのときは次のコマとの間も見て、
// 小さい絵を between に渡す
// 分かったことは frame に足す：rb＝拡大で見つけたボール、net＝ネットの揺れ
export function watchRim({ fps }) {
  const far = Math.max(1, Math.round(fps)); // 1秒
  const choose = createChooser(fps);
  const list = []; // 渡されたコマ（使い終わった絵は捨てる）
  let looked = 0, measured = 0; // 拡大するか決めた枚数・揺れを測った枚数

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
      const { small, mid, frame } = list[i];
      const sway = Math.max(...[small, mid].filter(Boolean).map((p) => netSway(p, list[before].small, list[after].small) ?? NET_HIDDEN));
      if (sway === NET_HIDDEN || sway >= MIN_NET) frame.net = Math.round(sway * 1000) / 1000;
    }
    list[i].mid = null;
    if (i - far >= 0) list[i - far].small = null;
    measured++;
  }

  // 見えたボールの、リングからの場所（m）と自信
  const ballsOf = ({ frame, rim, m }) => [...(frame.balls || []), ...(frame.rb || [])].map(([x, y, s]) => ({ x: (x - rim.x) / m, y: (y - rim.y) / m, s }));
  const ballNear = (e, i) => ballsOf(e).some(({ x, y, s }) => {
    if (s < CLOSE.s || Math.abs(x) > CLOSE.x || y < -CLOSE.up || y > CLOSE.down) return false;
    const before = list.slice(Math.max(0, i - Math.round(USUAL_SEC * fps)), i);
    return before.filter((b) => ballsOf(b).some((q) => Math.hypot(q.x - x, q.y - y) < SAME_SPOT)).length < USUAL * USUAL_SEC * fps;
  });

  return {
    async add(entry) {
      list.push(entry);
      if (looked < list.length - 1) await lookAgain();
      while (measured + far < looked) measure();
    },
    busy() {
      const from = Math.max(0, list.length - 1 - far);
      return list.slice(from).some((e, k) => ballNear(e, from + k));
    },
    between(small) { list.at(-1).mid = small; },
    async finish() {
      while (looked < list.length) await lookAgain();
      while (measured < list.length) measure();
    },
  };
}
