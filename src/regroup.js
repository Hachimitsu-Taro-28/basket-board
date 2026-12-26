// つなぎ方を良くする②：混み合った所を組み直す
//
// 2人ずつの入れ替え（swaps.js）だけだと、3人がぐるっと入れ替わった所で止まってしまう（どの2人を入れ替えても、いったん悪くなるため）。
// そこで、動画を短い区切りに分けて、次の2つを試す。
//   1. ある時刻で全員を前と後ろに切り、合計がいちばん小さくなる組み合わせにつなぎ直す（何人の入れ替わりでも、1回で決まる）
//   2. わざと損な入れ替えを1つしてから、もう1つか2つ手を続けると、合わせて得になるものを探す（少しずつ違う時刻に入れ替わったとき）
import { bestSwap, canReach, MAX_LOST_SEC, min3, swapAll, TEAM, Track } from './swaps.js';

const PART_SEC = 30; // 1つの区切りの長さ
const AROUND_SEC = 3; // わざと入れ替えた時刻の前後で、続きの手を探す長さ
const FORCED = 25; // わざとする入れ替えの損の上限
const FORCED_MOVE = 12; // そのうち、動きの不自然さの分の上限（ありえない動きは試さない）
const MORE = 2; // 続ける手の数
const GIVE_UP = 10; // 手を続けても、損がまだこれより大きければあきらめる

// → 良くなったつなぎ方（1人分の枠を時刻順に並べたものの一覧）
export function regroup(list, s) {
  const size = Math.round(PART_SEC * s.fps), around = Math.round(AROUND_SEC * s.fps);
  let tracks = list.map((pts) => new Track(pts, s));
  for (let f0 = 0, last = false; !last; f0 += size - 2 * around) {
    const f1 = Math.min(s.frames, f0 + size), here = [], rest = [];
    last = f1 === s.frames;
    for (const t of tracks) (t.pts[t.n - 1].fi >= f0 && t.pts[0].fi < f1 ? here : rest).push(t);
    // 区切りの端に近い所は、となりの区切りで調べる
    const better = regroupPart(here.map((t) => cutPart(t, f0, f1, s)), s, { f0, f1, from: f0 ? f0 + around : 1, to: last ? f1 : f1 - around, around });
    if (better) tracks = rest.concat(better.map((t) => new Track(backToWhole(t), s)));
  }
  return swapAll(tracks, s, 0, s.frames).map((t) => t.pts); // 区切りをまたぐ所が残っていれば直す
}

// p の、f コマ目以降の最初の枠は何番目か
function indexAt(p, f) {
  let lo = 0, hi = p.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (p[m].fi < f) lo = m + 1; else hi = m;
  }
  return lo;
}

// ---------- 区切りの切り出し ----------
// f0〜f1 コマ目とその前後2枠だけを切り出す。いちばん端の枠に、その外側の枠の分（色の食い違いと見た目の合計）も持たせるので、
// 切り出した中だけの計算で、動画全体の点数の変わり方が分かる
function cutPart(t, f0, f1, s) {
  const i = Math.max(0, indexAt(t.pts, f0) - 2), j = Math.min(t.n, indexAt(t.pts, f1) + 2), pts = t.pts.slice(i, j), n = pts.length;
  const bad = (from, to) => t.bad.map((sum) => sum[to] - sum[from]);
  const own = { prev: undefined, lost: new Map() }; // 計算の覚えは、元の枠と分ける
  if (i > 0) pts[0] = { ...pts[0], ...own, head: { t, i }, bad: bad(0, i + 1), ahead: s.look?.ahead(t, i + 1) };
  if (j < t.n) pts[n - 1] = { ...pts[n - 1], ...own, tail: { t, j }, bad: bad(n === 1 ? 0 : j - 1, t.n), behind: s.look?.behind(t, j - 1) };
  return new Track(pts, s);
}
function backToWhole({ pts, n }) {
  const { head } = pts[0], { tail } = pts[n - 1];
  const inside = pts.map((d) => (d.head ? d.head.t.pts[d.head.i] : d.tail ? d.tail.t.pts[d.tail.j - 1] : d));
  return [...(head ? head.t.pts.slice(0, head.i) : []), ...inside, ...(tail ? tail.t.pts.slice(tail.j) : [])];
}

