// リングのまわりの絵の計算のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { calibration, person, project, RIM } from './camera.js';
import { SMALL, chooseRim, courtCamera, createChooser, followRing, guessRim, motion, netSway, shrink, smallArea, watchRim, zoomArea } from '../src/rimWatch.js';

const close = (a, b, eps, what = '') => assert.ok(Math.abs(a - b) <= eps, `${what} ${a} ≠ ${b}`);
const M = SMALL / 3.2; // 小さい絵の1m
const CX = SMALL / 2, CY = SMALL * 0.62; // リングの場所

// 体育館の壁のような、なめらかな模様
const wall = (x, y) => 120 + 45 * Math.sin(x * 0.31 + y * 0.12) + 45 * Math.cos(y * 0.23 - x * 0.07);
// 壁の絵に、別の物を重ねる。paint(x, y) が数を返した所だけ、その明るさになる
function pic(paint = () => null, dx = 0) {
  const rgba = new Uint8ClampedArray(SMALL * SMALL * 4);
  for (let y = 0; y < SMALL; y++) for (let x = 0; x < SMALL; x++) rgba.fill(paint(x, y) ?? wall(x + dx, y), (y * SMALL + x) * 4, (y * SMALL + x) * 4 + 3);
  return shrink(rgba);
}
// リングから (mx, my) m の所の、半径 r m の丸
const disc = (mx, my, r, v = 250) => (x, y) => (Math.hypot(x - CX - mx * M, y - CY - my * M) < r * M ? v : null);
// ネットの場所全体
const net = (x, y) => (Math.abs(x - CX) < 0.32 * M && y > CY + 0.05 * M && y < CY + 0.62 * M ? wall(x, y) + 60 : null);

// ---------- 場所 ----------
test('the camera puts a point above the floor where it is seen', () => {
  const cam = courtCamera(calibration, RIM);
  for (const [x, y, z] of [[7.5, 1.575, 3.05], [7.5, 1.575, 0], [3, 7, 2], [12, 4, 4]]) {
    const p = cam.at(x, y, z), q = project(x, y, z);
    close(Math.hypot(p.x - q.x, p.y - q.y) / p.m, 0, 0.35, `${x},${y},${z}`); // ずれ（m）。コートの端の高い所がいちばんずれる
  }
  close(cam.m, project(7.5, 1.575, 0).y - project(7.5, 1.575, 1).y, 4);
  assert.ok(cam.at(7.5, 10, 1).m > cam.at(7.5, 2, 1).m); // 手前ほど大きい
});

test('a ring that is not above its floor point gives no camera', () => {
  const floor = project(7.5, 1.575);
  assert.equal(courtCamera(calibration, { x: floor.x, y: floor.y + 40 }), null);
});

test('the ring can be guessed from how tall the players look', () => {
  const g = guessRim([person(3, 6), person(8, 3), person(12, 9), person(6, 8), person(9, 5)], calibration);
  close(g.x, RIM.x, 0.3 * g.m); close(g.y, RIM.y, 0.3 * g.m);
  assert.equal(guessRim([], calibration), null);
});

test('people far outside the court do not count for the guess', () => {
  const small = person(7, 5, 0.6); // 位置はコートの中だが、小さく見える人（子どもなど）が少しいても変わらない
  const g = guessRim([person(3, 6), person(8, 3), person(12, 9), small], calibration);
  close(g.y, RIM.y, 0.4 * g.m);
});

test('the surest ring near the expected place is chosen', () => {
  const rims = [{ x: 500, y: 90, score: 0.9 }, { x: 110, y: 100, score: 0.4 }, { x: 95, y: 100, score: 0.7 }];
  assert.equal(chooseRim(rims, { x: 100, y: 100 }, 50), rims[2]);
  assert.equal(chooseRim(rims, { x: 300, y: 300 }, 50), null);
});

test('the pictures around the ring: 3.2 m and 5 m squares', () => {
  const a = smallArea({ x: 500, y: 300 }, 50), b = zoomArea({ x: 500, y: 300 }, 50, 1280, 720);
  assert.deepEqual([a.size, a.x, Math.round(a.y * 10) / 10], [160, 420, 200.8]);
  assert.deepEqual([b.size, b.x, b.y], [250, 375, 150]);
});

