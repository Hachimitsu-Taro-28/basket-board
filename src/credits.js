// リバウンドとアシスト：FIBAとJBAのスタッツの決まりに沿って、シュートごとに決める（画面には触らない部分）
//   外れたシュート → リバウンド：そのあと、最初にボールを自分のものにした人。だれも取らないうちに外へ出た・笛が鳴ったら、ボールをもらったチーム
//     だれも取らないうちに終わったら（ピリオドの終わりなど） → なし
//   入ったシュート → アシスト：得点につながった、最後のパスをした人
//     ペイントの中で受けて中から決めた・外で受けてドリブルなしで決めた → いつもアシスト（持っていた長さは関係ない）
//     外で受けて、ドリブルしてから決めた → 守る人をかわしていなければ、アシスト。バックコートから運んだなら、なし
//     自分で取ったボールから決めた → なし
//   打つときにファウルされて外れたシュート → リバウンドは付かない。フリースローが1本でも入れば、その前のパスがアシスト
import { RIM } from './rimWatch.js';
import { distToRim, freeThrowsAfter, isPlayer, releasedAt } from './shots.js';

const REB_WITHIN = 5; // 秒。リングに届いてからこれ以内に持った人が、取った人。だれもいなければ、プレーが止まったとみる
const REB_SOON = 2; // 秒。初めて見えたのがこれより後なら、その前にほかの人が取ったかもしれない
const AST_SEEN = 3; // 秒。パスした人が最後に見えてから、受けるまで。これより長いと、その間にほかの人も持ったかもしれない
const ALONE = 2; // 秒。攻撃が始まってからこれ以内に持っていたら、自分で取ったボール
const PAINT = { half: 2.45, y: 5.8, edge: 0.2 }; // ペイント（制限区域）：真ん中からの横幅の半分・奥行き・位置のずれの分（m）
const DRIBBLE = 1.5; // m。受けてからこれより動いて打ったら、ドリブルした
const DRIVE = 5; // m。これより長く運んで守る人をかわしていれば、確か
const BACK = 14.5; // m。センターライン（14m）より、位置のずれの分だけ向こう。ここより遠くで受けたら、バックコート
const FRONT = { near: 0.5, far: 3.5, slant: 0.7 }; // m。守る人が前にいる：リングのほうへ near〜far の間で、横のずれが slant 倍まで
const BESIDE = 0.8; // m。前にいた人が、これより近くて、ななめより横にいたら、並ばれている
const SAME_FRAME = 0.05, EPS = 1e-6;

const UNKNOWN = {};
const NONE = { none: true, sure: true };
const samePlayer = (a, b) => a.team === b.team && a.label === b.label;

// shots：シュートの一覧（shots.js の mergeShots）。手で選んだ答えは reb・ast（選んだ人の枠。リバウンドは、チームの 'a'・'b' もある。null は「なし」）
// possession：ボールを持っていた人の順番 runs と、手の近くにボールが見えた人 touching（possession.js。ボールを調べていない解析では null）　attacks：攻撃の一覧（attacks.js。なければ空）
// 一覧の1本ごとに credit を書きこむ（attacks の shots も、同じ物を指している）。付かないシュートは null、付くなら
//   { kind: 'reb' / 'ast', chain, team, label（分からないときと「なし」は null。チームのリバウンドは team だけ）, t: 取った・パスした時刻, none: 「なし」か, sure: 確かか, hand: 手で選んだか, why }
//   why（自動で決めたわけ）：'paint' 中で受けて中から・'still' ドリブルなし・'free' かわしていない・'beat' かわした・'back' バックコートから運んだ・'own' 自分で取ったボール
//     'nobody' 取った人が見つからない・'end' 見つからないまま、動画が終わった
export function addCredits(shots, possession, attacks, tracking, { frames, fps }) {
  const { runs = [], touching = () => [] } = possession ?? {}, game = { shots, runs, touching, attacks, tracking, fps, end: frames.length / fps };
  shots.forEach((s, i) => { s.credit = creditOf(s, i, game); });
}

