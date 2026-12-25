// シュートの直した記録・場所・集計のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POINTS, addShot, changeShot, countedIn, doubtScorers, isUnsure, mergeShots, shotStats, zoneAt } from '../src/shots.js';

const FPS = 3;
// 選手のつながりを作る。path：時刻ごとの [x, y]（1つだけなら、ずっとそこにいる）。枠の名前は "枚目:何人目"
function player(k, { team = 'a', label = k + 1, path = [[4, 6]], from = 0, n = 60 } = {}) {
  const pts = Array.from({ length: n }, (_, i) => ({ key: `${from + i}:${k}`, fi: from + i, di: k, t: (from + i) / FPS }));
  const at = pts.map((_, i) => path[Math.min(i, path.length - 1)]);
  return { team, label, pts, sx: at.map((p) => p[0]), sy: at.map((p) => p[1]) };
}
const track = (chains, hidden = []) => ({
  chains, visible: (c) => !hidden.includes(c), keyToChain: new Map(chains.flatMap((c) => c.pts.map((p) => [p.key, c]))),
});
const auto = (id, t, by, more = {}) => ({ id, t, hit: t + 1, by, made: false, sure: true, ...more });
const TWO = () => track([player(0, { path: [[4, 6]] }), player(1, { team: 'b', label: 3, path: [[1, 11]] })]);
const brief = (list) => list.map((s) => [s.team && s.team + s.label, s.made, s.sure]);

// ---------- 打った場所 ----------
test('inside or outside the 3-point line', () => {
  const zone = (x, y) => zoneAt(player(0, { path: [[x, y]] }), 0);
  assert.equal(zone(7.5, 8.2), 'in');
  assert.equal(zone(7.5, 8.4), 'out');
  assert.equal(zone(1.2, 1), 'in'); // コーナーの直線の内
  assert.equal(zone(0.5, 1), 'out'); // コーナー：リングからの距離は近くても、直線の外
  assert.equal(zone(14.3, 2.5), 'out');
  assert.equal(zone(2, 6), 'out');
});

test('a free throw is a shot from the middle of the line after standing still', () => {
  const still = Array.from({ length: 10 }, (_, i) => [7.5 + (i % 2) * 0.1, 6.1]);
  assert.equal(zoneAt(player(0, { path: still }), 8), 'ft');
  const walking = Array.from({ length: 10 }, (_, i) => [7.5, 8 - i * 0.24]);
  assert.equal(zoneAt(player(0, { path: walking }), 8), 'in');
  assert.equal(zoneAt(player(0, { path: [[6.4, 6]] }), 8), 'in'); // 線の端
  assert.equal(zoneAt(player(0, { path: still }), 2), 'in'); // 現れたばかりで、止まっていたか分からない
});

// ---------- 自動の結果と、直した記録を合わせる ----------
test('without corrections the found shots come with player, place and zone', () => {
  const [s, q] = mergeShots([auto('s4', 1, '3:0'), auto('s20', 6, '18:1', { made: null })], [], TWO());
  assert.deepEqual([s.team, s.label, s.x, s.y, s.zone, s.hand], ['a', 1, 4, 6, 'in', false]);
  assert.deepEqual([q.team, q.label, q.zone, q.made, q.t, q.hit], ['b', 3, 'out', null, 6, 7]);
});

test('a corrected shot replaces the found one of the same moment', () => {
  const tr = TWO(), found = [auto('s4', 1, '3:0'), auto('s20', 6, '18:1')];
  const [first] = mergeShots(found, [], tr);
  const saved = changeShot([], first, { made: true });
  assert.deepEqual(brief(mergeShots(found, saved, tr)), [['a1', true, true], ['b3', false, true]]);
  // 位置合わせなどを直して、自動の時刻や人が少し変わっても、1本のまま
  const later = [auto('s5', 1.4, '4:1'), auto('s20', 6, '18:1')];
  assert.deepEqual(brief(mergeShots(later, saved, tr)), [['a1', true, true], ['b3', false, true]]);
  assert.equal(mergeShots(later, saved, tr)[0].hand, true);
  // 自動で見つからなくなっても、直した記録は残る
  assert.deepEqual(brief(mergeShots([], saved, tr)), [['a1', true, true]]);
});

test('two shots close together: a correction replaces only the nearest one', () => {
  const tr = TWO(), found = [auto('s4', 1, '3:0'), auto('s8', 2.2, '6:1')];
  const saved = changeShot([], mergeShots(found, [], tr)[1], { made: true });
  assert.deepEqual(brief(mergeShots(found, saved, tr)), [['a1', false, true], ['b3', true, true]]);
});

