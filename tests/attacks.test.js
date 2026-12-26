// 攻撃を1回ずつに分ける計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attackStats, countedAttack, endShot, splitAttacks } from '../src/attacks.js';
import { POINTS } from '../src/shots.js';

const chain = (name) => (name ? { team: name[0], label: Number(name[1]) } : null);
// t 秒に name が打ち、1秒後にリングへ届いたシュート
const shot = ([t, name, more = {}]) => ({ t, hit: t + 1, chain: chain(name), team: name?.[0] ?? null, label: Number(name?.[1]), zone: 'in', made: false, sure: true, ...more });
const IN = { made: true }, FT = { zone: 'ft' };
// ボールを持っていた人 [名前, いつから, 最後に見えた時刻]
const hold = ([name, t0, last]) => ({ chain: chain(name), t0, t1: last + 0.5, last, firm: last - t0 >= 0.3 });
// 並び方 [[どちらの攻めに見えるか, いつまで], …]
const looks = (list) => (t) => ({ a: 1, b: -1 })[list.find(([, end]) => t < end)?.[0]] ?? 0;

// 40秒の試合を分けて、「a:0-6 out」のように書く
function split({ shots = [], holds = [], side = [], marks = [], fps = 3, sec = 40 }) {
  const frames = Array.from({ length: sec * fps }, (_, i) => ({ t: i / fps }));
  return splitAttacks({ frames, fps }, holds.map(hold), shots.map(shot), looks(side), marks);
}
const say = (list) => list.map((p) => `${p.team} ${p.end}`).join('、');
const near = (value, want, reach = 1) => assert.ok(Math.abs(value - want) <= reach, `${value} は ${want} の近く`);

test('a miss taken by the other team starts their attack', () => {
  const list = split({ shots: [[5, 'a1'], [15, 'b1', IN]], holds: [['a1', 1, 5], ['b2', 7, 9], ['b1', 13, 15]], side: [['a', 7], ['b', 40]] });
  assert.deepEqual(list.slice(0, 2).map((p) => [p.team, p.end, p.shots.length]), [['a', 'out', 1], ['b', 'in', 1]]);
  near(list[0].t0, 0);
  near(list[1].t0, 6);
});

test('a miss taken by the same team is still the same attack', () => {
  const [first] = split({ shots: [[5, 'a1'], [10, 'a2', IN]], holds: [['a1', 1, 5], ['a2', 7, 10], ['b1', 12, 16]], side: [['a', 12], ['b', 40]] });
  assert.deepEqual([first.team, first.end, first.shots.length], ['a', 'in', 2]);
  near(first.t1, 11);
});

test('a ball that changes hands without a shot is a lost ball', () => {
  const list = split({ shots: [[20, 'b1', IN]], holds: [['a1', 1, 6], ['b2', 8, 12], ['b1', 17, 20]], side: [['a', 9], ['b', 40]] });
  assert.equal(say(list.slice(0, 2)), 'a lost、b in');
  assert.deepEqual([list[0].held, list[0].taken], [6, 8]); // 最後に持っていた時刻と、相手が持った時刻
  assert.equal(list[1].held, undefined);
});

test('the end of a lost ball is where the holder changed, not where the players turned around', () => {
  const [first, second] = split({ shots: [[20, 'b1', IN]], holds: [['a1', 1, 6], ['a2', 8, 12], ['b2', 14, 20]], side: [['a', 7], ['b', 40]] });
  assert.equal(first.end, 'lost');
  assert.deepEqual([first.held, first.taken], [12, 14]);
  assert.ok(first.t1 >= 12 && first.t1 <= 14 && first.t1 === second.t0);
});

test('one doubtful glimpse of an opponent with the ball changes nothing', () => {
  assert.equal(say(split({ shots: [[20, 'a1', IN]], holds: [['a1', 1, 6], ['b2', 8, 8], ['a1', 14, 20]], side: [['a', 21]], sec: 22 })), 'a in');
});

test('after a basket the ball belongs to the other team, so they must have lost it when the scorers attack again', () => {
  const list = split({ shots: [[5, 'a1', IN], [15, 'a2', IN]], holds: [['a1', 1, 5], ['a2', 12, 15]], side: [['a', 16]], sec: 17 });
  assert.equal(say(list), 'a in、b lost、a in');
  assert.ok(list[1].t0 >= 6 && list[1].t1 <= 12.5);
});

