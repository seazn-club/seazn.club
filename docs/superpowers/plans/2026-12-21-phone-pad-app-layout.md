# App-style Phone Pad Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Below 768px, cricket and badminton are scored on a full-screen, app-style pad on both the courtside link and the fixture page.

**Architecture:** `PadHostV3` keeps all scoring state and branches its render to a new `PhonePad` when the viewport is a phone and the skin declares `phoneBoard`. The board is data built by the skin; keys reuse the skin's `TileSpec`s, and every unplaced tile goes to More. The host pages draw only the Start state and the fixture page's open/close.

**Tech Stack:** Next.js (read `node_modules/next/dist/docs/` first), React, TypeScript 7, Tailwind v4, Vitest (`environment: "node"`), Playwright.

**Spec:** `docs/superpowers/specs/2026-12-21-phone-pad-app-layout-design.md`. Mockups (layout only): `~/seazn-artifacts/2026-12-21_phone-pad-cricket_ppc21a01/{pad,bpad}.html?v=a`.

## Global Constraints

- Worktree `/Users/ashokhein/github/seazn.club-worktrees/phone-pad`, branch `feat/phone-pad`. Prefix every command with `cd` to it. The main checkout is stale: never read or edit it.
- Phone mode: width below 768 **and** height at least 440, re-decided only when the width changes.
- At 768 and up nothing changes: no edit to an existing desktop class string or mount result.
- No engine, API, database or scoring-payload change. No *Other runs*, no game or match point.
- No sport name or sport condition in any file under `scorepad/v3/phone/`.
- Targets at least 44px. Cricket heights: runs 64, extras 48, actions 56, gap 8.
- House theme only: `sportThemeStyle`, `NIGHT_TILE_CLASSES`, existing tokens. Never the mockups' hex values or fonts.
- Every new string in `en`, `es`, `fr`, `nl` `ui.json`, then `npm run i18n:gen-keys` and `npm run i18n:check`. Reuse an existing key where the words match.
- UI tasks: load `frontend-design`. Local servers and builds only through the `seazn-local-env` skill's script.
- Tests: the listed tests and the specs covering changed files only. No full suite, no mutation sweeps. Vitest runs as `cd apps/web && npx vitest run <paths> --reporter=json --outputFile=<scratch>/r.json`; report `numPassedTests/numTotalTests` and confirm the paths in `testResults[].name`.
- The worktree has no `node_modules`: set it up with the `seazn-local-env` skill before Task 1.
- Agents: `implementer`, `reviewer`, `scout` (Opus), never the `-sonnet` types. Agents do not dispatch CI e2e.
- Paths below starting `v3/` mean `apps/web/src/components/v2/scorepad/v3/`; `v2/` means `apps/web/src/components/v2/`.

## Review Focus

1. **The on-screen keyboard opens** in a sheet and the height drops to 300: the phone layout and the half-filled sheet stay. (Task 1)
2. **Another device scores between my tap and my Undo:** Undo is disabled, and their entry is not voided. (Task 2)
3. **Two quick taps on the same key:** both count, or the second is visibly refused; never a silent loss. (Task 8)
4. **A 43-character player or team name at 320:** truncates, no sideways scroll, no key moves. (Tasks 8, 10)
5. **Browser Back or reload with a tap still held or offline:** the pad closes or reopens and the tap still reaches the ledger. (Task 7)

## Files

| File | Responsibility |
|---|---|
| `v3/phone/types.ts` | The phone board contract |
| `v3/phone/use-phone-pad.ts` | Phone mode decision |
| `v3/phone/place-keys.ts` | Tiles to keys, the rest to More |
| `v3/phone/undo-target.ts` | The Undo rule |
| `v3/phone/phone-shell.tsx` | Full-screen frame and top bar |
| `v3/phone/phone-sheet.tsx` | Bottom sheet, focus, dismissal |
| `v3/phone/phone-pad.tsx` | Composes board, last-tap line, keys, sheets, menu |
| `v3/phone/innings-board.tsx`, `v3/phone/fit-board.ts` | Keypad-sport board and its height rule |
| `v3/phone/halves-board.tsx` | Two-halves board |
| `v3/skins/cricket-phone.ts`, `v3/skins/badminton-phone.ts` | Each sport's `phoneBoard` |

