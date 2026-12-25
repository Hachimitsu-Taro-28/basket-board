// 場面の分析：場面を選んで、その間の選手ごとの数字（表）と、動いた線・ヒートマップ（作戦盤）を出す
import { el } from './court.js';
import { ballStats } from './possession.js';
import { normalizeScene, initialScene, collectTracks, computeStats, heatGrid } from './sceneStats.js';

const COLOR = { a: '#e23b3b', b: '#2f6fe0' };
const NAME = { a: '赤', b: '青' };
const DEFAULT_LEN = 5; // 最初に選ぶ場面の長さ（今の時刻までの秒数）
const SHOT_LABEL_SEC = 15; // これより長い場面では、帯の「シュート」を文字なしの細い印にする
const GAP = 1.0; // 線をつなげない途切れ（秒）

const COLUMNS = [
  { key: 'label', title: '番号' },
  { key: 'distance', title: '走った距離' },
  { key: 'maxSpeed', title: '最高速度' },
  { key: 'avgSpeed', title: '平均速度' },
  { key: 'nearestOpp', title: '相手との距離' },
  { key: 'hold', title: '持った時間' },
  { key: 'passes', title: 'パス' },
];

const fmtT = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
const who = (team, label) => `${NAME[team]}${label ?? '?'}`;

