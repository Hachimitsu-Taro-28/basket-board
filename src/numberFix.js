// 番号の手直し：「この人は、ほんとうは n 番」と教えられたとき、どこからどこまで番号が変わっていたかを探して、その間だけを直す
//
// 直した枠には sure（本人が教えた番号）の印を残し、あとの直しで、その場面の番号が変わらないようにする。
// 前の枠とのつながり（prev）も直すので、同じ人は1人としてつながる（追いかけ方は tracking.js の joinByHand）
import { comeBack } from './comeBack.js';

const KEEP = 0.5; // あとでまた見つかった人の番号も変えるのは、これだけはっきり、変えたほうが自然なとき
const JOIN_SEC = 0.5; // 同じ番号の人が、これより短い間をあけて続いていたら、1人としてつなぐ

const firstFrom = (pts, f) => pts.find((p) => p.fi >= f);
const lastBefore = (pts, f) => pts.filter((p) => p.fi < f).pop();
const byTime = (a, b) => a.fi - b.fi;

// teammates：同じチームの、番号のある人たち、sure：本人が番号を教えた枠の名前、swapRange：link.js の、入れ替わっていた間の探し方
// → { from・to: 直す時刻（to が null なら、最後まで）, edits: [[枠の名前, その枠に足す手直し], …] }
export function fixNumber({ chain, n, now, teammates, sure, swapRange, frames }) {
  const m = chain.label, own = chain.pts.reduce((a, b) => (Math.abs(b.fi - now) < Math.abs(a.fi - now) ? b : a));
  const told = [own.key, { team: chain.team, label: n, sure: true }];
  if (n === m) return { from: null, to: null, edits: [told] }; // いまの番号で合っている
  const boxes = (label) => teammates.filter((c) => c.label === label).flatMap((c) => c.pts).sort(byTime);
  const X = boxes(n), Y = boxes(m);

  // 前に教えてもらった場面（own を除く）の番号は変えない：その場面のあとから、次に教えてもらった場面の前までを直す
  const known = [...X, ...Y].filter((p) => sure.has(p.key) && p.fi !== own.fi).sort(byTime);
  const before = lastBefore(known, own.fi), after = firstFrom(known, own.fi);
  // n の人が前にいればそのあとから。いなければ、この人が見えている間のどこかから（はじめからなら renumber と同じになるので、その次から）
  const first = X[0]?.fi < own.fi ? X[0].fi + 1 : Math.max(chain.pts[0].fi, Y[0].fi + 1);
  const { f, g } = swapRange(X, Y, Math.min(own.fi, Math.max(first, before ? before.fi + 1 : 0)), own.fi, after?.fi ?? null);
  const end = g ?? frames.length;

  // f〜g コマ目の枠を、もとの人ごと・時間が重なるまとまりごとに分ける。重なっている2人は、番号をいっしょに入れ替える
  const parts = teammates.filter((c) => c.label === m || c.label === n)
    .map((c) => ({ c, pts: c.pts.filter((p) => p.fi >= f && p.fi < end) })).filter(({ pts }) => pts.length)
    .sort((a, b) => a.pts[0].fi - b.pts[0].fi);
  const groups = [];
  for (const part of parts) {
    const last = groups[groups.length - 1], till = part.pts[part.pts.length - 1].fi;
    if (last && part.pts[0].fi <= last.end) { last.parts.push(part); last.end = Math.max(last.end, till); }
    else groups.push({ parts: [part], start: part.pts[0].fi, end: till });
  }
  const label = new Map(); // 枠 → 新しい番号
  const lists = { [m]: Y.filter((p) => p.fi < f), [n]: X.filter((p) => p.fi < f) }; // それぞれの番号の人の、ここまでの枠
  for (const { parts: list, start } of groups) {
    // 見つからない間があいて、また見つかった人たちは、前にその番号だった人からの近さで決める
    const doubt = (swap) => list.reduce((sum, { c, pts }) => {
      const z = lists[swap ? m + n - c.label : c.label];
      return sum + (z.length ? comeBack(z[z.length - 1], pts[0]) : 1);
    }, 0);
    const swap = start <= own.fi || doubt(true) + KEEP < doubt(false);
    for (const { c, pts } of list) {
      const to = swap ? m + n - c.label : c.label;
      for (const p of pts) label.set(p, to);
      lists[to] = lists[to].concat(pts).sort(byTime);
    }
  }
  const old = (p) => (X.includes(p) ? n : m);

  const edits = new Map([...X, ...Y].map((p) => [p.key, { team: chain.team, label: label.get(p) ?? old(p) }]));
  const owner = new Map(teammates.flatMap((c) => c.pts.map((p) => [p, c])));
  for (const k of [m, n]) {
    const pts = [...X, ...Y].filter((p) => (label.get(p) ?? old(p)) === k).sort(byTime);
    // 直し始めと終わりで、同じ番号の前の枠から続くようにする
    for (const cut of [f, end]) {
      const q = firstFrom(pts, cut);
      if (q) edits.get(q.key).prev = lastBefore(pts, cut)?.key ?? null;
    }
    pts.forEach((q, i) => {
      const p = pts[i - 1];
      if (p && q.fi >= f && owner.get(p) !== owner.get(q) && q.t - p.t <= JOIN_SEC) edits.get(q.key).prev = p.key;
    });
  }
  Object.assign(edits.get(own.key), told[1]);
  return { from: frames[f].t, to: g === null ? null : frames[g].t, edits: [...edits] };
}

// 最初から最後まで、chain の番号を n にする。n の人がいれば、その人たちの番号と入れ替える → [[枠の名前, その枠に足す手直し], …]
export function renumber({ chain, n, teammates }) {
  const list = (cs, label) => cs.flatMap((c) => c.pts.map((p) => [p.key, { team: chain.team, label }]));
  if (chain.label != null) {
    const of = (k) => teammates.filter((c) => c.label === k);
    return [...list(of(n), chain.label), ...list(of(chain.label), n)];
  }
  // まだ番号のない人：同じ時間にいる n の人には、空いている番号を付け直す
  const others = teammates.filter((c) => c.label === n && c.start <= chain.end + 0.5 && c.end >= chain.start - 0.5);
  return [...list(others, undefined), ...list([chain], n)];
}