---

### Task 1: Phone mode and key placement

**Files:** Create `v3/phone/types.ts`, `use-phone-pad.ts`, `place-keys.ts`; modify `v3/types.ts` (`SkinDefV3`); test `v3/phone/__tests__/use-phone-pad.test.ts`, `place-keys.test.ts`.

**Interfaces — Produces:**

```ts
// types.ts
export type PhoneKeyLook = "run" | "boundary" | "extra" | "out" | "plain";
/** `tile` is a TileSpec id. `standIn` keeps a disabled key in place when the skin withholds the tile. */
export type PhoneKey =
  | { tile: string; look: PhoneKeyLook; standIn?: { label: MessageKey; sublabelText?: string } }
  | { control: "undo" | "more" };
export type PhoneRow = { height: "run" | "extra" | "action"; keys: readonly PhoneKey[] };
export interface PhonePerson { id: string; name: string; figures: string; mark?: "on" | null }
export interface PhoneChip { text: string; tone: "dot" | "run" | "boundary" | "extra" | "wicket" }
export interface PhoneInningsBoard {
  kind: "innings"; title: string; big: string; bigNote: string; lines: readonly string[];
  people: readonly PhonePerson[]; strip: { label: string; chips: readonly PhoneChip[] } | null; notice: string | null;
}
export interface PhoneHalf {
  side: "home" | "away"; name: string; big: string; serving: string | null; lit: boolean;
  periods: readonly { value: string; won: boolean }[]; card: "caution" | "dismissal" | null;
  tap: TapEvent | null; hint: string | null;
}
export interface PhoneHalvesBoard { kind: "halves"; tally: string; left: string; right: string | null; halves: readonly [PhoneHalf, PhoneHalf] }
/** A question the pad opens by itself, answered through existing context slots. */
export interface PhoneQuestion { id: string; title: string; slots: readonly string[]; preselect: Readonly<Record<string, string>> }
export interface PhoneBoardSpec {
  board: PhoneInningsBoard | PhoneHalvesBoard; rows: readonly PhoneRow[];
  /** Where Undo sits: a key in `rows`, or beside the last-tap line. */
  undo: "key" | "line";
  question: PhoneQuestion | null; result: string | null;
  /** Rows More shows beside tiles and engine actions, e.g. a pending pick that is not a tile. */
  extraActions: readonly { id: string; label: string; select: { slotId: string; personId: string } }[];
  players: readonly { heading: string; people: readonly PhonePerson[] }[] | null;
}
// v3/types.ts, SkinDefV3:   phoneBoard?(view: View, t: TFn): PhoneBoardSpec | null;

// use-phone-pad.ts
export function isPhoneViewport(width: number, height: number): boolean;
export function nextPhoneMode(prev: { width: number; phone: boolean } | null, width: number, height: number): { width: number; phone: boolean };
export function usePhonePad(): "unknown" | "phone" | "wide"; // "unknown" on the server and first render

// place-keys.ts
export type PlacedKey = { kind: "tile"; tile: TileSpec; look: PhoneKeyLook } | { kind: "stand-in"; id: string; label: MessageKey; sublabelText?: string; look: PhoneKeyLook } | { kind: "control"; control: "undo" | "more" };
export function placeKeys(rows: readonly PhoneRow[], tiles: readonly TileSpec[]): { rows: { height: PhoneRow["height"]; keys: PlacedKey[] }[]; more: TileSpec[] };
```

- [ ] **Step 1: Failing tests**

```ts
expect(isPhoneViewport(767, 440)).toBe(true);
expect(isPhoneViewport(768, 900)).toBe(false);
expect(isPhoneViewport(667, 375)).toBe(false);
// Review Focus 1: keyboard, same width
expect(nextPhoneMode({ width: 390, phone: true }, 390, 300)).toEqual({ width: 390, phone: true });
expect(nextPhoneMode({ width: 390, phone: true }, 844, 390).phone).toBe(false);
```

`place-keys`: a placed id returns its own `TileSpec` object (same reference); an unplaced tile is in `more` once; the tile whose sheet is `MORE_SHEET_KEY` is in neither; a missing id with `standIn` gives a stand-in and without one gives no key; `placed + more + 1 (More tile) === tiles.length`, and the test fails if `tiles.length` is 0.

