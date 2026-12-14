# P1 Group 2: Creating a Competition and a Division — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An organiser never ends up with a half-made or twice-made division, is told when a date or a format cannot work, and reads true words about listing, badminton scoring and small-sided football.

**Architecture:** The create-division request takes the stages and writes division and stages in one transaction. Duplicate names are refused in code under a per-competition advisory lock (no migration). Everything else is client and copy, plus two football presets released from the engine repo.

**Tech Stack:** Next.js (`apps/web`; read `node_modules/next/dist/docs/` before Next code), Postgres via `withTenant`, zod + OpenAPI, vitest (`environment: node`), Playwright (CI only), `scripts/smoke/suites/`, `@seazn/engine`.

**Spec:** `docs/superpowers/specs/2026-12-14-p1-g2-create-flow-design.md` (binding). Evidence: `specs/2026-12-13-staging-walkthrough-p1-triage/g2-create-flow.md`, `browser-checks.md`. Line numbers below are pinned on `a964e234c3`; group 3 moves them.

## Global Constraints

- **Group 3 merges first.** Branch `fix/p1-create-flow` in a worktree from `origin/main` only after `fix/p1-fixtures-tab` is merged; re-pin every line number. No merge without the owner's go.
- Local checks: only the vitest files that cover what you changed. No full suite, no gate, no bare build, no local Playwright. Run `cd <worktree>/apps/web && npx vitest run --reporter=json --outputFile=<scratch>/r.json <files>`, read `numTotalTests/numPassedTests/numFailedTests`, and confirm `.testResults[].name` is inside the worktree. DB tests need a throwaway DB (`seazn-local-env` skill).
- TDD: watch each test fail first. Mutate each new guard once. A sweep prints its count; zero checked fails. Expected values come from the design, the rulebook or engine declarations, never from the code under test.
- Every user string goes in `dictionaries/{en,es,fr,nl}/ui.json` (table at the end), then `npm run i18n:gen-keys && npm run i18n:check`. Never show server English on a changed path.
- A request-schema change needs `npm run openapi:gen` (commit `openapi/v1.json` and `v1.public.json`) and an entry in `app/developers/changelog/page.tsx`.
- Read `apps/web/src/server/MODULARIZATION.md` before touching `server/`. No new migration.
- Client calls stay `apiV1(` with a literal or template URL (source scanners).
- Screens checked at 1280, 768 and 320; no horizontal page scroll. E2E and smoke are written in each task and run by CI, not locally.

## Where the code differs from the design or triage