test('near the edge of the video the enlarged picture is moved inside', () => {
  assert.deepEqual(zoomArea({ x: 60, y: 40 }, 50, 1280, 720), { x: 0, y: 0, size: 250 });
  assert.deepEqual(zoomArea({ x: 1270, y: 700 }, 50, 1280, 720), { x: 1030, y: 470, size: 250 });
  assert.deepEqual(zoomArea({ x: 100, y: 100 }, 50, 200, 200), { x: 0, y: 0, size: 250 }); // 動画のほうが小さい
});

// ---------- リングを追いかける ----------
// 1mが小さい絵と同じ画素数の動画で、カメラが横へ動いた量 cam（コマごと）と、AIがリングを見た所のずれ off（null は見えない）
// → コマごとの、リングとみた場所（カメラが動いていない時の場所からの差）
function followed(cams, offs) {
  const follow = followRing({ x: 300, y: 200 }, M);
  return cams.map((cam, i) => {
    const rims = offs[i] == null ? [] : [{ x: 300 + cam + offs[i], y: 200, score: 0.5 }];
    return follow(rims, (at) => pic(() => null, at.x - 300 - cam)).rim.x - 300;
  });
}

test('a ring seen a little aside for a moment (a ball in front of it) does not move the place', () => {
  assert.deepEqual(followed([0, 0, 0, 0, 0], [0, 0, 7, 0, 0]), [0, 0, 0, 0, 0]);
  assert.deepEqual(followed([0, 0, 0, 0, 0], [0, 7, 7, 0, 0]), [0, 0, 0, 0, 0]);
});

test('when the camera moves, the ring is followed at once', () => {
  assert.deepEqual(followed([0, 0, 12, 12, 30], [0, 0, 0, 0, 0]), [0, 0, 12, 12, 30]);
  assert.deepEqual(followed([0, 0, 12, 12], [0, 0, null, 0]), [0, 0, 12, 12]); // 見えないあいだも
});

test('a slow drift of the camera is followed after a while, too', () => {
  const cams = Array.from({ length: 24 }, (_, i) => i);
  followed(cams, cams.map(() => 0)).forEach((x, i) => close(x, cams[i], 8, `${i}`));
});

test('while the ring is not seen, it is followed with the wall behind it', () => {
  const cams = [0, 0, 5, 12, 20, 24, 24], none = cams.map(() => null);
  followed(cams, [0, ...none.slice(1)]).forEach((x, i) => close(x, cams[i], 1.5, `${i}枚目`));
  assert.deepEqual(followed([0, 0, 0, 0], none), [0, 0, 0, 0]);
});

test('the picture around the ring comes with its place', () => {
  const follow = followRing({ x: 300, y: 200 }, M), at = [];
  const { rim, small } = follow([], (p) => { at.push(p.x); return pic(); });
  assert.deepEqual([rim, at, small.length], [{ x: 300, y: 200 }, [300], SMALL * SMALL * 3]);
});

// ---------- 動きのあったコマ ----------
test('shrink keeps the colours and softens the picture a little', () => {
  const rgba = new Uint8ClampedArray(SMALL * SMALL * 4);
  const at = (x, y) => (y * SMALL + x) * 4;
  rgba.set([160, 80, 0, 255], at(10, 10));
  const s = shrink(rgba), px = (x, y) => [...s.slice((y * SMALL + x) * 3, (y * SMALL + x) * 3 + 3)];
  assert.deepEqual(px(10, 10), [40, 20, 0]);
  assert.deepEqual(px(11, 10), [20, 10, 0]);
  assert.deepEqual(px(11, 11), [10, 5, 0]);
  assert.deepEqual(px(13, 10), [0, 0, 0]);
});

test('a ball that is there for one frame counts as motion', () => {
  assert.ok(motion(pic(), pic(disc(0.4, -0.5, 0.12)), pic()) > 30);
  assert.ok(motion(null, pic(disc(0.4, -0.5, 0.12)), pic()) > 30); // 最初のコマ
  assert.ok(motion(pic(), pic(disc(0.4, -0.5, 0.12)), undefined) > 30); // 最後のコマ
});

