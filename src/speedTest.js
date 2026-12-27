// 解析の速さを測り比べる画面（アドレスに ?speed を付けて開いたときだけ）
// 同じ20秒を「動画1つ（前のやり方）」と「動画2つ（いまのやり方）」で2回ずつ解析し、1枚あたりの時間と内訳を出す。
// 本体があたたまると遅くなるので、1つ・2つ・2つ・1つの順にして、どちらかが得をしないようにする。いまの作業の内容は変えない。
import { analyzeVideo } from './analysis.js';
import { rangeText } from './range.js';
import { stopwatch } from './stopwatch.js';

const LENGTH = 20; // 秒
const ORDER = [1, 2, 2, 1];
const NAME = { 1: '動画1つ（前）', 2: '動画2つ（いま）' };
const PARTS = [['ai', 'AI'], ['seek', '動画を進める'], ['draw', '絵を写す'], ['prepare', 'AI用にする'], ['read', '色と番号'], ['ring', 'リング']];

const HTML = `
  <h2>解析の速さを測る</h2>
  <p class="note">いま開いている時刻から${LENGTH}秒間を、2つのやり方で2回ずつ解析します。2〜3分かかります。終わるまで画面を開いたままにしてください。いまの作業の内容は変わりません。</p>
  <p data-id="status" role="status"></p>
  <progress max="1" value="0"></progress>
  <table hidden><thead><tr><th>やり方</th><th>全部</th><th>1枚</th>${PARTS.map(([, name]) => `<th>${name}</th>`).join('')}</tr></thead><tbody></tbody></table>
  <p data-id="answer"></p>
  <div class="dialog-buttons"><button class="btn" data-id="close">閉じる</button><button class="btn primary" data-id="start">測り始める</button></div>`;

// menu：ボタンを足すメニュー（「表示 ▾」）
export function setupSpeedTest({ video, calibration, menu }) {
  const open = Object.assign(document.createElement('button'), { className: 'btn', textContent: '速さを測る' });
  menu.append(open);
  const dialog = Object.assign(document.createElement('dialog'), { id: 'speed-dialog', innerHTML: HTML });
  document.body.append(dialog);
  const part = (id) => dialog.querySelector(`[data-id="${id}"]`), bar = dialog.querySelector('progress'), table = dialog.querySelector('table'), body = dialog.querySelector('tbody');
  let running = false, stop = false;

  open.addEventListener('click', () => {
    if (!calibration.ready) { alert('先に動画を開いて、「位置合わせ」をしてください。'); return; }
    video.pause();
    dialog.showModal();
  });
  part('close').addEventListener('click', () => { stop = true; if (!running) dialog.close(); });
  dialog.addEventListener('cancel', (e) => { if (running) e.preventDefault(); });

  part('start').addEventListener('click', async () => {
    const from = Math.min(Math.floor(video.currentTime), Math.max(0, Math.floor(video.duration - LENGTH)));
    const range = { from, to: Math.min(video.duration, from + LENGTH) }, runs = [];
    running = true; stop = false;
    part('start').disabled = true;
    part('close').textContent = '中止';
    part('answer').textContent = '';
    body.replaceChildren();
    table.hidden = false;
    let detector = null, wakeLock = null;
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* 使えなくても続ける */ }
    try {
      part('status').textContent = 'AIを準備しています…';
      const t0 = performance.now();
      detector = await (await import('./hoopsDetector.js')).loadHoopsDetector({ onProgress: (p) => { bar.value = p; } });
      const ready = (performance.now() - t0) / 1000;
      for (const [i, videos] of ORDER.entries()) {
        const clock = stopwatch(), from1 = performance.now();
        const result = await analyzeVideo({
          src: video.currentSrc || video.src, detector, calibration, range, videos, clock, shouldStop: () => stop,
          onProgress: ({ done, total }) => { bar.value = (i + done / total) / ORDER.length; part('status').textContent = `${i + 1} / ${ORDER.length} 回目… ${done} / ${total} 枚`; },
        });
        if (!result) break;
        const n = result.frames.length - (result.first ?? 0);
        runs.push({ videos, ms: performance.now() - from1, n, spent: clock.spent, result: JSON.stringify(result) });
        addRow(runs.at(-1));
      }
      part('status').textContent = stop ? '中止しました。' : `終わりました。（${rangeText(range)}、${video.videoWidth}×${video.videoHeight}、${detector.device === 'webgpu' ? 'WebGPU' : 'WASM'}、AIの準備 ${ready.toFixed(1)}秒）`;
      if (runs.length === ORDER.length) part('answer').textContent = compare(runs);
    } catch (e) {
      console.error(e);
      part('status').textContent = `測れませんでした。（${e.message || e}）`;
    } finally {
      running = false;
      part('start').disabled = false;
      part('close').textContent = '閉じる';
      try { detector?.dispose(); } catch { /* なし */ }
      try { wakeLock?.release(); } catch { /* なし */ }
    }
  });

  function addRow({ videos, ms, n, spent }) {
    const each = (v) => `${Math.round(v / n)}`;
    const row = document.createElement('tr');
    row.append(...[NAME[videos], `${(ms / 1000).toFixed(1)}秒`, each(ms), ...PARTS.map(([key]) => each(spent[key]?.ms ?? 0))].map((text) => Object.assign(document.createElement('td'), { textContent: text })));
    body.append(row);
  }
}

// 2回ずつの平均を比べた文
function compare(runs) {
  const mean = (videos) => { const list = runs.filter((r) => r.videos === videos); return list.reduce((sum, r) => sum + r.ms / r.n, 0) / list.length; };
  const [one, two] = [mean(1), mean(2)], change = Math.round((1 - two / one) * 100);
  const same = runs.every((r) => r.result === runs[0].result);
  return `1枚あたり（ミリ秒）：動画1つ ${Math.round(one)}、動画2つ ${Math.round(two)}。動画2つのほうが${change === 0 ? '同じくらいです' : `${Math.abs(change)}%${change > 0 ? '速い' : '遅い'}です`}。結果は4回とも${same ? '同じ' : '同じではありません'}。`;
}
