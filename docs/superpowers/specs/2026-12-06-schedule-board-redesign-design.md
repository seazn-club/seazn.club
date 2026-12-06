# Scheduling board redesign — design

Date: 2026-12-06. Status: recommendations accepted by the owner ("apply rec", 2026-12-06) after the mockup review; awaiting the word to build. Nothing is built.

Mockup: `~/seazn-artifacts/2026-12-06_schedule-board-redesign-mockups_sbr06m01/index.html`.

Accepted on 2026-12-06: the stand-alone Auto-schedule button on an empty stage; a move through the move panel locks the match and a drag does not; the move panel's start is one clock field that takes any minute; stage lengths are set in the schedule settings; a run that holds several stages places with the longest length; Swap courts is removed.

## Why

The owner schedules by hand more than the board assumes. Today the bulk tools
(Auto-schedule, Re-flow, Improve times, AI schedule, Shift day, Swap courts) sit
in the open beside the manual controls, and one click can rearrange a schedule
that was set by hand. The board also decides the time grid itself, so a match
cannot be put at 9:20 on a board whose slots are 9:00 / 9:30, and a card is
drawn in the row that contains its start rather than at its real time. Match
length is one number per division, although a best-of-1 stage and a best-of-3
stage take different times. Remote scoring QR sheets can be printed only for a
whole competition day, from one page.

## Goals

1. Bulk scheduling tools are hidden until asked for, and warn before they run.
2. A match can start at any minute, and the board shows it at that minute.
3. The organiser chooses the row size: 15 minutes by default, 5 on demand.
4. A stage can have its own match length.
5. Remote scoring QR sheets can be printed per court and per division, from the
   competition board and the division board.
6. On the division page header, Start tournament and Schedule are the same size
   as Open and Registration and sit beside them on the right.
7. A finished match is grey on the board, so the eye goes to what is still
   to play (owner, 2026-12-06: "gray out the decided matches").

## Non-goals

- Changing the scheduling engine or the solver's own step.
- Per-match length (option C below).
- Guessing match length from the rules (option B below).
- The locked-match placement problem and the other follow-ups of PR #1319.

## Anti-goals

- A bulk tool that moves a hand-set time without the organiser being told.
- A card drawn at a time other than its stored start.
- A first-time organiser who cannot find Auto-schedule.
- A printed sheet whose QR stops working because of this change.

## What exists today (read 2026-12-06, main at 4abc73bfd9)

- `components/v2/schedule-board.tsx` (2310 lines; read
  `server/MODULARIZATION.md` before touching it) draws both boards: the
  competition board (`c/[compSlug]/schedule`) and the division board
  (`d/[divSlug]/schedule`). `single` is set on the division board only.
- Toolbar: a joined group `schedule-auto` / `schedule-reflow` /
  `schedule-polish`, then `board-ai-schedule`. Each of the three already opens
  a confirm dialog (`pendingAction`) that shows counts.
- Bulk row: `actions.shiftDay(day, ±15)` and `actions.swapCourts(day, a, b)`
  (first two courts only). Shown in day view to editors on BOTH boards. No
  confirmation.
- Row size: `gridStepMinutes(matchMinutes, gapMinutes)` from the engine: the
  gcd of match and gap, floor 5. 30+10 gives 10-minute rows, 30+0 gives 30.
  `board-grid.tsx` puts a card in the row whose range contains its start.
- `board/move-panel.tsx`: the time select offers only `boardSlotTimes` (steps
  of match + gap from the start time), falling back to quarter hours.
- The move API accepts any ISO time (`PatchFixture.scheduled_at`); no step
  check was found in `usecases/schedule/move.ts`.
- Match length: `ScheduleConfig.matchMinutes`, one per division
  (`schemas/scheduling.ts:46`). The engine takes one `config.matchMinutes` per
  run. Auto-schedule runs one stage at a time.
- Scorer sheets: `POST /competitions/{id}/exports/scorer-sheets` already takes
  `date`, `dateFrom`, `dateTo`, `divisionId`, `groupBy`. It has no court
  filter. `PrintScorerSheets` is mounted on the competition schedule page only,
  with a day select. Links are sealed per match and survive reprinting.

## Approaches

### Match length (owner picked A, 2026-12-06)

- **A. Per stage, division value as default.** Chosen. Auto-schedule already
  runs per stage and the engine takes one length per run, so no engine change
  is expected.
- B. Derived from best-of and points. Rejected: an estimate the organiser
  would have to correct anyway.
- C. Per match. Rejected: the engine has one length per run.

### Time grid (my call, owner said "apply rec")

- **A. Row size is a view setting, cards are placed by their real minute.**
  Chosen. The row size (5 / 10 / 15 / 30, default 15) only changes how the day
  is ruled and what a drag snaps to. It is remembered per browser.
- B. Change the solver's step to match the chosen row size. Rejected: a finer
  step was measured to slow the solver badly (engine `grid-step` notes), and
  the view should not change what the solver can find.
- C. Keep the engine step for rows and only free the time picker. Rejected: a
  9:20 match would still be drawn in the 9:00 row.

