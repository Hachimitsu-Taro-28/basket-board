// 背番号の数字を読む：バスケ専用AIが「背番号」と見分けた所の小さな絵から、十の位と一の位の数字を読む（画面には触らない部分）
//
// 答えは1つに決めず、それぞれの数字らしさ（0〜1）で返す。1枚の絵では、かすれたり半分隠れたりして読み間違うことが多いので、
// 動画全体に出てくる番号と照らし合わせてから使う（shirts.js）
import { scales, sizes, weights } from './shirtWeights.js';

export const PATCH = 28; // 絵の大きさ（白黒、PATCH×PATCH）
const MARGIN = 1.25; // 背番号の枠より、これだけ広く切り抜く
const FLAT = 4; // 明るさのばらつきがこれより小さい絵は、模様がないとみて強調しない

// canvas の getImageData の絵（data は1画素4つ）から、box（中心 x, y と大きさ w, h）のまわりの四角を切り抜いて、白黒の小さな絵にする
export function cutPatch(data, width, height, { x, y, w, h }) {
  const out = new Float32Array(PATCH * PATCH), size = Math.max(w, h) * MARGIN, step = size / PATCH;
  const fine = Math.max(1, Math.ceil(step)); // 大きく映っているときは、1画素の中のいくつかの点の平均にする
  const gray = (cx, cy) => {
    const i = (Math.max(0, Math.min(height - 1, cy)) * width + Math.max(0, Math.min(width - 1, cx))) * 4;
    return 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  };
  const at = (px, py) => {
    const x0 = Math.floor(px), y0 = Math.floor(py), fx = px - x0, fy = py - y0;
    return (gray(x0, y0) * (1 - fx) + gray(x0 + 1, y0) * fx) * (1 - fy) + (gray(x0, y0 + 1) * (1 - fx) + gray(x0 + 1, y0 + 1) * fx) * fy;
  };
  for (let j = 0; j < PATCH * fine; j++) {
    for (let i = 0; i < PATCH * fine; i++) {
      const v = at(x - size / 2 + ((i + 0.5) * step) / fine - 0.5, y - size / 2 + ((j + 0.5) * step) / fine - 0.5);
      out[Math.floor(j / fine) * PATCH + Math.floor(i / fine)] += v / (fine * fine);
    }
  }
  return out;
}

// 重みを取り出す：畳み込み（3×3）3段と、全部をつなぐ段2つ
let layers = null;
function load() {
  const raw = Uint8Array.from(atob(weights), (c) => c.charCodeAt(0)), all = new Int8Array(raw.buffer);
  let from = 0, k = 0;
  const take = (n) => {
    const part = Float32Array.from(all.subarray(from, from + n), (v) => v * scales[k]);
    from += n;
    k++;
    return part;
  };
  const [c0, c1, c2, c3, hidden, out] = sizes, side = PATCH >> 3;
  layers = [[9 * c0, c1], [9 * c1, c2], [9 * c2, c3], [side * side * c3, hidden], [hidden, out]].map(([a, b]) => ({ a, b, w: take(a * b), add: take(b) }));
}

// n×n の絵（1画素に数が in 個）を畳み込み、負の数を0にして、2×2の中のいちばん大きい数だけを残す
function convolve(input, n, { a, b, w, add }) {
  const size = a / 9, half = n >> 1, out = new Float32Array(half * half * b), sum = new Float32Array(b);
  for (let y = 0; y < half * 2; y++) {
    for (let x = 0; x < half * 2; x++) {
      sum.set(add);
      for (let i = 0; i < 9; i++) {
        const py = y + Math.floor(i / 3) - 1, px = x + (i % 3) - 1;
        if (py < 0 || px < 0 || py >= n || px >= n) continue;
        for (let c = 0; c < size; c++) {
          const v = input[(py * n + px) * size + c], from = (i * size + c) * b;
          if (v !== 0) for (let m = 0; m < b; m++) sum[m] += v * w[from + m];
        }
      }
      const to = ((y >> 1) * half + (x >> 1)) * b;
      for (let m = 0; m < b; m++) if (sum[m] > out[to + m]) out[to + m] = sum[m];
    }
  }
  return out;
}

function connect(input, { b, w, add }) {
  const out = Float32Array.from(add);
  for (let i = 0; i < input.length; i++) if (input[i] !== 0) for (let m = 0; m < b; m++) out[m] += input[i] * w[i * b + m];
  return out;
}

const share = (list) => {
  const most = Math.max(...list), e = Array.from(list, (v) => Math.exp(v - most)), sum = e.reduce((p, q) => p + q, 0);
  return e.map((v) => v / sum);
};

// patch：cutPatch の絵 → { tens: 十の位が0〜9・なし（10番目）それぞれのらしさ, ones: 一の位が0〜9それぞれのらしさ, seen: 数字が見えていそうな度合い }
export function readDigits(patch) {
  if (!layers) load();
  const mean = patch.reduce((p, q) => p + q, 0) / patch.length;
  const spread = Math.sqrt(patch.reduce((p, q) => p + (q - mean) ** 2, 0) / patch.length) + FLAT;
  let x = patch.map((v) => (v - mean) / spread), n = PATCH;
  for (const layer of layers.slice(0, 3)) { x = convolve(x, n, layer); n >>= 1; }
  const y = connect(connect(x, layers[3]).map((v) => Math.max(0, v)), layers[4]);
  return { tens: share(y.subarray(0, 11)), ones: share(y.subarray(11, 21)), seen: 1 / (1 + Math.exp(-y[21])) };
}

// 解析結果に入れておくための短い文字の列（22文字）。らしさの対数を36段階にする
const STEP = 0.18;
const toChar = (v) => Math.min(35, Math.round(-Math.log(Math.max(v, 1e-9)) / STEP)).toString(36);
export const packDigits = ({ tens, ones, seen }) => [...tens, ...ones, seen].map(toChar).join('');
export function unpackDigits(text) {
  const all = [...text].map((c) => Math.exp(-parseInt(c, 36) * STEP));
  return { tens: all.slice(0, 11), ones: all.slice(11, 21), seen: all[21] };
}
