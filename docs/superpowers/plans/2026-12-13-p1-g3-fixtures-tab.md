# P1 Fixtures tab (group 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On match day the next step is obvious, one press does what the label says, and the screen matches.

**Architecture:** No new route for the knockout button. It chains the two existing ones (`POST /stages/{id}/complete`, `POST /stages/{id}/seed-proposal`), and `computeSeedProposal` writes the waiting matches when the next stage has none. Offer rules are pure modules under `lib/`. "Is a match" is the existing `countsAsMatch`, applied to the surfaces that do not use it. No engine change.

**Tech Stack:** Next.js (read `node_modules/next/dist/docs/` before writing), Postgres, zod/openapi, vitest (`environment: node`), Playwright (CI only).

**Spec:** `docs/superpowers/specs/2026-12-13-p1-g3-fixtures-tab-design.md` (binding). Evidence: `docs/superpowers/specs/2026-12-13-staging-walkthrough-p1-triage/g3-fixtures-tab.md` (its line numbers are old; the ones below are re-pinned on `origin/main` c3fb55d041).

## Global Constraints

- Worktree from `origin/main`, branch `fix/p1-fixtures-tab`, one PR, no merge without the owner's go.
- Local verification is only the covering vitest files. Never a full suite, gate, build or Playwright. E2E and smoke are written, not run; CI runs them.
- Run: `cd <worktree>/apps/web && npx vitest run --reporter=json --outputFile=<scratch>/r.json <files>`, then read `numTotalTests`, `numPassedTests`, `numFailedTests` with `jq`. Confirm `.testResults[].name` is in the worktree.
- DB tests need a throwaway database: `~/.claude/skills/seazn-local-env/SKILL.md`.
- Every user string: `dictionaries/{en,es,fr,nl}/`, then `npm run i18n:gen-keys && npm run i18n:check`. Only `en` text is given below.
- API schema change: `npm run openapi:gen`, commit both JSON files.
- TDD, and mutate each new guard once. Sweeps print how many items they checked; zero fails.
- Never show the server's English error text on any path this plan adds or changes.
- Before writing under `apps/web/src/server`, read `server/MODULARIZATION.md`.
- UI verified at 1280, 768, 320 with no horizontal page scroll.
- Source scanners red on new `apiV1(<variable>)` calls and non-literal stage config writes (`table-writers-source.test.ts`): use literal URLs and literal keys.

Paths are under `apps/web/src/` unless they start with `db/`, `scripts/`, `apps/` or `e2e/` (`apps/web/e2e/`).

## Where the code differs from the design or triage

1. Match Day's round panel does not show "Pair next round" at all while a game is unfinished (`lib/match-day/online.ts:105`). "Disabled there" means offering it (Task 10).
2. The Swiss "round not finished" refusal names boards only when one is abandoned (`server/usecases/stages/swiss-gen.ts:653-670`). Listing all undecided boards is new server data (Task 10).
3. A shared "is a match" rule already exists (`countsAsMatch`, `lib/run-sheet-groups.ts:230`). `competition-desk.ts:872-880` subtracts non-matches from card stats afterwards, so changing the SQL without removing that subtracts twice (Task 7).
4. "Add stage" offers only knockout, stepladder and double elimination (`stages-panel.tsx` `ADD_KINDS`): no page playoff, no group. Super groups come only from a template or the builder.
5. Adding a knockout after an already completed source seeds it at once today. With `timing: "setup"` it writes waiting matches and needs the button plus Confirm (Task 3). This follows the owner's ruling.
6. `server/templates/__tests__/catalog.test.ts:94` pins "wc32 has no seeding wiring". Owner answer 2 overrides it.
7. #80: the code already refreshes the header; no code change unless a browser reproduces it (Task 9).

## Review Focus

1. Source stage with zero matches: "0 games still to finish" must not be pressable (Task 2).
2. Press fails after the groups finished (frozen timetable, second source open): the next press recovers, and nothing is written twice (Tasks 1, 2).
3. A live draft is never recomputed by the button (Task 2).
4. A Swiss stage with automatic rounds and a tiny field (4 players, placeholder 5 rounds) is not refused at Start (Task 6).
5. Card totals after the SQL change equal the run sheet's "N of M" on a bracket with byes and a walkover still waiting (Task 7).

## Batches and order

| Batch (1 implementer + 1 reviewer) | Tasks | Gate |
|---|---|---|
| A | 1, 2 | |
| B | 3, 4 | Task 3's migration needs a number above V587: merge after PR #1400 |
| C | 5, 6 | |
| D | 7, 8 | |
| E | 9, 10 | |
| F | 11, 12 | |
| Mocks (controller) | 13 | owner picks |
| G | 14, 16 | |
| H | 15 | after Task 13 pick |
| I | 17 | after PR #1400 merges |
| Close-out | 18 | |

Run batches one after another: almost all edit `components/v2/stages-panel.tsx` and the four `ui.json` files.

#1400 merged (a964e234c3, V587): every task ships in this one PR. The plan was pinned before that merge, so re-pin line numbers in `division-builder.tsx`, `template-gallery.tsx`, `entrants-panel.tsx`, `format-choice.ts`, `preview.ts` and the dictionaries before editing them.

