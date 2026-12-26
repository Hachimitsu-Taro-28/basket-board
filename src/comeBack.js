// 見失った人がまた見つかったとき、前にいた人と同じ人かどうか
const COME_BACK = 3; // これより速く（m/秒）動かないと来られないなら、別の人とみる
const GONE_SEC = 30; // 何秒もいなかった人は、だんだん同じ人とみなしにくくする

// 枠 a で見えなくなった人が、枠 b で見つかった人では「なさそうな」度合い（1以上なら、別の人とみるほうがよい）
export function comeBack(a, b) {
  const gap = b.t - a.t;
  return Math.hypot(b.x - a.x, b.y - a.y) / gap / COME_BACK + Math.min(gap / GONE_SEC, 0.9);
}
