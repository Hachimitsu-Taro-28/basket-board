// 段階④：チーム分けと選手の追跡
//
// 1. どの枠とどの枠が同じ人かと、その人のチーム（a=赤 / b=青 / ref=無効（審判など） / none=不明）は link.js が決める
// 2. その上に、手直しと「1チーム5人まで」を重ねる
// 3. 番号を付け、表示する時刻の位置を前後からなめらかに計算する
//
// 手動で直した内容（edits）は「どの時刻のどの人か」(キー "枚目:何人目") に記録するので、
// 位置合わせを直して計算し直しても消えない。
import { linkPlayers } from './link.js';

const TEAM_SIZE = 5; // コートに出るのは1チーム5人まで
const UNSURE = 0.5; // チームのはっきり度がこれより小さい人は、色で決めきれていない（目で付けた正解では、0.75以上の人に間違いはなかった）
const BOARD_MARGIN = 0.4; // 作戦盤に出すのは、コートの線からこの距離（m）の内側にいるとき
const insideCourt = (x, y, m = BOARD_MARGIN) => x >= -m && x <= 15 + m && y >= -m && y <= 14 + m;
const HOLD_GAP_SEC = 1.0; // 見失っている間も作戦盤にマーカーを残すのは、この時間までの途切れ
// 見失った人がまた見つかったとき、だれの番号に戻すか：前にその番号だった人が、ゆっくり来られて、いなくなったばかりであるほど選ぶ
const COME_BACK = 3; // これより速く（m/秒）動かないと来られないなら、別の人とみて、まだ使っていない番号にする
const GONE_SEC = 30; // 何秒もいなかった番号は、だんだん選びにくくする
const ENTERED = 0.1; // 見えていた間のこの割合より長くコートの中にいた人だけを、選手とみて番号を付ける（外で待っていて、線を少し踏んだだけの人には付けない）
const MIN_SHOW_SEC = 0.6; // これより短くしか見つからなかった人は、見間違いとして出さない
// コートの端（線から edge m 以内）か外で、見えていた時間（合わせて sec 秒以上）のうち share より長く、within m の中から動かない人は、見物の人や係とみる
// （6分の試合では、選手が同じ所にいたのは長くても14秒。見物の人は、ほとんどの時間がこの中だった）
const STILL = { sec: 20, within: 0.5, share: 0.7, edge: 1.5 };
const CUT = { px: 4, share: 0.9 }; // 枠が動画の端（px 以内）で切れている割合が share 以上なら、端に写り込んだだけのものとみる

// 手直しした枠が3分の1以上あれば、その人への手直しとして従う
// （前の版で短く途切れていた所だけを直した記録で、選手まるごとが変わらないように）
function byHand(pts, name) {
  const given = pts.map((p) => p[name]).filter((v) => v != null);
  return given.length * 3 >= pts.length && given.length ? mostCommon(given) : null;
}

// 見物の人・係・棒の見間違いなどのように、コートの端か外で、ほとんど動かないか。
// 線の外にいる人（ゴールのうしろで撮っている人など）と、動画の端で切れたもの（床や靴など）は、短くしか見つからなくても決める
function isStill(pts, { fps, videoW, videoH }) {
  const middle = (k) => pts.map((p) => p[k]).sort((a, b) => a - b)[pts.length >> 1], x = middle('x'), y = middle('y');
  if (pts.filter((p) => Math.hypot(p.x - x, p.y - y) <= STILL.within).length < STILL.share * pts.length) return false;
  const share = (f) => pts.filter(f).length / pts.length;
  if (pts.length >= STILL.sec * fps && !insideCourt(x, y, -STILL.edge)) return true;
  if (!insideCourt(x, y, 0) && share((p) => insideCourt(p.x, p.y, -1)) < ENTERED) return true; // 外から投げ入れたあとで、中に入ってくる選手は除く
  return share(({ box: [x0, , x1, y1] }) => x0 <= CUT.px || x1 >= videoW - CUT.px || y1 >= videoH - CUT.px) >= CUT.share;
}

