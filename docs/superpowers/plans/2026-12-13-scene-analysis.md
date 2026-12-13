# 場面の分析 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let students pick a scene, see per-player distance/speed/nearest-opponent numbers, draw movement lines or a heat map on the board, loop the scene, and keep named scenes in the save file.

**Architecture:** The pure module `src/sceneStats.js` turns the tracking's board positions into per-player stats and a heat grid; it is unit-tested with `node --test`. `src/sceneView.js` owns the panel, scene selection, loop playback, the seek-bar highlight, and drawing on the board. Named scenes ride in the save file through `buildSave`.

**Tech Stack:** Vite 8 vanilla JS, SVG, `node:test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-13-scene-analysis-design.md`

## Global Constraints

- Computation stays on the device; no network calls, no new AI.
- Audience is high school and up: plain Japanese, but don't oversimplify; show the numbers table as is.
- Units: distance m (integer), speed km/h (1 decimal), nearest-opponent distance m (1 decimal).
- Stats use the same positions the board shows (`tracking.positionsAt(t)` at each analysis frame time). Teams `a` and `b` only.
- Movement across a gap longer than 1.0 s is not counted.
- The note under the table reads: `※ 番号は自動で付けたものです。長い場面では入れ替わることがあります。`
- Must work in iPad Safari and a PC browser.

## Review Focus

- A player who is not on the board for part of the scene (lost, off court) must not get a straight-line jump added to their distance. Test: `computeStats ignores movement across a gap` (Task 1).
- Pressing 「ここまで」 before 「ここから」 (end before start) still gives a valid scene. Test: `normalizeScene swaps an inverted scene` (Task 1).
- A scene with nobody on the board shows an empty table with a message, not an error. Test: `computeStats with no tracks` (Task 1), plus a browser check (Task 3).
- A player with no opponent on the board shows 「―」 for nearest opponent. Test: `nearestOpp is null without opponents` (Task 1).
- Opening an older save file (from stage 5, with no `scenes` field) still works and shows no saved scenes. Test: `buildSave defaults scenes to an empty list` (Task 2), plus a browser check (Task 3).

---

### Task 1: Scene statistics (pure + tests)

**Files:**
- Create: `src/sceneStats.js`
- Create: `tests/sceneStats.test.js`

**Interfaces:**
- Produces:
  - `normalizeScene(t0, t1, duration) -> { t0, t1 }`: swaps when `t1 < t0`, clamps to `[0, duration]`, and makes the length at least 0.5 s.
  - `collectTracks(positionsAt, t0, t1, fps) -> Track[]`
    - Calls `positionsAt(k / fps)` for every k with `t0 <= k/fps <= t1`.
    - Keeps items with team `a` or `b`, grouped by `item.chain` (object identity).
    - `Track = { chain, team, label, samples: [{ t, x, y }] }`, in first-seen order.
  - `computeStats(tracks, { maxGap = 1.0 } = {}) -> { rows, totals }`
    - Each row is `{ chain, team, label, distance, maxSpeed, avgSpeed, nearestOpp }`.
      - `distance`: sum of hypot between consecutive samples with `Δt <= maxGap`, in m.
      - `maxSpeed`: max pair speed, in km/h.
      - `avgSpeed`: distance divided by the sum of the counted `Δt`, in km/h. It is 0 when there are no pairs.
      - `nearestOpp`: mean over this track's samples of the distance to the nearest other-team sample at the same `t` (match by `Math.round(t * 1000)`), in m. It is `null` if there was never an opponent.
    - `totals = { a: { distance }, b: { distance } }`
  - `heatGrid(points, { width = 15, height = 14, cell = 0.5 } = {}) -> { cols, rows, cell, values }`
    - `points` is a list of `{ x, y }`.
    - Counts points per cell, then applies a 3×3 [1,2,1]⊗[1,2,1] blur, then normalizes so the max is 1.
    - Points outside are ignored. `values` is a row-major array of length `cols*rows`. With no points, all values are 0.

