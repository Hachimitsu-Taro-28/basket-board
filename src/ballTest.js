// ボールの試作の確認用ページ：動画の10秒間を細かく調べ、見つけたボールを重ねて見せる
import './style.css';
import './ballTest.css';
import { seekTo } from './analysis.js';
import { tiles, mergeBalls, ballPath, summarize } from './ballPath.js';

const FPS = 10; // ボールは速いので、選手（1秒に3回）より細かく調べる
const LENGTH = 10; // 秒
const VIEW_W = 960; // 結果を見せる絵の横幅

const $ = (id) => document.getElementById(`bt-${id}`);
const video = $('video'), canvas = $('canvas'), ctx = canvas.getContext('2d');
let url = null, stop = false, running = false, playing = null;
let shown = null; // いま見せている結果 { frames: [{ t, img, balls }], path, scale }
let drawSeq = 0;

function seg(el) {
  el.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
    if (!running) el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  }));
  return () => el.querySelector('.on');
}
const model = seg($('model')), split = seg($('split'));

function clearShown() {
  setPlaying(false);
  if (shown) shown.frames.forEach((f) => URL.revokeObjectURL(f.img));
  shown = null;
}

$('file').addEventListener('change', () => {
  const file = $('file').files[0];
  $('file').value = '';
  if (!file || running) return;
  if (url) URL.revokeObjectURL(url);
  url = URL.createObjectURL(file);
  video.src = url;
  clearShown();
  $('name').textContent = file.name;
  $('table').tBodies[0].replaceChildren();
  $('result').hidden = true;
  $('setup').hidden = false;
  $('status').textContent = '';
});
video.addEventListener('error', () => { if (video.getAttribute('src')) $('status').textContent = 'この動画は再生できませんでした。'; });

$('stop').addEventListener('click', () => { stop = true; });
$('start').addEventListener('click', async () => {
  if (running || !video.videoWidth) return;
  running = true; stop = false;
  video.pause();
  video.controls = false;
  $('start').disabled = true; $('stop').hidden = false; $('progress').hidden = false;
  const w = video.videoWidth, h = video.videoHeight, from = video.currentTime;
  const [cols, rows] = split().dataset.v.split('x').map(Number);
  const label = `${model().textContent}・${split().textContent}`;
  const frames = [];
  let detector = null, lock = null;
  try {
    try { lock = await navigator.wakeLock?.request('screen'); } catch { /* 使えなくても続ける */ }
    $('status').textContent = 'AIを準備しています…';
    const { loadDetector } = await import('./detector.js');
    detector = await loadDetector({ quality: model().dataset.v, onProgress: (p) => {
      $('status').textContent = `AIの部品を読み込んでいます… ${Math.round(p * 100)}%`;
      $('progress').value = p;
    } });

    const full = document.createElement('canvas');
    full.width = w; full.height = h;
    const fctx = full.getContext('2d', { willReadFrequently: true });
    const part = document.createElement('canvas');
    const pctx = part.getContext('2d', { willReadFrequently: true });
    const view = document.createElement('canvas');
    const scale = Math.min(1, VIEW_W / w);
    view.width = Math.round(w * scale); view.height = Math.round(h * scale);

    const total = Math.max(1, Math.floor(Math.min(LENGTH, video.duration - from) * FPS));
    const started = performance.now();
    for (let i = 0; i < total && !stop; i++) {
      const t = Math.min(from + i / FPS, Math.max(0, video.duration - 0.05));
      if (Math.abs(video.currentTime - t) > 1e-3) await seekTo(video, t);
      fctx.drawImage(video, 0, 0, w, h);
      const balls = [];
      for (const q of tiles(w, h, cols, rows)) {
        part.width = q.w; part.height = q.h;
        pctx.drawImage(full, q.x, q.y, q.w, q.h, 0, 0, q.w, q.h);
        for (const b of await detector.detectBalls(part)) balls.push({ ...b, x: b.x + q.x, y: b.y + q.y });
      }
      view.getContext('2d').drawImage(full, 0, 0, view.width, view.height);
      const blob = await new Promise((r) => view.toBlob(r, 'image/jpeg', 0.8));
      frames.push({ t, img: URL.createObjectURL(blob), balls: mergeBalls(balls) });
      const left = ((performance.now() - started) / (i + 1)) * (total - i - 1) / 1000;
      $('progress').value = (i + 1) / total;
      $('status').textContent = `調べています… ${i + 1} / ${total} コマ（のこり 約${Math.ceil(left)}秒）`;
    }
    const sec = (performance.now() - started) / 1000;
    if (stop) {
      frames.forEach((f) => URL.revokeObjectURL(f.img));
      $('status').textContent = '中止しました。';
      return;
    }
    clearShown();
    shown = { frames, path: ballPath(frames.map((f) => f.balls), { width: w, fps: FPS }), scale };
    canvas.width = view.width; canvas.height = view.height;
    const s = summarize(shown.path, FPS);
    const tr = document.createElement('tr');
    [label, `${s.found} / ${s.total}（${Math.round((100 * s.found) / s.total)}%）`, `${s.longestGap.toFixed(1)}秒`,
      `${Math.round(sec)}秒${detector.device === 'webgpu' ? '' : '（遅い方式）'}`]
      .forEach((x) => { const td = document.createElement('td'); td.textContent = x; tr.append(td); });
    $('table').tBodies[0].append(tr);
    $('seek').max = String(frames.length - 1);
    $('result').hidden = false;
    $('status').textContent = '終わりました。下の結果を見てください。';
    go(0);
  } catch (e) {
    console.error(e);
    frames.forEach((f) => URL.revokeObjectURL(f.img));
    $('status').textContent = `調べられませんでした（${e.message || e}）`;
  } finally {
    running = false;
    video.controls = true;
    $('start').disabled = false; $('stop').hidden = true; $('progress').hidden = true;
    try { detector?.dispose(); lock?.release(); } catch { /* なし */ }
    if (Number.isFinite(from)) video.currentTime = from; // 別の調べ方で同じ所を試せるように
  }
});

