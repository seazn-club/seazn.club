# W7a Americano / Mexicano — App PR A (installed engine ^11.2.0; no engine change) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Written 2026-12-03** against seazn.club `origin/main` **91b69f6960** (`apps/web/package.json:25` = `@seazn/engine ^11.2.0`) and engine tag **v11.2.0**, read in `~/github/seazn.club.engine` (the design worktree has no `node_modules`). Pins are `path:line (pinned 2026-12-03)`; where plan and design disagree about the code, the code wins (see "Premises found false"). Nothing was driven; Task 1 drives it. **Revised** after the plan review (`.superpowers/sdd/2026-12-03-w7a/plan-review-app-a.md`: I1–I13, M1–M14) and rulings 323–328.

**Goal:** Ship every W7a americano/mexicano behaviour that needs no engine change:
- mexicano gets a Draw next round / Finish door, never stops on a terminal court, and only Finish ends it;
- the table, the draw and Finish read one terminal set and count the same results;
- the leaderboard ranks points (bye credit included) → point difference → matches won → shared place, with Diff, Won, Games and Byes columns and a printed tie line;
- bye credit and match length are organiser settings, locked at round 1;
- no-shows and abandoned matches earn credits;
- the server refuses, with guidance and before any upgrade prompt, the 10 C9 team-sport cells, chess on the template path, and generic `win_loss`;
- the `formats.advanced` denied state is proven; the dead `PAYMENT_REQUIRED` branch goes;
- americano and mexicano join the placement sweep (`EXCLUDED_COUNT` 3 → 1).

**Architecture:** One pure standings function (`lib/americano-standings.ts`) owns order, counted predicate, byes and credits, and one terminal set (`PAIR_ROUND_TERMINAL_STATUSES`) that the door and `stageOpenCount`'s americano reading both use; one loader (`U/americano.ts`) feeds the panel, the carry-over and the mexicano draw, so table, draw and Finish cannot drift. One import-free rule (`lib/pair-format-rule.ts`) serves every refusal door and the matrix. New table `fixture_absences` (V574) holds the absent mark. The door is a server-internal Generate option behind `POST /stages/{id}/next-round`, under the existing `division:` lock.

**Tech Stack:** TS7 / Node 26; this repo's non-standard Next.js (read `node_modules/next/dist/docs/` before a route); postgres.js, zod, vitest (JSON reporter), Playwright (CI dispatch); engine `^11.2.0`.

**Spec:** `docs/superpowers/specs/2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md` — §6.2 is this PR's scope; also §5.1 (win_loss only), §5.3, §5.5–§5.8, §6.7, §9, §10 (calls 1, 4, 7–9, 15, 20), §11. Rulebook `docs/superpowers/specs/2026-09-27-format-matrix-prompts/rulebook-W7-americano-mexicano-ladder.md` (signed 321, amended 323–328) is the source of every expected value (RB7 rows). Rulings 307–328 and "W7 — premise re-pin" are in `_INDEX.md` beside it (600 KB: `grep -a` only). Brief: `W7-americano-mexicano-ladder.md` (W4 carry, blog P2 carry, trap 3).

**Out of scope (engine / PR B / W7b):** see "Moved to PR B"; also D1 scorer and points (S1–S4, S6–S8, 324), A1–A8, A10–A12, B2–B3, O5–O9, E8, E14, `americano-night`, ladder.

**Agents (ruling 322, design §5A; never override `model:`):** `[critical]` → `.claude/agents/implementer.md` + `reviewer.md` (Opus); `[standard]` → `implementer-sonnet.md` + `reviewer-sonnet.md`; scout/re-pin → `scout.md` with `model: "sonnet"`; batch reviews `reviewer-sonnet.md`; whole-PR review (Task 15) `reviewer.md` (Opus). A reviewer may escalate. Server dispatches cite `mattpocock-skills:codebase-design`, UI dispatches `frontend-design:frontend-design`; every dispatch carries paths, acceptance (four test types), not-to-touch, verify command, and "final message under 15 lines".

