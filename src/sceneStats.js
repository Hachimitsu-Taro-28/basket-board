// 場面の分析：選んだ場面の間の、選手ごとの数字（走った距離・速さ・相手との距離）とヒートマップを計算する
// （画面には触らない部分。作戦盤に出ているのと同じ位置を使う）
import { playerOf } from './shots.js';

const MIN_SCENE_SEC = 0.5;

// 場面の始めと終わりを整える（逆なら入れ替え、動画の長さに収め、短すぎれば少しのばす）
export function normalizeScene(t0, t1, duration) {
  let a = Math.min(t0, t1), b = Math.max(t0, t1);
  a = Math.max(0, Math.min(a, duration));
  b = Math.max(0, Math.min(b, duration));
  if (b - a < MIN_SCENE_SEC) {
    b = Math.min(duration, a + MIN_SCENE_SEC);
    a = Math.max(0, b - MIN_SCENE_SEC);
  }
  return { t0: a, t1: b };
}

// 最初に選ぶ場面：今の時刻までの len 秒。動画の始めのほうなら、最初の len 秒
export function initialScene(now, duration, len) {
  const end = Math.max(now, len);
  return normalizeScene(end - len, end, duration);
}

// 場面の間の、解析した各時刻の位置を、選手ごとに集める。赤（a）と青（b）だけ。途中で見失って見つけ直した選手も、1人にまとめる。
// 長く隠れていて、位置を推し量っただけの時刻（held）は入れない
export function collectTracks(positionsAt, t0, t1, fps) {
  const found = new Map();
  const k0 = Math.max(0, Math.ceil(t0 * fps - 1e-9)), k1 = Math.floor(t1 * fps + 1e-9);
  for (let k = k0; k <= k1; k++) {
    const t = k / fps;
    for (const p of positionsAt(t)) {
      if ((p.team !== 'a' && p.team !== 'b') || p.held) continue;
      const player = p.label == null ? p.chain : playerOf(p);
      if (!found.has(player)) found.set(player, { player, team: p.team, label: p.label, samples: [] });
      found.get(player).samples.push({ t, x: p.x, y: p.y });
    }
  }
  return [...found.values()];
}

const KMH = 3.6; // m/秒 → km/時
const MAX_HUMAN_SPEED = 10; // m/秒（36km/時）。これより速い動きは、追跡が別の人に乗り移った見間違いとして数えない
const tKey = (t) => Math.round(t * 1000);

// 動いた線：見えなかった所（maxGap 秒より長い途切れ）と、人が走れない速さで飛んだ所で分ける → [[位置, …], …]
export function pathParts(samples, maxGap = 1.0) {
  const parts = [];
  samples.forEach((s, i) => {
    const p = samples[i - 1], dt = p && s.t - p.t;
    if (!p || dt > maxGap || Math.hypot(s.x - p.x, s.y - p.y) / dt > MAX_HUMAN_SPEED) parts.push([]);
    parts[parts.length - 1].push(s);
  });
  return parts;
}

export function computeStats(tracks, { maxGap = 1.0 } = {}) {
  // 時刻ごとの、各チームの位置（相手との距離を求めるため）
  const at = new Map();
  for (const tr of tracks) {
    for (const s of tr.samples) {
      const k = tKey(s.t);
      if (!at.has(k)) at.set(k, { a: [], b: [] });
      at.get(k)[tr.team].push(s);
    }
  }

  const rows = tracks.map((tr) => {
    let distance = 0, time = 0, maxSpeed = 0;
    for (let i = 1; i < tr.samples.length; i++) {
      const p = tr.samples[i - 1], q = tr.samples[i];
      const dt = q.t - p.t;
      if (dt <= 0 || dt > maxGap) continue; // 長い途切れをまたいだ移動は数えない
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d / dt > MAX_HUMAN_SPEED) continue;
      distance += d;
      time += dt;
      maxSpeed = Math.max(maxSpeed, d / dt);
    }
    const opp = tr.team === 'a' ? 'b' : 'a';
    let sum = 0, n = 0;
    for (const s of tr.samples) {
      const others = at.get(tKey(s.t))[opp];
      if (!others.length) continue;
      sum += Math.min(...others.map((o) => Math.hypot(o.x - s.x, o.y - s.y)));
      n++;
    }
    return {
      player: tr.player,
      team: tr.team,
      label: tr.label,
      distance,
      maxSpeed: maxSpeed * KMH,
      avgSpeed: time > 0 ? (distance / time) * KMH : 0,
      nearestOpp: n ? sum / n : null,
    };
  });

  const totals = { a: { distance: 0 }, b: { distance: 0 } };
  for (const r of rows) totals[r.team].distance += r.distance;
  return { rows, totals };
}

// ヒートマップ：コートをマス目に分け、いた回数を数えて、まわりに少しぼかし、いちばん多いマスを1にする
export function heatGrid(points, { width = 15, height = 14, cell = 0.5 } = {}) {
  const cols = Math.ceil(width / cell), rows = Math.ceil(height / cell);
  const count = new Array(cols * rows).fill(0);
  for (const { x, y } of points) {
    if (!(x >= 0 && x < width && y >= 0 && y < height)) continue;
    count[Math.floor(y / cell) * cols + Math.floor(x / cell)]++;
  }
  const w = [1, 2, 1];
  const values = new Array(cols * rows).fill(0);
  let max = 0;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      let v = 0;
      for (let dr = -1; dr <= 1; dr++) {
        for (let dc = -1; dc <= 1; dc++) {
          const rr = r + dr, cc = c + dc;
          if (rr < 0 || rr >= rows || cc < 0 || cc >= cols) continue;
          v += w[dr + 1] * w[dc + 1] * count[rr * cols + cc];
        }
      }
      values[r * cols + c] = v;
      max = Math.max(max, v);
    }
  }
  if (max > 0) for (let i = 0; i < values.length; i++) values[i] /= max;
  return { cols, rows, cell, values };
}
