# Per-sport overlay — group 3 (chess, carrom, generic) designs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give chess (engine key `boardgame`), carrom and generic their corner score box with a header strip (R30,
design A of mock `g3o29e05`) as `SportDesign` modules on the cricket plan's seam. Bring onto the overlay wire the
engine facts the mock needs (R18), with person ids stripped. Give carrom its two engine-declared natural breaks through
an engine release. Draw the match screens for all three after an owner sign-off. Chess shows no clock, online or over
the board (R41). Prove that every one of these effects is reversed by an undo, a Correct or a void (R40).

**Architecture:**
- **Engine (Batch E).** Carrom declares `board_end` (minor) and `game_end` (major) through the engine's own
  `declareNaturalBreaks`. The app consumes them with no new code: `replayDerived` asks `module.naturalBreaks` generically,
  so the sponsor planner and G2's `derived.breaksOpened` pick them up.
- **Wire (H2–H4).** Per-sport facts reach the wire three ways:
  - recorded facts through `RECENT_PROJECT` projectors;
  - per-event state facts (a chess result's score text, a carrom board and game) through one sport-keyed hook in
    `replayDerived`, cache-safe and id-free;
  - cfg facts (chess time control, carrom targets) read off the cached `folded.state.cfg` at project time.
- **Seam (H1).** One new seam field decides which outcome slabs (MATCH WON / DRAW) the core stages for a design. Chess
  ends on its own result rule instead.
- **Designs (H6–H8).** One factory, `otherDesign(sport)`, shares one box shell. Designs draw only `OverlayFrame` and the
  pure, server-free `lib/` helpers R50 allows; nothing in a design fetches, times, logs or links.

**Tech Stack:**
- Next (this repo's version — read `node_modules/next/dist/docs/` before code), React, TypeScript 7.
- vitest (`environment: "node"`), Playwright.
- `@seazn/engine`, pinned `^10.0.4` in the app. The engine repo `seazn-club/seazn.club.engine` is at `11.1.0`
  (`c1459e1`).

**Spec:** `docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md` (R1–R65, §6, §10; §11 is the groups plan's;
§12 is group 3's, moved there from this plan in `170fb775d0`).

**Base plans** (both consumed AS MERGED; every task re-pins each name below by symbol before use):
- `docs/superpowers/plans/2026-11-29-per-sport-overlay.md` — the "cricket plan", round 13 (`c3318522cd`; guard v3 as
  round 12 `3cf6822b8e` wrote it, plus R53, which drops `frame.sceneBackdrop`): T1 seam
  (Step 8a: the R50 designs import boundary), T2 core/live (the stale-read drop), T3 sequencer and the R40 retract
  guard v3 (Calls, R40 rules 1–8; interfaces in T3), T4 tiers (R40 proof of play), T5 data incl. `scheduledAtMs`, T5b
  serve, T6a names, T7 preview card, T8 gallery, T9 proof. Guard v3, in the terms this plan uses:
  - a LEDGER id (an id whose `seq` is the ledger seq that raised it) is never forgotten; a POSITION id
    (`retractBy: PositionProducer`, a synthetic seq a redo re-derives unchanged) is forgotten only on a read whose
    position for it is a number BELOW the id's seq — `isProvenUndone(id, by, read)`, the position test only; `null` is
    no evidence;
  - `MomentRead = { lastSeq, known, positions }`: `known` holds one bit per `OverlaySource` (`"fold" | "window" |
    "cricket" | "plan"`) from the loader's one wire field `OverlayLiveData.fellBack`, `"fold"` making all four unknown;
  - a QUEUED or ON-AIR item absent from the stage's list is dropped or pulled only when its source
    (`momentSource(m) = m.source ?? "window"`) is known on that read;
  - `nextFaces` keeps each source's last good data sticky (a kept sponsor draws from `faces.plan`), and no sponsor is
    staged from a read whose plan is unknown;
  - position producers register in ONE table, `POSITION_OF` (`lib/overlay-incoming.ts`), one arm per
    `PositionProducer` member with `sourceOf(d, sportKey)` and `of(d, sportKey)`; `stageRead(d, sportKey)` nulls a
    position whose source fell back; `readKey`, `nextBaselines` and T2's stale drop as written there.
  - T3's mutant names this plan reuses: **forget-ledger**, `isProvenUndone` → `true` / → `false`, **the null check
    removed**, **the pull gate removed**, `momentSource` → always `"window"`.
- `docs/superpowers/plans/2026-11-30-per-sport-overlay-groups-1-2.md` — the "groups plan", round 5 (`4ae273bdd1`),
  whose hand-off list (its Sequencing 10, `:442`) is written for this plan:
  - G1: `break-card` item, `breakCards`, `clock`; `SportDesign.outcomeMoments` with `OutcomeMoment = "matchWon"`
    (its C14: `[]` on the legacy bug and cricket, `["matchWon"]` on `clockGoalDesign` and `setDesign`), which H1
    widens with `"matchDrawn"`; the generic toss — `tossMoment` over `OverlayToss`, `tossPositionOf`, `tossSourceOf`
    (carrom `"fold"`), `playStartedOf` — with carrom's arm already carried (its C13: carrom's toss card airs on the
    legacy bug from G1 on), and T3's `POSITION_OF.toss` arm replaced by the generic one.
  - G2: wire, `derived.breaksOpened`, `decidedSeq`, `foldOverlay`, the shared ledger builders
    `server/overlay/__tests__/_ledgers.ts`; the R38 table `SUMMARY_PERSON_PATHS` / `stripSummaryPersonIds(sportKey,
    summary)` in `server/overlay/summary-persons.ts`, whose `carrom` and `boardgame` rows are `{ owedTo: "group-3 H3" }`
    / `{ owedTo: "group-3 H2" }` with a red pin each; cache key `-v7`.
  - G2b: `BOX_NAME_MAX_CHARS = 8` and the R49/R51 label function (`lib/public-site.ts`), which every box imports.
  - G3: `breakCardMoment({recent, baselineSeq, breakCards, msg})`, `matchWonMoment({live, baselineSeq, msg})` keyed on
    `decidedSeq`.
  - G3u: the R40 driver `components/overlay/__tests__/undo-path.ts`, over T2's `_live-harness.ts` — the real path, no
    hand-built row or window.
  - G4a: `designs/shared/names.ts`. G5a: set box. G7: gallery matrix and snapshots. G8: seam proof.
  - Its classification of every card, which this plan follows: slabs, break cards, MATCH WON and break sponsors are
    LEDGER-keyed; the toss is POSITION-keyed through G1's arm.

This plan extends both and never re-opens a ruling either placed.

**Mocks:**
- Design: `~/seazn-artifacts/2026-11-29_overlay-group3-other_g3o29e05/index.html` — option A; frames C1–C10 chess,
  K1–K14 carrom (K13/K14 "PROPOSAL", ruled by R30), G1–G9 generic.
- Match-screen format: `~/seazn-artifacts/2026-11-29_cricket-match-screens_cms29c01/v2.html`.

**Prerequisites (hard), all on `main` before any H-task dispatches:**
- Stage A merged (`cb03490fcc`, `origin/main` on 2026-11-30 — met).
- The cricket plan's PR merged (T1–T9) — it carries the R40 retract guard v3 group 3 consumes.
- The groups plan's PR merged (G0–G9) — it carries the generic toss producer and arm (G1), the keyed strip (G2) and
  R51's label function (G2b).
- **R55's PR merged — MET: #1333 (`fix/atomic-correct`), merge `30c1dd8713` on `origin/main`.** A Correct is ONE request
  that voids and re-records in one transaction (`runAmend(plan, io: CorrectSubmitter)` → one `submitCorrection`,
  `pad-host.tsx:1740`), validated as the stream without the voided event plus the replacement, so a Correct of a
  deciding event succeeds — chess's result and carrom's last board included. The link is
  `score_events.replaces_event_id` (migration `V565__score_events_replaces_event_id.sql`), set on the replacement row
  only and served on `GET /fixtures/{id}/events` (`ScoreEvent.replaces_event_id`,
  `server/api-v1/schemas/scoring.ts:272`). Still owed: the cricket plan's T3 carrying R56's replacement→moment mapping
  over that column (`correctionRootOf`, as merged). The two together gate every Correct row in H1, H5u, H8u, H9u and H13
  (d) (Sequencing 1).

**Migrations:** this plan adds none. `main` ends at `V565__score_events_replaces_event_id.sql` (#1333), so the cricket
PR's numbers shift up by one. A task that finds a migration owed takes the next free number on `main` at the time,
after the cricket PR's, and says so in its handback.

Batch E runs in the engine repo and may start now (see Sequencing). Branch: `feat/per-sport-overlay-g3` from `main`, in
a worktree.

**Pins:**
- **App:** app lines were taken at Stage A `2a82af37e2` and re-checked at `origin/main` `cb03490fcc` (Stage A merged):
  `git diff --stat 2a82af37e2 cb03490fcc -- apps/web/src apps/web/e2e apps/web/content` touches four test files
  (`outcome-readers`, `recording-join-fly`, `external-play-arbiter`, `stream-composed-inputs`), none pinned here, so
  every app pin holds on `main`. The phone door writes sponsor assignments (`567b69b752`, merged). The cricket and
  groups plans move several pinned files (`load.ts`, `project.ts`, `live-score-data.ts`, `overlay-moments.ts`,
  `recent.ts`, `overlay-incoming.ts`, `moment-queue.ts`, `overlay-stage.tsx` → `core/overlay-core.tsx`). Every task
  re-pins by SYMBOL before editing and records the new line (AGENTS.md class 5).
- **Engine:** engine lines are tag `v10.0.4`, read with `git -C ~/github/seazn.club.engine show v10.0.4:<path>`
  (premise P1). `git diff v10.0.4 c1459e1` over `src/sports/{carrom,boardgame,generic}` and
  `src/sport/natural-breaks*` is empty, so each pin also holds on engine `main`.

## Round 2 (2026-11-30) — where each finding and ruling landed

Review `docs/superpowers/plans/2026-11-30-per-sport-overlay-group-3.review.md` (`1abb3fcc77`: 1 critical, 13 important,
19 minor) and owner rulings R41–R50.
- **C1** → H1 mirrors G3's round-2 contract: `matchDrawnMoment({live, baselineSeq, msg})`, keyed on `decidedSeq`; a
  shared abandon never airs DRAW (P20).
- **I1, I3, I11, P17** → one fix, upstream: the cricket plan's T3 retract guard. H5 adds carrom and generic to T3's
  real-path P17 sweep; H5u runs on T3's real-path harness (the real `useMomentQueue`) and builds no rig of its own.
- **I2** → no watermark anywhere in this plan. (Round 4: the guard is now v3 — a ledger id is never forgotten, and only
  a position id is tested, against its producer's live position; see Round 4.) Cricket's synthetic seqs (over card
  `(innings + 1) × 1000 + over`, `lib/overlay-end-of-over.ts:53-55`; toss `0:toss`) keep their own producers. Every
  group 3 id is a ledger seq except the carrom toss (G1's toss position, round 3) and, from round 4, BOARD n (R52).
- **I4** → Correct rows only where the pad offers one (`canAmendRow`, `isPartialDockAnswer`); a changed value is a take
  back + a re-record (Undo matrix).
- **I5** → one strip, G2's (round 3 makes it a keyed table, `stripSummaryPersonIds`; group 3 adds the chess and carrom
  rows, H2/H3).
- **I6** → H9u mutates `assign.ts:186` and reaches it with a one-read undo + redo row (P23). **I7** → every
  minor-break sponsor setup runs at `busy`, its premise read from `eligibleBreaks`.
- **I8, I9, I10, m17** → moot: R41 drops H10. **I12, m16** → E3 rewritten for R42. **I13** → P12 gains the engine's
  step 4; H3 compares the offender only where the ledger names both entrants.
- **Minors:** m1–m5 → E1; m6 → P19, H11; m7 → C13; m8 → `chess.controlKey` and the import scan (H2); m9 → H13's agent
  note; m10 → the Spec line; m11 → §12 compacted to the spec §11's form — prose plus the one breaks table, no
  restated plan tables; not pointers, because the moved copy must stand in the spec without this plan; m12 → the
  matrix's "finished" pair; m13 → `derived.resultHeadline` (H2) replaces `ctx.headline`; m14 → H5; m15 → Pins,
  H13 (b); m18 → H1 Step 1; m19 → P21.
- **Rulings:** R41 → H10, its mock frame and its e2e dropped, a no-clock guard with a positive pair (H8); R42 → E3;
  R43 → C9; R44 → C7, H5; R45 → C5; R46 → C3, H5; R47 → C8, H8; R48 → P22; R49 → C7, H6; R50 → Global Constraints,
  H2.

## Round 3 (2026-11-30) — review-2 fixes

Review `docs/superpowers/plans/2026-11-30-per-sport-overlay-group-3.review-2.md` (`bddff00969`: 0 critical,
6 important, 11 minor), with the orchestrator's calls on I1, I2, I3, I5 and I6.
- **I1 (carrom toss)** → G1 (groups round 3) owns a sport-generic toss producer and the guard's toss position. Group 3
  consumes both and builds neither. H6 draws the card; H8u runs the toss rows (hidden by a match card or Reconnecting →
  not re-aired; taken back → retracted; re-tossed → once) and the guard's position mutants over them (round 4).
  Sequencing names G1 as a dependency. The "every id is a ledger seq" claim now excepts the toss (and, from round 4,
  BOARD n).
- **I2** → the guard's names throughout (`stageRead`, `MomentRead`, `isProvenUndone`, `retractBy`); H1's unit row
  dispatches `sync` with `stageRead` over the post-void read. Round 4 replaces round 10's semantics and mutants with
  v3's (Round 4).
- **I3** → H5u keeps the design-free rows (the state property, both doors' wire, the slab and Correct rows, P17). A new
  **H8u**, after the three switches, owns the rows that need a group 3 design: outcome / DRAW, chess P18, the toss and
  the real-path share-abandon mutant. "Exactly 1 end moment" moves to each switch step (H6/H7/H8 Step 4); H5 records
  the interim counts by name.
- **I4** → H5 rule 3 gated on "no game closed by this event" (`!derived.carromGame`), with rows and a mutant.
- **I5** → G2's keyed table `stripSummaryPersonIds(sportKey, summary)`; H2/H3 add the boardgame and carrom ROWS only, and
  flip any G2 pin that holds those two as "owed to group 3". No collision guard (moot under a keyed table).
- **I6 (R51)** → the box shows the name whole when it is at most `BOX_NAME_MAX_CHARS` (8, G5a's constant, never typed)
  characters, else the 3-letter code; a masked name's code from its first name; a pair `O/P`. "Cut to 4" is dropped.
  H6–H8 carry the X / X + 1 boundary pair from the constant.
- **Minors:** m1 → H5u (a fallback read between the take back and the re-record); m2 → H5u (out-of-order void rows, the
  claim narrowed); m3 → H5 (the boardgame skip guard counts what may follow a result); m4 → P23, H9u (a two-read redo
  also reaches `:186`); m5 → P21 re-cited to the app's refusal; m6 → P20, H1 (generic's `allowDraws`); m7 → the matrix,
  H5u, and an owner question (Owner answers; ruled R52, round 4); m8 → `chess.control`; m9 → the matrix (the adjust dock
  asks `person`, never the side); m10 → H8 and H13 (c) scan the whole render; m11 → H12's file-ownership note.
- **Spec edits owed (the orchestrator's file, not this plan's):** §12.1 add R51; §12.3 `chess {variant, clock,
  controlKey}` → `chess {variant, control, controlKey}`; §12.5 FOUL / COINS DUE only when the event closes no game;
  §12.6 the box name per R51; §12.7 the carrom toss card staged by G1's generic producer; §12.9 drop "offender" from the
  carrom Correct list (the adjust dock asks `person`).

## Round 4 (2026-11-30) — guard v3 and R52

The cricket plan's round 12 (`3cf6822b8e`), the groups plan's round 4 (`7a0dc83011`) and the owner's R52 ("Q9 Ok",
spec `5c9e694735`) and R53 (spec `6401d7e448`).
- **Guard v3 throughout.** Every R40 row here now speaks v3: a LEDGER id is never forgotten (rule 1); a POSITION id is
  forgotten only on a read whose live position for it falls below its seq (`isProvenUndone`, the position test only;
  `null` is no evidence); a queued or on-air item is pulled only when its source is `known` on that read; `nextFaces`
  keeps the last good data sticky, and no sponsor is staged from a plan-fallback read. Round 10's ledger span (`seqs`,
  `full`) and its mutants are gone from this plan. A row that read "not proven undone, kept seen" now reads "a ledger
  id, never forgotten".
- **Each card classified** (the Undo matrix's new Keyed table), following the groups plan: slabs (FOUL / COINS DUE,
  GAME n WON, SCORE, chess's method and DRAW slabs), break cards, MATCH WON / DRAW and break sponsors are LEDGER-keyed;
  the carrom toss is POSITION-keyed through G1's `toss` arm; BOARD n is POSITION-keyed (R52).
- **R52 → C14, P26, H3, H5, H5u, the matrix.** BOARD n's id was `${ordinal}:board`, the board's 1-based number in the
  MATCH (P26; round 5 re-keys it by game and board, review-3 I4), registered as `PositionProducer` member
  `"carromBoard"` with a `POSITION_OF` arm whose position is the engine's count of banked boards. The old "accept 2–3
  re-airs" rows (m7) are replaced by R52's: a Correct after the slab finished updates silently and never re-airs, a new
  board airs once, and the mutant "key back to the ledger seq" reds the re-air row.
- **Mutants re-aimed** to T3's names: forget-ledger, `isProvenUndone` → `true` / → `false`, the null check removed, the
  pull gate removed, plus `nextFaces`'s and `stageIncoming`'s plan gates (H9u) and R52's five (H5). "`retractBy`
  ignored" and "the ledger test without its span" are dropped: v3 has no ledger test, and a position id with no
  `retractBy` is never forgotten, which is `isProvenUndone` → `false` for that id.
- **Found while re-pinning:**
  - P25: the pad's Correct acks the re-append BEFORE the void, one request each, so a read can land with both active,
    where the re-append is a genuinely new board. H5u pins that read (BN6) and drives the pad's own `runAmend`; Owner
    answers carries Q10. Routed to the groups plan as a recommendation: G3u's `amend` writes the void first, an order
    the pad never sends.
  - P27: G2's `PersonPath` had one list level, and carrom's board persons are two deep. Resolved: G2 owns the
    recursive member (groups round 6, review-3 M1); H3 uses it.
- **G3u re-pinned** (groups round 4): `undo-path.ts` drives T2's `_live-harness.ts`. Its round-2 pure composition
  (`foldOverlay` → `projectOverlayLiveData` → `buildFrame`) is gone, so the state property's "served" is the real
  route's answer on that driver, against its `twin` fixture.
- **R53 (owner, spec `6401d7e448`): the phone is the primary host** → Global Constraints, H5u, H8u, H9u, H13: every
  e2e and real-path proof names `host=phone` first, the compositor stays the second host, and no compositor-only work is
  added. Carrom's break sponsor rows assert assignments on phone and airings only on the compositor (dormant). H13's
  stg check drops the compositor (no stream starts it).
- **Gates and pins:** Stage A merged (`cb03490fcc`); app pins re-checked there (Pins). Migrations: none, and after V567
  if one is found owed. Cache key: `-v8` after the groups plan's `-v7` (Sequencing 6).
- **Spec edits owed (the orchestrator's file, not this plan's):** §12.9 — BOARD n is position-keyed by board number
  (R52): a Correct after its slab finished updates silently and never re-airs, and a new board airs once; §12.10 — add
  "Q9 → R52".

## Round 5 (2026-11-30) — review-3 fixes

Review-3 (`6b530618bf`), pinned against `origin/main` `cb03490fcc`, the cricket plan's round 13 (`c3318522cd`) and the
groups plan's round 5 (`4ae273bdd1`). I1, I2 and I5 are HELD for the owner's R54 ruling (an atomic Correct carrying the
old event's id); each affected row reads `R54-PENDING` in one line, and the follow-up round settles them.
- **I3 → H1, H5, H5u, H6, H7, H8, Sequencing.** Groups C14 gives the legacy bug `outcomeMoments: []`, and G1/G3 already
  add `SportDesign.outcomeMoments`, `StageIncomingInput.outcomeMoments` and the `"matchWon"` gate. H1 now only widens
  `OutcomeMoment` with `"matchDrawn"` and adds its arm. Interim end-moment counts: chess win 1, draw 1, draw then
  tie-break 1; carrom and generic win 0, draw 0. H6 and H7 move those to 1; H8's chess step is a pinned no-op.
- **I4 → C14, P26, H3, H5, H5u, the matrix.** BOARD n is re-keyed by `(game, board)`: `carromBoardKey = game × 1000 +
  board` (cricket's over-card form), the position the last game's key. A void in an earlier game that leaves its
  closer in place no longer moves a later game's ids (BN5b's first case, the row round 4's ordinal failed). The
  remaining boundary is stated and pinned, not closed: a closer's key is never seen, so a re-derivation that hands it a
  BOARD slab airs once, late — (c1) a foul void, the cricket plan's row 39 class; BN5b's second case, skip-rare.
  New rows: BN5b, BN8 (undo and redo across the game boundary), (c) split by voided type; a stride guard with its row.
- **I6 → H11.** `frame.sceneBackdrop` is gone (cricket round 13, R53). H11's panel row and its mutant are replaced by
  the scene-card-alone rows on every host (no full-frame element in the design's scene render; mutant: a card at `inset:
  0`).
- **Minors.** m1 pins (spec R1–R54, cricket r13, groups r5, cites by section, "as merged"); m2 C14 names the ROW's
  summary and the one transaction; m3 H3 removes `owedTo` with a mutant; m4 the per-game-`board` mutant in H5u; m5
  the `each` base object; m6 `staleRead()` in G3u's driver under the own-commit rule; m7 H13 (e) phone door first; m8
  H13's agent settled; m9 routed below.
- **Routed to the groups plan (recommendations, its writer's call — class 17):**
  - m9: its `:419` says MATCH WON airs "never on cricket or group 3 after" a switch; group 3's C2 gives carrom and
    generic `["matchWon","matchDrawn"]`. Suggested: "never on cricket or chess; carrom and generic list it (group 3's
    C2)".
  - I6: its G6 Step 1 (`:1938-1939`) still reads `frame.sceneBackdrop === "solid"`, which cricket round 13 dropped.
  - I2 (held, for R54's probe): any match-deciding event a dock leaves partial refuses a re-append-first Correct
    (`boardgame.ts:349`, `carrom.ts:400` at `v10.0.4`). Resolved by R55 in round 6.

## Round 6 (2026-11-30) — R55 atomic Correct gate, R56 same moment

The owner's R55 and R56 (spec `5f2dc20433`) settle every `R54-PENDING` row of round 5 (review-3 I1, I2, I5).
- **R55 → Prerequisites, Sequencing 1, P25, Q10, the matrix, H5u, H8u.** The atomic Correct ships as its own PR
  (`fix/atomic-correct`; merged as #1333 `30c1dd8713`, round 10). It gates every Correct row here: the pad's Correct
  path is driven as merged after it, never the two-request `runAmend` pinned at `cb03490fcc`, and each row asserts the
  landing (one request, the original voided, the replacement linked). P25 is resolved; Q10 is closed (no flash accepted;
  round 4's recommendation withdrawn). BN6 becomes "never both boards" with a split-request mutant, and its read rides
  every Correct row. A Correct of a deciding event must SUCCEED: H5u's chess row and H8u's carrom deciding-board row
  assert it.
- **R56 → the Keyed table, H1, H5u, H8u, H9u.** A corrected BOARD n, GAME n WON, MATCH WON / DRAW, FOUL, SCORE or chess
  slab never re-airs (on air it updates in place), and a corrected board neither re-opens its break nor assigns a second
  sponsor. Group 3 consumes the cricket plan's T3 replacement→moment mapping over the PR's link field (named
  `score_events.replaces_event_id` since #1333, round 10). BOARD n is position-keyed, so it needs no mapping: a Correct
  does not move its key. BN10 proves the two mechanisms agree, and the mapping applied to position ids is a mutant that
  BN2 and BN10 kill. New rows: BN9 (a game-closing board's Correct), BN10, H8u's deciding-event Correct, H9u's break
  Correct, H1's DRAW Correct.
- **Routed to the groups plan (recommendations, its writer's call — class 17):** G3u's `amend()` should drive the
  atomic Correct once R55 merges (its void-first order is gone with it); G3's `matchWonMoment` keys on the mapped
  `decidedSeq` under R56 (MATCH WON is on R56's list), the same mapping H1 applies to DRAW.

## Round 7 (2026-11-30) — R58

The owner's R58 (spec `7b130f36e9`): a correction that changes the event's KIND never re-airs (strict R56). It
overrules the cricket plan round 14's reading that the new kind airs once (its Q12). On air → the face swaps within the
same hold; finished → nothing airs; queued → once, as the new kind. MATCH WON → DRAW is a kind change.
- **→ the Keyed table, H1, H5u, H8u, H9u:** a chess win → draw (H5u), carrom's queen covered → not, including GAME n WON
  ↔ BOARD n when it changes whether the board closes its game (BN11), MATCH WON ↔ DRAW and generic's outcome changes
  (H1, H8u), and a break whose kind changes, still with one assignment (H9u). Each row is gated like R56's and counted
  unreachable where no pad Correct reaches it. The kind+rootSeq mutant (round 14's identity) kills each finished row.
- **H5 rule 2** gains one stamp: the event's root on BOARD n, so T3's R58 identity spans the two keyings.
- **Routed to the cricket plan (recommendations, via the orchestrator):** T3's R58 identity must reach a position-keyed
  moment (BOARD n) from a ledger-keyed original (GAME n WON); and the sponsor key `sponsorMomentId(seq, kind)` carries
  the kind, so a kind-changing break needs the planner to keep one assignment per root.

## Round 8 (2026-11-30) — R59 mocks signed off, R60

The owner's R59 and R60 (spec `c933be7724`).
- **R59 → H0, H8, H11, H13 (c).** H0 is DONE: `g3m30b2` (52 frames) is signed off. Riders: (e) chess shows NO match
  timer, so H8's header drops `matchElapsed`, and its R41 scan becomes "no time-shaped text on chess except the
  Starting soon countdown and start time", scoped to that scene with a scope pair and a put-the-timer-back mutant; (f)
  end cards centred; (g) no title banner after Result and no next fixture; (h) codes as drawn — H11 rows and mutants.
- **R60 → H9u, the matrix.** A correction that opens a break which did not exist before (a corrected carrom board now
  closes its game: `game_end` replaces `board_end`) airs it ONCE with ONE assignment. This replaces round 7's H9u
  reading (a break kind change as a face swap), and with it round 7's routing about `sponsorMomentId` carrying the
  kind: under R60 a new kind is a new break, so the kind-keyed sponsor id is right. R58 still governs the slabs
  (BN11: GAME n WON ↔ BOARD n).

## Round 9 (2026-11-30) — R62/R63

- **R62 (spec `5e4a35f64e`) → Global Constraints, H6, H7, H8, H9, H11.** Every group 3 word comes from `public.json` in
  all 4 locales, and no design holds a literal. Each of H6–H9 and H11 extends the ONE R62 language sweep with its
  design × scene × locale rows: it fails on an English value in an es / fr / nl render, reports its count, and has a
  literal-word mutant. H6 builds the sweep if none is on `main`.
- **R63 (spec `a73e9613f4`) → Global Constraints, H0's record, H11.** The Reconnecting lines are "Live score
  reconnecting…" (phone and browser) and "Live stream reconnecting…" (compositor), owned by the cricket plan's T2; group
  3 draws them through `frame.reconnectingFeed` and never redefines them.

## Round 10 (2026-11-30) — R65, and R55 met

- **R65 (spec `7228f2c952`) → H6, H7, H8.** The legacy bug is deleted, and generic is the fallback. H7 makes
  `designFor(unknown)` answer generic and rewrites T1's "unknown key → legacy bug" row to "→ generic"; its own fallback
  rows carry a null mutant. H8 Step 4b (the last switch) deletes `designs/legacy-bug/**`, its tests, gallery cells and
  legacy-only paths, gated on every registry sport resolving to its own design across all three plans. It adds the
  registry sweep (count; 0 = fail) and a grep-based absence test (withdrawn in round 11), each with a mutant. The
  smoke's legacy assertion is dropped at H6.
- **R55 met (#1333, `30c1dd8713`).** The link is `score_events.replaces_event_id` (`V565`), set on the replacement and
  served on `GET /fixtures/{id}/events`; every placeholder for the link now names it. The chess and carrom
  deciding-event Corrects succeed on `main`. The Correct rows' remaining gate is the cricket plan's T3 mapping. The
  migration note moves: `V565` is #1333's.
- **R60a (orchestrator's reading, `cdf50b7c2e`) → H9u.** Major → minor keeps the root's frozen kind (no new airing,
  one assignment); round 8's "the reverse airs `board_end` once" is withdrawn.

## Round 11 (2026-11-30) — no absence guard tests (owner)

Owner rule: "when you remove something, don't write guard test for removing code." Two rows are stripped, each with its
mutant: H8 Step 4b's grep-based `no-legacy-bug.test.ts` (and its "restore a legacy file" mutant), and H3's `owedTo`
"every row is `paths`" sweep with its put-back mutant. Kept, because they test present behaviour: the registry sweep
that every registry sport resolves to its own design (count; 0 = fail; its mutant moved onto it) and H7's
generic-fallback rows. Global Constraints gains the rule.

## Global Constraints

- **R30:** group 3 = chess (`boardgame`), carrom, generic; design A of `g3o29e05`; keep the header strip at phone size.
  Moments are built in the order chess result → carrom boards → generic scoring action (H5, one task); designs in the
  order carrom → generic → chess (R43).
- **R30 / engine:** carrom declares `board_end` (minor) and `game_end` (major). This is an engine change and release,
  never an app-side table. The breaks are always on, with no setting to turn them off (R48).
- **R41 (supersedes R30/R32's online-clock allowance):** chess never shows a clock on the overlay, online or over the
  board. The header carries the time control as a static label, "RAPID 15+10" (R47) — a label, not a clock. OTB chess
  stays the lowest priority in group 3 (R32).
- **R18:** data the engine has and the overlay lacks is brought onto the wire, never designed around.
- **R38 precedent:** raw person ids in `summary.detail` are STRIPPED from the overlay wire by G2's one keyed per-sport
  table, `stripSummaryPersonIds(sportKey, summary)` (`server/overlay/summary-persons.ts`), whose `boardgame` and
  `carrom` rows G2 leaves as `{ owedTo: "group-3 H2" | "group-3 H3" }`; group 3 replaces them with paths (P4, I5) —
  never a second stripper.
- **R40:** undo works for every sport event on the overlay. A take back (`core.void`), a void from the console, or a
  Correct reverses everything the overlay drew from the event. The pad offers a Correct only on a PARTIAL row
  (`canAmendRow`, `components/v2/scorepad/v3/activity.tsx:228-262`; `isPartialDockAnswer`, `pad-host.tsx:1587-1604`)
  and makes it as `core.void` + a re-append of the original verbatim with one dock chip applied (`amendPlan`,
  `pad-host.tsx:1653-1660`).
  - a queued moment is dropped, an on-air one is pulled, a finished one is never replayed (window re-entry included),
    and undo-then-redo shows once;
  - every derived number and state (cells, columns, header, coin, counts, Result) returns;
  - a break or break card the event opened closes, with no double-counted sponsor airing.

  The queue half rests on the cricket plan's T3 retract guard v3 (round 12), the one fix for every sport (P17): a LEDGER
  id is never forgotten; a POSITION id leaves `seen` only when `stageRead(d, sportKey)`'s position for it falls below
  its seq (`isProvenUndone`; `null` is no evidence); an absent item is dropped or pulled only when its source is known
  on that read; `nextFaces` keeps the last good faces, and a stale read never reaches the stage (T2). Group 3 adds rows
  that consume it, never a second guard. Its two position-keyed ids register through T3's `POSITION_OF`: the carrom toss
  through G1's `toss` arm (I1), and BOARD n through its own `carromBoard` member (R52, C14). Each row is proved through
  the REAL path — `scoreEvent` writes and `core.void` through `scoreEvent` → fold → wire (`loadOverlayLiveData`) → the
  core → `stageIncoming`/`stageRead` → `useMomentQueue` (T3's real path, on G3u's `undo-path.ts` driver), `host=phone`
  first (R53) — and in the browser for the e2e. Never a fixture on both ends. Each row has a positive and negative pair
  and a count. The matrix is below the Calls section. (R39 — period-sport minute — does not touch group 3.)
- **R53 (2026-11-30): the phone is the primary host.** Since Stage A every stream's overlay is drawn by the phone
  (`STAGE_A_START_MODE = "passthrough"`, `lib/stream-settings.ts:31`); the compositor stays compiled and tested but is
  never started. Every e2e and real-path proof here (H5u, H8u, H9u, H13) runs on `host=phone` FIRST; compositor rows
  stay as the second host; no new compositor-only work. Carrom's break sponsor rows assert `sponsor_assignments` on
  phone, and `sponsor_airings` only on the compositor, as a dormant path (phone airtime is raised with root as a Stage A
  follow-up, not built here).
- **R50:** `components/overlay/designs/**` imports only the frame contract, overlay styles/tokens, React and pure
  server-free `lib/` helpers (cricket T1 Step 8a: an ESLint block and a vitest import scan). Group 3's designs inherit
  it; a data need is a frame or wire field, never an import. `lib/overlay-board-facts.ts` is such a helper and must stay
  server-free — H2 extends the scan one level to prove it.
- **R37 / R49 / R51 / R44:** the box shows the side's name WHOLE when it has at most `BOX_NAME_MAX_CHARS` characters (8
  — G2b's one shared constant; every test reads it, none types 8), else the 3-letter code. A masked name ("ARUN K.") is
  measured as masked, and its code comes from the first name; a pair always shows `O/P`. The shared function is G2b's
  (R49, R51; groups round 4, its C17); group 3 inherits it, sizes its box name column for the constant, and adds no
  rule. Singles slabs name the side as initial + surname (R44); player cards use initial + surname (R22).
- **R11:** at most one break item on air; a break's card never shares the screen with that break's sponsor (carrom only,
  after the release).
- **R13/R16/R17:** match screens on every host, per screen as cricket's — Starting soon A, Toss B (carrom only),
  Result A, Stream ended A (decided / undecided / abandoned, no farewell copy), Reconnecting A — pending H0's owner
  sign-off. Result → Stream ended after `RESULT_TO_FINAL_MS = 60_000` off the compositor.
- **R20:** Starting soon, Reconnecting and Stream ended are see-through on phone/OBS/YoloBox and solid on the compositor.
- **R21–R25:**
  - At a major break the operator's manual pick beats the title sponsor.
  - The banner grows to its max box, then text to 75 %, then ellipsis.
  - Logo watermark `LOGO_WATERMARK_OPACITY = 0.65`, drawn by the core; no design draws a logo.
  - The match timer sits in the box header for carrom and generic, since neither has a game clock. Chess shows NO
    match timer (R59e: R25 does not apply to chess — an elapsed 41:01 reads as a chess clock, R41).
- **R28, as amended by R63 (spec `a73e9613f4`):** two parallel Reconnecting lines — phone and browser hosts "Live score
  reconnecting…", the compositor "Live stream reconnecting…" (replacing "Camera reconnecting, back shortly"). The keys,
  their 4 locales and the FAQ that quotes the old line are the cricket plan's T2; group 3 draws the line keyed by
  `frame.reconnectingFeed` and never redefines it.
- **Sponsor tiers (§6.5):** title = lockup + first claim on major breaks; gold banner, silver lower third, partner chip;
  holds minor 8 000 ms, major 15 000 ms. With no breaks (chess, generic, carrom before E3), gold/silver/partner reach
  viewers only on the scene carousel (mock summary row).
- **The frequency dial (I7):** a minor break airs a sponsor only as the org's dial allows — `busy` every minor, `normal`
  every `NORMAL_MINOR_EVERY = 3`rd, `light` none; a major under every dial (`eligibleBreaks`,
  `lib/sponsor-plan.ts:173-190`). Every setup that expects a sponsor after a carrom `board_end` runs at `busy` and
  asserts that premise from `eligibleBreaks` itself.
- **Long names:**
  - The box carries the name or the code per R51.
  - Slabs, cards, banners and the match tag carry names that FIT: 75 % floor, then ellipsis.
  - Only a break-card or Result-card title wraps to 2 lines.
  - Stress data: "ROYAL WINCHESTER UNIVERSITY ATHLETIC CLUB II", "ALEXANDRA KOWALCZYK-FITZGERALD",
    "PAPADOPOULOS-VASSILIADIS-OKONKWO", sponsor "BRIGHTWATER HOLLOWAY CHARTERED INSURANCE PLC" (44).
- **Visual constants:** mock px × 1.5 for the 1920 canvas. Lime `#9ae600`, orange `#fb923c`, red `#ef4444`, plate
  `linear-gradient(#2c1a68,#1d1145)`. Barlow Condensed (`lib/fonts.ts:5-7`).
- **Strings:** every user-facing string goes in all 4 `dictionaries/*/public.json`, then `npm run i18n:gen-keys`. The
  overlay page loads the `public` dictionary only (`app/overlay/fixtures/[fixtureId]/page.tsx:125`), never `ui.json`
  (so `fixture.decidedBy.*` is not reachable, P19). Help and blog follow in the same PR
  (`.claude/skills/docs-follow-product/SKILL.md`).
- **R62 — every overlay word is in the org's language (spec `5e4a35f64e`).** Every group 3 label — chess's result
  methods, DRAW, the R47 time-control label's words, carrom's BOARD n / GAME n WON / queen terms / FOUL / COINS DUE,
  generic's action labels, the break cards, NOT STARTED and every scene line — comes from `public.json` in all 4
  locales (en, es, fr, nl); a design holds no literal word. **The R62 language sweep** renders every design × scene ×
  locale and fails on any English dictionary value in an es / fr / nl render (names, numbers and codes excepted; a key
  whose locale value the dictionary itself sets equal to English is excepted, counted and listed). It reports its
  count, and 0 checked is a failure. It is ONE sweep: the cricket plan's as merged (re-pin by name; round 15
  `7fc43beff1` names none). If none is on `main` when H6 runs, H6 builds it once in
  `components/overlay/__tests__/overlay-language-sweep.test.tsx`, and H7, H8, H9 and H11 extend it — never a second.
  Each task adds its own rows and a literal-word mutant.
- **No absence or removal guard tests (owner 2026-11-30).** When code is removed — the legacy bug, `owedTo`, a field or
  a path — no test row proves it absent or "stays gone" (no grep-for-the-name test, no put-it-back mutant). Removal is
  verified by the work itself and by the tests of what replaces it (the registry sweep, H7's fallback rows, the strip
  rows), which test present behaviour.
- **Never** the full vitest suite, full `tsc`, full e2e or a bare `pnpm run build`; builds go only through `seazn-env`.
  Never `git stash`.
- **Verification widths:** `/admin` (the gallery) at 1280 only. Every other surface at canvas sizes 1920×1080,
  1280×720 and 640×360; the club On stream tab (E3) at 1280/320/768.

## Review Focus

1. **A carrom game closed by an umpire adjustment, not a board.**
   - Expected: the GAME n WON slab airs, the columns close, and (after E3) `game_end` opens.
   - Not expected: a BOARD slab, a FOUL slab beside it (I4), or a board-end break.
   - Pinned in E1 (hand ledger), H3 (`carromGame` on an adjust), H5 (rule rows, the rule 3 gate).
2. **Undo of the board that closed a game.**
   - `derived.carromGame` leaves the window and the queued GAME slab is dropped.
   - The live cell reopens; the header reads the same game again.
   - Pinned in H3 (void rows) and H5u (the R40 rows on G3u's real-path driver).
3. **A drawn chess game that goes to a tie-break, then the tie-break decides it.**
   - On the drawn game: one DRAW slab with the method (R46); the tie-break chip appears; no MATCH WON.
   - On the tie-break: no second slab; the Result card names the tie-break winner (new `overlay.result.*` copy, P19).
   - Pinned in H5 (the rules) and H8 Step 4 (one end moment per decided ledger, once chess draws its own design).
4. **No chess clock, online or over the board (R41).**
   - A boardgame frame whose cfg carries a time control draws it as a static label (R47) and no time-remaining value
     anywhere in the design's render or the on-air root, and no match timer (R59e). The only time-shaped text on
     chess is the Starting soon countdown and start time, in that scene alone.
   - Pinned in H8 (the guard, with its positive pair against football's clock cell) and H13 (c).
5. **Generic corrections and the `win_loss` tally.**
   - A negative press draws no slab.
   - The box shows the engine's own line verbatim — "—" before the first press, a tally after it (P6).
   - A press credited to a withheld person names nobody.
   - Pinned in H4 and H5 / H7.
6. **A late attribution on a carrom board, and boards across games (R52).**
   - A `breaker` or `queenBy` Correct after the BOARD slab finished: the wire gains the coverer's name, the slab does
     not re-air; game 2's BOARD 1 airs although game 1 had one; a take back seen by a read, then a re-record, airs once,
     across a game boundary too (BN8).
   - Pinned in H3 (`game`, `board`), H5 (`carromBoardKey`, the `POSITION_OF` registration and its mutants), H5u BN1–BN8
     and H13 (d).

---

## Spec and mock claims found false while pinning

| # | Claim | Found | Where it lands |
|---|---|---|---|
| P1 | The engine can be read from the app's installed package | `apps/web/node_modules` has no `@seazn/engine` in this worktree, and the main checkout's link points at a stale empty `packages/engine` | Pins come from engine tag `v10.0.4` via `git show`; tasks read the installed package after `npm ci` |
| P2 | Mock cites engine 11.1.0 (`c1459e1`) lines | The app pins `^10.0.4`. Carrom, boardgame, generic and natural-breaks are byte-identical between the two tags, so the line numbers hold for both | — |
| P3 | Brief/mock: "breaker and queen player names" are both owed | The event fields are `breaker`/`queenBy` (`carrom.ts:134-135`); the summary echoes them as `breakerPerson`/`queenPerson` (`:1051-1052`). No frame draws the breaker's name: K3 says the box does not follow the rotating breaker, and K13 names the next breaker's SIDE (`detail.breaker`). | Only the queen coverer's name rides the wire (C6) |
| P4 | Group 3 needs consent rules for new names only | Carrom and chess summaries already ship raw person ids through the overlay's whole-summary pass-through (`server/overlay/project.ts:225`). Carrom: `detail.games[].boards[].breakerPerson/queenPerson` (`carrom.ts:1051-1052`), `detail.penalties[].person` (`:1058`). Chess: `detail.players`, `detail.winnerPerson` (`boardgame.ts:1023,1026`). Generic's summary has no `detail` (`generic.ts:711-721`). | Stripped by G2's keyed table `stripSummaryPersonIds`; H2/H3 add the boardgame and carrom rows |
| P5 | Round 1: R38's strip is missing from G2 | Stale twice. Groups round 2 carried an unkeyed `stripPersonIds(summary)`; groups round 3 (committed; round 4 keeps it in `server/overlay/summary-persons.ts`, `SUMMARY_PERSON_PATHS`) makes it a keyed per-sport table, `stripSummaryPersonIds(sportKey, summary)`, exported, with a registry sweep that fails on a sport missing from the table | H2/H3 add ROWS to that table and flip any G2 pin holding boardgame / carrom as "owed to group 3" |
| P6 | Mock G3: `win_loss` shows an em dash in play | Only until the first press. The pad offers `addPoints` in both modes (`generic.ts:371-377`), and `sideLine` prints the tally once one exists (`:255`) | The box draws the engine line verbatim (H7) |
| P7 | Mock C5/G6: a DRAW slab airs | G3's `matchWonMoment` never fires for a draw (groups plan G3), and nothing else produces one | H1 `matchDrawnMoment`; H5 chess rule |
| P8 | A carrom release is a patch on the app's engine | The engine is on `11.1.0`, so carrom lands as `11.2.0`. The app is on `^10.0.4`; the 10→11 major is W6's (double elimination, `feat(stage)!`) | E3 adds carrom's minor after W6's 11.x bump lands (R42) |
| P9 | Mock C5: method labels exist for the overlay | They exist in `ui.json:5415-5427` only (`scoring-vocab.ts:550-556`); the overlay loads `public.json` | New `overlay.chess.method.*` keys, swept against `BoardgameMethod` (H5) |
| P10 | Mock K8: carrom game-won slab from existing `setWon` | `derived.setWon` reads `detail.sets` only (`lib/public-site.ts:323-336` via `diffClosedSets`, `server/overlay/recent.ts:296-309`), and carrom has none | H3 `derived.carromGame` |
| P11 | R30 lead: online play "reads Lichess clocks" | True in round 1 (stored clocks, `board_state` push without `asOf`) | Moot: R41 drops online clocks (H10 removed) |
| P12 | Mock K7: the foul slab names `offendingEntrantId` | The engine resolves the offender in four steps (`carrom.ts:1215-1265`, `discipline.extractCards`): (1) `offendingEntrantId`; (2) `delta < 0` ⇒ `entrantId`; (3) else the other entrant; (4) "the other" comes only from the entrant ids named anywhere in the ledger (`entrantIdsIn`, `:638-660`) — with fewer than two named it reports `entrantId` and drops `personId`. The overlay knows both sides from the fixture, so step 4 never binds it. | H3 projector; equality with `extractCards` only on ledgers naming both entrants, the rest counted and checked against the fixture (I13) |
| P13 | The app treats sports without breaks generically | Four places name the three silent sports and red when carrom declares: `lib/__tests__/sponsor-preview.test.ts:61,65-67`, `server/overlay/__tests__/recent-breaks.test.ts:176-192`, comments `lib/sponsor-preview.ts:21-22` and `server/overlay/recent.ts:419`. `BREAK_MSG` has no `board_end` (`components/sponsors/break-labels.ts:7-20`; the `report-view.test.tsx:55` sweep reds). | E3 |
| P14 | Engine: only the carrom module changes | The engine also names the three silent sports in `src/sport/module.ts:931-937` (doc) and `src/sport/natural-breaks.test.ts:34,239-253` | E1 |
| P15 | Mock C2/K2: the box shows the surname ("DOSTAL", "RAMAN") | Partly true again under R51 (`d1574ea979`, X = 8 in `e131393c91`): a name of at most `BOX_NAME_MAX_CHARS` characters shows whole ("DOSTAL", 6; "RAMAN", 5; a masked "ARUN K.", 7), a longer one the 3-letter code (a masked name's from its first name), a pair `O/P`. R37's "the box uses the short code" is amended by R51 | H6–H8 box rows draw what G2b's shared function serves; boundary pair X / X + 1 from the constant |
| P16 | Chess mock "no clock" vs a header showing "RAPID 10+0" | The header's control is static cfg metadata (`boardgame.ts:76,114-120`, seconds — `server/external-play/time-controls.ts:32`); it is not a clock | Drawn as a static label (C8; R47) |
| P17 | R40 "a finished moment is never replayed" holds today | **REAL — proven by run** (review `1abb3fcc77`, a scratch probe on Stage A, 2/2): after a board slab aired, eight more module events followed and the last was taken back; the board's event re-entered the window (`server/overlay/recent.ts:176-183`) and the slab aired a second time, because `sync` had forgotten its id when it aged out (`moment-queue.ts:254`). It reaches every sport with moments. | Fixed once, upstream: the cricket plan's T3 retract guard v3 (round 12): a ledger id is never forgotten, and a position id only when its position falls. Group 3 consumes it: H5 adds carrom and generic to T3's P17 sweep; H5u, H8u and H9u run T3's mutants over group 3's rows. No fix in this plan |
| P18 | Brief: chess "MATCH WON comes off" on undo | Chess has no MATCH WON (C2: `outcomeMoments: []`); its end slab is the method slab (C3) | The undo row pulls the method slab and asserts MATCH WON never aired |
| P19 | Mock C8 / round 1: the Result card reuses `fixture.decidedBy.*` (`ui.json:4926-4942`) | Those keys are in `ui.json` only — 0 hits in `public.json` at `2a82af37e2` — and the overlay loads `public` only | New `overlay.result.*` keys (H11) |
| P20 | A drawn outcome means a drawn game | Carrom (`carrom.ts:512`) and generic (`generic.ts:682-691`) decide `{kind: "draw"}` on `core.abandon` under `abandonPolicy: "share"` — which each cfg admits only with draws on: carrom `tieBoard: "draw"` (`carrom.ts:95-98`), generic `allowDraws: true` (`generic.ts:57-60`) | H1: DRAW airs only when the deciding event is a sport event; its rows build each cfg valid under its own schema |
| P21 | Chess forfeits are `boardgame.result{forfeit \| double_forfeit}` | Legacy-only since W2b: the APP's append guard refuses them on write (`RETIRED_ON_WRITE_SPORT_EVENTS`, `server/engine-db/append-event.ts:213-219`; the engine comment at `boardgame.ts:631-634` only describes it). A live chess forfeit is `core.forfeit` → an award | Those rows fold hand ledgers or the golden corpus, never the DB rig (H2, H5) |
| P22 | R48 answers group 3 Q8 | Q8 asked whether carrom's breaks get an engine rules row; R48 records "carrom breaks are always on; no setting". Both hold: no setting exists or is added (the sponsor dial governs only whether a sponsor airs in a break, I7), and C10 (no rules row) stands under "apply rec for the rest" | C10; Global Constraints |
| P23 | Cricket T4 Step 7: `deletable` ignoring `aired` (`assign.ts:272`) kills the kept-assignment row | `deletable` (`:270-273`) only decides whether the write transaction opens; the delete inside passes `r.undone` filtered by `foldedThrough` alone (`:318`), so the aired-kept guard is the `not exists` at `:186` and nothing else — a `:272` mutant survives that row. And it is reached by MORE than a one-read redo (review-2 m4): the planner lists an aired undone assignment in `undone` on every complete read (`lib/sponsor-plan.ts:273`), and the transaction opens whenever `newAssignments` is non-empty (`assign.ts:306`), so any later read that adds a break — a two-read redo, or simply the next board — hands the aired row to `deleteUndoneUnaired` (the cricket plan records the same, round 12 `:290-297`) | H9u mutates `:186`; the one-read redo, the two-read redo and the next-board rows each kill it |
| P24 | Round 2: every group 3 moment id is a real ledger seq | False for one effect (review-2 I1): the carrom toss card. At Stage A the toss MOMENT is cricket-only (`stageIncoming` passes `cricketToss` to `tossMoment`, `lib/overlay-incoming.ts:26,48-50`; `tossMoment` takes `OverlayCricketToss`, `lib/overlay-openers.ts:17-39`), so nothing stages a carrom toss card; carrom's toss reaches the page only as the slate's warming line (`overlay-openers.ts:66-68`). Under guard v3 the toss id is `0:toss`, POSITION-keyed (`retractBy: "toss"`), and T3's own `toss` arm reads `cricketToss` only, so a carrom toss would read `TOSS_ABSENT` whenever hidden and re-air after a match card | G1 (groups round 4) replaces T3's `toss` arm with the generic one (`tossPositionOf(sportKey, overlayTossOf(d))`, source `tossSourceOf`: carrom `"fold"`) and carries carrom's producer arm (its C13); H6 draws the card, H8u proves its undo rows |
| P25 | R52: "a Correct of breaker or queen coverer after the slab finished updates silently and never re-airs" | Holds on every read that sees the Correct whole. But the pad sends a Correct as TWO appends with the re-append FIRST: `runAmend` holds the re-append and queues the void behind it (`components/v2/scorepad/v3/pad-host.tsx:1728-1734`, the order "measured", `:2931-2955`), and the drain sends one event per request (`use-pad-pipeline.ts:14-20`, `sendOne`). Between the two acks the ledger carries the original AND the re-append, so a read there folds the re-append as a NEW board — board k+1 by count, as a real new board would be — and may close the game on the doubled score. The groups plan's G3u `amend` writes the void first (its round 5 `:268`, "void + re-append"), which never reaches this read | H5u drives the pad's own `runAmend` (never G3u's order) and pins the between-acks read: `(k+1):board` (and a game-closing GAME n WON) may stage, and the void's read drops or pulls it, never to return; **Resolved by R55 (round 6):** the atomic Correct (`fix/atomic-correct`) is one request in one transaction, so no read sees both; BN6 is the "never both" row with a split-request mutant, and Q10 is closed |
| P26 | R52: "position-keyed by board number … the live board index from the engine" | The engine numbers boards per GAME: `detail.games[i].boards` restarts in every game (`carrom.ts:1040-1054`, the open game included, because `state.games` holds it with `winner: null`, `:1017`), so a per-game number repeats — game 2's BOARD 1 would share game 1's id and never air. The pair (game, board) never repeats. Round 4 keyed the match ordinal Σ `detail.games[].boards.length` instead, and review-3 I4 found its hole: a game-closing board stages GAME n WON, never BOARD, so its ordinal is never seen, and a void in game 1 moved game 2's boards onto it | C14 (round 5): the key is `game × 1000 + board` (`carromBoardKey`, cricket's over-card form), from H3's `carromBoard.{game, board}`; the position is the last game's key; the headline keeps the per-game `board`. The closer's unseen key is a stated boundary with rows (H5u BN5b, BN8, (c1)) |
| P27 | Groups round 4 hand-off: H3 "replaces the carrom `owedTo` row with paths" | G2's `PersonPath` has ONE list level (`{ list, keys }` deletes `detail[list][i][key]`; `{ drop }`, groups plan round 5 `:855-857`), and carrom's board persons are two levels deep (`detail.games[i].boards[j].breakerPerson` / `queenPerson`, `carrom.ts:1045-1053`) | H3 widens `PersonPath` by one recursive member inside the one walker, unless G2 lands it first; routed to the groups plan as a recommendation |

## Calls made here (owner may overrule at review)

- **C1. One factory, one shell.** `otherDesign(sport: "boardgame" | "carrom" | "generic"): SportDesign` lives in
  `components/overlay/designs/other/`.
  - One box shell — header strip, two rows, lockup anchor — with per-sport row cells. Root testid `ovl-design-other`.
  - The shell composes group 2's box primitives where G5a exported them. Where it did not, those primitives move
    verbatim into `designs/shared/score-box.tsx` (a move: G5a's tests stay green unedited). Never a copy.
- **C2. Outcome slabs are a design choice.** `SportDesign.outcomeMoments: readonly ("matchWon" | "matchDrawn")[]` is the
  outcome producers the core stages for the design.
  - Carrom and generic take both; chess takes none.
  - Every existing design keeps exactly what G3 stages today (a characterisation test).
  - `matchDrawnMoment` is G3's round-2 `matchWonMoment` contract for `outcome.kind === "draw"`: keyed on `decidedSeq`
    above the mount baseline, the deciding event a sport event.
- **C3. Chess ends on its own event rule (mock C5/C6).**
  - A decisive result: headline = the method's label; with no method or `regulation`, the engine's score text after
    that event (`derived.resultHeadline`, "1 — 0", H2).
  - A draw, including one that goes to a tie-break (R46): headline "DRAW", line = the method's label.
  - Forfeit / double forfeit: no slab, named.
  - A tie-break decision: no slab (mock C8: the Result card says it).
- **C4. One end slab per carrom event.**
  - A board that leaves its game open → BOARD n.
  - A board or adjustment that closes a game with the match open → GAME n WON only — no BOARD and no FOUL / COINS DUE
    beside it (review-2 I4).
  - One that closes the match → the outcome slab only.
- **C5. Carrom adjustment slab (R45).**
  - Reasons `foul` → "FOUL" and `due_coins` → "COINS DUE"; `other` (a scorer's correction) → none: the score just
    changes.
  - Only when the same event closes no game (`!derived.carromGame`, C4): a foul whose credit closes a game airs GAME n
    WON alone, and one that closes the match airs the outcome slab alone.
  - The name is the offender by the overlay's resolution (P12), as initial + surname when a person is recorded and
    consented, else the offending side.
  - The value is the signed `delta` as recorded, on the side whose cell moves. Tone `caution` (mock K7 orange).
- **C6. Only the queen coverer's name rides the wire** (`RecentPayload.person` on `carrom.board.summary`). The breaker's
  person is never projected (P3): too many ids is a privacy floor breached (`recent.ts:203-213`'s own rule).
- **C7. Names (R37, R44, R49, R51 + R22).** The box shows what G2b's shared function serves (R51: the name whole up to
  `BOX_NAME_MAX_CHARS`, else the code; R49's masked-name and pair rules). Every slab, break card and lockup line that
  names a player goes through the shared helper the groups plan lands (`designs/shared/names.ts`, G4a): a singles side
  initial + surname (R44), a pair each partner so, a team its full name, a masked name whole. Group 3 owns no naming
  rule of its own. If that helper cannot tell a person from a pair or team, stop and raise it; never guess. The match
  tag and the Result-card title keep full side names (long-name FIT).
- **C8. Time control text (R47).**
  - The catalogue key when `findTimeControl(cfg.clock)` matches (`server/external-play/time-controls.ts:82`, "10+5"),
    computed on the SERVER and sent as `chess.controlKey` — the catalogue module imports `@/lib/errors` and `./clock`
    (`:36-37`) and never reaches the client bundle (m8).
  - Otherwise `{min}+{inc}` from seconds; a `delay` reads through its own key ("90 d30").
  - The family word comes from new `overlay.chess.variant.*` keys.
  - It is a static label, drawn on every chess board, never a clock (R41).
- **C9. Design order: carrom → generic → chess** (R43; R32 makes OTB chess the lowest priority). Moments stay in R30's
  order inside H5 (one task).
- **C10. No engine rules row and no DOMAIN row for carrom's breaks.** Precedent: b615c84 added neither for any of the
  eight sports that declare breaks; the describe titles cite the ICF Laws. The `module.ts` doc and the CHANGELOG (via
  changeset) carry it (P22).
- **C11. Carrom header.**
  - "GAME {g} · BOARD {b} OF {max}" from `detail.games` and `cfg.maxBoards`.
  - A board past `maxBoards` (the Law 56b extra board) reads "GAME {g} · EXTRA BOARD".
  - Decided → "FINAL".
- **C12. Engine lines drawn verbatim.** Generic's W / L / D / N/R / W/O and chess's ½ are the engine's own perSide lines,
  drawn as given — the overlay's existing practice (`lib/overlay-model.ts:664-678`).
- **C13. Carrom game slab as mock K8 draws it** (review m7). "GAME {n} WON" (new `overlay.carrom.gameWon`), the game
  winner's name, and the GAMES tally after it ("1 – 0", `derived.carromGame.games`) — not group 2's "GAME {n}" with the
  game's points. A drawn game (`tieBoard: "draw"`) reads "GAME {n}" (`overlay.moment.gameWon`, `public.json:832`) with
  the line "DRAW".
- **C14. BOARD n is position-keyed by its game and its number in that game (R52, P26).** It registers in T3's
  `POSITION_OF` the way the cricket plan's Calls (R40 rule 2) prescribe, with nothing else in the guard changed:
  - `PositionProducer` gains `"carromBoard"` (`lib/overlay-moments.ts`).
  - The key: `carromBoardKey(game, board) = game × CARROM_BOARD_KEY_STRIDE + board`, with `CARROM_BOARD_KEY_STRIDE =
    1000` (`lib/overlay-moments.ts`) — the cricket over card's form (`endOfOverSeq`,
    `lib/overlay-end-of-over.ts:53-55`). `game` and `board` are H3's `derived.carromBoard.{game, board}`. A `board` at
    or above the stride answers `null`: no BOARD id is staged, and the miss is logged by name (a guard; H5's row reaches
    it).
  - `POSITION_OF.carromBoard = { sourceOf: () => "window", of: (d, sportKey) => carromBoardPositionOf(sportKey,
    d.summary) }` (`lib/overlay-incoming.ts`). For `sportKey === "carrom"` it answers `carromBoardKey(G, boards in game
    G)`, G = `detail.games.length`, the last game — the open one, or the deciding one; `bankGame` opens the next game at
    once (`carrom.ts:373-377`), so right after a game-closing board the position is `(g + 1) × 1000`, above every key
    in game g. Any other sport → `null`. It reads `detail` (typed `unknown`,
    `components/public-site/live-score-data.ts:23`) defensively: an empty or unreadable `games` list answers `null`,
    never 0 — a 0 would forget every BOARD id.
  - H5's rule 2 stamps `seq: carromBoardKey(game, board)`, `retractBy: "carromBoard"` and `source: "window"` — its arm's
    own `sourceOf`, because the slab is staged from `recent`. The summary the arm reads is the ROW's
    (`server/overlay/project.ts:225`, `summary: row.summary`), not the fold's: the two agree because
    `match_states.summary` and `last_seq` are written in one transaction and the fold is bounded at `last_seq`; H5's
    R2 row proves the agreement (review-3 m2). A `"fold"` fallback makes `"window"` unknown too (rule 4).

  Consequences, each a row in H5u:
  - A Correct re-appends the board at a new seq at the same (game, board), so the id stays listed and seen — silent,
    whether the slab is queued, on air or finished.
  - A take back lowers the position below the id, so it is forgotten and its re-record airs once (in one read, cricket's
    row 3: not re-aired).
  - An out-of-order void of an earlier board in the SAME game shifts its later boards down onto keys already seen:
    nothing re-airs, and the next new board airs once. A later game's boards keep their keys while every earlier game
    still closes at the same board (BN5b's first case — the row round 4's match ordinal failed).
  - **The boundary (review-3 I4), stated and pinned, not closed.** A board that closes a game stages GAME n WON, never
    BOARD, so its key is never seen. Only a void that MOVES where a game closes renumbers boards onto unseen keys, and
    each such board airs once, late: (c1) a foul void that makes the closer stop closing — its own key, a first airing
    (the cricket plan's row 39 class, "a new kind at an old seq"); (c3) a void that re-opens a closed game, moving the
    next game's boards into it (BN5b's second case); (b) a void that closes a game EARLIER, moving that game's later
    boards into the next one. Each needs an out-of-order activity Void that changes a game's result (skip-rare), and
    each is pinned with its count. Every other surviving board is silent.
  Everything else carrom airs stays LEDGER-keyed (the Undo matrix's Keyed table).

## Undo matrix (R40) — every overlay effect group 3 adds

**What the three undo paths are (engine and pad, pinned at `2a82af37e2`, unchanged at `cb03490fcc`):**
- **Take back** = `core.void` naming the event. **Void** from the console = the same envelope.
- **Correct** = `core.void` + a re-append of the SAME event: the original payload verbatim with one dock chip's `mutate`
  applied (`amendPlan`, `pad-host.tsx:1653-1660`; "Void back to the mistake, then re-append", engine `core/events.ts`
  §4.1). At `cb03490fcc` the re-append lands FIRST and the void after it, one request each (`runAmend`, `:1728-1734`;
  P25). **After R55** it is ONE request that voids and re-records in one transaction (no read sees both; a Correct of a
  deciding event succeeds), and the replacement carries `score_events.replaces_event_id` naming the original, which T3's
  R56 mapping turns into the original's moment: a corrected event never re-airs. The pad offers it only on a PARTIAL row
  — owned, voidable, the newest folding event, and no attribution chip answered yet (`canAmendRow`,
  `activity.tsx:228-262`; `isPartialDockAnswer`, `pad-host.tsx:1587-1604`, where a `flag` chip never makes a row
  partial). So a Correct can only ADD what the sport's dock asks for:
  - chess: a `method` on a `boardgame.result` recorded without one (`buildDock`, `skins/boardgame.tsx:767`: the drawn
    methods when `winner` is null, the decisive ones otherwise);
  - carrom, band ≥ 1: the `breaker`, then the `queenBy`, on a `carrom.board.summary`; a `person` on a
    `carrom.game.adjust` (`buildDock`, `skins/carrom.tsx:602`);
  - generic, `score` mode: a `person` on a press whose side has more than one on-field player (`buildDock`,
    `skins/generic.tsx:678`); its 2 / 3 / 5 amount chips are `flag`s (`:658-666`), so they never open a Correct.

  Changing a recorded VALUE — checkmate → resign, foul → `other`, +3 → −3 — is a take back + a re-record, never a
  Correct (review I4).

A void is not voidable (`resolveVoids`, engine `core/events.ts:500-530`), so a "redo" is always a NEW event at a new
seq. Every void advances `last_seq`, so the fold, `replayDerived` and the sponsor plan recompute under a new cache entry
(the `-v8` key, H2).

**The four timings** — the cricket plan's R40 table ("Calls, R40", round 12, guard v3), read off the DOM of T3's
real-path harness: the ids that enter `hold` (`data-onair`, `data-onair-phase`, each slab's
`data-seq`/`data-kind`/`data-phase`). Each holds with the undo in order and out of order (the activity Void), and across
a fallback read and a stale read between the steps (cricket plan, Calls → R40): T3's sport-free rows prove those two
reads for the queue, and group 3 adds one carrom row each (H5u, m1).

| Timing | Set-up | Expected | Positive pair |
|---|---|---|---|
| **Queued → dropped** | another slab on air ahead of it when the void lands | its id never enters `hold` | no void → it airs exactly once |
| **On air → pulled** | in `hold` | `out` within `OVERLAY_MOMENT_FOLD_MS`, never back; a sponsor id lands in `cutShort` | no void → it holds its full `holdMs` |
| **Finished → not replayed** | it rode out | never in `hold` again — including when an undo of a LATER event brings its event back into the window (P17: a ledger id is never forgotten; a position id only when its position falls, which a re-entry does not move) | a NEW event of the same kind after it still airs once (m12) |
| **Undo, then redo → shown once** | take back + re-record (a new seq); a Correct where the pad offers one | the undone id airs at most once in all (0 if voided while queued); the redone id exactly once after the redo — and, per the cricket ruling (Calls → R40, "Shown exactly once after a redo"), a moment that FINISHED before its undo airs again for its redo: a ledger id because the redo is a new seq, a position id (the toss, BOARD n) only when a read between the undo and the redo saw its position fall (in one read it is not re-aired, cricket's row 3). A Correct is the SAME moment for every kind (R56): never re-aired; on air it updates in place; BOARD n's key is unmoved by construction (R52) | without the redo nothing new airs |

**Keyed** — every id group 3 stages, classified as the groups plan classifies its own (guard v3: a LEDGER id is never
forgotten; a POSITION id leaves `seen` only when its position falls below its seq; rule 3's pull gate is the source).

| Effect | Id | Keyed | Source |
|---|---|---|---|
| chess method / DRAW slab; carrom FOUL / COINS DUE and GAME n WON; generic SCORE | `<seq>:<kind>`, the raising event's seq | LEDGER — never forgotten | `"window"` (absent) |
| carrom BOARD n (R52, C14) | `<game × 1000 + board>:board` (`carromBoardKey`, P26) | POSITION — `retractBy: "carromBoard"`, forgotten when the last game's key falls below it | `"window"`, stamped (its arm's `sourceOf`) |
| carrom toss card (G1) | `0:toss` | POSITION — `retractBy: "toss"`, G1's arm; forgotten at `TOSS_ABSENT` | `"fold"` (`tossSourceOf("carrom")`) |
| carrom break card (H9, G3's producer) | `<opener seq>:breakCard` | LEDGER | `"window"` |
| MATCH WON / DRAW (G3, H1) | `<decidedSeq>:<kind>` | LEDGER — never forgotten; `decidedSeq` cannot return once voided, so no re-entry is reachable | `"window"` |
| break sponsor | `<seq>:sponsor.<kind>` | LEDGER | `"plan"` |

**R56 — a corrected event is the same moment.** Every LEDGER id above is taken at the ORIGINAL event's seq when the
raising (or deciding) event is a replacement — T3's replacement→moment mapping over `score_events.replaces_event_id`, as
merged. A POSITION id is not mapped: a Correct does not move its position (C14), so BOARD n is already the same id. The
two mechanisms must agree, and H5u BN10 proves they do; a T3 that maps position ids too is a STOP raised to the
orchestrator, never a group 3 workaround.

**R58 — a kind-changing correction is the same moment too** (strict R56, spec `7b130f36e9`; it overrules the cricket
plan round 14's "the new kind airs once"). A replacement whose moment differs in KIND from the original's — a chess win
corrected to a draw, MATCH WON ↔ DRAW, a carrom board whose corrected queen changes whether it closes its game (GAME n
WON ↔ BOARD n) — is the original's moment: on air → its face swaps to the new kind within the same hold (no `out`, no
second `hold`); finished → nothing airs, and the box and cells show the corrected state; queued → it airs once, as the
new kind. Identity is the root event's moment, not kind + root: T3's R58 identity as merged (re-pin by name; the cricket
plan owes it after round 14). It must span the two keyings, so H5's rule 2 stamps the event's root on BOARD n beside its
position key. Two moments that one event raises from different producers stay two (the pair). Group 3's rows sit in H1,
H5u (BN11), H8u and H9u, and each is killed by the kind+rootSeq mutant (identity keyed by kind and root — the cricket
plan round 14's reading).


**State effects** (cells, columns, header, coin, counts, marks, scene) are proved by one property per sport.
`served(L + [X, void X])` deep-equals `served(L)` on every `OverlayLiveData` and frame field except `lastSeq` and
timestamps, for every prefix `L` of real ledgers and its next event `X`. "Served" means the real route's answer on the
groups plan's G3u driver (`undo-path.ts` over T2's `_live-harness.ts`; its `twin(ledger)` writes `L` alone), and
`buildFrame` over that answer.
- Counted: X checked > 0.
- Positive pair: the count of X whose served wire DIFFERS from `served(L)` is > 0, so the property witnesses something.
- Ledgers are the engine generator's (`arbitraryEvent`) plus the pad skin builders.

| Sport | Event | Overlay effects it creates | Undo / Correct / void must | Owning task |
|---|---|---|---|---|
| Chess | `boardgame.result` (win) | method slab, or the engine's score text without a method (C3); result cell and winner lime; header "FINAL"; timer hidden; Result scene → Stream ended | pull/drop the slab; cells back to "–"; header back to board · control (no timer, R59e); Result scene off. **Correct** (a method added to a result recorded without one; refused at `cb03490fcc`, SUCCEEDS on `main` since #1333 — asserted): the same moment (R56) — queued, it airs once (the face T3's queue keeps, recorded); on air, its face updates to the method in place; finished, nothing airs. **Take back + re-record** (checkmate → resign): CHECKMATE pulled/dropped, RESIGN once. MATCH WON never airs (P18). A Correct that changes the result's kind (win → draw, R58; where the pad offers it): the same moment — face swapped on air, nothing once finished, once as DRAW if queued | H5u (slab, state), H8u (P18, once chess draws its own design), H11 (scene) |
| Chess | `boardgame.result` (draw, incl. one sent to the tie-break, R46) | DRAW slab + method; ½ ½; tie-break chip | pull/drop DRAW; chip off; cells "–"; a Correct adding the drawn method (succeeds after R55) is the same DRAW moment (R56): queued, it airs once (the face T3's queue keeps, recorded); on air, updated in place; finished, nothing airs | H5u |
| Chess | `boardgame.tiebreak` | Result card names the winner (no slab, C3) | Result scene off; chip back to "TIE-BREAK" | H5u, H11 |
| Chess | `boardgame.pairing` | board number in the header; colour tile | header and tile revert (property) | H5u |
| Carrom | `carrom.toss` | toss card (G1's generic producer; POSITION-keyed, `retractBy: "toss"`, G1's arm of `POSITION_OF` — P24); "{side} breaks first" warming line; coin | card pulled/dropped; line back to "toss pending" (`lib/overlay-openers.ts:63-65`); hidden by a match card, Reconnecting or play starting and then back → NOT re-aired (its position stays 0, so it is never forgotten); taken back → `TOSS_ABSENT` on a fold-known read → retracted and forgotten; a re-toss airs its card once; a fold fallback → position null, nothing pulled or forgotten | H8u (needs H6's `draws` and G1's producer) |
| Carrom | board won | BOARD n slab (+points); live cell; header board count; breaker coin moves | slab pulled/dropped; cell, count, coin revert. **R52 — BOARD n is POSITION-keyed by its game and its number in that game** (C14). **Correct** (band ≥ 1; the dock asks `breaker` first, then `queenBy`): the re-append banks at the same (game, board), so the id stays listed and seen — queued it airs once with the face it was staged with, on air it holds its full hold, and after it FINISHED it never re-airs (1 airing across both Corrects); the wire updates silently (the coverer's name reaches it only after the `queenBy` Correct). Across the Correct no read shows both boards (R55, BN6), and T3's R56 mapping leaves the position id as it is (BN10). **Take back** → the position falls: dropped/pulled, forgotten; re-recorded in a LATER read → airs once; in the SAME read → not re-aired (cricket's row 3). A new board airs once — game 2's BOARD 1 included. **Across the game boundary** (BN8): game 2's BOARD 1 taken back and re-recorded airs once; game 1's closer taken back and re-recorded open airs BOARD n once (its first airing), re-recorded closing airs GAME n WON once and no BOARD | H5u |
| Carrom | queen covered | queen mark on the slab; QUEENS count; queen coverer's name | as above; QUEENS count reverts; the name leaves the wire | H5u |
| Carrom | foul / coins due | FOUL / COINS DUE slab; the cell that moved | slab pulled/dropped; cell reverts. **Correct** (a `person` added — the adjust dock asks `person`, never the offending side, `skins/carrom.tsx:602`; m9): the same moment (R56) — queued, it airs once (the face T3's queue keeps, recorded; the person as initial + surname); on air, updated in place; finished, nothing airs; the cell never doubles (R55). **Take back + re-record** as `other`: nothing airs (R45) | H5u |
| Carrom | game won (board or adjustment) | GAME n WON slab (C13), alone even when a foul closed it (I4); the column closes; header game number; next game at 0–0 | slab pulled/dropped; column reopens; header back; game n+1 gone. An out-of-order void of an EARLIER event that makes a LATER surviving board close the game: GAME n WON airs once for that board (a new ledger id), and its BOARD slab is not re-aired (its key's position did not fall; a later board of that game moves into the next game and airs once under its new key); the reverse, a void that makes a later board stop closing the game: GAME n WON is pulled if on air and never re-aired (a ledger id, never forgotten); that board's BOARD slab then airs once, late, when a FOUL void did it (c1: the closer's key was never seen), and stays silent when a BOARD void did it (c2: it shifts onto a key already seen) (m2, review-3 I4). **Correct** of the game-closing board (R56, BN9): the same GAME n WON moment — never re-aired, updated in place on air; the match-closing board's Correct succeeds after R55 (its outcome slab is H8u's) | H5u |
| Carrom | match won | MATCH WON (or DRAW); tick; Result scene | outcome slab pulled/dropped; tick off; Result scene off. A Correct of the deciding board that changes MATCH WON ↔ DRAW (R58): the same moment — face swapped on air, nothing once finished, once as the new kind if queued | H8u, H11 |
| Carrom | `board_end` / `game_end` break (after E3) | break card (G3 producer); its sponsor airing; a `sponsor_assignments` row on every host, `host=phone` first (R53); a `sponsor_airings` row on the compositor only, a dormant path kept tested | card pulled/dropped/not replayed; sponsor pulled with `cutShort`. An UNAIRED assignment is deleted and an aired one kept (`deleteUndoneUnaired`, `server/sponsors/assign.ts:180-189`; the guard is the `not exists` at `:186`). A redo opens a new break (new seq) with exactly one new assignment. **Never two rows for one on-air showing; an undone break that never aired leaves none.** An out-of-order void that makes a break's event close nothing: the card is absent on a known read (a ledger id, never forgotten) — pulled if on air, never re-aired, and an unaired assignment deleted (m2). A window or plan fallback pulls nothing: the card and its sponsor hold, the sponsor drawn from `faces.plan`, and no sponsor is staged from that read. **Correct** of the board that opened the break (R56): the break never re-opens — no second card, no second sponsor showing, no second `sponsor_assignments` row (phone) or `sponsor_airings` row (compositor, dormant). A Correct that opens a break which did not exist before (R60: the corrected board now closes the game, so `game_end` replaces `board_end`) airs the new break ONCE with ONE assignment — a new fact, not a re-air | H9u |
| Generic | `generic.score` (+n) | SCORE slab; tally | slab pulled/dropped; tally reverts. **Correct** (a `person` added): the same SCORE moment (R56) — queued, it airs once (the face T3's queue keeps, recorded); on air, updated in place; finished, nothing airs; the tally never shows the doubled press (R55). **Take back + re-record** as −3: SCORE pulled/dropped, nothing new airs | H5u |
| Generic | `generic.result` | MATCH WON / DRAW; W/L/D marks; Result scene | outcome slab pulled; marks back to the tally or "—"; Result scene off. A Correct that changes the outcome (a winner swap: the same kind, face swapped; MATCH WON ↔ DRAW: R58, the same moment — face swapped on air, nothing once finished, once as the new kind if queued) | H5u (marks, state), H8u (outcome slab), H11 |
| Carrom, generic | H1's `matchDrawnMoment`, G3's `matchWonMoment` | the outcome slab, id `${decidedSeq}:<kind>` (LEDGER) | pulled when the deciding event is voided (`decidedSeq` → null) on a window-known read, kept on a fallback read; a later `core.*` append changes nothing (same id); a re-decide airs once under its new `decidedSeq`; a shared abandon never airs DRAW (P20) | H1 (unit), H8u (real path) |

**Retract guards mutated once each** (killers pasted). The guard is T3's; group 3 runs T3's v3 mutants (cricket plan
T3 Step 5) over its own rows, aimed by the Keyed table:
- **forget-ledger** (a ledger id absent from a known read leaves `seen`): generic's P17 entry in T3's sweep, H5u's
  FOUL and SCORE re-entry rows and H9u's break-card and sponsor re-entry rows die.
- `isProvenUndone` → `true` (every position id forgotten on any read): carrom's P17 entry (a board, position-keyed),
  every BOARD "finished" and Correct row, and the toss-hidden rows die (H5u, H8u).
- `isProvenUndone` → `false` (no position id ever forgotten): the BOARD take-back-then-re-record row, the next new
  board after an out-of-order void, and the re-toss row die (H5u, H8u).
- **the null check removed** (`null < seq`): the BOARD fallback row (a window fallback after the slab finished, then
  recovery) dies (H5u).
- **the pull gate removed** (`keep(m) = live.has(id)`): the window-fallback rows with a BOARD slab or MATCH WON on air
  and H9u's plan-fallback sponsor row die.
- **R52's own** (H5): the BOARD id keyed back to its ledger seq → the BOARD Correct-after-finished row reds (it
  re-airs); the key from the per-game `board` alone (the game stride dropped) → game 2's BOARD 1 never airs.
- `nextFaces` taking the plan face from a plan-fallback read, and `stageIncoming` staging sponsors from it: H9u's
  plan-fallback rows die.
- The queue's on-air pull (T3's `sync`: `current` kept though absent on a known read): the on-air rows die.
- `assign.ts:186`'s `not exists (… sponsor_airings …)` clause: the "aired assignment kept" row of a one-read undo + redo
  dies (H9u, P23).

**E2E (H13):**
- (d) undoes a carrom board while its BOARD slab is on air, on the REAL pad.
- (e) the existing `UNDO_CASES` end-card describe (`e2e/stream-overlay.spec.ts:753-857`) gains chess, carrom and generic
  rows.

---

## Spec §12 — group 3

Moved into the spec as §12 (`docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md`). The spec is the authority; this plan carries no copy.

---

## Sequencing and parallelism

1. **Order.**
   - Engine track: E1 → E2, now.
   - App track: H0 ∥ (H1 → H2 → H3 → H4 → H5 → H5u) → Batch A review → H6 (carrom) → H7 (generic) → H8 (chess) (R43) →
     H8u → (W6's 11.x bump on `main`, E2's `<V>` published) E3 → H9 → H9u → (H0 sign-off) H11 → H12 → Batch B review →
     H13 → H14 → Final review.
   - H5u runs after every producer of a group 3 effect exists (H1–H5), so its rows have something real to undo. It
     changes no production code: the retract guard it consumes is the cricket plan's T3, merged before any H-task.
   - **R55/R56 gate (round 6):** the Correct rows of H1, H5u, H8u, H9u and H13 (d) dispatch only with R55's PR and T3's
     R56 mapping on `main`. A task that runs first writes its other rows and hands the Correct rows to a follow-up
     commit in this same PR, listed in its handback; a Correct row is never shipped skipped, softened or gated off.
   - H8u runs after the three switches (review-2 I3). Until a sport switches, the core stages the legacy bug's
     `outcomeMoments` — `[]` (groups C14) — so an outcome-producer row would be vacuous: no MATCH WON and no
     `matchDrawnMoment` DRAW is staged for any group 3 sport before its switch (chess's own method and DRAW slabs are
     H5's rules, and H5u holds them). H5u therefore holds only rows the legacy bug's `draws` stages, each asserting that
     premise first.
   - **G1 dependency (I1):** the carrom toss card exists only through the groups plan's G1 — the generic `tossMoment`
     with its carrom arm, `tossPositionOf` / `tossSourceOf` / `playStartedOf`, and T3's `POSITION_OF.toss` arm replaced
     by the generic one (groups round 4, its C13; carrom's card airs on the legacy bug from G1 on). H6 draws the card
     and H8u proves its undo, so both need G1 as merged; if G1 does not stage a carrom toss, H6 STOPS and raises it —
     never a second producer here.
2. **Parallel-safe.**
   - **E1/E2 run now, in parallel with everything.** They are in another repository; nothing in this app branch can
     collide with them.
   - **H0 runs beside Batch A.** It writes only an artifact and a `:8765` page.
   - Everything else in the app shares `recent.ts`, `overlay-recent-types.ts`, `load.ts`, `live-score-data.ts`,
     `openapi.ts`, `overlay-moments.ts`, `overlay-incoming.ts`, the dictionaries, `i18n-keys.ts`, `designs/index.ts`,
     `design-lookup.test.ts` or the design CSS, so it runs sequentially.
3. **E3 rides this branch** (R42, I12): two commits right before H9 — the bump, then its app consequences. It is not the
   skill's `chore/engine-<V>` PR (see E3 for why). Until it lands, carrom's `breakCards` stays `[]`, which G1's
   `break-mapping` ⊆ guard demands.
4. **Gated dispatches.**
   - **H11 dispatches only after the H0 sign-off is recorded** (per-screen verdicts, AGENTS.md class 11).
   - **E3 dispatches only when W6's 11.x bump is on `main` and E2's `<V>` is published.**
   - Nothing else waits on either.
5. **The switches are last steps** (H6, H7, H8). Until a sport switches it stays on the legacy bug; the core stages only
   `design.draws` and the design's `outcomeMoments`, so H5's rules queue nothing a design cannot draw. Each switch step
   tightens its sport's "exactly one end moment per decided ledger" row (H1's `outcome-moments.test.ts`) from the interim
   count H5 recorded to 1.
6. **Fold cache key.** H2 adds `derived.resultHeadline` to the cached `derived` value, so G2's `overlay-fold-v7` /
   `-relay-v7` (the cricket plan's `-v6`, then the groups plan's `-v7`) become `-v8` there
   (`server/overlay/load.ts:116-120`'s own rule; the keys read `-v5` at Stage A and at `cb03490fcc`, `:147-148`),
   recorded in the cache-site ledger `server/public-site/__tests__/public-not-found-uncached.test.ts`. H3's carrom
   fields join the same `-v8`: one bump per PR, and nothing deploys between H2 and H3. H4 adds nothing to the cached
   value (projectors run per request).
7. **OpenAPI.** H2, H3 and H4 document their `OverlayLiveData` / recent fields (`server/api-v1/openapi.ts` overlay
   summary) and run `npm run openapi:gen`.
8. **Cross-repo.** The engine (Batch E). No compositor change is expected (it renders the page). If H13 finds one owed,
   send the seazn-hosted session a RECOMMENDATION, never "owner said" (class 17).
9. **E2E ledger.** At Stage A no overlay e2e seeds a group 3 sport. `seedOverlayFixture` seeds hockey
   (`e2e/overlay-kit.ts:173`), and `stream-overlay.spec.ts` seeds badminton and cricket in `UNDO_CASES` (`:753-777`)
   and volleyball (`:2260`). Two things are owed:
   - G8's smoke assertion "a group 3 sport still on the legacy bug" (groups plan G8 Step 3) is DROPPED at H6 (R65):
     the legacy bug is deleted at H8 Step 4b, and H7's fallback rows replace it.
   - Group 3 cells in `overlay-gallery.spec.ts` (H12).

   Every handback lists what it leaves owed; H13 reads the ledger.

## File structure

```
seazn.club.engine (Batch E)
  src/sports/carrom/carrom.ts        naturalBreaks: carromNaturalBreaks() + hoisted functions, late import   E1
  src/sport/module.ts                doc :931-937                                                             E1
  src/sport/natural-breaks.test.ts   registry lists + carrom describe                                         E1
  .changeset/carrom-natural-breaks.md                                                                         E1
apps/web/src/components/overlay/
  designs/types.ts                   + outcomeMoments                                                         H1
  designs/index.ts                   carrom → H6, generic → H7 (+ the fallback, R65), boardgame → H8
  designs/legacy-bug/**              DELETED with its tests, gallery cells and legacy-only paths (R65)        H8 4b
  designs/other/other-design.tsx     otherDesign(sport)                                                       H6
  designs/other/box-shell.tsx        header strip, two rows, lockup anchor (composes the set box, C1)         H6
  designs/other/carrom/*             rows (coin, columns, live cell), header, slabs, toss                     H6
  designs/other/generic/*            rows (kit bar, tally/marks), header, slabs                               H7
  designs/other/chess/*              rows (colour tile, result cell), header (static control label), chip, slabs  H8
  designs/other/break-cards.ts       OTHER_BREAK_CARDS = { carrom: ["board_end","game_end"] }                  H9
  designs/other/carrom/break-card.tsx                                                                          H9
  designs/other/scenes.tsx           match screens                                                            H11
  designs/__tests__/import-boundary.test.ts  T1 Step 8a's scan, one level into the lib helpers designs import  H2
  __tests__/overlay-stage-undo-group3.test.tsx  group 3's R40 rows on G3u's real-path driver, phone first  H5u, H8u, H9u
apps/web/src/lib/overlay-incoming.ts         the "matchDrawn" arm beside G3's "matchWon" gate                  H1
apps/web/src/lib/overlay-match-drawn.ts      matchDrawnMoment                                                   H1
apps/web/src/lib/overlay-board-facts.ts      chessFactsOf, timeControlText, carromFactsOf (pure, server-free)   H2, H3
apps/web/src/lib/overlay-moments.ts          PositionProducer + "carromBoard"; carromBoardKey; MOMENT_RULES     H5
apps/web/src/lib/overlay-incoming.ts         POSITION_OF.carromBoard arm; carromBoardPositionOf (R52, C14)        H5
apps/web/src/server/overlay/summary-persons.ts  SUMMARY_PERSON_PATHS: boardgame (H2), carrom (H3); owedTo gone (H3)
apps/web/src/server/overlay/board-derived.ts DERIVED_BY_SPORT, chessDerivedAt, carromDerivedAt                  H2, H3
apps/web/src/server/overlay/recent.ts        projectors boardgame.result, carrom.*, generic.score; the hook call  H2–H4
apps/web/src/server/sponsors/__tests__/undo-proof-of-play.test.ts  + carrom rows (cricket T4's harness)          H9u
```

## Conventions every task carries (restate in each dispatch)

The cricket plan's and the groups plan's "Conventions every task carries" sections apply verbatim:
- **Agents:** agent types as named per task; never set `model:`.
- **Read first:** AGENTS.md classes 1–5, 10, 19–23; `docs/superpowers/RULES.md`; `docs/superpowers/TEST-STRATEGY.md`;
  `apps/web/src/server/MODULARIZATION.md` for anything under `src/server`.
- **Scoped vitest:** `cd apps/web && npx vitest run <paths> --reporter=json --outputFile=$TMPDIR/<task>.json`. Green only
  on `numFailedTests == 0`, `numPassedTests == numTotalTests`, and every `.testResults[].name` under this worktree.
- **Lint:** `rtk proxy npx eslint <files>`, reading `✖ N problems`.
- **E2E:** one spec at a time against the `seazn-env` prod server.
- **Smoke:** `SMOKE_ONLY=streamOverlay npm run test:smoke`.
- **Sweeps** return their count, and zero checked is a fail.
- **Mutation:** mutate each added guard once and paste the killers.
- **Git:** commit trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`; never `git stash`.
- **Output cap:** "final message under 15 lines — counts per command, paths, deviations, blockers".

Additionally:
- **Expected values come from the engine.** Fold real ledgers through the module — builders from
  `components/v2/scorepad/v3/skins/__tests__/{boardgame,carrom,generic}.test.ts` and the engine generators
  (`arbitraryEvent`, `carrom.ts:1275-1342`). Read the module's own `summary()`, `naturalBreaks`, `discipline`, exported
  enums (`BoardgameMethod`, `DRAWN_METHODS`, `DECISIVE_METHODS`, `TIEBREAK_RUNGS`) and cfg defaults; never a typed table.
- **Sport registry sweep by default.** A single-sport test carries a one-line reason.
- **UI tasks** load `frontend-design`.
- **Paths** below are under `apps/web/src/` unless they start with `apps/`, `e2e/`, `docs/` or `src/` (engine).

---

## Batch E — carrom's natural breaks (engine repo; runs now, in parallel)

### Task E1: Declare carrom `board_end` (minor) and `game_end` (major)

**Agent:** `implementer` / review `reviewer` (engine fold-adjacent; a contract the app's sponsor planner reads)

**Where:** `seazn-club/seazn.club.engine`, a worktree of `~/github/seazn.club.engine` on `feat/carrom-natural-breaks`
from `origin/main` (`c1459e1` at pinning). Re-pin every line below on that base before editing.

**Files:**
- Modify `src/sports/carrom/carrom.ts`:
  - Add `naturalBreaks: carromNaturalBreaks(),` as the module literal's last property, AFTER `// Stryker restore all`
    (`:1342`) and before `};` (`:1343`).
  - At the file END add the late import `import { declareNaturalBreaks, type NaturalBreaks } from
    "../../sport/natural-breaks.ts";` and two hoisted function declarations. The late-import precedent is cricket
    (`cricket.ts:4857`, its comment `:4853`) and football (`football.ts:3562`); tennis imports at the top (`tennis.ts:9`)
    and is not one (review m1).
  - Row-neutral: `stryker-equivalent.json` keys carrom mutants by line, the highest at `:1254`, so no line at or below
    `:1342` (`// Stryker restore all`) may move; `};` itself moves down (b615c84's recipe; review m3).
- Modify `src/sport/module.ts:931-937` (doc: "Absent = … (boardgame, generic)").
- Modify `src/sport/natural-breaks.test.ts`:
  - `SPEC_SILENT` `:34` → `["boardgame","generic"]`. `SPEC_DECLARING` (`:38`) is `[...TEAM_SPORTS, ...SET_SPORTS]`
    (`:36-37`), so carrom gets its own named group — `const BOARD_SPORTS = ["carrom"] as const;` — spread into it
    (review m4).
  - The oracle comments name the sponsors spec §3.1 for "which sports" (header `:4-6`, `SPEC_SILENT`'s doc `:33`,
    `TEAM_SPORTS`' doc `:35`); re-point them to the per-sport overlay spec's R30, which rules carrom's two breaks.
  - Titles `:239`, `:250` say two silent sports and nine declaring.
  - New describe after `:632`'s block.
- Create `.changeset/carrom-natural-breaks.md` — `"@seazn-club/seazn-engine": minor`. Text: "carrom declares natural
  breaks: board_end (minor) when a board is banked and its game stays open, game_end (major) when a game closes and the
  match stays open; nothing opens on the event that ends the match. No fold, state, outcome or summary change (no
  FOLD_EPOCH raise)."

**Interfaces — Produces (engine):**
```ts
// carrom.ts, file end
function carromNaturalBreaks(): NaturalBreaks<EventEnvelope<CarromEv | CoreEv>, CarromState>;
  // declareNaturalBreaks([{ kind: "board_end", size: "minor" }, { kind: "game_end", size: "major" }], carromBreaksOpened)
function carromBreaksOpened(ev, before: CarromState, after: CarromState): readonly string[];
```
**Rule:**
- `[]` when `after.outcome !== null || after.phase !== "live"` (the match-ending event, abandon, forfeit).
- `"game_end"` when some `after.games[i].winner !== null` where `before.games[i]?.winner` was `null`. This includes a
  drawn game (`"draw"`, `tieBoard: "draw"`, `bankGame` `:345-379`) and a game closed by `carrom.game.adjust`
  (`applyAdjust` `:444-479` → `settle` `:383-387`).
- `"board_end"` when the total banked boards over `after.games` exceeds `before`'s (`applyBoard` `:399-442`).
- Return both when both hold. `declareNaturalBreaks`' P1 keeps the major.
- Read state by its declared fields only, never the event type, so a toss or an adjust that banks nothing opens nothing.

**Do NOT touch:** the fold, `summary()`, `FOLD_EPOCH` (`src/sport/fold-epoch.ts` — no state, outcome or summary moves),
the generator, other sports, `rules/carrom.md` and `DOMAIN.md` (C10).

- [ ] **Step 1: Write the failing tests** in `natural-breaks.test.ts`:
  - The registry rows above:
    - `boardgame and generic declare no naturalBreaks`, counted, `silent === 2`.
    - `exactly the spec's nine declare their breaks`.
    - The existing sweeps then run on carrom unedited: every declared kind reachable by `arbitraryEvent` + the golden
      corpus `:255-274`; `opensAt` only declared kinds and P1 `:276-293`; undo `:295`; voided `:308`; match-ending
      `:340`; decided after-state `:352`; out of play `:374`; purity `:407`.
  - `describe("natural breaks: carrom (ICF Laws 49, 56 and 57)")`:
    - `a board that leaves its game open opens board_end; a game that closes with the match open opens game_end; the
      event that ends the match opens nothing`.
      - Badminton's `categorise(playedOf(sport("carrom")).steps, …)` shape, `:640-660`.
      - Categories from the before/after STATE: game closed per `decideGame` (`:331-340`, Law 56), match decided per
        `bankGame` (Law 57).
      - Every category count > 0: "the match ends", "a game closes", "a board is banked", "anything else".
    - `an umpire adjustment that closes a game opens game_end, and one that leaves it open opens nothing`.
      - A hand ledger takes game 1 to within 2 of `cfg.gameTo` (read from `carrom.configSchema`'s defaults,
        `carrom.ts:929` — review m2 — never 25 typed).
      - `carrom.game.adjust` with `+2` closes it (asserted on the fold: `after.games[0].winner !== null`) → `["game_end"]`.
      - `−1` on an open game → `[]`.
    - `a drawn game under tieBoard "draw" opens game_end while the match stays open`. Level after `cfg.maxBoards`
      boards → `winner === "draw"`.
    - `the extra board under tieBoard "extra" opens board_end until the game closes (Law 56b)`.
    - `every prefix answers the same breaks at the same events`. The re-poll test, badminton precedent `:666-696`;
      counted ledgers > 0.
    - `board_end is minor and game_end is major — the same size game_end has in badminton and table tennis`. Read via
      `breakSizeOf` on each module; the app's "one size across sports" premise.
- [ ] **Step 2: Run; expect FAIL.**
  `npx vitest run src/sport/natural-breaks.test.ts --reporter=json --outputFile=$TMPDIR/e1.json` — the carrom rows and
  the registry rows red.
- [ ] **Step 3: Implement** the rule above (two function declarations, the late import, one property).
- [ ] **Step 4: Run, expect PASS with counts:**
  - `src/sport/natural-breaks.test.ts` and `src/sports/carrom/`.
  - The phone-closure check (`phone-subpaths.json` — `src/sport/natural-breaks.ts` is already in the closure at
    `:32`, so the set must not change).
  - The Stryker-equivalents check (`grep -a -rl "stryker-equivalent" test/ src/` for its test file).
  - `test/stryker-generator-exclusion.test.ts` — it parses carrom's generator `// Stryker disable` / `restore` pair
    (`:1275`, `:1342`), which the new property sits beside (review m5).
  - `test/stryker-sizing.test.ts`: read its drift answer for carrom's grown file — a warning on a PR, a failure on the
    weekly run — and paste it (review m5).
  - The golden/summary tests for carrom.
- [ ] **Step 5: Mutate** one at a time, then paste the killers:
  - Drop the `after.outcome !== null` guard: the "match ends" category and the registry's `:340` row die.
  - Compare `after.games[i]` with itself instead of `before`: the "game closes" category dies.
  - `>` → `>=` on the board count: "anything else" dies.
  - Return `["board_end"]` only: the adjust row dies.
- [ ] **Step 6: PR** to engine `main` with the changeset. The body states: no FOLD_EPOCH raise and why (§ fold-epoch's
  rule), the row-neutral placement, the counts, and the `Matrix rows:` line the engine `AGENTS.md` (rule 3) requires
  (review m5). Merge on the session's standing engine merge authority (the engine-release skill: never self-approve
  beyond it).

**Acceptance:**
- Carrom declares exactly the two kinds at the two sizes.
- Every category reached and counted.
- The registry sweeps green over carrom.
- No line ≤ `:1342` of `carrom.ts` moved.

### Task E2: Release the engine

**Agent:** `implementer` (runs the `engine-release` skill) / review `reviewer` on the release PR

- [ ] **Step 1:** Follow `~/.claude/skills/engine-release/SKILL.md` exactly:
  - Cut `release/<V>` locally with `pnpm changeset version`; `<V>` is the next minor, `11.2.0` if nothing else lands.
  - The PR carries only the version bump.
- [ ] **Step 2: Publish proof:** the registry shows `<V>`, tag `v<V>` exists, a GitHub Release exists. Paste all three.
- [ ] **Step 3:** Hand back `<V>` and whether `FOLD_EPOCH` moved (it must not; if it did, STOP).

**Do NOT:** run `prod.yml`; bump the app here (E3).

### Task E3: After W6's 11.x bump lands, add the carrom release's minor — and its app-side consequences (R42)

> **STATUS 2026-12-01 — Steps 1–3 and 5's code DONE BY #1337** (W6, merge `022f56f6f4`, carrom commit `a4b046755c`,
> CI 23/23, e2e 46547055001 green). Main reads `^11.2.0`. The file list below MISSED
> `server/sponsors/__tests__/sponsor-kinds.test.ts:38,103` (`DECLARED` reads `builtinModules`, 8→9); #1337 changed it.
> **Still owed by the group 3 PR:** Step 4 (visual: On stream tab with a carrom strip, built server + seeded carrom
> fixture, 1280/320/768) and Step 6 (e2e on the group 3 branch). Group 3 branches from a main at or after `022f56f6f4`.

**Agent:** `implementer` / review `reviewer` (an engine bump; the sponsor planner's input grows)

**Gate (R42):** dispatch only when W6's 10→11 bump is on `main` (every app manifest reads `^11.x`) and E2's `<V>` is
published. The major is W6's; carrom never crosses it. No 10.x backport is offered: `release.yml` publishes from the
engine's `main` only, and `main` is 11.x. (At pinning, W6's branch was still on `^10.0.4`, with no app PR open for
11.x.) If W6's bump PR is still open when `<V>` is published, send the W6 session a RECOMMENDATION (class 17) to bump
straight to `^<V>`; if it does, E3 shrinks to commit 2.

**Where:** the group 3 branch, as two commits right before H9 — not the skill's own `chore/engine-<V>` PR. The skill's
part 2 step 2 allows a bump PR only the manifest lines plus `pnpm-lock.yaml`, otherwise STOP, while this bump reds app
tests that must change with it (P13); a feature-branch minor keeps both rules true (review I12):
1. **The bump** — `~/.claude/skills/engine-release/SKILL.md` part 2, steps 2–3, alone in its commit: the manifests the
   skill's own `git grep -n '"@seazn/engine"' -- '*package.json'` finds (six at the last bump `a93f9c25bb`: root,
   `apps/web`, `packages/{reference,scheduler}`, `tools/{bench,matrix}` — count them again, never from this list), each
   set to `^<V>`, then `pnpm install`. `git show --stat` of the commit lists those manifests and `pnpm-lock.yaml` only. A
   `FOLD_EPOCH` raised in the Release's epoch report: STOP (the skill's step 3).
2. **The app consequences** — red on commit 1 alone, green after commit 2:
   - `lib/__tests__/sponsor-preview.test.ts:61,65-67` — the count and the silent list read from `builtinModules`. The
     expectation stays the spec's list: `["boardgame","generic"]`, and 9 sports.
   - `server/overlay/__tests__/recent-breaks.test.ts:176-192` — `SPEC_3_1` gains `carrom: { board_end: "minor",
     game_end: "major" }`, title `:182`.
   - `components/sponsors/break-labels.ts:7-20` — `board_end: "sponsors.onStream.break.board_end"`.
   - 4 × `dictionaries/*/ui.json` — "End of a board" beside `sponsors.onStream.break.game_end` (`ui.json:839`), then
     `npm run i18n:gen-keys`.
   - Comments: `lib/sponsor-preview.ts:21-22`, `server/overlay/recent.ts:419`.

- [ ] **Step 1: Commit 1** per the skill, with its diff check pasted.
- [ ] **Step 2: Failing tests first** — run the files above on commit 1 and record them red by name; then the edits,
  plus `recent-breaks.test.ts` › `carrom: replayDerived's breaks equal the module's opensAt on the same ledger, every
  kind reached (counted)`, folding a real carrom ledger (the pad skin test's builder).
- [ ] **Step 3: Run** the scoped files and `components/sponsors/__tests__/{report-view,on-stream-tab}.test.tsx`,
  `lib/__tests__/{sponsor-plan,sponsor-moment-id}.test.ts`, `server/overlay/__tests__/load-sponsor-plan.test.ts` — PASS
  with counts.
- [ ] **Step 4: Visual.** The org's On stream tab with a carrom division shows a carrom strip with a break count, at
  1280/320/768 (not `/admin`); `:8765`.
- [ ] **Step 5: Docs.** Run the `docs-follow-product` skill: `grep -a -ri 'break\|carrom' apps/web/content/help/sharing
  apps/web/content/blog`. Update any page that says which sports air sponsors in a break, or give a PR-body line saying
  why it is unaffected. The group 3 PR body carries the skill's `Matrix rows: none — engine bump to <V>, rows ride the
  engine release` line.
- [ ] **Step 6: The skill's gate on this branch:** `gh workflow run e2e.yml --ref feat/per-sport-overlay-g3` — the full
  workflow, every job; a red counts as known only if `main`'s latest run has the same test red. Never edit a smoke, e2e
  or walkthrough spec to make a bump pass. No merge here — the bump merges with the group 3 PR. Never `prod.yml`.

**Acceptance:**
- Commit 1 is manifests + lockfile only; `FOLD_EPOCH` unmoved.
- Carrom breaks reach `replayDerived` and the planner.
- Every break kind has a label.
- The silent list is two.
- The e2e workflow green on the branch, known reds matched by test name.

---

## Batch H0 — match-screen mocks (runs beside Batch A)

### Task H0: Match-screen mocks for group 3, then the OWNER SIGN-OFF gate

**Status: DONE — signed off (R59, owner 2026-11-30, "All Group are ok, apply rec"; spec `c933be7724`).** The page is
`~/seazn-artifacts/2026-11-30_overlay-g3-match-screens_g3m30b2/index.html` (`g3m30b2`, 52 frames). Riders that bind H8
and H11: (e) chess shows no match timer; (f) end cards are centred; (g) no title banner after Result and no next fixture
where no data exists; (h) codes as drawn (R49/R51). The steps below are kept as the record of what was built.

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Files:** Create `~/seazn-artifacts/2026-11-30_overlay-g3-match-screens_<6-char id>/index.html` (one page, three
sports) and serve it on the local sign-off server (`:8765`). Nothing in the repo; no PNGs committed.

**Do NOT touch:** the repo, `g3o29e05`, the cricket and groups match-screen mocks.

- [ ] **Step 1: Read the format** — `cms29c01/v2.html`:
  - Sections, captions, "(new data)" marking, per-screen checks, the summary table.
  - The 5 % title-safe toggle and the 32/24 px insets; Barlow Condensed; the house plate.
  - `g3o29e05`'s option A box per sport, at canvas 1920×1080.
- [ ] **Step 2: Draw, per sport (3), with the design mock's names and its stress names:**
  - **Starting soon (A).**
    - Stage pill; both sides (chess and carrom singles as player names; generic team tiles with names per R51 and kit bars).
    - Countdown from `scheduledAtMs` (cricket T5): "STARTING SOON" without a start, "STARTING SHORTLY" at 0.
    - Chess shows board and the static control label when set (R47); carrom shows "BEST OF 3 · FIRST TO 25" (H3's
      `carrom` facts).
    - The sponsor carousel (title, gold, silver, partner).
    - Two backdrops: solid (compositor) and see-through (phone/OBS, R20).
  - **Toss (B), carrom only.** A card raised from the box: "{side} BREAKS FIRST" (`carromToss`, `overlay.toss.breaksFirst`
    `public.json:794`), white coin on the breaker, no timer (K4).
  - **Result (A).**
    - Chess C7/C8: sentence, METHOD, WHITE, CONTROL; the tie-break sentence (new `overlay.result.*` copy, P19).
    - Carrom K10: games per column, QUEENS.
    - Generic G7: `score` vs `win_loss` (the sentence alone for `win_loss`, new `overlay.result.won`, P19).
  - **Stream ended (A):** decided (the result), undecided ("MATCH NOT FINISHED" + the score as it stands, compositor
    only), abandoned / no result. No farewell copy.
  - **Reconnecting (A):** both R28 wordings (reworded by R63 after sign-off; cricket T2 owns the copy); the box keeps
    the last known score; the carousel.
  - No chess frame carries a clock, online or OTB (R41).
  - Mark anything not on the wire as "(new data)". After H2–H4 nothing should need it.
- [ ] **Step 3: Checks block per screen** (as `cms29c01`) and a summary table per sport × screen.
- [ ] **Step 4: Self-check in a browser at 1920×1080.** Every frame renders, nothing overflows with the stress names,
  and the screenshots differ per frame (class 10).
- [ ] **Step 5: Hand back** the path and the `:8765` URL.

  **OWNER SIGN-OFF GATE — passed (R59, 2026-11-30):** every sport × screen signed off on `g3m30b2`, with R59's riders
  (e)–(h). H11 may dispatch.

**Acceptance:**
- 3 sports × 5 screens, with toss for carrom only and both backdrops where R20 applies — all present and distinct.
- The reviewer confirms each against R16/R20/R28/R41/R47 and the "(new data)" marks.
- Owner verdicts recorded — met (R59).

---

## Batch A — seam, data, producers (Opus)

### Task H1: Seam — outcome moments per design, and the drawn slab

**Agent:** `implementer` / review `reviewer`

**Files:**
- Modify:
  - `components/overlay/designs/types.ts`: G1's `OutcomeMoment = "matchWon"` widens to `"matchWon" | "matchDrawn"`.
    `SportDesign.outcomeMoments` and every existing design's list are G1's (groups C14: `[]` on the legacy bug and
    cricket, `["matchWon"]` on `clockGoalDesign` and `setDesign`; its G1 Files, groups round 5 `:575-579`) and stay as
    G1 merged them — H1 edits none of them.
  - `lib/overlay-incoming.ts`: `StageIncomingInput.outcomeMoments` and the `"matchWon"` gate are G3's (groups
    `:1244-1247`; re-pin by `matchWonMoment`). H1 adds the `"matchDrawn"` arm beside it: `matchDrawnMoment` is called
    only when the design lists `"matchDrawn"`. The callers already pass the design's list (G3).
  - `lib/overlay-moments.ts`: `graphic` (`:53`) + `"matchDrawn"`.
  - 4 × `public.json` + gen-keys.
- Create: `lib/overlay-match-drawn.ts`; tests `lib/__tests__/overlay-match-drawn.test.ts` and
  `components/overlay/__tests__/outcome-moments.test.ts`; extend `__tests__/design-contract.test.tsx`.

**Interfaces — Consumes (the groups plan as merged — re-pin each name there, never at a plan round):** G2's
`OverlayLiveData.decidedSeq`; G3's `matchWonMoment({ live, baselineSeq, msg })`, the sport-event test it applies to
the deciding event (exported for reuse if G3 kept it private — a move, never a copy), `MATCH_WON_HOLD_MS`, and the mount
baseline `use-moment-queue.ts` captures once (`live.lastSeq` at mount).

**Interfaces — Produces:**
```ts
export type OutcomeMoment = "matchWon" | "matchDrawn";
// SportDesign.outcomeMoments: readonly OutcomeMoment[] is G1's field, unchanged; only the union widens
export function matchDrawnMoment(a: { live: OverlayLiveData; baselineSeq: number; msg: OverlayMsg }): OverlayMoment | null;
  // G3's matchWonMoment contract for a draw (review C1; groups review M14): a moment iff live.decidedSeq is a number >
  // baselineSeq AND live.outcome?.kind === "draw" AND the deciding event is a sport event (G3's test) — so a core.abandon
  // under abandonPolicy "share" (carrom.ts:512; generic.ts:682-691), a core.forfeit and a double walkover never air
  // DRAW. seq = live.decidedSeq; kind "matchDrawn" (id `${decidedSeq}:matchDrawn`, momentIdOf, moment-queue.ts:133);
  // graphic "matchDrawn"; headline msg("overlay.moment.draw"); tone "caution"; holdMs MATCH_WON_HOLD_MS.
  // Keyed on the DECIDING seq — never lastSeq, which every core.* append moves, and never a mount boolean.
  // R56: when the deciding event is a replacement (a Correct, R55), the seq is the ORIGINAL's, through T3's mapping
  // exactly as G3's matchWonMoment applies it as merged (re-pin by name) — so a corrected draw never re-airs DRAW.
```
New key: `overlay.moment.draw` "DRAW".

**Do NOT touch:** the planner, `server/**` (bar the seam test's call), the sequencer's rules, `MomentRule`'s context
(the chess fallback reads `derived.resultHeadline`, H2 — review m13), any design's drawing.

- [ ] **Step 1: The characterisation oracle, in its own commit BEFORE any H1 change** (review m18).
  `outcome-moments.test.ts`: for every design in `DESIGN_BY_SPORT` plus `LEGACY_BUG_DESIGN` (counted > 0), the outcome
  moments the UNMODIFIED staging stages on four cases — a decided win reaching the page after mount; the same decided
  at mount; a draw; the deciding event voided — run against today's code and committed with the lists it produced.
  Then, in the H1 commit:
  - `a design with outcomeMoments [] stages neither`;
  - `["matchWon","matchDrawn"] stages the draw too`;
  - `one end moment per decided ledger` — for each registry sport with a design (counted), fold a real ledger to a
    decided win and to a draw where the sport allows one. Count end moments staged by outcome producers plus the
    sport's own end rules: exactly 1 for a win, ≤ 1 for a draw, for every sport on its own design. Chess, carrom and
    generic map to the legacy bug until H6–H8, whose list is `[]` (groups C14), and at H1 none has an end rule yet, so
    for them the row RECORDS the count by name — win 0, draw 0 — and H5 and each switch step move it (review-3 I3).
  - `overlay-match-drawn.test.ts`:
    - **Empty case first:** undecided → null.
    - A draw decided after mount → one, id `${decidedSeq}:matchDrawn`; re-sent → the same id; decided at mount
      (baseline ≥ `decidedSeq`) → null.
    - **R56 (gated on R55, Sequencing 1):** the drawing event Corrected (one request, its `replaces_event_id` asserted)
      → the same id as before the Correct, never `${replacement seq}:matchDrawn`. Pair: taken back and re-recorded (no
      link) → the new seq's id. Mutant: the mapping skipped for DRAW → the Correct row dies.
    - **R58 (gated):** the deciding event Corrected so the outcome changes KIND — a win to a draw (MATCH WON → DRAW) and
      a draw to a win — through the reducer: on air → the face swaps within the same hold, no second `hold`; finished →
      nothing airs; queued → once, as the new kind. A sport whose pad offers no such Correct is named and counted
      unreachable, never forced. Mutant: the kind+rootSeq mutant (identity keyed by kind and root — the cricket plan
      round 14's reading) → the finished row dies (the new kind airs).
    - A later `core.*` append on the decided fixture (a `core.note`, or whatever `core.*` the engine accepts there —
      read from its refusals, never assumed): `lastSeq` moves, `decidedSeq` does not → the same id, and no second
      `hold` through the reducer (C1's first defect).
    - Mounted decided, the deciding event voided, decided again as a draw → one (M14; C1's second defect).
    - A shared abandon — carrom and generic, each with `abandonPolicy: "share"` valid under its own cfg schema
      (carrom's needs `tieBoard: "draw"`, `carrom.ts:95-98`; generic's `allowDraws: true`, `generic.ts:57-60`) —
      `outcome.kind === "draw"` decided by `core.abandon` →
      null (C1's third defect, P20); `core.forfeit` → null; `double_walkover` → null; a win → null.
    - **R40 (unit half; the real path is H8u):** through `momentQueueReducer`, every `sync` carrying the `read` that
      T3's `stageRead(d, sportKey)` builds from the SAME snapshot its list came from — never a literal `MomentRead`
      that disagrees with the list. DRAW is LEDGER-keyed (`${decidedSeq}:matchDrawn`, no `retractBy`, source
      `"window"`): drawn → on air → the deciding event voided (`decidedSeq` → null on a window-known read) → pulled and
      kept in `seen` (rule 1); re-drawn at a new `decidedSeq` → a new id, airs once. A read with `fellBack: ["window"]`
      while it is on air → not pulled; it holds (rule 3). Positive pair: no void → it holds `MATCH_WON_HOLD_MS`.
    - T3's moment-source sweep (`position-producers.test.ts`) gains `matchDrawnMoment`: no `retractBy`, `source` absent
      (`"window"`), each asserted; the sweep's count rises by 1, derived from the producer list (as G3's
      `matchWonMoment` did).
  - `design-contract.test.tsx`: every design declares `outcomeMoments`, and a design listing `"matchDrawn"` renders
    `graphic "matchDrawn"` without throwing.
- [ ] **Step 2: Run; expect FAIL** on the H1 rows (the oracle passes: it is today's code).
- [ ] **Step 3: Implement.**
  - The staging calls each producer only when its name is in the design's `outcomeMoments`.
  - Existing designs get the list that reproduces G3's staging, read from the committed oracle — never assumed.
- [ ] **Step 4: Run** Step 1 files + `lib/__tests__/overlay-{match-won,incoming,moments*}.test.ts`,
  `moment-queue*.test.ts`, `overlay-dict-coverage.test.ts`, `design-lookup.test.ts`,
  `server/sponsors/__tests__/seam.test.ts` — PASS with counts.
- [ ] **Step 5: Mutate** one at a time, then paste the killers:
  - Ignore `outcomeMoments`, staging both for every design: the characterisation rows die.
  - `> baselineSeq` → `>=`: the decided-at-mount row dies.
  - Key on `live.lastSeq` instead of `decidedSeq`: the later-`core.*` row dies.
  - Drop the sport-event test: the shared-abandon row dies.
- [ ] **Step 6:** smoke `streamOverlay`; commit.

**Acceptance:**
- Every existing design stages exactly what it staged before, counted against the committed oracle.
- The drawn producer is keyed on `decidedSeq`, baseline-guarded, and never fires for a shared abandon.

### Task H2: Chess data on the wire (R18), the chess strip, and the per-event hook

**Agent:** `implementer` / review `reviewer` (a wire contract; a cache shape; a privacy floor)

**Engine vs wire (pinned; the task's premise list — re-verify each row first):**

| Fact | Engine `v10.0.4` | Overlay wire at `2a82af37e2` | Action |
|---|---|---|---|
| Colour of the home player | `state.colorOfHome` "W"/"B"/null (`boardgame.ts:270`) → `detail.colorOfHome` (`:1019`) | ON, not read (`overlay-model.ts:6-7`) | read via `chessFactsOf` |
| Board number | `BoardgamePairing.board` → `detail.board` (`:1024`), only once a pairing card exists | ON, not read | read |
| Method | `detail.method` (`:1017`); `outcome.method` on a win (`:387`, `tiebreak_<rung>` `:507,518`) | ON, not read | read |
| Tie-break | `detail.tiebreak {rung?, score?}` (`:288`, `:1027`) | ON, not read (score read at `overlay-model.ts:691`) | read |
| Time control, family | `cfg.clock {base, increment?, delay?}` seconds (`:114-120`), `cfg.variant` (`:76`) | MISSING | `OverlayLiveData.chess` |
| Result as an event | `boardgame.result {winner?, method?, moves?, winnerPerson?}` (`:169-208`) | empty payload (absent from `RECENT_PROJECT`, `recent.ts:148-161`) | projector |
| The score text a result leaves | `summary().headline` after the event ("1 — 0"); `replayDerived` already computes it per event (`summarise()`, `recent.ts:467,515`) | MISSING per event | `derived.resultHeadline` |
| Person ids | `detail.players`, `detail.winnerPerson` (`:1023,1026`) | ON, raw (P4) | STRIP — a row in G2's keyed table `stripSummaryPersonIds` |

**Files:**
- Create:
  - `lib/overlay-board-facts.ts` (`chessFactsOf`, `timeControlText`) — pure; imports nothing under `@/server`.
  - `server/overlay/board-derived.ts` (`DERIVED_BY_SPORT`, `chessDerivedAt`) — a strategy table keyed by sport, not an
    if-chain.
  - Tests `lib/__tests__/overlay-board-facts.test.ts`, `server/overlay/__tests__/{board-derived,recent-group3}.test.ts`.
- Modify:
  - G2's strip table (`server/overlay/summary-persons.ts`: `SUMMARY_PERSON_PATHS`, `stripSummaryPersonIds(sportKey,
    summary)`; re-pin its file and its test file by symbol) — H2 REPLACES the `boardgame` row's
    `{ owedTo: "group-3 H2" }` with `{ paths: [{ drop: "players" }, { drop: "winnerPerson" }] }` (re-read the shapes of
    `detail.players` and `detail.winnerPerson` first, `boardgame.ts:1023,1026`), and its test gains the boardgame rows.
    G2's red pin for boardgame FLIPS to green and the owed count drops by one; never a skip. One table, one sweep
    (review-2 I5).
  - `server/overlay/recent.ts`: `RECENT_PROJECT` (`:148-161`) and ONE call into `DERIVED_BY_SPORT[sportKey]` in
    `replayDerived`'s per-event loop, beside the `before`/`state` pair (`:498`) and the per-event summary (`:515`).
  - `lib/overlay-recent-types.ts` (`RecentPayload` `:35-66`: `method?: string`; reuse G2's `outcome?: string` with
    `"win" | "draw"`; `RecentDerived` + `resultHeadline`).
  - `server/overlay/load.ts`: the fold keys `-v7` → `-v8` (G2's successors of `:147-148`).
  - `server/overlay/project.ts:208-253` (`chess` from `folded.state.cfg`; `controlKey` from `findTimeControl`,
    `server/external-play/time-controls.ts:82`).
  - `components/public-site/live-score-data.ts` (re-pin the overlay fields block); `server/api-v1/openapi.ts`;
    `server/overlay/gallery-snapshots.ts` (sample values); the key ledger `public-not-found-uncached.test.ts`.
  - `components/overlay/designs/__tests__/import-boundary.test.ts` (cricket T1 Step 8a): one level deeper — every
    `@/lib/*` module a design file imports is itself free of the refused set (files and specifiers counted; zero
    fails). This is what keeps `lib/overlay-board-facts.ts` from pulling the time-control catalogue into the client
    bundle (review m8).

**Interfaces — Produces:**
```ts
// OverlayLiveData +
chess?: { variant: "classical" | "rapid" | "blitz"; control: { base: number; increment?: number; delay?: number } | null;
  controlKey: string | null } | null;
  // boardgame only, off the cached folded.state.cfg at project time (no cache-shape change). `control` is cfg.clock,
  // renamed on the wire because it is a time control, never a clock (R41/R47; review-2 m8). controlKey =
  // findTimeControl(cfg.clock)?.key ("10+5") or null, computed on the server (C8)
// RecentDerived +
resultHeadline?: string;  // boardgame.result only: summary().headline after THIS event — event-accurate, unlike a
                          // page-global headline (review m13)
export type DerivedHook = (a: { ev: EventEnvelope; before: unknown; after: unknown; summary: ScoreSummary }) => Partial<RecentDerived>;
export const DERIVED_BY_SPORT: Readonly<Record<string, DerivedHook>>;   // boardgame here; carrom in H3
export function chessDerivedAt(a: Parameters<DerivedHook>[0]): Pick<RecentDerived, "resultHeadline">;  // {} for any other event
// G2's table, row "boardgame": stripSummaryPersonIds("boardgame", s) deletes detail.players and detail.winnerPerson
export function chessFactsOf(summary: ScoreSummary | null, outcome: OverlayLiveData["outcome"]): {
  colourOfHome: "W" | "B" | null; board: number | null; method: string | null;
  tiebreak: { rung: TiebreakRung | null; score: string | null } | null; tiebreakDecided: boolean };
  // defensive reads of detail (unknown shape → null), never a throw on air
export function timeControlText(chess: OverlayLiveData["chess"], msg: OverlayMsg): string | null;
  // C8: controlKey, else {min}+{inc} from seconds, a delay through overlay.chess.delay; null without a control
// RecentPayload on "boardgame.result": side (winner, via sideOf), method, outcome "win" | "draw" — the engine's own rule
//   (decideResult, boardgame.ts:344-389): a named winner → "win"; no winner → "draw" (incl. a drawn game sent to the
//   tie-break), EXCEPT method "double_forfeit" → no outcome (a double walkover). winnerPerson is never read.
```

**Do NOT touch:** designs, `MOMENT_RULES` (H5), the engine.

- [ ] **Step 1: Write the failing tests** — real boardgame ledgers folded through the module, expected values from its
  `summary()` and exported enums:
  - G2's strip test, boardgame rows: **empty case first** — a boardgame summary with no `detail` → unchanged. A ledger
    with a pairing card naming both players and a result naming `winnerPerson` → every seeded person id (counted > 0)
    absent from `JSON.stringify` of the live data through G2's real projector on both doors; the stripped summary
    equals the original minus exactly `players` and `winnerPerson`, every other detail key deep-equal. G2's registry
    sweep now counts boardgame as covered (its "owed to group 3" pin flipped, if G2 had one).
  - `board-derived.test.ts`: **empty case first** — any non-boardgame sport → `{}`; `boardgame.pairing` → `{}`. A
    `boardgame.result` → `resultHeadline` equal to `summary().headline` of the fold through that event, counted over
    generator ledgers. **Event-accuracy pair:** a drawn result followed by `boardgame.tiebreak` — the result's
    `resultHeadline` is the headline after the RESULT, which differs from the final (post-tie-break) headline.
  - `overlay-board-facts.test.ts`:
    - `chessFactsOf` per state reached by real ledgers: pairing card with White home / Black home; colours off
      (`colors: false` → null); no pairing → board null; a checkmate; each of `DRAWN_METHODS` (counted against the
      export); tie-break pending (`{}` → rung null) and decided per `TIEBREAK_RUNGS` member (counted); garbage `detail`
      → all null.
    - `timeControlText`: a `controlKey` → it (every `SHIP1_TIME_CONTROLS` entry, served through `projectOverlayLiveData`
      so the key is the server's); `{base: 5400, increment: 30}` with no key → "90+30"; a delay → the delay key; null →
      null.
  - `recent-group3.test.ts` (chess part):
    - The `boardgame.result` projector on a win, on each drawn method and on a drawn game sent to the tie-break. The
      expected `outcome` is read off the FOLDED state after the event: `outcome.kind` "win" → "win"; "draw" or phase
      `tiebreak` → "draw". It is never derived from the method lists.
    - Forfeit and double forfeit (`boardgame.result{forfeit|double_forfeit}`) are legacy-only — the append guard
      refuses them on write (`server/engine-db/append-event.ts:213-219`, P21) — so their rows fold hand ledgers or the
      golden corpus through the module, never the DB rig: double forfeit → `outcome` absent. A live chess forfeit is
      `core.forfeit` (an award), which no projector sees.
    - `winnerPerson` never appears in the payload, and `personIdsIn` returns `[]` for a boardgame window (run through
      the real projectors, `recent.ts:214-224`).
  - DB-gated `load.test.ts` rows:
    - A seeded boardgame fixture carries `chess.variant`/`control`/`controlKey` equal to the division cfg and the
      catalogue's own answer, and its served summary has no `players`/`winnerPerson`.
    - Both doors agree; the key is `-v8`.
    - A generic fixture carries no `chess`.
  - `import-boundary.test.ts`: the one-level rows, counted.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Read `MODULARIZATION.md` first. New logic goes in the new files; `recent.ts` gains only the
  projector and the one hook call.
- [ ] **Step 4: Run** Step 1 files + `server/overlay/__tests__/*`, `lib/__tests__/overlay-model*.test.ts`,
  `page-relay.test.ts`, `public-not-found-uncached.test.ts` — PASS with counts.
- [ ] **Step 5: Mutate**, then paste the killers:
  - The boardgame row leaves `winnerPerson`: the boardgame strip rows die.
  - The boardgame row deleted from G2's table: G2's registry sweep dies (a sport missing from the table).
  - `chessFactsOf` reads `colorOfHome` as home=Black: the Black-home row dies.
  - The `double_forfeit` exclusion dropped (it reads as a draw): the double-forfeit row dies.
  - `resultHeadline` from the final summary instead of the event's: the event-accuracy row dies.
  - The cache key left at `-v7`: the ledger test dies.
  - `import { findTimeControl } from "@/server/external-play/time-controls"` added to `lib/overlay-board-facts.ts`: the
    one-level scan dies.
- [ ] **Step 6:** `npm run openapi:gen` clean; smoke `streamOverlay`. Ledger line: "`chess`, `boardgame.result` payload,
  `derived.resultHeadline`: consumers owed to H5/H8" (class 1). Commit.

**Acceptance:**
- No chess person id on the wire, through G2's one keyed table and its sweep.
- Every read fact equals the engine's on a real fold; `resultHeadline` is the event's own.
- Both doors agree; key `-v8`; the design-side helpers are server-free, scanned.

### Task H3: Carrom data on the wire (R18)

**Agent:** `implementer` / review `reviewer` (a wire contract, a cache shape, a privacy floor)

**Engine vs wire:**

| Fact | Engine `v10.0.4` | Overlay wire | Action |
|---|---|---|---|
| Finished games, live game points | `detail.games[] {score, winner, boards[]}` (`carrom.ts:1040-1054`); perSide `"1 (14)"` (`:1022-1026`) | ON, read as two numbers only (`overlay-model.ts:664-678`) | read via `carromFactsOf` |
| Current breaker side | `detail.breaker`, live only (`:1027-1031,1056`) | ON, not read | read |
| Toss | `carromToss.firstBreakSide` (`project.ts:247-248`, `overlay-toss.ts:10-13`) | ON (the fact); no toss MOMENT is staged for carrom at Stage A (P24) | none here — the card's moment is G1's sport-generic producer (groups round 3), drawn by H6 |
| Target, board cap, best of | `cfg.gameTo` `:64`, `maxBoards` `:65`, `bestOf` `:66`; presets `icf` / `club-29` `:935-941` | MISSING | `OverlayLiveData.carrom` |
| A board's points and queen | `CarromBoardRecord {winner, points, queenTo, queenScored, breaker}` (`:203-213`) — points include the capped queen bonus (`queenCapAt` `:72`) | empty payload (`carrom.board.summary` absent from `RECENT_PROJECT`) | `derived.carromBoard` (state diff) |
| A game closed | `bankGame` `:345-379` (incl. a drawn game) | none (P10) | `derived.carromGame` |
| Adjustment | `CarromGameAdjust {entrantId, delta, reason, person?, offendingEntrantId?}` (`:141-159`); offender resolution `discipline.extractCards` (`:1215-1265`, P12's four steps) | empty payload | projector |
| Queen coverer's name | event `queenBy` (`:135`) | MISSING (id only, in detail) | `person` on the board projector, consent-resolved |
| Person ids in detail | `breakerPerson`, `queenPerson` (`:1051-1052`), `penalties[].person` (`:1058`) | ON, raw (P4) | STRIP — a row in G2's keyed table `stripSummaryPersonIds` |

**Files:**
- Create: tests `server/overlay/__tests__/carrom-derived.test.ts`; rows in `recent-group3.test.ts`,
  `overlay-board-facts.test.ts`, G2's strip test, `board-derived.test.ts`.
- Modify:
  - `server/overlay/board-derived.ts` (H2): `carromDerivedAt` and the carrom entry of `DERIVED_BY_SPORT`.
  - G2's strip table (`summary-persons.ts`): the `carrom` row's `{ owedTo: "group-3 H3" }` becomes paths, and G2's red
    pin for carrom flips to green (H2's rule). `penalties[].person` is one level (`{ list: "penalties", keys: ["person"]
    }`); the board keys are TWO (`games[].boards[].{breakerPerson, queenPerson}`), which G2's `PersonPath` (one list
    level, groups plan round 5 `:855-857`) cannot express (P27). **Ownership (groups review-3 M1, groups round 6
    `e096cd4498`): G2 OWNS the one recursive member (`{ list: string; each: PersonPath }`) and its walker row; H3 only
    USES it — H3 edits no `PersonPath` type and no walker code.** The semantics G2 lands are these. Its base
    object: `each` applies to each element of `<base>[list]`, so the walker's base generalises from `detail` to "the
    current object" — `{ list: "games", each: { list: "boards", keys: ["breakerPerson", "queenPerson"] } }` deletes
    `detail.games[i].boards[j].<key>`. A non-array `<base>[list]` or a non-object element is skipped and counted.
  - **The `owedTo` fail-open goes (review-3 m3).** With H2's and H3's rows replaced, `PersonRow` narrows to `{ paths }`:
    H3 deletes the `owedTo` member, its pass-through branch (groups round 5 `:858`, `:895-896`) and G2's red-pin
    scaffolding (the owed count), so the table admits only `paths`, and a missing row still fails closed. No test
    proves the member gone (owner 2026-11-30: no removal guard tests); the carrom and boardgame strip rows above are
    the proof that the paths work.
  - `server/overlay/recent.ts`: the carrom projectors.
  - `lib/overlay-recent-types.ts`: `RecentPayload` `delta?`, `reason?`, `offender?`; `RecentDerived` + the two fields.
  - `lib/overlay-board-facts.ts`: `carromFactsOf`.
  - `server/overlay/load.ts`: `overlayPersonOf` ids via the real projectors only. The fold key stays `-v8` (H2's bump,
    this PR).
  - `server/overlay/project.ts`; `live-score-data.ts`; `openapi.ts`; `gallery-snapshots.ts`.

**Interfaces — Produces:**
```ts
// OverlayLiveData +
carrom?: { gameTo: number; maxBoards: number; bestOf: number } | null;   // carrom only, from folded.state.cfg
// RecentDerived +
carromBoard?: { game: number; board: number; side: 0 | 1; points: number; queenScored: boolean };
  // 1-based, the board banked by this event: `game` = the index of the game whose boards gained it (never
  // games.length after a closer, which bankGame has already advanced), `board` = that game's boards.length right after
  // it banks (the headline). BOARD n's id is carromBoardKey(game, board) (H5; R52, C14, P26)
carromGame?: { game: number; result: 0 | 1 | "draw"; score: [number, number]; games: [number, number]; matchOver: boolean };
  // the game this event closed; games = games won per side after it (a drawn game counts for neither) — C13's tally
// RecentPayload on "carrom.board.summary": side (winner), person (queenBy, consent-resolved; absent when unresolved)
// RecentPayload on "carrom.game.adjust": side (entrantId: the score that moved), delta, reason,
//   offender (0 | 1: offendingEntrantId → delta < 0 ? entrantId : the OTHER side, from the fixture's sides — P12),
//   person (adjust.person, consent-resolved)
export function carromDerivedAt(a: Parameters<DerivedHook>[0]): Pick<RecentDerived, "carromBoard" | "carromGame">;
  // reads CarromState by its declared fields defensively; {} for anything else
// G2's table, row "carrom" (replacing its owedTo): stripSummaryPersonIds("carrom", s) deletes breakerPerson and
//   queenPerson from detail.games[].boards[] (a two-level path, P27) and person from detail.penalties[]; every board
//   entry survives, so carromBoardPositionOf (H5) still reads them
export function carromFactsOf(summary: ScoreSummary | null, live: OverlayLiveData): {
  games: { home: number; away: number; winner: 0 | 1 | "draw" | null }[];   // finished games, ledger order
  live: { home: number; away: number } | null;                              // the open game, null when decided
  game: number; board: number; extraBoard: boolean;                         // header (C11); board = boards banked + 1
  breaker: 0 | 1 | null; queens: [number, number] };                        // boards whose queen counted, per side (K10)
```

**Do NOT touch:** designs, `MOMENT_RULES` (H5), the planner, the engine.

- [ ] **Step 1: Write the failing tests** (real carrom ledgers — pad skin builder and `arbitraryEvent`; expected values
  from the folded state and `summary()`):
  - `carrom-derived.test.ts`:
    - **Empty case first:** a toss → `{}`; `core.start` → `{}`.
    - A board leaving the game open → `carromBoard` equal to the new `CarromBoardRecord` (`points`, `queenScored`
      read from the fold), no `carromGame`.
    - **The game and the board (R52, P26):** for every board-banking event over generator ledgers (counted > 0, with
      at least one ledger crossing a game boundary, counted), `{game, board}` equals the engine's own
      `summary().detail.games` folded through that event: the game whose `boards` grew, and its `boards.length`. Game
      2's first board is `{game: 2, board: 1}`; the board that closes game 1 is `{game: 1, board: <its last>}` although
      the fold already shows game 2 open. A Correct's re-append (the original voided) re-derives the original's pair.
    - The board that closes game 1 → both, `matchOver: false`, `score` equal to `after.games[0].score`, `games` equal to
      a count of `after.games[].winner` per side.
    - An adjustment closing a game → `carromGame` only.
    - A drawn game (`tieBoard: "draw"`) → `result: "draw"`, `games` unchanged by it.
    - The match-deciding board → `matchOver: true`.
    - A voided board (`core.void`) → its seq leaves the window and no `derived` remains for it.
    - The club-29 queen-cap board (winner at `queenCapAt` → `queenScored: false`, from the cfg preset).
    - Counted over generator ledgers: for every event, `carromBoard.points` equals the engine record's.
  - `recent-group3.test.ts` (carrom part):
    - **The offender against the engine (review I13).** On ledgers that name BOTH entrants anywhere (the engine's
      `entrantIdsIn`, `carrom.ts:638-660`), the adjust projector's `offender` equals the side of
      `carrom.discipline.extractCards(ledger)`'s `entrantSide` for the same `eventId`, swept over generator ledgers
      (counted > 0, branches 1–3 each reached and counted). Ledgers naming fewer than two are EXCLUDED from the
      equality and counted (reported, > 0 reached by a hand ledger: a lone `carrom.game.adjust` with `delta > 0` and no
      `offendingEntrantId`); on them the projector's own rule is asserted against the fixture: the offender is the side
      that is not `entrantId` (the engine's step 4 would report `entrantId` — the overlay must not copy it).
    - `person` present iff the recorded `adjust.person` resolves under consent.
    - The board projector's `person` is the queen coverer and never the breaker.
    - `personIdsIn` over a carrom window contains every `queenBy` and adjust `person`, and NO `breaker` id.
  - G2's strip test, carrom rows: no `breakerPerson`/`queenPerson`/penalty `person` survives on either door, every other
    detail key deep-equal and every board entry kept (counted over generator ledgers); G2's registry sweep counts carrom
    as covered, so after H3 its "owed to group 3" count is 0.
  - `overlay-board-facts.test.ts`: `carromFactsOf` against `summary()` at each state above; the extra board past
    `maxBoards` under `tieBoard: "extra"` → `extraBoard: true`; queens per side equal to a count over `detail.games[]
    .boards[]` of `queenScored && queenTo === side`.
  - DB-gated `load.test.ts`: carrom fixture with a queen board and a foul — `carrom` facts equal the cfg; the queen
    coverer named when consented, absent when withheld; no raw id anywhere in the response (`JSON.stringify` scan of
    every person id seeded); both doors agree; the key is `-v8`.
- [ ] **Step 2: Run; expect FAIL.**
- [ ] **Step 3: Implement.** Read `MODULARIZATION.md`; `recent.ts` stays under the split threshold (new logic in
  `board-derived.ts`).
- [ ] **Step 4: Run** Step 1 files + `server/overlay/__tests__/*`, `public-not-found-uncached.test.ts`,
  `page-relay.test.ts` — PASS with counts.
- [ ] **Step 5: Mutate**, then paste the killers:
  - `offender` without the `delta < 0` branch: the branch-2 rows die.
  - `offender` copying the engine's step 4 (`entrantId` when the ledger names one entrant): the fixture-side row dies.
  - `carromGame` when the game was already closed before (compare `after` with itself): the "no carromGame on a board
    that leaves it open" row dies.
  - `games` counting a drawn game for one side: the drawn-game row dies.
  - The breaker id added to the board projector: the `personIdsIn` row dies.
  - The carrom row leaves `queenPerson`: the carrom strip rows die.
  - `game` read as `detail.games.length` after the event: the closer row dies (it reads game 2).
  - `board` counted over the match (Σ `boards.length`): game 2's first-board row dies.
- [ ] **Step 6:** openapi gen; smoke `streamOverlay`. Ledger line: "`carrom`, `derived.carrom*`, carrom payloads:
  consumers owed to H5/H6". Commit.

**Acceptance:**
- Every carrom fact equals the engine's on a real fold, counted.
- The offender matches the engine's own projection wherever the engine can resolve it, and the fixture elsewhere,
  both counted.
- No carrom person id is on the wire except a consented queen coverer's name.

### Task H4: Generic data on the wire (R18)

**Agent:** `implementer` / review `reviewer`

**Engine vs wire:**
- `GenericScore {by, points ≠ 0, person?}` (`generic.ts:79-87`) rides with an empty payload → projector.
- The tally and result lines (`sideLine` `:248-269`) are ON.
- `GenericResult` (`:65-70`) is carried by the decided `outcome` (H1's producers), so no projector is needed.

**Files:** Modify `server/overlay/recent.ts` (`RECENT_PROJECT`), `lib/overlay-recent-types.ts` (`points?: number`),
`openapi.ts`; rows in `recent-group3.test.ts`; the DB-gated `_relay-overlay-rig.ts` generic league
(`server/overlay/__tests__/_relay-overlay-rig.ts:43`) gains one press.

**Interfaces — Produces:** `RecentPayload` on `"generic.score"`: `side` (`by`), `points` (signed, as recorded),
`person` (consent-resolved).

- [ ] **Step 1: Failing tests** in `recent-group3.test.ts`:
  - A press of +3 credited to a consented person → `{side, points: 3, person}`.
  - A −2 correction → `points: -2` (H5 draws nothing for it).
  - A withheld person → absent. A `person` string that is not a seeded lineup person → absent (generic's `person` is a
    free string, `generic.ts:79-87`; only a resolved, consented person is named).
  - `personIdsIn` contains the credited id.
  - Over the `win_loss` and `score` variants (the module's own variants `:608-621`, counted).
  - A DB-gated relay-rig row: the press reaches both doors' `recent`.
- [ ] **Step 2: FAIL → Step 3: implement → Step 4: PASS** with counts (+ `server/overlay/__tests__/*`).
- [ ] **Step 5: Mutate** the `points` sign dropped (`Math.abs`): the −2 row dies. Killers.
- [ ] **Step 6:** openapi gen; commit.

**Acceptance:** the press's size and scorer are on the wire, signed as recorded, with the person consent-resolved.

### Task H5: Moment rules in R30's order — chess result, carrom boards, generic scoring action

**Agent:** `implementer` / review `reviewer`

**Files:**
- Modify `lib/overlay-moments.ts` (`MOMENT_RULES` `:389-405` — `boardgame` `:402`, `carrom` `:403`, `generic` `:404`;
  `momentsFor`'s candidate list gains `derived.carromBoard` / `derived.carromGame` beside `setWon`; `MOMENT_KEYS`
  `:408-428`; T3's `PositionProducer` gains `"carromBoard"`; `carromBoardKey` and `CARROM_BOARD_KEY_STRIDE`, exported
  for the arm); 4 × `public.json` + gen-keys.
- Modify `lib/overlay-incoming.ts` (T3's `POSITION_OF`, as merged): the `carromBoard` arm and `carromBoardPositionOf`
  (R52, C14) — a registration, never a change to the guard.
- Test: `lib/__tests__/overlay-moments-group3.test.ts`; extend H1's `outcome-moments.test.ts` with the INTERIM end-moment
  counts, by name (review-3 I3): group 3 still maps to the legacy bug, whose `outcomeMoments` is `[]` (groups C14), so
  only H5's own rules stage an end: a chess win the method slab (1), a chess draw the DRAW slab (1), a chess draw
  decided on the tie-break the DRAW slab alone (1: `boardgame.tiebreak` raises nothing), and a carrom or generic win or
  draw nothing (0). H6 and H7 move carrom and generic to exactly 1; H8 leaves chess at 1 (pinned); the interim never
  ships (one PR).
- Rewrite, never delete (review m14): `lib/__tests__/overlay-moments.test.ts:113` ("board games, carrom and generic raise
  nothing, by construction") goes red here. Its surviving claim becomes "a group 3 event with no rule — `carrom.toss`,
  `boardgame.pairing`, `boardgame.tiebreak`, `carrom.strike` — raises nothing", counted.
- Update (test code; T3's file): `lib/__tests__/position-producers.test.ts` — the `carromBoard` member's snapshot (the
  sweep's own per-member hook as T3/G1 merged it; re-pin) and the non-carrom null rows.
- Update (test code; cricket T3's file): the P17 (a) sweep in `components/overlay/__tests__/overlay-stage-undo-moments.test.tsx`
  is "every `MOMENT_RULES` entry with a non-empty rule set; the empty ones (`boardgame`, `carrom`, `generic`) counted as
  skipped, by name". H5 empties that list: carrom (a board) and generic (a press) now run in the sweep, each sport's
  raising event read off its own entry. Boardgame moves to "skipped by name: its one raising event, `boardgame.result`,
  ends or suspends the game, so `OVERLAY_RECENT_WINDOW` later module events cannot follow" — a guard, not a comment
  (review-2 m3): over ledgers ending in a decisive result, a drawn result, and a drawn result sent to the tie-break
  (each counted > 0), the row appends every module event type boardgame declares, repeatedly, until the engine refuses,
  and asserts at most `OVERLAY_RECENT_WINDOW − 1` were accepted after the result. (A drawn game sent to the tie-break
  accepts one `boardgame.tiebreak`, engine `boardgame.ts:498-520`; a pairing is refused outside `pre`/`live`, `:428-431`.)
  The sweep's count moves from 8 to 10 because the rule sets did, never by a typed number.

**Rules and keys (English below; 4 locales):**
1. **Chess `"boardgame.result"`** (C3):
   - `outcome "win"`: headline `overlay.chess.method.<method>` when the method is present and not `regulation`, else
     `derived.resultHeadline` (H2). Line: the winner's name through the shared helper (C7: a singles side initial +
     surname, R44). Tone `"led"`.
   - `outcome "draw"`, including a draw sent to the tie-break (R46): headline `overlay.moment.draw`, line
     `overlay.chess.method.<method>` when present. Tone `"caution"`.
   - `method ∈ {forfeit, double_forfeit}` → null (named; legacy-only, P21). No `outcome` → null.
   - Keys: `overlay.chess.method.*`, one per `BoardgameMethod` member (13: "CHECKMATE", "RESIGNATION", "FLAG FALL",
     "STALEMATE", "DRAW AGREED", "INSUFFICIENT MATERIAL", "ADJUDICATION", "FORFEIT", "DOUBLE FORFEIT", "THREEFOLD
     REPETITION", "FIFTY-MOVE RULE", "DEAD POSITION", "ILLEGAL MOVE").
   - Also created here for H8: `overlay.chess.variant.{classical,rapid,blitz}` ("CLASSICAL", "RAPID", "BLITZ"),
     `overlay.chess.rung.{rapid,blitz,armageddon}`, `overlay.chess.tiebreak` "TIE-BREAK", `overlay.chess.delay`
     "{base} d{delay}".
2. **Carrom `"derived.carromBoard"`** (C4):
   - Only when the same event has no `carromGame`.
   - Headline `overlay.moment.board` "BOARD {n}"; line: the board winner by C7 (R44); value "+{points}"; a `queen` flag
     when `queenScored` (the design marks it, K6). Tone `"led"`.
   - **Identity (R52, C14):** `seq: carromBoardKey(game, board)`, kind `"board"` → id `${game × 1000 + board}:board`;
     `retractBy: "carromBoard"`; `source: "window"`. A `board` at or above `CARROM_BOARD_KEY_STRIDE` stages nothing and
     logs the miss by name (C14's guard). It also stamps the event's root (`ev.rootSeq ?? ev.seq`) in the field T3's R58
     identity reads (re-pin by name), so a kind-changing Correct can find GAME n WON ↔ BOARD n as one moment (R58,
     BN11). It is the one group 3 `momentsFor` rule that stamps a position key and `retractBy`; every other rule here
     raises its event's own seq (its root, R56) with no `retractBy` (a ledger id). The ledger baseline still gates it by
     the EVENT's root (`sinceSeq`, `overlay-moments.ts:461`; cricket round 14 rule 9), never by the key. Before writing
     it, re-pin every place T3's merged core compares a moment's `seq` with a LEDGER seq (`grep -a -n "\.seq"` over
     `lib/overlay-incoming.ts`, `lib/overlay-moments.ts`, `components/overlay/moment-queue.ts` and the core); at
     `cb03490fcc` the only one is the sponsor cards' `m.seq > momentBaseline` (`overlay-incoming.ts:51`). A comparison a
     BOARD id would meet is a STOP, raised.
3. **Carrom `"carrom.game.adjust"`** (C5, R45):
   - Only when the same event has no `carromGame` (C4; review-2 I4) — an adjustment that closes a game airs GAME n WON
     alone (rule 4), and one that closes the match airs the outcome slab alone.
   - `reason` `foul` → `overlay.carrom.reason.foul` "FOUL"; `due_coins` → `overlay.carrom.reason.due_coins` "COINS DUE";
     any other reason → null.
   - Line: the offender (payload `person` name, initial + surname, else the `offender` side by C7); value: the signed
     `delta`. Tone `"caution"`.
4. **Carrom `"derived.carromGame"`** (C13):
   - `matchOver` → null (the outcome producer owns the end, C4).
   - A won game: headline `overlay.carrom.gameWon` "GAME {n} WON" (mock K8); line: the game winner by C7; value the
     games tally "{home} – {away}" from `carromGame.games`.
   - A drawn game: headline `overlay.moment.gameWon` "GAME {n}" (existing, `public.json:832`); line
     `overlay.moment.draw`; value the games tally.
5. **Generic `"generic.score"`:**
   - `points > 0` → headline `overlay.moment.score` "SCORE", value "+{points}", line: the person's initial + surname
     when named, else the side by C7 (R44). Tone `"led"`.
   - `points < 0` → null.

Within one event the order stays "recorded fact, then the game it closed" (`momentsFor`'s rule, `:445-447`).

**Do NOT touch:** designs, the server, the producers H1/G3 own.

- [ ] **Step 1: Failing tests** `overlay-moments-group3.test.ts`, each against a real folded ledger's window (H2–H4
  projections, H2/H3 derived):
  - **Empty case first:** each sport's window with no scoring event → `[]`.
  - Chess: every `DECISIVE_METHODS` member → headline from its key; every `DRAWN_METHODS` member → DRAW + the method
    line (counted against the exports); a win with no method → headline equals the event's `derived.resultHeadline`; a
    drawn game going to tie-break → one DRAW slab, and the later `boardgame.tiebreak` → none; forfeit / double forfeit
    (hand ledgers, P21) → none.
  - Carrom:
    - A board → BOARD n with `+points` equal to the engine record; a queen board → queen flag; a board closing game 1
      → GAME 1 WON only (no BOARD slab: C4) with the tally "1 – 0" read from the fold; the match-deciding board → no rule
      slab; a drawn game → "GAME n" + DRAW.
    - Foul with `offendingEntrantId` set and with `delta > 0` (credit to the opponent) → the offender named, the value
      `+1`.
    - `other` → none (R45).
    - The I4 gate, with reason `foul` (never `other`, which would pass vacuously): a foul whose credit closes a game →
      GAME n WON only, no FOUL; a foul whose credit closes the match → no rule slab at all (the outcome producer's,
      proven in H8u); `due_coins` closing a game → GAME n WON only. Pair: the same foul one point short of closing →
      FOUL.
  - Carrom identity (R52): the BOARD moment's id is `${carromBoardKey(game, board)}:board` with `retractBy:
    "carromBoard"` and `source: "window"`, the pair read from the engine's fold (never typed); game 2's BOARD 1 is
    `2001:board`, not game 1's `1001:board`; the window after a Correct (original voided, re-append folded) raises the
    SAME id as before it; every other group 3 moment carries no `retractBy` (counted).
  - **The stride guard (C14):** `carromBoardKey` with `board` = `CARROM_BOARD_KEY_STRIDE` → `null`, nothing staged, the
    miss logged by name; pair: `board` = stride − 1 → a key. The engine bounds `maxBoards` only from below
    (`z.number().int().positive()`, `carrom.ts:65` at `v10.0.4`) and a tied game adds sudden-death boards past it
    (`:78`), so the guard is reachable in principle; the row feeds a synthetic `derived.carromBoard` because a
    1,000-board ledger is not a test fixture (one-line reason, as TEST-STRATEGY asks).
  - The registration (T3's `position-producers.test.ts`, guard v3): the `carromBoard` member runs on a carrom snapshot
    whose newest board leaves its game open — R1: `fellBack: ["window"]` with the summary kept present → `stageRead(d,
    "carrom").positions.carromBoard` is `null`; R2: known → the position equals the BOARD moment's seq raised from the
    same snapshot (the ROW's summary agreeing with the bounded fold, review-3 m2); R2b: on a snapshot whose newest board
    closed game 1 with the match still open, the position is `2000` — above every game 1 key, below game 2's first; R3:
    that moment's `retractBy === "carromBoard"` and `source === POSITION_OF.carromBoard.sourceOf(d, "carrom")`. The
    sweep's `checked` rises by 3, derived from `Object.keys(POSITION_OF)`, never typed. Beside it:
    `carromBoardPositionOf(sportKey, summary)` is `null` for every other registry sport (counted over the registry), for
    a null summary and for a carrom `detail` without a readable `games` list (never 0); and the moment-source sweep
    counts the BOARD rule's `"window"` stamp.
  - Generic: +3 named → SCORE / +3 / initial + surname; withheld → the side by C7; −2 → none.
  - Names: a singles side's line is its initial + surname and a pair's each partner so, the expected text from G4a's
    helper over the folded entrant (never typed).
  - Key sweeps (counted): `overlay.chess.method.*` = `BoardgameMethod.options`; `overlay.chess.variant.*` = the cfg
    enum's options; `overlay.chess.rung.*` = `TIEBREAK_RUNGS`; carrom reasons with a slab ⊆ the adjust reasons the
    module's `padSpec` offers (`ADJUST_REASONS`, `carrom.ts:689`, reached through `padSpec` — the barrel does not
    export it), and `other` named as the excluded one.
  - `overlay-dict-coverage.test.ts` green (every key in 4 locales).
  - `outcome-moments.test.ts`: the interim counts above, by name and counted; the rows for sports on their own design
    unchanged.
- [ ] **Step 2: FAIL → Step 3: implement → Step 4: PASS** with counts (+ `moment-queue*.test.ts`,
  `overlay-incoming.test.ts`, `overlay-moments.test.ts`, and T3's `overlay-stage-undo-moments.test.tsx` — DB-gated; its
  sweep's per-sport report lists carrom and generic with counts > 0 and boardgame skipped with its follow-up count).
- [ ] **Step 5: Mutate**, then paste the killers:
  - The `matchOver` guard dropped: the deciding-board row dies (two end slabs).
  - The board rule fires beside `carromGame`: the closing-board row dies.
  - Rule 3 without its `carromGame` gate: the foul-closing-a-game row dies (I4).
  - The generic sign check dropped: the −2 row dies.
  - The chess no-method fallback changed to MATCH WON: the headline row dies.
  - The game slab's value from `carromGame.score` (points) instead of `games`: the tally row dies.
  - **R52's mutant:** the BOARD id keyed back to the ledger seq (`seq: ev.seq`): the same-id-after-a-Correct row dies
    here, and H5u's re-air row reds on the real path.
  - The BOARD `seq` from the per-game `board` alone (the stride dropped): the game-2 id row dies.
  - `carromBoardPositionOf` ignoring `sportKey`: the non-carrom null rows die.
  - `carromBoardPositionOf` reading the last FINISHED game (the open game dropped): R2 and R2b die.
  - `carromBoardPositionOf` answering 0 for an unreadable `detail`: the never-0 row dies.
  - The stride guard removed (any `board` keyed): the guard row dies.
- [ ] **Step 6:** smoke; no e2e (nothing draws these yet — ledger lines "group 3 moments: drawn by H6–H8, proven in
  H13" and "end moment = 1: owed to H6/H7/H8 Step 4"). Commit.

**Acceptance:**
- Each rule is driven by a real fold, with the expected keys swept against engine enums.
- No event airs two carrom rule slabs (the I4 gate), and the interim end-moment counts are recorded by name.
- Carrom and generic run in T3's P17 sweep; boardgame's skip is an asserted refusal.
- BOARD n is registered in `POSITION_OF` (R52): the sweep's R1–R3 pass for it (R2b beside them), `checked` up by 3,
  the stride guard's row passes, and its six mutants are killed.

### Task H5u: Undo proof for group 3, the design-free rows (R40) — wire, frame and slab queue, through the real path

**Agent:** `implementer` / review `reviewer` (a cross-sport correctness contract)

**What it consumes and does not build (P17).** The queue half of R40 is the cricket plan's T3 retract guard v3 (round
12): each read is typed by `stageRead(d, sportKey)` (`MomentRead = { lastSeq, known, positions }`); a LEDGER id never
leaves `seen`; a POSITION id leaves it only when `isProvenUndone(id, by, read)` — its producer's position on that read
is a number below the id's seq; an absent queued or on-air item is dropped or pulled only when `read.known[
momentSource(m)]`. T3's real-path file `components/overlay/__tests__/overlay-stage-undo-moments.test.tsx` proves it for
every sport, P17 (a) included, which H5 extended to carrom and generic. H5u adds group 3's own rows ON THE GROUPS
PLAN'S G3u DRIVER (`components/overlay/__tests__/undo-path.ts`, over T2's `_live-harness.ts`): real `scoreEvent`
writes, undo = `core.void` through `scoreEvent`, the real overlay route → `loadOverlayLiveData` → the core →
`stageIncoming`/`stageRead`/`nextBaselines` → the real `useMomentQueue`, so the hook's own sync → enqueue order is
what runs (never a restatement of it); `data-onair`, `data-onair-phase` and each slab's `data-seq`/`data-kind`/
`data-phase` read off the DOM; every `hold` recorded by id (`holds(id)`). **Every row runs on `host=phone` FIRST and
then on the browser host `?key=` (R53: the phone draws every stream since Stage A), counted rows × 2, exact.** Re-pin
T3's and G3u's names AS MERGED before writing a row. **No production file changes here:** a red row is a defect in its
owning task (H1–H5, or T3/G1/G2/G3 upstream), returned with the failing test.

**Scope: only what the legacy bug stages (review-2 I3).** Until H6–H8, chess, carrom and generic map to the legacy bug,
which stages its `draws` and no outcome moment (`outcomeMoments: []`, groups C14). So every H5u row first asserts its
premise — the sport's mapped design draws the row's graphic (counted) — and a row that needs a group 3 design is H8u's:
the outcome and DRAW slabs, chess's P18, the carrom toss and the real-path share-abandon mutant.

**Identity (the Undo matrix's Keyed table).** Every id H5u touches is a LEDGER id — chess's method and DRAW slabs,
carrom's FOUL / COINS DUE and GAME n WON, generic's SCORE — except BOARD n, which is POSITION-keyed by its game and its
number in that game (R52, C14). The carrom toss, the other position id, is H8u's. A Correct maps every ledger id to the
original's (R56, T3's mapping) and leaves BOARD n's key as it is (BN10).

**Files:**
- Create: `components/overlay/__tests__/overlay-stage-undo-group3.test.tsx` (DB-gated);
  `lib/__tests__/overlay-undo-property-group3.test.ts` (DB-gated: the route's answers).
- Modify (test code only): none planned — G3u's `undo-path.ts` is the shared driver. If a row needs a driver verb G3u
  lacks, add it to `undo-path.ts` in its own commit, G3u's file green before and after with equal counts.

**A Correct, the pad's way (review I4, P25).** A Correct row first asserts the pad OFFERS it on that row:
`isPartialDockAnswer(skin, type, payload, view)` and `canAmendRow(…)` both true, with the skin's own `PadHostView` (the
builders in `components/v2/scorepad/v3/skins/__tests__/{boardgame,carrom,generic}.test.ts`; carrom at band ≥ 1). It then
drives the pad's Correct path AS MERGED by R55's PR (#1333, `30c1dd8713`: `runAmend(amendPlan(eventId, events), io)`
with `io: CorrectSubmitter`, one `submitCorrection` call, `pad-host.tsx:1740` — re-pin by name) with ONE chip of
`skin.dock(type, view, payload)` applied (`chips[i].mutate(plan.payload)`), its request bound to the real route — never
G3u's void-first `amend`, and never the two-request `runAmend` pinned at `cb03490fcc`. It then asserts the LANDING:
one request, the original voided and the replacement active in `score_events`, its `replaces_event_id` naming the
original. The bus is released throughout and the driver reads after every request ack, so a read that saw both events
would be served if one existed (BN6). A row whose dock offers no chip is not a Correct row: it is named and counted as
skipped, never forced. Gated on R55 and T3's R56 mapping (Sequencing 1).

- [ ] **Step 1: Write the rows** in `overlay-stage-undo-group3.test.tsx` — one `describe` per Undo-matrix row this task
  owns, for chess, carrom (all but the toss, the outcome and the breaks) and generic, the page mounted before the first
  event:
  - the four timings (queued, on air, finished, undo then redo), each with the positive pair the matrix names; the case
    count per row printed and > 0;
  - the route's post-undo answer equals its `twin` fixture's on `host=phone`, then on the browser door;
  - chess — a Correct adding the method, which SUCCEEDS after R55 (asserted: one request, the replacement active, the
    original voided, the match still decided in the fold — refused at `cb03490fcc`, `boardgame.ts:349`; succeeds on
    `main` since #1333): the same moment (R56) — queued, it airs once (the face T3's queue keeps, recorded); on air, its
    face updates to the method and it holds its full hold, never pulled; finished, nothing airs. The same for a drawn
    result's method (the DRAW slab). A Correct that turns the win into a draw (R58, where the pad offers it — asserted,
    else named and counted unreachable): the method slab's face swaps to DRAW within its hold on air; finished → nothing
    airs; queued → once, as DRAW. Checkmate → resign by take back + re-record; the DRAW slab of a drawn result (chess's
    own rule, H5) through the four timings;
  - **carrom BOARD n (R52), each row counted and named:**
    - **BN1 a new board airs once:** game 1's boards each hold once, and game 2's BOARD 1 holds once although game 1
      had a BOARD 1 (`2001:board` ≠ `1001:board`, asserted); game 3's BOARD 1 likewise (`3001:board`), where the
      ledger reaches a third game (counted). Every BN row on a board first asserts its premise: the board neither closes
      a game nor decides the match (those stage GAME n WON or the outcome, never BOARD n — review-3 I2/I4).
    - **BN2 a Correct after the slab FINISHED is silent (the re-air row):** a Correct adding `breaker`, then one adding
      `queenBy` → BOARD n never re-enters `hold` (`holds` = 1 across both), and the served wire carries the coverer's
      name after the `queenBy` Correct and not before (counted). Pair: a NEW board after it holds once. Killed by R52's
      mutant (the id keyed back to the ledger seq: it re-airs, 2 then 3 holds).
    - **BN3 a Correct while QUEUED or ON AIR:** the id stays listed — queued, it holds once (the face it shows, staged
      or refreshed by T3's queue as merged, recorded); on air, it is never pulled and holds its full
      `OVERLAY_MOMENT_HOLD_MS`. Pair: BN4's take back at the same
      timing is dropped / pulled.
    - **BN4 take back, then re-record:** queued → dropped; on air → pulled; finished, then a read, then the re-record →
      the position fell below the key, so the id was forgotten and the re-record holds once (the cricket redo ruling);
      take back and re-record inside ONE read (bus held) → not re-aired (cricket's row 3), pinned; take back alone →
      nothing new airs.
    - **BN5 out-of-order void of an earlier board (m2):** boards 1–4 aired in one game, the activity Void of board 2 →
      `1004:board` is forgotten (pulled if on air), the surviving boards' ids are all seen, nothing re-airs; the next
      new board (`1004:board` again) holds once. After a mid-match mount, the same void of a board older than the mount
      re-airs one post-mount board's slab under its new number (its key was never seen) — skip-rare (an activity Void
      older than the page), pinned at 1 so a change is noticed.
    - **BN5b the same void across a game boundary (review-3 I4):** game 1's boards 1–5 (board 5 closes it), game 2's
      boards 1–2 aired; the activity Void of game 1's board 3:
      - board 3 won by game 1's loser, so game 1 still closes, at its new board 4 (premise asserted from the fold) →
        game 2's `2001`/`2002` keep their ids and stay silent; GAME 1 WON is the same ledger id, silent. Nothing airs
        (the count pinned at 0). This is the row round 4's ordinal failed: its game 2 BOARD 1 shifted onto the closer's
        never-seen ordinal.
      - board 3 won by game 1's winner, so game 1 no longer closes and stays open after game 2's boards (premises
        asserted from the fold) → GAME 1 WON pulled if on air, never re-aired; the old closer becomes board 4 (`1004`,
        seen: silent); game 2's boards move into game 1 as boards 5–6 (`1005`, `1006`, never seen) and air once each,
        late — skip-rare (an activity Void of a board in an earlier, closed game; C14's (c3)), the count pinned at 2 so
        a change is noticed.
    - **BN6 never both boards (R55; was the between-acks read, P25):** a Correct of BOARD n with the bus released and
      a read after every request ack (reads counted, > 0): no read serves the original and the replacement active
      together — the served board count never rises, no read stages a next-key BOARD slab or a GAME n WON from a
      doubled score, and nothing new enters `hold`. The same "never both" read rides every Correct row H5u owns:
      generic's tally never shows the doubled press, the FOUL cell never doubles, chess never shows two results.
      Mutant: the Correct split back into re-append + void (two requests, the pre-R55 order restored by hand from a
      `cp` backup) → BN6 reds.
    - **BN7 fallback reads (m1):** after the slab finished, one read with `fellBack: ["window"]` (G3u's
      `fallBack("window")`; the route's `recent` empty, asserted) then recovery → not re-aired (the position was null,
      not below); a window fallback while BOARD n is on air → it holds (not pulled); a finished board taken back, a
      fold-fallback read (`fallBack("fold")`: nothing changes), then the re-record → no known read saw the count fall,
      so the id was never forgotten and the re-record does not air (the one-read case, BN4); pair: with a known read
      between, it holds once (BN4).
    - **BN8 undo and redo across the game boundary (review-3 I4):** (i) game 2's BOARD 1 taken back, a read, then
      re-recorded → `2001:board` holds once (the position fell to `2000`); in one read → not re-aired (row 3). (ii) Game
      1's closing board taken back (game 2 empty; the fold shows game 1 open again, asserted), a read, then re-recorded
      so it no longer closes → `1005:board` holds once, its first airing; GAME 1 WON pulled if on air, never back. (iii)
      The same take back, then re-recorded closing again → GAME 1 WON holds once under the new seq (a new ledger id) and
      no BOARD slab airs. (iv) Pair: no take back → game 2's BOARD 1 holds once, nothing else.
    - **BN9 a Correct of a game-closing board (R56):** the dock asks `breaker`/`queenBy` on it too
      (`skins/carrom.tsx:610-638`). GAME n WON is the same moment (its original seq, T3's mapping): finished → never
      re-enters `hold`; on air → holds its full hold, updated in place; queued → holds once. No BOARD slab (the closer
      stages none), and the served game tally never doubles (R55). The break half is H9u's; the match-closing board is
      H8u's.
    - **BN10 the two mechanisms agree (R52 × R56):** a Correct of a non-closing board → the BOARD id is
      `carromBoardKey(game, board)` before and after (`1004:board`, from the fold), never the original's ledger seq —
      T3's mapping leaves a position id as it is. Pair: a take back + re-record is NOT a replacement (no
      `replaces_event_id`), so a ledger id moves: the FOUL re-recorded after a read holds once under its new seq.
      Mutants: the mapping applied to position ids too → BN2 and BN10 die (`<seq>:board` ≠ `1004:board`, re-aired);
      the mapping applied to every re-record of the same type → the pair dies.
    - **BN11 a kind-changing Correct across the two keyings (R58):** the queen chip's answer corrected (covered → not,
      where the pad offers it — asserted, else named and counted unreachable). On a non-closing board it is a face swap
      on the same id (`1004:board`, the queen mark gone). On a game-closing board that then no longer closes (premise
      from the fold): on air → GAME n WON's face swaps to BOARD n within its hold; finished → nothing airs (no
      `1005:board`), the column reopens; queued → once, as BOARD n. The reverse (not → covered, the board now closing)
      likewise. Pair: the same change by take back + re-record (no link) → the new kind airs once. Mutant: the
      kind+rootSeq mutant (identity keyed by kind and root — the cricket plan round 14's reading) → the finished rows
      die; BOARD n without H5's root stamp → the game-closing finished row dies.
    - a stale read between any two steps → nothing changes on the page. The verb is `staleRead()`, which G3u lacks
      (groups round 5 `:1339-1346`, review-3 m6): it re-serves the route's previous answer bytes once (held by the
      driver from its last `routeAnswer()`), added to `undo-path.ts` in its own commit, G3u's file green before and
      after with equal counts.
  - carrom, LEDGER-keyed — a Correct adding the foul's `person` (the adjust dock asks `person`, never the offending
    side): the same moment (R56) through the four timings — finished, nothing airs; on air, updated in place to name the
    person; the cell never doubles (R55); a foul re-recorded as `other` (nothing airs, R45); GAME n WON
    (C13) through the four timings; **FOUL re-entry**: the foul's slab finished, then `OVERLAY_RECENT_WINDOW` later
    module events push it out of `recent`, the newest is taken back, it is back in `recent` (both asserted on the
    route's answer) → it holds 0 more times (rule 1; killed by forget-ledger); the match-deciding board taken back —
    the wire half only: `derived.carromGame` gone, the open game's cell restored (the outcome slab is H8u's);
  - generic — the SCORE slab; a Correct adding the person (the same moment, R56: finished, nothing airs; on air,
    updated in place; the tally never doubles); +3 re-recorded as −3 (nothing new airs); the same re-entry
    row for a SCORE slab (forget-ledger);
  - **out-of-order voids (m2)**, each an activity Void of an event that is not the newest (`assertUndoTarget` refuses
    that only for a cricket wicket, `server/usecases/scoring.ts:595-606`): (a) a carrom `carrom.game.adjust` (FOUL)
    voided while a later board survives, then re-recorded → its slab holds once under the new seq; (b) an earlier foul
    voided so that a LATER surviving board now closes the game → GAME n WON holds once for that board's seq (a new
    ledger id), and its BOARD slab is not re-aired (its key's position did not fall; a later board in the same game
    moves into game 2 under a new key and airs once — counted); (c) the reverse — a void that makes a later board L stop
    closing the game → GAME n WON is absent on a known read: pulled if on air, never re-aired (a ledger id, never
    forgotten). L's BOARD slab, split by the voided type (review-3 I4): **(c1)** a FOUL void (no board moves) → L stages
    its own key, never seen because it closed the game, and airs once, late — the cricket plan's row 39 class
    (`c3318522cd` `:812`, "a NEW kind at an OLD seq … airs late"), pinned at 1; **(c2)** a BOARD void earlier in L's
    game → L shifts down onto a key already seen and stays silent, pinned at 0; **(c3)** a later game's boards, if any,
    are BN5b's second case. The break card and its assignment in (b)/(c) are H9u's.
- [ ] **Step 2: Confirm T3's P17 sweep reaches group 3** (H5 extended it): the run's per-sport report lists carrom and
  generic with counts > 0 — each with its board / press out of the served `recent` after `OVERLAY_RECENT_WINDOW` more
  module events (a `carrom.toss` counts; `core.*` does not) and back in after the take back, both asserted on the route's
  answer — and boardgame skipped with its follow-up count (H5, m3). Carrom's entry is a board, so it is POSITION-keyed
  since R52 (a re-entry does not move the count): it dies under `isProvenUndone` → `true`, not forget-ledger, and
  Step 1's FOUL re-entry row is carrom's ledger proof. A missing sport fails the step.
- [ ] **Step 3: Write the state property** `overlay-undo-property-group3.test.ts`, per sport (boardgame, carrom, generic
  — each counted), on G3u's driver, `host=phone` first:
  - For every prefix `L` of the `_ledgers.ts` builder ledgers and its next non-core event `X`: the route's answer after
    `record(X)` then `undo(X)` deep-equals `twin(L)`'s on every `OverlayLiveData` field and every `buildFrame` field
    except `lastSeq`, timestamps and ids; `carromFactsOf`, `chessFactsOf` and the stripped summary are included.
  - Report `checked` and `differed` (the X whose answer before the undo differs from `twin(L)`'s). Both > 0, or the
    test fails.
- [ ] **Step 4: Run.** These rows characterise a contract built upstream (and H5's registration), so they are expected
  green; each one's teeth come from Step 6. A red row names its owning task and goes back to it — none is fixed here.
- [ ] **Step 5: Run** Step 1–3 files + T3's `overlay-stage-undo-moments.test.tsx`, `undo-retract.test.ts` and
  `position-producers.test.ts`, `moment-queue*.test.ts`, `lib/__tests__/overlay-incoming.test.ts`,
  `server/overlay/__tests__/{load-sponsor-plan,recent,recent-breaks}.test.ts` — PASS with counts.
- [ ] **Step 6: Mutate, one at a time** (the guard is upstream; group 3's rows must still kill it — T3's v3 names):
  - **forget-ledger** (a ledger id absent from a known read leaves `seen`): the FOUL and SCORE re-entry rows and
    generic's P17 entry die.
  - `isProvenUndone` → `true` (every position id forgotten on any read): carrom's P17 entry, BN2, BN3 and BN7 die.
  - `isProvenUndone` → `false` (no position id ever forgotten): BN4's re-record after a read and BN5's next new board
    die.
  - **the null check removed** (`null < seq`): BN7's window-fallback-then-recovery row dies.
  - **the pull gate removed** (`keep(m) = live.has(id)`): BN7's on-air window-fallback row dies.
  - **R52's mutants** (H5's, re-run here on the real path, review-3 m4): the BOARD id keyed back to the ledger seq →
    BN2 reds (it re-airs); the key from the per-game `board` alone (the stride dropped) → BN1's game 2 row and BN8 (i)
    die (game 2's BOARD 1 shares game 1's id, so it never airs); the position as the match count (round 4's ordinal) →
    BN5b's first case dies.
  - The on-air pull (T3's `sync`: `current` kept though absent on a known read): every on-air row dies.
  - **R55's:** the Correct split back into two requests (BN6's mutant) → BN6 reds.
  - **R56's** (T3's mapping, re-run here): the mapping removed → the FOUL, SCORE, chess and BN9 finished-Correct rows
    die (each re-airs); the mapping applied to position ids → BN2 and BN10 die.
  - **R58's:** the kind+rootSeq mutant (identity keyed by kind and root — the cricket plan round 14's reading) → the
    chess win→draw and BN11 finished rows die.
  Paste the killers.
- [ ] **Step 7:** smoke `streamOverlay`; ledger lines "R40: outcome, DRAW, P18 and the toss owed to H8u; breaks owed to
  H9u; Result scene owed to H11; browser proof owed to H13 (d)/(e)". Commit.

**Acceptance:**
- Every row this task owns passes all four timings with its positive pair, counted, each premise asserted, on
  `host=phone` then the browser host.
- Correct rows only where the pad offers one, on the pad's atomic Correct as merged (R55), with the offer and the
  landing asserted; BN1–BN10 and BN5b pass; every corrected moment is the same moment, a kind change included (R56,
  R58), and no read shows both (BN6).
- The out-of-order, re-entry, fallback and stale rows pass.
- Carrom and generic in T3's P17 sweep with counts.
- The state property's `checked`/`differed` > 0 per sport.
- Each mutant killed.

### Batch A review

**Agent:** `reviewer` over H1–H5u's diff. Checks:
- The four TEST-STRATEGY questions per task.
- The committed characterisation oracle (H1 Step 1, before the change) and every existing design's outcome moments.
- H1 keyed on `decidedSeq` and never `lastSeq`; the shared-abandon row.
- Every H2/H3/H4 engine-equality row and its count; I13's excluded ledgers counted.
- One strip — G2's keyed table, with the boardgame and carrom rows; its registry sweep fails on a missing sport and
  owes nothing to group 3 after H3.
- The `-v8` key, set once (H2).
- The one-level import scan.
- H5's rule 3 gate (I4) and the interim end-moment counts recorded by name (I3).
- R52 (H5): BOARD n registered in `POSITION_OF` (member, arm, producer stamps), the registration sweep's `checked` up
  by 3, `{game, board}` against the engine's summary (H3), the stride guard, and its six mutants killed.
- R40 (H5u): every row it owns × four timings with its positive pair and count, each premise ("the mapped design draws
  this graphic") asserted, and nothing that needs a group 3 design (I3); `host=phone` first (R53); the Correct rows only
  where offered, on the atomic Correct (R55) with its landing asserted; BN1–BN10, BN5b; BN6 "never both" with its
  split-request mutant; the R56 same-moment rows and both mapping mutants; R58's kind-change rows (BN11) and the
  kind+rootSeq mutant; the out-of-order, re-entry, fallback and stale rows; the state property's `checked`/`differed` >
  0 per sport; T3's sweep reaching carrom and generic; T3's v3 mutants (forget-ledger, `isProvenUndone` → `true` / →
  `false`, the null check, the pull gate) and R52's killed; every `sync` read built by `stageRead(d, sportKey)`; every
  row driven by `scoreEvent` through G3u's driver, with no hand-written wire or frame on either end.

Findings to disk beside this plan.

---

## Batch B — designs (Sonnet)

Shared for H6–H12:
- Load `frontend-design`.
- Visual source: `g3o29e05`, option A. Mock px × 1.5 (measure rendered boxes in a browser at 1280×720, then scale).
- Every design is a pure function of the frame: transforms + opacity animations only; no timer, fetch or log
  ("reduced motion: same DOM, frozen class").
- R50: a design imports only what cricket T1 Step 8a's boundary allows (the frame contract, overlay styles/tokens,
  React, pure server-free `lib/` helpers such as `lib/overlay-board-facts.ts`). A data need is a frame or wire field,
  added through the core or the wire, never an import; the ESLint block and the import scan red otherwise.
- Strings: H1/H5 keys and every existing key; new keys per task, 4 locales + gen-keys.
- Sponsors:
  - Sponsor cards are T4's components in the design's `sponsorSlots`; the title lockup is T4's `TitleLockup` in
    `lockupBox`.
  - With no break (chess, generic, carrom before H9) the carousel airs on scenes only.
- CSS: a delimited `/* other design */` section, as cricket's.

**Pinned placements (1920):**
- Box: bottom-left, flush left, bottom 36 (mock 24); row height 78 (52 × 1.5); lime top rule 6.
- Header strip above the rows: height 39 (26 × 1.5), Barlow Condensed 600.
- Lockup under the box (T4).
- Box name column (R51): sized for `BOX_NAME_MAX_CHARS` characters (G2b's constant, read, never typed) at the row's type
  size — a 3-letter code column cannot hold an 8-character name (review-2 I6).
- Measure each per sport against the mock's frame before building; record the measured numbers in the test.

**Box names, every design (R37 / R49 / R51 — inherited from G2b, no rule here):** the box draws what G2b's shared
function serves, the expected value read from that function over the seeded entrants, never typed. Rows per design: a
plain name; a consent-masked singles name (measured as masked; over the limit, its code from the first name); a pair
(`O/P`, where the sport has pairs); and **the boundary pair** — a name of exactly `BOX_NAME_MAX_CHARS` characters shows
whole, one of `BOX_NAME_MAX_CHARS + 1` shows the 3-letter code, both lengths built from the constant. The box never
grows against either.

### Task H6: Carrom design — shell, rows, header, toss, moments — and the switch

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Files:**
- Create: `designs/other/{other-design.tsx, box-shell.tsx}`, `designs/other/carrom/{rows.tsx, header.tsx,
  moments.tsx}`.
- Tests: `designs/other/__tests__/{shell,carrom}.test.tsx`.
- CSS; 4 × `public.json`.
- LAST step: `designs/index.ts`, `design-lookup.test.ts`, the smoke assertion G8 left (`scripts/smoke/suites/
  streamOverlay.ts`): it asserts carrom → `ovl-design-other`, and its legacy-bug assertion is DROPPED (R65).

**Interfaces:**
- **Consumes:** the frame; `carromFactsOf`, `carrom` facts (H3); `carromToss`; the toss moment G1's sport-generic toss
  producer stages for carrom (G1's carrom arm, groups C13; P24); H5 moments; G3 `matchWonMoment` / H1 `matchDrawnMoment`
  (`graphic "matchWon"` / `"matchDrawn"`); the shared names helper (C7); G5a box primitives (C1) and G2b's R51
  name-or-code function with `BOX_NAME_MAX_CHARS`; `frame.matchElapsed` (R25).
- **Produces:** `otherDesign(sport): SportDesign`:
  - `clock: "up"` (inert); `breakCards: []` (H9 sets carrom's);
  - `draws`: moment, toss, sponsor, and after H9 break-card;
  - `breakOrder`: as G4a's;
  - `outcomeMoments`: per C2.
- **Produces:** `BoxShell({ header, rows, decided })`.

**New keys:** `overlay.header.board` "BOARD {n} OF {of}", `overlay.header.extraBoard` "EXTRA BOARD",
`overlay.header.final` "FINAL", `overlay.carrom.queens` "QUEENS".

- [ ] **Step 0: Re-pin** G5a's box exports and decide C1's compose-or-move. A move is verbatim, with G5a's tests run
  unedited. Re-pin G1's toss producer and its arm: `tossMoment` must stage a carrom toss moment from `carromToss`
  (copy `overlay.toss.breaksFirst`, `public.json:794`) with `retractBy: "toss"` and `source: tossSourceOf("carrom")`
  (`"fold"`), and `POSITION_OF.toss` must be G1's generic arm. If G1 as merged does not, STOP and raise it to the
  orchestrator — never a second producer here (I1).
- [ ] **Step 1: Failing tests** `carrom.test.tsx` (frames from engine-folded carrom ledgers, counted per state):
  - Rows: the box name (R51, Batch B's rows); the white coin on `carromFactsOf.breaker` (none when null / decided);
    finished games as columns in `detail.games` order; the live cell = the open game's points; decided → the tick on the
    winner and no live cell.
  - Header "GAME {g} · BOARD {b} OF {max} · <matchElapsed>"; the extra board reads "EXTRA BOARD"; decided → "FINAL",
    no timer; no `matchStartedAtMs` → no timer (K4).
  - Toss card "{side} BREAKS FIRST" with the coin — the moment G1's producer stages over a real carrom ledger, never a
    hand-built toss moment (class 1).
  - Slabs:
    - BOARD n +points; the queen mark only when `queen`.
    - FOUL / COINS DUE in the caution tone, with the offender line and signed value (never beside GAME n WON: H5's gate).
    - GAME n WON with the games tally; a drawn game "GAME n" + DRAW (C13).
    - MATCH WON: the confetti class frozen under `reducedMotion`, tick on the winner, columns final.
    - DRAW.
    - A singles side's slab line reads initial + surname (R44), the text from G4a's helper over the folded entrant.
  - Box names: Batch B's rows (plain, masked, the doubles pair `O/P`, the X / X + 1 boundary pair). The queen slab
    names the coverer by initial + surname (K6).
  - Long names (K11): the box never grows; slab lines FIT to 75 % then ellipsis (asserted via the FIT class / computed
    font-size floor in a browser step, not in node).
  - `shell.test.tsx`: the header and two rows render for any sport's cells; the lockup anchor is present.
  - **R62 language sweep (carrom):** the carrom design × every state it draws (box, header, toss card, BOARD n, GAME n
    WON, FOUL / COINS DUE, the queen mark and QUEENS, EXTRA BOARD, FINAL, "BEST OF 3 · FIRST TO 25") × 4 locales,
    counted > 0. Mutant: "BOARD" written as a literal in the header — the es / fr / nl rows die.
- [ ] **Step 2: FAIL → implement → PASS** with counts.
- [ ] **Step 3: Mutate**, then paste the killers:
  - The coin on the opposite side: the breaker row dies.
  - The live cell drawn when decided: the decided row dies.
- [ ] **Step 4: The switch (last).** `carrom → otherDesign("carrom")`; lookup rows; contract and backdrop sweeps (root
  testid `ovl-design-other`, `data-sport-theme="carrom"`); the smoke assertion updated without weakening — it asserts
  the new design's testid, and its legacy-bug assertion is dropped (R65: the legacy bug is deleted; H7's fallback rows
  replace it). In the same step, H1's
  `outcome-moments.test.ts` carrom row moves from H5's interim counts (win 0, draw 0) to: exactly 1 end moment for a won
  match, and exactly 1 (DRAW) for a drawn match wherever the engine's fold reaches one (read from the fold; if none is
  reachable, the case is named and counted as unreachable). Mutant: carrom's `outcomeMoments` set to `["matchWon"]` —
  the drawn row dies (review-2 I3).
- [ ] **Step 5: E2E singly:** `overlay-gallery.spec.ts` (1280). Report passed/total.
- [ ] **Step 6: Visual** on the real page (gallery renderer) at 1920/1280/640, beside K1–K12: steady, doubles, toss,
  board, queen, foul, game won, match won, result, long names, phone. Files exist and differ; `:8765`. Commit.

**Acceptance:**
- Carrom is live on the box.
- Every K1–K12 state drawn from engine-folded frames.
- Box names per R51, as served, with the X / X + 1 pair.
- Carrom's end-moment row at exactly 1.
- The smoke assertion moved, not weakened.

### Task H7: Generic design — and the switch

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Files:** Create `designs/other/generic/{rows.tsx, header.tsx, moments.tsx}`, test
`designs/other/__tests__/generic.test.tsx`; Modify `other-design.tsx`, CSS, 4 × `public.json`; LAST `designs/index.ts`
(`designFor`'s fallback, R65) + `design-lookup.test.ts` (T1's "unknown key → legacy bug" row rewritten).

**Interfaces:**
- **Consumes:** the shell; perSide lines; `OverlaySide.colour`; H5 SCORE; H1/G3 outcome moments; `overlay.header.live`
  (`public.json:757`).
- **Produces:** `otherDesign("generic")`, no `breakCards`; and **the fallback (R65):** `designFor(key)` for a key with
  no `DESIGN_BY_SPORT` entry answers the generic design, never the legacy bug and never null.

- [ ] **Step 1: Failing tests** `generic.test.tsx` (frames from folded `score` and `win_loss` ledgers, the module's
  variants counted):
  - Rows: the box name (R51, Batch B's rows) + kit bar (absent colour → no bar); the cell = the engine's perSide line
    verbatim (C12): "—" before any press, the tally after one (P6), W / L / D / N/R / W/O as the engine writes them.
  - Header "LIVE · <matchElapsed>"; decided → "FINAL", no timer.
  - SCORE +3 slab with the scorer; a correction draws none (no moment reaches the design).
  - MATCH WON on `score`; DRAW on a level `score` result where `allowDraws`; the `win_loss` result with no score text.
  - Long names (G8): a team name over `BOX_NAME_MAX_CHARS` shows its code; Batch B's X / X + 1 pair; the box never
    grows.
  - **R62 language sweep (generic):** the generic design × `score` and `win_loss` states (the action labels, SCORE,
    the W / L / D marks, LIVE, FINAL) × 4 locales, counted > 0. Mutant: "LIVE" as a literal — the es / fr / nl rows die.
- [ ] **Step 2: FAIL → implement → PASS** with counts. **Step 3: Mutate** the line re-derived from a count instead of
  read from the engine: the tally-after-press `win_loss` row dies. Killers.
- [ ] **Step 4: The switch (last).** `generic → otherDesign("generic")`; lookup rows; sweeps. The DB-gated relay rig
  (`_relay-overlay-rig.ts`, a generic league) still green. H1's `outcome-moments.test.ts` generic row moves from H5's
  interim counts (win 0, draw 0) to exactly 1 for a win and exactly 1 (DRAW) for a `generic.result` draw under
  `allowDraws` (I3).
  - **Generic is the fallback (R65), in the same commit.** `designFor(unknown)` → the generic design. T1's
    `design-lookup.test.ts` row "unknown key → legacy bug" is REWRITTEN to "unknown key → generic" (never deleted).
    H7's own rows: an unknown key (`"no-such-sport"`, and a key the registry lacks, counted) → `designFor` returns the
    generic design; a frame with that key renders generic's root (`ovl-design-other`) with the box drawn from the
    frame; the known keys still resolve to their own designs (counted). Mutant: the fallback → `null` — the fallback
    rows die (red, never a crash swallowed).
- [ ] **Step 5: E2E singly** `overlay-gallery.spec.ts` (1280). **Step 6: Visual** at 1920/1280/640 beside G1–G9;
  `:8765`. Commit.

**Acceptance:** generic is live on the box; every engine line drawn as given; G1–G9 states drawn; box names per R51;
its end-moment row at exactly 1; generic is the fallback for an unknown key (R65), its null mutant killed.

### Task H8: Chess design — and the switch (R32: lowest priority in group 3; R41: no clock)

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Files:** Create `designs/other/chess/{rows.tsx, header.tsx, moments.tsx}`, tests
`designs/other/__tests__/chess.test.tsx` and `designs/other/__tests__/no-chess-clock.test.tsx`; Modify
`other-design.tsx`, CSS, 4 × `public.json`; LAST `designs/index.ts` + `design-lookup.test.ts`.

**Interfaces:**
- **Consumes:** `chessFactsOf`, `timeControlText`, `live.chess` (H2); H5's chess slab; the Result card's copy is H11's
  (P19).
- **Produces:** `otherDesign("boardgame")`, `outcomeMoments: []`, no `breakCards`, no clock (R41) and NO match timer
  (R59e: R25 does not apply to chess): the time control is a static label in the header (R47). The only time-shaped
  text on a chess frame is the Starting soon countdown and start time (H11's scene), in that scene alone.

- [ ] **Step 1: Failing tests** `chess.test.tsx` (frames from folded boardgame ledgers):
  - Rows:
    - The colour tile from `colourOfHome` — White home, Black home (the tile follows the data, not the row); none when
      colours are off.
    - The box name (R51, Batch B's rows; chess is singles only, so no pair row — the reason recorded).
    - The result cell "–" while undecided (the engine's `""` line drawn as a dash, mock C2), else the engine line
      ("1", "0", "½").
    - The winner lime; a draw neutral.
  - Header "BOARD {n} · {VARIANT} {control}" (mock C2: "BOARD 3 · RAPID 10+0"; signed `g3m30b2`) — no match timer,
    with `frame.matchElapsed` set (R59e); no board → omitted; no time control in cfg (`live.chess.control` null) →
    control omitted; decided → "BOARD {n} · FINAL".
  - Tie-break chip "TIE-BREAK" during the tie-break and "TIE-BREAK · RAPID" once a rung is recorded (per
    `TIEBREAK_RUNGS`, counted).
  - Slabs: the method slab; DRAW + method in the caution tone, including the draw sent to a tie-break (R46); the
    no-method win showing the event's `derived.resultHeadline`.
  - Long names: the box never grows.
- `no-chess-clock.test.tsx` (R41, R59e — one scan, two sports): **no time-shaped text on chess except the Starting
  soon countdown and start time, scoped to that scene.**
  - `clockTextsIn(markup, allowed)` returns every `/\d+:\d{2}/` text in the design's WHOLE render — the box, every
    slab, the match tag, the lockup, every card and scene the design draws — and in the core's on-air root, other than
    the strings in `allowed`. `allowed` is EMPTY for every frame except Starting soon, where it holds exactly the
    countdown and the start time, each formatted by the scene's own formatter from `scheduledAtMs` (never typed). A
    countdown in a slab, the tag or a lockup cannot escape it (review-2 m10). The control label ("10+0", "90 d30") is
    not time-shaped, so it never matches.
  - **Guard:** over every boardgame frame of the corpus (counted > 0) — every frame whose `live.chess.control` is set,
    every frame with `frame.matchElapsed` set (live, counted), with a slab, a card and a scene up (each counted), on
    every host → `[]`.
  - **Scope pair:** the Starting soon frames with a start (counted > 0) DO contain the countdown and the start time
    (each found, so the exemption is not vacuous), and nothing else time-shaped.
  - **Positive pair:** the same scan over football's in-play frames (G4a's design, a clock sport — its cell draws
    `frame.clock`) returns ≥ 1 per frame, counted, so the scan can see a clock.
- **R62 language sweep (chess):** the chess design × every state (each `overlay.chess.method.*`, DRAW, the R47 label's
  words — the variant and the delay — the TIE-BREAK chip and its rungs, BOARD, FINAL) × 4 locales, counted > 0; the
  label's digits ("10+0") are numbers, excepted. Mutant: "RAPID" as a literal in the header — the es / fr / nl rows
  die.
- [ ] **Step 2: FAIL → implement → PASS** with counts. **Step 3: Mutate**: the colour tile keyed to the row (home always
  White) — the Black-home row dies; a countdown drawn from `live.chess.control.base` beside the control label — the R41
  guard dies; the same countdown drawn in the method slab instead (outside the box) — the R41 guard still dies; **the
  match timer put back** (the header draws `frame.matchElapsed`, R59e) — the guard dies on every live frame; the
  Starting soon countdown drawn on the Result scene too — the scope dies. Killers.
- [ ] **Step 4: The switch.** `boardgame → otherDesign("boardgame")`; lookup rows (no group 3 sport left on the legacy
  bug; the unknown key resolves to generic since H7, R65); sweeps. H1's `outcome-moments.test.ts` chess row STAYS at
  H5's interim counts — exactly 1 for each, the method slab or the DRAW slab — because the legacy bug's list and chess's
  are both `[]` (review-3 I3): the switch is a no-op for this row, pinned. Mutant: chess's `outcomeMoments` set to
  `["matchWon"]` — the win row dies (2).
- [ ] **Step 4b: Delete the legacy bug (R65) — the LAST step of the last switch, in its own commit, GATED.**
  - **Gate, run first:** the registry sweep below, over every sport key the engine registry declares (counted), must
    show each one resolving to its OWN design (a `DESIGN_BY_SPORT` entry, its root testid rendered from a real frame)
    across all three plans' switches — the cricket plan's, the groups plan's and H6–H8. Any key still on the legacy
    bug → STOP, nothing deleted, the key named to the orchestrator.
  - **Delete:** `components/overlay/designs/legacy-bug/**`; its tests; its gallery cells (`gallery-matrix.ts` and the
    `/admin/overlay-gallery` rows — re-pin by grep); and every legacy-only path (the core's legacy branch, re-pin with
    `grep -a -rn "legacy-bug\|LEGACY_BUG\|legacyBug" apps/web/src apps/web/e2e apps/web/scripts`, the list pasted before
    the deletion as the work list). H1's characterisation oracle drops `LEGACY_BUG_DESIGN` and its committed lines with
    it; the interim end-moment rows that named the legacy bug are already tightened (H6–H8).
  - **Registry sweep** (`designs/__tests__/registry-designs.test.ts`): for every registry sport key (count reported;
    0 checked = fail), `designFor(key)` is that sport's own entry, not the fallback, and a real frame renders its
    root testid; an unknown key → generic (H7's row, kept). Mutant: a registry key removed from `DESIGN_BY_SPORT` →
    the sweep reds (it resolves to the fallback). No test proves the legacy bug absent (owner 2026-11-30: no
    absence or removal guard tests).
- [ ] **Step 5: E2E singly** `overlay-gallery.spec.ts` (1280). **Step 6: Visual** at 1920/1280/640 beside C1–C10;
  `:8765`. Commit.

**Acceptance:** chess is live on the box; colour, board, control label, tie-break and method drawn from engine-folded
frames; no clock and no match timer anywhere in any chess frame's render outside Starting soon's countdown and start
time (counted), with the positive and scope pairs; its end-moment row at exactly 1; the legacy bug deleted behind
its gate, the registry sweep green with its count and its mutant killed (R65).

### Task H8u: Undo proof for the outcome slabs and the carrom toss (R40) — after the switches

**Agent:** `implementer` / review `reviewer` (a cross-sport correctness contract)

**Gate:** H6, H7 and H8 are on the branch — every group 3 sport maps to `otherDesign(sport)` — and G1's sport-generic
toss producer is merged. Before that, these rows are vacuous or red on the legacy bug (review-2 I3; Sequencing 1).

**What it consumes and does not build.** H5u's driver, file and rules verbatim (G3u's `undo-path.ts` over T2's
harness; T3's guard v3 and G1's generic `toss` arm re-pinned as merged; every row on `host=phone` first, then the
browser host, R53). Classified by the Undo matrix's Keyed table: MATCH WON / DRAW are LEDGER ids on `decidedSeq`, never
forgotten; the toss is the POSITION id `0:toss` (`retractBy: "toss"`, source `tossSourceOf("carrom")` = `"fold"`).
**No production file changes here:** a red row goes back to its owning task (H1, H5–H8, G1, G3, T3) with the failing
test.

**Files:** extend `components/overlay/__tests__/overlay-stage-undo-group3.test.tsx`.

- [ ] **Step 1: Write the rows**, the page mounted before the first event. Each row first asserts its premise — the
  sport's mapped design is `otherDesign(sport)`, and its `outcomeMoments` / `draws` contain the row's graphic (counted) —
  then runs the four timings with the matrix's positive pair:
  - **Outcome producers (H1, G3), carrom and generic:** a decided match taken back while MATCH WON / DRAW holds → pulled
    on the window-known read and kept in `seen` (a ledger id); a `core.*` append after the decision → the same id, no
    second `hold` (C1); re-decided → once under the new `decidedSeq`; a share abandon (each cfg valid under its own
    schema: carrom `tieBoard: "draw"`, generic `allowDraws: true`) → DRAW never in `hold` (P20), paired with the same
    ledger drawn by play where the engine reaches one (generic `generic.result` with no winner), else decided by play
    (MATCH WON once); a `core.forfeit` mid-match → no outcome slab, paired with the same ledger decided by play.
  - **The match-deciding carrom board** taken back while the outcome slab holds → pulled; re-recorded → MATCH WON once.
  - **A Correct of a deciding event (R55, R56; gated, Sequencing 1):** carrom's match-deciding board (its `breaker` or
    `queenBy` chip) and, where the generic dock leaves `generic.result` partial, generic's result. The Correct SUCCEEDS
    (one request; the replacement active, the original voided, the match still decided — refused at `cb03490fcc`,
    succeeding on `main` since #1333, `carrom.ts:400`). MATCH WON (or DRAW) is the same moment: finished → never
    re-enters `hold`; on air → holds its full hold; queued → once. No read shows the match decided twice or undecided
    between (R55). Pair: a take back + re-record → MATCH WON once under the new `decidedSeq`.
  - **A Correct that changes the outcome's KIND (R58; gated):** MATCH WON → DRAW and DRAW → MATCH WON (generic's
    `generic.result` under `allowDraws`; carrom's deciding board where a corrected queen leaves the match drawn and the
    engine reaches one, else named and counted unreachable); and a winner swap (the same kind: a face swap). On air →
    the face swaps within the same hold; finished → nothing airs, the Result scene and tick show the corrected outcome;
    queued → once, as the new kind. Mutant: the kind+rootSeq mutant (identity keyed by kind and root — the cricket plan
    round 14's reading) → the finished rows die.
  - **Chess (P18):** across every chess row — a win, a draw, a draw sent to the tie-break and decided there — MATCH WON
    never enters `hold` (counted over the rows); the method slab (or DRAW) is the one end slab; the tie-break decision
    airs no slab, and taking it back re-airs nothing; a `core.forfeit` → no chess slab (an award).
  - **The carrom toss (I1, P24; cricket rule 8, generic since G1):** the toss card G1's producer stages — hidden by the
    slate / a match card, then back → NOT re-aired (absent from the list, pulled from the queue or air on its known
    read, but its position stays 0, so it is never forgotten); hidden by a Reconnecting scene, then back → not re-aired;
    hidden by play starting (the first banked board; `playStartedOf` or group 3's carrom row, re-pinned), then that
    board taken back → not re-aired (the toss event survives, so its position stays 0); the toss taken back → its
    position falls to `TOSS_ABSENT` on a fold-known read → pulled and forgotten; re-tossed → airs once; a fold fallback
    (`fallBack("fold")`) while the toss is on air → it holds, its position null, nothing forgotten. Positive pair: no
    take back → the card holds its full hold.
  - **Fallback reads (m1):** a window fallback (`fallBack("window")`) while MATCH WON / DRAW is on air → it holds (not
    pulled, rule 3); a fallback read between taking back the deciding event and re-deciding → nothing re-holds, and the
    re-decision (a new `decidedSeq`) airs once.
- [ ] **Step 2: Run.** Expected green (the contract is upstream); the teeth come from Step 4. A red row goes back to its
  owner.
- [ ] **Step 3: Run** the file + H5u's runs (Step 5's list) — PASS with counts.
- [ ] **Step 4: Mutate, one at a time,** and paste the killers (T3's v3 names):
  - `isProvenUndone` → `true` (every position id forgotten on any read): the toss-hidden rows (match card,
    Reconnecting, play starting) die.
  - `isProvenUndone` → `false` (no position id ever forgotten): the re-toss row dies.
  - **the pull gate removed** (`keep(m) = live.has(id)`): the window-fallback row with MATCH WON on air dies.
  - **forget-ledger** has no killer among these rows, by name: a voided `decidedSeq` can never return (a void is not
    voidable), so a forgotten MATCH WON id cannot be re-listed; its killers are H5u's re-entry rows.
  - G1's `tossPositionOf` answering 0 for an absent toss instead of `TOSS_ABSENT`: the re-toss row dies.
  - `matchDrawnMoment`'s sport-event test dropped: the share-abandon row dies — killable now, because carrom and
    generic list `"matchDrawn"` (it could not die at H5u time, review-2 I3).
- [ ] **Step 5:** smoke `streamOverlay`; ledger line "R40 outcome, P18 and toss: closed; browser proof owed to
  H13 (d)/(e)". Commit.

**Acceptance:**
- Every outcome, P18 and toss row passes all four timings with its positive pair, each premise asserted, counted.
- The share-abandon mutant and the four guard mutants killed; forget-ledger's unreachability recorded by name.

### Task H9: Carrom break cards (after E3 is on this branch)

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Gate:** E3's two commits are on the branch: `builtinModules.find(m => m.key === "carrom").naturalBreaks` is defined.

**Files:**
- Create `designs/other/break-cards.ts` (`OTHER_BREAK_CARDS = { carrom: ["board_end","game_end"] }`),
  `designs/other/carrom/break-card.tsx`, test `designs/other/__tests__/carrom-cards.test.tsx`.
- Modify `other-design.tsx` (carrom `breakCards`, `draws` + `break-card`), G1's
  `components/overlay/__tests__/break-mapping.test.ts` (carrom joins the union rule with `NO_CARD_BREAKS`), G3's
  break-card key sweep (now over every design's `breakCards`), CSS, 4 × `public.json`.

**New keys:** `overlay.break.board_end` "END OF BOARD", `overlay.break.endOfBoardN` "END OF BOARD {n}",
`overlay.carrom.breaksNext` "BREAKS NEXT". Reused: `overlay.break.game_end`, `overlay.break.endOfGameN`,
`overlay.box.toPlay` (G3/G5b).

- [ ] **Step 1: Failing tests:**
  - `break-mapping.test.ts`: carrom's `breakCards ∪ NO_CARD_BREAKS === its declared kinds` (from
    `module.naturalBreaks`); the sizes are the engine's.
  - `carrom-cards.test.tsx` (frames from a real ledger through `replayDerived` and G3's `breakCardMoment`):
    - Board-end card K13: the board's result "BOARD 5 RAMAN +4" from `derived.carromBoard`, the game score from
      `carromFactsOf.live`, "BREAKS NEXT" + the next breaker side's code.
    - Game-end card K14: each finished game's score, "TO PLAY GAME {n}".
    - A 2-line title with the long names.
    - `break card and sponsor never both in the DOM` (every kind × phase, counted).
    - The match tag visible with the card.
    - The game-end card never for a match-ending game (nothing opens).
  - **R62 language sweep (break cards):** K13 and K14 × 4 locales (END OF BOARD {n}, BREAKS NEXT, TO PLAY GAME {n},
    the game-end title), counted > 0. Mutant: "BREAKS NEXT" as a literal — the es / fr / nl rows die.
- [ ] **Step 2: FAIL → implement → PASS** with counts. **Step 3: Mutate**: the next-breaker side inverted (the K13 row
  dies); `breakCards` widened to a kind the engine does not declare (the ⊆ guard dies). Killers.
- [ ] **Step 4: E2E singly** `overlay-gallery.spec.ts` (1280).
- [ ] **Step 5: Visual on the real page**, sponsor settings at `busy` (I7: under `normal` the first board end airs no
  sponsor — `eligibleBreaks`, `lib/sponsor-plan.ts:173-190`). Board end → card then one rotation look (gold banner with
  the 44-character sponsor, R23); game end → card then the title banner; `:8765`. Commit.

**Acceptance:** both carrom breaks carded, counted; R11 holds on the real page.

### Task H9u: Undo of a carrom break, its card and its sponsor airing (R40)

**Agent:** `implementer` / review `reviewer` (sponsor proof-of-play rows; no double count)

**Files:** extend H5u's `components/overlay/__tests__/overlay-stage-undo-group3.test.tsx` (the card and the queue) and
the cricket plan's T4 file `server/sponsors/__tests__/undo-proof-of-play.test.ts` (its harness: real `scoreEvent`
writes; the WRITING read through the real overlay route on the PHONE door first and the compositor door second (R53);
on the compositor only, the page's start/end lines through the real `heartbeat` usecase,
`server/usecases/stream-sessions/heartbeat.ts:72` → `recordAirings`, `server/sponsors/airings.ts:167`, into
`sponsor_airings`; the report through `server/sponsors/report.ts`). No hand-inserted airing row (review I6). Production
code only if a row is red, and then in its owning task.

**Hosts (R53).** The phone draws every stream since Stage A (`STAGE_A_START_MODE = "passthrough"`,
`lib/stream-settings.ts:31`), so the phone rows are the product's: they assert `sponsor_assignments` (the phone door
writes them, `567b69b752`) and NO `sponsor_airings` row, because airtime is recorded on the compositor alone (phone
airtime is raised with root as a Stage A follow-up, R53, not built here). The compositor rows stay as the second host:
the dormant airing path, still compiled and tested, with no new compositor-only work. The card and queue rows in the
stage file run on `host=phone` first, then the browser host.

**Set-up, derived (review I7):** sponsor settings `{enabled: true, frequency: "busy"}`, sponsors ticked at every tier.
Each file asserts its premise from the planner itself: `eligibleBreaks` (`lib/sponsor-plan.ts:173-190`) keeps a
`board_end` of carrom's declared size (`breakSizeOf`) under `busy` and drops the first one under `normal`
(`NORMAL_MINOR_EVERY`), and keeps a `game_end` under every dial — so a minor-break row without `busy` cannot pass by
accident.

**Do NOT touch:** the planner's rules; `assign.ts` beyond a red row's owning fix; designs.

- [ ] **Step 1: Failing rows**, the airing file's rows × {phone, compositor}, phone first, counted per kind
  (`board_end`, `game_end`):
  - **queued:** the BOARD slab is on air, so the break card and its sponsor wait; the board is taken back → card and
    sponsor never in `hold`; the next read deletes the assignment: 0 `sponsor_assignments` and 0 `sponsor_airings` rows
    for `sponsorMomentId(seq, kind)`.
  - **on air:** the card holds and the board is taken back → the card goes `out`. The SPONSOR holds and the board is
    taken back → it goes `out`, its id in `cutShort`; phone: no airing row and the assignment DELETED (no airing was
    recorded for it); compositor (dormant path): the end line `cutShort: true` → ONE row, `cut_short = true`, the
    assignment KEPT — both hosts asserted, phone first, so the difference is pinned.
  - **finished:** the sponsor rode out (compositor: one row, `cut_short` false; phone: its assignment, no row); a later
    board is taken back → no second row, no second assignment; the break card never holds again (a ledger id, never
    forgotten).
  - **re-entry (forget-ledger's killer):** the `game_end` card and its sponsor finished; `OVERLAY_RECENT_WINDOW` later
    module events push the break's event out of `recent` and the plan's window; the newest is taken back and the event
    is back in both (asserted on the route's answer) → neither holds again, and no second assignment.
  - **plan and window fallbacks (guard v3 rules 3 and 4):** the sponsor on air, then a read whose plan fell back
    (`fallBack("plan")`, the route's `fellBack` asserted) → it stays VISIBLE, drawn from `faces.plan` (`nextFaces`),
    until its hold ends; compositor: START and END `cutShort: false`, one full row; phone: its assignment kept. A
    break that opens on a plan-fallback read → its sponsor is not staged from that read (the card still airs), and the
    next plan-known read stages it once. A window fallback with the card on air → the card holds (not pulled).
  - **undo then redo:** the game-closing board taken back and re-recorded → a NEW `game_end` at the new seq with exactly
    one new assignment; the undone one's row exists iff it aired. Total rows = on-air showings, counted. The aired,
    undone assignment reaches `deleteUndoneUnaired` on ANY later read that opens the write transaction, because the
    planner lists it in `undone` on every complete read (`lib/sponsor-plan.ts:273`) and the transaction opens whenever
    `newAssignments` is non-empty (`assign.ts:306`; P23, review-2 m4). So three rows each assert the aired row KEPT:
    **one read** (the take back and the re-record land before the next poll), **two reads** (the take back, a poll,
    then the re-record), and **the next board** (the take back, then a later, unrelated board opening a break).
  - **A void that re-derives a later event (m2, the break half of H5u's out-of-order rows):** (b) an earlier foul voided
    so that a later surviving board now closes the game → a `game_end` opens at that board's seq with exactly one new
    assignment, its card airs once; (c) the reverse → the `game_end`'s card is absent on a known read (a ledger id,
    never forgotten): pulled if on air, never re-aired, and its unaired assignment deleted.
  - **A `core.forfeit` mid-match** → no break opens (E1's rule: the outcome is non-null), no assignment. Pair: the same
    ledger's next board without the forfeit opens one.
  - **Positive pairs:** the same sequences without the take back keep one assignment and one airing per break.
  - **R11 through the undo:** no recorded frame has a card and its sponsor co-present at any step (counted).
  - **A Correct of the board that opened a break (R56; gated, Sequencing 1)**, per kind, phone first: the card and
    its sponsor are the same moments (the original opener seq, T3's mapping) — queued → each holds once; on air → each
    holds to its end, never cut short (compositor: one row, `cut_short` false); finished → neither holds again. Exactly
    one `sponsor_assignments` row (phone) and at most one `sponsor_airings` row (compositor, dormant) for the break
    across the Correct, read by `sponsorMomentId(<original seq>, kind)`; zero rows for the replacement's seq. The
    planner half — `eligibleBreaks` not opening a second break at the replacement's seq — is the mapping's server side
    as merged (cricket T3/T4; re-pin by `replaces_event_id`); if no merged code applies it, this row reds and
    names that owner, and nothing is fixed here. Pair: a take back + re-record → a NEW break, one new assignment.
  - **A correction that opens a break which did not exist before (R60, Q13; gated — replaces round 7's R58 reading for
    breaks):** the board's corrected queen now closes the game (premise from the fold's `breaksOpened`: `board_end`
    before, `game_end` after — E1 keeps the major when both hold; else named and counted unreachable) → the `game_end`
    card airs ONCE and its break gets exactly ONE `sponsor_assignments` row (`sponsorMomentId(<root>, "game_end")`,
    phone; at most one `sponsor_airings` row on the compositor, dormant): a new fact, not a re-air. The `board_end`
    break it replaced is absent on a known read: its card and sponsor pulled if on air, never re-aired; its assignment
    deleted if unaired, kept if aired. The reverse (major → minor: the board no longer closes) keeps the root's frozen
    kind (R60a): no new airing, one assignment. Pair: a Correct that keeps the break's kind → the same moment (R56), no
    second assignment. Mutant: the new break treated as the old one's moment (R58's face swap applied to a break) → the
    airs-once row dies.
- [ ] **Step 2: FAIL where a guard is missing → its owner fixes it → PASS** with counts (+ `lib/__tests__/
  sponsor-plan.test.ts`, `server/overlay/__tests__/load-sponsor-plan.test.ts` and T4's file, each whole).
- [ ] **Step 3: Mutate once each** and paste the killers:
  - `assign.ts:186` — drop the `not exists (select 1 from sponsor_airings …)` clause: the one-read, two-read and
    next-board "aired row KEPT" rows all die on the compositor (the dormant path is where an airing exists to keep).
    Record any of the three that survives as a finding (the cricket plan's T4 Step 7 expects the same).
    (`deletable`'s `aired` filter, `:270-273`, is not this guard: it only decides whether the write transaction opens,
    and the delete inside filters `r.undone` by `foldedThrough` alone, `:318` — P23.)
  - **forget-ledger:** the re-entry row dies (the card and sponsor re-air).
  - **the pull gate removed:** the plan-fallback sponsor row and the window-fallback card row die.
  - `nextFaces` taking `plan` from a plan-fallback read: the plan-fallback row's visible half dies (the kept card
    draws nothing).
  - `stageIncoming` staging sponsors from a plan-unknown read: the break-on-a-plan-fallback row dies.
- [ ] **Step 4:** commit; ledger line "R40 breaks: browser proof in H13 (d)".

**Acceptance:** every break timing passes with its pair on both hosts, phone first; assignments asserted on phone, and
airing rows (compositor, dormant) equal on-air showings, never double; the `:186` mutant killed by the one-read,
two-read and next-board rows; the re-entry, fallback, re-derive and forfeit rows pass; the four guard mutants killed.

### Task H11: Match screens for group 3 (after the H0 sign-off)

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`. **Gate:** dispatch only with H0's verdicts recorded; build
what was signed, nothing else.

**Files:** Create `designs/other/scenes.tsx`, test `designs/other/__tests__/scenes.test.tsx`; Modify `other-design.tsx`,
CSS, 4 × `public.json` (strings of the signed page). Reuse cricket's `overlay.scene.*` keys (`matchNotFinished`,
`startingShortly`, `scheduled`, the two reconnecting lines — R63's wording, cricket T2's keys) and
`overlay.toss.breaksFirst`. The decided-by sentences are NEW `public.json` keys, because `fixture.decidedBy.*` is
`ui.json` only (P19): `overlay.result.tiebreak.<rung>` "{winner} won on rapid tie-break" (one per `TIEBREAK_RUNGS`
member, swept), `overlay.result.tiebreakScored.<rung>` "{winner} won on rapid tie-break ({score})" for each rung the
engine scores, and `overlay.result.won` "{winner} won" — the English copy of `ui.json:4936-4941`, 4 locales.

- [ ] **Step 1: Failing tests.** Per sport × {starting, toss (carrom), result, final (decided / undecided / abandoned),
  reconnecting} × {phone, browser, compositor}, with frames from `buildFrame` per host (counted):
  - **The scene card alone, on every host (R20; cricket round 13's I-1 rule, `frame.sceneBackdrop` dropped under R53):**
    no element of the design's scene render covers the full frame — the backdrop is the core's
    (`sceneBackdropFor(host)`), never the design's; any dimming stays inside the card's own box (per sport × scene ×
    host, counted).
  - The Reconnecting key from `frame.reconnectingFeed` (R28, R63): "Live score reconnecting…" on phone and browser,
    "Live stream reconnecting…" on the compositor — the expected text read from the dictionary per locale, never typed.
  - The countdown never negative; "STARTING SOON" without `scheduledAtMs`.
  - Chess result: METHOD, WHITE (from `chessFactsOf`), CONTROL (`timeControlText`, a label); the tie-break sentence
    when `outcome.method` starts `tiebreak_` (the rung's key, swept).
  - Carrom result: one row per finished game + QUEENS from `carromFactsOf.queens`.
  - Generic `win_loss`: the sentence alone (`overlay.result.won`), no empty row.
  - The box stays visible above every scene card (z-order).
  - **R59 riders (signed `g3m30b2`):**
    - (f) every end card is centred, top-aligned at the one card position every screen shares (the box, the lockup and
      the carousel stay where they are): the card's horizontal centre equals the canvas centre, and its top equals the
      other scenes' (per sport × scene × host, counted).
    - (g) after Result no title banner airs (cricket's 4 s post-Result banner has no break to hang on in these sports;
      whatever stages it, re-pinned in the cricket plan as merged, is not staged for `otherDesign`), from Result through
      Stream ended on every host, counted; and Stream ended draws no next fixture (no field carries one).
    - (h) names and codes as drawn: R49's short codes and R51's whole-name rule, the expected text from G2b's
      name-or-code function over the folded entrant (never typed).
  - No scene draws a chess clock (H8's scan over the chess scene frames, counted).
  - **R40 scene rows** (G3u's real-path driver, `undo-path.ts`, `host=phone` first; the scene read from `buildFrame`
    over the route's answer; per sport, counted):
    - The deciding event taken back while the Result scene is up → the scene returns to live and the box shows the
      undone state.
    - Taken back after `RESULT_TO_FINAL_MS` on a non-compositor host → Stream ended returns to live too.
    - Re-decide → Result once.
    - Chess `boardgame.tiebreak` taken back → the Result scene off, the tie-break chip back.
    - Positive pairs: no take back → the scene holds.
  - **R62 language sweep (scenes):** every scene × sport × 4 locales — NOT STARTED, STARTING SOON / SHORTLY, the Result
    sentences (`overlay.result.*`) and labels (METHOD, WHITE, CONTROL, QUEENS), MATCH NOT FINISHED, the toss line and
    R63's two Reconnecting lines (cricket T2's keys, consumed) — counted > 0. Mutant: "NOT STARTED" as a literal — the
    es / fr / nl rows die.
- [ ] **Step 2: FAIL → implement → PASS** with counts. **Step 3: Mutate:** a scene card positioned at `inset: 0` (a
  full-frame layer) — the scene-card-alone rows die on every host; the Result card left-aligned — (f) dies; the
  post-Result title banner staged for `otherDesign` — (g) dies. Killers.
- [ ] **Step 4: Visual** on the real page per sport × screen × backdrop (the core's) at 1920/1280/640 beside the signed
  mock; `:8765`. Commit.

**Acceptance:** every signed screen built; R20/R28 per host; R59's riders (f)–(h); visual parity with the signed page
(`g3m30b2`).

### Task H12: Gallery cells for group 3

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`. `/admin`: 1280 only.

**Files:** `components/overlay/gallery-matrix.ts`, `server/overlay/gallery-snapshots.ts` (H2–H4 fields per state),
`components/overlay/__tests__/gallery-matrix.test.ts`, `e2e/overlay-gallery.spec.ts`. The first two are the groups
plan's G7 files (review-2 m11): H12 adds group 3's axes and states to G7's matrix and snapshots, merged before this
branch starts, so the work is sequential; it changes no G7 row.

- [ ] **Step 1: Failing test** `every group 3 sport × its design × every scene × every state has a cell, counted`.
  States:
  - Chess: steady (White home, Black home); each drawn and decisive method family; tie-break pending / decided;
    no-method win; long names.
  - Carrom: steady, doubles, toss, board, queen, foul, game won, extra board, each `breakCards` kind (read from the
    design, so a new kind adds a cell).
  - Generic: `score` steady / press / won / drawn, `win_loss` before and after a press, W/O.
  - All three: MATCH WON / DRAW where reachable; each sponsor look; each match screen × backdrop.

  Count === the computed product, > 0.
- [ ] **Step 2: FAIL → implement → PASS.** **Step 3: Mutate** (drop the break-kind axis — the count dies).
- [ ] **Step 4:** `e2e/overlay-gallery.spec.ts` singly at 1280 — safe areas from `sceneCardSafeArea` and
  `sponsorSlots`; one `ovl-watermark` per cell, counted. Commit.

**Acceptance:** the cell count equals the product; gallery e2e green at 1280.

### Batch B review

**Agent:** `reviewer` over H6–H12 (and E3's two commits). Checks:
- Per-screen verdicts against `g3o29e05` and the signed H0 page (class 11).
- The four questions.
- R37 / R44 / R49 / R51 / C7 on every long-name frame; the X / X + 1 boundary pair per design, read from
  `BOX_NAME_MAX_CHARS`, never a typed 8.
- Each switch step tightened its sport's end-moment row to exactly 1, with its `outcomeMoments` mutant killed (I3).
- The carrom toss card comes from G1's producer, never a hand-built moment (I1).
- The R41 guard over the whole render and on-air root, and its positive pair; nothing under `components/overlay` or
  `server/overlay` reads `fixture_external_play` (`grep -a -rn "external_play\|externalPlay"`, 0 hits).
- R50: no design import outside the boundary (the ESLint block and the scan, with H2's one-level rows).
- No timer, fetch or log under `designs/other/`: `grep -a "setInterval\|setTimeout\|fetch(\|console\."`.
- E3: commit 1 is manifests + lockfile only.
- Owed e2e closed without weakened assertions.
- R40: H8u's outcome, P18 and toss rows with their premises asserted and its five mutants killed (forget-ledger's
  unreachability recorded); H9u's rows on `host=phone` first (R53) — assignments on phone, airing rows on the
  compositor (dormant) equal to on-air showings — set up at `busy` with the premise asserted, the `:186` mutant killed
  by the one-read, two-read and next-board rows, and its re-entry and plan-fallback mutants killed; H11's scene rows
  pass.

Findings to disk.

---

## Batch C — proof and docs

### Task H13: Seam proof per host, e2e, smoke, visual

**Agent:** `implementer-sonnet` / review `reviewer` — settled in round 5 (review-3 m8): the groups plan's G8 as merged
(round 5 `:1988`) runs the same seam proof on these types; the review is the `reviewer` pass, and the real-path rows
it builds on (H5u, H8u, H9u) are `implementer` tasks.

**Files:** Create `e2e/walkthrough/group3-overlay-seam.spec.ts`; Modify `scripts/smoke/suites/streamOverlay.ts`; the
specs left owed in the E2E ledger.

**Do NOT touch:** production code. A defect found here goes back with a failing test.

- [ ] **Step 1: Seam walkthrough.**
  - Ground rules: real producer → real hook (class 1); bridge build; realtime required per call; budgets derived from
    the constants (class 20).
  - Setup: sponsors ticked at every tier, settings at `busy` (I7, the premise asserted from `eligibleBreaks` on the node
    side); the page open BEFORE scoring.
  - **Hosts (R53):** every case runs on `host=phone` FIRST — the phone draws every stream since Stage A
    (`STAGE_A_START_MODE = "passthrough"`, `lib/stream-settings.ts:31`). The second hosts re-run cases unchanged:
    (a) on the compositor host (the dormant airing path) and (b) on the browser host `?key=`. No compositor-only step.
  - **(a) Carrom, `host=phone`.** Through the real API:
    - A board: BOARD slab, then — with E3 on the branch — the board-end card for `BREAK_CARD_HOLD_MS`, then ONE
      rotation look.
    - A foul with `delta > 0`: the offender named.
    - The game-closing board: GAME n WON slab, the game-end card, then the title banner.
    - An in-page recorder (rAF + MutationObserver) counts frames with a break card and a sponsor both in the DOM: 0 of
      > 0 observed.
    - One `sponsor_assignments` row for `<seq>:sponsor.game_end` (the phone door writes assignments, `567b69b752`) and
      no `sponsor_airings` row (airtime is the compositor's alone; phone airtime is a Stage A follow-up, R53).
    - Second host, the compositor (dormant path): the same case → the same assignment and ONE `sponsor_airings` row
      for that sponsor, `cut_short` false; `SIGNAL_*` heartbeat airings only for scenes (no break).
    - The box's numbers equal the engine fold of the `score_events` rows on the spec's node side, never typed.
  - **(b) Generic, `host=phone`** (second host: the browser `?key=`).
    - A +3 press: SCORE slab; a −1: nothing.
    - The final: MATCH WON; then the Result scene; then Stream ended after `RESULT_TO_FINAL_MS` (page clock procedure).
    - Zero assignment rows — because generic declares no breaks, not because of the host: the phone door writes
      assignments since Stage A `567b69b752` (review m15).
  - **(c) Chess, `host=phone`.**
    - A pairing card (board 3, home Black): the tile on the home row reads Black.
    - A checkmate: CHECKMATE slab, then the Result screen with METHOD / WHITE / CONTROL.
    - R41 on air: H8's `clockTextsIn` over every observed frame's whole on-air root — box, slabs, tag, lockup, cards,
      scenes (counted > 0), Starting soon's countdown and start time allowed in that scene only — returns `[]`
      (review-2 m10, R59e: no match timer), while the header shows the control label from the division's cfg.
  - **(d) R40 — a carrom board undone ON AIR, on the real pad.**
    - Setup: the board is recorded and taken back on the REAL pad — the `e2e/carrom-pad.spec.ts` rig and the pad's own
      take-back control (re-pin its testid from `components/v2/scorepad/v3/`). The overlay page is open on
      `host=phone` (R53) in a second context and never reloaded (the `UNDO_CASES` rule,
      `stream-overlay.spec.ts:779-857`).
    - Steps:
      1. Score a board → BOARD slab `data-phase="hold"`.
      2. Take it back while it holds.
      3. The slab leaves within one transport step (budget from the transport constants, class 20).
    - Then assert, in order:
      - the live cell, the header's board count and the breaker coin equal the engine fold of the remaining
        `score_events` rows (node side, never typed);
      - the in-page recorder counts the BOARD slab's id in `hold` exactly once across the whole run;
      - with E3 on the branch, the board-end card and its sponsor never reached the DOM, and zero `sponsor_assignments`
        rows exist for that seq.
    - Re-record the board → its slab airs once (a read saw the position fall, so its position id was forgotten, R52).
    - A Correct on the real pad, its atomic request (R55; gated, Sequencing 1), with the dock's `breaker` chip (where
      the rig's band offers it — asserted, else named and skipped; the board neither closes a game nor the match,
      asserted) after the re-recorded slab finished → the slab never re-enters `hold` (R52, BN2's browser twin).
    - Positive pair in the same spec: a board not taken back holds its full `OVERLAY_MOMENT_HOLD_MS`.
  - **(e) R40 end cards, `host=phone` first (R53).** Today `UNDO_CASES` opens the browser host
    (`/overlay/fixtures/<id>`, `stream-overlay.spec.ts:796`). Group 3's rows open the phone door first
    (`?host=phone&key=<the fixture's key>`, cricket round 13 `:258`, R31; the key is never logged), then the browser
    host as the second.
    `e2e/stream-overlay.spec.ts`'s `UNDO_CASES` (`:753-777`) gains `carrom` (the deciding board),
    `generic` (`generic.result`) and `boardgame` (`boardgame.result`) rows. The existing "decide → card up → undo → down
    → re-decide → up → undo → down, never reloaded" test (`:779-857`) runs them unedited (its card locator is the one
    the cricket/groups designs settled on — re-pin).
- [ ] **Step 2: Health titles** reach `seazn-overlay:ready` on each host in the same spec, `host=phone` first.
- [ ] **Step 3: Smoke** `streamOverlay.ts`: carrom, generic, boardgame → `ovl-design-other`; the unknown-key legacy
  assertion intact.
- [ ] **Step 4: Visual** at 1920/1280/640 against `g3o29e05` and the signed match screens. Files exist, differ, and the
  last capture comes after its state is on air (class 10); `:8765`.
- [ ] **Step 5:** each touched spec singly, passed/total per spec. Commit.
- [ ] **Step 6: Staging check** after the PR's stg deploy: one carrom and one generic fixture, on `host=phone` and the
  browser host (no stream starts the compositor, R53), one score each → the page moves within `KEEPALIVE_MS`,
  `data-transport="realtime"`. Paste what was seen.

**Acceptance:** the seam proofs green with realtime required, `host=phone` first; co-present frames 0 of > 0; R41
counted on air; the stg check seen.

### Task H14: Help and blog follow the product

**Agent:** `implementer-sonnet` / review `reviewer-sonnet`

**Files:** per `.claude/skills/docs-follow-product/SKILL.md`:
- Sweep `apps/web/content/help` and `apps/web/content/blog`:
  `grep -a -ri 'overlay\|score bug\|scoreboard graphic\|carrom\|chess\|sponsor.*break'`.
- Known candidates: `content/help/sports/carrom.md` (the stream section, if any), `content/help/scheduling/
  match-day-stream.md`, `content/help/sharing/sponsors-hub.md`, `content/blog/what-you-need-to-stream-a-match.md`.

- [ ] **Step 1:** Run the skill's sweeps. Update each page that describes what a viewer sees on a chess, carrom or
  generic stream:
  - the box and its header;
  - the result slabs;
  - carrom's board/game breaks (always on, R48) and which sponsor airs at each: a board end airs one as the org's
    frequency dial allows (every board end on Busy, every third minor break on Normal, none on Light), a game end the
    title sponsor on every setting (I7);
  - chess shows no clock, online or over the board — only the time control as a label (R41, R47).

  Blog goldens per the skill.
- [ ] **Step 2:** The skill's checks green, or a PR-body line per page saying why it is unaffected. Commit.

### Final: whole-branch review

**Agent:** `reviewer`. Diff `main...feat/per-sport-overlay-g3` (E3's two commits included) and, separately, the E1
engine PR. Checks:
- The four TEST-STRATEGY questions per task.
- One end moment per decided ledger, at exactly 1 for every group 3 sport after its switch; H1 keyed on `decidedSeq`.
- No event airs two carrom rule slabs (H5's rule 3 gate).
- Every engine-equality row (H2–H4); I13's excluded ledgers counted.
- One person-id strip — G2's keyed table, with the boardgame and carrom rows — and its sweep across every sport.
- The `-v8` key, set once; R50's boundary with H2's one-level rows.
- The R41 guard + pair, over the whole render and on air.
- R51 names in every box, the boundary pair from the constant.
- R40 rows:
  - every Undo-matrix row closed in its owning task (H1, H5u, H8u, H9u, H11, H13 (d)/(e)) with pairs and counts;
  - R59: chess draws no match timer (H8's scoped scan, its put-back mutant killed); H11's riders (f)–(h);
  - R62: one language sweep, extended by H6, H7, H8, H9 and H11, its count > 0 per locale and each literal-word mutant
    killed; R63's Reconnecting lines drawn from cricket T2's keys;
  - R65: generic is the fallback (H7, its null mutant killed; T1's row rewritten); the legacy bug deleted at H8 Step
    4b behind its gate; the registry sweep (count > 0) green; no smoke legacy assertion left, and no absence or
    removal guard test anywhere in the diff (owner 2026-11-30);
  - the Correct rows only where the pad offers one, on the atomic Correct as merged (R55; its PR and T3's R56 mapping
    on `main`, none gated off); R52's BOARD rows (a Correct silent, a new board once, game 2's BOARD 1 included, BN5b
    and BN8 across the game boundary); BN6 "never both"; R56's same-moment rows for BOARD n, GAME n WON, MATCH WON /
    DRAW, chess's slabs, FOUL, SCORE and the break with its sponsor (one assignment); BN10's agreement; R58's
    kind-change rows (H1, H5u BN11, H8u), a kind change never re-airing; R60's new break once with one assignment
    (H9u);
  - every e2e and real-path proof on `host=phone` first (R53); assignments on phone, airing rows (compositor, dormant)
    never double; the `:186` mutant killed;
  - T3's guard v3 mutated over group 3's rows and killed: forget-ledger, `isProvenUndone` → `true` and → `false`, the
    null check, the pull gate, `nextFaces` and `stageIncoming`'s plan gates; R52's key-back-to-ledger and per-game
    `board` mutants; R55's split-request, R56's two mapping mutants and R58's kind+rootSeq mutant.
- No timer/fetch/log in a design.
- Every owed e2e closed in the ledger; H0 verdicts honoured by H11.
- C1–C14, P1–P27 and R41–R53 in the PR body.
- Help/blog done or justified.

Findings written to disk beside this plan.

---

## Owner answers (2026-11-30), and one new question

The round-1 questions are ruled; none is restated here as a recommendation.

| Round-1 question | Ruling | Where it lands |
|---|---|---|
| Q1 — when carrom's release reaches the app | R42: with W6's 11.x bump — the carrom minor after it lands | E3, Sequencing 3–4 |
| Q2 — build online chess clocks (H10) | R41: no — chess never shows a clock, online or OTB | H10, its mock frame and H13's online case dropped; H8's guard |
| Q3 — design order | R43: carrom → generic → chess | C9, Sequencing 1 |
| Q4 — names on group 3 slabs | R44: singles slabs initial + surname | C7, H5 |
| Q5 — carrom "other" adjustments | R45: no slab | C5, H5 |
| Q6 — a drawn chess game that goes to a tie-break | R46: a DRAW slab | C3, H5 |
| Q7 — static time control in the chess header | R47: a static label | C8, H8 |
| Q8 — engine rules row for carrom's breaks | R48 records "carrom breaks always on; no setting" (P22); C10 stands | C10, Global Constraints |

Inherited: R49 (short codes, G2b) → C7, H6–H8; R50 (the designs import boundary, cricket T1 Step 8a) → Global
Constraints, Batch B, H2; R51 (name whole up to `BOX_NAME_MAX_CHARS` = 8, G2b) → Global Constraints, C7, Batch B, H6–H8;
R55 (the atomic Correct, its own PR) → Prerequisites, Sequencing 1, P25, Q10, H5u BN6, H8u; R56 (a corrected event is
the same moment) → the Keyed table, H1, H5u BN9–BN10, H8u, H9u; R58 (a kind-changing correction never re-airs) → the
Keyed table, H1, H5 rule 2's root stamp, H5u BN11, H8u; R59 (mocks `g3m30b2` signed off) → H0 done, H8 (no chess match
timer), H11 (riders f–h); R60 (a correction that opens a new break airs it once) → H9u; R62 (every overlay word in the
org's language) → Global Constraints, H6–H9, H11; R63 (the Reconnecting lines) → Global Constraints, H11 (cricket T2's
copy); R65 (the legacy bug deleted, generic the fallback) → H6/H7 (smoke, fallback), H8 Step 4b; R57 (sponsor logos
preloaded) is the cricket plan's T4, nothing owed here. Orchestrator calls owed: P23 for the cricket plan's T4 Step 7
(H13's agent is settled, round 5).

**Q9 (review-2 m7) — ruled R52 ("Q9 Ok", 2026-11-30, spec `5c9e694735`).** A late attribution no longer re-airs a BOARD
slab: BOARD n is position-keyed by its game and its number in that game (C14, P26; round 5), so a Correct after the slab
finished updates the wire silently and never re-airs, and a new board airs once → H3 (`game`, `board`), H5 (the key and
the registration), the matrix, H5u BN1–BN8, H13 (d). Round 3's recommendation (accept 2 and 3 airings) is withdrawn.

**Q10 (P25) — closed by R55 (2026-11-30, spec `5f2dc20433`).** No flash is accepted: a Correct becomes one request that
voids and re-records atomically (`fix/atomic-correct`, its own PR), and R56 makes the replacement the same moment. Round
4's recommendation (accept the one-round-trip flash) is withdrawn; BN6 is now the "never both" row with a split-request
mutant (H5u).
---

## Self-review

1. **Spec coverage.** Each requirement maps to a task:

   | Requirement | Where |
   |---|---|
   | R30 design A | H6–H8 |
   | Carrom breaks (R30, R48) | E1–E3 + H9 |
   | Moments in order | H5 |
   | Header strip at phone size | H6–H8 visual at 640 |
   | R32, R41, R47 | H8 guard + pair, H11 scenes, H13 (c) |
   | R18 | H2 (chess), H3 (carrom), H4 (generic) |
   | R38 precedent | G2's keyed table, + the boardgame and carrom rows, H2/H3 |
   | R37, R44, R49, R51 | C7, H5, Batch B's box-name rows, H6–H8 |
   | R11 | H9 + H9u + H13 recorder |
   | R40 undo | Undo matrix → H1 (unit), H5u (design-free: wire/frame/slab queue on G3u's driver; P17 consumed), H8u (outcome, DRAW, P18, the carrom toss), H9u (breaks, assignments, airings), H11 (scenes), H13 (d) on-air e2e on the real pad, (e) end cards |
   | R52 BOARD n position-keyed | C14, P26, H3 (`game`, `board`), H5 (key, registration, mutants), H5u BN1–8, H13 (d) |
   | R53 phone first | Global Constraints, H5u, H8u, H9u, H13 |
   | R42 | E3 |
   | R43 | C9, Sequencing |
   | R45, R46 | C5, C3, H5 |
   | R50 | Global Constraints, Batch B, H2's one-level scan |
   | R13/R16/R17/R20/R28/R63 | H0 + H11 (R63's copy is cricket T2's) |
   | R62 language sweep | Global Constraints; H6, H7, H8, H9, H11 (one sweep, each extends it) |
   | R65 legacy bug deleted, generic fallback | H6 (smoke), H7 (fallback, T1's row), H8 Step 4b (gate, delete, sweep) |
   | R21–R25 | E3 (planner by size), H9, H13, core watermark, H6–H7 header timer (chess none, R59e → H8) |
   | Long names | every design task + H0 |
   | Strings | per task, 4 locales (P19 for the Result sentences) |
   | Help/blog | E3, H14 |
   | Gallery | H12 |
   | E2E per host | H13 (a)–(e) |
   | Seam proof extended | H13 |

   Not placed: chess move counts (not collected, R7-40); carrom strike-by-strike (engine tier 2/3, not modelled).
2. **Step scan.** Every task names files, test names with their expected-value source, the command and the mutants.
   Open choices are listed as C1–C14; the round-1 owner questions are ruled (R41–R48), Q9 by R52, and the host by R53;
   Q10 is closed by R55, and R56 rules the corrected moment.
3. **Type consistency.** Each name is defined once (H1/H2/H3/H4/H9) and used with the same name after: `outcomeMoments`,
   `OutcomeMoment`, `matchDrawnMoment({live, baselineSeq, msg})`, `stripSummaryPersonIds` (G2's table; + boardgame,
   carrom rows), `DERIVED_BY_SPORT`, `DerivedHook`, `chessDerivedAt`, `carromDerivedAt`, `derived.resultHeadline`,
   `chessFactsOf`, `timeControlText`, `carromFactsOf`, `derived.carromBoard {game, board, side, points,
   queenScored}`, `PositionProducer` member `"carromBoard"`, `POSITION_OF.carromBoard`, `carromBoardPositionOf`,
   `carromBoardKey`, `CARROM_BOARD_KEY_STRIDE`,
   `derived.carromGame {game, result, score, games, matchOver}`, `OverlayLiveData.{chess {variant, control, controlKey},
   carrom}`, `otherDesign`, `BoxShell`, `OTHER_BREAK_CARDS`, `clockTextsIn`, testid `ovl-design-other`; consumed
   unchanged: `decidedSeq`, `matchWonMoment`, `breakCardMoment`, guard v3's `MomentRead {lastSeq, known, positions}`,
   `stageRead(d, sportKey)`, `isProvenUndone`, `retractBy`, `POSITION_OF`, `momentSource`, `nextFaces`, `readKey`,
   `OverlaySource`, `fellBack`, G1's `tossMoment` / `tossPositionOf` / `tossSourceOf` / `playStartedOf`, G2's
   `SUMMARY_PERSON_PATHS`, G3u's `undo-path.ts`, G2b's `BOX_NAME_MAX_CHARS`, `eligibleBreaks`, `runAmend`, `amendPlan`,
   `canAmendRow`, `isPartialDockAnswer`.
4. **Review Focus.** Each of the six lines has its test in the owning task (E1/H3/H5, H3/H5u, H1/H5, H8/H13, H4/H5/H7,
   H3/H5/H5u/H13).
5. **Proportion.** Signatures, rules and test names only; no design body is written here.
