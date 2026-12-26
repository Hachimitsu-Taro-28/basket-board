// 選手の追跡：各時刻に見つけた枠のうち、どれとどれが同じ人かを決める（画面には触らない部分）
//
// となりの時刻で近い枠へ順につなぐだけだと、重なって片方が隠れたときに隣の人へ乗り移り、そのまま戻らない。
// そこで、1人分のつなぎ方に「不自然さ」の点数を付け、動画全体の合計がいちばん小さくなるつなぎ方を探す。
//   不自然さ＝動きや体の大きさの急な変化・見失い・コートの途中での出現と消失・服の色とチームの食い違い
//
// 1. 1コマずつ、全員の合計がいちばん小さくなる組み合わせでつなぐ（最初の答え）
// 2. 2人の「ここから先」か「この間だけ」を入れ替えて合計が下がるなら入れ替える。下がらなくなるまで続ける
// 3. 確実にどちらのチームか分かった人と、「無効」に登録した本人の服の色を見本に足し、2 をもう一度（影や照明で色が違って見える人のため）
// 4. 同じチームでも人によって違う、見た目（上着とパンツの色・背の高さ）を手がかりに足し、2 をもう一度
//
// 手直しはここでは使わない。1人直しただけで、ほかの人の印まで変わらないようにするため。
import { packPalette, paletteSim } from './colors.js';

// ---------- 点数の重み（正解を目で付けた中継の動画と、固定カメラの動画で決めた） ----------
const STAND = 0.25; // 止まっていても位置がずれて見える幅（m）
const DRIFT = 0.6; // 予想より1秒間にずれる幅（m）
const FOOT_NOISE = 0.06; // 足元の位置のぶれ（体の高さに対する割合）。遠くの人ほど、奥行きが大きくずれる
const KEEP_MOVING = 0.5; // 直前の動きが続くとみなす割合
const SIZE = 0.12; // 体の大きさの、ふつうの変わり方（割合）
const LOST_START = 0.6; // 見失い始め
const LOST = 1.4; // 見失っている間（1/3秒ごと）
const LOST_HIDDEN = 0.6; // 見失っている間でも、ほかの人の陰にいるはずのとき
const APPEAR = 8; // コートの途中で急に現れる・消える
const APPEAR_EDGE = 2; // コートや画面の端で現れる・消える
const TEAM = 2.5; // 服の色とチームの食い違い
const REF = 1.2; // AIが審判と見分けた人を選手とする・見分けていない人を無効とする
const LOOK = [ // 見た目が違う2つの枠を同じ人とする（1組ごと）。時間が離れた組ほど軽くする（sec 秒ごとに約3分の1）
  { weight: 0.95, sec: 1.5 }, // すぐ前後の見た目。同じ場所・同じ明るさで比べられるので、1組を重く見る
  { weight: 0.027, sec: 40 }, // 長い間の見た目。1組は軽くても、たくさん集まると確かになる（混み合いで服が見えない間も越えられる）
];
const NEAR_NOW = 1; // 手直しで入れ替える所を探すとき、いまから離れる（1秒ごと）

const REACH = 2; // 次に見つかるまでに動ける距離は、足元のぶれ（m）と
const RUN = 6; // 走る速さ（m/秒）の分まで
const MAX_LOST_SEC = 4; // これより長く見失ったら、つながない
const SWAP_SEC = 2; // 「この間だけ」入れ替えるのを試す長さ
const CHUNK_SEC = 15; // 先に整える区切りの長さ
const LEARN_SEC = 7; // 見た目で見分けられるかは、この時間の中の枠どうしで調べる（長いと、入れ替わったままの所が混ざりやすい）
const LOOK_MAX = 6; // 見た目で変わる点数の、およその上限（これより悪い入れ替えは調べない）
const DOORS = 40; // 離れた2つの出会いの間を入れ替える手で、調べる出会いの数（多いと遅くなる）
const TALL_STEP = 0.03; // 背の高さの目盛りの幅（割合。約5cm）
const COLOR_FAR = 32; // 色の違い（0〜40）がこれより大きければ、似ていないとみなす
const TRACK_MARGIN = 2.5; // コートの外側この距離（m）までの人は追う（スローインの選手など）

const min3 = (a, b, c) => (a < b ? (a < c ? a : c) : (b < c ? b : c));
const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const overlap = (a, b) => {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return w > 0 && h > 0 ? w * h : 0;
};

let memo = null; // 手直しのたびにつなぎ直さないよう、前の答えを覚えておく

// → {
//   tracks: [{ pts: [{ fi, di, key, t, x, y, box }], team: 'a' | 'b' | 'ref' | 'none', clear: チームのはっきり度 }],
//   swapPoint: 手直しで、2人をどこから先で入れ替えるかを選ぶ（下の swapPoint）
// }
export function linkPlayers(result, calibration, teams) {
  const people = findPeople(result, calibration);
  const sign = JSON.stringify([teams, people.map((list) => list.map((d) => [d.x, d.y]))]);
  if (memo?.result !== result || memo.sign !== sign) {
    const s = scoring(result, people);
    memo = { result, sign, tracks: link(people, teams, s), swapPoint: (X, Y, now) => swapPoint(X, Y, now, s) };
  }
  return memo;
}