PR #1400 (open) owns `division-builder.tsx`, `entrants-panel.tsx`, `template-gallery.tsx`, `lib/division-builder/format-choice.ts`, `server/usecases/stages/preview.ts`, the four dictionaries and `V587`. Only Task 17 edits the builder. Task 11 puts its banner in `page.tsx`, not `entrants-panel.tsx`. `gh pr diff 1400` fails on size; list files with `gh api 'repos/seazn-club/seazn.club/pulls/1400/files' --paginate`.

---

## Build step 1: knockout and Super groups

### Task 1: Waiting matches written on demand, coded failures (#1, #2)

**Files:**
- Modify: `server/usecases/stages/seed-proposal.ts` (`computeSeedProposal` :127-343), `server/usecases/stages/completion.ts` (:234-305), `lib/completed-seeding-failed.ts`, `lib/seeding-error.ts`, `dictionaries/*/errors.json`, `dictionaries/*/ui.json`
- Test: `server/usecases/__tests__/start-next-stage-db.test.ts` (new), `lib/__tests__/seeding-error.test.ts` (:33-82 lists the codes), `lib/__tests__/completed-seeding-failed.test.ts`

**Interfaces:**
- Consumes: `writeProgressionSetupFixtures(tx, stageId)` (`setup-fixtures.ts:71`, idempotent by `ext_key`).
- Produces: `computeSeedProposal` (same signature) succeeds on a `timing: "setup"` stage with no fixtures. New code `SEEDING_SLOTS_MISMATCH`.

Behaviour:
- When the stage is not a plate and has no destination slots, call `writeProgressionSetupFixtures` in the same transaction, **before** `drawAcrossPools` (it reads those lines). Refuse first with 422 `SCHEDULE_LOCKED` when `divisionLockState(...).frozen`.
- After commit, when rows were written: the same publish and revalidate that a setup generate does (`generate.ts`, `fireStageRevalidate` + `afterScheduleWrite`).
- "Fixtures don't match the seeding rules" (compute :259-266, the redraw :473-474, and the no-slots refusal if still reached) uses `SEEDING_SLOTS_MISMATCH`, not `SEEDING_RULES_MISSING`.
- `completion.ts` passes `cause: err.code` for every coded `HttpError`, not three sets.
- `completedSeedingFailedText` never returns `err.message`: round-robin and seeding codes keep their sentences, `SCHEDULE_LOCKED` uses `stage.error.scheduleFrozen`, anything else `schedule.error.completedSeedingUnknown`.

Strings: `errors.json` `seeding.SEEDING_SLOTS_MISMATCH` "This stage's matches were drawn for different seeding rules. Use Rebuild fixtures on it, then press the button again." `ui.json` `schedule.error.completedSeedingUnknown` "reload the page and press the button again".

- [ ] Write failing tests:
  - "completing the groups of a template division writes the next stage's waiting matches and a draft": for every catalog template whose second stage is `timing: "setup"` and not a plate (count checked >= 3, fail on 0), decide all group matches, `completeStage` returns `seed_proposal.status === "draft"`, next stage has matches with both entrants null.
  - "a second compute writes no second set of matches": fixture count equal after two calls.
  - "groups into Super groups get waiting matches and a draft" (`super-groups`).
  - "a frozen timetable refuses SCHEDULE_LOCKED and writes nothing": 422 code, 0 rows, 0 proposals; after unfreeze the same call succeeds.
  - "matches drawn under other rules refuse SEEDING_SLOTS_MISMATCH".
  - "completed-but sentence never carries server text": for each locale and codes `{a seeding code, SCHEDULE_LOCKED, "SOMETHING_NEW", none}`, output does not contain the raw message.
- [ ] Run, confirm red. Implement. Run green, plus `progression-multi-source.test.ts` and any test that expected the old no-fixtures refusal.
- [ ] Commit `fix(stages): write the knockout's waiting matches when the draft is worked out`.

**Smoke:** `scripts/smoke/suites/stageProgression.ts`: template division, decide the groups, complete, assert a draft proposal and waiting knockout matches.

### Task 2: "Start the knockout" button (#1, #2)

**Files:**
- Create: `lib/advance-stage.ts`, `lib/advance-stage-error.ts`
- Modify: `lib/stage-card/summaries.ts` (`StageActionInput`, `stageActions` :238-322), `components/v2/desk/stage-rail.tsx` (:226-258, :704-742), `components/v2/stages-panel.tsx` (`act` :1102-1230, rail mount ~:1915), `components/v2/progression-panel.tsx`, `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/page.tsx` (:399-421), `dictionaries/*/ui.json`
- Test: `lib/__tests__/advance-stage.test.ts`, `lib/stage-card/__tests__/summaries.test.ts`, stage-rail and stages-panel tests under `components/v2/__tests__/`