// ---------- 1つの区切り ----------
// from〜to：わざと入れ替えてみる時刻。良くならなければ null
function regroupPart(tracks, s, { f0, f1, from, to, around }) {
  if (tracks.length < 2) return null;
  const matcher = new Matcher(s), pairs = new Map(); // pairs：2人の組 → わざと入れ替える手（2人とも変わらなければ使い回す）
  const tidy = (list) => swapAll(list, s, f0 + 1, f1 - 1);
  let changed = false;

  // 1. どの時刻で切っても、つなぎ直して得にならなくなるまで
  const rematchAll = () => {
    for (let again = true; again;) {
      again = false;
      for (let f = f0 + 1; f < f1; f++) {
        matcher.seat(tracks);
        const m = matcher.rematch(tracks, f);
        if (!m) continue;
        tracks = tidy([...m.rest, ...m.made]);
        again = changed = true;
      }
    }
  };
  rematchAll();

  // 2. わざと入れ替えて、続きの手を探す。損の小さいものから
  for (;;) {
    matcher.seat(tracks);
    const list = [];
    tracks.forEach((A, i) => {
      if (!pairs.has(A)) pairs.set(A, new Map());
      for (const B of tracks.slice(i + 1)) {
        const known = pairs.get(A);
        if (!known.has(B)) known.set(B, forcedSwaps(A, B, s, from, to));
        list.push(...known.get(B));
      }
    });
    let found = null;
    for (const m of list.sort((p, q) => q.gain - p.gain)) {
      if (m.tried) continue;
      m.tried = true;
      found = follow(tracks, m, s, matcher, Math.max(f0 + 1, m.f - around), Math.min(f1 - 1, m.f + around));
      if (found) break;
    }
    if (!found) return changed ? tracks : null;
    changed = true;
    tracks = tidy(found);
    rematchAll();
  }
}

// わざと m の入れ替えをしてから、f0〜f1 コマ目の間で、いちばん得な手を MORE 回まで続ける。合わせて得になれば、そのつなぎ方
function follow(tracks, m, s, matcher, f0, f1) {
  let rest = tracks.filter((t) => t !== m.A && t !== m.B), made = exchange(m, s), sum = m.gain;
  const near = Math.ceil(MAX_LOST_SEC * s.fps);
  for (let k = 0; k < MORE; k++) {
    let best = null;
    const all = [...rest, ...made];
    for (const t of made) {
      for (const o of rest) {
        if (o.pts[0].fi > f1 + near || o.pts[o.n - 1].fi < f0 - near) continue;
        const swap = bestSwap(t, o, s, f0, f1);
        if (swap && !(swap.gain <= best?.gain)) best = swap;
      }
    }
    for (let f = f0; f <= f1; f++) {
      if (k === 0 && f === m.f) continue; // わざと入れ替えた所で切ると、元に戻るだけ
      const match = matcher.rematch(all, f);
      if (match && Math.abs(sum + match.gain) > 0.01 && !(match.gain <= best?.gain)) best = match;
    }
    if (!best) return null;
    sum += best.gain;
    if (sum < -GIVE_UP) return null;
    rest = best.rest || all.filter((t) => t !== best.A && t !== best.B);
    made = best.made || exchange(best, s);
    if (sum > 0.01) return [...rest, ...made];
  }
  return null;
}

// A の x〜x2 と B の y〜y2 を入れ替える（x2・y2 がなければ、そこから先ぜんぶ）
function exchange({ A, B, x, y, x2 = A.n, y2 = B.n }, s) {
  const a = A.pts, b = B.pts;
  return [
    [...a.slice(0, x), ...b.slice(y, y2), ...a.slice(x2)],
    [...b.slice(0, y), ...a.slice(x, x2), ...b.slice(y2)],
  ].filter((pts) => pts.length).map((pts) => new Track(pts, s));
}

// H の先頭 i 個のあとに、T の j 個目から先をつないだときの、継ぎ目の点数
function seam(H, i, T, j, s) {
  const a = H.pts[i - 1], b = T.pts[j], next = T.pts[j + 1];
  if (!b) return a ? s.end(a) : 0;
  return (a ? s.link(H.pts[i - 2] || null, a, b) : s.start(b)) + (next ? s.link(a || null, b, next) : 0);
}

