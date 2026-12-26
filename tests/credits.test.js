// リバウンドとアシストの計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withCredits } from '../src/credits.js';

const FPS = 3;
// 選手 "a1" など。どの時刻にもいて、枠の名前は "コマ:名前"
function people(names, hidden = []) {
  const chains = Object.fromEntries(names.map((name) => {
    const pts = Array.from({ length: 200 }, (_, i) => ({ key: `${i}:${name}`, t: i / FPS }));
    return [name, { team: name[0], label: Number(name[1]), pts }];
  }));
  return { chains, visible: (c) => !hidden.includes(c), keyToChain: new Map(Object.values(chains).flatMap((c) => c.pts.map((p) => [p.key, c]))) };
}
const TR = () => people(['a1', 'a2', 'a3', 'b1', 'b2']);
const at = (t, name) => `${Math.round(t * FPS)}:${name}`;

// t 秒に name が打ち、1秒後にリングへ届いたシュート
function shot(tr, t, name, more = {}) {
  const chain = tr.chains[name] ?? null, { team = null, label = null } = chain ?? {};
  return { id: `s${t}`, t, hit: t + 1, by: at(t, name), chain, team, label, zone: 'in', made: false, sure: true, hand: false, ...more };
}
// ボールを持っていた人 [名前, いつから, 最後に見えた時刻, 違う所]
const hold = (tr) => ([name, t0, last, more = {}]) => ({ chain: tr.chains[name], t0, t1: last + 1, last, firm: last - t0 >= 0.3, shot: false, ...more });
const released = (name, t0, t) => [name, t0, t, { shot: true, t1: t }];

const say = (c) => (c && `${c.team ? c.team + c.label : c.none ? 'なし' : ''}${c.sure ? '' : '？'}`);
// holds の順に持っていたときの、1本めのシュートの答え
function credits(shots, holds, tr = TR(), sideAt = undefined) {
  return withCredits(shots.map((s) => shot(tr, ...s)), holds.map(hold(tr)), tr, sideAt).map((s) => s.credit);
}
const first = (...args) => say(credits(...args)[0]);

// ---------- リバウンド ----------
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

test('nobody is known when no one is seen within 5 seconds, or before the next shot arrives', () => {
  assert.equal(first([[10, 'a1']], [['b2', 16, 18]]), 'b2？');
  assert.equal(first([[10, 'a1']], [['b2', 16.33, 18]]), '？');
  assert.equal(first([[10, 'a1']], []), '？');
  assert.equal(first([[10, 'a1'], [12, 'a2']], [['b2', 13.33, 15]]), '？'); // 13.33秒は、次のシュートのあと
});

test('someone who shoots right after a miss took the rebound', () => {
  assert.equal(first([[10, 'a1'], [12, 'a2']], [released('a1', 9, 10), released('a2', 12, 12)]), 'a2？');
  assert.equal(first([[10, 'a1'], [12, 'a2']], [released('a1', 9, 10), released('a2', 11.33, 12)]), 'a2');
});

test('the shooter is not taken for the rebounder when the release was set by hand between two frames', () => {
  const holds = [released('a1', 10.33, 10.33), ['b1', 11, 12]];
  assert.equal(first([[10.2, 'a1', { hit: 10.3 }]], holds), 'b1');
});

test('the team that attacks 4 seconds after the miss took the rebound', () => {
  const holds = [released('a1', 8, 10), ['b2', 12, 13], ['a2', 14, 15]]; // 11秒にリングへ届いた
  const seen = (value, list = holds) => say(credits([[10, 'a1']], list, TR(), (t) => (Math.abs(t - 15) < 0.01 ? value : 0))[0]);
  assert.equal(seen(-0.8), 'b2');
  assert.equal(seen(0.8), 'a2？'); // b2 は、触っただけか見間違い
  assert.equal(seen(0.8, holds.slice(0, 2)), 'b2？'); // 取ったのがだれかは、見えていない
  assert.equal(seen(0.8, [...holds.slice(0, 2), ['a2', 16.33, 17]]), 'b2？'); // 5秒より後
  assert.equal(seen(0.2), 'b2'); // どちらの攻めか、はっきりしない
});

test('when the next shot comes sooner, the team of its shooter took the rebound', () => {
  const holds = [released('a1', 8, 10), ['b2', 11.33, 12], released('a2', 13, 13)];
  const next = (name, more) => say(credits([[10, 'a1'], [13, name, more]], holds, TR(), () => -1)[0]); // 並び方は、次のシュートのあとのもの
  assert.equal(next('a2'), 'a2？');
  assert.equal(next('a2', { sure: false }), 'b2'); // 次に打った人が確かでなければ、使わない
  assert.equal(next('b1'), 'b2');
});

