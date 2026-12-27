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
// 選手ごとの道筋（コマ → {x, y（メートル）, tall（枠の高さ）, c, c2 …}。見えないコマは null）から、解析結果を作る。keys[i] は i 人目の枠
const WHITE = [92, 0, 3], BLACK = [15, 0, 0];
function scene(people, n) {
  const keys = people.map(() => []);
  const frames = Array.from({ length: n }, (_, fi) => {
    const dets = [];
    people.forEach((path, i) => {
      const p = path(fi);
      if (!p) return;
      const { x, y, c = RED, tall = 100, ...rest } = p;
      keys[i].push(`${fi}:${dets.length}`);
      dets.push({ b: [x * 100 - 20, y * 100 - tall, x * 100 + 20, y * 100], s: 0.9, c, ...rest });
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

test('teammates in different shirts who meet and turn back keep their own marks', () => {
  // 練習で、同じチームでも上着（ビブスやTシャツ）の色が1人ずつ違う。パンツは2人とも同じ
  const LIME = [85, -45, 65];
  const back = (x0, dir, c, hide) => (f) => (f === hide ? null : { x: x0 + dir * 0.5 * Math.max(0, 4 - Math.abs(f - 20)), y: 5, c, c2: BLACK });
  const { result, keys } = scene([back(3, 1, LIME, -1), back(7, -1, WHITE, 20)], 41);
  const tr = buildTracks(result, calibration, { a: [{ c: LIME, c2: BLACK }, { c: WHITE, c2: BLACK }], b: [{ c: BLUE, c2: BLUE }], ref: [] }, {});
  const [left, right] = keys.map((k) => marks(tr, k));
  assert.equal(left.length, 1);
  assert.equal(right.length, 1);
  assert.notDeepEqual(left, right);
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

test('an empty record saved by an earlier version is not a hand correction', () => {
  // 前の版は、だれかを直すと、番号のない人（ずっとコートの外の人・一瞬だけの見間違い）にも { label: null } を残していた
  const { result, keys } = scene([() => ({ x: 4, y: 5 }), () => ({ x: 17, y: 5 }), (f) => (f < 2 ? { x: 9, y: 9 } : null)], 12);
  const edits = Object.fromEntries(keys.slice(1).flat().map((k) => [k, { label: null }]));
  for (const tr of [buildTracks(result, calibration, teams, {}), buildTracks(result, calibration, teams, edits)]) {
    const [bench, glimpse] = [keys[1], keys[2]].map((k) => tr.keyToChain.get(k[0]));
    assert.deepEqual([bench.label, glimpse.label, tr.visible(glimpse)], [null, null, false]);
  }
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

// ---------- 登録した本人 ----------
// 黒っぽい服の人：登録したとき（最初のコマ）は光って灰色に見え、ほかでは青に近く見える
const DULL = (f) => (f === 0 ? { c: [62, 4, 0], c2: [62, 4, 0] } : { c: [33, 9, -34], c2: [33, 9, -34] });
const RED2 = { c: RED, c2: RED }, BLUE2 = { c: BLUE, c2: BLUE };
const COURT = [(f) => ({ x: 3 + f * 0.1, y: 4, ...RED2 }), (f) => ({ x: 6 + f * 0.1, y: 6, ...BLUE2 }), (f) => ({ x: 12, y: 9, ...DULL(f) })];

test('the person who was tapped is in that team for the whole video, however the clothes look', () => {
  const { result, keys } = scene(COURT, 14);
  for (const team of ['ref', 'a']) {
    const reg = (at) => { const t = { a: [{ ...RED2 }], b: [{ ...BLUE2 }], ref: [] }; t[team].push({ ...DULL(0), ...at }); return t; };
    const of = (at) => marks(buildTracks(result, calibration, reg(at), {}), keys[2]).map((m) => m.replace(/\d+$|null$/, ''));
    assert.deepEqual(of({}), ['b']); // 色だけでは、青に見える
    assert.deepEqual(of({ at: keys[2][0] }), [team]);
  }
});

test('others dressed like the person who was tapped as "ignore" are ignored too', () => {
  const { result, keys } = scene([...COURT, () => ({ x: 9, y: 12, ...DULL(1) })], 14);
  const reg = { a: [RED2], b: [BLUE2], ref: [{ ...DULL(0), at: keys[2][0] }] };
  const tr = buildTracks(result, calibration, reg, {});
  assert.deepEqual(keys.map((k) => tr.keyToChain.get(k[5]).team), ['a', 'b', 'ref', 'ref']);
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

// ---------- 途中からの入れ替わりを手で直す ----------
// 左右から近づき、mids コマ目に真ん中で重なって（hide の人はそのとき隠れる）、来た方へ戻る。動きだけでは、すれ違ったように見える
const turnBack = (x0, dir, mids, hide = false) => (f) => (hide && mids.includes(f) ? null
  : { x: x0 + dir * 0.5 * Math.max(0, ...mids.map((m) => 4 - Math.abs(f - m))), y: 5 });
const frameOf = (key) => parseInt(key, 10);
const at = (keys, f) => keys.find((k) => frameOf(k) === f);
const from = (keys, f) => keys.filter((k) => frameOf(k) >= f);
const until = (keys, f) => keys.filter((k) => frameOf(k) <= f);
const markOf = (tr, key) => marks(tr, [key])[0];
const numberOf = (tr, key) => tr.keyToChain.get(key).label;
// 画面の「番号を直す」→「ここから先」と同じこと：枠 key の人は、ほんとうは n 番。直したあとの edits を返す（ほかの人の番号は、いまのままに固定する）
function correct(result, edits, key, n) {
  const tr = buildTracks(result, calibration, teams, edits);
  return withEdits(tr, edits, tr.fixNumber(tr.keyToChain.get(key), n, frameOf(key) / 3).edits);
}
function withEdits(tr, edits, more) {
  const out = { ...edits }, add = (k, e) => { out[k] = { ...out[k], ...e }; };
  for (const c of tr.chains) if (c.label != null && !c.manualLabel) for (const p of c.pts) add(p.key, { label: c.label });
  for (const [k, e] of more) add(k, e);
  return out;
}

test('a swap is corrected from the overlap, however late it is noticed', () => {
  const { result, keys: [left, right] } = scene([turnBack(3, 1, [20]), turnBack(7, -1, [20], true)], 48);
  const auto = buildTracks(result, calibration, teams, {});
  const l = markOf(auto, left[0]), r = markOf(auto, right[0]);
  assert.deepEqual([markOf(auto, at(left, 40)), markOf(auto, at(right, 40))], [r, l]); // 自動では、重なった所から入れ替わる
  for (const noticed of [23, 32, 44]) {
    const tr = buildTracks(result, calibration, teams, correct(result, {}, at(left, noticed), numberOf(auto, left[0])));
    assert.deepEqual([marks(tr, left), marks(tr, right)], [[l], [r]], `${noticed}コマ目で直す`);
  }
});

test('the time of a correction is the time of the overlap', () => {
  const { result, keys: [left] } = scene([turnBack(3, 1, [20]), turnBack(7, -1, [20], true)], 48);
  const tr = buildTracks(result, calibration, teams, {});
  const { from: start, to } = tr.fixNumber(tr.keyToChain.get(at(left, 40)), numberOf(tr, left[0]), 40 / 3);
  assert.ok(Math.abs(start - 20 / 3) < 0.5, `${start}秒`);
  assert.equal(to, null); // そのあとは、最後まで
});

test('a player can be given the number of someone who is out of sight', () => {
  // 1人は、すれ違った所で見えなくなる。続けて見えている人が、ほんとうはその人だったと直す
  const { result, keys: [seen, gone] } = scene([(f) => ({ x: 3 + f * 0.25, y: 5 }), (f) => (f < 8 ? { x: 5, y: 5 } : null)], 40);
  const auto = buildTracks(result, calibration, teams, {});
  const s = markOf(auto, seen[0]), g = markOf(auto, gone[0]);
  assert.deepEqual(marks(auto, seen), [s]);
  const tr = buildTracks(result, calibration, teams, correct(result, {}, at(seen, 25), numberOf(auto, gone[0])));
  assert.deepEqual([marks(tr, until(seen, 5)), marks(tr, until(gone, 5)), marks(tr, from(seen, 11))], [[s], [g], [g]]);
  assert.equal(tr.keyToChain.get(gone[0]), tr.keyToChain.get(at(seen, 25))); // 1人としてつながる（表の行も1つになる）
});

test('a correction does not stop where nothing happened', () => {
  // ずっと同じ所にいて見えている人（白いパンツ・背が高い）を、もう見えない人（黒いパンツ・低い）だったと直す。見た目が合わないからといって、すぐ元に戻ったとはみなさない
  const { result, keys: [seen, gone] } = scene([
    () => ({ x: 3, y: 5, c2: WHITE }), (f) => (f < 14 ? { x: 5, y: 5.2, c2: BLACK, tall: 80 } : null),
    (f) => ({ x: 12, y: 4 + (f % 5) * 0.2, c2: BLACK, tall: 80 }), (f) => ({ x: 7 + (f % 6) * 0.2, y: 10, c2: WHITE })], 60);
  const tr = buildTracks(result, calibration, teams, {});
  assert.equal(tr.fixNumber(tr.keyToChain.get(at(seen, 30)), numberOf(tr, gone[0]), 10).to, null);
});

test('two overlaps can be corrected in either order', () => {
  const { result, keys: [left, right] } = scene([turnBack(3, 1, [12, 32]), turnBack(7, -1, [12, 32], true)], 48);
  const auto = buildTracks(result, calibration, teams, {});
  const now = (edits, f) => numberOf(buildTracks(result, calibration, teams, edits), at(left, f));
  const apart = (keys) => keys.filter((k) => ![12, 32].includes(frameOf(k))); // 枠が1つしかない瞬間は、どちらの人とも言えない
  assert.notEqual(now({}, 9), now({}, 15)); // 自動では、どちらの重なりでも入れ替わる
  assert.notEqual(now({}, 29), now({}, 35));
  for (const order of [[12, 32], [32, 12]]) {
    let edits = {};
    for (const mid of order) edits = correct(result, edits, at(left, mid + 3), numberOf(auto, left[0])); // どちらの場面でも、ほんとうの番号を教える
    const tr = buildTracks(result, calibration, teams, edits);
    assert.deepEqual([marks(tr, apart(left)), marks(tr, apart(right))], [[markOf(auto, left[0])], [markOf(auto, right[0])]], order.join('→'));
  }
});

test('a correction stays right when everyone is linked again', () => {
  const people = [turnBack(3, 1, [20]), turnBack(7, -1, [20], true)];
  const { result, keys: [left, right] } = scene(people, 48);
  const auto = buildTracks(result, calibration, teams, {});
  const edits = correct(result, {}, at(left, 30), numberOf(auto, left[0]));
  const same = (tr, why) => assert.deepEqual([marks(tr, left), marks(tr, right)], [[markOf(auto, left[0])], [markOf(auto, right[0])]], why);
  same(buildTracks(result, calibration, { ...teams, a: [{ c: RED }, { c: [48, 58, 38] }] }, edits), 'チームの色を足す');
  same(buildTracks(result, { videoToCourt: ({ x, y }) => ({ x: x / 95, y: y / 105 }) }, teams, edits), '位置合わせを直す');
  // もう正しくつながっているときは、何も入れ替えない
  const shorts = scene(people.map((path, i) => (f) => { const p = path(f); return p && { ...p, c2: i ? BLACK : WHITE }; }), 48);
  same(buildTracks(shorts.result, calibration, teams, edits), 'パンツの色で、はじめから正しくつながる');
});

test('a correction recorded a little after the swap does not swap players who are now linked correctly', () => {
  // 前のつなぎ方では20コマ目に入れ替わり、22コマ目から先を直していた（20・21コマ目は、相手の番号のまま）。いまは、はじめから正しくつながる
  const { result, keys: [left, right] } = scene([() => ({ x: 3, y: 5 }), () => ({ x: 7, y: 5 })], 48);
  const edits = {};
  for (const [own, other, n] of [[left, right, 1], [right, left, 2]]) {
    for (const k of own) edits[k] = { team: 'a', label: [20, 21].includes(frameOf(k)) ? 3 - n : n };
    edits[at(own, 22)].prev = at(other, 21);
  }
  const tr = buildTracks(result, calibration, teams, edits);
  assert.deepEqual([marks(tr, left), marks(tr, right)], [['a1'], ['a2']]);
});

test('a correction also changes the number of someone found later with one of the two numbers', () => {
  const { result, keys: [seen, gone, later] } = scene([
    (f) => ({ x: 3 + f * 0.25, y: 5 }),
    (f) => (f < 8 ? { x: 5, y: 5 } : null),
    (f) => (f < 26 ? null : { x: 6, y: 11 }), // あとから見つかり、空いていた番号が付く
  ], 40);
  const auto = buildTracks(result, calibration, teams, {});
  const s = markOf(auto, seen[0]), g = markOf(auto, gone[0]);
  assert.deepEqual(marks(auto, later), [g]);
  const tr = buildTracks(result, calibration, teams, correct(result, {}, at(seen, 20), numberOf(auto, gone[0])));
  assert.deepEqual([marks(tr, from(seen, 11)), marks(tr, later)], [[g], [s]]);
});

test('a correction works for a player whose team was set by hand', () => {
  const { result, keys: [left, right] } = scene([(f) => ({ x: 3 + f * 0.5, y: 5 }), (f) => ({ x: 5.5, y: 5 + Math.max(0, f - 5) * 0.2, c: BLUE })], 24);
  const byHand = Object.fromEntries(right.map((k) => [k, { team: 'a', label: 2 }]));
  const tr = buildTracks(result, calibration, teams, correct(result, byHand, at(left, 15), 2));
  assert.deepEqual([marks(tr, until(left, 3)), marks(tr, until(right, 3))], [['a1'], ['a2']]);
  assert.deepEqual([marks(tr, from(left, 9)), marks(tr, from(right, 9))], [['a2'], ['a1']]);
});

test('when two corrections are about the same moment, the newer one counts', () => {
  // 1人が見えなくなり、そのあと2人見つかる。まず片方を、そのあともう片方を「見えなくなった人の続き」と直す
  const { result, keys: [gone, one, two] } = scene([
    (f) => (f < 10 ? { x: 4, y: 5 } : null),
    (f) => (f < 12 ? null : { x: 4.5, y: 5 }),
    (f) => (f < 10 ? null : { x: 3.3, y: 5 }),
  ], 30);
  const n = numberOf(buildTracks(result, calibration, teams, {}), gone[0]);
  let edits = {};
  for (const [who, other] of [[one, two], [two, one], [one, two]]) {
    const before = buildTracks(result, calibration, teams, edits);
    if (numberOf(before, at(who, 20)) === n) continue; // はじめから続きになっている
    edits = correct(result, edits, at(who, 20), n);
    const tr = buildTracks(result, calibration, teams, edits);
    assert.deepEqual(marks(tr, [...gone, ...who]), [`a${n}`]);
    assert.equal(marks(tr, other).includes(`a${n}`), false);
    assert.equal(tr.keyToChain.get(gone[0]), tr.keyToChain.get(who[0]));
  }
});

test('a correction does not bring back a link that an earlier one cut', () => {
  // 12コマ目で1人が見えなくなり、同じ時刻に別の人が現れる。まず、ずっと見えている人を「見えなくなった人の続き」と直し、
  // そのあと、続きは現れた人の方だったと直す
  const { result, keys: [stay, gone, come] } = scene([
    () => ({ x: 2, y: 5 }), (f) => (f < 12 ? { x: 6, y: 5 } : null), (f) => (f < 12 ? null : { x: 13, y: 5 })], 30);
  const auto = buildTracks(result, calibration, teams, {}), [s, g, c] = [stay, gone, come].map((k) => markOf(auto, k[0]));
  let edits = correct(result, {}, at(stay, 12), numberOf(auto, gone[0]));
  edits = correct(result, edits, at(come, 12), numberOf(auto, gone[0]));
  const tr = buildTracks(result, calibration, teams, edits);
  assert.deepEqual([marks(tr, until(stay, 11)), marks(tr, gone), marks(tr, come), marks(tr, from(stay, 12))], [[s], [g], [g], [c]]);
});

test('two boxes joined by hand follow each other directly', () => {
  // 自動では続いていた1人の途中（11コマ目）から、別の人へ続くと直したあと、残りどうしをつないだとき
  const { result, keys: [left, right] } = scene([() => ({ x: 3, y: 5 }), (f) => (f < 12 ? null : { x: 7, y: 5 })], 30);
  const tr = buildTracks(result, calibration, teams, { [at(left, 12)]: { prev: at(left, 10) }, [at(right, 12)]: { prev: at(left, 11) } });
  assert.deepEqual(tr.keyToChain.get(at(left, 0)).pts.map((p) => p.key), left.filter((k) => frameOf(k) !== 11));
  assert.deepEqual(tr.keyToChain.get(at(left, 11)).pts.map((p) => p.key), [at(left, 11), ...right]);
});

test('a correction never puts two boxes of the same moment into one player', () => {
  // 位置合わせを直してつなぎ方が変わり、直した2つの枠の間に、どちらの人にも枠があるとき
  const { result, keys: [left, right] } = scene([() => ({ x: 3, y: 5 }), () => ({ x: 7, y: 5 })], 30);
  const tr = buildTracks(result, calibration, teams, { [at(left, 20)]: { prev: at(right, 10) } });
  for (const c of tr.chains) assert.equal(new Set(c.pts.map((p) => p.fi)).size, c.pts.length);
  assert.equal(tr.keyToChain.size, left.length + right.length);
  assert.equal(tr.keyToChain.get(at(right, 10)), tr.keyToChain.get(at(left, 20)));
});

test('two records about the same box do not freeze the app', () => {
  // 位置合わせで一度消えた枠が、別の直しのあとで戻ると、「同じ枠の続き」が2つ残ることがある
  const { result, keys: [left, right] } = scene([() => ({ x: 3, y: 5 }), () => ({ x: 7, y: 5 })], 30);
  const prev = at(left, 10);
  const tr = buildTracks(result, calibration, teams, { [at(left, 11)]: { prev }, [at(right, 11)]: { prev } });
  assert.deepEqual(tr.chains.flatMap((c) => c.pts.map((p) => p.key)).sort(), [...left, ...right].sort());
});

test('a number that changed while the player was out of sight is corrected only there', () => {
  // 1人が見えなくなり、遠くで見つかったときだけ別の番号になって、また元の番号に戻る。もう1人は、ずっと見えている
  const { result, keys: [lost, other] } = scene([
    (f) => (f <= 20 ? { x: 2, y: 3 } : f >= 30 && f <= 45 ? { x: 12, y: 12 } : f >= 55 ? { x: 2.5, y: 3 } : null),
    (f) => ({ x: 7 + (f % 5) * 0.1, y: 6 }),
  ], 75);
  const auto = buildTracks(result, calibration, teams, {}), parts = [[0, 20], [30, 45], [55, 75]].map(([a, b]) => until(from(lost, a), b));
  const [own, wrong, back] = parts.map((k) => marks(auto, k).join()), rest = marks(auto, other);
  assert.equal(back, own);
  assert.notEqual(wrong, own);
  const tr = buildTracks(result, calibration, teams, correct(result, {}, at(lost, 38), Number(own.slice(1))));
  assert.deepEqual([marks(tr, lost), marks(tr, other)], [[own], rest]);
});

test('what was told before is not changed by a later correction', () => {
  // 2回とも入れ替わる動き。あとの場面を先に正しい番号と教えてから、前の場面を直す
  const { result, keys: [left, right] } = scene([turnBack(3, 1, [12, 32, 52]), turnBack(7, -1, [12, 32, 52], true)], 68);
  const auto = buildTracks(result, calibration, teams, {}), l = numberOf(auto, left[0]), r = numberOf(auto, right[0]);
  const wrong = [20, 40, 60].filter((f) => numberOf(auto, at(left, f)) !== l);
  assert.deepEqual(wrong, [20, 60]);
  let edits = correct(result, {}, at(left, 60), l);
  edits = correct(result, edits, at(left, 40), l); // 合っていても、番号を選べば「教えた」ことになる
  edits = correct(result, edits, at(left, 20), l);
  const tr = buildTracks(result, calibration, teams, edits), apart = (keys) => keys.filter((k) => ![12, 32, 52].includes(frameOf(k)));
  assert.deepEqual([marks(tr, apart(left)), marks(tr, apart(right))], [[`a${l}`], [`a${r}`]]);
});

test('a player can be given a number nobody has used, from the moment another person was taken for them', () => {
  // 1人が見えなくなった所へ、すぐ別の人が来て、同じ人とみなされた
  const { result, keys: [gone, come] } = scene([(f) => (f < 12 ? { x: 4, y: 5 } : null), (f) => (f < 14 ? null : { x: 5.6, y: 5 })], 40);
  const auto = buildTracks(result, calibration, teams, {});
  assert.deepEqual(marks(auto, [...gone, ...come]), ['a1']);
  const tr = buildTracks(result, calibration, teams, correct(result, {}, at(come, 25), 8));
  assert.deepEqual([marks(tr, gone), marks(tr, come)], [['a1'], ['a8']]);
});

test('two numbers can be exchanged from the beginning to the end', () => {
  const { result, keys: [one, two, late] } = scene([
    (f) => ({ x: 3, y: 4 }), (f) => (f < 20 ? { x: 8, y: 4 } : null), (f) => (f < 34 ? null : { x: 8.5, y: 4 })], 50);
  const auto = buildTracks(result, calibration, teams, {});
  assert.deepEqual([one, two, late].map((k) => marks(auto, k).join()), ['a1', 'a2', 'a2']);
  const all = (n) => { const tr = buildTracks(result, calibration, teams, withEdits(auto, {}, auto.renumber(auto.keyToChain.get(one[0]), n))); return [one, two, late].map((k) => marks(tr, k).join()); };
  assert.deepEqual(all(2), ['a2', 'a1', 'a1']); // 見えなくなって、また見つかった所も
  assert.deepEqual(all(11), ['a11', 'a2', 'a2']);
});

test('someone who never enters the court can be given a number', () => {
  const { result, keys } = scene([() => ({ x: 4, y: 5 }), (f) => ({ x: 17, y: 2 + f * 0.6 })], 12); // 2人目は、ずっとコートの外を歩いている
  const auto = buildTracks(result, calibration, teams, {}), bench = auto.keyToChain.get(keys[1][0]);
  assert.equal(bench.label, null);
  const tr = buildTracks(result, calibration, teams, withEdits(auto, {}, auto.renumber(bench, 1)));
  assert.deepEqual([marks(tr, keys[1]), marks(tr, keys[0]).includes('a1')], [['a1'], false]);
});

test('people found at the same moment are numbered from left to right', () => {
  const stand = (x, y, c = RED) => () => ({ x, y, c });
  const { result, keys } = scene([stand(12, 3), stand(2, 9), stand(7, 5), stand(9, 6, BLUE), stand(4, 6, BLUE)], 10);
  const tr = buildTracks(result, calibration, teams, {});
  assert.deepEqual(keys.map((k) => marks(tr, k)), [['a3'], ['a1'], ['a2'], ['b2'], ['b1']]);
});

// ---------- 保存した番号 ----------
test('numbers saved in the file are used again, whatever order they would get now', () => {
  const stand = (x) => () => ({ x, y: 5 });
  const { result, keys } = scene([stand(2), stand(7), (f) => (f < 5 ? null : { x: 12, y: 5 })], 20);
  const numbers = result.frames.map((_, f) => (f < 5 ? 'a3,a1' : 'a3,a1,')); // 3人目は、保存したときには番号がなかった
  const tr = buildTracks(result, calibration, teams, {}, numbers);
  assert.deepEqual(keys.map((k) => marks(tr, k)), [['a3'], ['a1'], ['a2']]);
});

test('a number set by hand wins over a saved one', () => {
  const { result, keys } = scene([(f) => (f < 15 ? { x: 2, y: 5 } : null), () => ({ x: 7, y: 5 })], 20);
  const byHand = Object.fromEntries(keys[0].map((k) => [k, { team: 'a', label: 4 }]));
  const tr = buildTracks(result, calibration, teams, byHand, result.frames.map(({ dets }) => (dets.length > 1 ? 'a1,a4' : 'a4')));
  assert.deepEqual(marks(tr, keys[0]), ['a4']);
  assert.notDeepEqual(marks(tr, keys[1]), ['a4']);
});

test('saved numbers of the other team are not used', () => {
  const { result, keys } = scene([() => ({ x: 2, y: 5 }), () => ({ x: 7, y: 5 })], 20);
  const tr = buildTracks(result, calibration, teams, {}, result.frames.map(() => 'b5,a1'));
  assert.deepEqual(keys.map((k) => marks(tr, k)), [['a2'], ['a1']]);
});

test('the numbers to save are the ones on the screen', () => {
  const { result } = scene([() => ({ x: 7, y: 5 }), () => ({ x: 2, y: 5 }), () => ({ x: 17, y: 5 }), () => ({ x: 4, y: 8, c: BLUE })], 8); // 3人目はコートの外
  const tr = buildTracks(result, calibration, teams, {});
  assert.deepEqual(tr.numbers(), { byShirt: true, list: result.frames.map(() => 'a2,a1,,b1') });
});

test('someone waiting beside the court who steps on the line for a moment takes no number', () => {
  const { result, keys } = scene([
    () => ({ x: 4, y: 5 }),
    (f) => ({ x: f === 9 || f === 10 ? 15.3 : 16, y: 5 }), // 線のすぐ外で待っている人
    (f) => (f < 15 ? null : { x: 9, y: 9 }), // あとからコートに入った選手
  ], 36);
  const tr = buildTracks(result, calibration, teams, {}), label = (i) => tr.keyToChain.get(keys[i].find(Boolean)).label;
  assert.deepEqual([label(0), label(1), label(2)], [1, null, 2]);
});

test('a player who first throws the ball in from outside has a number', () => {
  const { result, keys } = scene([() => ({ x: 4, y: 5 }), (f) => ({ x: f < 20 ? 15.8 : 15.8 - (f - 20) * 0.5, y: 5 })], 30);
  const tr = buildTracks(result, calibration, teams, {});
  assert.equal(tr.keyToChain.get(keys[1][0]).label, 2);
});

// ---------- 動かない人（見物の人・係・棒の見間違いなど） ----------
// ほとんど動かない人・走り回る人
const still = (x, y, c = RED) => (f) => ({ x: x + (f % 3) * 0.1, y, c });
const runner = (y, c = RED) => (f) => ({ x: 7 + 4 * Math.sin(f / 5), y, c });
function teamsOf(people, n, t = teams, edits = () => ({})) {
  const { result, keys } = scene(people, n);
  const tr = buildTracks(result, calibration, t, edits(keys));
  return keys.map((k) => marks(tr, k).join());
}

test('someone who hardly moves at the edge of the court is not a player', () => {
  assert.deepEqual(teamsOf([runner(5), still(1, 12.7), still(16, 4)], 75), ['a1', 'refnull', 'refnull']);
  assert.deepEqual(teamsOf([runner(5), still(1, 12.7)], 45), ['a2', 'a1']); // 15秒では、まだ決めない
});

test('someone who stands still in the middle of the court is a player', () => {
  assert.deepEqual(teamsOf([runner(9), still(6, 6)], 75), ['a2', 'a1']); // フリースローの練習など
});

test('someone at the edge who moves some of the time is a player', () => {
  assert.deepEqual(teamsOf([runner(5), (f) => ({ x: f < 45 ? 1 : 1 + (f - 45) * 0.3, y: 9 })], 75), ['a2', 'a1']);
});

test('someone who stays just outside the lines is not a player, however short', () => {
  // ゴールのうしろにしゃがんで撮っている人など。少し動いてもコートに入らない
  assert.deepEqual(teamsOf([runner(5), (f) => (f > 20 && f < 28 ? still(10.4, -0.2)(f) : null)], 45), ['a1', 'refnull']);
  assert.deepEqual(teamsOf([runner(5), (f) => (f < 10 ? { x: 4, y: 14.3 } : { x: 4 + (f - 10) * 0.2, y: 14.3 - (f - 10) * 0.2 })], 45), ['a2', 'a1']); // 外から投げ入れて、中に入る選手
});

test('something at the edge of the video that never moves is not a player', () => {
  // 動画の右端に少しだけ写り込んだ床や靴など（この動画の幅は 1300）
  const cut = (x, y) => (f) => (f > 20 && f < 26 ? still(x, y)(f) : null);
  const teamsIn = (people) => {
    const { result, keys } = scene(people, 45);
    const tr = buildTracks({ ...result, videoW: 1300, videoH: 1400 }, calibration, teams, {});
    return keys.map((k) => marks(tr, k.filter(Boolean)).join());
  };
  assert.deepEqual(teamsIn([runner(5), (f) => { const p = cut(12.8, 11.3)(f); return p && { ...p, x: 12.8 }; }]), ['a1', 'refnull']);
  assert.deepEqual(teamsIn([runner(5), cut(12.2, 11.3)]), ['a1', 'a2']); // 端に接していなければ、選手かもしれない
});

test('a still person whose team was told by hand stays a player', () => {
  const people = [runner(5), still(1, 12.7)];
  assert.deepEqual(teamsOf(people, 75, { ...teams, a: [{ c: RED, at: '3:1' }] }), ['a2', 'a1']); // 色を登録した本人
  assert.deepEqual(teamsOf(people, 75, teams, (keys) => Object.fromEntries(keys[1].map((k) => [k, { team: 'b' }]))), ['a1', 'b1']);
  assert.deepEqual(teamsOf(people, 75, teams, (keys) => Object.fromEntries(keys[1].map((k) => [k, { label: 4 }]))), ['a1', 'a4']);
});

// ---------- 長い動画でも、同じ人に同じ番号 ----------
// 手前に立って、path の人の服をかくす青い人（hiding：かくしているコマか。ほかのときは離れて立つ）
const inFront = (path, hiding) => (f) => { const p = path(f); return p && hiding(f) ? { x: p.x + 0.05, y: p.y + 0.25, c: BLUE, c2: BLUE } : { x: 13, y: 12, c: BLUE, c2: BLUE }; };

test('a swap in a crowd is noticed from the clothes seen long before and after it', () => {
  // 40〜60コマ目は、2人とも相手の陰で服が見えない。その真ん中で近づいて、来た方へ戻る（動きだけなら、すれ違ったように見える）
  const back = (x0, dir, c2) => (f) => ({ x: x0 + dir * 0.5 * Math.max(0, 4 - Math.abs(f - 50)), y: 5, c2 }), crowd = (f) => f >= 40 && f <= 60;
  const left = back(3, 1, WHITE), right = back(7, -1, BLACK);
  const { result, keys } = scene([(f) => (f === 50 ? null : left(f)), right, inFront(left, crowd), inFront(right, crowd)], 100);
  const tr = buildTracks(result, calibration, teams, {});
  assert.deepEqual(keys.slice(0, 2).map((k) => marks(tr, k).length), [1, 1]);
});

test('teammates in the same clothes who meet and turn back are told apart by their height', () => {
  const back = (x0, dir, tall) => (f) => ({ x: x0 + dir * 0.5 * Math.max(0, 4 - Math.abs(f - 50)), y: 5, tall: tall * (1 + 0.04 * Math.sin(f * 2.4)) }); // 姿勢で、見える高さは少し変わる
  const left = back(3, 1, 96), right = back(7, -1, 104);
  const { result, keys } = scene([(f) => (f === 50 ? null : left(f)), right], 100);
  const tr = buildTracks(result, calibration, teams, {});
  assert.deepEqual(keys.map((k) => marks(tr, k).length), [1, 1]);
});

test('a player who comes back after a few seconds takes the old number, not one unused for a long time', () => {
  const { result, keys } = scene([
    () => ({ x: 2, y: 2 }),
    (f) => (f < 180 || f >= 195 ? { x: f < 180 ? 12 : 10, y: 9 } : null), // 赤3：5秒間見えず、2m先でまた見つかる
    (f) => (f < 6 ? { x: 9.8, y: 9.4 } : null), // 赤2：はじめの2秒だけ、その近くにいた
  ], 230);
  const tr = buildTracks(result, calibration, teams, {});
  assert.deepEqual(marks(tr, keys[1]), ['a3']);
});

test('two swaps a few seconds apart are put right together', () => {
  // 60コマ目と75コマ目に近づいて、2回とも来た方へ戻る。片方だけ直すと前後の長い時間と食い違うので、間をまとめて直さないといけない
  const near = (f) => Math.max(0, 4 - Math.min(Math.abs(f - 60), Math.abs(f - 75)));
  const back = (x0, dir, c2, blink) => (f) => (blink.includes(f) ? null : { x: x0 + dir * 0.5 * near(f), y: 5, c2 });
  const { result, keys } = scene([back(3, 1, WHITE, []), back(7, -1, BLACK, [60, 75])], 135);
  const tr = buildTracks(result, calibration, teams, {});
  assert.deepEqual(keys.map((k) => marks(tr, k).length), [1, 1]);
});

// 味方3人が、輪になってとなりの人の場所へ移る（wait コマ目から len コマかけて。turn：回る向き）。hide[i]：i 人目が見つからないコマ（から・まで）
function circle({ wide, len, face, turn, hide }, wait = 6) {
  const third = (Math.PI * 2) / 3;
  return scene([0, 1, 2].map((i) => (f) => {
    if (f >= hide[i][0] && f < hide[i][1]) return null;
    const angle = face + third * (i + turn * Math.min(1, Math.max(0, (f - wait) / len)));
    const far = wide + 0.35 * Math.max(0, wait - f, f - wait - len); // 近づいてきて、また離れていく
    return { x: 7 + far * Math.cos(angle), y: 6 + far * Math.sin(angle) };
  }), wait * 2 + len + 1);
}
const CIRCLES = [
  { wide: 0.6, len: 4, face: 1, turn: 1, hide: [[7, 8], [6, 8], [7, 8]] },
  { wide: 1.3, len: 3, face: 1, turn: -1, hide: [[6, 8], [7, 8], [8, 9]] },
  { wide: 1, len: 4, face: 3.5, turn: 1, hide: [[7, 9], [8, 10], [9, 10]] },
  { wide: 1.1, len: 3, face: 2.5, turn: 1, hide: [[7, 8], [7, 8], [8, 9]] },
];

test('three teammates who change places in a circle keep their own marks', () => {
  for (const one of CIRCLES) {
    const { result, keys } = circle(one);
    const tr = buildTracks(result, calibration, teams, {});
    const own = keys.map((k) => marks(tr, k));
    assert.deepEqual(own.map((m) => m.length), [1, 1, 1], JSON.stringify(one));
    assert.equal(new Set(own.flat()).size, 3);
  }
});

test('while the team colours are being registered, a quicker answer comes first and the full one follows', () => {
  const { result, keys } = circle(CIRCLES[0]);
  const same = (tr) => keys.every((k) => marks(tr, k).length === 1);
  assert.equal(same(buildTracks(result, calibration, teams, {}, null, true)), false); // 速い計算では、輪の入れ替わりまでは直らない
  assert.equal(same(buildTracks(result, calibration, teams, {})), true);
  assert.equal(same(buildTracks(result, calibration, teams, {}, null, true)), true); // もう良い答えがあれば、それを使う
});

// ---------- 画面に出す枠 ----------
test('a box kept on screen after its player was lost never covers a player who is really seen there', () => {
  // 赤と青がすれ違う。3コマ目は、AIが見つけた枠が1つだけ（赤は青の陰で見えない）
  const frames = Array.from({ length: 9 }, (_, i) => ({ t: i / 3, dets: [
    { b: [464 + i * 6, 500, 504 + i * 6, 600], s: 0.9, c: RED },
    { b: [500 - i * 6, 503, 540 - i * 6, 603], s: 0.9, c: BLUE },
  ] }));
  frames[3].dets.splice(0, 1);
  const tr = buildTracks({ fps: 3, frames }, calibration, teams, {});
  const shown = (t) => tr.boxesAt(t).map(({ chain }) => chain.team).sort().join('');
  assert.equal(shown(2 / 3), 'ab');
  assert.equal(shown(2 / 3 + 0.14), 'b'); // 赤の枠は、2コマ目のまま残っているだけ
  assert.equal(shown(1), 'b');
  assert.equal(shown(4 / 3 - 0.14), 'b');
  assert.equal(shown(4 / 3), 'ab'); // どちらも見つかっていれば、重なっていても両方出す
});

test('a kept box beside other players stays on screen', () => {
  const frames = line([RED, BLUE], 9);
  frames[4].dets.splice(0, 1);
  const tr = buildTracks({ fps: 3, frames }, calibration, teams, {});
  assert.equal(tr.boxesAt(1 + 0.14).length, 2);
});

// ---------- 3対3・4対4：1チームが何人か ----------
// 赤と青が n 人ずつ、少しずつ動きながらずっと見えている試合。more：そこに加える人
const game = (n, more = [], frames = 60) => scene([
  ...Array.from({ length: n }, (_, i) => (f) => ({ x: 1.5 + i * 2.5, y: 4 + Math.sin(f / 5 + i) })),
  ...Array.from({ length: n }, (_, i) => (f) => ({ x: 1.5 + i * 2.5, y: 9 + Math.sin(f / 5 + i), c: BLUE })),
  ...more,
], frames);
const reds = (tr, t) => tr.positionsAt(t).filter((p) => p.team === 'a').map((p) => p.label).sort().join('');
const between = (from, to, at) => (f) => (f >= from && f <= to ? at : null);

test('in a three-on-three game, a fourth player who appears for a moment is not shown', () => {
  const { result, keys } = game(3, [between(20, 23, { x: 12.5, y: 6.5 })]);
  const tr = buildTracks(result, calibration, teams, {});
  for (let t = 6; t < 9; t += 0.1) assert.equal(reds(tr, t), '123', String(t));
  assert.equal(tr.boxesAt(7).some(({ chain }) => chain === tr.keyToChain.get(keys[6][1])), false);
});

test('a substitute who stays in a three-on-three game is shown', () => {
  // 赤3人のうち1人が、交代の人と少し重なって出ていく
  const { result } = scene([
    (f) => ({ x: 2, y: 4 + Math.sin(f / 5) }), (f) => ({ x: 5, y: 4 + Math.sin(f / 5) }), (f) => (f < 32 ? { x: 8, y: 4 + Math.sin(f / 5) } : null),
    (f) => (f > 28 ? { x: 13, y: 11 + Math.sin(f / 5) } : null), () => ({ x: 5, y: 9, c: BLUE }),
  ], 60);
  assert.equal(reds(buildTracks(result, calibration, teams, {}), 15).length, 3);
});

test('a fourth player given a number by hand is shown, however short', () => {
  const { result, keys } = game(3, [between(20, 23, { x: 12.5, y: 6.5 })]);
  const tr = buildTracks(result, calibration, teams, Object.fromEntries(keys[6].map((k) => [k, { team: 'a', label: 4 }])));
  assert.equal(reds(tr, 7), '1234');
});

test('in a five-on-five game, nobody is left out for being seen only briefly', () => {
  // 赤の服に見える人がもう1人ずっといて、6人に見える間も、短くしか見えなかった本当の選手を消さない
  const { result } = game(5, [(f) => ({ x: 14, y: 6.5 + Math.sin(f / 5) }), between(20, 23, { x: 14, y: 12 })]);
  assert.equal(reds(buildTracks(result, calibration, teams, {}), 7).length, 7);
});

test('a player hidden for two seconds stays on the board, marked as unseen, when the team has room', () => {
  const hidden = (n) => {
    const { result } = game(n);
    for (let f = 20; f < 26; f++) result.frames[f].dets.splice(0, 1);
    return buildTracks(result, calibration, teams, {}).positionsAt(23 / 3).filter((p) => p.team === 'a').map((p) => !!p.held);
  };
  assert.deepEqual(hidden(3).sort(), [false, false, true]);
  assert.deepEqual(hidden(5).sort(), [false, false, false, false]); // 5対5では、これまでどおり1秒まで
});
