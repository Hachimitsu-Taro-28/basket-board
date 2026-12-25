// シュートの印の番号を、印のどちら側に書くか。印が込み合う所でも読めるように、ほかの印や番号と重ならない側を選ぶ（画面には触らない部分）
const MARK = 0.3; // m。印の、中心から端まで
const HIGH = 0.4, DIGIT = 0.3, QUESTION = 0.5; // m。文字の高さと、数字・「？」の幅
const RIGHT_END = 15.7; // m。作戦盤の絵の右端
// 番号を書く所（印の中心から、文字の始まり・まん中・終わりまで）。前にあるものほど優先する
const SIDES = [
  { dx: 0.36, dy: -0.22, anchor: 'start' }, // 右上
  { dx: 0.36, dy: 0.56, anchor: 'start' }, // 右下
  { dx: -0.36, dy: -0.22, anchor: 'end' }, // 左上
  { dx: -0.36, dy: 0.56, anchor: 'end' }, // 左下
  { dx: 0, dy: -0.4, anchor: 'middle' }, // 真上
  { dx: 0, dy: 0.76, anchor: 'middle' }, // 真下
];
const BEFORE = { start: 0, middle: 0.5, end: 1 }; // 文字の幅のうち、x より左に出る割合

const width = (text) => [...text].reduce((w, c) => w + (c === '？' ? QUESTION : DIGIT), 0);

// 番号の入る四角。spot：labelSpots の答え
export function labelBox({ text }, { x, y, anchor }) {
  const w = width(text), x0 = x - w * BEFORE[anchor];
  return { x0, x1: x0 + w, y0: y - HIGH, y1: y };
}
const overlap = (a, b) => Math.max(0, Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0)) * Math.max(0, Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0));

// marks：[{ x, y, text }]（コート上のm）→ 番号を書く所 [{ x, y, anchor: SVG の text-anchor }]
export function labelSpots(marks) {
  const squares = marks.map(({ x, y }) => ({ x0: x - MARK, x1: x + MARK, y0: y - MARK, y1: y + MARK }));
  const placed = [];
  return marks.map((mark, i) => {
    let best = null;
    for (const { dx, dy, anchor } of SIDES) {
      const spot = { x: mark.x + dx, y: mark.y + dy, anchor }, box = labelBox(mark, spot);
      let bad = box.x1 > RIGHT_END ? 1 : 0;
      squares.forEach((s, k) => { if (k !== i) bad += overlap(box, s); });
      for (const p of placed) bad += 2 * overlap(box, p); // 番号どうしが重なるのが、いちばん読みにくい
      if (!best || bad < best.bad - 1e-6) best = { spot, box, bad };
    }
    placed.push(best.box);
    return best.spot;
  });
}
