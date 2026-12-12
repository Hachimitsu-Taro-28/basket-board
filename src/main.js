import './style.css';
import { drawCourt } from './court.js';
import { createMarkers } from './markers.js';
import { setupPlayer } from './player.js';
import { setupCalibration } from './calibration.js';
import { setupAnalysis } from './analysisView.js';

const $ = (id) => document.getElementById(id);
const main = $('main');

// ---------- 作戦盤 ----------
const svg = $('court');
drawCourt(svg);

const deleteBtn = $('delete');
const markers = createMarkers(svg, {
  onSelectChange: (m) => { deleteBtn.disabled = !m; },
});

$('add-a').addEventListener('click', () => markers.addNew('a'));
$('add-b').addEventListener('click', () => markers.addNew('b'));
deleteBtn.addEventListener('click', () => markers.removeSelected());
$('reset').addEventListener('click', () => {
  if (confirm('マーカーを最初の配置に戻しますか？')) markers.reset();
});

// ---------- 位置合わせ（段階②） ----------
const calibration = setupCalibration({
  video: $('video'),
  overlay: $('overlay'),
  loupe: $('loupe'),
  board: svg,
  main,
  ui: {
    bar: $('calib-bar'),
    text: $('calib-text'),
    deleteBtn: $('calib-delete'),
    resetBtn: $('calib-reset'),
    doneBtn: $('calib-done'),
    openBtn: $('calib-open'),
    linesBtn: $('calib-lines'),
  },
});

$('calib-open').addEventListener('click', () => {
  if (calibration.active) { calibration.close(); return; }
  setMode('both'); // 位置合わせは動画と作戦盤の両方を使う
  calibration.open();
});

// ---------- AI解析（段階③） ----------
const analysis = setupAnalysis({
  video: $('video'),
  board: svg,
  overlay: $('overlay'),
  main,
  calibration,
});

// ---------- 動画 ----------
setupPlayer({
  video: $('video'),
  fileInput: $('file'),
  playBtn: $('play'),
  seek: $('seek'),
  timeLabel: $('time'),
  emptyMsg: $('video-empty'),
  onLoaded: (w, h) => { analysis.clear(); calibration.setVideoSize(w, h); },
  onError: () => { analysis.clear(); calibration.clearVideo(); },
});

// ---------- 表示の切り替え（並べる／動画だけ／作戦盤だけ） ----------
const modeButtons = document.querySelectorAll('#view-mode button');
function setMode(mode) {
  main.classList.remove('mode-both', 'mode-video', 'mode-court');
  main.classList.add(`mode-${mode}`);
  modeButtons.forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
}
modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    if (calibration.active && btn.dataset.mode !== 'both') return; // 位置合わせ中は並べたまま
    setMode(btn.dataset.mode);
  });
});

// 開発中だけ、動作確認のために中身を見られるようにする（公開版には入らない）
if (import.meta.env.DEV) window.__app = { analysis, calibration };

// ---------- iPadで2本指の拡大縮小をしてもページが拡大されないように ----------
document.addEventListener('gesturestart', (e) => e.preventDefault());
