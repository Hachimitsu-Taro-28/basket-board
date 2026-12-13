// 指の操作の共通の道具
// iPad では2本指で画面を拡大縮小できるようにしている。そのとき1本目の指で
// マーカーが動いたりメニューが開いたりしないよう、「2本目の指が触れた」ことを知らせる。

const active = new Set();
const listeners = new Set();

document.addEventListener('pointerdown', (e) => {
  if (e.pointerType === 'mouse') return;
  // 1本目の指（isPrimary）が触れたときは、前の操作の記録を消す
  // （触っていた部品が描き直されると「指を離した」知らせが届かないことがあるため）
  if (e.isPrimary) active.clear();
  active.add(e.pointerId);
  if (active.size > 1) listeners.forEach((f) => f());
}, true);
const remove = (e) => active.delete(e.pointerId);
document.addEventListener('pointerup', remove, true);
document.addEventListener('pointercancel', remove, true);
window.addEventListener('blur', () => active.clear());

// いま2本以上の指が触れているか
export const multiTouch = () => active.size > 1;

// 2本目の指が触れたとき（拡大縮小が始まったとき）に呼ばれる
export function onMultiTouch(f) { listeners.add(f); }

// 1本指で「トントン」とタップしたときだけ handler を呼ぶ
// （指を離したときに判定するので、2本指の拡大縮小や、指をすべらせたときは反応しない）
export function onTap(el, handler, when = () => true) {
  let start = null;
  el.addEventListener('pointerdown', (e) => {
    if (multiTouch() || !when(e)) { start = null; return; }
    start = { id: e.pointerId, x: e.clientX, y: e.clientY, t: performance.now() };
  });
  onMultiTouch(() => { start = null; });
  el.addEventListener('pointercancel', () => { start = null; });
  el.addEventListener('pointerup', (e) => {
    if (!start || e.pointerId !== start.id) return;
    const s = start;
    start = null;
    if (Math.hypot(e.clientX - s.x, e.clientY - s.y) > 12) return;
    if (performance.now() - s.t > 800) return;
    if (!when(e)) return;
    handler(e);
  });
}
