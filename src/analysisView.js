// 段階③④の画面：解析の設定・進み具合、チーム色の登録、追跡結果の表示と手直し
import { onTap, onMultiTouch, multiTouch } from './touch.js';
import { el } from './court.js';
import { analyzeVideo } from './analysis.js';
import { buildTracks } from './tracking.js';
import { buildPossession } from './possession.js';
import { attackSide } from './attack.js';
import { addCredits } from './credits.js';
import { splitAttacks } from './attacks.js';
import { findLosses, withTeams } from './losses.js';
import { findShots } from './shotFinder.js';
import { POINTS, mergeShots } from './shots.js';
import { labToRgb } from './colors.js';
import { framesIn, partOf, rangeText, wasLooked } from './range.js';
import { setupRange } from './rangeView.js';
import { fmtDuration } from './saveFile.js';

const $ = (id) => document.getElementById(id);
const TEAM_NAME = { a: '赤', b: '青', ref: '無効', none: '不明' };
const TEAM_STROKE = { a: '#ff4d4d', b: '#3d8bff', ref: '#bbbbbb', none: '#eeeeee' };
const TAP_MOVE_LIMIT = 6;
const BALL_COLOR = '#ff8c00';
const BALL_EDIT_REACH = 0.7; // 秒。「ボールを持っている」を直したとき、前後この時間の前の手直しは消す
const AI_NOTE = {
  hoops: 'ボールを持つ選手・審判・シュートも見分けます。',
  fast: '選手だけを見つけます。ボールの記録は出ません。',
  accurate: '選手だけを時間をかけて見つけます。ボールの記録は出ません。',
};

