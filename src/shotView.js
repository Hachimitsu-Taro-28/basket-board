// 分析の「シュート」：作戦盤の印、選手ごとの本数の表、1本を開いて確かめ・直すカード（計算は shots.js）
// 出し方は、main の data-shots を見て style.css が決める：list＝表と印、card＝開いた1本、なし＝シュートを出していない
import { el } from './court.js';
import { onTap } from './touch.js';
import { fmtDuration } from './saveFile.js';
import { labelSpots } from './shotLabels.js';
import { POINTS, addShot, changeShot, isUnsure, shotStats } from './shots.js';
import { TEAM_NAME, createStatsTable, drawTotals, playerName } from './statsTable.js';

const LEAD = 1.5, TAIL = 1.5; // 秒。打つ前と、リングに届いた後の、再生する長さ
const STEP = 0.1; // 秒。「少し前」「少し後」で動く長さ
const TAP_REACH = 0.9; // m。印からこの距離までのタップで、その1本を開く
const FAINT = 0.28; // いま見ていない印の濃さ

const count = ([made, tries]) => (tries ? `${made} / ${tries}` : '–');
const rate = ([made, tries]) => (tries ? `${Math.round((made / tries) * 100)}%` : '–');
const byCount = ([made, tries]) => (tries ? made + tries / 1000 : -1); // 入った数の順。同じなら、打った数の順
const byRate = ([made, tries]) => (tries ? made / tries + tries / 1e6 : -1);
const countColumn = (title, pick) => ({ title, text: (r) => count(pick(r)), value: (r) => byCount(pick(r)) });
const columnsFor = (points, hasFt) => [
  { title: '得点', text: (r) => r.points, value: (r) => r.points },
  countColumn('入った/本数', (r) => [r.made, r.tries]),
  { title: '成功率', text: (r) => rate([r.made, r.tries]), value: (r) => byRate([r.made, r.tries]) },
  countColumn(`${points.in}点シュート`, (r) => r.in),
  countColumn(`${points.out}点シュート`, (r) => r.out),
  ...(hasFt ? [countColumn('フリースロー', (r) => r.ft)] : []), // 1本でもあれば出す
];

const ASK = {
  who: '打った人を、動画か作戦盤でタップしてください。ボールが手を離れる瞬間に合わせると、場所も正しくなります。',
  add: '打った瞬間に動画を合わせて、打った人を、動画か作戦盤でタップしてください。',
};
// 打った人に選べないときの案内（選べるなら空）
const refusal = ({ team, label }) => (team === 'ref' ? 'その人は「無効」になっているので選べません。「手直し」でチームを決めると、選べるようになります。'
  : team === 'none' ? 'その人はチームが決まっていないので選べません。「手直し」でチームを決めると、選べるようになります。'
    : label == null ? 'その人には番号がないので選べません。「手直し」で番号を付けると、選べるようになります。' : '');

const playerOf = (shot) => (shot.team ? shot.team + shot.label : null); // "a3" など