- [ ] **Step 1: Write failing tests** in `tests/sceneStats.test.js`:
  - `normalizeScene swaps an inverted scene`: `(8, 3, 20)` gives `{ t0: 3, t1: 8 }`.
  - `normalizeScene clamps to the video and keeps a minimum length`: `(-1, 30, 20)` gives `{ 0, 20 }`; `(5, 5, 20)` gives `{ 5, 5.5 }`.
  - `collectTracks samples each analysis frame and drops ref/none`:
    - A fake `positionsAt` returns, at every t, one `a` item (chain A, x = t), one `ref` item, and one `none` item.
    - With fps 2 over [0, 2], expect 1 track with samples at t = 0, 0.5, 1, 1.5, 2.
  - `computeStats sums distance and speeds`: a track moving 1 m every 0.5 s for 2 s gives distance 4, maxSpeed 7.2, avgSpeed 7.2.
  - `computeStats ignores movement across a gap`: samples at t = 0 (x=0), 0.5 (x=1), then 2.0 (x=10) with maxGap 1.0 give distance 1.
  - `nearestOpp averages the closest opponent per sample`:
    - Track a at (0,0) for t = 0 and 1. Track b1 at (3,4) for both times. Track b2 at (6,8) at t = 0 only.
    - nearestOpp for a is 5. Its b1 row has nearestOpp 5.
  - `nearestOpp is null without opponents`: only team `a` tracks give `null`.
  - `computeStats with no tracks`: returns `rows []` and `totals { a: { distance: 0 }, b: { distance: 0 } }`.
  - `heatGrid puts the peak at the visited cell`:
    - 10 points at (1.2, 1.2) with cell 0.5 give cols 30, rows 28.
    - The max value is 1, at col 2 and row 2.
    - A neighbor such as col 3 and row 2 is greater than 0 and less than 1.
    - A far cell is 0.
- [ ] **Step 2: Run** `npm test`. Expected: the new tests FAIL (module not found). The old tests pass.
- [ ] **Step 3: Implement** `src/sceneStats.js`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.**

### Task 2: Named scenes in the save file

**Files:**
- Modify: `src/saveFile.js`. `buildSave({ ..., scenes })` stores `scenes: scenes || []`. The save format version stays 1, because the field is optional.
- Modify: `tests/saveFile.test.js`
- Modify: `src/saveLoad.js`. It takes `scenes = { get: () => list, set: (list) => void }`. `current()` passes `scenes.get()`. `apply()` calls `scenes.set(data.scenes || [])`.

**Interfaces:**
- Produces:
  - `Scene = { name: string, t0: number, t1: number }`
  - `setupSaveLoad({ ..., scenes })`

- [ ] **Step 1: Failing tests**:
  - `buildSave keeps named scenes`: passing `scenes: [{ name: '速攻①', t0: 1, t1: 4 }]` deep-equals the same list in the output.
  - `buildSave defaults scenes to an empty list`: omitting `scenes` gives `[]`.
- [ ] **Step 2: Run** `npm test`. Expected: those 2 fail.
- [ ] **Step 3: Implement** the change in `saveFile.js`, and the `scenes` hookup in `saveLoad.js`.
- [ ] **Step 4: Run** `npm test`. Expected: all pass.
- [ ] **Step 5: Commit.**

### Task 3: Scene panel UI

**Files:**
- Create: `src/sceneView.js`: `setupSceneView({ video, board, seek, main, analysis, ui, onChange }) -> { get scenes(), setScenes(list), refresh() }`
- Modify: `index.html`
  - Toolbar: add `<button id="scene-open" class="btn" hidden>📊 場面の分析</button>` after `#boxes-toggle`.
  - Inside `.court-pane`, after `.track-tools`, add `<div id="scene-panel" hidden>` containing:
    - the scene line: `#scene-range` text, `#scene-start` 「ここから」, `#scene-end` 「ここまで」, `#scene-loop` 「▶ くり返し再生」
    - a seg `#scene-draw` with buttons `trail` 動いた線 / `heat` ヒートマップ / `none` なし
    - `<table id="scene-table">`
    - the note
    - `#scene-save` 「この場面に名前を付けて残す」 and `#scene-list`
  - Footer: wrap `#seek` with an element that can hold `#seek-range`, the highlight behind the bar.