// ---------- 結果を見る ----------
async function go(i) {
  if (!shown) return;
  i = Math.max(0, Math.min(shown.frames.length - 1, i));
  $('seek').value = String(i);
  const { frames, path, scale } = shown, f = frames[i], me = ++drawSeq;
  const img = new Image();
  img.src = f.img;
  try { await img.decode(); } catch { return; }
  if (me !== drawSeq) return;
  ctx.drawImage(img, 0, 0);
  const ring = (b, color, width) => {
    ctx.strokeStyle = color; ctx.lineWidth = width;
    ctx.beginPath(); ctx.arc(b.x * scale, b.y * scale, Math.max(8, b.r * scale + 5), 0, Math.PI * 2); ctx.stroke();
  };
  f.balls.filter((b) => b !== path[i]).forEach((b) => ring(b, '#bbb', 1.5));
  ctx.strokeStyle = 'rgba(255,140,0,0.6)'; ctx.lineWidth = 3; ctx.beginPath();
  path.slice(Math.max(0, i - FPS), i + 1).filter(Boolean).forEach((b, k) => (k ? ctx.lineTo(b.x * scale, b.y * scale) : ctx.moveTo(b.x * scale, b.y * scale)));
  ctx.stroke();
  if (path[i]) ring(path[i], '#ff8c00', 4);
  $('pos').textContent = `${i + 1} / ${frames.length}　${path[i] ? `ボールあり（自信 ${Math.round(path[i].s * 100)}%）` : '見つからない'}`;
}
const at = () => Number($('seek').value);
function setPlaying(on) {
  clearInterval(playing);
  playing = on ? setInterval(() => go(at() >= shown.frames.length - 1 ? 0 : at() + 1), 2000 / FPS) : null; // 半分の速さ
  $('play').textContent = on ? '❚❚ 止める' : '▶ ゆっくり再生';
}
$('seek').addEventListener('input', () => { setPlaying(false); go(at()); });
$('prev').addEventListener('click', () => { setPlaying(false); go(at() - 1); });
$('next').addEventListener('click', () => { setPlaying(false); go(at() + 1); });
$('play').addEventListener('click', () => setPlaying(!playing));
