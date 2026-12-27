// 試合のまとめ（印刷する1枚）のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { POINTS } from '../src/shots.js';
import { SHEET, summarySheet } from '../src/summary.js';

const shot = (team, label, made, zone = 'in', more = {}) => ({ team, label, made, zone, sure: true, x: 5, y: 5, ...more });
const lost = (team, label, credit = { kind: 'stl', team: null, label: null, sure: true }) => ({ team, label, lost: true, sure: true, credit });
const sheet = (plays, rule = POINTS.normal, part = null) => summarySheet({ plays, rule, part });
// 絵の中の文字 [{ x, y, text }]
const texts = (svg) => [...svg.matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*>([^<]*)<\/text>/g)].map(([, x, y, text]) => ({ x: +x, y: +y, text }));
const count = (svg, cls) => svg.split(`class="${cls}"`).length - 1;
// name で始まる行の文字（左から）
const row = (svg, name) => {
  const all = texts(svg), at = all.find((t) => t.text === name);
  return all.filter((t) => t.y === at.y && t.x > at.x).sort((p, q) => p.x - q.x).map((t) => t.text);
};

test('the sheet shows the score and the numbers of each player', () => {
  const svg = sheet([
    shot('a', 1, true, 'in', { credit: { kind: 'ast', team: 'a', label: 2 } }), shot('a', 1, false, 'out', { credit: { kind: 'reb', team: 'b', label: 3 } }),
    shot('b', 3, true, 'out'), lost('a', 2, { kind: 'stl', team: 'b', label: 3, sure: true }),
  ]);
  assert.deepEqual(row(svg, '赤1'), ['2', '1/2', '50%', '1/1', '0/1', '0', '0', '0', '0']);
  assert.deepEqual(row(svg, '赤2'), ['0', '–', '–', '–', '–', '0', '1', '0', '1']);
  assert.deepEqual(row(svg, '青3'), ['3', '1/1', '100%', '–', '1/1', '1', '0', '1', '0']);
  assert.deepEqual(row(svg, '赤 合計').slice(0, 2), ['2', '1/2']);
  assert.ok(texts(svg).some((t) => t.text === '2 – 3'));
});

test('three-on-three points and their column names', () => {
  const svg = sheet([shot('a', 1, true, 'out')], POINTS.three);
  assert.equal(row(svg, '赤1')[0], '2');
  assert.ok(texts(svg).some((t) => t.text === '1P'));
  assert.ok(!texts(svg).some((t) => t.text === '3P'));
});

test('free throws have a column only when there were some', () => {
  assert.ok(!texts(sheet([shot('a', 1, true)])).some((t) => t.text === 'FT'));
  assert.ok(texts(sheet([shot('a', 1, true, 'ft')])).some((t) => t.text === 'FT'));
});

test('the chart marks made and missed shots, not free throws, fouls, unknown results or lost balls', () => {
  const svg = sheet([
    shot('a', 1, true), shot('a', 1, true), shot('b', 1, false), shot('a', 1, true, 'ft'),
    shot('a', 1, false, 'in', { fouled: true }), shot('a', 1, null), shot('a', 2, true, 'in', { x: null, y: null }), { ...lost('b', 2), x: 3, y: 3 },
  ]);
  assert.deepEqual([count(svg, 'in'), count(svg, 'out')], [2, 1]);
});

test('what was not given to a player is on a line of the team', () => {
  assert.deepEqual(row(sheet([lost('b', null)]), '青 チーム').at(-1), '1');
});

test('it says how many scenes were not checked, and nothing when all are sure', () => {
  const svg = sheet([shot('a', 1, true, 'in', { sure: false }), shot('a', 1, false, 'in', { credit: { kind: 'reb', team: 'a', label: 1, sure: false } })]);
  assert.ok(texts(svg).some((t) => t.text.includes('まだ確かめていない所が2か所')));
  assert.ok(!texts(sheet([shot('a', 1, true)])).some((t) => t.text.includes('まだ')));
  // ボールを失った場面は、失った人と取った人の両方があやしくても1か所（画面の「残りの？」と同じ数え方）
  const both = { ...lost('a', 1, { kind: 'stl', team: 'b', label: 1, sure: false }), sure: false };
  assert.ok(texts(sheet([both])).some((t) => t.text.includes('所が1か所')));
});

test('the tables of two big teams still end above the space for notes', () => {
  const plays = ['a', 'b'].flatMap((team) => Array.from({ length: 12 }, (_, i) => shot(team, i + 1, true)));
  const all = texts(sheet(plays)), notes = all.find((t) => t.text === 'よかったこと');
  assert.ok(all.find((t) => t.text === '青 合計').y < notes.y - 4);
  const lines = all.filter((t) => /^[赤青]\d+$/.test(t.text)).map((t) => t.y).sort((p, q) => p - q);
  assert.equal(lines.length, 24);
  assert.ok(lines.every((y, i) => !i || y - lines[i - 1] > 3.5)); // 行が重ならない
  assert.ok(all.every((t) => t.x >= 0 && t.x <= SHEET.w && t.y >= 0 && t.y <= SHEET.h));
});

test('a team without any play still has its title and a chart', () => {
  const all = texts(sheet([shot('a', 1, true)]));
  assert.ok(all.some((t) => t.text.startsWith('青のシュート')));
});

test('a two-digit rebound total does not run into the free throws beside it', () => {
  const plays = Array.from({ length: 24 }, () => shot('a', 1, false, 'out', { credit: { kind: 'reb', team: 'a', label: 1, sure: true } }));
  const svg = sheet([...plays, ...Array.from({ length: 12 }, () => shot('a', 1, true, 'ft'))]);
  const y = texts(svg).find((t) => t.text === '赤 合計').y, at = (text) => texts(svg).find((t) => t.y === y && t.text === text).x;
  assert.ok(at('24(攻24)') - at('12/12') > 3.9 * 0.62 * 7); // 太字の数字1つは、文字の大きさの約0.62倍
});

test('the sheet says which part of the video was counted', () => {
  assert.ok(sheet([]).includes('動画から自動で数えたものです。'));
  assert.ok(sheet([], POINTS.normal, { from: 45, to: 105 }).includes('動画の0:45〜1:45を、自動で数えたものです。'));
});