// showVideo：「作戦盤だけ」のとき、動画も出す　stopLoop：場面のくり返し再生を止める
export function setupShotView({ video, board, main, analysis, ui, showVideo, stopLoop }) {
  const st = {
    open: false,
    scene: null, // 選んだ場面 { t0, t1 }
    range: 'all', // 'all'：動画全体　'scene'：選んだ場面
    player: null, // 表で選んだ選手 "a3" など
    id: null, // 開いている1本
    order: [], // 「前へ」「次へ」で見ていく順。開いた時に決め、直しても変えない
    unsureOnly: false, // 「？」だけを順に見ているか
    ask: null, // 人をタップしてもらっている間：'who'（打った人を変える）/ 'add'（シュートを足す）
    refused: '', // 選べない人をタップしたときの案内
    removed: null, // 「シュートではない」を押した直後：{ name, t, before: 元に戻すための、前の記録 }
    clip: null, // 自動で止める再生 { from, to }
  };
  const backToList = () => Object.assign(st, { id: null, order: [], ask: null, refused: '', removed: null, clip: null });

  const inRange = ({ t }) => st.range === 'all' || (!!st.scene && t >= st.scene.t0 && t <= st.scene.t1);
  const shown = () => analysis.shotList.filter(inRange); // 表と作戦盤に出すもの
  const focused = () => shown().filter((s) => !st.player || playerOf(s) === st.player); // そのうち、表で選んだ選手のもの
  const current = () => analysis.shotList.find((s) => s.id === st.id);

  // ---------- 表示 ----------
  const layer = el('g', { class: 'shot-marks' });
  board.insertBefore(layer, board.querySelector('.detections'));
  const drawTable = createStatsTable(ui.table, (id) => { st.player = st.player === id ? null : id; render(); });

  function render() {
    const card = st.id !== null || st.ask !== null;
    if (st.open) main.dataset.shots = card ? 'card' : 'list';
    else delete main.dataset.shots;
    ui.sceneRange.hidden = st.open && st.range === 'all';
    if (st.player && !focused().length) st.player = null;
    renderMarks();
    if (!st.open) return;
    renderList();
    if (card) renderCard();
    const s = current();
    analysis.setHighlight(s ? playerOf(s) ?? s.chain : null);
  }

  const inBoard = (v, max) => Math.max(-0.5, Math.min(max + 0.5, v));
  const place = (s) => ({ x: inBoard(s.x, 15), y: inBoard(s.y, 14) });
  const onBoard = () => shown().filter((s) => s.x !== null); // 打った人の枠がなくなったものは、場所が分からない

  function renderMarks() {
    layer.replaceChildren();
    if (!st.open || st.ask) return; // 人を選んでもらう間は、選手だけを出す
    const marks = onBoard().map((s) => ({ s, ...place(s), text: `${s.label ?? ''}${s.sure ? '' : '？'}` }));
    labelSpots(marks).forEach((spot, i) => { marks[i].spot = spot; });
    marks.sort((p, q) => (p.s.id === st.id) - (q.s.id === st.id)); // 開いている1本は、いちばん上に描く
    const look = (s, cls) => ({
      class: `${cls} team-${s.team ?? 'none'}`,
      opacity: (st.id !== null ? s.id === st.id : !st.player || playerOf(s) === st.player) ? 1 : FAINT,
    });
    for (const { s, x, y } of marks) {
      const g = el('g', { ...look(s, 'shot-mark'), transform: `translate(${x} ${y})` });
      if (s.id === st.id) g.append(el('circle', { class: 'shot-now', r: 0.52 }));
      if (s.made) g.append(el('circle', { class: 'shot-in', r: 0.27 }));
      else if (s.made === false) {
        const d = 'M-.24,-.24L.24,.24M.24,-.24L-.24,.24';
        g.append(el('path', { class: 'shot-edge', d }), el('path', { class: 'shot-out', d }));
      } else g.append(text('?', { class: 'shot-unknown', y: 0.3 }));
      layer.append(g);
    }
    for (const { s, spot, text: num } of marks) { // 番号は、どの印よりも上に
      layer.append(text(num, { ...look(s, 'shot-num'), x: spot.x, y: spot.y, 'text-anchor': spot.anchor }));
    }
  }

  function renderList() {
    ui.rangeBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === st.range));
    const list = shown(), mine = focused(), unsure = mine.filter(isUnsure).length;
    ui.check.textContent = unsure ? `？を確かめる ${unsure}` : '1本ずつ見る';
    ui.check.disabled = !mine.length;

    const rule = analysis.pointRule, { rows, totals, points, hasFt } = shotStats(list, POINTS[rule]);
    drawTable({ rows, columns: columnsFor(POINTS[rule], hasFt), selected: st.player, empty: rows.length ? '' : emptyText(list) });
    const total = (team) => {
      if (!rows.some((r) => r.team === team)) return '';
      const t = totals[team];
      return `${points[team]}点${t[1] ? `　${count(t)}（${rate(t)}）` : ''}`;
    };
    drawTotals(ui.totals, { a: total('a'), b: total('b') });
    ui.note.textContent = !list.length ? '見つからなかったシュートは、手で足せます。'
      : `印をタップすると、打つ少し前から再生します。${unsure ? `\n？は自信のない所です（あと${unsure}本）。` : ''}`;
  }

  // 表に1行もないときの理由
  function emptyText(list) {
    if (list.length) return '「？」の印だけなので、まだ数えていません。確かめると、ここに本数が出ます。';
    if (analysis.shotList.length) return 'この場面には、シュートがありません。';
    const rim = analysis.result?.rim;
    if (rim === undefined) return 'この解析には、シュートの記録がありません。「準備」で、バスケ専用AIを使って解析し直すと出ます。';
    if (!rim) return '動画の中でリングが見つからなかったので、シュートを自動では出せません。';
    if (!analysis.teamsReady) return '「準備」でチーム色を登録すると、ここに本数が出ます。';
    return 'シュートは見つかりませんでした。';
  }

  // ボタンは作り直さず、文字と出し方だけを変える（押している途中に作り直すと、押せなくなるため）
  function renderCard() {
    const s = current(), { ask, removed } = st;
    ui.who.textContent = ask === 'add' ? 'シュートを足す' : removed ? removed.name : shooter(s);
    ui.who.className = s?.team ? `team-${s.team}` : '';
    ui.time.textContent = ask === 'add' ? '' : fmtDuration((s ?? removed).t);
    ui.count.textContent = ask === 'add' ? '' : ask ? '打った人を変える' : `${st.unsureOnly ? '？の ' : ''}${st.order.indexOf(st.id) + 1} / ${st.order.length}本目`;
    renderScore(ask || removed ? null : s);
    for (const b of [ui.prev, ui.next, ui.again, ui.close]) b.hidden = !!ask;
    ui.cancel.hidden = !ask;
    ui.prev.disabled = neighbor(-1) === undefined;
    ui.next.disabled = neighbor(1) === undefined;
    ui.again.disabled = !s;

    const editing = !ask && !removed;
    ui.edit.hidden = !editing;
    ui.help.hidden = editing;
    if (editing) {
      const made = s.made == null ? '' : s.made ? 'yes' : 'no';
      ui.madeBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === made));
      ui.zoneBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === s.zone));
      ui.ok.hidden = s.sure || !s.team;
      ui.ok.textContent = s.team ? `${playerName(s.team, s.label)}で合っている` : '';
    } else {
      ui.ask.textContent = removed ? '「シュートではない」として、一覧から消しました。' : st.refused || ASK[ask];
      for (const b of [ui.earlier, ui.later]) b.hidden = !ask;
      ui.undo.hidden = !removed;
    }
  }
  const shooter = (s) => (s.team ? `${playerName(s.team, s.label)}${s.sure ? '' : '？'}` : '打った人が不明');

  // そのシュートまでの点（動画の始まりを0対0とする）
  function renderScore(s) {
    ui.score.replaceChildren();
    if (!s) return;
    const all = analysis.shotList, { points } = shotStats(all.slice(0, all.indexOf(s) + 1), POINTS[analysis.pointRule]);
    const side = (team, words) => { const e = document.createElement('span'); e.className = `team-${team}`; e.textContent = words; return e; };
    ui.score.append(side('a', `${TEAM_NAME.a} ${points.a}`), ' – ', side('b', `${points.b} ${TEAM_NAME.b}`));
  }

  // ---------- 1本を開く ----------
  function setOrder(list, unsureOnly) {
    st.order = list.map((s) => s.id);
    st.unsureOnly = unsureOnly;
  }
  function openShot(id, from) {
    Object.assign(st, { id, ask: null, refused: '', removed: null });
    showVideo();
    render();
    play(from);
  }
  // 順番の、ひとつ前（-1）・次（1）。一覧から消したものは飛ばす
  function neighbor(step) {
    let i = st.order.indexOf(st.id) + step;
    while (st.order[i] !== undefined && !analysis.shotList.some((s) => s.id === st.order[i])) i += step;
    return st.order[i];
  }

  // 打つ少し前（または from）から、リングに届いて少したつまで再生する
  function play(from) {
    const s = current();
    if (!s) return;
    stopLoop();
    st.clip = { from: Math.max(0, from ?? s.t - LEAD), to: s.hit + TAIL };
    video.currentTime = st.clip.from;
    video.play()?.catch(() => {}); // 自動で始まらないときは、▶ を押してもらう
  }
  video.addEventListener('timeupdate', () => {
    if (!st.clip || video.seeking || video.currentTime < st.clip.to) return;
    st.clip = null;
    video.pause();
  });
  // 自分で別の所へ動かしたら、もう自動では止めない
  video.addEventListener('seeking', () => {
    const c = st.clip, t = video.currentTime;
    if (c && (t < c.from - 0.3 || t > c.to)) st.clip = null;
  });
  // t で止める
  function stopAt(t) {
    st.clip = null;
    video.pause();
    video.currentTime = Math.max(0, Math.min(video.duration || 0, t));
  }

  ui.ruleBtns.forEach((b) => b.addEventListener('click', () => analysis.setPointRule(b.dataset.v)));
  ui.rangeBtns.forEach((b) => b.addEventListener('click', () => setRange(b.dataset.v)));
  function setRange(range) {
    st.range = range;
    backToList();
    render();
  }
  ui.check.addEventListener('click', () => {
    const list = focused(), unsure = list.filter(isUnsure);
    setOrder(unsure.length ? unsure : list, unsure.length > 0);
    openShot(st.order[0]);
  });
  onTap(board, (e) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(board.getScreenCTM().inverse());
    const [best] = onBoard().map((s) => ({ s, far: Math.hypot(place(s).x - p.x, place(s).y - p.y) }))
      .filter((q) => q.far < TAP_REACH).sort((a, b) => a.far - b.far);
    if (!best) return;
    if (st.player && playerOf(best.s) !== st.player) st.player = null; // 薄くなっている、ほかの選手の印
    setOrder(focused(), false);
    openShot(best.s.id);
  }, () => st.open && !st.ask);
  ui.prev.addEventListener('click', () => openShot(neighbor(-1)));
  ui.next.addEventListener('click', () => openShot(neighbor(1)));
  ui.again.addEventListener('click', () => play());
  ui.close.addEventListener('click', () => { backToList(); render(); });

  // ---------- 直す ----------
  const change = (what) => analysis.editShots(changeShot(analysis.shots, current(), what)); // 描き直しは refresh で
  ui.madeBtns.forEach((b) => b.addEventListener('click', () => change({ made: b.dataset.v === 'yes' })));
  ui.zoneBtns.forEach((b) => b.addEventListener('click', () => change({ zone: b.dataset.v })));
  ui.ok.addEventListener('click', () => change({ sure: true }));
  ui.off.addEventListener('click', () => {
    const s = current();
    st.removed = { name: shooter(s), t: s.t, before: analysis.shots };
    st.clip = null;
    video.pause();
    change({ off: true });
  });
  ui.undo.addEventListener('click', () => {
    const { before } = st.removed;
    st.removed = null;
    analysis.editShots(before);
  });

  // ---------- 打った人を変える・シュートを足す（動画か作戦盤で、人をタップしてもらう） ----------
  function startAsking(what, t) {
    Object.assign(st, { ask: what, refused: '' });
    stopLoop();
    stopAt(t);
    render();
  }
  ui.change.addEventListener('click', () => startAsking('who', current().t));
  ui.add.addEventListener('click', () => startAsking('add', video.currentTime));
  ui.cancel.addEventListener('click', () => { Object.assign(st, { ask: null, refused: '' }); render(); });
  ui.earlier.addEventListener('click', () => stopAt(video.currentTime - STEP));
  ui.later.addEventListener('click', () => stopAt(video.currentTime + STEP));

  function pick(chain) {
    if (!st.ask) return;
    st.refused = refusal(chain);
    if (st.refused) { render(); return; }
    // タップした時刻を、打った時刻にする
    const t = video.currentTime;
    const { key: by } = chain.pts.reduce((p, q) => (Math.abs(q.t - t) < Math.abs(p.t - t) ? q : p));
    if (st.ask === 'who') {
      st.ask = null;
      stopAt(t);
      change({ t, by, sure: true });
      return;
    }
    const { id, saved } = addShot(analysis.shots, { t, by });
    Object.assign(st, { id, ask: null, player: null, range: inRange({ t }) ? st.range : 'all' });
    analysis.editShots(saved);
    setOrder(shown(), false);
    openShot(id, t); // 続きを見て、入ったかを選んでもらう
  }

  return {
    pick,
    keepPlaying: () => { st.clip = null; }, // 再生を自動で止めないようにする
    setOpen(on) {
      if (st.open === on) return;
      st.open = on;
      backToList();
      if (!on) analysis.setHighlight(null);
      render();
    },
    // chosen：「ここから」「ここまで」や残した場面で、選んだとき
    setScene(scene, chosen) {
      st.scene = scene;
      if (chosen && st.open) setRange('scene');
    },
    // 解析結果・手直し・シュートの記録・点の数え方が変わったとき
    refresh() {
      ui.ruleBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === analysis.pointRule));
      if (!st.open) return;
      if (st.id !== null && !st.removed && !current()) backToList();
      render();
    },
    // 新しい動画を開いたとき
    reset() {
      Object.assign(st, { scene: null, range: 'all', player: null });
      backToList();
      render();
    },
  };
}

function text(value, attrs) {
  const t = el('text', attrs);
  t.textContent = value;
  return t;
}
