// 射影変換（ホモグラフィ）
// 「動画の上の点」と「コート上の点」の対応を4組以上もらい、
// 動画の位置 ⇔ コートの位置 を行き来するための 3x3 の行列を計算する。
// 行列は長さ9の配列（行ごとに並べたもの）で表す。

// 点の集まりを、中心が原点・平均の距離が√2 になるようにそろえる（計算の誤差を小さくするため）
function normalize(pts) {
  const n = pts.length;
  let cx = 0, cy = 0;
  for (const p of pts) { cx += p.x; cy += p.y; }
  cx /= n; cy /= n;
  let d = 0;
  for (const p of pts) d += Math.hypot(p.x - cx, p.y - cy);
  d /= n;
  const s = d > 0 ? Math.SQRT2 / d : 1;
  return {
    T: [s, 0, -s * cx, 0, s, -s * cy, 0, 0, 1],
    pts: pts.map((p) => ({ x: s * (p.x - cx), y: s * (p.y - cy) })),
  };
}

// 連立方程式 M h = r を解く（ガウスの消去法）。解けなければ null
function solve(M, r) {
  const n = r.length;
  const a = M.map((row, i) => [...row, r[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let i = col + 1; i < n; i++) if (Math.abs(a[i][col]) > Math.abs(a[piv][col])) piv = i;
    if (Math.abs(a[piv][col]) < 1e-12) return null;
    [a[col], a[piv]] = [a[piv], a[col]];
    for (let i = 0; i < n; i++) {
      if (i === col) continue;
      const f = a[i][col] / a[col][col];
      for (let j = col; j <= n; j++) a[i][j] -= f * a[col][j];
    }
  }
  return a.map((row, i) => row[n] / row[i]);
}

export function multiply3(a, b) {
  const m = new Array(9).fill(0);
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++)
      for (let k = 0; k < 3; k++) m[i * 3 + j] += a[i * 3 + k] * b[k * 3 + j];
  return m;
}

export function invert3(m) {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
  const det = a * A + b * B + c * C;
  if (Math.abs(det) < 1e-15) return null;
  return [
    A / det, -(b * i - c * h) / det, (b * f - c * e) / det,
    B / det, (a * i - c * g) / det, -(a * f - c * d) / det,
    C / det, -(a * h - b * g) / det, (a * e - b * d) / det,
  ];
}

// src の点を dst の点へ移す行列を求める（4組以上。5組以上なら一番ずれが少なくなるように）
export function computeHomography(src, dst) {
  if (src.length < 4 || src.length !== dst.length) return null;
  const ns = normalize(src);
  const nd = normalize(dst);
  const M = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const r = new Array(8).fill(0);
  const addRow = (row, val) => {
    for (let i = 0; i < 8; i++) {
      r[i] += row[i] * val;
      for (let j = 0; j < 8; j++) M[i][j] += row[i] * row[j];
    }
  };
  for (let k = 0; k < src.length; k++) {
    const { x, y } = ns.pts[k];
    const { x: u, y: v } = nd.pts[k];
    addRow([x, y, 1, 0, 0, 0, -u * x, -u * y], u);
    addRow([0, 0, 0, x, y, 1, -v * x, -v * y], v);
  }
  const h = solve(M, r);
  if (!h) return null;
  const Tinv = invert3(nd.T);
  return multiply3(multiply3(Tinv, [...h, 1]), ns.T);
}

// 行列 H で点 p を移す
export function applyH(H, p) {
  const w = H[6] * p.x + H[7] * p.y + H[8];
  return { x: (H[0] * p.x + H[1] * p.y + H[2]) / w, y: (H[3] * p.x + H[4] * p.y + H[5]) / w, w };
}

// 4点以上のうち、どの3点も一直線に並ばない4点の組があるか（計算できる並びか）
export function hasGeneralPosition(pts, minArea = 0.5) {
  const area = (a, b, c) => Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) / 2;
  const n = pts.length;
  for (let i = 0; i < n; i++)
    for (let j = i + 1; j < n; j++)
      for (let k = j + 1; k < n; k++) {
        if (area(pts[i], pts[j], pts[k]) < minArea) continue;
        for (let l = k + 1; l < n; l++) {
          const q = [pts[i], pts[j], pts[k], pts[l]];
          if (area(q[0], q[1], q[3]) >= minArea && area(q[0], q[2], q[3]) >= minArea && area(q[1], q[2], q[3]) >= minArea) return true;
        }
      }
  return false;
}
