// 段階②：動画の上で4点（以上）をタップして、動画とコートの位置を合わせる
import { onMultiTouch, multiTouch } from './touch.js';
import { el, LANDMARKS, DEFAULT_LANDMARK_ORDER, courtPolylines } from './court.js';
import { computeHomography, applyH, invert3, hasGeneralPosition } from './homography.js';

const LM = Object.fromEntries(LANDMARKS.map((l) => [l.id, l]));
const LOUPE_SIZE = 150; // 拡大鏡の大きさ（画面のピクセル）
const LOUPE_ZOOM = 3; // 拡大鏡の倍率
const GRAB_RADIUS = 26; // この距離（画面のピクセル）以内なら、置いた点をつかんで動かせる

export function setupCalibration({ video, overlay, loupe, board, main, ui }) {
  const st = {
    active: false,
    points: new Map(), // 目印のid → 動画の上の位置（動画のピクセル）
    current: null, // 次にタップする目印のid
    H: null, // コート → 動画
    Hinv: null, // 動画 → コート
    error: null, // 5点以上のときの平均のずれ（メートル）
    test: null, // 確かめ用にタップした動画の上の点
    showLines: true,
    vw: 0,
    vh: 0,
    listeners: [],
  };

  // 作戦盤の上の目印（マーカーの下に描く）
  const boardLayer = el('g', { class: 'calib-board' });
  board.insertBefore(boardLayer, board.querySelector('.markers'));

  // 動画の上に重ねる線と点
  const ovLines = el('g', { class: 'ov-lines' });
  const ovPoints = el('g', { class: 'ov-points' });
  overlay.append(ovLines, ovPoints);

  const dpr = window.devicePixelRatio || 1;
  loupe.width = LOUPE_SIZE * dpr;
  loupe.height = LOUPE_SIZE * dpr;
  const lctx = loupe.getContext('2d');

  // ---------- 計算 ----------
  function nextTarget() {
    if (st.points.size >= 4) return null;
    return DEFAULT_LANDMARK_ORDER.find((id) => !st.points.has(id))
      || LANDMARKS.find((l) => !st.points.has(l.id)).id;
  }

  function recompute() {
    st.H = st.Hinv = null;
    st.error = null;
    const ids = [...st.points.keys()];
    if (ids.length < 4) return;
    const court = ids.map((id) => LM[id]);
    if (!hasGeneralPosition(court)) return;
    let H = computeHomography(court, ids.map((id) => st.points.get(id)));
    // 目印の点で w が正になるように向きをそろえる（カメラの後ろ側の判定に使う）
    if (H && applyH(H, court[0]).w < 0) H = H.map((v) => -v);
    const Hinv = H && invert3(H);
    if (!Hinv) return;
    st.H = H;
    st.Hinv = Hinv;
    if (ids.length > 4) {
      const sum = ids.reduce((s, id) => {
        const c = applyH(Hinv, st.points.get(id));
        return s + Math.hypot(c.x - LM[id].x, c.y - LM[id].y);
      }, 0);
      st.error = sum / ids.length;
    }
  }

  // 画面の1ピクセルが動画の何ピクセルにあたるか
  function unit() {
    const m = overlay.getScreenCTM();
    return m && m.a ? 1 / m.a : 1;
  }

  function toVideo(e) {
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(overlay.getScreenCTM().inverse());
    return { x: Math.min(st.vw, Math.max(0, p.x)), y: Math.min(st.vh, Math.max(0, p.y)) };
  }

  // ---------- 描画 ----------
  function renderOverlay() {
    ovLines.replaceChildren();
    ovPoints.replaceChildren();
    if (!st.vw) return;
    const u = unit();

    if (st.H && (st.active || st.showLines)) {
      for (const line of courtPolylines()) {
        // 計算上カメラの後ろ側になる部分は描かない
        let seg = [];
        const flush = () => {
          if (seg.length > 1) {
            ovLines.append(el('polyline', {
              points: seg.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '),
              fill: 'none', stroke: '#ffe14d', 'stroke-width': 2.5 * u,
              'stroke-linejoin': 'round', 'stroke-linecap': 'round', opacity: 0.9,
            }));
          }
          seg = [];
        };
        for (const c of line) {
          const p = applyH(st.H, c);
          if (p.w <= 0 || !isFinite(p.x) || !isFinite(p.y)) flush();
          else seg.push(p);
        }
        flush();
      }
    }

    if (st.active) {
      for (const [id, p] of st.points) {
        const cur = id === st.current;
        const g = el('g', { transform: `translate(${p.x} ${p.y})` });
        g.append(el('circle', { r: 11 * u, fill: 'none', stroke: '#000', 'stroke-width': 5 * u, opacity: 0.5 }));
        g.append(el('circle', { r: 11 * u, fill: 'none', stroke: cur ? '#ffd400' : '#3ddc84', 'stroke-width': 3 * u }));
        g.append(el('circle', { r: 2 * u, fill: cur ? '#ffd400' : '#3ddc84' }));
        ovPoints.append(g);
      }
      if (st.test) ovPoints.append(cross(st.test, 12 * u, 3 * u));
    }
  }

  function cross(p, size, width) {
    const g = el('g', { class: 'test-cross', transform: `translate(${p.x} ${p.y})` });
    const s = { stroke: '#ff3bd4', 'stroke-width': width, 'stroke-linecap': 'round' };
    g.append(el('line', { x1: -size, y1: 0, x2: size, y2: 0, ...s }));
    g.append(el('line', { x1: 0, y1: -size, x2: 0, y2: size, ...s }));
    return g;
  }

  function renderBoard() {
    boardLayer.replaceChildren();
    if (!st.active) return;
    for (const lm of LANDMARKS) {
      const placed = st.points.has(lm.id);
      const cur = st.current === lm.id;
      const g = el('g', {
        class: `cand${placed ? ' placed' : ''}${cur ? ' current' : ''}`,
        transform: `translate(${lm.x} ${lm.y})`,
      });
      if (cur) g.append(el('circle', { class: 'pulse', r: 0.45 }));
      g.append(el('circle', { class: 'dot', r: cur ? 0.38 : 0.28 }));
      if (placed) {
        const t = el('text', { y: 0.12, 'font-size': 0.34 });
        t.textContent = '✓';
        g.append(t);
      }
      g.append(el('circle', { class: 'hit', r: 0.45 }));
      g.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        st.current = lm.id;
        st.test = null;
        update();
      });
      boardLayer.append(g);
    }
    // 確かめ用の点が、作戦盤のどこに当たるか
    if (st.test && st.Hinv) {
      const c = applyH(st.Hinv, st.test);
      if (isFinite(c.x) && isFinite(c.y)) boardLayer.append(cross(c, 0.35, 0.1));
    }
  }

  function renderBar() {
    const n = st.points.size;
    const cur = st.current && LM[st.current];
    let msg;
    if (cur && !st.points.has(cur.id)) {
      msg = `（${n < 4 ? `${n + 1}/4` : `${n + 1}点目`}）作戦盤の黄色い点 <b>${cur.name}</b> と同じ場所を、動画の上でタップ。指を離すまで調整できます。`
        + '<br>見えない点は、作戦盤の灰色の点をタップして別の点に変えられます。';
    } else if (cur) {
      msg = `<b>${cur.name}</b> を選んでいます。動画の上をタップすると点がそこへ移ります。`;
    } else if (n >= 4 && !st.H) {
      msg = 'この組み合わせでは計算できません。一直線に並ばないよう、作戦盤の灰色の点をタップして別の点を足してください。';
    } else if (st.H) {
      msg = '黄色い線が動画のコートの線と重なっているか確かめてください。ずれていたら動画の上の点を指でずらします。'
        + '<br>動画をタップすると、作戦盤のどこに当たるかを <span style="color:#d0149f">✚</span> で表示します。';
      if (st.error != null) msg += `<br>点どうしのずれ：平均 約${Math.round(st.error * 100)}cm`;
      else msg += '<br>灰色の点を足して5点以上にすると、より正確になります。';
    } else {
      msg = '作戦盤の点をタップして、位置合わせに使う点を選んでください。';
    }
    ui.text.innerHTML = msg;
    ui.deleteBtn.hidden = !(cur && st.points.has(cur.id));
  }

  function update() {
    recompute();
    renderOverlay();
    renderBoard();
    // ドラッグ中に案内文の長さが変わると動画の位置がずれるので、指を離してから書き換える
    if (st.active && !drag) renderBar();
    ui.openBtn.textContent = st.H ? '📐 位置合わせ ✓' : '📐 位置合わせ';
    ui.linesBtn.hidden = !st.H || st.active;
    ui.linesBtn.classList.toggle('on', st.showLines);
    st.listeners.forEach((f) => f());
  }

  // ---------- 拡大鏡 ----------
  function showLoupe(p) {
    const box = overlay.getBoundingClientRect();
    const m = overlay.getScreenCTM();
    const sx = m.a * p.x + m.e - box.left; // 点の画面上の位置（動画の枠の中）
    const sy = m.d * p.y + m.f - box.top;
    let left = sx - LOUPE_SIZE / 2;
    let top = sy - LOUPE_SIZE / 2 - 120; // 指で隠れないよう、指の上に出す
    if (top < 4) top = sy + 50; // 上に入らないときは下に出す
    left = Math.min(box.width - LOUPE_SIZE - 4, Math.max(4, left));
    loupe.style.transform = `translate(${left}px, ${top}px)`;
    loupe.hidden = false;

    const W = loupe.width;
    const src = LOUPE_SIZE / (m.a * LOUPE_ZOOM); // 拡大鏡に映す動画の範囲（動画のピクセル）
    lctx.fillStyle = '#000';
    lctx.fillRect(0, 0, W, W);
    try {
      lctx.drawImage(video, p.x - src / 2, p.y - src / 2, src, src, 0, 0, W, W);
    } catch { /* まだ映像が準備できていないときは黒いまま */ }
    // 十字の印
    lctx.strokeStyle = 'rgba(0,0,0,0.6)';
    lctx.lineWidth = 4 * dpr;
    drawCrosshair(W);
    lctx.strokeStyle = '#ffd400';
    lctx.lineWidth = 2 * dpr;
    drawCrosshair(W);
  }

  function drawCrosshair(W) {
    const c = W / 2, gap = 6 * dpr, len = 22 * dpr;
    lctx.beginPath();
    lctx.moveTo(c - gap - len, c); lctx.lineTo(c - gap, c);
    lctx.moveTo(c + gap, c); lctx.lineTo(c + gap + len, c);
    lctx.moveTo(c, c - gap - len); lctx.lineTo(c, c - gap);
    lctx.moveTo(c, c + gap); lctx.lineTo(c, c + gap + len);
    lctx.stroke();
  }

  // ---------- 動画の上の操作 ----------
  let drag = null;

  function nearestPoint(p, radius) {
    let best = null, bestD = radius;
    for (const [id, q] of st.points) {
      const d = Math.hypot(q.x - p.x, q.y - p.y);
      if (d <= bestD) { best = id; bestD = d; }
    }
    return best;
  }

  overlay.addEventListener('pointerdown', (e) => {
    if (!st.active || drag || !st.vw || multiTouch()) return;
    const p = toVideo(e);
    let id = nearestPoint(p, GRAB_RADIUS * unit());
    let offset = { x: 0, y: 0 };
    const before = { current: st.current, point: id ? st.points.get(id) : (st.current ? st.points.get(st.current) : undefined) };

    if (id) {
      // 置いてある点をつかむ（指の位置とのずれを保つ）
      const q = st.points.get(id);
      offset = { x: q.x - p.x, y: q.y - p.y };
      st.current = id;
    } else if (st.current) {
      id = st.current;
      st.points.set(id, p);
    } else if (st.H) {
      st.test = p; // 確かめ用の点
    } else {
      return;
    }

    drag = { id, offset, pointerId: e.pointerId, before };
    try { overlay.setPointerCapture(e.pointerId); } catch { /* なくても動く */ }
    if (id) st.test = null;
    update();
    showLoupe(id ? st.points.get(id) : st.test);
  });

  overlay.addEventListener('pointermove', (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const p = toVideo(e);
    let q = { x: p.x + drag.offset.x, y: p.y + drag.offset.y };
    q = { x: Math.min(st.vw, Math.max(0, q.x)), y: Math.min(st.vh, Math.max(0, q.y)) };
    if (drag.id) st.points.set(drag.id, q);
    else st.test = q;
    update();
    showLoupe(q);
  });

  const endDrag = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const wasPoint = !!drag.id;
    drag = null;
    loupe.hidden = true;
    if (wasPoint) st.current = nextTarget();
    update();
  };
  overlay.addEventListener('pointerup', endDrag);
  // 2本指の拡大縮小が始まったら、動かしかけた点は元の場所に戻す
  const cancelDrag = () => {
    if (!drag) return;
    const { id, before } = drag;
    drag = null;
    loupe.hidden = true;
    if (id) {
      if (before.point) st.points.set(id, before.point); else st.points.delete(id);
      st.current = before.current;
    }
    st.test = null;
    update();
  };
  overlay.addEventListener('pointercancel', cancelDrag);
  onMultiTouch(cancelDrag);

  new ResizeObserver(renderOverlay).observe(overlay);

  // ---------- ボタン ----------
  function open() {
    if (!st.vw) return;
    st.active = true;
    video.pause();
    main.classList.add('calibrating');
    ui.bar.hidden = false;
    if (!st.current) st.current = nextTarget();
    update();
  }

  function close() {
    if (st.points.size > 0 && !st.H
      && !confirm('位置合わせがまだ終わっていません。途中のまま閉じますか？')) return;
    st.active = false;
    st.test = null;
    drag = null;
    loupe.hidden = true;
    main.classList.remove('calibrating');
    ui.bar.hidden = true;
    update();
  }

  ui.doneBtn.addEventListener('click', close);
  ui.resetBtn.addEventListener('click', () => {
    if (!confirm('置いた点をすべて消して、最初からやり直しますか？')) return;
    st.points.clear();
    st.test = null;
    st.current = nextTarget();
    update();
  });
  ui.deleteBtn.addEventListener('click', () => {
    if (!st.current) return;
    st.points.delete(st.current);
    st.current = nextTarget();
    update();
  });
  ui.linesBtn.addEventListener('click', () => {
    st.showLines = !st.showLines;
    update();
  });

  return {
    open,
    close,
    get active() { return st.active; },
    // 新しい動画を読み込んだら、位置合わせを最初からにする
    setVideoSize(vw, vh) {
      st.vw = vw;
      st.vh = vh;
      overlay.setAttribute('viewBox', `0 0 ${vw} ${vh}`);
      st.points.clear();
      st.test = null;
      st.current = null;
      if (st.active) {
        st.active = false;
        main.classList.remove('calibrating');
        ui.bar.hidden = true;
      }
      ui.openBtn.disabled = false;
      update();
    },
    clearVideo() {
      st.vw = st.vh = 0;
      st.points.clear();
      ui.openBtn.disabled = true;
      update();
    },
    // 段階③で使う：動画の位置 ⇔ コートの位置
    get ready() { return !!st.H; },
    videoToCourt: (p) => (st.Hinv ? applyH(st.Hinv, p) : null),
    courtToVideo: (p) => (st.H ? applyH(st.H, p) : null),
    onChange: (f) => st.listeners.push(f),
    // 段階⑤：保存と読み込み用。[[目印のid, 動画のx, 動画のy], ...]
    get points() { return [...st.points].map(([id, p]) => [id, p.x, p.y]); },
    setPoints(list) {
      st.points.clear();
      for (const [id, x, y] of list || []) if (LANDMARKS.some((l) => l.id === id)) st.points.set(id, { x, y });
      st.current = null;
      st.test = null;
      update();
    },
  };
}
