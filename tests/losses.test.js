// ボールを失った場面（ターンオーバー）と、取った人（スティール）の計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addLoss, changeLoss, findLosses, withTeams } from '../src/losses.js';

const FPS = 3;
// 選手 "a1" など。どの時刻にもいて、枠の名前は "コマ:名前"
function people(hidden = []) {
  const chains = Object.fromEntries(['a1', 'a2', 'a3', 'b1', 'b2'].map((name) => {
    const pts = Array.from({ length: 120 }, (_, i) => ({ key: `${i}:${name}`, t: i / FPS }));
    return [name, { team: name[0], label: Number(name[1]), pts, sx: pts.map((p) => p.t), sy: pts.map(() => Number(name[1])) }];
  }));
  return { chains, visible: (c) => !hidden.includes(c.team + c.label), keyToChain: new Map(Object.values(chains).flatMap((c) => c.pts.map((p) => [p.key, c]))) };
}
const at = (t, name) => `${Math.round(t * FPS)}:${name}`;

// touches：ボールに触れていた様子 [名前, いつから, いつまで, 強さ]　holds：持っていた人 [名前, いつから, 最後に見えた時刻]
function losses(attack, { touches = [], holds = [], tr = people() } = {}, next = {}) {
  const touching = (i) => touches.filter(([, from, to]) => i / FPS > from - 0.01 && i / FPS < to + 0.01).map(([name, , , v = 2]) => [tr.chains[name], v]);
  const runs = holds.map(([name, t0, last]) => ({ chain: tr.chains[name], t0, last }));
  return findLosses([{ team: 'a', t0: 0, t1: 9, end: 'lost', held: 8, taken: 10, shots: [], ...attack }, { team: 'b', t0: 9, t1: 20, end: 'in', shots: [], ...next }], { runs, touching }, tr, FPS);
}
const say = (c) => (c.none ? 'なし' : c.label == null ? '' : c.team + c.label) + (c.sure ? '' : '？');
const both = (...args) => { const [l] = losses(...args); return `${say(l)}→${say(l.credit)}`; };

test('the last to touch the ball lost it, and the first opponent to touch it took it, both to be confirmed', () => {
  const touches = [['a1', 5, 7, 3], ['a2', 8.33, 9], ['b2', 9.33, 9.66], ['b1', 10, 12]], [loss] = losses({}, { touches });
  assert.equal(`${say(loss)}→${say(loss.credit)}`, 'a2？→b2？');
  assert.deepEqual([loss.lost, loss.team, loss.t, loss.by, loss.hand, loss.credit.kind], [true, 'a', 9, at(9, 'a2'), false, 'stl']);
  assert.equal(Math.round(loss.credit.t * FPS), 28); // 取ったのは 9.33 秒
  assert.ok(loss.hit > loss.t);
  assert.deepEqual([loss.x, loss.y], [9, 2]); // 失った人が、そのときいた所
  assert.equal(loss.attack.held, 8); // どの攻撃を終わらせたか
});

test('without a touch in the last moments, the last holder lost it', () => {
  assert.equal(both({}, { holds: [['a3', 2, 5.33], ['a1', 6, 6.33], ['b1', 10, 12]] }), 'a1？→b1？');
  assert.equal(both({}), '？→？'); // だれも見えなかった
  const before = { t0: 5 }, [loss] = losses(before, { holds: [['a3', 2, 4]], touches: [['a2', 4, 4.33], ['b2', 9, 9.33]] });
  assert.equal(`${say(loss)}→${say(loss.credit)}`, '？→b2？'); // この攻撃より前に持っていた人は、関係ない
  assert.deepEqual([loss.team, loss.by, loss.t, loss.x], ['a', null, 9, null]); // 失った人が分からなければ、取った時刻にする
});

test('whoever touched it only before the last shot of the attack did not lose it', () => {
  const shots = [{ t: 7.3, hit: 8.3 }]; // 打って外れ、味方の a2 が取ったあとに失った
  assert.equal(both({ shots, held: 9 }, { touches: [['a1', 7, 8, 9], ['a2', 8.66, 9], ['b1', 10, 12]] }), 'a2？→b1？');
});

test('the loser is not looked for after the next attack has already gone on', () => {
  const touches = [['a1', 7, 8], ['a2', 9, 9.66, 9]], seen = { touches }, lost = { taken: null };
  assert.equal(both(lost, seen), 'a2？→なし？');
  assert.equal(both(lost, seen, { shots: [{ t: 9, hit: 10 }] }), 'a1？→なし？'); // 相手が、もう打った
  assert.equal(both(lost, seen, { end: 'lost', mark: { id: 'u1', t: 9.1, team: 'b', by: null } }), 'a1？→なし？'); // 相手が、もう失ったと決めてある
});

