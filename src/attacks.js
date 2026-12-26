// 試合を、攻撃1回ずつに分ける（画面には触らない部分）
//
// 攻撃1回は、ボールを持ってから相手に渡るまで。外れたシュートを味方が取れば、同じ攻撃の続き。
// コマごとに「どちらの攻めか」を考え、動画全体で、いちばん無理のない並びを選ぶ。
// 下の数は「無理の大きさ」。3対3の試合3本（攻撃99回）を目で確かめて、よく合うように決めた。
const TURN = 3.5; // シュートなしで、攻めが替わる
const HELD = 3, GLIMPSED = 1.5; // 攻めていないはずの人が、ボールを持っていた（1コマだけなら、見間違いかもしれない）
const FACING = 1; // 並び方が、相手の攻めに見える（1秒に3枚のときの、1枚あたり）
const AFTER_MADE = 2.2, AFTER_MISS = 1, AFTER_FT = 0.7, AFTER_UNKNOWN = 1.3; // シュートのあとも、同じチームが攻めている
const NEVER = 1e6; // 手で決めたことと合わない
const SHOOTER = 1e9; // 打った人のチームと合わない
const USUAL_FPS = 3;

const SETTLE = 1.7; // 秒。攻めが替わってから、並び方が替わるまで
const FT_WAIT = 10; // 秒。フリースローの前は、プレーが止まっている
const FT_NEXT = 30; // 秒。次のフリースローまでがこれ以内なら、反則をもらったので、まだ同じ攻撃
const LOOKS = 4; // 秒。ボールが見えなくても、並び方がこれだけ続けば、攻めていたとみる
const EPS = 1e-6;

const TEAMS = ['a', 'b'];

