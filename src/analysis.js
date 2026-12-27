// 段階③：動画を事前にまとめて解析し、各時刻の「人の枠」を記録する
//
// 記録するのは動画の上の枠（ピクセル）だけ。コート上の位置は表示するときに
// 位置合わせを使って計算するので、あとから位置合わせを直しても解析し直さなくてよい。

import { torsoColor, shortsColor, torsoPalette, shortsPalette } from './colors.js';
import { waitForNew } from './freshFrame.js';
import { whoseNumber } from './hoops.js';
import { oneAtATime, overlap } from './overlap.js';
import { emptyFrames, framesIn } from './range.js';
import { cutPatch, packDigits, readDigits } from './shirtReader.js';
import { NO_WATCH } from './stopwatch.js';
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

// drawSquare で描いた範囲 area をAIに見せる（see）。見つかったものの場所と大きさは、動画のpxに直す
async function detectSquare(see, ctx, area) {
  const { balls, rims } = await see(ctx.canvas);
  const k = area.size / LOOK_PX;
  const inVideo = (list) => list.map((q) => ({ ...q, x: area.x + q.x * k, y: area.y + q.y * k, w: q.w * k }));
  return { balls: inVideo(balls), rims: inVideo(rims) };
}

// リングを探す。detectAll() は、いまの時刻のコートの範囲をAIに見せて { people, rims }（動画のpx）を返す。see(canvas) は、その絵をAIに見せる
// from〜to：調べる範囲（秒）　→ { x, y, m: リングの所での1mの長さ（px） }。見つからなければ null
async function findRim({ v, see, seek, calibration, detectAll, shouldStop, from, to }) {
  const median = (list) => list.sort((a, b) => a - b)[list.length >> 1];
  const people = [], found = [];
  const ctx = newCanvas(LOOK_PX, LOOK_PX);
  let rim = null;
  for (const at of LOOKS) {
    if (shouldStop && shouldStop()) return null;
    await seek(v, from + (to - from) * at);
    const all = await detectAll();
    people.push(...all.people);
    const guess = guessRim(people, calibration);
    if (!guess) continue;
    let seen = chooseRim(all.rims, guess, RIM_REACH * guess.m);
    if (!seen) {
      const area = { x: guess.x - (SEARCH_M / 2) * guess.m, y: guess.y - (SEARCH_M / 2) * guess.m, size: SEARCH_M * guess.m };
      drawSquare(ctx, v, area);
      seen = chooseRim((await detectSquare(see, ctx, area)).rims, guess, RIM_REACH * guess.m);
    }
    if (!seen) continue;
    found.push(seen);
    rim = { x: median(found.map((r) => r.x)), y: median(found.map((r) => r.y)) };
    if (found.filter((r) => Math.hypot(r.x - rim.x, r.y - rim.y) < SAME_RIM * guess.m).length >= ENOUGH) break;
  }
  const m = rim && courtCamera(calibration, rim)?.m;
  return m ? { ...rim, m } : null;
}

// リングのまわりを、解析の間ずっと見張る。add は、そのコマを出している動画 v と、AIの結果を入れたコマ frame、そのコマに見えたリング rims を渡す
//   （動画を使うのは呼んだときだけ。答えを待つ間に、次のコマへ進めてよい）
// busy() の間は、次のコマとの間へ動画を進めて between(v) を呼ぶと、そこのネットも見る
function watchRing({ see, fps, start, clock }) {
  const { m } = start, follow = followRing(start, m);
  const ctx = newCanvas(SMALL, SMALL, { willReadFrequently: true });
  const picture = (v, rim) => clock.run('ring', () => {
    drawSquare(ctx, v, smallArea(rim, m));
    return shrink(ctx.getImageData(0, 0, SMALL, SMALL).data);
  });
  const zooms = [newCanvas(LOOK_PX, LOOK_PX), newCanvas(LOOK_PX, LOOK_PX)]; // もう一度見せるかは1枚あとに決まるので、2枚を交互に使う
  const watch = watchRim({ fps });
  let count = 0, last = start; // last：いちばん新しいリングの場所
  return {
    async add(v, frame, rims) {
      const { rim, small } = follow(rims, (at) => picture(v, at));
      last = rim;
      if (rim !== start) frame.rim = [Math.round(rim.x), Math.round(rim.y)];
      const zoom = zooms[count++ % 2], area = zoomArea(rim, m, v.videoWidth, v.videoHeight);
      clock.run('ring', () => drawSquare(zoom, v, area));
      await watch.add({
        frame, rim, m, small,
        look: async () => (await detectSquare(see, zoom, area)).balls
          .filter((b) => b.w > BALL_SIZE[0] * m && b.w < BALL_SIZE[1] * m)
          .map((b) => [Math.round(b.x), Math.round(b.y), round2(b.score)]),
      });
    },
    busy: () => watch.busy(),
    between: (v) => watch.between(picture(v, last)),
    finish: () => watch.finish(),
  };
}

// 表示中の動画とは別に、解析用の動画をこっそり用意する
export function openVideo(src) {
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.preload = 'auto';
  v.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0;pointer-events:none';
  document.body.append(v);
  v.src = src;
  const ready = new Promise((resolve, reject) => {
    v.addEventListener('loadeddata', () => resolve(v), { once: true });
    v.addEventListener('error', () => reject(new Error('動画を読み込めませんでした')), { once: true });
  });
  ready.catch(() => {}); // 失敗は、待ったときに伝える
  return { v, ready };
}
export function closeVideo({ v }) {
  v.removeAttribute('src');
  v.load();
  v.remove();
}

const SECOND = 3000; // ミリ秒。2つ目の動画がこの間に開けなければ、1つで進める