### Hiding the tools (my call)

- **A. One "Advanced" disclosure on the toolbar.** Chosen. Closed on every
  visit. Opening it shows the tools with a standing warning line.
- B. A settings switch "Enable automatic scheduling". Rejected: a second place
  to look, and it reads as a plan feature.
- C. Remove the tools from the board and move them to another page. Rejected:
  larger change for the same protection.

## Design

### 1. Toolbar

```
Division board, closed (default)
[Stage ▾]  [Advanced ▾]        Division  [Freeze] [Conflicts 0] [Publish] [Start]

Open
[Stage ▾]  [Advanced ▴]
┌──────────────────────────────────────────────────────────────────────────┐
│ ⚠ These tools move many matches at once. Times you set by hand can       │
│   change unless the match is locked.                                     │
│ [Auto-schedule] [Re-flow] [Improve times]   [✦ AI schedule]              │
│ Whole day:  [−15m] [+15m]                                                │
└──────────────────────────────────────────────────────────────────────────┘
```

- The disclosure holds Auto-schedule, Re-flow, Improve times and AI schedule on
  both boards. It is closed on every page load; the choice is not remembered.
- Shift day moves into it on the DIVISION board and is removed from the
  competition board. (Owner wording: "only in division schedule".)
- Swap courts is removed from the product, both boards (owner, 2026-12-06).
- Shift day gets a confirmation that names the day and how many matches move. The three solver actions keep their existing dialog, which
  gains one line: how many hand-timed matches are not locked and may move.
- Exception (accepted): while the active stage has NO scheduled match, a single
  "Auto-schedule" button stays visible outside the disclosure. There is nothing
  to disturb yet, and it is the first-time organiser's way in.
- The testids stay. Existing e2e that click them must open the disclosure
  first (AGENTS.md class 22: wait on attached, open every instance).

### 2. Time grid and exact times

```
Rows: [5] [10] [15•] [30]

        Court 1            Court 2
09:00 ┌───────────────┐
09:15 │ 09:00 A v B   │  ┌───────────────┐
09:30 └───────────────┘  │ 09:20 C v D   │
09:45                    │               │
10:00                    └───────────────┘
```

- A "Rows" control beside the density switch: 5, 10, 15, 30 minutes. Default
  15 on every board, whatever the match length. Stored in `localStorage`.
- A card's top edge is at its stored start and its height is its match length,
  both measured in minutes against the row ruler, so 9:20 sits a third of the
  way down a 15-minute row. The card prints its exact start time.
- Dragging snaps to the current row size. Typing gives any minute.
- Move panel: the time field accepts any `HH:MM`. Its suggestion list is the
  current row size through the day, no longer the match + gap slots.
- The move panel's free minute field is a deliberate exception to the
  quarter-hour select rule (2026-08-10 design): one field, named in the sweep.
- The solver's step is untouched. A hand-set time the solver could not have
  chosen stays valid for manual scheduling.
- Protection for hand-set times: the builder first checks whether a manual
  move already locks the match. If it does not, a move through the move panel
  locks it, shown with the existing lock mark, so Re-flow and Improve times
  leave it alone. Auto-schedule's own rule for locks is unchanged.
- Agenda and Lanes views are unchanged apart from showing the exact time.

### 3. Match length per stage

- The division's `ScheduleConfig` gains `stageMatchMinutes`: stage id to whole
  minutes (1 to 1440). A stage with no entry uses `matchMinutes`. It is stored
  with the schedule settings, not on the stage: a stage has no update route
  (`CreateStage` is its only client write), and every scheduling reader
  already loads this config.
- One pure resolver, used everywhere a match's end or length is needed:
  `matchLengths(config).of(stageId)`. The builder sweeps every read of
  `matchMinutes` (grep the symbol, not file names) and routes each through it.
  Known readers: `toAssignment`, `auto.ts`, `apply-gate.ts`, `move.ts`, the
  capacity guard, `withDefaultDaySpread`, `boardSlotTimes`, the board's card
  height, the timetable export, published end times, and the Match Day
  "result owed" rule (`isResultMissing`, `fixture-kickoffs.ts`).
- An Auto-schedule run passes its stage's length to the engine. Cards of other
  stages are obstacles and carry their own end times.
- AI and competition-wide scheduling place several stages in one engine run
  (read in `schedule-ai/pack.ts` and `competition-schedule-apply.ts`). Accepted by
  the owner: such a run places with the longest length
  among its stages; checks and drawn cards use each match's own length.
- Schedule settings, under Match length: "Different length for a stage", one
  optional number per stage, placeholder showing the division value.
- The stage rules form shows one line pointing there when stages have
  different match formats. Nothing changes the number by itself.
- Already scheduled matches keep their start times when a length changes. The
  board then shows any overlap as a normal conflict.

### 4. Remote scoring QR sheets

```
Print scorer sheets:  Day [Sat 12 Dec ▾]  Division [All ▾]  Court [All ▾]  [Print]
```