// runs：ボールを持っていた人の順番（possession.js）　shots：シュートの一覧（shots.js。リバウンドの credit は、手で選んだものだけを使う）　sideAt(t)：並び方がどちらの攻めに見えるか（attack.js）
// marks：手で決めたこと [{ t, team, off, from }]（t に team がボールを失った。off なら、from に始まった攻撃では失っていない）
// → 時刻順の [{ team, t0, t1, shots: その間のシュート, end }]
//   end：'in' 入った・'out' 外れて相手へ・'lost' シュートで終わらずに相手へ・'stop' 動画がそこで終わった
//   'lost' には、held（最後に持っていた時刻）・taken（相手が持った時刻。なければ null）・mark（手で決めたもの。なければ undefined）も付く
export function splitAttacks({ frames, fps }, runs, shots, sideAt, marks = []) {
  const n = frames.length;
  if (!n) return [];
  const at = (t) => Math.max(0, Math.min(n - 1, Math.round(t * fps)));
  const side = frames.map((f) => sideAt(f.t));

  // 反則をもらって、同じチームのフリースローが続くシュート。まだ攻撃は終わっていない
  const nextOf = (s) => shots.find((q) => q.t > s.hit);
  const fouled = (s) => { const q = nextOf(s); return !!q && q.zone === 'ft' && q.team === s.team && q.t - s.hit <= FT_NEXT; };
  const gives = (s) => s.made && !fouled(s); // 入ったので、次は必ず相手のボール
  const taker = (s) => (s.credit?.kind === 'reb' && s.credit.hand ? s.credit.team : null); // 手で選んだ、リバウンドを取ったチーム
  // 手で決めたことのうち、使えるもの。シュートが飛んでいる間には、ボールを失えない
  const told = marks.filter(({ t, team, off }) => off || !shots.some((s) => at(t) + (s.team === team) >= at(s.t) && at(t) <= at(s.hit)));

  // ---------- 1. コマごとに、どちらの攻めか ----------
  const waiting = new Uint8Array(n); // フリースローを待っている間
  shots.forEach((s, i) => {
    if (s.zone !== 'ft') return;
    for (let f = at(Math.max(shots[i - 1]?.hit ?? 0, s.t - FT_WAIT)); f < at(s.t); f++) waiting[f] = 1;
  });
  const wrong = [new Float64Array(n), new Float64Array(n)]; // そのコマが a・b の攻めだとするときの、無理の大きさ
  const against = (team, f, size) => { if (TEAMS.includes(team)) wrong[1 - TEAMS.indexOf(team)][f] += size; };
  for (const r of runs) {
    const from = at(r.t0), to = Math.max(from, at(r.t1) - 1);
    for (let f = from; f <= to; f++) if (!waiting[f]) against(r.chain.team, f, (r.firm ? HELD : GLIMPSED) / (to - from + 1));
  }
  const landed = new Map(); // シュートが届いた、次のコマ。ここでは、いつ攻めが替わってもよい
  for (const s of shots) {
    against(s.team, at(s.t), SHOOTER);
    if (!fouled(s)) landed.set(at(s.hit) + 1, s);
    if (at(s.hit) + 1 < n) against(taker(s), at(s.hit) + 1, NEVER);
  }
  const kept = [new Uint8Array(n), new Uint8Array(n)]; // 手で「失っていない」とした間
  for (const { t, team, off, from } of told) {
    const f = at(t);
    if (off) kept[TEAMS.indexOf(team)].fill(1, at(from), at(shots.find((s) => s.hit > t)?.hit ?? Infinity) + 1); // 次のシュートまで
    else {
      against(team, f, NEVER);
      if (f + 1 < n) against(team === 'a' ? 'b' : 'a', f + 1, NEVER);
    }
  }
  const attacking = cheapest({ n, wrong, landed, kept, facing: (k, f) => (waiting[f] ? 0 : FACING * (USUAL_FPS / fps) * Math.max(0, k ? side[f] : -side[f])), settle: Math.max(1, Math.round(SETTLE * fps)) });

  // ---------- 2. 1回ずつに切る ----------
  const pieces = [];
  attacking.forEach((k, f) => {
    if (!f || k !== attacking[f - 1] || (landed.has(f) && gives(landed.get(f)))) pieces.push({ team: TEAMS[k], t0: f / fps, shots: [], runs: [], looks: 0 });
    const p = pieces[pieces.length - 1];
    p.t1 = (f + 1) / fps;
    if (!waiting[f] && f / fps - p.t0 > SETTLE - EPS) p.looks += (k ? -side[f] : side[f]) / fps;
  });
  const away = (p, t) => Math.max(p.t0 - t, t - p.t1, 0);
  const pieceOf = (t, team, reach) => pieces.filter((p) => (!team || p.team === team) && away(p, t) <= reach).sort((p, q) => away(p, t) - away(q, t))[0];
  for (const s of shots) pieceOf(s.t, s.team, 1)?.shots.push(s);
  for (const r of runs) {
    const t = (r.t0 + r.t1) / 2;
    if (!waiting[at(t)]) pieceOf(t, r.chain.team, 0)?.runs.push(r);
  }
  const frameAt = (t) => at(t) / fps; // その時刻のコマ
  const markOf = (p) => told.find((m) => !m.off && m.team === p.team && frameAt(m.t) > p.t0 - EPS && frameAt(m.t) < p.t1 - EPS);
  const tookIn = (p, s) => taker(s) === p.team && s.hit > p.t0 - 1.5 / fps && s.hit < p.t1; // 手で選んだ人がボールを取って、この攻撃が始まったか

  // ボールを持っていた様子のない所は、攻撃に数えない。そこを除いて同じチームが続くなら、1回にまとめる
  const list = [];
  for (const p of pieces) {
    const last = list[list.length - 1], again = last?.team === p.team;
    const seen = p.shots.length || p.runs.some((r) => r.firm) || p.runs.length > 1 || (p.runs.length && p.looks > 1) || p.looks >= LOOKS;
    if (!seen && !markOf(p) && !(last && markOf(last)) && !shots.some((s) => tookIn(p, s))) continue; // あとの3つは、手で決めたことから、持っていたと分かる
    if (again && !last.shots.some(gives)) {
      last.t1 = p.t1;
      last.shots.push(...p.shots);
      last.runs.push(...p.runs);
    } else list.push(p);
  }
  // 入れたあとに、また同じチームが攻めているなら、その間に相手が失っている
  for (let i = list.length - 1; i > 0; i--) {
    const [before, p] = [list[i - 1], list[i]];
    if (before.team !== p.team) continue;
    const from = before.shots.find(gives).hit, mark = markOf(p);
    const own = [...p.runs.map((r) => r.t0), ...p.shots.map((s) => s.t), ...(mark ? [frameAt(mark.t)] : [])].filter((t) => t > from);
    const to = Math.max(from, Math.min(...own, p.t1)), team = p.team === 'a' ? 'b' : 'a';
    if (told.some((m) => m.off && m.team === team && m.t > from - 1 && m.t < to + 1)) continue;
    list.splice(i, 0, { team, t0: from, t1: to, shots: [], runs: runs.filter((r) => r.chain.team === team && r.t0 > from && r.t0 < to) });
    p.t0 = to;
  }

  // ---------- 3. 終わり方 ----------
  return list.map((p, i) => {
    const next = list[i + 1], shot = p.shots[p.shots.length - 1], marked = markOf(p);
    // 打っていないか、外れたあとに味方が取った
    const again = !shot || taker(shot) === p.team || p.runs.some((r) => r.firm && r.t0 > shot.hit + 0.3) || marked?.t > shot.hit;
    const end = p.shots.some((s) => s.made) ? 'in' : !again ? 'out' : next ? 'lost' : 'stop';
    return { p, next, end, mark: end === 'lost' ? marked : undefined };
  }).map(({ p, next, end, mark }) => {
    const change = end === 'lost' && (mark ? { held: mark.t, taken: runs.find((r) => r.chain.team === next.team && r.t0 > mark.t - EPS && r.t0 < next.t1)?.t0 ?? null }
      : handover(p, next, runs, markOf(next) ? next.t0 : next.shots[0]?.t ?? next.t1));
    if (change) p.t1 = next.t0 = Math.max(change.held, Math.min(change.taken ?? Infinity, p.t1));
    return { team: p.team, t0: p.t0, t1: next ? next.t0 : p.t1, shots: p.shots, end, ...change, ...(mark && { mark }) };
  });
}