test('a still picture, a change of light and something that stays are no motion', () => {
  const ball = disc(0.4, -0.5, 0.12), lighter = pic((x, y) => wall(x, y) + 30);
  assert.ok(motion(pic(), pic(), pic()) < 1);
  assert.ok(motion(pic(), lighter, pic()) < 12);
  assert.ok(motion(pic(ball), pic(ball), pic()) < 1);
  assert.equal(motion(null, pic(), undefined), 0);
});

test('a camera that moved a little is no motion, and a ball is still seen then', () => {
  assert.ok(motion(pic(), pic(() => null, 3), pic(() => null, 1)) < 3);
  assert.ok(motion(pic(), pic(disc(0.4, -0.5, 0.12), 3), pic(() => null, 1)) > 30);
});

test('at most a quarter of the frames of the last 20 seconds are chosen', () => {
  const choose = createChooser(3);
  assert.equal(choose(12), false);
  assert.deepEqual([20, 30, 25].map(choose), [true, true, true]); // 始まってすぐは、比べる相手が少ない
  let n = 0;
  for (let i = 0; i < 300; i++) if (choose(13 + ((i * 37) % 101))) n++; // ずっと動いている映像
  assert.ok(n > 60 && n < 90, `${n}`);
});

test('a ball after a quiet time is always chosen', () => {
  const choose = createChooser(3);
  for (let i = 0; i < 100; i++) assert.equal(choose(3), false);
  assert.equal(choose(15), true);
});

// ---------- ネットの揺れ ----------
const sway = (paint, dx) => netSway(pic(paint, dx), pic(), pic());

test('a net that moved gives a high value, a still one gives none', () => {
  assert.ok(sway(net) > 0.8);
  assert.ok(sway() < 0.01);
  assert.ok(netSway(pic(net), pic(net), pic()) < 0.01); // 1秒前から同じなら、揺れではない
});

test('a ball in front of a still net is not the net moving, wherever it is', () => {
  for (const at of [[0.05, 0.3], [-0.2, 0.12], [0.25, 0.55], [0, 0.6]]) assert.ok(sway(disc(...at, 0.12)) < 0.02, `${at}`);
});

test('a net that moved around the ball in it is seen', () => {
  assert.ok(sway((x, y) => disc(0.05, 0.3, 0.12)(x, y) ?? net(x, y)) > 0.5);
  const swung = (x, y) => (y < CY + 0.35 * M ? net(x, y) : null); // 上の半分だけ
  assert.ok(sway(swung) > 0.2);
});

test('someone who reaches up in front of the net leaves it unknown', () => {
  const arms = (x, y) => (y > CY + 0.15 * M && Math.abs(Math.abs(x - CX) - 0.2 * M) < 0.07 * M ? 250 : null);
  assert.equal(sway(arms), null);
  const heads = (x, y) => (y > CY + M ? 250 : null); // 離れた下のほうの人は、関係ない
  assert.ok(sway(heads) < 0.01);
  assert.ok(sway((x, y) => heads(x, y) ?? net(x, y)) > 0.8);
});

test('a camera that moved a little is not the net moving, one that moved more leaves it unknown', () => {
  assert.ok(sway(() => null, 3) < 0.02);
  assert.equal(sway(() => null, 9), null);
});

test('in a dim picture, a smaller change of the net counts', () => {
  const dim = (x, y) => 120 + (wall(x, y) - 120) * 0.25, more = (base) => (x, y) => (net(x, y) == null ? base(x, y) : base(x, y) + 18);
  assert.ok(netSway(pic(more(dim)), pic(dim), pic(dim)) > 0.8);
  assert.ok(netSway(pic(more(wall)), pic(), pic()) < 0.01);
});

// ---------- コマを順に見ていく ----------
// pics：コマごとの小さい絵、between：コマ → 次のコマとの間に見た絵。look に呼ばれたコマを calls に、間も見たいと言ったコマを busy に残す
async function run(pics, { fps = 3, found = () => [], balls = {}, between = {} } = {}) {
  const calls = [], busy = [], frames = pics.map((_, i) => (balls[i] ? { balls: balls[i] } : {}));
  const watch = watchRim({ fps });
  for (let i = 0; i < pics.length; i++) {
    await watch.add({ frame: frames[i], small: pics[i], rim: { x: 500, y: 300 }, m: 50, look: async () => { calls.push(i); return found(i); } });
    if (watch.busy()) busy.push(i);
    if (between[i]) watch.between(between[i]);
  }
  await watch.finish();
  return { calls, busy, frames };
}

