// どちらのチームが攻めているかを、選手の並び方から見る（画面には触らない部分）
//
// 守る人は、ふつう、攻める人とリングの間に立つ。そこで、近くにいる相手どうしを1人ずつ組にして、リングから遠いほうを攻めとみる。
// ボールが見えないときも分かる。ただし、攻守が替わってから2秒ほどは、まだ前の並びのままのことが多い。
import { distToRim, isPlayer } from './shots.js';

const PAIR = 7; // m。これより離れている2人は、組にしない
const CLEAR = 1; // m。リングからの遠さの差がこれ以上なら、はっきりしている
const AROUND = 1.3; // 秒。前後のこの時間でならす（少しの間だけ守る人を追いこしても、替わったとはみない）
const IN_PLAY = 13; // m。リングからこれより遠い人は数えない

// → (t) => t 秒の値（1：はっきり a が攻めている、−1：はっきり b が攻めている、0：分からない）
export function attackSide({ frames, fps, first = 0 }, tracking) {
  const people = frames.map(() => ({ a: [], b: [] }));
  for (const chain of tracking.chains) {
    if (!isPlayer(chain, tracking)) continue;
    chain.pts.forEach(({ key }, i) => {
      const p = { x: chain.sx[i], y: chain.sy[i] }, far = distToRim(p);
      if (far < IN_PLAY) people[Number(key.split(':')[0])][chain.team].push({ ...p, far });
    });
  }
  const now = people.map(oneFrame), wide = Math.round(AROUND * fps);
  const smooth = now.map((_, i) => {
    if (i < first) return 0; // 調べていない所
    const near = now.slice(Math.max(first, i - wide), i + wide + 1);
    return near.reduce((sum, v) => sum + v, 0) / near.length;
  });
  return (t) => smooth[Math.max(0, Math.min(smooth.length - 1, Math.round(t * fps)))] ?? 0;
}

function oneFrame({ a, b }) {
  const pairs = a.flatMap((p) => b.map((q) => ({ p, q, d: Math.hypot(p.x - q.x, p.y - q.y) }))).filter(({ d }) => d <= PAIR).sort((x, y) => x.d - y.d);
  const used = new Set();
  let sum = 0;
  for (const { p, q } of pairs) {
    if (used.has(p) || used.has(q)) continue;
    used.add(p).add(q);
    sum += Math.max(-1, Math.min(1, (p.far - q.far) / CLEAR));
  }
  return used.size ? sum / (used.size / 2) : 0;
}
