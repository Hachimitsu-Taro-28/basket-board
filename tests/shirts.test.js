// 背番号の手がかり（動画全体に出てくる番号と照らし合わせて、同じ人かを見分ける）のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { packDigits } from '../src/shirtReader.js';
import { cutTwins, findShirts, shirtOf, trimEnds, wornNumbers } from '../src/shirts.js';
import { buildTracks } from '../src/tracking.js';
import { unpackDigits } from '../src/shirtReader.js';

// number と読めた結果。sure は、その番号の自信
const read = (number, sure = 0.8) => {
  const [a, b] = number < 10 ? [10, number] : [Math.floor(number / 10), number % 10], p = Math.sqrt(sure);
  const spread = (n, k) => Array.from({ length: n }, (_, i) => (i === k ? p : (1 - p) / (n - 1)));
  return packDigits({ tens: spread(11, a), ones: spread(10, b), seen: 0.95 });
};
const RED_TEAM = [0.2, 2, 2], BLUE_TEAM = [2, 0.2, 2]; // 服の色と、赤・青・無効との食い違い
const seen = (bad, numbers) => numbers.map((n, i) => ({ fi: i, digits: unpackDigits(read(...[n].flat())), bad }));
const names = (list) => findShirts(list)?.names.map(({ team, number }) => team + number) ?? [];

test('finds the numbers each team wears and ignores rare misreadings', () => {
  const red = seen(RED_TEAM, [...Array(20).fill(7), ...Array(12).fill(8), [3, 0.5], [71, 0.4]]);
  const blue = seen(BLUE_TEAM, [...Array(15).fill(16), ...Array(15).fill(47)]);
  assert.deepEqual(names([...red, ...blue]).sort(), ['a7', 'a8', 'b16', 'b47']);
});

test('a half hidden number counts for the full number that is in play', () => {
  const list = seen(BLUE_TEAM, [...Array(20).fill(16), ...Array(8).fill(6), ...Array(20).fill(48)]);
  assert.deepEqual(names(list).sort(), ['b16', 'b48']);
  assert.equal(shirtOf(list.slice(20, 28), 'b', findShirts(list)).number, 16);
});

test('two players wearing 6 and 16 stay apart', () => {
  assert.deepEqual(names(seen(BLUE_TEAM, [...Array(20).fill(16), ...Array(15).fill(6)])).sort(), ['b16', 'b6']);
});

test('gives no numbers when there is nothing to tell people apart', () => {
  assert.equal(findShirts(seen(RED_TEAM, Array(30).fill(7))), null); // 1つだけ
  assert.equal(findShirts(seen(RED_TEAM, [7, 8, 9])), null); // 少なすぎる
  assert.equal(findShirts([{ fi: 0, digits: null, bad: RED_TEAM }]), null); // 前の版の解析結果
});

test('the number of one person is decided only when the readings agree', () => {
  const list = seen(RED_TEAM, [...Array(20).fill(7), ...Array(20).fill(8)]), shirts = findShirts(list);
  assert.equal(shirtOf(list.slice(0, 6), 'a', shirts).number, 7);
  assert.equal(shirtOf([...list.slice(0, 3), ...list.slice(20, 23)], 'a', shirts), null);
  assert.equal(shirtOf(list.slice(0, 6), 'b', shirts), null); // 反対のチームの番号としては使わない
});

const at = (...frames) => frames.map((fi) => ({ fi }));
const spans = (tracks) => tracks.map((pts) => `${pts[0].fi}-${pts[pts.length - 1].fi}`).sort();

test('a few stray boxes long before or after a person are cut off', () => {
  const body = Array.from({ length: 20 }, (_, i) => 20 + i);
  assert.deepEqual(spans(trimEnds([at(3, 6, ...body)], 3)), ['20-39', '3-6'].sort());
  assert.deepEqual(spans(trimEnds([at(...body, 50)], 3)), ['20-39', '50-50']);
  assert.deepEqual(spans(trimEnds([at(17, 18, ...body)], 3)), ['17-39']); // すぐ前にいただけ
  assert.deepEqual(spans(trimEnds([at(...body, ...body.map((f) => f + 40))], 3)), ['20-79']); // 長く見えなかっただけの人
});

test('two stretches of the same number that overlap a little are parted where the fewest boxes are lost', () => {
  const list = seen(RED_TEAM, [...Array(60).fill(7), ...Array(60).fill(8)]);
  list.forEach((d, i) => { d.fi = i % 60; });
  const seven = list.slice(0, 60), eight = list.slice(60), shirts = findShirts(list);
  const first = seven.slice(0, 30), second = [...seven.slice(31, 60)], stray = { ...seven[24], fi: 24 };
  shirts.of.set(stray, shirts.of.get(seven[24]));
  assert.deepEqual(spans(cutTwins([first, [stray, ...second], eight], shirts, () => 'a')), ['0-29', '0-59', '24-24', '31-59']);
  assert.deepEqual(spans(cutTwins([seven.slice(0, 40), seven.slice(10, 60), eight], shirts, () => 'a')), ['0-39', '0-59', '10-59']); // 長く重なっているときは、読み間違いかもしれないので切らない
});

