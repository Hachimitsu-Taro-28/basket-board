// シュートの記録とスタッツ：自動で見つけたもの（shotFinder.js）と直した記録を合わせ、本数を数える（画面には触らない部分）
import { RIM } from './rimWatch.js';

export const distToRim = (p) => Math.hypot(p.x - RIM.x, p.y - RIM.y);
// dメートルのシュートが飛ぶ時間（秒）の範囲
export const shortest = (d) => 0.25 + 0.11 * d, longest = (d) => 0.8 + 0.1 * d;

// ================= 直した記録と合わせる =================
// 直した記録：{ id, t, by, made, sure, hit?, zone?, reb?, ast?, off? }。直した時に見えていた中身を、丸ごと残す
//   hit：自動で見つけたものを直したとき（手で足したものには無い）　zone：内外を手で選んだとき　off：シュートではない
//   reb・ast：リバウンドを取った人・パスした人を手で選んだとき（その人の枠。null は「なし」）
const SAME_SHOT = 0.7; // 秒。これより近い自動の結果は、直した記録と同じシュート

// → 時刻順の一覧 [{ id, t, hit, by, chain, team, label, x, y, zone: 'in' / 'out' / 'ft', made, sure, hand: 直した・足したものか, reb?, ast? }]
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
  return [
    ...auto.filter((s) => !replaced.has(s)).map((s) => ({ ...s, hand: false })),
    ...saved.filter((r) => !r.off).map((r) => ({ ...r, hand: true })),
  ].map((s) => withPlayer(s, tracking)).sort((p, q) => p.t - q.t);
}

// 番号の付いた、どちらかのチームの選手か（無効・不明・見間違いとして消した人は違う）
export const isPlayer = (chain, tracking) => !!chain && (chain.team === 'a' || chain.team === 'b') && chain.label != null && tracking.visible(chain);

function withPlayer({ id, t, hit, by, zone, made, sure, hand, reb, ast }, tracking) {
  const chain = tracking.keyToChain.get(by) ?? null;
  const i = chain ? chain.pts.findIndex((p) => p.key === by) : -1;
  const known = isPlayer(chain, tracking);
  const x = chain ? chain.sx[i] : null, y = chain ? chain.sy[i] : null;
  const d = chain ? distToRim({ x, y }) : 0;
  return {
    id, t, by, chain, x, y, made, hand,
    hit: Math.max(t, hit ?? t + (shortest(d) + longest(d)) / 2), // 手で足したものは、距離からの目安
    team: known ? chain.team : null, label: known ? chain.label : null,
    zone: zone ?? (chain ? zoneAt(chain, i) : null),
    sure: known && sure,
    ...(reb !== undefined && { reb }), ...(ast !== undefined && { ast }),
  };
}

// 「？」の付くシュートか（入ったか分からない、または打った人が怪しい）
export const isUnsure = (shot) => shot.made == null || !shot.sure;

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

// 入ったシュートのあとは、ふつう相手のボールになる。入れたのと同じチームが次も持っていたら、打った人を怪しいとみる
// runs：ボールを持っていた人の順番（possession.js） → 怪しいものに「？」（sure: false）を付けた一覧
const NEXT_FROM = 1, NEXT_TO = 5, NEXT_HOLD = 1; // 秒。入ってからこの間に、この長さ以上続けて持っていた最初の人を見る
export function doubtScorers(shots, runs) {
  const nextTeam = ({ hit }) => runs.find((r) => r.t0 < hit + NEXT_TO && r.t1 - Math.max(r.t0, hit + NEXT_FROM) > NEXT_HOLD - 1e-6)?.chain.team;
  const known = shots.filter((s) => s.made && s.team && s.zone !== 'ft').map((s) => ({ s, next: nextTeam(s) })).filter((q) => q.next);
  const same = known.filter(({ s, next }) => next === s.team);
  if (same.length * 2 >= known.length) return shots; // 入れたチームが続けて攻める決まりの練習
  const doubtful = new Set(same.map(({ s }) => s).filter((s) => !s.hand));
  return shots.map((s) => (doubtful.has(s) ? { ...s, sure: false } : s));
}

