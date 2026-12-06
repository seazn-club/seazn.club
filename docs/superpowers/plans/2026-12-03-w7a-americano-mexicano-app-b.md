# W7a Americano / Mexicano — App PR B (bump to engine 12.0.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Written 2026-12-03** (revised the same day for ruling 329 and the plan review `.superpowers/sdd/2026-12-03-w7a/plan-review-app-b.md`) against seazn.club `origin/main` **91b69f6960** and engine **94f57e0**. Every `path:line` is "(pinned 2026-12-03)"; PR A rewrites several, so **Task 0 re-pins everything**. Code wins over plan; differences go to "Premises found false".

**Goal:** Move seazn.club onto engine **12.0.0** and ship the W7a behaviour that needs it (design §6.3): per-sport scoring through the panel, match length in the stage's rules with **no default or new variant** (307, 329; 324 withdrawn); whist / ruling-325 americano draws with even sit-outs (309, 310, 325); the mexicano draw (311, 313, 326); one comparator, credit to one decimal (328); timed rounds and `core.time_called` (312, 319, 323); late/early redraws (314); `americano-night` on one short set via stage rules (308 as amended by 329); the reference family, placement re-proof, `matrix:model`, help, blog and the D1 tripwire.

**Architecture:** **The bump commit (Task 2)** bumps every engine pin, moves every caller of a removed name, threads the time-called fact through every hand-built fold, and lands the guards and translations — no commit ships an engine power the app does not police (305(e)). **PR A's shape stays** (one loader, one standings function, one door); insides swap to `americanoPairPoints`, `rankAmericano`, `redrawAmericano` / `drawMexicanoRound`. **`americano_presence` (V575)** records join/leave rounds and the sit-out baseline (an in-place redraw defeats PR A's `created_at` bye predicate). **Redraws** = a pure planner + a driver, shaped like `roundrobin-reconcile`.

**Tech Stack:** TS7 / Node 26; non-standard Next.js (read `node_modules/next/dist/docs/` first); postgres.js, zod, vitest, Playwright (CI only); engine `^12.0.0`.

**Spec:** `docs/superpowers/specs/2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md` §6.3 (+ §5 with §5.1/§5.10 as amended by 329, §6.6, §6.7, §9–§12); rulebook `docs/superpowers/specs/2026-09-27-format-matrix-prompts/rulebook-W7-americano-mexicano-ladder.md` (every expected value); rulings 307–329 in `_INDEX.md` beside it (`grep -a` only); plans `docs/superpowers/plans/2026-12-03-w7a-americano-mexicano-{engine,app-a}.md`.

**Out of scope:** the ladder (W7b); everything PR A ships; the engine and capture repos (hand-offs only).

## Agents (ruling 322; design §5A; never override `model:` on a dispatch)

| Work | Implementer | Reviewer |
|---|---|---|
| `[critical]` (schema, points, order, credit, draw/rotation/redraw, a result-deciding event or its control, who may act) | `.claude/agents/implementer.md` (Opus) | `reviewer.md` |
| Reference family (R8) | `implementer.md`, never one that implemented another W7a task | `reviewer.md` |
| `[standard]` | `implementer-sonnet.md` | `reviewer-sonnet.md` |
| Re-pin; truth-run driving | `scout.md` (`model: "sonnet"`); `implementer-sonnet.md` | — |

Reviewers may escalate. Server dispatches cite `mattpocock-skills:codebase-design`, UI ones `frontend-design:frontend-design`. Each dispatch carries paths, acceptance (four test types), not-to-touch, the verify command, and "final message under 15 lines".

## Status by batch

⏳ B0 0–1 · B1 2 · B2 3 · B3 4–5 (D1, FX-G10, stage rules) · B4 6–8 (FX-G8/9/12, V575) · B5 9–10 (T1–T8) · B6 11–14 · B7 15–17.

**Order:** 2 before all; 4 → 5 → 10; 6 → 7 → 8 (shared `S/generators.ts`, `lib/americano-standings.ts`); 6 → 9 → 10; 7, 8 → 11; 4–10 → 12 → 14. **Task 3 may run beside 4–5** in `isolation: "worktree"` (disjoint files); every other app task runs alone. Batch reviews: `reviewer-sonnet.md` after B3; `reviewer.md` after B4 and B5.

---

## Global Constraints

- **Paths** are relative to `apps/web/src/` unless they start with `apps/`, `packages/`, `tools/`, `scripts/`, `db/` or `docs/`. `S/` = `server/usecases/stages/`; `U/` = `server/usecases/`.
- **MODULARIZATION (restate in every server dispatch):** read `apps/web/src/server/MODULARIZATION.md` first; `S/` is split — grep its `index.ts`, read only the module you need; a new or newly exported `S/` name gets its line in `S/index.ts`.
- **Worktree** `$WT` = `~/github/seazn.club-worktrees/w7a-app-b` (`feat/w7a-americano-app-b`); `$S` = `<scratchpad>/w7a-b-<task>/`. No `git stash`, no `git add -A`; `cd $WT/... &&` always; `grep -a` always.
- **Environment** only via the `seazn-local-env` skill: `E=~/.claude/skills/seazn-local-env/scripts/seazn-env.sh`; `$E up --label w7ab`; `eval "$($E env --label w7ab)"`; confirm `show data_directory` is yours. Server: `$E up --label w7ab --server`, `$E rebuild --label w7ab`; heavy work `$E heavy -- <cmd>`. **Never a bare `pnpm run build` / `next build`, in any dispatch.**
- **`VERIFY-WEB <name> <files…>`** = `cd $WT/apps/web && npx vitest run --reporter=json --outputFile=$S/<name>.json <files…>; echo EXIT=$?`, then `node -e 'const r=require(process.argv[1]);console.log(r.numPassedTests+"/"+r.numTotalTests+" pending="+r.numPendingTests+" failedSuites="+r.numFailedTestSuites);for(const t of r.testResults)console.log(t.status,t.name)' $S/<name>.json`. **Green** = `EXIT=0`, passed = total > 0, pending = 0 with `DATABASE_URL` set, `failedSuites=0`, every file under `$WT`. In file lists `$UT` = `src/server/usecases/__tests__`, `$LT` = `src/lib/__tests__`, `$CT` = `src/components/v2/__tests__` (shell variables; they expand to whole paths). Whole paths (never a prefix), never empty, never via `rtk` or `--root`. **`VERIFY-MATRIX` / `-REF` / `-SCHED` / `-BENCH`**: same, from `tools/matrix` / `packages/reference` / `packages/scheduler` / `tools/bench`. **`VERIFY-RULES`** = `cd $WT && ./node_modules/.bin/vitest run --reporter=json --outputFile=$S/rules.json scripts/__tests__/rules-reference.test.ts`, in every task's gate.
- **Scoped only** (never the full suite, gate, local e2e or `-g`). tsc via a temporary `tsconfig.changed.json` per touched package (Task 2: five — apps/web, packages/reference, packages/scheduler, tools/bench, tools/matrix); lint `rtk proxy npm run lint` (`✖ N` must not rise); e2e by CI dispatch only, whole files, all of `e2e/mobile/` after a UI change.
- **Generated:** strings → `dictionaries/{en,es,fr,nl}/ui.json`, then `pnpm i18n:gen-keys && pnpm i18n:check`; OpenAPI → `server/api-v1/openapi.ts`, `npm run openapi:gen`, both JSONs committed, `openapi-coverage.test.ts` in that VERIFY. Help and blog English only.
- **Migration: one, reserved V575** (`db/migration/deltas/V575__w7a_americano_presence.sql`, Task 7). `origin/main` tops at **V567**; `origin/feat/per-sport-overlay-contract` holds **V568, V569**; PR A takes **V570**. **Task 0, and Task 7 right before its commit, re-check every origin branch:** `git -C $WT fetch origin && for b in $(git -C $WT for-each-ref --format='%(refname)' refs/remotes/origin); do git -C $WT ls-tree --name-only "$b" db/migration/deltas/ | grep -a -E 'V5(6[8-9]|[7-9][0-9])__' | sed "s#^#$b #"; done | sort -u`. Taken → the next free number, everywhere.
- **Tests** (TEST-STRATEGY.md; `_RULES.md` R9, R13, R17, R25–R27): all four types per task, or say why one does not apply.
  - DB tests: **`it.skipIf(!HAS_DB)`, never `describe.skipIf`, never `dbIt`**. **Titles start with the rule id**, engine row first (`X-AM-9 RB7-S2 …`).
  - E2E: a `test.describe` per task in `apps/web/e2e/w7-americano-app-b.spec.ts`, phones in PR A's `e2e/mobile/w7-americano.spec.ts`. Smoke `scripts/smoke/suites/w7AmericanoB.ts` (wired: `main.ts`, `harness.ts`, `SELECTABLE_SUITES`), ends at **9**. Brainstorm before a new e2e/smoke file.
  - **Expected values** only from the rulebook (cite the row), the §12 table, the engine's declarations (`module.variants`, the stage-rule keys, `foldEpochOf`, `AMERICANO_MAX_PLAYERS`) or the test's own arithmetic over its scripted events — **never the code under test**. Each task names one `// differential: today X` or says "pin".
  - **Anti-vacuity (R25, E12):** every sweep asserts its exact count; zero checked fails. **R26:** `forEachSport` over `builtinModules`; the **offered set** is derived — `builtinModules.filter(m => templatesForSport(m.key, effectiveEntrantModel(m.entrantModel, null).kinds).some(t => t.key === "americano"))` (`blog-held-posts.test.ts:40-45`) — and asserted equal to the modules declaring `americano` (5).
  - **Mutation:** each new guard once, a named test goes red; covering guards one at a time; body line `mutation: <guard> → <test> red`. **R27** for every task that writes: second call, empty input, after withdrawal/void, another sport.
- **UI:** R24 — no UI step before the owner picks from Task 1's page (`$S/r24-picks.md`). Every changed screen at **1280, 768, 320**, no horizontal scroll, a verdict each; screenshots in `~/seazn-artifacts/w7a-app-b/`; `grep -a -rn '<testid>' apps/web/e2e` for each touched testid, those specs ride.
- **CI-only guards** (never local; Task 17 budgets one round): `scripts/check-vitest-collection.ts`; unit-shard share; `route-inventory.test.ts`; `scrub-query-credentials` / `scrub-request-body`; `scripts/check-plan-scrub.sh`; OpenAPI drift; i18n union drift and parity; `matrix:lock-check` / `matrix:single-sport --check`; `reference:boundary`; the root rules checker; `rls-coverage.test.ts`; the e2e dispatch.
- **PR:** R27 body line `Matrix rows: americano, mexicano × all (FOLD_EPOCH: carrom, generic, badminton, tabletennis, tennis)` (check with `pnpm matrix:pr-rows`). **Never touch:** the engine and capture repos; spec, rulebook, `_INDEX.md` rulings (append only); ladder code; `lib/pair-format-rule.ts` beyond Task 4's clause. Points go through the engine's strategy table, never an `if (sport === …)` chain. Conventional commits; body carries mutation, pin and "Data changes" lines and the session's attribution lines; never on `main`.

### The rules stated once (every task reads these)

