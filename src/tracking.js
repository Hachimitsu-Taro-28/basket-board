// 段階④：チーム分けと選手の追跡
//
// 1. 各時刻で見つけた人を、服の色でチーム（a=赤 / b=青 / ref=無効（審判など） / none=不明）に分ける
// 2. となりの時刻どうしで「近くにいる同じチームの人」をつないで、1人ずつの動き（トラック）にする
// 3. 途切れたトラックを、つじつまが合えばつなぎ直す（チェーン）
// 4. 番号を付け、表示する時刻の位置を前後からなめらかに計算する
//
// 手動で直した内容（edits）は「どの時刻のどの人か」(キー "枚目:何人目") に記録するので、
// 位置合わせを直して計算し直しても消えない。
import { paletteDist } from './colors.js';

const MAX_SPEED = 9; // 人が走る速さの上限（m/秒）
const KEEP_MISSING_SEC = 1.0; // 見失ってもこの時間はトラックを残す
const STITCH_GAP_SEC = 2.5; // この時間以内の途切れはつなぎ直す
const UNKNOWN_COLOR_DIST = 32; // 登録したどの色からもこれ以上違えば「不明」

// 登録した見本の形：{ c: 胴体の色, c2: パンツの色 }（古い形の「色だけ」にも対応）
const sampleOf = (s) => (Array.isArray(s) ? { c: s } : s);
// 色の組み合わせ（なければ1色だけの組み合わせとして扱う）
const pal = (p, c) => p || (c ? [[...c, 100]] : null);

const SURE_MARGIN = 8; // 1番近いチームと2番目のチームの色の差がこれ以上なら「はっきりしている」

// 人（胴体の色 c と、あればパンツの色 c2）を、いちばん近い見本のチームに分ける
// sure：2番目に近いチームとの差が大きい（ボールや影で服が隠れていない）とき true
export function classifyDetail(det, teams) {
  if (!det || !det.c) return { cls: 'none', sure: false };
  const dist = {};
  for (const k of ['a', 'b', 'ref']) {
    dist[k] = Infinity;
    for (const raw of teams[k] || []) {
      const s = sampleOf(raw);
      let d = paletteDist(pal(det.p, det.c), pal(s.p, s.c));
      // パンツの色も比べる（白いユニフォームと、灰色のシャツ＋黒いズボンの審判を見分けやすくなる）
      const dp2 = pal(det.p2, det.c2), sp2 = pal(s.p2, s.c2);
      if (dp2 && sp2) d = 0.6 * d + 0.4 * paletteDist(dp2, sp2);
      dist[k] = Math.min(dist[k], d);
    }
  }
  const order = ['a', 'b', 'ref'].sort((p, q) => dist[p] - dist[q]);
  if (dist[order[0]] > UNKNOWN_COLOR_DIST) return { cls: 'none', sure: false };
  return { cls: order[0], sure: dist[order[1]] - dist[order[0]] >= SURE_MARGIN, gap: Math.abs(dist.a - dist.b) };
}
export function classify(det, teams) {
  return classifyDetail(det, teams).cls;
}

// コートに出るのは1チーム5人まで。ある時刻に6人以上いたら、色がはっきりしない人だけを、
// 迷いの大きい順に、まだ5人いない反対のチームへ移す（色がはっきりした人は、大人数の練習もあるので動かさない）
const TEAM_SIZE = 5;
function limitTeams(list) {
  const count = (cls) => list.filter((d) => d.cls === cls && insideCourt(d.x, d.y)).length;
  for (const [from, to] of [['a', 'b'], ['b', 'a']]) {
    const unsure = list.filter((d) => d.cls === from && !d.sure && !d.manualTeam && d.gap != null && insideCourt(d.x, d.y)).sort((p, q) => p.gap - q.gap);
    while (unsure.length && count(from) > TEAM_SIZE && count(to) < TEAM_SIZE) unsure.shift().cls = to;
  }
  return list;
}

