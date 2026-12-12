// 服の色を扱う道具（人の目の感じ方に近い「Lab」という色の表し方を使う）

export function rgbToLab(r, g, b) {
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const R = lin(r), G = lin(g), B = lin(b);
  const X = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const Y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const Z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

export function labToRgb([L, a, b]) {
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const inv = (t) => (t ** 3 > 0.008856 ? t ** 3 : (t - 16 / 116) / 7.787);
  const X = inv(fx) * 0.95047, Y = inv(fy), Z = inv(fz) * 1.08883;
  const R = X * 3.2406 + Y * -1.5372 + Z * -0.4986;
  const G = X * -0.9689 + Y * 1.8758 + Z * 0.0415;
  const B = X * 0.0557 + Y * -0.204 + Z * 1.057;
  const gam = (c) => Math.round(255 * Math.min(1, Math.max(0, c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055)));
  return [gam(R), gam(G), gam(B)];
}

// 2つの色の違い。明るさ（L）は照明で変わりやすいので軽く扱う
export function colorDist(c1, c2) {
  return Math.hypot((c1[0] - c2[0]) * 0.5, c1[1] - c2[1], c1[2] - c2[2]);
}

const median = (arr) => {
  const s = [...arr].sort((x, y) => x - y);
  return s[Math.floor(s.length / 2)];
};

// canvas の長方形の中から、だいたい n×n 個の点の色（Lab）を取り出す
function samplePixels(ctx, x0, y0, x1, y1, n) {
  const W = ctx.canvas.width, H = ctx.canvas.height;
  x0 = Math.max(0, Math.round(x0)); y0 = Math.max(0, Math.round(y0));
  x1 = Math.min(W, Math.round(x1)); y1 = Math.min(H, Math.round(y1));
  const cw = x1 - x0, ch = y1 - y0;
  if (cw < 1 || ch < 1) return [];
  let data;
  try { data = ctx.getImageData(x0, y0, cw, ch).data; } catch { return []; }
  const out = [];
  const sx = Math.max(1, cw / n), sy = Math.max(1, ch / n);
  for (let y = 0; y < ch; y += sy) {
    for (let x = 0; x < cw; x += sx) {
      const i = (Math.floor(y) * cw + Math.floor(x)) * 4;
      out.push(rgbToLab(data[i], data[i + 1], data[i + 2]));
    }
  }
  return out;
}

const labDist = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);

// 人の枠の「胴体のあたり」の色（ビブスの色）を求める。枠は canvas のピクセル単位
// 1. 胴体のあたりの色を集める
// 2. 選手のすぐ横（背景＝床や壁）と同じ色を取り除く
// 3. 残りを2つのグループに分け、多い方（服の色）の平均を使う（肌や背番号の色を除くため）
export function torsoColor(ctx, box) {
  const w = box.xmax - box.xmin, h = box.ymax - box.ymin;
  if (w < 4 || h < 8) return null;
  const ty0 = box.ymin + h * 0.18, ty1 = box.ymin + h * 0.5;
  let px = samplePixels(ctx, box.xmin + w * 0.25, ty0, box.xmin + w * 0.75, ty1, 12);
  if (!px.length) return null;

  const pad = Math.max(3, w * 0.25);
  const bg = [
    ...samplePixels(ctx, box.xmin - pad, ty0, box.xmin - 1, ty1, 5),
    ...samplePixels(ctx, box.xmax + 1, ty0, box.xmax + pad, ty1, 5),
  ];
  if (bg.length) {
    const kept = px.filter((p) => bg.every((q) => labDist(p, q) > 10));
    if (kept.length >= px.length * 0.25) px = kept;
  }

  // 2つのグループに分ける（k-means）
  let c1 = px[0], c2 = px[px.length - 1];
  let best = px;
  for (let it = 0; it < 8; it++) {
    const g1 = [], g2 = [];
    for (const p of px) (labDist(p, c1) <= labDist(p, c2) ? g1 : g2).push(p);
    const mean = (g, fallback) => (g.length ? [0, 1, 2].map((k) => g.reduce((s, p) => s + p[k], 0) / g.length) : fallback);
    c1 = mean(g1, c1); c2 = mean(g2, c2);
    best = g1.length >= g2.length ? g1 : g2;
  }
  const c = best.length ? [0, 1, 2].map((k) => median(best.map((p) => p[k]))) : [0, 1, 2].map((k) => median(px.map((p) => p[k])));
  return c.map((v) => Math.round(v));
}