// ================= 打った場所と、本数 =================
const THREE_R = 6.75, THREE_SIDE = 6.6; // 3P線：リングからの距離と、コーナーの直線までの横の距離（m）
const FT_LINE = { x: RIM.x, y: 5.95 }, FT_NEAR = 0.7; // フリースローを打つ所と、そこからの距離（m）
const STILL_SEC = 2, STILL_M = 0.35; // フリースローの前は、この時間（秒）、この距離（m）より動いていない

// 選手 chain の i 番目の枠の場所 → 'in'（3P線の内）/ 'out'（外）/ 'ft'（フリースロー）
export function zoneAt({ pts, sx, sy }, i) {
  const x = sx[i], y = sy[i];
  if (Math.hypot(x - FT_LINE.x, y - FT_LINE.y) <= FT_NEAR) {
    const before = pts.map((p, k) => k).filter((k) => k <= i && pts[i].t - pts[k].t <= STILL_SEC + 0.01);
    const seen = pts[i].t - pts[before[0]].t;
    if (seen >= STILL_SEC * 0.75 && before.every((k) => Math.hypot(sx[k] - x, sy[k] - y) <= STILL_M)) return 'ft';
  }
  return distToRim({ x, y }) > THREE_R || Math.abs(x - RIM.x) > THREE_SIDE ? 'out' : 'in';
}

// 点の数え方：3P線の内・外・フリースローの、1本の点
export const POINTS = { normal: { in: 2, out: 3, ft: 1 }, three: { in: 1, out: 2, ft: 1 } }; // three：3対3

const emptyRow = (team, label) => ({ team, label, points: 0, made: 0, tries: 0, in: [0, 0], out: [0, 0], ft: [0, 0], reb: [0, 0], ast: 0 });

// 選手ごと（チームと番号でまとめる）とチームごとの数字
//   made・tries：入った本数・打った本数（フリースローは混ぜない）　in・out・ft：3P線の内・外・フリースローの [入った, 打った]
//   reb：リバウンド [全部, 打ったのと同じチームが取った数]　ast：アシスト（どちらも credits.js の credit から）
// 入ったか分からないものは数えない。「？」の人も、いちばんありそうな人に数える
// → { rows: [行], totals: { a: 行, b: 行 }, hasFt: フリースローがあるか }
export function shotStats(shots, rule = POINTS.normal) {
  const rows = new Map(), totals = { a: emptyRow('a', null), b: emptyRow('b', null) };
  const count = ({ team, label }, add) => {
    if (!team) return;
    const key = team + label;
    if (!rows.has(key)) rows.set(key, emptyRow(team, label));
    add(rows.get(key));
    add(totals[team]);
  };
  for (const s of shots) {
    const { team, zone, made, credit } = s;
    if (made == null) continue;
    count(s, (row) => {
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
  const list = [...rows.values()].sort((p, q) => p.team.localeCompare(q.team) || p.label - q.label);
  return { rows: list, totals, hasFt: list.some((r) => r.ft[1] > 0) };
}

// 表の数字から、そこに数えたシュートへ戻るために：shot は、who の行（label が null なら、そのチームの合計）の column の数に入っているか
// column：'points' 入ったもの・'shots' と 'rate' フリースロー以外・'in'・'out'・'ft'・'reb'・'ast'。なければ、打ったもの全部（入ったか分からないものも）
const COUNTED = {
  points: (s) => s.made, shots: (s) => s.zone !== 'ft', rate: (s) => s.zone !== 'ft',
  in: (s) => s.zone === 'in', out: (s) => s.zone === 'out', ft: (s) => s.zone === 'ft',
};
export function countedIn(shot, who, column) {
  const credited = column === 'reb' || column === 'ast', one = credited ? shot.credit : shot;
  if (!one || one.team !== who.team || (who.label !== null && one.label !== who.label)) return false;
  if (credited) return one.kind === column;
  return !column || (shot.made != null && COUNTED[column](shot));
}
