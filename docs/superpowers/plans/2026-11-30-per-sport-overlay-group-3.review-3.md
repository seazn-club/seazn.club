# Review 3 — per-sport overlay group 3 plan (chess `boardgame`, carrom, generic), final pre-dispatch

Plan under review: `docs/superpowers/plans/2026-11-30-per-sport-overlay-group-3.md`, round 4 (`d7f757fce1`). Rounds 3
and 4 are reviewed together here. Reviewed 2026-11-30 against:
- review 1 (`…group-3.review.md`) and review 2 (`…group-3.review-2.md`);
- spec §1 R1–R54 and §12 at HEAD `68e5d20e30`. R54 landed AFTER round 4;
- the cricket plan at round 13 (`c3318522cd`). The plan pins round 12;
- the groups plan at round 5 (`4ae273bdd1`). The plan pins round 4;
- app `origin/main` `cb03490fcc` (fetched);
- engine `origin/main` `c1459e1` (11.1.0) and tag `v10.0.4`.

The method was reading, `git show` and greps. Nothing was run. Each claim about runtime behaviour below is marked as
coming from reading. The R54 probe is the place to run it.

## Verdict: Needs fixes

0 critical, 6 important, 9 minor.

Rounds 3–4 close every review-2 item in substance, and the guard v3 names are clean (0 stale round-10 names). Batch E
(E1/E2) can start now. Four of the six Important findings stop H1, H5 and H5u from being dispatched as written:
- I1: R54 overrules BN6 and Q10.
- I2: a Correct of a match-deciding event cannot be sent today.
- I3: the interim end-moment counts assume a legacy-bug MATCH WON, and groups C14 removed it.
- I4: R52 leaves a "hole" at each game-closing board.

I5 and I6 block Batch B (H9u and H11).

---

## Important

**I1. R54 overrules BN6, Q10 and P25's landing. The plan still asserts the flash as expected behaviour.**
- Plan:
  - Spec line `:32` ("R1–R53");
  - P25 `:355`, "Where it lands": "`(k+1):board` … may stage";
  - the matrix's Correct definition `:443-446`, and board row `:505` ("may stage `(k+1):board`, dropped or pulled");
  - H5u's Correct driver `:1439-1446` and BN6 `:1476-1479` ("that read stages `(k+1):board` (and GAME n WON …)");
  - H5u acceptance `:1538`, Batch A review `:1561` and Final `:2148` ("P25's between-acks read recorded");
  - Q10 `:2186-2193` ("Recommendation: accept it for group 3") and the self-review `:2231` ("Q10 is open").
- Evidence:
  - R54 (spec `:79`, `68e5d20e30`, after round 4) reads: "Correct must never show both events … If confirmed: Correct
    becomes ONE request that voids and re-records atomically … its own Opus task in the groups plan. Never 'void
    first, then re-record'."
  - BN6 as written freezes the forbidden flash as its expected value (AGENTS.md class 4).
  - Once the atomic Correct lands, the BN6 read cannot be reached, so the row goes red, or vacuous if softened.
- Fix:
  - Q10 → "ruled R54 (2026-11-30): never show both". Withdraw the recommendation and add a row to the Owner answers
    table.
  - BN6 becomes the R54 row. Across a Correct, no read stages `(k+1):board` or a doubled-score GAME n WON, and none
    enters `hold`. The served wire never carries the original and the re-append active together (the reads polled
    during the Correct are counted, > 0). The same "never both" check applies to every Correct row that H5u owns:
    generic's tally never shows the doubled press, and the FOUL cell is never doubled.
  - Mutant: split the atomic Correct back into re-append + void (two requests). BN6 must go red.
  - H5u drives the pad's Correct path AS MERGED after the groups plan's R54 task, never `runAmend` as pinned at
    `cb03490fcc`. Add that task to Prerequisites and to Sequencing 1 as a gate on H5u, conditional on R54's probe
    confirming P25.
  - Re-word P25's "Where it lands", the matrix rows `:443-446`/`:505`, H5u acceptance, the Batch A review and the
    Final review. Spec line → R1–R54.

