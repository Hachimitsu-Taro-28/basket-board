// リバウンドとアシストの計算のテスト（FIBA・JBAのスタッツの決まりに沿っているか）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addCredits } from '../src/credits.js';
import { mergeShots } from '../src/shots.js';

const FPS = 3;
// 選手 "a1" など。どの時刻にもいて、枠の名前は "コマ:名前"。places：いる所 [x, y] か、時刻から [x, y] を返すもの（なければ、じゃまにならない遠く）
function people(names, places = {}) {
  const who = Object.fromEntries(names.map((name, k) => {
    const pts = Array.from({ length: 200 }, (_, i) => ({ key: `${i}:${name}`, t: i / FPS }));
    const { [name]: where = [1 + k, 13] } = places, at = pts.map(({ t }) => (typeof where === 'function' ? where(t) : where));
    return [name, { team: name[0], label: Number(name[1]), pts, sx: at.map((p) => p[0]), sy: at.map((p) => p[1]) }];
  }));
  const chains = Object.values(who), hidden = [];
  return { who, chains, hidden, visible: (c) => !hidden.includes(c), keyToChain: new Map(chains.flatMap((c) => c.pts.map((p) => [p.key, c]))) };
}
const NAMES = ['a1', 'a2', 'a3', 'b1', 'b2'];
const at = (t, name) => `${Math.round(t * FPS)}:${name}`;
// t0 秒に from、t1 秒に to にいるように、まっすぐ動く
const walk = (t0, from, t1, to) => (t) => { const k = Math.max(0, Math.min(1, (t - t0) / (t1 - t0))); return from.map((v, i) => v + (to[i] - v) * k); };

// t 秒に name が打ち、1秒後にリングへ届いたシュート
const shot = ([t, name, more = {}]) => ({ id: `s${t}`, t, hit: t + 1, by: at(t, name), made: false, sure: true, zone: 'in', ...more });
const made = (t, name, more) => [t, name, { made: true, ...more }];
const FT = { zone: 'ft' };
// ボールを持っていた人 [名前, いつから, 最後に見えた時刻, 違う所]
const hold = (tr) => ([name, t0, last, more = {}]) => ({ chain: tr.who[name], t0, t1: last + 1, last, firm: last - t0 >= 0.3, shot: false, ...more });
const released = (name, t0, t) => [name, t0, t, { shot: true, t1: t }];

const video = (end) => ({ frames: Array(end * FPS), fps: FPS });
const say = (c) => (c && `${c.label != null ? c.team + c.label : c.team ? `${c.team}チーム` : c.none ? 'なし' : ''}${c.sure ? '' : '？'}`);
// holds の順に持っていたときの、シュートごとの答え
//   touch：手の近くにボールが見えた人 [時刻, 名前]　attacks：攻撃 [チーム, いつから, いつまで]　end：動画の終わり
function credits(shots, holds, { tr = people(NAMES), touch = [], attacks = [], end = 60 } = {}) {
  const list = mergeShots(shots.map(shot), [], tr);
  const touching = (i) => touch.filter(([t]) => Math.round(t * FPS) === i).map(([, name, v = 1]) => [tr.who[name], v]);
  const split = attacks.map(([team, t0, t1]) => ({ team, t0, t1, shots: list.filter((s) => s.team === team && s.t > t0 && s.t < t1) }));
  addCredits(list, { runs: holds.map(hold(tr)), touching }, split, tr, video(end));
  return list.map((s) => s.credit);
}
const first = (...args) => say(credits(...args)[0]);
const last = (...args) => say(credits(...args).at(-1));

// ---------- リバウンド：外れたあと、最初にボールを自分のものにした人 ----------
test('the first to hold the ball after a miss has the rebound', () => {
  const [c] = credits([[10, 'a1']], [released('a1', 8, 10), ['b2', 12, 13], ['b1', 14, 15]]);
  assert.deepEqual([c.kind, c.team, c.label, c.t, c.none, c.sure, c.hand], ['reb', 'b', 2, 12, false, true, false]);
  assert.equal(first([[10, 'a1']], [released('a1', 8, 10), ['a1', 12, 13]]), 'a1'); // 自分で取った
});