**Depends on (Task 0 gates):** W7 docs (design, rulebook, rulings 307–328) on `main`; W6 merged (#1332, #1346, #1352).

---

## Status by batch (the owner tracks this table)

| Batch | Tasks | Gaps closed (design §9) | Status |
|---|---|---|---|
| B0 Pre-flight, truth run, R24 | 0, 1, 2 | observe/strike every "today"; census; picks | ⏳ |
| B1 Refusals, gate | 3, 4, 5 | C9; template chess; trap 2; refusal before gate; denied state; dead branch | ⏳ |
| B2 Settings, absent mark | 6, 7 | new: settings, V574 | ⏳ |
| B3 Table and draw | 8, 9, 10 | tie order; FX-G11; query ≠ table; one terminal set; auto-progress; D2 server; E1 | ⏳ |
| B4 Screens | 11 | D2 door; R4 copy; builder guidance (pick 5) | ⏳ |
| B5 Proofs, docs | 12, 13, 14 | W4 carry; blog D2 tripwire | ⏳ |
| B6 Review, PR, CI | 15, 16, 17 | — | ⏳ |

**Sequential only:** 2 → 11; 3 → 4, 3 → 5, 3 → 6, 3 → 9 → 10, 5 → 11, 6 → 7 → 8 → 9, 10 → 11 → 13 (shared files or Interfaces); from Task 3 every task appends to the shared e2e spec and smoke suite, so tasks run one at a time. **Exception:** Task 4 may run beside Task 5 in `isolation: "worktree"` (disjoint files).

Every "today" row opens with a driving test. **Green on `main` → the task stops**, records "no defect, pinned" (commit body, `_INDEX.md` "False premises found (W7)") and keeps the test as the pin (R5).

---

## Global Constraints

### Paths, worktree, environment

- **Paths** are relative to `apps/web/src/` unless they start with `apps/`, `packages/`, `tools/`, `scripts/`, `db/` or `docs/`. `S/` = `server/usecases/stages/`; `U/` = `server/usecases/`; `E/` = `server/engine-db/`.
- **MODULARIZATION (restate in every server dispatch):** read `apps/web/src/server/MODULARIZATION.md` first. `S/` and `U/divisions/` are split: grep their `index.ts`, read only the module you need. A move carries no behaviour change. A new `S/` module gets its line in `S/index.ts`. `U/americano.ts` (119 lines) and `U/templates.ts` (505) are not split.
- **Worktree:** `~/github/seazn.club-worktrees/w7a-app-a`, branch `feat/w7a-americano-app-a`, from fresh `origin/main` after the Task 0 gates. `$WT` = the worktree; `$S` = the executor's scratchpad folder `<scratchpad>/w7a-<task>/`. Never write in `~/github/seazn.club`; never `git stash` (shared stack); never `rm` outside `$S`; never `git add -A` (stage by path). Every command starts `cd $WT/... &&`; every grep is `grep -a`.
- **Environment:** only via the `seazn-local-env` skill. `S=~/.claude/skills/seazn-local-env/scripts/seazn-env.sh`; `pnpm install`; `$S up --label w7a` (fresh pg + `db:apply` + `sync:sports`); `eval "$($S env --label w7a)"`; confirm `show data_directory` is yours. A prod server is `$S up --label w7a --server`, after an edit `$S rebuild --label w7a`; other heavy commands `$S heavy -- <cmd>`. **Never a bare `pnpm run build` / `next build`.**

### Verify commands (scoped only — never the full suite, gate or local e2e)

- **`VERIFY-WEB <name> <files…>`** = `cd $WT/apps/web && npx vitest run --reporter=json --outputFile=$S/<name>.json <files…>; echo EXIT=$?`, then `node -e 'const r=require(process.argv[1]);console.log(r.numPassedTests+"/"+r.numTotalTests+" pending="+r.numPendingTests+" failedSuites="+r.numFailedTestSuites);for(const t of r.testResults)console.log(t.status,t.name)' $S/<name>.json`.
  - **Green** = `EXIT=0`, passed = total > 0, pending 0 with `DATABASE_URL`, `failedSuites=0`, every listed file under `$WT` in `.testResults[].name`. **Red** = each new test failing for its stated reason. Whole paths, never empty, never via `rtk` or `--root`.
- **`VERIFY-MATRIX <name> <files…>`** = as CI runs it (`ci.yml:370-374`): `cd $WT && ./node_modules/.bin/vitest run --reporter=json --outputFile=$S/<name>.json tools/matrix/__tests__/<file>…`, full root-relative paths, same judge.
- **`VERIFY-RULES`** = the proofs checker (`proofProblems`, `scripts/lib/rules-reference.ts:268`): `cd $WT && ./node_modules/.bin/vitest run --reporter=json --outputFile=$S/rules.json scripts/__tests__/rules-reference.test.ts`. **In every task's scoped gate**. It checks only engine-testkit rows (`rules-reference.ts:14`), so it cannot see RB7 ids; Task 15 runs the RB7 title check (proof table × `testTitles`/`hasToken`).
- **tsc:** a temporary `tsconfig.changed.json` extending `apps/web/tsconfig.json` with only the changed files, `npx tsc -p tsconfig.changed.json`, then delete it; likewise `tools/matrix`. **Lint:** `cd $WT/apps/web && rtk proxy npm run lint`; read `✖ N problems`; must not rise.

### Generated files and the migration

- **Status sets:** a new fixture-status set is registered in `lib/__tests__/status-set-ledger.ts`; `src/lib/__tests__/status-set-sweep.test.ts` joins that task's VERIFY-WEB.
- **Locale:** new or changed user strings go into `dictionaries/{en,es,fr,nl}/ui.json`, then `pnpm i18n:gen-keys && pnpm i18n:check`. Never hand-edit `lib/i18n-keys.ts`. Help and blog are English only.
- **OpenAPI:** edit `server/api-v1/openapi.ts`, run `npm run openapi:gen`, commit `openapi/v1.json` + `openapi/v1.public.json`; `src/server/api-v1/__tests__/openapi-coverage.test.ts` joins that task's VERIFY-WEB.
- **Migration: one, V574** (renumbered at Task 7: V570 is on `origin/feat/cron-worker-db-gate`) (`db/migration/deltas/V574__w7a_fixture_absences.sql`, Task 7). Highest on `origin/main` 91b69f6960 is V567; **V568/V569 are held by the live branch `origin/feat/per-sport-overlay-contract`**; app PR B reserves **V575**. **Task 0 re-checks, and Task 7 re-checks right before its commit**, against `origin/main` **and every `origin/*` branch**: `git -C $WT fetch origin && for r in $(git -C $WT for-each-ref --format='%(refname)' refs/remotes/origin); do git -C $WT ls-tree --name-only $r db/migration/deltas/ 2>/dev/null; done | grep -a -o '^db/migration/deltas/V[0-9]*' | sort -uV | tail -5`. Taken → the next free number above V574, everywhere.

### Tests (TEST-STRATEGY.md; `_RULES.md` R9/R13/R17/R25/R27): all four types per task, or say why one does not apply

- **Unit:** DB tests use **`it.skipIf(!HAS_DB)`, never `describe.skipIf`, never `dbIt`** (#1349). **Titles start with the RB7 id and are string literals** (`testTitles` reads literal first arguments only): `it.skipIf(!HAS_DB)("RB7-O4 a forfeited court does not block round three", …)`.
- **E2E:** one `test.describe` per task in `apps/web/e2e/w7-americano-app-a.spec.ts` (Task 3 creates it, modelled on `e2e/w6-double-elim-app-a.spec.ts`); phone widths in `apps/web/e2e/mobile/w7-americano.spec.ts` (Task 11 creates it, modelled on `e2e/mobile/w6-double-elim.spec.ts`). **By CI dispatch only:** `gh workflow run e2e.yml --ref feat/w7a-americano-app-a -f pr=<N>` (re-read `.github/workflows/e2e.yml` first). Judge whole files, never `-g`; a serial file's red count is a floor; all of `e2e/mobile/` rides every dispatch (class 21).
- **Smoke:** `scripts/smoke/suites/w7AmericanoA.ts` (Task 3 creates it, modelled on `w6DoubleElimA.ts`); `EXPECTED_CHECKS` grows by each task's "+N" and ends at **10**. Wiring: `suite("w7AmericanoA", …)` in `scripts/smoke/main.ts` beside `w6DoubleElimA`, the owner address in `harness.ts`'s cleanup list, a `SELECTABLE_SUITES` entry in `scripts/smoke/index.ts`. Run `SMOKE_ONLY=w7AmericanoA npm run test:smoke` against the label's server.
- **Regression:** the task's first test is red on `main`, or "no defect, pinned".
- **Expected values** from the rulebook, a hand-worked table, or engine declarations — **never the code under test**. Each task names a `// differential: today X` case or says "pin". L8 / class 19: each tiebreak rung has a case differing from **both** by-name and by-person-id order.
- **Anti-vacuity:** every sweep and set assertion checks its count > 0, and equals the product where enumerable (R25, RB7-E12). Sports via `forEachSport` (R26).
- **Mutation:** each new guard once, one at a time; named test red; restore; record `mutation: <guard> → <test> red` (a green mutant is recorded with its reason).
- **R27's four questions** in every task that writes: a second call; an empty input; after a withdrawal or void; another sport (generic `score` + badminton; football for refusals). The reviewer writes the answers.

### UI

R24: no UI step — including the builder/Format-dialog offer — starts before the owner picks from Task 2's page. Every changed screen at **1280, 768, 320**, no horizontal page scroll; screenshots on `:8765` (copies in `~/seazn-artifacts/w7a-app-a/`, never in the repo) with a per-screen verdict. For any testid a task touches, `grep -a -rn '<testid>' apps/web/e2e`; those specs ride the same dispatch.

### CI-only guards (never run locally; Task 17 budgets one fix round)

`scripts/check-vitest-collection.ts` (`ci.yml:1238`); the unit-shard share assertion (`ci.yml:572`); `src/app/(public)/live/__tests__/route-inventory.test.ts`; the route-scan scrub suites `src/lib/__tests__/scrub-query-credentials.test.ts` / `scrub-request-body.test.ts` (a new route can trip them); `scripts/check-plan-scrub.sh` (`ci.yml:269`); OpenAPI drift (`ci.yml:271`); i18n union drift + parity (`ci.yml:287`); `matrix:lock-check` / `matrix:single-sport --check` (`ci.yml:239,244`); `reference:boundary`; the root rules checker (`ci.yml:469`); `src/server/__tests__/rls-coverage.test.ts`. Locally run only the generators (i18n, openapi).

### PR scope, commits, limits

- **R27 PR body line:** `Matrix rows: americano, mexicano × all`.
- **Never touch:** the engine repo; `packages/reference`; the spec, the rulebook, the `_INDEX.md` rulings (append only, to the W7 row and "False premises found (W7)"); `americano-panel.tsx`'s `scoreMatch` (D1 is PR B's; the D1 tripwire stays green); `americano-night.json`; any ladder code; the engine's `generateAmericano` / `pairMexicanoRound` beyond the inputs named here.
- **Owner standing rules:** design-pattern skills on every dispatch; models per ruling 322; `superpowers:brainstorming` before any new e2e or smoke file; no bare local build.
- **Commits:** conventional, each message below verbatim; body carries mutation and "no defect, pinned" lines; end with the attribution lines the session's system reminder gives; never on `main`.

### The rules stated once (from the rulebook; every task reads these)

- **Terminal:** status `decided`, `finalized`, `forfeited`, `abandoned` (expunged and no-result included) or `cancelled` (**OWNER 327, RB7-E15**: a cancelled court counts as finished, credits no one, is not a sit-out). `needs_decision` is not terminal. **One set**, `PAIR_ROUND_TERMINAL_STATUSES` in `lib/fixture-status.ts`, read by the door (`mexicanoDoor`, `roundIsTerminal`) **and** by `stageOpenCount`'s americano reading (Finish, `stageActions` counts, auto-advance) — so an abandoned or cancelled court never opens Draw next round while Finish refuses.
- **Counted (L3):** `decided` or `finalized`; both pairs' recorded scores count, read from `match_states.state->'score'` (PR B swaps in the per-sport table).
- **Off-script credit (O1, O3, B10), per seated person:** `forfeited` with absence rows → the listed persons are absent (nothing), the present persons get one credit; `forfeited` without rows → the forfeiting side's two persons are absent (all four for `by: "both"`), the other side's two get one credit; ordinary `abandoned` (PR A has game-out mode only) → all four get one credit (O3); `cancelled` → nobody, and no seated person gets a bye (E15); expunged → nobody, not counted (today's behaviour, O10).
- **Bye:** person p sat a bye in round r when r is terminal, p is not seated in r, p's individual entrant is active (`registered`/`confirmed`), and its `created_at` ≤ the earliest `fixtures.created_at` of r (a late joiner's earlier rounds are missed, not byes — B7). A withdrawn person has no further byes; their played points stand. **Planner's call** (the rulebook stores no per-round field) — the one planner's call left in this plan.
- **Credit:** sit-outs = byes + off-script credits; own average = counted points ÷ counted games (0 with no games, B5); credit = sit-outs × own average, rounded half-up to **one decimal**, and the rounded value is both shown and ranked (**OWNER 328, RB7-L4a**). A total shows a decimal only when a credit is in it. Derived on read, never stored. `byeCredit = "none"` → 0.
- **Order (L1, L2, L4, L5):** total (counted points + credit) ↓; diff (points won − conceded; credit adds 0) ↓; won (own score > opponent's; level = neither, T3) ↓; then a **shared place** (2=, 2=, 4), shown by name. No head-to-head.
- **Roster (E11):** persons behind the division's active individual entrants, plus every person seated in the stage. Nothing counted → everyone at 0, all share place 1; never an empty table.
- **Door (M5–M8):** mexicano = `kind 'americano'` + `config.mode 'mexicano'`. "Draw next round" is offered once every fixture of the highest round is terminal; until then disabled, naming the open courts (`seq_in_round`). A second draw for the same round is refused by name. No round cap. **Only the organiser's Finish (the existing Complete) ends a mexicano — `auto_progress` never does** (M5). Americano keeps auto-advance after its last round.

### Storage: every field has a writer, readers and a tested cleanup

| Field | Writer (task) | Readers | Cleanup | Cleanup test (task) |
|---|---|---|---|---|
| `stages.config.byeCredit`, `.matchLength`, `.roundMinutes` | create-door defaults in `S/stage-graph.ts` `stageConfigsAtCreate` and the `U/templates.ts` stage insert; `patchAmericanoStage` (6) | `americanoSettingsOf` → standings loader (9); panel (11) | `replaceStages` carries them like `bracketReset`; stage delete | `RB7-B4 a Format re-apply keeps the organiser's bye credit` (6) |
| `fixture_absences(fixture_id, person_id)` | `recordAmericanoNoShow` (7) | standings loader, only while the fixture is `forfeited` (9) | `on delete cascade` from fixtures, persons, orgs; a re-record replaces the set; a fixture back at `scheduled`/`decided` leaves its rows unread | `RB7-O13 a no-show undone to scheduled leaves its absence rows unread` (9, real loader); `RB7-O13 deleting the stage removes its absences` (7) |

## Review Focus

1. **Qualifying from an americano into a later stage** — the qualified order is the table's, withdrawn players excluded (`S/carry-over.ts:239-255` reads the order Task 9 changes). Task 9: `RB7-L1 the carry-over seeds the next stage in the table's order, shared place split by name, withdrawn players not seeded`.
2. **A generic division switched to Win/Loss or Pairs/Teams after its americano exists** — a refusal naming the format, never a dead score box. Task 3: the two PATCH tests and the PATCH-vs-create race.
3. **Two organisers press Draw next round at once** — one round, one named refusal, no 500 (`division:` lock, `S/generate-tx.ts:353`). Task 10: `RB7-M7 two concurrent next-round presses draw one round`.
4. **`auto_progress` on** — the session keeps going after each round. Task 10: `RB7-M5 with auto_progress on, a mexicano stays open after a round ends; Draw next round is offered`.
5. **An abandoned or cancelled court** — Draw next round and Finish agree. Task 10: `RB7-O3 after a game-out abandon both Draw next round and Finish are offered`, `RB7-E15 after a cancelled court both …`; Task 8: `RB7-E15 a cancelled court is terminal, not a sit-out, and credits no one`.

---

## Task 0: Worktree, environment, gates, census, premise re-pin — controller-run [standard] (orchestrator; re-pin by `scout.md`, `model: "sonnet"`)

**Files:** none in the repo. Output `$S/preflight.md`, quoted in the PR body.

- [ ] **Step 1: Gates** (any missing → stop, hand back): `git -C ~/github/seazn.club ls-tree --name-only origin/main docs/superpowers/specs/ | grep -a 2026-12-03-format-matrix-w7` is non-empty and the rulebook (with RB7-E15, L4a) is on `main`; rulings 307–328 recorded (`grep -a -c '^3[0-2][0-9]\. ' …/_INDEX.md`; re-check the last ruling number before claiming one); #1332, #1346, #1352 merged.
- [ ] **Step 2: Worktree.** `git -C ~/github/seazn.club fetch origin && git -C ~/github/seazn.club worktree add ~/github/seazn.club-worktrees/w7a-app-a -b feat/w7a-americano-app-a origin/main`; `pnpm install`; record HEAD.
- [ ] **Step 3: Engine and migration.** From `apps/web`, `node -e 'console.log(require("@seazn/engine/package.json").version)'` prints ≥ 11.2.0 and < 12. Not 11.2.0 → `git -C ~/github/seazn.club.engine diff v11.2.0 <tag> -- src/scheduling/americano.ts src/core/events.ts src/core/types.ts src/sports/generic/generic.ts` must be empty, else stop. If `main` moves to engine 12.0.0 (the W7a engine release, ruling 323) mid-PR, stop and hand back. Run the Global Constraints migration scan over **all origin branches**; expect V574 free. Ask the owner whether `origin/feat/per-sport-overlay-contract` is still live; never assume it dead.
- [ ] **Step 4: Environment and census.** `$S up --label w7a`; `VERIFY-WEB t0-env src/server/usecases/__tests__/withdrawal-americano.test.ts` green; `VERIFY-RULES` green (record counts). Census (URL by env only, `default_transaction_read_only=on`): stages with `kind in ('americano','ladder')` by sport and status, mexicano (`config->>'mode'='mexicano'`) separately, and how many sit in divisions with `auto_progress` on. **Any live** → write down, before Tasks 6, 7, 9, 10 land, what each change does to it (settings default on read; a credit appearing mid-session; the order change; auto-advance stopping). Design §7 expects none.
- [ ] **Step 5: Re-pin.** `scout.md` (`model: "sonnet"`) opens every pinned line on HEAD; a changed behaviour (not a moved line) goes to `$S/preflight.md` and the owning task is fixed first. Also confirm: (a) `rules-reference.ts:238-282` does not flag an `RB7-` token; (b) `fixtureStartedSql` (`U/fixture-started-sql.ts:64`) and `S/stage-rules.ts:138-140`'s `division-config:` EXCLUSIVE; (c) the rail's `p.stage` carries `config`; (d) engine `types.ts:136` forfeit reasons and `CoreForfeit.by`; (e) `E/stage-open-count.ts:12-40` still holds a no-result abandon open.

No commit.

## Task 1: Truth run on the americano and mexicano rows [standard] (`implementer-sonnet.md` drives, does not fix; `reviewer-sonnet.md`)

**Rules:** RB7-O10, O11 (pins); every PR-A "today" in design §9. First because every "today" so far is a read (W6's Task 1 found 5 defects `matrix:l3` missed). A gap enters this plan only when it reproduces here.

**Files:** Create `U/__tests__/americano-truth.test.ts` — the kept pins plus one `it.skipIf(!HAS_DB)` observation per row, each printing `OBSERVED <n>: …` and asserting nothing about the gap. Not committed: `$S/truth-run.md`; screenshots in `~/seazn-artifacts/w7a-app-a/truth/`.

- [ ] **Step 1: Matrix rows.** Against `$S up --label w7a --server`: `pnpm matrix:l3 -- --only americano`, then `-- --only mexicano`. Record ✅/❌/⛔/🚫 for each of 11 sports (the "before" for Task 14).
- [ ] **Step 2: Observations** through the real usecases — `createStages`, `generateStageFixtures` (`S/generate.ts:54`), `scoreEvent` (`U/scoring.ts:170`), `finalizeFixture` (`:1454`), `addAdhocFixture`, `instantiateTemplate` (`U/templates.ts:122`), `americanoView` (`U/americano.ts:77`), `stageOpenCount` (`E/stage-open-count.ts:29`); rig modelled on `withdrawal-americano.test.ts`:

  1. **D2** — generic mexicano of 8, round 1 decided: `stageActions` (`summaries.ts:288`) answer; does a second Generate draw round 2? (expect: yes, over the API).
  2. **FX-G11** — court 1 `core.forfeit {by: <pair>, reason: "walkover"}`: accepted pre-start? next Generate (expect 0, `generators.ts:144`).
  3. **Mismatch** — finalize one fixture: leaderboard vs draw input (expect differ, `:146-156`).
  4. **C9** — football americano via `createStages` and a synthetic template (expect 201 / created).
  5. **Template chess / gate order** — boardgame americano template, allowed then denied org (expect refused only at Generate; denied org 402 first).
  6. **Trap 2** — generic `win_loss`, `generic.result {p1Score, p2Score}` (expect `INVALID_EVENT` "win_loss mode requires winnerId or isDraw").
  7. **Denied** — `denyFeature` (`replace-stages-gates.test.ts:112-114`): `createStages` status/code/`feature_key`; `templateLocksFor({doubleElim:true, advanced:false})`.
  8. **Dead branch** — `americanoView` in a denied org (expect 200).
  9. **Cap** — `rounds: 2`, both decided, third Generate (expect 0, `:145`).
  10. **Add match** on americano and mexicano (expect 422, no code, `ad-hoc.ts:265-266`).
  11. **E11 / E1** — view right after Generate (expect 0 rows); Generate with 0 players (expect created 0, `:109`).
  12. **Abandon** — organiser Abandon on a `scheduled` round-1 fixture, rest decided: event sequence, status, `stageOpenCount(…, 'americano', { roundNo: 1 })`, Complete's answer (expect open 1, refused).
  13. **Auto-progress** — `auto_progress` on, round 1 all decided: stage status (expect `complete`, `scoring.ts:1408-1434`).

- [ ] **Step 3: Pins that hold (kept, green on `main`):** `RB7-O11 mexicano round two seats each person once (no minted pair counted)`; `RB7-O10 a withdrawn americano player is never re-seated`. The file's last test asserts exactly **13** `OBSERVED` lines.
- [ ] **Step 4: Screens, "before".** Mexicano of 8 after round 1 is scored: `?tab=fixtures`, the rail, the panel, at 1280/768/320; one line each on what is offered.
- [ ] **Step 5: Verify.** `VERIFY-WEB t1 src/server/usecases/__tests__/americano-truth.test.ts` green with 13 lines; `VERIFY-RULES`.
- [ ] **Step 6: Record** in `$S/truth-run.md` and `_INDEX.md` "False premises found (W7)" (append): each gap **reproduced** (its task runs as written) or **not reproduced** (its task becomes "no defect, pinned"). Copy observations 2 and 12 verbatim into Tasks 7 and 9.
- [ ] **Step 7: Commit** `test(w7a): truth run on the americano and mexicano rows; the pins that hold (O10, O11)`.

Four types: unit = this file; E2E n/a (Task 14 drives the screens); smoke n/a (nothing built); regression = the two pins.

## Task 2: R24 options page [standard] (`implementer-sonnet.md` + `frontend-design:frontend-design`)

**Files:** none in the repo. `~/seazn-artifacts/w7a-app-a/r24/index.html` on `:8765`, copying the `<style>` block and presentation of `~/seazn-artifacts/2026-11-01_sponsor-deals-mockups_6472cb56/index.html` (owner's reference mockup).

- [ ] **Step 1: Five items, ≥2 options each, at 1280/768/320** (designer's candidates, not decisions): (1) **door** — rail lead "Draw next round" + "Finish" in the menu, "Court 2 still playing" when disabled / a strip atop the panel; (2) **settings** (own average / nothing; game out / timed shown disabled "Available soon") — a card above the grid, read-only after round 1 / inside the stage settings menu with a summary line; (3) **leaderboard** (#, Player, Pts, Diff, Won, Games, Byes; "incl. 10.5 avg"; "2="; decimals only on credited totals; tie line) — Diff/Won/Games folded at 320 / two-line rows on phones; (4) **no-show** — a row menu with a four-player checklist / per-player "Absent" toggles + "Record no-show"; (5) **Win/Loss and team-division guidance** in builder and Format dialog — cards disabled with "Needs a points score: choose Score rules" / cards hidden with one line under the grid.
- [ ] **Step 2:** Post the link with a recommendation per item. Record the owner's picks in `$S/r24-picks.md` and the PR body. Task 11 starts only once that file exists.

No commit. Four types: n/a (no product change).

---

## Task 3: Server refusals — the 10 C9 cells, chess on the template path, generic `win_loss`, before the paid gate [critical] (`implementer.md` / `reviewer.md`)

**Rules:** RB7-R1, R2, R3, R4, S5. **Gaps:** server refuses chess only (`S/stage-graph.ts:241`); `S/generators.ts:102-106,112-114` keeps team americano; the template path gates entitlements only, and before any format check (`U/templates.ts:159-171`), so a refused format gets an upgrade prompt — against `stage-graph.ts:221-223`; trap 2 (engine `generic.ts:41` `resultMode`, `:179`). **Server only**: the builder and Format-dialog offer wait for R24 pick 5 (Task 11).

**Files:**
- Create: `lib/pair-format-rule.ts` (**import-free**, like `lib/chess-individual-only-rule.ts` — `tools/matrix` reads it under plain node; `tools/matrix/__tests__/boundary.test.ts`); `lib/pair-format-refusal.ts` (the `HttpError` half; re-exports the rule).
- Modify: `S/stage-graph.ts:231-281` (`assertStageBatchGates` stays pooled and pre-transaction (`:224-226`): the `divComp` select in `createStages` `:337` and the replace read gain `module_version, config`, kinds via `entrantShapeOf` (`U/entrant-shape.ts:22`)); `U/templates.ts` (a pure per-division `pairFormatRefusal` over variant config ∪ `cfgOverrides` and `entrantShapeOf`, **before `:159`**); `S/generators.ts:102-114`; `U/divisions/patch.ts:300-314,475-560`; `components/v2/rules/division-rules-strip.tsx:425`; `server/api-v1/openapi.ts:155,203-205`; 4 `ui.json`.
- Test: `lib/__tests__/pair-format-rule.test.ts`; `U/__tests__/pair-format-refusals.test.ts`. Create with wiring: `apps/web/e2e/w7-americano-app-a.spec.ts`, `scripts/smoke/suites/w7AmericanoA.ts`.

**Interfaces:**
- Produces (`lib/pair-format-rule.ts`):
  - `export const PAIR_FORMAT_NEEDS_INDIVIDUALS = "PAIR_FORMAT_NEEDS_INDIVIDUALS"`; `export const PAIR_FORMAT_NEEDS_SCORE = "PAIR_FORMAT_NEEDS_SCORE"`
  - `export type PairFormatRefusal = "CHESS_INDIVIDUAL_ONLY" | typeof PAIR_FORMAT_NEEDS_INDIVIDUALS | typeof PAIR_FORMAT_NEEDS_SCORE`
  - `export function pairFormatNeedsScore(sportKey: string | null | undefined, divisionConfig: Readonly<Record<string, unknown>> | null): boolean` — true iff sport `generic` and `resultMode === "win_loss"`.
  - `export function pairFormatRefusal(input: { sportKey: string | null | undefined; entrantKinds: readonly string[]; divisionConfig: Readonly<Record<string, unknown>> | null; stageKinds: readonly string[] }): PairFormatRefusal | null` — null unless a kind is in `PAIR_MINTING_STAGE_KINDS`; order chess (`sportRefusesStageKind`) → individuals (`entrantKindsRefuseStageKind`) → score.
- Produces (`lib/pair-format-refusal.ts`): `export function pairFormatError(code: PairFormatRefusal, extra?: Record<string, unknown>): HttpError` — 422; English: individuals "Americano and Mexicano rotate individual players into pairs; this division takes teams. Choose another format, or a division of individual players."; score "Americano and Mexicano rank by points; this division records only a winner. Choose the Score rules."; chess delegates to `chessIndividualOnlyError`. `export async function refusePairFormat(tx: Tx, divisionId: string, stageKinds: readonly string[]): Promise<void>`.
- Consumes: `lib/chess-individual-only-rule.ts:30-60`; `entrantShapeOf`.

- [ ] **Step 1: Failing tests.** DB (`it.skipIf(!HAS_DB)`):
  - `RB7-R1 createStages refuses americano and mexicano on each team-only sport, by name` — `forEachSport`; expected sports from engine kinds lacking `individual` (football, cricket, volleyball, icehockey, hockey); each 422 `PAIR_FORMAT_NEEDS_INDIVIDUALS`, no row; checked = 10 (`// differential: today 201`).
  - `RB7-R1 replaceStages refuses the same before its delete: the original stages stand`; `RB7-R1 a template carrying americano on football is refused; no competition row exists after`; `RB7-R1 Generate refuses a team americano stored before the refusal` (raw-SQL stage); `RB7-R1 a Pairs division of badminton is refused; an Individuals one is created`.
  - `RB7-R2 a template carrying americano on boardgame is refused CHESS_INDIVIDUAL_ONLY before any insert` (`// differential: today refused only at Generate`).
  - `RB7-S5 americano on a generic win_loss division is refused PAIR_FORMAT_NEEDS_SCORE at create, replace, template and Generate; the score variant is created`.
  - PATCH (RF 2): `RB7-S5 a division PATCH to win_loss with an americano stage is refused PAIR_FORMAT_NEEDS_SCORE`; `RB7-R1 a division PATCH narrowing Who plays to Pairs with an americano stage is refused PAIR_FORMAT_NEEDS_INDIVIDUALS`; `RB7-S5 a PATCH to win_loss racing an americano create: one wins, never both` (the guard reads "an americano stage exists" under `division:`, taken whenever the PATCH touches `variant_key`, `config.resultMode` or `config.entrants` — `patch.ts:302-304` takes it only on `touchesFormat` today).
  - `RB7-R4 every refusal carries a code and a sentence naming what to do instead` (code ∈ the three; `/Choose/`; never `INVALID_EVENT`).
  
  Pure: order chess > individuals > score; no americano kind → null; empty kinds → individuals; each code keyed in 4 locales.
- [ ] **Step 2: Red.** `VERIFY-WEB t3-red src/lib/__tests__/pair-format-rule.test.ts src/server/usecases/__tests__/pair-format-refusals.test.ts` (import fails; 201s).
- [ ] **Step 3: Implement.** `pairFormatRefusal` replaces `assertStageKindsAllowed` at `:241`, still before the `:281` gate. The template path asks before `:159`. `americanoGen` calls `refusePairFormat` in place of its chess check; rewrite the `:112-114` comment. Keys `divset.err.pairFormatNeedsIndividuals` / `divset.err.pairFormatNeedsScore` beside `CHESS_INDIVIDUAL_ONLY` at `division-rules-strip.tsx:425`. The builder offer is **not** changed here.
- [ ] **Step 4: E2E + smoke.** `test.describe("W7a T3 refusals")`, API-shaped: football `POST /divisions/{id}/stages` americano → 422 code; `POST /competitions/from-template` with a football americano → 422. Smoke **+2** (football refusal; `win_loss` refusal).
- [ ] **Step 5: Green.** `VERIFY-WEB t3 src/lib/__tests__/pair-format-rule.test.ts src/server/usecases/__tests__/pair-format-refusals.test.ts src/lib/__tests__/format-templates.test.ts src/server/usecases/__tests__/replace-stages-gates.test.ts src/server/api-v1/__tests__/openapi-coverage.test.ts`; `VERIFY-RULES`; tsc; lint; `i18n:gen-keys`/`i18n:check`; `openapi:gen`.
- [ ] **Step 6: Mutate** (one at a time): individuals clause → `false` ⇒ R1 red 10/10; score clause → `false` ⇒ S5; template call deleted ⇒ R1/R2 template; Generate backstop deleted ⇒ R1 Generate; PATCH guard deleted ⇒ both PATCH tests; PATCH lock taken only on `touchesFormat` ⇒ the race test (green → record why).
- [ ] **Step 7: Commit** `feat(w7a): the server refuses americano and mexicano for team-only divisions, chess templates and generic win_loss, with guidance (RB7-R1, R2, S5)`.

R27: second call = same refusal; empty `stageKinds` = null; withdrawal n/a (create-time); another sport = the sweep is the sport axis.

## Task 4: Matrix catalogue — the 10 cells become refused [standard] (`implementer-sonnet.md` / `reviewer-sonnet.md`)

**Rules:** RB7-R8. **Pinned:** `tools/matrix/lib/catalogue.ts:218-229` (`refusedCell`: chess and standalone only), `:246-270` (`NO_ORGANISER_PATH_ROUTE`, `noOrganiserPathCell`); `tools/matrix/__tests__/refused-cells.ts:51-80` (`PAIR_NO_PATH_CELLS`, `refusedReasonOf`); counts in `run-cli.test.ts:2370-2413`, `shard-matrix.test.ts:509`, `layers-grid.test.ts:42,134,261-301`, `applicability.test.ts:633-670`; `docs/superpowers/specs/2026-09-27-format-matrix-prompts/truth-runs/plans.lock.json:38403-38442` (the 10 `no_path`); `_INDEX.md:5174-5200` (backlog).

**Trap 3 is partly false (premise 6):** `expect-77.json`, `expect-77-rekeys.json`, `w2a-local-selection.json` hold none of these cells; `w2a-repro/expect-77-rekeys-evidence.json`'s 12 americano mentions are I10 judge abstains (checked, nothing to re-record). The evidence to re-record is the catalogue state, the pinned counts, and the judge's reason pattern (`refusedReasonOf`).

- [ ] **Step 1: Failing test** in `applicability.test.ts`: `RB7-R8 the ten pair-format cells on team-only sports are refused by the product, with the server's code as reason, and no longer no-organiser-path` — `refusedCell` gives the new reason for exactly the 10 (set derived from engine kinds, never typed); `noOrganiserPathCell` is null for all 22 americano/mexicano cells; checked = 22. `// differential: today no_path`.
- [ ] **Step 2: Red.** `VERIFY-MATRIX t4-red tools/matrix/__tests__/applicability.test.ts`.
- [ ] **Step 3: Implement.** `refusedCell` gains `PAIR_FORMAT_REFUSED_REASON` via `pairFormatRefusal` with the sport's engine kinds. Delete `NO_ORGANISER_PATH_ROUTE`/`noOrganiserPathCell` if nothing else reaches them, else empty them with a comment naming RB7-R8. `refused-cells.ts`: the 10 move to a refused list; `refusedReasonOf` learns their pattern. Re-derive each moved count and check it by hand against "10 cells move from planned-🚫 to refused" (never paste blind). `pnpm matrix:catalogue`, then `pnpm matrix:backlog` (commit the regenerated `_INDEX.md` backlog, nothing else there). Move the 10 lock entries with the lock tool, then `pnpm matrix:lock-check -- --against HEAD`; if append-only refuses, follow its ruled-change route (W2b's `expect-77-rekeys` shape).
- [ ] **Step 4: Green.** `VERIFY-MATRIX t4` over every file `grep -a -rln 'refusedCell\|noOrganiserPath\|PAIR_NO_PATH\|NO_ORGANISER_PATH' tools/matrix/__tests__` lists (root-relative); tsc; `VERIFY-RULES`; `pnpm matrix:single-sport -- --check --against HEAD`.
- [ ] **Step 5: Mutate:** new `refusedCell` clause → `null` ⇒ Step 1 and ≥1 count test red.
- [ ] **Step 6: Commit** `test(matrix): W7a the ten team-sport americano/mexicano cells are refused by the server, not unreachable (RB7-R8)`.

Four types: unit = matrix tests; E2E n/a (CI's matrix sample covers the cells from the `Matrix rows:` line); smoke n/a (Task 3); regression = Step 1.

## Task 5: The `formats.advanced` denied state observed; the dead `PAYMENT_REQUIRED` branch removed [critical] (`implementer.md` / `reviewer.md`)

**Rules:** RB7-R5, R6. Runs after Task 3 (shared spec/suite; the order cases need it). **Pinned:** the gate reads the kind (`U/format-gates.ts:55-57`) at `S/stage-graph.ts:280-281`, `U/templates.ts:167-168`, `S/ad-hoc.ts:45`; builder lock via `templateLocksFor`. `GET …/americano` has no gate, so `americano-panel.tsx:72-73,85` is unreachable; `viewerPlan` is read only there (passed at `page.tsx:1169` and `load-failure-translated-at-render.test.tsx:57`).

**Files:** Modify `americano-panel.tsx` (delete `paywall` state, the branch, the `UpgradeGate` import, the `viewerPlan` prop), `page.tsx:1169`, the test mount. Test: `U/__tests__/americano-denied-state.test.ts`.

- [ ] **Step 1: Tests** (`it.skipIf(!HAS_DB)`, org denied `formats.advanced`):
  - `RB7-R6 an org without formats.advanced: americano and mexicano are refused 402 with feature_key formats.advanced at createStages, replaceStages and createFromTemplate, and nothing is written`;
  - `RB7-R6 the builder locks americano and mexicano for that org and leaves every other template open` (expected set from `STAGE_TEMPLATES`, ≥ 2);
  - `RB7-R5 the americano view answers 200 for a denied org (the panel has no paywall branch to reach)`;
  - one order case per door — `RB7-R6 a denied org's football americano is refused PAIR_FORMAT_NEEDS_INDIVIDUALS at createStages, never 402`, `… at replaceStages …`, `RB7-R6 a denied org's football and boardgame americano templates are refused by name at createFromTemplate, never 402`. `// differential: today the template door answers 402 (Task 1 obs. 5)`.
- [ ] **Step 2: Run** `VERIFY-WEB t5-red …` — with Task 3 landed the order cases are pins; red only if Task 3 regressed.
- [ ] **Step 3: Delete** the dead branch and prop.
- [ ] **Step 4: E2E + smoke.** `test.describe("W7a T5 denied state")`: in a Community org the builder's Americano card shows its existing UpgradeGate (by testid); the API answers 402 `formats.advanced`. Smoke **+1** (the 402 with `feature_key`).
- [ ] **Step 5: Green.** `VERIFY-WEB t5 src/server/usecases/__tests__/americano-denied-state.test.ts src/components/v2/__tests__/load-failure-translated-at-render.test.tsx src/server/usecases/__tests__/format-gates.test.ts`; `VERIFY-RULES`; tsc; lint.
- [ ] **Step 6: Mutate:** `stageNeedsAdvancedFormatsGate` → `false` ⇒ R6 red at each of 3 doors (once each); gate moved before the refusal, one door at a time ⇒ that door's order case red.
- [ ] **Step 7: Commit** `fix(w7a): the formats.advanced denied state is proven at every door; the americano panel's dead paywall branch is removed (RB7-R5, R6)`.

R27: second call = same 402; empty batch = no gate; withdrawal n/a; another sport = generic + badminton.

---

## Task 6: Session settings — bye credit and match length, opened at defaults, locked at round 1 [critical] (`implementer.md` / `reviewer.md`)

**Rules:** RB7-B4, T1 (stored; `timed` refused at every door until PR B); T5 needs no build in PR A. Class 19: pin what each control **opens at**.

**Files:** Create `lib/americano-settings.ts`; `S/americano-settings.ts` (+ line in `S/index.ts`). Modify `server/api-v1/schemas/stages.ts:274-277` (config keys); `server/api-v1/schemas/generation.ts:140-147` (`PatchAmericanoStage` joins `PatchStage`); `app/api/v1/stages/[id]/route.ts:31-39` (dispatch when **any** of `byeCredit`, `matchLength`, `roundMinutes` is in the body); `S/stage-graph.ts:186-213` (`stageConfigsAtCreate`: carry keys `:197` gain the three; new americano stages get defaults; `timed` refused); `U/templates.ts` (defaults; `timed` refused); `openapi.ts`. Test: `lib/__tests__/americano-settings.test.ts`; `U/__tests__/americano-settings.test.ts`.

**Interfaces:**
- Produces (`lib/americano-settings.ts`): `export type ByeCredit = "average" | "none"`; `export type MatchLength = "game_out" | "timed"`; `export interface AmericanoSettings { byeCredit: ByeCredit; matchLength: MatchLength; roundMinutes: number | null }`; `export const AMERICANO_SETTINGS_DEFAULT: AmericanoSettings = { byeCredit: "average", matchLength: "game_out", roundMinutes: null }`; `export function americanoSettingsOf(config: Readonly<Record<string, unknown>> | null): AmericanoSettings` (missing keys read as defaults); `export function refuseTimedUntilPrB(config: Readonly<Record<string, unknown>>): void` (throws 422 `AMERICANO_TIMED_NOT_YET`; used by every door).
- Produces (`S/americano-settings.ts`): `export async function patchAmericanoStage(auth: AuthCtx, stageId: string, body: PatchAmericanoStage): Promise<{ stage_id: string; settings: AmericanoSettings }>` — 422 `STAGE_NOT_AMERICANO` (other kind); 409 `AMERICANO_SETTINGS_LOCKED` once any fixture started: `fixtureStartedSql` read under **`division-config:` EXCLUSIVE** (after `division:` if both are taken; the global order is `division:` → seats → `fixture:` → `division-config:`), the pattern of `S/stage-rules.ts:138-140` — a first start takes `division-config:` SHARED (`append-event.ts:415-423`); 422 `AMERICANO_TIMED_NOT_YET`.
- Schema: `PatchAmericanoStage = z.object({ byeCredit: z.enum(["average","none"]).optional(), matchLength: z.enum(["game_out","timed"]).optional(), roundMinutes: z.number().int().min(5).max(120).optional() }).strict().refine((b) => Object.keys(b).length > 0)`.

- [ ] **Step 1: Failing tests.** Pure: `RB7-B4 settings open at own average and play the game out` — `americanoSettingsOf(null)` and `({})` equal the defaults, quoted from rulebook B4 ("Own average (default)") and T1, not imported. DB:
  - `RB7-B4 a new americano stage is stored with byeCredit average and matchLength game_out (create door, template door)`
  - `RB7-B4 the organiser changes the bye credit before round 1`
  - `RB7-B4 the setting is locked once round 1 starts: 409 AMERICANO_SETTINGS_LOCKED, config unchanged`
  - `RB7-T1 timed rounds are refused AMERICANO_TIMED_NOT_YET at PATCH`, `… at createStages`, `… at replaceStages`, `… at createFromTemplate` (one literal title per door)
  - `RB7-B4 a Format re-apply keeps the organiser's bye credit`
  - `RB7-B4 a PATCH on a league stage is refused STAGE_NOT_AMERICANO`
  - `RB7-B4 a PATCH of roundMinutes alone reaches the americano usecase; an empty body is 400`
  - `RB7-B4 a patch racing a first start lands before it or is refused, never after` (two connections, start held open)
- [ ] **Step 2: Red.** `VERIFY-WEB t6-red src/lib/__tests__/americano-settings.test.ts src/server/usecases/__tests__/americano-settings.test.ts`.
- [ ] **Step 3: Implement.** Live stages read defaults; no backfill (Task 0 census).
- [ ] **Step 4: E2E + smoke.** `test.describe("W7a T6 settings")`, API-shaped: PATCH before start → 200; after `core.start` → 409. Smoke **+1** (the 409).
- [ ] **Step 5: Green.** `VERIFY-WEB t6 src/lib/__tests__/americano-settings.test.ts src/server/usecases/__tests__/americano-settings.test.ts src/server/api-v1/__tests__/openapi-coverage.test.ts src/server/usecases/__tests__/replace-stages-rules.test.ts`; `VERIFY-RULES`; tsc; lint; `openapi:gen`.
- [ ] **Step 6: Mutate:** started check deleted ⇒ lock test; timed refusal removed at each door, one at a time ⇒ that door's T1 test; a carry key dropped ⇒ re-apply test; `division-config:` lock swapped for `division:` ⇒ race test red.
- [ ] **Step 7: Commit** `feat(w7a): americano and mexicano session settings — bye credit and match length, locked at round 1 (RB7-B4, T1)`.

R27: second PATCH idempotent; empty body 400; withdrawal unaffected (only starts lock); another sport = generic + badminton.

## Task 7: V574 `fixture_absences` and the no-show writer [critical] (`implementer.md` / `reviewer.md`)

**Rules:** RB7-O13, O1 (writer half). Schema shape is the builder's call (design §11); greenfield: a real table, not a jsonb flag.

**Files:** Create `db/migration/deltas/V574__w7a_fixture_absences.sql` (re-check the number first, all origin branches); `U/americano-off-script.ts`; `app/api/v1/fixtures/[id]/no-show/route.ts`. Modify the API schemas, `openapi.ts`. Test: `U/__tests__/americano-no-show.test.ts`; `src/server/__tests__/rls-coverage.test.ts` in VERIFY.

**Interfaces:**
- SQL: `create table fixture_absences (fixture_id uuid not null references fixtures(id) on delete cascade, person_id uuid not null references persons(id) on delete cascade, org_id uuid not null references orgs(id) on delete cascade, recorded_by uuid null references users(id) on delete set null, created_at timestamptz not null default now(), primary key (fixture_id, person_id))`; `create index on fixture_absences (person_id)`; RLS enabled **and** forced; org-scoped `select`, `insert` and `delete` policies for `app_user` (`org_id = current_setting('app.org_id')::uuid` in the shape of `V560__online_chess_packages.sql:68-74`, which is read-only — the write policies are new) and `grant select, insert, delete on fixture_absences to app_user`.
- `export async function recordAmericanoNoShow(auth: AuthCtx, fixtureId: string, absentPersonIds: readonly string[]): Promise<{ fixture_id: string; status: "forfeited"; absent: string[] }>` — 422 `NO_SHOW_NOT_AMERICANO`; 409 `NO_SHOW_ALREADY_SETTLED` (terminal); 422 `NO_SHOW_PERSON_NOT_SEATED`; 400 for empty, duplicate, or more than 4. **Forfeit first**: `scoreEvent` with `core.forfeit { by: <the pair holding the absentees> | "both", reason: "walkover" }` (`"both"` when both pairs hold one), using exactly the sequence Task 1 recorded (observations 2, 12), including any `core.start` the engine needs; **then** replace the absence set. A refused forfeit writes no row; a crash between the two leaves a forfeit with no rows, which reads as "the forfeiting side absent" (the rules above).
- Route `POST /api/v1/fixtures/{id}/no-show { absent: string[] }`, behind `requireResourceAuth(req, "fixture", id, "write")`.

- [ ] **Step 1: Failing tests** (`it.skipIf(!HAS_DB)`):
  - `RB7-O13 a no-show stores one absence row per absent person and forfeits the fixture (walkover)`
  - `RB7-O13 both pairs holding an absentee forfeit by "both"`
  - `RB7-O13 a person not seated in the fixture is refused; nothing is stored`
  - `RB7-O13 a refused forfeit stores no absence row`
  - `RB7-O13 a re-record before settlement replaces the set`
  - `RB7-O13 a no-show on a decided fixture is refused NO_SHOW_ALREADY_SETTLED`
  - `RB7-O13 deleting the stage removes its absences`
  - `RB7-O13 another org cannot read or write a fixture's absences (RLS)`
- [ ] **Step 2: Red** (`relation "fixture_absences" does not exist`).
- [ ] **Step 3: Implement.** Apply via `$S up --label w7a`. Re-check the migration number (all origin branches) right before the commit.
- [ ] **Step 4: E2E + smoke.** `test.describe("W7a T7 no-show")`, API-shaped: POST → 200; the fixture reads `forfeited`. Smoke **+1**.
- [ ] **Step 5: Green.** `VERIFY-WEB t7 src/server/usecases/__tests__/americano-no-show.test.ts src/server/__tests__/rls-coverage.test.ts src/server/api-v1/__tests__/openapi-coverage.test.ts src/lib/__tests__/scrub-request-body.test.ts`; `VERIFY-RULES`; tsc; lint; `openapi:gen`.
- [ ] **Step 6: Mutate** (one at a time): seated check → `true` ⇒ not-seated; terminal check deleted ⇒ already-settled; `"both"` → first side ⇒ both-pairs; rows written before the forfeit ⇒ refused-forfeit; RLS org predicate → `true` ⇒ RLS.
- [ ] **Step 7: Commit** `feat(w7a): V574 per-player absent mark on a fixture and the americano no-show writer (RB7-O13)`; body: **"Data changes: V574, new empty table; no backfill"**.

R27: second call replaces; empty 400; after a withdrawal the fixture is expunged first → 409; another sport: forfeit is sport-independent — any sport refusing a pre-start forfeit (Task 1 obs. 2) goes to the owner. The "undone → unread" proof is on the real loader in Task 9.

## Task 8: The standings function — counted results, credits, byes, the one order, the one terminal set [critical] (`implementer.md` / `reviewer.md`)

**Rules:** RB7-L1–L5, L4a, L8, B5, B7, B8 (data), B10 (table half), E11, E15, O1, O3, T3. Pure; no DB.

**Files:** Create `lib/americano-standings.ts`. Add `PAIR_ROUND_TERMINAL_STATUSES` to `lib/fixture-status.ts` and register it in `status-set-ledger.ts`. Test: `lib/__tests__/americano-standings.test.ts`.

**Interfaces:**
- Consumes: `AmericanoSettings` (Task 6).
- Produces:
  - `export const PAIR_ROUND_TERMINAL_STATUSES: readonly string[]` (`decided`, `finalized`, `forfeited`, `abandoned`, `cancelled`)
  - `export interface StandingsSide { entrant_id: string; persons: readonly string[]; score: number | null }`
  - `export interface StandingsFixture { id: string; round_no: number; created_at: string; status: string; expunged: boolean; home: StandingsSide; away: StandingsSide; forfeit_by: string | null; absent: readonly string[] }`
  - `export interface StandingsPerson { person_id: string; name: string; active: boolean; joined_at: string }`
  - `export interface StandingsRow { person_id: string; name: string; place: number; shared: boolean; points: number; credit: number; total: number; diff: number; won: number; games: number; byes: number; credits: number }`
  - `export function americanoStandings(persons: readonly StandingsPerson[], fixtures: readonly StandingsFixture[], settings: AmericanoSettings): StandingsRow[]` (display order)
  - `export function roundIsTerminal(fixtures: readonly Pick<StandingsFixture, "round_no" | "status">[], round: number): boolean`
  - `export const TIE_LINE_KEY = "americano.tieLine"`

- [ ] **Step 1: Failing tests** — every expected row hand-worked from "The rules stated once", never from the function:
  - `RB7-E11 no counted match: every person at 0, all share place 1, the table is not empty` (8 persons → 8 rows at place 1). `// differential: today []`.
  - `RB7-L3 decided and finalized count; scheduled, in_play and needs_decision do not; expunged counts and credits nothing`.
  - `RB7-L1 points, then diff, then won` — one case per rung, each where the right order differs from by-name **and** by-person-id (L8); the won rung uses a 15–15 level game (T3).
  - `RB7-L4 a full tie shares the place: 2=, 2=, 4; displayed by name within`; `RB7-L5 head-to-head never separates a tie`.
  - `RB7-B5 own average` — five persons, one court; the sitter has 0 games, credit 0 (rulebook §12); after round 2 where they score 21, credit 21. `RB7-B5 byeCredit none: credit 0`.
  - `RB7-L4a an own-average credit is ranked and shown to one decimal` (21/2 → 10.5; 10.5 ranks above 10 and below 11).
  - `RB7-O1 a forfeit with one absentee: the absentee gets nothing, the other three one credit and no win`; `RB7-O1 a forfeit without absence rows: the forfeiting pair absent, the other pair credited`; `RB7-O1 a double walkover credits nobody`.
  - `RB7-O3 an ordinary abandon (game-out): all four credited, no game, no win`.
  - `RB7-E15 a cancelled court is terminal, not a sit-out, and credits no one` (its four seated persons get no bye, no credit, no game; `roundIsTerminal` true).
  - `RB7-B7 a person who joined after round 2 was drawn has no bye in rounds 1–2`; `RB7-B10 a credit is not a game in the average`.
  - Property: `byeCredit: none` and no off-script fixture ⇒ `total === points` and Σ`diff` = 0; ≥ 50 generated sessions, count asserted.
- [ ] **Step 2: Red** (import missing).
- [ ] **Step 3: Implement.** `place` = 1 + rows strictly better; totals compared after rounding.
- [ ] **Step 4: Green.** `VERIFY-WEB t8 src/lib/__tests__/americano-standings.test.ts src/lib/__tests__/status-set-sweep.test.ts`; `VERIFY-RULES`; tsc; lint.
- [ ] **Step 5: Mutate** (one at a time): drop diff rung ⇒ L1 rung 2; drop won rung ⇒ rung 3; level → win ⇒ T3; `cancelled` out of the set ⇒ E15; cancelled seats counted as byes ⇒ E15; credit as a game ⇒ B10; join-time clause dropped ⇒ B7; place by row index ⇒ L4; rounding to whole ⇒ L4a.
- [ ] **Step 6: Commit** `feat(w7a): one americano/mexicano standings function — points with bye credit, diff, won, shared place (RB7-L1–L5, L4a, B5, B10, E11, E15, O1, O3)`.

Four types: unit here; E2E = Task 11 through Task 9; smoke = Task 9's +1; regression = E11 differential. R27: second call pure; empty = E11; withdrawal = B7/O10; another sport = Task 9's sweep.

## Task 9: One predicate wired — loader, view, carry-over, mexicano draw, Finish's open count; mexicano never blocks and has no cap [critical] (`implementer.md` / `reviewer.md`)

**Rules:** RB7-L3 (both halves), O1, O3, O4, O13 (reader), E7, L1 (carry-over), M5 (no cap). **Gaps:** FX-G11 partial (`S/generators.ts:139-144`); the mexicano cap (`:145`, in the mexicano-only branch); draw query ≠ leaderboard (`S/generators.ts:146-156` vs `U/americano.ts:47-61`); ties by name (`U/americano.ts:61`); a second "open" reading — `E/stage-open-count.ts:12-40` holds a no-result abandon open (Task 1 obs. 12), so Complete would refuse a round the door calls finished.

**Files:** Modify `U/americano.ts` (`personalPointsLeaderboard` → `loadAmericanoStandings`; view `leaderboard: StandingsRow[]` plus `settings`), `S/carry-over.ts:239-255`, `S/generators.ts:137-164`, `E/stage-finals.ts` (`unsettledCount`'s americano kind reads `PAIR_ROUND_TERMINAL_STATUSES`: an abandon is settled for americano), `openapi.ts:557`. Test: `U/__tests__/americano-standings-db.test.ts`; extend `withdrawal-americano.test.ts`; `src/server/engine-db/__tests__/` (the existing `stageOpenCount` test file, found by `grep -a -rln stageOpenCount apps/web/src/server`).

**Interfaces:**
- Consumes: `americanoStandings`, `roundIsTerminal`, `PAIR_ROUND_TERMINAL_STATUSES` (8); `americanoSettingsOf` (6); `fixture_absences` (7); `hasActiveAbandonSql` (`E/recorded-abandon.ts:33`).
- Produces: `export async function loadAmericanoStandings(tx: Tx, stageId: string): Promise<StandingsRow[]>` — one read of fixtures (`created_at`, status, scores, the forfeit's `by` from the ledger, absences only for `forfeited`, expunged), persons and settings. `AmericanoView = { stage_id; mode; settings: AmericanoSettings; rounds: AmericanoRound[]; leaderboard: StandingsRow[] }`. Draw input = `players.map(p => ({ playerId: p, points: <total from the same rows> }))` (fractional legal at v11.2.0); the engine still splits ties inside its sort until PR B.

- [ ] **Step 1: Failing tests** (`it.skipIf(!HAS_DB)`, generic `score`, 8 persons):
  - `RB7-O4 a forfeited court does not block round three` (`// differential: today created 0`); `RB7-O4 a finalized court and an abandoned court each let the next round draw`; `RB7-E15 a cancelled court lets the next round draw`; `RB7-E7 a round where every match was forfeited or abandoned draws the next round normally`.
  - `RB7-M5 mexicano is open-ended: round 8 draws on a stage stored with rounds 7` (`// differential: today 0`).
  - `RB7-O3 after a game-out abandon the round counts as settled for stageOpenCount and Complete` (`// differential: today open 1, refused`).
  - `RB7-L3 the draw and the table count the same results: a finalized match moves both` (draw-input points = table `total`).
  - Real seam (class 1): `RB7-O1 a no-show recorded through the route: absentee 0, partner and opponents credited, on the table and in the draw input`; `RB7-O3 the organiser's Abandon (game-out) credits all four on the table`; `RB7-O13 a no-show undone to scheduled leaves its absence rows unread`.
  - `RB7-L1 the carry-over seeds the next stage in the table's order, shared place split by name, withdrawn players not seeded` (RF 1); `RB7-E11 the view after Generate lists every player at 0`; `RB7-O10 a withdrawn player's played points stand and they are never re-seated` (extends `withdrawal-americano.test.ts`).
  - `RB7-L3 the counted predicate is sport-independent` — `forEachSport` over sports offered americano (`templatesForSport` + engine kinds, as the tripwire's `offeredAmericano`); a forfeit and a finalize each move the table; checked ≥ 5; non-generic points stay 0 until PR B (said in the message).
- [ ] **Step 2: Red.**
- [ ] **Step 3: Implement.** The wait at `:144` becomes `roundIsTerminal` over the highest round; **delete `:145`** (mexicano-only branch); delete the `:146-156` query for `loadAmericanoStandings`; delete `personalPointsLeaderboard` (`americanoPlacementTables` maps `person_id` and skips non-active entrants); `unsettledCount`'s americano kind settles a no-result abandon via the shared set (other kinds unchanged); `grep -a -rn personalPointsLeaderboard apps/web` prints nothing.
- [ ] **Step 4: Smoke + E2E.** Smoke **+1**: `GET …/americano` → `leaderboard[0]` has `diff`, `won`, `byes`; `settings.byeCredit === "average"`. E2E: Task 11's table describe.
- [ ] **Step 5: Green.** `VERIFY-WEB t9 src/server/usecases/__tests__/americano-standings-db.test.ts src/server/usecases/__tests__/withdrawal-americano.test.ts src/server/usecases/__tests__/americano-truth.test.ts src/lib/__tests__/americano-standings.test.ts src/server/api-v1/__tests__/openapi-coverage.test.ts` plus every reader of `americanoPlacementTables`, `stageOpenCount` and `unsettledCount` (`grep -a -rln`); `VERIFY-RULES`; tsc; lint; `openapi:gen`.
- [ ] **Step 6: Mutate** (one at a time): restore `f.status !== "decided"` at `:144` ⇒ O4; restore `:145` ⇒ M5 open-ended; restore `status = 'decided'` in the draw read ⇒ L3 parity; absences read regardless of status ⇒ O13 unread; americano's abandon left open in `unsettledCount` ⇒ O3 settled; withdrawn entrants seeded ⇒ L1.
- [ ] **Step 7: Commit** `fix(w7a): mexicano never blocks on a terminal court and has no round cap; the table, the draw and Finish read one terminal set (RB7-O4, L3, E7, M5; FX-G11)`.

R27: second Generate waits (Task 10 names it); empty = E11; withdrawal = O10, L1; another sport = the sweep.

## Task 10: The door, server side — `POST /stages/{id}/next-round`, named refusals, no auto-complete, E1/E2, Add-match copy [critical] (`implementer.md` / `reviewer.md`)

**Rules:** RB7-M5 (door, auto-progress), M6, M7, M8, E1, E2, E3, E5, E6, O3/E15 (door and Finish agree). Open-endedness is Task 9's (cited). **Gaps:** D2 (`S/generators.ts:136-164`, `summaries.ts:283-307`, `desk/stage-rail.tsx:231-241`, `S/ad-hoc.ts:265-266`); E1 silent empty draw (`generators.ts:109`); auto-advance completes a mexicano after round 1 (`U/scoring.ts:1408-1434`, obs. 13).

**Files:** Modify `S/generators.ts`; `S/generate-tx.ts:555-556`; `S/generate.ts:54-77` (`GenerateOptions` gains a server-internal key — **not** in `GenerateStageInput`); `U/scoring.ts:1408-1434`; `S/ad-hoc.ts:265-266`; `lib/stage-card/summaries.ts:251-307`; `openapi.ts`; 4 `ui.json`. Create `app/api/v1/stages/[id]/next-round/route.ts`; `lib/americano-error.ts` (model `lib/ladder-error.ts:40-80`); `lib/americano-door.ts`. Test: `U/__tests__/mexicano-next-round.test.ts`; `lib/__tests__/stage-actions-mexicano.test.ts`; `lib/__tests__/americano-error.test.ts`.

**Interfaces:**
- `GenerateOptions.requireNextRound?: true` — set on a mexicano whose highest round is not terminal → `HttpError(409, …, "MEXICANO_ROUND_OPEN", { round, courts: number[] })`; set on a non-mexicano → 422 `STAGE_NOT_MEXICANO`; unset → today's `[]` (Start and other callers unchanged).
- Every americano/mexicano Generate with < 4 active individual players → 422 `STAGE_NOT_READY` `reason: "americano_too_few_players"`, `{ players }` (E1 at 0, E2, E5, E6); `courtCount` 0 → `reason: "americano_no_courts"` (E3).
- `export async function drawNextMexicanoRound(auth: AuthCtx, stageId: string): Promise<GenerateOutcome>` (`S/generate.ts`) = `generateStageFixtures(auth, stageId, { requireNextRound: true })`; route behind `requireResourceAuth(req, "stage", id, "write")`.
- `maybeAutoAdvance` returns before `completeStage` for `kind = 'americano'` with `config->>'mode' = 'mexicano'`.
- `S/ad-hoc.ts`: `HttpError(422, <mode English>, "AMERICANO_ADHOC_REFUSED", { mode })` — mexicano "Mexicano rounds are drawn with Draw next round, once every court of the round has finished."; americano "Every round of an americano is drawn when you generate it; a single match can't be added."
- `lib/americano-error.ts`: `export const AMERICANO_ERROR_CODES = ["MEXICANO_ROUND_OPEN", "STAGE_NOT_MEXICANO", "AMERICANO_ADHOC_REFUSED", "AMERICANO_SETTINGS_LOCKED", "AMERICANO_TIMED_NOT_YET", "NO_SHOW_NOT_AMERICANO", "NO_SHOW_ALREADY_SETTLED", "NO_SHOW_PERSON_NOT_SEATED", "PAIR_FORMAT_NEEDS_INDIVIDUALS", "PAIR_FORMAT_NEEDS_SCORE"] as const`; `export function americanoErrorMessage(err: unknown, msg: (k: MessageKey, v?: Record<string, unknown>) => string, fallback: MessageKey): string` — localises every code and both `STAGE_NOT_READY` reasons; never returns `err.message` for a coded error (R4).
- `summaries.ts`: `StageAction` gains `"draw_next"`; `StageActionInput.mexicano?: { drawable: boolean; openCourts: readonly number[] }` — present on a started stage with fixtures → primary `{ action: "draw_next", enabled: drawable }`, Complete secondary (enabled when nothing is open); absent → today's answer byte for byte.
- `lib/americano-door.ts`: `export function mexicanoDoor(fixtures: readonly { round_no: number | null; seq_in_round: number | null; status: string }[]): { drawable: boolean; openCourts: number[] }` (via `roundIsTerminal`, the same set as `stageOpenCount`).

- [ ] **Step 1: Failing tests.** DB (`it.skipIf(!HAS_DB)`):
  - `RB7-M5 after every court of round 1 is terminal, next-round draws round 2` (2 courts, 8 distinct persons) — `// differential: today no route`
  - `RB7-M6 next-round while court 2 is live is refused MEXICANO_ROUND_OPEN with courts [2]`
  - `RB7-M7 a second next-round for the same round is refused by name; the fixture count is unchanged`; `RB7-M7 two concurrent next-round presses draw one round` (RF 3)
  - `RB7-M5 with auto_progress on, a mexicano stays open after a round ends; Draw next round is offered` (RF 4; `// differential: today complete`); pin `RB7-M5 with auto_progress on, an americano still completes after its last round`
  - `RB7-O3 after a game-out abandon both Draw next round and Finish are offered`; `RB7-E15 after a cancelled court both Draw next round and Finish are offered` (RF 5)
  - `RB7-E1 Generate with no players is refused STAGE_NOT_READY americano_too_few_players, players 0, nothing written` (`// differential: today created 0`); `RB7-E2 Generate with 3 players is refused …, players 3`; `RB7-E3 Generate with courtCount 0 is refused americano_no_courts`
  - `RB7-E5 every player withdrawn: next-round is refused americano_too_few_players, players 0`; `RB7-E6 three active players remain: refused, players 3; Complete still succeeds`
  - `RB7-M8 Add match names the door on a mexicano and Generate on an americano` (`// differential: today no code`)
  - `RB7-M5 Generate without the option on an open round still answers created 0`
  
  Pure: `RB7-M5 stageActions offers Draw next round as the lead once the round is terminal`; `RB7-M6 stageActions disables Draw next round while any court is open, with those courts`; `RB7-M5 stageActions without mexicano input answers exactly as before` (the blog tripwire's input); `RB7-R4 americanoErrorMessage localises every code in four locales and never echoes the server's English` (10 × 4).
- [ ] **Step 2: Red** — missing route, auto-advance completes, E1 creates 0: each DB test fails for its stated reason.
- [ ] **Step 3: Implement.** The door runs inside Generate's transaction and `division:` lock (`S/generate-tx.ts:353`): check and insert are atomic.
- [ ] **Step 4: E2E + smoke.** `test.describe("W7a T10 next round")` over `request`: decide round 1 → next-round 200 `created: 2` → again → 409. Smoke **+2**.
- [ ] **Step 5: Green.** Add the existing `stageActions` and `maybeAutoAdvance` tests (`grep -a -rln "stageActions(\|maybeAutoAdvance" apps/web/src`) to `VERIFY-WEB t10 src/server/usecases/__tests__/mexicano-next-round.test.ts src/lib/__tests__/stage-actions-mexicano.test.ts src/lib/__tests__/americano-error.test.ts src/blog/__tests__/blog-held-posts.test.ts src/server/api-v1/__tests__/openapi-coverage.test.ts src/lib/__tests__/scrub-query-credentials.test.ts`. The tripwire is still **green** (the rail passes no input yet) — record it. `VERIFY-RULES`; tsc; lint; i18n; `openapi:gen`.
- [ ] **Step 6: Mutate:** refusal → `return []` ⇒ M6/M7; auto-advance exemption deleted ⇒ M5 auto-progress; `drawable` forced true ⇒ pure M6; `mexicanoDoor` with its own list lacking `abandoned` ⇒ O3 both-doors; E1 guard → `return []` ⇒ E1; lock removed ⇒ concurrency (green → record why).
- [ ] **Step 7: Commit** `feat(w7a): the mexicano Draw next round door, server side — named refusals, only Finish ends a session, Add-match names the door (RB7-M5–M8, E1–E3, E5, E6)`.

R27: second call = M7; empty = E1/E5; withdrawal = E5/E6; another sport = badminton mexicano decided by forfeit.

---

## Task 11: The screens — door, table, settings, no-show, builder guidance [standard] (`implementer-sonnet.md` + `frontend-design:frontend-design` / `reviewer-sonnet.md`)

**Rules:** RB7-M5, M6, B4, B8, L4a, L7, O1 (action), R4, S5 and R1 (builder offer). **Blocked on `$S/r24-picks.md`**; build the owner's picks, not Task 2's candidates.

**Files:** Modify `desk/stage-rail.tsx:145-149,220-249,366,531-700` (`onAct` union gains `"draw_next"`; for a mexicano stage pass `mexicano: mexicanoDoor(fixtures)` from the panel's fixture list, threaded as a prop — `stageRailActions` receives counts only today; render `draw_next` as `stage-draw-next`; tap → `POST …/next-round`, reload; reason from `MEXICANO_ROUND_OPEN`'s courts); `stages-panel.tsx:1905-1910`; `americano-panel.tsx` (columns, tie line, credit mark, shared places, settings, no-show per pick; every catch via `americanoErrorMessage`; **`scoreMatch` untouched**); `lib/division-builder/model.ts:149` and callers `components/v2/division-builder.tsx:146`, `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/page.tsx:845` (pick 5); 4 `ui.json`. Create `e2e/mobile/w7-americano.spec.ts`; extend the desktop spec.

**Interfaces:** Consumes `mexicanoDoor`, `stageActions`, `americanoErrorMessage` (10); `AmericanoView` (9); `PATCH /stages/{id}` (6); `POST /fixtures/{id}/no-show` (7); `pairFormatNeedsScore`, `pairFormatRefusal` (3). Produces `divisionFormatOffer(sportOffer: readonly string[], divisionKinds: readonly string[], refusal?: { needsScore: boolean }): string[]` — or, if pick 5 is (A), an offer that keeps the cards and returns a disabled reason; the default keeps every other caller. Testids `stage-draw-next`, `americano-tie-line`, `americano-row-<person_id>`, `americano-settings`, `americano-no-show-<fixture_id>`.

- [ ] **Step 1: Failing render tests** (class-free, as `load-failure-translated-at-render.test.tsx`). `components/v2/__tests__/americano-panel-w7.test.tsx`: `RB7-L7 the tie line is printed under the table`; `RB7-L4 shared places render as "2="`; `RB7-B8 a credited total shows "incl. 10.5 avg"`; `RB7-L4a a total with no credit shows no decimal; one with a credit shows .5`; `RB7-B4 the settings show own average and play the game out on a new stage, and are read-only once started` (class 19); `RB7-R4 a refused no-show shows the localised sentence, not the server's English`. `desk/__tests__/stage-rail.test.tsx`: `RB7-M5 the rail renders Draw next round for a terminal mexicano round`; `RB7-M6 the rail disables Draw next round with the open courts named`. Builder (pick 5): `RB7-S5 the builder shows the americano guidance for a generic Win/Loss division`; `RB7-R1 the builder offers no usable americano for a team-only division`. Regression: Swiss still renders `stage-generate` (`stages-panel-swiss-pairing.test.tsx`).
- [ ] **Step 2: Red.**
- [ ] **Step 3: Implement** per the picks, 4 locales.
- [ ] **Step 4: E2E.** Desktop: generic mexicano of 8, score round 1 in the panel → door enables → tap → round 2 appears; the table shows Diff/Won/Byes and the tie line. Mobile (320–834): the same, no horizontal scroll; open folded controls before asserting (class 22); every overflow is the reachable kind (class 23). Specs riding the dispatch: `grep -a -rn 'americano\|stage-generate\|stage-complete' apps/web/e2e` (at least `e2e/formats.spec.ts:487-525`, `e2e/format-templates.spec.ts`). Smoke **+1**: page HTML holds `data-testid="stage-draw-next"` (anchor on `="`).
- [ ] **Step 5: Screens** — rail, panel before/after round 1, settings, no-show, builder line, at 1280/768/320 beside Task 1's set on `:8765`; verdicts in `$S/verdicts.md`.
- [ ] **Step 6: Green.** `VERIFY-WEB t11 src/components/v2/__tests__/americano-panel-w7.test.tsx src/components/v2/desk/__tests__/stage-rail.test.tsx src/components/v2/__tests__/stages-panel-swiss-pairing.test.tsx src/components/v2/__tests__/load-failure-translated-at-render.test.tsx src/blog/__tests__/blog-held-posts.test.ts` plus the builder model test (`grep -a -rln divisionFormatOffer apps/web/src`). **The D2 tripwire legs (`:61`, `:69`) may now be red — by design; record which, leave them for Task 13.** `VERIFY-RULES`; tsc; lint; i18n.
- [ ] **Step 7: Mutate:** rail's `mexicano:` argument deleted ⇒ M5 render; tie line removed ⇒ L7; `needsScore` not passed ⇒ S5 builder.
- [ ] **Step 8: Commit** `feat(w7a): the mexicano door, the ranked table with its tie line, session settings, no-show and builder guidance on screen (RB7-M5, M6, L4a, L7, B4, B8)`.

R27: second tap = M7 sentence; empty = E1/E5 sentence; withdrawal = row stays (O10); another sport = badminton in the mobile spec.

## Task 12: The placement sweep takes americano and mexicano (`EXCLUDED_COUNT` 3 → 1) [standard] (`implementer-sonnet.md` / `reviewer-sonnet.md`)

**Rules:** RB7-A9 (PR B re-proves on the new generator), M9, E12. **Pinned** (`U/__tests__/template-placement-sweep.test.ts`): `:97-104` (`EXCLUDED`, `EXCLUDED_COUNT = 3`), `:109` (`FIELDS = [3, 5, 8]`), `:340-494` (sweep), `:681-686` (scope pin). Test-only.

- [ ] **Step 1:** Remove `americano` and `mexicano` from `EXCLUDED`; `EXCLUDED_COUNT = 1` in the same commit (`ladder` stays, naming W7b).
- [ ] **Step 2: Americano** on the league's path: Generate → Auto-schedule BUILD + apply → every played row holds a time **and** a court (never `holdsSlot`'s OR); a sit-out has no row. **Rows = c\* × R**, c\* = min(c, ⌊n/4⌋) (rulebook `:36`; one fixture per court per round, `generators.ts:174-179`): with `courtCount: 2`, field 5 → c\* = 1, field 8 → c\* = 2. Field 3 and any team-only sport land in "gates refused by name" with the code asserted (`STAGE_NOT_READY americano_too_few_players` / `PAIR_FORMAT_NEEDS_INDIVIDUALS`). Literal title per format: `RB7-A9 americano: every played row holds a time and a court; a sit-out is no row`.
- [ ] **Step 3: Mexicano per press** — `RB7-M9 each press places its own round; no later round exists to place`: Generate → BUILD + apply → round 1 placed (c\* rows), no round-2 row; decide round 1 (the sweep's result helper; where a sport cannot score, `core.forfeit` `walkover`, terminal after Task 9); `drawNextMexicanoRound` → BUILD + apply → round 2 placed, round 1 untouched; stop after 2 presses. Anti-vacuity: 2 presses per (sport, field); pairs checked > 0.
- [ ] **Step 4: Verify.** `VERIFY-WEB t12 src/server/usecases/__tests__/template-placement-sweep.test.ts`; `VERIFY-RULES`.
- [ ] **Step 5: Mutate:** count kept at 3 ⇒ scope pin; per-press placement skipped ⇒ M9.
- [ ] **Step 6: Commit** `test(w7a): the placement sweep proves americano (every row timed and on a court) and mexicano (one round a press) — EXCLUDED_COUNT 3 → 1 (RB7-A9, M9)`.

Four types: unit = the sweep; E2E n/a (screens unchanged; Task 14 Auto-schedules once); smoke n/a; regression = the sweep.

## Task 13: Help and blog follow the product; the D2 tripwire; the blog hand-off [standard] (`implementer-sonnet.md` / `reviewer-sonnet.md`; load `.claude/skills/docs-follow-product/SKILL.md`)

**Files:** Create `apps/web/content/help/divisions/americano-and-mexicano.md` (+ slug in `src/lib/help.ts:85-92`): the door and that only Finish ends a mexicano (auto-progress included), order and tie line, the one-decimal bye credit and its lock, no-show/abandon credits, a cancelled court, what is refused and what to choose instead — as the product is after this PR (score boxes work only in "any other sport" until PR B; skill §D). Edit `help/divisions/add-a-match.md` (rounds are drawn, not added); check `help/scoring/basics.md:53` against O3. Edit `src/blog/__tests__/blog-held-posts.test.ts:61-76` (delete the two D2 tests per its header; keep D1 `:47` and held slugs `:78` — post #23 is the blog session's to release). Checked, unchanged: `lifecycle.md:33`, `billing/plans.md:56`, `billing/event-pass.md:25`, `format-demo-config.ts:15-18`, `en/marketing.json`.

- [ ] **Step 1: Tripwire before editing.** `VERIFY-WEB t13-trip src/blog/__tests__/blog-held-posts.test.ts`; record which D2 legs are red. Neither red = its documented blind spot (a new input); record it. Deletion proceeds either way (Tasks 10–11 prove the fix).
- [ ] **Step 2: Replace.** Delete both D2 tests; rewrite the header's D2 paragraph to "fixed by W7a PR A; post #23 handed to the blog session". Add `RB7-M5 the stage rail passes a mexicano door to stageActions` (reads the rail source for `mexicano:`; exactly 1 call).
- [ ] **Step 3:** Write the help page, the add-a-match line, the `basics.md` fix.
- [ ] **Step 4: Sweeps.** Help (DB): `cd $WT/apps/web && npx vitest run --reporter=json --outputFile=$S/help-sweeps.json src/lib/__tests__/help- src/server/__tests__/help- src/app/help/__tests__ src/server/__tests__/blog-help-links` (pending 0). Blog: `DATABASE_URL= npx vitest run --reporter=json --outputFile=$S/blog-sweeps.json src/blog/__tests__ src/server/__tests__/blog- src/app/blog/__tests__` (pending 2). No golden moves: `grep -a -rl americano apps/web/src/blog/examples` prints nothing.
- [ ] **Step 5: Hand-off** to the blog session (`home`), in `$S/handover-blog.md` and quoted in the PR — a recommendation with reasons, never an owner ruling (class 17):
  > "D2 is fixed by W7a PR A (#N): a mexicano now has Draw next round and Finish, only Finish ends it, it never stops on a forfeited/abandoned/finalized/cancelled court, and it ranks points → point difference → matches won → shared place, with an organiser-set bye credit shown to one decimal. Post #23 (`how-mexicano-works`) can be re-proved against it; its draft is at `6d6a8322b9^`. Pairing is still the engine's 1+4 v 2+3 with ties by person id; repeat-avoidance and lowest-placed-sits (326) land in PR B, so any such claim waits. Post #22 waits on D1 (PR B)."
- [ ] **Step 6: Commit** `docs(w7a): help for americano and mexicano; the D2 blog tripwire retired, post #23 handed to the blog session`.

Four types: unit = sweeps + replacement assertion; E2E n/a (help sweeps' DB halves run); smoke n/a; regression = the replacement assertion.

## Task 14: Walkthrough, e2e and smoke made whole, final screens, truth run again [standard] (`implementer-sonnet.md` / `reviewer-sonnet.md`)

**Files:** Create `apps/web/e2e/walkthrough/w7-mexicano-organiser.spec.ts` (read `e2e/walkthrough/README.md`; model `w6-double-elim-organiser.spec.ts`). Finish the desktop spec, the mobile spec, `w7AmericanoA.ts`.

- [ ] **Step 1: Walkthrough**, one organiser at desktop, auto-progress **on**; each step asserts what the screen says, never a row count alone: (1) build a generic Score mexicano of 9 — the Win/Loss guidance seen first; (2) settings open at own average / play the game out; (3) Generate, Auto-schedule; (4) score round 1 in the panel, one court a no-show — the stage stays open, the table shows the credit mark (one decimal) and tie line; (5) Draw next round; (6) tap Draw while a court is live — the reason names it; finish it; draw round 3; (7) Finish — stage completes. Second path: a football division's Format step offers no usable americano; the API create is refused with the sentence. Budget = taps × the pad's `HOLD_MS` (class 20).
- [ ] **Step 2: Files whole.** Every describe from Tasks 3, 5, 6, 7, 10, 11 present; serial only where module state is shared (say which); no `test.skip`.
- [ ] **Step 3: Smoke.** `SMOKE_ONLY=w7AmericanoA npm run test:smoke` against `$S rebuild --label w7a`: `EXPECTED_CHECKS` = **10** (T3 +2, T5 +1, T6 +1, T7 +1, T9 +1, T10 +2, T11 +1, plus +1 here: auto-progress on, round 1 decided, stage still `active`); zero fails; raw counts pasted.
- [ ] **Step 4: Final screens** at 1280/768/320 beside Task 1's set, with verdicts; no horizontal scroll.
- [ ] **Step 5: Truth run again.** Re-run Task 1 Step 1's rows, cell by cell: **nothing previously ✅ or ⛔ is red** (ruling 19); the 10 C9 cells read ⛔; every remaining ❌ is PR B's (D1 per sport), named with its owner. Re-run `VERIFY-WEB t14-truth src/server/usecases/__tests__/americano-truth.test.ts`; before/after into `$S/truth-after.md`.
- [ ] **Step 6: Commit** `test(w7a): the mexicano organiser walkthrough; e2e, mobile and smoke for app PR A`.

## Task 15: Whole-PR review (never skipped) [critical] (`reviewer.md`, Opus)

- [ ] **Step 1: Branch gate (scoped).** `VERIFY-WEB t15` over the union of every task's file list (written to `$S/t15-files.txt`, passed verbatim, never empty); `VERIFY-MATRIX` over Task 4's files; `VERIFY-RULES`; **RB7 title check**: run `testTitles` + `hasToken` (`scripts/lib/rules-reference.ts:226-282`) over the changed test files for every id in "RB7 rows this PR proves" — any id without a literal-title test fails; tsc (`apps/web`, `tools/matrix`); lint not risen; `pnpm i18n:check`; `git diff main --stat -- openapi/` shows only Tasks 3, 6, 7, 9, 10's routes and summaries; the status-set sweep. Raw counts pasted; `.testResults[].name` under `$WT`.
- [ ] **Step 2: Review** the diff against `main`, this plan, design §5.1 (win_loss), §5.3, §5.5–§5.8, §6.2, rulebook §2, §5, §7–§9, §11 and rows E15, L4a. Findings to `/Users/ashokhein/github/seazn.club/.superpowers/sdd/2026-12-03-w7a/app-a-review.md`. By name: (a) inert seam — every absence row, setting and standings field has a real producer and consumer, the screen included; (b) one predicate — no reader still sums `state.score` over `decided` only, orders by name, or keeps its own terminal list beside `PAIR_ROUND_TERMINAL_STATUSES`; (c) R27 answered in writing per task; (d) nothing needs engine > 11.2.0; (e) every equivalent mutant really is; (f) D1 tripwire green, `scoreMatch` untouched; (g) each Review Focus line has its test; (h) every lock named matches the one the competing writer takes.
- [ ] **Step 3:** The owning task's implementer class fixes each finding; re-review; re-run Step 1.

## Task 16: PR, `_INDEX.md`, hand-overs — orchestrator

- [ ] **Step 1: `_INDEX.md`** (append only): the W7 row "W7a app PR A open"; "False premises found (W7)" — every premise below confirmed, every gap Task 1 struck; each proved RB7 row as "proved by `<file>` (PR A)", the rest "awaiting proof (PR B / W7b)" (E13 → PR B) (design §12, no side file).
- [ ] **Step 2: PR body** (`mattpocock-skills:pr`; docs-follow-product checklist): R27 line; "Behaviour changes outside americano" (carry-over order; an americano no-result abandon now settled for Complete; auto-progress no longer completes a mexicano; the template door refuses before the paid gate); R24 picks; pinned/mutation/equivalent-mutant lines; truth tables (1, 14); **"Data changes: V574 (new empty table); no backfill"**; census; help/blog lines; "Found, not fixed"; the one planner's call (the bye/join-time predicate).
- [ ] **Step 3: Hand-over to PR B** (`$S/handover-app-b.md`): swap `americanoStandings` behind a parity test (Task 8 cases = corpus); the per-sport table plugs into `loadAmericanoStandings`' score read; lift `AMERICANO_TIMED_NOT_YET` at every door with O2 and `core.time_called` (323); seating (326) sits behind `requireNextRound`; late-arrival redraw agrees with B7's join-time predicate; E13; re-prove americano placement; PR B's migration is V575.
- [ ] **Step 4:** Push, open the PR (smoke CI runs on it), `gh workflow run e2e.yml --ref feat/w7a-americano-app-a -f pr=<N>` — judge whole files: the 3 new specs, the walkthrough, Task 11's list, all of `e2e/mobile/`. Send Task 13's note to the blog session. Hand back; do not wait on CI.

## Task 17: The CI fix round (budgeted: one) — the owning class (`[critical]` → `implementer.md` / `reviewer.md`, else `*-sonnet.md`)

- [ ] **Step 1: Triage** the PR's CI and the e2e dispatch, CI-only guards first; classify each red environment-first (seazn-local-env §5, class 14), then defect.
- [ ] **Step 2: Fix** in one implementer pass, one commit per cause (`fix(w7a): CI — <cause>`), each with the local test that would have caught it where one can. A serial e2e red count is a floor: re-dispatch until a full pass completes.
- [ ] **Step 3: Re-gate** the touched tasks' scoped gates, then the owning class's reviewer. A second round is not budgeted: the orchestrator records why in `_INDEX.md` before starting one.

---

## RB7 rows this PR proves

| RB7 row | Proved by | Task |
|---|---|---|
| E1, E2, E3, E5, E6, M5 (door, auto-progress)–M8, O3/E15 (door + Finish) | `mexicano-next-round.test.ts`, `stage-actions-mexicano.test.ts`, `stage-rail.test.tsx` | 10, 11 |
| E7, O4, L3 (both halves), L1 (carry-over), M5 (no cap), O1/O3/O13 (real seam) | `americano-standings-db.test.ts` | 9 |
| E11 | `americano-standings.test.ts`, `americano-standings-db.test.ts` | 8, 9 |
| E12 | each sweep's count | 3, 4, 8, 9, 12 |
| L1–L5, L4a, L8, B5, B7, B10 (table), O1, O3, E15 | `americano-standings.test.ts` | 8 |
| L4a (render), L7, B8 | `americano-panel-w7.test.tsx` | 11 |
| B4, T1 (store; refused at every door) | `americano-settings.test.ts` (both) | 6 |
| O13 (writer) | `americano-no-show.test.ts` | 7 |
| O10, O11 | `americano-truth.test.ts`, `withdrawal-americano.test.ts` | 1, 9 |
| M9, A9 (re-proved in PR B) | `template-placement-sweep.test.ts` | 12 |
| R1, R2, R4, S5 (= R3) | `pair-format-refusals.test.ts`, `pair-format-rule.test.ts`, `americano-error.test.ts` | 3, 10 |
| R5, R6 (americano; refusal before gate at every door) | `americano-denied-state.test.ts` | 5 |
| R8 | `tools/matrix/__tests__/applicability.test.ts` | 4 |

## Premises found false while planning

Read on 91b69f6960 / engine v11.2.0 (13–18 from the plan review); each goes to `_INDEX.md` "False premises found (W7)" once confirmed.

1. **Mexicano also stops at a stored cap** (`S/generators.ts:145`; templates store `rounds: 7`, `format-templates.ts:283`). Task 9 deletes it.
2. **D2 is a door gap, not a server gap:** Generate already draws the next round over the API (no started refusal; `schedule_locked` is an explicit lock, `U/schedule/board.ts:96-103`).
3. **Generate's `return []` (`:144`) is relied on by every caller**, so the named M6/M7 refusal sits behind a server-internal option on a new route.
4. **The leaderboard has a second reader:** `americanoPlacementTables` (`S/carry-over.ts:239-255`) — the order change reaches qualification.
5. **A forfeit is by side** (`CoreForfeit {by: entrant | "both"}`, reasons `walkover|retired|disqualified|withdrew`, engine `types.ts:136`): a per-player no-show needs the V574 mark plus a `walkover`.
6. **Trap 3's files hold none of the cells** (`expect-77*.json`, `w2a-local-selection.json`; `expect-77-rekeys-evidence.json` holds judge abstains only). Re-record the catalogue, `…/format-matrix-prompts/truth-runs/plans.lock.json:38403-38442`, four count pins, the backlog.
7. **Template chess is latent at create, not play:** `americanoGen` re-checks chess at Generate (`:102-106`).
8. **Refusal reads the division's kinds, not the sport's** (Pairs badminton is refused too; `division-builder/model.ts:143-151`).
9. **A division can turn `win_loss` or Pairs/Teams after its americano exists** (`U/divisions/patch.ts:475-560`).
10. **The leaderboard has three defects:** query ≠ draw's; empty before a counted match (E11); ties by name (`:61`) vs the draw's person id (engine `americano.ts:94`).
11. **The blog D2 tripwire may stay green** (its documented blind spot: a new `stageActions` input); Task 13 retires it deliberately.
12. **Nearby DB suites use `describe.skipIf`**; new tests use `it.skipIf` (design §6.7); old files keep their shape.
13. **V568/V569 are held** by `origin/feat/per-sport-overlay-contract`; this PR takes V574 (V570 is on `origin/feat/cron-worker-db-gate`), PR B V575.
14. **`division:` does not serialise with a first start** (that takes `division-config:` SHARED, `append-event.ts:415-423`); the settings lock uses `division-config:` EXCLUSIVE.
15. **A second "open" reading exists:** `stageOpenCount` (`E/stage-open-count.ts:12-40`) holds a no-result abandon open; Task 9 makes door and Finish read one set.
16. **Auto-progress completes a mexicano after round 1** (`U/scoring.ts:1408-1434`); Task 10 exempts it.
17. **The template door asks the paid gate first** (`U/templates.ts:159-171`); Task 3 refuses before it.
18. **E1 is violated** (`generators.ts:109` silently draws nothing); **placement rows are c\* × R**, not 2c\* × R.

## Engine 12.0.0 hand-over (engine Task 11, 2026-12-04)

Engine **12.0.0** is released (https://github.com/seazn-club/seazn.club.engine/releases/tag/v12.0.0; engine PR #70,
release PR #71; `_INDEX.md` "W7a engine 12.0.0 — released (2026-12-04)").

- **Nothing to consume.** This PR stays on `^11.2.0` and uses no name from the engine plan's Interfaces block. Its
  `FOLD_EPOCH` move belongs to PR B's bump.
- **The leaderboard order is app-side until PR B** and must equal the engine's `compareAmericanoRows`: credited points
  in integer tenths, rounded half-up and ranked as shown (RB7-L4a, ruling 328), then point difference, then matches won,
  then a shared place. PR B swaps in `rankAmericano` behind a parity test (`americano-order-parity.test.ts`, PR B
  Task 6, with Task 8's cases as its corpus). That parity test lands in PR B, not here.
- **This PR's RB7 proofs are app proofs only.** The X-AM/X-MX rows were proved in engine PR #70; no engine row gains a
  proving path from this PR.

## Moved to PR B

- **Mexicano tie split by the draw seed, labelled (L6)** and **lowest-placed-sits among tied sit-outs (B6, OWNER 326).** Seating is inside the engine's `pairMexicanoRound` (`playerId.localeCompare`, `americano.ts:94`); PR A only passes the shared totals.
- **Rotation meaning of byes for the draw (B1, B9) and the provable rotation bar (A5a, 325).** PR A only counts byes and credits on the table.
- **Abandoned in timed mode (O2) and turning on timed rounds (T2–T7)** — needs `core.time_called` (323, engine 12.0.0). PR A stores the setting and refuses `timed` at every door.
- **E13** (americano below 4 present players: unplayed rounds cancelled, Complete allowed) — a redraw row.
- **Americano's placement proof on the whist generator.** PR A proves it on today's pivot generator.

## Open questions for the owner

None. Rulings 327 (RB7-E15) and 328 (RB7-L4a) answered both earlier questions.

## Self-review (2026-12-03, revised after plan review)

- **§6.2 / §6.7 coverage:** D2 + Add-match → 10, 11, 13; never blocks, no cap → 9; one predicate (table, draw, Finish) → 8–10; credits → 7–9; order, columns, tie line, one decimal → 8, 9, 11; settings, lock, timed off at every door, R24 → 2, 6, 11; refusals before the gate, evidence → 3–5; denied state, dead branch → 5; placement → 12; blog → 13; truth run → 1, 14; literal RB7 titles → 15.
- **Review fixes:** I1 → GC, 0, 7; I2 → rules, 8, 11; I3 → 6; I4 → 8–10; I5 → 10, 14; I6 → 3, 5; I7 → 9; I8 → 10; I9 → 12; I10 → 3, 11; I11 → 3; I12 → 6; I13 → 9 (Task 10's red step = missing route, auto-advance, E1). Minors M1–M14 taken.
- **Type flow:** 6 → 8, 9, 11; 8 → 9, 10, 11; 3 → 4, 11; 10 → 11, 12; 7 → 9, 11.
- **Proportion:** 18 tasks; 8 `[critical]` (3, 5–10, review 15).
