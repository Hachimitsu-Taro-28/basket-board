// スタッツの「攻撃ごと」：チームの数字の表と、時刻順にならべた攻撃の升目（計算は attacks.js）
import { el } from './court.js';
import { fmtDuration } from './saveFile.js';
import { TEAM_NAME, cell, note } from './statsTable.js';

// 終わり方の印（○と×は、作戦盤と同じ形）と、読み上げ用の言葉
const drawing = (shape) => { const svg = el('svg', { viewBox: '-.5 -.5 1 1' }); svg.append(shape); return svg; };
const END = {
  in: [() => drawing(el('circle', { r: 0.3 })), '入った'],
  out: [() => drawing(el('path', { d: 'M-.27,-.27L.27,.27M.27,-.27L-.27,.27' })), '外れた'],
  foul: [() => 'F', '打つときにファウルされた'],
  lost: [() => '失', 'ボールを失った'],
  stop: [() => '–', '動画がそこで終わった'],
};

// 表の列。key：数字を押したときに、どの攻撃を選ぶか（attacks.js の countedAttack）
const COLUMNS = [
  { key: 'attacks', title: '攻撃', text: (r) => r.attacks },
  { key: 'tried', title: 'シュートまで', text: (r) => [r.tried, note(r.attacks ? `（${Math.round((r.tried / r.attacks) * 100)}%）` : '')] },
  { key: 'lost', title: 'ターンオーバー', text: (r) => r.lost },
  { key: 'points', title: '得点', text: (r) => r.points },
  { key: 'per', title: '1回あたり', text: (r) => (r.attacks ? `${(r.points / r.attacks).toFixed(2)}点` : '–') },
];
export const attackTitle = (key) => COLUMNS.find((c) => c.key === key)?.title;

// onCell：押したチームと、押した数字の key（チーム名を押したときは undefined）を渡す　onOpen：押した升目の番号を渡す
// → draw({ stats: attackStats の答え, items: [{ team, t0, end, unsure: まだ確かめていない, open: 開けるか, now: 選んでいる場面か, faint: 薄く出すか }],
//   cell: 選んだ所 { id, key }, empty: 攻撃がないときの案内 })
export function createAttackView({ table, list }, { onCell, onOpen }) {
  return ({ stats, items, cell: chosen, empty }) => {
    if (!items.length) {
      const tr = document.createElement('tr');
      tr.append(cell('td', empty, 'empty-note'));
      table.replaceChildren(tr);
      list.replaceChildren();
      return;
    }
    const head = document.createElement('tr');
    head.append(cell('th', ''), ...COLUMNS.map((c) => cell('th', c.title)));
    const rows = ['a', 'b'].map((team) => {
      const tr = document.createElement('tr'), cells = [cell('td', TEAM_NAME[team]), ...COLUMNS.map((c) => cell('td', c.text(stats[team])))];
      const on = chosen?.id === team;
      tr.className = `team-${team}${on ? ' sel' : ''}`;
      if (on && chosen.key) cells[1 + COLUMNS.findIndex((c) => c.key === chosen.key)].classList.add('on');
      tr.append(...cells);
      tr.addEventListener('click', (e) => onCell(team, COLUMNS[cells.indexOf(e.target.closest('td')) - 1]?.key));
      return tr;
    });
    table.replaceChildren(head, ...rows);

    list.replaceChildren(...items.map(({ team, t0, end, unsure, open, now, faint }, i) => {
      const [mark, words] = END[end], b = document.createElement('button'), time = fmtDuration(t0);
      b.className = `attack team-${team}${now ? ' on' : ''}${faint ? ' faint' : ''}`;
      b.disabled = !open;
      b.setAttribute('aria-label', `${time} ${TEAM_NAME[team]}の攻撃、${words}${unsure ? '？' : ''}`);
      b.append(cell('small', time), cell('b', [mark(), ...(unsure ? [cell('i', '？')] : [])]));
      b.addEventListener('click', () => onOpen(i));
      return b;
    }));
  };
}