test('a rebounder seen late, or only once, is doubtful', () => {
  assert.equal(first([[10, 'a1']], [['b2', 13, 14]]), 'b2');
  assert.equal(first([[10, 'a1']], [['b2', 13.33, 14]]), 'b2？'); // リングに届いてから2秒より後
  assert.equal(first([[10, 'a1']], [['b2', 12, 12]]), 'b2？');
});

test('someone who shoots right after a miss took the rebound', () => {
  assert.equal(first([[10, 'a1'], [12, 'a2']], [released('a1', 9, 10), released('a2', 12, 12)]), 'a2？');
  assert.equal(first([[10, 'a1'], [12, 'a2']], [released('a1', 9, 10), released('a2', 11.33, 12)]), 'a2');
});

test('the shooter is not taken for the rebounder when the release was set by hand between two frames', () => {
  const holds = [released('a1', 10.33, 10.33), ['b1', 11, 12]];
  assert.equal(first([[10.2, 'a1', { hit: 10.3 }]], holds), 'b1');
});

const NEXT = (team) => ({ attacks: [['a', 0, 11.33], [team, 11.33, 30]] }); // a1 が10秒に打って11秒に外れ、そのあと team が攻めた

test('when nobody took the ball, the team that got it has a team rebound', () => {
  const [c] = credits([[10, 'a1']], [released('a1', 8, 10)], NEXT('b'));
  assert.deepEqual([c.kind, c.chain, c.team, c.label, c.t, c.none, c.sure, c.hand, c.why], ['reb', null, 'b', null, null, false, false, false, 'nobody']);
  assert.equal(first([[10, 'a1']], [], NEXT('a')), 'aチーム？');
  assert.equal(first([[10, 'a1']], []), '？'); // どちらの攻撃になったかも分からない
});

test('without a record of the ball only what was chosen by hand is known', () => {
  const tr = people(NAMES), list = mergeShots([shot([10, 'a1']), shot(made(15, 'a1')), shot([20, 'a1', { reb: 'b' }])], [], tr);
  addCredits(list, null, [], tr, video(60));
  assert.deepEqual(list.map((s) => [say(s.credit), s.credit.why]), [['？', null], ['？', null], ['bチーム', null]]);
});

test('someone seen only after a long time started from a dead ball, or after another shot', () => {
  assert.equal(first([[10, 'a1']], [['b2', 16, 18]], NEXT('b')), 'b2？');
  assert.equal(first([[10, 'a1']], [['b2', 16.33, 18]], NEXT('b')), 'bチーム？');
  assert.equal(first([[10, 'a1'], [12, 'a2']], [['b2', 13.33, 15]], NEXT('a')), 'aチーム？'); // 13.33秒は、次のシュートのあと
});

test('there is no rebound when the video ended before anyone was seen to take the ball', () => {
  const holds = [released('a1', 8, 10)], [c] = credits([[10, 'a1']], holds, { ...NEXT('a'), end: 16 }); // 11秒に外れて、16秒に終わった
  assert.deepEqual([c.kind, c.team, c.none, c.sure, c.hand, c.why], ['reb', null, true, false, false, 'end']);
  assert.equal(first([[10, 'a1']], holds, { end: 16 }), 'なし？'); // どちらの攻撃か分からなくても
  assert.equal(first([[10, 'a1']], holds, { ...NEXT('a'), end: 17 }), 'aチーム？'); // だれかが取れたはずの長さが、まだあった
  assert.equal(first([[10, 'a1']], [...holds, ['b2', 15, 15.33]], { ...NEXT('a'), end: 16 }), 'なし？'); // 終わってから、相手が拾った
  assert.equal(first([[10, 'a1']], [...holds, ['b2', 12, 13]], { ...NEXT('b'), end: 14 }), 'b2');
  assert.equal(first([[10, 'a1']], holds, { ...NEXT('a'), touch: [[12, 'a3']], end: 16 }), 'なし？'); // 手の近くに見えただけ
});

