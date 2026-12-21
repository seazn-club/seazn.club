# Scheduling Board Redesign Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Hide the bulk scheduling tools behind a warned "Advanced" control, let a match start at any minute and be drawn there on a ruler the organiser sizes, give each stage its own match length, print remote scoring QR sheets per court and per division, and move the division header's launch buttons beside Open.

**Architecture:** Three pull requests, each shippable alone. PR 1 is UI plus one request field. PR 2 replaces the board grid's row-cell placement with minute placement from one pure geometry module. PR 3 adds a per-stage length to the division's schedule settings and routes every read of a match's length through one pure resolver that prefers the stage's value over the division's.

**Tech Stack:** Next.js app in `apps/web` (read `apps/web/AGENTS.md`: this Next has breaking changes), TypeScript, zod schemas, vitest (`environment: "node"`, no DOM), Playwright e2e (CI only), `@seazn/engine` (not changed by this plan).

**Spec:** `docs/superpowers/specs/2026-12-06-schedule-board-redesign-design.md`

## Global Constraints

- All paths below are under `apps/web/src` unless they start with `e2e/`, `docs/` or `scripts/`.
- New branch per PR, in a worktree. Never check out in the main repo directory. No `git stash`.
- `components/v2/schedule-board.tsx` is over 1500 lines: read `apps/web/src/server/MODULARIZATION.md` first. New logic goes in new files under `components/v2/board/`; do not grow that file by more than the wiring.
- Every new or changed user-facing string goes in all 4 dictionaries (`dictionaries/{en,es,fr,nl}/ui.json`), then `pnpm run i18n:gen-keys` and `pnpm run i18n:check`.
- Every change ships a test that fails without it. Mutate each new guard once. Expected values come from the fixture data or the configured numbers, never from the code under test. Every sweep reports how many items it checked; zero is a failure.
- Run only the vitest paths covering changed files, from `apps/web`, with `--reporter=json --outputFile=<file>`; judge by `numPassedTests`/`numTotalTests`. No full suite, no full `tsc`, no bare `next build`.
- Agents never run Playwright locally. The orchestrator dispatches `gh workflow run e2e.yml --ref <branch> -f specs="<files>"` per spec set, and ONE full e2e run before each merge.
- UI is checked at 1280, 768 and 320 with no sideways page scroll. One DOM: `max-md:*` / `md:*`, never a second copy of a control.
- Existing testids keep their names: `schedule-auto`, `schedule-reflow`, `schedule-polish`, `board-ai-schedule`.
- Help, blog and marketing follow the product in the same PR: load `.claude/skills/docs-follow-product/SKILL.md` before opening each PR.
- The scheduling engine and the solver's step (`gridStepMinutes`) are not changed.
- Commits end with the attribution line the running session supplies. PR body ends `🤖 Generated with [Claude Code](https://claude.com/claude-code)`.

## Models

Owner rule of 2026-12-02 (memory `feedback_sonnet_only_2026_12_02`): every agent is a `-sonnet` type. One implementer seat and one reviewer seat per task; fold minor fixes into the same implementer.

| Work | Agent type | Effort |
|---|---|---|
| This plan and its review | Fable 5.2, this session, no subagents | n/a |
| Tasks 1 to 4, with 3b (PR 1) | `implementer-sonnet`, then `reviewer-sonnet` | high |
| Tasks 5 to 7 (PR 2) | `implementer-sonnet`, then `reviewer-sonnet` | high |
| Tasks 8 to 11 (PR 3) | `implementer-sonnet`, then `reviewer-sonnet` | high |
| Whole-branch review before each merge | `reviewer-sonnet` | high |
| Read-only "where is X" questions | `scout` | default |

PR 3 changes server scheduling and touches about 70 files that read a match's length. If a Sonnet implementer fails Task 9 twice, stop and ask the owner whether to use a stronger model; do not switch on your own.

## Review Focus

1. **A division whose stages all use the default length** must schedule, apply and draw exactly as before PR 3. Pinned in Task 9 (differential test against a board with no stage value set).
2. **A hand-timed match late in the day or on a clock-change day** (23:50 start, 20-minute match) must be drawn up to the end of its day without breaking the grid, and a typed time must round-trip on the venue clock. Pinned in Task 5 and Task 7. The part after midnight is not drawn on the next day (as today).
3. **A board with 5-minute rows on a phone** (168 rows, 320 wide) must not scroll sideways or lose drop targets. Pinned in Task 6's e2e.
4. **An organiser who never opens Advanced** must still be able to schedule a new stage. Pinned in Task 1 (stand-alone Auto-schedule on an empty stage).
5. **Sheets printed for one court when a match has no court** must not vanish silently: the "All courts" print still carries courtless matches, and a one-court print says how many were left out. Pinned in Task 3.

---

# PR 1 — branch `feat/board-advanced-tools`

### Task 1: The Advanced disclosure

**Files:**
- Create: `components/v2/board/advanced-tools.ts` (pure rules)
- Create: `components/v2/board/advanced-tools-panel.tsx` (the disclosure)
- Modify: `components/v2/schedule-board.tsx` (toolbar, about lines 1444 to 1545, and the bulk row, about 1724 to 1741)
- Modify: `dictionaries/{en,es,fr,nl}/ui.json`
- Modify: `e2e/helpers.ts`, plus the 9 e2e files that use the folded testids or the `+15m` / `−15m` buttons (find them by grepping those strings, not by file name)
- Test: `components/v2/board/__tests__/advanced-tools.test.ts`, `components/v2/board/__tests__/advanced-tools-panel.test.tsx`