test('changing a shot twice keeps one record', () => {
  const tr = TWO(), found = [auto('s4', 1, '3:0', { sure: false })];
  let saved = changeShot([], mergeShots(found, [], tr)[0], { made: true });
  saved = changeShot(saved, mergeShots(found, saved, tr)[0], { by: '3:1', t: 1, sure: true });
  assert.equal(saved.length, 1);
  assert.deepEqual(brief(mergeShots(found, saved, tr)), [['b3', true, true]]);
  saved = changeShot(saved, mergeShots(found, saved, tr)[0], { zone: 'in' });
  assert.equal(mergeShots(found, saved, tr)[0].zone, 'in'); // 手で選んだ内外は、場所より優先
});

test('a chosen rebounder or passer stays with the shot, through later corrections', () => {
  const tr = TWO(), found = [auto('s4', 1, '3:0')];
  assert.ok(!('reb' in mergeShots(found, [], tr)[0])); // 選んでいなければ、自動の答えを使う
  let saved = changeShot([], mergeShots(found, [], tr)[0], { reb: '8:1' });
  assert.equal(mergeShots(found, saved, tr)[0].reb, '8:1');
  saved = changeShot(saved, mergeShots(found, saved, tr)[0], { zone: 'out' });
  saved = changeShot(saved, mergeShots(found, saved, tr)[0], { ast: null });
  const [s] = mergeShots(found, JSON.parse(JSON.stringify(saved)), tr); // 保存して開き直しても
  assert.deepEqual([s.reb, s.ast, s.zone], ['8:1', null, 'out']);
});

test('answering only one question leaves the other one open', () => {
  const tr = TWO(), found = [auto('s4', 1, '3:0', { made: null, sure: false })];
  const saved = changeShot([], mergeShots(found, [], tr)[0], { made: true });
  assert.deepEqual(brief(mergeShots(found, saved, tr)), [['a1', true, false]]);
});

test('"not a shot" removes it, also after the shots were counted again', () => {
  const tr = TWO(), found = [auto('s4', 1, '3:0'), auto('s20', 6, '18:1')];
  const saved = changeShot([], mergeShots(found, [], tr)[0], { off: true });
  assert.deepEqual(brief(mergeShots(found, saved, tr)), [['b3', false, true]]);
  assert.deepEqual(brief(mergeShots([auto('s5', 1.3, '4:0')], saved, tr)), []);
});

test('an added shot stays in time order, and "not a shot" deletes it again', () => {
  const tr = TWO(), found = [auto('s4', 1, '3:0'), auto('s20', 6, '18:1')];
  const first = addShot([], { t: 3, by: '9:1' }), second = addShot(first.saved, { t: 10, by: '30:0' });
  assert.notEqual(first.id, second.id);
  const list = mergeShots(found, second.saved, tr);
  assert.deepEqual(brief(list), [['a1', false, true], ['b3', null, true], ['b3', false, true], ['a1', null, true]]);
  const added = list.find((s) => s.id === first.id);
  assert.ok(added.hit > 3.8 && added.hit < 5.2, `${added.hit}`); // 届いた時刻は、距離からの目安
  assert.equal(changeShot(second.saved, added, { off: true }).length, 1);
});

test('an added shot that is found by itself later is still one shot', () => {
  const tr = TWO(), { saved } = addShot([], { t: 3, by: '9:1' });
  assert.deepEqual(brief(mergeShots([auto('s12', 3.2, '9:0')], saved, tr)), [['b3', null, true]]);
});

test('a shot follows its player when numbers and teams change', () => {
  const tr = TWO(), found = [auto('s4', 1, '3:0')];
  const saved = changeShot([], mergeShots(found, [], tr)[0], { made: true });
  tr.chains[0].team = 'b'; tr.chains[0].label = 5;
  assert.deepEqual(brief(mergeShots(found, saved, tr)), [['b5', true, true]]);
});

test('when the shooter is no player any more, the shot becomes "?" and is not counted', () => {
  for (const change of [(c) => { c.team = 'ref'; }, (c) => { c.team = 'none'; }, (c) => { c.label = null; }]) {
    const tr = TWO(), saved = changeShot([], mergeShots([auto('s4', 1, '3:0')], [], tr)[0], { made: true });
    change(tr.chains[0]);
    const list = mergeShots([], saved, tr);
    assert.deepEqual(brief(list), [[null, true, false]]);
    assert.deepEqual(shotStats(list).rows, []);
    assert.equal(list.filter(isUnsure).length, 1);
  }
  // 「見間違い」として消された人
  const saved = changeShot([], mergeShots([auto('s4', 1, '3:0')], [], TWO())[0], { made: true });
  assert.deepEqual(brief(mergeShots([], saved, track([]))), [[null, true, false]]);
});