function creditOf(s, i, game) {
  const throws = freeThrowsAfter(game.shots, i);
  if (s.made == null || (s.made && !s.team)) return null;
  if (s.zone === 'ft' && (s.made || throws.length)) return null;
  if (s.fouled && !throws.some((q) => q.made)) return null;
  const kind = s.made || s.fouled ? 'ast' : 'reb', hand = chosen(s, kind, game.tracking);
  const { chain = null, team = null, t = null, none = false, sure = false, why = null } = hand ?? (kind === 'ast' ? assist : rebound)(s, i, game);
  return { kind, chain, team: chain?.team ?? team, label: chain?.label ?? null, t, none, sure, hand: !!hand, why };
}

// 手で選んだ答え。選んでいなければ null
function chosen(s, kind, tracking) {
  const key = s[kind];
  if (key === undefined) return null;
  if (key === null) return NONE;
  if (key === 'a' || key === 'b') return { team: key, sure: true };
  const chain = tracking.keyToChain.get(key);
  if (!isPlayer(chain, tracking)) return UNKNOWN; // 選んだ人が、あとで「無効」などになった
  if (kind === 'ast' && (chain.team !== s.team || samePlayer(chain, s))) return null; // 打った人を変えたので、もう合わない
  const { t } = chain.pts.find((p) => p.key === key);
  return { chain, t: kind === 'ast' ? Math.min(t, s.t) : t, sure: true }; // パスのとき見つかっていなかった人は、枠が、打ったあとのことがある
}

// このシュートを打つまで、打った人が持っていた所（何番目か。なければ -1）
function ownRun(s, runs, fps) {
  if (!s.chain) return -1;
  const seen = releasedAt(s, fps) / fps;
  return runs.findIndex((r) => r.shot && r.chain === s.chain && Math.abs(r.last - seen) < SAME_FRAME);
}

// from 秒より後、to 秒より前に、いちばん手の近くにボールが見えた team の人（but はのぞく）。いなければ undefined
function touched(team, but, from, to, { touching, fps }) {
  const found = new Map();
  for (let i = Math.floor(from * fps + 0.01) + 1; i < Math.round(to * fps); i++) {
    for (const [chain, v] of touching(i)) {
      if (chain.team !== team || (but && samePlayer(chain, but))) continue;
      if (!found.has(chain)) found.set(chain, { chain, v: 0, first: i / fps });
      const f = found.get(chain);
      f.v += v;
      f.last = i / fps;
    }
  }
  return [...found.values()].sort((p, q) => q.v - p.v)[0];
}

// ================= リバウンド =================
function rebound(s, i, game) {
  const { shots, runs, attacks, fps, end } = game, own = ownRun(s, runs, fps), next = shots[i + 1];
  const after = runs.filter((r, k) => k !== own && r.t0 > s.hit - EPS && r.t0 <= s.hit + REB_WITHIN + EPS && !(next && r.t0 > next.hit - EPS));
  // 次に攻めたチームが、取ったチーム。攻めていないチームの人が見えても、触っただけか見間違い
  const landed = (Math.round(s.hit * fps) + 1) / fps;
  const team = attacks.find((p) => landed > p.t0 - EPS && landed < p.t1 - EPS)?.team ?? after[0]?.chain.team;
  const nobody = end <= s.hit + REB_WITHIN + EPS ? { none: true, why: 'end' } : team ? { team, why: 'nobody' } : UNKNOWN;
  if (!after.length) return nobody;
  const r = after.find((q) => q.chain.team === team);
  // 相手しか見えないときや、打つ姿で初めて見えたときは、その前に味方が取っていたかもしれない
  const near = (!r || r.shot) && touched(team, r?.chain, s.hit, r?.t0 ?? s.hit + REB_SOON, game);
  if (near) return { chain: near.chain, t: near.first };
  if (!r) return nobody;
  return { chain: r.chain, t: r.t0, sure: r === after[0] && r.firm && r.t0 <= s.hit + REB_SOON + EPS };
}