**Interfaces:**
- Produces:
  - `advancedToolsLayout(i: { single: boolean; scheduledInStage: number }): { standaloneAuto: boolean; bulkDayTools: boolean }`
  - `handTimedAtRisk(fixtures: readonly Pick<BoardFixture, "stage_id" | "scheduled_at" | "schedule_source" | "schedule_locked">[], stageId: string): number`
  - `AdvancedToolsPanel(props: { label: string; warning: string; children: ReactNode })`, with `data-testid="board-advanced-toggle"` on the button and `data-testid="board-advanced-panel"` on the body
  - e2e helper `openBoardAdvanced(page: Page): Promise<void>` in `e2e/helpers.ts`

- [ ] **Step 1: Write the failing pure tests**

```ts
it("keeps Auto-schedule in the open only while the stage has nothing scheduled", () => {
  expect(advancedToolsLayout({ single: true, scheduledInStage: 0 })).toEqual({ standaloneAuto: true, bulkDayTools: true });
  expect(advancedToolsLayout({ single: true, scheduledInStage: 1 })).toEqual({ standaloneAuto: false, bulkDayTools: true });
});
it("offers the whole-day tools on the division board only", () => {
  expect(advancedToolsLayout({ single: false, scheduledInStage: 4 }).bulkDayTools).toBe(false);
});
it("counts hand-timed matches of the stage that are scheduled and not locked", () => {
  const f = (o: object) => ({ stage_id: "s1", scheduled_at: "2027-01-09T09:20:00Z", schedule_source: "manual", schedule_locked: false, ...o });
  expect(handTimedAtRisk([f({}), f({ schedule_locked: true }), f({ schedule_source: "auto" }), f({ scheduled_at: null }), f({ stage_id: "s2" })], "s1")).toBe(1);
  expect(handTimedAtRisk([], "s1")).toBe(0);
});
```

- [ ] **Step 2: Run and see them fail** — `cd apps/web && npx vitest run src/components/v2/board/__tests__/advanced-tools.test.ts --reporter=json --outputFile=<file>`; expected: module not found.

- [ ] **Step 3: Implement the two functions in `advanced-tools.ts`.** Before writing `handTimedAtRisk`, open `server/usecases/schedule/move.ts` and confirm the stored value for a hand move is the string `"manual"` (line ~344); use that literal.

- [ ] **Step 4: Write the failing panel test** (`renderToStaticMarkup`, as the other `.test.tsx` files in this folder do): closed by default, the body is NOT in the markup (rendered conditionally, not hidden by a class); the button carries `aria-expanded="false"` and `aria-controls`. Anchor attribute probes on `="`.

- [ ] **Step 5: Implement `AdvancedToolsPanel`.** `useState(false)`, nothing persisted. Body: the warning line in the amber notice style already used by `board-freeze` when frozen, then `children`. Button classes `btn btn-ghost min-h-11 px-3 py-1.5 text-xs`.

- [ ] **Step 6: Wire `schedule-board.tsx`.**
  - Compute `scheduledInStage` from the board's fixtures for `activeStage.id` with a non-null `scheduled_at`.
  - `standaloneAuto` true: render the existing `schedule-auto` button outside the panel and do NOT render it inside (one element per testid).
  - Inside the panel: the joined group (Auto-schedule unless stand-alone, Re-flow, Improve times), then `board-ai-schedule`, then, when `bulkDayTools` and day view, the existing shift buttons with `data-testid="board-shift-back"`, `board-shift-forward`.
  - Delete the shift/swap span from the density row. On the competition board the shift buttons render nowhere.
  - Swap courts is removed from the product (owner, 2026-12-06): delete the button, `swapCourts` in `use-board-actions.ts` (~857), its dictionary keys, its help text, and any test or e2e step that uses it. Removed code gets no absence test.
  - Keep `<Tip id="schedule.locking" />` beside the panel button.

- [ ] **Step 7: Dictionary keys** — `board.advanced.toggle` ("Advanced"), `board.advanced.warning` ("These tools move many matches at once. Times you set by hand can change unless the match is locked."), `board.advanced.wholeDay` ("Whole day"). All 4 locales, then gen-keys and i18n check.

- [ ] **Step 8: e2e.** Add `openBoardAdvanced` (wait for the toggle `toBeAttached`, click it only if `aria-expanded="false"`, then wait for the panel). In every spec found by the grep, call it before the first folded control is touched. Do not weaken any assertion. Add to the board's existing desktop spec: toggle closed on load; on the competition board the panel contains no `board-shift-forward`; on an empty stage `schedule-auto` is visible without opening.

- [ ] **Step 9: Run** the two new test files plus `src/components/v2/board`; mutate (`standaloneAuto: true` always; drop the `schedule_locked` test in `handTimedAtRisk`) and confirm a test dies for each. Restore.

- [ ] **Step 10: Commit** `feat(board): bulk scheduling tools behind an Advanced control`.

### Task 2: Warnings before a bulk change