// A と B の「ここから先」を入れ替える手のうち、損が大きすぎないもの。続いているコマ（1回の出会い）ごとに、いちばんましな1つ
function forcedSwaps(A, B, s, from, to) {
  const a = A.pts, b = B.pts, gap = Math.ceil(MAX_LOST_SEC * s.fps), out = [];
  const first = Math.max(from, a[0].fi - gap, b[0].fi - gap), end = Math.min(to, a[A.n - 1].fi + gap + 2, b[B.n - 1].fi + gap + 2);
  let last = -Infinity;
  for (let f = first, x = 0, y = 0, px = -1, py = -1; f < end; f++) {
    while (x < A.n && a[x].fi < f) x++;
    while (y < B.n && b[y].fi < f) y++;
    if ((x === px && y === py) || (x === 0 && y === 0)) continue;
    if (x === A.n && y === B.n) break;
    px = x; py = y;
    if (x > 0 && y < B.n && !canReach(a[x - 1], b[y])) continue;
    if (y > 0 && x < A.n && !canReach(b[y - 1], a[x])) continue;
    let gain = seam(A, x, A, x, s) + seam(B, y, B, y, s) - seam(A, x, B, y, s) - seam(B, y, A, x, s);
    if (gain < -FORCED_MOVE) continue;
    const d = [0, 1, 2].map((k) => B.bad[k][B.n] - B.bad[k][y] - A.bad[k][A.n] + A.bad[k][x]); // 入れ替えると、A の色の食い違いがどれだけ増えるか
    gain += A.team + B.team - TEAM * (min3(...d.map((v, k) => A.bad[k][A.n] + v)) + min3(...d.map((v, k) => B.bad[k][B.n] - v)));
    if (gain < -FORCED) continue;
    if (s.look) gain += s.look.gain(A, B, { f, x, y, looked: false });
    if (gain < -FORCED) continue;
    if (f - last > 1) out.push({ A, B, x, y, f, gain, tried: false });
    else if (gain > out[out.length - 1].gain) out[out.length - 1] = { A, B, x, y, f, gain, tried: false };
    last = f;
  }
  return out;
}

// ---------- 全員のつなぎ直し ----------
class Matcher {
  constructor(s) {
    this.s = s;
    this.gap = Math.ceil(MAX_LOST_SEC * s.fps);
    this.seats = 0;
    this.tables = []; // tables[f][前の人の席 * seats + 後ろの人の席]：f コマ目で2人をつないだ点数（NaN＝まだ計算していない）
    this.cost = new Float64Array(0);
  }

  // いまのつなぎ方の人に席を割り当て、点数を使い回せるようにする（席が空いて別の人が座ったら、その席の点数は消す）
  seat(tracks) {
    if (tracks.length > this.seats) {
      this.seats = tracks.length + 6;
      this.tables = [];
      for (const t of tracks) t.seat = undefined;
    }
    const n = this.seats, taken = new Set(tracks.map((t) => t.seat));
    let free = 0;
    for (const t of tracks) {
      if (t.seat !== undefined) continue;
      while (taken.has(free)) free++;
      taken.add(free);
      t.seat = free;
      for (const table of this.tables) {
        if (table) for (let i = 0; i < n; i++) table[free * n + i] = table[i * n + free] = NaN;
      }
    }
  }

