// シュートの直した記録・場所・集計のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POINTS, addShot, changeShot, choicesAt, countedIn, isUnsure, mergeShots, shotStats, zoneAt } from '../src/shots.js';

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

// ---------- 見えていない選手 ----------
// from〜to 秒の間、相手と重なって見つからなかった人
function unseen(chain, from, to) {
  const keep = chain.pts.map(({ t }) => t <= from || t >= to);
  return { ...chain, ...Object.fromEntries(['pts', 'sx', 'sy'].map((k) => [k, chain[k].filter((_, i) => keep[i])])) };
}
const walk = Array.from({ length: 60 }, (_, i) => [7.5, 3 + i * 0.2]); // 1秒に0.6mずつ、リングから離れていく

test('a player hidden at the moment of the shot can still be chosen by number', () => {
  const hidden = unseen(player(0, { path: walk }), 5, 7), seen = player(1), other = player(2, { team: 'b', label: 3 });
  const gone = player(3, { label: 4, n: 6 }), late = player(4, { label: 5, from: 45 }), ref = player(5, { team: 'ref', label: null });
  const list = choicesAt(track([seen, hidden, other, gone, late, ref]), 6.1);
  assert.deepEqual(list.map(({ team, label }) => team + label), ['a1', 'a2', 'a4', 'a5', 'b3']); // チームと番号の順
  assert.deepEqual(list.map(({ chain, key }) => [chain, key].join()), [[hidden, '21:0'], [seen, '18:1'], [gone, '5:3'], [late, '45:4'], [other, '18:2']].map((q) => q.join())); // いちばん近い時刻の枠
  assert.deepEqual(choicesAt(track([seen, gone, late]), 13).map((q) => q.label), [2, 5]); // ずっと前に見えなくなった人は出さない
});

test('the same number found twice is offered once, as the nearer one', () => {
  const before = player(0, { n: 12 }), after = player(1, { label: 1, from: 30 });
  assert.deepEqual(choicesAt(track([before, after]), 9).map(({ key }) => key), ['30:1']);
  assert.deepEqual(choicesAt(track([before, after], [after]), 9).map(({ key }) => key), ['11:0']); // 見間違いの人は選べない
});

