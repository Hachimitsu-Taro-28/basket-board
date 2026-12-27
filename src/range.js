// 解析する範囲（動画の一部だけを調べる）の計算（画面には触らない部分）
//
// 解析の結果のコマは、動画のはじめから数えたまま（k 番目＝ k ÷ 1秒の回数）にする。手直しやシュートの記録が、コマの番号で覚えているため。
// 範囲の前は、だれもいない空のコマで埋め、調べた最初のコマの番号を first に入れる（動画全体なら無い）。範囲の後ろのコマは作らない。

import { fmtDuration } from './saveFile.js';

const LEAST = 5; // 秒。これより短い範囲は選べない
const USUAL = 60; // 秒。「一部だけ」を選んだときの、はじめの長さ

// 終わりの時刻。残りが1秒もなければ、動画の最後までにする
const endAt = (t, duration) => (duration - t < 1 ? duration : t);

// いま開いている時刻からの1分間（動画の終わりにいるときは、最後の1分）
export function firstRange(now, duration) {
  const from = duration - now < LEAST ? Math.max(0, Math.floor(duration - USUAL)) : Math.floor(now);
  return { from, to: endAt(from + USUAL, duration) };
}

// 範囲の片方（end：'from' か 'to'）を value 秒へ動かす。短くなりすぎるときは、もう片方もずらす
export function moveRange(range, end, value, duration) {
  const least = Math.min(LEAST, duration), at = Math.max(0, Math.min(duration, value));
  if (end === 'from') {
    const from = Math.min(at, Math.max(0, Math.floor(duration - least)));
    return { from, to: endAt(Math.max(range.to, from + least), duration) };
  }
  const to = endAt(Math.max(at, least), duration);
  return { from: Math.max(0, Math.min(range.from, to - least)), to };
}

// 調べるコマの、最初と最後の番号（range が null なら、動画全体）
export function framesIn(range, duration, fps) {
  const end = Math.floor(duration * fps);
  return range ? { first: Math.round(range.from * fps), last: Math.min(end, Math.round(range.to * fps)) } : { first: 0, last: end };
}

// 範囲の前を埋める、空のコマ
export const emptyFrames = (n, fps) => Array.from({ length: n }, (_, k) => ({ t: k / fps, dets: [] }));

// 調べたコマの数（「コマの何割」で決める計算は、これを使う）
export const lookedCount = ({ frames, first = 0 }) => frames.length - first;

// 調べた範囲 { from, to }（秒）。動画全体なら null
export function partOf({ frames, first = 0, fps, duration }) {
  const last = frames.length - 1;
  if (!first && !(last < Math.floor(duration * fps))) return null;
  return { from: first / fps, to: last / fps };
}

export const rangeText = ({ from, to }) => `${fmtDuration(from)}〜${fmtDuration(to)}`;

// t 秒は、調べた所か
export function wasLooked({ frames, first = 0, fps }, t) {
  return t * fps > first - 0.5 && t * fps < frames.length;
}
