// シュートの記録とスタッツ：自動で見つけたもの（shotFinder.js）と直した記録を合わせ、本数を数える（画面には触らない部分）
import { RIM } from './rimWatch.js';

export const distToRim = (p) => Math.hypot(p.x - RIM.x, p.y - RIM.y);
// dメートルのシュートが飛ぶ時間（秒）の範囲
export const shortest = (d) => 0.25 + 0.11 * d, longest = (d) => 0.8 + 0.1 * d;

// ================= 直した記録と合わせる =================
// 直した記録：{ id, t, by, made, sure, hit?, zone?, foul?, reb?, ast?, off? }。直した時に見えていた中身を、丸ごと残す
//   hit：自動で見つけたものを直したとき（手で足したものには無い）　zone：内外を手で選んだとき　off：シュートではない
//   foul：打つときにファウルされたか、手で選んだとき
//   reb・ast：リバウンドを取った人・パスした人を手で選んだとき（その人の枠。リバウンドは、チームの 'a'・'b' もある。null は「なし」）
const SAME_SHOT = 0.7; // 秒。これより近い自動の結果は、直した記録と同じシュート

// → 時刻順の一覧 [{ id, t, hit, by, chain, team, label, x, y, zone: 'in' / 'out' / 'ft', made, sure, hand: 直した・足したものか, fouled, taker, foul?, reb?, ast? }]
//   fouled：打つときにファウルされて、外れたか（シュートの本数に数えず、リバウンドも付かない）　taker：手で選んだ、リバウンドを取ったチーム（なければ null）
// 打った人が選手でなくなっていたら（無効・不明・見間違い）、team と label は null
export function mergeShots(auto, saved, tracking) {
  // 自動の結果と記録を、時刻の近いものどうしから1対1で組にする。組になった自動の結果は、記録に置きかわる
  const pairs = auto.flatMap((s) => saved.map((r) => ({ s, r, gap: Math.abs(r.hit === undefined ? r.t - s.t : r.hit - s.hit) })));
  const replaced = new Set(), used = new Set();
  for (const { s, r, gap } of pairs.sort((p, q) => p.gap - q.gap)) {
    if (gap > SAME_SHOT || replaced.has(s) || used.has(r)) continue;
    replaced.add(s);
    used.add(r);
  }
  const list = [
    ...auto.filter((s) => !replaced.has(s)).map((s) => ({ ...s, hand: false })),
    ...saved.filter((r) => !r.off).map((r) => ({ ...r, hand: true })),
  ].map((s) => withPlayer(s, tracking)).sort((p, q) => p.t - q.t);
  return list.map((s, i) => {
    const fouled = s.made === false && s.zone !== 'ft' && (s.foul ?? freeThrowsAfter(list, i).length > 0);
    return { ...s, fouled, taker: fouled ? null : s.taker };
  });
}

// 一覧の i 番目のすぐあとに続く、同じ人のフリースロー
const FT_NEXT = 30; // 秒。これより間があけば、別のファウルのもの
export function freeThrowsAfter(shots, i) {
  const { team, label } = shots[i], found = [];
  if (label === null) return found;
  for (let k = i + 1; shots[k]?.zone === 'ft' && shots[k].team === team && shots[k].label === label && shots[k].t - shots[k - 1].t <= FT_NEXT; k++) found.push(shots[k]);
  return found;
}

// 番号の付いた、どちらかのチームの選手か（無効・不明・見間違いとして消した人は違う）
export const isPlayer = (chain, tracking) => !!chain && (chain.team === 'a' || chain.team === 'b') && chain.label != null && tracking.visible(chain);

// 同じ選手をまとめるときの名前（"a7" など）。見失って見つけ直すと、同じ選手でも追跡のつながりは別になる。番号のない人は、つながりごとに別の人とみる
export const playerOf = (chain) => (chain.label == null ? chain : chain.team + chain.label);

// t 秒に人を選んでもらうときの、番号の一覧。相手と重なって、その時刻に見つかっていない人も入れる
// → チームと番号の順の [{ team, label, chain, key: いちばん近い時刻の枠 }]
const AWAY = 10; // 秒。これより長く見えていない人は入れない
export function choicesAt(tracking, t) {
  const found = new Map();
  for (const chain of tracking.chains) {
    if (!isPlayer(chain, tracking)) continue;
    const p = nearest(chain, t), far = Math.abs(p.t - t), name = chain.team + chain.label;
    if (far <= AWAY && !(found.get(name)?.far <= far)) found.set(name, { team: chain.team, label: chain.label, chain, key: p.key, far });
  }
  return [...found.values()].sort((p, q) => p.team.localeCompare(q.team) || p.label - q.label).map(({ far, ...one }) => one);
}
// その時刻にいちばん近い、その人の枠
export const nearest = (chain, t) => chain.pts.reduce((p, q) => (Math.abs(q.t - t) < Math.abs(p.t - t) ? q : p));