**Files:**
- Modify: `components/v2/board/advanced-tools.ts`, `components/v2/schedule-board.tsx` (the `pendingAction` state at ~764 and its `ConfirmDialog` at ~1974), dictionaries
- Test: `components/v2/board/__tests__/advanced-tools.test.ts`

**Interfaces:**
- Consumes: `handTimedAtRisk` (Task 1).
- Produces: `dayMoveCount(fixtures: readonly Pick<BoardFixture, "scheduled_at" | "status">[], day: string): number`. It counts what `bulkMove` (`use-board-actions.ts:802`) will try: `status === "scheduled"`, a non-null start, on that day by `dayKey` from `lib/schedule-board.ts`.

- [ ] **Step 1: Failing tests.** Three scheduled matches on 2027-01-09, a fourth on that day whose status is not `scheduled`, and one on 2027-01-10: `dayMoveCount(..., "2027-01-09")` is 3; an empty day is 0.
- [ ] **Step 2: Run, see fail. Step 3: implement.**
- [ ] **Step 4: Wire.** `pendingAction` gains kind `"shift"` (with `minutes: -15 | 15`). The shift buttons set it instead of calling the action; confirm runs `actions.shiftDay`. Dialog copy: `board.confirm.shift` ("Move all {count} matches on {day} by {minutes} minutes?"). A count of 0 disables the button rather than opening an empty dialog.
- [ ] **Step 5:** For `build`, `reflow`, `polish`, add one line to the existing dialog when `handTimedAtRisk(...) > 0`: `board.confirm.handTimed` (plural `.one`/`.other`: "{count} match you timed by hand is not locked and may move."). No line at 0.
- [ ] **Step 6:** Unit test the line's presence with a board fixture set where the count is 2 and where it is 0 (negative and positive pair). e2e: shift forward shows the dialog with the day's count read from the fixtures the spec created, and cancelling moves nothing.
- [ ] **Step 7: Run, mutate once (always 0), commit** `feat(board): confirm whole-day moves, warn about hand-timed matches`.

### Task 3: Scorer sheets per court and per division

**Files:**
- Modify: `server/api-v1/schemas/scoring.ts` (`ScorerSheetsRequest`, ~406), `server/usecases/scorer-sheets.ts` (the candidate filter, ~193), `app/api/v1/competitions/[id]/exports/scorer-sheets/route.ts` (pass-through and file name, ~30 and ~57)
- Modify: `components/v2/print-scorer-sheets.tsx`, `app/o/[orgSlug]/c/[compSlug]/schedule/page.tsx` (~183 to 204), `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/schedule/page.tsx`
- Modify: dictionaries; regenerate OpenAPI with `pnpm run openapi:gen` (CI has a drift check)
- Test: the existing scorer-sheets usecase test file beside `server/usecases/scorer-sheets.ts` (find by grepping `loadSheetCandidates`), `components/v2/__tests__/print-scorer-sheets-body.test.ts`

**Interfaces:**
- Produces:
  - request field `courtId: z.uuid().optional()`
  - response header `X-Sheets-Courtless-Skipped: <n>` when `courtId` is set and n > 0
  - `sheetRequestBody(i: { day: string; divisionId: string | null; courtId: string | null }): { date: string; divisionId?: string; courtId?: string }`
  - `PrintScorerSheets` new props: `divisions?: readonly { id: string; name: string }[]`, `fixedDivisionId?: string`, `courts: readonly { id: string; name: string }[]`

- [ ] **Step 1: Failing usecase tests (DB).** One day, two divisions, courts A and B, one match with no court. Assert by match codes the test created: `courtId: A` returns only A's matches and reports 1 courtless skipped; `divisionId` plus `courtId` returns the intersection; no `courtId` still includes the courtless match; a court with nothing refuses with `NO_FIXTURES_ON_DAY`. Report the number of cards checked.
- [ ] **Step 2: Run, see fail. Step 3: implement** schema field, the filter (`if (courtId !== undefined && r.court_id !== courtId) continue;` with a skipped-courtless counter), route pass-through, header, file name gaining `-court-<name slug>`.
- [ ] **Step 4: Failing test for `sheetRequestBody`:** nulls are omitted, not sent as `null`; `fixedDivisionId` wins over a chosen division.
- [ ] **Step 5: Implement the control.** Two selects after the day select: Division ("All divisions" first; hidden when `fixedDivisionId` is set) and Court ("All courts" first). Court names come from the page (`courtNamesById`, as the sheet itself names them). When the response carries the skipped header, show `sheets.courtlessSkipped` ("{count} matches with no court were left out."). Keep the existing refusal copy.
- [ ] **Step 6: Mount on the division schedule page** with the same `printable` rule as the competition page (`canEdit && !billingFrozen`), `fixedDivisionId={division.id}`, days from `listSheetDays` narrowed to the division (add an optional `divisionId` argument to `listSheetDays` if it has none; test it).
- [ ] **Step 7:** `pnpm run openapi:gen`; commit the regenerated file. Run tests, mutate the court filter (delete the `continue`), restore.
- [ ] **Step 8: Commit** `feat(sheets): print scoring QR sheets per court and per division`.

### Task 3b: AI schedule is ask, response, apply

