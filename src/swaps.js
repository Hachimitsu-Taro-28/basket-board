// つなぎ方を良くする①：2人の「ここから先」か「この間だけ」を入れ替えて、不自然さの合計を下げていく（下がらなくなるまで）
// 点数の付け方（s）は link.js の scoring が作る。3人以上が同時に入れ替わった所は、regroup.js が組み直す

export const TEAM = 2.5; // 服の色とチームの食い違い
export const MAX_LOST_SEC = 4; // これより長く見失ったら、つながない
const REACH = 2; // 次に見つかるまでに動ける距離は、足元のぶれ（m）と
const RUN = 6; // 走る速さ（m/秒）の分まで
const SWAP_SEC = 2; // 「この間だけ」入れ替えるのを試す長さ
const CHUNK_SEC = 15; // 先に整える区切りの長さ
const LOOK_MAX = 6; // 見た目で変わる点数の、およその上限（これより悪い入れ替えは調べない）
const DOORS = 40; // 離れた2つの出会いの間を入れ替える手で、調べる出会いの数（多いと遅くなる）

export const min3 = (a, b, c) => (a < b ? (a < c ? a : c) : (b < c ? b : c));

// 人が動ける範囲か
export function canReach(a, b) {
  const dt = b.t - a.t, dx = b.x - a.x, dy = b.y - a.y, r = REACH + RUN * dt;
  return dt <= MAX_LOST_SEC && dx * dx + dy * dy <= r * r;
}

// H の先頭 i 個のあとに、T の j 個目から先をつないだときの、継ぎ目の点数
export function seam(H, i, T, j, s) {
  const a = H[i - 1], b = T[j], next = T[j + 1];
  if (!b) return a ? s.end(a) : 0;
  return (a ? s.link(H[i - 2] || null, a, b) : s.start(b)) + (next ? s.link(a || null, b, next) : 0);
}

// 1人分のつなぎ方。何度も足し直さずに済むよう、先頭からの累計を持っておく
export class Track {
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
export function bestSwap(A, B, s, f0, f1) {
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
export function improve(list, s) {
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
export function swapAll(tracks, s, f0, f1) {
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
