# W7b Ladder — PR 1 (rules + public page) Implementation Plan

> Written 2026-12-24 against seazn.club `origin/main` **1feb0f79b4**, engine **12.1.0** (no engine change). Every `path:line` is pinned that day; code wins over plan, and a difference goes to "Premises found false" at the foot.

**Goal:** design §6.4 — leapfrog with a replayed, derived order that is safe under corrections; organiser placement, leaver close-up, returning player, Away; range, open-challenge caps, rematch cooldown, settings locked at the first challenge (deadlines stored only — timers are PR 2); the live public ladder (ST-G19) and standings recompute (ST-G30); the `formats.advanced` denied state for ladder; placement proof `EXCLUDED_COUNT` 1 → 0; reference model 5.

**Spec:** `docs/superpowers/specs/2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md` §5.9, §6.4, §6.6, §6.7. **Rulebook (every expected value):** `docs/superpowers/specs/2026-09-27-format-matrix-prompts/rulebook-W7-americano-mexicano-ladder.md` §10, rows RB7-D1…D31. Rulings 315–321 in `_INDEX.md` beside it (`grep -a` only).

**Out of scope (PR 2):** player screens, accept/report/confirm/dispute by a player, the 48h / 3-day / 14-day timers, notifications, per-sport final-score entry. Never touch: the engine repo, americano/mexicano code, `lib/match-day/view.ts`.

## Global constraints

- Paths are relative to `apps/web/src/` unless they start with `apps/`, `packages/`, `db/`, `docs/`, `scripts/`, `tools/`. `U/` = `server/usecases/`, `S/` = `server/usecases/stages/`.
- Worktree `$WT` = `~/github/seazn.club-worktrees/w7b-ladder` (`feat/w7b-ladder-rules`). `cd $WT/... &&` in every call; `grep -a` always; no `git stash`, no `git add -A`; never on `main`.
- Server work: read `apps/web/src/server/MODULARIZATION.md` first; `S/` is split — grep its `index.ts`, read only the module you need; a new exported `S/` name gets its line in `S/index.ts`.
- Environment: the orchestrator owns `seazn-env` (label `w7b`). Agents never start, rebuild or stop it, and never run a bare `pnpm run build` / `next build`.
- Verify (scoped only, never the full suite): `cd $WT/apps/web && npx vitest run --reporter=json --outputFile=<scratch>/<name>.json <whole file paths>; echo EXIT=$?` and read `numPassedTests/numTotalTests`, `numPendingTests`, `numFailedTestSuites`, and that every `.testResults[].name` is under `$WT`. Same from `packages/reference` for the reference model. tsc through a temporary `tsconfig.changed.json` listing touched files. Never via `rtk` summaries or `--root`.
- Tests (owner 12-14, "happy path for now"): one focused test per rule row touched, titled with the rule id (`RB7-D1 …`); DB tests use `it.skipIf(!HAS_DB)`. Expected values come from the rulebook row or the test's own arithmetic, never from the code under test. Any sweep asserts how many items it checked (zero is a failure). No mutation sweeps, no edge matrices.
- Strings: all four `dictionaries/{en,es,fr,nl}/ui.json`, then `pnpm i18n:gen-keys && pnpm i18n:check`. OpenAPI: `server/api-v1/openapi.ts` → `npm run openapi:gen`, commit both JSONs.
- One migration: **V607** `db/migration/deltas/V607__w7b_ladder_events.sql` (re-check every origin branch right before committing it; taken → next free number).
- UI: mobile-first, screens at 320 / 768 / 1280, no horizontal scroll; `frontend-design:frontend-design` skill in every UI dispatch.
- Commits: conventional; body ends with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.

## The rules, stated once

