# W7a Americano / Mexicano — Engine Release Implementation Plan (release 12.0.0)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Written 2026-12-03** against engine `seazn-club/seazn.club.engine` origin/main **94f57e0** (11.2.0, plus two unreleased
> patch changesets: `w6-app-rows-proved.md`, `w6-rows-dbit-paths.md`) and app `seazn.club` origin/main **91b69f6960**.
> Every engine pin below was opened with `git show origin/main:<path>` while planning; "(engine 94f57e0)" marks them.
> Where the design's premise differed from the file, this plan follows the file and lists it under "Premises found false
> while planning".

**Goal:** Ship the engine half of W7a as `@seazn-club/seazn-engine` **12.0.0**: exact whist schedules and a
fewest-repeats draw (field cap 32) behind one history-taking call, even sit-out rotation, mexicano seating and pairing,
the one order comparator for the table and the draw, the per-sport points table (any variant, any stage rules), and a
kernel-owned "time called" ending for the five offered sports.

**Architecture:** Three pure scheduling files beside `americano.ts`: `americano-whist.ts` (11 exact tables),
`americano-order.ts` (credit, comparator, shared ranks), `mexicano.ts`. `americano.ts` becomes one history-taking draw
(`redrawAmericano`; `generateAmericano` is its empty-history call); scheduling imports only `core`. The points table
is a strategy table on the module interface (`FoldableModule.americano?`, declared by the five offered sports), read
by `src/competition/americano-points.ts` and by the fold's kernel-owned `core.time_called`. Everything a club sees is
the app's.

**Tech Stack:** TypeScript (typescript-native), vitest, fast-check, pnpm, changesets. Engine repo
`seazn-club/seazn.club.engine`.

**Spec:** `docs/superpowers/specs/2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md` (§5.1–5.7 rules, §5A
roles and models, §6.1 scope, §6.6 reference family, §9, §10, §11), read with
`docs/superpowers/specs/2026-09-27-format-matrix-prompts/rulebook-W7-americano-mexicano-ladder.md` (the source of every
expected value), `_INDEX.md` rulings 307–329 (grep `^3[0-2][0-9]\. `, never read whole), `_RULES.md`,
`docs/superpowers/TEST-STRATEGY.md`, `docs/superpowers/RULES.md`. Engine rules: engine `AGENTS.md` ("Releasing",
"Tests", the `Matrix rows:` line), `src/testkit/GOLDEN-POLICY.md`, `src/sport/fold-epoch.ts` header.

> **Agents (ruling 322).** Each engine task: one `implementer.md` dispatch and one `reviewer.md` pass, both Opus; no
> `model:` override. Task 0: `scout.md` with `model: "sonnet"`. Tasks 10–11: the orchestrator. Batch reviews
> (`reviewer.md`, Opus) after B1, B2, B4; one whole-PR review before T9 Step 4. Ruling 322 ("engine tasks and their
> reviews" on Opus) governs over design §5A's Sonnet batch reviews: it is the later, signed ruling.
>
> **R8.** The reference family (`packages/reference`, §6.6) is not in this plan and runs beside it on disjoint files;
> the engine implementer never reads, imports or copies it. Expected values come from rulebook rows, cited by id.

## Status by batch

| Batch | Tasks | Rows proved (`AWAITING_PROOF` entries deleted) | Status |
|---|---|---|---|
| B0 Pre-flight and rows | T0, T1 | none (records 17 rows + 1 amendment) | ⏳ |
| B1 Order and exact tables | T2, T3 | X-AM-8, X-AM-1, X-AM-2 | ⏳ |
| B2 The americano draw | T4, T5 | X-AM-4, X-AM-5 (americano half), X-AM-6, X-AM-3, X-AM-7, X-AM-12 | ⏳ |
| B3 Mexicano | T6 | X-MX-1 … X-MX-5, X-AM-5 (mexicano half) | ⏳ |
| B4 Per-sport scoring | T7, T8 | X-AM-9, X-AM-10, X-AM-11; X-DR-1 re-proved | ⏳ |
| B5 PR and release | T9, T10 | none (asserts zero `"W7a engine PR"` entries) | ⏳ |
| B6 Hand-over | T11 | none | ⏳ |

**Never batch** T5, T6 or T8; T2 and T3 share `index.ts`, `stryker.groups.mjs` and
`rules-reference.ts`, so run them in sequence. 7 `[critical]` (T2–T8: points, order, credit, draw, pairing, rotation,
redraw, a result-deciding event), 5 `[standard]`.

## Global Constraints

- **Release: MAJOR 12.0.0**, for any one of three reasons: T8 raises `FOLD_EPOCH` for five sports (a raised epoch
  needs a major, engine `AGENTS.md` Releasing step 4; ruling 323); `generateAmericano` returns new schedules and throws
  below 4; `pairMexicanoRound`, `AmericanoStanding`, `AmericanoConfig.mode` are removed. The two pending W6 patch
  changesets ship with it.
- **No rows-only release first.** W5 needed one because its app PR A cited rows the engine lacked. This PR proves
  every new row and tags none for an app PR; app PR A carries RB7 ids only (design §12, "or an app proof") on ^11.2.0.
- **Gates** (a failed gate stops that task only and hands back). Gate 1 (before T1): `grep -a -c "^32[1-9]\. "
  docs/superpowers/specs/2026-09-27-format-matrix-prompts/_INDEX.md` is 9, and the designer's calls on I5 and I7
  (Time is terminal; Time only in a cfg flagged `timed`) are recorded there. Gate 2 (before T1):
  `git -C ~/github/seazn.club.engine show origin/main:rules/cross-sport.md | grep -c "^| X-\(AM\|MX\)-"` is 0 and
  `git -C ~/github/seazn.club.engine grep -n "redrawAmericano\|core.time_called\|drawMexicanoRound" origin/main -- src`
  is empty. The first draft's Gates 3–6 (its four owner questions) passed as rulings 323–326.
- **Tree.** `git -C ~/github/seazn.club.engine fetch && git -C ~/github/seazn.club.engine worktree add ~/github/seazn.club.engine-worktrees/w7a-americano-engine -b feat/w7a-americano-engine origin/main`,
  then `pnpm install --frozen-lockfile` there. `WT=~/github/seazn.club.engine-worktrees/w7a-americano-engine`; prefix
  every command `cd "$WT" &&`. Never edit the engine's main checkout or `~/github/seazn.club`; never `git stash`.
  Scratch: `OUT=<session scratchpad>/<agent-name>/`.
- **Scoped tests only** (engine `AGENTS.md` Tests): never `pnpm test`, `test:coverage` or `pnpm sim`. Verify:
  ```
  cd "$WT" && npx vitest run --reporter=json --outputFile="$OUT/<task>.json" <paths>; echo "EXIT=$?"
  node -e 'const r=require(process.argv[1]);console.log(`${r.numPassedTests}/${r.numTotalTests} failedSuites=${r.numFailedTestSuites}`);for(const t of r.testResults)console.log(t.name)' "$OUT/<task>.json"
  ```
  Green = `EXIT=0`, passed = total > 0, `failedSuites=0`, every name under `$WT`. Read `rtk` output through `rtk proxy`.
- **Every code task also runs:** `cd "$WT" && node node_modules/typescript-native/bin/tsc -p tsconfig.tools-tests.json; echo "EXIT=$?"`;
  `rtk proxy pnpm exec eslint --max-warnings 0 <changed files>; echo "EXIT=$?"`; `pnpm boundary; echo "EXIT=$?"`;
  `pnpm single-sport --check --against origin/main; echo "EXIT=$?"`.
- **Tests.** Expected values come from the rulebook (a row, the §12 table, a formula) or the test's own arithmetic,
  never the function under test; each pinned number has a one-line derivation comment naming the row. Each task has
  one `// differential: today …` case (behaviour at 94f57e0). Every `describe`/`it` that proves a row names its `X-`
  id and RB7 ids (`it("X-AM-1 RB7-A3: n=8 full length partners every pair once (28)", …)`). **Anti-vacuity** (R25,
  RB7-E12): every sweep and property asserts the exact count it checked; zero fails; the empty case is first (R13).
  **Mutate every new guard once** by hand; the named test reds; restore; commit body `mutation: <guard> → <test> red`.
  Unit tests in every task; no E2E or smoke here (no UI or server): each task names the app E2E that carries it.
  Regression: the `differential` case plus `src/scheduling/formats-ext.test.ts`, `src/testkit/scenarios.test.ts`,
  `src/sport/supports-draws.test.ts` kept green.
- **Sport sweep (R26).** Scheduling and order tests open each `describe` body with
  `// single-sport: americano scheduling reads no SportModule` and name no sport key. T7 and T8 sweep
  `builtinModules` with `forEachSport` (`src/testkit/for-each-sport.ts:57`).
- **The four reviewer questions (R27)** in every review: a second call; an empty input; after a withdrawal or void;
  another sport. Each task lists its four.
- **Stryker.** `draws-4` exists (`swiss.ts`, :129). The three new scheduling files join a **new `draws-5`** leg in
  the commit that creates each, marked "(W7a, not yet measured)" like `catch-up.ts` (:122); `draws-5` joins
  `STRYKER_FAMILIES.draws` (:270), the names join `test/stryker-groups.test.ts:164`, and its count at :169 goes 8 → 9
  → 10 → 11 (T2, T3, T6). `src/competition/americano-points.ts` needs **no** edit: `competition-2`'s glob (:88) homes
  it, and a second home fails `homingProblem`. Such tasks add `test/stryker-groups.test.ts`,
  `test/stryker-sizing.test.ts`, `test/stryker-floor.test.ts`, `test/matrix-workflow.test.ts` to their run.
- **Golden and epoch.** Only T8 touches a fold. `pnpm fold-epoch:check --against origin/main` reports no move after
  T1–T7 and exactly T8's five majors after T8. Corpora change only by `EXTEND_GOLDEN=1` appends in T8, in their own
  commit (GOLDEN-POLICY).
- **Rule rows.** A proving commit, in ONE commit: deletes the id from `test/rules-reference.ts` `AWAITING_PROOF`
  (:55), fills `proved by` with every test file whose `it(`/`describe(` title holds the id as a whole token, fills
  `enforced at`, drops `; not yet implemented (W7a engine PR)`. Paths are `packages/engine/...`. No id after T1.
  **Every proving task (T2–T8) runs `test/rules-reference.test.ts` in Step 4** (design §12, `proofProblems`) and
  mutates it once: a `proved by` path whose titles lack the id → the checker reds.
- **Canonical input (I9).** Every draw sorts player ids (mexicano rows by `playerId`) first; no input array order
  reaches a shuffle, search or tie-break. A permuted `players`/`rows`/`history` gives a deep-equal draw (T4, T6).
- **Owner standing rules (design §12):** design-pattern skills on every dispatch (the points table is a strategy table
  on the module interface); models per ruling 322; no bare local build and no e2e/smoke are owed here.
- **Rulings** 307–329, plus the designer's calls (Gate 1), cited "(designer's call)". The plan's own calls are marked
  "(plan's call)" and listed in the PR body. **Commits:** conventional, with the session's attribution trailer, only
  where a step says so.

