// ボールを失った場面（ターンオーバー）と、取った人（スティール）。直した記録も（画面には触らない部分）
//   失った人：相手が持つ直前に、いちばんボールに触れていた人　取った人：そのあと最初に触れていた、相手の人
// 人が重なって取り合う場面なので、当たるのは10回に7回ほど。手で確かめるまでは、いつも「？」にする
import { isPlayer } from './shots.js';

const LOOK = 3; // 秒。相手が持つ前の、この間に触れていた人から選ぶ
const FADE = 1; // 秒。離れた時刻ほど、軽く見る（この時間で約3分の1）
const TAKEN = 0.7; // 秒。相手が持ってから、この間までに触れていた人から選ぶ
const TAKE_WITHIN = 5; // 秒。これ以内にだれも持たなければ、取った人は「なし」（外へ出た・笛が鳴った）
const EPS = 1e-6;

// 直した記録：{ id, t: 失った時刻, team, by: 失った人の枠（分からなければ null）, sure, stl?, found?, off?, from? }
//   stl：取った人を手で選んだとき（その人の枠。null は「なし」）　found：自動で見つけたもの　off：from に始まった攻撃では、失っていない
const playerAt = (key, tracking) => { const c = tracking.keyToChain.get(key); return isPlayer(c, tracking) ? c : null; };

// 失った人のチームが、あとで変わったときのために、記録のチームを今の追跡に合わせる（attacks.js に渡す）
export const withTeams = (saved, tracking) => saved.map((r) => ({ ...r, team: playerAt(r.by, tracking)?.team ?? r.team }));

// attacks：攻撃の一覧（attacks.js）　possession：ボールを持っていた人（possession.js）
// → 時刻順の [{ lost: true, attack: この場面で終わった攻撃, id, t, hit: 相手が持った時刻, by, chain, team, label, x, y: 失った人のいた所, sure, hand,
//   credit: { kind: 'stl', chain, team, label, t, none, sure, hand } }]
//   人が分からないときは、chain・label・x・y が null（失った側の team は、いつもある）
export function findLosses(attacks, { runs, touching }, tracking, fps) {
  const names = new Set(attacks.map((p) => p.mark?.id));
  return attacks.flatMap((attack, i) => {
    const { team, t0, t1, end, held, taken, mark, shots } = attack;
    if (end !== 'lost') return [];
    const other = team === 'a' ? 'b' : 'a', since = Math.max(t0, shots[shots.length - 1]?.hit ?? 0);
    // 相手のボールになった時刻。遅くても、相手が打つか、また失ったと手で決めた時刻より前
    const next = attacks[i + 1], gone = Math.min(taken ?? t1 + 1, next?.shots[0]?.t ?? Infinity, frameAt(next?.mark?.t ?? Infinity));
    const loser = mark ? { chain: teammate(playerAt(mark.by, tracking), team), t: mark.t } : lastTouch(team, since, held, gone);
    const none = taken === null || taken - loser.t > TAKE_WITHIN;
    const taker = mark?.stl === undefined ? (none ? { none } : firstTouch(other, held, taken))
      : mark.stl === null ? { none: true, sure: true } : chosen(teammate(playerAt(mark.stl, tracking), other), mark.stl);
    const t = loser.chain || mark ? loser.t : taker.t ?? held; // 失った人が分からなければ、取った人が触れた時刻
    const by = mark ? mark.by : loser.key ?? null, at = loser.chain ? loser.chain.pts.findIndex((p) => p.key === by) : -1;
    return {
      lost: true, attack, id: mark?.id ?? newName(`t${Math.round(held * fps)}`), t, hit: Math.max(t, taker.t ?? t),
      by, ...who(loser.chain, team), x: loser.chain?.sx[at] ?? null, y: loser.chain?.sy[at] ?? null, sure: !!mark?.sure && !!loser.chain, hand: !!mark,
      credit: { kind: 'stl', ...who(taker.chain, null), t: taker.t ?? null, none: !!taker.none, sure: !!taker.sure, hand: mark?.stl !== undefined },
    };
  });

  function frameAt(t) { return Math.round(t * fps) / fps; }
  // ほかの場面と重ならない名前
  function newName(name) {
    if (names.has(name)) return newName(`${name}'`);
    names.add(name);
    return name;
  }
  // from 秒から to 秒までに、いちばん触れていた team の人と、触れていた時刻。near 秒に近いほど重く見る。いなければ undefined
  function mostTouching(team, from, to, near) {
    const found = new Map();
    for (let i = Math.max(0, Math.round(from * fps)); i <= Math.round(to * fps); i++) {
      for (const [chain, v] of touching(i)) {
        if (chain.team !== team) continue;
        if (!found.has(chain)) found.set(chain, { chain, sum: 0, times: [] });
        const f = found.get(chain);
        f.sum += v * Math.exp(-Math.abs(i / fps - near) / FADE);
        f.times.push(i / fps);
      }
    }
    return [...found.values()].sort((p, q) => q.sum - p.sum)[0];
  }
  function lastTouch(team, start, held, gone) {
    const near = mostTouching(team, Math.max(start, gone - LOOK), gone - 1 / fps, gone);
    const run = runs.findLast((r) => r.chain.team === team && r.last > start - EPS && r.last < gone);
    if (!near && !run) return { chain: null, t: held };
    const { chain } = near ?? run, t = near ? near.times[near.times.length - 1] : run.last;
    return { chain, t, key: boxAt(chain, t) };
  }
  function firstTouch(team, held, taken) {
    const near = mostTouching(team, held, taken + TAKEN, held);
    if (near) return { chain: near.chain, t: near.times[0] };
    return { chain: runs.find((r) => r.chain.team === team && r.t0 > taken - EPS)?.chain ?? null, t: taken };
  }
}

const boxAt = (chain, t) => chain.pts.reduce((p, q) => (Math.abs(q.t - t) < Math.abs(p.t - t) ? q : p)).key;
const teammate = (chain, team) => (chain?.team === team ? chain : null);
const chosen = (chain, key) => (chain ? { chain, t: chain.pts.find((p) => p.key === key).t, sure: true } : {});
const who = (chain, team) => ({ chain: chain ?? null, team: chain?.team ?? team, label: chain?.label ?? null });

// 一覧の1つ loss を change のとおりに直した、新しい記録の並び
export function changeLoss(saved, loss, change) {
  const old = saved.find((r) => r.id === loss.id);
  const { id, t, team, by, sure, attack } = loss;
  const next = { ...(old ?? { id, t, team, by, sure, found: true }), ...change };
  const rest = saved.filter((r) => r !== old);
  if (!next.off) return [...rest, next];
  return next.found ? [...rest, { ...next, from: attack.t0 }] : rest; // 手で足したものは、記録ごと消す
}

// 見つからなかったものを足す。t：失った時刻、by：失った人の枠
export function addLoss(saved, { t, team, by }) {
  const id = `u${1 + Math.max(0, ...saved.map((r) => (r.id[0] === 'u' ? Number(r.id.slice(1)) : 0)))}`;
  return { id, saved: [...saved, { id, t, team, by, sure: true }] };
}
