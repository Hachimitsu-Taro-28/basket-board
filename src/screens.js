// 画面（準備・手直し・分析）の切り替え、準備の4つの手順、「表示」と「残した場面」のメニュー
// どの画面で何を出すかは、body の data-screen を見て style.css が決める
import { rangeText } from './range.js';
import { canOpen, screenAfterLoad, stepStates } from './screenRules.js';

const $ = (id) => document.getElementById(id);
const STEP_LABEL = [['選ぶ', '選び直す'], ['合わせる', '直す'], ['始める', 'やり直す'], ['登録', '直す']];

// ボタンを押すと開く小さなメニュー。外側をタップするか、もう一度ボタンを押すと閉じる
export function setupMenu(btn, panel) {
  const close = () => { panel.hidden = true; btn.setAttribute('aria-expanded', 'false'); };
  btn.addEventListener('click', () => {
    panel.hidden = !panel.hidden;
    btn.setAttribute('aria-expanded', String(!panel.hidden));
  });
  document.addEventListener('pointerdown', (e) => {
    if (!panel.hidden && !panel.contains(e.target) && !btn.contains(e.target)) close();
  }, true);
  close();
  return { close };
}

// 再生バーの、解析していない所。part：調べた範囲（動画全体なら null）
function showUnseen(part, duration) {
  const ends = [['seek-before', part ? part.from / duration : 0], ['seek-after', part ? 1 - part.to / duration : 0]];
  for (const [id, wide] of ends) {
    $(id).hidden = wide < 0.005;
    $(id).style.width = `${wide * 100}%`;
  }
}

export function setupScreens({ main, calibration, analysis, sceneView }) {
  let screen = 'prep';
  let videoName = null; // 開いている動画の名前（なければ null）
  let boardPick = 'analysis'; // 準備で、作戦盤に出すもの（analysis／manual）

  const tabs = [...document.querySelectorAll('#screen-tabs button')];
  const steps = [...document.querySelectorAll('#steps .step')];
  const boardBtns = [...document.querySelectorAll('#board-pick button')];
  const modeBtns = [...document.querySelectorAll('#view-mode button')];
  const displayMenu = setupMenu($('display-open'), $('display-menu'));

  const analyzed = () => !!analysis.result;
  const usable = () => analyzed() && calibration.ready; // 位置合わせを消すと、選手を作戦盤に出せない
  const busy = () => calibration.active || analysis.picking; // 位置合わせ・色の登録の途中

  // ---------- 表示（並べる／動画だけ／作戦盤だけ） ----------
  function setMode(mode) {
    main.classList.remove('mode-both', 'mode-video', 'mode-court');
    main.classList.add(`mode-${mode}`);
    modeBtns.forEach((b) => b.classList.toggle('on', b.dataset.mode === mode));
  }
  modeBtns.forEach((b) => b.addEventListener('click', () => { setMode(b.dataset.mode); displayMenu.close(); }));

  // ---------- 画面 ----------
  function show(next) {
    if (!canOpen(next, { analyzed: usable() })) next = 'prep';
    screen = next;
    refresh();
  }

  // 途中の作業を「完了」と同じように閉じる。確認でやめたら false
  function finishWork() {
    if (calibration.active) calibration.close();
    if (calibration.active) return false;
    return analysis.finishPicking();
  }

  tabs.forEach((b) => b.addEventListener('click', () => {
    if (b.dataset.screen !== screen && finishWork()) show(b.dataset.screen);
  }));
  boardBtns.forEach((b) => b.addEventListener('click', () => { boardPick = b.dataset.v; refresh(); }));

  // いまの状態に合わせて、画面全体の出し方をそろえる
  function refresh() {
    const has = analyzed();
    if (!canOpen(screen, { analyzed: usable() })) screen = 'prep';
    if (!has || analysis.picking) boardPick = 'analysis';
    if (busy()) setMode('both'); // 位置合わせと色の登録は、動画と作戦盤の両方を使う

    document.body.dataset.screen = screen;
    tabs.forEach((b) => {
      b.classList.toggle('on', b.dataset.screen === screen);
      b.disabled = analysis.busy || !canOpen(b.dataset.screen, { analyzed: usable() });
    });
    $('doc-name').textContent = videoName ?? '';

    const states = stepStates({
      video: videoName !== null, calibrated: calibration.ready, analyzed: has, teamsReady: analysis.teamsReady,
    });
    const notes = [
      videoName ?? '撮影した動画を開く',
      calibration.ready ? `${calibration.points.length}点` : 'コートの目印を4点タップ',
      has ? `${analysis.part ? `${rangeText(analysis.part)}　` : ''}1秒に${analysis.result.fps}回` : '選手の位置を見つける',
      analysis.teamsReady ? '赤・青を登録済み' : '赤と青を1人ずつタップ',
    ];
    steps.forEach((el, i) => {
      el.classList.toggle('now', states[i] === 'now');
      el.classList.toggle('off', states[i] === 'off' || busy());
      el.querySelector('.step-check').hidden = states[i] !== 'done';
      el.querySelector('small').textContent = notes[i];
      const act = el.querySelector('.step-act');
      act.querySelector('span').textContent = STEP_LABEL[i][states[i] === 'done' ? 1 : 0];
      act.classList.toggle('primary', states[i] === 'now' && !busy());
      (act.querySelector('input') || act).disabled = states[i] === 'off' || busy();
    });

    showUnseen(has ? analysis.part : null, analysis.result?.duration);
    $('steps').hidden = busy(); // 途中は、その作業の案内だけを出す
    $('display-open').disabled = busy();
    $('open-file').disabled = analysis.busy; // 色の登録中も、解析が続いていることがある
    $('board-pick').hidden = !has || busy();
    boardBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === boardPick));

    analysis.setMode(screen === 'prep' ? 'view' : screen);
    analysis.setShow(screen !== 'prep' || boardPick === 'analysis');
    sceneView.setOpen(screen === 'scene');
  }

  analysis.onTeamsDone(() => show('fix')); // チーム分けの結果を確かめて直せるように
  setMode('both');
  refresh();

  return {
    refresh,
    show,
    showVideo() { if (main.classList.contains('mode-court')) setMode('both'); }, // 「作戦盤だけ」のとき、動画も出す
    get screen() { return screen; },
    afterLoad() { show(screenAfterLoad({ analyzed: usable(), teamsReady: analysis.teamsReady })); },
    // 新しい動画を開いたとき（開けなかったときは null）
    setVideo(name) { videoName = name; boardPick = 'analysis'; show('prep'); },
  };
}