- [ ] **Step 2:** Run both files. Expected: FAIL, modules not found.
- [ ] **Step 3:** Implement. `usePhonePad` uses `useSyncExternalStore` as `scorebug.tsx`'s `useIsPhone` does, with a module-level cached mode run through `nextPhoneMode` on `resize`.
- [ ] **Step 4:** Run again. Expected: PASS. Then `npx tsc --noEmit -p apps/web` through `seazn-env heavy`.
- [ ] **Step 5:** Commit `feat(phone-pad): phone mode and key placement`.

### Task 2: Undo takes back only your own entries, repeatedly

**Files:** Create `v3/phone/undo-target.ts`; test `v3/phone/__tests__/undo-target.test.ts`.

**Interfaces — Produces:** `export function phoneUndoTarget(events: readonly ActivityEvent[], heldId: string | null, ownEventIds: ReadonlySet<string>, deviceLinkId: string | null): string | null`

Rule: the held id if there is one. Otherwise the newest event that is neither a void nor voided; return it only if `ownEventIds` has it, `isVoidableEventType` allows it and `activityRowState(...).canVoid` is true; else `null`. Ownership is required on the console too, where `activityRowState` treats every row as owned.

- [ ] **Step 1: Failing tests**, events written `[mine a, mine b]` and so on:
  - held id wins over everything
  - `[a, b]` gives `b`; `[a, b, void(b)]` gives `a`; `[a, b, void(b), void(a)]` gives `null`
  - Review Focus 2: `[a mine, x theirs]` gives `null` with `deviceLinkId` null and with it set; `[a mine, x theirs, void(x)]` gives `a`
  - `[core.start]` gives `null`; `[]` gives `null`
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** Run. Expected: PASS.
- [ ] **Step 5:** Commit `feat(phone-pad): undo rule`.

### Task 3: The frame, sheets and the pad host branch

**Files:** Create `v3/phone/phone-shell.tsx`, `phone-sheet.tsx`, `phone-pad.tsx`; modify `v3/pad-host.tsx`, `v2/scorepad/registry.tsx` (`ScorePad`, line 283: forward the new prop), four `ui.json`; test `v3/phone/__tests__/phone-pad.test.tsx`.

**Interfaces**
- Consumes: Tasks 1 and 2.
- Produces:

```ts
export interface PhoneHostProps { open: boolean; exit: { label: string; onExit: () => void } | null; menu?: ReactNode }
// PadHostV3Props and ScorePad gain:  phone?: PhoneHostProps   (absent = never a phone pad)
export function PhoneShell(p: { exit: PhoneHostProps["exit"]; status: ReactNode; tally?: string; onMenu?: () => void; children: ReactNode }): ReactNode;
export function PhoneSheet(p: { title: string; onDismiss: (() => void) | null; children: ReactNode }): ReactNode;
```

DOM contract the e2e tasks rely on: `data-role="phone-pad"`, `phone-board`, `phone-last`, `phone-keys`, `phone-sheet`; keys `data-key="<tile id | undo | more>"`; halves `data-half="home|away"`.

