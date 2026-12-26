// スタッツの表の列（数字の中身は shots.js の shotStats）
// key：表の数字を押したときに、どの場面を選ぶか（shots.js の countedIn）　lines：せまい所で、見出しを折り返す位置
import { note } from './statsTable.js';

const count = ([made, tries]) => (tries ? `${made}/${tries}` : '–');
const rate = ([made, tries]) => (tries ? `${Math.round((made / tries) * 100)}%` : '–');
const byCount = ([made, tries]) => (tries ? made + tries / 1000 : -1); // 入った数の順。同じなら、打った数の順
const byRate = ([made, tries]) => (tries ? made / tries + tries / 1e6 : -1);
const countColumn = (key, title, pick) => ({ key, title, text: (r) => count(pick(r)), value: (r) => byCount(pick(r)) });
const plain = (key, title, lines) => ({ key, title, lines, text: (r) => r[key], value: (r) => r[key] });

// points：点の数え方（shots.js の POINTS）
export const statColumns = (points, hasFt) => [
  plain('points', '得点'),
  countColumn('shots', 'シュート', (r) => [r.made, r.tries]),
  { key: 'rate', title: '成功率', text: (r) => rate([r.made, r.tries]), value: (r) => byRate([r.made, r.tries]) },
  countColumn('in', `${points.in}P`, (r) => r.in),
  countColumn('out', `${points.out}P`, (r) => r.out),
  ...(hasFt ? [countColumn('ft', 'FT', (r) => r.ft)] : []), // 1本でもあれば出す
  { key: 'reb', title: 'リバウンド', lines: ['リバ', 'ウンド'], text: ({ reb: [all, own] }) => [all, note(all ? `(攻${own})` : '')], value: (r) => r.reb[0] + r.reb[1] / 1000 },
  plain('ast', 'アシスト', ['アシ', 'スト']),
  plain('stl', 'スティール', ['スティ', 'ール']),
  plain('to', 'ターンオーバー', ['ターン', 'オーバー']),
];
export const columnTitle = (points, key) => statColumns(points, true).find((c) => c.key === key)?.title;
