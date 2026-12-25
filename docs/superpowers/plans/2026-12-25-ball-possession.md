# ボールを持っている選手 Implementation Plan

**Goal:** Show who has the ball, passes and shots automatically on 分析.

**Spec:** `docs/superpowers/specs/2026-12-25-ball-possession-design.md`

**Architecture:** `src/hoops.js` (pure) turns raw model output into people with evidence (`ref`,`have`,`shot`) and balls. `analyzeVideo` stores them on each detection. `src/possession.js` (pure) picks the holder over time from tracks and evidence. `analysisView` / `sceneView` draw it. No new dependencies.

## Review Focus
- Old save files (no ball data) still open and show 「–」.
- A referee mis-seen in one frame must not split or invalidate a player's track.
- A manual 「ボールを持っている」 wins over AI evidence and can be undone.
- A jump pass must not count as a shot; a turnover must not count as a pass.
- 1180×745 still shows 10 players and totals without scrolling.

- [x] Task 1: `readPeople` in hoops.js, tests
- [x] Task 2: `buildPossession`, `ballStats` in possession.js, tests
- [x] Task 3: detector, analysis, tracking (referee) wiring, tests
- [x] Task 4: 分析 / 手直し screens
- [x] Task 5: browser check with the real model and synthetic saves