**Interfaces:**
```ts
export const ADVANCE_SOURCE_KINDS: ReadonlySet<string>; // group, league, swiss
export type AdvanceOffer = {
  nextStageId: string; nextStageName: string; target: "knockout" | "group";
  unfinished: number;          // source matches still to finish (inPlay + unplayed)
  waitingOn: string | null;    // name of another source stage still open
  state: "finish" | "open";    // source not complete | complete, draw unconfirmed
};
export function advanceOffer(i: {
  stage; stages; fixtureCount: number; unfinished: number;
  proposalStatus: "draft" | "stale" | "confirmed" | undefined;
}): AdvanceOffer | null;
export function advanceErrorText(err: unknown, msg, msgPlural, locale): string;
```
- `StagesPanel` prop `proposalStatus: Record<string, "draft"|"stale"|"confirmed">`, built in `page.tsx` from the proposals it already loads.
- `StageRail` prop `advance?: AdvanceOffer`. `ProgressionPanel` roots get `id="progression-<stageId>"`.

`unfinished` is the number of `countsAsMatch` rows not yet played (never byes, so a Swiss bye line is not "a game"). Today's Complete gate (`inPlay + unplayed === 0`) still decides enablement.

Rules for `advanceOffer`: `null` unless the source kind is in the set, it has at least one fixture, the next stage by `seq` has `progression.timing === "setup"` with a source resolving to this stage (`resolveSeedingSourceStage`), the target is knockout/double_elim/stepladder/page_playoff (or group when the source is group), and the proposal is not `confirmed`.

Button (`data-testid="stage-advance"`) replaces `stage-complete`. Disabled with `WithReasonTip` (`stage-advance-hint`) when `unfinished > 0`, or when `state === "open"` and `waitingOn`. A completed source card with an offer keeps the button (today `stageActions` returns nothing for `complete`) and starts open (`attention: true`), in the header and the phone Stage tools sheet.

Press:
1. source not complete: POST complete. A `seed_proposal` in the answer ends it.
2. `waitingOn` set: notice "Waiting for {stage} to finish". Stop.
3. live `draft`: no request.
4. none or `stale`: POST seed-proposal for the next stage.
Then refresh and scroll to `#progression-<next>`. Errors go through `advanceErrorText`: `classifyActError`'s named sentences, with its two raw-text fallbacks replaced by `schedule.error.advanceFailed`.

Strings: `schedule.startKnockout` "Start the knockout"; `schedule.startNextGroups` "Start the {stage}"; `stageCard.gamesToFinish.one` "1 game still to finish", `.other` "{count} games still to finish"; `stageCard.waitingOn` "Waiting for {stage} to finish"; `schedule.error.advanceFailed` "That didn't work. Reload the page and press the button again."

- [ ] Write failing tests:
  - "offer table": sweep source kinds x next kinds x timing x proposal status (count printed); offer only for the allowed cells.
  - "no offer for a source with no matches", "no offer for knockout-only, single-stage, or on_complete".
  - "names the other unfinished source".
  - "rail shows stage-advance, not stage-complete, with the reason and aria-disabled while games are open"; "a press while disabled calls nothing".
  - "completed source with an unconfirmed draw still shows the button".
  - "press completes then does not compute again when the answer carries a draft"; "complete source with a live draft sends no request"; "stale or missing draft posts seed-proposal once".
  - "unknown error code shows the generic sentence, not the server text".
- [ ] Red, implement, green. Commit `feat(desk): start the knockout in one press`.

**E2E:** new `e2e/start-knockout.spec.ts`: a groups-to-knockout division; button disabled with "1 game still to finish"; decide it; press; `progression-confirm-final` visible and no "Compute proposal" button; confirm; knockout matches named. Second case on `super-groups`. Phone case in `e2e/mobile/progression-panel.spec.ts`.

**Smoke:** `stageProgression.ts`: the Fixtures page of the Task 1 division, before completion, carries `stage-advance` and no `stage-complete`.

**Turns red (change to `stage-advance` where the source feeds a setup knockout):** `e2e/stage-card-c3.spec.ts`, `competition-desk-actions.spec.ts`, `competition-desk.spec.ts`, `run-sheet.spec.ts`, `bracket-finish.spec.ts`, `w4-knockout-app-a{,-desk}.spec.ts`, `w4-knockout-app-b.spec.ts`, `withdrawn-entrant-seeding.spec.ts`, `walkthrough/stage-card-organiser.spec.ts`, `walkthrough/w4-final-stages.spec.ts`, `mobile/progression-panel.spec.ts`, `e2e/helpers/stage-tools-sheet.ts`.

### Task 3: "Add stage" knockouts use the same button; convert unstarted ones

**Files:**
- Modify: `components/v2/stages-panel.tsx` (`addStageProgression`, `addStageGroupProgression`, `progressionWaitSource`, `AddStageForm` ~:2660-2860, empty-card copy ~:2582), `lib/format-templates.ts` (header comment only)
- Create: `db/migration/deltas/V588__setup_timing_for_unstarted_knockouts.sql` (next free number above V587 at merge time)
- Test: `stages-panel-add-stage-progression.test.tsx`, `add-stage-group-take.test.tsx`, `stages-panel-progression-wait.test.tsx` (:139 expects `null` for setup today), `server/usecases/__tests__/add-stage-{after-complete-source,after-groups,group-take}.test.ts`, new `server/usecases/__tests__/setup-timing-delta-db.test.ts`

