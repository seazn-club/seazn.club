# Schedule and Standings Batch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Finish the board redesign, the locked-match message, and the 19 walkthrough items of groups G7 and G8 on one branch.

**Architecture:** Display and wiring changes over existing use cases. One scheduling path, one court resolver, one time zone resolver, one standings view; no second copy of any of them. No engine change.

**Tech Stack:** Next.js app in `apps/web` (read `apps/web/AGENTS.md`), TypeScript, zod, vitest (node, no DOM), Playwright (CI only), `@seazn/engine` 12.1.0.

**Spec:** `docs/superpowers/specs/2026-12-15-schedule-and-standings-batch-design.md`. Tasks 1 to 11 are written in `docs/superpowers/plans/2026-12-06-schedule-board-redesign.md` and are not repeated here.

**Approved:** owner, 2026-12-15. Decisions D1 to D10 in the spec are settled; do not reopen them.

## Global Constraints

The 2026-12-06 plan's Global Constraints apply, with these newer rules in force over it:

- One branch, `feat/schedule-and-standings`; one pull request at the end. The three-PR split, its branch names and its per-PR gates are void.
- Very few new tests (owner, 2026-12-15: "Don't do too much test cases writing"): one or two happy-path tests per task, for the behaviour a user would notice. The test lists in every task here and in Tasks 1 to 11 are a menu, not a quota. No mutation steps, no edge sweeps. Existing tests must still pass.
- No guard tests (owner, 2026-12-15): when a comment, button or feature is removed or moved, no test checks that it stays gone, in vitest or e2e. This cancels every such line in Tasks 1 to 11. Delete or update the old test; test only what replaces it.
- Locally, run only the test files that cover the changed files, never a whole folder or suite (owner, same message). CI runs the rest.
- Playwright (owner, same day: "DO RUN only for changed e2e spec"): the builder runs the e2e specs it changed locally, by file name, against a `seazn-env` server for this worktree. Never the whole suite. This replaces "Agents never run Playwright locally" in the older plan. One full CI e2e run still comes before the merge.
- Review per task AND per batch (owner, 2026-12-15: "do the batch review as well", then "review task wise as well"): one `implementer-sonnet` and one `reviewer-sonnet` per task, then one `reviewer-sonnet` over the whole batch's diff. Final whole-branch review: `reviewer` (Opus).
- Line numbers come from a7c70eb075 or older. Re-pin before editing.
- Strings in en, es, fr and nl. Help, blog and marketing follow in this branch (docs-follow-product skill).
- One worktree (`seazn.club-worktrees/board-advanced-tools`) and one environment (`seazn-env` label `board`) for the whole batch (owner, 2026-12-15). After a code change, `rebuild --label board`; never a second label. Before any `up` or `rebuild`, export an EMPTY `OPENROUTER_API_KEY`, the AI fixture URL, `ONLINE_CHESS_ALWAYS` and `CAPTURE_QR_V2_ALWAYS` as `e2e.yml` sets them. `.env.local` holds a real OpenRouter key: without this the AI specs call a paid model (it happened on Task 2).
- Tasks run one after another in one worktree: they share the dictionaries and the board file.

## Corrections to Tasks 1 to 11

- **Task 1 (owner, 2026-12-15, after seeing it on screen: "should move auto schedule to advanced as well"):** Auto-schedule is ALWAYS inside Advanced, so it cannot be pressed by accident. There is no stand-alone button and no `standaloneAuto`.
- **Task 8:** `lib/match-length.ts` already exists and holds sport defaults. Create `lib/stage-match-length.ts` instead, same interface.
- **Task 8, added step:** a division with no saved settings row gets `defaultMatchMinutes(sportKey, variantKey)` from `lib/match-length.ts` as its `matchMinutes`, in `loadSettings` (`server/usecases/schedule/settings.ts`). Test: a 5-a-side division with no row loads 40; a saved 25 loads 25.
- **Task 10:** re-measure the file list; main has moved.