function link(people, teams, s) {
  const all = people.flat();
  let samples = {};
  for (const k of ['a', 'b', 'ref']) samples[k] = (teams[k] || []).map((s) => colorsOf(Array.isArray(s) ? { c: s } : s)); // 古い形（色だけ）にも対応
  const told = new Map(['a', 'b', 'ref'].flatMap((k) => (teams[k] || []).map(({ at }) => [at, k]))); // 登録した本人の枠 → チーム（前の版の記録には、枠がない）
  for (const d of all) d.told = told.get(d.key);
  judgeTeams(all, samples);
  let tracks = improve(firstLinks(people, s), s);
  samples = learnColors(tracks, all, samples);
  if (samples) {
    judgeTeams(all, samples);
    tracks = improve(tracks, s);
  }
  s.look = learnLook(tracks, all, s);
  if (s.look) tracks = improve(tracks, s);
  return tracks.map((pts) => ({ pts, ...teamOf(pts) }));
}

// ---------- 各時刻の人 ----------
function findPeople({ frames, videoW = Infinity }, { videoToCourt }) {
  return frames.map((f, fi) => {
    const list = [];
    f.dets.forEach((det, di) => {
      const [x0, y0, x1, y1] = det.b, h = y1 - y0, foot = { x: (x0 + x1) / 2, y: y1 };
      const p = videoToCourt(foot);
      if (!(x1 > x0 && h > 0) || !p || !isFinite(p.x) || !isFinite(p.y)) return;
      if (p.x < -TRACK_MARGIN || p.x > 15 + TRACK_MARGIN || p.y < -TRACK_MARGIN || p.y > 14 + TRACK_MARGIN) return;
      // 足元が動画の上で横（u）や縦（v）に少しずれたとき、コートの上ではどちらへどれだけずれるか
      // （位置合わせの途中では無限に遠くなることがあるので、5mまでとみなす）
      const shift = (q) => [q.x - p.x, q.y - p.y].map((d) => Math.max(-5, Math.min(5, (d / 4) * FOOT_NOISE * h)) || 0);
      const [ux, uy] = shift(videoToCourt({ x: foot.x + 4, y: foot.y })), [vx, vy] = shift(videoToCourt({ x: foot.x, y: foot.y + 4 }));
      list.push({
        fi, di, key: `${fi}:${di}`, t: f.t, x: p.x, y: p.y, box: det.b, s: det.s || 0, r: !!det.r,
        xx: ux * ux + vx * vx, xy: ux * uy + vx * vy, yy: uy * uy + vy * vy,
        size: Math.log(h) / SIZE,
        tall: Math.log(h / Math.abs(p.w || 1)), // 遠近を直した背の高さ（w は足元の、カメラからの近さ）
        edge: p.x < -1 || p.x > 16 || p.y < -1 || p.y > 14.5 || x0 <= 4 || x1 >= videoW - 4,
        cover: coverOf(det.b, f.dets),
        lost: new Map(),
        ...colorsOf(det),
      });
    });
    return dedupe(list);
  });
}

// AIが同じ人に枠を2つ付けることがあるので、重なった枠は1つにまとめる（自信の高い枠を残す）
function dedupe(list) {
  const kept = [];
  for (const p of [...list].sort((a, b) => b.s - a.s)) {
    const dup = kept.some((k) => {
      const both = overlap(p.box, k.box), a = area(p.box), b = area(k.box);
      // 重なりが大きい、または片方がほぼ中に入っていて足元も近い → 同じ人
      return both / (a + b - both) > 0.55 || (both / Math.min(a, b) > 0.8 && Math.hypot(p.x - k.x, p.y - k.y) < 0.9);
    });
    if (!dup) kept.push(p);
  }
  return kept.sort((a, b) => a.di - b.di);
}

// 胴体が、手前の人にどれだけ隠されているか（0〜1）。隠れていると、手前の人の服の色が写り込む
function coverOf(box, dets) {
  const [x0, y0, x1, y1] = box, w = x1 - x0, h = y1 - y0;
  const torso = [x0 + 0.2 * w, y0 + 0.18 * h, x1 - 0.2 * w, y0 + 0.6 * h];
  let most = 0;
  for (const { b } of dets) if (b !== box && b[3] > y1) most = Math.max(most, overlap(torso, b));
  return most / area(torso);
}

// ---------- 服の色とチーム ----------
function colorsOf({ c, c2, p, p2 }) {
  const palette = (many, one) => many || (one ? [[...one, 100]] : null); // 組み合わせがない古い解析結果は、1色だけとして扱う
  const torso = palette(p, c), shorts = palette(p2, c2);
  return { torso: packPalette(torso || []), torsoColors: torso, shorts: shorts && packPalette(shorts), shortsColors: shorts };
}

// いちばん近い見本との色の違い（0〜40）。見本が多いときは、変わった見本1つに引っぱられないよう近い3つの平均
function colorGap(d, samples) {
  let a = Infinity, b = Infinity, c = Infinity;
  for (const s of samples) {
    let v = 40 * (1 - paletteSim(d.torso, s.torso));
    if (d.shorts && s.shorts) v = 0.6 * v + 0.4 * 40 * (1 - paletteSim(d.shorts, s.shorts));
    if (v < a) { c = b; b = a; a = v; } else if (v < b) { c = b; b = v; } else if (v < c) c = v;
  }
  return samples.length < 8 ? a : (a + b + c) / 3;
}

