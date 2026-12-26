// 分析の「スタッツ」：選手ごとの数字の表、攻撃1回ずつの一覧、作戦盤の印、場面を1つずつ開いて確かめ・直すカード（計算は shots.js・credits.js・attacks.js・losses.js）
// ここでの「場面」は、シュートか、ボールを失った所（lost が付いている）
// 出し方は、main の data-shots を見て style.css が決める：list＝表と印、card＝開いた1つ、なし＝スタッツを出していない
import { el } from './court.js';
import { onTap } from './touch.js';
import { fmtDuration } from './saveFile.js';
import { labelSpots } from './shotLabels.js';
import { attackStats, countedAttack, endShot } from './attacks.js';
import { addLoss, changeLoss } from './losses.js';
import { POINTS, addShot, changeShot, choicesAt, countedIn, isUnsure, nearest, shotStats } from './shots.js';
import { attackTitle, createAttackView } from './attackView.js';
import { columnTitle, statColumns } from './statColumns.js';
import { TEAM_NAME, createStatsTable, playerName } from './statsTable.js';

const LEAD = 1.5, TAIL = 1.5; // 秒。打つ前と、リングに届いた後の、再生する長さ
const LEAD_PASS = 3.5, LEAD_LOST = 3, TAIL_REBOUND = 3; // 秒。アシストかを見るときはパスから、失った場面は取り合いの前から、リバウンドは取るところまで
const LEAD_ATTACK = 24; // 秒。攻撃は始まりから再生する。その前に長く止まっていたときは、最初のシュートなどより、この前から
const REBOUND_AT = 1.5, PASS_AT = 1.5; // 秒。ふつう、リングに届いてから取るまで・受けてから打つまで（人を選んでもらうときに、止める所）
const STEP = 0.1; // 秒。「少し前」「少し後」で動く長さ
const TAP_REACH = 0.9; // m。印からこの距離までのタップで、その場面を開く
const FAINT = 0.28; // いま見ていない印の濃さ
const SAME_SCENE = 0.05; // 秒

const ASK = {
  who: '打った人を、動画か作戦盤でタップしてください。ボールが手を離れる瞬間に合わせると、場所も正しくなります。',
  loser: '失った人を、動画か作戦盤でタップしてください。失った瞬間に合わせると、攻撃の区切りも正しくなります。',
  add: '打った瞬間に動画を合わせて、打った人を、動画か作戦盤でタップしてください。',
  addLoss: '失った瞬間に動画を合わせて、失った人を、動画か作戦盤でタップしてください。',
  reb: 'リバウンドを取った人を、動画か作戦盤でタップしてください。だれも取らずに外へ出た・笛が鳴ったら、ボールをもらったチームを押します。',
  ast: '打つ前に、最後にパスをした人を、動画か作戦盤でタップしてください。',
  stl: 'ボールを取った人を、動画か作戦盤でタップしてください。',
};
const ADDING = { add: 'シュートを足す', addLoss: 'ターンオーバーを足す' };
const ASK_TITLE = { who: '打った人を変える', loser: '失った人を変える', reb: 'リバウンドを取った人', ast: 'パスをした人', stl: 'ボールを取った人' };
const CREDIT = { reb: 'リバウンド', ast: 'アシスト', stl: 'スティール' };
// 自動でそう決めたわけ（credits.js の why）。FIBA・JBAの決まりの、どれに当たるか
const WHY = {
  paint: 'ペイントの中で受けて、中から打った',
  still: '受けてから、ドリブルせずに打った',
  free: 'ドリブルしたが、守る人をかわしていない',
  beat: 'ドリブルで、守る人をかわして打った',
  back: 'バックコートで受けて、自分で運んで打った',
  own: '自分で取ったボールから打った',
  nobody: '取った人が見つからないので、チームに付けています',
  end: '取った人が見つからないまま、動画が終わった',
};
// リバウンドもアシストも付かないシュートの説明
const noCredit = (s) => (s.made == null ? '入ったか外れたかを選ぶと、アシストかリバウンドが出ます。'
  : s.fouled ? '打つときのファウルなので、本数にもリバウンドにも数えません。'
    : s.zone !== 'ft' ? '打った人が決まると、アシストが出ます。'
      : s.made ? 'アシストは、ファウルされたシュートのほうに付きます。' : 'フリースローが続くので、リバウンドは付きません。');
