// 半面コートの絵（一般用・FIBA規格）
// 単位はメートル。左上が (0,0)、横(x)が 0〜15、縦(y)が 0〜14。
// 上がベースライン（ゴール側）、下がセンターライン。

export const COURT = {
  width: 15,
  length: 14,
  hoop: { x: 7.5, y: 1.575 }, // リングの中心
};

const THREE_JOIN_Y = COURT.hoop.y + Math.sqrt(6.75 ** 2 - 6.6 ** 2); // スリーポイントの直線と弧のつなぎ目

// 位置合わせに使える目印の点（コート上の位置）
export const LANDMARKS = [
  { id: 'bl', name: 'ベースライン左の角', x: 0, y: 0 },
  { id: 'br', name: 'ベースライン右の角', x: 15, y: 0 },
  { id: 'ftl', name: 'フリースローライン左の端', x: 5.05, y: 5.8 },
  { id: 'ftr', name: 'フリースローライン右の端', x: 9.95, y: 5.8 },
  { id: 'lnl', name: '制限区域とベースラインの左の角', x: 5.05, y: 0 },
  { id: 'lnr', name: '制限区域とベースラインの右の角', x: 9.95, y: 0 },
  { id: 'tpl', name: 'スリーポイントライン左とベースラインの交わる所', x: 0.9, y: 0 },
  { id: 'tpr', name: 'スリーポイントライン右とベースラインの交わる所', x: 14.1, y: 0 },
  { id: 'fct', name: 'フリースローサークルのセンターライン側のはし', x: 7.5, y: 7.6 },
  { id: 'tpt', name: 'スリーポイントラインの一番センターライン側', x: 7.5, y: COURT.hoop.y + 6.75 },
  { id: 'cl', name: 'センターラインと左サイドラインの角', x: 0, y: 14 },
  { id: 'cr', name: 'センターラインと右サイドラインの角', x: 15, y: 14 },
  { id: 'ccl', name: 'センターサークル左とセンターラインの交わる所', x: 5.7, y: 14 },
  { id: 'ccr', name: 'センターサークル右とセンターラインの交わる所', x: 9.3, y: 14 },
];

// 最初に案内する4点の順番
export const DEFAULT_LANDMARK_ORDER = ['bl', 'br', 'ftr', 'ftl'];

// コートの線を「点の列」で表したもの（動画の上に線を重ねるときに使う）
export function courtPolylines() {
  const arc = (cx, cy, r, a0, a1, n = 40) =>
    Array.from({ length: n + 1 }, (_, i) => {
      const a = a0 + ((a1 - a0) * i) / n;
      return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
    });
  const { x: hx, y: hy } = COURT.hoop;
  const a3 = Math.atan2(THREE_JOIN_Y - hy, 0.9 - hx); // 左のつなぎ目の角度
  const b3 = Math.atan2(THREE_JOIN_Y - hy, 14.1 - hx); // 右のつなぎ目の角度
  return [
    [{ x: 0, y: 0 }, { x: 15, y: 0 }, { x: 15, y: 14 }, { x: 0, y: 14 }, { x: 0, y: 0 }], // 外枠
    [{ x: 5.05, y: 0 }, { x: 5.05, y: 5.8 }, { x: 9.95, y: 5.8 }, { x: 9.95, y: 0 }], // 制限区域
    arc(7.5, 5.8, 1.8, 0, Math.PI * 2, 48), // フリースローサークル
    [{ x: 0.9, y: 0 }, ...arc(hx, hy, 6.75, a3, b3, 60), { x: 14.1, y: 0 }], // スリーポイント
    arc(7.5, 14, 1.8, Math.PI, Math.PI * 2, 24), // センターサークル（半分）
  ];
}

const SVGNS = 'http://www.w3.org/2000/svg';
const LINE = '#ffffff';
const LW = 0.06; // 線の太さ

export function el(name, attrs = {}) {
  const e = document.createElementNS(SVGNS, name);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export function drawCourt(svg) {
  const g = el('g', { class: 'court-lines' });
  const line = { fill: 'none', stroke: LINE, 'stroke-width': LW };
  const { x: hx, y: hy } = COURT.hoop;

  // 背景（コートの外）と床
  const vb = svg.viewBox.baseVal;
  g.append(el('rect', { x: vb.x, y: vb.y, width: vb.width, height: vb.height, fill: '#cdbf9f' }));
  g.append(el('rect', { x: 0, y: 0, width: 15, height: 14, fill: '#e8c896' }));

  // 制限区域（ペイント）
  g.append(el('rect', { x: 5.05, y: 0, width: 4.9, height: 5.8, fill: '#c98d52', ...line }));

  // フリースローサークル（下半分は実線、上半分は点線）
  g.append(el('path', { d: 'M 5.7 5.8 A 1.8 1.8 0 0 0 9.3 5.8', ...line }));
  g.append(el('path', { d: 'M 5.7 5.8 A 1.8 1.8 0 0 1 9.3 5.8', ...line, 'stroke-dasharray': '0.3 0.25' }));

  // スリーポイントライン（サイドから0.9m、半径6.75m）
  const yJoin = THREE_JOIN_Y;
  g.append(el('path', {
    d: `M 0.9 0 L 0.9 ${yJoin} A 6.75 6.75 0 0 0 14.1 ${yJoin} L 14.1 0`,
    ...line,
  }));

  // ノーチャージセミサークル
  g.append(el('path', { d: `M 6.25 1.2 L 6.25 ${hy} A 1.25 1.25 0 0 0 8.75 ${hy} L 8.75 1.2`, ...line }));

  // センターサークル（半分）
  g.append(el('path', { d: 'M 5.7 14 A 1.8 1.8 0 0 1 9.3 14', ...line }));

  // 外枠（サイドライン・ベースライン・センターライン）
  g.append(el('rect', { x: 0, y: 0, width: 15, height: 14, ...line, 'stroke-width': LW * 1.5 }));

  // バックボードとリング
  g.append(el('line', { x1: 6.6, y1: 1.2, x2: 8.4, y2: 1.2, stroke: '#333', 'stroke-width': 0.1 }));
  g.append(el('line', { x1: hx, y1: 1.2, x2: hx, y2: hy - 0.225, stroke: '#333', 'stroke-width': 0.05 }));
  g.append(el('circle', { cx: hx, cy: hy, r: 0.225, fill: 'none', stroke: '#e8701a', 'stroke-width': 0.06 }));

  svg.append(g);
  return g;
}
