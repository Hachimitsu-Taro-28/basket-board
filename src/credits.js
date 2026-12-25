// リバウンドとアシスト：ボールを持っていた人の順番（possession.js）から、シュートごとに決める（画面には触らない部分）
//   外れたシュート → リバウンド：リングに届いたあと、最初に持った人
//   入ったシュート → アシスト：打った人が受けてすぐ打っていれば、パスした味方
import { isPlayer } from './shots.js';

const REB_WITHIN = 5; // 秒。リングに届いてからこれ以内に持った人を、取った人とみる
const REB_SOON = 2; // 秒。初めて見えたのがこれより後なら、その前にほかの人が取ったかもしれない
const FT_NEXT = 30; // 秒。同じ人のフリースローがこれ以内に続くなら、まだ途中
const AST_HOLD = 2; // 秒。受けてからこれより長く持っていたら、アシストではない
const AST_SEEN = 3; // 秒。パスした人が最後に見えてから打つまで。これより長いと、いつ受けたのか分からない（ボールが飛ぶ時間と、コマのあいだを足してある）
const AST_LOOK = 7; // 秒。これより前に持っていた人は見ない
const SAME_FRAME = 0.05, EPS = 1e-6;

const UNKNOWN = { sure: false };
const NONE = { none: true, sure: true };
const samePlayer = (a, b) => a.team === b.team && a.label === b.label;

// shots：シュートの一覧（shots.js の mergeShots）。手で選んだ答えは reb・ast（選んだ人の枠。null は「なし」）
// runs：ボールを持っていた人の順番（possession.js）
// → 同じ一覧の1本ごとに credit を足したもの。付かないシュートは null、付くなら
//   { kind: 'reb' / 'ast', chain, team, label（分からないときと「なし」は null）, t: 取った・パスした時刻, none: 「なし」か, sure: 確かか, hand: 手で選んだか }
export function withCredits(shots, runs, tracking) {
  return shots.map((s, i) => ({ ...s, credit: creditOf(s, shots[i - 1], shots[i + 1], runs, tracking) }));
}

function creditOf(s, before, next, runs, tracking) {
  if (s.made == null || (s.made && !s.team)) return null;
  if (s.zone === 'ft' && (s.made || (next?.zone === 'ft' && samePlayer(next, s) && next.t - s.t <= FT_NEXT))) return null;
  const kind = s.made ? 'ast' : 'reb', hand = chosen(s, kind, tracking);
  const { chain = null, t = null, none = false, sure } = hand ?? (s.made ? assist : rebound)(s, before, next, runs);
  return { kind, chain, team: chain?.team ?? null, label: chain?.label ?? null, t, none, sure, hand: !!hand };
}

// 手で選んだ答え。選んでいなければ null
function chosen(s, kind, tracking) {
  const key = s[kind];
  if (key === undefined) return null;
  if (key === null) return NONE;
  const chain = tracking.keyToChain.get(key);
  if (!isPlayer(chain, tracking)) return UNKNOWN; // 選んだ人が、あとで「無効」などになった
  if (kind === 'ast' && (chain.team !== s.team || samePlayer(chain, s))) return null; // 打った人を変えたので、もう合わない
  return { chain, t: chain.pts.find((p) => p.key === key).t, sure: true };
}

// このシュートを打つまで、打った人が持っていた所（何番目か。なければ -1）
function ownRun(s, runs) {
  const seen = s.chain?.pts.find((p) => p.key === s.by).t;
  return runs.findIndex((r) => r.shot && r.chain === s.chain && Math.abs(r.last - seen) < SAME_FRAME);
}

function rebound(s, before, next, runs) {
  const own = ownRun(s, runs);
  const r = runs.find((q, i) => i !== own && q.t0 > s.hit - EPS);
  if (!r || r.t0 > s.hit + REB_WITHIN + EPS || (next && r.t0 > next.hit - EPS)) return UNKNOWN;
  return { chain: r.chain, t: r.t0, sure: r.firm && r.t0 <= s.hit + REB_SOON + EPS };
}

function assist(s, before, next, runs) {
  const i = ownRun(s, runs), own = runs[i], from = runs[i - 1]; // from：その前に持っていた人
  if (!own) return UNKNOWN;
  const none = { none: true, sure: s.sure };
  if (s.t - own.t0 > AST_HOLD + EPS) return none;
  if (!from) return UNKNOWN;
  const gap = s.t - (from.shot ? before?.hit ?? from.t1 : from.last);
  if (from.shot || from.chain.team !== s.team) return gap <= AST_SEEN + EPS ? none : UNKNOWN; // 自分でリバウンドを取った・相手から奪った
  if (samePlayer(from.chain, s) || gap > AST_LOOK) return UNKNOWN;
  return { chain: from.chain, t: from.last, sure: s.sure && gap <= AST_SEEN + EPS };
}
