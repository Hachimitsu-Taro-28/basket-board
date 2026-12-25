// 分析の「スタッツ」：選手ごとの数字の表、作戦盤のシュートの印、シュートを1本ずつ開いて確かめ・直すカード（計算は shots.js と credits.js）
// 出し方は、main の data-shots を見て style.css が決める：list＝表と印、card＝開いた1本、なし＝スタッツを出していない
import { el } from './court.js';
import { onTap } from './touch.js';
import { fmtDuration } from './saveFile.js';
import { labelSpots } from './shotLabels.js';
import { POINTS, addShot, changeShot, countedIn, isUnsure, shotStats } from './shots.js';
import { TEAM_NAME, createStatsTable, note, playerName } from './statsTable.js';

const LEAD = 1.5, TAIL = 1.5; // 秒。打つ前と、リングに届いた後の、再生する長さ
const LEAD_PASS = 3.5, TAIL_REBOUND = 3; // 秒。アシストかを見るときはパスから、リバウンドは取るところまで
const REBOUND_AT = 1.5, PASS_AT = 1.5; // 秒。ふつう、リングに届いてから取るまで・受けてから打つまで（人を選んでもらうときに、止める所）
const STEP = 0.1; // 秒。「少し前」「少し後」で動く長さ
const TAP_REACH = 0.9; // m。印からこの距離までのタップで、その1本を開く
const FAINT = 0.28; // いま見ていない印の濃さ

const count = ([made, tries]) => (tries ? `${made} / ${tries}` : '–');
const rate = ([made, tries]) => (tries ? `${Math.round((made / tries) * 100)}%` : '–');
const byCount = ([made, tries]) => (tries ? made + tries / 1000 : -1); // 入った数の順。同じなら、打った数の順
const byRate = ([made, tries]) => (tries ? made / tries + tries / 1e6 : -1);
// key：表の数字を押したときに、どのシュートを選ぶか（shots.js の countedIn）
const countColumn = (key, title, pick) => ({ key, title, text: (r) => count(pick(r)), value: (r) => byCount(pick(r)) });
const columnsFor = (points, hasFt) => [
  { key: 'points', title: '得点', text: (r) => r.points, value: (r) => r.points },
  countColumn('shots', 'シュート', (r) => [r.made, r.tries]),
  { key: 'rate', title: '成功率', text: (r) => rate([r.made, r.tries]), value: (r) => byRate([r.made, r.tries]) },
  countColumn('in', `${points.in}P`, (r) => r.in),
  countColumn('out', `${points.out}P`, (r) => r.out),
  ...(hasFt ? [countColumn('ft', 'FT', (r) => r.ft)] : []), // 1本でもあれば出す
  { key: 'reb', title: 'リバウンド', text: ({ reb: [all, own] }) => [all, note(all ? `（攻${own}）` : '')], value: (r) => r.reb[0] + r.reb[1] / 1000 },
  { key: 'ast', title: 'アシスト', text: (r) => r.ast, value: (r) => r.ast },
];

const ASK = {
  who: '打った人を、動画か作戦盤でタップしてください。ボールが手を離れる瞬間に合わせると、場所も正しくなります。',
  add: '打った瞬間に動画を合わせて、打った人を、動画か作戦盤でタップしてください。',
  reb: 'リバウンドを取った人を、動画か作戦盤でタップしてください。',
  ast: '打つ前に、最後にパスをした人を、動画か作戦盤でタップしてください。',
};
const ASK_TITLE = { who: '打った人を変える', reb: 'リバウンドを取った人', ast: 'パスをした人' };
const CREDIT = { reb: 'リバウンド', ast: 'アシスト' };
// リバウンドもアシストも付かないシュートの説明
const noCredit = (s) => (s.made == null ? '入ったか外れたかを選ぶと、アシストかリバウンドが出ます。'
  : s.zone !== 'ft' ? '打った人が決まると、アシストが出ます。'
    : s.made ? 'フリースローには、アシストは付きません。' : 'フリースローが続くので、リバウンドは付きません。');