const TRACK_MARGIN = 2.5; // コートの外側この距離（m）までの人は追う（スローインの選手など）。作戦盤に出すのはコートの中にいる間だけ
const BOARD_MARGIN = 0.4; // 作戦盤に出すのは、コートの線からこの距離（m）の内側にいるとき
const insideCourt = (x, y, m = BOARD_MARGIN) => x >= -m && x <= 15 + m && y >= -m && y <= 14 + m;
// 違うチームの2人（審判と選手など）が重なって枠が1つしかないとき、2人の「その枠らしさ」の差が
// これより小さければ、どちらにも付けずに、離れてから決め直す（入れ替わらないように）
const OVERLAP_MARGIN = 1.5;
const HOLD_GAP_SEC = 1.0; // 見失っている間も作戦盤にマーカーを残すのは、この時間までの途切れ
const MIN_SHOW_SEC = 0.6; // これより短くしか見つからなかった人は、見間違いとして出さない
const known = (c) => c === 'a' || c === 'b' || c === 'ref';

function majorityTeam(votes) {
  let best = 'none', n = 0;
  for (const k of ['a', 'b', 'ref']) if ((votes[k] || 0) > n) { n = votes[k]; best = k; }
  return best;
}

// AIが同じ人に枠を2つ付けることがあるので、重なった枠は1つにまとめる
// （手直しした枠 → 自信の高い枠 の順に残す）
function dedupe(list) {
  const area = (b) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const sorted = [...list].sort((p, q) => (q.hasEdit - p.hasEdit) || ((q.s || 0) - (p.s || 0)));
  const kept = [];
  for (const p of sorted) {
    const dup = kept.some((k) => {
      const a = p.box, b = k.box;
      const iw = Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
      const ih = Math.min(a[3], b[3]) - Math.max(a[1], b[1]);
      if (iw <= 0 || ih <= 0) return false;
      const inter = iw * ih;
      const iou = inter / (area(a) + area(b) - inter);
      const contain = inter / Math.min(area(a), area(b));
      const dist = Math.hypot(p.x - k.x, p.y - k.y);
      // 重なりが大きい、または片方がほぼ中に入っていて足元も近い → 同じ人
      return iou > 0.55 || (contain > 0.8 && dist < 0.9);
    });
    if (!dup) kept.push(p);
  }
  return kept.sort((p, q) => p.di - q.di);
}

