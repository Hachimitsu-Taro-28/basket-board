// ボールの試作：画面を分けて調べた候補をまとめ、つながりのよい道筋を選ぶ（画面には触らない部分）

// 画面を cols×rows に分ける。境目のボールを逃さないよう、となりと少し重ねる
export function tiles(w, h, cols, rows, overlap = 0.15) {
  const cut = (len, n) => {
    if (n === 1) return [[0, len]];
    const size = Math.ceil(len / (n - (n - 1) * overlap));
    return Array.from({ length: n }, (_, i) => [Math.round(((len - size) * i) / (n - 1)), size]);
  };
  return cut(h, rows).flatMap(([y, th]) => cut(w, cols).map(([x, tw]) => ({ x, y, w: tw, h: th })));
}

// 重なった所で同じボールが2回見つかったら、自信の高いほうだけ残す
export function mergeBalls(list) {
  const kept = [];
  for (const b of [...list].sort((p, q) => q.s - p.s)) {
    if (!kept.some((k) => Math.hypot(k.x - b.x, k.y - b.y) < Math.max(k.r, b.r))) kept.push(b);
  }
  return kept;
}

const MAX_SPEED = 1.0; // 1秒に、画面の横幅のこの倍までは動ける（速いパス）
const JUMP_COST = 1.2; // それより速い動きにつなぐときの不利（見間違いに飛び移らないように）
const MOVE_COST = 0.6; // 動きの速さに応じた不利

// 各コマの候補から、自信の合計が高く、動きに無理のない道筋を選ぶ。見つからないコマは null
export function ballPath(frames, { width, fps }) {
  const nodes = [];
  frames.forEach((list, i) => list.forEach((b) => nodes.push({ b, i, score: 0, prev: null })));
  let best = null;
  nodes.forEach((n, k) => {
    n.score = n.b.s;
    for (let j = 0; j < k; j++) {
      const p = nodes[j];
      if (p.i === n.i) continue;
      const dt = (n.i - p.i) / fps;
      const speed = Math.hypot(n.b.x - p.b.x, n.b.y - p.b.y) / width / dt;
      const score = p.score + n.b.s - (speed > MAX_SPEED ? JUMP_COST : (speed / MAX_SPEED) * MOVE_COST * n.b.s);
      if (score > n.score) { n.score = score; n.prev = p; }
    }
    if (!best || n.score > best.score) best = n;
  });
  const out = frames.map(() => null);
  for (let n = best; n; n = n.prev) out[n.i] = n.b;
  return out;
}

// 見つけたコマの数と、続けて見失った一番長い時間（秒）
export function summarize(path, fps) {
  let gap = 0, longest = 0;
  for (const p of path) { gap = p ? 0 : gap + 1; longest = Math.max(longest, gap); }
  return { found: path.filter(Boolean).length, total: path.length, longestGap: longest / fps };
}
