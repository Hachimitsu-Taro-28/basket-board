import './style.css';
import { drawCourt } from './court.js';
import { createMarkers } from './markers.js';
import { setupPlayer } from './player.js';
import { setupCalibration } from './calibration.js';
import { setupAnalysis } from './analysisView.js';
import { setupSaveLoad } from './saveLoad.js';
import { setupSceneView } from './sceneView.js';
import { setupShotView } from './shotView.js';
import { setupSummary } from './summaryView.js';
import { setupScreens, setupMenu } from './screens.js';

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
    linesBtn: $('calib-lines'),
  },
});

$('calib-open').addEventListener('click', () => {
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

// ---------- 分析：スタッツ ----------
const buttons = (id) => [...$(id).querySelectorAll('button')];
const shotView = setupShotView({
  video: $('video'),
  board: svg,
  main,
  analysis,
  ui: {
    sceneRange: $('scene-range'),
    rangeBtns: buttons('shot-range'),
    ruleBtns: buttons('point-rule'),
    check: $('shot-check'),
    table: $('shot-table'),
    attackTable: $('attack-table'),
    attackList: $('attack-list'),
    note: $('shot-note'),
    add: $('shot-add'),
    addLoss: $('loss-add'),
    who: $('shot-who'),
    time: $('shot-time'),
    count: $('shot-count'),
    score: $('shot-score'),
    prev: $('shot-prev'),
    next: $('shot-next'),
    again: $('shot-again'),
    close: $('shot-close'),
    cancel: $('shot-cancel'),
    edit: $('shot-edit'),
    lost: $('shot-lost'),
    result: $('shot-result'),
    madeBtns: buttons('shot-made'),
    zoneBtns: buttons('shot-zone'),
    ok: $('shot-ok'),
    change: $('shot-change'),
    off: $('shot-off'),
    creditName: $('credit-name'),
    creditWho: $('credit-who'),
    creditOk: $('credit-ok'),
    creditChange: $('credit-change'),
    creditNone: $('credit-none'),
    creditWhy: $('credit-why'),
    choices: $('shot-choices'),
    help: $('shot-help'),
    ask: $('shot-ask'),
    earlier: $('shot-earlier'),
    later: $('shot-later'),
    undo: $('shot-undo'),
  },
  showVideo: () => screens.showVideo(),
  stopLoop: () => sceneView.stopLoop(),
  followAttack: (t0, t1) => sceneView.followAttack(t0, t1),
});

// ---------- 試合のまとめ ----------
setupSummary({
  analysis,
  ui: { open: $('summary-open'), dialog: $('summary'), sheet: $('summary-sheet'), share: $('summary-share'), print: $('summary-print'), close: $('summary-close') },
});

// ---------- 場面の分析 ----------
const sceneView = setupSceneView({
  video: $('video'),
  board: svg,
  seekRange: $('seek-range'),
  analysis,
  shots: shotView,
  ui: {
    range: $('scene-range'),
    startBtn: $('scene-start'),
    endBtn: $('scene-end'),
    loopBtn: $('scene-loop'),
    draw: $('scene-draw'),
    table: $('scene-table'),
    totals: $('scene-totals'),
    ballParts: $('ball-parts'),
    saveBtn: $('scene-save'),
    list: $('scene-list'),
    listBtn: $('scene-list-open'),
  },
  onChange: changed, // 残した場面が変わったら自動保存
  onListChange: () => sceneMenu.close(), // 残した場面を開いたら一覧を閉じる
});
const sceneMenu = setupMenu($('scene-list-open'), $('scene-list'));
analysis.onPick((chain) => sceneView.pick(chain));
analysis.onChange(() => sceneView.refresh());

// ---------- 画面の切り替え（準備・手直し・分析） ----------
const screens = setupScreens({ main, calibration, analysis, sceneView });
calibration.onChange(() => screens.refresh());
analysis.onChange(() => screens.refresh());

// ---------- 保存と読み込み（段階⑤） ----------
saveLoad = setupSaveLoad({
  saveBtn: $('save-btn'),
  openInput: $('open-file'),
  calibration,
  analysis,
  markers,
  scenes: { get: () => sceneView.scenes, set: (list) => sceneView.setScenes(list) },
  onApplied: () => screens.afterLoad(),
});
calibration.onChange(changed);
analysis.onChange(changed); // 解析の始まりと終わりも知らせてくる（解析中は保存ボタンを使えなくする）

// ---------- 動画 ----------
setupPlayer({
  video: $('video'),
  fileInput: $('file'),
  playBtn: $('play'),
  seek: $('seek'),
  speed: $('speed'),
  timeLabel: $('time'),
  emptyMsg: $('video-empty'),
  onLoaded: (w, h, info) => {
    analysis.clear();
    sceneView.reset();
    calibration.setVideoSize(w, h);
    screens.setVideo(info.name || '動画');
    saveLoad.videoLoaded({ ...info, width: w, height: h });
  },
  onError: () => { analysis.clear(); calibration.clearVideo(); screens.setVideo(null); saveLoad.videoCleared(); },
});

// 開発中だけ、動作確認のために中身を見られるようにする（公開版には入らない）
if (import.meta.env.DEV) window.__app = { analysis, calibration, markers, sceneView, screens };

// 2本指での拡大縮小は、画面のどこでもできるようにしている（指の操作は touch.js で見分ける）

// アドレスの後ろに ?speed を付けて開いたときだけ、解析の速さを測り比べるボタンを出す
if (new URLSearchParams(location.search).has('speed')) {
  import('./speedTest.js').then(({ setupSpeedTest }) => setupSpeedTest({ video: $('video'), calibration, menu: $('display-menu') }));
}