### Added to Task 4 (owner, 2026-12-15)

- **Print choices fold on phones.** Below `md`, Day, Division, Court and Print sit behind one "Print scorer sheets" button on both schedule pages, closed on load; from `md` they stay as they are. One DOM, no second copy. The refusal and the "left out" line show inside the opened part. Update `walkthrough/scorer-sheets-print-control.spec.ts` and `scorer-sheets-print-scan.spec.ts` to open it at phone widths.
- **"N fixtures need repair / Fix with AI" moves inside Advanced** (`board/ai-repair-banner.tsx`, mounted at `schedule-board.tsx` ~1856), above the tool buttons. It does not open the panel by itself. The Advanced button shows no count (owner, 2026-12-15). Its conditions do not change. The "nudge shown" event fires when the organiser can see it, so when the panel is open. `e2e/ai-architect.spec.ts` opens Advanced first.
- **Help** says a whole-day move leaves locked matches where they are.

## Review Focus

1. An organisation with one venue and no picked courts must schedule exactly as today. Pinned in Task 12.
2. A match in play now, on a court shared with another competition, must still show as in use. Pinned in Task 15.
3. An organiser whose browser is in another zone than the event sees event times everywhere. Pinned in Task 16.
4. A search in a long list finds a row that is not drawn yet. Pinned in Task 22.
5. An old `?tab=health` link still opens Health. Pinned in Task 13.

## Order

| Batch | Tasks | Covers |
|---|---|---|
| 1. Board toolbar | 1, 2, 3, 3b, 3c, 4 | Redesign: Advanced, warnings, QR sheets, AI three steps, grey cards, header |
| 2. Simple start | 11b, 12, 13, 14 | Court picker redesign, #96, #98, #206, #94, #97, #100 |
| 3. Match day and time zone | 15, 16 | #93, #95 |
| 4. Standings | 17, 18, 19, 20, 21 | #122, #286, #287, #285, #288, #311, #283, #346, #254 |
| 5. Long lists, pricing | 22, 22b | #278, #279, QR codes on the pricing page |
| 6. Exact times | 5, 6, 7 | Redesign: row size, any minute |
| 7. Match length | 8, 9, 10, 11 | Redesign: length per stage; sport default |
| 8. Locked matches, finish | 23, 24 | Locked matches; docs, full e2e, Opus review, pull request |

---

### Task 11b: Court picker redesign

Owner, 2026-12-15: option A, "venues that open in place", heading "Pick courts". Runs FIRST in batch 2: Tasks 12 and 14 use this picker. Mockup (layout only): http://127.0.0.1:8768/2026-12-15_court-picker-mockups_crt15a01/index.html section A.

**Files:** `components/v2/shared/court-multi-picker.tsx`, its callers `components/v2/board/settings-panel.tsx` and `components/v2/division-builder.tsx` (labels only), dictionaries, the help pages that describe picking courts. Test: `components/v2/shared/__tests__/court-multi-picker.test.tsx`; e2e `court-picker-venue-qualified.spec.ts`.

**Interfaces:** the exported helpers and the component's selection props keep their names and meaning. Produces `filterVenues(groups, query)`: a venue-name match keeps all its courts, a court-name match keeps the matching courts; case is ignored.

- [ ] Failing test: "tennis" keeps the one venue with tennis courts; "main" keeps Main venue with all its courts; an empty search keeps everything.
- [ ] Implement. Top: "Courts in use (n)", each picked court once, as a numbered chip with its venue under the name and a remove button; "Change order" swaps remove for move-earlier and move-later buttons. Below: heading "Pick courts", one search box, one closed row per venue ("2 of 9 picked"), which opens to court toggle buttons and "Pick all". A single venue opens by default. Searching opens the venues that match.
- [ ] Keep: picked order is the order Auto-schedule fills; the plan's limit on venues, "Pick all" included; archived courts that are picked stay visible and removable; the empty state's Directory link; 44px targets and no sideways scroll at 320.
- [ ] e2e: search, open a venue, pick a court, save, reload, the court is still picked.
- [ ] Commit `feat(courts): pick courts by venue, with search`.

