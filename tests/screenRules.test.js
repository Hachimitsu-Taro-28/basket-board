// 画面の切り替わりの決まりのテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canOpen, screenAfterLoad, stepStates } from '../src/screenRules.js';

test('fix and scene open only when there is an analysis result', () => {
  assert.equal(canOpen('prep', { analyzed: false }), true);
  assert.equal(canOpen('fix', { analyzed: false }), false);
  assert.equal(canOpen('scene', { analyzed: false }), false);
  assert.equal(canOpen('fix', { analyzed: true }), true);
  assert.equal(canOpen('scene', { analyzed: true }), true);
});

test('screenAfterLoad needs both team colours', () => {
  assert.equal(screenAfterLoad({ analyzed: true, teamsReady: true }), 'scene');
  assert.equal(screenAfterLoad({ analyzed: true, teamsReady: false }), 'prep');
  assert.equal(screenAfterLoad({ analyzed: false, teamsReady: false }), 'prep');
});

test('stepStates walks through the four steps', () => {
  const s = (video, calibrated, analyzed, teamsReady) => stepStates({ video, calibrated, analyzed, teamsReady });
  assert.deepEqual(s(false, false, false, false), ['now', 'off', 'off', 'off']);
  assert.deepEqual(s(true, false, false, false), ['done', 'now', 'off', 'off']);
  assert.deepEqual(s(true, true, false, false), ['done', 'done', 'now', 'off']);
  assert.deepEqual(s(true, true, true, false), ['done', 'done', 'done', 'now']);
  assert.deepEqual(s(true, true, true, true), ['done', 'done', 'done', 'done']);
});

test('stepStates blocks later steps when calibration was cleared after the analysis', () => {
  assert.deepEqual(stepStates({ video: true, calibrated: false, analyzed: true, teamsReady: true }), ['done', 'now', 'off', 'off']);
});