- **Order is derived (D3).** `order = replay(startingOrder, events)`, events applied in confirmation order. `stages.config.ladder_order` stays, as a **cache** rewritten after every replay; nothing but the replay writes it.
- **Events:** `result` (challenger, defender, outcome `challenger | defender | draw`; a walkover is a `result` with a winner), `place` (entrant, 1-based rung), `join` (entrant → bottom), `leave` (entrant removed, everyone below moves up one).
- **Leapfrog (D1):** challenger wins and is **currently below** the defender → challenger takes the defender's rung; the defender and everyone between drop one. Defender win (D2) and draw (D31) move nobody. Challenger already above the defender at confirmation (D5) moves nobody. A result naming an entrant not on the ladder moves nobody (their played results stand, D24).
- **Correction (D4):** one `result` row per fixture, keyed by `fixture_id`; a correction UPDATES that row and keeps its `seq`. A void (undo) keeps the row and its `seq` and marks the payload `voided: true`; the loader skips voided rows, so a re-score after an undo lands at the original position, not at the end. Then replay. Correcting twice with the same value is idempotent.
- **Writers (review 12-24):** every event writer locks the stage row (`select … for update`) before reading the log, replays in JS, then writes the cache — today's swap is one SQL statement and a read-replay-write without the lock would lose a concurrent join. The `start` row is never passed to `replayLadder` as an event; the loader reads its `order` as the starting order. A missing `start` row is an error, never an empty cached order (`engine-db/competition/complete.ts:187-195` throws on one). The challenger is the fixture's HOME entrant (`S/ad-hoc.ts:199-202`), not the winner. The hook must also run for a void and for a win corrected to a draw (today's guard at `U/scoring.ts:1343` needs a winner and a loser).
- **Writer domain:** the writer never emits a second `join` for a live entrant, a `leave`/`place` for an absent one, a rung outside 1..n, a non-integer rung, or a self-challenge — the reference model refuses these and the comparison test would throw.
- **Invariant (D30):** after any event sequence the order is a permutation of the live entrants.
- **Starting order (D6):** seed (nulls last), then `created_at`. For a ladder that exists before V607, starting order = its current `ladder_order` (stg/prod ladders are owner tests; the migration says so loudly).
- **Challenge rules (D14–D21):** range (default 3, live rungs only), at most 1 open sent + 1 open received per entrant (refused with the reason), 7-day rematch cooldown from confirmation, reply 3 days and play 14 days **stored** on the challenge. All are stage settings, editable until the first challenge exists, then locked.
- **Away (D19, D26):** organiser-set; cannot challenge or be challenged; setting it cancels the entrant's open challenges with no result. **Leaver (D24):** removed, open challenges cancelled, played results stand. **Returning (D25):** `join` again at the bottom. **Place (D23):** only before the entrant's first match.

## Tasks

- [ ] **T1 Truth run** (orchestrator + scout-driven browser): on the `w7b` server, create a ladder, issue, score, correct a result, withdraw a player, turn `auto_progress` on. Record what the screens show. Settles the `U/scoring.ts:1520` concern (ladder auto-completing when no challenge is open).
- [ ] **T2 Pure replay** `lib/ladder/replay.ts` + `lib/__tests__/ladder-replay.test.ts`. No DB, no imports from `server/`. Exports `replayLadder(startingOrder, events)` and the event types. Tests: D1 (gap 1, gap 3), D2, D31, D5, D23 place, D22 join, D24 leave, D25 return, D4 corrected event re-derives later rungs.
- [ ] **T3 Schema V607**: `ladder_events` (stage_id, seq, kind, payload, fixture_id null, confirmed_at) and `ladder_challenges` (stage_id, fixture_id, challenger, defender, challenger_rung_at_issue, issued_at, reply_due_at, accepted_at, play_due_at, status `open | accepted | played | cancelled | walkover`, closed_at), RLS like sibling stage tables (`rls-coverage.test.ts`), plus `stages.config` keys for the limits and an `away` list. Backfill: one starting-order row per existing ladder stage.
- [ ] **T4 Result hook** `U/scoring.ts:1344`: replace the in-place swap with append/edit/remove event + replay + cache write. Covers decide, correction, void, walkover. Same commit: ladder joins `TABLE_KINDS` recompute (`U/scoring.ts:129,1375`, `server/engine-db/competition/standings.ts:175`, `kinds.ts:8`) — ST-G30 — and, if T1 confirms it, ladder is exempt from auto-complete (`U/scoring.ts:1520`).
- **T5/T6 also own** (moved from T3 by its review): the `stages.config` limit keys (T5) and the `away` list (T6) in the strict zod schema `server/api-v1/schemas/stages.ts:317`, which refuses unknown keys today. T6: `deleteEntrant` (`U/entrants.ts:712,732`) appends a `leave` in the same transaction. Cooldown (D18) counts only `status in ('played','walkover')` from `closed_at`; cancelled challenges never count.
- [ ] **T5 Challenge rules** `S/ad-hoc.ts:42` `issueChallenge`: range, caps, cooldown, Away refusal, deadlines stored, `ladder_challenges` row; settings lock (`PUT` stage config refuses the limit keys once a challenge exists). Refusals carry a reason code and a translated message.
- [ ] **T6 Organiser actions**: place, remove leaver, return, Away on/off — usecases + routes under `app/api/v1/stages/[id]/ladder/*`, wired into `U/ladder-late-entry.ts:39` (join event) and the withdraw path (leave event; today the withdrawn keep their rung, `ad-hoc.ts:112-136`). Console `components/v2/ladder-panel.tsx:24`: settings card with the lock, per-rung actions, open-challenge list with due dates.
- [ ] **T7 Public ladder (ST-G19)** `app/(public)/live/[orgSlug]/[competitionSlug]/[divisionSlug]/page.tsx:301,342`: a running ladder shows its rungs, each entrant's open challenge, Away mark and last result.
- [ ] **T8 Denied state**: `U/__tests__/ladder-denied-state.test.ts`, shape of `americano-denied-state.test.ts:172` (402 at create and at template apply; existing ladder keeps scoring; challenge still not gated, owner 12-08).
- [ ] **T9 Placement proof** `U/__tests__/template-placement-sweep.test.ts:106,111,1026`: `EXCLUDED_COUNT` 1 → 0, ladder leaves the excluded list; prove zero rows at Generate and that a challenge row places like any match (D29).
- [ ] **T10 Reference model 5** `packages/reference/src/families/ladder-order.ts` + test, exported from `src/index.ts` beside models 1–4. Written from the rulebook alone by an agent that did not write T2. Includes the D30 sweep (counts what it checked). T4's DB test compares the app's replay against it on one scripted log.
- [ ] **T11 Docs + walkthrough**: `apps/web/content/help` ladder page, blog/marketing check (`docs-follow-product` skill), `e2e/w7b-ladder.spec.ts` (organiser: issue → score → leapfrog visible on the public page) and the phone case under `e2e/mobile/`, smoke suite `scripts/smoke/suites/w7bLadder.ts`.
- [ ] **T12 Close**: whole-branch `reviewer`, fixes, scoped gate, PR, one full CI e2e dispatch, PR body (`mattpocock-skills:pr`).

**Order:** T2 ∥ T10 (disjoint files) → T3 → T4 → T5 → T6 → T7 → T8 ∥ T9 → T11 → T12. T1 runs as soon as the server is up and must finish before T4. Each task: implementer → reviewer → fixes → commit.

## Premises found false

T1 truth run, 2026-12-24, driven on the `w7b` server (origin/main bundle); full notes `.superpowers/sdd/2026-12-24-w7b/t1-truth-run.md`, pictures `~/seazn-artifacts/w7b-ladder/t1/`. `e2e/w7b-ladder.spec.ts` pins TODAY's behaviour and goes red as each task lands — the task that reds a case rewrites that case to the rulebook.

- **Generate stores no order.** The first challenge writes `ladder_order`. So the `start` event is created lazily by the first event writer (and by any reader that finds none), from D6 over the live entrants. V607's backfill covers only ladders that already had an order.
- **B:** 5 beats 2 gives 1,5,3,4,2,6 (swap). Rulebook: 1,5,2,3,4,6.
- **C:** taking a result back does not restore the order; a correction with a later result in between leaves a wrong ladder (1,3,2,4,5,6, replay gives 1,2,3,4,5,6).
- **D:** nothing is refused today — any number of open challenges, the same pair twice while open, an instant rematch.
- **E:** a leaver keeps their rung; a leaver who was being challenged is FORFEITED and swapped. Rulebook D26: the challenge is cancelled, no walkover.
- **F:** the public page shows the ladder order nowhere; challenges are listed as "Round 1", "Round 2".
- **G (concern CONFIRMED):** with `auto_progress` on and nothing open, the stage goes `complete` and the division `completed`, yet still accepts challenges and results. T4 exempts ladder from auto-complete.
- **H:** a result writes no standings; but `GET /api/v1/stages/{id}/standings` stores a league-style points table for the ladder (players missing), which the public Standings tab then shows. T4/T7: a ladder's standings ARE its rung order; the league-style table must not be produced for a ladder.
- **I:** Free org: 402 `formats.advanced`; the builder's Ladder card shows a Pro badge and Review stops with "Ladder is not in your plan…". T8 pins this.
- Results are refused until the division is started (422); challenges are not.
- V607 notes for writers: `seq` is bigint (read `::int`); `fixture_id` is unique outright; the cooldown lookup must spell the pair with `least()/greatest()` to use its index; the pattern table for RLS was V580, not V575.
