// かかった時間の内訳を取る道具のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { NO_WATCH, stopwatch } from '../src/stopwatch.js';

test('time is added up by name, for waiting and for work done at once', async () => {
  let now = 0;
  const watch = stopwatch(() => now);
  assert.equal(watch.run('read', () => { now += 5; return 'a'; }), 'a');
  watch.run('read', () => { now += 7; });
  const waiting = watch.run('ai', () => new Promise((done) => { queueMicrotask(() => { now += 100; done('b'); }); }));
  assert.equal(await waiting, 'b');
  assert.deepEqual(watch.spent, { read: { ms: 12, times: 2 }, ai: { ms: 100, times: 1 } });
});

test('a failure is passed on, and its time still counts', async () => {
  let now = 0;
  const watch = stopwatch(() => now);
  assert.throws(() => watch.run('read', () => { now += 3; throw new Error('だめ'); }), /だめ/);
  await assert.rejects(watch.run('ai', async () => { now += 4; throw new Error('だめ'); }), /だめ/);
  assert.deepEqual([watch.spent.read.ms, watch.spent.ai.ms], [3, 4]);
});

test('without a watch the work is simply done', () => {
  const same = {};
  assert.equal(NO_WATCH.run('ai', () => same), same);
});