// chain の i 番目の枠の人が、t 秒にいた所。その時刻に見つかっていなければ、前後に見えた所の間とみる
const HIDDEN = 0.4; // 秒。枠の時刻がこれより離れていれば、見つかっていない
export function placeOf({ pts, sx, sy }, i, t) {
  const k = pts[i].t < t ? i : i - 1, a = pts[k], b = pts[k + 1];
  if (Math.abs(pts[i].t - t) <= HIDDEN || !a || !b) return { x: sx[i], y: sy[i] };
  const r = (t - a.t) / (b.t - a.t);
  return { x: sx[k] + (sx[k + 1] - sx[k]) * r, y: sy[k] + (sy[k + 1] - sy[k]) * r };
}

// 打った人が、最後にボールを持っていたコマ（何枚目か）。打った時刻に見つかっていなければ、放す直前のコマ
export function releasedAt({ chain, by, t }, fps) {
  const seen = chain.pts.find((p) => p.key === by).t;
  return Math.abs(seen - t) <= HIDDEN ? Number(by.split(':')[0]) : Math.floor(t * fps + 1e-6);
}

function withPlayer({ id, t, hit, by, zone, made, sure, hand, foul, reb, ast }, tracking) {
  const chain = tracking.keyToChain.get(by) ?? null;
  const i = chain ? chain.pts.findIndex((p) => p.key === by) : -1;
  const known = isPlayer(chain, tracking), taker = tracking.keyToChain.get(reb);
  const { x, y } = chain ? placeOf(chain, i, t) : { x: null, y: null };
  const d = chain ? distToRim({ x, y }) : 0;
  return {
    id, t, by, chain, x, y, made, hand,
    hit: Math.max(t, hit ?? t + (shortest(d) + longest(d)) / 2), // 手で足したものは、距離からの目安
    team: known ? chain.team : null, label: known ? chain.label : null,
    zone: zone ?? (chain ? zoneAt(chain, i, { x, y }) : null),
    sure: known && sure,
    taker: made !== false ? null : reb === 'a' || reb === 'b' ? reb : isPlayer(taker, tracking) ? taker.team : null,
    ...(foul !== undefined && { foul }), ...(reb !== undefined && { reb }), ...(ast !== undefined && { ast }),
  };
}

// 「？」の付くシュートか（入ったか分からない、または打った人が怪しい）
export const isUnsure = (shot) => shot.made == null || !shot.sure;
// 残りの「？」：リバウンド・アシスト・スティールか、ボールを失った場面があやしいか
export const isRestUnsure = (play) => (!!play.credit && !play.credit.sure) || (!!play.lost && !play.sure);

// 一覧の1本 shot を change のとおりに直した、新しい記録の並び
export function changeShot(saved, shot, change) {
  const old = saved.find((r) => r.id === shot.id);
  const { id, t, hit, by, made, sure } = shot;
  const next = { ...(old ?? { id, t, hit, by, made, sure }), ...change };
  const rest = saved.filter((r) => r !== old);
  return next.off && next.hit === undefined ? rest : [...rest, next]; // 手で足したものは、記録ごと消す
}

// 見つからなかったシュートを足す。t：打った時刻、by：打った人の枠
export function addShot(saved, { t, by }) {
  const id = `m${1 + Math.max(0, ...saved.map((r) => (r.id[0] === 'm' ? Number(r.id.slice(1)) : 0)))}`;
  return { id, saved: [...saved, { id, t, by, made: null, sure: true }] };
}

// ================= 打った場所と、本数 =================
const THREE_R = 6.75, THREE_SIDE = 6.6; // 3P線：リングからの距離と、コーナーの直線までの横の距離（m）
const FT_LINE = { x: RIM.x, y: 5.95 }, FT_NEAR = 0.7; // フリースローを打つ所と、そこからの距離（m）
const STILL_SEC = 2, STILL_M = 0.35; // フリースローの前は、この時間（秒）、この距離（m）より動いていない