// 赤・青・無効のそれぞれだとしたときの、服の色との食い違い（bad）を決める
function judgeTeams(all, { a, b, ref }) {
  const ready = a.length > 0 && b.length > 0;
  for (const d of all) {
    const ga = ready ? colorGap(d, a) : 0, gb = ready ? colorGap(d, b) : 0, gr = ready ? colorGap(d, ref) : Infinity;
    const w = 1 - 0.85 * d.cover; // 隠れている人の色は、あてにしない
    const A = Math.min(ga, 30) / 10, B = Math.min(gb, 30) / 10;
    d.sight = w;
    d.unlike = !ready || Math.min(ga, gb, gr) > COLOR_FAR;
    d.bad = (d.r ? [A + REF, B + REF, 0] : [A, B, Math.min(Math.min(A, B) + REF, gr / 10 + 0.3)]).map((v) => v * w);
  }
}

// 1人分の枠から、チームを決める。色を登録した本人がいれば、色がどう見えていても、そのチームにする
function teamOf(pts) {
  const sum = [0, 0, 0];
  let sight = 0, unlike = 0;
  for (const d of pts) {
    for (let k = 0; k < 3; k++) sum[k] += d.bad[k];
    sight += d.sight;
    if (d.unlike) unlike++;
  }
  const order = [0, 1, 2].sort((p, q) => sum[p] - sum[q]);
  const team = ['a', 'b', 'ref'][order[0]];
  return {
    team: pts.find((d) => d.told)?.told ?? (team !== 'ref' && unlike * 2 > pts.length ? 'none' : team),
    clear: (sum[order[1]] - sum[order[0]]) / sight,
  };
}

// 隠れていない服の色を、動画のあちこちの場面から見本に足す。足りなければ null
// 先に「無効」に登録した本人の色を足し（同じ服のほかの人を、チームの見本に入れないため）、次に、確実にどちらのチームか分かった人の色を足す
function learnColors(tracks, all, samples) {
  const clean = (d) => d.cover < 0.1 && d.shorts;
  const pick = (list) => {
    const n = Math.min(list.length, 12);
    return Array.from({ length: n }, (_, i) => list[Math.floor(((i + 0.5) * list.length) / n)]);
  };
  const ignored = tracks.filter((pts) => pts.some((d) => d.told === 'ref')).flatMap((pts) => pts.filter(clean));
  if (ignored.length) {
    samples = { ...samples, ref: [...samples.ref, ...pick(ignored)] };
    judgeTeams(all, samples);
  }
  const found = { a: [], b: [] };
  for (const pts of tracks) {
    if (pts.length < 4) continue;
    const { team, clear } = teamOf(pts);
    if (found[team] && clear >= 0.5) found[team].push(...pts.filter((d) => clean(d) && !d.r));
  }
  if (found.a.length < 8 || found.b.length < 8) return ignored.length ? samples : null;
  return { ...samples, a: [...samples.a, ...pick(found.a)], b: [...samples.b, ...pick(found.b)] };
}

// ---------- つなぎ方の点数 ----------
function scoring({ frames, fps }, people) {
  const last = people.length - 1;
  const boxes = frames.map((f) => f.dets.map((d) => d.b));
  const ends = (d) => (d.edge ? APPEAR_EDGE : APPEAR);

  // a のあと見えなくなって、b で見つかるまでの点数
  function lost(a, b) {
    let cost = a.lost.get(b);
    if (cost !== undefined) return cost;
    cost = LOST_START;
    const box = [0, 0, 0, 0];
    for (let f = a.fi + 1; f < b.fi; f++) {
      const r = (f - a.fi) / (b.fi - a.fi);
      for (let k = 0; k < 4; k++) box[k] = a.box[k] + (b.box[k] - a.box[k]) * r; // この時刻にいるはずの場所
      let most = 0;
      for (const q of boxes[f]) most = Math.max(most, overlap(box, q));
      const hidden = Math.min(1, Math.max(0, (most / area(box) - 0.2) / 0.4));
      cost += ((LOST_HIDDEN * hidden + LOST * (1 - hidden)) * 3) / fps;
    }
    a.lost.set(b, cost);
    return cost;
  }

  return {
    fps,
    frames: people.length,
    look: null,
    start: (d) => (d.fi === 0 ? 0 : ends(d)),
    end: (d) => (d.fi === last ? 0 : ends(d)),
    // a の次が b だとしたときの点数。z は a の1つ前（動きの向きを見る。なければ null）
    link(z, a, b) {
      const dt = b.t - a.t;
      let px = 0, py = 0;
      if (z && a.t - z.t < 1.1) {
        const k = (KEEP_MOVING * Math.min(dt, 0.5)) / (a.t - z.t);
        px = (a.x - z.x) * k;
        py = (a.y - z.y) * k;
      }
      const dx = b.x - a.x - px, dy = b.y - a.y - py, drift = DRIFT * dt, v = STAND * STAND + drift * drift;
      const xx = v + a.xx + b.xx, xy = a.xy + b.xy, yy = v + a.yy + b.yy;
      // 大きく外れても点数が増えすぎない形（まれに急に動いたり、枠が大きくずれたりするため）
      const far = 1 + (yy * dx * dx - 2 * xy * dx * dy + xx * dy * dy) / ((xx * yy - xy * xy) * 3);
      const grow = b.size - a.size;
      const cost = Math.log(far * far * Math.sqrt(far) * (1 + (grow * grow) / 3));
      return b.fi - a.fi > 1 ? cost + lost(a, b) : cost;
    },
  };
}