- [ ] **Step 1: Failing tests** (`renderToStaticMarkup`, a fake skin with one `phoneBoard`): each key renders with its tile's label and `disabled`; an open sheet disables every key; a skin without `phoneBoard`, or `phone` absent, renders `data-role="pad-v3"` as before; a refusal shows in `phone-last` with Dismiss; a held tap shows *Add detail* and no dock.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement the shell and sheet.** Shell: `fixed inset-x-0 top-0 z-50 h-dvh` (see the note in `globals.css` on why not `inset-0`), safe-area padding, page scroll locked while mounted, `useWakeLock(true)`. Sheet: `role="dialog"`, `aria-modal`, focus trapped and returned, at most `88dvh`, outside tap and Escape call `onDismiss`; `null` means it cannot be dismissed.
- [ ] **Step 4: Implement `PhonePad` and the branch.** `PadHostV3` passes it the values and handlers it already computes; no scoring logic is copied. Guided sheets, swap sheet, More list, `ChoiceDock` and `EndingPrompt` render inside `PhoneSheet` (the last two not dismissable except by their own cancel). *Add detail* opens `DetailDock` in a sheet. The menu holds activity with Void, recording level and `phone.menu`. Clock and rules-changed banner render above the board when present. When `phone` is given, the skin has a board and mode is `"unknown"`, today's tree renders with `max-md:invisible`, so a phone never flashes it. When mode is `"phone"` and `open` is false, render nothing visible but stay mounted.
- [ ] **Step 5:** Run the new test and `v3/__tests__/{pad-host.test.ts,phone-classes.test.tsx,pad-host-open-sheet.test.tsx,refused-write.test.ts}`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(phone-pad): frame, sheets and pad host branch`.

### Task 4: Cricket board and keys

**Files:** Create `v3/skins/cricket-phone.ts`, `v3/phone/innings-board.tsx`, `v3/phone/fit-board.ts`; modify `v3/skins/cricket.tsx` (register `phoneBoard`; export helpers it needs, no logic moved); test `v3/skins/__tests__/cricket-phone.test.ts`, `v3/phone/__tests__/fit-board.test.ts`.

**Interfaces — Produces:** `export function cricketPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null`; `export interface BoardFit { gap: 4 | 8; linesJoined: boolean; strip: boolean; compact: boolean; last: boolean; keys: { run: number; extra: number; action: number } }`; `export function fitBoard(height: number): BoardFit`

Rows: `run0 run1 run2` / `run3 run4* run6*` / `wide extra-noball extra-bye extra-legbye` / `wicket undo more` (`*` boundary). Without ball tiles (no players, or a low recording level): one `overSummary` key at run height, then `undo more`.

- [ ] **Step 1: Failing tests.** Build states with `v3/__tests__/_cricket-fold.ts`, never by hand:
  - after `0, 1, 4`: `big` "5/0", strip chips `· 1 4`, the striker marked `on`
  - for every phase and band 0 to 3, `placeKeys` loses no tile; assert the number of combinations checked is above 0
  - the level without balls gives exactly the keys `overSummary, undo, more`
  - `fitBoard` drops things in the spec's order as height falls: gap, joined lines, strip, compact, last-tap line, then keys; at 460 every key is at least 44; at 664 nothing is dropped
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. `fitBoard` follows `cricketBoardFit.ts` in `seazn.club.capture` (rungs in order, first that fits). Run keys grow to at most 80 with spare height.
- [ ] **Step 4:** Run, plus `v3/skins/__tests__/cricket.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(phone-pad): cricket board and keys`.

### Task 5: Cricket questions, Players and result

**Files:** Modify `v3/skins/cricket-phone.ts`, `v3/phone/phone-pad.tsx`; create `v3/phone/question-sheet.tsx`, `players-sheet.tsx`; test `v3/skins/__tests__/cricket-phone-questions.test.ts`, `v3/phone/__tests__/question-sheet.test.tsx`.

**Interfaces — Consumes:** `buildContext` slots (`striker`, `nonStriker`, `bowler`), with `candidates`, `blocked` reasons and `candidateMeta`. **Produces:** `question`, `extraActions`, `players` and `result` filled in the cricket spec.

- [ ] **Step 1: Failing tests**
  - innings not begun: `question.slots` is `["striker","nonStriker"]` with the first two of the batting order in `preselect`; once both are picked it is `["bowler"]` with `preselect` `{}`
  - over complete: `question` asks `bowler`, and the previous bowler is blocked with a reason
  - mid-over, and with a wicket sheet pending: `question` is `null`
  - a second innings and a super over ask the same questions, with the innings named in `title`
  - swap strike is one `extraActions` row between balls and absent when `swapCandidates` gives none
  - a decided match: `result` names the winner, `rows` is `[]`, and the post-match scorecard action is still reachable in More
  - question sheet: blocked candidates are disabled and show the reason; nothing is sent until the openers are confirmed; Undo is shown on it
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. Answers go through the context strip's existing `onSelect`; confirming openers selects both slots.
- [ ] **Step 4:** Run. Expected: PASS. **Step 5:** Commit `feat(phone-pad): cricket questions, players and result`.

### Task 6: Courtside link

**Files:** Modify `v2/device-score-pad.tsx`, `v2/fixture-console.tsx` (`shouldMountPad` only), `v3/start-match-control.tsx`; create `v3/phone/phone-start.tsx`; test `v2/__tests__/device-score-pad-phone.test.tsx`, `v3/skins/__tests__/cricket-start-toss.test.ts` (extend).

**Interfaces — Produces:** `shouldMountPad(args: { decided: boolean; padSpec: PadSpec; keepOnPhone?: boolean })`, true when `keepOnPhone`; `StartWithTossInput.cricketToss?: boolean`; `StartWithToss.skip: (() => void) | null`; `PhoneStart(p: { exit; card: ReactNode; home: TossSide; away: TossSide; start: StartWithToss; busy: boolean; msg })`.

- [ ] **Step 1: Failing tests:** `keepOnPhone` keeps a decided pad; omitted, every existing case is unchanged. `cricketToss: true` on an ordinary cricket match asks who won, then bat or bowl, then sends the toss **before** `core.start`; `skip` sends only `core.start`; carrom without `quickMatchToss` still starts plainly. A quick match has no `skip`, as today.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** In phone mode, for a skin with `phoneBoard`: before the start draw `PhoneStart` (the existing match card, Start, toss with team names as two large buttons); after it mount `ScorePad` with `phone={{ open: true, exit, menu }}`, where `exit` is the quick match's Back or `null`, and `menu` holds the time call and *Open in app*. The page's own card, "Void my last entry" and decided line are not drawn in phone mode. Waiting, dead-link and view-only screens are unchanged.
- [ ] **Step 4:** Run, plus every `v2/__tests__/device-score-pad*.test.tsx` and `device-pad-*.test.tsx`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(phone-pad): courtside link`.