## Interfaces — exact signatures (app PR A and app PR B copy this block verbatim)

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

## Review Focus

1. **Two totals showing the same tenth** (26.25, 26.2857… → 26.3): the shared place the table shows (RB7-L4a). T2.
2. **A late joiner at the minimum rotation** sits in turn: not at once, not never. T5 `joiner sits in turn`.
3. **Time mid tie-break in tennis** (6–6 games, tie-break 3–2): games level, so a draw. T7, T8.
4. **A walkover with nothing played:** `pointsWon` 0–0, never the award score. T7.
5. **More rounds than the exact table** (8 players, 2 courts, 9 rounds): 7 repeat-free rounds, then the fewest
   repeats, no crash, no double seat. T5.

---

### Task 0: Pre-flight re-pin (B0) — [standard], `scout.md`, `model: "sonnet"`

Read-only; the orchestrator amends the plan and records false premises in `_INDEX` at once (R22).

- [ ] **Step 1:** `git -C ~/github/seazn.club.engine fetch && git -C ~/github/seazn.club.engine log --oneline -5 origin/main`.
  If origin/main moved past 94f57e0, list every changed file under `src/scheduling`, `src/core/events.ts`,
  `src/sport/module.ts`, `src/sport/fold-epoch.ts`, `src/sports/{carrom,generic,setbased,tennis,nested}`,
  `rules/cross-sport.md`, `test/rules-reference.ts`, `.changeset/`.
- [ ] **Step 2:** re-pin every `file:line` this plan cites in the engine (Interfaces, Files lists, premises) and report
  each HOLDS / MOVED / FALSE; also the five `FOLD_EPOCH` values (carrom 4, generic 4, badminton 2, tabletennis 2,
  tennis 4) and premises 1–3.
- [ ] **Step 3:** the orchestrator runs the prod census (design §3, §7: stages of kind americano and ladder). A live
  americano stage adds a changeset line (stored schedules keep their rows; only a redraw uses the new draw).
- [ ] **Step 4:** report ≤ 15 lines: moved pins, false premises, census, Gates 1–2. No edits.

### Task 1: The W7a rule rows (B0) — [standard], rules work, `implementer.md` / `reviewer.md` (Opus)

Docs-only first commit. Authority: design §12; OWNER 307–329; the designer's calls (Gate 1); rulebook rows per id.

**Files:**
- Modify: `rules/cross-sport.md` (append an X-AM block and an X-MX block after the last area; amend X-DR-1 :9)
- Modify: `test/rules-reference.ts` (`AWAITING_PROOF` :55, a W7a block with its doc comment naming the design, the
  rulebook and rulings 307–329)
- Test: `test/rules-reference.test.ts` (existing checker)

**Interfaces:** The id table below binds T2–T8 titles. Row grammar `| id | rule | citation | status | enforced at |
proved by |`; status `signed <N> 2026-12-03`, N = highest "signed by"; citation `product rule; seazn.club _INDEX
ruling(s) N (W7 rulebook RB7-…); not yet implemented (W7a engine PR)`; `enforced at —`, `proved by —`; rule text
condensed from the RB7 rows, no app English.

