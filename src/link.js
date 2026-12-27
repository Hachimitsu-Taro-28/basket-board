// 選手の追跡：各時刻に見つけた枠のうち、どれとどれが同じ人かを決める（画面には触らない部分）
//
// となりの時刻で近い枠へ順につなぐだけだと、重なって片方が隠れたときに隣の人へ乗り移り、そのまま戻らない。
// そこで、1人分のつなぎ方に「不自然さ」の点数を付け、動画全体の合計がいちばん小さくなるつなぎ方を探す。
//   不自然さ＝動きや体の大きさの急な変化・見失い・コートの途中での出現と消失・服の色とチームの食い違い
//
// 1. 1コマずつ、全員の合計がいちばん小さくなる組み合わせでつなぐ（最初の答え）
// 2. 2人の「ここから先」か「この間だけ」を入れ替えて合計が下がるなら入れ替える。下がらなくなるまで続ける（swaps.js）
// 3. 確実にどちらのチームか分かった人と、「無効」に登録した本人の服の色を見本に足し、2 をもう一度（影や照明で色が違って見える人のため）
// 4. 同じチームでも人によって違う、見た目（上着とパンツの色・背の高さ）と、背番号を手がかりに足し、2 をもう一度
// 5. 3人以上が同時に入れ替わった所を、まとめて組み直す（regroup.js）
//
// 手直しはここでは使わない。1人直しただけで、ほかの人の印まで変わらないようにするため。
import { packPalette, paletteSim } from './colors.js';
import { regroup } from './regroup.js';
import { unpackDigits } from './shirtReader.js';
import { cutTwins, findShirts, trimEnds, wornNumbers } from './shirts.js';
import { canReach, improve, leastOf, MAX_LOST_SEC, seam, Track } from './swaps.js';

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
  { weight: 0.035, sec: 40 }, // 長い間の見た目。1組は軽くても、たくさん集まると確かになる（混み合いで服が見えない間も越えられる）
];
const SHIRT = { weight: 0.35, floor: 0.05, other: 0.15 }; // 背番号の食い違いの重さ、読み間違いの割合（これより強くは決めつけない）、どの番号でもない人らしさ
const MOST_CUTS = 60; // 手直しで調べる、入れ替わりの始まりと終わりの候補の数
const SMOOTH = 4; // 元に戻ったとみるのは、そこで入れ替わっても動きの損がこれより小さい所だけ
const NEAR_NOW = 1; // 手直しで入れ替える所を探すとき、いまから離れる（1秒ごと）

const LEARN_SEC = 7; // 見た目で見分けられるかは、この時間の中の枠どうしで調べる（長いと、入れ替わったままの所が混ざりやすい）
const TALL_STEP = 0.03; // 背の高さの目盛りの幅（割合。約5cm）
const COLOR_FAR = 32; // 色の違い（0〜40）がこれより大きければ、似ていないとみなす
const TRACK_MARGIN = 2.5; // コートの外側この距離（m）までの人は追う（スローインの選手など）

const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
const overlap = (a, b) => {
  const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
  return w > 0 && h > 0 ? w * h : 0;
};

let memo = null; // 手直しのたびにつなぎ直さないよう、前の答えを覚えておく

// → {
//   tracks: [{ pts: [{ fi, di, key, t, x, y, box }], team: 'a' | 'b' | 'ref' | 'none', clear: チームのはっきり度, shirt: 背番号（読めなければ null） }],
//   shirts: { a, b } チームごとの、見つかった背番号（小さい順。見つからなければ空）,
//   swapRange: 手直しで、2人の番号がどこからどこまで入れ替わっていたかを探す（下の swapRange）
// }
// quick：5 を省く（チームの色の登録中など、すぐに見せたいとき。長い動画の 5 には数秒かかる）
export function linkPlayers(result, calibration, teams, quick = false) {
  const people = findPeople(result, calibration);
  const sign = JSON.stringify([teams, people.map((list) => list.map((d) => [d.x, d.y]))]);
  if (memo?.result !== result || memo.sign !== sign || (memo.quick && !quick)) {
    const s = scoring(result, people);
    memo = { result, sign, quick, ...link(people, teams, s, quick), swapRange: (...args) => swapRange(...args, s) };
  }
  return memo;
}

function link(people, teams, s, quick) {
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
  s.shirts = findShirts(all);
  if (s.shirts) judgeShirts(all, s.shirts);
  if (s.look || s.shirts) tracks = improve(tracks, s);
  if (!quick) tracks = regroup(tracks, s);
  tracks = cutTwins(trimEnds(tracks, s.fps), s.shirts, (pts) => teamOf(pts).team);
  const list = tracks.map((pts) => ({ pts, ...teamOf(pts) })), { numbers, worn } = wornNumbers(list, s.shirts);
  return { tracks: list.map((c, i) => ({ ...c, shirt: numbers[i] })), shirts: worn };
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
        digits: det.n ? unpackDigits(det.n) : null,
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
    d.who = d.bad.map((v) => v * TEAM);
  }
}

