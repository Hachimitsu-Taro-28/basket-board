// 動画を進める・AIに見せる・読み取るを、重ねて進める段取りのテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { overlap, oneAtATime } from '../src/overlap.js';

const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

// 動画 n 本で total コマを進める。log：起きたことの順
async function play({ total = 6, n = 2, seek = 5, ai = 20, stopAt = Infinity, use = () => {} }) {
  const log = [], slots = Array.from({ length: n }, (_, i) => ({ i, at: null }));
  let looking = 0;
  const done = await overlap({
    total, slots,
    show: async (slot, k) => { log.push(`show${k}`); slot.at = null; await wait(seek); slot.at = k; log.push(`shown${k}`); },
    look: (slot, k) => {
      assert.equal(slot.at, k);
      return async () => {
        assert.equal(++looking, 1, 'AIは1つずつ');
        log.push(`look${k}`);
        await wait(ai);
        log.push(`seen${k}`);
        looking--;
        return k * 10;
      };
    },
    finish: async (slot, k, found, free) => {
      assert.equal(slot.at, k, '読み取る間、動画はそのコマのまま');
      assert.equal(found, k * 10);
      log.push(`finish${k}`);
      await use({ slot, k, free, log });
    },
    stopped: () => log.filter((s) => s.startsWith('finish')).length >= stopAt,
  });
  return { log, done, order: log.filter((s) => s.startsWith('finish')).map((s) => Number(s.slice(6))) };
}
const before = (log, a, b) => assert.ok(log.indexOf(a) >= 0 && log.indexOf(a) < log.indexOf(b), `${a} は ${b} より前：${log.join(' ')}`);

test('every frame is finished once, in order, with one video or two', async () => {
  for (const n of [1, 2]) for (const total of [0, 1, 2, 5]) {
    const { order, done } = await play({ n, total });
    assert.deepEqual(order, Array.from({ length: total }, (_, i) => i));
    assert.equal(done, true);
  }
});

test('with two videos, the next frame is made ready while the AI looks at this one', async () => {
  const { log } = await play({});
  before(log, 'shown3', 'seen2');
  before(log, 'finish2', 'seen3'); // 読み取りも、AIが次のコマを見ている間に
});

test('with one video, the frames follow one after another', async () => {
  const { log } = await play({ n: 1 });
  before(log, 'finish2', 'show3');
});

test('a video moves on as soon as it is free, even if there is more to do', async () => {
  const { log } = await play({ use: async ({ k, free, log: l }) => { free(); await wait(30); l.push(`done${k}`); } });
  before(log, 'show4', 'done2');
  before(log, 'done2', 'finish3');
});

test('free tells when the video has reached its next frame, so that it can be used once more', async () => {
  const back = [];
  await play({ use: async ({ slot, k, free }) => { await free(); back.push([k, slot.at]); slot.at = Math.min(k + 2, 5); } });
  assert.deepEqual(back, [[0, 2], [1, 3], [2, 4], [3, 5], [4, 4], [5, 5]]); // 最後の2つは、もう次がない
});

test('it can be stopped, and waits for the AI before giving up', async () => {
  const { log, done, order } = await play({ total: 20, stopAt: 3 });
  assert.equal(done, false);
  assert.equal(order.length, 3);
  assert.equal(log.filter((s) => s.startsWith('look')).length, log.filter((s) => s.startsWith('seen')).length);
});

test('a video that fails stops the work with its error', async () => {
  await assert.rejects(overlap({
    total: 5, slots: [{}, {}], stopped: () => false,
    show: async (_, k) => { if (k === 3) throw new Error('読めない'); },
    look: () => async () => 0, finish: async () => {},
  }), /読めない/);
});

test('oneAtATime keeps the order, also after a failure', async () => {
  const ai = oneAtATime(), log = [];
  const slow = ai.run(async () => { await wait(10); log.push('a'); return 1; }), bad = ai.run(async () => { throw new Error('x'); }), last = ai.run(async () => { log.push('c'); return 3; });
  await assert.rejects(bad, /x/);
  assert.deepEqual([await slow, await last, log], [1, 3, ['a', 'c']]);
  await ai.idle();
});
