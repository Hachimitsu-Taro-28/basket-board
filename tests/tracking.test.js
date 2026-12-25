// 追跡：バスケ専用AIが「審判」と見分けた人の扱いのテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTracks } from '../src/tracking.js';

const calibration = { videoToCourt: ({ x, y }) => ({ x: x / 100, y: y / 100 }) };
const RED = [50, 60, 40], BLUE = [40, 10, -50];
const teams = { a: [{ c: RED }], b: [{ c: BLUE }], ref: [] };
// 赤い服の人が1人、同じ所に立っている。refs：審判と言われたコマ
function run(refs, edits = {}, n = 9) {
  const frames = Array.from({ length: n }, (_, i) => ({ t: i / 3, dets: [{ b: [480, 500, 520, 600], s: 0.9, c: RED, ...(refs.includes(i) ? { r: 1 } : {}) }] }));
  return buildTracks({ fps: 3, frames }, calibration, teams, edits).chains;
}
const all = [0, 1, 2, 3, 4, 5, 6, 7, 8];

test('a person the AI calls a referee is ignored even in a team colour', () => {
  assert.deepEqual(run(all).map((c) => c.team), ['ref']);
});

test('a player called a referee in a few frames stays one player', () => {
  const chains = run([3, 6]);
  assert.deepEqual(chains.map((c) => [c.team, c.pts.length]), [['a', 9]]);
});

test('a referee can be put back into a team by hand', () => {
  const edits = Object.fromEntries(all.map((i) => [`${i}:0`, { team: 'a' }]));
  assert.deepEqual(run(all, edits).map((c) => c.team), ['a']);
});

// ---------- 1チーム5人まで ----------
// 横に1列に並んだ人たち。colors：それぞれの服の色
const line = (colors, n = 6) => Array.from({ length: n }, (_, i) => ({ t: i / 3, dets: colors.map((c, k) => ({ b: [80 + k * 130, 500, 120 + k * 130, 600], s: 0.9, ...(c.p ? c : { c }) })) }));
const count = (colors) => {
  const out = { a: 0, b: 0, ref: 0, none: 0 };
  for (const p of buildTracks({ fps: 3, frames: line(colors) }, calibration, teams, {}).positionsAt(1)) out[p.team]++;
  return out;
};
const UNSURE = { c: RED, p: [[...RED, 52], [...BLUE, 48]] }; // 赤と青が半分ずつ混ざって見える人（少し赤が多い）

test('the sixth unclear player goes to the team that has room', () => {
  assert.deepEqual(count([RED, RED, RED, RED, RED, UNSURE, BLUE, BLUE]), { a: 5, b: 3, ref: 0, none: 0 });
});

test('six clearly red players stay red (drills with many players)', () => {
  assert.equal(count([RED, RED, RED, RED, RED, RED, BLUE]).a, 6);
});

test('an unclear player is left alone while the team has five or fewer', () => {
  assert.equal(count([RED, RED, RED, RED, UNSURE, BLUE]).a, 5);
});

test('a hidden player is not drawn as a sixth marker, but is drawn when there is room', () => {
  const shown = (reds) => {
    const frames = line([...Array(reds).fill(RED), BLUE], 8);
    frames[3].dets.splice(0, 1); // 左端の赤い人が1コマだけ隠れる
    const p = buildTracks({ fps: 3, frames }, calibration, teams, {}).positionsAt(1);
    return p.filter((q) => q.team === 'a').length;
  };
  assert.equal(shown(5), 5);
  assert.equal(shown(6), 5);
});

test('a player found again just after another left takes that number, not a sixth', () => {
  // 5人のうち1人が消え、次のコマに遠く離れた所で別の1人が見つかる
  const frames = line([RED, RED, RED, RED, RED], 12);
  frames.forEach((f, i) => { if (i >= 6) { f.dets[4].b = [1380, 1200, 1420, 1300]; } });
  const labels = buildTracks({ fps: 3, frames }, calibration, teams, {}).chains.map((c) => c.label).sort();
  assert.deepEqual(labels, [1, 2, 3, 4, 5, 5]);
});

