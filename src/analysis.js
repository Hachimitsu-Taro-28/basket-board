// 段階③：動画を事前にまとめて解析し、各時刻の「人の枠」を記録する
//
// 記録するのは動画の上の枠（ピクセル）だけ。コート上の位置は表示するときに
// 位置合わせを使って計算するので、あとから位置合わせを直しても解析し直さなくてよい。

import { torsoColor, shortsColor, torsoPalette, shortsPalette } from './colors.js';

export const COURT_MARGIN = 0.7; // コートの外側この距離（m）までは「コートの中の人」とみなす

// 動画の中で、コート（＋少し外側）が映っている範囲を求める。AIにはこの範囲だけを見せる
export function courtRegion(calibration, vw, vh) {
  const corners = [
    // スローインの選手はコートの線から2mくらい外に立つので、まわり3mまで解析する
    { x: -3, y: -3 }, { x: 18, y: -3 }, { x: 18, y: 17 }, { x: -3, y: 17 },
  ].map((p) => calibration.courtToVideo(p));
  if (corners.some((p) => !p || p.w <= 0 || !isFinite(p.x))) return { x: 0, y: 0, w: vw, h: vh };
  let x0 = Math.min(...corners.map((p) => p.x)), x1 = Math.max(...corners.map((p) => p.x));
  let y0 = Math.min(...corners.map((p) => p.y)), y1 = Math.max(...corners.map((p) => p.y));
  y0 -= (y1 - y0) * 0.25; // 奥にいる選手の頭が切れないよう、上を広めにとる
  x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
  x1 = Math.min(vw, Math.ceil(x1)); y1 = Math.min(vh, Math.ceil(y1));
  if (x1 - x0 < 32 || y1 - y0 < 32) return { x: 0, y: 0, w: vw, h: vh };
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

export function seekTo(v, t) {
  return new Promise((resolve, reject) => {
    const done = () => { cleanup(); resolve(); };
    const fail = () => { cleanup(); reject(new Error('動画の読み込みに失敗しました')); };
    const cleanup = () => { v.removeEventListener('seeked', done); v.removeEventListener('error', fail); };
    v.addEventListener('seeked', done);
    v.addEventListener('error', fail);
    v.currentTime = t;
  });
}

const round2 = (n) => Math.round(n * 100) / 100;
// バスケ専用AIの手がかり（あるものだけ残す）：r＝審判、h＝ボールを持つ姿、j＝シュートの姿勢
function hints(p) {
  const out = {};
  if (p.ref) out.r = 1;
  if (p.have >= 0.15) out.h = round2(p.have);
  if (p.shot >= 0.15) out.j = round2(p.shot);
  return out;
}

// 解析する。onProgress({ done, total, secondsLeft })。shouldStop() が true になったら途中でやめる
export async function analyzeVideo({ src, detector, calibration, fps = 3, onProgress, shouldStop }) {
  // 表示中の動画とは別に、解析用の動画をこっそり用意する
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.append(v);
  v.src = src;
  try {
    await new Promise((resolve, reject) => {
      v.addEventListener('loadeddata', resolve, { once: true });
      v.addEventListener('error', () => reject(new Error('動画を読み込めませんでした')), { once: true });
    });

    const vw = v.videoWidth, vh = v.videoHeight;
    const duration = v.duration;
    const roi = courtRegion(calibration, vw, vh);
    const canvas = document.createElement('canvas');
    canvas.width = roi.w;
    canvas.height = roi.h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });

    const total = Math.floor(duration * fps) + 1;
    const frames = [];
    const started = performance.now();

    for (let i = 0; i < total; i++) {
      if (shouldStop && shouldStop()) return null;
      const t = Math.min(i / fps, Math.max(0, duration - 0.05));
      await seekTo(v, t);
      ctx.drawImage(v, roi.x, roi.y, roi.w, roi.h, 0, 0, roi.w, roi.h);
      const { people, balls } = await detector.detect(canvas, roi.w, roi.h);
      const frame = {
        t,
        dets: people.map((p) => ({
          b: [p.xmin + roi.x, p.ymin + roi.y, p.xmax + roi.x, p.ymax + roi.y].map((n) => Math.round(n)),
          s: round2(p.score),
          c: torsoColor(ctx, p), // 胴体の色（チーム分けに使う）
          c2: shortsColor(ctx, p), // パンツの色（審判との見分けに使う）
          p: torsoPalette(ctx, p), // 胴体の色の組み合わせ（腕やボールで隠れても見分けやすい）
          p2: shortsPalette(ctx, p),
          ...hints(p),
        })),
      };
      if (balls.length) frame.balls = balls.map((b) => [Math.round(b.x + roi.x), Math.round(b.y + roi.y), round2(b.score)]);
      frames.push(frame);
      const elapsed = (performance.now() - started) / 1000;
      onProgress && onProgress({ done: i + 1, total, secondsLeft: (elapsed / (i + 1)) * (total - i - 1) });
    }

    // hoops：ボールと審判も調べた結果（前の版の結果や「速い」「正確」には無い）
    return { version: 3, fps, duration, videoW: vw, videoH: vh, roi, ...(detector.hoops ? { hoops: true } : {}), frames };
  } finally {
    v.removeAttribute('src');
    v.load();
    v.remove();
  }
}

// ある時刻の、コートの中にいる人の位置（コート上のm）と動画の上の枠を返す
export function peopleAt(result, t, calibration) {
  if (!result || !calibration.ready || !result.frames.length) return [];
  const i = Math.max(0, Math.min(result.frames.length - 1, Math.round(t * result.fps)));
  const out = [];
  for (const d of result.frames[i].dets) {
    const [x0, , x1, y1] = d.b;
    const c = calibration.videoToCourt({ x: (x0 + x1) / 2, y: y1 }); // 足元の位置
    if (!c || !isFinite(c.x) || !isFinite(c.y)) continue;
    if (c.x < -COURT_MARGIN || c.x > 15 + COURT_MARGIN || c.y < -COURT_MARGIN || c.y > 14 + COURT_MARGIN) continue;
    out.push({ x: c.x, y: c.y, box: d.b, score: d.s });
  }
  return out;
}
