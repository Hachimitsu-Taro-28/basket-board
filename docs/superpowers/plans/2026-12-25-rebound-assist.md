# リバウンドとアシスト Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give every missed shot a rebounder and every made shot an assist, automatically and correctable, and show both in one box-score table.

**Architecture:** `buildPossession` already knows who held the ball when. A new pure module (`src/credits.js`) turns the shot list and those holds into one credit per shot. Corrections live in the saved shot records (`reb`, `ast`), so saving needs nothing new. The shot screen gains one row on the card and two columns in the table.

**Tech Stack:** Vite, plain JavaScript, SVG, `node:test`. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-12-25-rebound-assist-design.md`

## Global Constraints
- UI copy is Japanese; the exact words are in the spec. Buttons are at least 44px high. Pinch zoom keeps working.
- Save files keep `version: 1`; files saved before this open unchanged.
- One way to correct a person: tap the player in the video or on the board.
- No video, image or player data in the repository.

## Review Focus
- A shot whose result is unknown, a made free throw, and a missed free throw that is followed by another one get no credit.
- Changing the shooter, or made ↔ missed, must not leave a credit that no longer fits (assist by the shooter or by an opponent).
- A player who has a rebound or an assist but no shot still gets a row, and tapping that row works.
- A credited player who becomes 無効 turns into 「？」 and is not counted.
- Videos analysed without the ball, and shots added by hand, still open and can be filled in by tapping.

---

### Task 1: When was the holder last seen
**Files:** Modify `src/possession.js`. Test `tests/possession.test.js`.
**Interfaces:** Produces two more fields on every run: `last` (time the holder was last seen with the ball) and `firm` (seen for 0.3s or longer, or set by hand).
- [x] Failing tests: `last` / `firm` for one look, for two looks, and for a hold set by hand
- [x] Implement, all tests pass, commit

### Task 2: The credits
**Files:** Create `src/credits.js`. Modify `src/shots.js` (`mergeShots` and `changeShot` carry `reb` / `ast`). Test `tests/credits.test.js`, `tests/shotRecords.test.js`.
**Interfaces:** Produces `withCredits(shots, runs, tracking)` → the same list, each with `credit`: `null` (does not apply) or `{ kind: 'reb' | 'ast', team, label, chain, t, none, sure, hand }`; `team` is `null` when nobody is known, `none: true` means 「なし」. Saved records may hold `reb` / `ast`: a box key `"frame:person"`, or `null` for 「なし」.
- [x] Failing tests for every line of 決まり and 「？」 in the spec, and for the Review Focus
- [x] Implement, all tests pass, commit

### Task 3: Counting
**Files:** Modify `src/shots.js`, `src/analysisView.js`. Test `tests/shotRecords.test.js`.
**Interfaces:** `shotStats` rows gain `reb: [all, offensive]` and `ast`; `totals: { a, b }` become rows of the same shape (`{ team, points, made, tries, in, out, ft, reb, ast }`). Produces `needsCheck(shot)` (the credit is 「？」).
- [x] Failing tests: offensive or not, a row without shots, totals, a doubtful credit counts for the likely player, an unknown one for nobody
- [x] Implement, call `withCredits` in `recountShots()`, all tests pass, commit

### Task 4: The table
**Files:** Modify `src/statsTable.js`, `src/shotView.js`, `index.html`, `src/style.css`, `src/main.js`.
- [x] 「スタッツ」, nine columns, two total rows that stay visible, four screen sizes
- [x] Commit

### Task 5: The card
**Files:** Modify `src/shotView.js`, `index.html`, `src/style.css`, `src/main.js`.
- [x] The row for the credit, choosing by tap, 「なし」, the clip long enough to see it, the yellow box following the ball, 「？を確かめる」 in two steps
- [x] Browser check: every way to correct, save and reopen, old files, touch, four screen sizes
- [x] Commit

### Task 6: Verify and publish
- [x] All unit tests, the older browser checks, the build
- [x] Compare with the true rebounds and assists; write the numbers into the spec
- [x] Publish; check the published page