### Task 12: Auto-schedule says what it will use (#96, #206)

Owner, 2026-12-15: no short form on the board. The division builder's Schedule section and the board's Settings tab already hold start, match length and courts.

**Files:** create `components/v2/board/auto-schedule-summary.tsx`; modify `components/v2/schedule-board.tsx` (the Auto-schedule confirmation only), dictionaries, the help page on auto-scheduling. Test: `components/v2/board/__tests__/auto-schedule-summary.test.tsx`; the e2e spec that covers Auto-schedule.

**Interfaces:**
- Consumes: the board's schedule settings, the settings save the board already calls, `CourtMultiPicker`.
- Produces: `needsCourtChoice(i: { pickedCourtIds: readonly string[]; venueCount: number }): boolean` (true when none are picked and `venueCount > 1`); `AutoScheduleSummary(props: { startAt: string | null; matchMinutes: number; courtNames: readonly string[] })`, testid `auto-schedule-summary`.

- [ ] One failing test: none picked and 2 venues needs a choice; none picked and 1 venue does not.
- [ ] Implement. The confirmation lists start (event time zone), match length and court names, with a link to the Settings tab. When `needsCourtChoice`, it shows the court picker and its confirm button waits for a choice; confirming saves the courts, then runs. With one venue and none picked it says "All courts" and runs as today.
- [ ] e2e: two venues, none picked: pick one court in the confirmation, run, matches land only on that court.
- [ ] Commit `feat(board): Auto-schedule shows its start, length and courts before it runs`.

### Task 13: Tabs, terms, publish label (#96, #100, #97)

**Files:** `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/schedule/page.tsx` (tabs, ~63 and ~293), `components/v2/schedule-board.tsx` (labels, publish ~1624), `components/v2/board/unreleased-banner.tsx` (~189), dictionaries, help pages. Test: one page-tab test beside the existing ones; the e2e specs that click these tabs.

**Interfaces:** Produces `PRIMARY_TABS = ["board", "settings", "courts"]` and `MORE_TABS = ["health", "constraints", "officials", "history"]`.

- [ ] Failing test: the two lists together equal the existing tab set; a `MORE_TABS` tab that is open shows as current on "More".
- [ ] Implement with translated names. New labels per the spec's "Terms". The publish button reads "Publish schedule to players"; its dialog says: "Players and visitors see these times on the public page, and calendar feeds update. No email or message is sent."
- [ ] e2e: open `?tab=health` directly; publish through the dialog.
- [ ] Commit `feat(board): fewer tabs, plainer words, publish says who sees it`.

### Task 13b: Schedule is a tab of the division (owner, 2026-12-15)

Build before Task 14: both change the same screen. Owner picked A. Reference pictures, made on the real pages: `~/seazn-artifacts/2026-12-15_schedule-tab-real-page_srp15a01`. The three-button row below replaces the row those pictures show.

**Files:** the division page `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/page.tsx` (header group, tab strip), its `schedule/page.tsx`, the Schedule button in `components/v2/launch-actions.tsx`, `components/v2/board/schedule-tabs.tsx`, `components/v2/schedule-board.tsx`, `print-scorer-sheets.tsx`, the competition schedule page (print control), dictionaries, help pages.