  // f コマ目で全員を切り、いちばん良い組み合わせにつなぐ。得になれば { gain, made: 新しくできた人, rest: 変わらない人 }、ならなければ null
  rematch(tracks, f) {
    const { s, gap } = this, heads = [], tails = [];
    for (const t of tracks) {
      const x = indexAt(t.pts, f), before = t.pts[x - 1], after = t.pts[x];
      const a = before && f - before.fi <= gap ? before : null, b = after && after.fi - f < gap ? after : null;
      if (before && after && !(a && b)) continue; // 長く見失っている途中では切らない
      if (a) heads.push({ t, x, a, z: t.pts[x - 2] || null, bad: t.bad.map((sum) => sum[x]), mate: b ? tails.length : -1 });
      if (b) tails.push({ t, x, b, next: t.pts[x + 1] || null, bad: t.bad.map((sum) => sum[t.n] - sum[x]), alone: !a });
    }
    const nh = heads.length, nt = tails.length, n = Math.max(nh, nt);
    if (!nh || !nt || nh + nt < 3) return null;
    // つながないとき：前の人はここで消え、後ろの人はここで現れる
    for (const h of heads) h.cost = s.end(h.a) + TEAM * min3(...h.bad);
    for (const q of tails) q.cost = s.start(q.b) + (q.next ? s.link(null, q.b, q.next) : 0) + TEAM * min3(...q.bad);

    if (this.cost.length < n * n) this.cost = new Float64Array(n * n);
    const { cost } = this, joined = new Uint8Array(n * n), table = (this.tables[f] ??= new Float64Array(this.seats ** 2).fill(NaN));
    let gain = 0; // いまの合計から、いちばん良い合計を引く
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        const h = heads[i], q = tails[j];
        let c = (h ? h.cost : 0) + (q ? q.cost : 0);
        if (h && q) {
          const at = h.t.seat !== undefined && q.t.seat !== undefined ? h.t.seat * this.seats + q.t.seat : -1;
          let one = at < 0 ? NaN : table[at];
          if (Number.isNaN(one)) one = this.join(h, q);
          if (at >= 0) table[at] = one;
          if (h.mate === j) gain += one;
          if (one < c) { c = one; joined[i * n + j] = 1; }
        }
        cost[i * n + j] = c;
      }
    }
    for (const h of heads) if (h.mate < 0) gain += h.cost;
    for (const q of tails) if (q.alone) gain += q.cost;
    const to = assignAll(cost, n);
    for (let i = 0; i < n; i++) gain -= cost[i * n + to[i]];
    if (!(gain > 0.01)) return null;

    const parts = [], gone = new Set(), taken = new Set();
    heads.forEach((h, i) => {
      const j = joined[i * n + to[i]] ? to[i] : -1;
      taken.add(j);
      if (j === h.mate) return;
      parts.push(j < 0 ? h.t.pts.slice(0, h.x) : [...h.t.pts.slice(0, h.x), ...tails[j].t.pts.slice(tails[j].x)]);
      gone.add(h.t);
      if (j >= 0) gone.add(tails[j].t);
    });
    tails.forEach((q, j) => { if (!taken.has(j) && !q.alone) parts.push(q.t.pts.slice(q.x)); });
    return { gain, made: parts.map((pts) => new Track(pts, s)), rest: tracks.filter((t) => !gone.has(t)) };
  }

  // 前の人 h に後ろの人 q をつないだときの、継ぎ目・色の食い違い・見た目の点数
  join(h, q) {
    const { s } = this, one = h.t === q.t;
    if (!one && !canReach(h.a, q.b)) return Infinity;
    const cost = s.link(h.z, h.a, q.b) + (q.next ? s.link(h.a, q.b, q.next) : 0)
      + TEAM * min3(h.bad[0] + q.bad[0], h.bad[1] + q.bad[1], h.bad[2] + q.bad[2]);
    return s.look ? cost - s.look.between(h.t, h.x, q.t, q.x) : cost;
  }
}

// n 人と n 人の、合計がいちばん小さくなる組み合わせ（ハンガリー法）→ to[i]：i 人目の相手
function assignAll(cost, n) {
  const u = new Float64Array(n + 1), v = new Float64Array(n + 1), row = new Int32Array(n + 1), from = new Int32Array(n + 1), to = new Int32Array(n);
  for (let i = 1; i <= n; i++) {
    const least = new Float64Array(n + 1).fill(Infinity), done = new Uint8Array(n + 1);
    let j0 = 0;
    row[0] = i;
    do {
      done[j0] = 1;
      let step = Infinity, j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (done[j]) continue;
        const c = cost[(row[j0] - 1) * n + j - 1] - u[row[j0]] - v[j];
        if (c < least[j]) { least[j] = c; from[j] = j0; }
        if (least[j] < step) { step = least[j]; j1 = j; }
      }
      for (let j = 0; j <= n; j++) {
        if (done[j]) { u[row[j]] += step; v[j] -= step; } else least[j] -= step;
      }
      j0 = j1;
    } while (row[j0]);
    for (; j0; j0 = from[j0]) row[j0] = row[from[j0]];
  }
  for (let j = 1; j <= n; j++) to[row[j] - 1] = j - 1;
  return to;
}