// 人が動ける範囲か
function canReach(a, b) {
  const dt = b.t - a.t, dx = b.x - a.x, dy = b.y - a.y, r = REACH + RUN * dt;
  return dt <= MAX_LOST_SEC && dx * dx + dy * dy <= r * r;
}

// ---------- 手直し ----------
// X と Y（2人の枠を時刻順に並べたもの。tracks の中の枠）を、now コマ目までのどこから先で入れ替えると、いちばん自然につながるか
function swapPoint(X, Y, now, s) {
  // H の先頭 i 個のあとに、T の j 個目から先をつないだときの、継ぎ目の点数
  const seam = (H, i, T, j) => {
    const a = H[i - 1], b = T[j];
    if (!a || !b) return a ? s.end(a) : b ? s.start(b) : 0;
    const next = T[j + 1] ? s.link(a, b, T[j + 1]) : 0;
    return canReach(a, b) ? s.link(H[i - 2] || null, a, b) + next : s.end(a) + s.start(b) + next;
  };
  let best = now, least = Infinity;
  for (let f = now, x = X.length, y = Y.length; f > X[0].fi; f--) {
    while (x > 0 && X[x - 1].fi >= f) x--;
    while (y > 0 && Y[y - 1].fi >= f) y--;
    if (y === Y.length) continue;
    const worse = seam(X, x, Y, y) + seam(Y, y, X, x) - seam(X, x, X, x) - seam(Y, y, Y, y); // 入れ替えると、どれだけ不自然になるか
    const cost = worse + (NEAR_NOW * (now - f)) / s.fps;
    if (cost < least) { least = cost; best = f; }
  }
  return best;
}

// ---------- 1. 最初の答え ----------
function firstLinks(people, s) {
  const tracks = [];
  let open = [];
  for (const list of people) {
    if (!list.length) continue;
    open = open.filter((pts) => list[0].t - pts[pts.length - 1].t <= MAX_LOST_SEC * 0.6);
    const cost = open.map((pts) => {
      const n = pts.length, a = pts[n - 1], z = n > 1 ? pts[n - 2] : null;
      const bad = [0, 0, 0];
      for (const d of pts.slice(-6)) for (let k = 0; k < 3; k++) bad[k] += d.bad[k];
      const now = min3(...bad);
      return list.map((d) => (canReach(a, d)
        ? s.link(z, a, d) + TEAM * (min3(bad[0] + d.bad[0], bad[1] + d.bad[1], bad[2] + d.bad[2]) - now) - 1.3 * APPEAR
        : 0)); // 0以上なら、つながない方がよい
    });
    const used = new Set();
    for (const [i, j] of assign(cost, open.length, list.length)) {
      open[i].push(list[j]);
      used.add(j);
    }
    list.forEach((d, j) => {
      if (used.has(j)) return;
      const pts = [d];
      tracks.push(pts);
      open.push(pts);
    });
  }
  return tracks;
}

// 合計がいちばん小さくなる組み合わせ（ハンガリー法）。0以上の組は作らない
function assign(cost, n, m) {
  const size = Math.max(n, m), row = new Array(size + 1).fill(0), u = [...row], v = [...row], from = [...row];
  for (let i = 1; i <= size; i++) {
    const least = new Array(size + 1).fill(Infinity), done = new Array(size + 1).fill(false);
    let j0 = 0;
    row[0] = i;
    do {
      done[j0] = true;
      let step = Infinity, j1 = 0;
      for (let j = 1; j <= size; j++) {
        if (done[j]) continue;
        const c = (row[j0] <= n && j <= m ? Math.min(0, cost[row[j0] - 1][j - 1]) : 0) - u[row[j0]] - v[j];
        if (c < least[j]) { least[j] = c; from[j] = j0; }
        if (least[j] < step) { step = least[j]; j1 = j; }
      }
      for (let j = 0; j <= size; j++) {
        if (done[j]) { u[row[j]] += step; v[j] -= step; } else least[j] -= step;
      }
      j0 = j1;
    } while (row[j0]);
    for (; j0; j0 = from[j0]) row[j0] = row[from[j0]];
  }
  const pairs = [];
  for (let j = 1; j <= m; j++) if (row[j] <= n && cost[row[j] - 1][j - 1] < 0) pairs.push([row[j] - 1, j - 1]);
  return pairs;
}