| id | rule (condensed) | RB7 rows | signed by | proved in |
|---|---|---|---|---|
| X-AM-1 | n ∈ {4,5,8,9,12,13,16,17,20,21,24}, courts ≥ ⌊n/4⌋ → whist: each pair partners once, opposes twice; n−1 rounds (n ≡ 0) or n, each sitting once (n ≡ 1) | A1–A4, A10 | 310, 321 | T3 |
| X-AM-2 | Every prefix of an exact schedule has zero repeat partners | A6 | 310 | T3 |
| X-AM-3 | Other cases: deterministic draw; zero repeat partners for every R ≤ min(⌊n(n−1)/(4c\*)⌋, n−1), c\* = min(c, ⌊n/4⌋); then fewest repeats; past the bar, legality and B1 only (the A5 bound is the reference's) | A5, A5a, E4 | 310, 321, 325 | T5 |
| X-AM-4 | Same player set (any array order), courts, rounds, seed and history → the same draw | A8 | 321 | T4 |
| X-AM-5 | Sitters have the lowest rotation (byes + credited sit-outs + joiner baseline); a draw never widens max − min rotation beyond max(before, 1), so ≤ 1 stays ≤ 1 | B1, B2, B9, B10 (rotation) | 309, 321 | T4, T6 |
| X-AM-6 | Refused: n < 4, n > 32, courts < 1, rounds < 1 | E1–E3, E8, E14, A11 | 321 | T4 |
| X-AM-7 | Redraw from history: only rounds ≥ fromRound are drawn; no leaver seated; nobody twice in a round | A12, O6, O8 (draw), O9 | 314, 321 | T5 |
| X-AM-8 | One order: credited points to one decimal (half-up, ranked as shown), point difference, matches won, shared place; credit = byes × own average (0 with no game) or nothing | L1, L2, L4, L4a, L5, L8, B5, B10 (average), E11 | 309, 311, 321, 328 | T2 |
| X-AM-9 | Points = the smallest unit the pair won, from the sport's table entry; no entry or generic win_loss → refused | S2, S3, S5 | 307, 321 | T7 |
| X-AM-10 | No variant is added or defaulted: the points table reads any declared variant and any stage `bestOf`/match rules, summing every game or set played (tennis: games won across sets) | S4 | 307, 329 | T7 |
| X-AM-11 | Time called (five sports, timed fixtures only) ends the game at the target or Time, whichever first; the score stands; level is a draw; 0–0 valid; then only its void, finalize or a note | T2, T3, T4, T7, T8 | 312, 319, 321, 323 | T8 |
| X-AM-12 | Then most distinct opponents: no single-pair swap between two courts of a drawn round lowers its opponent repeats | A5 | 310 | T5 |
| X-MX-1 | Round 1 by seed when seeds are set, else from the stored draw seed | M1 | 313 | T6 |
| X-MX-2 | Sitters: fewest sit-outs sit first, ties → the lowest placed sits; then places 1–4 to court 1, 5–8 to court 2 | M2, B6 | 309, 313, 326 | T6 |
| X-MX-3 | p1+p4 v p2+p3; on a repeat p1+p3 v p2+p4, then p1+p2 v p3+p4; all repeat → fewest, earliest; a cancelled court's partnerships never count (never played) | M3, M4, E15 | 313, 327 | T6 |
| X-MX-4 | A shared place at a seating boundary is split by the stored draw seed and reported | L6 | 311, 321 | T6 |
| X-MX-5 | Fewer than 4 present players: no draw | E5, E6 | 321 | T6 |

X-AM-11's citation also names the designer's calls (timed flag; Time terminal) as `_INDEX` records them (Gate 1).
Counts: **17 rows, 17 `"W7a engine PR"` entries, 0 app entries.** X-DR-1 (no new id) gains "; in an americano stage
a level score at Time is a draw for every sport with an americano points entry (X-AM-11; ruling 312, 319)", 312 joins
its citation, status unchanged (`test/w2b-rows.ts` has no X-DR-1). App-proof-only RB7 rows (design §12): S1, S6–S8,
T1, T5, T6, L3, L7, B4, B7, B8, M5–M9, O1–O5, O7, O10–O13, E7, E9–E13, E15, R1–R8, A7, A9.

- [ ] **Step 1: Gates 1 and 2** (Global Constraints). Re-check free ids:
  `cd "$WT" && grep -a -c "^| X-AM-\|^| X-MX-" rules/cross-sport.md` prints 0.
- [ ] **Step 2: Write the 17 rows and the X-DR-1 amendment.**
- [ ] **Step 3: Add the 17 `AWAITING_PROOF` entries** under a W7a doc comment.
- [ ] **Step 4: Verify** on `test/rules-reference.test.ts`: `EXIT=0`, `failedSuites=0`;
  `grep -a -c '"W7a engine PR"' test/rules-reference.ts` is 17; `grep -a -c "^| X-\(AM\|MX\)-" rules/cross-sport.md`
  is 17.
- [ ] **Step 5: Mutate once:** give X-AM-1 a `proved by` path while its entry stays → the checker reds; restore.
- [ ] **Step 6: Commit** `docs(rules): W7a americano and mexicano rows (rulings 307-329), awaiting proof`.

**Four questions:** second call: a second checker run is green and writes nothing. Empty: no row has an empty rule
cell. After a withdrawal or void: X-AM-7 names the leaver. Another sport: the rows name no sport except X-AM-9/10,
which name the five offered sports.

### Task 2: One order — credited points, comparator, shared ranks (B1; X-AM-8) — [critical], `implementer.md` / `reviewer.md`

Authority: design §5.3 (credit derived on read), §5.5; OWNER 309, 311, 328; RB7-L1, L2, L4, L4a, L5, L8, B5, B10,
E11; §12 rows "5 players, own-average credit" and "Timed, Time at 15–15".

**Files:**
- Create: `src/scheduling/americano-order.ts`
- Modify: `src/scheduling/index.ts` (export it), `stryker.groups.mjs` (create `draws-5`), `test/stryker-groups.test.ts:164,169` (name list; 8 → 9)
- Test: `src/scheduling/americano-order-w7.test.ts`

**Interfaces:** Produces `ByeCredit`, `AmericanoRow`, `CreditedPoints`, `creditedPoints`, `compareAmericanoRows`,
`AmericanoPlace`, `rankAmericano` (Interfaces block). Consumes nothing new.

- [ ] **Step 1: Write the failing tests** (prefix `X-AM-8`; rows inline; ids chosen so `a` < `b` while `b` must rank
  first, so by-id and by-rule orders differ: RB7-L8, class 19):
  - empty first (R13): `rankAmericano([], "average")` is `[]`.
  - RB7-E11: four rows of zeros → every rank 1, list order by playerId, `pointsTenths` 0.
  - RB7-L1 rung 1: `b` 30 points beats `a` 29 points whatever the diff (`a` diff +20, `b` diff −5).
  - RB7-L1/L2 rung 2: points 30 each; `b` diff +6 beats `a` diff +2.
  - RB7-L1 rung 3: points 30, diff +4 each; `b` 3 won beats `a` 2 won.
  - RB7-L4: all three equal → `compareAmericanoRows` is 0; ranks `[1, 2, 2, 4]` for a four-row case built so.
  - RB7-L5: no head-to-head input exists on `AmericanoRow` (a type-level test: `// @ts-expect-error` on an `h2h` key).
  - RB7-B5: `{pointsWon: 42, gamesPlayed: 3, byes: 1}` average → creditTenths 140, pointsTenths 560 (42 + 42/3 =
    56); none → 0 and 420; `{pointsWon: 0, gamesPlayed: 0, byes: 1}` → 0 and 0 (§12 "0 games sits round 1": credit 0).
  - RB7-B10: a credited sit-out raises `byes`, not `gamesPlayed`: `{pointsWon: 40, gamesPlayed: 4, byes: 2}` → 600.
  - Review Focus 1 (`credit ranked as shown`, RB7-L4a / 328): (a) `{pointsWon: 21, gamesPlayed: 4, byes: 1}` (exactly
    26.25) and `{pointsWon: 23, gamesPlayed: 7, byes: 1}` (exactly 26.2857…), same diff and won → both pointsTenths
    263, a shared place (`compareAmericanoRows` 0), although the exact values differ; (b) half-up boundary: the first
    row's credit 5.25 → creditTenths **53** (truncation and half-even both give 52); (c) `{20, 3, byes 1}` (20 + 6.67)
    and `{16, 3, byes 2}` (16 + 10.67) → both 267, shared.
  - RB7-T3 (§12 "Time at 15–15") and RB7-L2: a level match adds 15 to both sides and no win, so diff and won are
    unchanged; byes 3 move no diff (diff reads pointsWon − pointsConceded only).
  - `// differential: today equal points sort by playerId (americano.ts:94)`: the rung-2 case (points 30 each, `b`
    diff +6, `a` +2) sorts `a` first today; the test asserts `b` first.
  - Sweep property (fast-check, 200 runs, count asserted): `rankAmericano` ranks are competition ranks
    (rank = 1 + rows strictly ahead), and `compareAmericanoRows` is antisymmetric and transitive on the sample.
- [ ] **Step 2: Run** → FAIL (module not found).
- [ ] **Step 3: Implement** with the integer half-up formula only (no float division, no `Math.round`); non-integer
  or negative inputs → `CONFIG_INVALID { reason: "row_invalid", playerId }` (one test reaches it). The doc comment
  cites RB7-L4a / 328 and why rounding the credit equals rounding the total.
- [ ] **Step 4: Run** (+ `test/rules-reference.test.ts`, the stryker tests) → PASS; counts as stated.
- [ ] **Step 5: Mutations** (one at a time): drop the diff rung; drop the won rung; compare the exact fractions
  (Review Focus 1 (a) reds); truncate instead of half-up ((b) reds); half-even ((b) reds); credit with
  `gamesPlayed + byes` as denominator; delete the `row_invalid` guard.
- [ ] **Step 6: Proving commit** (X-AM-8 `AWAITING_PROOF` entry deleted, row filled) and commit
  `feat(scheduling): americano order, credited points and shared ranks (X-AM-8)`.

**Four questions:** second call: `rankAmericano` twice on the same rows deep-equals. Empty: `[]` and all-zero rows.
After a withdrawal or void: a row with `gamesPlayed: 0` and points 0 ranks by its numbers (early leaver RB7-O8 is the
caller's row). Another sport: none (single-sport reason line); app E2E owed: PR A/B leaderboard spec.

### Task 3: Exact whist tables (B1; X-AM-1, X-AM-2) — [critical], `implementer.md` / `reviewer.md`

Authority: design §5.2, call 18, 22; OWNER 310; RB7-A1–A4, A6, A10; §12 rows "8/2/7", "8/2/5", "9/2/9".

**Files:**
- Create: `src/scheduling/americano-whist.ts`
- Test: `src/scheduling/americano-whist-w7.test.ts`
- Modify: `stryker.groups.mjs` (`draws-5`), `test/stryker-groups.test.ts:164,169` (9 → 10)

**Interfaces:** Produces (module-internal, exported for `americano.ts` only, not from the scheduling barrel):
`whistRounds(n: number): readonly (readonly [number, number, number, number])[][] | null` — the full exact schedule
over player indices 0..n−1, each table `[a, b, c, d]` meaning `a+c v b+d`; `null` for n outside the 11 values.
`EXACT_WHIST_SIZES: readonly number[]` = `[4, 5, 8, 9, 12, 13, 16, 17, 20, 21, 24]`.

No test determines the tables, so their source is fixed here: a **base round developed cyclically** — n ≡ 0 (mod 4)
over Z_{n−1} plus ∞ (index n − 1), n − 1 rounds; n ≡ 1 over Z_n, n rounds, round r adds r, so element r sits in round
r; n = 9 over Z3×Z3 (index 3a + b, round g adds g componentwise; Z_9 has none). Found and checked while planning by a
throwaway search (the plan review re-checked all 11); the test, not this list, is the proof:

```
n=4  Z3 : (0,1,∞,2)
n=5  Z5 : (1,2,4,3)
n=8  Z7 : (0,5,3,6) (1,2,∞,4)
n=9  Z3² : (1,3,2,6) (4,5,8,7)                       // indices 3a+b
n=12 Z11: (0,9,10,3) (1,7,5,4) (2,6,∞,8)
n=13 Z13: (1,10,5,8) (2,4,3,11) (6,7,9,12)
n=16 Z15: (0,2,11,10) (1,6,14,3) (4,12,13,7) (5,9,∞,8)
n=17 Z17: (1,3,12,5) (2,6,14,13) (4,9,7,10) (8,11,16,15)
n=20 Z19: (0,10,12,15) (1,2,∞,6) (3,11,4,9) (5,18,16,8) (7,14,13,17)
n=21 Z21: (1,11,13,16) (2,10,3,7) (4,8,14,12) (5,17,18,19) (6,9,20,15)
n=24 Z23: (0,21,22,12) (1,15,18,∞) (2,19,4,9) (3,5,11,16) (6,14,10,7) (8,17,13,20)
```

- [ ] **Step 1: Write the failing tests** (title prefix `X-AM-1` / `X-AM-2`), all on `whistRounds` (index level):
  - empty first: `whistRounds(0)`, `(3)`, `(6)`, `(25)` are `null`; `EXACT_WHIST_SIZES` has 11 entries.
  - RB7-A3/A4 per n (one `it` per n, 11): rounds = n − 1 (n ≡ 0) or n (n ≡ 1); tables per round ⌊n/4⌋; distinct
    partner pairs = n(n−1)/2 with the rulebook numbers written out: 6, 10, 28, 36, 66, 78, 120, 136, 190, 210, 276;
    every unordered pair partners exactly once and opposes exactly twice (RB7-A2); n ≡ 1: each index sits exactly once.
  - RB7-A6 (X-AM-2): for every n and every prefix length R = 1 … full, zero repeat partners. Count asserted: Σ full
    lengths = 3+5+7+9+11+13+15+17+19+21+23 = **143** prefixes.
  - Legality per round: every index at most once; n ≡ 0 → nobody sits.
  - `// differential: today 8 players reach 21/28 partner pairs (design §5.2 sim)`: asserts 28, so today's 21 would red.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `whistRounds` from the base rounds above (development rule as written; ∞ maps to index
  n − 1).
- [ ] **Step 4: Run** → PASS: 11 sizes, 143 prefixes, 1 156 pair checks (Σ n(n−1)/2 over the 11 sizes; assert it).
- [ ] **Step 5: Mutations:** swap the 1st and 2nd elements of n = 12's first table (a cross-partnership swap; a↔c or
  b↔d is an equivalent table and survives) → the pair test reds; develop n = 9 over Z_9 instead of Z3² → reds on
  "opposes twice" only (partners stay once; say so in the commit line); return `n` rounds for n ≡ 0.