### Task 7: Fixture page

**Files:** Modify `v2/fixture-console.tsx`; create `v3/phone/use-pad-open.ts`; test `v3/phone/__tests__/use-pad-open.test.ts`; e2e `apps/web/e2e/mobile/phone-pad-console.spec.ts`.

**Interfaces — Produces:** `export function usePadOpen(): { open: boolean; openPad: () => void; closePad: () => void }`, stored as `?pad=open` through `history.pushState`; closing goes back when this page pushed the entry, else replaces the URL.

- [ ] **Step 1: Failing unit test** for the URL logic: opening adds `pad=open` and keeps other parameters; closing removes only it.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3: Implement.** In phone mode, for a skin with `phoneBoard`, the scoring section shows the score and one button: *Score* (`data-testid="phone-pad-open"`), or *Start match* before the start, which opens the pad on its Start state. `ScorePad` stays mounted while closed. Header, panel bar, ledger and lineups stay on the page.
- [ ] **Step 4: E2E spec** (cricket fixture from `seedRosteredFixture`): open, score a 1, press browser Back: the page shows, `scrollY` works again, and the ledger gains the ball. Reload with the pad open: it reopens. Review Focus 5: go offline, tap 2, reload once online: the ledger holds the 2 exactly once.
- [ ] **Step 5:** Run the unit test, `v2/__tests__/fixture-console*.test.ts*`, and the spec with `--project=mobile-320 --project=mobile-14`. Expected: PASS.
- [ ] **Step 6:** Commit `feat(phone-pad): fixture page`.

### Task 8: Cricket proven in the browser

**Files:** Create `apps/web/e2e/mobile/phone-pad-cricket.spec.ts`; modify `apps/web/e2e/mobile/_shared.ts` and `{pads-core,quick-match,match-surfaces,organiser-console,open-in-app-pad}.spec.ts` beside it, where they drive a cricket pad, `AGENTS.md` (phone composition section), `apps/web/content/help/scoring/{device-links,corrections}.md`, `apps/web/content/help/sports/cricket.md`.

- [ ] **Step 1: Write the spec**, on the courtside link, from Start: toss, openers, bowler, then `0 1 4`, Wide with 1, Out (caught), next batter, Undo twice, the rest of the over, next bowler. Assert:
  - the ledger's event types and payloads after each stage; budget time as `Math.max(FLOOR, base + taps * (HOLD_MS + slack))`
  - key positions are identical before and after every tap, a wicket, a refusal and an Undo (tolerance 0.5px); report the comparisons made, zero fails
  - every key is at least 44px and `elementFromPoint` at its centre is the key; `document.documentElement.scrollHeight === innerHeight` and no sideways scroll
  - Review Focus 3: two quick taps on `1` give two balls, or one ball and a visible refusal
  - Review Focus 4: 43-character names
  - an extra pass at 320 x 460
  - at `tablet-768` and `tablet-834`: `phone-pad` is absent and `pad-v3` is shown
