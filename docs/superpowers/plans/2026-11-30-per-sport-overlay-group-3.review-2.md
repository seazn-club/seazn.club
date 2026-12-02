# Review 2 — per-sport overlay group 3 plan (chess `boardgame`, carrom, generic)

Plan under review: `docs/superpowers/plans/2026-11-30-per-sport-overlay-group-3.md` — round 2 `cc6ed223e4`, §12 moved
to the spec in `170fb775d0` (diff `1abb3fcc77..170fb775d0`; the file is unchanged since). Reviewed 2026-11-30 against
my round-1 review (`…group-3.review.md`, C1, I1–I13, m1–m19); spec §1 R41–R51 and §12 at HEAD `97a7350dbd` (R51's X
treated as unknown); the cricket plan at round 10 `3c972cf1c4`; the groups plan at round 2 (`132d042d7b`, round 3
pending) and its review-2 (`3137e88a10`); Stage A `feat/stage-a-phone-overlay` HEAD `ab5f3a9412` (six commits past the
plan's `2a82af37e2`, none touching an overlay, sponsor, pad or scoring file, so every app pin still holds); engine
`origin/main` `c1459e1` (11.1.0) and tag `v10.0.4`; app `origin/main` `7dbf63488e`. Reads, not runs, except the
greps and `git show`s named below.

## Verdict: Needs fixes

0 critical, 6 important, 11 minor. Round 2 fixes C1 and most of round 1 in substance: H1 now mirrors G3's
`decidedSeq` contract, the Correct rows follow the pad, H9u reaches `assign.ts:186` through the real heartbeat, and the
dial is set to `busy`. Batch E (E1/E2) can still start now. Batch A should not be dispatched yet, for four reasons:

- H5u consumes the cricket plan's round-9 guard, by names that round 10 has removed (I2).
- The carrom toss card has no producer, and its id is not a ledger seq. So the claim "every group 3 moment id is a
  real event seq" is false for exactly one effect (I1).
- H5u, and H5's "exactly 1 end moment" row, run on the legacy bug's `outcomeMoments`, because the designs that
  declare them land at H6–H8 (I3).
- H5's adjust rule airs FOUL beside GAME n WON / MATCH WON on the same event (I4).

---

## Important

**I1. The carrom toss card has no producer, and its id is synthetic, not a ledger seq.**

- Plan: `:334` (matrix row), `:662-663` (H0 Toss B), `:910` ("Toss … ON | none"), `:1185-1186` (H5u re-toss row),
  `:1279-1300` (H6 "Toss card … with the coin"), `:1159-1161` (H5u: "every group 3 moment id is a real ledger seq"). Spec
  §12.7 `:554`.
- Evidence (Stage A `ab5f3a9412`):
  - The toss MOMENT is cricket-only. `stageIncoming` passes `i.cricketToss` to `tossMoment`
    (`lib/overlay-incoming.ts:26,48-50`; the stage at `components/overlay/overlay-stage.tsx:324`).
  - `tossMoment` takes `OverlayCricketToss` and writes "won the toss and elected" copy
    (`lib/overlay-openers.ts:17-39`).
  - `scoringStarted` is cricket-only (`scoringStartedFromScorecard`, `lib/overlay-cricket.ts:154`).
  - Carrom's toss reaches the page only as the slate's warming line: `overlay-slate.tsx:127` → `warmingLine`
    (`overlay-openers.ts:66-68`).
  - No group 3 task changes any of these. H6's `draws` lists `toss`, but nothing ever stages a carrom toss. A design
    test fed a hand-built toss moment would prove a fixture (AGENTS.md class 1).
- Under round 10 the toss id is `0:toss`, a POSITION id with `retractBy: "toss"`. Its position is
  `cricketToss ? 0 : TOSS_ABSENT` (cricket plan `:1522`, `:1530`). For carrom that is always −1, so every absence
  counts as "proven undone". A carrom toss card built by widening `tossMoment` alone would therefore re-air after a
  match card or Reconnecting. That is the r7-m6 defect that round 10's rule 6 fixed for cricket (cricket plan
  `:479-481`, row 14 `:499`).