export function setupSceneView({ video, board, seekRange, analysis, ui, onChange, onListChange }) {
  const st = {
    open: false,
    scene: null, // { t0, t1 }
    draw: 'trail',
    selected: null, // 強く出す選手 "a3" など
    sort: { key: 'label', dir: 1 },
    loop: false,
    scenes: [], // 名前を付けて残した場面 [{ name, t0, t1 }]
    current: null, // 残した場面のうち、いま開いているもの
    tracks: [],
    stats: null,
    ball: null, // ボールを持っていた時間・パス（ボールを調べていない解析結果なら null）
  };

  // 作戦盤の上の層（解析の選手マーカーの下に描く）
  const layer = el('g', { class: 'scene-layer' });
  const defs = el('defs');
  for (const team of ['a', 'b']) {
    const m = el('marker', { id: `scene-arrow-${team}`, viewBox: '0 0 10 10', refX: 6, refY: 5, markerWidth: 4, markerHeight: 4, orient: 'auto-start-reverse' });
    m.append(el('path', { d: 'M0,0 L10,5 L0,10 z', fill: COLOR[team] }));
    defs.append(m);
  }
  const passHead = el('marker', { id: 'scene-arrow-pass', viewBox: '0 0 10 10', refX: 8, refY: 5, markerWidth: 4, markerHeight: 4, orient: 'auto' });
  passHead.append(el('path', { d: 'M0,0 L10,5 L0,10 z', fill: '#111' }));
  defs.append(passHead);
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
    if (!st.open || !st.scene || !tr || !analysis.result) { st.tracks = []; st.stats = null; st.ball = null; return; }
    st.tracks = collectTracks((t) => tr.positionsAt(t), st.scene.t0, st.scene.t1, analysis.result.fps);
    st.stats = computeStats(st.tracks, { maxGap: GAP });
    st.ball = ballStats(analysis.possession, st.scene.t0, st.scene.t1);
    for (const r of st.stats.rows) {
      r.hold = st.ball?.hold.get(r.chain) ?? null;
      r.passes = r.hold == null ? null : st.ball.passes.get(r.chain) || 0;
    }
    if (st.selected && !st.tracks.some((t) => t.team + t.label === st.selected)) st.selected = null;
  }

  // saved：残した場面を開いたとき、その場面
  function setScene(t0, t1, saved = null) {
    st.current = saved;
    st.scene = normalizeScene(t0, t1, video.duration || 0);
    setLoop(false);
    compute();
    renderAll();
  }

  // ---------- 表示 ----------
  function renderAll() {
    renderRange();
    renderTable();
    renderBall();
    renderBoard();
    renderList();
  }

  function renderRange() {
    const s = st.scene;
    ui.range.textContent = s ? `${fmtT(s.t0)}〜${fmtT(s.t1)}\n${(s.t1 - s.t0).toFixed(1)}秒間` : '';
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
    ui.totals.replaceChildren();
    analysis.setHighlight(st.open ? st.selected : null);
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
        r.nearestOpp == null ? '–' : `${r.nearestOpp.toFixed(1)} m`,
        r.hold == null ? '–' : `${r.hold.toFixed(1)}秒`,
        r.passes == null ? '–' : `${r.passes}本`,
      ];
      for (const c of cells) { const td = document.createElement('td'); td.textContent = c; tr.append(td); }
      tr.addEventListener('click', () => toggleSelect(id));
      tbody.append(tr);
    }
    for (const team of ['a', 'b']) {
      if (!stats.rows.some((r) => r.team === team)) continue;
      const b = document.createElement('b');
      b.className = `team-${team}`;
      b.textContent = `${NAME[team]} ${Math.round(stats.totals[team].distance)} m`;
      ui.totals.append(b);
    }
    tbl.append(tbody);
  }

  // ボールの帯：だれがいつ持っていたか。押すと、その始まりの時刻へ移る
  function renderBall() {
    const box = ui.ballParts;
    box.replaceChildren();
    if (!st.ball) {
      const p = document.createElement('span');
      p.className = 'ball-none';
      p.textContent = '記録なし（「準備」で、バスケ専用AIを使って解析し直すと出ます）';
      box.append(p);
      return;
    }
    const long = st.scene.t1 - st.scene.t0 > SHOT_LABEL_SEC;
    const add = (cls, text, t, name) => {
      const b = document.createElement('button');
      b.className = `ball-part ${cls}`;
      b.setAttribute('aria-label', `${name} ${fmtT(t)}`);
      const s = document.createElement('span');
      s.textContent = text;
      b.append(s);
      b.addEventListener('click', () => { video.currentTime = t; });
      box.append(b);
      return b;
    };
    for (const p of st.ball.parts) {
      const name = p.chain ? who(p.chain.team, p.chain.label) : '';
      add(p.chain ? `team-${p.chain.team}` : 'unknown', name, p.t0, name || '分からない').style.flexGrow = p.t1 - p.t0;
      if (p.shot) add(`shot${long ? ' thin' : ''}`, long ? '' : 'シュート', Math.max(p.t0, p.t1 - 0.01), 'シュート');
    }
  }

  // 選手を強く出す（同じ選手をもう一度押すと元に戻す）。この場面の表にいない選手は選べない
  function toggleSelect(id) {
    if (!st.open || !st.tracks.some((t) => t.team + t.label === id)) return;
    st.selected = st.selected === id ? null : id;
    renderTable();
    renderBoard();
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
      // パス：渡した選手から受けた選手へ、黒い点線の矢印
      for (const p of st.ball?.passList || []) {
        const len = Math.hypot(p.x1 - p.x0, p.y1 - p.y0);
        if (len < 0.8) continue; // 近すぎて矢印にならない
        const ux = (p.x1 - p.x0) / len, uy = (p.y1 - p.y0) / len;
        const on = !st.selected || [p.from, p.to].some((c) => c.team + c.label === st.selected);
        layer.append(el('line', {
          class: 'scene-pass', x1: p.x0 + ux * 0.25, y1: p.y0 + uy * 0.25, x2: p.x1 - ux * 0.25, y2: p.y1 - uy * 0.25,
          stroke: '#111', 'stroke-width': 0.1, 'stroke-dasharray': '0.28 0.18', 'marker-end': 'url(#scene-arrow-pass)', opacity: on ? 1 : 0.2,
        }));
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

  // いま開いている「残した場面」を、ボタンと一覧に出す
  function currentState() {
    const t = video.currentTime;
    return !video.paused && t >= st.scene.t0 - 0.1 && t <= st.scene.t1 + 0.1 ? '再生中' : '選択中';
  }
  function renderCurrent() {
    const s = st.current;
    // 押している途中に作り直すと押せなくなるので、変わったときだけ書き換える
    const now = s ? `${currentState()} ${s.name}` : `${st.scenes.length}`;
    if (ui.listBtn.dataset.now === now && ui.listBtn.classList.contains('current') === !!s) return;
    ui.listBtn.dataset.now = now;
    ui.listBtn.classList.toggle('current', !!s);
    if (!s) { ui.listBtn.textContent = `残した場面 ${st.scenes.length} ▾`; return; }
    const state = document.createElement('small');
    state.textContent = currentState();
    const name = document.createElement('span');
    name.textContent = s.name;
    ui.listBtn.replaceChildren(state, name, ' ▾');
    const tag = ui.list.querySelector('.scene-chip.on em');
    if (tag) tag.textContent = state.textContent;
  }
  for (const ev of ['play', 'pause', 'timeupdate', 'seeked']) video.addEventListener(ev, () => { if (st.open && st.current) renderCurrent(); });

  function renderList() {
    ui.list.replaceChildren();
    renderCurrent();
    if (!st.scenes.length) {
      const span = document.createElement('span');
      span.className = 'scene-list-empty';
      span.textContent = '残した場面はまだありません';
      ui.list.append(span);
      return;
    }
    st.scenes.forEach((s, i) => {
      const chip = document.createElement('span');
      chip.className = `scene-chip${s === st.current ? ' on' : ''}`;
      const open = document.createElement('button');
      open.className = 'scene-chip-name';
      const name = document.createElement('span');
      name.textContent = s.name;
      open.append(name);
      if (s === st.current) {
        open.setAttribute('aria-current', 'true');
        const tag = document.createElement('em');
        tag.textContent = currentState();
        open.append(tag);
      }
      open.addEventListener('click', () => { setScene(s.t0, s.t1, s); video.currentTime = st.scene.t0; onListChange && onListChange(); });
      const del = document.createElement('button');
      del.className = 'scene-chip-del';
      del.textContent = '×';
      del.setAttribute('aria-label', `${s.name}を消す`);
      del.addEventListener('click', () => {
        if (!confirm(`「${s.name}」を消しますか？`)) return;
        st.scenes.splice(i, 1);
        if (st.current === s) st.current = null;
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
  // 分析の画面に入った・出たとき
  function setOpen(on) {
    if (st.open === on) return;
    st.open = on;
    if (!on) setLoop(false);
    if (on && !st.scene) st.scene = initialScene(video.currentTime || 0, video.duration || 0, DEFAULT_LEN);
    compute();
    renderAll();
  }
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
    st.current = { name: name.trim() || `場面${st.scenes.length + 1}`, t0: st.scene.t0, t1: st.scene.t1 };
    st.scenes.push(st.current);
    renderList();
    onChange && onChange();
  });

  renderList();

  return {
    setOpen,
    toggleSelect,
    get scenes() { return st.scenes.map((s) => ({ ...s })); },
    setScenes(list) {
      st.current = null;
      st.scenes = (list || []).filter((s) => s && isFinite(s.t0) && isFinite(s.t1)).map((s) => ({ name: String(s.name ?? '場面'), t0: s.t0, t1: s.t1 }));
      renderList();
    },
    // 解析結果やチーム・手直しが変わったとき
    refresh() {
      if (!st.open) return;
      compute();
      renderAll();
    },
    // 新しい動画を開いたとき：場面も残した場面も、まっさらにする
    reset() {
      setOpen(false);
      st.scene = null;
      st.current = null;
      st.selected = null;
      st.scenes = [];
      st.tracks = [];
      st.stats = null;
      st.ball = null;
      layer.replaceChildren();
      renderList();
    },
  };
}