// ---------- 2. 入れ替えて良くする ----------
// 1人分のつなぎ方。何度も足し直さずに済むよう、先頭からの累計を持っておく
class Track {
  constructor(pts, s) {
    const n = pts.length;
    this.pts = pts;
    this.n = n;
    this.links = new Float64Array(n + 1); // links[i]：先頭から i 個の間の、つながりの点数
    this.bad = [0, 1, 2].map(() => new Float64Array(n + 1));
    for (let i = 0; i < n; i++) {
      const d = pts[i], a = i > 0 ? pts[i - 1] : null, z = i > 1 ? pts[i - 2] : null;
      if (a && (d.prev !== a || d.prev2 !== z)) { d.prev = a; d.prev2 = z; d.linkCost = s.link(z, a, d); } // 前と同じ並びなら使い回す
      this.links[i + 1] = this.links[i] + (a ? d.linkCost : 0);
      for (let k = 0; k < 3; k++) this.bad[k][i + 1] = this.bad[k][i] + d.bad[k];
    }
    this.start = s.start(pts[0]);
    this.end = s.end(pts[n - 1]);
    this.body = this.start + this.links[n] + this.end;
    this.team = TEAM * min3(this.bad[0][n], this.bad[1][n], this.bad[2][n]);
    if (s.look) s.look.sum(this);
  }

  // 先頭から i 個の中だけの点数／i 個目から後ろの中だけの点数（継ぎ目の前後にかかる分は除く）
  before(i) { return i > 0 ? this.start + this.links[i] : 0; }
  after(i) { return i < this.n ? this.links[this.n] - this.links[Math.min(this.n, i + 2)] + this.end : 0; }
}

// H の先頭 x 個 → M の m0〜m1 → H の x2 個目から、とつないだときの、間と継ぎ目の点数
// into・back：H から M へ移る・M から H へ戻るつながりの点数（計算ずみ）。limit 以上になると分かったら、そこでやめる
function bridge(H, x, M, m0, m1, x2, into, back, limit, s) {
  const h = H.pts, m = M.pts, a = x > 0 ? h[x - 1] : null, next = x2 < H.n ? h[x2] : null;
  let last = a, cost;
  if (m1 === m0) cost = next ? (a ? s.link(x > 1 ? h[x - 2] : null, a, next) : s.start(next)) : a ? s.end(a) : 0;
  else {
    last = m[m1 - 1];
    cost = into;
    if (m1 - m0 > 1) cost += M.links[m1] - M.links[m0 + 2] + (next ? back : s.end(last));
    if (cost >= limit) return cost;
    if (m1 - m0 > 1) cost += s.link(a, m[m0], m[m0 + 1]);
    else cost += next ? s.link(a, last, next) : s.end(last);
  }
  return cost < limit && next && x2 + 1 < H.n ? cost + s.link(last, next, h[x2 + 1]) : cost;
}

const cuts = []; // 入れ替えの切れ目（作り直しを減らすため、使い回す）