test('nobody took it when the other team is not seen with the ball within 5 seconds', () => {
  assert.equal(both({ taken: 14 }, { holds: [['a1', 6, 8], ['b1', 14, 15]] }), 'a1？→なし？');
  assert.equal(both({ taken: null }, { holds: [['a1', 6, 8]] }), 'a1？→なし？');
});

test('attacks that did not end with a lost ball are left out', () => {
  assert.deepEqual(losses({ end: 'out' }), []);
});

test('two lost balls never share a name', () => {
  const tr = people(), runs = [], touching = () => [];
  const mark = { id: 't24', t: 6, team: 'a', by: at(6, 'a1'), sure: true }; // 前に t24 として見つけたものを、6秒に直した
  const list = findLosses([{ team: 'a', t0: 0, t1: 6, end: 'lost', held: 6, taken: 7, mark, shots: [] }, { team: 'b', t0: 7, t1: 8, end: 'lost', held: 8, taken: 9, shots: [] }], { runs, touching }, tr, FPS);
  assert.equal(new Set(list.map((l) => l.id)).size, 2);
  assert.equal(list[0].id, 't24');
});

test('answers given by hand are kept as they are', () => {
  const touches = [['a1', 7, 8], ['b1', 10, 12]], hand = (record) => both({ mark: { id: 't24', t: 8, team: 'a', ...record } }, { touches });
  assert.equal(hand({ by: at(8, 'a2'), sure: true }), 'a2→b1？');
  assert.equal(hand({ by: at(8, 'a2'), sure: true, stl: at(10, 'b2') }), 'a2→b2');
  assert.equal(hand({ by: at(8, 'a1'), sure: false, stl: null }), 'a1？→なし');
  const [loss] = losses({ mark: { id: 'u1', t: 8.1, team: 'a', by: at(8, 'a2'), sure: true } });
  assert.deepEqual([loss.id, loss.t, loss.hand], ['u1', 8.1, true]);
});

test('someone who is no longer a player of that team has to be chosen again', () => {
  const mark = { id: 'u1', t: 8, team: 'a', by: at(8, 'a2'), sure: true, stl: at(10, 'b2') };
  assert.equal(both({ mark }, { tr: people(['a2', 'b2']) }), '？→？');
  assert.equal(both({ mark: { ...mark, stl: at(10, 'a1') } }), 'a2→？'); // 同じチームの人は、取った人ではない
});

// ---------- 直した記録 ----------
test('the team of a record follows the player, and stays when the player is gone', () => {
  const saved = [{ id: 'u1', t: 8, team: 'a', by: at(8, 'b1') }, { id: 'u2', t: 9, team: 'a', by: at(8, 'b2') }, { id: 'u3', t: 9, team: 'a', by: null }];
  assert.deepEqual(withTeams(saved, people(['b2'])).map((r) => r.team), ['b', 'a', 'a']);
});

test('correcting a lost ball keeps what was seen then, and taking back one added by hand removes it', () => {
  const [found] = losses({}, { touches: [['a1', 7, 8], ['b1', 10, 12]] });
  const once = changeLoss([], found, { sure: true });
  assert.deepEqual(once, [{ id: found.id, t: found.t, team: 'a', by: found.by, sure: true, found: true }]);
  const twice = changeLoss(once, { ...found, sure: true }, { stl: null });
  assert.deepEqual(twice, [{ ...once[0], stl: null }]);
  assert.deepEqual(changeLoss(twice, found, { off: true }), [{ ...twice[0], off: true, from: 0 }]); // この攻撃の始まりから、失っていない

  const { id, saved } = addLoss(once, { t: 12, team: 'b', by: at(12, 'b1') });
  assert.deepEqual(saved[1], { id, t: 12, team: 'b', by: at(12, 'b1'), sure: true });
  assert.notEqual(addLoss(saved, { t: 13, team: 'b', by: null }).id, id);
  assert.deepEqual(changeLoss(saved, { id }, { off: true }), once);
});

test('a ball lost by a hidden player is placed between where they were seen before and after', () => {
  const tr = people(), c = tr.chains.a2, keep = c.pts.map(({ t }) => t <= 5 || t >= 9);
  for (const k of ['pts', 'sx', 'sy']) c[k] = c[k].filter((_, i) => keep[i]);
  const [loss] = losses({ mark: { id: 'u1', t: 7, team: 'a', by: at(5, 'a2'), sure: true } }, { tr });
  assert.deepEqual([loss.label, loss.t, Math.round(loss.x * 10) / 10, loss.y], [2, 7, 7, 2]);
});