- Fix:
  - Add a task (H5, or a new H5t before H5u) that widens `tossMoment` to `overlayTossOf`'s union with a carrom arm
    (`overlay.toss.breaksFirst`, `public.json:794`) and a carrom "play started" fact (the first banked board or
    strike, from the fold).
  - Widen T3's `stageRead` toss position to "a toss arm present". This edits T3's code, so name it and send it to the
    orchestrator for the cricket plan, as a RECOMMENDATION. Tennis has the same gap: the groups plan's G5a draws
    tennis's toss card from `tennisTossOf` (its `:1053-1055`), and no producer stages it either.
  - Rows:
    - the carrom toss hidden by the slate or Reconnecting → not re-aired;
    - taken back → retracted;
    - re-tossed → airs once;
    - mutant: round 10's "`retractBy` ignored" (cricket plan `:1705`) over these rows.
  - Narrow the `:1159-1161` claim to "every group 3 moment id except the toss".

**I2. H1, H5u, the matrix and the mutant list consume the cricket plan's round-9 guard by names round 10 removed.**

- Plan:
  - `:82-84`, `:334`: "T3's guard keys on the ledger tip".
  - `:124`: "round 9".
  - `:126`, `:1149`: `stageTip`.
  - `:346-348`, `:1210-1211`: the `isRetracted` mutants.
  - `:751-753`: H1's unit row on `sync {tip}`, "the tip falls below its stamp".
  - `:1146`: `seenAt` + `tip`, `isRetracted`, `stageTip`.
  - `:1156-1158`: the round-9 review's asks, described as pending.
  - `:1683`: the Final review.
  - `:1751`: the self-review's "consumed unchanged" list.
- Evidence: in the cricket plan at `3c972cf1c4` there are 0 hits for `isRetracted`, `stageTip`, `seenAt` and
  `sync {tip}`. Round 10 "stores no tip" (`:266-268`). Its names are `stageRead`, `MomentRead`
  `{known:false} | {known:true, lastSeq, ledger:{seqs, full}, positions}`, `isProvenUndone(id, by, read)`,
  `retractBy`, `PositionProducer`, `TOSS_ABSENT` and `readKey` (`:1515-1541`). Every `sync` dispatch needs a `read`
  built by `stageRead` over the same window as its list, never a literal (`:1489-1496`). H1's unit row as written
  would fail `tsc`, or pass a read that disagrees with its list.
- Under round 10, the "proven undone" answer for a ledger id is `seq ∉ seqs && (!full || seq ≥ min(seqs))`. I re-ran
  that rule by reading, for every group 3 effect other than the toss. It holds for each:
  - every slab: its event's own seq;
  - the outcome slabs: `decidedSeq`, a sport event in the window by G3's test;
  - G3's break card: "seq = the event's seq" (groups plan `:684-686`);
  - the sponsor ids: `<seq>:sponsor.<kind>`.
  So the substance of I1/I2/I11 from round 1 holds. The text does not.
