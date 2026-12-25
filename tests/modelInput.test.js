// AIに渡す画像の色の整え方のテスト
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useTrainedColors } from '../src/modelInput.js';

test('useTrainedColors turns on the colour step the downloaded settings leave off', () => {
  const p = { do_normalize: false, image_mean: [0.485, 0.456, 0.406], image_std: [0.229, 0.224, 0.225] };
  useTrainedColors(p);
  assert.equal(p.do_normalize, true);
  assert.deepEqual(p.image_mean, [0.485, 0.456, 0.406]);
});

test('useTrainedColors fills in the colour values when the settings lack them', () => {
  const p = { do_normalize: false };
  useTrainedColors(p);
  assert.equal(p.do_normalize, true);
  assert.deepEqual(p.image_mean, [0.485, 0.456, 0.406]);
  assert.deepEqual(p.image_std, [0.229, 0.224, 0.225]);
});
