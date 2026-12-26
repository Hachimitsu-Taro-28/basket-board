// 見つけた選手に、作戦盤の番号（1〜）を付ける（画面には触らない部分）
import { comeBack } from './comeBack.js';

const MOST = 5; // コートに出るのは1チーム5人まで
const APART = 0.5; // 同じ番号が続けて別の人に付くと紛らわしいので、できればこの秒数をあける

// a と b が同じ時間にいたか（margin 秒より離れていなければ、いたとみる）
const meet = (a, b, margin = 0) => a.start <= b.end + margin && a.end >= b.start - margin;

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

// 同じ背番号の人どうし（途中で見失って、分かれたもの）をまとめる。時間が重なるときは、長く見えていたほうを本人とみて、もう一方は入れない
function sameShirts(list) {
  const groups = new Map();
  for (const c of [...list].sort((a, b) => b.pts.length - a.pts.length)) {
    if (c.shirt == null) continue;
    const group = groups.get(c.shirt) ?? [];
    if (!group.some((o) => meet(o, c))) groups.set(c.shirt, [...group, c]);
  }
  return [...groups.values()].map((group) => group.sort((a, b) => a.start - b.start));
}

// list：1つのチームの選手（見つかった順）。それぞれの label に番号を入れる（手で付けた番号は、もう入っている）
// size：1チームの人数。saved：保存したときの番号（コマごと）
export function giveNumbers(list, size, saved) {
  for (const c of list) c.label ??= savedNumber(c, saved);
  // 同じ時間に同じ番号が2人いたら、短いほうの番号を付け直す（手直しでつながり方が変わったとき用。手で付けた番号は、保存した番号より先に残す）
  const kept = [];
  for (const c of [...list].sort((a, b) => b.manualLabel - a.manualLabel || b.pts.length - a.pts.length)) {
    if (c.label == null) continue;
    if (kept.some((o) => o.label === c.label && meet(o, c, APART))) { c.label = null; c.manualLabel = false; }
    else kept.push(c);
  }

  const busy = (n, c, margin) => list.some((o) => o !== c && o.label === n && meet(o, c, margin));
  // 背番号が分かっている人から先に、見つかった順に付ける
  const groups = sameShirts(list), known = new Set(groups.flat());
  groups.sort(([a], [b]) => list.indexOf(a) - list.indexOf(b));
  const queue = [...groups, ...list.filter((c) => !known.has(c)).map((c) => [c])];
  while (queue.length) {
    const group = queue.shift().filter((c) => c.label == null);
    if (!group.length) continue;
    const [first] = group, main = group.reduce((a, b) => (b.pts.length > a.pts.length ? b : a));
    // 前にその番号だった人では、なさそうな度合い（まだ使っていない番号は1）。いなくなったばかりの、近くにいた人の番号を選ぶ
    const doubt = (n) => {
      const before = list.filter((o) => o.label === n && o.end < first.start).sort((a, b) => b.end - a.end)[0];
      return before ? comeBack(before.pts[before.pts.length - 1], first.pts[0]) : 1;
    };
    const crowd = (n, margin) => group.reduce((sum, c) => sum + (busy(n, c, margin) ? c.pts.length : 0), 0); // ほかの人が使っていて、付けられない枠の数
    const free = (margin, most) => Array.from({ length: most }, (_, i) => i + 1).filter((n) => !busy(n, main, margin))
      .sort((p, q) => crowd(p, margin) - crowd(q, margin) || doubt(p) - doubt(q) || p - q)[0];
    // 同じ背番号の人にもう番号があれば、その番号。なければ、1チームの人数までの空いている番号。それもなければ、5までの番号
    let label = list.find((o) => first.shirt != null && o.shirt === first.shirt && o.label != null && !busy(o.label, main, 0))?.label
      ?? free(APART, size) ?? free(0, size) ?? free(APART, MOST) ?? free(0, MOST);
    if (label == null) for (label = MOST + 1; busy(label, main, 0);) label++;
    const left = [];
    for (const c of group) {
      if (busy(label, c, 0)) left.push([c]);
      else c.label = label;
    }
    queue.unshift(...left);
  }
}