// 選手 chain の i 番目の枠の場所（at：その時刻に見つかっていないときの、推し量った場所）→ 'in'（3P線の内）/ 'out'（外）/ 'ft'（フリースロー）
export function zoneAt({ pts, sx, sy }, i, { x, y } = { x: sx[i], y: sy[i] }) {
  if (Math.hypot(x - FT_LINE.x, y - FT_LINE.y) <= FT_NEAR) {
    const before = pts.map((p, k) => k).filter((k) => k <= i && pts[i].t - pts[k].t <= STILL_SEC + 0.01);
    const seen = pts[i].t - pts[before[0]].t;
    if (seen >= STILL_SEC * 0.75 && before.every((k) => Math.hypot(sx[k] - x, sy[k] - y) <= STILL_M)) return 'ft';
  }
  return distToRim({ x, y }) > THREE_R || Math.abs(x - RIM.x) > THREE_SIDE ? 'out' : 'in';
}

// 点の数え方：3P線の内・外・フリースローの、1本の点
export const POINTS = { normal: { in: 2, out: 3, ft: 1 }, three: { in: 1, out: 2, ft: 1 } }; // three：3対3

const emptyRow = (team, label) => ({ team, label, points: 0, made: 0, tries: 0, in: [0, 0], out: [0, 0], ft: [0, 0], reb: [0, 0], ast: 0, stl: 0, to: 0 });

// 選手ごと（チームと番号でまとめる）とチームごとの数字。選手に付かないもの（チームのリバウンド、だれが失ったか分からないボール）は、label が null の行にまとめる
//   made・tries：入った本数・打った本数（フリースローは混ぜない。ファウルされて外れたものは数えない）　in・out・ft：3P線の内・外・フリースローの [入った, 打った]
//   reb：リバウンド [全部, 打ったのと同じチームが取った数]　ast：アシスト（どちらも credits.js の credit から）
//   to：ボールを失った数（ターンオーバー）　stl：それを取った数（スティール）
// plays：シュートと、ボールを失った場面（losses.js。lost が付いている）
// 入ったか分からないものは数えない。「？」の人も、いちばんありそうな人に数える。打った人が分からないシュートは、どこにも数えない
// → { rows: [行], totals: { a: 行, b: 行 }（label はない）, hasFt: フリースローがあるか }
export function shotStats(plays, rule = POINTS.normal) {
  const rows = new Map(), totals = { a: emptyRow('a'), b: emptyRow('b') };
  const count = ({ team, label }, add) => {
    if (!team) return;
    add(totals[team]);
    const key = team + label;
    if (!rows.has(key)) rows.set(key, emptyRow(team, label));
    add(rows.get(key));
  };
  for (const s of plays) {
    const { team, zone, made, credit } = s;
    if (s.lost) {
      count(s, (row) => { row.to++; });
      count(credit, (row) => { row.stl++; });
      continue;
    }
    if (made == null) continue;
    if (!s.fouled) count(s, (row) => {
      row.points += made ? rule[zone] : 0;
      row[zone][0] += made;
      row[zone][1]++;
      if (zone === 'ft') return;
      row.made += made;
      row.tries++;
    });
    if (credit) count(credit, (row) => {
      if (credit.kind === 'ast') { row.ast++; return; }
      row.reb[0]++;
      row.reb[1] += credit.team === team;
    });
  }
  const list = [...rows.values()].sort((p, q) => p.team.localeCompare(q.team) || (p.label ?? Infinity) - (q.label ?? Infinity));
  return { rows: list, totals, hasFt: list.some((r) => r.ft[1] > 0) };
}

// 表の数字から、そこに数えた場面へ戻るために：play は、who の行（label がなければ、そのチームの合計）の column の数に入っているか
// column：'points' 入ったもの・'shots' と 'rate' フリースロー以外・'in'・'out'・'ft'・'reb'・'ast'・'stl'・'to'。なければ、打ったものと失ったもの全部（入ったか分からないものも）
const COUNTED = {
  points: (s) => s.made, shots: (s) => s.zone !== 'ft', rate: (s) => s.zone !== 'ft',
  in: (s) => s.zone === 'in', out: (s) => s.zone === 'out', ft: (s) => s.zone === 'ft',
};
export function countedIn(play, who, column) {
  const credited = ['reb', 'ast', 'stl'].includes(column), one = credited ? play.credit : play;
  if (!one || one.team !== who.team || (who.label !== undefined && one.label !== who.label)) return false;
  if (credited) return one.kind === column;
  if (!column) return true;
  if (play.lost || column === 'to') return !!play.lost && column === 'to';
  return play.made != null && !play.fouled && COUNTED[column](play);
}
