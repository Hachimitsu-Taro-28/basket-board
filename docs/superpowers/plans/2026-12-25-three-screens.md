# 三つの画面（準備・手直し・分析） Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Split the app into three screens (準備・手直し・分析) that each show only the tools for that job.

**Architecture:** One DOM; `document.body.dataset.screen` (`prep` / `fix` / `scene`) decides what CSS shows. `src/screenRules.js` holds the pure rules (unit-tested). `src/screens.js` owns the tabs, the four steps and the 表示 menu; `analysisView`, `calibration` and `sceneView` stop managing toolbar buttons and expose small methods instead.

**Tech Stack:** Vite 8 vanilla JS, SVG, `node:test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-25-three-screens-design.md`

## Global Constraints

- Calculation, tracking, AI analysis, the 1秒に3回 default and the save-file format do not change.
- Touch targets are at least 44px high; scene table rows are 28px. Press feedback on `:active`.
- Plain Japanese for high school and up. No decorative motion.
- Two-finger pinch zoom works on every screen. iPad Safari (both orientations) and PC browsers.
- At 1180×745 the scene table shows 10 players and the team totals without scrolling.

## Review Focus

- Opening a save file lands on 分析 at time 0: the first scene must be a real 0–5 s scene. Test: `initialScene at the start of the video` (Task 1).
- Results exist but only one team colour is registered: do not land on 分析. Test: `screenAfterLoad needs both team colours` (Task 1).
- Pressing another tab during calibration and cancelling the confirm must stay put. Browser check (Task 3).
- Opening another video while on 分析 must return to 準備 and stop the loop. Browser check (Task 3).
- Tapping or dragging a marker on 分析 must not create an edit. Browser check (Task 3).

### Task 1: Pure rules

**Files:** Create `src/screenRules.js`, `tests/screenRules.test.js`; modify `src/sceneStats.js`, `tests/sceneStats.test.js`.

**Produces:**
- `canOpen(screen, { analyzed }): boolean`
- `screenAfterLoad({ analyzed, teamsReady }): 'prep' | 'scene'`
- `stepStates({ video, calibrated, analyzed, teamsReady }): ('done' | 'now' | 'ready' | 'off')[]` for 動画・位置合わせ・AI解析・チーム色
- `initialScene(now, duration, len): { t0, t1 }` in `sceneStats.js`

- [ ] Write failing tests, run `node --test tests/*.test.js`, implement, rerun, commit.

### Task 2: Screens

**Files:** Create `src/screens.js`; modify `index.html`, `src/style.css`, `src/main.js`, `src/analysisView.js`, `src/calibration.js`, `src/sceneView.js`, `src/saveLoad.js`.

**Produces:**
- `analysis`: `setMode('view'|'fix'|'scene')`, `setShow(bool)`, `setHighlight(id|null)`, `onPick(f)` (scene tap → `"a3"`), `picking`, `finishPicking(): boolean`, `onTeamsDone(f)`
- `sceneView`: `setOpen(bool)`, `toggleSelect(id)`; ui gains `totals`, `listBtn`
- `saveLoad`: option `onApplied()`
- `setupScreens({...}) → { refresh(), show(screen), afterLoad(), setVideo(name|null) }`

- [ ] Implement, run tests and `npm run build`, commit.

### Task 3: Browser check

- [ ] Drive the dev server with a generated video and a synthetic save file: every spec rule under 切り替わりの決まり, every Review Focus line, screenshots at 1180×745, 820×1105 and 1080×735.
- [ ] Fix what fails, commit, push to `main-t2pekz`.