1. Confirmed: `online-package/format.ts` `assertRoundsFit` returns when there is no package row. The row is written in `createDivision`'s **privileged epilogue**, after the tenant callback, so stages cannot be written in the callback. They must run after the epilogue, back under `app_user` (new `withTenant` hook, Task 1).
2. `api-v1/schemas/stages.ts:31` imports `TiebreakerKeyS` from `divisions.ts`. Putting `CreateStage` into `CreateDivision` as-is is an import cycle; move `TiebreakerKeyS` to `common.ts`.
3. "Same checks as the stages request": `assertStageBatchGates` does pooled reads and must run **before** the transaction; only the writes and the in-transaction counts are inside it.
4. `/start` funnel (`lib/funnel.ts`) and quick match still create, then add stages. Not changed here (the funnel's partial failure is designed). The design names only the create-division request.
5. `templates.ts:342` is a second division insert that does not pass the name check. Each catalog template has one division today.
6. No `loading.tsx` exists anywhere under `app/`. Per Next's `loading.md`, adding one makes `notFound()` and `redirect()` under that segment answer 200 with the result streamed. No test or smoke asserts those statuses on console division pages.
7. `patchCompetition` and the settings form re-send both dates, so the 5-year cap applies only to a **changed** value.
8. `/start` is a third form that creates a competition date; the server cap covers it (Task 4).
9. The badminton note is hidden from 4 Jan 2027 (`BWF_3X15_FROM`), so the new wording is visible for about three weeks.
10. The competition card's status chip is not told visibility; it needs a prop before it can say "Listed once you publish" only for public drafts.
11. The planner's match length and the schedule step's are one value, already saved with the schedule.
12. Confirmed as triaged: #34 (`template-gallery.tsx:613`), #35 (`z.iso.date()`, no max), #46, #48 (`fits` never shown), #334 (no name check).

## Review Focus

1. Create succeeds, the answer is lost, the organiser presses Create again: one division, a message on the name with a link to it. (Tasks 2, 3)
2. A refusal from the stage write leaves no division, no stage and no Online Chess package row. (Task 1)
3. Two creates of one name at the same moment: exactly one succeeds. (Task 2)
4. A competition that already holds two "Open" divisions can still save and rename both. (Task 2)
5. A competition already dated more than 5 years ahead can still save its name. (Task 4)

## Batches and order

| Batch | Tasks | Gate | Depends on |
|---|---|---|---|
| A | 1, 2 (server) | 1 implementer + 1 reviewer | group 3 merged |
| B | 3 (builder, settings, delete, loading) | 1 + 1 | A |
| C | 4, 5 (dates, template dialog) | 1 + 1 | group 3 merged |
| D | 6, 7 (planner, picker) | 1 + 1 | B (same builder file) |
| E | 8, 9 (wording) | 1 + 1 | group 3 merged |
| F | 10 (engine repo) | 1 + 1, then **owner go** | — |
| G | 11 (bump, app presets) | 1 + 1 | F released |
| — | 12 close-out | orchestrator | all |

Run batches A–E one after another on one branch: they share the four `ui.json` files. F and G can be a second PR so that A–E do not wait for the engine release (recommended).

**Group 3 collisions** (from its plan): `division-builder.tsx`, `format-choice.ts`, `lib/format-templates.ts` (its Task 17 adds `groups_super_ko`); `schemas/stages.ts`, `usecases/stages/*`, `openapi.ts`, both openapi JSON files, the changelog page; division `page.tsx`; `server/templates/catalog/{wc32,swiss11}.json` and their tests; `walkthrough/division-builder.spec.ts`, `format-templates.spec.ts`; all dictionaries and `lib/i18n-keys.ts`; help pages `add-a-division`, `create-a-competition`, `start-scoring`, `lifecycle`.

---

## Build step 1: one-request create and duplicate names (#315, #334, #36)

### Task 1: The create request writes division and stages together

**Files** (paths under `apps/web/src/`)
- Modify: `lib/db.ts` (`withTenant`, :297-346), `lib/errors.ts`
- Modify: `server/api-v1/schemas/common.ts`, `divisions.ts` (:27, :149), `stages.ts` (:31)
- Modify: `server/usecases/divisions/create.ts`, `server/usecases/stages/stage-graph.ts` (:~307-442), `stages/index.ts`
- Modify: `server/api-v1/openapi.ts` (:153 summary), `app/developers/changelog/page.tsx`, `openapi/*.json`
- Test: create `server/usecases/__tests__/create-division-atomic.test.ts`, `lib/__tests__/db-tenant-epilogue.test.ts`

**Interfaces**
- Produces:
  - `CreateDivision.stages?: z.array(CreateStage).min(1).max(20)`
  - `withTenant` option `tenantEpilogue?: (tx: Tx, result: T) => Promise<void>` — runs last, after `privilegedEpilogue`, with `set local role app_user` applied again
  - `prepareStageBatch(auth: AuthCtx, divComp: { competition_id: string } & PairFormatDivision, inputs: readonly StageInput[]): Promise<{ stageCap: number | null; frozen: Set<string> }>` — `assertSwissRoundsDeclared`, `assertStageBatchGates`, `frozenCompetitionIds`; `createStages` calls it too
  - `insertStageBatch(tx, divisionId, inputs, stageCap, frozen, carried?)` exported, unchanged
  - `refusalPart(err: unknown, part: "format"): unknown` — an `HttpError` gains `extra.part`; anything else is returned as is
- `createDivision`'s signature is unchanged. It resolves sport, variant and config in one short tenant read (the same function the insert transaction uses), runs `prepareStageBatch` before the transaction, and inserts the stages in `tenantEpilogue`, after `writeOnlineSize`. Both stage calls are wrapped in `refusalPart`.

- [ ] **Write failing tests** (every DB case counts divisions and stages in the competition before and after):
  - `creates a division and its stages in one call, writing what createStages would` (compare kind, seq, config with a two-call twin)
  - `a refusal inside the stage write leaves nothing` (staff override `stages.per_division.max = 0`, which is counted inside the transaction)
  - `a plan gate on the format refuses before anything is written, tagged part=format` (`formats.double_elim` override off, 402)
  - `Online Chess: rounds the sent size does not cover are refused; no division, stage or package row` (rig from `online-chess-flag-gates.test.ts`; rounds taken from `lib/online-size-options.ts`)
  - `Swiss with no rounds is SWISS_ROUNDS_REQUIRED and nothing is written`
  - `a named stage refusal keeps its name inside create` (an americano with 0 rounds is still 422 `AMERICANO_ROUNDS_INVALID`; only its `field` gains the `stages` prefix)
  - `without stages the create is unchanged`; `stages: [] is a 400`
  - `tenantEpilogue runs as app_user after privilegedEpilogue ran as the pool role` (`select current_user` in both)
- [ ] Run them: red.
- [ ] Move `TiebreakerKeyS` to `common.ts` (re-export from `divisions.ts`), add `stages`, implement, `npm run openapi:gen`, changelog entry dated the day of merge.
- [ ] Green. Run also `privileged-epilogue-boundary.test.ts` (no new file joins its list) and the existing `createStages` / `createFromTemplate` suites under `usecases/__tests__` that name `stage-graph`.
- [ ] Mutate: insert the stages inside the tenant callback → the Online Chess case reds. Drop the role reset in `tenantEpilogue` → the role case reds.
- [ ] Commit `feat(divisions): create a division and its format in one transaction`.

**Smoke** (`scripts/smoke/suites/divisionLifecycle.ts`): POST with `stages` answers 201 and `GET …/stages` lists them; POST with a Swiss without rounds is refused and the division list is unchanged.

### Task 2: A second division with the same name is refused

**Files**
- Create: `server/usecases/divisions/name.ts`
- Modify: `divisions/create.ts`, `divisions/patch.ts` (rename, :785-855), `divisions/lifecycle.ts` (`restoreDivision`, :~242), `divisions/index.ts`, `openapi.ts` (:153, :155, :161 add 409 / the suffix)
- Test: create `server/usecases/__tests__/division-names.test.ts`

**Interfaces** (produced)
- `lockDivisionNames(tx: Tx, competitionId: string): Promise<void>` — exclusive `pg_advisory_xact_lock(hashtext("division-names:" + competitionId))`
- `assertDivisionNameFree(tx, competitionId: string, name: string, exceptId?: string): Promise<void>` — live (`archived_at is null`) divisions only, compared trimmed and case-folded; throws `HttpError(409, …, "DIVISION_NAME_TAKEN", { divisionId, slug, name })`
- `freeRestoredName(tx, competitionId: string, name: string, divisionId: string): Promise<string>` — the name, else `"name (2)"`, `"name (3)"`…, never over 200 characters; the slug is kept

Rules: in create, check **after** the division-cap check, so a full competition still answers 402. In rename, take the lock and check only when the trimmed, case-folded name changes; take it after the existing `division:<id>` lock. Restoring a live division still returns early.

- [ ] **Write failing tests:**
  - `create refuses "  open " beside a live "Open", naming the first` (409, `extra.divisionId/slug/name`)
  - `the same name in another competition is allowed`; `an archived or deleted "Open" does not block`
  - `rename to a taken name is refused; recasing your own name is allowed`
  - `two existing duplicates (seeded by SQL) can still save other fields and recase` 
  - `restore of a taken name adds (2); restoring again changes nothing; (3) when (2) is taken; a 200-character name stays within 200`
  - `a create waiting on the name lock sees the name committed ahead of it`: a second transaction holds the lock, start `createDivision`, poll `pg_locks` until it waits, insert "Open" in the holder and commit; assert 409 and one row. (`Promise.all` alone proves nothing.)
  - in `server/templates/__tests__/catalog.test.ts`: `each template's division names are distinct in every locale` (prints templates × locales)
- [ ] Red, implement, green. Mutate: remove `lockDivisionNames` → the waiting case reds.
- [ ] **Fixture ripple.** Some suites create two divisions of one name in one competition. Run these and rename the fixtures, never the guard: under `usecases/__tests__/` `division-delete, entrant-plan-cap, schedule, complete-twice, rank-override-pool, exports, chess-individual-only, table-entry-stage, double-elim-truth, w2e-config-write, third-place-setting, swiss-no-legal-pairing, division-locks, online-chess-flag-gates, pool-nesting-tripwire, stage-revalidate-settles, roundrobin-late-entry, plan-catalogue-v577, division-rules-seam, points-adjustments, schedule-slot-writes-cache-keys, rank-override-revalidate, integration, group-group-ko-seeding, plan-cap-notice, swiss-late-entry`; also `slideshow-tiebreak-columns, public-leaders, load-sponsor-plan, hub-division-title-db, fetch-division-rows`. Check by eye: e2e `w5-round-robin-app-a/b`, `walkthrough/competitions-home`, smoke `passGrants`, `scripts/seed-demo.ts`. Most are separate competitions; this list is a text scan, so CI is the last check.
- [ ] Commit `feat(divisions): refuse a second division of the same name`.

**Smoke** (`divisionLifecycle.ts`, `divisionSettings.ts`): duplicate create is 409 `DIVISION_NAME_TAKEN`; rename onto another is 409; archive, recreate, restore reads "… (2)".

### Task 3: The builder sends one request and says what is happening

**Files**
- Modify: `components/v2/division-builder.tsx` (`submit` :776-879, name input :1058, button :1686, created/retry/saved state :521-528 and :1635) — **G3 collision**
- Modify: `lib/division-builder/model.ts` (`stepForCreateError`, :~249)
- Modify: `components/v2/division-settings.tsx` (`saveName`, name input :~390), `components/v2/division-danger-zone.tsx`, division `page.tsx` (:1606, one prop) — **G3 collision**
- Create: `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/loading.tsx`

**Interfaces**
- Consumes: Task 1's `stages` and `extra.part`; Task 2's `DIVISION_NAME_TAKEN` and its extra.
- Produces: `stepForCreateError(err: { code?: string; extra?: Record<string, unknown> }): BuilderStep` — `DIVISION_NAME_TAKEN` → `who`; `extra.part === "format"` or an issue path starting `stages` → `format`; else today's mapping. `DivisionDangerZone` gains `createdAt: string`.

Behaviour:
- One `POST …/divisions` with `stages: buildStages().map((s, i) => ({ ...s, seq: i + 1 }))`, then the schedule-settings PUT as today.
- Delete the two-step machinery: `created`, the retry `PUT /stages`, `SavedNote`, `SAVED_WITH_DIVISION`, and the keys `divBuilder.create.stages`, `divBuilder.saved.note`, `divBuilder.review.saved`, `divBuilder.review.savedLater`, `divBuilder.created.noStages`, `wizard.creating`.
- Name taken: under the name input, `division-builder-name-taken` with a link `division-builder-name-taken-link` to `routes.division(orgSlug, compSlug, extra.slug, "fixtures")`. Settings rename shows the same as `division-settings-name-taken` under its input. Typing clears it.
- Button: `divBuilder.create.working` while the POST runs, `divBuilder.create.opening` afterwards. A `beforeunload` guard (pattern: `registration-hub-tabs-host.tsx:274`) is on while requests run and off before `router.push`.
- Delete dialog: `danger.createdAt`, date and time with seconds (two copies can be seconds apart).
- `loading.tsx`: a small skeleton with `role="status"`. It also covers the child routes `f/[no]` and `schedule`.

- [ ] **Time it first** on a `seazn-env` prod server: click Create to Fixtures content. Put before and after numbers in the PR body.
- [ ] **Write failing tests** (in `components/v2/__tests__/division-builder-steps.test.tsx` and `lib/division-builder/__tests__/model.test.ts`):
  - `Create sends one request carrying the stages, then the schedule seed` (calls are exactly POST divisions, PUT schedule-settings)
  - `a taken name lands on Who plays with a link to that division`
  - `a 402 tagged part=format shows the paywall on Format; untagged stays on Review`
  - `leaving is guarded only while Create runs` (window listener added, then removed)
  - `rename onto a taken name says so under the name field`; `the delete dialog says when this division was created`
- [ ] Red, implement, green. Mutate: keep the `beforeunload` listener after success → its test reds.
- [ ] Commit `feat(builder): one-step create with clear progress and name errors`.

**Turns red** (rewrite to the new behaviour): `division-builder-steps.test.tsx` (:393, :410, :439-469, :513-531), `-locks-carry-courts` (:161), `-opening-format` (:177), `model.test.ts` (:150-165), `e2e/walkthrough/division-builder.spec.ts` (:573-629, the `/stages` interception).

**E2E** (`walkthrough/division-builder.spec.ts`): Create posts once and never to `/stages`, and the Fixtures tab shows the format; a second division of that name is refused on the name with a working link; renaming onto it in Settings is refused. `division-delete.spec.ts`: the dialog shows "Created".

**Smoke** (`divisionLifecycle.ts`): the page of a freshly created division still answers 200 and holds its Fixtures content now that it streams behind `loading.tsx`. The request steps are in Tasks 1 and 2.

## Build step 2: dates and template sport (#34, #35, #33)

### Task 4: No competition date more than 5 years ahead

**Files**
- Create: `lib/competition-date-limit.ts`
- Modify: `server/usecases/competitions.ts` (`createCompetition` :313, `patchCompetition` :573), `server/usecases/templates.ts` (`instantiateTemplate`, before `assertActiveQuota`), `lib/funnel.ts` (pre-flight beside :372, before the organisation is made)
- Modify: `lib/new-competition-form.ts`, `components/v2/competition-wizard.tsx` (:187-195, :295-320), `template-gallery.tsx` (:458-465, :608-623), `competition-settings.tsx` (:296-312, :508-527), `start-wizard.tsx` (:638, `max` only)
- Test: `lib/__tests__/competition-date-limit.test.ts`, `server/usecases/__tests__/competition-date-limit-db.test.ts`

**Interfaces** (produced)
- `maxCompetitionDate(now: Date): string` — the UTC day plus 5 years; 29 February becomes 28
- `DATE_TOO_FAR = "DATE_TOO_FAR"`; server answer `HttpError(422, …, DATE_TOO_FAR, { field: "starts_on" | "ends_on", max })`
- `createBlocker({ name, startsOn, endsOn, maxDate })` gains the reason `"tooFar"`

All three forms set `max` on both date inputs (do not give `DateTimeField` a default), check before sending, and translate the code with `comp.validation.dateTooFar`. Settings checks only values the organiser changed. Division schedule dates are bounded by the competition window and are left alone.

- [ ] **Write failing tests:**
  - `five years to the day is allowed, one day more is not`; `from 29 February the limit is 28 February`
  - DB: `create, patch and from-template refuse a date past the limit`; `a competition already past it can still be renamed`; `the funnel refuses before it creates an organisation`
  - wizard: `a typed year 20260 disables Create and says why` (the #35 string-compare case)
- [ ] Red, implement, green. Mutate: compare on every patch → the rename case reds.
- [ ] Before committing: `grep -a` test files that both fake the clock and create competitions; none should now fall past the limit.
- [ ] Commit `feat(competitions): refuse dates more than five years ahead`.

**E2E** (`walkthrough/new-competition-form.spec.ts`, `format-templates.spec.ts`): a date past `max` leaves Create off with the message. **Smoke** (`templateInstantiation.ts`): from-template with `ends_on` a day past the limit is 422 `DATE_TOO_FAR`.

### Task 5: The template dialog follows the start date, and templates name their sport

**Files:** Modify `components/v2/template-gallery.tsx` (`TemplateCard` :350-399, `TemplateDetailSheet` :401-704). Test: `components/v2/__tests__/template-gallery-sport-and-dates.test.tsx`. **G3** renames catalog templates; rebase first.

**Interfaces:** `templateSportLine(template: CompetitionTemplate, msg: Msg): string` — the distinct `sportLabel`s of its divisions; a division with no sport of its own reads `templates.gallery.anySport`. Shown as `template-card-sport` and `template-detail-sport`. "Starts on" uses `endsOnAfterStartChange`, as the blank form does.

- [ ] **Write failing tests:** `every catalog template names its sport on card and sheet, in four locales` (expected from the catalog JSON `sport_key` and the sport dictionary; print the count); `choosing Starts on fills Ends on`; `moving Starts on past Ends on moves Ends on`; `a later Ends on the user chose is kept`.
- [ ] Red, implement, green. Commit `fix(templates): name the sport; end date follows start`.

**E2E** (`format-templates.spec.ts`): the card shows the sport; picking a start fills the end. **Smoke** (`templateInstantiation.ts`): the HTML of `/o/{org}/c/new` contains `data-testid="template-card-sport"`.

## Build step 3: planner and format picker (#46, #48, #172)

### Task 6: A match-length box, and "over your N hours"

**Files** (**G3 collision**): `components/v2/division-builder.tsx` (`PLAN_BOUNDS` :157, plan fieldset :1255-1313, Review totals :1549-1606), `components/v2/format-picker.tsx` (props :128-172, estimate :255-261), `lib/division-builder/model.ts`. Test: `components/v2/__tests__/division-builder-over-hours.test.tsx`, `model.test.ts`.

**Interfaces**
- `overPlanHours(minutes: number | null, hours: number): boolean` — true only when `minutes > hours * 60`
- `formatPickerFields` gains `hoursLimit?: number`. The builder passes `plan.hours`; the Fixtures Format dialog (`rules/division-format.tsx`) passes nothing.

Behaviour: the box `division-builder-plan-minutes` (label `boardset.matchLength`, bounds 1-1440) reads and writes the same value as the Division rules box, so it opens at the sport's (or time control's) default. It holds its own typed text until blur, so clearing it does not jump to 30. The warning is its **own element** (`division-builder-over-hours-<key>` on a card, `division-builder-review-over-hours` on Review), so existing estimate parsing is unchanged. Grid becomes 2 columns, 4 from `md`.

- [ ] **Write failing tests:** `exactly the hours is not over, one minute more is`; `football, 16 entrants, 2 pitches, 4 hours: knockout says over your 4 hours` (15 matches × 90 ÷ 2 = 675 min); `the Format dialog shows no warning`; `typing 20 in the planner box changes the card estimate and the schedule box`; `an emptied box stays empty until blur`; `one hour is singular`.
- [ ] Red, implement, green. Mutate: always pass `hoursLimit` from the dialog → its test reds.
- [ ] Commit `feat(builder): match length in the planner and an over-hours warning`.

**E2E** (`walkthrough/division-builder.spec.ts`): football at the defaults shows the warning; a shorter match length clears it; Review agrees. **Smoke** (`divisionLifecycle.ts`; all builder steps are server-rendered): a football club's `/d/new` HTML holds `division-builder-plan-minutes` and `division-builder-over-hours-knockout`.

### Task 7: League is in the first five for a team sport

**Files** (**G3 collision**): `lib/division-builder/model.ts`, `format-choice.ts` (:364-420), `division-builder.tsx` (:635-649), `rules/division-format.tsx` (:~185). Test: `lib/division-builder/__tests__/model.test.ts`, create `league-in-view.test.ts`.

**Interfaces**
- `pinInView(order: readonly string[], key: string, keep: ReadonlySet<string>): string[]` — if `key` is in `order` but past `SUGGESTED_COUNT`, move it to the last of those slots not in `keep`; else unchanged
- `formatPickerView` input gains `teamSport?: boolean` = the sport's `entrants.defaultKind === "team"` or the chosen kind is `team`. When true, pin `league` after `keepSizeGatedInView`, and add it to `collapsedPicks`' keep set so a pick from "Show more" cannot push it out.

Both the builder and the Format dialog pass it (the design's dialog exclusion is about hours only).

- [ ] **Write failing tests:** `empty order, absent league, league already in view: unchanged`; `a size-gated slot is not taken`; `every team sport in the registry has League in the first five` (builtin modules with `defaultKind "team"`, entrants 2-64, three match lengths; print the count, zero fails); `picking a folded format keeps League in view`; `an individual sport's order is unchanged`.
- [ ] Red, implement, green. Run `format-size-gates.test.ts` and the `division-builder-*format*` tests (group 3's new format changes the order).
- [ ] Commit `fix(builder): keep League in view for team sports`.

**E2E** (`walkthrough/division-builder.spec.ts`): football shows the League card before "Show more". **Smoke** (same page fetch as Task 6): the card holding `division-builder-estimate-league` has a class starting `flex`, not `hidden`.

## Build step 4: wording (#37, #45)

### Task 8: A public draft says "Listed once you publish"

**Files:** `components/ui/status-chip.tsx`, `app/o/[orgSlug]/page.tsx` (:168), `components/v2/competition-settings.tsx` (`statusOptionLabel` :110), the four `ui.json`.

**Interfaces:** `StatusChip` gains `competitionVisibility?: string`; `statusOptionLabel(msg, status, visibility)`. A draft for which `publishWouldList({ visibility, status })` reads `compset.status.draftListedOnPublish`; other drafts stay `compset.status.draftNotListed`. `compset.draftUnlisted` and `launch.confirm.draft` change text only (both already show only for public drafts). The New competition checklist already says "once you publish".

- [ ] **Write failing tests** in `status-chip.test.tsx`: `public draft / link-only draft / private draft / published` × four locales; update `competition-settings-draft-hint`, `launch-actions-confirm`, `org-home-today-deck`.
- [ ] Red, implement, green. Commit `fix(copy): public drafts read "listed once you publish"`.

**Turns red in CI:** `e2e/ui-system.spec.ts:26`, `walkthrough/competitions-home.spec.ts:181`, `walkthrough/draft-unlisted-org-home.spec.ts:118-125`, `journey-community.spec.ts:95` (literal sentence). Update each. **Smoke** (`publicQuotaDegrade.ts` or `uiSystem.ts`): the org home of a fresh public draft contains the new words.

### Task 9: The badminton note says how to pick 3×21

**Files:** the four `ui.json` (`variant.badminton.hint3x15`). No code change: the builder and division settings already show it under Variant.

- [ ] Add to `components/v2/__tests__/w2e-variants.test.ts`: `the note names the 3×21 option by its own label` (each locale's text contains `3×21` and `3×15`, `{date}`, and that locale's `divset.variant` word, case-insensitively). Red, edit, green. Commit `fix(copy): say which badminton scoring applies and how to change it`.

**E2E:** `division-variant-w2e.spec.ts` reads the dictionary; no edit, it must stay green. **Smoke:** none; the note is behind a panel that opens on click, so no server HTML holds it.

## Build step 5: 5-a-side and 6-a-side (#47)

### Task 10: Engine release (repo `seazn-club/seazn.club.engine`)

Follow the `engine-release` skill. Worktree of `~/github/seazn.club.engine` from `origin/main`, branch `feat/football-5-6-a-side`.

**Files:** `src/sports/football/football.ts` (`variants`, :~2784-2807), `football.test.ts`, `football.domain.test.ts`, `src/sport/positions-resolve.test.ts`, `DOMAIN.md`, `.changeset/football-5-6-a-side.md` (`minor`).

**Interfaces** (produced): variants appended after `mini-soccer`, so `11-a-side` stays first: `"6-a-side"` and `"5-a-side"`, each `{ halfMinutes: 20, halves: 2, rollingSubs: true, teamSize: 6 | 5 }`. Both keep the default 5 shoot-out kicks (not youth formats). `small-sided` is unchanged.

- [ ] **Failing tests:** `5-a-side and 6-a-side field 5 and 6` (lineup catalog size); `both allow rolling substitutions`; `conformanceSuite` for each. Red, implement, `npx vitest run src/sports/football src/sport`, green. Add the rows the variant sweeps ask for (`bye-deltas.json`, `stage-defaults.test.ts`).
- [ ] `pnpm fold-epoch:check`. A demanded `FOLD_EPOCH`/`FOLD_MINOR` move means stop and report.
- [ ] Open the PR. **Owner go to merge it.**
- [ ] Cut `release/12.1.0` with `pnpm changeset version` (two empty changesets already pending are consumed with it), open the release PR.
- [ ] **OWNER GO POINT: do not merge the release PR without it. That merge publishes.**
- [ ] Prove the publish (release run, packages version, tag).

### Task 11: Bump the app and name the presets

**Files:** engine dependency to `^12.1.0` + lockfile; `lib/variant-label-keys.ts` (:30-35), `lib/match-length.ts`, four `ui.json`, `content/help/sports/football.md`.

**Interfaces:** `"5-a-side": "variant.football.fiveASide"`, `"6-a-side": "variant.football.sixASide"`; `VARIANT_OVERRIDE["football:5-a-side"] = VARIANT_OVERRIDE["football:6-a-side"] = 40` (as `small-sided`, 2×20). `variant.football.smallSided` says 7-a-side; `rules.field.rollingSubs.help` no longer lists variants one by one.

- [ ] Bump only. Run `server/public-site/__tests__/variant-label.test.ts`: red on the two unnamed variants (this is the red).
- [ ] Add to `lib/__tests__` `the football small formats open at 2×20 minutes` (40, expected from the engine preset's `halfMinutes * halves`). Add labels, lengths, strings, help rows. Green.
- [ ] Run `variant-label`, `describe-rules-families`, `stage-format-lines`, `templates/__tests__/catalog`, `scripts/__tests__/sync-sports`. `sync:sports` runs in `stg.yml` and `prod.yml`; no manual step.
- [ ] PR body line: `Matrix rows: none — engine bump to 12.1.0, rows ride the engine release`. Full `e2e.yml` run on the bump branch before merge (skill rule; orchestrator).
- [ ] Commit `feat(football): 5-a-side and 6-a-side presets`.

**E2E** (`walkthrough/division-builder.spec.ts`): create a 5-a-side division; settings reads "5-a-side" and the schedule length is 40. **Smoke** (`divisionLifecycle.ts`): create with `variant_key: "5-a-side"` is 201.

## Task 12: Close-out

- [ ] Load `docs-follow-product`. Help (English only; **G3 also edits the first three**):
  - `getting-started/add-a-division.md`: match-length box, over-hours warning, League for team sports, name must be unique, new button words (:25-27)
  - `getting-started/create-a-competition.md`: 5-year limit (:22), draft words (:34)
  - `getting-started/start-scoring.md:14`: start-dialog sentence
  - `getting-started/share-your-dashboard.md`, `sharing/visibility.md:24-26`: draft words
  - `divisions/archive.md`: restore adds "(2)"; delete shows when it was created
  - `sports/football.md:14-22`: preset table (ships with Task 11)
- [ ] Blog: no post names these today; confirm with a grep, run the blog goldens. Marketing: `sport.football.*` lists four presets, still true; adding the two is the owner's call. Re-take any help screenshot of the Format step.
- [ ] Screens at 1280, 768, 320: builder (planner, warning, name error), Review, template card and dialog, competition card chip, settings rename, delete dialog, loading state.
- [ ] Orchestrator: `gh workflow run e2e.yml --ref fix/p1-create-flow -f specs="walkthrough/division-builder.spec.ts format-templates.spec.ts division-delete.spec.ts walkthrough/new-competition-form.spec.ts walkthrough/draft-unlisted-org-home.spec.ts walkthrough/competitions-home.spec.ts ui-system.spec.ts journey-community.spec.ts division-variant-w2e.spec.ts"` (check the path form `e2e.yml` expects), then one full run before merge. Smoke runs on the PR.
- [ ] PR body with timing numbers and "Found, not fixed": funnel and quick match still create in two steps; template create does not pass the name check; marketing preset list.

## Strings

| Key | en | es | fr | nl |
|---|---|---|---|---|
| `division.name.taken` | This competition already has a division called “{name}”. | Esta competición ya tiene una división llamada «{name}». | Cette compétition a déjà une division nommée « {name} ». | Deze competitie heeft al een divisie met de naam ‘{name}’. |
| `division.name.openExisting` | Open it | Abrirla | L’ouvrir | Openen |
| `divBuilder.create.working` | Creating division and format… | Creando la división y el formato… | Création de la division et du format… | Divisie en opzet aanmaken… |
| `divBuilder.create.opening` | Opening division… | Abriendo la división… | Ouverture de la division… | Divisie openen… |
| `danger.createdAt` | Created {when}. | Creada el {when}. | Créée le {when}. | Aangemaakt op {when}. |
| `comp.validation.dateTooFar` | Pick a date no later than {date}. | Elige una fecha no posterior al {date}. | Choisissez une date au plus tard le {date}. | Kies een datum uiterlijk op {date}. |
| `templates.gallery.anySport` | Any sport | Cualquier deporte | Tous les sports | Elke sport |
| `divBuilder.card.overHours.one` | over your {count} hour | supera tu {count} hora | dépasse votre {count} heure | meer dan je {count} uur |
| `divBuilder.card.overHours.other` | over your {count} hours | supera tus {count} horas | dépasse vos {count} heures | meer dan je {count} uur |
| `compset.status.draftListedOnPublish` | Draft · listed once you publish | Borrador · se lista al publicar | Brouillon · répertorié à la publication | Concept · vermeld zodra je publiceert |
| `compset.draftUnlisted` (changed) | Anyone with the link can see it. Listed once you publish. | Cualquiera con el enlace puede verla. Se listará cuando la publiques. | Toute personne disposant du lien peut la voir. Elle sera répertoriée à la publication. | Iedereen met de link kan het zien. Het wordt vermeld zodra je publiceert. |
| `launch.confirm.draft` (changed) | Still a draft. Listed once you publish. | Sigue en borrador. Se listará cuando la publiques. | Encore en brouillon. Répertoriée à la publication. | Nog een concept. Wordt vermeld zodra je publiceert. |
| `variant.badminton.hint3x15` (changed) | BWF scoring is 3×21 today. From {date} BWF plays 3×15, already the default here. For 3×21, choose BWF 3×21 under Variant. | Hoy la BWF juega a 3×21. Desde el {date} pasa a 3×15, ya predeterminado aquí. Para 3×21, elige BWF 3×21 en Variante. | La BWF joue en 3×21 aujourd’hui. À partir du {date}, elle passe au 3×15, déjà proposé ici. Pour le 3×21, choisissez BWF 3×21 sous Variante. | De BWF speelt nu 3×21. Vanaf {date} wordt het 3×15, hier al de standaard. Kies BWF 3×21 bij Variant voor 3×21. |
| `variant.football.fiveASide` | 5-a-side | Fútbol 5 | Football à 5 | 5 tegen 5 |
| `variant.football.sixASide` | 6-a-side | Fútbol 6 | Football à 6 | 6 tegen 6 |
| `variant.football.smallSided` (changed) | Small-sided (7-a-side) | Fútbol reducido (fútbol 7) | Football réduit (à 7) | Kleinveld (7 tegen 7) |
| `rules.field.rollingSubs.help` (last sentence) | On in every variant except 11-a-side. | Activado en todas las variantes salvo Fútbol 11. | Activé pour toutes les variantes sauf le football à 11. | Aan bij alle varianten behalve 11-tegen-11. |

Before Task 9, check each locale's `divset.variant` word and use it in the badminton note.

## Open questions for the owner

1. The badminton note disappears on 4 Jan 2027. Ship the new wording anyway, or keep a shorter "how to pick 3×21" line after that date?
2. Engine release 12.1.0: go to merge the feature PR and then the release PR (Task 10)?
3. Ship football (Tasks 10-11) as its own PR so steps 1-4 do not wait? (Recommended.)