export function buildTracks(result, calibration, teams, edits) {
  const fps = result.fps;
  const dt = 1 / fps;
  const teamsReady = teams.a.length > 0 && teams.b.length > 0;

  // ---------- 1. 各時刻の人（コートの中だけ）----------
  const frames = result.frames.map((f, fi) => {
    const list = [];
    f.dets.forEach((d, di) => {
      const key = `${fi}:${di}`;
      const e = edits[key] || {};
      if (e.hidden) return;
      let x, y;
      if (e.x != null) { x = e.x; y = e.y; } else {
        const [x0, , x1, y1] = d.b;
        const p = calibration.videoToCourt({ x: (x0 + x1) / 2, y: y1 });
        if (!p || !isFinite(p.x) || !isFinite(p.y)) return;
        if (!insideCourt(p.x, p.y, TRACK_MARGIN)) return;
        x = p.x; y = p.y;
      }
      // AIが審判と見分けた人は「無効」。1コマだけの見間違いもあるので、はっきりしない色と同じ軽い票にする
      const cd = e.team ? { cls: e.team, sure: true } : d.r ? { cls: 'ref', sure: false } : teamsReady ? classifyDetail(d, teams) : { cls: 'none', sure: false };
      const cls = cd.cls;
      list.push({ fi, di, key, t: f.t, x, y, cls, sure: cd.sure, gap: cd.gap, manualTeam: !!e.team, label: e.label, edited: e.x != null, hasEdit: Object.keys(e).length > 0, s: d.s, box: d.b });
    });
    return limitTeams(dedupe(list));
  });

  // ---------- 2. となりの時刻どうしをつなぐ ----------
  // 色の票：手動で決めた＝100票、はっきりした色＝1票、はっきりしない色＝0.3票
  const vote = (d) => (d.manualTeam ? 100 : d.sure ? 1 : 0.3);
  // トラックのチームがはっきりしているか（いちばん多い色が、2番目の倍以上の票）
  const trackSure = (tr) => {
    const v = Object.values(tr.votes).sort((p, q) => q - p);
    return (v[0] || 0) >= 1 && (v[0] || 0) >= 2 * (v[1] || 0);
  };
  const tracks = [];
  let active = [];
  const keepFrames = Math.max(1, Math.round(KEEP_MISSING_SEC * fps));
  for (const list of frames) {
    const pairs = [];
    for (const tr of active) {
      const last = tr.pts[tr.pts.length - 1];
      const steps = tr.miss + 1;
      const px = last.x + tr.vx * dt * steps;
      const py = last.y + tr.vy * dt * steps;
      const gate = 1.0 + MAX_SPEED * dt * steps;
      const tcls = majorityTeam(tr.votes);
      const lb = last.box, lh = lb[3] - lb[1];
      list.forEach((d, j) => {
        let cost = Math.hypot(d.x - px, d.y - py);
        if (cost > gate) return;
        // 動画の上でも、体の大きさと位置が急に変わるものは別の人
        const h = d.box[3] - d.box[1];
        const ratio = h / lh;
        const RG = 1.45; // 体の大きさがこれ以上変わったら別の人
        if (ratio > RG || ratio < 1 / RG) return;
        const img = Math.hypot((d.box[0] + d.box[2] - lb[0] - lb[2]) / 2, d.box[3] - lb[3]) / lh;
        if (img > Math.max(0.8, 2.6 * dt) * steps) return; // 1秒に体の高さ2.6倍分より速くは動けない
        cost += 1.5 * Math.abs(Math.log(ratio)) + 0.8 * img;
        if (known(tcls) && known(d.cls) && tcls !== d.cls) {
          if (d.manualTeam) return; // 手動で決めたチームは絶対に混ぜない
          // 違うチーム（赤・青・無効）は混ぜない（相手チームや審判に乗り移らない）。
          // ただし色がはっきりしないとき（ボールを持って服が隠れた・影・2人が重なったなど）は、
          // 見間違いの可能性があるので少し不利にするだけ
          if (d.sure && trackSure(tr)) return;
          cost += d.sure ? 2.5 : 1.2;
        }
        pairs.push([cost, tr, j]);
      });
    }
    pairs.sort((p, q) => p[0] - q[0]);
    const usedT = new Set(), usedD = new Set();
    const chosen = [];
    for (const [cost, tr, j] of pairs) {
      if (usedT.has(tr) || usedD.has(j)) continue;
      usedT.add(tr); usedD.add(j);
      chosen.push([cost, tr, j]);
    }
    // 重なって見えている2人の取り合い：枠をもらえなかった違うチームの人も、ほとんど同じくらいその枠に
    // 合っていたら、2人が重なっていて見分けられない。どちらにも付けず、離れて見えるようになってから決め直す
    // （同じチームどうしは、ゴール下などでいつも近くにいるので対象にしない）
    const dropped = new Set();
    for (const [cost, tr, j] of chosen) {
      const d = list[j];
      if (d.hasEdit) continue; // 手で直した枠は迷わない
      const team = majorityTeam(tr.votes);
      const rival = pairs.some(([c2, tr2, j2]) => j2 === j && tr2 !== tr && !usedT.has(tr2)
        && c2 < cost + OVERLAP_MARGIN && majorityTeam(tr2.votes) !== team);
      if (rival) dropped.add(tr);
    }
    for (const [, tr, j] of chosen) {
      if (dropped.has(tr)) { usedT.delete(tr); continue; } // 枠 j は usedD に残す（新しい人として数えない）
      const d = list[j];
      const last = tr.pts[tr.pts.length - 1];
      const gap = d.t - last.t || dt;
      let vx = (d.x - last.x) / gap, vy = (d.y - last.y) / gap;
      const sp = Math.hypot(vx, vy);
      if (sp > MAX_SPEED) { vx *= MAX_SPEED / sp; vy *= MAX_SPEED / sp; }
      tr.vx = tr.pts.length > 1 ? 0.5 * tr.vx + 0.5 * vx : vx;
      tr.vy = tr.pts.length > 1 ? 0.5 * tr.vy + 0.5 * vy : vy;
      tr.pts.push(d);
      tr.miss = 0;
      if (known(d.cls)) tr.votes[d.cls] = (tr.votes[d.cls] || 0) + vote(d);
    }
    for (const tr of active) if (!usedT.has(tr)) tr.miss++;
    list.forEach((d, j) => {
      if (usedD.has(j)) return;
      const tr = { pts: [d], vx: 0, vy: 0, miss: 0, votes: {} };
      if (known(d.cls)) tr.votes[d.cls] = vote(d);
      active.push(tr);
      tracks.push(tr);
    });
    active = active.filter((tr) => tr.miss <= keepFrames);
  }

  // 1回しか見つからなかったもの（見間違いが多い）は捨てる。ただし手動で直したものは残す
  let segs = tracks.filter((tr) => tr.pts.length >= 2 || tr.pts.some((p) => p.edited || p.manualTeam || p.label));
  for (const s of segs) {
    s.team = majorityTeam(s.votes);
    s.manual = s.pts.some((p) => p.manualTeam);
    s.start = s.pts[0].t;
    s.end = s.pts[s.pts.length - 1].t;
    const labels = s.pts.map((p) => p.label).filter((l) => l != null);
    s.label = labels.length ? mostCommon(labels) : null;
  }

  // ---------- 3. 途切れたトラックをつなぎ直す ----------
  segs.sort((a, b) => a.start - b.start);
  const next = new Map(), prev = new Map();
  const cand = [];
  for (const a of segs) {
    for (const b of segs) {
      if (a === b || b.start <= a.end) continue;
      const gap = b.start - a.end;
      if (gap > STITCH_GAP_SEC) continue;
      // 手で決めたチームの前後は、色の判定が違っていても同じ人ならつなぐ（手で決めたチームを広げる）
      const teamFix = a.team !== b.team && (a.manual !== b.manual) && !(a.manual && b.manual);
      if (a.team !== b.team && !teamFix) continue;
      if (a.label != null && b.label != null && a.label !== b.label) continue;
      const pa = a.pts[a.pts.length - 1], pb = b.pts[0];
      const d = Math.hypot(pa.x - pb.x, pa.y - pb.y);
      if (d > 1.0 + 6 * gap) continue;
      const sameLabel = a.label != null && a.label === b.label;
      cand.push([sameLabel ? -1 : d + gap + (teamFix ? 1 : 0), a, b]);
    }
  }
  cand.sort((p, q) => p[0] - q[0]);
  for (const [, a, b] of cand) {
    if (next.has(a) || prev.has(b)) continue;
    next.set(a, b); prev.set(b, a);
  }
  const chains = [];
  for (const s of segs) {
    if (prev.has(s)) continue;
    const parts = [s];
    let cur = s;
    while (next.has(cur)) { cur = next.get(cur); parts.push(cur); }
    const pts = parts.flatMap((p) => p.pts);
    const votes = {};
    for (const p of parts) for (const k in p.votes) votes[k] = (votes[k] || 0) + p.votes[k];
    const labels = parts.map((p) => p.label).filter((l) => l != null);
    chains.push({
      id: chains.length + 1,
      team: majorityTeam(votes),
      label: labels.length ? mostCommon(labels) : null,
      manualLabel: labels.length > 0,
      pts,
      start: pts[0].t,
      end: pts[pts.length - 1].t,
    });
  }

  const minPts = Math.max(3, Math.round(MIN_SHOW_SEC * fps));
  for (const c of chains) {
    c.edited = c.pts.some((p) => p.hasEdit);
    c.everInside = c.pts.some((p) => insideCourt(p.x, p.y));
  }
  // とても短くしか見つからなかった人は見間違いとして出さない
  const visible = (c) => c.edited || c.pts.length >= minPts;

  // ---------- 4. 番号を付ける（同じ時間に重ならない範囲で、小さい番号から使い回す）----------
  chains.sort((a, b) => a.start - b.start);
  for (const team of ['a', 'b', 'none']) {
    // 一度もコートに入らない人（ベンチ・係など）には番号を付けない
    const list = chains.filter((c) => c.team === team && visible(c) && (c.everInside || c.edited));
    const overlaps = (a, b) => a.start <= b.end + 0.5 && a.end >= b.start - 0.5;
    // 同じ時間に同じ番号が2人いたら、短いほうの番号を付け直す（手直しでつながり方が変わったとき用）
    const kept = [];
    for (const c of [...list].sort((a, b) => b.pts.length - a.pts.length)) {
      if (c.label == null) continue;
      if (kept.some((o) => o.label === c.label && overlaps(o, c))) { c.label = null; c.manualLabel = false; }
      else kept.push(c);
    }
    for (const c of list) {
      if (c.label != null) continue;
      // 同じ番号が続けて別の人に付くと紛らわしいので、0.5秒あける。それで6番以降になるなら、あけずに使い回す
      const free = (margin) => {
        const busy = new Set(list.filter((o) => o !== c && o.label != null && o.start <= c.end + margin && o.end >= c.start - margin).map((o) => o.label));
        let n = 1;
        while (busy.has(n)) n++;
        return n;
      };
      const n = free(0.5);
      c.label = n > TEAM_SIZE ? free(0) : n;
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

  return {
    chains,
    keyToChain,
    visible,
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