// 打った人に選べないときの案内（選べるなら空）
const refusal = ({ team, label }) => (team === 'ref' ? 'その人は「無効」になっているので選べません。「手直し」でチームを決めると、選べるようになります。'
  : team === 'none' ? 'その人はチームが決まっていないので選べません。「手直し」でチームを決めると、選べるようになります。'
    : label == null ? 'その人には番号がないので選べません。「手直し」で番号を付けると、選べるようになります。' : '');

// アシストに選べないときの案内（選べるなら空）
const notPasser = ({ team, label }, shot) => (team !== shot.team ? 'アシストは、打った人と同じチームの選手に付きます。'
  : label === shot.label ? 'その人は、打った人です。パスをした人を選んでください。' : '');

const playerOf = (shot) => (shot.team ? shot.team + shot.label : null); // "a3" など
// その時刻にいちばん近い、その人の枠
const boxAt = (chain, t) => chain.pts.reduce((p, q) => (Math.abs(q.t - t) < Math.abs(p.t - t) ? q : p)).key;

// showVideo：「作戦盤だけ」のとき、動画も出す　stopLoop：場面のくり返し再生を止める
export function setupShotView({ video, board, main, analysis, ui, showVideo, stopLoop }) {
  const st = {
    open: false,
    scene: null, // 選んだ場面 { t0, t1 }
    range: 'all', // 'all'：動画全体　'scene'：選んだ場面
    cell: null, // 表で選んだ所 { id: 選手 "a3" かチーム "a", key: 列（番号を押したときは undefined＝その人のもの全部） }
    id: null, // 開いている1本
    order: [], // 「前へ」「次へ」で見ていく順。開いた時に決め、直しても変えない
    of: '', // 何を順に見ているか（'？'・'リバウンド' など。ぜんぶなら空）
    ask: null, // 人をタップしてもらっている間：'who'（打った人を変える）/ 'add'（シュートを足す）/ 'reb' / 'ast'
    refused: '', // 選べない人をタップしたときの案内
    removed: null, // 「シュートではない」を押した直後：{ name, t, before: 元に戻すための、前の記録 }
    clip: null, // 自動で止める再生 { from, to }
  };
  const backToList = () => Object.assign(st, { id: null, order: [], ask: null, refused: '', removed: null, clip: null });

  const inRange = ({ t }) => st.range === 'all' || (!!st.scene && t >= st.scene.t0 && t <= st.scene.t1);
  const shown = () => analysis.shotList.filter(inRange); // 表と作戦盤に出すもの
  const chosen = (s, cell = st.cell) => !cell || countedIn(s, { team: cell.id[0], label: cell.id[1] ? Number(cell.id.slice(1)) : null }, cell.key);
  const focused = () => shown().filter((s) => chosen(s)); // そのうち、表で選んだもの
  const current = () => analysis.shotList.find((s) => s.id === st.id);

  // ---------- 表示 ----------
  const layer = el('g', { class: 'shot-marks' });
  board.insertBefore(layer, board.querySelector('.detections'));
  const drawTable = createStatsTable(ui.table, (id, key) => {
    const any = shown().some((s) => chosen(s, { id, key })); // 0や「–」を押したら、番号を押したのと同じにする
    const cell = { id, key: any ? key : undefined };
    st.cell = st.cell?.id === cell.id && st.cell.key === cell.key ? null : cell;
    render();
  });

  function render() {
    const card = st.id !== null || st.ask !== null;
    if (st.open) main.dataset.shots = card ? 'card' : 'list';
    else delete main.dataset.shots;
    ui.sceneRange.hidden = st.open && st.range === 'all';
    const stats = shotStats(shown(), POINTS[analysis.pointRule]);
    if (st.cell && !stats.rows.some((r) => st.cell.id === r.team || st.cell.id === r.team + r.label)) st.cell = null; // 選んでいた選手が、表からいなくなった
    if (st.cell?.key && !focused().length) st.cell = { id: st.cell.id }; // 直したら、その数字が0になった
    renderMarks();
    if (!st.open) return;
    renderList(stats);
    if (card) renderCard();
    followBall();
  }
  // 開いている1本で、ボールを追って黄色で示す：パスした人 → 打った人 → リバウンドを取った人
  function followBall() {
    const s = current(), c = s?.credit?.team ? s.credit : null, now = video.currentTime;
    const who = c && (c.kind === 'reb' ? now > s.hit : now < c.t) ? c : s;
    analysis.setHighlight(who ? playerOf(who) ?? who.chain : null);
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
      opacity: (st.id !== null ? s.id === st.id : chosen(s)) ? 1 : FAINT,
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

  function renderList({ rows, totals, hasFt }) {
    ui.rangeBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === st.range));
    const list = shown(), { shots, credits, now } = toCheck(), columns = columnsFor(POINTS[analysis.pointRule], hasFt);
    const { id, key } = st.cell ?? {}, number = key && columnTitle(columns, key);
    ui.check.textContent = number ? `この${now.length}本を見る` : shots.length ? `？を確かめる ${shots.length}` : credits.length ? `残りの？ ${credits.length}` : '1本ずつ見る';
    ui.check.disabled = !now.length;

    drawTable({
      rows, columns, selected: id, selectedKey: key, empty: rows.length ? '' : emptyText(list),
      totals: ['a', 'b'].filter((team) => rows.some((r) => r.team === team)).map((team) => totals[team]),
    });
    ui.note.textContent = !list.length ? '見つからなかったシュートは、手で足せます。' : number
      ? `${id[1] ? playerName(id[0], id.slice(1)) : TEAM_NAME[id]}の${number}（${now.length}本）を選んでいます。\n${
        key === 'reb' || key === 'ast' ? '作戦盤の印は、打った場所です。' : 'もう一度押すと、元に戻ります。'}`
      : `数字か印をタップすると、その場面を見られます。${
      shots.length ? `\n？は自信のない所（シュート${shots.length}、リバウンドなど${credits.length}）` : credits.length ? `\n残りの？は、リバウンドとアシストです（あと${credits.length}本）。` : ''}`;
  }
  const columnTitle = (columns, key) => columns.find((c) => c.key === (key === 'rate' ? 'shots' : key))?.title;
  // 「？」の付いたもの。先にシュートを確かめ、それが済んだらリバウンドとアシスト。どちらもなければ、ぜんぶを見ていく（now）。表の数字を選んでいれば、そのぜんぶ
  function toCheck() {
    const mine = focused(), shots = mine.filter(isUnsure), credits = mine.filter((s) => s.credit && !s.credit.sure);
    return { shots, credits, now: (st.cell?.key ? [mine] : [shots, credits, mine]).find((q) => q.length) ?? [] };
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
    ui.count.textContent = ask ? ASK_TITLE[ask] ?? '' : `${st.of && `${st.of}の `}${st.order.indexOf(st.id) + 1} / ${st.order.length}本目`;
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
      renderCredit(s);
    } else {
      ui.ask.textContent = removed ? '「シュートではない」として、一覧から消しました。' : st.refused || ASK[ask];
      for (const b of [ui.earlier, ui.later]) b.hidden = !ask;
      ui.undo.hidden = !removed;
    }
  }
  const shooter = (s) => (s.team ? `${playerName(s.team, s.label)}${s.sure ? '' : '？'}` : '打った人が不明');

  // リバウンド・アシストの段
  function renderCredit(s) {
    const c = s.credit, answer = !c ? '' : c.team ? playerName(c.team, c.label) : c.none ? 'なし' : '';
    ui.creditName.textContent = c ? CREDIT[c.kind] : noCredit(s);
    ui.creditName.className = c ? '' : 'none';
    ui.creditWho.textContent = c ? `${answer}${c.sure ? '' : '？'}` : '';
    ui.creditWho.className = c?.team ? `team-${c.team}` : '';
    ui.creditWho.hidden = ui.creditChange.hidden = !c;
    ui.creditOk.hidden = !c || c.sure || !answer;
    ui.creditChange.textContent = c?.team ? '変える' : '選ぶ';
    ui.creditNone.hidden = !c || c.none;
  }

  // そのシュートまでの点（動画の始まりを0対0とする）
  function renderScore(s) {
    ui.score.replaceChildren();
    if (!s) return;
    const all = analysis.shotList, { a, b } = shotStats(all.slice(0, all.indexOf(s) + 1), POINTS[analysis.pointRule]).totals;
    const side = (team, words) => { const e = document.createElement('span'); e.className = `team-${team}`; e.textContent = words; return e; };
    ui.score.append(side('a', `${TEAM_NAME.a} ${a.points}`), ' – ', side('b', `${b.points} ${TEAM_NAME.b}`));
  }

  // ---------- 1本を開く ----------
  function setOrder(list, of = '') {
    const { key } = st.cell ?? {};
    st.order = list.map((s) => s.id);
    st.of = key ? columnTitle(columnsFor(POINTS[analysis.pointRule], true), key) : of;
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
    const s = current(), kind = s?.credit?.kind;
    if (!s) return;
    stopLoop();
    st.clip = { from: Math.max(0, from ?? s.t - (kind === 'ast' ? LEAD_PASS : LEAD)), to: s.hit + (kind === 'reb' ? TAIL_REBOUND : TAIL) };
    video.currentTime = st.clip.from;
    video.play()?.catch(() => {}); // 自動で始まらないときは、▶ を押してもらう
  }
  video.addEventListener('timeupdate', () => {
    if (st.open && st.id !== null) followBall();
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
    const { shots, credits, now } = toCheck();
    setOrder(now, shots.length + credits.length ? '？' : '');
    openShot(st.order[0]);
  });
  onTap(board, (e) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(board.getScreenCTM().inverse());
    const [best] = onBoard().map((s) => ({ s, far: Math.hypot(place(s).x - p.x, place(s).y - p.y) }))
      .filter((q) => q.far < TAP_REACH).sort((a, b) => a.far - b.far);
    if (!best) return;
    if (!chosen(best.s)) st.cell = null; // 薄くなっている印を押した
    setOrder(focused());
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

  // リバウンド・アシスト。選んだ人は枠で覚える。null は「なし」
  const credit = (key) => change({ [current().credit.kind]: key });
  ui.creditOk.addEventListener('click', () => { const c = current().credit; credit(c.team ? boxAt(c.chain, c.t) : null); });
  ui.creditNone.addEventListener('click', () => credit(null));

  // ---------- 打った人などを変える・シュートを足す（動画か作戦盤で、人をタップしてもらう） ----------
  function startAsking(what, t) {
    Object.assign(st, { ask: what, refused: '' });
    stopLoop();
    stopAt(t);
    render();
  }
  ui.change.addEventListener('click', () => startAsking('who', current().t));
  ui.creditChange.addEventListener('click', () => {
    const s = current();
    startAsking(s.credit.kind, s.made ? s.t - PASS_AT : s.hit + REBOUND_AT);
  });
  ui.add.addEventListener('click', () => startAsking('add', video.currentTime));
  ui.cancel.addEventListener('click', () => { Object.assign(st, { ask: null, refused: '' }); render(); });
  ui.earlier.addEventListener('click', () => stopAt(video.currentTime - STEP));
  ui.later.addEventListener('click', () => stopAt(video.currentTime + STEP));

  function pick(chain) {
    if (!st.ask) return;
    st.refused = refusal(chain) || (st.ask === 'ast' ? notPasser(chain, current()) : '');
    if (st.refused) { render(); return; }
    // タップした時刻を、打った時刻にする
    const t = video.currentTime, by = boxAt(chain, t);
    if (st.ask === 'reb' || st.ask === 'ast') {
      st.ask = null;
      credit(by);
      return;
    }
    if (st.ask === 'who') {
      st.ask = null;
      stopAt(t);
      change({ t, by, sure: true });
      return;
    }
    const { id, saved } = addShot(analysis.shots, { t, by });
    Object.assign(st, { id, ask: null, cell: null, range: inRange({ t }) ? st.range : 'all' });
    analysis.editShots(saved);
    setOrder(shown());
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
      Object.assign(st, { scene: null, range: 'all', cell: null });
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