function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec}秒`;
  return `${Math.floor(sec / 60)}分${String(sec % 60).padStart(2, '0')}秒`;
}

function setupSeg(container, initial, onChange) {
  let value = initial;
  const set = (v) => {
    value = v;
    container.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x.dataset.v === v));
  };
  container.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => { set(b.dataset.v); onChange && onChange(value); });
  });
  set(initial);
  return { get: () => value, set };
}

const EARLY = 10; // 秒。動画をこの長さだけ調べ終わったら、残りを待たずに色の登録を始める

export function setupAnalysis({ video, board, overlay, main, calibration }) {
  const dialog = $('analyze-dialog');
  const openBtn = $('analyze-open');
  const teamBtn = $('team-open');
  const boxesBtn = $('boxes-toggle');
  const quality = setupSeg($('an-quality'), 'hoops', () => updateEstimate());
  const fps = setupSeg($('an-fps'), '3', () => updateEstimate());
  const range = setupRange({ video, box: $('an-range'), onChange: () => updateEstimate() });
  const part = setupSeg($('an-part'), 'all', (v) => { if (v === 'part') range.open(); else range.close(); updateEstimate(); });

  let onPick = null; // 分析で人をタップしたとき（無効・チーム不明の人も）
  let onTeamsDone = null; // チーム色の登録が済んだとき
  const notify = () => listeners.forEach((f) => f());
  const listeners = []; // 解析結果・チーム色・手直しが変わったときに知らせる先（自動保存用）
  const state = {
    result: null,
    teams: { a: [], b: [], ref: [] },
    edits: {}, // "枚目:何人目" → { team, hidden, x, y, label, ball, prev（同じ人の、ひとつ前の枠） }
    undo: [],
    done: '', // 入れ替わりを直したあとに出す案内
    shots: [], // シュートの、直した・足した記録（中身は shots.js）
    numbers: null, // 保存してあった番号。計算し直しても、なるべく同じ番号を付ける（中身は tracking.js の numbers。新しく解析したときは null）
    found: [], // 自動で見つけたシュート
    shotList: [], // 2つを合わせた、シュートの一覧
    losses: [], // ボールを失った場面の、直した・足した記録（中身は losses.js）
    lossList: [], // ボールを失った場面の一覧
    attacks: null, // 試合を、攻撃1回ずつに分けたもの（中身は attacks.js）。リングかボールを調べていない解析では null
    pointRule: 'normal', // 点の数え方（shots.js の POINTS）。別の動画を開いても、選び直すまで変えない
    tracking: null,
    possession: null, // だれがボールを持っていたか（バスケ専用AIで解析したときだけ）
    sideAt: null, // その時刻の並び方が、どちらの攻めに見えるか（中身は attack.js）
    selected: null, // 選んでいるチェーン
    picking: false, // チーム色の登録中
    show: true, // 作戦盤に解析結果を出すか（準備で手動マーカーを使うときは出さない）
    mode: 'view', // 選手をタップしたとき：fix＝修正メニュー、scene＝その選手を強く出す、view＝何もしない
    highlight: null, // 分析で強く出している選手 "a3" など（番号のない人は、その追跡のつながり）
    boxes: true,
    running: false,
    stop: false,
    lastT: -1,
  };
  let drag = null; // マーカーをドラッグ中の情報

  // 作戦盤の上の追跡マーカーと、動画の上の枠
  const boardLayer = el('g', { class: 'detections' });
  board.append(boardLayer);
  const boxLayer = el('g', { class: 'ov-boxes' });
  overlay.insertBefore(boxLayer, overlay.firstChild);

  // ================= 解析（段階③） =================
  function updateEstimate() {
    $('an-quality-note').textContent = AI_NOTE[quality.get()];
    const duration = video.duration || 0, chosen = range.get(), { first, last } = framesIn(chosen, duration, Number(fps.get()));
    $('an-estimate').textContent = `調べる枚数：${last - first + 1}枚（動画 ${fmtTime(duration)}${chosen ? `のうち ${fmtTime(chosen.to - chosen.from)}` : ''}）`;
  }

  openBtn.addEventListener('click', () => {
    if (!calibration.ready) { alert('先に「📐 位置合わせ」をしてください。'); return; }
    if (state.result && !confirm('解析をやり直すと、チーム色の登録と、手直し・スタッツの直しは消えます。やり直しますか？')) return;
    stopPicking();
    video.pause();
    $('an-setup').hidden = false;
    $('an-run').hidden = true;
    part.set('all');
    range.close();
    updateEstimate();
    dialog.showModal();
  });
  $('an-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => range.close());
  dialog.addEventListener('cancel', (e) => { if (state.running) e.preventDefault(); });
  $('an-stop').addEventListener('click', () => {
    if (!state.running) { dialog.close(); return; }
    askStop();
  });
  $('team-stop').addEventListener('click', askStop);
  function askStop() {
    if (confirm(`解析を中止しますか？（ここまでの結果${midway ? 'と、登録した色' : ''}は使われません）`)) state.stop = true;
  }

  // 進み具合を、解析中の窓と、色の登録の案内の両方に出す
  let midway = null; // 解析の途中で色の登録を始めたら、解析を始める前の作業（中止や失敗のときに戻す）
  let progress = null; // いちばん新しい進み具合
  function showProgress() {
    const { done, total, secondsLeft, device } = progress, rest = done >= 3 ? `のこり 約${fmtTime(secondsLeft)}` : 'のこり時間を計算中…';
    $('an-progress').value = $('team-wait').querySelector('progress').value = done / total;
    $('an-status').innerHTML = `解析中… ${done} / ${total} 枚<br>${rest}`
      + (midway && teamsReady() ? '<br>色は登録しました。終わると「手直し」へ進みます。' : '')
      + `<br><small>（${device === 'webgpu' ? '速い方式（WebGPU）' : 'ふつうの方式（WASM）'}で計算中）</small>`;
    $('team-wait').querySelector('span').textContent = `解析中 ${done} / ${total} 枚　${rest}`;
  }

  // 解析の結果を入れて、チーム色の登録へ進む（色と手直しは、はじめから）
  function takeResult(result) {
    Object.assign(state, { result, teams: { a: [], b: [], ref: [] }, edits: {}, shots: [], losses: [], numbers: null, undo: [], selected: null, show: true });
    if (!wasLooked(result, video.currentTime)) video.currentTime = (result.first ?? 0) / result.fps; // 選手が見つかっている所で登録してもらう
    recompute();
    startPicking();
  }
  function startMidway(result) {
    const { teams, edits, shots, losses, numbers, undo, show } = state;
    midway = { result: state.result, teams, edits, shots, losses, numbers, undo, show, selected: null };
    dialog.close();
    takeResult(result);
  }
  function backToBefore() {
    stopPicking();
    Object.assign(state, midway);
    recompute();
  }

  $('an-start').addEventListener('click', async () => {
    const chosen = range.get();
    range.close(); // 絵を取るために開いた動画を閉じてから、解析の動画を開く
    $('an-setup').hidden = true;
    $('an-run').hidden = false;
    $('an-stop').textContent = '中止';
    const status = $('an-status');
    const bar = $('an-progress');
    bar.removeAttribute('value');
    state.running = true;
    listeners.forEach((f) => f()); // 解析が始まったことを知らせる（保存ボタンを使えなくする）
    state.stop = false;
    midway = null;
    let teamsDone = false; // 解析の途中で、色の登録まで済んだ

    let wakeLock = null;
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* 使えなくても続ける */ }

    let detector = null;
    try {
      status.textContent = 'AIを準備しています…';
      const onProgress = (p) => {
        status.textContent = p < 1 ? `AIの部品をダウンロードしています… ${Math.floor(p * 100)}%` : 'AIを準備しています…（初回は1分ほどかかることがあります）';
        bar.value = p;
      };
      detector = quality.get() === 'hoops'
        ? await (await import('./hoopsDetector.js')).loadHoopsDetector({ onProgress })
        : await (await import('./detector.js')).loadDetector({ quality: quality.get(), onProgress });
      status.textContent = 'AIの準備ができました。解析を始めます…';
      bar.value = 0;

      const result = await analyzeVideo({
        src: video.currentSrc || video.src,
        detector,
        calibration,
        fps: Number(fps.get()),
        range: chosen,
        shouldStop: () => state.stop,
        onProgress: ({ result: sofar, ...now }) => {
          progress = { ...now, device: detector.device };
          showProgress();
          if (state.stop || now.done === now.total) return;
          if (!midway && now.done >= EARLY * sofar.fps) startMidway(sofar);
          else if (midway && now.done % (5 * sofar.fps) === 0) notify(); // 調べ終わった所を、再生バーに出し直す
        },
      });
      if (!result) {
        if (midway) backToBefore();
      } else if (!midway) takeResult(result);
      else {
        teamsDone = !state.picking && teamsReady();
        if (teamsDone) {
          status.textContent = '番号を付けています…'; // 長い動画では数秒かかる
          await new Promise((done) => { requestAnimationFrame(() => setTimeout(done)); });
        }
        recompute(); // 全部のコマで計算し直す
      }
      dialog.close();
    } catch (e) {
      console.error(e);
      if (midway) backToBefore();
      if (!dialog.open) dialog.showModal();
      status.innerHTML = `解析できませんでした。<br><small>${String(e.message || e)}</small>`;
      bar.value = 0;
      $('an-stop').textContent = '閉じる';
    } finally {
      state.running = false;
      midway = null;
      $('team-wait').querySelector('span').textContent = '解析が終わりました';
      $('team-stop').style.visibility = 'hidden'; // 行の高さは変えない（登録の途中で、動画の場所がずれないように）
      listeners.forEach((f) => f()); // 解析が終わったことを知らせる
      try { detector && detector.dispose(); } catch { /* なし */ }
      try { wakeLock && wakeLock.release(); } catch { /* なし */ }
    }
    if (teamsDone && onTeamsDone) onTeamsDone();
  });

  // ================= 追跡の計算 =================
  function recompute() {
    if (state.result && calibration.ready) {
      state.tracking = buildTracks(state.result, calibration, state.teams, state.edits, state.numbers, state.picking || !teamsReady());
      // 選んでいたチェーンを、計算し直した結果の中で探し直す
      if (state.selected) {
        const key = state.selected.pts.find((p) => state.tracking.keyToChain.has(p.key))?.key;
        state.selected = key ? state.tracking.keyToChain.get(key) : null;
      }
    } else {
      state.tracking = null;
      state.selected = null;
    }
    state.found = state.tracking ? findShots(state.result, state.tracking, calibration, state.edits) : [];
    state.sideAt = state.tracking && attackSide(state.result, state.tracking);
    recountShots();
  }
  // シュートの一覧と、だれがボールを持っていたか。シュートだけを直したときは、追跡をやり直さずにここから計算する
  function recountShots() {
    state.shotList = state.tracking ? mergeShots(state.found, state.shots, state.tracking) : [];
    const listed = state.result?.rim ? state.shotList : null; // リングを見張っていない解析では、前のとおり打つ姿勢から決める
    state.possession = state.tracking && buildPossession(state.result, state.tracking, state.edits, listed);
    recountAttacks();
    state.lastT = -1;
    update();
    notify();
  }
  // 攻撃の区切りと、そこから決まるもの（リバウンドとアシスト・ボールを失った場面）
  function recountAttacks() {
    const { result, possession, tracking, shotList } = state;
    state.attacks = possession && result.rim ? splitAttacks(result, possession.runs, shotList, state.sideAt, withTeams(state.losses, tracking)) : null;
    if (tracking) addCredits(shotList, possession, state.attacks ?? [], tracking, result);
    state.lossList = state.attacks ? findLosses(state.attacks, possession, tracking, result.fps) : [];
  }

  // ================= チーム色の登録（段階④） =================
  const teamBar = $('team-bar');
  const pick = setupSeg($('team-pick'), 'a', () => renderTeamBar());

  function startPicking() {
    if (!state.result) return;
    if (teamsReady()) state.numbers = state.tracking?.numbers(); // 色を足しても、いまの番号のままにする
    state.picking = true;
    state.show = true;
    video.pause();
    main.classList.add('team-picking');
    teamBar.hidden = false;
    $('team-wait').hidden = !state.running; // 解析が続いているときだけ、進み具合も出す
    $('team-stop').style.visibility = '';
    pick.set(state.teams.a.length === 0 ? 'a' : state.teams.b.length === 0 ? 'b' : 'ref');
    renderTeamBar();
    update();
    notify();
  }
  function stopPicking() {
    const was = state.picking;
    state.picking = false;
    main.classList.remove('team-picking');
    teamBar.hidden = true;
    update();
    if (was) notify();
  }
  const teamsReady = () => state.teams.a.length > 0 && state.teams.b.length > 0;
  // 登録を終える。まだ足りないときは確かめ、やめたら false
  function finishPicking() {
    if (!state.picking) return true;
    if (!teamsReady() && !confirm('赤と青の両方を登録しないと、チーム分けはされません。閉じますか？')) return false;
    stopPicking();
    if (state.running) { showProgress(); dialog.showModal(); return true; } // 残りの解析を待つ
    if (teamsReady()) recompute(); // 登録中は早く答えを出していたので、ここでくわしく調べる
    return true;
  }

  teamBtn.addEventListener('click', () => (state.picking ? finishPicking() : startPicking()));
  const doneBtn = $('team-done'), doneText = doneBtn.textContent;
  doneBtn.addEventListener('click', () => {
    if (teamsReady() && !state.running) doneBtn.textContent = '番号を付けています…'; // 長い動画では数秒かかる
    requestAnimationFrame(() => setTimeout(() => {
      const done = finishPicking();
      doneBtn.textContent = doneText;
      if (done && teamsReady() && !state.running && onTeamsDone) onTeamsDone();
    }));
  });
  $('team-reset').addEventListener('click', () => {
    if (!confirm('登録した色をすべて消しますか？')) return;
    state.teams = { a: [], b: [], ref: [] };
    pick.set('a');
    recompute();
    renderTeamBar();
  });

  function chips(list) {
    return list.map((s) => `<span class="chip" style="background:rgb(${labToRgb(s.c || s).join(',')})"></span>`).join('');
  }
  function renderTeamBar() {
    const t = state.teams;
    const who = { a: '赤チームの選手', b: '青チームの選手', ref: '無効にしたい人（審判など）' }[pick.get()];
    $('team-text').innerHTML = `動画の上で、<b>${who}</b>を1人タップしてください（一時停止中の画面で）。`
      + `<br>登録済み：赤 ${t.a.length}${chips(t.a)}　青 ${t.b.length}${chips(t.b)}　無効 ${t.ref.length}${chips(t.ref)}`
      + `<br>赤と青を1人ずつで「完了」できます。別の選手も足して2人ずつにすると、チームの間違いが減ります。${state.result?.hoops ? '審判は自動で「無効」になります。' : ''}`;
  }

  // 動画の上をタップ → その位置の人と、服の色を登録
  onTap(overlay, (e) => {
    const m = overlay.getScreenCTM();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    const frame = frameAt(video.currentTime);
    if (!wasLooked(state.result, video.currentTime)) { flash(`ここは${state.running ? 'まだ' : ''}解析していません。${rangeText(partOf(state.result))}の間で登録してください。`); return; }
    let best = null, bestScore = Infinity, at = null;
    frame.dets.forEach((d, di) => {
      const [x0, y0, x1, y1] = d.b;
      const inside = p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
      const dist = Math.hypot(p.x - (x0 + x1) / 2, p.y - (y0 + y1) / 2);
      const score = inside ? (x1 - x0) * (y1 - y0) * 1e-6 : 1000 + dist; // 中に入っていれば小さい枠を優先
      if (score < bestScore && (inside || dist < 40 / m.a)) { best = d; bestScore = score; at = `${frame.fi}:${di}`; }
    });
    if (!best || !best.c) { flash('そこには選手が見つかっていません。選手の体をタップしてください。'); return; }
    const team = pick.get();
    state.teams[team].push({ c: best.c, c2: best.c2 || null, p: best.p || null, p2: best.p2 || null, at });
    const { a, b } = state.teams;
    if (state.result.hoops && team !== 'ref') {
      // 審判は自動で分かるので、赤→青→赤→青と2人ずつ登録しやすいように切り替える
      if (Math.min(a.length, b.length) < 2) pick.set(a.length <= b.length ? 'a' : 'b');
    } else if (team === 'a' && state.teams.b.length === 0) pick.set('b');
    else if (team === 'b' && state.teams.ref.length === 0 && state.teams.a.length > 0) pick.set('ref');
    renderTeamBar();
    requestAnimationFrame(() => setTimeout(recompute)); // 長い動画では計算に時間がかかるので、登録した色を先に画面に出す
  }, () => state.picking && !calibration.active && !!state.result);

  function flash(msg) {
    const t = $('team-text');
    const old = t.innerHTML;
    t.innerHTML = `<b>${msg}</b>`;
    setTimeout(() => { if (t.innerHTML.includes(msg)) t.innerHTML = old; }, 1800);
  }

  function frameAt(t) {
    const r = state.result;
    const i = Math.max(0, Math.min(r.frames.length - 1, Math.round(t * r.fps)));
    return { ...r.frames[i], fi: i, ...(wasLooked(r, t) ? {} : { dets: [] }) };
  }

  // ================= 表示 =================
  boxesBtn.addEventListener('click', () => { state.boxes = !state.boxes; update(); });

  function update() {
    const has = !!state.result;
    if (!has || !state.show || state.picking) state.selected = null; // 修正メニューを閉じる
    boxesBtn.textContent = state.boxes ? '検出枠：表示中' : '検出枠：なし';
    main.classList.toggle('show-analysis', has && state.show);
    renderTools();
    state.lastT = -1;
    render();
  }

  // 黄色で強く出す人か
  const isStrong = (c) => c === state.selected || c === state.highlight || c.team + c.label === state.highlight;

  function render() {
    boardLayer.replaceChildren();
    boxLayer.replaceChildren();
    if (!state.tracking || !state.show) return;
    const t = video.currentTime;
    const holder = state.possession?.holderAt(t);

    for (const p of state.tracking.positionsAt(t)) {
      // 無効（審判・観客など）とチーム不明の人は作戦盤に出さない（動画の枠をタップすれば割り振れる）
      if (p.team === 'ref' || p.team === 'none') continue;
      const g = el('g', {
        class: `track-marker team-${p.team}${isStrong(p.chain) ? ' selected' : ''}${p.held ? ' held' : ''}`,
        transform: `translate(${p.x} ${p.y})`,
      });
      g.chain = p.chain;
      g.append(el('circle', { class: 'halo', r: 0.65 }), el('circle', { r: 0.45 }));
      const txt = el('text', { y: 0.18, 'font-size': 0.5 });
      txt.textContent = p.label ?? '?'; // 番号のない人は、コートの外で待っていた人など
      g.append(txt);
      if (p.chain === holder) g.append(el('circle', { class: 'ball-dot', cx: 0.4, cy: -0.4, r: 0.2 }));
      boardLayer.append(g);
    }

    if (state.boxes && !calibration.active) {
      const m = overlay.getScreenCTM();
      const u = m && m.a ? 1 / m.a : 1;
      // 色の登録中は、解析した枠をそのまま全員出す。ふだんは追跡した選手の枠を、動きに合わせてなめらかに出す
      const items = state.picking
        ? (() => { const f = frameAt(t); return f.dets.map((d, di) => ({ chain: state.tracking.keyToChain.get(`${f.fi}:${di}`), box: d.b })); })()
        : state.tracking.boxesAt(t);
      items.forEach(({ chain, box, outside }) => {
        if (chain && !state.tracking.visible(chain)) chain = null;
        const team = chain ? chain.team : 'none';
        const [x0, y0, x1, y1] = box;
        const sel = chain && isStrong(chain);
        boxLayer.append(el('rect', {
          x: x0, y: y0, width: x1 - x0, height: y1 - y0, fill: 'none', rx: 3 * u,
          stroke: sel ? '#ffd400' : TEAM_STROKE[team], 'stroke-width': (sel ? 4 : 2) * u,
          opacity: chain && !outside ? 1 : 0.5,
          // コートの外にいる人（スローインの選手・ベンチなど）は点線。タップすればチームを決められる
          'stroke-dasharray': outside && !sel ? `${5 * u} ${4 * u}` : 'none',
        }));
        if (chain && (!outside || sel)) {
          const label = el('text', {
            x: (x0 + x1) / 2, y: y0 - 4 * u, 'font-size': 14 * u, 'font-weight': 700,
            fill: TEAM_STROKE[team], stroke: '#000', 'stroke-width': 3 * u, 'paint-order': 'stroke', 'text-anchor': 'middle',
          });
          label.textContent = team === 'ref' ? '無効' : team === 'none' ? '？' : String(chain.label ?? '？');
          boxLayer.append(label);
          if (chain === holder) {
            boxLayer.append(el('circle', { cx: (x0 + x1) / 2 + 13 * u, cy: y0 - 9 * u, r: 5.5 * u, fill: BALL_COLOR, stroke: '#000', 'stroke-width': 1.5 * u }));
          }
        }
      });
    }
  }

  // 再生中・シーク中に表示を更新する
  (function loop() {
    if (state.tracking && video.currentTime !== state.lastT && !drag) {
      state.lastT = video.currentTime;
      render();
    }
    requestAnimationFrame(loop);
  })();

  // 画面の更新が止まっているとき（別のアプリに切り替え中など）でも、シーク後は必ず描き直す
  const renderNow = () => { if (state.tracking && !drag) { state.lastT = video.currentTime; render(); } };
  video.addEventListener('seeked', renderNow);
  video.addEventListener('timeupdate', renderNow);

  // 位置合わせの点を指で動かしている間は計算せず、指を離したときに計算する（毎回計算すると、点が指に付いてこない）
  calibration.onChange(() => { if (!calibration.dragging) recompute(); });

  // ================= 手直し（段階④） =================
  // 選手をタップすると、その場に修正メニューを出す
  const undoBtn = $('tr-undo');
  const hint = $('fix-hint'), usualHint = hint.textContent;
  const menu = $('fix-menu');
  // 「番号を直す」：正しい番号を選ぶ → どの場面を直すかを選ぶ
  const numBtn = $('fix-num'), menuAsk = $('fix-ask'), menuNums = $('fix-nums');
  function askNumber(open) {
    numBtn.classList.toggle('on', open);
    menuAsk.hidden = menuNums.hidden = !open;
    if (!open) return;
    const { team, label } = state.selected;
    showChoices('正しい番号は？', [
      ...state.tracking.choices(team).map((n) => ({ text: String(n), on: n === label, choose: () => askRange(n) })),
      { text: 'ほかの番号', wide: true, choose: () => askDigits('') },
    ]);
  }
  // 並んでいない番号（読み違えた背番号や、一度も読めなかった背番号）を、数字のボタンで入れる。0〜99
  function askDigits(typed) {
    showChoices(typed === '' ? '番号を入れてください' : `番号：${typed}`, [
      ...[1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map((d) => ({ text: String(d), off: typed.length > 1, choose: () => askDigits(String(Number(typed + d))) })),
      { text: '消す', off: typed === '', choose: () => askDigits(typed.slice(0, -1)) },
      { text: '決める', main: true, off: typed === '', choose: () => askRange(Number(typed)) },
    ], 'digits');
  }
  function askRange(n) {
    const c = state.selected, team = TEAM_NAME[c.team];
    if (c.label == null) { fixAll(n); return; } // まだ番号のない人は、いつでも最初から最後まで
    const part = state.tracking.fixNumber(c, n, video.currentTime);
    if (n === c.label) { fixPart(n, part); return; }
    const some = { text: `${spanText(part)}だけ`, small: 'ほかの場面はそのまま', choose: () => fixPart(n, part) };
    const all = { text: '最初から最後まで', small: `${team}${c.label} をぜんぶ ${team}${n} に`, choose: () => fixAll(n) };
    // まだだれも使っていない番号なら、背番号に合わせるなど、ぜんぶ変えたいことが多い
    const list = state.tracking.seenBefore(c, n, video.currentTime) ? [some, all] : [all, some];
    showChoices(`どの場面を ${team}${n} にしますか？`, list, 'range');
  }
  // 直す場面の時刻（to が null なら、最後まで）
  function spanText({ from, to }) {
    const a = fmtDuration(from), b = to === null ? null : fmtDuration(to);
    return b === null ? `${a} から先` : a === b ? `${a} のところ` : `${a} 〜 ${b} `;
  }
  // 押したボタンのすぐ下に、選ぶボタンを並べる
  function showChoices(ask, list, shape = '') {
    menuAsk.textContent = ask;
    menuNums.className = `fix-nums ${shape}`;
    menuNums.replaceChildren(...list.map(({ text, small, on, off, wide, main: next, choose }) => {
      const b = document.createElement('button');
      b.className = `btn${on ? ' on' : ''}${wide ? ' wide' : ''}${next ? ' primary' : ''}`;
      b.textContent = text;
      b.disabled = !!off;
      if (small) b.append(Object.assign(document.createElement('small'), { textContent: small }));
      b.addEventListener('click', choose);
      return b;
    }));
    numBtn.closest('.fix-row').after(menuAsk, menuNums);
    placeMenu(parseFloat(menu.style.left), parseFloat(menu.style.top)); // 縦に伸びた分が、画面の下にはみ出さないように
  }
  numBtn.addEventListener('click', () => askNumber(!numBtn.classList.contains('on')));

  let lastOpen = -1e9;
  function openMenu(chain, clientX, clientY) {
    lastOpen = performance.now();
    state.selected = chain;
    state.done = '';
    askNumber(false);
    menu.hidden = false;
    renderTools();
    // 指で隠れないよう、タップした場所の横に出す
    const w = menu.offsetWidth, right = clientX + 24, { x1 } = seenArea();
    placeMenu(right + w > x1 - 8 ? clientX - w - 24 : right, clientY - menu.offsetHeight / 2);
    update();
  }
  // いま見えている範囲（拡大しているときは、その中）
  function seenArea() {
    const vv = window.visualViewport;
    const x0 = vv ? vv.offsetLeft : 0, y0 = vv ? vv.offsetTop : 0;
    return { x0, y0, x1: x0 + (vv ? vv.width : window.innerWidth), y1: y0 + (vv ? vv.height : window.innerHeight) };
  }
  // メニューを、画面からはみ出さないように置く
  function placeMenu(left, top) {
    const { x0, y0, x1, y1 } = seenArea();
    menu.style.left = `${Math.max(x0 + 8, Math.min(x1 - menu.offsetWidth - 8, left))}px`;
    menu.style.top = `${Math.max(y0 + 8, Math.min(y1 - menu.offsetHeight - 8, top))}px`;
  }
  function closeMenu() {
    menu.hidden = true;
    state.selected = null;
    update();
  }

  function renderTools() {
    const c = state.selected;
    undoBtn.disabled = state.undo.length === 0;
    hint.textContent = state.done || usualHint;
    hint.classList.toggle('done', !!state.done);
    if (!c) { menu.hidden = true; return; }
    const isPlayer = c.team === 'a' || c.team === 'b';
    $('fix-title').textContent = isPlayer ? `${TEAM_NAME[c.team]}${c.label == null ? '（番号なし）' : ` ${c.label} `}を直す`
      : c.team === 'ref' ? 'この人を直す（いまは無効）' : 'この人を直す（チーム不明）';
    $('fix-ref').classList.toggle('on', c.team === 'ref');
    $('fix-ref').textContent = c.team === 'ref' ? '無効 ✓' : '無効にする';
    $('fix-a').classList.toggle('on', c.team === 'a');
    $('fix-b').classList.toggle('on', c.team === 'b');
    $('fix-a').textContent = c.team === 'a' ? '赤チーム ✓' : '赤チーム';
    $('fix-b').textContent = c.team === 'b' ? '青チーム ✓' : '青チーム';
    numBtn.disabled = !isPlayer;
    $('fix-ball-row').hidden = !state.possession || !isPlayer;
    const has = state.possession?.holderAt(video.currentTime) === c;
    $('fix-ball').classList.toggle('on', has);
    $('fix-ball').textContent = has ? 'ボールを持っている ✓' : 'ボールを持っている';
  }

  // 手直しをするときは、ほかの選手の番号が変わらないよう、いまの番号を固定してから直す
  function edit(fn, except = null) {
    state.done = '';
    state.undo.push(JSON.stringify(state.edits));
    if (state.undo.length > 50) state.undo.shift();
    if (state.tracking) {
      for (const c of state.tracking.chains) {
        if (c === except || c.manualLabel || c.label == null || (c.team !== 'a' && c.team !== 'b')) continue;
        forChain(c, () => ({ label: c.label }));
      }
    }
    fn();
    recompute();
  }
  function forChain(c, f) {
    for (const p of c.pts) {
      const e = { ...(state.edits[p.key] || {}), ...f(p) };
      for (const k of Object.keys(e)) if (e[k] === undefined) delete e[k];
      state.edits[p.key] = e;
    }
  }
  function setTeam(team) {
    const c = state.selected;
    if (!c) return;
    // チームを変えた選手は、新しいチームで空いている番号を付け直す
    edit(() => forChain(c, () => ({ team, label: undefined })), c);
  }
  // 選んだ選手の番号を、番号が変わっていた間だけ n に直す（n がいまの番号なら、合っていることを覚えておく）
  function fixPart(n, part) {
    const { team, label } = state.selected, name = TEAM_NAME[team];
    addEdits(part.edits);
    state.done = n === label ? `ここは ${name}${n} で合っていると覚えました`
      : `${spanText(part)}${part.to === null ? 'の' : 'だけ、'}${name}${label} を ${name}${n} に直しました`;
    closeMenu();
  }
  // 最初から最後まで n にする（n の人がいれば、番号を入れ替える）
  function fixAll(n) {
    const { team, label } = state.selected, name = TEAM_NAME[team], used = state.tracking.chains.some((c) => c.team === team && c.label === n);
    addEdits(state.tracking.renumber(state.selected, n));
    state.done = label == null ? `${name}${n} にしました`
      : used ? `最初から最後まで、${name}${label} と ${name}${n} を入れ替えました` : `最初から最後まで、${name}${label} を ${name}${n} にしました`;
    closeMenu();
  }
  function addEdits(list) {
    edit(() => {
      for (const [key, more] of list) {
        const e = { ...(state.edits[key] || {}), ...more };
        if (e.label === undefined) delete e.label;
        state.edits[key] = e;
      }
    });
  }

  // いまの時刻に、選んだ選手がボールを持っていることにする。もう持っている選手なら、持っていないことにする
  function toggleBall() {
    const c = state.selected;
    if (!c || !state.possession) return;
    const t = video.currentTime;
    const on = state.possession.holderAt(t) !== c;
    const near = c.pts.reduce((a, b) => (Math.abs(b.t - t) < Math.abs(a.t - t) ? b : a));
    edit(() => {
      let undone = false; // 前の手直しを取り消しただけなら、AIの判定に戻す
      for (const o of state.tracking.chains) {
        for (const p of o.pts) {
          const e = state.edits[p.key];
          if (e?.ball == null || Math.abs(p.t - near.t) > BALL_EDIT_REACH || (o !== c && !on)) continue;
          if (o !== c && !e.ball) continue;
          if (o === c && e.ball && !on) undone = true;
          const { ball, ...rest } = e;
          state.edits[p.key] = rest;
        }
      }
      if (!undone) state.edits[near.key] = { ...(state.edits[near.key] || {}), ball: on };
    });
  }

  $('fix-ball').addEventListener('click', () => { toggleBall(); closeMenu(); });
  $('fix-a').addEventListener('click', () => { setTeam('a'); closeMenu(); });
  $('fix-b').addEventListener('click', () => { setTeam('b'); closeMenu(); });
  $('fix-ref').addEventListener('click', () => { setTeam('ref'); closeMenu(); });
  $('fix-close').addEventListener('click', closeMenu);
  undoBtn.addEventListener('click', () => {
    if (!state.undo.length) return;
    state.edits = JSON.parse(state.undo.pop());
    state.done = '';
    menu.hidden = true;
    state.selected = null;
    recompute();
  });

  // 分析：作戦盤のマーカーの近くをタップしたら、その選手を強く出す（直す操作はしない）
  onTap(board, (e) => {
    const p = toCourt(e);
    let best = null, bestDist = 0.9; // m
    for (const q of state.tracking.positionsAt(video.currentTime)) {
      if (q.team !== 'a' && q.team !== 'b') continue;
      const dist = Math.hypot(q.x - p.x, q.y - p.y);
      if (dist < bestDist) { best = q; bestDist = dist; }
    }
    if (best && onPick) onPick(best.chain);
  }, () => state.mode === 'scene' && !!state.tracking && state.show);

  // 動画の上の選手をタップしても選べるようにする
  onTap(overlay, (e) => {
    if (performance.now() - lastOpen < 400) return; // 続けてのタップで2回反応しないように
    if (state.mode === 'fix') video.pause();
    const m = overlay.getScreenCTM();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    // 指は太いので、枠（と上の番号・文字）から少し外れていても、いちばん近い人を選ぶ
    const u = 1 / m.a; // 画面の1px が動画の何px か
    let best = null, bestScore = Infinity;
    state.tracking.boxesAt(video.currentTime).forEach(({ chain, box }) => {
      // 無効と判定された人もタップで戻せる
      const [x0, y0, x1, y1] = box;
      const top = y0 - 20 * u; // 枠の上の番号・「無効」の文字も含める
      const dx = Math.max(x0 - p.x, 0, p.x - x1);
      const dy = Math.max(top - p.y, 0, p.y - y1);
      const gap = Math.hypot(dx, dy) / u; // 枠からのはなれ具合（画面のpx）
      if (gap > 30) return;
      const center = Math.hypot(p.x - (x0 + x1) / 2, p.y - (y0 + y1) / 2) / u;
      const score = gap * 10 + center; // 枠の中を優先し、その中では中心が近い人
      if (score < bestScore) { best = chain; bestScore = score; }
    });
    if (state.mode === 'scene') {
      if (onPick) onPick(best);
      return;
    }
    if (best) openMenu(best, e.clientX, e.clientY);
    else if (state.selected) closeMenu();
  }, () => state.mode !== 'view' && !state.picking && !calibration.active && !!state.tracking && state.show);

  // ---------- マーカーをタップ（選ぶ）・ドラッグ（位置を直す） ----------
  const toCourt = (e) => new DOMPoint(e.clientX, e.clientY).matrixTransform(board.getScreenCTM().inverse());

  boardLayer.addEventListener('pointerdown', (e) => {
    const g = e.target.closest('.track-marker');
    if (!g || drag || multiTouch() || state.mode !== 'fix') return;
    e.preventDefault();
    e.stopPropagation();
    video.pause();
    const p = toCourt(e);
    const m = g.transform.baseVal.consolidate().matrix;
    drag = { g, chain: g.chain, pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, ox: m.e - p.x, oy: m.f - p.y, x: m.e, y: m.f, x0: m.e, y0: m.f, moved: false };
    try { g.setPointerCapture(e.pointerId); } catch { /* なくても動く */ }
  });
  boardLayer.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (!drag.moved && Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) < TAP_MOVE_LIMIT) return;
    drag.moved = true;
    const p = toCourt(e);
    drag.x = Math.min(15.5, Math.max(-0.5, p.x + drag.ox));
    drag.y = Math.min(14.5, Math.max(-0.5, p.y + drag.oy));
    drag.g.setAttribute('transform', `translate(${drag.x} ${drag.y})`);
  });
  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    drag = null;
    if (d.moved) { menu.hidden = true; state.selected = d.chain; moveChain(d.chain, d.x - d.x0, d.y - d.y0); }
    else openMenu(d.chain, e.clientX, e.clientY); // タップならメニューを出す
  };
  boardLayer.addEventListener('pointerup', endDrag);
  // 2本指の拡大縮小が始まったら、動かしかけたマーカーは元に戻す
  const cancelDrag = () => { if (!drag) return; drag = null; render(); };
  boardLayer.addEventListener('pointercancel', cancelDrag);
  onMultiTouch(cancelDrag);

  // 何もないところをタップしたら選択を外す
  onTap(board, () => closeMenu(), (e) => !e.target.closest('.track-marker') && !!state.selected);

  // いまの時刻の近くの点を動かし、そのあと1秒かけて元の位置へなめらかに戻す
  function moveChain(c, dx, dy) {
    const t = video.currentTime;
    let k = 0;
    for (let i = 0; i < c.pts.length; i++) if (Math.abs(c.pts[i].t - t) < Math.abs(c.pts[k].t - t)) k = i;
    edit(() => {
      for (let i = k; i < c.pts.length; i++) {
        const age = c.pts[i].t - c.pts[k].t;
        if (age > 1.0) break;
        const w = 1 - age / 1.0;
        const p = c.pts[i];
        state.edits[p.key] = { ...(state.edits[p.key] || {}), x: p.x + dx * w, y: p.y + dy * w };
      }
      // ずらしたあと少し前の点も、近ければ半分だけ寄せる（急に飛ばないように）
      if (k > 0 && c.pts[k].t - c.pts[k - 1].t < 0.5) {
        const p = c.pts[k - 1];
        state.edits[p.key] = { ...(state.edits[p.key] || {}), x: p.x + dx * 0.5, y: p.y + dy * 0.5 };
      }
    });
  }

  return {
    clear() {
      state.result = null;
      Object.assign(state, { shots: [], found: [], shotList: [], losses: [], lossList: [], attacks: null });
      state.tracking = null;
      state.possession = null;
      state.selected = null;
      stopPicking();
      update();
    },
    get result() { return state.result; },
    get part() { return state.result && partOf(state.result); }, // 動画の一部だけを調べたときの範囲（全体なら null）
    get tracking() { return state.tracking; },
    get possession() { return state.possession; },
    get teams() { return state.teams; },
    get edits() { return state.edits; },
    get shots() { return state.shots; },
    get shotList() { return state.shotList; },
    editShots(list) { state.shots = list; recountShots(); },
    get losses() { return state.losses; },
    get lossList() { return state.lossList; },
    // id の場面が、記録のとおりにならないなら（シュートの途中の時刻など）、何も変えずに false
    editLosses(list, id) {
      const before = state.losses;
      state.losses = list;
      recountAttacks();
      if (id !== undefined && !state.lossList.some((s) => s.id === id && s.hand)) {
        state.losses = before;
        recountAttacks();
        return false;
      }
      notify();
      return true;
    },
    get attacks() { return state.attacks; },
    get pointRule() { return state.pointRule; },
    setPointRule(rule) { state.pointRule = rule; notify(); },
    get busy() { return state.running; }, // 解析の途中
    get picking() { return state.picking; }, // チーム色の登録の途中
    get teamsReady() { return teamsReady(); },
    finishPicking,
    onTeamsDone: (f) => { onTeamsDone = f; },
    onPick: (f) => { onPick = f; },
    setMode(mode) {
      if (mode === state.mode) return;
      state.mode = mode;
      state.done = '';
      if (state.selected) closeMenu();
      else renderTools();
    },
    setShow(on) { if (state.show !== on) { state.show = on; update(); } },
    setHighlight(id) { if (state.highlight !== id) { state.highlight = id; state.lastT = -1; render(); } },
    onChange: (f) => listeners.push(f),
    // 解析結果をそのまま読み込む（段階⑤の「読み込み」と動作確認で使う）
    setResult(result, { teams, edits, shots, losses, pointRule, numbers } = {}) {
      state.result = result;
      state.teams = { a: [], b: [], ref: [], ...(teams || {}) };
      state.edits = edits || {};
      state.shots = shots || [];
      state.losses = losses || [];
      state.pointRule = pointRule in POINTS ? pointRule : 'normal';
      state.numbers = numbers ?? []; // 番号の記録がないのは、前の版のファイル
      state.undo = [];
      state.done = '';
      state.selected = null;
      state.show = true;
      recompute();
    },
  };
}