- **Match length (S4, 329):** the division's sport and variant stand — **no default, no new variant**. A shorter match is set in the americano/mexicano **stage's rules** through the existing editor (`PUT /api/v1/stages/{id}/rules`); match-scope keys: badminton / table tennis `bestOf`, `setTo`; tennis `bestOf`, `set` (and `finalSet`); carrom `bestOf`, `gameTo`. `resolveFixtureCfg` merges them as for any stage.
- **Points (S2, S4, S8):** a counted fixture's sides bank `americanoPairPoints(module, state)` from `match_states.state`, summed over every game or set played (tennis: games). Never `state->'score'`, never an award score; a forfeit never counts (PR A). One reader for panel, table, draw and carry-over.
- **Counted (L3, O2):** `decided` / `finalized`; **in a timed session only**, also a started `abandoned` fixture at its recorded points (higher side wins, level is no win). A game-out `abandoned` fixture keeps PR A's credit (O3). `cancelled` counts nowhere, credits no one, is no sit-out (E15, 327).
- **Rotation (B1, B6, B7, B9, B10):** `byes` = seats withheld + credited sit-outs; `rotation` = `byes` + the stored `sit_out_baseline` (V575); Round r is missed iff `r < joined_before_round`. A missed round is neither a bye nor a credit.
- **History (A12, M4, O1, E15)** (**plan's call**): every drawn fixture of earlier rounds that is neither expunged nor **cancelled**, whatever its status. So a no-show pair is history, and a cancelled court's pair never is (the engine plan's "must know").
- **Order (L1–L5, L4a):** `rankAmericano` / `compareAmericanoRows` serve both the table and the draw; The app shows `pointsTenths` / `creditTenths` as given (328); A shared place is listed by name; `ByeCredit` is `"average" | "none"` on both sides, so there is no mapping.
- **Draw seed (A8, M1, L6):** `americanoDrawSeed(tx, stageId)` = `(await readStageDrawSeed(tx, stageId)) ?? swissDrawSeed(stageId)` (as in `S/cross-pool-draw.ts:38`). It is stored as `draw_seed` on `fixtures_generated`.
- **Redraw (O6, O8, O9, FX-G12)** (**plan's call**, design §5.7): only rounds with **no started fixture** are redrawn; Rows are updated in place by `am-r{r}-c{c}`, with new pair entrants and the slots kept; Added keys are inserted unslotted; dropped keys are deleted; A pair entrant left on no fixture is deleted in the same transaction; This is the `S/roundrobin-reconcile.ts` `patch` shape.
- **Redraw keeps the bye clock (PR A T8 review G3):** PR A's `americanoStandings` takes a round's draw time as the MIN `created_at` of its courts. An in-place redraw updates rows, so their `created_at` stays the original Generate time and a person who joined before the redraw is denied that round's bye. The redraw must record each redrawn round's draw time (a column or a presence/draw ledger), and the loader must pass it; test a late joiner seated or credited in a redrawn round.
- **Exact leave time (PR A T9 ruling):** PR A has no stored withdrawal time, so its loader derives `left_at` as a lower bound (the first round drawn after the person's last non-expunged seat): a sure bye is kept, an uncertain one dropped. Task 7's `americano_presence` leave row becomes the loader's `left_at`; flip PR A's derived-bound test to the exact time.
- **Time (T1–T8):** `resolveFixtureCfg` (`server/engine-db/fixture-cfg.ts:119`) writes `timed: true` for americano/mexicano stages with `matchLength: "timed"`; the cfg freezes in `config_snapshot` at the first event and settings lock at the first event on any stage fixture (Task 9), so no snapshot disagrees with its session. **Server and pad ask one predicate:** `timeCallAdmitted(module, cfg)` + in play. Target = the match's under the merged cfg (stage `bestOf` included). After Time only the void of that Time, `core.finalize`, `core.note`. **Every Time refusal — app, server engine, or the pad's client-side fold — reaches the organiser translated (4 locales) through that surface's resolver; never engine English** (R4). A level Time is a draw everywhere, never `DRAW_NOT_ALLOWED`.
- **Fold facts:** every hand-built `FoldedOutcomeFacts` / `kernelOwnsEvent` / `matchEndFacts` site builds its facts with one helper, `foldedFactsOf` (Task 2), which carries `timeCall` / `timeCalled`. No site passes `null` for them.
- **Designer's calls (not owner questions):** a leaver's unstarted court becomes a no-show that credits the other three (314); `americano-night`: 7 rounds in 25-minute slots (329); `auto_progress` never completes an open-ended mexicano; only Finish does (PR A; pinned in Task 6).

### Storage: every field has a writer, readers and a tested cleanup

| Field | Writer | Readers | Cleanup | Cleanup test |
|---|---|---|---|---|
| `americano_presence` | Generate (7); join, leave (8) | loader, both draws, redraw planner, panel | cascade from stages, persons and orgs; a re-join replaces the row; Rebuild before Start rewrites round 1 | `RB7-B9 deleting the stage removes its presence rows` (7); `RB7-O5 a re-join replaces the presence row` (8) |
| `fixtures_generated.payload.draw_seed` | Generate (2); redraw (8) | `americanoDrawSeed` | append-only, newest wins | `RB7-A8 a redraw reads the seed Generate recorded` (8) |
| `timed: true` in a fixture's sport cfg | `resolveFixtureCfg` (9); frozen in `config_snapshot` | engine fold, `timeCallAdmitted` (server and pad) | nothing stored beyond the snapshot | `RB7-T1 the resolved cfg carries timed only for a timed americano or mexicano` (9) |
| `stages.config.rules` on `americano-night` (existing field) | template instantiation (5) | `resolveFixtureCfg` | the existing stage-rules clear | `RB7-S4 americano-night instantiates with one short set in its stage rules` (5) |
| `stages.config.roundMinutes` (PR A's) | the four settings doors (9) | pad, panel (10) | PR A's carry rules | PR A's re-apply test, re-run (9) |

---

## Engine contract this PR consumes — the engine plan's Interfaces block, VERBATIM (the engine plan wins on any difference)

> Re-copied 2026-12-03 from the engine plan as final for ruling 329 (no variants; `AmericanoDecl` = `{ admits?; timed; pointsWon }`). **Task 0 Step 1 (5) re-copies it again from the merged engine plan, diffs it, and amends the tasks.**
>
> **Re-checked 2026-12-04 (engine Task 11), after the 12.0.0 release:** this block and its "must know" list equal the engine plan's, line for line (the controller's T2–T9 amendments are in both). Every public name in it matches the released CHANGELOG 12.0.0 (24 added, 2 removed). The block leaves out two released facts, both under "Hand-over from engine 12.0.0" below: `CoreEventType` / `CORE_EVENT_SCHEMAS` gain `core.time_called`, and its "Readers" list lacks the pad's two sites, which Task 2 already lists.

App PR A consumes nothing here (^11.2.0); PR B consumes all of it. A task that changes a signature updates this
block in the same commit.

```ts
// ── @seazn/engine/scheduling — americano.ts (CHANGED), americano-whist.ts, americano-order.ts, mexicano.ts (NEW)
// UNCHANGED shapes: AmericanoMatch { id: `am-r${round}-c${court}`; roundNo; court; team1: [E, E]; team2: [E, E] }
//                   AmericanoRound { roundNo; matches: AmericanoMatch[]; byes: EntrantId[]; warnings: string[] }
//   warnings CHANGED meaning: [] or ["partner_repeat"] (this round repeats a partnership); machine codes, no English.
export const AMERICANO_MAX_PLAYERS = 32; // RB7-A11, E14
export interface AmericanoConfig { courtCount: number; rounds: number; drawSeed: number } // CHANGED: no `mode`;
  // drawSeed = the stage's stored integer seed
export interface AmericanoHistoryRound {
  roundNo: number;
  matches: readonly Pick<AmericanoMatch, "team1" | "team2">[]; // the partnerships and oppositions that COUNT
}
export interface AmericanoRedrawInput {
  players: readonly EntrantId[]; // the present field now: leavers out, joiners in (4..32, unique)
  courtCount: number; // ≥ 1; courts used c* = min(courtCount, ⌊n/4⌋)
  fromRound: number; // first round to draw, ≥ 1
  toRound: number; // last round (the organiser's R), ≥ fromRound
  history: readonly AmericanoHistoryRound[]; // rounds before fromRound; may name players no longer present
  sitOuts: ReadonlyMap<EntrantId, number>; // ROTATION per present player: byes + credited sit-outs (B10) + joiner
  // baseline (B9); absent = 0
  drawSeed: number;
}
export function redrawAmericano(input: AmericanoRedrawInput): AmericanoRound[]; // rounds fromRound..toRound
export function generateAmericano(players: readonly EntrantId[], config: AmericanoConfig): AmericanoRound[];
//   ≡ redrawAmericano({ players, courtCount, fromRound: 1, toRound: rounds, history: [], sitOuts: new Map(), drawSeed })
//   FRESH = empty history, fromRound 1, every sitOuts 0: a seed-free index schedule relabelled by i →
//   shuffle(drawSeed, sorted ids)[i], so repeat counts are the same for every seed (T5). Fresh, n ∈ {4,5,8,9,12,13,
//   16,17,20,21,24} and courtCount ≥ ⌊n/4⌋ → exact whist (X-AM-1), then the heuristic past its length. Otherwise the
//   seeded heuristic over sorted ids; sitOuts are never ignored.
//   Refusals, EngineError("CONFIG_INVALID", …, { reason, … }), checked in this order:
//     "draw_seed_invalid" { drawSeed }            not an integer
//     "duplicate_player" { playerId }
//     "americano_needs_four" { players: n }      n < 4 (n = 0 included: RB7-E1, E2)
//     "americano_field_cap" { players: n, max: 32 }
//     "americano_needs_court" { courtCount }     courtCount < 1 or not an integer (RB7-E3)
//     "round_range_invalid" { fromRound, toRound }   fromRound < 1, toRound < fromRound, or either not an integer (RB7-E8: R = 0; F18)
//     "sit_outs_invalid" { playerId }   a sitOuts value that is NaN, negative or not an integer (controller ruling, T4 review)
export function joinerSitOutBaseline(present: ReadonlyMap<EntrantId, number>): number; // min; 0 when empty (RB7-B9); `present` must list EVERY present player (no "absent = 0" here)

// americano-order.ts — ONE authority for the table and the draw (RB7-L1–L5, L4a, B5, B10; rulings 309, 311, 328)
export type ByeCredit = "average" | "none"; // the key PR A stores (americano-settings.ts), so no mapping
export interface AmericanoRow {
  playerId: EntrantId;
  pointsWon: number; // played units won, counted matches (integer ≥ 0)
  pointsConceded: number;
  matchesWon: number; // a level score at Time is no win (RB7-T3)
  gamesPlayed: number; // credited sit-outs are NOT games (RB7-B10)
  byes: number; // seats withheld + credited sit-outs: each earns the credit (RB7-O1, O3)
  rotation: number; // byes + joiner baseline: who sits next (B1, B9); missed rounds earn nothing (B7)
}
export interface CreditedPoints { creditTenths: number; pointsTenths: number } // integers, in tenths of a point
export function creditedPoints(row: AmericanoRow, credit: ByeCredit): CreditedPoints;
//   throws CONFIG_INVALID { reason: "row_invalid", playerId } for a non-integer or negative field (NaN included)
//   RB7-L4a / 328: the credit is SHOWN AND RANKED to one decimal, rounded half-up, in integer arithmetic:
//   average and gamesPlayed > 0: creditTenths = floor((20·byes·pointsWon + gamesPlayed) / (2·gamesPlayed));
//   otherwise 0. pointsTenths = 10·pointsWon + creditTenths. pointsWon is an integer, so rounding the credit and
//   rounding the total are one rounding. The exact fraction is never compared (it would split 26.25 from 26.2857…).
export function compareAmericanoRows(a: AmericanoRow, b: AmericanoRow, credit: ByeCredit): number;
//   throws CONFIG_INVALID { reason: "row_invalid", playerId } for a non-integer or negative field (NaN included)
//   < 0 a first. pointsTenths desc, then pointDiff (= pointsWon − pointsConceded) desc, then matchesWon desc;
//   0 = a shared place. Never reads playerId (RB7-L4, L5).
export interface AmericanoPlace { playerId: EntrantId; rank: number; pointsTenths: number; creditTenths: number;
  pointDiff: number; matchesWon: number } // the app displays these tenths and never re-rounds
export function rankAmericano(rows: readonly AmericanoRow[], credit: ByeCredit): AmericanoPlace[];
//   throws CONFIG_INVALID { reason: "row_invalid", playerId } for a non-integer or negative field (NaN included)
//   competition ranking (1, 2, 2, 4); list order rank asc, then playerId — the app re-sorts a shared place by name.

// mexicano.ts (NEW). REMOVED: pairMexicanoRound, AmericanoStanding.
export interface MexicanoDrawInput {
  roundNo: number; // ≥ 1
  courtCount: number; // ≥ 1
  rows: readonly AmericanoRow[]; // present players only (≥ 4)
  credit: ByeCredit;
  partnerHistory: readonly (readonly [EntrantId, EntrantId])[]; // every earlier partnership that counts
  drawSeed: number;
  seeds?: ReadonlyMap<EntrantId, number>; // read in round 1 only (RB7-M1)
}
export interface MexicanoRound extends AmericanoRound {
  splitByDrawSeed: readonly (readonly EntrantId[])[]; // RB7-L6: every shared run (length > 1) the seed ordered,
  // except one wholly among sitters; a run inside one court counts (it moves p1..p4, so the shape)
}
export function drawMexicanoRound(input: MexicanoDrawInput): MexicanoRound;
//   Refusals, in order: "draw_seed_invalid", "round_range_invalid" { fromRound: roundNo, toRound: roundNo }
//   (roundNo < 1 or not an integer; F18), "duplicate_player", "mexicano_needs_four" { players } (RB7-E5, E6), "americano_field_cap",
//   "americano_needs_court", then "row_invalid" { playerId } for a non-integer or negative row field (every row,
//   first bad id wins; round 1 included). A court whose chosen shape repeats a partnership carries warnings
//   ["partner_repeat"]; a partnership in partnerHistory twice counts 2 repeats.

// ── @seazn/engine/core (core/events.ts) — the strategy table's entry, on the module interface
export interface AmericanoDecl<Cfg, State> {
  admits?(cfg: Cfg): boolean; // absent = every cfg; generic: resultMode === "score" (RB7-S5)
  timed(cfg: Cfg): boolean; // cfg.timed === true — the flag PR B writes on a timed americano/mexicano fixture
  pointsWon(state: State): { home: number; away: number }; // RB7-S2: played units only, never an award score
}
// FoldableModule (and so SportModule) gains: readonly americano?: AmericanoDecl<Cfg, State>
// Declared by: carrom, generic, badminton, tabletennis, tennis. No other module (RB7-S3). Their five config
// schemas gain `timed: z.literal(true).optional()` (config only; absent = not timed).
export function timeCallAdmitted(module: { americano?: AmericanoDecl<never, never> }, cfg: unknown): boolean;
// Added at T7–T8 (controller amendment): export function timedFlag(cfg: unknown): boolean; // cfg.timed === true
// export const TIME_CALLED_METHOD = "time_called"; winMethodTable(sport, own, americano?) maps time_called → regulation
//   only for the five declaring sports; set/nested standingsDelta rank a time-called draw played 1, drawn 1, 0 points.
// forfeitAdmission(…, facts) gains optional `timeCalled?: boolean` → "over" (never offers what the guard refuses).
//   ONE predicate for kernel, server and pad (the settleOffered pattern): decl AND admits(cfg) !== false AND timed(cfg).
export const CoreTimeCalled: z.ZodObject<{}>; // strict {}; type "core.time_called", kernel-owned
export interface TimeCall { eventId: string; home: number; away: number; // pointsWon at the moment Time was called
  entrants: { home: string; away: string } } // the fixture's two sides from its lineups, so outcomeOf names the winner (engine T8)
// SettleFacts gains an optional `timeCalled?: boolean` (engine T8). Time over an active abandon → WRONG_PHASE (plan's call).
// foldMatchWithStoppage(…) result and FoldedOutcomeFacts gain `timeCall: TimeCall | null` — REQUIRED (I6), as does
//   kernelOwnsEvent's `folded.timeCalled: boolean` and matchEndFacts' folded facts (sanction-ending.ts).
// outcomeOf: expunged → settlement → levelWithdrawal → timeCall → module.outcome. timeCall: home > away →
//   { kind: "win", winner: home, loser: away, method: "time_called" } (mirrored); level → { kind: "draw" }.
//   summaryOf overlays it as it overlays PF-1's award (score played, status decided); deciderPending and
//   matchEndFacts read it. core.finalize is kernel-owned when (settled OR timeCalled) and the module has not decided.
// Refusals (designer's call I7): INVALID_EVENT "time_called_unsupported" { sport } — no decl (every fold), or
//   admits(cfg) false (generic win_loss; strict only); "time_called_not_timed" { sport } — cfg not timed (strict
//   only); WRONG_PHASE before an active core.start; ALREADY_DECIDED once the module decided (RB7-T7). Admitted in a
//   stoppage.
// TERMINAL (designer's calls I5 + 2026-12-03): after an active Time only a core.void of THAT Time (play reopens),
//   core.finalize and core.note are admitted. Everything else — a sport event, a second Time, core.forfeit of any reason (PF-1 does not
//   apply: RB7-T2 "the score stands"), core.settle, core.abandon, core.award, a later core.void of another event —
//   is ALREADY_DECIDED { reason: "time_called_final" }, strict or not. supportsDraws / reachableResultKinds UNCHANGED.

// ── @seazn/engine/competition — americano-points.ts (NEW)
export type AmericanoRefusal =
  | { reason: "no_points_unit"; sport: string } // RB7-S3
  | { reason: "result_mode_win_loss"; sport: string }; // RB7-S5, generic only
export function americanoRefusal(module: AnySportModule, cfg: unknown): AmericanoRefusal | null;
export function americanoPairPoints(module: AnySportModule, state: unknown): { home: number; away: number };
//   throws EngineError("CONFIG_INVALID", …, { reason: "no_points_unit", sport }) for a module without the decl.

// ── No variant is added and none is a default (ruling 329). pointsWon reads the RESOLVED cfg (the division's
//   variant + the stage's match-scope rules: badminton/tabletennis bestOf, setTo; tennis bestOf, set; carrom bestOf,
//   gameTo) and sums every game or set played (tennis: games won across sets).
```

**What the app plans must know** (app 91b69f6960):
- **Callers** PR B's bump commit moves: `generators.ts:135,159`; `tools/matrix/lib/scenarios/americano-loop.ts:11,41-42,55`
  (non-test tooling, imports `generateAmericano` and `pairMexicanoRound`; `:55` sizes any n); `format-gallery.test.ts:207`,
  `format-estimate.test.ts:249`, `format-max-entrants-doors.test.ts:158`, `fake-formats-driver.ts:1125,1133`. Sizing
  for n < 4 answers 0 before calling, or throws `americano_needs_four` (the W6 `linesOfShape` shape).
  **Mirror:** `lib/division-builder/format-estimate.ts:102` hand-codes today's rotation: re-derive from B1/B2.
  **Behaviour assertion:** `americano-loop.test.ts:1082` (round-1 sitters never seated) pins what B1 flips: rewrite.
- **Readers** that hand-build fold facts or forward kernel-owned types (`server/overlay/recent.ts`,
  `server/public-site/timeline.ts`, `server/overlay/gallery-snapshots.ts`, `lib/level-withdrawal.ts`,
  `match-room/room-snapshot.ts`) stop compiling until they pass `timeCall` / `timeCalled`; a loop omitting it would
  forward `core.finalize` after Time to the module, which refuses it.
- **Time:** the server writes `timed: true` into each fixture cfg of a timed americano/mexicano stage and asks
  `timeCallAdmitted` (refused elsewhere, knockout included). After Time the kernel refuses withdrawal, settle, abandon
  and scoring (`time_called_final`). `DRAW_NOT_ALLOWED` judges play: a time-called draw in a sport whose
  `supportsDraws` is false must not be refused or hidden. The Time button, its game-out hiding (RB7-T5) and
  abandon-in-timed (RB7-O2) are PR B's.
- **Counts are the app's:** `byes`, `rotation`, `history`, `partnerHistory` (RB7-B7, B10, O1–O3), the joiner baseline
  stored at join, and redraw keys (ids stay `am-r{r}-c{c}`; design §5.7). RB7-E15 (327): a cancelled mexicano court
  adds nothing to `rotation`, `byes` or `partnerHistory` (designer's call: never played). **Credit:** show `pointsTenths` / `creditTenths` as given (RB7-L4a, 328).
- **No variant (329):** PR B sets no default variant and seeds nothing; the template and organiser carry match length
  as stage rules (match-scope keys), merged into each fixture cfg; `pointsWon` reads that resolved cfg.
- **Epoch:** 12.0.0 raises `FOLD_EPOCH` for carrom, generic, badminton, tabletennis, tennis; the `engine-release`
  skill stops the app bump until PR B's epoch steps. After the bump `AWAITING_PROOF` holds no `W7a` entry.

**PR A names consumed** (re-pinned at Task 0):
- `americanoSettingsOf`, `AmericanoSettings`, `ByeCredit`, `MatchLength`, `refuseTimedUntilPrB` (`lib/americano-settings.ts`);
- `patchAmericanoStage` (409 `AMERICANO_SETTINGS_LOCKED`, 422 `AMERICANO_TIMED_NOT_YET`);
- `StandingsSide/Fixture/Person/Row`, `americanoStandings`, `roundIsTerminal`;
- `PAIR_ROUND_TERMINAL_STATUSES`;
- `loadAmericanoStandings`, `AmericanoView`;
- `recordAmericanoNoShow`, `fixture_absences`;
- `AMERICANO_ERROR_CODES`, `americanoErrorMessage`;
- `mexicanoDoor`;
- `drawNextMexicanoRound`, `GenerateOptions.requireNextRound`;
- `refusePairFormat`.

## Hand-over from engine 12.0.0 (engine Task 11, 2026-12-04)

Engine **12.0.0** is released: https://github.com/seazn-club/seazn.club.engine/releases/tag/v12.0.0 (engine PR #70,
merged `b3bf4b2`; release PR #71, merged `e306ae4`). `FOLD_EPOCH`: badminton 2 → 3, carrom 4 → 5, generic 4 → 5,
tabletennis 2 → 3, tennis 4 → 5. Task 0's gate 2 can now be checked. The public names are those of the engine's
`CHANGELOG.md` 12.0.0 section. Sources for this list: the engine SDD ledger and PR #70's body
(`seazn.club.engine/.claude/worktrees/w7a-engine/.superpowers/sdd/2026-12-03-w7a-americano-mexicano-engine/`
`progress.md` and `pr-body.md`, local and git-ignored), and the Downstream log of engine CI run 47306829451.

**The 22 Downstream sites** (seazn.club main on 2026-12-04, type-checked against 12.0.0). Every one goes through
`foldedFactsOf` (Task 2) and passes the fold's `timeCall` / `timeCalled`, **never `null`**: a `null` shows a timed match
as live, and a loop without it forwards `core.finalize` after a Time to the module, which refuses it.
- `TS2741`, `timeCall` / `timeCalled` required (17):
  - product (12): `components/v2/scorepad/use-pad-pipeline.ts:1454` (`summaryOf`, the pad headline);
    `components/v2/scorepad/v3/pad-host.tsx:1865` (`matchEndFacts`); `components/v2/scorepad/v3/skins/boardgame.tsx:262`;
    `server/overlay/recent.ts:387, 417, 527, 537`; `server/public-site/public-player-matches.ts:192`;
    `server/public-site/timeline.ts:762, 772`; `U/event-import.ts:330` (**not in Task 2's fold-facts list: add it**);
    `U/withdrawal.ts:183`;
  - tests (5): `components/v2/scorepad/v3/__tests__/w2e-ending-sanction.test.ts:473`;
    `server/overlay/__tests__/gallery-snapshots.test.ts:231, 232`; `U/__tests__/withdrawal-decider-hold.test.ts:64`;
    `U/__tests__/withdrawal-w2b.test.ts:1660`.
- `TS2353`, `mode` gone from `AmericanoConfig` (4): `S/generators.ts:135`; `lib/__tests__/format-gallery.test.ts:207`;
  `lib/division-builder/__tests__/format-estimate.test.ts:249`; `U/__tests__/format-max-entrants-doors.test.ts:158`.
- `TS2724`, `pairMexicanoRound` removed (1): `S/generators.ts:9`.
- That typecheck did not name Task 2's other sites (`module-client.ts`, `level-withdrawal.ts`, `room-snapshot.ts`,
  `gallery-snapshots.ts`, `tools/matrix`, `tools/bench`). They stay in Task 2, and Task 0 Step 5 (c) greps; this list
  is not the whole set.

**Owed by PR B, routed from the engine:**
- **Delete the engine's Known red line** (`AGENTS.md`, ruling 331) in the first engine PR after PR B merges.
- **The contract tests never ran against 12.0.0.** The Downstream job stops at typecheck, so the app's match-rules
  contract tests and the `tools/matrix` tests have not met 12.0.0. Task 2 Steps 6 and 9 run them (`VERIFY-MATRIX`
  included), and the PR body reports them.
- **`CoreEventType` / `CORE_EVENT_SCHEMAS` / `isCoreEventType` gain `core.time_called`** (CHANGELOG 12.0.0, not in the
  block). An exhaustive switch over core event types must handle it (Task 2, "Per-core-type tables").
- **`forfeitAdmission` takes `timeCalled` and answers `over`.** The console forfeit dialog must pass it, or it offers
  forfeits the kernel refuses (T8).
- **Badminton and table tennis best-of-1:** the one game is the deciding game and plays to `finalSetTo`. A stage that
  shortens the set must write `setTo` AND `finalSetTo` (T7; Task 5, the stage-rules editor).
- **A `pointsMap` without `"*"` on a timed stage** must be refused by the stage-rules editor: the set kernel's
  `matchPoints` throws on a time-called win at a set score the map does not price (T8; every shipped map carries `"*"`).
- **Carrom stage `gameTo` < 22** fails to parse unless `queenCapAt` is lowered too. The editor sets both, or refuses with
  copy (T7).
- **Carrom's Time headline reads "0 — 0"** inside game 1 (`carrom.ts:1031`: the headline counts games). The pad copy
  leads with the detail on a time-called carrom match (final review).
- **Undo-Time after `core.finalize`** is refused WRONG_PHASE ("cannot finalize an undecided fixture"). The pad hides
  Undo-Time after finalize (T8).
- **Straddle runs:** `splitByDrawSeed` reports a run straddling the sitter line even when rotation, not the seed, split
  it. Label it "tied — order by draw", never "split by seed decided" (T6 controller ruling; Task 10's row label).
- **`joinerSitOutBaseline(present)`:** `present` lists EVERY present player; there is no "absent = 0". The result is the
  map's minimum, so a map missing players is off by up to 1 (T4).
- **`redrawAmericano` history** holds only rounds before `fromRound` (`roundNo < fromRound`), played rounds only. The
  engine does not check it, and a later round would be counted as played (final review).
- **`sit_outs_invalid` → 500 internal** (the app builds the map; Task 2's table). **Map `duplicate_player` too**: Task
  2's table has no row for it (T4). And `generators.ts:109` returns `[]` for 0 entrants, which contradicts RB7-E1 (T4;
  Task 2's E1 test).
- **`rankAmericano` / `compareAmericanoRows` do not refuse duplicate `playerId`s** (the draws do). Never pass duplicate
  rows to the table.
- **`americano-panel.tsx:177` hard-codes `generic.result` for every sport** (RB7-S6): the staging "unknown event type
  generic:result", seen on tennis too. Task 5 opens the sport's own scorer; re-run on a generic division.
- **Generic Time reads the tally.** Fixed engine-side (final review I1: `930def7`, `deefd4f`): a generic Time over a
  tally shows and ranks that tally ("4 — 4"). Nothing to build; PR B's generic timed cases assert the tally.
- **A time-called draw is not `DRAW_NOT_ALLOWED`** in a sport whose `supportsDraws` is false, and `standingsDelta` on the
  declaring set and nested presets cannot tell a Time draw from a hand-built one. Keep refusing non-Time draws through
  `supportsDraws` (Task 9).
- **No `rounds` cap** in the engine (at most about 7 ms per round at n = 32). Bound it in the app if needed.
- **Rollout:** the 426 gate refuses EVERY scoring write in the five sports from a capture client below the new epoch
  (Task 2 Step 7; the capture hand-off).
- **`americano-night`:** no default variant to set and nothing to seed (329). It keeps its tennis variant
  (`doubles-noad-mtb10`) and carries the short match as stage rules (308 as amended by 329). Re-check 7 rounds in
  25-minute slots on those rules (design §5.10, §10 call 30): Task 5's catalog test and Task 14's walkthrough.
- **The app E2E each task names stays as written** (Tasks 2 and 5–10 in `w7-americano-app-b.spec.ts`, the mobile spec,
  Task 14's walkthrough and sweep). The release changes none of them.
- **T5's per-cell repeat log goes to the reference agent (Task 3):** engine
  `.superpowers/sdd/2026-12-03-w7a-americano-mexicano-engine/task-5-report.md`, section "Values for the reference
  agent: partner repeats at R = n, drawSeed 1" (format `c:T:repeats`; (28, 7) and (32, 8) are forced at R = n). Full
  path: `/Users/ashokhein/github/seazn.club.engine/.claude/worktrees/w7a-engine/.superpowers/sdd/2026-12-03-w7a-americano-mexicano-engine/task-5-report.md`.
  It is git-ignored scratch, so copy it into `$S` before that worktree is removed.
- **Engine-side, not PR B's:** the Stryker legs `core-2`, `sports-nested-4`, `sports-other-3` and `draws-1` (and
  `competition-2` for its new file) are re-measured in the 01:00–06:00 window into `stryker-measured.json`.
- **Not this plan's:** a later engine docs PR (patch) appends PR B's proving paths to the X-AM/X-MX rows whose ids PR B's
  test titles carry (the W6 T10 shape). Task 16 Step 3's "engine close-out" hands it over.

## Review Focus

1. **A racket-sport walkover banks nobody points** (`awardedMatchState`, `awarded-state.ts:200-222`, synthesises a state). Task 4 `X-AM-9 RB7-S2 a walkover …`.
2. **26.25 and 26.2857** both show "26.3" and share a place in table and draw. Task 6 `X-AM-8 RB7-L4a …`.
3. **A late joiner while round 4 is half played:** round 4 untouched, seated from round 5, slots kept; a second joiner too. Task 8 `RB7-O6 …`.
4. **Time on the wrong match, or a tap after Time,** gives a named, translated refusal on the organiser's screen, the pad's client-side refusal included. Tasks 2, 9, 10 (`RB7-R4`, `RB7-T5`, `X-AM-11 RB7-T2 after Time …`).
5. **The pad after Time** shows the match decided at the recorded score with no scoring control, from its own fold; a level Time is a draw. Tasks 2, 9, 10.

---

## Task 0: Gates, worktree, census, re-pin, re-copy — controller-run [standard] (orchestrator; re-pin by `scout.md`, `model: "sonnet"`)

**Files:** none in the repo; `$S/preflight.md`, quoted in the PR body.

- [ ] **Step 1: Gates.** If any is missing, stop and hand back.
  1. PR A's artifacts are on `origin/main`: its `V576__*fixture_absences*.sql` (V574 at planning; renumbered at merge) and `apps/web/src/lib/americano-settings.ts` (`git ls-tree`).
  2. Engine **12.0.0** is released (`gh release view v12.0.0 -R seazn-club/seazn.club.engine`). Its epoch report names exactly carrom, generic, badminton, tabletennis and tennis. Another number → use it as `$ENGINE`.
  3. `grep -a -c '^329\. ' …/_INDEX.md` = 1, and 324 reads "WITHDRAWN".
  4. The 328 probe is Step 6.
  5. **Re-copy the final Interfaces block verbatim** over "Engine contract" and diff it → `$S/interfaces-diff.md`. Amend every task line that names a changed name first.
- [ ] **Step 2: Worktree.** `git -C ~/github/seazn.club fetch origin && git -C ~/github/seazn.club worktree add ~/github/seazn.club-worktrees/w7a-app-b -b feat/w7a-americano-app-b origin/main`, then `pnpm install`.
- [ ] **Step 3: Migration number.** Scan every origin branch (expected **V575**).
- [ ] **Step 4: Environment and census.**
  - `$E up --label w7ab`. `VERIFY-WEB t0 $UT/withdrawal-americano.test.ts` and `VERIFY-RULES` must be green.
  - Read-only census of americano stages by sport and `config->>'mode'`, with started fixtures. If any are live, write what Tasks 6–9 do to them (§7 expects none).
- [ ] **Step 5: Re-pin, by grep, never by a typed list.** `scout.md` → `$S/repin.md`:
  - (a) every pinned line of this plan and of PR A's Produces;
  - (b) **engine pins:** `git grep -n 'seazn-engine' -- '*package.json'`. Expected 6: root `:75`, `apps/web:25`, `packages/reference:14`, `packages/scheduler:20`, `tools/bench:8`, `tools/matrix:7`;
  - (c) **fold-facts sites:** `git grep -a -n 'kernelOwnsEvent(\|FoldedOutcomeFacts\|matchEndFacts(\|outcomeOf(\|summaryOf(\|deciderPending(\|foldMatchWithStoppage(' -- apps/web/src tools packages ':!*__tests__*'` → `$S/fold-sites.md`. Expect at least the 13 sites in Task 2;
  - (d) **per-core-type tables:** `grep -a -rln 'CORE_EVENT_SCHEMAS\|"core.settle"' apps/web/src`;
  - (e) **refusal resolvers per surface:** `scoringErrorText` (`stages-panel.tsx:3029`), `refusalText` (`scoring-vocab.ts:1422`), the client-side fold refusal (`use-pad-pipeline.ts:1440-1447`), the entrants add flow;
  - (f) **stage rules:** what `refuseUnsettableKeys` / `stageTopKeysFor` (`stage-rules.ts:192`, `stage-rules-merge.ts`) allow on an `americano` stage per sport; tennis match-scope keys (engine `tennis.ts:142-146`: `bestOf`, `set`, `finalSet`, `game.noAd`, `tiebreak.winBy`); the `set` shape (`short-sets`, `:54-56`: `{ gamesTo: 4, winBy: 2, tiebreakAt: 4, tiebreakTo: 5, tiebreakWinBy: 1 }`); `doubles-noad-mtb10` (`:46-49`) carries `finalSet: { matchTiebreakTo: 10 }`;
  - (g) whether a template stage's `config.rules` is accepted and kept by the catalog schema and `createFromTemplate`;
  - (h) which events can freeze an americano fixture's `config_snapshot` before PR A's lock (note, lineup, start);
  - (i) whether `match_states.state` round-trips into each module's `americano.pointsWon`. If not, that stops Task 4;
  - (j) per sport, the cheapest real scorer path to a decided match under stage `bestOf: 1`, and its taps.

  A moved line is not a finding; changed behaviour is.
- [ ] **Step 6: The 328 probe** (throwaway, installed `^$ENGINE`):
  - `compareAmericanoRows({pointsWon:21,pointsConceded:15,matchesWon:1,gamesPlayed:4,byes:1,rotation:1}, {pointsWon:23,pointsConceded:23,matchesWon:1,gamesPlayed:7,byes:1,rotation:1}, "average")` must be **< 0**: both credits are 263 tenths, and the diffs are +6 and 0. Exact fractions would answer > 0.
  - `creditedPoints` must give 263 for both.
  - Anything else → stop.

No commit.

## Task 1: Truth run, and the R24 options page [standard] (`implementer-sonnet.md` drives, does not fix; R24 page with `frontend-design:frontend-design`)

**Rules:** each PR B "today" in design §9 (D1, FX-G8, G9, G10, G12, draw tie order, `americano-night`), plus 329's stage-rules path. **A read is not a run:** Task 0 (f)/(g) read that nothing excludes these kinds; this task drives it.

**Files:**
- Create `U/__tests__/americano-truth-b.test.ts`, one `it.skipIf(!HAS_DB)` `OBSERVED <n>: …` per row. The last test asserts exactly **10**.
- Not committed:
  - `$S/truth-run.md`;
  - the R24 page `~/seazn-artifacts/w7a-app-b/r24/index.html` (`:8765`), styled as `~/seazn-artifacts/2026-11-01_sponsor-deals-mockups_6472cb56/index.html`.

- [ ] **Step 1:** Pre-bump, against `$E up --label w7ab --server`, run `pnpm matrix:l3 -- --only americano`, then `mexicano`. This is Task 14's "before".
- [ ] **Step 2: Observations** (real usecases):

  | # | Row | Case | Record |
  |---|---|---|---|
  | 1 | D1 | badminton americano of 8, court 1 via the panel's path | status, code, message |
  | 2 | FX-G10 | a badminton court decided on its own events | the leaderboard points |
  | 3 | FX-G8 | generic 8/2/7 and 12/3/11 | distinct partner pairs |
  | 4 | FX-G9 | 5/1/5 and 6/1/6 | games per player |
  | 5 | — | mexicano of 8, two level after round 1 | does the id decide? |
  | 6 | FX-G12 | add a 9th after round 1, then Generate | is the 9th seated? |
  | 7 | — | as 6, withdraw one | what expunges |
  | 8 | — | `americano-night` scored | refused? which code? |
  | 9 | 329 | for each offered sport × {americano, mexicano} stage (10 cells): does the stage-rules editor open, and does `PUT /api/v1/stages/{id}/rules` with `{ bestOf: 1 }` (tennis: plus the short-set `set`, and `finalSet: "same"`) answer 200? | per cell |
  | 10 | 329 | badminton americano with stage `bestOf: 1`, court 1 scored on its own events to 21–15 | does it decide after one game? the leaderboard? Also: tennis `doubles-noad-mtb10` with `bestOf: 1` and the short `set` **without** `finalSet` — is the only set a 10-point match tie-break? |
- [ ] **Step 3: R24 page.** Six items, at least two options each, at 1280/768/320:
  1. **Court row → scorer:** a row link with a "Score" chip / a sheet.
  2. **Time:** a Match-actions button / a scorebug chip. Confirm with "Call time at 15–12?".
  3. **Minutes:** a stepper (5–120) / chips 10-12-15-20 + Other. State the value it opens at.
  4. **Rounds:** a stepper with "11 rounds: everyone partners everyone once" / a Full-Short toggle.
  5. **Labels** "split by draw seed", "left after round 5", "joined round 4": chips / footnotes.
  6. **Late join:** "Rounds 5–7 will be redrawn" before saving / a toast after.
- [ ] **Step 4:** Post the link with a recommendation per item. Picks → `$S/r24-picks.md`. Tasks 5 and 10 wait for it.
- [ ] **Step 5:** `VERIFY-WEB t1 $UT/americano-truth-b.test.ts` (10 lines); `VERIFY-RULES`.
- [ ] **Step 6:** Record each row as reproduced or not.
  - A row not reproduced makes its task "no defect, pinned"; Row 9 refused for any cell → Task 5 owns the fix; Row 10's second case decides whether the template needs `finalSet: "same"`.
- [ ] **Step 7: Commit** `test(w7a): truth run before the 12.0.0 bump (D1, FX-G8–G12, 329)`.

Four types: unit; E2E/smoke in Task 14; regression = the observations, re-read in Task 14.

---

## Task 2: The bump to 12.0.0, with everything that must land with it — one commit [critical] (`implementer.md` / `reviewer.md`)

**Rules:** design §6.3; ruling 305(e); RB7-T2, T5, T8 (323); R4; E1–E3 and E14 named.

**One commit** — `pairMexicanoRound` goes away, fold facts gain the required `timeCall` / `timeCalled`, and the engine's Time refusals carry English. **Dispatch as two implementer passes** (M14) — **A (compile):** pins, callers, fold facts, per-type tables; **B (policy):** guards, translation, resolvers, tests — then one reviewer pass before the commit.

**Files:**
- **Engine pins (C1)** — every manifest from Task 0 (b) moves to `npm:@seazn-club/seazn-engine@^$ENGINE` (six expected), plus `pnpm-lock.yaml`.
- `S/generators.ts` (`americanoGen`): `generateAmericano(players, { courtCount, rounds, drawSeed })`; mexicano → `drawMexicanoRound`; `draw_seed` on `fixtures_generated`.
- **Callers:** `lib/__tests__/format-gallery.test.ts:207`; `lib/division-builder/__tests__/format-estimate.test.ts:241-249`; `U/__tests__/format-max-entrants-doors.test.ts:158`; `tools/matrix/__tests__/fake-formats-driver.ts:38,1125,1133`; `tools/matrix/lib/scenarios/americano-loop.ts:11,41-42,55`
  - `tools/matrix/__tests__/americano-loop.test.ts:1081-1082` — the **mexicano** F1 case (bottom-by-points sitting), rewritten to B6 / ruling 326;
  - `lib/division-builder/format-estimate.ts:102-108` — a hand formula, re-derived from B1/B2.
- **Fold facts (C2)** — create `lib/folded-facts.ts`: `export function foldedFactsOf(fold: ReturnType<typeof foldMatchWithStoppage>): FoldedOutcomeFacts` (and `timeCalled` for `kernelOwnsEvent`). If the re-copied engine block exports a builder, use that instead. Every site from Task 0 (c) uses it, none passes `null`:
  - `components/v2/scorepad/module-client.ts:74-76` (returns `timeCall`); `use-pad-pipeline.ts:1454`; `v3/pad-host.tsx:1865`; `v3/skins/boardgame.tsx:262`; `U/withdrawal.ts:183`; `U/event-import.ts:330`; `server/public-site/public-player-matches.ts:192`; `server/overlay/recent.ts`; `server/public-site/timeline.ts`; `server/overlay/gallery-snapshots.ts`; `lib/level-withdrawal.ts`; `components/public-site/match-room/room-snapshot.ts`; `tools/bench/lib/reconstruct.ts:232`; `tools/bench/lib/validate-pack.ts:1667`.
- **Per-core-type tables (I2)** — `core.time_called`:
  - scope `score` in `server/api-v1/key-scopes.ts:683-695` (the scorer taps Time); `TIMELINE_KEY_FOR` (`lib/timeline-keys.ts:121-140`); the label (`lib/scoring-vocab.ts:89-94`); `lib/event-copy.ts:136-143`; `pad.ribbon.core.time_called` — "Time called at {home}–{away}", 4 locales; **not** in `organiser-only-events.ts:19`.
- **Guards (`server/engine-db/append-event.ts:705-745`)** — two separate guards:
  1. the app's pre-fold Time guard. It refuses **every** fixture in this commit; Task 9 opens it.
  2. `timeCalledRefusal`, the translation of every engine refusal of `core.time_called` and of any event after a Time.
- **Resolvers per surface (I3)** — `lib/scoring-vocab.ts` (`scoringErrorText`, `refusalText`) maps:
  - `TIME_CALLED_NOT_OFFERED` + reason;
  - `ALREADY_DECIDED{reason:"time_called_final"}` (the pad's client-side fold refuses this before any request);
  - `AMERICANO_FIELD_CAP` / `AMERICANO_NEEDS_COURT` / `AMERICANO_ROUNDS_INVALID`, each to `americanoErrorMessage`. Never the server's message.
- Create `lib/americano-engine-refusal.ts`. Also touch `scripts/__tests__/rules-reference.test.ts:217-225`, `server/api-v1/http.ts` and 4 `ui.json`.
- **Tests:**
  - `scoring-engine-epoch.test.ts` (extend); `U/__tests__/time-called-policy.test.ts`; `lib/__tests__/americano-engine-refusal.test.ts`; `lib/__tests__/americano-refusal-surfaces.test.ts`; `lib/__tests__/engine-single-copy.test.ts`; `components/v2/scorepad/__tests__/module-client-time-called.test.ts`
  - create, with wiring, `apps/web/e2e/w7-americano-app-b.spec.ts` and `scripts/smoke/suites/w7AmericanoB.ts`.

**Interfaces (Produces):**
- `export async function americanoDrawSeed(tx: Tx, stageId: string): Promise<number>` (`S/generators.ts`).
- `export function americanoEngineRefusal(err: unknown): HttpError | null`:

  | Engine reason | App answer | English |
  |---|---|---|
  | `americano_needs_four` / `mexicano_needs_four` | PR A's 422 `STAGE_NOT_READY` `{ reason: "americano_too_few_players", players }` | PR A's |
  | `americano_field_cap` | 422 `AMERICANO_FIELD_CAP` `{ players, max }` | "Americano and Mexicano take at most 32 players; split the field into two sessions." |
  | `americano_needs_court` | 422 `AMERICANO_NEEDS_COURT` | "Choose at least one court." |
  | `round_range_invalid` | 422 `AMERICANO_ROUNDS_INVALID` | "Choose at least one round." |
  | `sit_outs_invalid` | 500 (internal: the app builds the map; never user input) | — |
  | `duplicate_player` | 500 (internal: the app builds the player list from the roster; never user input) (controller, engine T11 hand-over) | — |
  | anything else | `null` | — |
- `export function timeCalledRefusal(err: unknown, fixtureId: string): HttpError | null` → 422 `TIME_CALLED_NOT_OFFERED` `{ fixtureId, reason }`:

  | Engine refusal | App `reason` |
  |---|---|
  | `INVALID_EVENT` `time_called_unsupported` / `time_called_not_timed` | `not_timed` |
  | `WRONG_PHASE` | `not_in_play` |
  | `ALREADY_DECIDED` | `already_decided` |
  | `ALREADY_DECIDED` `time_called_final` | `time_called` |

  - The app guard adds `not_americano`, `game_out` and `not_in_play`.
  - Example copy: "Time can only be called in a timed americano or mexicano round that is in play."; "Time has been called on this match; undo it to keep scoring."
  - The new codes join `AMERICANO_ERROR_CODES` / `americanoErrorMessage` (4 locales).
- **Mexicano arm:** PR A's standings of present persons → `AmericanoRow` (`pointsConceded = points − diff`, `byes = rotation = byes + credits`), `credit: settings.byeCredit`, History-rule `partnerHistory`, `drawSeed`; Task 6 completes it.

- [ ] **Step 1: Old engine record** (pre-bump): `generateAmericano` partner-pair counts for n = 4…32 × c = 1…⌊n/4⌋ × R = n−1 → `$S/pairs-11.json`.
- [ ] **Step 2: Bump.** `pnpm install`. **One engine copy:** `pnpm why @seazn/engine` lists one version and the lockfile resolves one `@seazn-club/seazn-engine@12.*` entry (grep count = 1). Diff the installed `.d.ts` against the block → `$S/contract.md`; copy the installed `rules/cross-sport.md` → `$S/ids.md`.
- [ ] **Step 3: Failing tests.**
  - `RB7-T5 one engine copy: an EngineError thrown through @seazn/scheduler is instanceof apps/web's EngineError` (`engine-single-copy.test.ts`).
  - `RB7-T8 each offered sport's scoring writes refuse engine_epoch below the raised floor with 426 ENGINE_OUTDATED; the web pad (no engine_epoch) writes` — the floor is `foldEpochOf`; 5 sports, plus football unmoved (1).
  - `RB7-T5 core.time_called is refused TIME_CALLED_NOT_OFFERED on every offered sport's fixture until timed americano opens` — a league and an americano fixture per sport, in play: 10; `score_events` unchanged.
  - `RB7-R4 RB7-T5 every engine refusal of core.time_called is translated` — empty first: `null` for a non-error. Then the 4 engine shapes as thrown → code + reason (4). Each scheduling reason → its code (4). An unrelated `CONFIG_INVALID` → `null`.
  - `RB7-R4 each new refusal reads translated on the surface that shows it` (`americano-refusal-surfaces.test.ts`):
    - `scoringErrorText` for the 3 `AMERICANO_*` codes and the 6 `TIME_CALLED_NOT_OFFERED` reasons;
    - `refusalText` for `ALREADY_DECIDED{time_called_final}`.

    That is 10 × 4 locales = **40**. es/fr/nl never equal the English, and never the server message.
  - `RB7-T2 the pad's own fold shows a time-called badminton match decided at the recorded score` — `module-client` fed a scripted ledger on a `timed: true` cfg: `[start, rallies to 15–12, core.time_called]` → decided, `timeCall` {15, 12}, outcome win home. The same ledger with the Time voided → in play.
  - `RB7-T2 core.time_called is scored by a score-scoped key, labelled on the timeline and ribbon, and is not organiser-only` — extends `key-event-scope.test.ts` and the timeline-keys and organiser-only tests.
  - DB:
    - `RB7-E14 Generate with 33 players is refused AMERICANO_FIELD_CAP with guidance, nothing written`;
    - `RB7-E1 Generate on 0 players answers STAGE_NOT_READY, never CONFIG_INVALID`;
    - `RB7-A8 Generate records the americano draw seed on fixtures_generated and a second read answers the same seed`.
- [ ] **Step 4: Red.** `VERIFY-WEB t2-red` over the new files.
- [ ] **Step 5: Implement.** A sizing caller answers 0 for n < 4 before calling; The Time guard runs before the fold. It takes its `reason` from the predicate Task 9 opens; The translation wraps the fold's throw.
- [ ] **Step 6: The reds of the bump alone** → `$S/bump-reds.md`, with owning tasks. `VERIFY-WEB t2-bump` over:
  - the tests of every Files caller and fold-facts site;
  - `key-event-scope.test.ts`;
  - every file `grep -a -rln 'CORE_EVENT_SCHEMAS\|"core.settle"' apps/web/src --include='*.test.ts'` lists;
  - `withdrawal-americano`, `americano-truth`, `americano-standings-db`, `mexicano-next-round`, `template-placement-sweep` and `templates`;
  - every file `grep -a -rln 'generateAmericano\|pairMexicanoRound' tools apps packages` lists.

  Also run `VERIFY-MATRIX`, `VERIFY-SCHED` and `VERIFY-BENCH` on their packages' engine-touching tests. Old-draw seat sets become rulebook legality/count assertions.
- [ ] **Step 7: Epoch steps** (`engine-release` skill §2) → `$S/epoch.md` + the PR body:
  1. No stored config to clean. Prove it: the 11.2.0 `configSchema.shape` keys ⊆ the 12.0.0 keys, per module.
  2. 426 is Step 3's pin.
  3. **Rollback is unsafe once Time exists.** Release note: "use `ENGINE_EPOCH_FLOOR_OVERRIDE` only for a sport with no `core.time_called` in any ledger".
  4. Capture pins `9.0.0` exactly (`seazn.club.capture/package.json:35`). Its phones are refused in the five sports until it moves to ≥ 12.0.0 (323). This is a hand-off.
- [ ] **Step 8: Rule ids.** Recount `AWAITING_PROOF` and its pin from the installed table.
- [ ] **Step 9: Green.** `VERIFY-WEB t2` over the Step 3 and Step 6 files; `VERIFY-MATRIX`, `VERIFY-REF`, `VERIFY-SCHED`, `VERIFY-BENCH`; `VERIFY-RULES`; tsc ×5; lint; i18n.
- [ ] **Step 10: E2E + smoke.** E2E, `test.describe("W7a-B T2 bump")`: `core.time_called` on a badminton league fixture in play → 422 `TIME_CALLED_NOT_OFFERED`, with no engine message. Smoke **+1**: a write at `foldEpochOf("badminton") − 1` → 426.
- [ ] **Step 11: Mutate**, one at a time. Each goes red:
  - the app Time guard (the engine's `not_timed` answers); the translation; the `time_called_final` resolver entry (surfaces test); `timeCall` dropped from `foldedFactsOf` (the pad-fold test); scope `manage` (the key-scope test); the field-cap mapping (E14); `drawSeed = 0` (A8); one pin left at `^11` (the single-copy test); one sizing guard (its test throws).
- [ ] **Step 12: Commit** `chore(engine): bump @seazn/engine to ^12.0.0 in every manifest; time-called facts threaded, Time refused and translated (RB7-T2, T5, T8, E14)`.

R27: the same refusal and the same seed; E1; Step 6's withdrawal run; the 5 + 1 epoch sweep.

---

## Task 3: The reference family (models 1–4) and the engine rows proved app-side [critical — rules work] (`implementer.md`, an agent implementing no other W7a task; `reviewer.md`)

**Rules:**
- design §6.6, models 1–4;
- R7, R8, R9, R25;
- RB7-A1–A6, A5a (325), A10, A12, B1, B2, B5, B6 (326), B9, B10, L1–L6, L4a (328), M1–M4, E1–E6, E14.

**The agent reads the rulebook and the rulings only.** `packages/reference` imports neither `@seazn/engine/scheduling` nor `@seazn/engine/competition`.

**Files:**
- Create, in `packages/reference/src/families/`, each with its `.test.ts` and exported from `src/index.ts`:
  - `americano-rotation.ts` (model 1); `americano-byes.ts` (model 2); `americano-order.ts` (model 3); `mexicano-seating.ts` (model 4).
- Create `tools/matrix/__tests__/reference-americano.test.ts`.

**Interfaces (reference-owned, no engine types):**
- `type Pair = readonly [string, string]; type RefRound = { matches: readonly { team1: Pair; team2: Pair }[]; byes: readonly string[] }`.
- `rotationVerdict(n, courts, rounds: readonly RefRound[]): { legal; partnerPairs; repeats; noRepeatBar; meetsBar; exact; whist: boolean | null; problems: string[] }`. `noRepeatBar` = min(⌊n(n−1)/(4c*)⌋, n−1) when not exact (325), and the A3 length when exact.
- `byeVerdict(rounds, present: (round: number) => readonly string[], baseline: ReadonlyMap<string, number>): { maxGap; perPlayer: Map<string, number>; checkedRounds }`.
- `referenceCredit(row: { won: number; games: number; byes: number }, credit: "average" | "none"): number` (integer tenths, half-up).
- `referenceOrder(rows): { id: string; place: number }[]`.
- `referenceMexicanoSeating(input: { places: readonly string[]; rotation: ReadonlyMap<string, number>; courts: number; history: readonly Pair[] }): { sitters: string[]; courts: { team1: Pair; team2: Pair }[] }`.

- [ ] **Step 1: Failing tests**, empty first (R13):
  - `rotationVerdict(0, 1, [])` refuses (E1).
  - n = 4, exact → `whist: true`, 6 pairs.
  - The §12 rows, each with its derivation comment:
    - 8/2/7 → 28; 8/2/5 → 20, 0 repeats; 9/2/9 → 36, each sits once; 6/1/6 → 2 byes each; 10/2/9 → 1 or 2; 12/2 → a bar of 11.
  - L4a: `referenceCredit({21,4,1})` = **263** = `({23,7,1})`.
  - B6: a rotation tie on one court of 5 → the lowest placed sits.
- [ ] **Step 2: Implement** (brute force for n ≤ 9). `VERIFY-REF t3`.
- [ ] **Step 3: The installed engine, judged:**
  - `X-AM-1 X-AM-2 RB7-A2 A6 the installed draw is whist on every exact size, and every prefix is repeat-free` — **143** prefixes (Σ full lengths), **1 156** pairs (Σ n(n−1)/2).
  - `X-AM-3 RB7-A5a the installed draw meets the ruling-325 bar on every non-exact cell` — **109** cells (120 − 11 exact). `// differential: $S/pairs-11.json` fails ≥ 1, counted.
  - `X-AM-5 RB7-B1 B2 sit-outs rotate within 1` — **298** draws = Σ_{n=4}^{32} 2(⌊n/4⌋+1) (c = 1…⌊n/4⌋+1, R ∈ {1, n}).
  - `X-AM-7 RB7-A12 O9 a redraw from a 3-round history is legal and meets the bar` (8 → 9, 9 → 8).
  - `X-AM-8 RB7-L1–L5 L4a the installed comparator and creditedPoints agree with the reference` — 500 fast-check sets + Task 0's pair.
  - `X-MX-1…5 RB7-M1–M4 B6 L6 E5 E6 the installed mexicano draw seats as the reference does` — 200 rounds.
- [ ] **Step 4: Verify.**
  - `VERIFY-MATRIX t3 __tests__/reference-americano.test.ts`; `VERIFY-REF t3`; tsc ×2; `VERIFY-RULES`.
  - The boundary grep prints nothing.
- [ ] **Step 5: Mutate** a scratch copy of the reference. Each goes red:
  - no `n − 1` cap; an exact-fraction credit; the highest placed sits.
- [ ] **Step 6: Commit** `test(reference): W7a americano/mexicano reference family; 12.0.0 judged (X-AM-1..8, X-MX-1..5)`.

Four types: unit; E2E/smoke n/a; regression = `pairs-11`. R27: pure; E1; 9 → 8; no sport is read.

---

## Task 4: Per-sport points on the server — one reader, summed over every game or set (D1, server half) [critical] (`implementer.md` / `reviewer.md`)

**Rules:** X-AM-9, X-AM-10 (app side); RB7-S2, S3, S4 (sum, 329), S5, S7 (DB), S8; FX-G10. **Pinned:** PR A's loader reads `state->'score'`.

**Files:**
- Create `server/engine-db/americano-points.ts`.
- `U/americano.ts`: the read, and the view's per-team score.
- `lib/pair-format-refusal.ts`: `americanoRefusal` as the last check.
- 4 `ui.json`.
- Tests: create `U/__tests__/americano-points-sports.test.ts`; extend `americano-standings-db.test.ts`.

**Interfaces:**
- `export function pairPointsOf(sportKey: string, moduleVersion: string, state: unknown): { home: number; away: number }`. It resolves the fixture's pinned module, as `scoring.ts` does, then calls `americanoPairPoints`. Counted statuses only.
- `refusePairFormat` → 422 `PAIR_FORMAT_NO_POINTS_UNIT` (new, 4 locales) on `no_points_unit`.

- [ ] **Step 1: Failing tests** (`it.skipIf(!HAS_DB)`; offered sweep, **5**; `scoreEvent` with the sport's own events; each division on its stored variant):
  - Empty first: `X-AM-9 RB7-E11 a session with nothing counted lists every player at 0 in each offered sport`.
  - `X-AM-9 RB7-S2 each offered sport's decided court banks its own unit for both players of each pair`. Stage `bestOf: 1` (tennis: the short `set`) via `putStageRules`. Assert all four players' points and diffs:

    | Sport | Score | Banked |
    |---|---|---|
    | badminton | 21–15 | 21 / 15 |
    | table tennis | 11–7 | 11 / 7 |
    | tennis | 4–2 | **games** |
    | carrom | to its `gameTo`, e.g. 25–13 | 25 / 13 |
    | generic | 9–4 | 9 / 4 |

    `// differential: on the bump, badminton reads 0`.
  - `X-AM-9 RB7-S4 personal points sum across every game or set played`:
    - badminton best of 3 (its variant, no stage rules) 21–15, 18–21, 21–10 → **60 / 46**;
    - tennis 6–4, 6–3 → **12 / 7** games.
  - `X-AM-9 RB7-S8 the americano view and GET /fixtures/{id}/state agree`.
  - `X-AM-9 RB7-S2 a walkover in each offered sport banks 0 points for both pairs` (5).
  - `X-AM-9 RB7-S2 a voided rally takes its point back`.
  - `X-AM-9 RB7-L3 the mexicano draw input and the table read the same per-sport points`.
  - `X-AM-9 RB7-S3 a sport without a points entry is refused PAIR_FORMAT_NO_POINTS_UNIT by name` — a test double; also assert offered = declared.
  - `RB7-L1 the carry-over seeds the next stage from per-sport points`.
- [ ] **Step 2: Red.**
- [ ] **Step 3: Implement.** Counted fixtures only. Afterwards, `grep -a -rn "state->'score'" apps/web/src/server/usecases` shows nothing americano-related.
- [ ] **Step 4:** Smoke **+1**: a badminton court decided by rallies → 21 in `GET …/americano`.
- [ ] **Step 5: Green.**
  - `VERIFY-WEB t4` over:
    - `$UT/americano-points-sports.test.ts`; `$UT/americano-standings-db.test.ts`; `$UT/pair-format-refusals.test.ts`; `$LT/americano-error.test.ts`; every reader of `americanoPlacementTables`.
  - `VERIFY-RULES`; tsc; lint; i18n.
- [ ] **Step 6: Mutate.** Each goes red:
  - `state->'score'` restored (S2, 4 sports); only the last game read (the S4 sum); `pairPointsOf` called on a forfeit (the walkover test); the `no_points_unit` clause removed (S3).
- [ ] **Step 7: Commit** `fix(w7a): bank each sport's own points, summed across games and sets (X-AM-9; RB7-S2–S4, S8)`.

R27: pure; E11; the walkover case + PR A's O10; the sweep.

## Task 5: The panel opens the sport's scorer; match length through the stage's rules; `americano-night`'s short-set rules [standard] (`implementer-sonnet.md` + `frontend-design:frontend-design` / `reviewer-sonnet.md`)

**Rules:** RB7-S1, S4 (329), S6, S7 (screen); rulings 307 and 308 as amended, 329.

**Blocked on** pick 1.

**Pinned:**
- `americano-panel.tsx:161-179` posts `generic.result` (D1);
- the stage-rules editor: `stages-panel.tsx:3518` `StageRulesArea`, testids `stage-format-editor` / `stage-format-save`, `PUT /api/v1/stages/[id]/rules`;
- `server/templates/catalog/americano-night.json:11` (`doubles-noad-mtb10`), `:19`, `:21` (`matchMinutes` 20);
- the D1 tripwire `blog-held-posts.test.ts:47-59`.

**Files:**
- `americano-panel.tsx`: delete `scoreMatch` and the inputs; the court row per pick 1.
- `U/americano.ts`: the view gains `fixture_no` and an href.
- `americano-night.json`:
  - the variant is kept;
  - the stage `config.rules` = `{ bestOf: 1, set: { gamesTo: 4, winBy: 2, tiebreakAt: 4, tiebreakTo: 5, tiebreakWinBy: 1 }, finalSet: "same" }` (keys as re-pinned at Task 0 (f); `finalSet` only if Task 1 row 10 shows the match tie-break otherwise replaces the set);
  - `matchMinutes` **25**.
- The template schema / `createFromTemplate`, only if Task 0 (g) found `config.rules` dropped.
- `stages-panel.tsx` / `stage-rules-merge.ts`, only if Task 1 row 9 found a refused cell.
- `blog-held-posts.test.ts`: retire the D1 assertion here (M9), replaced by `RB7-S6 the americano panel posts no scoring event of its own` (zero `type: "` literals in the panel). The header text and the hand-off stay in Task 13.
- 4 `ui.json`.
- Tests:
  - `components/v2/__tests__/americano-panel-w7b.test.tsx`; `components/v2/__tests__/stage-rules-americano.test.tsx`; `U/__tests__/americano-stage-rules-db.test.ts`; `server/templates/__tests__/catalog.test.ts` (extend).

**Interfaces:** testid `americano-score-<fixture_id>`. There is no variant-default function (329).

- [ ] **Step 1: Failing tests.**
  - Render:
    - `RB7-S6 the panel posts no generic.result and shows no score inputs`;
    - `RB7-S1 a court row opens that fixture's scorer at its fixture number`;
    - `RB7-R4 a failed load shows the localised sentence`;
    - `RB7-S4 the stage-rules editor opens on americano and mexicano stages for every offered sport and offers the engine's match-length keys` — 5 sports × 2 kinds = **10**; the keys come from the engine's declaration (`bestOf`, plus `setTo` / `set` / `gameTo`), never typed.
  - DB:
    - `RB7-S4 a stage bestOf 1 saves on americano and mexicano stages in each offered sport` (10);
    - `RB7-S4 a badminton americano under stage bestOf 1 decides after one game and the table banks 21 / 15`;
    - `RB7-S4 ruling 329 americano-night keeps doubles-noad-mtb10 and carries one short set in its stage rules, 3 courts, 7 rounds, 25-minute slots` (catalog);
    - `RB7-S7 americano-night instantiates and a court plays one short set: 4–2 banks 4 / 2 games; 4–4 goes to a tie-break to 5, never a 10-point match tie-break`. `// differential: Task 1 rows 8, 10`.
- [ ] **Step 2: Red.**
- [ ] **Step 3: Implement** per pick 1.
- [ ] **Step 4: E2E,** `test.describe("W7a-B T5 panel and stage rules")`:
  1. a badminton americano of 8;
  2. set **Best of 1** in the stage's rules through `stage-format-editor`;
  3. court 1's control → the badminton pad;
  4. 21–15 → decided after one game;
  5. the table shows 21 / 15.

  Then:
  - Mobile at 320–834, with folds opened (class 22).
  - Ride along: `grep -a -rn 'americano\|scoreAria\|saveScore\|stage-format' apps/web/e2e`. PR A's typed-score specs are rewritten to the scorer path.
- [ ] **Step 5: Screens** at 1280/768/320.
- [ ] **Step 6: Green.**
  - `VERIFY-WEB t5` over:
    - `$CT/americano-panel-w7b.test.tsx` and `$CT/americano-panel-w7.test.tsx`;
    - `$CT/stage-rules-americano.test.tsx`; `$CT/stages-panel-stage-format.test.tsx`; `$UT/americano-stage-rules-db.test.ts`
    - `src/server/templates/__tests__/catalog.test.ts` and `src/server/templates/__tests__/resolve.test.ts`;
    - `$UT/templates.test.ts`;
    - `src/blog/__tests__/blog-held-posts.test.ts`.
  - `VERIFY-RULES`; tsc; lint; i18n.
- [ ] **Step 7: Mutate.** Each goes red:
  - `generic.result` restored (S6);
  - the template's `rules` dropped (the catalog test and S7);
  - `finalSet` dropped (S7, the 4–4 case — or record that it is equivalent if Task 1 showed no match tie-break);
  - `bestOf` filtered out of the editor (the editor test).
- [ ] **Step 8: Commit** `feat(w7a): panel opens the sport's scorer; match length via stage rules; americano-night one short set (RB7-S1, S4, S6, S7; 329)`.

R27: the same fixture; E11; an expunged row has no control; the 10-cell editor sweep.

---

## Task 6: One order from the engine, and the mexicano draw [critical] (`implementer.md` / `reviewer.md`)

**Rules:** X-AM-8, X-MX-1…5 (app side); RB7-L1–L6, L4a (328), B6 (326), B10, M1–M5, O1, O7, E5, E6, E15 (327); design §5.5.

**Files:**
- `lib/americano-standings.ts`:
  - the order via `rankAmericano`; `StandingsRow` gains `split`, `pointsTenths` and `creditTenths`; PR A's comparator is deleted after parity.
- The `S/generators.ts` mexicano arm.
- `U/americano.ts`: `split_by_draw_seed`.
- 4 `ui.json`.
- Tests: `lib/__tests__/americano-order-parity.test.ts`, `U/__tests__/mexicano-draw-w7b.test.ts`.

**Interfaces:**
- `export function americanoRowsOf(rows: readonly StandingsRow[], presence: ReadonlyMap<string, { sit_out_baseline: number }>): AmericanoRow[]`.
- `export function americanoPlaces(rows: readonly StandingsRow[], settings: AmericanoSettings): StandingsRow[]`.
- Mexicano input:
  - present persons only; `rotation` with the baseline; `seeds` in round 1 only; `partnerHistory` = the History rule; `splitByDrawSeed` stored on `fixtures_generated`.

- [ ] **Step 1: Failing tests.**
  - Pure:
    - `X-AM-8 RB7-L1 the engine order equals PR A's order on PR A's corpus` (count asserted).
    - `X-AM-8 RB7-L4a 26.25 and 26.2857 share a place on the table` — 21 points over 4 games + 1 bye, against 23 over 7 + 1, both **26.3**. At an equal diff: `shared: true`. With Task 0's diffs: the +6 row first.
    - `RB7-L4 a shared place displays by name, never by playerId`.
  - DB (`it.skipIf(!HAS_DB)`; generic, badminton):
    - empty first: `RB7-E5 a mexicano whose players all withdrew shows no players left and offers Finish`;
    - `X-MX-5 RB7-E6 a mexicano of 3 present players is refused by name at Draw next round`;
    - `X-MX-2 RB7-M2 places 1–4 play court 1 and 5–8 court 2 after round 1`;
    - `X-MX-3 RB7-M3 M4 a court whose 1+4 v 2+3 repeats a partnership plays 1+3 v 2+4`;
    - `RB7-E15 a cancelled court's partnership is not repeat history` — the same four, whose earlier court was cancelled, play 1+4 v 2+3 again;
    - `RB7-O1 a no-show court's partnership is history`;
    - `X-MX-2 RB7-B6 ruling 326 of five on one court, fewer sit-outs plays even when placed fifth; among equal sit-outs the lowest placed sits`;
    - `X-MX-4 RB7-L6 a shared place at the court boundary is split by the draw seed and labelled`;
    - `X-AM-8 RB7-L4a the mexicano seating treats 26.25 and 26.2857 as a shared place` — over seeds 1…20, both orders occur, each > 0;
    - `X-MX-1 RB7-M1 round 1 follows entrant seeds when set; without seeds, the stored draw seed`;
    - `RB7-O7 a late joiner is seated at the next draw by 0 points`;
    - `RB7-E15 ruling 327 a cancelled court is no sit-out and the next round draws`;
    - **`RB7-M5 auto_progress never completes an open-ended mexicano; only Finish does`** — PR A's file (`grep -a -rln 'auto_progress' apps/web/src/server --include='*.test.ts'`) joins Step 5. If there is none, this test is the pin.
- [ ] **Step 2: Red.**
- [ ] **Step 3: Implement.** Delete PR A's comparator only once parity is green.
- [ ] **Step 4:** Smoke **+1**: a forced boundary tie → a row with `split: true`. E2E, `test.describe("W7a-B T6 order")`: the tie reads "2=".
- [ ] **Step 5: Green.**
  - `VERIFY-WEB t6` over:
    - `$LT/americano-order-parity.test.ts`; `$LT/americano-standings.test.ts`; `$UT/mexicano-draw-w7b.test.ts`; `$UT/mexicano-next-round.test.ts`; `$UT/americano-standings-db.test.ts`; `$LT/status-set-sweep.test.ts`; PR A's `auto_progress` file.
  - `VERIFY-RULES`; tsc; lint; i18n.
- [ ] **Step 6: Mutate.** Each goes red:
  - rotation = byes only (B6 / B10); an app re-sort by exact credit (L4a); `auto_progress` completes the mexicano (M5); `partnerHistory: []` (M4); cancelled courts included in the history (E15); no-show courts excluded from the history (O1); `seeds` passed after round 1 (M1).
- [ ] **Step 7: Commit** `feat(w7a): one engine order for table and mexicano draw (X-AM-8, X-MX-1..5; 311, 326–328)`.

R27: PR A's M7 refusal; E5; a withdrawn player is not in `rows`; badminton.

## Task 7: `americano_presence` (V575), the 32 cap at setup, and the americano draw on Generate [critical] (`implementer.md` / `reviewer.md`)

**Rules:** X-AM-1…5 (app side); RB7-A1–A4, A6, A8–A11, B1–B3, B7, B9, E3, E8, E14 (at setup); FX-G8, FX-G9.

**Files:**
- Create `db/migration/deltas/V575__w7a_americano_presence.sql` and `U/americano-presence.ts`.
- `S/generators.ts`: write the round-1 presence.
- `U/americano.ts`: the loader reads presence.
- `lib/americano-standings.ts`: `StandingsPerson` gains `joined_before_round`, `left_after_round` and `sit_out_baseline`; PR A's `created_at` bye clause is replaced.
- `server/api-v1/schemas/stages.ts`: `courtCount` and `rounds` are int ≥ 1. Also `openapi.ts`.
- **`lib/format-max-entrants.ts:11-15`** answers `AMERICANO_MAX_PLAYERS` (from the engine) for americano and mexicano (I7). Its callers then cap at setup: the builder card, registration (`places-left.ts`), Start, and the create door. Re-point the `format-max-entrants-doors.test.ts:173` premise.
- Test: `U/__tests__/americano-generate-w7b.test.ts`.

**Interfaces:**
- SQL:
  ```sql
  create table americano_presence (
    stage_id uuid not null references stages(id) on delete cascade,
    person_id uuid not null references persons(id) on delete cascade,
    org_id uuid not null references orgs(id) on delete cascade,
    joined_before_round int not null check (joined_before_round >= 1),
    sit_out_baseline int not null default 0 check (sit_out_baseline >= 0),
    left_after_round int null check (left_after_round >= 0),
    updated_at timestamptz not null default now(),
    primary key (stage_id, person_id)
  )
  ```
  - RLS is enabled **and** forced.
  - Grant `select, insert, update, delete` to `app_user`, with **four** org-scoped policies (I6; `fixture_absences` has no update).
- `U/americano-presence.ts`:
  - `export async function readPresence(tx: Tx, stageId: string): Promise<Map<string, { joined_before_round: number; sit_out_baseline: number; left_after_round: number | null }>>`;
  - `export async function writeRoundOneField(tx: Tx, stageId: string, orgId: string, personIds: readonly string[]): Promise<void>`.
- A stage with no rows reads `{1, 0, null}`.

- [ ] **Step 1: Failing tests** (`it.skipIf(!HAS_DB)`, generic):
  - empty first: `RB7-E1 Generate on 0 players writes no presence row and answers STAGE_NOT_READY`;
  - `X-AM-1 RB7-A4 8 players, 2 courts, 7 rounds: 14 rows and 28 distinct partner pairs, 0 byes`;
  - `RB7-A3 9/2/9: 36 pairs, each player sits once` (`// differential: observation 3`);
  - `X-AM-2 RB7-A6 8/2/5: 20 pairs, 0 repeats`;
  - `X-AM-3 RB7-A5a 12/2/11: 4 sit out each round, 0 repeat partners` (a bar of 11);
  - `X-AM-5 RB7-B1 B2 6/1/6: each sits twice; 5/1/5: each plays 4` (`// differential: observation 4`);
  - `RB7-A9 a sit-out is no row: Σ rows = c* × R`;
  - `RB7-E3 courtCount 0 refused at create AMERICANO_NEEDS_COURT`;
  - `RB7-E8 rounds 0 refused AMERICANO_ROUNDS_INVALID`;
  - `RB7-E14 the builder and registration stop at 32 players with guidance` — `formatMaxEntrants` = `AMERICANO_MAX_PLAYERS` for both kinds; a 33rd registration is refused; the builder max shows 32;
  - `RB7-E14 a 33rd entrant cannot Generate`;
  - `RB7-B7 a person absent from round 1 has no bye before joined_before_round`;
  - `RB7-B9 deleting the stage removes its presence rows`;
  - `RB7-B9 another org cannot select, insert, update or delete presence (RLS)` (4);
  - `RB7-A8 Generate twice before Start stores the same draw`.
- [ ] **Step 2: Red.**
- [ ] **Step 3: Implement.** **Re-check the migration number on every origin branch before the commit.**
- [ ] **Step 4:** Smoke **+1**: Generate 8/2/7 → 14 fixtures. E2E, `test.describe("W7a-B T7 generate")`: 8/2/7, 9/2/9, and **5 and 6 players** on 1 court (M7).
- [ ] **Step 5: Green.**
  - `VERIFY-WEB t7` over:
    - `$UT/americano-generate-w7b.test.ts`; `src/server/__tests__/rls-coverage.test.ts`; `$UT/americano-standings-db.test.ts`; `$LT/americano-standings.test.ts`; `$UT/withdrawal-americano.test.ts`; `$UT/format-max-entrants-doors.test.ts`; `src/server/api-v1/__tests__/openapi-coverage.test.ts`
    - every file `grep -a -rln 'formatMaxEntrants\|places-left' apps/web/src --include='*.test.ts*'` lists.
  - `VERIFY-RULES`; tsc; lint; `openapi:gen`.
- [ ] **Step 6: Mutate.** Each goes red:
  - the presence write skipped (B7); `created_at` back in the bye clause (B7); the RLS predicate `true` (RLS); the update policy dropped (RLS update); `min(1)` dropped (E3 / E8); `formatMaxEntrants` back to `null` (E14 at setup).
- [ ] **Step 7: Commit** `feat(w7a): V575 americano presence; 12.0.0 draw on Generate; 32 cap at setup (X-AM-1..5; RB7-A, B, E14)`. The body says "Data changes: V575, new empty table; no backfill".

R27: the same draw; E1; Task 8; badminton 8/2/7.

## Task 8: Late arrivals and early leavers redraw the unplayed rounds; below four cancels them [critical] (`implementer.md` / `reviewer.md`)

**Rules:** X-AM-7 (app side); RB7-A12, B9, O1, O5–O10, E13, E15; FX-G12; the designer's call on 314.

**Pinned:**
- `U/entrants.ts:444-455`;
- `S/generate-tx.ts:353,620-650`;
- `U/withdrawal.ts:232,653-664,794`;
- `pairEntrantsFor` (`S/generators.ts:42`, module-private).

**Files:**
- Create `lib/americano-redraw.ts` (planner) and `S/americano-redraw.ts` (driver).
- Export `pairEntrantsFor` and add its line in `S/index.ts`.
- `U/entrants.ts`: a late individual on a started stage → presence, with `joined_before_round` = the first round with no started fixture and `sit_out_baseline = joinerSitOutBaseline(present rotations)`. Then americano redraws.
- `U/withdrawal.ts` (americano/mexicano):
  - set `left_after_round`; unstarted rounds are redrawn, not expunged; the leaver's **unstarted** court in a started round → `recordAmericanoNoShow`; their **in-play** court → `core.abandon`; a decided or time-called court is left as it is.
- 4 `ui.json`.
- Tests: `lib/__tests__/americano-redraw.test.ts`, `U/__tests__/americano-redraw-db.test.ts`.

**Interfaces:**
- `export interface StoredAmericanoRow { id: string; ext_key: string; round_no: number; started: boolean; status: string; expunged: boolean; home_persons: readonly string[]; away_persons: readonly string[] }`
- `type Teams = { team1: [string, string]; team2: [string, string] }`
- `export type AmericanoRedrawPlan = { kind: "noop" } | { kind: "cancel_rest"; cancel: string[] } | { kind: "patch"; fromRound: number; update: ({ id: string } & Teams)[]; insert: ({ ext_key: string; round_no: number } & Teams)[]; delete: string[] }`
- `export function planAmericanoRedraw(input: { rows: readonly StoredAmericanoRow[]; present: readonly string[]; courtCount: number; rounds: number; sitOuts: ReadonlyMap<string, number>; drawSeed: number }, redraw: typeof redrawAmericano): AmericanoRedrawPlan`:
  - history = the History rule (cancelled courts excluded);
  - fewer than 4 present → `cancel_rest`.
- `export async function redrawAmericanoRemaining(tx: Tx, stageId: string): Promise<AmericanoRedrawPlan>`. Under the `division:` lock it:
  - updates rows in place, keeping the slot; inserts unslotted rows; deletes with `FIXTURE_DELETED_REASON` + `cancelBoardInvites`; deletes pair entrants left on no fixture; appends `fixtures_generated` (`reason: "americano_redraw"`, the same `draw_seed`).

- [ ] **Step 1: Failing tests.**
  - Pure, empty first:
    - `RB7-O9 an unchanged unstarted session is a noop`;
    - `RB7-E13 four present → three: cancel_rest lists every unstarted row and nothing else`.
  - DB (`it.skipIf(!HAS_DB)`):
    - `X-AM-7 RB7-O6 a late arrival before round 4 of 7 redraws rounds 4–7 only; rounds 1–3 untouched` — byte-equal; 0 repeat partners (bar 8). `// differential: observation 6`.
    - `RB7-O6 a late joiner during a started round redraws only the rounds after it, slots kept`.
    - `RB7-O6 a second late arrival before the same round is seated too` (class 13).
    - `RB7-B9 the joiner's baseline is the present minimum and B1 holds every later round`.
    - `RB7-B7 the joiner's missed rounds are neither byes nor credited`.
    - `RB7-O8 an early leaver after round 5 shows "left after round 5", keeps their points, rounds 6+ redrawn without them`.
    - `RB7-O8 a leaver's left_after_round is written under app_user (RLS)`.
    - `RB7-O8 a leaver's unstarted court in a started round becomes a no-show: partner and opponents credited, the leaver 0`.
    - `RB7-O8 a leaver's in-play court is abandoned: game-out credits all four`.
    - `RB7-O8 a leaver's time-called court keeps its recorded result`.
    - `RB7-E15 a redraw does not treat a cancelled court's partnership as history`.
    - `RB7-O9 a redraw leaves no orphan pair entrant`.
    - `RB7-E13 an americano that drops to three present cancels its unplayed rounds and can be completed`.
    - `RB7-O7 a mexicano late joiner sits in turn from the baseline`.
    - `RB7-O5 a re-join replaces the presence row`.
    - `RB7-A8 a redraw reads the seed Generate recorded`.
    - `RB7-O10 a withdrawn player is never re-seated by a later redraw`.
    - `RB7-E14 a 33rd player cannot join a started session`.
- [ ] **Step 2: Red.**
- [ ] **Step 3: Implement.** The plan is computed before the first write.
- [ ] **Step 4:** Smoke **+1**: a 9th added → the later rounds hold 9 distinct persons. E2E, `test.describe("W7a-B T8 late and early")`.
- [ ] **Step 5: Green.**
  - `VERIFY-WEB t8` over:
    - `$LT/americano-redraw.test.ts`; `$UT/americano-redraw-db.test.ts`; `$UT/withdrawal-americano.test.ts`; `$UT/americano-no-show.test.ts`; `$UT/americano-generate-w7b.test.ts`; `$UT/template-placement-sweep.test.ts`
    - every file `grep -a -rln 'americanoPairsHolding\|admitSwissLateEntrant\|hasRootTableStage' apps/web/src --include='*.test.ts'` lists.
  - `VERIFY-RULES`; tsc; lint; i18n.
- [ ] **Step 6: Mutate.** Each goes red:
  - a redraw from round 1 (O6); slots dropped (Review Focus 3); history ignored (0-repeat); cancelled courts counted as history (E15); the leaver kept in `present` (O9); the leaver's unstarted court voided instead of a no-show (O8 no-show); a threshold of 3 (E13); the orphan delete removed (O9 orphan); the lock removed (a two-connection add — record it if it stays green).
- [ ] **Step 7: Commit** `feat(w7a): late/early changes redraw unplayed rounds in place; below four cancels (X-AM-7; RB7-O5–O9, E13, E15)`.

R27: noop; `cancel_rest` at 3; the leaver cases; a badminton late join.

---

## Task 9: Timed rounds on the server — four doors, the flag, Time policed, a level Time is a draw, abandoned-in-timed counts [critical] (`implementer.md` / `reviewer.md`)

**Rules:** X-AM-11, X-DR-1 (app side); RB7-T1–T8, O2, L1; rulings 312, 319, 323, 329.

**Pinned:**
- PR A's `refuseTimedUntilPrB` at four doors: PATCH, `createStages`, `replaceStages`, `createFromTemplate`;
- Task 2's two guards;
- `DRAW_NOT_ALLOWED` (`append-event.ts:731-741`);
- `resolveFixtureCfg` (`fixture-cfg.ts:119`).

**Files:**
- **The four doors (I5).** In `lib/americano-settings.ts`, delete `refuseTimedUntilPrB`. Timed now requires `roundMinutes` 5–120 at every door, else 422 `AMERICANO_ROUND_MINUTES_REQUIRED`. The doors:
  - `S/americano-settings.ts` (PATCH); `S/stage-graph.ts` (`createStages` / `replaceStages`); `U/templates.ts` (`createFromTemplate`).

  Retire `AMERICANO_TIMED_NOT_YET` and its locale keys.
- **The lock (M11):** `patchAmericanoStage` refuses `AMERICANO_SETTINGS_LOCKED` once any fixture of the stage has a `config_snapshot` (its first event), not only at the first start.
- **`fixture-cfg.ts`:** the stage layer sets `timed: true` iff `stage.kind === "americano"` and `matchLength === "timed"`. Otherwise the cfg is byte-identical. No new call site.
- **`append-event.ts`:**
  - the app guard is `timeCallAdmitted(module, cfg)` && in play, with reasons `not_americano` / `game_out` / `not_in_play`;
  - the draw guard exempts an outcome whose fold carries `timeCall`.
- **`lib/americano-standings.ts` + `U/americano.ts`:** O2 — a started `abandoned` fixture in a timed session counts.
- **`U/fixtures.ts` `loadFixturePadCfg`:** adds `americanoTiming: { roundMinutes } | null`. Display only.
- 4 `ui.json`.
- Tests: extend `time-called-policy.test.ts`; create `U/__tests__/americano-timed-db.test.ts`.

- [ ] **Step 1: Failing tests** (`it.skipIf(!HAS_DB)` unless pure; the offered sweep; expected from scripted events):
  - Empty first, pure: `RB7-T1 the resolved cfg carries timed only for a timed americano or mexicano` — game-out, league, knockout, timed americano and timed mexicano × 5 sports = **25**. The game-out cfg deep-equals the pre-task one.
  - `RB7-T1 timed with minutes is accepted and without minutes is refused at each of the four doors` (4 × 2 = **8**; PR A's four door tests rewritten).
  - `RB7-T1 a note on a scheduled fixture locks the settings`.
  - Time outcomes:
    - `X-AM-11 RB7-T4 Time at 0–0 is a draw with 0 points each and diff 0` (5);
    - `X-AM-11 RB7-T2 the leading pair at Time wins and both pairs bank the points as recorded` (5);
    - `X-AM-11 RB7-T7 the target is the merged cfg's: badminton best of 3, Time at 0–0 in game 2 after 21–15 wins 21–15` (329);
    - `X-AM-11 X-DR-1 RB7-T3 a level score at Time is a draw in each offered sport, no win` — §12: badminton 15–15, tennis 3–3 games, carrom 7–7, tt 5–5, generic 4–4. `// differential: on Task 2's commit, tennis answers DRAW_NOT_ALLOWED`;
    - `X-AM-11 RB7-T3 Time mid tie-break in tennis (4–4 games, tie-break 3–2) is a draw on games` (M7).
  - **After Time (I8):**
    - `X-AM-11 RB7-T2 after Time seven kinds are refused` — a sport event, a second Time, `core.forfeit`, `core.settle`, `core.abandon`, `core.award`, and a `core.void` of another event. Each answers `TIME_CALLED_NOT_OFFERED` `time_called`. 7 kinds × 5 sports = **35**.
    - `X-AM-11 RB7-T2 after Time core.finalize, core.note and the void of the Time are admitted` — 3 × 5 = **15**. After the void, play reopens.
  - `RB7-T2 a void of the Time reopens play and a second Time decides by the new score`.
  - `RB7-T2 withdrawal and the public player-matches line read a time-called match as decided` (C2: `deciderPending`, `public-player-matches.ts`).
  - `RB7-T7 Time after badminton reaches 21 is refused by name` (`already_decided`).
  - `RB7-T5 core.time_called is refused TIME_CALLED_NOT_OFFERED outside a timed americano` — league `not_americano`, game-out `game_out`, scheduled `not_in_play`, a second Time. 4 × 5 = **20**.
  - `RB7-T5 RB7-R4 with the app guard bypassed, the engine's refusal on an unflagged match still reaches the organiser translated` (5).
  - `RB7-O2 an abandoned court in a timed session counts its recorded points, the leader wins, level is no win`; `RB7-O3 an abandoned game-out court still credits all four`.
  - `RB7-T8 a time-called badminton fixture refuses a write at engine_epoch foldEpochOf − 1 (426)`.
  - `RB7-T6 the pad load carries the round length for a timed americano fixture and null otherwise`.
- [ ] **Step 2: Red.**
- [ ] **Step 3: Implement.** The draw exemption reads the fold's `timeCall`, never the event type.
- [ ] **Step 4: Smoke +3:**
  - a timed PATCH answers 200; Time on an in-play generic americano fixture answers 2xx `decided`; Time on a game-out fixture answers 422.

  E2E, `test.describe("W7a-B T9 timed")`: the same three.
- [ ] **Step 5: Green.**
  - `VERIFY-WEB t9` over:
    - `$UT/time-called-policy.test.ts`; `$UT/americano-timed-db.test.ts`; `$LT/americano-engine-refusal.test.ts`; `$UT/americano-settings.test.ts`; `$UT/scoring-engine-epoch.test.ts`; `$UT/americano-standings-db.test.ts`; `$LT/americano-standings.test.ts`
    - every file `grep -a -rln 'resolveFixtureCfg\|bracket-overlay-callers\|DRAW_NOT_ALLOWED\|LEVEL_RESULT_IN_BRACKET\|refuseTimedUntilPrB\|AMERICANO_TIMED_NOT_YET\|createFromTemplate\|replaceStages' apps/web/src --include='*.test.ts'` lists.
  - `VERIFY-RULES`; tsc; lint; i18n; `openapi:gen` if a description changes.
- [ ] **Step 6: Mutate.** Each goes red:
  - the flag never set; the flag set on every americano stage (25-shape); one door's refusal restored (its door test); the snapshot lock removed (the note test); the guard's `timed` clause → `true` (`game_out`); the in-play clause; the `time_called_final` translation; the draw exemption; the exemption keyed on the event type; the O2 clause; the minutes requirement.
- [ ] **Step 7: Commit** `feat(w7a): timed rounds at every door; Time policed, translated, level is a draw (X-AM-11, X-DR-1; RB7-T1–T8, O2)`.

R27: a second Time is refused; 0–0; the time-called leaver (Task 8); the five-sport sweep.

## Task 10: The screens — Time control on every scorer door, timed and rounds setup, row labels, late-join notice [critical] (`implementer.md` + `frontend-design:frontend-design` / `reviewer.md`)

The control posts a result-deciding event (M10).

**Rules:** RB7-T1, T2, T5, T6, A6, E8, E14, L6, O5, O6, O8, S1 (remote scoring); R4. **Blocked on** picks 2–6.

**Files:**
- The pad page `app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/f/[no]/page.tsx:112-119,288,408` **and** the device-link page `app/score/[token]/page.tsx:12` (I4): both thread the resolved `cfg` and `americanoTiming`.
- The control:
  - per pick 2, in `components/v2/scorepad/v3/pad-host.tsx` or `scorebug.tsx` (read `docs/superpowers/specs/2026-09-02-scorepad-v3-phone-composition-design.md`: one DOM, no phone twin);
  - shown iff `timeCallAdmitted(module, cfg)` and the match is in play — `americanoTiming` only labels the minutes;
  - after Time, the pad reads `foldedFactsOf` (Task 2), so it shows decided and only take-back.
- `americano-panel.tsx`: picks 3–5.
- The entrants add flow: pick 6.
- 4 `ui.json`.
- Tests:
  - `components/v2/scorepad/v3/__tests__/time-control.test.tsx`; `americano-panel-w7b.test.tsx`; `app/score/[token]/__tests__/page.test.tsx`.

**Interfaces:** testids `pad-time-call`, `pad-time-confirm`, `americano-round-minutes`, `americano-rounds`, `americano-row-split-<person_id>`, `americano-row-left-<person_id>`.

- [ ] **Step 1: Failing tests.**
  - `RB7-T5 the pad offers Time exactly where timeCallAdmitted(module, cfg) answers true` — 5 sports × {game out, timed, league} = **15**, from the engine predicate.
  - `RB7-S1 RB7-T5 the device-link scorer offers Time on a timed in-play fixture`.
  - `RB7-T2 a timed in-play fixture shows Time, and its confirm names the score that will stand`.
  - `RB7-T2 after Time the pad, from its own fold, shows the match decided and offers take-back and no scoring control`.
  - `RB7-T6 the round length shows on the scorer and the panel, and no clock runs`.
  - `RB7-T1 the settings card opens at play the game out; choosing timed asks for minutes, opening at <pick 3's value>` (class 19; the value pinned from the pick).
  - `RB7-A6 the rounds hint names the full-whist length for 12 players on 3 courts (11)`.
  - `RB7-L6 a seed-split row shows its label`.
  - `RB7-O8 a leaver's row shows "left after round 5" and stays ranked`.
  - `RB7-O5 a joiner's row shows the round they joined`.
  - `RB7-R4 a tap after Time shows the localised sentence` — the pad's client-side refusal through `refusalText`, 4 locales.
- [ ] **Step 2: Red.**
- [ ] **Step 3: Implement** per the picks. Time posts `core.time_called {}` through the pad's send path.
- [ ] **Step 4: E2E,** `test.describe("W7a-B T10 timed screens")`:
  1. timed, 15 min;
  2. court 1 from the panel;
  3. badminton to 15–15;
  4. Time, confirm → **the pad** shows the match decided with no scoring controls;
  5. the table shows 15 each and no win;
  6. a tap on a now-hidden control is impossible, and the API refusal shows the **Spanish** sentence in an `es` org (I3).

  Then:
  - The same on the device-link page.
  - Mobile 320–834: Time is reachable, folds opened (class 22), every overflow the reachable kind (class 23).
  - Ride along: `grep -a -rn 'pad-take-back\|match-actions\|scorebug\|score/' apps/web/e2e`, plus all of `e2e/mobile/`.
- [ ] **Step 5: Screens** at 1280/768/320, and a control-set diff of the scorer at 320 vs 1280.
- [ ] **Step 6: Green.**
  - `VERIFY-WEB t10` over:
    - `src/components/v2/scorepad/v3/__tests__/time-control.test.tsx`;
    - `$CT/americano-panel-w7b.test.tsx` and `$CT/americano-panel-w7.test.tsx`;
    - `src/app/score/[token]/__tests__/page.test.tsx`;
    - `src/components/v2/scorepad/__tests__/module-client-time-called.test.ts`;
    - the pad render tests `grep -a -rln 'pad-host\|PadHost' apps/web/src/components --include='*.test.tsx'` lists.
  - `VERIFY-RULES`; tsc; lint; i18n.
- [ ] **Step 7: Mutate.** Each goes red:
  - the control gated on `americanoTiming` instead of `timeCallAdmitted` (the 15-cell test); the device-link page unthreaded; the pad reading facts without `timeCall` (the after-Time render); the split label removed (L6).
- [ ] **Step 8: Commit** `feat(w7a): Time control on every scorer door; timed/rounds setup; table labels (RB7-T1–T6, L6, O5, O8)`.
  - Smoke **+1**: a timed in-play fixture's pad HTML holds `data-testid="pad-time-call"` (anchor on `="`).

R27: a second tap is refused; Time at 0–0; the left label; tennis on mobile.

---

## Task 11: The placement sweep re-proves americano on the new draw, and mexicano per press [standard] (`implementer-sonnet.md` / `reviewer-sonnet.md`)

**Rules:** RB7-A9, M9, E12. **Pinned:** `U/__tests__/template-placement-sweep.test.ts:97-104,109`. Test-only.

- [ ] **Step 1:** If PR A's removal is absent, do it (`EXCLUDED_COUNT = 1`, with `ladder` naming W7b).
- [ ] **Step 2:** `RB7-A9 every americano row Generate seats on the whist or 325-bar draw holds a time and a court after Auto-schedule; a sit-out is no row`:
  - fields 5 and 8 (3 → `STAGE_NOT_READY`); rows = c* × R; time **and** court on every row; the sweep's sport axis
  - after a late-join redraw, updated rows keep their slots and inserted rows are placed by a second Auto-schedule.

  `// differential: PR A's pivot generator`.
- [ ] **Step 3:** Re-run PR A's `RB7-M9` on `drawMexicanoRound`.
- [ ] **Step 4:** `VERIFY-WEB t11 $UT/template-placement-sweep.test.ts`; `VERIFY-RULES`.
- [ ] **Step 5: Mutate.** Each goes red: the second Auto-schedule skipped; the count back to 3.
- [ ] **Step 6: Commit** `test(w7a): placement re-proved on the 12.0.0 draw and redraw (RB7-A9, M9)`.

Four types: unit; E2E in Task 14; smoke n/a; regression = the differential.

## Task 12: `matrix:model` drives americano and mexicano [standard] (`implementer-sonnet.md` / `reviewer-sonnet.md`; the reviewer may escalate)

**Rules:** design §6.7; R29; RB7-B1, L3, O4, O9, E12. **Pinned:** `tools/matrix/lib/model/state.ts:485-490`, `:588`.

**Files:**
- `state.ts`: americano and mexicano are driven; `ladder` stays refused.
- Create `tools/matrix/lib/model/americano.ts`. Its commands:
  - score on the sport's own events, under stage `bestOf: 1` or the variant; forfeit; abandon; Time; draw next round; late join; withdraw.
- Tests: create `tools/matrix/__tests__/model-americano.test.ts`; update the refused-row counters.

- [ ] **Step 1:** `RB7-E12 the model drives americano and mexicano and refuses ladder` (commands > 0 per row, counted).
- [ ] **Step 2: Invariants** after every command. Each is counted:
  - B1 spread ≤ 1; L3: the draw input = the table; O9: no unplayed row names a leaver, and nobody plays twice in a round; O4: a terminal round offers the door; after Time, scoring is refused by name; no 5xx.
- [ ] **Step 3: Implement.** Re-derive the counts by hand: 2 rows move to driven.
- [ ] **Step 4:** `VERIFY-MATRIX t12 __tests__/model-americano.test.ts <counting files>`; tsc; `pnpm matrix:single-sport -- --check --against HEAD`; `VERIFY-RULES`.
- [ ] **Step 5: Mutate:** the B1 check dropped ⇒ a skewed test double goes red.
- [ ] **Step 6: Commit** `test(matrix): model drives americano and mexicano (RB7-B1, L3, O4, O9)`.

Four types: unit; regression = Step 1; E2E/smoke n/a.

## Task 13: Help and blog follow the product; the blog hand-off [standard] (`implementer-sonnet.md` / `reviewer-sonnet.md`; load `.claude/skills/docs-follow-product/SKILL.md`)

**Files:**
- `apps/web/content/help/divisions/americano-and-mexicano.md`. Cover:
  - the sport and variant are chosen first; **set a shorter match in the stage's rules** ("Best of 1", a short set); points summed across games or sets (games in tennis)
  - "with enough courts, everyone partners everyone once; otherwise nobody repeats a partner for the first N rounds";
  - even sit-outs; Time ("after Time, only undo"); late arrivals and leavers; the 32 cap.

  No over-claim.
- The `blog-held-posts.test.ts` header → "D1 fixed by W7a PR B (Task 5); post #22 handed to the blog session". Keep `HELD`.
- Sweeps: `lifecycle.md`, `add-a-match.md`, `templates.americanoNight.desc` (it must not name a variant or "short default"), `marketing.json`.

- [ ] **Step 1: Write the help** and the header.
- [ ] **Step 2: Sweeps — whole paths only (M5).**
  - List the files: `ls $LT/help-*.test.ts src/server/__tests__/help-*.test.ts src/app/help/__tests__/*.test.ts* src/server/__tests__/blog-*.test.ts src/blog/__tests__/*.test.ts src/app/blog/__tests__/*.test.ts* > $S/docs-files.txt`.
  - Run `VERIFY-WEB t13-help` on the help and blog-help-links files (DB, pending 0); Run `DATABASE_URL= VERIFY-WEB t13-blog` on the blog files; `grep -a -rl americano apps/web/src/blog/examples` must print nothing.
- [ ] **Step 3: Hand-off** `$S/handover-blog.md`, a recommendation (class 17):
  - D1 is fixed by PR B (#N): each sport's own scorer and points, summed across games (games in tennis); match length in the stage's rules; whist / 325-bar draws; even sit-outs; mexicano repeat-avoidance.
  - Post #22 can be re-proved from `6d6a8322b9^`.
  - Post #23 can state repeat-avoidance.
- [ ] **Step 4: Commit** `docs(w7a): americano help for PR B; post #22 handed to blog`.

Four types: unit = the sweeps; E2E/smoke n/a; regression = Task 5's S6 replacement.

## Task 14: Walkthrough, the through-the-panel sport sweep, smoke whole, truth run again, `matrix:model` before merge [standard] (`implementer-sonnet.md` / `reviewer-sonnet.md`)

**Files:**
- Create `apps/web/e2e/walkthrough/w7-americano-organiser.spec.ts`. Read `e2e/walkthrough/README.md`; model it on PR A's `w7-mexicano-organiser.spec.ts`.
- Finish the app B spec, the mobile spec and `w7AmericanoB.ts`.

- [ ] **Step 1: The R26 sweep THROUGH THE PANEL** — `test.describe("W7a-B S7 every offered sport through the panel")`:
  - The offered set is derived (= 5).
  - Per sport:
    1. an americano of 4 on its division variant;
    2. stage `bestOf: 1` (tennis: the short set) via the stage-rules editor;
    3. Generate;
    4. open court 1's scorer **from the panel**;
    5. drive the real scorer to a decided match (Task 0 (j)'s path);
    6. return; the four rows equal the scripted units.
  - **Plus a badminton mexicano** scored through the panel the same way.
  - **Plus a timed session per offered sport**: Time at a level score through the pad → a draw on the table (M7).
  - Budget: `Math.max(FLOOR, taps × (HOLD_MS + slack))` (class 20). Sports asserted = 5, and timed sports = 5.
- [ ] **Step 2: Walkthrough** (desktop, asserting the screen):
  1. `americano-night` — its stage rules show one short set, 25-minute slots, and own average / game out;
  2. Generate;
  3. Auto-schedule;
  4. score round 1 from the panel;
  5. a 13th joins before round 3;
  6. one withdraws after round 3;
  7. a timed session — Time at a level score → a draw;
  8. Finish.
- [ ] **Step 3: Files whole.** Every describe of Tasks 2 and 5–10; `serial` only for shared state; no `test.skip`.
- [ ] **Step 4: Smoke.** `SMOKE_ONLY=w7AmericanoB npm run test:smoke`:
  - `EXPECTED_CHECKS` = **9**: T2, T4, T6, T7, T8 and T10 +1 each; T9 +3.
  - Zero fails. Paste the raw counts.
- [ ] **Step 5: Truth run again**, cell by cell:
  - nothing previously ✅ or ⛔ goes red; C9 and boardgame stay ⛔; the offered cells are ✅.

  `VERIFY-WEB t14 $UT/americano-truth-b.test.ts` → `$S/truth-after.md`.
- [ ] **Step 6: `matrix:model` before merge.** Run `pnpm run matrix:model -- --run-id w7a-b-premerge --cell 'americano|<sport>' --cell 'mexicano|<sport>'` × 5, with `--runs 50` (quoted, M13).
  - Exit 0 is required; exit 1 is a finding for its owning task.
  - The report goes in the PR body.
- [ ] **Step 7: Final screens** at 1280/768/320.
- [ ] **Step 8: Commit** `test(w7a): organiser walkthrough; every offered sport through the panel; e2e, mobile, smoke`.

---

## Task 15: Whole-PR review (never skipped) [critical] (`reviewer.md`, Opus)

- [ ] **Step 1: Branch gate (scoped).**
  - `VERIFY-WEB t15` over every task's files; `VERIFY-MATRIX` / `VERIFY-REF` / `VERIFY-SCHED` / `VERIFY-BENCH`; `VERIFY-RULES`; tsc ×5; lint; `i18n:check`; `git diff main --stat`: `openapi/` from Tasks 2, 4, 7 and 9 only; `db/` V575 only.
- [ ] **Step 2: Review** against `main`, this plan, design §5–§6.6, the rulebook, and rulings 307–329 → `/Users/ashokhein/github/seazn.club/.superpowers/sdd/2026-12-03-w7a/app-b-review.md`. By name:
  - (a) **Inert seams:** each has a real producer and consumer, the screen included; (b) **One engine copy** (`pnpm why`); no manifest left on `^11`; (c) **Every fold-facts site** uses `foldedFactsOf`; the pad shows a time-called result; (d) **Every per-core-type table** has `core.time_called`.
  - (e) **The Time policy** holds at the funnel and on every scorer door, server and pad ask `timeCallAdmitted`, and every refusal is translated on its surface.
  - (f) **The bump commit alone** compiles and refuses Time; (g) **328** holds in both the table and the draw; (h) **`auto_progress`** never completes an open mexicano.
  - (i) **No default or new variant** anywhere (`grep -a -rn 'defaultVariant\|single-21\|one-short-set\|icf-single' apps tools packages` prints nothing); the stage rules reach the scorer.
  - (j) **R27** answered per task; (k) **Equivalent mutants** really are equivalent; (l) **Each Review Focus line** has its test; (m) **The epoch notes** are in the PR body.
- [ ] **Step 3:** The owning task's class fixes each finding. Re-review, then re-run Step 1.

## Task 16: PR, `_INDEX.md`, hand-offs — orchestrator

- [ ] **Step 1: `_INDEX.md`** (append only): the W7 row; the confirmed premises; "proved by `<file>` (PR B)" per row.
- [ ] **Step 2: PR body** (`mattpocock-skills:pr`, with the docs-follow-product checklist):
  - the R27 line; behaviour changes outside americano (Time refused; five epoch floors; `core.time_called` on the timeline; the 32 cap at setup); Epoch; "Data changes: V575 (new empty table); no backfill"; the R24 picks; mutation and pin lines; truth tables; the `matrix:model` report; the census; help and blog; "Found, not fixed";
  - the plan's and designer's calls: the History rule; redraw in place; a leaver's court as a no-show; abandoned-in-timed counted; `timed` in `resolveFixtureCfg`; the settings lock at the first event; `americano-night` at 7 × 25 minutes.
- [ ] **Step 3: Hand-offs**, each a recommendation with reasons (class 17): **blog** (Task 13); **capture:** "bump to ≥ 12.0.0 — until then refused in the five sports; its pad needs the Time control and `foldedFactsOf`"; **engine close-out:** the proving paths; **W7b:** presence and the redraw are americano-only.
- [ ] **Step 4:** Push, open the PR, then `gh workflow run e2e.yml --ref feat/w7a-americano-app-b -f pr=<N>`. Judge whole files. Hand back.

## Task 17: The CI fix round (budgeted: one) — the owning class (critical tasks → `implementer.md` / `reviewer.md`, else `*-sonnet.md`)

- [ ] **Step 1: Triage.** CI-only guards (Global Constraints) first. Classify each red environment-first (seazn-local-env §5, class 14), then defect.
- [ ] **Step 2: Fix** in one pass, one commit per cause (`fix(w7a): CI — <cause>`), each with the local test that would have caught it. A serial e2e red count is a floor.
- [ ] **Step 3: Re-gate** the touched tasks, then the owning reviewer. A second round needs its reason written in `_INDEX.md` first.

---

## RB7 rows and engine rows this PR proves

Every test title carries its rows. Task 16 writes "proved by" from them.

| Task | Rows |
|---|---|
| 2 | T2, T5, T8, R4 |
| 3 | X-AM-1…8, X-MX-1…5 (engine judged) |
| 4, 5, 14 | X-AM-9, 10, S1–S8 |
| 6 | X-AM-8, X-MX-1…5 (app), L1–L6, L4a, B6, M1–M5, O1, O7, E5, E6, E15 |
| 7 | X-AM-1…5 (app), A1–A11, B1–B3, B7, E1, E3, E8, E14 |
| 8 | X-AM-7, A12, B9, O5–O10, E13 |
| 9, 10 | X-AM-11, X-DR-1, T1–T8, O2 |
| 11 | A9, M9 |
| all, 12 | E12 |

## Premises found false while planning

Each goes to `_INDEX.md` once its task confirms it.

1. **The engine comparator, as first planned, broke 328** (exact fractions split 26.25 / 26.2857). Fixed in the engine block; probed at Task 0 Step 6.
2. **V568 is not free** (`origin/feat/per-sport-overlay-contract` holds V568–V569); V570 is on `origin/feat/cron-worker-db-gate`; PR A V574 (renumbered at PR A Task 7), this PR V575.
3. **`matrix:model` refuses americano and mexicano** (`state.ts:485-490`, `:588`) → Task 12.
4. **No W7a reference family exists or was owned** → Task 3.
5. **Six manifests pin the engine, not one or three**; a partial bump installs two copies and breaks `instanceof EngineError` (C1) → Task 2.
6. **The draw guard refuses a level Time in four of five sports** (`append-event.ts:731`) → Task 9.
7. **Nothing sets `timed` and nothing translates Time refusals** → Tasks 2, 9.
8. **An in-place redraw breaks PR A's `created_at` bye predicate** → V575.
9. **No americano draw seed is stored** → Task 2.
10. **An early leaver voids the other three players' matches** (`withdrawal.ts:653-664,794`) → Task 8.
11. **Capture pins engine 9.0.0 exactly** → hand-off.
12. **Rulings 307, 308, 324 assumed default/new variants; 329 withdrew them.** Also `doubles-noad-mtb10`'s `finalSet.matchTiebreakTo: 10` may turn a `bestOf: 1` match into a 10-point tie-break unless stage rules set `finalSet` (Task 1 row 10).
13. **≥ 13 sites hand-build fold facts, not five**, the pad's own fold among them (`module-client.ts:74-76`), so the pad would never show a time-called result (C2).
14. **The engine's `ByeCredit` was first `"own_average"`.**
15. **`formatMaxEntrants` answers `null` for americano** (`format-max-entrants.ts:11-15`): 32 enforced only at Generate (I7) → Task 7.
16. **`americano-loop.test.ts:1081-1082` is the mexicano F1 case**, flipped by B6.
17. **PR A refuses `timed` at four doors**, not one (I5) → Task 9.
18. **`fixture_absences` has no UPDATE policy**; copied, presence updates fail (I6) → Task 7.
19. **`key-scopes.ts` fails closed to `manage`** for an unlisted core type, so a scorer key could not call Time (I2) → Task 2.
20. **A `config_snapshot` can freeze before PR A's start lock** → Task 9 locks at the first event.

## Open questions for the owner

None — the earlier two are designer's calls (Task 16): `americano-night` 7 rounds × 25-minute slots (329); a leaver's unstarted court is a no-show crediting the other three (314).