// ================= アシスト =================
function assist(s, i, game) {
  const { shots, runs, attacks, fps } = game, k = ownRun(s, runs, fps);
  if (k < 0) return UNKNOWN;
  // この攻撃が始まった時刻。途中で外れたシュートがあれば、そのあとから
  const begun = attacks.find((p) => p.shots.some((q) => q.id === s.id))?.t0 ?? 0, landed = shots[i - 1]?.hit ?? 0, start = Math.max(begun, landed);
  let own = runs[k], from = null;
  for (const r of runs.slice(0, k).reverse()) {
    if (r.last < start - 1 / fps - EPS) break;
    if (r.shot || r.chain.team !== s.team) continue; // 攻撃の途中で見えた相手は、触っただけか見間違い
    // 打った人が前にも見えていたら、ずっと持っていたか、その間に味方とパスをしたか
    from = samePlayer(r.chain, s) ? touched(s.team, s, r.last, own.t0, game) : r;
    if (from) break;
    own = r;
  }
  if (!from || own.t0 - from.last > AST_SEEN + EPS) from = touched(s.team, s, from?.last ?? start, own.t0, game) ?? from;

  const { moved, long, paint, beaten, back } = carry(s, own.t0, game), dribbled = !paint && moved > DRIBBLE;
  if (dribbled && beaten) return { none: true, sure: s.sure && long > DRIVE, why: 'beat' };
  if (dribbled && back) return { none: true, why: 'back' };
  if (!from) {
    const wait = own.t0 - start, rebounded = shots[i - 1]?.team === s.team && landed > begun;
    if (wait > (rebounded ? REB_WITHIN : ALONE) + EPS) return UNKNOWN;
    return { none: true, sure: s.sure && start - landed < 1.5 / fps + EPS && wait <= ALONE + EPS, why: 'own' }; // シュートのあとでなければ、いつ取ったかは、はっきりしない
  }
  const seen = runs.includes(from) && own.t0 - from.last <= AST_SEEN + EPS;
  return { chain: from.chain, t: from.last, sure: s.sure && seen && !dribbled, why: paint ? 'paint' : dribbled ? 'free' : 'still' };
}

// 打った人の、t0 秒に受けてから打つまで
// → { moved: いちばん離れていた所から、打った所まで, long: 動いた道のり, paint: ずっとペイントの中か, back: 受けたのがバックコートか, beaten: 前にいた守る人をかわしたか }
function carry(s, t0, { tracking, fps }) {
  const path = [];
  for (let i = Math.round(Math.min(t0, s.t) * fps); i <= Math.round(s.t * fps); i++) {
    const p = placeAt(s.chain, i / fps, fps);
    if (p) path.push({ ...p, t: i / fps });
  }
  const end = path[path.length - 1], apart = (p, q) => Math.hypot(p.x - q.x, p.y - q.y);
  return {
    moved: Math.max(0, ...path.map((p) => apart(p, end))),
    long: path.reduce((sum, p, i) => sum + (i ? apart(p, path[i - 1]) : 0), 0),
    paint: path.length > 0 && path.every(({ x, y }) => Math.abs(x - RIM.x) <= PAINT.half + PAINT.edge && y <= PAINT.y + PAINT.edge),
    back: path[0]?.y > BACK,
    beaten: tracking.chains.some((d) => d.team !== s.team && isPlayer(d, tracking) && passes(path, d, fps)),
  };
}
// path を動いた人が、前にいた守る人 d をかわしたか（並んだか、d よりリングの近くへ出た）
function passes(path, d, fps) {
  let front = false;
  for (const p of path) {
    const q = placeAt(d, p.t, fps);
    if (!q) continue;
    const far = distToRim(p) || EPS, ux = (RIM.x - p.x) / far, uy = (RIM.y - p.y) / far;
    const ahead = (q.x - p.x) * ux + (q.y - p.y) * uy, side = Math.abs((q.x - p.x) * uy - (q.y - p.y) * ux), nearer = far - distToRim(q); // nearer：d のほうが、どれだけリングに近いか
    if (front && (nearer < 0.15 || (ahead < side && ahead < BESIDE))) return true;
    front ||= ahead >= FRONT.near && ahead <= FRONT.far && side <= FRONT.slant * ahead && nearer > 0.4;
  }
  return false;
}
// t 秒にその人がいた所（前後1枚まで。見えていなければ null）
function placeAt({ pts, sx, sy }, t, fps) {
  let i = pts.findIndex((p) => p.t > t - EPS);
  if (i < 0) i = pts.length - 1;
  if (i > 0 && t - pts[i - 1].t < pts[i].t - t) i--;
  return Math.abs(pts[i].t - t) < 1.5 / fps ? { x: sx[i], y: sy[i] } : null;
}