- [ ] "Schedule" is a tab between Fixtures and Standings, for everyone who sees the Schedule button today. The button goes.
- [ ] The scheduling page keeps its address and every `?tab=`, and shows the division's header and tab strip with Schedule current. One shared header and strip, never a second copy; do not load the division page's heavy data for it. The header and strip sit at the same place on every tab (the schedule page is wider today).
- [ ] Under the strip, a switch: Board, Times, Courts, More (Health, Constraints, Officials, History). When one of More's is open, the button shows its name. "Times" is the schedule's own Settings; every sentence that sends people to the schedule's Settings says Times.
- [ ] The board's own view buttons read Grid, Agenda, By division.
- [ ] One "Start tournament": the header's. The board's goes when the header shows one. The competition board keeps its own.
- [ ] One row of three buttons on the right: "Lock the whole schedule", "Publish schedule to players", "Print scoring QR sheets". The small DIVISION label goes.
- [ ] "Print scoring QR sheets" opens a pop-up with the day, the court (and the division, where it is offered today) and a Download button. No day or court control on the page itself. The competition schedule page uses the same button and pop-up.
- [ ] On phones Lock and Print sit inside Advanced; Publish stays outside.
- [ ] The strip shows that it scrolls when it does not fit (`scroll-x-fade`), and the current tab is in view. Check French and Spanish at 320.
- [ ] One e2e: from Fixtures press Schedule, open Courts, go back to Fixtures; print through the pop-up.
- [ ] Commit `feat(division): the schedule is a tab`.

### Task 13c: The three buttons get icons and one help button (owner, 2026-12-15, option A)

Mockup (layout only): http://127.0.0.1:8768/2026-12-15_schedule-button-icons_ico15a01/index.html section A.

**Files:** `components/v2/schedule-board.tsx` (`lockControl`, `printControl`, the Publish button, the `schedule.locking` tip), `components/v2/print-scorer-sheets.tsx`, the competition schedule page, a new `components/v2/board/schedule-actions-help.tsx`, dictionaries (4), help. Test: the existing print-control page test and e2e specs, pointed at the new place; one e2e step that opens the help.

- [ ] In the row from `md`: a lock icon and "Lock", a paper plane and "Publish", a QR icon and "QR sheets". Icons from `lucide-react`, decorative. The full name stays the accessible name and the `title`. Inside Advanced on a phone, Lock and Print keep their full names, with the icon. Publish is the short one at every width.
- [ ] Locked: the button is amber and says "Locked"; its accessible name says it unlocks. It stays in the row on a phone (c77519be6f).
- [ ] One question-mark button after the three explains each in a line: "Lock the whole schedule: Nobody can change times or courts until you unlock it." / "Publish schedule to players: Players see these times on the public page. No email is sent." / "Print scoring QR sheets: Choose a day and a court, then download a sheet. Scorers scan the code to score a match." It lists only the buttons this person has here. The information button beside Advanced goes; what it says about locking a single match moves into the same help.
- [ ] The competition's schedule page: Print moves out of the title row into this row, through the board's `printSheets`, the division page's way.
- [ ] 44px targets; the help stays inside the screen at 320; no test for what was removed.
- [ ] Commit `feat(schedule): icons and one help button on the schedule row`.

### Task 14: Add a court in the picker; the board's opening day (#98, #94)

Cut down by the owner on 2026-12-15, because Task 13b puts Courts one press from the board. No "+ Add court" on the board itself.

**Files:** `components/v2/shared/court-multi-picker.tsx` and its three callers, `components/v2/schedule-board.tsx` (`days`, `day`), dictionaries, help. Test: a pure test for the opening day; the court picker e2e spec.

**Interfaces:** Produces `openingDay(i: { matchDays: readonly string[]; divisionStart: string | null; competitionStart: string | null; today: string }): string`: today when today has a match, else the first match day, else the division's start, else the competition's start, else today.

- [ ] Failing test for `openingDay`, one case per step of that order.
- [ ] The board opens on that day. "Today" is read in the zone the board draws its days in. The present rules for keeping or leaving a day once the board is open do not change.
- [ ] The picker lists a venue with no courts ("No courts yet"). Other users of `courtGroups` keep their behaviour: a venue with no courts still does not count in `needsCourtChoice`.
- [ ] "+ Add court" sits after the court buttons inside an opened venue. It reuses the Directory's create action (`components/v2/venues-panel.tsx`), never a second one; the new court is picked at once. Only for people who may add courts in the Directory. The plan's court limits apply and say why.
- [ ] e2e: add a court in the picker, save, its column shows on the board.
- [ ] Commit `feat(courts): add a court in the picker, open the board on the right day`.