// ---------- 服のとおりの番号 ----------
const times = (n, number) => Array(n).fill(number);
// people：それぞれの人の、枠ごとの読み（2 は「2」、12 は「12」）→ 決まった番号
function worn(...people) {
  const list = people.map((numbers) => seen(RED_TEAM, numbers));
  return wornNumbers(list.map((pts) => ({ pts, team: 'a' })), findShirts(list.flat()));
}

test('a thin 1 that is often missed is still part of the number', () => {
  const { numbers, worn: all } = worn([...times(12, 12), ...times(20, 2)], times(30, 7), times(30, 10));
  assert.deepEqual(numbers, [12, 7, 10]);
  assert.deepEqual(all, { a: [7, 10, 12], b: [] });
});

test('a single digit that is sometimes read twice stays a single digit', () => {
  const { numbers } = worn([...times(24, 4), ...times(10, 44)], times(30, 7), times(30, 10));
  assert.deepEqual(numbers, [4, 7, 10]);
});

test('a real 44 and a real 2 are not taken for a misread 4 and 12', () => {
  assert.deepEqual(worn([...times(30, 44), ...times(4, 4)], [...times(30, 2), ...times(1, 12)]).numbers, [44, 2]);
});

test('a number that hardly anybody wears is not in the list, and its wearer stays unknown or gets one that is', () => {
  const { worn: all } = worn(times(120, 7), times(120, 8), times(6, 35));
  assert.deepEqual(all.a, [7, 8]);
});

test('without readable shirts there are no numbers', () => {
  assert.deepEqual(wornNumbers([{ pts: [{}], team: 'a' }], null), { numbers: [null], worn: { a: [], b: [] } });
});

// ---------- つなぎ方と番号 ----------
const calibration = { videoToCourt: ({ x, y }) => ({ x: x / 100, y: y / 100 }) };
const RED = [50, 60, 40], BLUE = [40, 10, -50], teams = { a: [{ c: RED }], b: [{ c: BLUE }], ref: [] };
const box = (x, c, number) => ({ b: [x - 20, 500, x + 20, 600], s: 0.9, c, ...(number ? { n: read(number) } : {}) });
const label = (tr, fi, di) => { const c = tr.keyToChain.get(`${fi}:${di}`); return c.team + c.label; };

test('two teammates who meet and turn back keep their own numbers when their shirts can be read', () => {
  // 7番と8番が近づいて、同じ所で重なり、来た方へ戻る。動きだけなら、すれ違ったように見える
  const make = (numbers) => Array.from({ length: 40 }, (_, i) => {
    const gap = Math.abs(i - 20) * 25, dets = [box(740 - gap, RED, numbers && 7), box(760 + gap, RED, numbers && 8), box(1400, BLUE)];
    if (i === 20) dets.splice(1, 1); // 重なったコマは、枠が1つだけ
    return { t: i / 3, dets };
  });
  const run = (numbers) => buildTracks({ fps: 3, frames: make(numbers) }, calibration, teams, {});
  const read7 = run(true);
  assert.equal(label(read7, 30, 0), label(read7, 5, 0));
  assert.equal(label(read7, 30, 1), label(read7, 5, 1));
  const unread = run(false);
  assert.equal(label(unread, 30, 0), label(unread, 5, 1)); // 背番号がなければ、すれ違ったとみるのが自然
});

test('numbers read long before and long after a meeting still tell the two apart', () => {
  // 7番と8番が近づいて、重なり、来た方へ戻る。番号が読めるのは、離れているときの数コマだけ
  const frames = Array.from({ length: 81 }, (_, i) => {
    const gap = Math.min(20, Math.abs(i - 40)) * 25, clear = i % 6 === 0 && Math.abs(i - 40) > 21;
    const dets = [box(740 - gap, RED, clear && 7), box(760 + gap, RED, clear && 8), box(1400, BLUE)];
    if (i === 40) dets.splice(1, 1);
    return { t: i / 3, dets };
  });
  const tr = buildTracks({ fps: 3, frames }, calibration, teams, {});
  assert.equal(label(tr, 78, 0), label(tr, 2, 0));
  assert.equal(label(tr, 78, 1), label(tr, 2, 1));
});