// A と B の、f0〜f1 コマ目のどこかで「ここから先」か「この間だけ」を入れ替える手のうち、いちばん得なもの（得がなければ null）
function bestSwap(A, B, s, f0, f1) {
  const a = A.pts, b = B.pts, { n: na } = A, { n: nb } = B, gap = Math.ceil(MAX_LOST_SEC * s.fps);
  const from = Math.max(1, f0, Math.max(a[0].fi, b[0].fi) - gap);
  const to = Math.min(f1, Math.min(a[na - 1].fi, b[nb - 1].fi) + gap + 1);
  const body = A.body + B.body, team = A.team + B.team, look = s.look, slack = look ? LOOK_MAX : 0;
  const [a0, a1, a2] = A.bad, [b0, b1, b2] = B.bad;
  const ta0 = a0[na], ta1 = a1[na], ta2 = a2[na], tb0 = b0[nb], tb1 = b1[nb], tb2 = b2[nb];

  // 切れ目：A の x 個目・B の y 個目より前と後ろに分ける。入れ替えても人が動ける範囲のものだけ
  let count = 0;
  for (let f = from, x = 0, y = 0, px = -1, py = -1; f <= to; f++) {
    while (x < na && a[x].fi < f) x++;
    while (y < nb && b[y].fi < f) y++;
    if ((x === px && y === py) || (x === 0 && y === 0)) continue;
    px = x; py = y;
    if (x === na && y === nb) break;
    if (x > 0 && y < nb && !canReach(a[x - 1], b[y])) continue;
    if (y > 0 && x < na && !canReach(b[y - 1], a[x])) continue;
    const c = (cuts[count] ||= { f: 0, x: 0, y: 0, a: 0, b: 0, most: 0, rest: 0, looked: false });
    count++;
    c.f = f; c.x = x; c.y = y;
    // a：A の前半の次に B が来る点数、b：その逆
    c.a = y < nb ? (x > 0 ? s.link(x > 1 ? a[x - 2] : null, a[x - 1], b[y]) : s.start(b[y])) : 0;
    c.b = x < na ? (y > 0 ? s.link(y > 1 ? b[y - 2] : null, b[y - 1], a[x]) : s.start(a[x])) : 0;
    // most：この切れ目での動きの点数の得は、多くてもこれだけ。rest：そこから引く、継ぎ目の次のつながりの点数（必要になったら計算する）
    c.most = body - A.before(x) - A.after(x) - B.before(y) - B.after(y) - c.a - c.b;
    c.rest = -1;
    c.looked = false; // 見た目の点数も、必要になったら計算する
  }
  const moveGain = (c) => {
    if (c.rest < 0) {
      const { x, y } = c, la = x > 0 ? a[x - 1] : null, lb = y > 0 ? b[y - 1] : null;
      c.rest = (y < nb ? (y + 1 < nb ? s.link(la, b[y], b[y + 1]) : 0) : la ? s.end(la) : 0)
        + (x < na ? (x + 1 < na ? s.link(lb, a[x], a[x + 1]) : 0) : lb ? s.end(lb) : 0);
    }
    return c.most - c.rest;
  };

  const reach = SWAP_SEC * s.fps;
  let gain = 0.01, best = null;
  // 切れ目 u から w まで（w がなければ、u から先ぜんぶ）を入れ替える手。g は見た目を除いた得
  const consider = (g, u, w, room = slack) => {
    if (look && g + room > gain) g += look.gain(A, B, u, w);
    if (g > gain) { gain = g; best = { x: u.x, y: u.y, x2: w ? w.x : na, y2: w ? w.y : nb }; }
  };
  // 離れた2つの出会いで入れ替わっていた間を、まとめて元に戻す（片方だけ直すと、かえって見た目が食い違うため）
  const doors = look ? meetings(count, moveGain, slack) : [];
  doors.forEach((u, i) => {
    for (const w of doors.slice(i + 1)) {
      if (w.f - u.f <= reach || w.x - u.x < 2 || w.y - u.y < 2) continue;
      const d0 = b0[w.y] - b0[u.y] - a0[w.x] + a0[u.x], d1 = b1[w.y] - b1[u.y] - a1[w.x] + a1[u.x], d2 = b2[w.y] - b2[u.y] - a2[w.x] + a2[u.x];
      const g = team - TEAM * (min3(ta0 + d0, ta1 + d1, ta2 + d2) + min3(tb0 - d0, tb1 - d1, tb2 - d2));
      consider(g + moveGain(u) + moveGain(w), u, w, 2 * slack); // 切れ目が2つなので、動きの損も2つ分まで
    }
  });
  for (let i = 0; i < count; i++) {
    const u = cuts[i], { x, y } = u;
    const d0 = b0[y] - a0[x], d1 = b1[y] - a1[x], d2 = b2[y] - a2[x];
    // ここから先を入れ替える
    const g = team - TEAM * (min3(tb0 - d0, tb1 - d1, tb2 - d2) + min3(ta0 + d0, ta1 + d1, ta2 + d2));
    if (g + u.most + slack > gain) consider(g + moveGain(u), u, null);
    // w までの間だけ入れ替える
    for (let j = i + 1; j < count && cuts[j].f - u.f <= reach; j++) {
      const w = cuts[j], x2 = w.x, y2 = w.y, ma = x2 - x, mb = y2 - y;
      const m0 = b0[y2] - a0[x2] - d0, m1 = b1[y2] - a1[x2] - d1, m2 = b2[y2] - a2[x2] - d2;
      const g2 = team - TEAM * (min3(ta0 + m0, ta1 + m1, ta2 + m2) + min3(tb0 - m0, tb1 - m1, tb2 - m2));
      if (ma > 1 && mb > 1) { // 間が2つ以上あれば、両端の切れ目の得を足すだけでよい
        if (g2 + u.most + w.most + slack > gain) consider(g2 + moveGain(u) + moveGain(w), u, w);
      } else {
        const now = body - A.before(x) - A.after(x2) - B.before(y) - B.after(y2);
        const limit = g2 + now + slack - gain, restB = ma ? u.b : 0; // 新しい点数がこれ以上なら、得にならない
        if ((mb ? u.a : 0) + restB >= limit) continue;
        const ca = bridge(A, x, B, y, y2, x2, u.a, w.b, limit - restB, s);
        if (ca + restB >= limit) continue;
        const cb = bridge(B, y, A, x, x2, y2, u.b, w.a, limit - ca, s);
        if (ca + cb < limit) consider(g2 + now - ca - cb, u, w);
      }
    }
  }
  return best && { ...best, gain, A, B };
}

// 切れ目（cuts の先頭 count 個）を、続いているコマ（＝1回の出会い）ごとに、動きがいちばん自然な1つにしぼる
function meetings(count, moveGain, slack) {
  const best = [];
  let last = -Infinity;
  for (let i = 0; i < count; i++) {
    const c = cuts[i];
    if (c.most <= -slack || moveGain(c) <= -slack) continue;
    if (c.f - last > 1) best.push(c);
    else if (moveGain(c) > moveGain(best[best.length - 1])) best[best.length - 1] = c;
    last = c.f;
  }
  if (best.length <= DOORS) return best;
  return best.sort((p, q) => moveGain(q) - moveGain(p)).slice(0, DOORS).sort((p, q) => p.f - q.f);
}

// 入れ替えるたびに動画全体を見直すと、長い動画でとても遅くなる。
// 先に短い区切りを半分ずつずらしながら整え、最後に全体を見る（そのときには、ほとんど残っていない）
function improve(list, s) {
  let tracks = list.map((pts) => new Track(pts, s));
  const size = Math.round(CHUNK_SEC * s.fps);
  for (let f = 0; f < s.frames; f += Math.ceil(size / 2)) {
    const here = [], rest = [];
    for (const t of tracks) (t.pts[0].fi < f + size && t.pts[t.n - 1].fi >= f ? here : rest).push(t);
    tracks = rest.concat(swapAll(here, s, f, f + size));
  }
  return swapAll(tracks, s, 0, s.frames).map((t) => t.pts);
}

