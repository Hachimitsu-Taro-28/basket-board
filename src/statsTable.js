// 選手ごとの数字の表。見出しを押すと並べ替え、行を押すとその選手（列に key があれば、その数字）を選ぶ（「走った距離」などの表と、スタッツの表で使う）

export const TEAM_NAME = { a: '赤', b: '青' };
export const playerName = (team, label) => `${TEAM_NAME[team]}${label ?? '?'}`;

// columns：番号のあとに並べる列 [{ title, text: (row) => 文字（小さく添える所は note で）, value: (row) => 並べ替えに使う数, key: 数字を選べる列の名前, lines: せまい所で見出しを折り返す位置（なければ折り返さない） }]
// onSelect：押した行（"a3" など。合計の行は "a"）と、押した列の key を渡す
// → draw({ rows: [{ team, label, name: 番号の代わりに出す名前（なくてもよい）, … }], totals: チームの合計の行（なくてもよい）, columns, selected: 選んだ行, selectedKey: 選んだ列, empty: 行がないときの案内 })
export function createStatsTable(table, onSelect) {
  const sort = { title: '番号', dir: 1 };
  const number = { title: '番号', text: (r) => r.name ?? playerName(r.team, r.label), value: (r) => (r.team === 'a' ? 0 : 1000) + (r.label ?? 999) };
  let last = null;

  function draw(next) {
    last = next;
    const { rows, selected, selectedKey, empty } = next;
    if (!rows.length) {
      const tr = document.createElement('tr');
      tr.append(cell('td', empty, 'empty-note'));
      table.replaceChildren(tr);
      return;
    }
    const columns = [number, ...next.columns];
    if (!columns.some((c) => c.title === sort.title)) Object.assign(sort, { title: number.title, dir: 1 }); // 並べ替えに使っていた列がなくなった
    const by = columns.find((c) => c.title === sort.title);

    const head = document.createElement('tr');
    for (const c of columns) {
      const th = cell('th', foldable([...(c.lines ?? [c.title]), ...(c !== by ? [] : [sort.dir > 0 ? ' ▲' : ' ▼'])]));
      th.addEventListener('click', () => {
        if (c === by) sort.dir *= -1;
        else Object.assign(sort, { title: c.title, dir: c === number ? 1 : -1 });
        draw(last);
      });
      head.append(th);
    }
    const line = (r, id, first) => {
      const tr = document.createElement('tr'), cells = [cell('td', first), ...next.columns.map((c) => cell('td', c.text(r)))];
      tr.className = `team-${r.team}${id === selected ? ' sel' : ''}`;
      if (id === selected && selectedKey) cells[columns.findIndex((c) => c.key === selectedKey)]?.classList.add('on');
      tr.append(...cells);
      tr.addEventListener('click', (e) => onSelect(id, columns[cells.indexOf(e.target.closest('td'))]?.key));
      return tr;
    };
    const body = document.createElement('tbody');
    for (const r of [...rows].sort((p, q) => (by.value(p) - by.value(q)) * sort.dir)) body.append(line(r, r.team + r.label, number.text(r)));
    const thead = document.createElement('thead');
    thead.append(head);
    const foot = document.createElement('tfoot'); // 並べ替えても、いつも下に出す
    for (const r of next.totals ?? []) foot.append(line(r, r.team, `${TEAM_NAME[r.team]} 合計`));
    table.replaceChildren(thead, body, foot);
  }
  return draw;
}

export function cell(tag, content, cls = '') {
  const e = document.createElement(tag);
  e.append(...[content].flat());
  if (cls) e.className = cls;
  return e;
}
// 幅が足りないときだけ、言葉の切れ目で折り返す見出し
const foldable = (parts) => parts.flatMap((part, i) => [...(i ? [document.createElement('wbr')] : []), cell('span', part)]);

// 数字のうしろに、小さく添える文字
export const note = (text) => cell('small', text);

// チームの合計。texts：{ a: 文字, b: 文字 }（出さないチームは入れない）
export function drawTotals(box, texts) {
  box.replaceChildren(...['a', 'b'].filter((team) => texts[team]).map((team) => cell('b', `${TEAM_NAME[team]} ${texts[team]}`, `team-${team}`)));
}