### Task 15: Match Day shows this event's courts (#93)

**Files:** `server/usecases/match-day.ts` (court set ~502 to 554, holders ~564), `server/usecases/court-candidates.ts` (only if a flag is needed), dictionaries. Test: the existing match-day DB test file.

- [ ] Failing DB tests: a division with no picked courts and one match today on court A lists A only; a match in play elsewhere with its last score event 25 hours ago does not hold its court; one with an event 5 minutes ago does.
- [ ] Implement. Activity is the newest `score_events` row of the match, else its start event. Do not change the match itself. Check who else calls the holders read (starting a match on a held court, for one) and apply the same 24 hours there, or report why not.
- [ ] Commit `fix(match-day): only this event's courts, stale matches free theirs`.

### Task 16: One time zone, the organisation's (#95)

Owner, 2026-12-15: a division has no zone of its own, it inherits the organisation's. The zone is asked by a note after landing, not while creating an organisation. This replaces D3.

**Files:** `lib/tz.ts` and every reader of `schedule_settings.tz` (public-site data, player matches, match centre, `venue-tz.ts`, `schedule/settings.ts`, the match-day files, competition desk, YouTube description), `components/org-timezone.tsx`, the organisation landing page `app/o/[orgSlug]/page.tsx`, the Schedule tab, `components/v2/history-panel.tsx`, `components/v2/division-builder.tsx`, the scorer sheet, dictionaries, help.

What is true today: no screen offers a division zone any more, and new divisions store none (V305). A zone stored before V305, or sent through the API or a template, still wins over the organisation's on the board, the public pages and parts of Match Day, while the printed sheet uses the organisation's.

- [ ] Failing tests: a division stored with 'UTC' in an organisation on `Europe/Madrid` reads Madrid on the public page and on the board; the builder turns 09:00 typed for a Madrid organisation into 08:00 UTC in January.
- [ ] The zone is the organisation's, else UTC, for every reader. `resolveVenueTz` loses its division argument, so the compiler finds them all. Stop writing the column; leave it in the database (dropping it is a later migration). The API: keep accepting `tz`, ignore it, and say so in the OpenAPI text.
- [ ] Builder, History, board, public pages, printed sheet: the same time for the same match, read in the organisation's zone, never the viewer's.
- [ ] While the organisation has no zone, people who may edit its settings see one note on the organisation's landing page and on the Schedule tab: match times are in UTC until a zone is set, with "Use <browser's zone>" and "Choose another". It goes once set. One component, used twice. No question while creating an organisation.
- [ ] If matches already have times, the note says those shown times will move, with an example from a real match (09:00 becomes 10:00), before it is confirmed. The stored moments do not change.
- [ ] One e2e: land with no zone, press "Use ...", open the board and the printed sheet, see the same time.
- [ ] Commit `feat(time): one time zone, the organisation's`.

**index1's entrants work is in main (#1413) and this branch is rebased on it (2026-12-16), so nothing waits any more.** It rebuilt most of `entrants-panel.tsx` and added a Remove button for an entrant who has never played, and an optional `colourStep` to the standings table files (keep it). Task 21's words must fit beside that button: Remove is for someone who has never played, Withdraw for everyone else.

### Task 17: Player names and honest ties (#122, #286, #287)

**Files:** `components/public-site/standings-table.tsx` (~153 to 170, ~251), `server/public-site/standings-view.ts` (~541, ~738), `lib/matches-hub.ts` (~274), `server/public-site/competition-hub.ts` (~1158), the organiser standings mount, dictionaries. Test: the existing standings-view and hub tests.

**Interfaces:** Produces `tieSummary(names: readonly string[], points: number): { shown: string[]; others: number }`, with at most 3 shown.