test('the team that attacks next took the rebound', () => {
  const holds = [released('a1', 8, 10), ['b2', 12, 13], ['a2', 14, 15]];
  assert.equal(first([[10, 'a1']], holds, NEXT('b')), 'b2');
  assert.equal(first([[10, 'a1']], holds, NEXT('a')), 'a2？'); // b2 は、触っただけか見間違い
  const [c] = credits([[10, 'a1']], holds.slice(0, 2), NEXT('a'));
  assert.deepEqual([say(c), c.why], ['aチーム？', 'nobody']); // 取ったのがだれかは、見えていない
});

test('someone first seen shooting may have got the ball from a teammate who had touched it', () => {
  const shots = [[10, 'a1'], [14, 'a2']], holds = [released('a1', 9, 10), released('a2', 13.67, 14)];
  assert.equal(first(shots, holds, { ...NEXT('a'), touch: [[12, 'a3']] }), 'a3？');
  assert.equal(first(shots, holds, { ...NEXT('a'), touch: [[12, 'b1']] }), 'a2？'); // 相手
  assert.equal(first(shots, holds, { ...NEXT('a'), touch: [[13.67, 'a3']] }), 'a2？'); // 打つ人が、もう持っている
  assert.equal(first(shots, [released('a1', 9, 10), ['a2', 13.67, 15]], { ...NEXT('a'), touch: [[12, 'a3']] }), 'a2？'); // 打たずに持っていた人は、そのまま
  // 見えたのは相手だけでも、次に攻めたチームの人の手の近くに、ボールがあった
  assert.equal(first([[10, 'a1']], [['b2', 12, 12]], { ...NEXT('a'), touch: [[12, 'a3'], [12.33, 'a3'], [12, 'a1']] }), 'a3？');
  assert.equal(first([[10, 'a1']], [], { ...NEXT('a'), touch: [[12, 'a3']] }), 'aチーム？'); // だれも持たなかった
});

test('nothing to credit: unknown result, made free throw, free throw with another one to come, made shot of nobody', () => {
  const holds = [['b2', 12, 13]];
  assert.deepEqual(credits([[10, 'a1', { made: null }]], holds), [null]);
  assert.deepEqual(credits([[10, 'a1', { ...FT, made: true }]], holds), [null]);
  assert.deepEqual(credits([[10, null, { made: true }]], [['a2', 5, 8]]), [null]); // だれの味方か、まだ分からない
  assert.equal(first([[10, null]], holds), 'b2');
  assert.deepEqual(credits([[10, 'a1', FT], [20, 'a1', FT]], [['b2', 12, 13], ['b1', 22, 23]]).map(say), [null, 'b1']);
  assert.equal(first([[10, 'a1', FT], [20, 'a2', FT]], holds), 'b2'); // 次に打つのが別の人なら、これが最後の1本
  assert.equal(first([[10, 'a1', FT], [45, 'a1', FT]], holds), 'b2'); // 間があけば、別のファウル
});

test('a fouled shot has no rebound, unless it is chosen by hand that there was no foul', () => {
  const holds = [released('a1', 9, 10), ['b2', 12, 13], ['b1', 22, 23]];
  assert.deepEqual(credits([[10, 'a1'], [20, 'a1', FT]], holds).map(say), [null, 'b1']);
  assert.deepEqual(credits([[10, 'a1', { foul: false }], [20, 'a1', FT]], holds).map(say), ['b2', 'b1']);
});

// ---------- アシスト：得点につながった、最後のパス ----------
const PAINT = [7, 3], WING = [12, 7], RIM = [7.5, 2.4];
const LAY = [['a2', 5, 8], released('a1', 9, 10)]; // a2 が8秒まで持ち、a1 が9秒に受けて10秒に打った
const scored = (places, holds = LAY, more = {}, shooter = {}) => credits([made(10, 'a1', shooter)], holds, { tr: people(NAMES, places), ...more })[0];