// f0〜f1 コマ目の間の、得な入れ替えがなくなるまで、いちばん得なものから順に入れ替える
function swapAll(tracks, s, f0, f1) {
  let swaps = [];
  const compare = (A, B) => { const m = bestSwap(A, B, s, f0, f1); if (m) swaps.push(m); };
  tracks.forEach((A, i) => { for (let j = i + 1; j < tracks.length; j++) compare(A, tracks[j]); });
  while (swaps.length) {
    const { A, B, x, y, x2, y2 } = swaps.reduce((p, q) => (q.gain > p.gain ? q : p));
    const a = A.pts, b = B.pts;
    const made = [
      a.slice(0, x).concat(b.slice(y, y2), a.slice(x2)),
      b.slice(0, y).concat(a.slice(x, x2), b.slice(y2)),
    ].filter((pts) => pts.length).map((pts) => new Track(pts, s));
    swaps = swaps.filter((m) => m.A !== A && m.A !== B && m.B !== A && m.B !== B);
    tracks = tracks.filter((t) => t !== A && t !== B);
    for (const t of made) {
      for (const o of tracks) compare(t, o);
      tracks.push(t);
    }
  }
  return tracks;
}

// ---------- 4. 同じチームの中での、見た目の違い ----------
// 上着の色・パンツの色・背の高さのそれぞれで、同じ人の枠どうしと、同じチームの別の人の枠どうしの近さがどれだけ違うかを調べ、
// 違いが大きい動画ほど強い手がかりにする（どれも、みんな同じなら使わない → null）
function learnLook(tracks, all, s) {
  const seen = all.filter((d) => d.cover < 0.25);
  const players = tracks.filter((pts) => pts.length >= 4).map((pts) => ({ team: teamOf(pts).team, pts })).filter((p) => p.team !== 'ref');
  const parts = [colorLooks(seen, 'torso'), colorLooks(seen, 'shorts'), heightLooks(seen)].map((looks) => weigh(looks, players)).filter(Boolean);
  // 1つの数字の列につなぐ。違いが大きいものほど強く効くように、強さの分だけ伸ばしておく
  for (const d of all) d.look = null;
  for (const d of seen) {
    if (parts.every(({ looks }) => looks.has(d))) d.look = Float64Array.from(parts.flatMap(({ looks, weight }) => looks.get(d).map((v) => v * Math.sqrt(weight))));
  }
  const size = seen.find((d) => d.look)?.look.length;
  return size ? lookScore(size, parts.reduce((n, p) => n + p.weight * p.middle, 0), s) : null;
}

// 見た目を、足し算だけで比べられる数字の列（長さ1）にする → Map(枠 → 数字の列)
function toLooks(seen, describe) {
  const looks = new Map();
  for (const d of seen) {
    const v = describe(d) || [], n = Math.hypot(...v);
    if (n > 1e-3) looks.set(d, v.map((q) => q / n));
  }
  return looks;
}

// part（torso＝上着・shorts＝パンツ）の色：動画によく出てくる色のそれぞれに、どれだけ似ているか
function colorLooks(seen, part) {
  const bins = new Map();
  for (const d of seen) {
    for (const [l, a, b, w] of d[`${part}Colors`] || []) {
      const key = `${Math.round(l / 30)},${Math.round(a / 15)},${Math.round(b / 15)}`;
      const sum = bins.get(key) || [0, 0, 0, 0];
      [l, a, b].forEach((v, k) => { sum[k] += v * w; });
      sum[3] += w;
      bins.set(key, sum);
    }
  }
  const main = [...bins.values()].sort((p, q) => q[3] - p[3]).slice(0, 12).map(([l, a, b, w]) => packPalette([[l / w, a / w, b / w, 1]]));
  return toLooks(seen, (d) => d[part] && main.map((m) => paletteSim(d[part], m)));
}

// 背の高さ：目盛りのそれぞれに、どれだけ近いか（かがむ・跳ぶなどで1コマごとには大きく変わるが、たくさん集まると見分けられる）
function heightLooks(seen) {
  const all = seen.map((d) => d.tall).sort((a, b) => a - b), at = (r) => all[Math.floor(all.length * r)], marks = [];
  for (let v = at(0.03); v < at(0.97) + TALL_STEP; v += TALL_STEP) marks.push(v);
  return toLooks(seen, (d) => marks.map((m) => Math.exp((((d.tall - m) / TALL_STEP) ** 2) / -2)));
}