test('a shot by a hidden player is placed between where they were seen before and after', () => {
  const tr = track([unseen(player(0, { path: walk }), 7, 11)]), [{ key }] = choicesAt(tr, 9.2);
  const [s] = mergeShots([], addShot([], { t: 9.2, by: key }).saved, tr);
  assert.equal(s.team + s.label, 'a1');
  assert.ok(Math.abs(s.y - (3 + 9.2 * 0.6)) < 0.01, `${s.y}`);
  assert.equal(s.zone, 'out'); // 見えなくなる前（7.2m）は3P線の内、打った所（8.5m）は外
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

test('the team that took a missed shot is known once the rebound was chosen by hand', () => {
  const tr = TWO(), found = [auto('s4', 1, '3:0')], [s] = mergeShots(found, [], tr);
  const taker = (change, tracking = tr) => mergeShots(found, changeShot([], s, change), tracking)[0].taker;
  assert.equal(s.taker, null);
  assert.deepEqual([taker({ reb: '8:1' }), taker({ reb: 'a' }), taker({ reb: null })], ['b', 'a', null]);
  assert.equal(taker({ reb: 'b', made: true }), null);
  assert.equal(taker({ reb: '8:1' }, track(tr.chains, [tr.chains[1]])), null); // 選んだ人が、あとで選手でなくなった
  assert.equal(taker({ reb: 'b', foul: true }), null); // ファウルなら、リバウンドはない
});

// ---------- 打つときのファウル ----------
// 打った時刻と人（"a1"・"b3"・番号のない "a?"）の並び → ファウルされたシュートか
function fouls(...shots) {
  const who = ['a1', 'b3', 'a2', 'a?'], long = (name, k) => player(k, { team: name[0], label: name[1] === '?' ? null : Number(name[1]), n: 200 });
  const found = shots.map(([t, name, more], i) => auto(`s${i}`, t, `${Math.round(t * FPS)}:${who.indexOf(name)}`, more));
  return mergeShots(found, [], track(who.map(long))).map((s) => s.fouled);
}
const FT = { zone: 'ft' };

test('a missed shot followed by a free throw of the same player was fouled', () => {
  assert.deepEqual(fouls([1, 'a1'], [15, 'a1', FT], [20, 'a1', FT]), [true, false, false]);
  assert.deepEqual(fouls([1, 'a1'], [31, 'a1', FT]), [true, false]);
  assert.deepEqual(fouls([1, 'a1'], [31.3, 'a1', FT]), [false, false]); // 間があけば、別のファウル
  assert.deepEqual(fouls([1, 'a1', { made: true }], [15, 'a1', FT]), [false, false]); // 入ったうえでの1本
  assert.deepEqual(fouls([1, 'a1', { made: null }], [15, 'a1', FT]), [false, false]);
});

test('a miss is just a miss when someone else shoots the free throw, or shoots before it', () => {
  assert.deepEqual(fouls([1, 'a1'], [15, 'a2', FT]), [false, false]);
  assert.deepEqual(fouls([1, 'a1'], [15, 'b3', FT]), [false, false]);
  assert.deepEqual(fouls([1, 'a1'], [3, 'a1'], [15, 'a1', FT]), [false, true, false]);
  assert.deepEqual(fouls([1, 'a?'], [15, 'a?', FT]), [false, false]); // だれか分からない人どうし
});

test('whether a shot was fouled can be chosen by hand', () => {
  const tr = track([player(0, { n: 100 })]), found = [auto('s4', 1, '3:0'), auto('s45', 15, '45:0', FT)];
  const after = (saved) => mergeShots(found, saved, tr).map((s) => s.fouled);
  const [first, throwing] = mergeShots(found, [], tr);
  assert.deepEqual(after(changeShot([], first, { foul: false })), [false, false]);
  let saved = changeShot([], throwing, { off: true });
  assert.deepEqual(after(saved), [false]);
  saved = changeShot(saved, first, { foul: true });
  assert.deepEqual(after(JSON.parse(JSON.stringify(saved))), [true]); // 保存して開き直しても
  assert.deepEqual(after(changeShot(saved, mergeShots(found, saved, tr)[0], { made: true })), [false]);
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
  const others = { reb: [0, 0], ast: 0, stl: 0, to: 0 };
  assert.deepEqual(s.rows, [
    { team: 'a', label: 1, points: 2, made: 1, tries: 2, in: [1, 2], out: [0, 0], ft: [0, 0], ...others },
    { team: 'a', label: 7, points: 1, made: 0, tries: 0, in: [0, 0], out: [0, 0], ft: [1, 2], ...others },
    { team: 'b', label: 3, points: 3, made: 1, tries: 1, in: [0, 0], out: [1, 1], ft: [0, 0], ...others },
  ]);
  assert.deepEqual(s.totals, {
    a: { team: 'a', label: undefined, points: 3, made: 1, tries: 2, in: [1, 2], out: [0, 0], ft: [1, 2], ...others },
    b: { team: 'b', label: undefined, points: 3, made: 1, tries: 1, in: [0, 0], out: [1, 1], ft: [0, 0], ...others },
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

test('a fouled shot is no try; the assist of its free throws still counts', () => {
  const shot = (zone, credit) => ({ team: 'a', label: 1, zone, made: false, fouled: true, sure: true, credit });
  const s = shotStats([shot('in', { kind: 'ast', team: 'a', label: 2, sure: true }), shot('out', null)]);
  assert.deepEqual(s.rows.map((r) => [r.label, r.tries, r.in, r.out, r.ast]), [[2, 0, [0, 0], [0, 0], 1]]);
  assert.deepEqual([s.totals.a.tries, s.totals.a.ast], [0, 1]);
});

// ボールを失った場面。who が失い、taker が取った（null は、だれか分からない）
const loss = (who, taker) => ({ lost: true, team: who[0], label: who[1] ? Number(who[1]) : null, sure: false, credit: { kind: 'stl', team: taker && taker[0], label: taker && Number(taker[1]), sure: false } });

test('lost balls and steals; when nobody knows who lost it, the row of the team itself has it', () => {
  const s = shotStats([loss('a1', 'b2'), loss('a1', null), loss('a', 'b2'), loss('b3', 'a2')]);
  assert.deepEqual(s.rows.map((r) => [r.team + r.label, r.to, r.stl, r.tries]), [['a1', 2, 0, 0], ['a2', 0, 1, 0], ['anull', 1, 0, 0], ['b2', 0, 2, 0], ['b3', 1, 0, 0]]);
  assert.deepEqual([s.totals.a.to, s.totals.a.stl, s.totals.b.to, s.totals.b.stl], [3, 1, 1, 2]);
});

test('a team rebound goes to the row of the team itself, after its players', () => {
  const shot = (who, team) => ({ team: who[0], label: Number(who[1]), zone: 'in', made: false, sure: true, credit: { kind: 'reb', team, label: null, sure: true } });
  const s = shotStats([shot('b1', 'b'), shot('b1', 'a'), shot('a9', 'a'), shot('a9', 'a')]);
  assert.deepEqual(s.rows.map((r) => [r.team + r.label, r.tries, r.reb]), [['a9', 2, [0, 0]], ['anull', 0, [3, 2]], ['b1', 2, [0, 0]], ['bnull', 0, [1, 1]]]);
  assert.deepEqual([s.totals.a.reb, s.totals.b.reb], [[3, 2], [1, 1]]);
});

// ---------- 表の数字から、数えたシュートへ戻る ----------
const by = (kind, who, sure = true) => ({ kind, team: who && who[0], label: who && Number(who[1]), sure });
const PLAYS = [
  ['a1', 'in', true, by('ast', 'a2')], ['a1', 'in', false, by('reb', 'b2')], ['a1', 'out', true, by('ast', null)], ['a1', 'out', false, by('reb', 'a2', false)],
  ['a2', 'ft', true, null], ['a2', 'ft', false, by('reb', 'b1')], ['b1', 'out', false, by('reb', null, false)], ['b1', 'in', null, null],
  ['b2', 'in', true, by('ast', 'b1')], [null, 'in', false, by('reb', 'a2')], ['b1', 'in', false, { kind: 'reb', team: 'a', label: null, sure: true }],
  ['b1', 'in', false, by('ast', 'b2'), true], ['b1', 'out', false, null, true],
].map(([who, zone, made, credit, fouled = false]) => ({ team: who && who[0], label: who && Number(who[1]), zone, made, fouled, sure: true, credit }))
  .concat(loss('a1', 'b2'), loss('a', 'b1'), loss('b2', null));

test('every number of the table leads back to exactly the shots and lost balls it counted', () => {
  const { rows, totals } = shotStats(PLAYS);
  const shown = {
    points: (r) => r.in[0] + r.out[0] + r.ft[0], shots: (r) => r.tries, rate: (r) => r.tries,
    in: (r) => r.in[1], out: (r) => r.out[1], ft: (r) => r.ft[1], reb: (r) => r.reb[0], ast: (r) => r.ast, stl: (r) => r.stl, to: (r) => r.to,
  };
  for (const row of [...rows, totals.a, totals.b]) {
    for (const [column, count] of Object.entries(shown)) {
      assert.equal(PLAYS.filter((s) => countedIn(s, row, column)).length, count(row), `${row.team}${row.label} ${column}`);
    }
  }
});

test('without a column, all shots and lost balls of the player or the team are meant, also shots with an unknown result', () => {
  const count = (team, label) => PLAYS.filter((s) => countedIn(s, { team, label })).length;
  assert.deepEqual([count('a', 1), count('b', 1), count('b'), count('a'), count('a', null)], [5, 5, 7, 8, 1]); // label が null：だれか分からないもの
});