// ---------- 集計 ----------
test('made and tries per player and team, free throws apart, unknown results not counted', () => {
  const ft = player(2, { label: 7, path: [[7.5, 6]] });
  const tr = track([player(0, { path: [[4, 6]] }), player(1, { team: 'b', label: 3, path: [[1, 11]] }), ft]);
  const list = mergeShots([
    auto('1', 1, '3:0', { made: true }), auto('2', 3, '9:0'), auto('3', 5, '15:0', { made: null }),
    auto('4', 7, '21:1', { made: true, sure: false }), auto('5', 9, '27:2', { made: true }), auto('6', 11, '33:2'),
  ], [], tr);
  const s = shotStats(list);
  const others = { reb: [0, 0], ast: 0 };
  assert.deepEqual(s.rows, [
    { team: 'a', label: 1, points: 2, made: 1, tries: 2, in: [1, 2], out: [0, 0], ft: [0, 0], ...others },
    { team: 'a', label: 7, points: 1, made: 0, tries: 0, in: [0, 0], out: [0, 0], ft: [1, 2], ...others },
    { team: 'b', label: 3, points: 3, made: 1, tries: 1, in: [0, 0], out: [1, 1], ft: [0, 0], ...others },
  ]);
  assert.deepEqual(s.totals, {
    a: { team: 'a', label: null, points: 3, made: 1, tries: 2, in: [1, 2], out: [0, 0], ft: [1, 2], ...others },
    b: { team: 'b', label: null, points: 3, made: 1, tries: 1, in: [0, 0], out: [1, 1], ft: [0, 0], ...others },
  });
  assert.equal(s.hasFt, true);
  assert.equal(list.filter(isUnsure).length, 2); // 入ったか分からない1本と、打った人が怪しい1本
});

test('two pieces of the same number are one row', () => {
  const tr = track([player(0, { label: 4, n: 20 }), player(1, { label: 4, from: 30, n: 20 })]);
  const s = shotStats(mergeShots([auto('1', 1, '3:0', { made: true }), auto('2', 11, '33:1')], [], tr));
  assert.deepEqual(s.rows.map((r) => [r.label, r.made, r.tries]), [[4, 1, 2]]);
  assert.equal(s.hasFt, false);
});

test('no shots at all', () => {
  const s = shotStats([]);
  assert.deepEqual([s.rows, s.totals.a.points, s.totals.b.tries, s.hasFt], [[], 0, 0, false]);
});

test('points: 2 inside, 3 outside, 1 for a free throw; in 3-on-3, 1 and 2', () => {
  const shot = (team, zone, made = true, label = 1) => ({ team, label, zone, made, sure: true });
  const list = [
    shot('a', 'in'), shot('a', 'out'), shot('a', 'out', false), shot('a', 'ft'), shot('a', 'ft', false),
    shot('a', 'in', true, 2), shot('b', 'out'), shot('b', 'out', null), shot(null, 'out', true, null),
  ];
  const points = (rule) => { const { rows, totals: { a, b } } = shotStats(list, rule); return [rows.map((r) => r.points), a.points, b.points]; };
  assert.deepEqual(points(undefined), [[6, 2, 3], 8, 3]);
  assert.deepEqual(points(POINTS.normal), [[6, 2, 3], 8, 3]);
  assert.deepEqual(points(POINTS.three), [[4, 1, 2], 5, 2]);
});

test('rebounds, with those of the shooting team apart, and assists; also for players who never shot', () => {
  const shot = (who, made, credit) => ({ team: who && who[0], label: who && Number(who[1]), zone: 'in', made, sure: true, credit });
  const by = (kind, who, sure = true) => ({ kind, team: who && who[0], label: who && Number(who[1]), sure });
  const s = shotStats([
    shot('a1', false, by('reb', 'b2')), shot('a1', false, by('reb', 'a2')), shot('b1', false, by('reb', 'b2', false)), // 「？」も、いちばんありそうな人に数える
    shot('a1', true, by('ast', 'a2')), shot('b1', true, by('ast', null)), shot('b1', false, by('reb', null, false)), shot('b1', null, null),
    shot(null, false, by('reb', 'a2')), // 打った人が分からなければ、攻めか守りかも分からない
  ]);
  assert.deepEqual(s.rows.map((r) => [r.team + r.label, r.tries, r.reb, r.ast]), [
    ['a1', 3, [0, 0], 0], ['a2', 0, [2, 1], 1], ['b1', 3, [0, 0], 0], ['b2', 0, [2, 1], 0],
  ]);
  assert.deepEqual([s.totals.a.reb, s.totals.a.ast, s.totals.b.reb, s.totals.b.ast], [[2, 1], 1, [2, 1], 0]);
});