test('a player who comes back after a long absence takes the same number as before when the shirt is the same', () => {
  // 7番と8番が同じころに出ていき、反対の順に、遠い所から戻る
  const frames = Array.from({ length: 90 }, (_, i) => {
    const dets = [box(200, RED, 9), box(1400, BLUE)];
    if (i < 30) dets.push(box(500, RED, 7), box(900, RED, 8));
    if (i >= 60) dets.push(box(500, RED, 8), box(900, RED, 7));
    return { t: i / 3, dets };
  });
  const tr = buildTracks({ fps: 3, frames }, calibration, teams, {});
  assert.equal(label(tr, 70, 3), label(tr, 10, 2));
  assert.equal(label(tr, 70, 2), label(tr, 10, 3));
});

// ---------- 作戦盤の番号 ----------
// 赤の7番と8番、番号のない青1人が、10秒立っている
const standing = () => ({ fps: 3, frames: Array.from({ length: 30 }, (_, i) => ({ t: i / 3, dets: [box(500, RED, 8), box(900, RED, 7), box(1400, BLUE)] })) });
const old = () => Array(30).fill('a1,a2,b1'); // 前の版で保存した番号
const shown = (tr) => [0, 1, 2].map((di) => label(tr, 10, di));

test('the numbers on the board are the shirt numbers, and 1 to 5 for a team without them', () => {
  const tr = buildTracks(standing(), calibration, teams, {});
  assert.deepEqual(shown(tr), ['a8', 'a7', 'b1']);
  assert.deepEqual(tr.shirts, { a: [7, 8], b: [] });
});

test('a file saved with the old numbers opens with the shirt numbers when nothing was corrected by hand', () => {
  assert.deepEqual(shown(buildTracks(standing(), calibration, teams, {}, old())), ['a8', 'a7', 'b1']);
  assert.deepEqual(shown(buildTracks(standing(), calibration, teams, {}, Array(30).fill('a1,a2,b3'))), ['a8', 'a7', 'b3']); // 背番号のないチームは、保存した番号のまま
});

test('a file saved with the old numbers and corrected by hand keeps the old numbers, also when it is saved again', () => {
  const edits = Object.fromEntries(standing().frames.map((_, i) => [`${i}:0`, { team: 'a', label: 2 }]));
  const tr = buildTracks(standing(), calibration, teams, edits, Array(30).fill('a2,a1,b1'));
  assert.deepEqual(shown(tr), ['a2', 'a1', 'b1']);
  assert.deepEqual(shown(buildTracks(standing(), calibration, teams, edits, JSON.parse(JSON.stringify(tr.numbers())))), ['a2', 'a1', 'b1']);
  assert.deepEqual(tr.shirts, { a: [], b: [] });
});

test('corrections made on shirt numbers are still there after saving and opening', () => {
  const first = buildTracks(standing(), calibration, teams, {});
  const edits = Object.fromEntries(first.renumber(first.keyToChain.get('10:0'), 47));
  const open = (saved) => shown(buildTracks(standing(), calibration, teams, edits, saved));
  assert.deepEqual(open(null), ['a47', 'a7', 'b1']);
  assert.deepEqual(open(JSON.parse(JSON.stringify(first.numbers()))), ['a47', 'a7', 'b1']);
});

test('one number is on the board only once: where the player is seen, not where the player is thought to be', () => {
  // 7番が1秒ほど見えなくなり、その間、遠い所に7番が見つかる
  const frames = Array.from({ length: 60 }, (_, i) => {
    const dets = [box(200, RED, 8), box(1400, BLUE)];
    if (i < 21 || i > 23) dets.push(box(500, RED, 7)); else dets.push(box(1200, RED, 7));
    return { t: i / 3, dets };
  });
  const tr = buildTracks({ fps: 3, frames }, calibration, teams, {});
  const sevens = tr.positionsAt(22 / 3).filter((p) => p.team === 'a' && p.label === 7);
  assert.deepEqual(sevens.map((p) => Math.round(p.x)), [12]);
});

test('the numbers to choose from are the shirts of the team and the numbers in use, or 1 to 12 without shirts', () => {
  const first = buildTracks(standing(), calibration, teams, {});
  assert.deepEqual(first.choices('a'), [7, 8]);
  assert.deepEqual(first.choices('b'), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const edits = Object.fromEntries(first.renumber(first.keyToChain.get('10:0'), 5));
  assert.deepEqual(buildTracks(standing(), calibration, teams, edits).choices('a'), [5, 7, 8]);
});

test('number 0 can be given by hand, saved and opened again', () => {
  const first = buildTracks(standing(), calibration, teams, {});
  const edits = Object.fromEntries(first.renumber(first.keyToChain.get('10:0'), 0));
  const again = buildTracks(standing(), calibration, teams, edits);
  assert.equal(again.keyToChain.get('10:0').label, 0);
  assert.deepEqual(again.choices('a'), [0, 7, 8]);
  assert.match(again.numbers().list[10], /a0/);
  assert.equal(buildTracks(standing(), calibration, teams, edits, again.numbers()).keyToChain.get('10:0').label, 0);
});
