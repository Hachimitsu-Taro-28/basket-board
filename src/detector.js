// AIで人を見つける部品（RF-DETR・Apache 2.0）
// ブラウザの中で動かす。速い機能（WebGPU）が使えればそれを使い、だめなら遅い方式（WASM）にする。
import { pipeline, env } from '@huggingface/transformers';
import { useTrainedColors } from './modelInput.js';

env.allowLocalModels = false; // モデルは Hugging Face から読み込む（一度読めばブラウザに保存される）

export const MODELS = {
  fast: { id: 'onnx-community/rfdetr_nano-ONNX', label: '速い' },
  accurate: { id: 'onnx-community/rfdetr_small-ONNX', label: '正確' },
};

async function hasWebGPU() {
  try {
    if (!navigator.gpu) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return !!adapter;
  } catch {
    return false;
  }
}

// モデルを読み込む。onProgress(0〜1) でダウンロードの進み具合を知らせる
export async function loadDetector({ quality = 'fast', onProgress } = {}) {
  const model = MODELS[quality] || MODELS.fast;
  const files = new Map();
  const progress_callback = (p) => {
    if (!onProgress || !p.file) return;
    if (p.status === 'progress' && p.total) files.set(p.file, { loaded: p.loaded, total: p.total });
    if (p.status === 'done' && files.has(p.file)) files.get(p.file).loaded = files.get(p.file).total;
    let loaded = 0, total = 0;
    for (const f of files.values()) { loaded += f.loaded; total += f.total; }
    if (total) onProgress(loaded / total);
  };

  // 試す順番：WebGPU → WASM
  // （fp16 版はエラーにならないのに人を1人も見つけないことがあったので使わない）
  const tries = [];
  if (await hasWebGPU()) tries.push({ device: 'webgpu', dtype: 'fp32' });
  tries.push({ device: 'wasm', dtype: 'fp32' });

  let lastError;
  for (const t of tries) {
    try {
      const det = await pipeline('object-detection', model.id, { ...t, progress_callback });
      useTrainedColors(det.processor.image_processor);
      return {
        device: t.device,
        dtype: t.dtype,
        // 画像（canvas）から人の枠を見つける。枠は画像のピクセル単位
        async detectPeople(canvas, threshold = 0.4) {
          const out = await det(canvas, { threshold, percentage: false });
          return out
            .filter((r) => r.label === 'person')
            .map((r) => ({ score: r.score, ...r.box }));
        },
        // ボールの試作用：ボールの候補を、自信の低いものまで含めて返す
        async detectBalls(canvas, threshold = 0.1) {
          const out = await det(canvas, { threshold, percentage: false });
          return out.filter((r) => r.label === 'sports ball').map((r) => ({
            x: (r.box.xmin + r.box.xmax) / 2, y: (r.box.ymin + r.box.ymax) / 2,
            r: Math.max(r.box.xmax - r.box.xmin, r.box.ymax - r.box.ymin) / 2, s: r.score,
          }));
        },
        dispose: () => det.dispose && det.dispose(),
      };
    } catch (e) {
      lastError = e;
      console.warn('detector load failed', t, e);
    }
  }
  throw lastError;
}