test('only the frame with the ball is looked at again, and what was found is kept', async () => {
  const still = pic(), pics = Array.from({ length: 12 }, () => still);
  pics[5] = pic(disc(0.4, -0.5, 0.12));
  const { calls, frames } = await run(pics, { found: () => [[520, 275, 0.8]] });
  assert.deepEqual(calls, [5]);
  assert.deepEqual(frames[5].rb, [[520, 275, 0.8]]);
  assert.deepEqual(frames.filter((f) => f.rb).length, 1);
});

test('nothing is stored for a frame where the second look found nothing', async () => {
  const pics = [pic(), pic(), pic(disc(0, -0.5, 0.12)), pic(), pic()];
  const { calls, frames } = await run(pics);
  assert.deepEqual(calls, [2]);
  assert.deepEqual(frames, [{}, {}, {}, {}, {}]);
});

test('the first and the last frame are looked at too', async () => {
  const b = pic(disc(0.4, -0.5, 0.12));
  assert.deepEqual((await run([b, pic(), pic(), pic()])).calls, [0]);
  assert.deepEqual((await run([pic(), pic(), pic(), b])).calls, [3]);
  assert.deepEqual((await run([b])).calls, []); // 1枚だけでは、動きは分からない
});

test('the net value is stored where the net moved, also near the end of the video', async () => {
  const still = pic(), pics = Array.from({ length: 10 }, () => still);
  pics[4] = pics[8] = pic(net);
  const { frames } = await run(pics);
  assert.deepEqual(frames.map((f) => (f.net > 0.5 ? 1 : f.net == null ? 0 : -1)), [0, 0, 0, 0, 1, 0, 0, 0, 1, 0]);
});

test('a net that moved only between two frames is found, too', async () => {
  const pics = Array.from({ length: 10 }, () => pic());
  const { frames } = await run(pics, { between: { 3: pic(), 4: pic(net), 5: pic() } });
  assert.deepEqual(frames.map((f) => (f.net > 0.5 ? 1 : f.net == null ? 0 : -1)), [0, 0, 0, 0, 1, 0, 0, 0, 0, 0]);
});

test('a net that nobody could see is marked, unless it was seen between the frames', async () => {
  const arms = pic((x, y) => (y > CY + 0.15 * M && Math.abs(Math.abs(x - CX) - 0.2 * M) < 0.07 * M ? 250 : null));
  const pics = Array.from({ length: 10 }, (_, i) => (i === 4 ? arms : pic()));
  assert.deepEqual((await run(pics)).frames.map((f) => f.net), pics.map((p) => (p === arms ? -1 : undefined)));
  assert.equal((await run(pics, { between: { 4: arms } })).frames[4].net, -1);
  assert.equal((await run(pics, { between: { 4: pic() } })).frames[4].net, undefined);
  assert.ok((await run(pics, { between: { 4: pic(net) } })).frames[4].net > 0.5);
});

test('while a ball moves near the ring, and a second longer, it is worth looking between the frames', async () => {
  const pics = Array.from({ length: 30 }, () => pic()), ball = [520, 275, 0.6];
  assert.deepEqual((await run(pics, { balls: { 14: [ball] } })).busy, [14, 15, 16, 17]);
  assert.deepEqual((await run(pics, { balls: { 14: [[700, 300, 0.6]], 15: [[520, 275, 0.1]] } })).busy, []); // 遠いもの・自信のないもの
  const always = Object.fromEntries(pics.map((_, i) => [i, [[530, 290, 0.6]]])); // ゴールの板の模様
  assert.ok((await run(pics, { balls: always })).busy.every((i) => i < 8));
  assert.deepEqual((await run(pics, { balls: { ...always, 20: [[530, 290, 0.6], ball] } })).busy.filter((i) => i > 7), [20, 21, 22, 23]);
});

test('a ball found only in the second look is followed as well', async () => {
  const pics = Array.from({ length: 12 }, (_, i) => (i === 5 ? pic(disc(0.4, -0.5, 0.12)) : pic()));
  assert.deepEqual((await run(pics, { found: () => [[520, 275, 0.8]] })).busy, [6, 7, 8]); // もう一度見るのは、次のコマが来たとき
});