**Files:**
- Modify: `components/v2/board/ai-console-state.ts` (`AiStep` ~19, `GOTO_STEP` ~331), `components/v2/board/ai-console.tsx` (`STEPS` ~326, step-done rule ~348, the two forward buttons ~1526 to 1540, the officials mount ~979), dictionaries (step labels), `e2e/ai-architect.spec.ts`
- Modify: `content/help/scheduling/ai-officials.md`, `ai-scheduling.md`, `ai-review.md`, `ai-credits.md`, and the copy tests that pin them (`lib/__tests__/help-copy-truth.test.ts`, `ai-credit-help-copy.test.ts`)
- Test: the existing reducer test file for `ai-console-state.ts` (find by grepping `GOTO_STEP` under `__tests__`)

**Interfaces:**
- Produces: `AI_OFFICIALS_STEP = false` and `aiSteps(): AiStep[]` in `ai-console-state.ts` (`["brief", "schedule", "apply"]` while the constant is false). The stepper and every "next step" decision read `aiSteps()`.

Owner, 2026-12-06: no officials step in AI scheduling "for now". Switch it off; do not delete `ai-officials-review.tsx`, `officials-ai.ts` or their tests.

- [ ] **Step 1: Failing tests.** `aiSteps()` is exactly `["brief", "schedule", "apply"]`. Stepper markup (`renderToStaticMarkup`): three step buttons, counted. Response step markup: one forward button, and it dispatches to `"apply"`. Sequence in the reducer: brief, run, response, apply, then back to brief and run again reaches apply again.

The reducer itself is NOT changed: it still accepts the `"officials"` step, so `__tests__/ai-console-officials-autorun.test.tsx` and the other officials tests stay green and untouched. Only what the organiser can reach changes: the stepper list and the forward button.
- [ ] **Step 2: Run, see fail. Step 3: implement.** The response step keeps ONE forward button, primary, labelled with the existing `board.ai.next.apply`. `ai-competition-console.tsx` has no officials step (read 2026-12-06: its two mentions are a header comment), so it is not touched.
- [ ] **Step 4: e2e.** `e2e/ai-architect.spec.ts`: the test "pro: brief → run → CLEAN → officials → apply → undo" (~229) becomes brief, run, apply, undo, with the stepper's three steps counted. Its officials roster setup (~168) goes with the officials leg. No test asserts the officials screen is absent beyond the step count.
- [ ] **Step 5:** Help pages and their copy tests; `ai-officials.md` says the feature is paused, per the docs-follow-product skill.
- [ ] **Step 6: Mutate** (constant to `true`: the step-count test dies), restore. **Commit** `feat(ai-schedule): three steps, officials step switched off`.

### Task 3c: Finished matches are grey

**Files:**
- Create: `components/v2/board/card-look.ts`, `components/v2/board/__tests__/card-look.test.ts`
- Modify: `components/v2/board/fixture-block.tsx` (root `className` and `style` ~98 to 106, status word ~188), `components/v2/schedule-board.tsx` (week list `<li>` ~2267 to 2299; file is over 1500 lines, read `server/MODULARIZATION.md` first and change only those lines)
- Test: the e2e spec that already opens a board holding a decided match (grep `data-fixture-id` together with a result being recorded); one `e2e/mobile/` area file

**Interfaces:**
- Produces: `cardLook(status: string): "finished" | "live" | "plain"` and `winnerSide(f: Pick<BoardFixture, "outcome" | "home_entrant_id" | "away_entrant_id">): "home" | "away" | null` in `card-look.ts`. `FINISHED_CARD_STATUSES = new Set(["decided", "finalized", "forfeited", "abandoned", "cancelled"])`; `"in_play"` is live; everything else plain. If `BoardFixture` has no entrant id fields under those names, use the names it has and report it.

Owner, 2026-12-06: grey out decided matches; no hide switch.

- [ ] **Step 1: Failing tests.** `cardLook` over every member of `FIXTURE_STATUSES` (`lib/fixture-status.ts`), with the count of statuses checked asserted equal to the list's length: the five above are `"finished"`, `in_play` is `"live"`, `scheduled` and `needs_decision` are `"plain"`. An unknown string is `"plain"`. `winnerSide`: a win naming the home entrant, a win naming the away entrant, a win naming neither, an outcome that is not a win, `null`. Card markup (`renderToStaticMarkup` of `FixtureBlock`): a decided card carries `data-look="finished"` and no division tint in its `style`; an `in_play` card carries `data-look="live"` and keeps the tint.
- [ ] **Step 2: Run, see fail. Step 3: implement.** A finished card: `bg-slate-100 text-slate-500 border-slate-300`, left stripe `border-l-slate-300`, no `divisionTint`/`divisionAccent` inline style, and no extra opacity (grey replaces the fade). The winner's name gets `font-semibold text-slate-600`. A live card keeps its colours and gains the existing live mark used elsewhere in the app (find it; do not draw a new one). Same rule on the week list `<li>`. Add `data-look` on both. Check grey text on `bg-slate-100` clears 4.5:1.
- [ ] **Step 4: e2e and screenshots.** In a browser: a decided card's computed background differs from a scheduled card's in the same division, and it is not draggable. Screenshots at 1280, 768 and 320 of a day holding a decided, a live and a scheduled match.
- [ ] **Step 5: Mutate** (drop `"decided"` from the set: the status test dies), restore. Help pages that describe card colours follow. **Commit** `feat(schedule-board): finished matches are grey`.

### Task 4: Division header buttons, docs, PR 1