test('every shot is in an attack of the team that took it, so that the points add up', () => {
  // 並び方も、持っていた人も、相手の攻めに見える中で打った（打った人には「？」が付いている）
  const list = split({ shots: [[12, 'a1', { sure: false }], [20, 'b1', IN]], holds: [['b1', 1, 11], ['b2', 14, 20]], side: [['b', 40]], sec: 21 });
  assert.deepEqual(list.map((p) => [p.team, ...p.shots.map((s) => s.team)]), [['b'], ['a', 'a'], ['b', 'b']]);
});

test('a free throw after a basket belongs to the same attack', () => {
  const list = split({ shots: [[5, 'a1', IN], [18, 'a1', { ...FT, ...IN }]], holds: [['a1', 1, 5]], side: [['a', 7], ['b', 17], ['a', 19], ['b', 40]] });
  assert.deepEqual([list[0].team, list[0].end, list[0].shots.length], ['a', 'in', 2]);
  assert.ok(!list.slice(0, -1).some((p) => p.end === 'lost'));
});

test('while everyone waits for a free throw, neither the players nor the holder tell who attacks', () => {
  const list = split({ shots: [[5, 'a1'], [18, 'a1', FT], [22, 'a1', { ...FT, ...IN }]], holds: [['a1', 1, 5], ['b1', 10, 12]], side: [['a', 8], ['b', 21], ['a', 24]], sec: 24 });
  assert.equal(say(list), 'a in');
});

test('an attack that reaches the end of the video without a shot was stopped, not lost', () => {
  assert.equal(say(split({ shots: [[5, 'a1', IN]], holds: [['a1', 1, 5], ['b1', 8, 14]], side: [['a', 7], ['b', 15]], sec: 15 })), 'a in、b stop');
});

test('nothing to go by gives no attack', () => {
  assert.deepEqual(split({}), []);
  assert.deepEqual(splitAttacks({ frames: [], fps: 3 }, [], [], () => 0), []);
});

test('it works the same with 2 or 5 pictures a second', () => {
  for (const fps of [2, 5]) {
    const list = split({ fps, shots: [[5, 'a1'], [25, 'b1', IN]], holds: [['a1', 1, 5], ['b2', 7, 9], ['a2', 13, 16], ['b1', 20, 25]], side: [['a', 7], ['b', 13], ['a', 19], ['b', 40]] });
    assert.equal(say(list.slice(0, 4)), 'a out、b lost、a lost、b in');
  }
});

// ---------- 手で決めたこと ----------
const LOSES = { shots: [[20, 'b1', IN]], holds: [['b2', 1, 4], ['a1', 7, 9], ['b1', 13, 20]], side: [['b', 6], ['a', 11], ['b', 40]] };
test('a lost ball taken back by hand disappears, and the attacks around it become one', () => {
  assert.equal(say(split(LOSES).slice(0, 3)), 'b lost、a lost、b in');
  assert.equal(say(split({ ...LOSES, marks: [{ t: 9, team: 'a', from: 6, off: true }] }).slice(0, 1)), 'b in');
  assert.equal(say(split({ ...LOSES, marks: [{ t: 12, team: 'b', from: 10, off: true }] }).slice(0, 3)), 'b lost、a lost、b in'); // 別のチームのことは、変えない
});

test('a lost ball taken back by hand does not come back a little earlier in the same attack', () => {
  // a が10秒攻めてから、b が打った。a は「失っていない」ので、a の攻撃はなかったことになる
  const long = { shots: [[4, 'b1', IN], [20, 'b1']], holds: [['b1', 1, 4], ['a1', 6, 8], ['a2', 16, 16], ['b2', 18, 20]], side: [['b', 7], ['a', 17], ['b', 22]], sec: 22 };
  const [, lost] = split(long);
  assert.equal(say(split(long).slice(0, 3)), 'b in、a lost、b out');
  assert.equal(say(split({ ...long, marks: [{ t: lost.held, team: 'a', from: lost.t0, off: true }] })), 'b in、b out');
});

test('only the loss that was taken back disappears, not an earlier one by the same team', () => {
  const twice = { shots: [[30, 'b1', IN]], holds: [['a1', 1, 5], ['b1', 7, 11], ['a2', 13, 17], ['b1', 20, 30]], side: [['a', 7], ['b', 13], ['a', 19], ['b', 32]], sec: 32 };
  assert.equal(say(split(twice).slice(0, 4)), 'a lost、b lost、a lost、b in');
  assert.equal(say(split({ ...twice, marks: [{ t: 17, team: 'a', from: 12, off: true }] }).slice(0, 2)), 'a lost、b in');
});