- Fix:
  - Re-word `:82-84`, `:124`, `:317`, `:334`, `:1146-1162` and `:1751` to round 10's rule and names.
  - Rewrite H1 `:751-753` to dispatch `sync` with `stageRead(...)` of the post-void window.
  - Mutants:
    - `isProvenUndone` → `true` (today's forget-every-absent): the P17 entries and "finished" rows die;
    - → `false`: the redo rows die;
    - `retractBy` ignored: the toss rows die (I1).
  - Keep "re-pin AS MERGED" (`:1158`).

**I3. H5u, and H5's "exactly 1" tightening, run before the designs that declare `outcomeMoments`.**

- Plan: Sequencing `:370-374`; H5 `:1049-1050` and `:1122-1123`; H5u `:1183-1193`; H5u mutant `:1213`; matrix
  `:330`, `:343`.
- Evidence:
  - The core stages only the mapped design's `draws` and (after H1) its `outcomeMoments`.
  - Until H6, H7 and H8, carrom, generic and chess all map to the legacy bug. The legacy bug's list reproduces G3's
    staging (H1 Step 3 `:759`), which is `matchWon` only (G3 "never for a draw", groups plan `:688-693`).
  - At H5u time, therefore:
    - a carrom or generic DRAW is never staged, so the rows "DRAW holds → pulled" and "re-decided → once" cannot reach
      `hold`;
    - the share-abandon row "DRAW never in `hold`" passes vacuously;
    - the `:1213` mutant (drop `matchDrawnMoment`'s sport-event test) cannot die on the real path;
    - chess's decisive result stages G3's MATCH WON, so "MATCH WON never in `hold` (P18)" goes red.
  - At H5, chess on the legacy bug stages MATCH WON plus H5's method slab: two end moments. "Exactly 1 for chess"
    goes red too, and the easy fix is to edit the legacy bug's characterised list. A carrom or generic draw stages 0.
- Fix:
  - Split H5u. H5u-a (now): the state property and the slab and break-free rows, all design-free. H5u-b after H8: the
    outcome and DRAW rows, chess P18, the toss (I1) and the `:1213` mutant.
  - Move each sport's "exactly 1 end moment" to its own switch step (H6 Step 4, H7 Step 4, H8 Step 4), and record the
    interim counts at H5 by name.

**I4. H5 rule 3 (the carrom adjust slab) lacks C4's one-slab-per-event gate.**

- Plan: C4 `:247-250` ("a board or adjustment that closes a game … → GAME n WON only"; "one that closes the match →
  the outcome slab only"). H5 rule 2 has the gate (`:1077`, "Only when the same event has no `carromGame`"); rule 3
  `:1080-1084` does not. Test `:1113` ("an adjustment closing a game → GAME n WON only"). I missed this in round 1.
- Evidence:
  - A foul's `delta` can credit the opponent (`delta > 0`, the rows at `:1111-1112`), and `applyAdjust → settle` closes
    a game (E1 `:507-509`).
  - On that event, rule 3 airs FOUL and rule 4 airs GAME n WON.
  - On a match-closing adjust, rule 3 airs FOUL and the outcome producer airs MATCH WON. The end-moment count
    (`:736-737`) counts only outcome producers and end rules, so it cannot see FOUL.
  - The `:1113` row passes only if its ledger uses reason `other`.
- Fix:
  - Gate rule 3 on `!derived.carromGame` (spec §12.5 to match).
  - Add rows: a `foul` that closes a game → GAME n WON only; a `foul` that closes the match → the outcome slab only.
  - Mutant: rule 3 without the gate.

**I5. The strip contract now crosses the groups plan's pending round 3.**

- Plan: Global Constraints `:112-113`; P4/P5 `:207-208`; H2 `:798-800`, `:828`, `:847-850`; H3 `:923`, `:945-946`;
  self-review `:1746`.
- Evidence:
  - Group 3 round 2 adopted G2's unkeyed `stripPersonIds(summary)`, plus a "collision guard" that adds a sport scope
    only if a key collides.
  - The groups review-2 (`3137e88a10`, I-5, `:215-237`) asks G2 for the OPPOSITE: adopt group 3 round 1's keyed
    table, `stripSummaryPersonIds(sportKey, summary)`, so that H2/H3 add rows. It also asks G2 to scope its registry
    sweep to the table's sports, and to list carrom and boardgame as "owed to group 3 H2/H3", asserted red and
    counted.
  - Round 3 of the groups plan is pending. Whichever shape it takes, one plan's text will be wrong. If G2 asserts
    carrom and boardgame red, H2/H3 must FLIP those pins, not just "remove an exclusion" (`:800`, `:923`).
  - The brief asks for "the shared per-sport strip table", and group 3 names none.
- Fix:
  - Settle one shape with the orchestrator before Batch A. I recommend the keyed per-sport table: it makes the
    collision guard moot, and it is what the groups review asked for.
  - Write H2/H3 as rows in G2's table, as merged: boardgame `players`, `winnerPerson`; carrom
    `games[].boards[].{breakerPerson, queenPerson}`, `penalties[].person`.
  - Flip G2's "owed to group 3" red pins to green, counted.
  - Re-pin the function name and signature at dispatch.

**I6. R51 is not consumed.**

- Plan: Spec line `:32` ("R1–R50"); Global Constraints `:134-136` ("cut to `BADGE_MAX_CHARS = 4`"); P15 `:218`;
  C7 `:259`; H6 codes row `:1308-1310` ("a consent-masked singles name (the first name's code, `ARU`)"); H8 `:1380`.
  Spec §12.1 `:518` and §12.6 `:551` also omit R51.
- Evidence: R51 (spec `:76`, committed `d1574ea979`, BEFORE round 2) amends R37. The box shows the name itself
  unless it is longer than X characters. With the recommended X = 8, "ARUN K." (7 characters) and "DOSTAL" (6) show
  whole. So:
  - the `ARU` example is wrong for the recommended X;
  - a box name column sized for a 4-character code cannot hold an X-character name;
  - P15's verdict ("the mock's surname is overruled") partly flips back.
  The H6–H8 rows that read the expected text from `disambiguatedShorts` survive, provided the shared function
  implements R51.
- Fix:
  - List R51 as inherited, X unknown, read from one named constant beside the shared function. Never type 8.
  - Size the box name column for X.
  - Add a boundary pair per design: names of exactly X and X + 1 characters (from the constant). Keep "box never
    grows" against the X + 1 name.
  - Replace the `ARU` example with "expected from the shared function".
  - Correct spec §12.1 and §12.6.

---

## Minor

- **m1. A fallback read and a stale read between steps** (H5u `:1178-1193`). Round 10 requires every R40 row to hold
  across both (cricket plan `:509`). H5u neither runs them nor states that T3's sport-free rows (`:1660-1664`) cover
  them. Add the one-line reason (TEST-STRATEGY, "one sample is not a sweep"), or one carrom row: a fallback read
  between the take back and the re-record.
- **m2. An out-of-order void can re-derive a LATER surviving carrom event** (`:1159-1162`). Example: void an earlier
  foul. A later board now closes the game, so `derived.carromGame` and a `game_end` appear on an old seq. The reverse
  also happens: the card is absent while its seq is still in `seqs`, so it stays seen. Round 10 handles both, but
  "never re-derives under the same id" is too broad. Add one row each way: GAME n WON airs once and `n:board` is not
  re-aired; the card is pulled if on air and never re-aired, and an unaired assignment is deleted.
- **m3. The boardgame P17 skip guard** (`:1057-1059`). It asserts "refused on a decided ledger". A drawn result sent to
  a tie-break leaves the ledger undecided, and one `boardgame.tiebreak` is then accepted (engine `boardgame.ts:500-520`;
  pairing is refused outside `pre`/`live`, `:431`). The skip still holds, but the guard should read: at most
  `OVERLAY_RECENT_WINDOW − 1` module events can follow a `boardgame.result`, counted over decisive, drawn, and
  drawn-to-tie-break.
- **m4. P23 is narrower than the code** (`:226`, H9u `:1481-1482`, `:1487-1490`).
  - The planner lists an aired undone assignment in `undone` on EVERY complete read (`lib/sponsor-plan.ts:273`).
  - The transaction opens whenever `newAssignments` is non-empty (`assign.ts:306`). So ANY later read that adds a break
    (a two-read redo, or the next board) hands the aired row to `deleteUndoneUnaired`. Only `:186` stops that.
  - "The row that reaches `:186` alone" is therefore false, and the two-read redo row dies too. The cricket plan
    records this (round 10, `:269-276`).
  - Pins: `deletable` is `:270-273`; the in-transaction filter is `:318`.
- **m5. P21 cites an engine COMMENT** (`boardgame.ts:632-635`; the plan says `:631-634`). The refusal is the app's
  `server/engine-db/append-event.ts:213-219` (`"boardgame.result": { field: "method", values: ["forfeit",
  "double_forfeit"] }`). Re-cite.
- **m6. P20 and H1's share-abandon row** (`:223`, `:748-749`). Generic decides the draw at `generic.ts:682-691`;
  `:630` is `abandonOptions`. Generic's `share` also requires `allowDraws: true` (`generic.ts:58-59`), and the row
  names only carrom's `tieBoard: "draw"`.
- **m7. The matrix lacks spec §12.9's breaker Correct.** Each Correct re-appends the board at a new seq. Per the
  cricket ruling ("a moment that finished before its undo airs again for its redo", cricket `:503-506`), a breaker-only
  Correct after the slab finished re-airs an IDENTICAL BOARD slab, and a breaker-then-queen pair can air it three
  times. Add both rows with the counts. Put the duplicate look to the owner as a recommendation.
- **m8. Naming: `OverlayLiveData.chess.clock`** (`:818-821`; spec §12.3 `:526`) sits beside spec §12.2's "No frame
  field carries a clock (R41)" (`:521-524`). It is a time control. Rename it `chess.control`, or `timeControl` (R47:
  "a label, not a clock").
- **m9. Spec §12.9 `:560-561`** lists an "offender" Correct for carrom. The adjust dock asks for `person`
  (`skins/carrom.tsx:602`); the offending side is not answerable in the dock.
- **m10. R41 scan scope** (H8 `:1391-1398`, H13 (c) `:1612-1613`). Both scan "the box". A countdown drawn in a slab, the
  tag or a lockup escapes. Scan the design's whole render and the on-air root, excluding only the match timer string.
- **m11. File ownership** (H12 `:1539-1540`). `gallery-matrix.ts` and `gallery-snapshots.ts` are G7's. The work is
  sequential, so only the note is missing.

---

## Earlier items — status

| Item | Status | Where |
|---|---|---|
| C1 | **Fixed.** H1 keys on `decidedSeq` with G3's sport-event test (`:716-722`). It has rows for a later `core.*`, mount-void-redecide, share abandon, `core.forfeit`, double walkover and a win (`:740-750`), plus four mutants (`:763-767`). By the engine: a share abandon is a `core.abandon` (carrom `:512`, generic `:688-691`); a forfeit is an award; a double walkover is its own kind (`generic.ts:672`, `boardgame.ts:372,405`); a generic draw comes only from `generic.result` with no winner (`:207-209`). None airs DRAW. Real-path half: I3 | H1 |
| I1, I3, I11 | Fixed in substance (T3's harness, its P17 sweep 8 → 10, out/in-window asserted on the route, `:1194-1197`). Names stale: I2 | H5, H5u |
| I2 | Fixed (no watermark). The rationale text is stale (I2), and the toss is not a ledger id (I1) | `:82-84` |
| I4 | Fixed. The offer is asserted first (`isPartialDockAnswer`, `canAmendRow`), with `amendPlan` and the skin's chip `mutate`. Pins hold at `ab5f3a9412` (`activity.tsx:228`, `pad-host.tsx:1587,1653`, `buildDock` boardgame `:767`, carrom `:602`, generic `:678`, flag `:663`). Breaker gap: m7 | `:289-304`, `:1171-1176` |
| I5 | One function, but its shape crosses the groups plan (I5 above) | H2, H3 |
| I6 | Fixed. Real heartbeat (`heartbeat.ts:72` → `:222` → `recordAirings`, `airings.ts:167`), `:186` mutated. P23's scope: m4 | H9u |
| I7 | Fixed. `busy`, with the premise read from `eligibleBreaks` (`sponsor-plan.ts:173-190`) | `:153-156`, H9u, H13 |
| I8, I9, I10, m17 | Moot under R41 (H10 dropped). I10's intent is carried by H8's scan with a football pair (m10 widens it) | H8 |
| I12, m16 | Fixed. Two commits, the manifest count re-derived (six on `origin/main` today), the gate and the W6 recommendation | E3 |
| I13 | Fixed. Step 4 is in P12; equality only on two-entrant ledgers, the rest counted; a step-4-copy mutant | `:971-977`, `:997` |
| m1–m5 | Fixed | E1 |
| m6 | Fixed. P19 is true: 0 `decidedBy` hits in all four `public.json`; the page loads `public` (`page.tsx:125`) | H11 |
| m7 | Fixed (C13) | H5 rule 4 |
| m8 | Fixed. `controlKey` is computed on the server (`findTimeControl`, `time-controls.ts:82`, imports `:36-37`); the one-level scan and its mutant | H2 |
| m9, m10, m12, m14, m15, m18, m19 | Fixed. m10 is out of date again since R51 (I6) | — |
| m11 | Fixed. §12 moved to the spec | — |
| m13 | Fixed (`derived.resultHeadline`, with an event-accuracy pair) | H2 |

## The five checks asked for

1. **Earlier items.** C1 is fixed in substance: no share abandon, forfeit or double walkover airs DRAW (table above). The
   rest are fixed, apart from I2's stale text and the I3 sequencing.
2. **H5u under the round-10 rule.**
   - The claim is true for every slab, both outcome slabs, carrom's `board_end`/`game_end` break cards and their
     sponsor ids: all are ledger-keyed and raised by the event's own seq, or by `decidedSeq`. The Result scene is frame
     state, not a queued id.
   - The claim is false for the carrom toss card: `0:toss`, position-keyed, read off `cricketToss` only. That card also
     has no producer (I1).
   - The out-of-order-void row (`:1159-1162`) holds by round 10's span rule, not by the I3 reasoning it cites.
3. **R41, R42, R50.**
   - R41: there is no clock in H0, H8, H11, H13 (c) or H14, and the guard is paired with football's in-play clock. That
     clock draws MM:SS (groups plan `minuteOf` from `matchClock`, `:556`), so `/\d+:\d{2}/` can see it. The chess
     mock's own header carries the R25 timer, which matches the plan. Batch B's `external_play|externalPlay` sweep is
     at 0 hits on Stage A. The scope gap is m10.
   - R42: `origin/main` `7dbf63488e` still pins `^10.0.4` in six manifests. W6's app branch
     (`feat/w6-double-elim-app-a`, 37 commits ahead) is also `^10.0.4`. W6 App PR B owns the move to 11
     (`2026-11-23-w6-double-elim-app-b.md:15`), and no app PR is open for it. E3's gate and its recommendation to W6
     stand.
   - R50: inherited from cricket T1 Step 8a (cricket `:790-807`). H2's one-level scan extends that file, and today no
     `lib/overlay-*.ts` and no `lib/public-site.ts` imports `@/server`, so it adds no red.
4. **P19–P23.**
   - P19 is true.
   - P20 is true in substance (m6: the generic citation and `allowDraws`).
   - P21 is true in substance, but cites a comment (m5).
   - P22 is true: round-1 Q8 asked about a rules row, and R48 answered "always on". C10 stands.
   - P23: the `:272` half is true, and the "`:186` alone" claim is narrower than the code (m4).
5. **Overlap with the groups plan.** G2's strip is reused, not duplicated, but its shape now crosses groups round 3,
   and no shared per-sport table is named (I5). Every other edit to a groups- or cricket-owned file is named:
   `designs/types.ts`; the four design modules; `overlay-incoming.ts`, `overlay-moments.ts` and
   `overlay-match-won.ts` (a move); `clock-sport.ts` and `strip-person-ids.test.ts`; `break-mapping.test.ts` and G3's
   key sweep; `score-box.tsx` (a move); the G8 smoke assertion; T1's `import-boundary.test.ts`; T3's
   `overlay-stage-undo-moments.test.tsx` and its harness move. The one exception is m11.

## Gap Hunt (beyond the plan)

- **Unwired seam:** the carrom toss card (I1). Tennis has the same gap in the groups plan.
- **Sequencing on the legacy bug:** I3. Every R40 row that depends on a design's `outcomeMoments` or `draws` is vacuous
  or red before that sport's switch.
- **Double slab on one event:** I4.
- **Cross-plan drift:** the strip shape (I5); stale guard names (I2); R51 (I6).
- **Money / quantity:** no new leak found. Airing rows equal on-air showings on both hosts. Phone assignments are
  deleted when undone and unaired, and F18 agrees (spec `:443`). m4 only changes which rows kill `:186`.
- **Cache:** the chain v5 → v6 (T5) → v7 (G2) → v8 (H2, with H3 joining) is consistent. Round 10's `recent`-absent
  answer is computed outside the cached value.
- **Fail-open:** none new. `chessFactsOf` and `carromDerivedAt` are defensive, and a fallback read is unknown (m1).

## The four questions

1. **Second call.**
   - Covered: H1 re-sent → the same id; a later `core.*` → the same id; E1's re-poll; H2's per-event headline.
   - Not covered: a second Correct on one board (breaker, then queen), which re-airs the slab per the ruling (m7); a
     two-read redo reaching `:186` (m4).
2. **Empty input.**
   - Each producer states its empty case first, and `outcomeMoments: []` is a row.
   - A known-empty window (`seqs` = []) makes every absent ledger id "proven". That is safe for group 3, because a
     chess window holds every event.
   - The fallback read (`recent` absent) is not exercised for group 3 (m1).
3. **After a withdrawal or a void.**
   - Covered: share abandon, `core.forfeit` mid-match (no slab, no carrom break), an out-of-order void of a board.
   - Missing: a void that re-derives a later event (m2); the toss void (I1, no producer).
4. **Another sport.**
   - The toss position is cricket-only, which also reaches tennis (I1).
   - The strip shape is shared with the groups plan (I5).
   - T3's P17 sweep grows from 8 to 10 by the rule sets.
   - The one-end-moment sweep covers every design, but sits at the wrong task (I3).