test('scoring from the paint after a pass into the paint is always an assist', () => {
  const c = scored({ a1: PAINT });
  assert.deepEqual([c.kind, c.team, c.label, c.t, c.none, c.sure, c.hand, c.why], ['ast', 'a', 2, 8, false, true, false, 'paint']);
  const long = [['a2', 1, 3], released('a1', 4, 10)], b1 = [7.2, 2.6]; // 6秒持って、守る人をかわしていても
  assert.equal(say(scored({ a1: walk(5, [7, 5], 9, RIM), b1 }, long)), 'a2');
});

test('scoring without a dribble after a pass is always an assist, however long the ball was held', () => {
  const c = scored({ a1: WING });
  assert.deepEqual([say(c), c.why], ['a2', 'still']);
  assert.equal(say(scored({ a1: WING }, [['a2', 1, 3], released('a1', 4, 10)])), 'a2');
  assert.equal(say(scored({ a1: walk(9, WING, 10, [11, 6.1]), b1: [11, 6.4] })), 'a2'); // 1〜2歩ふみこんだだけ
});

test('after a dribble it depends on whether the shooter had to beat a defender', () => {
  const drive = walk(9, WING, 10, [9.2, 4.5]); // 約3.8m
  const beaten = scored({ a1: drive, b1: [11, 6] });
  assert.deepEqual([say(beaten), beaten.why], ['なし？', 'beat']); // 前にいた b1 が、打つときは後ろ
  const infront = scored({ a1: drive, b1: walk(9, [10.6, 5.7], 10, [8.4, 3.5]) });
  assert.deepEqual([say(infront), infront.why], ['a2？', 'free']); // b1 は、ずっと前にいる
  assert.equal(say(scored({ a1: drive, b1: [2, 2] })), 'a2？'); // だれも前にいない
  assert.equal(say(scored({ a1: drive, a3: [11, 6] })), 'a2？'); // 前にいたのは味方
});

test('a long drive past a defender is surely no assist', () => {
  assert.equal(say(scored({ a1: walk(9, [12, 10], 10, RIM), b1: [11, 8.3] })), 'なし');
});

test('carrying the ball all the way from the own half is no assist', () => {
  const pass = [['a2', 1, 3], released('a1', 4, 10)], from = (y) => scored({ a1: walk(4, [12, y], 10, RIM) }, pass);
  assert.deepEqual([say(from(15.5)), from(15.5).why], ['なし？', 'back']);
  assert.deepEqual([say(from(14)), from(14).why], ['a2？', 'free']); // センターラインの所で受けた速攻
  assert.equal(scored({ a1: walk(4, [12, 15.5], 10, RIM) }, pass.slice(1)).why, 'back'); // だれから受けたかは、見えていなくてもよい
  assert.equal(say(scored({ a1: [12, 15.5] }, pass)), 'a2'); // ドリブルせずに、そこから決めた
});

test('going out of the paint and back in is a drive, not a catch in the paint', () => {
  const out = (t) => (t < 9.5 ? walk(9, [9, 5], 9.33, [11.5, 7.5])(t) : walk(9.5, [11.5, 7.5], 10, [8, 3])(t));
  assert.equal(scored({ a1: out, b1: [10.6, 6.6] }).why, 'beat');
});

test('an assist is doubtful when the passer was last seen long before the catch', () => {
  const pass = (t) => say(scored({ a1: PAINT }, [['a2', 1, t], released('a1', 9, 10)]));
  assert.deepEqual([pass(6), pass(5.67)], ['a2', 'a2？']);
});

test('without a teammate seen before, one who had touched the ball may have passed it', () => {
  const only = [released('a1', 9, 10)], places = { a1: PAINT };
  assert.equal(say(scored(places, only)), '？');
  assert.equal(say(scored(places, only, { touch: [[7, 'a3'], [7.33, 'b1', 3]] })), 'a3？');
  assert.equal(say(scored(places, [])), '？');
  assert.equal(say(scored(places, [['a2', 1, 4], ...only], { touch: [[7, 'a3']] })), 'a3？'); // 前の人が見えてから、時間がたっている
  assert.equal(say(scored(places, LAY, { touch: [[8.33, 'a3']] })), 'a2'); // すぐ前に持っていた人がいる
});