const RESULT = { yes: { made: true }, no: { made: false, foul: false }, foul: { made: false, foul: true } }; // 結果のボタンと、直す中身
const resultOf = (s) => (s.made == null ? '' : s.made ? 'yes' : s.fouled ? 'foul' : 'no');
// だれを選ぶときにも、選べない人の案内（選べるなら空）
const refusal = ({ team, label }) => (team === 'ref' ? 'その人は「無効」になっているので選べません。「手直し」でチームを決めると、選べるようになります。'
  : team === 'none' ? 'その人はチームが決まっていないので選べません。「手直し」でチームを決めると、選べるようになります。'
    : label == null ? 'その人には番号がないので選べません。「手直し」で番号を付けると、選べるようになります。' : '');
// 選んでもらう中身 ask に合わない人の案内（合うなら空）。s：開いている場面
function mismatch(ask, { team, label }, s) {
  if (ask === 'ast' && team !== s.team) return 'アシストは、打った人と同じチームの選手に付きます。';
  if (ask === 'ast' && label === s.label) return 'その人は、打った人です。パスをした人を選んでください。';
  if (ask === 'stl' && team === s.team) return 'スティールは、相手チームの選手に付きます。';
  if (ask === 'loser' && team !== s.team) return `攻めていたのは${TEAM_NAME[s.team]}です。${TEAM_NAME[s.team]}の選手から選んでください。`;
  return '';
}

const playerOf = (s) => (s.label == null ? null : s.team + s.label); // "a3" など
// 表の行の id "a3"・"anull"（選手に付かないもの）・"a"（チームの合計）から
const rowOf = (id) => ({ team: id[0], label: id.length > 1 ? JSON.parse(id.slice(1)) : undefined });
const teamName = (team) => `${TEAM_NAME[team]}チーム`;
// その時刻にいちばん近い、その人の枠
const boxAt = (chain, t) => nearest(chain, t).key;
const creditUnsure = (s) => !!s.credit && !s.credit.sure;