**Interfaces:**
```ts
export function addStageTiming(previousKind: string | null): "setup" | "on_complete"; // setup for ADVANCE_SOURCE_KINDS
export function addStageProgression(topN: number, timing: "setup" | "on_complete");
// progressionWaitSource(stage, stages, rowCount): also returns the source for a setup stage with 0 rows
```
`addStageGroupProgression` is always `setup` (its source is a group). The empty card keeps the existing `schedule.noFixtures.awaiting*` copy.

Migration. Set `progression.timing = 'setup'` on rows that meet **all** of: `timing = 'on_complete'`; `kind` in knockout, stepladder, double_elim, page_playoff; `config->'qualified'` absent; no fixtures; exactly one source, `"previous"`; that previous stage (greatest lower `seq` in the division) is group, league or swiss and `status <> 'complete'`. End with `raise notice 'setup timing: converted % stages, left % on_complete', ...`. Everything else is left alone. No schema change.

- [ ] Write failing tests:
  - "add stage after group, league, swiss saves setup; after knockout stays on_complete" (sweep every stage kind, count printed).
  - "add after a completed league writes waiting matches, seeds nobody".
  - "delta converts only the qualifying row": seed one convertible row and five that each fail one condition (source complete, has fixtures, knockout source, already qualified, explicit stageId source); apply the file; exactly 1 changed; apply again, 0.
- [ ] Red, implement, green. Commit `fix(stages): Add-stage knockouts wait for Confirm like templates do`.

**E2E:** `e2e/add-stage-after-groups.spec.ts` turns red (:112 expects `on_complete`, step 5 expects `next_stage_fixtures` from Complete): expect `setup`, waiting matches right after Add, then a draft and Confirm. `add-stage-progression-notice.spec.ts` stays green because it posts `on_complete` by API, but no longer mirrors the form: move its constant to `setup` and rewrite steps 2-3 (keep one API-made `on_complete` case). Check the other specs that press Add stage after a table stage: `w3-swiss-app-a`, `w6-double-elim-app-a`, `w5-round-robin-app-a`, `w4-knockout-app-a-b6a`, `stage-card-actions`, `stage-card-c3`, `run-sheet`, walkthroughs `w4-knockout-{late-entry,doubles}`, `w6-double-elim-organiser`, `stage-card-organiser`. **Smoke:** extend `stageProgression.ts` with Add stage then assert `progression.timing === "setup"`.

### Task 4: World Cup 32 gets seeding rules

**Files:** `server/templates/catalog/wc32.json` (`version` 2; knockout `progression`: previous, `topNPerGroup` 2, `rank_order`, `setup`); tests `server/templates/__tests__/catalog.test.ts` (:94-99), `server/usecases/__tests__/templates.test.ts`.