test('a shooter seen with the ball twice had it all the time, unless a teammate touched it in between', () => {
  const twice = [['a2', 1, 3], ['a1', 4, 5], released('a1', 9, 10)], places = { a1: walk(5, WING, 9, [9.2, 4.5]), b1: [11, 6] };
  assert.equal(scored(places, twice).why, 'beat'); // 4秒からのドリブルで、かわした
  assert.equal(say(scored(places, twice, { touch: [[7, 'a3']] })), 'a3？');
});

// 前のシュートが7秒に打たれて8秒に届き、a1 が9秒に持って10秒に決めた
const again = (before, holds, more) => last([[7, ...before], made(10, 'a1')], [released(before[0], 6, 7), ...holds], { tr: people(NAMES, { a1: PAINT }), ...more });

test('no assist after taking the rebound, or the ball after a basket, alone', () => {
  const own = [released('a1', 9, 10)];
  assert.equal(again(['a2'], own, { attacks: [['a', 1, 20]] }), 'なし');
  assert.equal(again(['a1'], own, { attacks: [['a', 1, 20]] }), 'なし');
  assert.equal(again(['b1'], own, { attacks: [['b', 1, 8.33], ['a', 8.33, 20]] }), 'なし');
  assert.equal(again(['b1', { made: true }], own, { attacks: [['b', 1, 8.33], ['a', 8.33, 20]] }), 'なし');
  const slow = (t, more) => last([[2, 'a2', more], made(10, 'a1')], [released('a2', 1, 2), released('a1', t, 10)], { tr: people(NAMES, { a1: PAINT }), attacks: [['a', 0, 20]] });
  assert.equal(slow(5), 'なし');
  assert.equal(slow(8), 'なし？'); // 取ったのが見えたのは、外れて5秒後
  assert.equal(slow(8.33), '？'); // その間に、だれかが持っていた
});

test('a teammate who took the rebound and passed has the assist', () => {
  assert.equal(again(['a3'], [['a2', 8, 8.33], released('a1', 9, 10)], { attacks: [['a', 1, 20]] }), 'a2');
  assert.equal(again(['a3'], [released('a1', 9, 10)], { attacks: [['a', 1, 20]], touch: [[8.33, 'a2']] }), 'a2？');
});

test('whoever had the ball before the last shot or in another attack did not pass it', () => {
  assert.equal(again(['a2'], [released('a1', 9, 10)], { attacks: [['a', 1, 20]], touch: [[6, 'a3']] }), 'なし');
  // a2 が持っていたのは、前の攻撃。b1 が打たずに失って、a1 が取った
  const steal = [['a2', 1, 2], ['b1', 4, 7], released('a1', 9, 10)], places = { a1: PAINT };
  assert.equal(say(scored(places, steal, { attacks: [['a', 0, 3], ['b', 3, 8], ['a', 8, 20]] })), 'なし？'); // いつ取ったかは、はっきりしない
  assert.equal(say(scored(places, steal, { attacks: [['a', 0, 3], ['b', 3, 6], ['a', 6, 20]] })), '？');
  // 攻撃の途中で見えた相手は、触っただけか見間違い
  assert.equal(say(scored(places, [['a2', 5, 7], ['b1', 8, 8], released('a1', 9, 10)], { attacks: [['a', 0, 20]] })), 'a2');
});

test('when the shooter is doubtful, so is the assist', () => {
  assert.equal(say(scored({ a1: PAINT }, LAY, {}, { sure: false })), 'a2？');
  assert.equal(say(scored({ a1: walk(9, [12, 10], 10, RIM), b1: [11, 8.3] }, LAY, {}, { sure: false })), 'なし？');
});