- [ ] Failing tests: a chess table is headed "Player" and its hub tab reads "Players"; a football table is unchanged; 16 rows marked `tieUnbroken` on 1 point all read "=1" and the next reads 17; 179 tied names give a count, not a list.
- [ ] Implement. Decide "individual" from the division's entrant kind, not the sport key. Display only: the ranks used for seeding and qualification are not touched. A division hub mixing teams and individuals reads "Entrants".
- [ ] Commit `feat(standings): players are players, ties read as ties`.

### Task 18: Late entrants and withdrawn rows (#285, #288, #311)

**Files:** `server/engine-db/competition/stage-inputs.ts` (~303 to 344), `server/engine-db/competition/standings.ts` (~330 to 367), `lib/table-withdrawal.ts`, `server/public-site/standings-view.ts`, `components/public-site/standings-table.tsx`, dictionaries. Test: the existing standings DB tests.

- [ ] Failing DB tests: import 2 players during round 1 of a Swiss and both have a row with 0 points and `joinsRound` 2; once paired, the label is gone; a withdrawn Swiss player on 1 point is below every active player; the league order is unchanged.
- [ ] Implement in the view, not in what pairing reads: the pairing input and the stored standings keep their order. Grey withdrawn rows at 4.5:1 contrast.
- [ ] Commit `feat(standings): late players are listed, withdrawn players go last`.

### Task 19: "Not paired this round" folds (#283)

**Files:** `components/v2/stages-panel.tsx` (~2561), dictionaries. Test: beside the panel's existing tests.

- [ ] Failing test: 200 names give the count and a closed list; 3 names are shown as today.
- [ ] Implement with a native `<details>`, folded above 10 names.
- [ ] Commit `feat(swiss): fold the list of players not paired`.

### Task 20: Final places on the Standings tab (#346)

**Files:** `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/page.tsx` (~571, ~667, ~1440). Test: the e2e spec that finishes a knockout.

- [ ] Read `finalPlacesOfDivision` for the Standings tab too and show the card the Fixtures tab uses. The "No table stages" line stays only when there is neither a table nor a place. Before the final it says "Places appear as matches finish."
- [ ] e2e: finish a 4-entrant knockout; the Standings tab names the winner.
- [ ] Commit `feat(standings): knockout final places on the Standings tab`.

### Task 21: The withdraw dialog says what will happen (#254)

**Files:** `components/v2/entrants-panel.tsx` (withdraw dialog ~1020), `server/usecases/withdrawal.ts` (~562), dictionaries. Test: the existing withdrawal DB tests.

**Interfaces:** Produces `withdrawalPreview(...): Promise<{ played: number; total: number; effect: "voided" | "walkovers"; matches: number }>`, computed by the same engine call the withdrawal makes.

- [ ] Tell index1 before starting: this dialog is in the file it plans to change (its G5; also G9 #215 and #255).
- [ ] Failing DB tests: 2 of 4 played gives `walkovers`, 2; 1 of 4 gives `voided`, 4. The preview equals what the withdrawal then does.
- [ ] Implement; the dialog shows one sentence for this entrant.
- [ ] Commit `feat(entrants): withdrawing shows its effect first`.

### Task 22: Search and paging in long lists (#278, #279)

**Files:** `components/public-site/standings-table.tsx`, `lib/run-sheet-paging.ts` (~20), `components/v2/desk/run-sheet.tsx` (~1153), the division page (~296, board-game exception), dictionaries. Test: the existing run-sheet paging tests; one new pure test.

**Interfaces:** Produces `visibleRows<T>(rows: readonly T[], i: { query: string; nameOf: (r: T) => string; limit: number }): { rows: T[]; total: number }` in `lib/visible-rows.ts`. The query is applied before the limit.

- [ ] Not the Entrants tab: index1 owns it (D9). Offer it `visibleRows`.
- [ ] Failing tests: 200 rows, a query matching row 180 returns that row; an empty query returns the first page of 200 (the page is 20 rows, owner 2026-12-16; a test of 21 rows reads 20 and "Show 1 more").
- [ ] Implement: standings search and "Show more" above 20 rows; chess fixtures grouped by round; a round filter beside the chips. Read first why board games are excluded from round paging, and report it.
- [ ] Owner decisions 2026-12-16: (A) a long list shows 20 rows first and each "Show more" press adds 20, the button naming the real number ("Show 20 more", "Show 6 more"); 20 rows or fewer is the whole list with no box and no button. One constant (`LIST_PAGE_SIZE` in `lib/visible-rows.ts`), the row count only, never the plan. It holds for the standings tables (organiser, public, embed), the Entrants list and (B) the competition page's Table tab (`standings-table-view.tsx`, through the same island; the Overview's short preview never pages). (C) Help and this plan say 20, not 50.
- [ ] The Round filter is one stage's one round: a group per stage when more than one stage has rounds, labelled as the stage's bars label them (`bracketRoundLabel` for a bracket stage). A printed long table prints every row and neither control. The Entrants line says who left ("Showing 20 of 22, including 1 who left"); adding an entrant clears the search.
- [ ] e2e: in a long division, search a name low in the table.
- [ ] Commit `feat(lists): search and page long standings and fixtures`.