// ---------- 重なったときに、印が入れ替わらない ----------
// 選手ごとの道筋（コマ → {x, y（メートル）, c, c2 …}。見えないコマは null）から、解析結果を作る。keys[i] は i 人目の枠
const WHITE = [92, 0, 3], BLACK = [15, 0, 0];
function scene(people, n) {
  const keys = people.map(() => []);
  const frames = Array.from({ length: n }, (_, fi) => {
    const dets = [];
    people.forEach((path, i) => {
      const p = path(fi);
      if (!p) return;
      const { x, y, c = RED, ...rest } = p;
      keys[i].push(`${fi}:${dets.length}`);
      dets.push({ b: [x * 100 - 20, y * 100 - 100, x * 100 + 20, y * 100], s: 0.9, c, ...rest });
    });
    return { t: fi / 3, dets };
  });
  return { result: { fps: 3, frames }, keys };
}
// i 人目の枠に付いた印（途中で変われば2つ以上になる）
const marks = (tr, keys) => [...new Set(keys.map((k) => { const c = tr.keyToChain.get(k); return c ? c.team + c.label : '-'; }))];

test('two teammates who start running together keep their own marks', () => {
  const run = (x0) => (f) => ({ x: x0 + Math.max(0, f - 5) * 0.95, y: 5 });
  const { result, keys } = scene([run(3), run(4)], 12);
  const tr = buildTracks(result, calibration, teams, {});
  const [first, second] = keys.map((k) => marks(tr, k));
  assert.equal(first.length, 1);
  assert.equal(second.length, 1);
  assert.notDeepEqual(first, second);
});

test('a player standing behind an opponent is still the same player while the opponent covers the shirt', () => {
  // 赤い人の前に青い人が5コマ立ち、その間は赤い人の胴体に青い服が写る
  const covered = (f) => f >= 5 && f < 10;
  const { result, keys } = scene([
    (f) => ({ x: 5, y: 5, c: covered(f) ? BLUE : RED }),
    (f) => ({ x: covered(f) ? 5.1 : 9, y: 5.25, c: BLUE }),
  ], 15);
  assert.deepEqual(marks(buildTracks(result, calibration, teams, {}), keys[0]), ['a1']);
});

test('a player whose feet suddenly appear three metres away (hidden feet) stays one player', () => {
  const { result, keys } = scene([(f) => ({ x: 5, y: f < 8 ? 5 : 8.3 }), () => ({ x: 9, y: 5, c: BLUE })], 16);
  const tr = buildTracks(result, calibration, teams, {});
  assert.equal(new Set(keys[0].map((k) => tr.keyToChain.get(k))).size, 1);
});

test('a player lost for a long time gets the old number back, not the number of someone who left', () => {
  const { result, keys } = scene([
    (f) => (f < 20 ? { x: 2, y: 3 } : null), // 赤1：途中で画面から出る
    (f) => (f < 10 || f > 28 ? { x: 11, y: 9 } : null), // 赤2：6秒間見つからず、同じ所でまた見つかる
  ], 40);
  const tr = buildTracks(result, calibration, teams, {});
  assert.deepEqual(keys.map((k) => marks(tr, k)), [['a1'], ['a2']]);
});

test('a player hidden for three seconds comes back as the same player', () => {
  const { result, keys } = scene([
    (f) => (f > 5 && f < 14 ? null : { x: 5, y: 5 }),
    (f) => ({ x: 5, y: 5.3, c: BLUE }),
  ], 20);
  const tr = buildTracks(result, calibration, teams, {});
  assert.equal(new Set(keys[0].map((k) => tr.keyToChain.get(k))).size, 1);
});

test('teammates who meet and turn back are told apart by their shorts', () => {
  // 左右から近づき、真ん中で1人が隠れ、2人とも来た方へ戻る。動きだけなら、すれ違ったように見える
  const back = (x0, dir, c2, hide) => (f) => (f === hide ? null : { x: x0 + dir * 0.5 * Math.max(0, 4 - Math.abs(f - 20)), y: 5, c2 });
  const { result, keys } = scene([back(3, 1, WHITE, -1), back(7, -1, BLACK, 20)], 41);
  const tr = buildTracks(result, calibration, teams, {});
  const [left, right] = keys.map((k) => marks(tr, k));
  assert.equal(left.length, 1);
  assert.equal(right.length, 1);
});

