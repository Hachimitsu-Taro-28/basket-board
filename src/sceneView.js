// 場面の分析：場面を選んで、その間の選手ごとの数字（表）と、動いた線・ヒートマップ（作戦盤）を出す
import { el } from './court.js';
import { normalizeScene, collectTracks, computeStats, heatGrid } from './sceneStats.js';

const COLOR = { a: '#e23b3b', b: '#2f6fe0' };
const NAME = { a: '赤', b: '青' };
const DEFAULT_LEN = 5; // 最初に選ぶ場面の長さ（今の時刻までの秒数）
const GAP = 1.0; // 線をつなげない途切れ（秒）

const COLUMNS = [
  { key: 'label', title: '番号' },
  { key: 'distance', title: '走った距離' },
  { key: 'maxSpeed', title: '最高速度' },
  { key: 'avgSpeed', title: '平均速度' },
  { key: 'nearestOpp', title: '一番近い相手との距離（平均）' },
];

const fmtT = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const who = (team, label) => `${NAME[team]}${label ?? '?'}`;

export function setupSceneView({ video, board, seekRange, main, analysis, ui, onChange }) {
  const st = {
    open: false,
    scene: null, // { t0, t1 }
    draw: 'trail',
    selected: null, // 強く出す選手 "a3" など
    sort: { key: 'label', dir: 1 },
    loop: false,
    scenes: [], // 名前を付けて残した場面 [{ name, t0, t1 }]
    tracks: [],
    stats: null,
  };

  // 作戦盤の上の層（解析の選手マーカーの下に描く）
  const layer = el('g', { class: 'scene-layer' });
  const defs = el('defs');
  for (const team of ['a', 'b']) {
    const m = el('marker', { id: `scene-arrow-${team}`, viewBox: '0 0 10 10', refX: 6, refY: 5, markerWidth: 4, markerHeight: 4, orient: 'auto-start-reverse' });
    m.append(el('path', { d: 'M0,0 L10,5 L0,10 z', fill: COLOR[team] }));
    defs.append(m);
  }
  board.insertBefore(defs, board.firstChild);
  board.insertBefore(layer, board.querySelector('.detections'));

  // 作戦盤に出すもの（動いた線／ヒートマップ／なし）
  const drawBtns = ui.draw.querySelectorAll('button');
  const setDraw = (v) => { st.draw = v; drawBtns.forEach((b) => b.classList.toggle('on', b.dataset.v === v)); };
  drawBtns.forEach((b) => b.addEventListener('click', () => { setDraw(b.dataset.v); renderBoard(); }));
  setDraw(st.draw);

  // ---------- 計算 ----------
  function compute() {
    const tr = analysis.tracking;
    if (!st.open || !st.scene || !tr || !analysis.result) { st.tracks = []; st.stats = null; return; }
    st.tracks = collectTracks((t) => tr.positionsAt(t), st.scene.t0, st.scene.t1, analysis.result.fps);
    st.stats = computeStats(st.tracks, { maxGap: GAP });
    if (st.selected && !st.tracks.some((t) => t.team + t.label === st.selected)) st.selected = null;
  }

  function setScene(t0, t1) {
    st.scene = normalizeScene(t0, t1, video.duration || 0);
    setLoop(false);
    compute();
    renderAll();
  }

  // ---------- 表示 ----------
  function renderAll() {
    renderRange();
    renderTable();
    renderBoard();
    renderList();
  }

  function renderRange() {
    const s = st.scene;
    ui.range.textContent = s ? `場面：${fmtT(s.t0)} 〜 ${fmtT(s.t1)}（${(s.t1 - s.t0).toFixed(1)}秒）` : '場面：―';
    const d = video.duration || 0;
    seekRange.hidden = !(st.open && s && d > 0);
    if (!seekRange.hidden) {
      seekRange.style.left = `${(s.t0 / d) * 100}%`;
      seekRange.style.width = `${Math.max(0.4, ((s.t1 - s.t0) / d) * 100)}%`;
    }
  }

  function renderTable() {
    const tbl = ui.table;
    tbl.replaceChildren();
    const stats = st.stats;
    if (!stats || !stats.rows.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.className = 'scene-empty';
      td.textContent = 'この場面には、作戦盤に出ている選手がいません。';
      tr.append(td);
      tbl.append(tr);
      return;
    }
    const head = document.createElement('tr');
    for (const c of COLUMNS) {
      const th = document.createElement('th');
      th.textContent = c.title + (st.sort.key === c.key ? (st.sort.dir > 0 ? ' ▲' : ' ▼') : '');
      th.addEventListener('click', () => {
        if (st.sort.key === c.key) st.sort.dir *= -1;
        else st.sort = { key: c.key, dir: c.key === 'label' ? 1 : -1 };
        renderTable();
      });
      head.append(th);
    }
    const thead = document.createElement('thead');
    thead.append(head);
    tbl.append(thead);

    const { key, dir } = st.sort;
    const val = (r) => (key === 'label' ? (r.team === 'a' ? 0 : 1000) + (r.label ?? 999) : r[key] ?? -1);
    const rows = [...stats.rows].sort((p, q) => (val(p) - val(q)) * dir);
    const tbody = document.createElement('tbody');
    for (const r of rows) {
      const tr = document.createElement('tr');
      const id = r.team + r.label;
      tr.className = `team-${r.team}${st.selected === id ? ' sel' : ''}`;
      const cells = [
        who(r.team, r.label),
        `${Math.round(r.distance)} m`,
        `${r.maxSpeed.toFixed(1)} km/h`,
        `${r.avgSpeed.toFixed(1)} km/h`,
        r.nearestOpp == null ? '―' : `${r.nearestOpp.toFixed(1)} m`,
      ];
      for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.append(td); }
      tr.addEventListener('click', () => { st.selected = st.selected === id ? null : id; renderTable(); renderBoard(); });
      tbody.append(tr);
    }
    for (const team of ['a', 'b']) {
      if (!stats.rows.some((r) => r.team === team)) continue;
      const tr = document.createElement('tr');
      tr.className = `total team-${team}`;
      const cells = [`${NAME[team]} 合計`, `${Math.round(stats.totals[team].distance)} m`, '', '', ''];
      for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.append(td); }
      tbody.append(tr);
    }
    tbl.append(tbody);
  }

  function renderBoard() {
    layer.replaceChildren();
    if (!st.open || !st.tracks.length || st.draw === 'none') return;
    const isSel = (t) => !st.selected || t.team + t.label === st.selected;

    if (st.draw === 'trail') {
      for (const t of st.tracks) {
        const g = el('g', { class: 'scene-trail', opacity: isSel(t) ? 1 : 0.25 });
        // 1秒より長い途切れでは線を分ける
        const parts = [[]];
        t.samples.forEach((s, i) => {
          if (i > 0 && s.t - t.samples[i - 1].t > GAP) parts.push([]);
          parts[parts.length - 1].push(s);
        });
        parts.forEach((pts, i) => {
          if (pts.length < 2) return;
          const attrs = {
            points: pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)}`).join(' '),
            fill: 'none', stroke: COLOR[t.team], 'stroke-width': 0.13,
            'stroke-linecap': 'round', 'stroke-linejoin': 'round',
          };
          if (i === parts.length - 1) attrs['marker-end'] = `url(#scene-arrow-${t.team})`;
          g.append(el('polyline', attrs));
        });
        const last = t.samples[t.samples.length - 1];
        const label = el('text', { x: last.x + 0.35, y: last.y - 0.3, 'font-size': 0.45, fill: COLOR[t.team], 'font-weight': 700, class: 'scene-label' });
        label.textContent = who(t.team, t.label);
        g.append(label);
        layer.append(g);
      }
    } else if (st.draw === 'heat') {
      for (const team of ['a', 'b']) {
        const pts = st.tracks.filter((t) => t.team === team && (!st.selected || isSel(t))).flatMap((t) => t.samples);
        if (!pts.length) continue;
        const h = heatGrid(pts);
        const g = el('g', { class: 'scene-heat' });
        for (let r = 0; r < h.rows; r++) {
          for (let c = 0; c < h.cols; c++) {
            const v = h.values[r * h.cols + c];
            if (v < 0.05) continue;
            g.append(el('rect', { x: c * h.cell, y: r * h.cell, width: h.cell, height: h.cell, fill: COLOR[team], opacity: (v * 0.6).toFixed(3) }));
          }
        }
        layer.append(g);
      }
    }
  }

  function renderList() {
    ui.list.replaceChildren();
    if (!st.scenes.length) {
      const span = document.createElement('span');
      span.className = 'scene-list-empty';
      span.textContent = '残した場面はまだありません';
      ui.list.append(span);
      return;
    }
    st.scenes.forEach((s, i) => {
      const chip = document.createElement('span');
      chip.className = 'scene-chip';
      const open = document.createElement('button');
      open.className = 'scene-chip-name';
      open.textContent = s.name;
      open.addEventListener('click', () => { setScene(s.t0, s.t1); video.currentTime = st.scene.t0; });
      const del = document.createElement('button');
      del.className = 'scene-chip-del';
      del.textContent = '×';
      del.setAttribute('aria-label', `${s.name}を消す`);
      del.addEventListener('click', () => {
        if (!confirm(`「${s.name}」を消しますか？`)) return;
        st.scenes.splice(i, 1);
        renderList();
        onChange && onChange();
      });
      chip.append(open, del);
      ui.list.append(chip);
    });
  }

  // ---------- くり返し再生 ----------
  function setLoop(on) {
    st.loop = on;
    ui.loopBtn.classList.toggle('on', on);
    if (on && st.scene) {
      video.currentTime = st.scene.t0;
      video.play();
      requestAnimationFrame(loopTick);
    }
  }
  function loopTick() {
    if (!st.loop || !st.scene) return;
    if (!video.paused && video.currentTime >= st.scene.t1) video.currentTime = st.scene.t0;
    requestAnimationFrame(loopTick);
  }

  // ---------- ボタン ----------
  ui.openBtn.addEventListener('click', () => {
    st.open = !st.open;
    ui.panel.hidden = !st.open;
    ui.openBtn.classList.toggle('on', st.open);
    main.classList.toggle('scene-open', st.open);
    if (!st.open) setLoop(false);
    if (st.open && !st.scene) {
      const now = video.currentTime || 0;
      st.scene = normalizeScene(now - DEFAULT_LEN, now, video.duration || 0);
    }
    compute();
    renderAll();
  });
  // 「ここから」を今の終わりより後で押したら、そこから新しく5秒の場面にする（「ここまで」も同じ考え方）
  ui.startBtn.addEventListener('click', () => {
    const t = video.currentTime;
    setScene(t, st.scene && st.scene.t1 > t ? st.scene.t1 : t + DEFAULT_LEN);
  });
  ui.endBtn.addEventListener('click', () => {
    const t = video.currentTime;
    setScene(st.scene && st.scene.t0 < t ? st.scene.t0 : t - DEFAULT_LEN, t);
  });
  ui.loopBtn.addEventListener('click', () => setLoop(!st.loop));
  ui.saveBtn.addEventListener('click', () => {
    if (!st.scene) return;
    const name = prompt('場面の名前', `場面${st.scenes.length + 1}`);
    if (name === null) return; // やめた
    st.scenes.push({ name: name.trim() || `場面${st.scenes.length + 1}`, t0: st.scene.t0, t1: st.scene.t1 });
    renderList();
    onChange && onChange();
  });

  return {
    get scenes() { return st.scenes.map((s) => ({ ...s })); },
    setScenes(list) {
      st.scenes = (list || []).filter((s) => s && isFinite(s.t0) && isFinite(s.t1)).map((s) => ({ name: String(s.name ?? '場面'), t0: s.t0, t1: s.t1 }));
      renderList();
    },
    // 解析結果やチーム・手直しが変わったとき
    refresh() {
      ui.openBtn.hidden = !analysis.result;
      if (!analysis.result && st.open) ui.openBtn.click(); // 解析結果がなくなったら閉じる
      if (!st.open) return;
      compute();
      renderAll();
    },
    // 新しい動画を開いたとき：場面も残した場面も、まっさらにする
    reset() {
      if (st.open) ui.openBtn.click();
      st.scene = null;
      st.selected = null;
      st.scenes = [];
      st.tracks = [];
      st.stats = null;
      layer.replaceChildren();
      renderList();
      ui.openBtn.hidden = true;
    },
  };
}
