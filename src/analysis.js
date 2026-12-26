// 段階③：動画を事前にまとめて解析し、各時刻の「人の枠」を記録する
//
// 記録するのは動画の上の枠（ピクセル）だけ。コート上の位置は表示するときに
// 位置合わせを使って計算するので、あとから位置合わせを直しても解析し直さなくてよい。

import { torsoColor, shortsColor, torsoPalette, shortsPalette } from './colors.js';
import { whoseNumber } from './hoops.js';
import { cutPatch, packDigits, readDigits } from './shirtReader.js';
import { SMALL, chooseRim, courtCamera, followRing, guessRim, shrink, smallArea, watchRim, zoomArea } from './rimWatch.js';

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

// 背番号の数字を読む。ctx はAIに見せた絵、numbers と people はその絵のpx → 人ごとの読み取り（読めた人だけ。shirtReader.js の packDigits の形）
function readShirts(ctx, numbers, people) {
  const best = [], { width, height } = ctx.canvas;
  for (const q of numbers) {
    const i = whoseNumber(q, people);
    if (i < 0) continue;
    const size = Math.max(q.w, q.h) * 0.75; // 切り抜くのは、枠より少し広い所（cutPatch）
    const x0 = Math.max(0, Math.floor(q.x - size)), y0 = Math.max(0, Math.floor(q.y - size));
    const w = Math.min(width, Math.ceil(q.x + size)) - x0, h = Math.min(height, Math.ceil(q.y + size)) - y0;
    if (w < 2 || h < 2) continue;
    const digits = readDigits(cutPatch(ctx.getImageData(x0, y0, w, h).data, w, h, { ...q, x: q.x - x0, y: q.y - y0 }));
    const sure = q.score * digits.seen;
    if (!best[i] || sure > best[i].sure) best[i] = { sure, digits };
  }
  return people.map((_, i) => best[i] && packDigits(best[i].digits));
}

const newCanvas = (w, h, options) => {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c.getContext('2d', options);
};

// ================= リングのまわり（シュートを見つけるため。バスケ専用AIのときだけ） =================
const LOOKS = [0.5, 0.1, 0.9, 0.3, 0.7]; // リングを探すのに見る所（動画の長さに対する割合）
const SEARCH_M = 6; // m。全体の絵でリングが見つからないとき、見当を付けた所のまわりをこの大きさで拡大して探す
const RIM_REACH = 2; // m。見当を付けた所から、この距離までに見えたリングを使う
const SAME_RIM = 0.5, ENOUGH = 3; // この距離（m）の中に、この回数見つかれば、そこに決める
const BALL_SIZE = [0.12, 0.5]; // m。拡大した絵で、ボールとみなす大きさ
const LOOK_PX = 640; // AIに見せる絵の大きさ

// 動画の四角い範囲を、canvas いっぱいに描く（動画の外にはみ出した所は空けておく）
function drawSquare(ctx, v, { x, y, size }) {
  const n = ctx.canvas.width, k = n / size;
  const x0 = Math.round(Math.max(0, x)), y0 = Math.round(Math.max(0, y));
  const w = Math.round(Math.min(v.videoWidth, x + size)) - x0, h = Math.round(Math.min(v.videoHeight, y + size)) - y0;
  ctx.clearRect(0, 0, n, n);
  if (w > 0 && h > 0) ctx.drawImage(v, x0, y0, w, h, (x0 - x) * k, (y0 - y) * k, w * k, h * k);
}

// drawSquare で描いた範囲 area をAIに見せる。見つかったものの場所と大きさは、動画のpxに直す
async function detectSquare(detector, ctx, area) {
  const { balls, rims } = await detector.detect(ctx.canvas, LOOK_PX, LOOK_PX);
  const k = area.size / LOOK_PX;
  const inVideo = (list) => list.map((q) => ({ ...q, x: area.x + q.x * k, y: area.y + q.y * k, w: q.w * k }));
  return { balls: inVideo(balls), rims: inVideo(rims) };
}

// リングを探す。detectAll() は、いまの時刻のコートの範囲をAIに見せて { people, rims }（動画のpx）を返す
// → { x, y, m: リングの所での1mの長さ（px） }。見つからなければ null
async function findRim({ v, detector, calibration, detectAll, shouldStop }) {
  const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
  const people = [], found = [];
  const ctx = newCanvas(LOOK_PX, LOOK_PX);
  let rim = null;
  for (const at of LOOKS) {
    if (shouldStop && shouldStop()) return null;
    await seekTo(v, v.duration * at);
    const all = await detectAll();
    people.push(...all.people);
    const guess = guessRim(people, calibration);
    if (!guess) continue;
    let seen = chooseRim(all.rims, guess, RIM_REACH * guess.m);
    if (!seen) {
      const area = { x: guess.x - (SEARCH_M / 2) * guess.m, y: guess.y - (SEARCH_M / 2) * guess.m, size: SEARCH_M * guess.m };
      drawSquare(ctx, v, area);
      seen = chooseRim((await detectSquare(detector, ctx, area)).rims, guess, RIM_REACH * guess.m);
    }
    if (!seen) continue;
    found.push(seen);
    rim = { x: median(found.map((r) => r.x)), y: median(found.map((r) => r.y)) };
    if (found.filter((r) => Math.hypot(r.x - rim.x, r.y - rim.y) < SAME_RIM * guess.m).length >= ENOUGH) break;
  }
  const m = rim && courtCamera(calibration, rim)?.m;
  return m ? { ...rim, m } : null;
}