// 6人以上いるチームからは、色で決めきれていない人だけを、迷いの大きい順に、まだ5人いない反対のチームへ移す
// （色がはっきりした人は、大人数の練習もあるので動かさない）
function limitTeams(chains, frames) {
  const count = { a: new Array(frames).fill(0), b: new Array(frames).fill(0) };
  const inside = (c) => c.pts.filter((p) => insideCourt(p.x, p.y));
  for (const c of chains) if (count[c.team]) for (const p of inside(c)) count[c.team][p.fi]++;
  for (const [from, to] of [['a', 'b'], ['b', 'a']]) {
    const unsure = chains.filter((c) => c.team === from && !c.manualTeam && c.clear < UNSURE).sort((p, q) => p.clear - q.clear);
    for (const c of unsure) {
      const pts = inside(c);
      const over = pts.filter((p) => count[from][p.fi] > TEAM_SIZE && count[to][p.fi] < TEAM_SIZE);
      if (over.length * 2 <= pts.length) continue;
      c.team = to;
      for (const p of pts) { count[from][p.fi]--; count[to][p.fi]++; }
    }
  }
}

// 保存したときに、この人の枠にいちばん多く付いていた番号（同じチームのものだけ。なければ null）
function savedNumber({ team, pts }, saved) {
  const count = {};
  for (const { fi, di } of pts) {
    const mark = saved?.[fi]?.split(',')[di];
    if (mark?.[0] === team) count[mark] = (count[mark] || 0) + 1;
  }
  const [most] = Object.keys(count).sort((p, q) => count[q] - count[p]);
  return most ? Number(most.slice(1)) : null;
}

// 入れ替わりの手直しに合わせて、つながりを組み替える。
// edits の prev は「この枠の人の、ひとつ前の枠はこれ」（null なら、この枠から始まる）。
// アプリの新しい版・位置合わせ・チームの色の直しで、自動のつなぎ方が変わっても使える（もう正しくつながっている所は、組み替えない）
function joinByHand(tracks, edits) {
  if (!Object.values(edits).some((e) => e.prev !== undefined)) return tracks;
  const boxes = new Map(), auto = new Map(); // 枠の名前 → 枠、枠 → 自動でつないだ次の枠
  for (const { pts } of tracks) pts.forEach((p, i) => { boxes.set(p.key, p); auto.set(p, pts[i + 1]); });
  const before = new Map(), after = new Map(); // 手直しでつないだ、前の枠と次の枠
  for (const [key, { prev }] of Object.entries(edits)) {
    const p = boxes.get(key), q = boxes.get(prev);
    if (!p || (prev !== null && !(q?.fi < p.fi))) continue;
    before.delete(after.get(q)); // 同じ枠の続きが2つ記録されていたら、片方だけを使う（下の next が終わらなくなるため）
    before.set(p, q);
    if (q) after.set(q, p);
  }
  for (const [p, q] of alreadyRight(tracks, edits, before, auto)) { before.delete(p); after.delete(q); }
  const next = (p) => {
    if (after.has(p)) return after.get(p);
    // 次の枠が手直しでほかの人へ移っていたら、その人の続きだった枠をもらう（2人の入れ替え）
    let q = auto.get(p);
    while (before.has(q)) q = auto.get(before.get(q));
    return q?.fi > p.fi ? q : undefined;
  };
  const rest = new Set([...boxes.values()].map(next)); // だれかの続きになっている枠
  return tracks.flatMap((c) => c.pts.filter((p) => !rest.has(p)).map((first) => {
    const pts = [];
    for (let p = first; p; p = next(p)) pts.push(p);
    return { ...c, pts };
  }));
}

// 手直しのつなぎ目 [枠, ひとつ前の枠] のうち、自動のつなぎ方のままのほうが、前後の枠に手直しで付いた番号とよく合うもの。
// 自動のつなぎ方が変わると、直した所の数コマ前から正しくつながっていることがあり、そのまま組み替えると、かえって入れ替わってしまう
function alreadyRight(tracks, edits, before, auto) {
  const starts = new Set(), last = new Map(), part = new Map(); // つなぎ目で区切ったひと続きの始まり、枠 → 自動でつないだ前の枠・ひと続き
  for (const [p, q] of before) starts.add(p).add(auto.get(q));
  for (const { pts } of tracks) {
    pts.forEach((p, i) => {
      last.set(p, pts[i - 1]);
      part.set(p, i > 0 && !starts.has(p) ? part.get(pts[i - 1]) : { n: 0, count: {} });
      const { team, label } = edits[p.key] || {}, one = part.get(p);
      if (label == null) return;
      one.n++;
      one.count[team + label] = (one.count[team + label] || 0) + 1;
    });
  }
  // 2つのひと続きの番号が合う割合（0〜1）
  const agree = (p, q) => {
    const a = part.get(p), b = part.get(q);
    if (!a?.n || !b?.n || a === b) return 0;
    return Object.entries(a.count).reduce((sum, [k, n]) => sum + n * (b.count[k] || 0), 0) / (a.n * b.n);
  };
  return [...before].filter(([p, q]) => {
    const a = last.get(p), b = auto.get(q);
    return agree(a, p) + agree(q, b) > (q ? agree(q, p) + agree(a, b) : 0.5);
  });
}