// 解析する。range：調べる範囲 { from, to }（秒。null なら動画全体）
// onProgress({ done, total, secondsLeft, result })。result は途中までの結果（コマはこのあとも増えていく）。shouldStop() が true になったら途中でやめる
// videos：交互に使う動画の数（2か1）、clock：時間の内訳を取る stopwatch（どちらも、速さを測り比べるときに使う。結果は変わらない）
export async function analyzeVideo({ src, detector, calibration, fps = 3, range = null, onProgress, shouldStop, videos = 2, clock = NO_WATCH }) {
  // 動画は2つ開き、片方のコマをAIが調べている間に、もう片方を次のコマへ進めておく
  const opened = Array.from({ length: videos }, () => openVideo(src)), queue = oneAtATime();
  const ai = { run: (job) => queue.run(() => clock.run('ai', job)), idle: queue.idle };
  const tiny = newCanvas(32, 18, { willReadFrequently: true }); // 新しい絵になったかを見るための、小さな写し
  const glance = (video) => { tiny.clearRect(0, 0, 32, 18); tiny.drawImage(video, 0, 0, 32, 18); return tiny.getImageData(0, 0, 32, 18).data; };
  const seek = (video, t) => clock.run('seek', async () => {
    const before = video.currentTime !== t && glance(video);
    await seekTo(video, t);
    if (before) await waitForNew(() => glance(video), before, () => new Promise((done) => { setTimeout(done, 10); }));
  });
  // 絵をAIに見せる。絵はその場でAIに渡す形にするので、答えを待つ間に描きかえてよい（「速い」「正確」は、順番が来るまでそのままにしておく）
  const prepare = (canvas, w, h) => clock.run('prepare', () => (detector.prepare ? detector.prepare(canvas, w, h) : () => detector.detect(canvas, w, h)));
  const see = (canvas) => ai.run(prepare(canvas, canvas.width, canvas.height));
  try {
    const v = await opened[0].ready;
    const vw = v.videoWidth, vh = v.videoHeight;
    const duration = v.duration;
    const roi = courtRegion(calibration, vw, vh);
    const slotOf = (video) => ({ v: video, ctx: newCanvas(roi.w, roi.h, { willReadFrequently: true }) });
    const first = slotOf(v);
    const draw = (slot) => clock.run('draw', () => slot.ctx.drawImage(slot.v, roi.x, roi.y, roi.w, roi.h, 0, 0, roi.w, roi.h)); // コートの範囲
    const boxOf = (p) => [p.xmin + roi.x, p.ymin + roi.y, p.xmax + roi.x, p.ymax + roi.y]; // AIの答えは、切り抜いた絵のpx
    const rimsOf = (list) => list.map((r) => ({ ...r, x: r.x + roi.x, y: r.y + roi.y }));

    const ring = detector.hoops ? await findRim({
      v, see, seek, calibration, shouldStop, from: range?.from ?? 0, to: range?.to ?? duration,
      detectAll: async () => { draw(first); const { people, rims } = await see(first.ctx.canvas); return { people: people.map(boxOf), rims: rimsOf(rims) }; },
    }) : null;
    const watch = ring && watchRing({ see, fps, start: ring, clock });

    const second = opened[1] && await Promise.race([opened[1].ready.catch(() => null), new Promise((done) => { setTimeout(done, SECOND, null); })]);
    const { first: skip, last } = framesIn(range, duration, fps), total = last - skip + 1; // skip：調べない、前のコマの数
    const timeOf = (k) => Math.min((skip + k) / fps, Math.max(0, duration - 0.05));
    const frames = emptyFrames(skip, fps);
    // hoops：ボールと審判も調べた結果（前の版の結果や「速い」「正確」には無い）
    // rim：リングの場所（見つからなければ null。前の版の結果には無い）。コマごとの rim は、カメラが動いてそこからずれたときだけ
    const extra = detector.hoops ? { hoops: true, rim: ring && [Math.round(ring.x), Math.round(ring.y)] } : {};
    const result = { version: 3, fps, duration, videoW: vw, videoH: vh, roi, ...extra, ...(skip ? { first: skip } : {}), frames };
    const started = performance.now();

    // 1コマ分の記録。ctx はAIに見せた絵
    const read = (ctx, t, { people, balls, numbers }) => {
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
      return frame;
    };

    const slots = second ? [first, slotOf(second)] : [first];
    const finished = await overlap({
      total, ai, slots,
      stopped: () => !!shouldStop && shouldStop(),
      show: async (slot, k) => { await seek(slot.v, timeOf(k)); draw(slot); },
      look: ({ ctx }) => prepare(ctx.canvas, roi.w, roi.h),
      finish: async (slot, k, found, free) => {
        const t = timeOf(k), frame = clock.run('read', () => read(slot.ctx, t, found)), { v: video } = slot;
        frames.push(frame);
        if (watch) {
          const added = watch.add(video, frame, rimsOf(found.rims)); // 拡大してもう一度見せるときは、答えまで間がある
          const half = t + 0.5 / fps, wanted = () => watch.busy() && half < duration;
          // 答えを待つ間に、次のコマとの間か、次のコマへ進めておく
          const between = wanted() && seek(video, half), next = !between && free();
          await added;
          if (wanted()) {
            if (between) await between;
            else { await next; await seek(video, half); } // 答えを見て、間も見ることになった：もどって見る
            watch.between(video);
            if (next) await seek(video, timeOf(k + slots.length));
          } else if (between) await between;
        }
        const elapsed = (performance.now() - started) / 1000;
        onProgress && onProgress({ done: k + 1, total, secondsLeft: (elapsed / (k + 1)) * (total - k - 1), result });
      },
    });
    if (!finished) return null;
    if (watch) await watch.finish();
    return result;
  } finally {
    opened.forEach(closeVideo);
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
