// 見つけた選手に、作戦盤の番号を付ける（画面には触らない部分）
// 背番号が見つかったチームは背番号、見つからないチーム（番号のない服など）は 1〜
import { comeBack } from './comeBack.js';

const MOST = 5; // コートに出るのは1チーム5人まで
const APART = 0.5; // 同じ番号が続けて別の人に付くと紛らわしいので、できればこの秒数をあける

// a と b が同じ時間にいたか（margin 秒より離れていなければ、いたとみる）
const meet = (a, b, margin = 0) => a.start <= b.end + margin && a.end >= b.start - margin;
// 背番号のとき：同じコマに2人とも写っているか（見えなかった間に見つかった人は、本人かもしれない。1コマだけなら、つなぎ目とみる）
function both(a, b) {
  if (!meet(a, b)) return false;
  const seen = new Set(a.pts.map((p) => p.fi));
  return b.pts.filter((p) => seen.has(p.fi)).length > 1;
}

// 保存したときに、この人の枠にいちばん多く付いていた番号（同じチームのものだけ。なければ null）
function savedNumber({ team, pts }, saved) {
  const count = {};
  for (const { fi, di } of pts) {
    const mark = saved?.[fi]?.split(',')[di];
    if (mark?.[0] === team) count[mark] = (count[mark] || 0) + 1;
  }
  const [most] = Object.keys(count).sort((p, q) => count[q] - count[p]);
  return most ? Number(most.slice(1)) : null;
}

// list：1つのチームの選手（見つかった順）。それぞれの label に番号を入れる（手で付けた番号は、もう入っている）
// size：1チームの人数。saved：保存したときの番号（コマごと）
// shirts：そのチームで見つかった背番号。あれば、番号は背番号にする（読めた人は shirt に入っている）
export function giveNumbers(list, size, saved, shirts = []) {
  const known = (c) => (shirts.length ? c.shirt : null), clash = shirts.length ? both : meet;
  for (const c of list) c.label ??= known(c) ?? savedNumber(c, saved);
  // 同じ時間に同じ番号が2人いたら、確かなほうを残す：手で付けた番号、読めた背番号、保存した番号の順。同じなら、長く見えていたほう
  const sure = (c) => (c.manualLabel ? 2 : known(c) === c.label ? 1 : 0), kept = [];
  for (const c of [...list].sort((a, b) => sure(b) - sure(a) || b.pts.length - a.pts.length)) {
    if (c.label == null) continue;
    if (kept.some((o) => o.label === c.label && clash(o, c, APART))) { c.label = null; c.manualLabel = false; }
    else kept.push(c);
  }

  // 残りの人に、見つかった順に付ける。使う番号は、背番号（あれば）と、人数に足りない分の、背番号と重ならない 1〜
  const spare = Array.from({ length: list.length + shirts.length + MOST }, (_, i) => i + 1).filter((n) => !shirts.includes(n));
  const upTo = (count) => [...shirts, ...spare.slice(0, Math.max(0, count - shirts.length))];
  for (const c of list) {
    if (c.label != null) continue;
    const free = (numbers, margin) => numbers.filter((n) => !list.some((o) => o !== c && o.label === n && clash(o, c, margin)));
    // 前にその番号だった人では、なさそうな度合い（まだ使っていない番号は1）。いなくなったばかりの、近くにいた人の番号を選ぶ
    const doubt = (n) => {
      const before = list.filter((o) => o.label === n).flatMap((o) => o.pts.findLast((p) => p.t < c.start) ?? []).sort((a, b) => b.t - a.t)[0];
      return before ? comeBack(before, c.pts[0]) : 1;
    };
    const best = (count, margin) => free(upTo(count), margin).sort((p, q) => doubt(p) - doubt(q))[0];
    // 1チームの人数までの空いている番号。なければ、5までの番号。それもなければ、もっと大きい番号
    c.label = best(size, APART) ?? best(size, 0) ?? best(MOST, APART) ?? best(MOST, 0) ?? free(spare, 0)[0];
  }
}