- `ScorerSheetsRequest` gains optional `courtId`. `divisionId` and `groupBy`
  already exist.
- `PrintScorerSheets` gains Division and Court selects and is mounted on both
  boards. On the division board, Division is fixed to that division.
- The file name carries the court and division when set.
- Links are not reissued. A sheet printed earlier keeps working.

### 5. Division page header buttons

```
BADMINTON [Badminton · BWF 3x15] Draft      [Start tournament] [Schedule] [Open v] [Registration]
```

- `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/page.tsx`: the `LaunchActions` row
  (its own row under the title since "v8") moves into the title row, after the
  spacer and before the Open menu, from `md` up. Its buttons take the same
  height and text size as Open and Registration. Start tournament stays the
  solid primary button.
- Below `md` the actions stay on their own row under the title, as today: four
  buttons do not fit beside a title at 320.
- Order is set with `order-*`, one DOM, no second copy of the buttons.

### 6. AI schedule: ask, response, apply

```
Today:  (1) Brief -> (2) Schedule -> (3) Officials -> (4) Apply
New:    (1) Ask   -> (2) Response -> (3) Apply
```

- Owner, 2026-12-06: "in AI Schedule, just ask -> response -> apply if Ok, no
  official apply in ai for now skip that steps."
- The officials step leaves the AI console: the stepper shows three steps, and
  the response step has one forward button, to Apply. The "Assign officials"
  button (`board.ai.next.officials`) is gone.
- "For now": the officials step is switched off by one constant in
  `ai-console-state.ts`, not deleted. Its component, its server usecase
  (`officials-ai.ts`) and their tests stay. Read 2026-12-06: the AI console is
  the only screen that reaches AI officials, so this turns the feature off for
  organisers everywhere. Assigning officials by hand is untouched.
- Help follows: `content/help/scheduling/ai-officials.md`, `ai-scheduling.md`,
  `ai-review.md` and `ai-credits.md` stop describing an officials step; the
  copy tests that pin those pages are updated with them.
- The competition-wide AI console has no officials step (read 2026-12-06), so
  it does not change.

### 7. Finished matches are grey

Today (read 2026-12-06): a card that cannot be moved gets `opacity-80` in the
day grid (`board/fixture-block.tsx` ~101) and `opacity-70` in the week list
(`schedule-board.tsx` ~2272), plus a small blue status word. A live match, a
finished match and a held match all look the same.

- Finished = status `decided`, `finalized`, `forfeited`, `abandoned` or
  `cancelled`. The card is grey: slate background, grey text, grey left
  stripe in place of the division colour. No drag cursor (already the case).
- The status word stays. When the stored result names a winner
  (`outcome.kind === "win"`), the winner's name is the darker one. The board
  row carries no score (checked on staging: `outcome` holds kind, method,
  winner and loser only), so no score is shown.
- Live (`in_play`) keeps the division colour at full strength with a live
  mark. `needs_decision` keeps its colour: it still needs the organiser.
- Held and bye cards are unchanged.
- Day grid and week list, competition board and division board. Always on;
  no "hide finished" switch (owner accepted the recommendation).

## Delivery

Three pull requests, in this order, each shippable alone:

1. Toolbar disclosure and warnings, the scorer sheet filters (UI and one
   request field), the division header buttons, the three-step AI flow, and
   grey finished matches.
2. Row size and exact times.
3. Match length per stage (the widest change; touches server scheduling).

## Tests owed (house rules, `docs/superpowers/TEST-STRATEGY.md`)

- Every guard mutated once. Sequence cases: second run, empty board, after a
  void, another sport.
- PR 1: disclosure closed by default on both boards; shift absent on the
  competition board; confirmation counts taken from the board, not from
  the code under test; sheet export filtered by court, by division, by both,
  and an empty result. Card look: every value of `FIXTURE_STATUSES` is
  classified (grey, live or plain), counted against the list itself.
- PR 2: a match stored at 9:20 is drawn at 9:20 at every row size (measured in
  a browser, not by class scan); drag snaps to the row size; typed minute
  round-trips on the venue clock; a locked hand-timed match survives Re-flow
  and Improve times.
- PR 3: a division with a 10-minute stage and a 20-minute stage: Auto-schedule
  per stage, apply, no overlap, card heights, timetable export end times,
  "result owed" timing. Expected values come from the configured lengths.
- UI checked at 1280, 768 and 320 with no sideways page scroll.
- Help pages that describe the board follow in the same PR
  (`docs-follow-product` skill).

## Left to the builder (report each back)

- Schedule settings are stored as JSON, so no migration is expected for the
  new key. The key must not be forwarded to the engine or solver config.
- A manual move does NOT lock a match today (`moveCard` keeps the old lock
  value and sets `schedule_source = "manual"`), so section 2's lock is new.
- How `board-grid.tsx` moves from row-cell placement to minute placement while
  keeping drop targets and the proposal "ghost" cards.

## Unverified statements in this document

- "No engine change is expected" for per-stage length: read from
  `calendar.js` and `auto.ts`, not run.
- The move API accepting any minute: read from the schema, not run.