// いちばん無理のない並び。→ コマごとの、攻めているチーム（0＝a、1＝b）
// 替わってから settle コマは、並び方がまだ前のままなので、facing（並び方が逆に見える無理）を数えない
function cheapest({ n, wrong, landed, kept, facing, settle }) {
  const size = settle + 1, index = (k, age) => k * size + age;
  let cost = new Float64Array(2 * size).fill(Infinity);
  cost[index(0, settle)] = cost[index(1, settle)] = 0;
  const back = [];
  for (let f = 0; f < n; f++) {
    const s = landed.get(f), next = new Float64Array(2 * size).fill(Infinity), from = new Int32Array(2 * size);
    const stay = !s ? 0 : s.zone === 'ft' ? AFTER_FT : s.made == null ? AFTER_UNKNOWN : s.made ? AFTER_MADE : AFTER_MISS;
    const put = (to, value, i) => { if (value < next[to]) { next[to] = value; from[to] = i; } };
    for (let k = 0; k < 2; k++) {
      for (let age = 0; age < size; age++) {
        const i = index(k, age), older = Math.min(settle, age + (f > 0));
        put(index(k, older), cost[i] + stay + wrong[k][f] + (older === settle ? facing(k, f) : 0), i);
        if (f) put(index(1 - k, 0), cost[i] + (s ? 0 : TURN + (kept[k][f] ? NEVER : 0)) + wrong[1 - k][f], i);
      }
    }
    cost = next;
    back.push(from);
  }
  const teams = [];
  for (let f = n - 1, i = cost.indexOf(Math.min(...cost)); f >= 0; f--) {
    teams[f] = Math.floor(i / size);
    i = back[f][i];
  }
  return teams;
}

// シュートなしで替わった所を、持っていた人の順番に合わせる：失った側が最後に持っていた時刻と、相手が持った時刻
function handover(p, next, runs, to) {
  const from = Math.max(p.t0, p.shots[p.shots.length - 1]?.hit ?? 0);
  const between = runs.filter((r) => r.last > from - EPS && r.t0 < to + EPS && TEAMS.includes(r.chain.team));
  let best = null;
  for (let cut = 0; cut <= between.length; cut++) {
    const odd = between.reduce((sum, r, i) => sum + (i < cut === (r.chain.team === p.team) ? 0 : r.firm ? HELD : GLIMPSED), 0);
    const t = cut === 0 ? from : cut === between.length ? to : (between[cut - 1].last + between[cut].t0) / 2, far = Math.abs(t - p.t1);
    if (!best || odd < best.odd || (odd === best.odd && far < best.far)) best = { cut, odd, far };
  }
  const taker = between.slice(best.cut).find((r) => r.chain.team === next.team);
  return {
    held: Math.min(to, between.slice(0, best.cut).findLast((r) => r.chain.team === p.team)?.last ?? p.t0),
    taken: taker ? Math.max(from, taker.t0) : null, // ずっと持っていた人から取り返したことになるときは、この攻撃が始まってから
  };
}

// 終わり方を見せるシュート。'lost' は、失った場面（losses.js）のほうで見せるので null
export function endShot({ shots, end }) {
  if (end === 'lost') return null;
  const made = shots.filter((s) => s.made);
  return made.findLast((s) => s.zone !== 'ft') ?? made[made.length - 1] ?? shots[shots.length - 1] ?? null;
}

const counts = (p) => p.end !== 'stop' || p.shots.length > 0; // 打たないうちに動画が終わった攻撃は、数えない

// チームごとの数：攻撃の回数・シュートまで行けた回数・ボールを失った回数・得点（rule は shots.js の POINTS。打った人が分からないうちは、点に入れない）
export function attackStats(attacks, rule) {
  const stats = Object.fromEntries(TEAMS.map((team) => [team, { team, attacks: 0, tried: 0, lost: 0, points: 0 }]));
  for (const { team, shots, end } of attacks.filter(counts)) {
    const row = stats[team];
    row.attacks++;
    row.tried += shots.length > 0;
    row.lost += end === 'lost';
    for (const s of shots) row.points += s.made && s.team === team ? rule[s.zone] : 0;
  }
  return stats;
}

// 数字から、そこに数えた攻撃へ戻るために：p は、team の key の数に入っているか
// key：'attacks'・'per'（なくても同じ）全部・'tried' シュートまで行けた・'lost' ボールを失った・'points' 点の入った
export function countedAttack(p, team, key) {
  if (p.team !== team || !counts(p)) return false;
  if (key === 'tried') return p.shots.length > 0;
  if (key === 'lost') return p.end === 'lost';
  return key !== 'points' || p.shots.some((s) => s.made && s.team === team);
}