- [ ] **Step 2:** Add the control-set check: every tile and More action visible at 1280 has a key, a More row or a menu row at 320. Report the count.
- [ ] **Step 3:** Run it on all seven width projects against a `seazn-env` server (`BASE` is `localhost`). Fix what it finds.
- [ ] **Step 4:** Update the existing specs that now meet the phone pad: change how they reach a control, never what they assert. List each in the report.
- [ ] **Step 5:** `AGENTS.md`: state that the pad has a separate phone layout for skins with `phoneBoard`, that the one-DOM rule still binds everything else, and link the spec. Help pages: Undo, Start with toss and the *Score* button on a phone; follow `docs-follow-product`.
- [ ] **Step 6:** Commit `test(phone-pad): cricket on five phone widths; docs`.
- [ ] **Step 7: Owner checkpoint.** Real-product screens at 320 and 390 (start, toss, openers, live, each sheet, over end, Players, result, over-only) to a page on `127.0.0.1:8765`, beside the mockup. **Stop until the owner answers.**

### Task 9: Badminton board

**Files:** Create `v3/skins/badminton-phone.ts`, `v3/phone/halves-board.tsx`; modify `v3/skins/badminton.tsx` (register only); test `v3/skins/__tests__/badminton-phone.test.ts`, `v3/phone/__tests__/halves-board.test.tsx`.

**Interfaces — Consumes:** `buildTiles`, `serveContextOf`, `sanctionSheetKey`, `SET_SCORE_TILE_ID`, and the scorebug halves' own `tapEvent`. **Produces:** `export function badmintonPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null` with `undo: "line"`.

- [ ] **Step 1: Failing tests** (states folded through the engine):
  - a half's `tap` equals the scorebug half's `tapEvent`; it is `null` once decided
  - one action row: sanction home, sanction away, Set score; after the first rally Set score is a disabled stand-in in the same position; with sanctions switched off no sanction key shows
  - serving text and `lit` follow the serve and are absent when the server is unknown
  - finished games show in order with the winner's marked; `tally` is games won; decided gives `result`
  - `placeKeys` loses no tile in any phase or band
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. Home is on top. The whole half is one `<button>`; the flash is skipped under reduced motion.
- [ ] **Step 4:** Run, plus `v3/skins/__tests__/badminton.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(phone-pad): badminton board`.

### Task 10: Badminton proven, then ship

**Files:** Create `apps/web/e2e/mobile/phone-pad-badminton.spec.ts`; modify the badminton tests in `pads-core.spec.ts` and any other phone spec that drives badminton, `apps/web/content/help/sports/badminton.md`, `scripts/smoke.ts` (one probe that the courtside page serves the pad).

- [ ] **Step 1: Write the spec**, both doors, singles and doubles: Start, rallies to a game, a warning, Undo across the game's end, to the match's end, then Undo of the winning point returns to scoring. The same layout, hit-test, long-name, 320 x 460 and tablet assertions as Task 8.
- [ ] **Step 2:** Run on all seven width projects; update existing specs as in Task 8 Step 4. Run `e2e/scorepad-v3-{cricket,badminton}.spec.ts` for desktop. Expected: PASS.
- [ ] **Step 3:** Help page, `npm run openapi:gen` with no diff, lint through `rtk proxy npm run lint`. Commit `test(phone-pad): badminton; docs`.
- [ ] **Step 4: Owner checkpoint** as Task 8 Step 7, for badminton.
- [ ] **Step 5:** Whole-branch review by `reviewer`; fix findings. Rebase on `origin/main`. With the owner's go: push, open the PR (follow-ups: *Other runs*, game and match point, other sports), then one full CI e2e run on the branch.
- [ ] **Step 6:** Owner checks a real iPhone and Android phone on staging or a preview before merge.