### Task 22b: The pricing page lists the QR codes

Owner, 2026-12-15. Every QR works on every plan: checked in code and `plan_entitlements` the same day (`scoring.device_links`, `streaming.overlay` and `streaming.relay` are true on Community, the Event Pass and Pro; Match Day codes, scorer sheets, TV links and the poster ask no plan). Start only after PR 1408 (another session's pricing PR) has merged and this branch is rebased on it.

**Files:** `lib/pricing-matrix.ts` (`EVERY_PLAN_ROWS` and one new section, "QR codes"; leave `ENTITLEMENT_DOMAINS` alone, /admin groups by it), marketing dictionaries. Test: `lib/__tests__/pricing-matrix.test.ts`.

Rows, each ticked under every plan:
| Row | Note behind the label |
|---|---|
| Remote scoring QR | Scan it and score that match from any phone. No account needed. |
| Printed scorer sheets | One QR per match, for a day, a division or a court. |
| Match Day QR | One QR for the day's matches, in the Seazn Sports Mobile App. |
| Streaming QR | Pair a phone to stream a match or a whole court. Each stream uses Seazn credits, except to your own channel on an Event Pass. |
| TV screen QR | People by the court scan the screen to score. You can turn it off. |
| Competition poster QR | Print it. It opens your public page. |

- [ ] Failing test: the section has these rows, ticked for every plan the page sells.
- [ ] Implement. Check each note against the product before translating it; take the credit wording from the streaming rows already on the page.
- [ ] Screenshot /pricing at 1280, 768 and 320.
- [ ] Commit `feat(pricing): list the QR codes every plan includes`.

### Task 23: Say which locked match is in the way

**Files:** `server/usecases/schedule/auto.ts`, the left-out message on the board, dictionaries. Test: the existing auto-schedule DB tests.

- [ ] Reproduce: a league whose last-round match is locked early; run Auto-schedule with the solver unreachable and with it running. Record how many matches are left out in each. If neither leaves any out, stop, report, and skip the rest of this task.
- [ ] Failing test: the left-out result carries the locked match's id, and the message names it and its time.
- [ ] Implement in the app only. Write down the engine cause for a separate engine task.
- [ ] Commit `feat(schedule): name the locked match that blocks the rest`.

### Task 24: Finish

- [ ] Docs sweep: help, blog, marketing. "Publish to players in one click" in marketing stays true only if Task 13's dialog is worded as planned.
- [ ] Rebase on main. Scoped vitest rerun. Screenshots at 1280, 768 and 320 of every changed screen, for the owner's sign-off.
- [ ] One full e2e run on the branch. `reviewer` (Opus) on the whole branch; fix; re-run what changed.
- [ ] Open the pull request with the Task 10 table, a line per walkthrough item, and "Found, not fixed". Merge on the owner's word.