// saved：保存したときの番号（下の numbers が作ったもの）。あれば、なるべく同じ番号を付ける。
// 計算のしかたが新しくなって付く順番が変わっても、開き直したファイルの番号が変わらないようにするため
// quick：つなぎ方をくわしく調べず、早く答えを出す（チームの色の登録中）
export function buildTracks(result, calibration, teams, edits, saved, quick = false) {
  const fps = result.fps;
  const dt = 1 / fps;

  // ---------- 1. 同じ人どうしのつながりに、手直しを重ねる ----------
  const { tracks, swapPoint } = linkPlayers(result, calibration, teams, quick);
  const chains = [], told = new Set([...(teams.a || []), ...(teams.b || [])].map(({ at }) => at)); // told：チームの色を登録した本人の枠
  for (const { pts: found, team, clear } of joinByHand(tracks, edits)) {
    const pts = [];
    for (const { fi, di, key, t, x, y, box } of found) {
      const e = edits[key] || {};
      if (e.hidden) continue;
      pts.push({ fi, di, key, t, box, x: e.x ?? x, y: e.y ?? y, team: e.team, label: e.label, edited: e.x != null, hasEdit: Object.values(e).some((v) => v != null) });
    }
    // 1回しか見つからなかったもの（見間違いが多い）は捨てる。ただし手動で直したものは残す
    if (!pts.length || (pts.length < 2 && !pts[0].hasEdit)) continue;
    const manualTeam = byHand(pts, 'team'), label = byHand(pts, 'label');
    const ignored = label == null && !pts.some((p) => told.has(p.key)) && isStill(pts, result);
    chains.push({
      team: manualTeam ?? (ignored ? 'ref' : team),
      manualTeam: manualTeam != null,
      clear,
      label,
      manualLabel: label != null,
      pts,
      start: pts[0].t,
      end: pts[pts.length - 1].t,
    });
  }
  chains.sort((a, b) => a.start - b.start || a.pts[0].x - b.pts[0].x); // 番号は見つかった順、同時ならコートの左から（計算の途中の都合では変わらない）
  chains.forEach((c, i) => { c.id = i + 1; });
  limitTeams(chains, result.frames.length);

  const minPts = Math.max(3, Math.round(MIN_SHOW_SEC * fps));
  for (const c of chains) {
    c.edited = c.pts.some((p) => p.hasEdit);
    c.entered = c.pts.filter((p) => insideCourt(p.x, p.y)).length >= ENTERED * c.pts.length;
  }
  // とても短くしか見つからなかった人は見間違いとして出さない
  const visible = (c) => c.edited || c.pts.length >= minPts;

  // ---------- 2. 番号を付ける（同じ時間に重ならない範囲で、小さい番号から使い回す）----------
  for (const team of ['a', 'b', 'none']) {
    // コートの外にいる人（ベンチ・待っている人・係など）には番号を付けない
    const list = chains.filter((c) => c.team === team && visible(c) && (c.entered || c.edited));
    const overlaps = (a, b) => a.start <= b.end + 0.5 && a.end >= b.start - 0.5;
    for (const c of list) c.label ??= savedNumber(c, saved);
    // 同じ時間に同じ番号が2人いたら、短いほうの番号を付け直す（手直しでつながり方が変わったとき用。手で付けた番号は、保存した番号より先に残す）
    const kept = [];
    for (const c of [...list].sort((a, b) => b.manualLabel - a.manualLabel || b.pts.length - a.pts.length)) {
      if (c.label == null) continue;
      if (kept.some((o) => o.label === c.label && overlaps(o, c))) { c.label = null; c.manualLabel = false; }
      else kept.push(c);
    }
    for (const c of list) {
      if (c.label != null) continue;
      const busy = (n, margin) => list.some((o) => o !== c && o.label === n && o.start <= c.end + margin && o.end >= c.start - margin);
      // 前にその番号だった人では、なさそうな度合い（まだ使っていない番号は1）
      const doubt = (n) => {
        const before = list.filter((o) => o.label === n && o.end < c.start).sort((p, q) => q.end - p.end)[0];
        if (!before) return 1;
        const a = before.pts[before.pts.length - 1], b = c.pts[0], gap = b.t - a.t;
        return Math.hypot(b.x - a.x, b.y - a.y) / gap / COME_BACK + Math.min(gap / GONE_SEC, 0.9);
      };
      // 同じ番号が続けて別の人に付くと紛らわしいので、0.5秒あける。それで空きがなければ、あけずに使い回す
      const free = (margin) => [1, 2, 3, 4, 5].filter((n) => !busy(n, margin)).sort((p, q) => doubt(p) - doubt(q) || p - q)[0];
      c.label = free(0.5) ?? free(0);
      if (c.label == null) for (c.label = TEAM_SIZE + 1; busy(c.label, 0);) c.label++;
    }
  }

  // 位置のガタつきを少しならす（手動で動かした点はそのまま）
  for (const c of chains) {
    c.sx = c.pts.map((p, i) => (p.edited ? p.x : avg(c.pts, i, 'x')));
    c.sy = c.pts.map((p, i) => (p.edited ? p.y : avg(c.pts, i, 'y')));
  }

  const keyToChain = new Map();
  for (const c of chains) for (const p of c.pts) keyToChain.set(p.key, c);

  // チェーン c の時刻 t の位置（前後の点からなめらかに）
  // held：その時刻には見つかっておらず、前後の位置から推し量っている
  function posAt(c, t) {
    const pts = c.pts;
    let i = 0;
    while (i < pts.length - 1 && pts[i + 1].t <= t) i++;
    const a = pts[i], b = pts[i + 1];
    const near = Math.abs(a.t - t) <= dt * 0.6 || (b && Math.abs(b.t - t) <= dt * 0.6);
    const held = !near && (!b || b.t - a.t > HOLD_GAP_SEC);
    let x = c.sx[i], y = c.sy[i];
    if (i < pts.length - 1 && t > pts[i].t) {
      const r = (t - pts[i].t) / (pts[i + 1].t - pts[i].t);
      x += (c.sx[i + 1] - x) * r;
      y += (c.sy[i + 1] - y) * r;
    }
    return { x, y, held, near };
  }
  // 作戦盤に出すか：コートの中にいる間だけ（作戦盤で動かせる範囲 ±0.5m より少し広く見る）
  const onBoard = (c, p) => insideCourt(p.x, p.y, c.edited ? 0.6 : BOARD_MARGIN);

  const frameAt = (t) => result.frames.reduce((best, f, i) => (Math.abs(f.t - t) < Math.abs(result.frames[best].t - t) ? i : best), 0);
  const sameTeam = (c) => chains.filter((o) => o.team === c.team && o.label != null);

  return {
    chains,
    keyToChain,
    visible,
    // いま付いている番号（コマごとに、枠の順に「a1,b3,,a2」。番号のない枠は空）。ファイルに保存しておく
    numbers: () => result.frames.map(({ dets }, fi) => dets.map((_, di) => {
      const c = keyToChain.get(`${fi}:${di}`);
      return c && visible(c) && c.label != null && c.team !== 'none' ? c.team + c.label : '';
    }).join(',')),
    // 時刻 t より前に出ていた、同じチームのほかの番号（入れ替わりを直すときに選ぶ）。番号のない人（ずっとコートの外）は直せない
    numbersBefore(chain, t) {
      if (chain.label == null) return [];
      const now = frameAt(t);
      const list = sameTeam(chain).filter((c) => c.label !== chain.label && c.pts[0].fi < now);
      return [...new Set(list.map((c) => c.label))].sort((a, b) => a - b);
    },
    // 時刻 t に見えている chain の人が、重なる前は n 番だったとき：直前に重なった所から先だけ、2つの番号を入れ替える
    // → { t: 入れ替える時刻, edits: [[枠, その枠に足す手直し], …] }
    fixSwap(chain, n, t) {
      const boxes = (label) => sameTeam(chain).filter((c) => c.label === label).flatMap((c) => c.pts).sort((a, b) => a.fi - b.fi);
      const found = new Map(tracks.flatMap((c) => c.pts).map((p) => [p.key, p]));
      const X = boxes(n), Y = boxes(chain.label);
      const f = swapPoint(X.map((p) => found.get(p.key)), Y.map((p) => found.get(p.key)), frameAt(t));
      const change = new Map();
      for (const p of X) change.set(p.key, { team: chain.team, label: p.fi < f ? n : chain.label });
      for (const p of Y) change.set(p.key, { team: chain.team, label: p.fi < f ? chain.label : n });
      // f の直前の枠から、もう1人の f 以降の枠へ続くようにする
      for (const [one, other] of [[X, Y], [Y, X]]) {
        const last = one.filter((p) => p.fi < f).pop(), next = other.find((p) => p.fi >= f);
        if (next) change.get(next.key).prev = last?.key ?? null;
      }
      return { t: result.frames[f].t, edits: [...change] };
    },
    // その時刻の動画上の枠（解析した時刻の間は、前後の枠をなめらかにつなぐ）
    boxesAt(t) {
      const out = [];
      for (const c of chains) {
        if (!visible(c)) continue;
        if (t < c.start - dt * 0.6 || t > c.end + dt * 0.6) continue;
        const pts = c.pts;
        let i = 0;
        while (i < pts.length - 1 && pts[i + 1].t <= t) i++;
        const a = pts[i], b = pts[i + 1];
        let box;
        const h = a.box[3] - a.box[1];
        const jump = b && Math.hypot((b.box[0] + b.box[2] - a.box[0] - a.box[2]) / 2, b.box[3] - a.box[3]) > h * 0.9;
        if (b && t > a.t && b.t - a.t <= dt * 1.6 && !jump) { // 大きく飛んだときは、間をすべらせない
          const r = (t - a.t) / (b.t - a.t);
          box = a.box.map((v, k) => v + (b.box[k] - v) * r);
        } else if (Math.abs(t - a.t) <= dt * 0.5) box = a.box;
        else if (b && Math.abs(b.t - t) <= dt * 0.5) box = b.box;
        else continue; // 見つかっていない時間（途切れの間）は枠を出さない
        out.push({ chain: c, box, outside: !onBoard(c, posAt(c, t)) });
      }
      return out;
    },
    // 時刻 t の各選手の位置
    positionsAt(t) {
      const out = [];
      for (const c of chains) {
        if (!visible(c)) continue;
        if (t < c.start - dt * 0.6 || t > c.end + dt * 0.6) continue;
        const { x, y, held, near } = posAt(c, t);
        if (held) continue; // 長く見失っている間は出さない（重なって隠れた人の、古い位置のマーカーが残らないように）
        if (!onBoard(c, { x, y })) continue; // コートの外にいる間は作戦盤に出さない
        out.push({ chain: c, team: c.team, label: c.label, x, y, near });
      }
      // 同じチームのマーカーがほぼ同じ場所に2つあるときは、長く追えている方だけ出す
      out.sort((p, q) => q.chain.pts.length - p.chain.pts.length);
      const kept = [];
      for (const p of out) {
        const dup = p.team !== 'ref' && kept.some((q) => q.team !== 'ref'
          && (q.team === p.team || p.team === 'none')
          && Math.hypot(p.x - q.x, p.y - q.y) < 0.6);
        if (!dup) kept.push(p);
      }
      // 隠れて見えていない人の印は、5人の中に収まるときだけ出す（見つけ直した人の印と二重にならないように）
      const roomFor = (cls) => TEAM_SIZE - kept.filter((p) => p.team === cls && p.near).length;
      const room = { a: roomFor('a'), b: roomFor('b') };
      return kept.filter((p) => p.near || room[p.team] == null || room[p.team]-- > 0);
    },
  };
}

function avg(pts, i, k) {
  let s = 0, n = 0;
  for (let j = i - 1; j <= i + 1; j++) {
    if (j < 0 || j >= pts.length) continue;
    s += pts[j][k]; n++;
  }
  return s / n;
}

function mostCommon(arr) {
  const m = new Map();
  for (const v of arr) m.set(v, (m.get(v) || 0) + 1);
  return [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
}
