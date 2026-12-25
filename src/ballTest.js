// バスケ専用AIの確認用ページ：動画の10秒間を調べ、見つけた結果とかかった時間を見せる
import './style.css';
import './ballTest.css';
import { seekTo } from './analysis.js';

const LENGTH = 10; // 秒
const VIEW_W = 960; // 結果を見せる絵の横幅

const HAVE = 0.4; // これ以上の自信があれば「持つ選手」「シュート」とする
const KINDS = {
  ball: { label: 'ボール', color: '#ff8c00' },
  player: { label: '選手', color: '#19d3f3' },
  holder: { label: 'ボールを持つ選手', color: '#ffe600' },
  shooter: { label: 'シュート', color: '#ff3b30' },
  referee: { label: '審判など', color: '#a0a0a0' },
};
// 見つけた結果 → 絵に描く枠 [{ kind, label, color, s, b }]
function toBoxes({ people, balls }) {
  const list = people.map((p) => {
    const kind = p.ref ? 'referee' : p.shot >= HAVE && p.shot > p.have ? 'shooter' : p.have >= HAVE ? 'holder' : 'player';
    return { kind, s: kind === 'shooter' ? p.shot : kind === 'holder' ? p.have : p.score, b: [p.xmin, p.ymin, p.xmax, p.ymax] };
  });
  for (const b of balls) if (b.score >= HAVE) list.push({ kind: 'ball', s: b.score, b: [b.x - 6, b.y - 6, b.x + 6, b.y + 6] });
  return list.map((d) => ({ ...KINDS[d.kind], ...d }));
}
// 持つ選手が見つかったコマの数と、1コマあたりの選手の人数
function summarize(frames) {
  const isPlayer = (d) => d.kind !== 'ball' && d.kind !== 'referee';
  const players = frames.reduce((n, f) => n + f.filter(isPlayer).length, 0) / frames.length;
  return { frames: frames.length, holder: frames.filter((f) => f.some((d) => d.kind === 'holder' || d.kind === 'shooter')).length, players: Math.round(players * 10) / 10 };
}

const $ = (id) => document.getElementById(`bt-${id}`);
const video = $('video'), canvas = $('canvas'), ctx = canvas.getContext('2d');
let url = null, stop = false, running = false, playing = null;
let detector = null; // 一度準備したら、次に調べるときも使う
let shown = null; // いま見せている結果 { frames: [{ img, dets }], scale, fps }
let drawSeq = 0;

for (const [kind, k] of Object.entries(KINDS)) {
  const li = document.createElement('li');
  li.dataset.kind = kind;
  li.style.setProperty('--c', k.color);
  li.textContent = k.label;
  $('legend').append(li);
}
$('fps').querySelectorAll('button').forEach((b) => b.addEventListener('click', () => {
  if (!running) $('fps').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
}));

function clearShown() {
  setPlaying(false);
  shown?.frames.forEach((f) => URL.revokeObjectURL(f.img));
  shown = null;
}
const duration = (sec) => (sec < 90 ? `約${Math.round(sec)}秒` : `約${Math.round(sec / 60)}分`);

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