- Modify: `src/style.css`. Panel styles (max-height about 45% of the pane, scrolls), table, seek highlight, trails, heat.
- Modify: `src/main.js`. Create `sceneView`. Pass `scenes: { get: () => sceneView.scenes, set: (l) => sceneView.setScenes(l) }` to `setupSaveLoad`. Call `sceneView.refresh()` from `analysis.onChange`. `onChange` is `changed` (autosave).

**Interfaces:**
- Consumes: Task 1 (all functions); Task 2 (`Scene`); `analysis.tracking`, `analysis.result.fps`, `analysis.onChange`.

**Behavior:**
- `#scene-open` is visible when `analysis.result` exists, and toggles the panel and the class `main.scene-open`.
- **Opening with no scene chosen:** the scene is `normalizeScene(now - 5, now)`.
  - 「ここから」 and 「ここまで」 set t0/t1 from `video.currentTime`, through `normalizeScene`.
  - `#scene-range` shows `m:ss.s 〜 m:ss.s（n.n秒）`.
- **Recompute** (`collectTracks` + `computeStats`) when the scene changes, on `refresh()`, or when the panel opens.
- **Table:**
  - Columns: 番号 (`赤3`, `青1`) | 走った距離 | 最高速度 | 平均速度 | 一番近い相手との距離（平均）. `null` shows as `―`.
  - Then one totals row per team: `赤 合計` / `青 合計`, distance only.
  - Header click sorts by that column, descending; clicking again reverses.
  - Row click selects or deselects that player.
  - With no rows, show `この場面には、作戦盤に出ている選手がいません。`
- **Board layer** `g.scene-layer`, inserted before the analysis `.detections` layer. Redraw it on any scene, draw-mode or selection change.
  - **trail:** for each track, a polyline in the team color with an arrowhead at the last sample and its label. Split the polyline where `Δt > 1.0`. When a player is selected, the others get opacity 0.25.
  - **heat:** per team, `heatGrid` of that team's samples, drawn as cells filled with the team color at `opacity = value * 0.6`, skipping values below 0.05. When a player is selected, use only their samples.
- **Loop:** 「▶ くり返し再生」 toggles `.on`.
  - When turned on, seek to t0 and play.
  - While on, when `currentTime >= t1`, set it to t0.
  - Turn it off when the scene changes.
- **Seek highlight** `#seek-range`: an absolutely positioned band from `t0/duration` to `t1/duration` of the bar width. It is visible only while the panel is open.
- **Named scenes:**
  - 「この場面に名前を付けて残す」 opens `prompt('場面の名前', '場面' + (n+1))`, then pushes `{ name, t0, t1 }` and calls `onChange()`.
  - `#scene-list` shows one chip per scene. Tapping a chip selects that scene and seeks to t0. The chip's `×` removes it after `confirm('「name」を消しますか？')` and calls `onChange()`.
  - `setScenes(list)` replaces the list and re-renders.

- [ ] **Step 1: Implement** `src/sceneView.js`, the HTML, the CSS and the wiring.
- [ ] **Step 2: Run** `npm test` and `npm run build`. Expected: pass, and the build succeeds.
- [ ] **Step 3: Browser checks** (dev server, test video 2 through `samples/devsetup.js`, teams registered):
  1. Open the panel at 9 s. The range shows 4.0〜9.0. The table has rows for both teams, with numbers in sensible ranges (distance 0–60 m, max speed under 33 km/h). Each team's totals equal the sum of its rows.
  2. Moving lines appear on the board. Selecting a row dims the others. Heat map mode shows colored cells. なし clears the drawing.
  3. Set ここまで before ここから: the range is still valid (swapped).
  4. Turn くり返し再生 on: playback jumps back to t0 after passing t1.
  5. Keep a named scene, then save. The file has `scenes` with the scene. Reload, open the file and the video: the chip is back, and tapping it selects the scene.
  6. Open a stage-5 save file with no `scenes`: it opens with no chips and no error.
  7. A scene of 0.5 s at 13.9 s, near the end with few players: there is no error, and the empty message appears if there are no rows.
  8. The seek highlight matches the scene, and hides when the panel closes.
- [ ] **Step 4: Commit.**
