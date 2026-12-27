// 試合のまとめ：1試合分の数字とシュート図を、印刷する1枚（A4横）の絵にする（画面には触らない部分）
// 白黒で印刷しても分かるように、入った＝○・外れた＝× とし、チームは色のほかに「赤」「青」の文字でも示す
import { COURT, courtPolylines } from './court.js';
import { rangeText } from './range.js';
import { labelSpots } from './shotLabels.js';
import { isRestUnsure, isUnsure, shotStats } from './shots.js';
import { statColumns } from './statColumns.js';
import { TEAM_NAME, playerName } from './statsTable.js';

export const SHEET = { w: 297, h: 210 }; // mm
const INK = '#1d1d1f', SUB = '#62626a', LINE = '#c9c9c4', PALE = '#f3f3f1';
const COLOR = { a: '#c92a2a', b: '#1f5fc4' }; // 白い紙の上で読みやすいよう、画面の赤・青より少し濃い
const LEFT = 10, RIGHT = 196; // 表と書き込み欄の、左右の端
const TABLE = { top: 29, bottom: 153, head: 8, gap: 5, row: 9 }; // row：1行の高さの上限（書き込めるように、人数が少なければ広くする）
const NAME = { at: LEFT + 18, w: 40 }; // 名前を書く空欄
const NOTES = { top: 161, bottom: 199, lines: 4 };
const CHART = { x: 203, top: [34, 121], scale: 5.6 }; // コートの1mを、紙の上で何mmにするか

const tag = (name, attrs, inside = '') => `<${name}${Object.entries(attrs).map(([k, v]) => ` ${k}="${typeof v === 'number' ? +v.toFixed(2) : v}"`).join('')}>${inside}</${name}>`;
const text = (x, y, size, content, more = {}) => tag('text', { x, y, 'font-size': size, fill: INK, ...more }, content);
const rule = (x0, y0, x1, y1, more = {}) => tag('path', { d: `M${x0},${y0}L${x1},${y1}`, stroke: LINE, 'stroke-width': 0.25, ...more });
const BOLD = { 'font-weight': 700 };

// plays：動画全体の、シュートとボールを失った場面　rule：点の数え方（shots.js の POINTS）　part：動画の一部だけを調べたときの範囲 → SVG の文字列
export function summarySheet({ plays, rule: points, part = null }) {
  const { rows, totals, hasFt } = shotStats(plays, points), unsure = unsureCount(plays);
  const inside = [
    tag('rect', { width: SHEET.w, height: SHEET.h, fill: '#fff' }),
    header(totals),
    tables(rows, totals, columnsOf(points, hasFt)),
    note('よかったこと', LEFT), note('次に直すこと', LEFT + 95),
    ...['a', 'b'].map((team, i) => chart(team, plays, totals[team], CHART.top[i])),
    text(LEFT, 205, 2.6, `${part ? `動画の${rangeText(part)}を、` : '動画から'}自動で数えたものです。${unsure ? `まだ確かめていない所が${unsure}か所あります。` : ''}`, { fill: SUB }),
  ];
  return tag('svg', {
    xmlns: 'http://www.w3.org/2000/svg', viewBox: `0 0 ${SHEET.w} ${SHEET.h}`,
    'font-family': "-apple-system, 'Hiragino Sans', 'Noto Sans JP', sans-serif",
  }, inside.join(''));
}

// 「？」の付いた所の数（シュート・ボールを失った場面と、リバウンドなど）
const unsureCount = (plays) => plays.filter((s) => !s.lost && isUnsure(s)).length + plays.filter(isRestUnsure).length;

function header(totals) {
  const middle = CHART.x + (COURT.width * CHART.scale) / 2;
  const blank = (x, name, to) => text(x, 18, 3.4, name, { fill: SUB }) + rule(x + 9, 19, to, 19);
  return [
    text(LEFT, 18.5, 7, '試合のまとめ', BOLD), blank(74, '日付', 118), blank(124, '相手', RIGHT),
    text(middle, 20, 11, `${totals.a.points} – ${totals.b.points}`, { ...BOLD, 'text-anchor': 'middle' }),
    text(CHART.x, 19, 6, TEAM_NAME.a, { ...BOLD, fill: COLOR.a }),
    text(CHART.x + COURT.width * CHART.scale, 19, 6, TEAM_NAME.b, { ...BOLD, fill: COLOR.b, 'text-anchor': 'end' }),
  ].join('');
}

// ---------- 表 ----------
// 画面の表と同じ列。右の端からの幅は、見出しと数字の長さに合わせる
const WIDE = { shots: 1.15, reb: 1.65, stl: 1.1, to: 1.35 };
const columnsOf = (points, hasFt) => statColumns(points, hasFt).map((c) => (c.key !== 'reb' ? c : { ...c, text: ({ reb: [all, own] }) => `${all}${own ? `(攻${own})` : ''}` }));

