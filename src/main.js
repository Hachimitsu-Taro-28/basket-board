import './style.css';
import { drawCourt } from './court.js';
import { createMarkers } from './markers.js';
import { setupPlayer } from './player.js';
import { setupCalibration } from './calibration.js';
import { setupAnalysis } from './analysisView.js';
import { setupSaveLoad } from './saveLoad.js';
import { setupSceneView } from './sceneView.js';

const $ = (id) => document.getElementById(id);
const main = $('main');
let saveLoad = null; // 段階⑤（下で作る）。作業内容が変わるたびに知らせて自動保存する
const changed = () => saveLoad && saveLoad.changed();

// ---------- 作戦盤 ----------
const svg = $('court');
drawCourt(svg);

const deleteBtn = $('delete');
const markers = createMarkers(svg, {
  onSelectChange: (m) => { deleteBtn.disabled = !m; },
  onChange: changed,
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

// ---------- 場面の分析 ----------
const sceneView = setupSceneView({
  video: $('video'),
  board: svg,
  seekRange: $('seek-range'),
  main,
  analysis,
  ui: {
    openBtn: $('scene-open'),
    panel: $('scene-panel'),
    range: $('scene-range'),
    startBtn: $('scene-start'),
    endBtn: $('scene-end'),
    loopBtn: $('scene-loop'),
    draw: $('scene-draw'),
    table: $('scene-table'),
    saveBtn: $('scene-save'),
    list: $('scene-list'),
  },
  onChange: changed, // 残した場面が変わったら自動保存
});
analysis.onChange(() => sceneView.refresh());
// 場面の分析は作戦盤を使うので、「動画だけ」のときは並べる表示にする
$('scene-open').addEventListener('click', () => { if (main.classList.contains('mode-video')) setMode('both'); });

// ---------- 保存と読み込み（段階⑤） ----------
saveLoad = setupSaveLoad({
  saveBtn: $('save-btn'),
  openInput: $('open-file'),
  calibration,
  analysis,
  markers,
  scenes: { get: () => sceneView.scenes, set: (list) => sceneView.setScenes(list) },
});
calibration.onChange(changed);
analysis.onChange(changed); // 解析の始まりと終わりも知らせてくる（解析中は保存ボタンを使えなくする）

// ---------- 動画 ----------
setupPlayer({
  video: $('video'),
  fileInput: $('file'),
  playBtn: $('play'),
  seek: $('seek'),
  timeLabel: $('time'),
  emptyMsg: $('video-empty'),
  onLoaded: (w, h, info) => {
    analysis.clear();
    sceneView.reset();
    calibration.setVideoSize(w, h);
    saveLoad.videoLoaded({ ...info, width: w, height: h });
  },
  onError: () => { analysis.clear(); calibration.clearVideo(); saveLoad.videoCleared(); },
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
if (import.meta.env.DEV) window.__app = { analysis, calibration, markers, sceneView };

// 2本指での拡大縮小は、画面のどこでもできるようにしている（指の操作は touch.js で見分ける）
