// バスケ専用AIを、ブラウザの中で動かす部品
// AI：ortizeg/basketball-rfdetr-s-560（Apache 2.0、RF-DETR をバスケの試合映像で学習したもの）
// 学習データ：basketball-player-detection-3（Roboflow Universe、CC BY 4.0）
import '@huggingface/transformers'; // アプリと同じ土台（ONNX Runtime）の読み込み先を、ここで設定してくれる
import * as ort from 'onnxruntime-web/webgpu'; // transformers と一緒に入っている部品
import { readPeople } from './hoops.js';

const URL_MODEL = 'https://huggingface.co/ortizeg/basketball-rfdetr-s-560/resolve/7a4e4aaff9504b1a2d6c7f5efb6b35d567166cd1/rfdetr_small_basketball_v2.onnx';
const SIZE = 640; // AIに見せる画像の大きさ（このAIでは決まっている）
const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225];

// 一度読んだらブラウザに保存しておき、次からは通信しない
async function loadModel(onProgress) {
  let cache = null;
  try { cache = await caches.open('basket-hoops-1'); } catch { /* 保存できなくても使える */ }
  const saved = await cache?.match(URL_MODEL);
  if (saved) return new Uint8Array(await saved.arrayBuffer());
  const res = await fetch(URL_MODEL);
  if (!res.ok) throw new Error(`AIの部品を読み込めませんでした（${res.status}）`);
  const total = Number(res.headers.get('content-length')) || 121165814;
  const parts = [];
  let got = 0;
  for (const reader = res.body.getReader(); ;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    onProgress?.(Math.min(1, got / total));
  }
  const blob = new Blob(parts);
  try { await cache?.put(URL_MODEL, new Response(blob)); } catch { /* 空きが足りないときは保存しない */ }
  return new Uint8Array(await blob.arrayBuffer());
}

async function hasWebGPU() {
  try { return !!(await navigator.gpu?.requestAdapter()); } catch { return false; }
}

export async function loadHoopsDetector({ onProgress } = {}) {
  const bytes = await loadModel(onProgress);
  const small = document.createElement('canvas');
  small.width = small.height = SIZE;
  const ctx = small.getContext('2d', { willReadFrequently: true });
  const spare = []; // AIに渡す絵の入れ物。使い終わったら、次に使い回す

  // source をAIに渡す形にして、AIを動かす関数を返す（ほかの絵を調べている間に、次の絵を用意しておける）
  function prepare(session, source, w, h) {
    const input = spare.pop() ?? new Float32Array(3 * SIZE * SIZE);
    ctx.clearRect(0, 0, SIZE, SIZE); // 絵に空いた所があるとき、前の絵が残らないように
    ctx.drawImage(source, 0, 0, SIZE, SIZE);
    const { data } = ctx.getImageData(0, 0, SIZE, SIZE);
    for (let i = 0, n = SIZE * SIZE; i < n; i++) for (let c = 0; c < 3; c++) input[c * n + i] = (data[i * 4 + c] / 255 - MEAN[c]) / STD[c];
    return async () => {
      const out = await session.run({ input: new ort.Tensor('float32', input, [1, 3, SIZE, SIZE]) });
      spare.push(input);
      return readPeople(out.labels.data, out.dets.data, out.labels.dims[2], w, h);
    };
  }

  let lastError;
  for (const device of (await hasWebGPU()) ? ['webgpu', 'wasm'] : ['wasm']) {
    let session = null;
    try {
      session = await ort.InferenceSession.create(bytes, { executionProviders: [device] });
      await prepare(session, small, SIZE, SIZE)(); // 1回目は準備で遅いので、先に動かしておく（動かなければ次の方式へ）
      return {
        device,
        hoops: true, // ボールと審判も見分ける
        // source（動画か canvas）から { people, balls } を見つける。w・h は source の大きさ（ピクセル）
        detect: (source, w, h) => prepare(session, source, w, h)(),
        prepare: (source, w, h) => prepare(session, source, w, h),
        dispose: () => session.release(),
      };
    } catch (e) {
      lastError = e;
      console.warn('hoops detector failed', device, e);
      try { await session?.release(); } catch { /* なし */ }
    }
  }
  throw lastError;
}
