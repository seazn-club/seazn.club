# Review: per-sport overlay, groups 1 and 2 plan

Plan: `docs/superpowers/plans/2026-11-30-per-sport-overlay-groups-1-2.md` (4664741d8a, 22d86b4388).
Against: the cricket plan (round 8, b9b8fbfeb5); spec §1 R1–R38 (**R33–R38 landed in bcd225c6a6, after this plan**)
and §10; the group 1 mock `g1c29b07/v2.html` option A; the group 2 mock `g2s29d03/index.html` option A;
TEST-STRATEGY.md; `.claude/agents/*.md`.
Engine pins were checked at `seazn-club/seazn.club.engine` tag `v10.0.4` (`src/sports/...`). App pins were checked at
`9e88bcd173`.

**Verdict: Needs fixes.** 0 Critical, 8 Important, 16 Minor.

The plan's architecture is sound and its engine premises hold. It needs one revision round, for three reasons:
- It predates six owner rulings: R37 overrules C5, and R38 requires a strip that the plan only notes.
- Its `draws` declarations break the T1 contract, and they drop tennis's live toss card.
- Several behaviours shown in the mocks have no key and no data on the wire.

---

## 1. Spec compliance

| Rule or constraint | Plan | Judgement |
|---|---|---|
| Builds on T1–T9 without redoing them | It extends the seam, sequencer, tiers, T5b's `serve`, T7 and T8 (G1, G5a, G7). Nothing in T1–T9 is rebuilt. | Holds |
| Frozen title-health protocol; no timed overlay reads; `sponsors_changed`; R31 Camera only | Nothing touches `overlay-health.ts`, the transport, the stream mode or the sponsor channel. G8 Step 2 re-proves the titles. | Holds |
| Migration numbers follow Stage A | No migration in this plan. | Not applicable |
| R11 | G1 property with `break-card`; G4b and G5b DOM sweeps; G8 recorder. | Holds |
| R22 | C5 (:108-110) reads R22 as "persons inside a side only". | **Superseded by R37**, see I1 |
| R33 (C4), R34 (C6), R35 (Q3), R36 (Q4) | Still framed as calls the owner "may overrule" (:97-113, :161-163). | Harmless, but must be rewritten as rulings (I1) |
| R37 | Box shows a surname (`boxNameOf`, :695-699); a singles side's cards and slabs use the full name (C5). | **Defect**: R37 requires the short code in the box and initial + surname on cards (I1) |
| R38 | P12 (:95) only notes the ids; G4b's guard covers rendering only. | **Defect**: R38 requires G2 to strip them (I2) |
| R13, R16, R17, R20, R28 | G0, then G6, gated on the sign-off. | Holds |
| R23, R24, R25 | G4b and G5b; designs draw no logo (P7); G5a header. | Holds |
| C7 (screens reuse cricket's options) | Matches R16 "per-screen option as cricket's". | Sanctioned |
| C6 | Already engine law, so it is not a call (M1). | Harmless |
| G0 gate | Only G6 waits on it (:175-176, :764). G0 writes nothing to the repo (:234-237). The pair is disjoint. | Holds |
| Agent types | G1–G3 use `implementer`/`reviewer` (Opus by frontmatter) on the seam and the wire. Designs use `-sonnet`, as cricket's T6a/T6b did (cricket plan :1552, :1592). No `model:` override. | Holds |

## 2. Strengths

These are load-bearing for the verdict.
- **Engine premises are true.** All of these re-pin at v10.0.4:
  - P3: football has no break phase. The HT whistle pushes the next period (`football.ts:1195`); the break is opened at `:3590`.
  - P4: §9.6 keeps cards out of the summary (`football.ts:2969-2973`).
  - P8: no payload projector or moment rule for these events (`recent.ts:148-161`, `overlay-moments.ts:389-405`).
  - P10: there is no minute on the wire.
  - P11: tennis is the only sport here with a toss (`overlay-toss.ts:46-53`).
  - P1: the keeper is recorded on the attempt (`period/kernel.ts:419-424`).
  - P2: shots appear only when tracked (`:2900`).
  - Every §11.4 break kind and size.
- **The cache bump order is correct**: T5 moves to v6 and G2 to v7 (`load.ts:116-118`'s rule), with the ledger test.
- **The shoot-out tally comes from the void-resolved fold**, so a `void: true` retake and a `core.void` kick are both covered.
- **"Opened mid-interval" and "undo the break"** are pinned on both the wire (G2) and the producer (G3), each with a mutant.

---

## 3. Issues

### Critical

None.

### Important

**I1. The plan predates R33–R38, and R37 overrules C5 and part of G5a.**
- Plan lines:
  - C4, C5, C6 and Q1–Q4 (:97-113, :161-163);
  - the long-name constraint (:54) and §11.6 (:155-156);
  - G0 Step 2 (:244-245);
  - G4a's GOAL slab, "full side name (C5)" (:598);
  - G5a's `boxNameOf` person branch (:695-699), its names rows (:717-719), and ACE "server named per C5" (:720);
  - Review Focus 4's box half (:72-74).
- Evidence:
  - The spec at :62 says R37: "the score box uses the short code (long-name rule); player cards use initial + surname (R22). The groups plan's C5 … is overruled (groups plan Q5)."
  - R33–R36 (spec :58-61) settle C4, C6, Q3 and Q4.
  - The spec cites "Q5" and "Q6", but the plan has no Q5 or Q6.
- Fix:
  - Rewrite C4, C6, Q3 and Q4 as R33–R36. Replace C5 with R37 and add Q5 and Q6 with their rulings.
  - For singles, the box reads `OverlaySide.short`. That code comes from `disambiguatedShorts` (`lib/public-site.ts:925-934`) through the person ladder. `boxNameOf`'s person branch is then not needed for singles. Keep or drop it for doubles by stating which rule applies to a pair code.
  - Slabs, break cards, the match tag and starting-soon tiles name a singles side as initial + surname, and each partner of a pair the same way.
  - Re-pin Review Focus 4's box half on the short code of a masked youth name, such as "Arun K.". Its expected value comes from `disambiguatedShorts` over the masked display name, not from a surname rule.
  - G0 draws to R37.

**I2. R38 requires G2 to strip the ids; the plan's field list is incomplete, and its acceptance line cannot be met as written.**
- Plan lines:
  - P12 (:95) says "Designs read no person … (G4b guard test)";
  - G2's acceptance says "no person id on the wire" (:480), repeated at :549 and :865;
  - G2 has no strip step (:411-431).
- Evidence:
  - The period kernel's `summary.detail` carries person ids in five places, not three:
    - `suspensions` (`period/kernel.ts:2887`);
    - `discipline` (`:2888`);
    - `goalLog` (`:2891`);
    - `shots[].person` and `.goalkeeper` (`:2900`; `ShotRecord` `:602`);
    - hockey's `escalate`, which is a sorted list of PERSON IDS (`:2901`; `escalationHints`, `period/suspensions.ts:275-281`).
  - `projectOverlayLiveData` passes the summary through whole (`server/overlay/project.ts:225`).
  - Nothing in the overlay reads those person fields:
    - `disciplineList` (`lib/public-site.ts:417-435`) keeps `person`, but its only overlay caller, `detailOf` (`lib/overlay-model.ts:578-588`), reads only `side` and `classKey`;
    - `-a` greps for `goalLog`, `suspensions`, `escalate` and `.person` under `components/overlay` and `lib/overlay-*` find no reader.
- Fix:
  - G2 strips, inside `projectOverlayLiveData`, every person-bearing key of `summary.detail`: `person` and `goalkeeper` on each entry of `suspensions`, `discipline`, `goalLog` and `shots`, plus `escalate` whole. Keep `side`, `classKey` and `expiresAt`; the bug's detail band and G4b's timers read them.
  - The test seeds a hockey ledger with a named card, a green, a goal, a shot and a suspension. It asserts each seeded id is absent from `JSON.stringify` of the live data on BOTH doors, counted (> 0 seeded). It also asserts that `disciplineList` still returns the same `(side, classKey)` rows.
  - Mutants: drop the strip, and leave `escalate` in.
  - PR body "Found, not fixed": `public_fixtures_v` still publishes `m.summary` with these ids to the match centre (`db/migration/deltas/V499__w4_fixture_joint_winners.sql:37`). R38 scopes the strip to the overlay wire.

**I3. The `draws` declarations break the T1 contract, and the switch drops tennis's toss card.**
- Plan lines: G4a `draws` is `moment, break-card, sponsor` (:575); G5a uses the same (:694); G1's contract row (:342) never amends T1's.
- Evidence:
  - The cricket plan's T1 `design-contract.test.tsx` asserts that every design's draws "contains moment, toss, over-card, sponsor" (cricket plan :520-521; N6 at :251-252).
  - The core stages only `design.draws` (plan :178).
  - Tennis airs a live toss today through `tennisTossOf` and `overlayTossOf` (`lib/overlay-toss.ts:46-66`), drawn as a `toss` item by the legacy bug, which declares `toss` (cricket plan :493).
  - At G5b's switch the tennis toss card leaves the live page without notice, and at G4b the T1 contract test goes red. A Sonnet builder's likely "fix" is to add kinds the design does not draw.
- Fix:
  - G1 (Opus, the seam) amends the T1 contract to: draws ⊇ {moment, sponsor}; `toss` iff the sport records a toss (the arms of `overlayTossOf`); `over-card` and `innings-card` iff the design draws them.
  - G5a declares `toss` for tennis and draws it. G0/G6's Toss B is its look.
  - Add a regression row: a tennis toss before the first point airs the toss card on the set design.

**I4. `intermission` clears too early on a clock correction, and never clears on a ledger with no clock.**
- Plan lines: the rule (:412-416) clears on "a later applied event whose type ends `.clock`"; the tests (:436-444).
- Evidence:
  - `football.clock` is `{at?, running}` (`football.ts:462-465`).
  - The pad publishes it on Start/Pause AND on every Correct tap (`pad-host.tsx:2704-2722`, call sites `:2733`, `:2770`). A Correct made during half-time publishes `running: false`, which clears `intermission`, so the cell flips from `HT` to `45:00` while the teams are off. That defeats Review Focus 1.
  - The opposite direction: a scorer who records the whistles but runs no clock (fixture console, API) never sends `.clock`. The HT label then sits through a goalless second half until full time.
- Fix:
  - Clear only on a `.clock` with `running: true`, or on a goal, kick or attempt.
  - Either set `intermission` only when the active ledger holds a `.clock` event, or state what a no-clock ledger shows.
  - Rows: a Correct at HT leaves the interval open; a Pause at HT leaves it open; the no-clock ledger case.
  - Mutant: clear on any `.clock`.

**I5. Football's quarters mode (mini-soccer) is unplanned, and its labels come out wrong.**
- Plan lines: G4a period keys (`overlay.period.H1` "1ST HALF", :576-577); the interval table "HT after H1" (:591-594); §11.4 football row (:138); G2's intermission fixtures (:436-444).
- Evidence:
  - With `cfg.halves === 4`, quarter 1 reuses phase `"H1"` (`football.ts:504-509`).
  - The break rule makes the whistle after `H1` a `period_end` and makes `half_time` the Q2→Q3 whistle (`football.ts:3583-3590`).
  - So a mini-soccer stream labels Q1 as "1ST HALF". The pair (`period_end`, `H1`) reaches the label table, which has no row for it. A test that enumerates pairs "from G2's fixtures" never sees the pair, because the fixtures are built for halves only.
- Fix:
  - The football period and interval labels read `cfg.halves`. With 4, `H1` reads QTR 1 and END Q1.
  - G2's intermission fixtures add a quarters ledger, with its `variant` read from the module's presets.
  - G4a's counted sweep iterates both halves and quarters configurations.

**I6. R33's "clock minute" does not describe hockey or ice hockey; the plan follows the mock instead of the ruling.**
- Plan lines: C4 (:105-107); `minuteOf` for the period kernel, which computes a cumulative minute (:423-425); the test "hockey Q2 13:10 → `28`" (:457).
- Evidence:
  - Hockey's clock runs per period and is capped at the period length (`clockLabelAt` cap, :326, "hockey capped `15+`"). At Q2 13:10 the screen reads `13:10`, so R33 read literally gives `13'`.
  - The mock draws `28'` and `41'` (g1 hockey frames: "PEN. CORNER … SAVED 28'", "PEN. STROKE … SCORED 41'").
  - Ice hockey counts DOWN (G1), so a literal "on-screen minute" would be the time remaining.
  - R33's text (spec :58) gives only football examples.
- Fix:
  - Put the period sports to the owner as a RECOMMENDATION: a cumulative match minute, as the mock shows; R33 as written stays football's rule.
  - Record the answer as a ruling before G2. Until then, G2's hockey and ice-hockey minute rows are provisional.

**I7. Mock strings and data that have no key and no wire field.**

The plan's own acceptance includes "Read every string a customer reads" (:681). The gaps:

- Group 1:
  - Ice hockey uses ordinals: the period cell `2ND`, the break card `END OF 2ND PERIOD`, and per-period rows `1ST 1 – 0`, `2ND 2 – 1` (g1 frames A3/A4). The plan's keys are `overlay.period.P` "PERIOD {n}" and `overlay.break.endOfPeriod` "END OF PERIOD {n}" (:577, :630). Ordinals need a per-locale form in 4 dictionaries.
  - The `PENALTY MINUTES 4 – 2` row (A4) has no key and no wire field. G2 would need a per-side sum of the effective minutes (see M4).
  - `OFF FOR THE MATCH` for a hockey red (g1 hockey card frame) has no key. The plan's rule is "`permanent` → no timer" (:661) with no text.
  - Shoot-out `KICK {n}` per side (the A shoot-out frame) has no key.
  - The set-piece outcome is `AttemptOutcome.optional()`, which includes `scored` (`period/kernel.ts:453-463`). The mock shows "PEN. STROKE … SCORED". The plan keys only the `PenaltyOutcome` members `saved`, `missed` and `post` (:509-514).
  - The mock's football penalty slab reads "PENALTY … SCORED 57'". The plan routes a scored penalty to the GOAL slab. That is a fair choice, but it is undecided against the mock: state it as a call.
- Both groups: the title banner's break label, `TITLE SPONSOR · END OF 2ND PERIOD` / `TITLE SPONSOR · SET BREAK`. Neither plan keys it (the cricket plan keys only `overlay.sponsor.presentedBy`, :1227).
- Group 2 (g2 frames A2–A8):
  - "CHANGE OF ENDS, SET 2", "INTERVAL, GAME 2" and "TIMEOUT, GAME 3": the plan has no numbered changeover, interval or timeout keys (:741-742);
  - "SERVING {name}" on the changeover card;
  - "GAME 2, LIVE 11 – 8";
  - "FINAL SCORE IN SETS" / "IN GAMES".

Fix:
- Add each key to its owning task, with an engine source for every data row:
  - penalty minutes: a G2 field;
  - the kick ordinal: derived from `shootout.kicks`.
- Sweep set-piece outcomes against `AttemptOutcome.options` (importable from `@seazn/engine/core`, as `period-shared.ts:37` does).
- Make G4b and G5b assert one string per mock caption, counted.

**I8. The e2e lists owed by the switches miss the sponsor specs that seed these sports, and their budgets now need a 6 s break card.**
- Plan lines: G4b's owed list (:623-627); G5b's (:737-739). The greps named there (`ovl-bug`, `ovl-serve`) would not find these specs.
- Evidence:
  - `e2e/walkthrough/sponsor-stream-matrix.spec.ts:202` streams volleyball. At `:553` it waits on `ovl-side-home`, and at `:556` it expects the set end's sponsor card within `OBS_CARD_MS`. After G5b the break card holds `BREAK_CARD_HOLD_MS` first.
  - `e2e/sponsors-edge-cases.spec.ts` seeds hockey (`:193`) and volleyball (`:265`, `:410-411`).
  - `e2e/walkthrough/sponsors-journey.spec.ts:177-178` seeds volleyball and hockey.
  - `e2e/overlay-readability.capture.ts:127`, `:149` seeds badminton and reads `ovl-bar` and `ovl-bug` (`:106`, `:145`).
  - CI runs e2e only on a push to `main`, so a miss surfaces after merge.
- Fix:
  - Sweep by behaviour, not filename (AGENTS.md class 16): grep -a every e2e file for the seven sport keys together with `ovl-side-` / `ovl-sponsor-` / `ovl-bug` / `ovl-bar`, and list every hit as owed.
  - Re-derive each sponsor wait from the constants (class 20): card hold + `BREAK_CARD_HOLD_MS` + slack.
  - Say whether the new designs keep the `ovl-side-*` testids or whether those specs move to a new anchor.

### Minor

**M1.** C6 is engine law, not a call (:111-112; the test at :649-650).
- Evidence: `cardCounts` already counts `second_yellow` as a yellow and a red (`football.ts:1275-1284`), and so do `playerStats` `yellow_cards`/`red_cards` (`:3121-3128`).
- Fix: derive the expected counts from the module's `playerStats` predicates over the folded cards, not a Law 12 table typed into the test.

**M2.** `intermission` absence: the rule contradicts the tests.
- Evidence: the rule says it is absent "for a sport that declares no breaks" (:416). The tests expect badminton and cricket to be `undefined` (:443-444), and a cricket fixture to carry none (:463-464). Both sports declare breaks (§11.4 :142; cricket T5).
- Fix: scope the field to "sports whose breaks change phase" (or to group 1) in both places.

**M3.** `shootout.next` after a decided shoot-out (:420-421).
- Evidence: `footballNextKicker` is pure over the kicks (`football.ts:2765-2767`), so it still names a side after the decision. The period kernel's `shootoutNext` is null outside `SHOOTOUT` (`period/kernel.ts:2882-2885`).
- Fix: `null` once the outcome is decided, with a test row.

**M4.** `suspensionMinutes` precedence wording (:426-428).
- Evidence: the plan says "never `payload.minutes ?? x` re-implemented". The record stores `minutes` only when one was awarded (`period/suspensions.ts:111-121`), so "the record's minutes, else the class nominal" IS the engine's `payload.minutes ?? cls.minutes` (`period/kernel.ts:1332`, `:1348`).
- Fix: name the one allowed reading (the record's `minutes` ?? the resolved cfg's class table), or derive it from the engine's own `expiresAt − startedAt`. Keep the awarded-≠-nominal rows in both directions (class 19).

**M5.** Strength format (:661-662).
- Evidence: the engine emits `"5v4"` (`period/suspensions.ts:191-199`). The test feeds `detail.strength "5 v 4"`.
- Fix: take it from a folded ledger and parse the engine's format into `{a} v {b}`.

**M6.** Timers drop the pad's later-of reading (:659-660).
- Evidence: the cited rule is `boxOf`, which measures against `laterAsOf(clockAt, state.asOf)` (`period-shared.ts:544`, `:613`; R6 fix pass 4, finding 3).
- Fix: either explain why `frame.clock.reading` cannot be stale on the overlay, or carry `asOf`.

**M7.** "P1" means two things.
- Evidence: the plan's P1 (:84) is the claim about the hockey shooter. "(P1)" at :146 is the engine's one-major-per-event rule, and :656 uses the plan's.
- Fix: rename one of them.

**M8.** Youth shoot-out attempts (:447-448).
- Evidence: `KO_VARIANT_PRESET` is private and applies to the KNOCKOUT preset only, for `youth` and `mini-soccer` (`football.ts:2772-2775`).
- Fix: name the public reader (the module's knockout preset for a variant) and add a `mini-soccer` row.

**M9.** `PenaltyOutcome` is not exported (:510, :534).
- Evidence: `@seazn/engine/sports/football` maps to `sports/football/index.ts`, and that file (:2-25) does not export `PenaltyOutcome`.
- Fix: read the schema off `football.eventSchemas["football.penalty"]` (`football.ts:488-499`, `:2782`).

**M10.** The `names.ts` "verbatim move" is not verbatim (:568-569, :603-605).
- Evidence:
  - The masked guard changes cricket's `initialSurname` ("first token's initial + '.' + the rest", cricket plan :1561).
  - Detecting a masked name by its string shape contradicts `isPersonNameMasked`'s rule (`lib/name-display.ts:107-112`), and `RecentPerson.masked` exists (`lib/overlay-recent-types.ts:30-32`).
  - G2's shoot-out `taker`/`keeper` is a bare string with no `masked` flag (:395).
- Fix:
  - Commit 1 is the pure move.
  - Commit 2 reads the `masked` flag, with cricket rows added.
  - The shoot-out kicks carry `{name, masked}`.

**M11.** Required `SportDesign` fields are not declared (:573-576, :693-694).
- Evidence: `overCard`, `sceneCardSafeArea`, `sponsorSlots` and `lockupBox` are all required (cricket plan :483-490). G4a and G5a declare none of them, and the slot files arrive only in G4b/G5b.
- Fix: G4a and G5a declare inert values, and the contract test covers them.

**M12.** The period-kernel minute and labels beyond Q/P (:423-425, :577).
- Evidence:
  - OT2's minute must include OT1's length. "Regulation periods before" does not; `phaseLengths` does.
  - The kernel also has halves mode (`periods.count === 2` → H1/H2) and OT1..OTk (`period/kernel.ts:715-724`).
- Fix: add label and minute rows for both.

**M13.** G1's union row fails for group 2 (:330-331, the mutant at :349-350).
- Evidence: `after_goal` is not a tennis, badminton, table tennis or volleyball kind.
- Fix: test `breakCards ∪ (NO_CARD_BREAKS ∩ declared) === declared`, plus a disjointness row. The widening mutant is killed by the disjointness row.

**M14.** `matchWonMoment` keys on a mount boolean (:503-506, :530-532).
- Evidence: mount on a decided fixture, void the deciding rally, then decide it again: MATCH WON never airs. There is also no forfeit or walkover row, although the rule names "a forfeit with nothing played".
- Fix: baseline on the seq that decided the match. Add a walkover row (W3 `departed`) and a retirement row.

**M15.** G0's "with G2 landed" (:257-258) is false while G0 runs beside G1–G3.
- Fix: mark G2-sourced data "(G2)" rather than nothing.

**M16. G4a Step 6 and G5a Step 4 cannot be run as written** (:609, :725).
- Evidence: the T8 gallery renders `designFor(sport)` (cricket plan :2120). The designs are not mapped until G4b/G5b.
- Fix: name the harness (for example, an `/admin` gallery design override, or `renderToStaticMarkup` + Playwright `setContent`), or move the visuals after the switch.

---

## 4. Gap hunt (beyond the plan)

1. The R38 strip list is two fields short (`shots`, `escalate`). See I2.
2. `public_fixtures_v` publishes the same ids to the match centre. This is outside R38's scope; it belongs in the PR body (I2).
3. Clock-less ledgers keep `HT` up (I4). This shape shipped before as "a guard that swallows a legitimate arrival" (class 13), here in the clearing direction.
4. Sponsor e2e budgets now sit behind a new 6 s hold (I8, class 20).
5. The footballers' quarters variant and the period kernel's halves and OT1..k mode are both reachable through presets, and neither is covered (I5, M12).
6. Under R37, a masked youth singles player's box code comes from the existing person ladder. Nothing yet pins what that code reads for "Arun K." (I1).
7. `footballCards` for a match with no cards: the plan does not say whether it reads `[0,0]` or `null`. The break card's YELLOW and RED rows depend on it. Add an empty-case row.
8. A suspension ended early (`<key>.suspension.end`) or voided: G4b's timers test has no row for the timer leaving.

## 5. The four questions

1. **Second call.**
   - Covered: re-sent windows keep the same id (G3 :526, :531); the `<seq>:sponsor.half_time` row is single (G8); a second whistle sequence (:440-441); the v7 re-fold.
   - Not covered: MATCH WON after a re-decision (M14).
2. **Empty input.**
   - Covered, empty case first: `intermission` (:437), break card (:524), shoot-out before kicks (:451), timers with a null reading (:662), `breaksOpened` never `[]` (:461).
   - Missing: `footballCards` with no cards (gap 7) and a box before the first point (G5a :709-716 has no 0-set row).
3. **After a withdrawal or a void.**
   - Covered: voids of the whistle, the kick (`void` and `core.void`) and the card; the queue drops the card.
   - Missing:
     - a Correct or Pause at HT clears the interval (I4);
     - MATCH WON on a walkover or retirement (M14);
     - a suspension ending early or being voided (gap 8).
4. **Another sport.**
   - Covered: `forEachSport` in `break-mapping` (:329-335); group 3 stays on the legacy bug (G8 :838); cricket keeps its `breakOrder`.
   - Missing:
     - football quarters (I5);
     - hockey halves and OT2 (M12);
     - cricket's `initialSurname` changes under the "verbatim" move (M10);
     - tennis's toss is lost at the switch (I3).

---

**Verdict: Needs fixes.** Fold in R33–R38 (R37 and R38 change G2, G4a and G5a), amend the T1 `draws` contract in G1 so tennis keeps its toss, close I4–I8, and the plan is ready for the owner.