- [ ] Tests: "wc32 knockout takes the top 2 of each of 8 groups" (16 = the stage's `size`); "a division made from version 2 stores the progression"; Task 1's sweep count goes up by one. Divisions already made are not touched.
- [ ] Red, edit, green. Commit.

**E2E:** covered by Task 2's template path. **Smoke:** `stageProgression.ts` asserts a new wc32 division's knockout carries the progression.

## Build step 2: Swiss draw and messages

### Task 5: "Draw round 1" in one press; ready notices (#75, #79)

**Files:** `server/api-v1/schemas/generation.ts:96`, `app/api/v1/stages/[id]/generate/route.ts`, `server/usecases/stages/generate.ts` (:89-246), `components/v2/desk/stage-rail.tsx` (:600-625), `components/v2/stages-panel.tsx` (`swissPairingMenuFor`, `act`), `lib/generate-notice.ts` (:56-70), dictionaries, openapi.
**Tests:** `server/usecases/__tests__/swiss-shell-fixtures.test.ts`, `lib/__tests__/generate-notice.test.ts`, stage-rail test.

**Interfaces:** body `{ pairing?: "fold"|"rank_adjacent"; pairRoundOne?: boolean }`; `GenerateOptions.pairRoundOne?: boolean`.

Behaviour:
- Swiss with no matches and `pairRoundOne`: in **one** transaction run `generateStageFixturesTx` to create the matches, then again to pair round 1 (with `pairing`). Answer: `created` from the first run, `fixtures` and warnings from the second. Without the flag, today's behaviour (Start and API callers). History keeps two entries, so Undo still steps back twice.
- Label `schedule.drawRound1` "Draw round 1" when a Swiss stage has no matches or the next unseated round is 1; then `schedule.pairNext`. The pairing menu shows in both round-1 states.
- Notice: Swiss with a seated round, `schedule.notice.roundReady` for the latest seated round (boards, byes out); otherwise `schedule.notice.ready` with the `countsAsMatch` count of the returned matches. Remove `schedule.notice.generated` from 4 locales.

Strings: `schedule.notice.ready.one` "1 match is ready.", `.other` "{count} matches are ready."; `schedule.notice.roundReady.one` "Round {round} is ready: 1 match.", `.other` "Round {round} is ready: {count} matches."

- [ ] Tests: "one press creates every round and seats round 1"; "without the flag the first press seats nobody"; "the chosen pairing order applies to an empty stage"; "a field of 1 refuses and writes nothing"; "flag on a paired stage pairs the next round"; run the first for chess and one non-chess sport. "notice counts boards, not byes" (n = 1 and 2, four locales). "rail reads Draw round 1 with no matches and with empty matches".
- [ ] Red, implement, `openapi:gen`, green. Commit.

**E2E turns red (first press label and two-press flows):** `e2e/swiss-shell.spec.ts`, `w3-swiss-app-a.spec.ts`, `w3-swiss-t4.spec.ts`, `walkthrough/swiss-round-one-pairing.spec.ts`, `walkthrough/swiss-pre-start-field-change.spec.ts`. Add to `swiss-shell`: one press shows names in round 1. **Smoke:** `w3SwissA.ts`: generate with `pairRoundOne` seats round 1.

### Task 6: "Swiss" template, automatic rounds, typed rounds (#76)

**Files:** `server/templates/catalog/swiss11.json`, `server/api-v1/schemas/stages.ts` (`StageConfig` :247), `server/usecases/stages/swiss-gen.ts` (:575-611), `server/usecases/swiss-rounds-admin.ts` (`patchSwissStage`), `refuseSwissRoundsAboveMaxAtStart` (`swiss-gen.ts:120`), `server/usecases/online-package/read.ts:111-125`, `lib/online-size-options.ts:59-70`, `server/public-site/competition-hub.ts` (~:399 `swiss_rounds`), `lib/swiss-legend.ts`, the rounds chip and `components/v2/desk/swiss-rounds-dialog.tsx` (:358-384), dictionaries, openapi.
**Tests:** `templates.test.ts`, `swiss-shell-fixtures.test.ts`, `lib/__tests__/swiss-legend.test.ts`, the dialog test.

Behaviour:
- Catalog `version` 2, stage config `{ rounds: 5, roundsAuto: true }`. `rounds` stays a valid integer, so no reader changes.
- `StageConfig.roundsAuto?: boolean`.
- When a Swiss with `roundsAuto` creates its matches (none exist), store `rounds = swissRoundsDefault(round-1 field)` before the online-package check. The flag stays, so an Undo or Rebuild back to no matches recomputes.
- Saving a number in the dialog stores `roundsAuto: false`. The Start maximum check skips `roundsAuto` stages with no matches.
- While `roundsAuto` and no matches: chip and legend say `swiss.rounds.automatic` "Automatic", never 5. The online-chess quote and size options and the public `swiss_rounds` use `swissRoundsDefault(field)`, never the placeholder. The dialog opens at that number.
- Dialog: the `<output>` becomes a numeric input (same testid), same min and max as the steppers. Empty or out of range: Save disabled, `stage.rounds.dialog.range` "Type a whole number from {min} to {max}." (empty is not 0).

Template strings: `templates.swiss11.name` "Swiss"; `.desc` "Nobody is eliminated. Each round pairs players on equal scores until the table settles the ranking, and the number of rounds follows the number of players."

- [ ] Tests: "rounds follow the field at the first draw" for 4, 8, 32 players (expected from `swissRoundsDefault`); "a typed number survives the draw"; "Start is not refused for a 4-player automatic stage"; "no surface shows 5 before the draw" (chip, legend, dialog opening value, quote, public payload, with an 8-player field); "typed empty, 0, max+1 keep Save disabled; max saves".
- [ ] Red, implement, green. Commit.

**E2E:** `w3-swiss-app-a.spec.ts:1217` `toHaveText("3")` becomes `toHaveValue`; add a typed-number save there. **Smoke:** `w3SwissA.ts`: swiss template division with 8 entrants draws with `rounds` 3.

## Build step 3: counts and bye wording

### Task 7: One "is a match" rule (#77)

**Files:** `server/usecases/card-stats.ts` (`played`/`total` :155-168 and the division list :244-255, `cardStatsCountsPlayed`), `server/usecases/competition-desk.ts:872-880` (drop the subtraction), `components/v2/stages-panel.tsx` (:1554-1600 counts, `swissStageLegend` `fixtureCount` ~:1810), `lib/matches-hub.ts:75`.
**Tests:** card-stats and competition-desk tests, `lib/__tests__/swiss-legend.test.ts`, `lib/__tests__/matches-hub.test.ts`, `hub-round-paging` test.

Behaviour: a match is what `countsAsMatch` says: no byes (except one awaiting its walkover), no void lines; unpaired Swiss and waiting knockout matches count. SQL twin: `not (byeLineSql and not awaitsWalkoverSql) and not storedVoidLineSql`. Public (owner, 14 Dec): a bye card STAYS in the lists so a player can see why they have no match, but it is left out of every count (bucket chips, round headers); do not hide it in `hiddenCard`. A count may therefore be lower than the number of cards shown.

- [ ] Tests: "SQL count equals countsAsMatch over every shape in `lib/__tests__/bye-line-shapes.ts`" (count printed, plus a walkover-awaiting row); "odd Swiss field: legend, card total and run sheet give the same number"; "a bye card is listed but in no count, and the chip total equals the non-bye cards".
- [ ] Red, implement, green. Update expectations that counted byes. Commit.

**E2E turns red:** `e2e/swiss-legend.spec.ts` (third figure), `competition-desk.spec.ts`; check `walkover-public.spec.ts`. **Smoke:** `w3SwissA.ts`: odd field, card total excludes byes.

### Task 8: Bye wording; Americano ranks by personal points (#78, #341)

**Files:** `lib/outcome-text.ts:26`, `components/v2/desk/run-sheet-row.tsx:345-376`, `components/v2/stage-rules/stage-points-model.ts:48`, `components/v2/stages-panel.tsx` (:1613-1631, :3659-3690), `page.tsx` rules strip `tableKinds` (~:1356), dictionaries.
**Tests:** outcome-text, run-sheet row, stage-points-model, stages-panel render.

**Interfaces:** `export function stagePaysResultPoints(kind: string): boolean` (`stageTakesPoints(kind) && kind !== "americano"`). Draw handling keeps using `stageTakesPoints`.

Behaviour: an award with reason `bye` reads by the stage kind (owner, 14 Dec): a knockout kind reads `schedule.outcome.byeAdvance` "Bye — goes straight to the next round"; league, group and Swiss read `schedule.outcome.byeRound` "Bye — no match this round". The run sheet row and the public card are `{name} · ` plus that, awarded or not; remove `schedule.bye`. The wording function takes the stage kind. Americano and Mexicano card: no Points or Tie-breaks button, no win/loss or ties clause, plus `stageCard.summary.personalPoints` "Ranked by personal points". Builder review rows are Task 17.

- [ ] Tests: "a bye never says won, and each stage kind gets its own sentence" (4 locales; count printed); "a walkover still does"; "every stage kind: pays result points matches takes points except americano" (count printed); "americano card has the sentence and neither button; a league has both".
- [ ] Red, implement, green. Commit.

**E2E turns red:** `e2e/w6-double-elim-app-a.spec.ts:88` (`say("schedule.bye")`); check `w3-swiss-app-a.spec.ts` bye rows. Add an Americano card assertion to `w7-americano-app-a.spec.ts`. **Smoke:** the americano and Swiss smoke suites that fetch the division page: assert the new sentences.

## Build step 4: busy and refusal states

### Task 9: Busy until the screen has the new rows (#207, #294, #80)

**Files:** `components/v2/stages-panel.tsx` (`act` :1173, :1227; `busy` :792).
**Tests:** stages-panel island test (`renderIsland` supports `transitionPending`).

First, in a browser, time the request and the redraw separately and put both numbers in the PR body; check #80 in the same session.

Behaviour: run `router.refresh()` inside `startTransition`; the pressed stage stays busy while pending (`busy ?? (refreshing ? refreshFor : null)`, used everywhere `busy` is read).

- [ ] Tests: "button stays Working while the refresh is pending"; "it releases when not pending"; "a refused action releases at once".
- [ ] Red, implement, green. Commit.

**E2E:** in `stage-card-c3.spec.ts`, when the button leaves busy the new names are already on screen (no reload). #80: add "changing the format updates the header chip without a reload" to the rules-strip spec; fix only if it fails in CI or a browser. **Smoke:** none (client only).

### Task 10: Pair next waits for the round; refusal lists boards (#208, #275)

**Files:** `lib/swiss-shell.ts`, `server/usecases/stages/decided-statuses.ts` (keep one authority for `DECIDED`), `lib/stage-card/summaries.ts`, `desk/stage-rail.tsx`, `lib/match-day/online.ts:105`, `components/v2/match-day/round-focus.tsx` (:881, :1133-1195), `server/usecases/stages/swiss-gen.ts:653-670`, `server/api-v1/http.ts` (~:321), new `lib/swiss-unfinished-refusal.ts`, `stages-panel.tsx`, dictionaries.

**Interfaces:**
```ts
export function swissUndecidedBoards(fixtures): { id: string; round: number; board: number }[]; // round before the next unseated one
export function pairNextOffer(r): { round: number; unfinished: number } | null; // replaces pairNextRound
// refusal: STAGE_NOT_READY, reason "swiss_round_unfinished", boards: { fixtureId, round, board }[]
```
Abandoned boards keep their own reason and sentence.

**Tests:** `lib/match-day/__tests__/round-panel.test.ts`, `components/v2/match-day/__tests__/round-focus.test.tsx`, `server/usecases/__tests__/match-day-online-pair-next.test.ts` (all three expect no offer while a round is open), `lib/__tests__/help-match-day-online-copy.test.tsx`, stage-card summaries, `swiss-shell` tests.

Behaviour: both buttons are disabled with `stageCard.gamesToFinish` while the count is above 0 (`stage-pair-hint`). Match Day shows its button only on the latest paired round's panel, as today. The refusal shows `schedule.error.swissUnfinished` "Finish these matches before the next round can be drawn:" with one link per board to its match page (`schedule.error.heldMatchRef`), on the Fixtures tab (`data-testid="schedule-pairing-unfinished"`) and Match Day.

- [ ] Tests: "count is the seated, undecided boards of the current round only; later empty rounds and byes are not counted"; "after a result is voided the count comes back"; "refusal carries exactly those boards"; "rail and match day disabled with n, enabled at 0"; "unreadable boards fall back to a translated generic sentence".
- [ ] Red, implement, green. Commit.

**E2E:** `w3-swiss-app-a.spec.ts`: disabled with reason, enabled after the last result. Check `match-day-round-panel.spec.ts` (:152-162, button count after pairing). **Smoke:** `w3SwissA.ts`: early Generate answers the reason with boards.

## Build step 5: wording, banner, byes line

### Task 11: "Qualified" after the stage is finished; draw banner (#3, #4)

**Files:** `server/public-site/qualification-view.ts` (:643-800), `division-qualification.ts:46` (`QualStage` gains required `status`), its callers (`competition-hub.ts:1066`, `tv/channel/deck.ts`, the division page), `page.tsx` entrants tab (~:1127), dictionaries.
**Tests:** existing qualification-view tests; a page test on the `launch-actions-fixtures-before-start.test.tsx` scaffold. New public-site test **files** would need `scripts/__tests__/check-vitest-collection.test.ts`, so add cases to existing files.

Behaviour:
- `stage.finished` (status `complete`) AND table complete picks the past-tense wording: legend "Qualified", `table.qual.cutFrozen`, row label and headline. Otherwise the "Through" strings. The engine input and verdicts do not change.
- Entrants tab, editor only, any `draft` or `stale` proposal: banner `entrants-draw-needs-confirm` with `progression.confirmNeeded.knockout` "The knockout draw needs confirming." (group target: `.stage` "The {stage} draw needs confirming.") and `.link` "Open the draw" to `?tab=fixtures#progression-<stageId>`.

- [ ] Tests: "all games played, stage open: no 'Qualified' or 'went through' anywhere (4 locales)"; "finished: unchanged"; "banner on pending, none when confirmed or none, none for a viewer".
- [ ] Red, implement, green. Commit.

**E2E:** `withdrawn-entrant-seeding.spec.ts`: withdraw after confirm, banner on Entrants, link lands on the card. Grep e2e for "Qualified". **Smoke:** `publicQualificationStandings.ts` turns red if it expects "Qualified" without completing the stage.

### Task 12: Brackets open, byes explained (#81)

**Files:** `components/v2/stages-panel.tsx` (:959-962, :1684-1715, :2468), new `lib/bye-reason.ts`, dictionaries.

**Interfaces:** `byeReason(i: { holders: string[]; seeds: Record<string, number | null>; fed: boolean }): "qualifiers" | "seeds" | "draw" | "seedsAndDraw" | null`.

Behaviour: the bracket panel is open by default (track closed ones, so a bracket that appears after a press is open; keep it out of the card's `panelOpen` collapse input). Knockout and double elimination with round-1 byes show one line `stage-byes-line`: `knockout.byes.qualifiers` "Byes in round 1: {names} (the best-placed qualifiers).", `.seeds` "(the top seeds)", `.draw` "(drawn at random)", `.seedsAndDraw` "(top seeds first, the rest drawn at random)". Rule source: `server/engine-db/knockout-draw.ts`.

- [ ] Tests: "null with no byes or no entrants yet"; "reason agrees with knockoutDraws" for all seeded, none seeded, mixed, fed, over field sizes 3 to 16 (byes from the engine draw, count printed); "a bracket is open without a press and closes on one".
- [ ] Red, implement, green. Commit.

**E2E turns red:** `e2e/stage-card-bracket-button.spec.ts` (expects closed). Check `mobile/organiser-console.spec.ts` for overflow with the tree open. **Smoke:** `w4KnockoutA.ts`: a five-entrant knockout's Fixtures page carries `stage-byes-line`.

## Build step 6: layout and search

### Task 13: Mocks for #170 (no code)

- [ ] Two or three options at 1280, 768, 320 on real content, in the house mock style, served locally for the owner: third-place choice inside the Format panel; Documents in the header row; rules card folded once play has started. Record the pick in the design spec. Task 15 waits for it.

### Task 14: One primary button before the first match (#169)

**Files:** `components/v2/launch-actions.tsx` (~:206; `page.tsx` already passes `fixturesExist`); test beside `launch-actions` tests.

Behaviour: Start shows when `fixturesExist` or the first stage is a ladder. Otherwise only the stage's Generate (or "Draw round 1").

- [ ] Tests: "hidden with no matches for every first-stage kind except ladder" (count printed); "shown once matches exist".
- [ ] Red, implement, green. Commit.

**E2E:** add to `e2e/start-knockout.spec.ts`: a new division shows only Generate; after it, Start appears.

**E2E turns red:** `walkthrough/w4-knockout-doubles.spec.ts:153` presses Start with no matches: press `stage-generate` first. Check the order in every other file that uses `launch-start-division` or "Start tournament" (`journey-community`, `journey-pro`, `w3-swiss-app-a`, `w6-double-elim-app-a`, `w7-americano-app-b`, `mobile/w6-double-elim`, walkthroughs `division-setup-owner-fixes`, `stage-rules-start-promotion`, `w6-double-elim{,-organiser}`, `w7-{americano,mexicano}-organiser`). **Smoke:** a no-match division page has no `launch-start-division`.

### Task 15: Fixtures first (#170, after the pick)

**Files:** `components/v2/stages-panel.tsx` (rules strip :1393, Documents :1487-1492, `StageThirdPlace` ~:2420-2440, `StageRulesArea`), `components/v2/rules/division-rules-strip.tsx`.

Behaviour per the picked mock, with testids unchanged. "Play started" = any real match past `scheduled`, folded rounds included.

- [ ] Tests: "third-place choice renders in the Format panel only"; "rules card folded after the first started match, open before; byes alone do not fold it".
- [ ] Red, implement, green. Screens at three widths. Commit.

**E2E turns red:** third-place and rules-card users must open the fold first (`w4-knockout-app-{a,b}.spec.ts`, `mobile/rules-panels.spec.ts`, `match-rules-w2c.spec.ts`, Documents users). Grep by testid, do not weaken assertions.

**Smoke:** grep `scripts/smoke` for the moved testids and keep them passing.

### Task 16: Board numbers and search (#281)

**Files:** `components/v2/desk/run-sheet-row.tsx` (:527-534), `components/v2/desk/run-sheet.tsx` (:123-126, :316-350), `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/rounds/route.ts`, `stages-panel.tsx`, `page.tsx`, dictionaries.

**Interfaces:** `GET .../rounds?division=&stage=&entrants=<id,id>` returns that stage's rows with either side in the list (blank list 400). `RunSheet` prop `searchRounds?: (stageId: string, entrantIds: string[]) => Promise<RunSheetFixture[]>`.

Behaviour: board sports (`sport_key === "boardgame"`) add `arbiter.boardNo` (`seq_in_round`) to the row's meta line, not on byes. Search `run-sheet-search`, label `runsheet.search.label` "Find a player or team", matched with `teamSuggestions(names, query, Infinity)` (`lib/team-suggestions.ts`, accent and case blind); folded rounds are read through `searchRounds`. No hit: `runsheet.search.none` "No match for “{query}”."

- [ ] Tests: "board number for boardgame only" (sweep the sport registry, count printed); "search finds a match in a folded round"; "accented name found without accent"; "clearing restores the sheet"; "route returns only those entrants, 400 on blank, never another division's rows".
- [ ] Red, implement, green. Commit.

**E2E:** `w5-round-robin-app-b.spec.ts` (windowed division): search opens a match from a folded round. **Smoke:** `w5RoundRobinB.ts`: `rounds?entrants=` answers only those rows.

## Build step 7: after PR #1400

### Task 17: "Groups → Super groups → Knockout" in the builder; Americano review rows

**Files:** `lib/format-templates.ts`, `lib/division-builder/format-choice.ts`, `components/v2/division-builder.tsx` (re-pin after #1400; review rows ~:571, :865-885), dictionaries.
**Tests:** `lib/__tests__/format-templates.test.ts`, `format-size-gates.test.ts` (sweeps templates), builder tests.

Behaviour:
- Template key `groups_super_ko`, shaped as `server/templates/catalog/super-groups.json`: groups of about four (at least 3 groups); two super groups taking top 2 per group (`snake`, `setup`); knockout of 4 taking top 2 per super group (`rank_order`, `setup`). Any sport.
- Under 12 entrants the card says `divBuilder.format.groupsSuperKo.minimum` "Needs at least 12 entrants" and cannot be chosen.
- `detectTemplate` recognises an existing three-stage division of this shape.
- Americano review step: no Points or Tie-breaks rows, one `stageCard.summary.personalPoints` line.

Strings: name "Groups → Super groups → Knockout", a one-line description, stage names "Group stage", "Super groups", "Knockout".

- [ ] Tests: "builds three stages for 12, 16, 24, 32 and stays under each format's caps"; "11 entrants: not offered"; "detectTemplate round-trips it, and the super-groups catalog template"; "a two-stage shape is not detected as it"; "americano review has no points rows".
- [ ] Red, implement, green. Check marketing copy and `lib/copy-truth.ts` for a counted number of formats. Commit.

**E2E:** `walkthrough/division-builder.spec.ts` and `format-templates.spec.ts` (both edited by #1400): build it with 12 entrants, run to the first "Start the Super groups". **Smoke:** create a division with the format; assert three stages and timings.

## Close-out

### Task 18: Docs, screens, PR

- [ ] Load `.claude/skills/docs-follow-product/SKILL.md`. Help: `divisions/{groups-to-knockout,lifecycle,add-a-match,americano-and-mexicano}.md`, `getting-started/{generate-fixtures,start-scoring,add-a-division,add-entrants,create-a-competition}.md` (the last names "Swiss — 11 rounds"), `scheduling/{board,match-day}.md`, `sharing/court-screens.md`. Blog: `club-league-spreadsheet-or-software.md`, `how-to-run-a-badminton-league.md`, `how-to-run-a-club-chess-tournament.md`, plus goldens. Check marketing screenshots of the Fixtures tab.
- [ ] Screens of every changed surface at 1280, 768, 320.
- [ ] One CI `e2e.yml -f specs=` dispatch per spec set named above; one full run before merge (orchestrator).
- [ ] PR body: format x sport rows (`pnpm matrix:single-sport --check` runs in CI), the migration's logged counts from staging, "Found, not fixed".