// showVideo：「作戦盤だけ」のとき、動画も出す　stopLoop：場面のくり返し再生を止める　followAttack：開いた攻撃を、選んだ場面にもする
export function setupShotView({ video, board, main, analysis, ui, showVideo, stopLoop, followAttack }) {
  const st = {
    open: false,
    scene: null, // 選んだ場面 { t0, t1 }
    range: 'all', // 'all'：動画全体　'scene'：選んだ場面　'attacks'：攻撃ごと
    cell: null, // 表で選んだ所 { id: 行（rowOf）, key: 列（番号を押したときは undefined＝その人のもの全部） }
    id: null, // 開いている場面
    order: [], // 「前へ」「次へ」で見ていく順。開いた時に決め、直しても変えない
    of: '', // 何を順に見ているか（'？'・'リバウンド' など。ぜんぶなら空）
    unit: '', // その数え方
    ask: null, // 人をタップしてもらっている間：何を選んでもらうか（ASK）
    refused: '', // 選べない人をタップしたときの案内
    removed: null, // 「シュートではない」「失っていない」を押した直後：{ name, t, lost, undo: 元に戻す }
    clip: null, // 自動で止める再生 { from, to }
  };
  const backToList = () => Object.assign(st, { id: null, order: [], ask: null, refused: '', removed: null, clip: null });
  const each = () => st.range === 'attacks';

  const find = (id) => [...analysis.shotList, ...analysis.lossList].find((s) => s.id === id);
  const current = () => find(st.id);
  const inRange = ({ t }) => st.range !== 'scene' || (!!st.scene && t >= st.scene.t0 && t <= st.scene.t1);
  const shown = () => [...analysis.shotList, ...analysis.lossList].filter(inRange).sort((p, q) => p.t - q.t); // 数に入れるもの

  // 攻撃と、その終わり方を見せる場面（打たないうちに動画が終わったものは、null）
  const attacks = () => analysis.attacks ?? [];
  const attackOf = (s) => s.attack ?? attacks().find((p) => p.shots.includes(s));
  const endOf = (p) => endShot(p) ?? analysis.lossList.find((s) => s.attack === p) ?? null;
  const attackChosen = (p, cell = st.cell) => !cell || (!!p && countedAttack(p, cell.id, cell.key)); // 同じ瞬間に両チームのシュートを足すと、片方は、どの攻撃にも入らない

  // 表で選んだものか（選んでいなければ、ぜんぶ）
  const chosen = (s, cell = st.cell) => !cell || (each() ? attackChosen(attackOf(s), cell) : countedIn(s, rowOf(cell.id), cell.key));
  // それを、見ていく順に
  const focused = () => (each() ? attacks().filter((p) => attackChosen(p)).map(endOf).filter(Boolean) : shown().filter((s) => chosen(s)));

  // ---------- 表示 ----------
  const layer = el('g', { class: 'shot-marks' });
  board.insertBefore(layer, board.querySelector('.detections'));
  // 0や「–」を押したら、番号を押したのと同じにする
  function selectCell(id, key) {
    const any = each() ? attacks().some((p) => countedAttack(p, id, key)) : shown().some((s) => chosen(s, { id, key }));
    const cell = { id, key: any ? key : undefined };
    st.cell = st.cell?.id === cell.id && st.cell.key === cell.key ? null : cell;
    render();
  }
  const drawTable = createStatsTable(ui.table, selectCell);
  const drawAttacks = createAttackView({ table: ui.attackTable, list: ui.attackList }, { onCell: selectCell, onOpen: (i) => open(endOf(attacks()[i])) });

  function render() {
    const card = st.id !== null || st.ask !== null;
    if (st.open) main.dataset.shots = card ? 'card' : 'list';
    else delete main.dataset.shots;
    ui.sceneRange.hidden = st.open && (st.range === 'all' || (each() && st.id === null));
    const stats = shotStats(shown(), POINTS[analysis.pointRule]);
    if (st.cell && !each() && !stats.rows.some((r) => st.cell.id === r.team || st.cell.id === r.team + r.label)) st.cell = null; // 選んでいた選手が、表からいなくなった
    if (st.cell?.key && !focused().length) st.cell = { id: st.cell.id }; // 直したら、その数字が0になった
    renderMarks();
    if (!st.open) return;
    renderList(stats);
    if (card) renderCard();
    followBall();
  }
  // 開いている場面で、ボールを追って黄色で示す：パスした人 → 打った人 → リバウンドを取った人、失った人 → 取った人
  function followBall() {
    const s = current(), c = s?.credit?.team ? s.credit : null, now = video.currentTime;
    const who = c && { reb: now > s.hit, ast: now < c.t, stl: now >= c.t }[c.kind] ? c : s;
    analysis.setHighlight(who ? playerOf(who) ?? who.chain : null);
  }

  const inBoard = (v, max) => Math.max(-0.5, Math.min(max + 0.5, v));
  const place = (s) => ({ x: inBoard(s.x, 15), y: inBoard(s.y, 14) });
  // 印を出すもの。打った人の枠がなくなったものは、場所が分からない。失った所は、選んだときだけ出す（いつも出すと、シュートの印が見にくい）
  const onBoard = () => shown().filter((s) => s.x !== null && (!s.lost || s.id === st.id || (!!st.cell?.key && chosen(s))));

  function renderMarks() {
    layer.replaceChildren();
    if (!st.open || st.ask) return; // 人を選んでもらう間は、選手だけを出す
    const marks = onBoard().map((s) => ({ s, ...place(s), text: `${s.label ?? ''}${s.sure ? '' : '？'}` }));
    labelSpots(marks).forEach((spot, i) => { marks[i].spot = spot; });
    marks.sort((p, q) => (p.s.id === st.id) - (q.s.id === st.id)); // 開いている1つは、いちばん上に描く
    const now = current(), attack = now && each() && attackOf(now); // 「攻撃ごと」で開いているときは、その攻撃のシュートをぜんぶ見せる
    const clear = (s) => (st.id === null ? chosen(s) : s.id === st.id || (!!attack && attackOf(s) === attack));
    const look = (s, cls) => ({ class: `${cls} team-${s.team ?? 'none'}`, opacity: clear(s) ? 1 : FAINT });
    for (const { s, x, y } of marks) {
      const g = el('g', { ...look(s, 'shot-mark'), transform: `translate(${x} ${y})` });
      if (s.id === st.id) g.append(el('circle', { class: 'shot-now', r: 0.52 }));
      if (s.lost) g.append(text('失', { class: 'shot-lost', y: 0.22 }));
      else if (s.made) g.append(el('circle', { class: 'shot-in', r: 0.27 }));
      else if (s.fouled) g.append(text('F', { class: 'shot-foul', y: 0.24 }));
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

  const titleOf = (key) => (each() ? attackTitle(key) : columnTitle(POINTS[analysis.pointRule], key === 'rate' ? 'shots' : key));
  function renderList(stats) {
    ui.rangeBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === st.range));
    const { shots, rest, now } = toCheck(), number = st.cell?.key && titleOf(st.cell.key);
    const unit = each() || (now.length && now.every((s) => s.lost)) ? '回' : '本';
    ui.check.textContent = number ? `この${now.length}${unit}を見る` : shots.length ? `？を確かめる ${shots.length}` : rest.length ? `残りの？ ${rest.length}` : `1${unit}ずつ見る`;
    ui.check.disabled = !now.length;

    ui.table.hidden = each();
    ui.attackTable.hidden = ui.attackList.hidden = !each();
    ui.addLoss.hidden = !analysis.attacks;
    if (each()) renderAttacks();
    else renderPlayers(stats);
    ui.note.textContent = number ? chosenNote(number, `${now.length}${unit}`) : each() ? attackNote() : listNote(shots, rest);
  }
  function renderPlayers({ rows, totals, hasFt }) {
    const { id, key } = st.cell ?? {};
    drawTable({
      rows: rows.map((r) => (r.label === null ? { ...r, name: `${TEAM_NAME[r.team]} チーム` } : r)), columns: statColumns(POINTS[analysis.pointRule], hasFt), selected: id, selectedKey: key, empty: rows.length ? '' : emptyText(),
      totals: ['a', 'b'].filter((team) => rows.some((r) => r.team === team)).map((team) => totals[team]),
    });
  }
  function renderAttacks() {
    const same = ({ t0, t1 }) => !!st.scene && Math.abs(st.scene.t0 - t0) < SAME_SCENE && Math.abs(st.scene.t1 - t1) < SAME_SCENE;
    const items = attacks().map((p) => {
      const s = endOf(p);
      return { ...p, end: s?.fouled ? 'foul' : p.end, open: !!s, unsure: !!s && (s.lost ? !s.sure || creditUnsure(s) : isUnsure(s)), now: same(p), faint: !attackChosen(p) };
    });
    drawAttacks({ items, stats: attackStats(attacks(), POINTS[analysis.pointRule]), cell: st.cell, empty: items.length ? '' : noAttacksText() });
  }

  // 「？」の付いたもの。先にシュートを確かめ、それが済んだら残り（リバウンド・アシストと、ボールを失った場面）。どちらもなければ、シュートを1本ずつ見ていく（now）
  // 表の数字を選んでいれば、そのぜんぶ。「攻撃ごと」なら、攻撃を1回ずつ
  function toCheck() {
    const mine = focused();
    if (each() || st.cell?.key) return { shots: [], rest: [], now: mine };
    const all = mine.filter((s) => !s.lost), shots = all.filter(isUnsure), rest = mine.filter((s) => creditUnsure(s) || (s.lost && !s.sure));
    return { shots, rest, now: [shots, rest, all].find((q) => q.length) ?? [] };
  }

  // ---------- 案内の文 ----------
  function chosenNote(number, count) {
    const { id, key } = st.cell, { team, label } = rowOf(id), hint = label === null ? '選手に付いていない分です。'
      : key === 'reb' || key === 'ast' ? '作戦盤の印は、打った場所です。'
        : ['stl', 'to', 'lost'].includes(key) ? '作戦盤の「失」は、失った場所です。'
          : key === 'per' ? '回数が少ないと、大きくぶれます。' : 'もう一度押すと、元に戻ります。';
    return `${label === undefined ? TEAM_NAME[team] : label === null ? teamName(team) : playerName(team, label)}の${number}（${count}）を選んでいます。\n${hint}`;
  }
  const attackNote = () => (attacks().length ? '押すと、その攻撃を見られます。\n失：ボールを失った　？：自信なし' : '');
  function listNote(shots, rest) {
    if (!shown().length) return '見つからなかったシュートは、手で足せます。';
    return `数字か印を押すと、見られます。${
      shots.length ? `\n？：自信なし（シュート${shots.length}、ほか${rest.length}）` : rest.length ? `\n残りの？は、リバウンドなど（${rest.length}）` : ''}`;
  }
  // 表に1行もないときの理由
  function emptyText() {
    if (shown().length) return '「？」の印だけなので、まだ数えていません。確かめると、ここに本数が出ます。';
    if (analysis.shotList.length) return 'この場面には、シュートがありません。';
    const rim = analysis.result?.rim;
    if (rim === undefined) return 'この解析には、シュートの記録がありません。「準備」で、バスケ専用AIを使って解析し直すと出ます。';
    if (!rim) return '動画の中でリングが見つからなかったので、シュートを自動では出せません。';
    if (!analysis.teamsReady) return '「準備」でチーム色を登録すると、ここに本数が出ます。';
    return 'シュートは見つかりませんでした。';
  }
  // 攻撃が1回もないときの理由
  function noAttacksText() {
    const rim = analysis.result?.rim;
    if (rim !== undefined && !rim) return '動画の中でリングが見つからなかったので、攻撃を分けられません。';
    if (!analysis.attacks) return 'この解析には、ボールの記録がありません。「準備」で、バスケ専用AIを使って解析し直すと出ます。';
    if (!analysis.teamsReady) return '「準備」でチーム色を登録すると、ここに攻撃の一覧が出ます。';
    return '攻撃は見つかりませんでした。';
  }

  // ---------- カード ----------
  // ボタンは作り直さず、文字と出し方だけを変える（押している途中に作り直すと、押せなくなるため）
  function renderCard() {
    const s = current(), { ask, removed } = st;
    ui.who.textContent = ADDING[ask] ?? removed?.name ?? nameOf(s);
    ui.who.className = s?.team ? `team-${s.team}` : '';
    ui.time.textContent = ask in ADDING ? '' : fmtDuration((s ?? removed).t);
    ui.count.textContent = ask ? ASK_TITLE[ask] ?? '' : `${st.of && `${st.of}の `}${st.order.indexOf(st.id) + 1} / ${st.order.length}${st.unit}`;
    renderScore(ask || removed ? null : s);
    for (const b of [ui.prev, ui.next, ui.again, ui.close]) b.hidden = !!ask;
    for (const b of [ui.earlier, ui.later, ui.cancel]) b.hidden = !ask;
    ui.prev.disabled = neighbor(-1) === undefined;
    ui.next.disabled = neighbor(1) === undefined;
    ui.again.disabled = !s;

    const editing = !ask && !removed;
    ui.edit.hidden = !editing;
    ui.help.hidden = editing;
    if (editing) {
      const unknown = s.label == null;
      ui.result.hidden = !!s.lost;
      ui.lost.hidden = !s.lost;
      for (const b of ui.madeBtns) {
        b.classList.toggle('on', b.dataset.v === resultOf(s));
        b.disabled = b.dataset.v === 'foul' && s.zone === 'ft';
      }
      for (const b of ui.zoneBtns) {
        b.classList.toggle('on', b.dataset.v === s.zone);
        b.textContent = columnTitle(POINTS[analysis.pointRule], b.dataset.v);
      }
      ui.ok.hidden = s.sure || unknown;
      ui.ok.textContent = unknown ? '' : `${playerName(s.team, s.label)}で合っている`;
      ui.change.textContent = `${s.lost ? '失った人' : '打った人'}を${unknown ? '選ぶ' : '変える'}`;
      ui.off.textContent = s.lost ? '失っていない' : 'シュートではない';
      renderCredit(s);
    } else {
      ui.ask.textContent = removed ? `「${removed.lost ? '失っていない' : 'シュートではない'}」として、一覧から消しました。` : st.refused || ASK[ask];
      ui.undo.hidden = !removed;
      ui.choices.hidden = !ask;
      renderChoices();
    }
  }
  // 人を選んでもらう間：いま近くにいる選手の番号。相手と重なって枠がない人も、ここから選べる
  let drawn = '';
  function renderChoices() {
    const { ask } = st;
    if (!ask) return;
    const list = choicesAt(analysis.tracking, video.currentTime).filter((q) => !mismatch(ask, q, current()));
    const now = JSON.stringify([ask, list.map((q) => q.team + q.label)]);
    if (now === drawn) return; // 押している途中に作り直すと、押せなくなるため、変わったときだけ
    drawn = now;
    const make = (tag, words, className, onClick) => {
      const e = document.createElement(tag);
      Object.assign(e, { className, textContent: words });
      if (onClick) e.addEventListener('click', onClick);
      return e;
    };
    const rows = ['a', 'b'].map((team) => {
      const row = make('div', '', `shot-row team-${team}`), mine = list.filter((q) => q.team === team);
      // だれも取らなかったリバウンドは、チームに付ける
      if (ask === 'reb') row.append(make('button', teamName(team), 'btn whole', () => { st.ask = null; credit(team); }));
      else if (mine.length) row.append(make('span', TEAM_NAME[team], ''));
      row.append(...mine.map(({ label }) => make('button', String(label), 'btn', () => pickNumber(team, label))));
      return row;
    }).filter((row) => row.childNodes.length);
    ui.choices.replaceChildren(...rows, make('small', '重なって枠がない人も、番号で選べます。', ''));
  }
  function pickNumber(team, label) {
    const one = choicesAt(analysis.tracking, video.currentTime).find((q) => q.team === team && q.label === label);
    if (one) pick(one.chain);
  }
  const nameOf = (s) => (s.label != null ? `${playerName(s.team, s.label)}${s.sure ? '' : '？'}` : s.lost ? `${TEAM_NAME[s.team]}（人が不明）` : '打った人が不明');

  // リバウンド・アシスト・スティールの段
  function renderCredit(s) {
    const c = s.credit, answer = !c ? '' : c.label != null ? playerName(c.team, c.label) : c.team ? teamName(c.team) : c.none ? 'なし' : '';
    ui.creditName.textContent = c ? CREDIT[c.kind] : noCredit(s);
    ui.creditName.className = c ? '' : 'none';
    ui.creditWho.textContent = c ? `${answer}${c.sure ? '' : '？'}` : '';
    ui.creditWho.className = c?.team ? `team-${c.team}` : '';
    ui.creditWho.hidden = ui.creditChange.hidden = !c;
    ui.creditOk.hidden = !c || c.sure || !answer;
    ui.creditChange.textContent = c?.team ? '変える' : '選ぶ';
    ui.creditNone.hidden = !c || c.none;
    ui.creditWhy.textContent = WHY[c?.why] ?? '';
  }

  // その場面までの点（動画の始まりを0対0とする）
  function renderScore(s) {
    ui.score.replaceChildren();
    if (!s) return;
    const { a, b } = shotStats(analysis.shotList.filter((q) => q.t <= s.t), POINTS[analysis.pointRule]).totals;
    const side = (team, words) => { const e = document.createElement('span'); e.className = `team-${team}`; e.textContent = words; return e; };
    ui.score.append(side('a', `${TEAM_NAME.a} ${a.points}`), ' – ', side('b', `${b.points} ${TEAM_NAME.b}`));
  }

  // ---------- 場面を開く ----------
  // s を開く。from：再生を始める時刻（なければ、場面に合わせる）
  function open(s, from) {
    if (!chosen(s)) st.cell = null; // 薄くなっている所を押した
    const list = focused(), mine = each() && attackOf(s);
    // 「攻撃ごと」では、攻撃1回につき1つ（押したシュートがその攻撃の終わりでなければ、入れかえる）。ほかは、同じ種類の場面だけを順に見る
    setOrder(mine ? list.map((q) => (attackOf(q) === mine ? s : q)) : list.filter((q) => !!q.lost === !!s.lost));
    openNow(s.id, from);
  }
  function setOrder(list, of = '') {
    const key = st.cell?.key, attack = each() && !['lost', 'points'].includes(key);
    st.order = list.map((s) => s.id);
    st.of = attack ? '攻撃' : key ? titleOf(key) : of;
    st.unit = each() || list.every((s) => s.lost) ? '回目' : list.some((s) => s.lost) ? '番目' : '本目';
  }
  function openNow(id, from) {
    Object.assign(st, { id, ask: null, refused: '', removed: null });
    showVideo();
    render();
    play(from);
  }
  // 順番の、ひとつ前（-1）・次（1）。一覧から消したものは飛ばす
  function neighbor(step) {
    let i = st.order.indexOf(st.id) + step;
    while (st.order[i] !== undefined && !find(st.order[i])) i += step;
    return st.order[i];
  }

  // 場面の少し前（または from）から、少しあとまで再生する。「攻撃ごと」なら、その攻撃の始まりから
  function play(from) {
    const s = current(), kind = s?.credit?.kind, attack = s && each() && attackOf(s);
    if (!s) return;
    stopLoop();
    if (attack) followAttack(attack.t0, attack.t1);
    const usual = s.t - (s.lost ? LEAD_LOST : kind === 'ast' ? LEAD_PASS : LEAD);
    const start = attack ? Math.min(usual, Math.max(attack.t0, (attack.shots[0] ?? s).t - LEAD_ATTACK)) : usual;
    st.clip = { from: Math.max(0, from ?? start), to: s.hit + (kind === 'reb' ? TAIL_REBOUND : TAIL) };
    video.currentTime = st.clip.from;
    video.play()?.catch(() => {}); // 自動で始まらないときは、▶ を押してもらう
  }
  video.addEventListener('timeupdate', () => {
    if (st.open && st.id !== null) followBall();
    if (!st.clip || video.seeking || video.currentTime < st.clip.to) return;
    st.clip = null;
    video.pause();
  });
  video.addEventListener('seeked', renderChoices); // 近くにいる人は、時刻で変わる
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
    if ((range === 'attacks') !== each()) st.cell = null; // 表が替わる
    st.range = range;
    backToList();
    render();
  }
  ui.check.addEventListener('click', () => {
    const { shots, rest, now } = toCheck();
    setOrder(now, shots.length + rest.length ? '？' : '');
    openNow(st.order[0]);
  });
  onTap(board, (e) => {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(board.getScreenCTM().inverse());
    const [best] = onBoard().map((s) => ({ s, far: Math.hypot(place(s).x - p.x, place(s).y - p.y) }))
      .filter((q) => q.far < TAP_REACH).sort((a, b) => a.far - b.far);
    if (best) open(best.s);
  }, () => st.open && !st.ask);
  ui.prev.addEventListener('click', () => openNow(neighbor(-1)));
  ui.next.addEventListener('click', () => openNow(neighbor(1)));
  ui.again.addEventListener('click', () => play());
  ui.close.addEventListener('click', () => { backToList(); render(); });

  // ---------- 直す ----------
  // 描き直しは refresh で。直せなければ（失った時刻が、シュートの途中など）false
  function change(what) {
    const s = current();
    if (s.lost) return analysis.editLosses(changeLoss(analysis.losses, s, what), what.off ? undefined : s.id);
    analysis.editShots(changeShot(analysis.shots, s, what));
    return true;
  }
  ui.madeBtns.forEach((b) => b.addEventListener('click', () => change(RESULT[b.dataset.v])));
  ui.zoneBtns.forEach((b) => b.addEventListener('click', () => change({ zone: b.dataset.v })));
  ui.ok.addEventListener('click', () => change({ sure: true }));
  ui.off.addEventListener('click', () => {
    const s = current(), { shots, losses } = analysis;
    st.removed = { name: nameOf(s), t: s.t, lost: !!s.lost, undo: () => (s.lost ? analysis.editLosses(losses) : analysis.editShots(shots)) };
    st.clip = null;
    video.pause();
    change({ off: true });
  });
  ui.undo.addEventListener('click', () => {
    const { undo } = st.removed;
    st.removed = null;
    undo();
  });

  // リバウンド・アシスト・スティール。選んだ人は枠で覚える。チームのリバウンドは 'a'・'b'、null は「なし」
  const credit = (key) => change({ [current().credit.kind]: key });
  ui.creditOk.addEventListener('click', () => { const c = current().credit; credit(c.chain ? boxAt(c.chain, c.t) : c.team); });
  ui.creditNone.addEventListener('click', () => credit(null));

  // ---------- 人を変える・場面を足す（動画か作戦盤で、人をタップしてもらう） ----------
  function startAsking(what, t) {
    Object.assign(st, { ask: what, refused: '' });
    stopLoop();
    stopAt(t);
    render();
  }
  ui.change.addEventListener('click', () => { const s = current(); startAsking(s.lost ? 'loser' : 'who', s.t); });
  ui.creditChange.addEventListener('click', () => {
    const s = current(), { kind, t } = s.credit;
    startAsking(kind, kind === 'reb' ? s.hit + REBOUND_AT : kind === 'ast' ? s.t - PASS_AT : t ?? s.t);
  });
  ui.add.addEventListener('click', () => startAsking('add', video.currentTime));
  ui.addLoss.addEventListener('click', () => startAsking('addLoss', video.currentTime));
  ui.cancel.addEventListener('click', () => { Object.assign(st, { ask: null, refused: '' }); render(); });
  ui.earlier.addEventListener('click', () => stopAt(video.currentTime - STEP));
  ui.later.addEventListener('click', () => stopAt(video.currentTime + STEP));

  function pick(chain) {
    const { ask } = st;
    if (!ask) return;
    const refuse = (words) => { st.refused = words; render(); };
    if (!chain) { refuse('そこには枠がありません。重なって見えない人は、下の番号で選べます。'); return; }
    const not = refusal(chain) || mismatch(ask, chain, current());
    if (not) { refuse(not); return; }
    // タップした時刻を、打った・失った時刻にする
    const t = video.currentTime, by = boxAt(chain, t), tooLate = 'その時刻は、シュートの途中です。失った瞬間に動画を合わせて、もう一度タップしてください。';
    if (ask in CREDIT) {
      st.ask = null;
      credit(by);
    } else if (ask === 'who' || ask === 'loser') {
      stopAt(t);
      st.ask = null;
      if (!change({ t, by, sure: true })) { st.ask = ask; refuse(tooLate); }
    } else {
      const lost = ask === 'addLoss', { id, saved } = lost ? addLoss(analysis.losses, { t, team: chain.team, by }) : addShot(analysis.shots, { t, by });
      if (lost && !analysis.editLosses(saved, id)) { refuse(tooLate); return; }
      Object.assign(st, { ask: null, cell: null, range: inRange({ t }) ? st.range : 'all' });
      if (!lost) analysis.editShots(saved);
      open(find(id), t); // 続きを見て、入ったかなどを選んでもらう
    }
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
    // 解析結果・手直し・シュートなどの記録・点の数え方が変わったとき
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