test('a lost ball guessed after a basket can be taken back too', () => {
  const twice = { shots: [[5, 'a1', IN], [15, 'a2', IN]], holds: [['a1', 1, 5], ['a2', 12, 15]], side: [['a', 16]], sec: 17 };
  const [, guessed] = split(twice);
  assert.equal(say(split({ ...twice, marks: [{ t: guessed.t1, team: 'b', from: guessed.t0, off: true }] })), 'a in、a in');
});

test('a lost ball added by hand ends the attack there, whatever the players look like', () => {
  const quick = { shots: [[20, 'b1', IN]], holds: [['b1', 1, 20]], side: [['b', 40]] };
  assert.equal(say(split(quick).slice(0, 1)), 'b in');
  const list = split({ ...quick, marks: [{ t: 9, team: 'a' }] }); // b の攻めの途中で、a が一度取ってすぐ失った
  assert.equal(say(list.slice(0, 3)), 'b lost、a lost、b in');
  near(list[1].t1, 9, 0.4);
});

test('when the team that lost the ball by hand attacks again, the others must have lost it in between', () => {
  const list = split({ shots: [[20, 'b1', IN]], holds: [['b1', 1, 20]], side: [['b', 40]], marks: [{ t: 9, team: 'b' }] });
  assert.equal(say(list.slice(0, 3)), 'b lost、a lost、b in');
  near(list[0].t1, 9, 0.4);
});

test('a lost ball added by hand after a missed shot is lost, even when nobody was seen with the rebound', () => {
  const miss = { shots: [[5, 'a1'], [20, 'b1', IN]], holds: [['a1', 1, 5], ['b1', 14, 20]], side: [['a', 7], ['b', 40]] };
  assert.equal(say(split(miss).slice(0, 2)), 'a out、b in');
  const [first] = split({ ...miss, marks: [{ t: 9, team: 'a' }] });
  assert.deepEqual([first.team, first.end, first.shots.length, first.held], ['a', 'lost', 1, 9]);
});

test('a rebound chosen by hand decides who attacks next', () => {
  const again = (credit) => say(split({ shots: [[5, 'a1', { credit }], [12, 'a2', IN]], holds: [['a1', 1, 5]], side: [['a', 13]], sec: 14 }));
  const by = (team, more) => ({ kind: 'reb', team, sure: true, hand: true, ...more });
  assert.equal(again(by('b', { hand: false })), 'a in'); // 自動の答えは、ほかの手がかりのほうを信じる
  assert.equal(again(by('b')), 'a out、b lost、a in');
  assert.equal(again(by(null, { none: true })), 'a in'); // 「なし」は、何も変えない

  const other = (credit) => say(split({ shots: [[5, 'a1', { credit }], [20, 'b1', IN]], holds: [['a1', 1, 5], ['b1', 16, 20]], side: [['a', 7], ['b', 40]] }).slice(0, 2));
  assert.equal(other(null), 'a out、b in');
  assert.equal(other(by('a')), 'a lost、b in');
});

// ---------- 終わり方を見せるシュート ----------
test('the shot that shows how an attack ended', () => {
  const s = (id, zone, made) => ({ id, zone, made }), end = (kind, ...shots) => endShot({ end: kind, shots })?.id ?? null;
  assert.equal(end('out', s('1', 'in', false), s('2', 'out', false)), '2');
  assert.equal(end('in', s('1', 'in', true), s('2', 'ft', false)), '1'); // 入ったあとの、もう1本のフリースローより、入ったほう
  assert.equal(end('in', s('1', 'in', true), s('2', 'ft', true)), '1');
  assert.equal(end('in', s('1', 'in', false), s('2', 'ft', true), s('3', 'ft', true), s('4', 'ft', false)), '3');
  assert.equal(end('stop', s('1', 'in', false)), '1'); // 味方が取ったところで、動画が終わった
  assert.equal(end('stop'), null);
  assert.equal(end('lost', s('1', 'in', false)), null); // 失った場面のほうで見せる
});