test('the colour of a team in the shade is learned from players seen in both light and shade', () => {
  const SHADE = [22, 25, 12]; // 影に入った赤。登録した赤とは違って見える
  const wear = (c) => ({ c, c2: c, p: [[...c, 100]], p2: [[...c, 100]] });
  const walk = (y, lit, dark) => (f) => ({ x: 2 + f * 0.5, y, ...wear(f < 10 ? lit : dark) });
  const { result, keys } = scene([
    walk(2, RED, SHADE), walk(4, RED, SHADE), walk(6, BLUE, BLUE), walk(8, BLUE, BLUE),
    () => ({ x: 12, y: 11, ...wear(SHADE) }), // ずっと影にいる赤い人
  ], 20);
  const reg = { a: [wear(RED)], b: [wear(BLUE)], ref: [] };
  assert.equal(marks(buildTracks(result, calibration, reg, {}), keys[4])[0][0], 'a');
});

// ---------- 手直しと、色が分からないとき ----------
test('a hand correction on a few boxes does not split the player or change the others', () => {
  const { result, keys } = scene([(f) => ({ x: 4 + f * 0.1, y: 5 }), (f) => ({ x: 9, y: 5 + f * 0.1, c: BLUE })], 15);
  const edits = Object.fromEntries(keys[0].slice(6, 8).map((k) => [k, { team: 'ref' }])); // 前の版で、2コマだけ別の人として「無効」にした記録
  const tr = buildTracks(result, calibration, teams, edits);
  assert.deepEqual(keys.map((k) => marks(tr, k)), [['a1'], ['b1']]);
});

test('a hand correction on the whole player is always followed', () => {
  const { result, keys } = scene([(f) => ({ x: 4 + f * 0.1, y: 5 }), () => ({ x: 9, y: 5, c: BLUE })], 15);
  const edits = Object.fromEntries(keys[0].map((k) => [k, { team: 'b', label: 7 }]));
  const tr = buildTracks(result, calibration, teams, edits);
  assert.deepEqual(keys.map((k) => marks(tr, k)), [['b7'], ['b1']]);
});

test('before the team colours are registered, everyone is unknown', () => {
  const { result, keys } = scene([() => ({ x: 4, y: 5 }), () => ({ x: 9, y: 5, c: BLUE }), () => ({ x: 12, y: 5, r: 1 })], 9);
  const tr = buildTracks(result, calibration, { a: [], b: [], ref: [] }, {});
  assert.deepEqual(keys.map((k) => tr.keyToChain.get(k[0]).team), ['none', 'none', 'ref']);
});

test('a person in neither team colour is unknown', () => {
  const { result, keys } = scene([() => ({ x: 4, y: 5 }), () => ({ x: 9, y: 5, c: BLUE }), () => ({ x: 12, y: 5, c: [70, -50, 50] })], 9);
  const tr = buildTracks(result, calibration, teams, {});
  assert.deepEqual(keys.map((k) => tr.keyToChain.get(k[0]).team), ['a', 'b', 'none']);
});

test('a person in the colour registered as "ignore" is ignored even when the AI does not call them a referee', () => {
  const GREY = [55, 8, 5];
  const { result, keys } = scene([() => ({ x: 4, y: 5 }), () => ({ x: 9, y: 5, c: BLUE }), () => ({ x: 12, y: 5, c: GREY })], 9);
  const team = (ref) => buildTracks(result, calibration, { ...teams, ref }, {}).keyToChain.get(keys[2][0]).team;
  assert.notEqual(team([]), 'ref');
  assert.equal(team([{ c: GREY }]), 'ref');
});

test('odd positions while the court points are being dragged do not freeze or break the tracking', () => {
  // 足元が地平線のすぐそばにあり、少しずれただけで無限に遠くなる
  const horizon = { videoToCourt: ({ x, y }) => ({ x: x / 100, y: y > 500 ? -Infinity : y / 100 }) };
  for (const cal of [calibration, horizon]) {
    const { result, keys } = scene([(f) => ({ x: 4 + f * 0.1, y: 5 }), () => ({ x: 9, y: 5, c: BLUE })], 9);
    result.frames[4].dets.push({ b: [700, 500, 700, 500], s: 0.9, c: RED }); // 大きさのない枠
    const tr = buildTracks(result, cal, teams, {});
    assert.ok(tr.chains.every((c) => [...c.sx, ...c.sy].every(Number.isFinite)));
    assert.deepEqual(keys.map((k) => marks(tr, k)), [['a1'], ['b1']]);
  }
});