function tables(rows, totals, columns) {
  const teams = ['a', 'b'].filter((team) => rows.some((r) => r.team === team)), lines = rows.length + teams.length;
  if (!teams.length) return text(LEFT, TABLE.top + 10, 4, 'まだ記録がありません。', { fill: SUB });
  const high = Math.min(TABLE.row, (TABLE.bottom - TABLE.top - teams.length * TABLE.head - TABLE.gap) / lines), size = Math.min(3.9, high * 0.68);
  const from = NAME.at + NAME.w, share = (RIGHT - from) / columns.reduce((n, c) => n + (WIDE[c.key] ?? 1), 0);
  let x = from;
  const ends = columns.map((c) => (x += share * (WIDE[c.key] ?? 1)) - 1.5); // 数字は右にそろえる
  const out = [];
  let y = TABLE.top;
  for (const team of teams) {
    const color = { fill: COLOR[team] }, end = { 'text-anchor': 'end' };
    out.push(text(LEFT, y + 6, 4.4, TEAM_NAME[team], { ...BOLD, ...color }), text(NAME.at, y + 6, 2.7, '名前', { fill: SUB }));
    columns.forEach((c, i) => (c.lines ?? [c.title]).forEach((part, k, all) => out.push(text(ends[i], y + 6 - 3 * (all.length - 1 - k), 2.7, part, { fill: SUB, ...end }))));
    y += TABLE.head;
    out.push(rule(LEFT, y, RIGHT, y, { stroke: COLOR[team], 'stroke-width': 0.5 }));
    const line = (r, name, more = {}) => {
      const base = y + high / 2 + size * 0.36;
      out.push(text(LEFT + 1, base, size, name, { ...BOLD, ...color }));
      columns.forEach((c, i) => out.push(text(ends[i], base, size, c.text(r), { ...end, ...more })));
      y += high;
      out.push(rule(LEFT, y, RIGHT, y));
    };
    for (const r of rows.filter((q) => q.team === team)) line(r, r.label === null ? `${TEAM_NAME[team]} チーム` : playerName(team, r.label));
    out.push(tag('rect', { x: LEFT, y, width: RIGHT - LEFT, height: high, fill: PALE }));
    line(totals[team], `${TEAM_NAME[team]} 合計`, BOLD);
    y += TABLE.gap;
  }
  return out.join('');
}

// ---------- 書き込み欄 ----------
function note(title, x) {
  const w = RIGHT - LEFT - 95, step = (NOTES.bottom - NOTES.top) / NOTES.lines;
  return text(x, NOTES.top, 3.8, title, BOLD) + Array.from({ length: NOTES.lines }, (_, i) => rule(x, NOTES.top + step * (i + 1), x + w, NOTES.top + step * (i + 1))).join('');
}

// ---------- シュート図 ----------
const at = ([p, ...rest]) => `M${[p, ...rest].map((q) => `${+q.x.toFixed(2)},${+q.y.toFixed(2)}`).join('L')}`;
const within = (v, max) => Math.max(0.3, Math.min(max - 0.3, v));

// フリースロー・ファウルされて外れたもの・入ったか分からないもの・場所の分からないものは描かない
function chart(team, plays, { made, tries }, top) {
  const marks = plays.filter((s) => s.team === team && !s.lost && !s.fouled && s.zone !== 'ft' && s.made != null && s.x != null)
    .map((s) => ({ made: s.made, x: within(s.x, COURT.width), y: within(s.y, COURT.length), text: `${s.label ?? ''}` }));
  const line = { fill: 'none', stroke: '#8a8a86', 'stroke-width': 0.05 }, mark = { fill: 'none', stroke: COLOR[team], 'stroke-width': 0.11 };
  const court = [
    ...courtPolylines().map((points) => tag('path', { d: at(points), ...line })),
    tag('path', { d: 'M6.6,1.2L8.4,1.2', stroke: INK, 'stroke-width': 0.1 }),
    tag('circle', { cx: COURT.hoop.x, cy: COURT.hoop.y, r: 0.225, fill: 'none', stroke: INK, 'stroke-width': 0.06 }),
    ...marks.map(({ made: went, x, y }) => (went ? tag('circle', { class: 'in', cx: x, cy: y, r: 0.24, ...mark })
      : tag('path', { class: 'out', d: `M${(x - 0.21).toFixed(2)},${(y - 0.21).toFixed(2)}l.42,.42m0,-.42l-.42,.42`, ...mark }))),
    ...labelSpots(marks).map((spot, i) => tag('text', { 'data-n': i, x: spot.x, y: spot.y, 'font-size': 0.48, fill: INK, 'text-anchor': spot.anchor }, marks[i].text)),
  ];
  const right = { 'text-anchor': 'end', fill: SUB };
  return text(CHART.x, top - 2, 3.8, `${TEAM_NAME[team]}のシュート　${tries ? `${made}/${tries}（${Math.round((made / tries) * 100)}%）` : 'なし'}`, { ...BOLD, fill: COLOR[team] })
    + text(CHART.x + COURT.width * CHART.scale, top - 2, 2.7, '○ 入った　× 外れた', right)
    + tag('g', { transform: `translate(${CHART.x} ${top}) scale(${CHART.scale})` }, court.join(''));
}