**Files:**
- Modify: `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/page.tsx` (header, ~926 to 990), `components/v2/launch-actions.tsx` (button classes only)
- Modify: help pages that describe the board toolbar, the print control or the division header (per the docs-follow-product skill)
- Test: the e2e file that covers the division page header (grep `LaunchActions`' testids), one mobile area file under `e2e/mobile/`

- [ ] **Step 1:** `LaunchActions` may hold more than Start tournament and Schedule (its comment names Invite too). The whole block moves as one group; if it then cannot share the title row at 1280 with a 43-character division name, it wraps as a group to the row below, right-aligned. From `md` up, place the `LaunchActions` block in the title row after the `flex-1` spacer and before `DeskOpenMenu` (`md:order-*`; one DOM). Below `md` it stays on its own row under the title. Give its buttons the same height and text size as the Open trigger and the Registration link (read those two elements' classes and reuse them; Start tournament keeps `btn-primary`).
- [ ] **Step 2: e2e.** At 1280: Start tournament's box is on the same row as Open (equal `y` within 2px), to its left, and equal height. At 320: no horizontal overflow, every button reachable by `elementFromPoint` at its centre. A long division name (43 characters) at 320 and 768.
- [ ] **Step 3:** Help/blog/marketing sweep per the skill; list "Found, not fixed" in the PR body.
- [ ] **Step 4:** Orchestrator: scoped vitest rerun, screenshots at 1280/768/320 of both boards (Advanced closed and open), the print control and the header; `reviewer-sonnet` whole-branch review; one full e2e dispatch; open the PR. Merge only on the owner's word.

---

# PR 2 — branch `feat/board-exact-times`

### Task 5: Minute geometry

**Files:**
- Create: `components/v2/board/minute-layout.ts`
- Test: `components/v2/board/__tests__/minute-layout.test.ts`

**Interfaces:**
- Produces:
  - `ROW_SIZES = [5, 10, 15, 30] as const`; `type RowMinutes = (typeof ROW_SIZES)[number]`; `DEFAULT_ROW_MINUTES: RowMinutes = 15`
  - `readRowMinutes(raw: string | null): RowMinutes` (anything not in `ROW_SIZES` gives 15)
  - `cardBox(i: { startMs: number; matchMinutes: number; gridFromMs: number; gridToMs: number; rowMinutes: RowMinutes; rowPx: number }): { topPx: number; heightPx: number } | null` (null when the card is wholly outside the grid; clipped to the grid when it crosses an edge)
  - `snapToRow(ms: number, gridFromMs: number, rowMinutes: RowMinutes): number` (nearest row line at or before)
  - `ROW_STORAGE_KEY = "seazn.board.rowMinutes"`

- [ ] **Step 1: Failing tests,** all with `gridFromMs` = 09:00 and `rowPx: 48`:
  - 09:20, 30 minutes, 15-minute rows: `{ topPx: 64, heightPx: 96 }`.
  - Same match at 5-minute rows: `{ topPx: 192, heightPx: 288 }`.
  - 09:07, 10 minutes, 30-minute rows: `topPx` 11.2, `heightPx` 16.
  - A match starting 10 minutes before `gridFromMs` and lasting 30: `{ topPx: 0, heightPx: 64 }` at 15-minute rows.
  - A match ending past `gridToMs` is cut at the grid's end; one wholly after it is `null`.
  - Grid 09:00 to 24:00, match at 23:50 for 20 minutes, 15-minute rows: `heightPx` 32 (the 10 minutes before midnight).
  - `snapToRow` of 09:22 is 09:20 at 5, 09:15 at 15, 09:00 at 30.
  - `readRowMinutes`: `"5"` gives 5; `null`, `""`, `"7"`, `"abc"` give 15.
  - Sweep: for every row size and every minute of one day (1440 × 4 = 5760 cases, asserted count), `topPx` rises with the minute and `snapToRow(m) <= m < snapToRow(m) + rowMinutes`.
- [ ] **Step 2: Run, see fail. Step 3: implement. Step 4: pass. Step 5: mutate** (drop the clip; use `Math.round` in `snapToRow`), restore.
- [ ] **Step 6: Commit** `feat(board): minute geometry for the schedule grid`.

### Task 6: The grid draws real times

**Files:**
- Modify: `components/v2/board/board-grid.tsx` (rows and card placement, ~117 to 180), `components/v2/board/fixture-block.tsx` (exact start label), `components/v2/schedule-board.tsx` (grid math ~1246 to 1273 and the density row ~1650), dictionaries
- Create: `components/v2/board/row-size-control.tsx`
- Test: `components/v2/board/__tests__/row-size-control.test.tsx`; e2e `e2e/board-exact-times.spec.ts`; one case in the board's `e2e/mobile/` area file

**Interfaces:**
- Consumes: everything Task 5 produces.
- Produces: `RowSizeControl(props: { value: RowMinutes; onChange: (v: RowMinutes) => void })` with `data-testid="board-row-size"` on the group and `data-row="<n>"` on each button; `BoardGrid` prop `slotMinutes` renamed `rowMinutes: RowMinutes`.

- [ ] **Step 1:** `schedule-board.tsx`: rows come from `daySlots(gridFrom, gridTo, rowMinutes)`. `rowMinutes` is state seeded with `DEFAULT_ROW_MINUTES` and replaced after mount from `localStorage[ROW_STORAGE_KEY]` through `readRowMinutes` (no hydration mismatch: server and first client render both use 15). `gridStepMinutes` stays imported only where the solver's step is genuinely meant; remove it from the drawing path. `gridFrom` is floored to a row line with `snapToRow`.
- [ ] **Step 2:** `board-grid.tsx`: each court column is `relative`; row cells remain the drop targets and tap-to-assign targets; cards and proposal ghosts are absolutely positioned with `cardBox` (use each card's own `matchMinutes` argument so Task 10 can pass a per-stage value). Cards that overlap in one court sit side by side, never one hiding another: split the column width by the size of the overlap group.
- [ ] **Step 3:** A drop on a row cell proposes that row's start (`snapToRow`), as today. `fixture-block.tsx` prints the stored start on the venue clock (`zonedTimeInput(f.scheduled_at, orgTz)`), not the row's label.
- [ ] **Step 4:** `RowSizeControl` beside the density switch: four buttons `5 10 15 30` with `aria-pressed`, label `board.rows` ("Rows"), aria `board.rowsAria` ("Row size in minutes"). On change: set state and write `localStorage`.
- [ ] **Step 5: Unit test** the control's markup (pressed state, four buttons, counted). Also open `board-agenda.tsx` and `board-lanes.tsx`: each must print the stored start on the venue clock; fix and test any that prints a row label instead.
- [ ] **Step 6: e2e (desktop).** Create a board; set one match to 09:20 through the fixtures API. For each row size in `[15, 5]`: click `data-row`, read the 09:15 row line's `y` and the next row line's `y`, and assert the card's top equals `y(09:15) + (5 / rowMinutes) * rowHeight` within 1px, where `rowHeight` is measured from the two row lines (not a typed constant). Assert the card's text contains `09:20`. Reload: the row size is still 5. Two matches overlapping on one court are both hit-testable (`elementFromPoint` at each centre).
- [ ] **Step 7: e2e (mobile area file).** At 5-minute rows: no horizontal page overflow at any of the seven widths, and a drop target exists for 09:05.
- [ ] **Step 8: Commit** `feat(board): choose the row size, draw every match at its real time`.

### Task 7: Type any minute, and keep it

**Files:**
- Modify: `components/v2/shared/datetime-field.tsx` and the `DateTimeSplitField` it delegates `datetime-local` to, `components/v2/shared/time-options.ts` (only if a helper is needed), `components/v2/board/move-panel.tsx`, `components/v2/board/use-board-actions.ts` (`moveCard`, ~461), `components/v2/schedule-board.tsx` (the `MovePanel` mount ~1745), dictionaries, help pages
- Test: `components/v2/shared/__tests__/time-step-coverage.test.ts` (existing sweep; it will need this field declared), `components/v2/board/__tests__/move-panel-free-time.test.tsx`, a DB test beside the existing `moveFixture` tests, e2e `e2e/board-exact-times.spec.ts`

**Interfaces:**
- Consumes: `RowMinutes` (Task 5).
- Produces:
  - `DateTimeField` prop `freeMinutes?: boolean`: the time half is a native `<input type="time" step="60">` plus a `<datalist>` of suggestions, instead of the select
  - `MovePanel` prop `rowMinutes: RowMinutes` (suggestions are `steppedTimes(rowMinutes * 60)`); `onMove: (atIso: string | null, court: string | null, lock: boolean) => void`
  - `moveCard(fixtureId, patch, opts?: { lock?: boolean })`: with `lock: true` the PATCH carries `schedule_locked: true`

House rule this task changes on purpose: since the quarter-hour design (`docs/superpowers/specs/2026-08-10-quarter-hour-time-select-design.md`) no raw clock `<input>` exists in the app, and `time-step-coverage.test.ts` enforces it, because Chrome's picker ignores `step`. Here every minute is wanted, so that reason does not apply. The exception is ONE field, opted in by `freeMinutes`, and the sweep must name it and assert the count of such fields is exactly 1.

- [ ] **Step 1: Failing tests.**
  - Move panel markup: the time control is `type="time"`, the datalist holds `24 * 60 / rowMinutes` options for row sizes 15 and 5 (96 and 288), and `boardSlotTimes` is no longer what feeds it.
  - Round-trip (pure): `isoFromZonedDateTime("2027-01-09T09:07", "Europe/London")` is `2027-01-09T09:07:00.000Z` and back through `zonedDateTimeInput` gives `2027-01-09T09:07`. On a clock-change day at an unambiguous hour, `"2027-03-28T12:07"` in `Europe/London` is `2027-03-28T11:07:00.000Z` and round-trips to `12:07`.
  - DB: `moveFixture` to `09:07` stores `09:07` exactly and, sent with `schedule_locked: true`, stores the lock and `schedule_source = 'manual'`. Then Re-flow and Improve times on that stage leave that match at `09:07` (two solver modes, the real `autoSchedule`). Then the sequence cases: a second move to `09:13` keeps the lock; unlock, Improve times, and the match may move.
- [ ] **Step 2: Run, see fail. Step 3: implement.** Move panel's Move button calls `onMove(iso, court, true)`. Dragging keeps today's behaviour and does not lock (Task 2's dialog line is what warns about those). Update the time-step sweep so this field is a declared free-minute field rather than an undeclared exception. iOS Safari shows no datalist on a time input: the field still accepts any minute there, only the suggestions are missing; do not add a second control for it.
- [ ] **Step 4:** Move panel hint `board.moveHint` gains the lock sentence in 4 locales ("Moving a match here locks it, so the automatic tools leave it alone.").
- [ ] **Step 5: e2e.** Open the move panel, type 09:07, Move: the card shows `09:07`, carries the lock mark, and the fixtures API returns `scheduled_at` at 09:07 on the venue clock and `schedule_locked: true`.
- [ ] **Step 6: Mutate** (send `lock: false`; feed `boardSlotTimes` again), restore. Docs sweep. Orchestrator gate as in Task 4 Step 4.
- [ ] **Step 7: Commit** `feat(board): set any start minute from the move panel and lock it`.

---

# PR 3 — branch `feat/stage-match-length`

Plan review finding (2026-12-06, read in the tree): `CreateStage` is the only client write to `stages.config`; there is no stage update route, and stage config is frozen into `config_snapshot` for rules. So the per-stage length is stored with the other schedule settings, keyed by stage id, in the division's `ScheduleConfig`. Every scheduling reader already loads that config, so no reader needs a second query.

**Decided (owner, "apply rec", 2026-12-06): the recommendation below.** AI scheduling (`server/usecases/schedule-ai/pack.ts`) and competition-wide scheduling (`server/usecases/competition-schedule-apply.ts`) place matches of several stages in one engine run, and the engine takes one length per run. Such a run places with the LONGEST length among its stages (never an overlap, some spare minutes after the shorter matches), and every check, obstacle and drawn card uses each match's own length.

### Task 8: The setting and the resolver

**Files:**
- Modify: `server/api-v1/schemas/scheduling.ts` (`ScheduleConfig`, ~42), `server/usecases/schedule/settings.ts` (the save, ~294)
- Create: `lib/match-length.ts` (pure; used by server and board)
- Test: `lib/__tests__/match-length.test.ts`, the existing schedule settings DB test file (find by grepping `saveScheduleSettings` or the function at `settings.ts:294`)

**Interfaces:**
- Produces:
  - `ScheduleConfig.stageMatchMinutes: z.record(z.string(), z.number().int().min(1).max(24 * 60)).default({})`
  - `type MatchLengths = { of(stageId: string): number; longest(stageIds: readonly string[]): number }`
  - `matchLengths(config: { matchMinutes: number; stageMatchMinutes?: Record<string, number> }): MatchLengths` (a stage with no entry gives `config.matchMinutes`; `longest([])` gives `config.matchMinutes`)

- [ ] **Step 1: Failing tests.** Pure: `{ matchMinutes: 10, stageMatchMinutes: { a: 20 } }` gives `of("a")` 20, `of("b")` 10, `longest(["a","b"])` 20, `longest([])` 10; a config with no `stageMatchMinutes` key behaves as `{}`. DB: save settings with `{ [stageA]: 20 }` and read back; `0`, `1441` and `2.5` are refused 400; an id that is not a stage of this division is dropped on save (assert the stored object has exactly one key); a stored config written before this change (no key) parses with `{}`.
- [ ] **Step 2: Run, see fail. Step 3: implement.** Confirm by reading where the app builds the engine and solver config that it copies named fields; the new key must not be forwarded. If the config is spread whole, strip the key there and report it.
- [ ] **Step 4:** `pnpm run openapi:gen`; commit the regenerated file. Mutate (`of` always returns `config.matchMinutes`; skip the prune), restore.
- [ ] **Step 5: Commit** `feat(schedule): a stage can have its own match length`.

### Task 9: Scheduling uses the stage's length

**Files:**
- Modify: `server/usecases/schedule/engine-inputs.ts` (`toAssignment` ~85, `siblingAssignments` ~154, `toVerifyConfig` ~318), `auto.ts`, `apply.ts`, `apply-gate.ts` (~28 to 122), `move.ts`, `held.ts`, `final-board.ts`, `solver-tuning.ts`, `reflow.ts`, `conflicts.ts`
- Modify (they call `toAssignment`, so its signature change reaches them): `server/usecases/schedule-ai/pack.ts` (~296, ~542, ~769, ~1029), `schedule-ai/verify.ts` (~127, ~312), `schedule-ai/run.ts` (~385), `server/usecases/competition-schedule-apply.ts` (~270, ~544 to 691)
- Test: `server/usecases/__tests__/schedule-stage-match-length.test.ts` (new, DB)

Line numbers were read on 2026-12-06; re-pin each before editing.

**Interfaces:**
- Consumes: `MatchLengths`, `matchLengths` (Task 8).
- Produces: `toAssignment(f, lengths: MatchLengths, people, roundRobin)` (second parameter changes from a number); `applyGate` input field `matchMinutes: number` becomes `lengths: MatchLengths`.

- [ ] **Step 1: Failing DB tests,** one division, 2 courts, stage A (10 minutes) then stage B (20 minutes), dates in the future with a pinned clock:
  - Auto-schedule A, apply; Auto-schedule B, apply. For every pair of matches on one court, computed by the test from stored starts and the CONFIGURED lengths (10 and 20), no overlap. Report pairs checked.
  - The differential case: a manual move of a 10-minute A match into the second half of a 20-minute B match's slot on the same court is refused with a court conflict (with one 10-minute length it would be accepted).
  - Improve times and Re-flow on B keep 20-minute spacing.
  - Review Focus 1: with the solver unreachable (`PLACEMENT_SERVICE_HOST=127.0.0.1:1`, deterministic), a division with no stage entries and the same division with every stage set explicitly to the division's own value produce identical proposals (same starts and courts, matches counted). The existing schedule suites in Step 4 are the pre-change baseline: none of them may be edited to pass.
  - A run that holds both stages (AI or competition-wide, whichever the test can drive without a paid model call): matches are spaced by 20, and no pair overlaps by its own length.
  - Sequence: change B to 30 minutes after it is scheduled: starts do not move, and validation reports the overlaps as conflicts.
- [ ] **Step 2: Run, see fail.**
- [ ] **Step 3: Implement.** A run of one stage gives the engine `lengths.of(stage.id)`. A run of several stages gives it `lengths.longest(stageIds)`. Every obstacle, sibling card and check gets its end from its own stage. A sibling division uses its own config.
- [ ] **Step 4:** Run the new file, then `src/server/usecases/__tests__/schedule`, `competition-schedule`, `schedule-ai`, `src/server/api-v1/__tests__/schedule`, with the real solver and with the solver unreachable. Mutate (`lengths.of` ignored in `toAssignment`; `longest` replaced by `of(first)`), restore.
- [ ] **Step 5: Commit** `feat(schedule): schedule each stage with its own match length`.

### Task 10: Every other reader

**Files:**
- Modify: every non-test file under `apps/web/src` that reads `matchMinutes` and was not handled in Task 9. Measure the list with `grep -rl -a "matchMinutes" src` minus tests (72 files on 2026-12-06; re-measure). Known: the board (`schedule-board.tsx`, `board-grid.tsx` card heights, `lib/schedule-board.ts`), `components/v2/shared/time-options.ts`, `components/v2/desk/run-sheet.tsx`, `board/use-disruption-signals.ts`, `rest-floor-note.tsx`, `constraints-panel.tsx`, timetable and scoresheet exports, published end times, `lib/division-phase.ts` (`isResultMissing`), `server/usecases/fixture-kickoffs.ts`, capacity card, health panel
- Test: one test per behaviour changed, beside the file

**Interfaces:**
- Consumes: `matchLengths` (Task 8). The board already receives the division's config, so it needs no new payload field.

- [ ] **Step 1:** Produce the table in the PR body: every file, and one of `uses matchLengths`, `division-level by design (why)`, or `not a match length`. A file left unclassified fails review.
- [ ] **Step 2: Failing tests** for each changed reader, using the 10/20 division of Task 9: board card heights (through `cardBox`, the 20-minute card twice the 10-minute one at any row size); timetable export end times; "result owed" fires at start + 20 for a B match and start + 10 for an A match (pin the clock on each side of both thresholds: four assertions); capacity totals equal the sum the test computes from counts × configured lengths.
- [ ] **Step 3: Implement, pass, mutate each changed reader once, restore.**
- [ ] **Step 4: Commit** `feat(schedule): show and report each stage's own match length`.

### Task 11: Settings field, docs, PR 3

**Files:**
- Create: `components/v2/board/stage-match-lengths.tsx`
- Modify: `components/v2/board/settings-panel.tsx` (mount it under the existing Match length field), dictionaries, help pages
- Test: `components/v2/board/__tests__/stage-match-lengths.test.tsx`, an e2e case in the spec that covers the board's settings panel (grep its testid)

**Interfaces:**
- Produces: `StageMatchLengths(props: { stages: readonly { id: string; name: string }[]; divisionMinutes: number; value: Record<string, number>; onChange: (v: Record<string, number>) => void })`; pure `parseStageMinutes(raw: string): number | null | "invalid"` (empty string gives `null`, never 0).

- [ ] **Step 1: Failing tests.** `parseStageMinutes`: `""` is `null`; `"20"` is 20; `"0"`, `"-5"`, `"2.5"`, `"1441"`, `"abc"` are `"invalid"`. Markup: one row per stage (counted against the stages passed in); placeholder shows the division value; clearing a row removes its key rather than storing 0; with one stage the block is not rendered.
- [ ] **Step 2: Implement.** Labels: `schedule.stageLengths.title` ("Different length for a stage"), `.hint` ("Leave empty to use {minutes} minutes."), `.row` ("{stage} (minutes)"). The block is closed by default and opens itself when any stage has a value. In the stage rules form, add one line of text when the match format differs between stages: `stage.matchLength.review` ("Stages with different formats can have different match lengths. Set them in the schedule settings.").
- [ ] **Step 3: e2e.** Set 20 on one stage, save, reload: the field shows 20 and the board draws that stage's cards at double the height of the other stage's (measured). Clear it: back to the division's.
- [ ] **Step 4:** Docs sweep (help pages on scheduling and schedule settings; blog posts quoting match length). Orchestrator gate as in Task 4 Step 4, plus the scheduling smoke suites run by the PR's CI.

---

## Out of scope (do not build)

- Locked later-round match blocking earlier rounds in leagues (PR #1319 follow-up).
- Per-match length; deriving length from the rules; changing the solver's step.
- A division scope for Match Day codes.