- [ ] **Step 6: Proving commit** (X-AM-1, X-AM-2; their `enforced at` names this file and, after T4,
  `americano.ts`) and commit `feat(scheduling): exact whist tables for 11 field sizes (X-AM-1, X-AM-2)`.

**Four questions:** second call: pure data, identical arrays. Empty: n = 0 → null. After a withdrawal or void: not
applicable at this layer (T5 redraws). Another sport: none; app E2E owed: PR B americano draw spec.

### Task 4: Even sit-outs and the one draw call (B2; X-AM-4, X-AM-5, X-AM-6) — [critical], `implementer.md` / `reviewer.md`

Authority: design §5.2, §5.3, §5.7, §6.1, §10 calls 18–21; OWNER 309, 310; RB7-B1, B2, B9, B10, A1, A8, A11, E1–E3,
E8, E14; §12 rows "6 players, 1 court, 6 rounds", "10 players, 2 courts, 9 rounds".

**Files:**
- Modify: `src/scheduling/americano.ts` (rewrite: the Interfaces names; the stale comment at :32-34 replaced by one
  naming the whist tables and the heuristic; `pairMexicanoRound`, `AmericanoStanding` stay until T6)
- Modify: `src/scheduling/formats-ext.test.ts:43-80` (callers pass `drawSeed`; the vacuous "spread ≤ 2" assertion
  becomes a pointer to the new file), `src/testkit/scenarios.ts:446` (pass `drawSeed: seed`)
- Test: `src/scheduling/americano-draw-w7.test.ts`

**Interfaces:** Consumes `whistRounds`, `EXACT_WHIST_SIZES` (T3), `shuffle(seed, items)` (`core/rng.ts:21`). Produces
`AmericanoConfig`, `AmericanoHistoryRound`, `AmericanoRedrawInput`, `redrawAmericano`, `generateAmericano`,
`joinerSitOutBaseline`, `AMERICANO_MAX_PLAYERS` (Interfaces block). T5 replaces this task's pairing step only.

Sit-out rule (RB7-B1, B9, B10): each round, k = n − 4c\* players sit: those with the lowest current rotation count
(input `sitOuts` plus sits drawn so far), ties ordered by `shuffle(drawSeed + roundNo, sorted ids)`; on fresh input
the same rule runs over indices (ties by a fixed per-round index order) before relabelling. Hence X-AM-5: every sitter's
rotation ≤ every player's who plays, and max − min after a round ≤ max(max − min before, 1). In this task the
non-exact pairing is a placeholder (that order, quartets 1+4 v 2+3); T5 replaces it.

- [ ] **Step 1: Write the failing tests** (prefixes `X-AM-4`, `X-AM-5`, `X-AM-6`):
  - empty first (RB7-E1): `generateAmericano([], {courtCount: 1, rounds: 1, drawSeed: 1})` → `americano_needs_four`
    `players: 0`; n = 1, 2, 3 (E2); n = 33 → `americano_field_cap`, n = 32 draws (E14, A11); courtCount 0 →
    `americano_needs_court` (E3); rounds 0 → `round_range_invalid` (E8); a duplicate id; drawSeed 1.5; one two-fault
    case asserts the first reason in the Interfaces order.
  - RB7-A1 legality sweep: n = 4…32 × courtCount = 1…⌊n/4⌋ + 1 × R ∈ {1, n}: each round seats c\* = min(c, ⌊n/4⌋)
    courts, n − 4c\* byes, every player exactly once (match or bye). Cells: Σ_{n=4}^{32} (⌊n/4⌋ + 1) = **149**,
    × 2 R values = **298** draws; assert the count.
  - RB7-B1 on the same sweep: after every round, max − min sit-outs ≤ 1 (count the rounds checked, assert Σ).
    Budget: after T5 lands this sweep runs the heuristic too (n = 32 at R = 32); the file stays under 20 s on CI.
  - RB7-B2: per-player byes after R rounds ∈ {⌊R(n−4c\*)/n⌋, ⌈R(n−4c\*)/n⌉}; §12: 6 players, 1 court, 6 rounds → 2
    each; 10 players, 2 courts, 9 rounds → 18 byes, 1 or 2 each.
  - RB7-A3 n ≡ 1 via the call: 9 players, 2 courts, 9 rounds → each sits exactly once (§12).
  - RB7-A8 / X-AM-4: a second call with the same input deep-equals; `drawSeed` 1 vs 2 on 8 players gives different
    round-1 courts (seeded mapping; asserted as "differs", never as a copied order). Permutation invariance (I9):
    for 8 (exact), 10 and 13 players, 5 permutations each of `players` (and of `history`/`sitOuts` entries in one
    redraw case) → deep-equal draws; count 15 + 1.
  - X-AM-5 from a wide spread (RB7-B10): 6 players, 1 court, `sitOuts` {p1: 2, p2: 1} → in every round of 6, each
    sitter's rotation ≤ every player's, and max − min never exceeds the input's 2 (count 6 rounds).
  - RB7-B9: `joinerSitOutBaseline(new Map())` is 0; `{a:2, b:1, c:3}` → 1; a joiner put at it keeps max − min ≤ 1.
  - RB7-B10: `sitOuts` gives one player 1 (a credited no-show), the rest 0; 5 players, 1 court: round 1 does not sit
    that player; the same with 9 players, 2 courts (an exact n) → not the exact path: sitOuts are never ignored.
  - `// differential: today 5 players play 4,3,3,3,3 (the pivot never sits, RB7-B3)`: 5 players, 5 rounds → 4 each.
  - Exact path via the call: 8 players, 2 courts, 7 rounds → 28 partner pairs (RB7-A4); 1 court → not exact (E4), legal.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** the Interfaces names. Fresh path: map index i → `shuffle(drawSeed, sorted ids)[i]`;
  court order = table order; `team1 = [a, c]`, `team2 = [b, d]`. Rewrite the file header comment (design §5.5 last
  bullet). Update `formats-ext.test.ts` and `scenarios.ts` callers.