// リングのまわりを、解析の間ずっと見張る。add は、AIの結果を入れたコマ frame と、そのコマに見えたリング rims を渡す
// busy() の間は、次のコマとの間へ動画を進めて between() を呼ぶと、そこのネットも見る
function watchRing({ v, detector, fps, start }) {
  const { m } = start, follow = followRing(start, m);
  const ctx = newCanvas(SMALL, SMALL, { willReadFrequently: true });
  const picture = (rim) => {
    drawSquare(ctx, v, smallArea(rim, m));
    return shrink(ctx.getImageData(0, 0, SMALL, SMALL).data);
  };
  const zooms = [newCanvas(LOOK_PX, LOOK_PX), newCanvas(LOOK_PX, LOOK_PX)]; // もう一度見せるかは1枚あとに決まるので、2枚を交互に使う
  const watch = watchRim({ fps });
  let count = 0, last = start; // last：いちばん新しいリングの場所
  return {
    async add(frame, rims) {
      const { rim, small } = follow(rims, picture);
      last = rim;
      if (rim !== start) frame.rim = [Math.round(rim.x), Math.round(rim.y)];
      const zoom = zooms[count++ % 2], area = zoomArea(rim, m, v.videoWidth, v.videoHeight);
      drawSquare(zoom, v, area);
      await watch.add({
        frame, rim, m, small,
        look: async () => (await detectSquare(detector, zoom, area)).balls
          .filter((b) => b.w > BALL_SIZE[0] * m && b.w < BALL_SIZE[1] * m)
          .map((b) => [Math.round(b.x), Math.round(b.y), round2(b.score)]),
      });
    },
    busy: () => watch.busy(),
    between: () => watch.between(picture(last)),
    finish: () => watch.finish(),
  };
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
    const ctx = newCanvas(roi.w, roi.h, { willReadFrequently: true });
    // いまの時刻の、コートの範囲をAIに見せる（見つかった場所は、切り抜いた絵のpx）
    const detect = () => {
      ctx.drawImage(v, roi.x, roi.y, roi.w, roi.h, 0, 0, roi.w, roi.h);
      return detector.detect(ctx.canvas, roi.w, roi.h);
    };
    const boxOf = (p) => [p.xmin + roi.x, p.ymin + roi.y, p.xmax + roi.x, p.ymax + roi.y];
    const rimsOf = (list) => list.map((r) => ({ ...r, x: r.x + roi.x, y: r.y + roi.y }));

    const ring = detector.hoops ? await findRim({
      v, detector, calibration, shouldStop,
      detectAll: async () => { const { people, rims } = await detect(); return { people: people.map(boxOf), rims: rimsOf(rims) }; },
    }) : null;
    const watch = ring && watchRing({ v, detector, fps, start: ring });

    const total = Math.floor(duration * fps) + 1;
    const frames = [];
    const started = performance.now();

    for (let i = 0; i < total; i++) {
      if (shouldStop && shouldStop()) return null;
      const t = Math.min(i / fps, Math.max(0, duration - 0.05));
      await seekTo(v, t);
      const { people, balls, rims, numbers } = await detect();
      const shirts = numbers ? readShirts(ctx, numbers, people) : [];
      const frame = {
        t,
        dets: people.map((p, k) => ({
          b: boxOf(p).map((n) => Math.round(n)),
          s: round2(p.score),
          c: torsoColor(ctx, p), // 胴体の色（チーム分けに使う）
          c2: shortsColor(ctx, p), // パンツの色（審判との見分けに使う）
          p: torsoPalette(ctx, p), // 胴体の色の組み合わせ（腕やボールで隠れても見分けやすい）
          p2: shortsPalette(ctx, p),
          ...hints(p),
          ...(shirts[k] ? { n: shirts[k] } : {}), // 背番号の数字らしさ（同じ人かを見分けるのに使う）
        })),
      };
      if (balls.length) frame.balls = balls.map((b) => [Math.round(b.x + roi.x), Math.round(b.y + roi.y), round2(b.score)]);
      frames.push(frame);
      if (watch) {
        await watch.add(frame, rimsOf(rims));
        const half = t + 0.5 / fps;
        if (watch.busy() && half < duration) { await seekTo(v, half); watch.between(); }
      }
      const elapsed = (performance.now() - started) / 1000;
      onProgress && onProgress({ done: i + 1, total, secondsLeft: (elapsed / (i + 1)) * (total - i - 1) });
    }

    if (watch) await watch.finish();

    // hoops：ボールと審判も調べた結果（前の版の結果や「速い」「正確」には無い）
    // rim：リングの場所（見つからなければ null。前の版の結果には無い）。コマごとの rim は、カメラが動いてそこからずれたときだけ
    const extra = detector.hoops ? { hoops: true, rim: ring && [Math.round(ring.x), Math.round(ring.y)] } : {};
    return { version: 3, fps, duration, videoW: vw, videoH: vh, roi, ...extra, frames };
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