**I2. A Correct of a match-deciding event is refused today, so H5u's chess Correct rows cannot pass on `runAmend`.**
- Plan: matrix `:500-501` (chess Correct: "the method slab airs once"; "a Correct adding the drawn method airs DRAW +
  method once"); H5u Step 1 `:1454`; H5u's Correct driver `:1439-1446` (`io.submitHeld`/`io.submit` bound to
  `scoreEvent`, re-append first).
- Evidence (by reading):
  1. `runAmend` sends the re-append before the void (`pad-host.tsx:1728-1734`).
  2. The app fold-validates each candidate against the active ledger (`append-event.ts:463-465`: "A throwing module …
     aborts the tx").
  3. Every chess Correct re-appends `boardgame.result` while the original result is still active. The engine's
     `decideResult` refuses any phase other than `live` (`boardgame.ts:349` at `v10.0.4`). After a result the phase is
     `done`, or `tiebreak` for a draw sent to the tie-break. So the chess Correct is refused with WRONG_PHASE, every
     time.
  4. Carrom behaves the same on the match-deciding board (`applyBoard`, `carrom.ts:400`) and on a match-closing
     `carrom.game.adjust`.
  5. The pad then drops the bound void with the refused replacement (`queue.ts:159-162`). No data is lost; the
     Correct simply never lands.
  6. `canAmendRow` and `isPartialDockAnswer` still say yes, so the precondition the plan asserts first passes, and the
     offer is a dead tap (class 5, "a read is not a run").
- Fix:
  - Gate H5u's chess Correct rows and the carrom deciding-board Correct on R54's atomic task. Inside one transaction
    the void comes first, so the re-append folds.
  - Until that task lands, name these rows as unreachable, and count them.
  - Add the chess and carrom-deciding cases to the R54 probe as evidence. Route the cross-sport half to the groups plan
    as a RECOMMENDATION (class 17). The same refusal reaches any match-winning event that a dock leaves partial.
  - BN2/BN3 must assert their premise: the board is neither the match-deciding board (refused) nor a game-closing
    board (that board stages GAME n WON, not BOARD n; see I4).

**I3. Groups C14 makes the legacy bug's `outcomeMoments` `[]`. The interim end-moment counts and H1's file list assume
it stages MATCH WON.**
- Plan: Sequencing `:557-560`; H1 Files `:893-897` and Step 1 `:935-936` ("its list is G3's MATCH WON only … win 1,
  draw 0"); H5 `:1271-1275` (chess win 2, chess draw-then-tie-break 2, carrom/generic win 1); H5u `:1425`; H8 Step 4
  `:1755-1756` ("win 2, drawn-then-tie-break 2").
- Evidence:
  - Groups round 5 C14 (`:210-215`), its Sequencing (`:418-419`) and its interface (`:611`, `:615`): "The legacy bug
    and cricket declare `[]`", and "it airs nowhere before a switch". C14 landed in groups round 3 (`c50b006962`).
  - Group 3's own Base plans paragraph states this correctly (`:57-58`), but the task text does not follow it.
  - G1 already adds `SportDesign.outcomeMoments` and `StageIncomingInput.outcomeMoments`, and gates `matchWonMoment` on
    the list (groups `:577-579`, `:1246-1247`). H1's real change is to widen `OutcomeMoment` and stage
    `matchDrawnMoment` when listed.
- Effect: the counts recorded by name at H5 are wrong, so those rows go red. The correct counts are: chess win 1,
  chess draw 1, chess draw-then-tie-break 1, carrom/generic win 0 and draw 0. Chess's H8 "tightening" is a no-op;
  carrom and generic go from 0 to 1. Sequencing's reason "(chess stages MATCH WON beside its method slab)" is false;
  the vacuity reason for H8u still holds.
- Fix:
  - Re-derive the interim counts from C14.
  - H1 Files: the designs and `StageIncomingInput` already carry `outcomeMoments`. H1 widens the union and adds the
    `matchDrawn` arm, and every existing list stays as G1 merged it.
  - Keep the H1 oracle, and the H6/H7/H8 Step 4 mutants.

**I4. R52's ordinal has a hole at every game-closing board. Two expected values are wrong, and C14's invariant is
false across games.**
- Plan:
  - C14 `:433-436` ("an out-of-order void of an earlier board … no surviving board re-airs");
  - the matrix's game-won row `:508` and H5u (c) `:1499-1501` ("that board's re-derived BOARD slab reuses an ordinal
    already seen, so nothing airs");
  - BN5 `:1471-1475` (one game only).
- Evidence: under C4 and H5 rule 2 (`:1307`), a board that closes a game stages GAME n WON and never `k:board`. So its
  ordinal is never in `seen`.
  - **(c) via a foul void.** Voiding an earlier foul makes the old closing board L stop closing its game. Ordinals do
    not move, because a foul banks no board. L now stages `ordinal(L):board`, which was never seen, so a BOARD slab
    airs late, once. This is the cricket plan's row 39 class ("a NEW kind at an OLD seq … airs late"). "Nothing airs"
    is wrong. Via a BOARD void the claim holds, because L shifts down onto an ordinal that was seen.
  - **Across a game boundary.** Take game 1 with boards 1–5 (board 5 closes it) and game 2 with boards 6–7. An activity
    Void of board 3 shifts old board 6 down to ordinal 5, which is the closer's ordinal and was never seen, so a
    surviving board's slab re-airs. This is the same class as BN5's mid-match-mount case, which the plan already pins
    as skip-rare.
- Fix:
  - Split (c) by the voided event's type and give each its expected value.
  - Add BN5b: the same void across a game boundary, with its count pinned (skip-rare: an activity Void of a board in
    an earlier game), or close the hole in H5 by registering the closing board's ordinal as seen.
  - Correct C14's sentence.
  - Add the boundary undo and redo rows the brief asks about:
    - take back game 2's BOARD 1, then re-record it: `(k+1):board` holds once;
    - take back game 1's closing board, then re-record it so it no longer closes the game: BOARD k holds once, its
      first airing;
    - take back game 1's closing board, then re-record it closing again: GAME n WON holds once under the new seq, and
      no BOARD airs.

**I5. A Correct on a game-closing board re-airs GAME n WON, and after E3 a Correct on any board re-opens its break.
R52 covers BOARD n only.**
- Plan: the matrix's board row `:505` (a Correct is silent for BOARD n only), game-won row `:508` (no Correct column)
  and break row `:510` (no Correct row); H9u Step 1 `:1889-1923` (no Correct row); Keyed table `:481`, `:484`, `:486`
  (GAME n WON, break card and break sponsor are LEDGER ids).
- Evidence (by reading):
  - The carrom dock asks `breaker`, then `queenBy`, on ANY newest board, including the one that closes a game
    (`skins/carrom.tsx:610-638`; `lastBoard` reads across games).
  - The re-append is a new seq, under today's order and under R54's atomic Correct alike. `derived.carromGame` and
    `derived.breaksOpened` therefore re-derive at that seq.
  - GAME n WON (`<seq>:gameWon`) re-airs IDENTICAL, which is the m7 duplicate look that R52 fixed for BOARD n.
  - The `board_end`/`game_end` card (`<opener seq>:breakCard`) and its sponsor (`<seq>:sponsor.<kind>`) re-open. If
    the old showing had finished, a second card airs, plus a second sponsor showing and a second `sponsor_assignments`
    row on the phone (a second `sponsor_airings` row on the compositor). If it was on air, it is cut short and then
    airs again.
  - Under `busy` every board end airs a sponsor, so this happens on every late attribution, as often as the case R52
    was ruled for. R40 asks that a sponsor airing is "not counted twice".
- Fix:
  - GAME n WON: position-key it by game number, the way BOARD n is keyed. Use a `PositionProducer` `"carromGame"`
    whose position is the count of closed games, `detail.games[].winner !== null`, from the same summary. The id is
    `${game}:gameWon`. That is one more registration, and the guard does not change.
  - Breaks: pin the behaviour now with H9u rows (a Correct after the card and sponsor finished, while queued, and
    while on air, on phone first), and put Q11 to the owner. My recommendation: key a carrom break and its sponsor by
    the board ordinal, so that a Correct is silent. That crosses the sponsor-id grammar (`lib/sponsor-moment-id.ts`)
    and T4's planner, so it is the owner's call and the orchestrator's routing.
  - Cross-sport (route as a recommendation, not verified here): any Correct of an event that opened a break re-opens
    it, for example a wicket attribution on an over's last ball.

**I6. H11 is built on `frame.sceneBackdrop`, which cricket round 13 dropped.**
- Plan: H11 Step 1 `:1958` ("the full-frame panel only on `frame.sceneBackdrop === "solid"`") and Step 3 `:1975-1976`
  (the mutant "the panel drawn regardless of backdrop").
- Evidence: cricket round 13 (`c3318522cd`) drops `frame.sceneBackdrop` and T6b Step 2a's full-frame panel (cricket
  `:407-409`, `:485-488`, `:1530`, `:1783-1785`, `:3095`). Its reason is that only the compositor has a solid backdrop
  and the compositor is never started (R53). The core still draws the backdrop (`sceneBackdropFor(host)`), and T6b's
  I-1 rows catch a design that re-covers the frame.
- Fix:
  - Drop the panel row and its mutant.
  - The design draws its scene card only. Add an I-1 row per sport, on every host: no full-frame element in the
    design's scene render. Mutant: a card at `inset:0` makes that row go red.
  - H0's and H12's backdrop axis (the core's backdrop) stays.
  - Groups G6 (`:1938-1939`) carries the same dangling field. Route a one-line note.

---

## Minor

- **m1. Stale pins.**
  - The Spec line `:32` reads R1–R53.
  - The Base plans cite cricket round 12 (`:36`) and groups round 4 (`:55`); HEAD is round 13 and round 5.
  - The cricket line cites `:509` (`:466`) and `:501-505` (`:474`) are round-12 lines. The "Shown exactly once after
    a redo" text is now at about `:813-819`. Cite by section, or re-pin.
  - H1 `:903` says "the groups plan round 2 as MERGED". It should read "as merged".
- **m2. C14 `:430-431` says the summary that `carromBoardPositionOf` counts is "the same bounded fold's".** The wire
  summary is the ROW's (`project.ts:225`, `summary: row.summary`), not the fold's. The two agree only because
  `match_states.summary` and `last_seq` are written in one transaction and the fold is bounded at `last_seq`. Say so;
  H5's R2 row is what proves it.
- **m3. Remove the `owedTo` fail-open after H3.** Once both `owedTo` rows are replaced, `PersonRow`'s `owedTo` member
  and its pass-through branch (groups `:858`, `:895-896`) are a dormant path that passes ids through. H3 should delete
  that member and G2's red-pin scaffolding, so that the table admits only `paths` (or a missing row, which fails
  closed). Add a mutant: re-add an `owedTo` row, and the registry sweep goes red.
- **m4. The H5u Step 6 mutant list `:1521-1531` lacks the per-game-`board` mutant on the real path.** BN1 kills it
  there. Add it, together with "key back to the ledger seq".
- **m5. P27 is specified, and does not conflict.** Groups round 5 still has the one-level `PersonPath` (`:855-857`) and
  never adopted the recommendation, so H3 does the widening. State the base object of `{ list, each }`: `each` applies
  to each element of `<base>[list]`, so the walker's base generalises from `detail` to "the current object".
- **m6. H5u's stale-read row `:1486` needs a driver verb that G3u lacks.** G3u's verbs are at groups `:1339-1346`, and
  none re-serves the route's earlier bytes. Name the verb under the "own commit" rule.
- **m7. H13 (e) `:2094-2097` does not name a host.** R53 wants `host=phone` first. Say which host UNDO_CASES runs on, or
  why the browser host is enough there.
- **m8. The H13 agent call (`:2036-2037`, "the orchestrator decides", review m9) has stayed open for three rounds.**
  Settle it before Batch C.
- **m9. Cross-plan drift to route.** Groups `:419` says MATCH WON airs "never on cricket or group 3 after" a switch.
  Group 3's C2 gives carrom and generic `["matchWon","matchDrawn"]`, and its own premise paragraph `:57-58` agrees. One
  of the two plans is wrong. C2 is group 3's call, so send the groups plan a one-line correction.

---

## Earlier items — status

| Item | Status |
|---|---|
| Review 1: C1, I1–I13, m1–m19 | Closed, as review 2 recorded. The names are v3 now (0 hits for `stageTip`, `isRetracted`, `seenAt`, `sync {tip}`, `ledger: {`, "`retractBy` ignored") |
| R2-I1 carrom toss | Closed. Groups round 5's G1 carries carrom's arm (its C13; hand-off `:446-450`), and H6 Step 0 STOPs if it is absent |
| R2-I2 guard names | Closed (v3 throughout; H1's `sync` carries a `read` built by `stageRead`) |
| R2-I3 sequencing | Closed structurally (H8u). Its interim NUMBERS are wrong under groups C14 (I3) |
| R2-I4 rule 3 gate | Closed (H5 rule 3, rows, mutant) |
| R2-I5 strip shape | Closed (G2's keyed table). P27's widening is specified (m5); `owedTo` clean-up is m3 |
| R2-I6 R51 | Closed (`BOX_NAME_MAX_CHARS`, the X / X + 1 pair, the column sized to the constant) |
| R2-m1 fallback/stale reads | Closed (BN7, `:1486`). Driver verb: m6 |
| R2-m2 out-of-order re-derive | (a) and (b) closed; (c) has the wrong expected value (I4) |
| R2-m3–m6, m8–m11 | Closed. P21 is now cited to `append-event.ts:218-219` (`RETIRED_ON_WRITE_SPORT_EVENTS`) |
| R2-m7 breaker Correct | Ruled R52 and placed. The gap left beside it is I5 |
| Spec edits owed (rounds 3–4) | All landed: §12.1 R51, §12.3 `control`, §12.5 gate, §12.6, §12.7 G1, §12.9 drops "offender" and adds R52, §12.10 Q9 → R52 |

## The checks asked for

1. **Earlier items.** See the table: everything is closed apart from (c) and the interim numbers.
2. **R52's position key.**
   - The ordinal is Σ `detail.games[].boards.length`. P26 is true by reading: in `summary()`, `games` maps
     `state.games`, and the open game is included (`carrom.ts` v10.0.4 `:1016-1054`; engine `origin/main` is
     byte-identical for carrom).
   - A game's first board is right: game 2's BOARD 1 is the previous count + 1 (H3's row, and BN1).
   - Undo and redo are right: a take back lowers the count, so the id is forgotten and the re-record airs once (BN4).
   - The source is the engine's summary, via the row (m2).
   - Null is no evidence: non-carrom, a null summary and an unreadable `detail` all give null, never 0, and a window or
     fold fallback nulls the position through `stageRead`.
   - BN1–BN7 are on `host=phone` first. "Key back to ledger seq" kills BN2 (re-air), on the real path too.
   - Gaps: the hole at game-closing ordinals (I4) and the explicit boundary rows (I4's fix).
3. **P25 against R54.** BN6 and Q10 contradict R54 (I1). Two more facts belong in the probe. A Correct of a deciding
   event cannot be sent today (I2). After E3, a Correct re-opens a break even with R54 in place (I5).
4. **P27.** Specified, and no conflict: H3 widens the one walker, and G2 never adopted the recommendation (m5, m3).
5. **E1–E3.**
   - The E1 pins hold on engine `origin/main` `c1459e1`: `// Stryker restore all` at `:1342`, `};` at `:1343`, and
     `SPEC_SILENT` at `:34` still names three sports.
   - The E3 gate is not yet met, and the plan reads it correctly. On `origin/main`, all six manifests are
     `npm:@seazn-club/seazn-engine@^10.0.4` (root, `apps/web`, `packages/{reference,scheduler}`,
     `tools/{bench,matrix}`), so W6's 11.x bump has not landed.
   - Cache key chain: `-v5` (`load.ts:147-148` on `main`), then `-v6` (cricket T3), then `-v7` (G2), then `-v8` (H2,
     with H3 joining). This is consistent.
   - Agent types match the groups plan: `implementer`/`reviewer` for Batch A, E and the `u` tasks; `-sonnet` for the
     designs and docs. No `model:` override anywhere (the only hit is the "never set `model:`" line, `:637`).
6. **Steps a builder cannot run as written.**
   - H11 Step 1/3 (I6).
   - H5u's chess Correct rows on `runAmend` (I2).
   - H5/H1's interim counts (I3).
   - BN6 once R54 lands (I1).
   - H5u (c) (I4).
   - The stale-read verb (m6).

## Gap Hunt

- **Money/quantity:** I5. A late attribution re-airs the break sponsor and writes a second assignment per board end.
  This is the one sponsor-count leak found. The `:186` aired-kept guard, the phone-assignment deletion and
  `cutShort` are otherwise consistent with R53 and §12.9.
- **Fail-open:** `owedTo` survives H3 as a pass-through branch (m3). `carromBoardPositionOf` fails closed: null, never
  0.
- **Dead offer:** the Partial badge on a decided chess result, and on a carrom deciding board, offers a Correct that
  the server refuses (I2). This is a product defect outside group 3. Route it to R54's task.
- **Unwired or dangling:** `frame.sceneBackdrop` (I6, in group 3 and groups G6).
- **Tests that cannot fail, or that freeze a defect:** BN6 asserts R54's forbidden flash (I1). The interim counts
  would be "fixed" by editing the wrong side (I3).
- **Cache:** none. `ordinal` rides `-v8`, and H5 adds nothing cached.
- **Nullable:** `row.summary` null gives position null. `derived.carromBoard` is absent on a fallen-back window, and
  G2's m3 rule nulls `derived.*` on a stopped replay.

## The four questions

1. **Second call.** Covered:
   - a re-sent window (same ids);
   - a later `core.*` (H1);
   - breaker then `queenBy` (BN2: the staged dock re-offers a Correct, `skins/carrom.tsx:610-638`).

   Missing: a second Correct on a game-closing board re-airs GAME n WON, and after E3 its break and sponsor (I5).
2. **Empty input.**
   - `carromBoardPositionOf` with a null summary, an unreadable `detail` or another sport gives null.
   - A carrom match closed only by adjustments has count 0 and stages no BOARD id.
   - Generic shows "—" before any press. `outcomeMoments: []` has its own row.
   - A known-empty window forgets nothing, because ledger ids are never forgotten.
3. **After a withdrawal or a void.**
   - `core.forfeit` mid-match is covered: no outcome slab, no break (H8u, H9u).
   - Out-of-order voids (a) and (b) are covered. (c) has the wrong expected value, and a void before a game boundary
     re-airs a surviving board (I4).
   - A void of a deciding event after the Result is covered (H11).
4. **Another sport.**
   - The BOARD position is carrom-only (null elsewhere, swept).
   - A Correct refused on a deciding event (I2) and a break re-opened on a Correct (I5) are cross-sport, so route
     both.
   - G6's `sceneBackdrop` and groups `:419` (m9) are drift to route.