- [ ] **Step 4: Run** this file, `formats-ext.test.ts`, `src/testkit/scenarios.test.ts`, the T3 file,
  `test/rules-reference.test.ts` → PASS.
- [ ] **Step 5: Mutations:** sit the highest count instead of the lowest (B1 sweep reds); drop the `sitOuts` input
  (B10 reds); each refusal deleted in turn (its test reds); skip the exact path (the 28 reds); drop the id sort
  (permutation test reds).
- [ ] **Step 6: Proving commit** (X-AM-4, X-AM-6; X-AM-1's `enforced at` gains `americano.ts`; X-AM-5 gets this
  file and keeps its entry until T6) and commit
  `feat(scheduling): americano draw with even sit-outs and refusals (X-AM-4, X-AM-6)`.

**Four questions:** second call: deep-equal. Empty: n = 0 refused by name. After a withdrawal or void: the present
field excludes the withdrawn player and the sweep re-checks legality (T5 owns history). Another sport: none; app E2E
owed: PR B americano generate spec at 5 and 6 players.

### Task 5: Fewest repeats and the redraw (B2; X-AM-3, X-AM-7, X-AM-12, X-AM-5 americano half) — [critical], `implementer.md` / `reviewer.md`

Authority: design §5.2, §5.7, calls 18, 23; OWNER 310, 314, 325; RB7-A5, A5a, A6, A12, E4, O6, O8, O9; §12 rows "12
players, 2 courts", "late arrival before round 4 of 7", "early leaver after round 5".

**Files:** Modify `src/scheduling/americano.ts` (non-exact pairing, near-full construction, court grouping). Test:
`src/scheduling/americano-repeats-w7.test.ts`, `src/scheduling/americano-redraw-w7.test.ts`.

**Interfaces:** No new export. c\* = min(c, ⌊n/4⌋); T(n, c) = min(⌊n(n−1)/(4c\*)⌋, n − 1), ruling 325's bar (RB7-A5a
writes 4c: equal for c ≤ ⌊n/4⌋, and courts past ⌊n/4⌋ seat nobody). Past T: legality and B1 only.

**The bar for every seed (I3).** A fresh draw is computed over indices with no `drawSeed` in it, then relabelled by
`shuffle(drawSeed, sorted ids)`; relabelling moves no repeat count, so the 109-cell sweep proves the bar for every
seed, and a missed cell reds the commit instead of shipping. The cells a search can miss are the near-full ones (not
exact, n ≡ 0 or 1 mod 4, c\* = ⌊n/4⌋: n ∈ {25, 28, 29, 32}); they are **constructed** by the circle method — n even:
Z_{n−1} ∪ {∞}, round r pairs {∞, r} and {r − i, r + i}, i = 1 … n/2 − 1; n odd: Z_n, round r pairs {r − i, r + i},
i = 1 … (n−1)/2, and index r sits (a different sitter each round, B1) — giving T = n − 1 repeat-free rounds; courts
come from the grouping step. Non-fresh input (history, sitOuts) runs the seeded search; its promise is the named
redraw cases and the sequence property, not the bar. The search (deterministic, not claimed optimal):

```
draw rounds fromRound..toRound; counts P (partner) and O (opponent) start from history
for each round (target: zero repeats while the round index ≤ T):
  sitters = T4's rule
  pairs   = a perfect matching of the playing players minimising Σ P(pair): depth-first, most-constrained first,
            candidates in a fixed order (fresh) or seeded over sorted ids (otherwise), node budget 20 000 per attempt,
            up to 60 attempts with derived seeds; none zero-repeat and index ≤ T → redraw the previous round once
  courts  = group pairs into c* courts minimising Σ O: greedy, then single-pair swaps between two courts to a fixed
            point (X-AM-12)
fallback: restart with derived seeds, at most 8 times. Fresh and R ≤ T: a miss is a red test, never shipped. "Keep the
best" (fewest repeats, then most distinct opponents) applies only past T or on non-fresh input.
```

A throwaway model met T on all 109 cells within 3 restarts, except one seed each of (25, 6), (29, 7), (32, 8): the
near-full class now constructed.

