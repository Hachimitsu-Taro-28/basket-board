// 保存ファイルの中身を作る・読む部分のテスト（npm test で実行）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SAVE_VERSION, buildSave, parseSave, videoMatches, videoKey, saveFileName, pruneKeys, fmtDuration,
} from '../src/saveFile.js';

const video = { name: 'test.mp4', size: 1234, duration: 13.97, width: 1036, height: 720 };
const calibration = [['lnl', 680, 408], ['lnr', 768, 463]];
const analysis = { result: { version: 3, fps: 3, frames: [{ t: 0, dets: [] }] }, teams: { a: [], b: [], ref: [] }, edits: { '0:1': { team: 'a' } } };
const markers = [{ team: 'a', num: 1, x: 7.5, y: 9.6 }];
const date = new Date(2026, 11, 13, 15, 30);

test('buildSave adds the app header and keeps every field', () => {
  const s = buildSave({ video, calibration, analysis, markers, savedAt: date });
  assert.equal(s.app, 'basket-board');
  assert.equal(s.kind, 'save');
  assert.equal(s.version, 1);
  assert.equal(SAVE_VERSION, 1);
  assert.equal(s.savedAt, date.toISOString());
  assert.deepEqual(s.video, video);
  assert.deepEqual(s.calibration, calibration);
  assert.deepEqual(s.analysis, analysis);
  assert.deepEqual(s.markers, markers);
});

test('buildSave with no analysis keeps alignment and markers', () => {
  const s = buildSave({ video, calibration, analysis: null, markers, savedAt: date });
  assert.equal(s.analysis, null);
  assert.deepEqual(s.calibration, calibration);
  assert.deepEqual(s.markers, markers);
});

test('parseSave reads back what buildSave wrote', () => {
  const s = buildSave({ video, calibration, analysis, markers, savedAt: date });
  const r = parseSave(JSON.stringify(s));
  assert.equal(r.ok, true);
  assert.deepEqual(r.data, s);
});

const BAD = 'この保存ファイルは読み込めませんでした（形式が違います）';
test('parseSave rejects text that is not JSON', () => {
  assert.deepEqual(parseSave('abc'), { ok: false, message: BAD });
});
test('parseSave rejects JSON without the app name', () => {
  assert.deepEqual(parseSave(JSON.stringify({ kind: 'save', version: 1 })), { ok: false, message: BAD });
});
test('parseSave rejects another app', () => {
  assert.deepEqual(parseSave(JSON.stringify({ app: 'other', kind: 'save', version: 1 })), { ok: false, message: BAD });
});
test('parseSave rejects a file that is not a save', () => {
  assert.deepEqual(parseSave(JSON.stringify({ app: 'basket-board', kind: 'result', version: 1 })), { ok: false, message: BAD });
});
test('parseSave rejects a newer save version', () => {
  const r = parseSave(JSON.stringify({ app: 'basket-board', kind: 'save', version: 2 }));
  assert.deepEqual(r, { ok: false, message: '新しい版のアプリで保存されたファイルです。ページを再読み込みしてから、もう一度開いてください。' });
});

test('videoMatches allows a small difference in length', () => {
  assert.equal(videoMatches(video, { ...video, duration: 14.1 }), true);
});
test('videoMatches rejects a different length', () => {
  assert.equal(videoMatches(video, { ...video, duration: 14.3 }), false);
});
test('videoMatches rejects a different picture size', () => {
  assert.equal(videoMatches(video, { ...video, width: 1920 }), false);
});

test('videoKey uses length and picture size, not the file name or file size', () => {
  // iPadの写真の選び方によっては、同じ動画でも名前や大きさが毎回変わることがあるため
  const k = videoKey({ name: 'a.mov', size: 10, duration: 13.97, width: 1036, height: 720 });
  assert.equal(k, '14.0|1036x720');
  assert.equal(videoKey({ name: 'trim.B12.MOV', size: 99, duration: 13.97, width: 1036, height: 720 }), k);
});

test('saveFileName uses the video name and the date', () => {
  assert.equal(saveFileName('IMG_0012.MOV', date), 'IMG_0012_作戦盤_20261213-1530.json');
});
test('saveFileName replaces characters files cannot use', () => {
  assert.equal(saveFileName('a:b/c.mp4', date), 'a_b_c_作戦盤_20261213-1530.json');
});

test('pruneKeys returns the oldest keys beyond the limit', () => {
  const entries = Array.from({ length: 12 }, (_, i) => ({ key: 'k' + i, savedAt: 1000 + i }));
  assert.deepEqual(pruneKeys(entries, 10).sort(), ['k0', 'k1']);
  assert.deepEqual(pruneKeys(entries.slice(0, 5), 10), []);
});

test('fmtDuration shows minutes and seconds', () => {
  assert.equal(fmtDuration(13.97), '0:13');
  assert.equal(fmtDuration(272), '4:32');
});

test('buildSave keeps named scenes', () => {
  const scenes = [{ name: '速攻①', t0: 1, t1: 4 }];
  const s = buildSave({ video, calibration, analysis, markers, scenes, savedAt: date });
  assert.deepEqual(s.scenes, scenes);
});

test('buildSave defaults scenes to an empty list', () => {
  const s = buildSave({ video, calibration, analysis, markers, savedAt: date });
  assert.deepEqual(s.scenes, []);
});