// この見た目で、同じチームの人どうしを見分けられるか。weight は強さ、middle は同じ人らしさの境目（見分けられなければ null）
function weigh(looks, players) {
  // 同じ人どうし・別の人どうしの近さの平均とばらつき
  const same = [0, 0, 0], other = [0, 0, 0];
  const add = (to, p, q) => {
    if (Math.abs(p.t - q.t) < 0.6 || Math.abs(p.t - q.t) > LEARN_SEC) return;
    const u = looks.get(p), w = looks.get(q);
    let v = 0;
    for (let m = 0; m < u.length; m++) v += u[m] * w[m];
    to[0]++; to[1] += v; to[2] += v * v;
  };
  const known = players.map(({ team, pts }) => ({ team, pts: pts.filter((d) => looks.has(d)) }));
  known.forEach((P, i) => {
    P.pts.forEach((p, k) => { for (let j = k + 1; j < P.pts.length && P.pts[j].t - p.t <= LEARN_SEC; j++) add(same, p, P.pts[j]); });
    for (const Q of known.slice(i + 1)) {
      if (Q.team !== P.team) continue;
      let k = 0;
      for (const p of P.pts) {
        while (k < Q.pts.length && Q.pts[k].t < p.t - LEARN_SEC) k++;
        for (let j = k; j < Q.pts.length && Q.pts[j].t <= p.t + LEARN_SEC; j++) add(other, p, Q.pts[j]);
      }
    }
  });
  if (same[0] < 30 || other[0] < 30) return null;
  const [ms, mo] = [same, other].map(([n, v]) => v / n), middle = (ms + mo) / 2;
  if (ms <= mo) return null;
  const spread = (same[2] / same[0] - ms * ms + other[2] / other[0] - mo * mo) / 2;
  return { looks, weight: Math.min((ms - mo) / (spread || 1e-9), 3 / (1 - middle + 1e-9)), middle };
}

// 1人分のつなぎ方の中の、すべての枠の組の「同じ人らしさ」（時間が離れた組ほど軽くする）を足す。
// 前からと後ろからの累計を持っておくと、どこで入れ替えても、累計どうしの掛け算だけで得が分かる
function lookScore(size, middle, { fps, frames }) {
  const N = size + 1; // 最後の1つは、見えていた枠の数
  const spans = LOOK.map(({ weight, sec }) => ({
    weight: weight / (fps * fps),
    fade: Float64Array.from({ length: frames + 1 }, (_, n) => Math.exp(-n / (sec * fps))), // n コマ離れたときの重み
  }));
  // pts を first から step ずつ進みながら足していく。i 番目の枠までの累計（その枠の時刻での重み）は、at(i) 行目
  function pile({ pts, n }, fade, first, step, at) {
    const sums = new Float64Array((n + 1) * N);
    for (let k = 0, i = first; k < n; k++, i += step) {
      const { look, fi } = pts[i], to = at(i) * N;
      if (k > 0) {
        const old = fade[Math.abs(fi - pts[i - step].fi)], from = at(i - step) * N;
        for (let m = 0; m < N; m++) sums[to + m] = old * sums[from + m];
      }
      if (!look) continue;
      for (let m = 0; m < size; m++) sums[to + m] += look[m];
      sums[to + size]++;
    }
    return sums;
  }
  // 切れ目 c で A と B を分け、前側どうしの差（before）と後ろ側どうしの差（after）を、切れ目の時刻での重みで持っておく。掛けると、c から先を入れ替えたときの得（all）
  function split(A, B, c) {
    const { f, x, y } = c, length = spans.length * N;
    if (c.before?.length !== length) { c.before = new Float64Array(length); c.after = new Float64Array(length); } // 前と同じ長さなら使い回す（動画が変わると、長さも変わる）
    const { before, after } = c;
    c.looked = true;
    c.all = 0;
    spans.forEach(({ weight, fade }, k) => {
      const pa = A.past[k], pb = B.past[k], ra = A.rest[k], rb = B.rest[k], u = x * N, v = y * N;
      const a = x > 0 ? fade[f - A.pts[x - 1].fi] : 0, b = y > 0 ? fade[f - B.pts[y - 1].fi] : 0;
      const a2 = x < A.n ? fade[A.pts[x].fi - f] : 0, b2 = y < B.n ? fade[B.pts[y].fi - f] : 0;
      for (let m = 0, i = k * N; m < N; m++, i++) {
        before[i] = a * pa[u + m] - b * pb[v + m];
        after[i] = (b2 * rb[v + m] - a2 * ra[u + m]) * weight * (m < size ? 1 : -middle);
        c.all += before[i] * after[i];
      }
    });
  }
  return {
    // 累計を付ける。past[k] の i 行目は先頭から i 個、rest[k] の i 行目は i 個目から後ろ
    sum(tr) {
      tr.past = spans.map(({ fade }) => pile(tr, fade, 0, 1, (i) => i + 1));
      tr.rest = spans.map(({ fade }) => pile(tr, fade, tr.n - 1, -1, (i) => i));
    },
    // A と B の、切れ目 u から w まで（w がなければ、u から先ぜんぶ）を入れ替えたときの得
    gain(A, B, u, w) {
      if (!u.looked) split(A, B, u);
      if (!w) return u.all;
      if (!w.looked) split(A, B, w);
      // u から先と w から先を続けて入れ替えると、間だけの入れ替えになる。どちらでも数えた、u の前と w の後ろの組を除く
      let twice = 0;
      for (let k = 0, i = 0; k < spans.length; k++) {
        let sum = 0;
        for (const end = i + N; i < end; i++) sum += u.before[i] * w.after[i];
        twice += sum * spans[k].fade[w.f - u.f];
      }
      return u.all + w.all - 2 * twice;
    },
  };
}