// ---------- 数 ----------
const of = (team, zone, made) => ({ team, zone, made });
const PLAYED = [
  { team: 'a', end: 'in', shots: [of('a', 'in', false), of('a', 'out', true)] },
  { team: 'b', end: 'lost', shots: [] },
  { team: 'a', end: 'out', shots: [of('a', 'in', false)] },
  { team: 'b', end: 'lost', shots: [of('b', 'in', false)] }, // 外れて、味方が取ったあとに失った
  { team: 'a', end: 'in', shots: [of('a', 'in', true), of('a', 'ft', false)] },
  { team: 'b', end: 'stop', shots: [] }, // 打たないうちに動画が終わったので、数えない
  { team: 'b', end: 'stop', shots: [of('b', 'in', false)] },
  { team: 'b', end: 'in', shots: [of(null, 'in', true)] }, // 打った人が分からないうちは、表と同じで、得点に数えない
];
test('each team gets its attacks, the ones with a shot, the lost ones, and its points', () => {
  assert.deepEqual(attackStats(PLAYED, POINTS.normal), {
    a: { team: 'a', attacks: 3, tried: 3, lost: 0, points: 5 },
    b: { team: 'b', attacks: 4, tried: 3, lost: 2, points: 0 },
  });
  assert.equal(attackStats(PLAYED, POINTS.three).a.points, 3);
});

test('every number leads back to exactly the attacks it counted', () => {
  const stats = attackStats(PLAYED, POINTS.normal), scored = { a: 2, b: 0 };
  for (const team of ['a', 'b']) {
    const count = (key) => PLAYED.filter((p) => countedAttack(p, team, key)).length;
    assert.deepEqual(['attacks', 'tried', 'lost', 'per', undefined].map(count), [stats[team].attacks, stats[team].tried, stats[team].lost, stats[team].attacks, stats[team].attacks], team);
    assert.equal(count('points'), scored[team]);
  }
});

test('a loss marked by hand while a shot is in the air changes nothing', () => {
  const play = { shots: [[10, 'b1'], [20, 'a1', IN]], holds: [['b1', 1, 10], ['a1', 12, 20]], side: [['b', 11], ['a', 22]], sec: 22 };
  for (const team of ['a', 'b']) assert.equal(say(split({ ...play, marks: [{ t: 10.33, team }] })), 'b out、a in');
});

test('a loss marked by hand soon after a basket keeps the times in order', () => {
  // b が入れてすぐ、また b が失った（間に a が失ったことになる）
  for (const t of [10.9, 11, 11.1]) {
    const list = split({ shots: [[8, 'b1', IN], [20, 'a1', IN]], holds: [['b1', 1, 8], ['a1', 11, 20]], side: [['b', 9], ['a', 22]], sec: 22, marks: [{ t, team: 'b' }] });
    assert.equal(say(list), 'b in、a lost、b lost、a in');
    near(list[2].t1, t, 0.4);
    assert.equal(list[2].mark.t, t);
    list.forEach((p, i) => assert.ok(p.t0 <= p.t1 && (!i || p.t0 === list[i - 1].t1), `${i + 1}回目 ${p.t0}〜${p.t1}`));
  }
});

test('a ball lost in the middle of a long hold is taken back after it was lost', () => {
  const list = split({ shots: [[20, 'a1', IN]], holds: [['a1', 10, 20]], side: [['a', 22]], sec: 22, marks: [{ t: 13, team: 'a' }] });
  assert.equal(say(list), 'a lost、b lost、a in');
  assert.ok(list[1].taken >= list[1].t0, `${list[1].t0}〜 取ったのは ${list[1].taken}`);
});

test('each loss marked by hand ends its own attack, however close they are', () => {
  const marks = [{ id: 'u2', t: 10.67, team: 'b' }, { id: 'u1', t: 10, team: 'b' }];
  const list = split({ shots: [[20, 'a1', IN]], holds: [['b1', 1, 10], ['a1', 14, 20]], side: [['b', 12], ['a', 22]], sec: 22, marks });
  assert.deepEqual(list.filter((p) => p.mark).map((p) => p.mark.id), ['u1', 'u2']);
});

test('a shot stays with the team that took it, even when what was decided by hand does not fit together', () => {
  // b が失い、a は失っていないのに、b が打った
  const marks = [{ t: 5, team: 'b' }, { t: 10, team: 'a', from: 5.33, off: true }];
  const list = split({ shots: [[20, 'b1']], holds: [['b1', 1, 5], ['a1', 7, 10], ['a2', 12, 18]], side: [['b', 6], ['a', 24]], sec: 24, marks });
  assert.deepEqual(list.filter((p) => p.shots.length).map((p) => p.team), ['b']);
});
