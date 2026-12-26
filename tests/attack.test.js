// どちらのチームが攻めているかを、並び方から見る計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { attackSide } from '../src/attack.js';

// people：[チーム, x, y か (秒) => [x, y]] の並び。1秒に3枚・sec 秒
function side(people, { sec = 4, hidden = [], unnumbered = [] } = {}) {
  const fps = 3, frames = Array.from({ length: sec * fps + 1 }, (_, i) => ({ t: i / fps }));
  const chains = people.map(([team, x, y], k) => {
    const at = frames.map((f) => (typeof x === 'function' ? x(f.t) : [x, y]));
    return { name: k, team, label: unnumbered.includes(k) ? null : k + 1, pts: frames.map((_, i) => ({ key: `${i}:${k}` })), sx: at.map((p) => p[0]), sy: at.map((p) => p[1]) };
  });
  const at = attackSide({ frames, fps }, { chains, visible: (c) => !hidden.includes(c.name) });
  return [-1, ...frames.map((f) => f.t), sec + 1].map(at); // 動画の外の時刻は、いちばん近い所と同じ
}
// 3対3。守る人は、それぞれの相手とリング（7.5, 1.575）の間にいる
const OUT = [[3, 6], [7.5, 9], [12, 6]], IN = [[4.4, 4.7], [7.5, 7.2], [10.6, 4.7]];
const five = (out, inn) => [...OUT.map((p) => [out, ...p]), ...IN.map((p) => [inn, ...p])];

test('the team farther from the ring attacks, whichever team it is', () => {
  assert.ok(side(five('a', 'b')).every((v) => v > 0.9));
  assert.ok(side(five('b', 'a')).every((v) => v < -0.9));
});

test('one attacker who got behind the defenders does not change it', () => {
  const people = five('a', 'b');
  people[0] = ['a', 7, 2.2]; // ゴール下へ走り込んだ人
  assert.ok(side(people).every((v) => v > 0.2));
});

test('opponents who are far from each other, or as far from the ring as each other, say nothing', () => {
  assert.ok(side([['a', 1, 12], ['b', 14, 3]]).every((v) => v === 0));
  assert.ok(side([['a', 4.5, 5], ['b', 10.5, 5]]).every((v) => Math.abs(v) < 0.05));
  assert.ok(side([['a', 4, 5]]).every((v) => v === 0));
  assert.ok(side([]).every((v) => v === 0));
  assert.equal(attackSide({ frames: [], fps: 3 }, { chains: [] })(1), 0);
});

test('someone cutting past the defender for a moment does not turn it around', () => {
  const people = five('a', 'b').slice(0, 1).concat([['b', 4.4, 4.7]]);
  people[0] = ['a', (t) => (t > 1.9 && t < 2.4 ? [6, 3] : [3, 6])]; // 2コマだけ、守る人より前に出た
  assert.ok(side(people).every((v) => v > 0.2));
});

test('people who are not counted as players are left out', () => {
  const wrong = [['ref', 7.5, 3], ['b', 7.5, 12], [null, 5, 3], ['b', 3, 7.2]];
  assert.ok(side([...five('a', 'b'), ...wrong], { hidden: [7], unnumbered: [9] }).every((v) => v > 0.9)); // 番号のない人は、コートの外の人など
});