// 「だれか」の候補を、チームだけから、背番号ごと・そのほかの選手・無効に細かく分け、読み取りとの食い違いも足す（who）。
// 1人は1つの番号を着ているので、違う番号に見えた枠が混ざるほど、点数が悪くなる
function judgeShirts(all, { names, of }) {
  const kinds = [...names, { team: 'a' }, { team: 'b' }, { team: 'ref' }];
  for (const d of all) {
    const read = of.get(d), most = read && Math.max(...read.v), team = read && names[read.at].team;
    d.who = kinds.map((k, i) => {
      const color = TEAM * d.bad[['a', 'b', 'ref'].indexOf(k.team)];
      if (!read) return color;
      const like = k.team !== team ? 0 : k.number === undefined ? SHIRT.other : read.v[i - read.at];
      return color + SHIRT.weight * Math.max(0, Math.log((most + SHIRT.floor) / (like + SHIRT.floor)));
    });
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
function scoring({ frames, fps, first = 0 }, people) {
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
    first, // 調べた最初のコマ
    frames: people.length,
    look: null,
    start: (d) => (d.fi === first ? 0 : ends(d)),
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

// ---------- 手直し ----------
// X と Y（2人の枠を時刻順に並べたもの。tracks の中の枠）が、now コマ目には入れ替わっていたとき、どこからどこまで入れ替わっていたとみるのが、いちばん自然か。
// from：これより前からではない、until：このコマの前までに元へ戻っていた（null なら、戻っていないこともある）
// → { f, g }（f コマ目から g コマ目の前まで。g が null なら、最後まで）
function swapRange(X, Y, from, now, until, s) {
  const joint = (H, i, T, j) => {
    const a = H[i - 1], b = T[j];
    if (a && b && !canReach(a, b)) return seam(H, i, T, T.length, s) + seam(H, 0, T, j, s);
    return seam(H, i, T, j, s);
  };
  // f0〜f1 コマ目の切れ目のうち、そこで入れ替わったとしても動きが不自然になりにくいもの。gain：動きの得（たいてい損なので、負の数）
  const cutsIn = (f0, f1, far) => {
    const list = [];
    for (let f = f0, x = 0, y = 0; f <= f1; f++) {
      while (x < X.length && X[x].fi < f) x++;
      while (y < Y.length && Y[y].fi < f) y++;
      if (x === X.length && y === Y.length) break;
      list.push({ f, x, y, looked: false, gain: joint(X, x, X, x) + joint(Y, y, Y, y) - joint(X, x, Y, y) - joint(Y, y, X, x) - far(f) });
    }
    return list.sort((p, q) => q.gain - p.gain).slice(0, MOST_CUTS);
  };
  const starts = cutsIn(from, now, (f) => (NEAR_NOW * (now - f)) / s.fps), ends = cutsIn(now + 1, until ?? s.frames - 1, () => 0).filter((w) => until !== null || w.gain > -SMOOTH);
  const A = X.length && new Track(X, s), B = new Track(Y, s);
  let best = null, most = -Infinity;
  for (const u of starts) {
    for (const w of until === null ? [null, ...ends] : ends) {
      const gain = u.gain + (w ? w.gain : 0) + (A && s.look ? s.look.gain(A, B, u, w) : 0);
      if (gain > most + 0.01) { most = gain; best = { f: u.f, g: w ? w.f : null }; }
    }
  }
  return best ?? { f: now, g: until };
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
      const who = [0, 0, 0];
      for (const d of pts.slice(-6)) for (let k = 0; k < 3; k++) who[k] += d.who[k];
      const now = Math.min(...who);
      return list.map((d) => (canReach(a, d)
        ? s.link(z, a, d) + leastOf(who, d.who) - now - 1.3 * APPEAR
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
  // span 番目の重みで、pts を first から step ずつ進みながら足していく。i 番目の枠までの累計（その枠の時刻での重み）は、at(i) 行目
  function pile({ pts, n }, span, first, step, at) {
    const { fade } = spans[span];
    const sums = new Float64Array((n + 1) * N);
    for (let k = 0, i = first; k < n; k++, i += step) {
      const { look, fi } = pts[i], to = at(i) * N, outside = step > 0 ? pts[i].ahead : pts[i].behind;
      if (k > 0) {
        const old = fade[Math.abs(fi - pts[i - step].fi)], from = at(i - step) * N;
        for (let m = 0; m < N; m++) sums[to + m] = old * sums[from + m];
      }
      if (outside) { // 切り出した区切りの端：外側の枠の分も持っている（regroup.js）
        for (let m = 0; m < N; m++) sums[to + m] += outside[span][m];
        continue;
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
      tr.past = spans.map((_, k) => pile(tr, k, 0, 1, (i) => i + 1));
      tr.rest = spans.map((_, k) => pile(tr, k, tr.n - 1, -1, (i) => i));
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
    // 先頭から i 個の合計（i 個目の時刻での重み）／i 個目から後ろの合計
    ahead: (tr, i) => tr.past.map((sums) => sums.subarray(i * N, (i + 1) * N)),
    behind: (tr, i) => tr.rest.map((sums) => sums.subarray(i * N, (i + 1) * N)),
    // A の先頭から x 個と、B の y 個目から後ろとの、同じ人らしさの合計
    between(A, x, B, y) {
      const far = B.pts[y].fi - A.pts[x - 1].fi;
      let all = 0;
      spans.forEach(({ weight, fade }, k) => {
        const past = A.past[k], rest = B.rest[k], i = x * N, j = y * N;
        let sum = 0;
        for (let m = 0; m < size; m++) sum += past[i + m] * rest[j + m];
        all += (sum - middle * past[i + size] * rest[j + size]) * weight * fade[far];
      });
      return all;
    },
  };
}