test('a pass to a fouled shooter is an assist when at least one free throw goes in', () => {
  const fouled = (...fts) => credits([[10, 'a1'], ...fts.map((ft, i) => [20 + 5 * i, 'a1', { ...FT, made: ft }])], [...LAY, ['b2', 27, 28]], { tr: people(NAMES, { a1: PAINT }) }).map((c) => (c ? c.kind + say(c) : null));
  assert.deepEqual(fouled(false, true), ['asta2', null, null]);
  assert.deepEqual(fouled(true, false), ['asta2', null, 'rebb2']);
  assert.deepEqual(fouled(false, false), [null, null, 'rebb2']);
});

// ---------- 手で選んだ答え ----------
test('what was chosen by hand comes first, also when it is nobody or a team', () => {
  const holds = [released('a1', 9, 10), ['b2', 12, 13]];
  const [c] = credits([[10, 'a1', { reb: at(11.67, 'a3') }]], holds);
  assert.deepEqual([say(c), c.hand, Math.round(c.t * FPS)], ['a3', true, 35]);
  const [none] = credits([[10, 'a1', { reb: null }]], holds);
  assert.deepEqual([say(none), none.hand], ['なし', true]);
  const [team] = credits([[10, 'a1', { reb: 'a' }]], holds);
  assert.deepEqual([say(team), team.hand, team.chain], ['aチーム', true, null]);
  assert.equal(first([made(10, 'a1', { ast: at(8, 'a2') })], []), 'a2');
  assert.equal(first([made(10, 'a1', { ast: null })], [['a2', 5, 8], released('a1', 9, 10)]), 'なし');
});

test('a choice for a missed shot does not count once the shot was made, and the other way round', () => {
  const holds = [['a2', 5, 8], released('a1', 9, 10), ['b2', 12, 13]], both = { reb: at(12, 'a3'), ast: null };
  assert.equal(first([[10, 'a1', both]], holds), 'a3');
  assert.equal(first([made(10, 'a1', both)], holds), 'なし');
  assert.equal(first([made(10, 'a1', { reb: null })], holds), 'a2');
});

test('a chosen player who is no player any more is unknown', () => {
  for (const change of [(c) => { c.team = 'ref'; }, (c) => { c.team = 'none'; }, (c) => { c.label = null; }]) {
    const tr = people(NAMES);
    change(tr.who.b2);
    assert.equal(first([[10, 'a1', { reb: at(12, 'b2') }]], [['b1', 12, 13]], { tr }), '？');
  }
  const tr = people(['a1', 'b2']);
  tr.hidden.push(tr.who.b2);
  assert.equal(first([[10, 'a1', { reb: at(12, 'b2') }]], [], { tr }), '？');
});

test('a chosen assist is dropped when the shooter was changed to that player or to the other team', () => {
  const holds = [['b1', 5, 8], released('b2', 9, 10)], ast = at(8, 'a2');
  assert.equal(first([made(10, 'b2', { ast })], holds), 'b1');
  assert.equal(first([made(10, 'a2', { ast })], [['a3', 5, 8], released('a2', 9, 10)]), 'a3');
});

// ---------- 打った瞬間・パスの瞬間に、相手と重なって見えない人 ----------
function hide(tr, name, from, to) {
  const c = tr.who[name], keep = c.pts.map(({ t }) => t <= from || t >= to);
  for (const k of ['pts', 'sx', 'sy']) c[k] = c[k].filter((_, i) => keep[i]);
  return tr;
}
test('the pass to a shooter who was hidden when shooting is still found', () => {
  const tr = hide(people(NAMES, { a1: [7.5, 3] }), 'a1', 9, 11);
  assert.equal(first([made(10.2, 'a1', { by: at(11, 'a1') })], [['a2', 5, 8], released('a1', 9, 10)], { tr }), 'a2');
});

test('a hidden passer chosen by hand passed before the shot, even if seen only after it', () => {
  const tr = hide(people(NAMES), 'a2', 5, 11);
  const [c] = credits([made(10, 'a1', { ast: at(11, 'a2') })], [released('a1', 9, 10)], { tr });
  assert.deepEqual([say(c), c.t], ['a2', 10]);
});