$('stop').addEventListener('click', () => { stop = true; $('status').textContent = '中止しています…'; });
$('start').addEventListener('click', async () => {
  if (running) return;
  if (!video.videoWidth) { $('status').textContent = '動画の準備ができてから、もう一度押してください。'; return; }
  running = true; stop = false;
  video.pause();
  video.controls = false;
  $('start').disabled = true; $('stop').hidden = false;
  $('progress').hidden = false; $('progress').value = 0;
  const w = video.videoWidth, h = video.videoHeight, from = video.currentTime;
  const fps = Number($('fps').querySelector('.on').dataset.v);
  const frames = [];
  let lock = null, kept = false;
  try {
    try { lock = await navigator.wakeLock?.request('screen'); } catch { /* 使えなくても続ける */ }
    if (!detector) {
      $('status').textContent = 'AIを準備しています…（初回は1分ほどかかることがあります）';
      const { loadHoopsDetector } = await import('./hoopsDetector.js');
      detector = await loadHoopsDetector({ onProgress: (p) => {
        $('progress').value = p;
        $('status').textContent = p < 1 ? `AIの部品を読み込んでいます… ${Math.floor(p * 100)}%` : 'AIを準備しています…';
      } });
    }
    const view = document.createElement('canvas');
    const scale = Math.min(1, VIEW_W / w);
    view.width = Math.round(w * scale); view.height = Math.round(h * scale);

    const total = Math.max(1, Math.floor(Math.min(LENGTH, video.duration - from) * fps));
    const started = performance.now();
    for (let i = 0; i < total && !stop; i++) {
      const t = Math.min(from + i / fps, Math.max(0, video.duration - 0.05));
      if (Math.abs(video.currentTime - t) > 1e-3) await seekTo(video, t);
      const dets = toBoxes(await detector.detect(video, w, h));
      view.getContext('2d').drawImage(video, 0, 0, view.width, view.height);
      const blob = await new Promise((r) => view.toBlob(r, 'image/jpeg', 0.8));
      frames.push({ img: URL.createObjectURL(blob), dets });
      const left = ((performance.now() - started) / (i + 1)) * (total - i - 1) / 1000;
      $('progress').value = (i + 1) / total;
      $('status').textContent = `調べています… ${i + 1} / ${total} コマ（のこり ${duration(left)}）`;
    }
    if (stop) { $('status').textContent = '中止しました。'; return; }
    const sec = (performance.now() - started) / 1000;
    clearShown();
    shown = { frames, scale, fps };
    kept = true;
    canvas.width = view.width; canvas.height = view.height;
    const s = summarize(frames.map((f) => f.dets));
    const tr = document.createElement('tr');
    [`1秒に${fps}回・${detector.device === 'webgpu' ? '速い方式' : '遅い方式'}`, `${sec.toFixed(1)}秒（1コマ ${(sec / total).toFixed(2)}秒）`,
      duration((sec / total) * fps * 60), `${s.holder} / ${s.frames}`, `${s.players}人`]
      .forEach((x) => { const td = document.createElement('td'); td.textContent = x; tr.append(td); });
    $('table').tBodies[0].append(tr);
    $('seek').max = String(frames.length - 1);
    $('result').hidden = false;
    $('status').textContent = '終わりました。下の結果を見てください。';
    go(0);
  } catch (e) {
    console.error(e);
    $('status').textContent = `調べられませんでした（${e?.message || e}）`;
  } finally {
    if (!kept) frames.forEach((f) => URL.revokeObjectURL(f.img));
    running = false;
    video.controls = true;
    $('start').disabled = false; $('stop').hidden = true; $('progress').hidden = true;
    lock?.release().catch(() => {});
    video.currentTime = from; // 別の調べ方で同じ所を試せるように
  }
});

// ---------- 結果を見る ----------
async function go(i) {
  if (!shown) return;
  i = Math.max(0, Math.min(shown.frames.length - 1, i));
  $('seek').value = String(i);
  const { frames, scale } = shown, f = frames[i], me = ++drawSeq;
  const img = new Image();
  img.src = f.img;
  try { await img.decode(); } catch { return; }
  if (me !== drawSeq) return;
  ctx.drawImage(img, 0, 0);
  for (const d of [...f.dets].reverse()) {
    const [x0, y0, x1, y1] = d.b.map((v) => v * scale);
    const main = d.kind === 'holder' || d.kind === 'shooter';
    ctx.strokeStyle = d.color; ctx.lineWidth = main ? 5 : 2;
    ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  }
  const main = f.dets.find((d) => d.kind === 'shooter') || f.dets.find((d) => d.kind === 'holder');
  $('pos').textContent = `${i + 1} / ${frames.length}　${main ? `${main.label}（自信 ${Math.round(main.s * 100)}%）` : '持つ選手は見つからない'}`;
}
const at = () => Number($('seek').value);
function setPlaying(on) {
  clearInterval(playing);
  playing = on ? setInterval(() => go(at() >= shown.frames.length - 1 ? 0 : at() + 1), 2000 / shown.fps) : null; // 半分の速さ
  $('play').textContent = on ? '❚❚ 止める' : '▶ ゆっくり再生';
}
$('seek').addEventListener('input', () => { setPlaying(false); go(at()); });
$('prev').addEventListener('click', () => { setPlaying(false); go(at() - 1); });
$('next').addEventListener('click', () => { setPlaying(false); go(at() + 1); });
$('play').addEventListener('click', () => setPlaying(!playing));
