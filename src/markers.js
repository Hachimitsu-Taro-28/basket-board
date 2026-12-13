// 作戦盤の上のマーカー（追加・削除・指で動かす）
import { onTap, onMultiTouch, multiTouch } from './touch.js';
import { el } from './court.js';

export const TEAMS = {
  a: { name: '赤', color: '#e23b3b' },
  b: { name: '青', color: '#2f6fe0' },
};

const R = 0.45; // マーカーの半径（メートル）
const TAP_MOVE_LIMIT = 6; // これ以上（画面のピクセル）動いたら「ドラッグ」、それ以下なら「タップ」

// 最初の配置（5対5）
const DEFAULT_LAYOUT = [
  ['a', 7.5, 9.6], ['a', 2.4, 6.8], ['a', 12.6, 6.8], ['a', 1.3, 1.4], ['a', 13.7, 1.4],
  ['b', 7.5, 8.2], ['b', 3.6, 6.0], ['b', 11.4, 6.0], ['b', 2.6, 2.3], ['b', 12.4, 2.3],
];

export function createMarkers(svg, { onSelectChange, onChange } = {}) {
  const layer = el('g', { class: 'markers' });
  svg.append(layer);

  let markers = [];
  let selected = null;
  let nextId = 1;
  const changed = () => onChange && onChange(); // 置き方が変わったことを知らせる（自動保存用）

  // マーカーが動ける範囲（作戦盤の見えている範囲）
  function bounds() {
    const vb = svg.viewBox.baseVal;
    return { minX: vb.x + R, maxX: vb.x + vb.width - R, minY: vb.y + R, maxY: vb.y + vb.height - R };
  }

  // 画面上の指の位置 → コート上の位置（メートル）
  function toCourt(clientX, clientY) {
    const p = new DOMPoint(clientX, clientY).matrixTransform(svg.getScreenCTM().inverse());
    return { x: p.x, y: p.y };
  }

  // そのチームで使われていない一番小さい番号
  function freeNumber(team) {
    const used = new Set(markers.filter((m) => m.team === team).map((m) => m.num));
    let n = 1;
    while (used.has(n)) n++;
    return n;
  }

  function place(m) {
    m.g.setAttribute('transform', `translate(${m.x} ${m.y})`);
  }

  function add(team, x, y, num) {
    const m = { id: nextId++, team, num: num ?? freeNumber(team), x, y };
    const g = el('g', { class: 'marker', 'data-id': m.id });
    g.append(el('circle', { r: R, fill: TEAMS[team].color }));
    const t = el('text', { y: 0.18, 'font-size': 0.5 });
    t.textContent = String(m.num);
    g.append(t);
    m.g = g;
    place(m);
    layer.append(g);
    enableDrag(m);
    markers.push(m);
    return m;
  }

  // 新しく追加するときの場所：センターライン付近の空いているところ
  function addNew(team) {
    const baseX = team === 'a' ? 4.5 : 10.5;
    const candidates = [];
    for (let row = 0; row < 3; row++) {
      for (let i = 0; i < 5; i++) {
        const dx = (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * 1.1;
        candidates.push({ x: baseX + dx, y: 12.8 - row * 1.1 });
      }
    }
    const spot = candidates.find((c) => markers.every((m) => Math.hypot(m.x - c.x, m.y - c.y) > R * 3))
      || candidates[0];
    select(add(team, spot.x, spot.y));
    changed();
  }

  function remove(m) {
    if (!m) return;
    m.g.remove();
    markers = markers.filter((x) => x !== m);
    if (selected === m) select(null);
  }

  function select(m) {
    if (selected) selected.g.classList.remove('selected');
    selected = m;
    if (selected) selected.g.classList.add('selected');
    onSelectChange && onSelectChange(selected);
  }

  function enableDrag(m) {
    let pointerId = null;
    let start = null;
    let offset = null;
    let moved = false;
    let origin = null;

    m.g.addEventListener('pointerdown', (e) => {
      if (pointerId !== null || multiTouch()) return; // 1本の指だけで操作
      e.stopPropagation();
      pointerId = e.pointerId;
      const p = toCourt(e.clientX, e.clientY);
      offset = { x: m.x - p.x, y: m.y - p.y };
      origin = { x: m.x, y: m.y };
      start = { x: e.clientX, y: e.clientY };
      moved = false;
      // 指がマーカーの外に出ても動かし続けられるようにする
      try { m.g.setPointerCapture(pointerId); } catch { /* 取れなくても動かせる */ }
      m.g.classList.add('dragging');
    });

    m.g.addEventListener('pointermove', (e) => {
      if (e.pointerId !== pointerId) return;
      if (!moved && Math.hypot(e.clientX - start.x, e.clientY - start.y) < TAP_MOVE_LIMIT) return;
      moved = true;
      const p = toCourt(e.clientX, e.clientY);
      const b = bounds();
      m.x = Math.min(b.maxX, Math.max(b.minX, p.x + offset.x));
      m.y = Math.min(b.maxY, Math.max(b.minY, p.y + offset.y));
      place(m);
    });

    const end = (e) => {
      if (e.pointerId !== pointerId) return;
      pointerId = null;
      m.g.classList.remove('dragging');
      // 動かしたマーカーを一番手前に表示（ドラッグ中に付け替えると指の捕捉が外れるので、離したあとに行う）
      if (layer.lastChild !== m.g) layer.append(m.g);
      if (!moved) select(selected === m ? null : m); // タップなら選択／選択解除
      else changed();
    };
    m.g.addEventListener('pointerup', end);
    // 2本指の拡大縮小が始まったら、動かしかけたマーカーは元の場所に戻す
    const cancel = () => {
      if (pointerId === null) return;
      pointerId = null;
      m.g.classList.remove('dragging');
      m.x = origin.x; m.y = origin.y;
      place(m);
    };
    m.g.addEventListener('pointercancel', cancel);
    onMultiTouch(cancel);
  }

  // コートの何もないところをタップしたら選択解除
  onTap(svg, () => select(null), (e) => !e.target.closest('.marker'));

  function setLayout(list) {
    markers.slice().forEach(remove);
    nextId = 1;
    list.forEach(({ team, x, y, num }) => { if (TEAMS[team]) add(team, x, y, num); });
    select(null);
  }
  const DEFAULT_LIST = DEFAULT_LAYOUT.map(([team, x, y]) => ({ team, x, y }));

  setLayout(DEFAULT_LIST);

  return {
    addNew,
    removeSelected: () => { if (selected) { remove(selected); changed(); } },
    reset: () => { setLayout(DEFAULT_LIST); changed(); },
    // 段階⑤：保存と読み込み用。[{ team, num, x, y }]
    getState: () => markers.map(({ team, num, x, y }) => ({ team, num, x, y })),
    setState: (list) => { setLayout(list || []); changed(); },
    get all() { return markers; },
  };
}