test('nothing to credit: unknown result, made free throw, free throw with another one to come, made shot of nobody', () => {
  const holds = [['b2', 12, 13]], ft = { zone: 'ft' };
  assert.deepEqual(credits([[10, 'a1', { made: null }]], holds), [null]);
  assert.deepEqual(credits([[10, 'a1', { ...ft, made: true }]], holds), [null]);
  assert.deepEqual(credits([[10, null, { made: true }]], [['a2', 5, 8]]), [null]); // だれの味方か、まだ分からない
  assert.equal(first([[10, null]], holds), 'b2');
  assert.deepEqual(credits([[10, 'a1', ft], [20, 'a1', ft]], [['b2', 12, 13], ['b1', 22, 23]]).map(say), [null, 'b1']);
  assert.equal(first([[10, 'a1', ft], [20, 'a2', ft]], holds), 'b2'); // 次に打つのが別の人なら、これが最後の1本
  assert.equal(first([[10, 'a1', ft], [45, 'a1', ft]], holds), 'b2'); // 間があけば、別のファウル
});

// ---------- アシスト ----------
const made = (t, name, more) => [t, name, { made: true, ...more }];

test('the last pass before a made shot is an assist when the shooter shot within 2 seconds', () => {
  const [c] = credits([made(10, 'a1')], [['a2', 5, 8], released('a1', 9, 10)]);
  assert.deepEqual([c.kind, c.team, c.label, c.t, c.none, c.sure, c.hand], ['ast', 'a', 2, 8, false, true, false]);
  assert.equal(first([made(10, 'a1')], [['a2', 5, 7.67], released('a1', 8, 10)]), 'a2');
  assert.equal(first([made(10, 'a1')], [['a2', 5, 7], released('a1', 7.67, 10)]), 'なし'); // 2秒より長く持ってから
});

test('an assist is doubtful when the pass itself was long before, and unknown when nobody was seen', () => {
  assert.equal(first([made(10, 'a1')], [['a2', 5, 7], released('a1', 10, 10)]), 'a2');
  assert.equal(first([made(10, 'a1')], [['a2', 5, 6.67], released('a1', 10, 10)]), 'a2？');
  assert.equal(first([made(10, 'a1')], [['a2', 1, 2.67], released('a1', 10, 10)]), '？');
  assert.equal(first([made(10, 'a1')], [released('a1', 10, 10)]), '？');
  assert.equal(first([made(10, 'a1')], []), '？');
});

test('no assist after a steal or after an own rebound; unknown when too much time went by', () => {
  assert.equal(first([made(10, 'a1')], [['b1', 5, 8], released('a1', 9, 10)]), 'なし');
  assert.equal(first([made(10, 'a1')], [['b1', 5, 6.67], released('a1', 9, 10)]), '？');
  // 7秒に打たれた前のシュート（8秒に届いた）を、自分で取って決めた
  assert.equal(say(credits([[7, 'a2'], made(10, 'a1')], [released('a2', 6, 7), released('a1', 9, 10)])[1]), 'なし');
  assert.equal(say(credits([[5, 'a2'], made(10, 'a1')], [released('a2', 4, 5), released('a1', 9, 10)])[1]), '？');
  assert.equal(first([made(10, 'a1')], [['a1', 4, 5], released('a1', 9, 10)]), '？'); // 自分が持っていたあとが見えていない
});

test('when the shooter is doubtful, so is the assist', () => {
  assert.equal(first([made(10, 'a1', { sure: false })], [['a2', 5, 8], released('a1', 9, 10)]), 'a2？');
  assert.equal(first([made(10, 'a1', { sure: false })], [released('a1', 5, 10)]), 'なし？');
});

// ---------- 手で選んだ答え ----------
test('what was chosen by hand comes first, also when it is nobody', () => {
  const holds = [released('a1', 9, 10), ['b2', 12, 13]];
  const [c] = credits([[10, 'a1', { reb: at(11.67, 'a3') }]], holds);
  assert.deepEqual([say(c), c.hand, Math.round(c.t * FPS)], ['a3', true, 35]);
  const [none] = credits([[10, 'a1', { reb: null }]], holds);
  assert.deepEqual([say(none), none.hand], ['なし', true]);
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
    const tr = TR(), list = [[10, 'a1', { reb: at(12, 'b2') }]];
    change(tr.chains.b2);
    assert.equal(first(list, [['b1', 12, 13]], tr), '？');
  }
  const tr = people(['a1', 'b2']);
  tr.visible = (c) => c !== tr.chains.b2;
  assert.equal(first([[10, 'a1', { reb: at(12, 'b2') }]], [], tr), '？');
});

test('a chosen assist is dropped when the shooter was changed to that player or to the other team', () => {
  const holds = [['b1', 5, 8], released('b2', 9, 10)], ast = at(8, 'a2');
  assert.equal(first([made(10, 'b2', { ast })], holds), 'b1');
  assert.equal(first([made(10, 'a2', { ast })], [['a3', 5, 8], released('a2', 9, 10)]), 'a3');
});