// ---------- 表の数字から、数えたシュートへ戻る ----------
const by = (kind, who, sure = true) => ({ kind, team: who && who[0], label: who && Number(who[1]), sure });
const PLAYS = [
  ['a1', 'in', true, by('ast', 'a2')], ['a1', 'in', false, by('reb', 'b2')], ['a1', 'out', true, by('ast', null)], ['a1', 'out', false, by('reb', 'a2', false)],
  ['a2', 'ft', true, null], ['a2', 'ft', false, by('reb', 'b1')], ['b1', 'out', false, by('reb', null, false)], ['b1', 'in', null, null],
  ['b2', 'in', true, by('ast', 'b1')], [null, 'in', false, by('reb', 'a2')],
].map(([who, zone, made, credit]) => ({ team: who && who[0], label: who && Number(who[1]), zone, made, sure: true, credit }));

test('every number of the table leads back to exactly the shots it counted', () => {
  const { rows, totals } = shotStats(PLAYS);
  const shown = {
    points: (r) => r.in[0] + r.out[0] + r.ft[0], shots: (r) => r.tries, rate: (r) => r.tries,
    in: (r) => r.in[1], out: (r) => r.out[1], ft: (r) => r.ft[1], reb: (r) => r.reb[0], ast: (r) => r.ast,
  };
  for (const row of [...rows, totals.a, totals.b]) {
    for (const [column, count] of Object.entries(shown)) {
      assert.equal(PLAYS.filter((s) => countedIn(s, row, column)).length, count(row), `${row.team}${row.label} ${column}`);
    }
  }
});

test('without a column, all shots of the player or the team are meant, also those with an unknown result', () => {
  const count = (team, label) => PLAYS.filter((s) => countedIn(s, { team, label })).length;
  assert.deepEqual([count('a', 1), count('b', 1), count('b', null), count('a', null)], [4, 2, 3, 6]);
});

// ---------- 入れたチームが、次もボールを持っている ----------
// plays：[入れたチーム, 次に持った人 [入ってから何秒後, 何秒間, チーム] の並び, シュートの違う所] → 「？」が付いたか
function doubted(...plays) {
  const shots = [], runs = [];
  plays.forEach(([team, next, change], i) => {
    const hit = 20 * (i + 1);
    shots.push({ id: `s${i}`, t: hit - 1, hit, team, label: 1, zone: 'in', made: true, sure: true, hand: false, ...change });
    for (const [after, long, who] of next) runs.push({ chain: { team: who }, t0: hit + after, t1: hit + after + long });
  });
  return doubtScorers(shots, runs).map((s) => !s.sure);
}
const USUAL = [['a', [[2.5, 2, 'b']]], ['b', [[3, 1, 'a']]]]; // ふつうは、入れられたチームのボールになる

test('a scorer is doubted when the same team has the ball next', () => {
  assert.deepEqual(doubted(...USUAL, ['a', [[2.9, 3, 'a']]]), [false, false, true]);
  assert.deepEqual(doubted(...USUAL, ['a', [[0.4, 3, 'a']]]), [false, false, true]); // 入ってすぐ拾って、そのまま持っている
});

test('only the first to hold the ball for a second, 1 to 5 seconds after the basket, counts', () => {
  for (const next of [[[2, 0.7, 'a']], [[0.3, 1.2, 'a']], [[5.5, 3, 'a']], [[2, 1.5, 'b'], [3.5, 3, 'a']], []]) {
    assert.deepEqual(doubted(...USUAL, ['a', next]), [false, false, false], JSON.stringify(next));
  }
  assert.deepEqual(doubted(...USUAL, ['a', [[1.2, 0.5, 'b'], [2, 2, 'a']]]), [false, false, true]);
});

test('free throws, misses and confirmed shots are not doubted', () => {
  for (const change of [{ zone: 'ft' }, { made: false }, { made: null }, { hand: true }]) {
    assert.deepEqual(doubted(...USUAL, ['a', [[2, 2, 'a']], change]), [false, false, false], JSON.stringify(change));
  }
});

test('nobody is doubted when the scoring team usually keeps the ball', () => {
  const keeps = ['b', [[2, 2, 'b']]];
  assert.deepEqual(doubted(keeps, keeps, keeps), [false, false, false]);
  assert.deepEqual(doubted(...USUAL, keeps, keeps), [false, false, false, false]);
  assert.deepEqual(doubted(...USUAL, USUAL[0], keeps, keeps), [false, false, false, true, true]);
  assert.deepEqual(doubted(keeps), [false]); // 1本だけでは、どちらの決まりか分からない
});

test('a shot that was already doubtful stays doubtful', () => {
  assert.deepEqual(doubted(['a', [[2, 2, 'b']], { sure: false }], ...USUAL), [true, false, false]);
});
