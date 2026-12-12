// 段階③の画面：解析の設定・進み具合・結果の表示
import { el } from './court.js';
import { analyzeVideo, peopleAt } from './analysis.js';

const $ = (id) => document.getElementById(id);

function fmtTime(sec) {
  sec = Math.max(0, Math.round(sec));
  if (sec < 60) return `${sec}秒`;
  return `${Math.floor(sec / 60)}分${String(sec % 60).padStart(2, '0')}秒`;
}

function setupSeg(container, initial) {
  let value = initial;
  container.querySelectorAll('button').forEach((b) => {
    b.addEventListener('click', () => {
      value = b.dataset.v;
      container.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      container.dispatchEvent(new Event('change'));
    });
  });
  return () => value;
}

export function setupAnalysis({ video, board, overlay, main, calibration }) {
  const dialog = $('analyze-dialog');
  const openBtn = $('analyze-open');
  const showBtn = $('show-analysis');
  const boxesBtn = $('boxes-toggle');
  const quality = setupSeg($('an-quality'), 'fast');
  const fps = setupSeg($('an-fps'), '3');

  const state = { result: null, show: true, boxes: true, running: false, stop: false, lastT: -1 };

  // 作戦盤の上の「見つけた人」と、動画の上の枠
  const boardLayer = el('g', { class: 'detections' });
  board.append(boardLayer);
  const boxLayer = el('g', { class: 'ov-boxes' });
  overlay.insertBefore(boxLayer, overlay.firstChild);

  // ---------- 解析の設定画面 ----------
  function updateEstimate() {
    const n = Math.floor((video.duration || 0) * Number(fps())) + 1;
    $('an-estimate').textContent = `調べる枚数：${n}枚（動画 ${fmtTime(video.duration || 0)}）`;
  }
  $('an-fps').addEventListener('change', updateEstimate);

  openBtn.addEventListener('click', () => {
    if (!calibration.ready) {
      alert('先に「📐 位置合わせ」をしてください。');
      return;
    }
    video.pause();
    $('an-setup').hidden = false;
    $('an-run').hidden = true;
    updateEstimate();
    dialog.showModal();
  });
  $('an-cancel').addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', (e) => { if (state.running) e.preventDefault(); }); // 解析中はEscで閉じない

  $('an-stop').addEventListener('click', () => {
    if (confirm('解析を中止しますか？（ここまでの結果は使われません）')) state.stop = true;
  });

  $('an-start').addEventListener('click', async () => {
    $('an-setup').hidden = true;
    $('an-run').hidden = false;
    const status = $('an-status');
    const bar = $('an-progress');
    bar.removeAttribute('value'); // 準備中は動き続けるバー
    state.running = true;
    state.stop = false;

    let wakeLock = null;
    try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* 使えなくても続ける */ }

    let detector = null;
    try {
      status.textContent = 'AIを準備しています…';
      const { loadDetector } = await import('./detector.js'); // 使うときだけ読み込む
      detector = await loadDetector({
        quality: quality(),
        onProgress: (p) => {
          status.textContent = `AIの部品をダウンロードしています… ${Math.round(p * 100)}%`;
          bar.value = p;
        },
      });
      status.textContent = 'AIの準備ができました。解析を始めます…';
      bar.value = 0;

      const result = await analyzeVideo({
        src: video.currentSrc || video.src,
        detector,
        calibration,
        fps: Number(fps()),
        shouldStop: () => state.stop,
        onProgress: ({ done, total, secondsLeft }) => {
          bar.value = done / total;
          status.innerHTML = `解析中… ${done} / ${total} 枚`
            + (done >= 3 ? `<br>のこり 約${fmtTime(secondsLeft)}` : '<br>のこり時間を計算中…')
            + `<br><small>（${detector.device === 'webgpu' ? '速い方式（WebGPU）' : 'ふつうの方式（WASM）'}で計算中）</small>`;
        },
      });

      if (result) {
        state.result = result;
        state.show = true;
        state.lastT = -1;
        dialog.close();
        update();
      } else {
        dialog.close();
      }
    } catch (e) {
      console.error(e);
      status.innerHTML = `解析できませんでした。<br><small>${String(e.message || e)}</small>`;
      bar.value = 0;
      $('an-stop').textContent = '閉じる';
      $('an-stop').onclick = () => { dialog.close(); $('an-stop').textContent = '中止'; $('an-stop').onclick = null; };
    } finally {
      state.running = false;
      try { detector && detector.dispose(); } catch { /* なし */ }
      try { wakeLock && wakeLock.release(); } catch { /* なし */ }
    }
  });

  // ---------- 結果の表示 ----------
  showBtn.addEventListener('click', () => { state.show = !state.show; state.lastT = -1; update(); });
  boxesBtn.addEventListener('click', () => { state.boxes = !state.boxes; state.lastT = -1; update(); });

  function update() {
    const has = !!state.result;
    showBtn.hidden = !has;
    boxesBtn.hidden = !has;
    showBtn.classList.toggle('on', state.show);
    boxesBtn.classList.toggle('on', state.boxes);
    main.classList.toggle('show-analysis', has && state.show);
    openBtn.disabled = !calibration.ready;
    render();
  }

  function render() {
    boardLayer.replaceChildren();
    boxLayer.replaceChildren();
    if (!state.result || !state.show) return;
    const people = peopleAt(state.result, video.currentTime, calibration);
    for (const p of people) {
      boardLayer.append(el('circle', { cx: p.x, cy: p.y, r: 0.38, opacity: 0.5 + p.score / 2 }));
    }
    if (state.boxes && !calibration.active) {
      const m = overlay.getScreenCTM();
      const u = m && m.a ? 1 / m.a : 1;
      for (const p of people) {
        const [x0, y0, x1, y1] = p.box;
        boxLayer.append(el('rect', {
          x: x0, y: y0, width: x1 - x0, height: y1 - y0,
          fill: 'none', stroke: '#35e0ff', 'stroke-width': 2 * u, rx: 3 * u,
        }));
      }
    }
  }

  // 再生中・シーク中に表示を更新する
  (function loop() {
    if (state.result && video.currentTime !== state.lastT) {
      state.lastT = video.currentTime;
      render();
    }
    requestAnimationFrame(loop);
  })();

  calibration.onChange(() => { state.lastT = -1; update(); });

  return {
    clear() { state.result = null; update(); },
    get result() { return state.result; },
  };
}