- [ ] **Step 1: Write the failing tests:**
  - empty first: `fromRound: 5, toRound: 4` → `round_range_invalid`; 3 present players → `americano_needs_four`
    (RB7-E13's engine half: the app cancels the rounds).
  - X-AM-3 RB7-A5a sweep at index level (drawSeed 1 mapped back): every non-exact cell (n = 4…32, c = 1…⌊n/4⌋, minus
    exact n with c ≥ ⌊n/4⌋): **109** cells; R = T → zero repeat partners. R = n: the first min(n, T) rounds repeat-free,
    every round legal, B1; repeats at R = n logged per cell (count asserted; values for the reference agent).
  - X-AM-3 seed set (committed): seeds 1–3 on all 109 cells (327) and 1–50 on the 4 near-full cells (200) → zero
    repeats at R = T, and each mapped back deep-equals seed 1's index schedule; **527** draws asserted.
  - c versus c\*: (10, 2), (14, 3), (23, 5) with courtCount ⌊n/4⌋ + 2 deep-equal courtCount ⌊n/4⌋ (count 3).
  - §12 "12 players, 2 courts": 4 byes per round, T = min(⌊132/8⌋, 11) = 11 → 11 rounds, zero repeats.
  - Review Focus 5: 8 players, 2 courts, 9 rounds → rounds 1–7 hold 28 distinct pairs, rounds 8–9 legal, each repeat
    flagged `"partner_repeat"`, nobody twice in a round.
  - X-AM-12 (310): in every heuristic round with c\* ≥ 2 (R = n sweep and redraw cases), no single-pair swap between
    two courts lowers the round's Σ opponent repeats (O from history and earlier rounds); rounds checked > 0, asserted.
  - RB7-A12, O6 / X-AM-7: history = rounds 1–3 of `generateAmericano(8 players, 2 courts, 7, seed 1)`; a 9th joins at
    `joinerSitOutBaseline`; redraw 4…7 → only rounds 4–7, the joiner seated, zero repeats (36 pairs, 12 used, 16 needed).
  - Review Focus 2 (`joiner sits in turn`): the joiner sits at most once more than the field minimum, never twice running.
  - RB7-O8, O9: history rounds 1–5 of 9 players, the leaver absent from `players`; redraw 6…9 → the leaver never
    named; nobody twice; B1 among the present 8. RB7-A8: the same redraw twice deep-equals.
  - X-AM-5 / X-AM-7 sequence property (fast-check model, TEST-STRATEGY rule 10; 100 runs, steps counted > 0): 4–12
    players, 1–3 courts; steps join at the baseline, leave, credited no-show (`sitOuts` + 1, B10), abandon the last
    round (out of history), draw the next round. After every step: legal; no leaver seated; nobody twice; each
    sitter's rotation ≤ every player's; max − min ≤ max(before, 1); a second call deep-equals. Shrunk failures become
    named seeds (R29).
  - `// differential: today 12 players reach 33/66 partner pairs in 11 rounds`: the 12/2 case asserts zero repeats.
- [ ] **Step 2: Run** → FAIL on the placeholder pairing.
- [ ] **Step 3: Implement.** Budget: each file under 20 s on CI; one n = 32 draw under 300 ms (2 s loose ceiling).
- [ ] **Step 4: Run** both files, the T3 and T4 files, `test/rules-reference.test.ts` → PASS.
- [ ] **Step 5: Mutations:** ignore history in P (O6 reds); seat a history player not in `players` (O9 reds); feed
  `drawSeed` into the fresh search (seed-set deep-equal reds); drop the construction (a near-full cell reds); drop the
  swap pass (X-AM-12 reds); skip the previous-round retry (if nothing reds, record which guard covers it, mutate that).
- [ ] **Step 6: Proving commit** (X-AM-3, X-AM-7, X-AM-12) and commit
  `feat(scheduling): fewest-repeats americano draw and redraw from history (X-AM-3, X-AM-7, X-AM-12)`.

**Four questions:** second call: deep-equal. Empty: range and n refusals. After a withdrawal or void: the leaver case.
Another sport: none; app E2E owed: PR B late-arrival and early-leaver specs.

### Task 6: Mexicano seating and pairing (B3; X-MX-1 … X-MX-5, X-AM-5) — [critical], `implementer.md` / `reviewer.md`

Authority: design §5.3, §5.5, §5.6, call 7, 8; OWNER 309, 311, 313, 326; RB7-M1–M4, B6 (as corrected), L6, E5, E6,
O7; §12 row "Mexicano tie … at a court boundary".

**Files:**
- Create: `src/scheduling/mexicano.ts`
- Modify: `src/scheduling/americano.ts` (delete `pairMexicanoRound`, `AmericanoStanding`), `src/scheduling/index.ts`,
  `src/scheduling/formats-ext.test.ts:82-95` (the old mexicano case moves to the new file as the differential),
  `stryker.groups.mjs` (`draws-5`), `test/stryker-groups.test.ts:164,169` (10 → 11)
- Test: `src/scheduling/mexicano-w7.test.ts`

**Interfaces:** Consumes `compareAmericanoRows`, `AmericanoRow`, `ByeCredit` (T2), `shuffle`. Produces
`MexicanoDrawInput`, `MexicanoRound`, `drawMexicanoRound`.

Rows sorted by `playerId` first (I9). Round ≥ 2: by `compareAmericanoRows`; each shared run by
`shuffle(drawSeed + roundNo, sorted ids)` (plan's call: the split varies by round), reported per the Interfaces block.
Round 1: seeded players by seed, then the rest by `shuffle(drawSeed, sorted ids)` (plan's call for partial seeds).
Sitters: the k = n − 4c\* with the fewest sit-outs (`rotation`), ties → the lowest placed (326, RB7-B6). Then places
1–4 of those playing to court 1, 5–8 to court 2.

- [ ] **Step 1: Write the failing tests** (prefixes per row):
  - empty first (X-MX-5, RB7-E5): `rows: []` → `mexicano_needs_four` `players: 0`; 3 rows → same (E6); then
    `roundNo: 0` → `round_range_invalid`, a duplicate id, drawSeed 1.5, 33 rows, courtCount 0 (each its reason).
  - X-MX-3 RB7-M3: places p1..p4 with no history → `team1 [p1, p4]`, `team2 [p2, p3]`.
  - RB7-M4: history `[p1,p4]` → `[p1,p3] v [p2,p4]`; history `[p1,p4],[p1,p3]` → `[p1,p2] v [p3,p4]`; history
    `[p1,p4],[p2,p3],[p1,p3],[p1,p2]` → shape repeats 2, 1, 1 → the earliest of the 1s, `[p1,p3] v [p2,p4]`, with
    warnings `["partner_repeat"]`; history `[p1,p4],[p1,p4],[p1,p3],[p1,p2],[p3,p4]` → repeats 2, 1, 2 → shape 2
    (counting a partnership once would give 1, 1, 2 → shape 1).
  - X-MX-3 RB7-E15 (designer's call): a cancelled court's partnership [p1,p4] is not passed in `partnerHistory`,
    so the next round draws p1+p4 v p2+p3; in the sequence property a cancelled court adds nothing to it.
  - X-MX-2 RB7-M2: 8 rows with distinct points → court 1 holds places 1–4, court 2 places 5–8.
  - X-MX-2 RB7-B6 / X-AM-5: 5 rows, 1 court, rotation 1 on the row placed 5th and 0 on the other four → the 5th-placed
    row plays and the 4th-placed row sits (rank alone would sit the 5th).
  - X-AM-5 sequence property: T5's model over `drawMexicanoRound` (4–12 rows; adds random results and a cancelled
    court, RB7-E15: rows and partnerHistory unchanged), the same after-step checks and counts.
  - X-MX-1 RB7-M1: seeds 1–8 → court 1 = seeds 1–4 as 1+4 v 2+3; no seeds → a second call deep-equals and drawSeed 1
    vs 2 differ. Permutation invariance (I9): 5 permutations of `rows` and of `partnerHistory` → deep-equal (count 5).
  - X-MX-4 RB7-L6 (§12 row): places 4 and 5 tied on points, diff and won → `splitByDrawSeed` names `[x, y]`; over
    drawSeed 1…20 both orders occur (count both > 0).
  - RB7-O7: a late joiner (zeros, rotation at baseline) is seated by its 0 points; a withdrawn player is not in
    `rows`, so never seated (RB7-O10's engine half).
  - `// differential: today pairMexicanoRound sorts by points then playerId (americano.ts:94) and never sees partner
    history`: the M4 first case would give `[p1,p4]` today.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement**; delete the old names; move the formats-ext mexicano case.
- [ ] **Step 4: Run** the new file, `formats-ext.test.ts`, T2 file, `test/rules-reference.test.ts` → PASS.
- [ ] **Step 5: Mutations:** sit the highest rotation; sit the highest placed among ties (B6 reds); skip the fallback
  shapes; order shared runs by id; read seeds after round 1; drop the row sort (permutation reds); each refusal
  deleted in turn.
- [ ] **Step 6: Proving commit** (X-MX-1 … X-MX-5; X-AM-5 now carries T4 and T6 files, entry deleted) and commit
  `feat(scheduling): mexicano draw — rotation sitters, shared order, repeat-avoid pairing (X-MX-1..5)`.

**Four questions:** second call: deep-equal (and the app refuses a second draw for one round, RB7-M7). Empty: 0 rows.
After a withdrawal or void: the withdrawn case. Another sport: none; app E2E owed: PR A door spec, PR B mexicano draw.

### Task 7: The per-sport points table, any variant and any stage rules (B4; X-AM-9, X-AM-10) — [critical], `implementer.md` / `reviewer.md`

Authority: design §5.1, §5.10, §9.1, call 4, 5; OWNER 307 and 308 as amended by 329; RB7-S2–S5 (S4 rewritten by
329); the designer's call I7 (the `timed` flag). **No variant is added** (329 withdraws 324): the division's sport
and variant stand, and the stage's rules shorten the match through the existing match-scope keys (badminton/table
tennis `bestOf`, `setTo`; tennis `bestOf`, `set`; carrom `bestOf`, `gameTo`). The app merges them into the fixture
cfg; the engine reads the resolved cfg only.

**Files:**
- Modify: `src/core/events.ts` (`AmericanoDecl` type; `FoldableModule.americano?`; `timeCallAdmitted`)
- Modify: `src/sports/carrom/carrom.ts` (decl: Σ `games[].score`), `src/sports/generic/generic.ts` (decl:
  `admits: resultMode === "score"`, points = `score ?? running ?? {0,0}`), `src/sports/setbased/kernel.ts` (decl for
  its presets: Σ `sets[].home/away`), `src/sports/nested/kernel.ts` (decl: `nestedGamesOf` per side, :2063); the five
  config schemas (`CarromCfg` :62, `GenericCfg` :40, the set and nested kernels' cfg) gain
  `timed: z.literal(true).optional()`. No `variants` map changes.
- Create: `src/competition/americano-points.ts` (homed by `competition-2`'s glob); Modify: `src/competition/index.ts`
- Test: `src/competition/americano-points-w7.test.ts`

**Interfaces:** Produces `AmericanoDecl`, the five declarations, `timeCallAdmitted`, `americanoRefusal`,
`americanoPairPoints` (Interfaces block). T8 consumes `pointsWon` and `timeCallAdmitted`.

- [ ] **Step 1: Write the failing tests** (prefixes `X-AM-9`, `X-AM-10`), sweeping `forEachSport`:
  - empty first: `americanoPairPoints(module, init state)` is {0, 0} for each of the 5 (count 5).
  - RB7-S3: exactly the five declare (the set written from the S2 table); every other module → `americanoRefusal`
    `no_points_unit`, and `americanoPairPoints` throws it; count 11.
  - RB7-S5: generic `win_loss` cfg → `result_mode_win_loss`; `score` cfg → null.
  - `timeCallAdmitted` (I7): for each of the 5, the module defaults → false, with `timed: true` → true (and parses);
    generic `win_loss` + `timed: true` → false; the six others → false (count 5 + 5 + 1 + 6).
  - X-AM-9 / X-AM-10 RB7-S2, S4, one `it` per sport (body opens `// single-sport: RB7-S2 names this sport's unit`),
    each at TWO cfgs: the module's declared defaults (the cfg with no variant) and the same with the stage rule
    `bestOf: 1` merged in and parsed by `configSchema`; points sum across every game or set played, expected from the
    test's own arithmetic. Badminton defaults (best of 3 to 21): 21–15, 18–21, 21–10 → {60, 46}; `bestOf: 1`:
    21–15 → {21, 15}; a coarse `game.summary` 21–19 gives the same number as rallies (RB7-S8). Table tennis defaults
    (best of 5 to 11): 11–7, 9–11, 11–5, 11–8 → {42, 31}; `bestOf: 1`: 11–7 → {11, 7}. Tennis (games won across
    sets, tie-break game counted once): defaults 6–4, 3–6, 7–6 → {16, 16}; `bestOf: 1`: 6–4 → {6, 4}; with
    `set: { gamesTo: 4, … }` from the stage rules 4–2 → {4, 2}. Carrom defaults: three games scripted, Σ of each
    side's game scores; `bestOf: 1`: 25–13 → {25, 13}; `gameTo` from the stage rules moves the game end, not the
    sum. Generic: tally 9–4 → {9, 4}; `generic.result {p1Score: 21, p2Score: 18}` → {21, 18} (count 9 + 1 cfgs).
  - Review Focus 3: tennis 6–6 in games, tie-break 3–2 → {6, 6}. Review Focus 4: `core.forfeit` before play under an
    award score → {0, 0} for each of the 5.
  - X-AM-10: no module's `variants` map changes (a snapshot of variant keys per offered sport, written from the
    rulebook's S2 table at 94f57e0, deep-equals after the change).
  - Kept green with derived counts: `src/pad/tennis.test.ts`, `src/sport/abandon-options.test.ts`,
    `src/sport/rule-keys.test.ts`.
  - `// differential: today only generic exposes a score (design §5.1, FX-G10)`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** `timed` is config only: `pnpm fold-epoch:check` reports no move.
- [ ] **Step 4: Run** the new file, the three sweeps above, `src/testkit/corpora.test.ts`,
  `test/rules-reference.test.ts` → PASS; `pnpm boundary` and the phone closure green.
- [ ] **Step 5: Mutations:** tennis decl reading sets won instead of games; badminton reading the open set only (the
  defaults case reds); carrom summing the last game only; generic `admits` returning true; drop carrom's decl (S3
  reds); `americanoPairPoints` returning 0–0 for a module without the decl; `timeCallAdmitted` ignoring `timed`.
- [ ] **Step 6: Proving commit** (X-AM-9, X-AM-10) and commit
  `feat(sport): americano points table for any variant and stage rules (X-AM-9, X-AM-10)`.

**Four questions:** second call: pure reads. Empty: 0–0. After a withdrawal or void: forfeit → 0–0; voiding the
last rally drops a point by 1 (one case). Another sport: the sweep; app E2E: PR B "every offered sport scored" (S7).

### Task 8: Time called (B4; X-AM-11, X-DR-1) — [critical], `implementer.md` / `reviewer.md`

Authority: design §5.4, §11; OWNER 312, 319, 323; RB7-T2, T3, T4, T7, T8; designer's calls I5 (Time terminal), I7
(timed fixtures only); §12 "Timed, Time at 15–15"; `fold-epoch.ts` header (the `tennis.toss` precedent: a new event
an older phone refuses raises the sport's major).

**Files:**
- Modify: `src/core/events.ts` (`CoreTimeCalled`, `CORE_EVENT_SCHEMAS`, `KERNEL_OWNED_CORE` :332, `DURING_STOPPAGE`,
  the fold branch and terminal guard, `TimeCall`, `FoldedOutcomeFacts` :162, `outcomeOf` :215, `summaryOf`,
  `kernelOwnsEvent` :360, and the internal `outcomeOf`/`deciderPending` calls at :1074, :1078, :1102, :1256)
- Modify: `src/core/sanction-ending.ts` (`matchEndFacts` :117); every engine caller the required fields break
- Modify: `src/sport/fold-epoch.ts` (carrom 4→5, generic 4→5, badminton 2→3, tabletennis 2→3, tennis 4→5, one
  comment line each); `src/testkit/golden-branches.ts` (`<sport>.time_called_level` per sport), then the five
  `*.golden.json` by `EXTEND_GOLDEN=1` in a separate commit
- Test: `src/core/time-called-w7.test.ts`

**Interfaces:** Consumes `pointsWon`, `timeCallAdmitted` (T7). Produces the time-called names, rules and required
fields of the Interfaces block.

- [ ] **Step 1: Write the failing tests** (prefix `X-AM-11`; X-DR-1 where a draw is asserted), `forEachSport` split
  on `module.americano !== undefined` (5 and 6); each module on its declared defaults with `timed: true` unless stated;
  events scripted per sport (T7's scripts).
  - empty first: Time before `core.start` → WRONG_PHASE (5).
  - RB7-T4: Time at 0–0 → `{kind: "draw"}`, `timeCall` {0, 0} (5). RB7-T2: a leader at Time →
    `{kind: "win", winner, loser, method: "time_called"}` (5).
  - RB7-T3 / X-DR-1 (15–15 badminton; 3–3 games tennis; 7–7 carrom; 5–5 tt; 4–4 generic) → draw (5);
    `supportsDraws(cfg, "americano")` unchanged (tennis false). Review Focus 3: tennis 6–6, tie-break 3–2 → draw.
  - RB7-T7: the target is the match's under the RESOLVED cfg (variant + stage rules), not a short game. Badminton
    with stage `bestOf: 1`: 21–15 decides, a later Time → ALREADY_DECIDED; at the defaults (best of 3) 21–15 ends
    game 1 only, and Time at 0–0 in game 2 → a win on points 21–15 (the sum, X-AM-10). Same shape per sport (5 × 2).
  - I7: cfg without `timed` → `time_called_not_timed` (5); generic `win_loss` + `timed` → `time_called_unsupported`;
    the six without a decl → `time_called_unsupported` naming the sport (6); a non-strict replay whose cfg later lost
    `timed` still folds the Time (5).
  - I5, after a level and after a winning Time (5 each): a sport event, a second Time, `core.forfeit` of each reason
    (`withdrew` too), `core.settle`, `core.abandon`, `core.award`, a `core.void` of an earlier rally →
    ALREADY_DECIDED `time_called_final`; `core.finalize`, `core.note` accepted (`kernelOwnsEvent` true for finalize).
    `settleApplies` and `settleOffered(module, "americano", …)` answer false.
  - Void of the Time → outcome null, play continues, a new Time decides by the new score (5). `core.suspend` then
    Time → decided (5).
  - I6 readers: after Time `matchEndFacts(...).decided` is true, `pendingEndingSanction` reads nothing pending,
    `deciderPending` false, `summaryOf` shows the score played with a decided status, win and draw (5 × 2, no throw).
  - `// differential: today core.time_called is INVALID_EVENT for every sport (not a core type)`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement.** The no-decl refusal runs on every fold; `admits`/`timed` are cfg-derived, so `strict`
  only (like the lineup refusal :1031–1037); the terminal guard sits beside guarantee 4, not strict-gated. Make the
  fields required and fix each caller the compiler names. Raise the five epochs; add the branch streams; then, in a
  clean tree, `EXTEND_GOLDEN=1` for the five and commit the corpora alone (`test(golden): time-called branch streams
  for five sports`).
- [ ] **Step 4: Run** the new file, `src/sport/fold-epoch.test.ts`, `src/testkit/golden-branches.test.ts`,
  `src/testkit/corpora.test.ts`, the five golden tests, `src/sport/supports-draws.test.ts`,
  `test/outcome-readers.test.ts` (move a count only if bare `.outcome(` reads change, with the reason), every settle
  and withdrawal test (grep by behaviour, class 16), `test/rules-reference.test.ts` → PASS;
  `pnpm fold-epoch:check --against origin/main` names exactly the five majors.
- [ ] **Step 5: Mutations:** drop `core.time_called` from `KERNEL_OWNED_CORE` (expected red: it reaches
  `module.apply`, which refuses it, so every "Time decides" case reds; the N1 guard at :1340 does not fire); admit it
  before start; drop the terminal guard; let PF-1 admit a withdrawal over a time-called draw; ignore `timed`; drop the
  no-decl refusal; drop it from `DURING_STOPPAGE`; put the module's null above the time call; `matchEndFacts` without
  `timeCall`. Each names the case that reds.
- [ ] **Step 6: Proving commit** (X-AM-11; X-DR-1's `proved by` gains this file) and commit
  `feat(core): core.time_called — the target or Time, whichever first (X-AM-11)`.

**Four questions:** second call: a second Time is refused (`time_called_final`). Empty: Time before start, and 0–0.
After a withdrawal or void: the void reopens play; a withdrawal after Time is refused (I5). Another sport: the 5 + 6
sweep; app E2E owed: PR B timed-round spec per offered sport.

### Task 9: Changeset, branch gate, the engine PR (B5) — [standard], `implementer.md` / `reviewer.md`

**Files:** Create `.changeset/w7a-americano-engine.md` (**major**).

- [ ] **Step 1: Changeset** `"@seazn-club/seazn-engine": major`, in the 11.0.0 entry's form: one summary line; one
  `BREAKING:` line each for the new `generateAmericano` schedules, `drawSeed` and refusals; even sit-outs (the pivot
  sits); the removal of `pairMexicanoRound`/`AmericanoStanding`; `core.time_called` raising five epochs (a capture
  client below them is refused scoring writes in those sports); `FoldedOutcomeFacts.timeCall` and
  `kernelOwnsEvent`'s `timeCalled` required. Then `Added:` every new name in the Interfaces block and the `timed`
  cfg flag (no variant added, ruling 329), and `Rules: 17 W7a rows (rulings 307–329), X-DR-1 amended`.
- [ ] **Step 2: Branch gate:** one scoped run over exactly the files T1–T8 touched (list them by path), plus
  `test/rules-reference.test.ts test/stryker-groups.test.ts test/stryker-sizing.test.ts test/stryker-floor.test.ts test/matrix-workflow.test.ts`;
  tsc; eslint on changed files; `pnpm boundary`; `pnpm single-sport --check --against origin/main`;
  `pnpm fold-epoch:check --against origin/main` (five majors, nothing else). Run it three times (class 8). Expected:
  every `EXIT=0`, `failedSuites=0`; `grep -a -c '"W7a engine PR"' test/rules-reference.ts` is 0.
- [ ] **Step 3: PR body:** `Matrix rows:` the americano and mexicano keys × every `builtinModules` key, derived from
  the matrix catalogue at the time (22 expected); the Interfaces block's "What the app plans must know"; the rulings
  this PR implements (323 Time as a ledger event, 329 no default or new variant, 325 the bar, 326 lowest placed sits, 328 credit
  ranked to one decimal) and the designer's calls (Time terminal except its void, finalize and note; timed flag; a cancelled
  court's partnerships never count); the plan's calls (split varies by
  round; partial seeds; fresh draws seed-free then relabelled; near-full cells constructed; generic joins time called
  for one path; Time admitted during a stoppage; `pointsWon` ignores award scores;
  `ByeCredit` "average"); every `mutation:` line; the stryker legs to re-measure; the "Premises found false" list.
- [ ] **Step 4: Whole-PR review** (`reviewer.md`), then push and open `feat/w7a-americano-engine` against engine main.
  Hand back; the owner merges.

### Task 10: Release 12.0.0 (B5) — [standard], orchestrator via the `engine-release` skill

Follow `~/.claude/skills/engine-release/SKILL.md` §1 step for step; it defers to engine `AGENTS.md` "Releasing". This
plan grants no merge authority.

- [ ] **Step 1: Preflight** per the skill. `ls .changeset/*.md | grep -v README` lists the W7a changeset and the two
  W6 patch changesets (or fewer, if W6's were released meanwhile).
- [ ] **Step 2: Cut.** `pnpm changeset status` must say **12.0.0**, `major`; another major first → the next number,
  used everywhere below and handed back.
- [ ] **Step 3–4: CI and merge** per the skill.
- [ ] **Step 5: Publish proof** (registry, tag, Release).
- [ ] **Step 6: Epoch line.** The Release's epoch report must name exactly carrom, generic, badminton, tabletennis,
  tennis. Any other sport: stop and report. Do **not** run the skill's §2 app bump: PR B owns it with its epoch steps.

### Task 11: Hand-over to app PR A and PR B (B6) — [standard], orchestrator

- [ ] **Step 1:** `_INDEX` (R22): the release version and URL, the 17 rows and the amendment, the premises below
  under "False premises found (W7)".
- [ ] **Step 2:** App PR A plan: nothing to consume; its leaderboard order is app-side until PR B and must equal
  `compareAmericanoRows` (tenths, half-up, RB7-L4a); its parity test lands in PR B. Its RB7 proofs are app proofs only.
- [ ] **Step 3:** App PR B plan: the Interfaces block verbatim with its "must know" list; `americano-night` moves to
  no default variant to set and nothing to seed (329): `americano-night` keeps its tennis variant and carries the
  short match as stage rules (308 as amended), re-checking 7 rounds on them (design §5.10); the app E2E each task names; T5's
  per-cell repeat log goes to the reference agent.
- [ ] **Step 4:** A later engine docs PR (patch) appends PR B's proving paths to X-AM/X-MX rows whose ids PR B's test
  titles carry (the W6 T10 shape); not this plan's.

---

## Premises found false while planning

Checked against engine 94f57e0 / app 91b69f6960; for `_INDEX` "False premises found (W7)".

1. **A default (short) variant per sport** (§5.1, §5.10; RB7-S4 as drafted; 307, 308, 324): false. The division's
   sport and variant are chosen before the format and stand; the stage's match-scope rules shorten the match (329).
   No offered module has a one-game or one-set variant, and none is added. 2. (Merged into 1; `icf-single` withdrawn.)
3. **Time (§5.4 "verify"):** only generic ends short of a target (`generic.ts:895`), and it has no target.
4. **Major or minor is not free:** a new event an older phone refuses raises `FOLD_EPOCH`, which needs a major.
5. **"Fewest byes play"** (RB7-B6 as drafted) broke B1; ruling 326 corrected it. 6. **The draw seed:** the americano
   API takes none (`americano.ts:10-14`). 7. **RB7-E1/E2:** below 4 the engine returns rounds of byes (`:50,62`).
8. **Exact "lookup tables"** are cyclic base rounds; Z_9 has none (Z3×Z3). 9. **RB7-A5's exact maximum** is the
   reference's alone (R8); ruling 325. 10. **X-DR-1** "where the sport allows" vs tennis never drawing
   (`nested/kernel.ts:2571`). 11. **Two W6 patch changesets** are pending on main. 12. **`runAmericanoScenario`**
   (`scenarios.ts:443-487`) passes no seed.
13. **First draft (plan review):** `draws-4` exists; `format-estimate.ts` is a mirror and `americano-loop.test.ts:1082`
    a behaviour assertion, not callers; `tools/matrix/lib/scenarios/americano-loop.ts` was a missed caller; PF-1,
    `settleApplies` and `matchEndFacts` did not see the first draft's Time.

## Answered (owner, 2026-12-03)

The first draft's questions 1–4: rulings 323 (Time a ledger event; 12.0.0), 324 (`icf-single`, since withdrawn by 329), 325 (the bar,
RB7-A5a), 326 (lowest placed sits, RB7-B6). From PR A's plan: 327 (RB7-E15), 328 (RB7-L4a). Then 329 (no default or
new variant; match length is the stage's rules; amends 307, 308).

## Open questions for the owner

None. The draft's two (finalize/note after Time; a cancelled court's partnerships) are designer's calls,
recorded in T8, X-MX-3 and T6.

## Self-review (done at writing)

- **§6.1 coverage:** whist T3, T4; repeats and cap T5, T4; redraw T5; sit-outs T4, T6; mexicano T6; comparator T2;
  points table T7; time called T8; stale comment T4; rows T1; release T9, T10.
- **Plan review:** C1 T2 + Interfaces; I1 Gates, T1, T9; I2 Stryker, T2/T3/T6/T7; I3 T5; I4 X-AM-5, T4–T6; I5–I7
  Interfaces, T7, T8; I8 X-AM-12, T5; I9 Global, T4, T6; I10 "must know"; I11 "Rule rows"; Minors 1–13 in T2–T8.
- **Left to the app:** credit and absence (O13), the door (M5–M7), settings (B4, T1), the Time button (T5, T6), copy
  (R4), redraw keys, leaderboard columns (B8, L7).
- **Counts:** 17 rows; T3 11 sizes, 143 prefixes, 1 156 pairs; T4 149 cells, 298 draws; T5 109 cells, 527 seeded
  draws; T7/T8 5 + 6.
