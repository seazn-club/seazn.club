# Review, round 2: per-sport overlay, groups 1 and 2 plan

Plan: `docs/superpowers/plans/2026-11-30-per-sport-overlay-groups-1-2.md` at `63d7bde250`. Round 2 is `132d042d7b`;
`63d7bde250` moved the in-plan §11 into the spec verbatim (checked by diff). Checked against:
- my round 1, `…groups-1-2.review.md` (I1–I8, M1–M16);
- spec §1 R33–R50 and §11;
- the cricket plan;
- the group 3 plan.

**Commits that landed DURING this review, after the plan's round 2:**
- `c38bce5547`: the cricket plan's round 9 (R40, the retract guard).
- `e0c562a983`: **R49**, which fixes the short codes in this plan's G5a.
- `12709b368a`: **R50**, the import boundary for designs.

Cricket plan lines below are at HEAD `1abb3fcc77`. Engine pins are at tag `v10.0.4`, `git archive`d, because the main
checkout's `@seazn/engine` symlink points at an empty `packages/engine`. App pins are at Stage A HEAD `e20916c777`, ten
commits past the plan's `9e88bcd173`.

**Verdict: Needs fixes.** 0 Critical, 7 Important, 14 Minor.

Round 2 closes every round 1 item in substance. P13–P20 re-pin true. The C10/P15 interval rule holds against a Correct.

Seven defects remain. Four sources produce them:
- the R40 proof does not run through the real path, and does not reach every effect;
- R38's strip misses tennis;
- MATCH WON reaches designs that never asked for it;
- four things landed after the plan's pins and overrule it: the cricket plan's round 9 retract guard, Stage A's phone
  assignments, R49 and R50.

---

## 1. Round 1 items

| Item | Status | Where |
|---|---|---|
| I1 R33–R38 | Fixed. R49 now supersedes the P13 part (I-7) | Rulings table :155-166; C5 :132-135; Review Focus 4 :84-89; G0 :301-313; G4a :852-856; G5a :1016, :1045-1048 |
| I2 R38 strip | Fixed for hockey and ice hockey, with P14's `servedBy`/`assists` added | G2 :506-512, :568-576. **Tennis missed: I-5** |
| I3 `draws` contract / tennis toss | Fixed | G1 :406-415, mutants :423-424; G5a :1053-1055; G5b :1109-1111 |
| I4 interval clear | Fixed. A Correct from the pad cannot clear HT (§3). One residual is left: m2 | G2 :518-532; C10 :144-146 |
| I5 quarters | Fixed | `periodPlan` :482, :546-547; rows :593-597, :600-602; G4a :878-889 |
| I6 hockey minute | Fixed by R39 | :552-557, :620-627 |
| I7 strings | Fixed except the C12 caption | m4 |
| I8 owed e2e | Fixed. P16's counts re-measured equal at `e20916c777` | G4b :922-937; G5b :1072-1084 |
| M1–M16, gaps 7–8 | Fixed | Self-review 6 :1275-1282, each spot-checked |

Two partial carry-overs:
- M7 has recurred as a label collision on "C5" (m6).
- M14's "sport event" test has no field on the wire to read it from (m7).

## 2. Spec compliance (R39–R50, §11)

| Rule | Plan | Judgement |
|---|---|---|
| R39 | `minuteOf` (field hockey, cumulative, capped by `min(elapsed, nominal)`) and `periodTime` (ice hockey), :552-557 | Holds. The rows derive their values from `nominalSecondsOf` over `playPhases`. |
| R40 | Matrix :176-210, G3u :741-805, G4b/G5b `undo-dom`, G8 (e)/(f) | **Defects**: I-1, I-2, I-3, I-6. Missing rows: m1 |
| R41–R48 | Group 3 only | Not applicable |
| **R49** (after this plan) | P13, Review Focus 4, C5 and G5a still keep `K`/`PAT` and list it under "not built here" | **Defect**: I-7 |
| **R50** (after this plan) | G4b imports `laterAsOf` from a pad skin module | **Defect**: m14 |
| §11 versus the plan | The move is verbatim. §11.3's "never by … a Correct" agrees with the mechanism. | Holds, except: §11.3's R38 list repeats the tennis gap (I-5); §11.4's hockey sizes read ambiguously (m13); §11.6's box codes do not cite R49 (I-7). |
| Cricket constraints | Title protocol, `sponsors_changed` and no timed reads are untouched. No migration. | Holds, except the phone/airings premises (I-6) and the retract guard (I-1). |

## 3. Strengths

These bear on the verdict.
- **P13–P20 are true at the cited pins:**
  - `page-facts.ts:126-150`/`:142` and `public-site.ts:824-879` (today: "Arun K." gives `K`, and a pair gives `PAT`);
  - `period/kernel.ts:402`, `:554`, `suspensions.ts:111-121`;
  - football `:1195`, kernel `:1130`; `EVENT_PHASES` at football `:742-752` and kernel `:805-814`;
  - `overlay-kit.ts:173`/`:204` with seed counts 10/5/5/2/1/1;
  - `phaseLengths` `:905-920` versus `project.ts:58-71`;
  - `core/events.ts:497-526`, `activity.tsx:180-183`;
  - `playPhases` `:772-778`;
  - `pimOf`/`sideMetrics` `:2607-2624`, and the engine's exports map has no `period` entry.
- **The interval rule survives a Correct by construction.** A whistle re-seats the pad clock paused:
  - `pad-host.tsx:2343-2350`;
  - `clock.ts:409-430`, where `initClock` sets `runningSince: null`;
  - `followAnchor` ignores an anchor from another period (`clock.ts:550-551`);
  - so a Correct at HT publishes `running: false` (`pad-host.tsx:2716`).
- **R38 is enforced on both doors at the right seam.** The strip sits at `summary: row.summary` (`project.ts:225`). Both
  doors and the gallery pass through that seam, and the realtime transport carries no summary.

---

## 4. Issues

### Critical

None.

### Important

**I-1. The R40 rows ignore the cricket plan's retract guard and never test window re-entry, which group 1 reaches
routinely.**

Plan lines:
- matrix footer :203-210, which says the machinery "exists, `moment-queue.ts:236-281`";
- G3u harness step 4 :762-765 (the reducer with `sync`/`tick`);
- the four timings :772-776;
- mutants :798-801.

Evidence:
- The window is the last 8 surviving NON-core module events (`server/overlay/recent.ts:176-183`, `OVERLAY_RECENT_WINDOW`
  at `lib/overlay-recent-types.ts:118`). Every `football.clock` (Start, Pause or Correct), `.sub` and `.shot` counts
  toward those 8.
- Today's `sync` forgets every absent non-sponsor id (`components/overlay/moment-queue.ts:237-254`).
- So the HT whistle ages out a few clock taps and subs into the second half. An undo of the newest event slides it back,
  and `breakCardMoment` re-derives HALF-TIME under the forgotten id, so the card airs again mid-half. Old goal, card,
  penalty, kick and set-piece slabs replay the same way.
- The cricket plan names this hazard, P17(a), "every sport with moments" (:191-206). It fixes it with T3's retract
  guard: `seenAt`, `isRetracted`, `stageTip`, and `sync` gains a required `tip` (:377-392, :1336-1341).
- The cricket plan also says the group 1/2 effects "are the groups plan's R40 rows, on the same guard" (:419-420).
- This plan has three problems against that:
  - it never names the guard;
  - its "after it rode out" pair (:775) does not require the earlier event to have LEFT the window first, so it cannot
    witness re-entry;
  - its mutant "`seen` forgets sponsor ids" (:799-800) becomes equivalent under the guard. The cricket plan calls the
    sponsor rule "redundant" (:384-385), so the mutant cannot die.

Fix:
- G3u depends on T3's guard by name, and passes `stageTip` with every `sync`.
- Add a window re-entry row for each NEW producer: break card, MATCH WON, penalty, kick, attempt and set piece.
  - Each row asserts on the window that the event left `recent` (anti-vacuity), then undoes the newest event, then
    asserts the event is back in `recent` and holds 0 times.
  - Pair: a fresh event of the same kind holds once.
- Replace the sponsor mutant with T3's two guard mutants, `isRetracted` → `!live.has(id)` and → `false` (cricket
  :1425-1427), killed by these rows.

**I-2. G3u is not the real path that R40 requires, and its builders do not exist as written.**

Plan lines:
- harness :751-767 ("one path, no fixture at either end");
- matrix preamble :178-182;
- Conventions :278-280;
- G2 :566-567.

Evidence:
- `projectOverlayLiveData` takes `row` and `recent` IN (`project.ts:200-225`). `summary`, `status`, `outcome` and
  `lastSeq` come from the row, which is `match_states`/`fixtures`.
- `recent` is built outside `cachedFold`, by `recentOrEmpty` → `buildOverlayRecent` with `overlayPersonOf`
  (`load.ts:195-213`, `:242-256`, `:316-338`).
- So a harness made of `foldOverlay` + `projectOverlayLiveData` must hand-build the row and the window: a fixture at the
  wire end. It also skips:
  - `scoreEvent`/`assertUndoTarget` (`server/usecases/scoring.ts:557-608`). The pad and the e2e send `{event_id}`, and the
    server writes `voids` (`e2e/stream-overlay.spec.ts:846`).
  - `useMomentQueue`.
- The builder files are a problem too:
  - `skins/__tests__/hockey.test.ts` and `icehockey.test.ts` do not exist (`git ls-tree e20916c777`; hockey's pad tests
    are `v3/__tests__/hockey-goal-type.test.ts`, `period-pair.test.ts` and `period-class-order.test.ts`);
  - the files that do exist keep their builders module-private (`football.test.ts:86-146`, `tennis.test.ts:60-119`,
    `badminton.test.ts:69-109`), and importing a `.test.ts` registers its suites in the importer.
- The cricket T3 harness is the real path: `overlay-stage-undo-moments.test.tsx`, which runs real `scoreEvent` → the
  overlay route → `loadOverlayLiveData` → core → `stageTip`/`useMomentQueue`, DB-gated (:1394-1411).
- In this plan only two matrix rows (G8 (e) and (f)) reach the pad. Hockey, ice hockey, tennis, badminton and table
  tennis get no real-path row at all.

Fix:
- Run one row per sport × timing on T3's harness. Keep the pure harness for breadth, but call it what it is.
- Extract the ledger builders into a shared non-test module, per sport, built from the module's event schemas or the
  skins' production payloads, and name the file.
- State-shaped rows assert `folded !== null` on both ledgers. "The frame equals the frame without the event" is
  vacuously true when both folds fall back to `UNFOLDED`, for example when a void the engine refuses gives
  `foldOrNull` → `UNFOLDED` (`load.ts:169-175`).

**I-3. G3u's break-card rows cannot run when G3u runs.**

Plan lines: Sequencing :216 (G3u before G4a); harness step 3 :760-761 ("`designFor`, or the G4a/G5a factory"); C2
:128-129 and G1 :343-345 (legacy and cricket append `break-card` to `breakOrder` and never draw it); counts per SPORT
only (:769-770, :804).

Evidence:
- The cricket T3 stager filters by `design.draws`: "a kind outside design.draws is never staged" (:1360, :1415).
- At G3u neither factory exists, and the two existing designs do not draw `break-card` (legacy, cricket :323). So every
  break-card timing stages nothing.
- A per-sport count still passes on the goal rows, so zero break-card rows reads green.
- G3's "the queue drops the card (through `use-moment-queue`)" (:718-719) has the same exposure.

Fix:
- G3u frames break-card rows with a named test design: `draws ⊇ {moment, break-card, sponsor}`, with `breakCards` taken
  from G1's data files (`CLOCK_GOAL_BREAK_CARDS`/`SET_BREAK_CARDS`).
- Or move those timings to G4b/G5b's `undo-dom`.
- Counts are per sport × KIND, and zero for a kind in the matrix fails.

**I-4. MATCH WON is not gated to the designs that draw it, so it would air on cricket and group 3 after merge.**

Plan lines: G3 :687-693; G2 `decidedSeq` :484 and :549-551 (no sport scope); Sequencing 4 :224-225; G3 Step 6 :736-737;
G2 DB row :640-641.

Evidence:
- `graphic: "matchWon"` rides the `moment` kind.
- Cricket and the legacy bug both draw `moment` (cricket :323).
- The legacy stage renders any graphic it does not know as a generic `OverlayMomentSlab` with its headline
  (`overlay-stage.tsx:520-524`).
- So with `decidedSeq` unscoped, every cricket, carrom, chess or generic match decided after mount airs "MATCH WON" for
  8 s. That contradicts two other plans:
  - the cricket plan: "There is no 'MATCH WON' on the overlay … R40's 'MATCH WON/Result' is the Result card" (:215-217);
  - group 3's own result slabs (R46).
- Sequencing 4's "the core stages only `design.draws`, so G3's producers queue nothing undrawn" is false for every
  `moment`-kind graphic. G3 Step 6's "no design draws these yet" is false too: the new penalty, kick and set-piece rules
  draw on the legacy bug for the three group 1 sports from G3 until G4b. That is harmless inside one PR, but it is
  untrue as written.
- The DB row "a cricket fixture carries none of the new fields" contradicts `derived.breaksOpened` "every sport" (:455,
  :493). Cricket declares breaks.

Fix:
- Gate MATCH WON by a design declaration (a `match-won` OnAirItem kind in `draws`, or a `SportDesign.matchWon` flag that
  only the two factories set), and stage it only when the design declares it.
- Rows: the cricket and legacy designs never stage it on a decided fixture, counted per design.
- Correct Sequencing 4 and G3 Step 6.
- Scope `decidedSeq` (group 1/2) and fix the cricket row to "none of the group 1 fields; `derived.breaksOpened`
  present".

**I-5. R38's strip misses tennis, and G2's every-sport sweep is red on arrival.**

Plan lines: P12/P14 :114-116; G2 table :447, :457; strip rule :506-512; test :575-576 (the every-sport sweep); spec
§11.3.

Evidence:
- Tennis, a group 2 sport in this plan, ships raw person ids in `summary.detail`:
  - `persons`, a `Record` KEYED by person id (`nested/kernel.ts:2517`, type `:453`, `NestedPersonTally` `:725-730`);
  - `sanctions[].person` (`:2518`, `:732-736`);
  - `interruptions[].person` (`:2521`, `:739-751`).
- Nothing on the overlay reads any of these (`grep -a persons|sanctions` under `components/overlay`, `lib/overlay-*` and
  `server/overlay` finds no reader).
- G2's sweep "every sport in the registry whose fold carries person ids … finds none" also hits:
  - carrom (`breakerPerson`, `queenPerson`, `penalties[].person`, `carrom.ts:1051-1052,1058`);
  - boardgame (`players`, `winnerPerson`, `boardgame.ts:1023,1026`);
  - the group 3 plan strips those later, in H2/H3 (group 3 plan :157, :728, :826).
- Group 3 defines `stripSummaryPersonIds(sportKey, summary)` over a per-sport table that it extends (:395, :750, :769,
  :799). G2 defines `stripPersonIds(summary)` with no key.

Fix:
- Add tennis's three keys to G2's strip (and to §11.3).
- Adopt group 3's `stripSummaryPersonIds(sportKey, summary)` key-table shape, so H2/H3 add rows rather than a second
  function.
- Scope the sweep to the table's sports. List carrom and boardgame by name as "owed to group 3 H2/H3" and assert them
  red, counted, as group 3 does for carrom.
- G5a/G5b get G4b's design guard: a frame from an UNSTRIPPED tennis summary renders no id.

**I-6. Three G8 proofs assert host contracts that no longer hold, or never did.**

Plan lines: G8 (b) :1195-1196; (e) :1205-1206; (f) :1210-1212.

Evidence:
- Since Stage A `567b69b752`, after this plan's pin, the phone writes `sponsor_assignments`. `mint-only` is gone
  (`load.ts:311-313` at `e20916c777`), and the cricket plan rewrote its own T9 (b) for exactly this (:89-91, :218-221).
- Airings are written only from the compositor's heartbeat (`server/sponsors/airings.ts:2-5`).
- So:
  - (b)'s "zero assignment rows (phone)" is false;
  - (e)'s "0 `sponsor_airings` rows" on a BROWSER host is true whatever happens;
  - (f)'s "one airing" on a browser host can never be met. It goes red, and the "fix" a builder would reach for writes
    airings from the browser, which breaks the contract.

Fix:
- (b) becomes: one assignment row per break, zero airings.
- (e) and (f) assert airings on the compositor rig (c) already stands up, or assert on the browser through the in-page
  recorder's hold count plus assignment rows: deleted when the undo comes before the card airs, kept when after.

**I-7. R49 overrules P13, and the plan still ships `K`/`PAT`.**

Plan lines:
- P13 :115 ("not built here");
- Review Focus 4 :86-89 ("for 'Arun K.' today's first rung is `K`");
- C5 :132-135 ("a pair reads the one code the ladder gives it");
- G5a box rows :1045-1048 ("today `K`, P13");
- Sequencing 9 :239;
- spec §11.6.

Evidence:
- R49 (spec :74, `e0c562a983`): a masked name takes the code from the FIRST name ("Arun K." → `ARU`), and a pair takes
  both partners' initials (`O/P`). It is fixed in G5a, in one function, and "applies to every sport's box, the legacy bug
  included".
- That function is `personShortCandidates`/`disambiguatedShorts`. The match centre, the hub, both overlay doors and the
  overlay model all read it (`lib/public-site.ts:824-934`, the doc at :921-923). So the change reaches surfaces outside
  the overlay.
- It cannot be done from the masked display name alone: `ShortSide` carries `name`, `isPerson` and `seated`, but no
  masked decision (`public-site.ts:884-893`; the overlay builds it at `page-facts.ts:126-150`). It needs G2's `masked` flag, which is server code and Opus work.
- G5a is a Sonnet design task. Batch B designs never touch `server/**`.

Fix:
- Move R49 into G2, or a new Opus task after G2, so that:
  - `ShortSide` gains `masked`;
  - masked persons ladder from the first name, with widening rows for two masked players who share one (`Arun K.` /
    `Arun M.`);
  - pairs read `X/Y`;
  - the rows are counted across singles, masked, pair and team.
- Ask the owner whether the match centre and hub change too. R49 says "every sport's box", but the function is shared.
  Sweep e2e and help for badge codes (class 16).
- Rewrite P13, Review Focus 4, C5, the G5a rows (expected values still come from the function), Sequencing 9, and add
  R49 to §11.6's box line.

### Minor

**m1. The matrix has no row for several effects this plan adds** (:184-201).
- The hockey/ice hockey set piece (`<key>.set_piece`, a NEW G3 slab), which the prose lists (:771).
- The match tag, which leaves with a break card (G1 makes `matchTagVisible` true for `break-card`; cricket's matrix has
  the row).
- The tennis toss card G5a draws.
- Fix: add the three rows, with their Correct column (an outcome amendment re-airs the PEN. CORNER slab once).

**m2. C10 leaves one residual: HT on air through a second half.** It happens on a ledger that ran a clock in H1 when the
H2 Start is never pressed and no goal, penalty, shot or set piece is recorded, which is common at bands 0–1. The rule
clears on nothing else (:525-530), so `HT` stays until the next break.
- Fix: state it under C10 as an accepted residual, and pin the row so it is a decision, not an accident.

**m3. A stopped replay can freeze the interval** (:518-532, :549-551).
- `replayDerived` stops at an engine throw (`complete = false`, `recent.ts:539`).
- An `intermission` set before the stop and cleared after it stays on air.
- Fix: `complete === false` → `intermission` and `decidedSeq` null, with a row.

**m4. The C12 caption key does not match the mocks** (:150-151, :948, :1090).
- Both mocks draw `<span class="tier">TITLE SPONSOR · HALF-TIME</span><b>NORTHSTAR</b>`: the prefix is the TIER label,
  and the sponsor's name is separate. `{sponsor} · {break}` would print "NORTHSTAR · HALF-TIME".
- The break labels in the captions have no keys: "PERIOD BREAK", "SHOOT-OUT BREAK" (g1), "SET BREAK", "GAME BREAK" (g2).
- Fix: `{tier} · {break}`, a tier-label key, and caption keys per break kind, swept against `breakCards`.

**m5. Clock-cell precedence at `shootout_break` is unstated.**
- The interval table gives `FT` after `H2`/`Q4` (:883-884).
- The shoot-out rule gives `PENS`/`SO`/`GWS` once `shootout !== null` (:886-888).
- Both hold from the whistle to the first kick.
- Fix: name the winner and add a row.

**m6. "C5" names two things.**
- Spec R37 (:62) and §11.9 cite C5 as the overruled "full name" call.
- The plan reuses C5 for "one code in the box" (:132).
- Fix: renumber the new call. I-7 also rewrites its content.

**m7. MATCH WON's "the deciding event is a sport event" has nothing on the wire to read** (:690).
- `recent` excludes `core.*` (`recent.ts:179-182`), so a `core.forfeit` is never in the window.
- Fix: read `outcome.method`, or have G2 emit the deciding event's type beside `decidedSeq`.

**m8. Persons use the comparison rule the plan forbids for sides.**
- `RecentPerson.masked` is "true when … changed the name" (`overlay-recent-types.ts:30-32`). That is
  `isPersonNameMasked`'s rule, which :513-515 rejects for `OverlaySide.masked`.
- A player whose stored name already reads "Arun K." is re-initialled to "A. K." on a card.
- Fix: carry the decision for persons too, or record this as accepted.

**m9. The cricket plan pins in this plan predate its round 9 and R50.** Every one has moved (at HEAD `1abb3fcc77`):
- :251-252 (plan :408) → :323;
- :483-490 (plan :828) → :606-613;
- :519-521 (plan :408) → :643-644;
- :886 (plan :196, :1140) → :1033;
- :2120 (plan :834) → :2428.

The cricket plan also makes the compositor's Final, after an undo of the winning event, the seazn-hosted session's call
(:421-423). G6's R40 row (:1139-1140) and the matrix row :196 should claim "back to live" for phone and browser only.

**m10. The pins header (:33-35) is stale.**
- Stage A is at `e20916c777` (`load.ts` −1 from `:311`, so `loadOverlayLiveData` is at `:316-338`).
- Re-pin, and record `567b69b752` (I-6).

**m11. `foldOverlay(inputs)` cannot run as declared** (:495).
- It needs `fixtureId`: the body calls `foldFrom(fixtureId, inputs)` (`load.ts:130`).
- Fix: add the argument.

**m12. G3u has no "undo and redo in one read" row.**
- The transport can coalesce both writes into one read.
- Fix: add it, as cricket T3 does (:1389-1390). For a seq-keyed slab, the old slab is pulled and the new one airs once.

**m13. Spec §11.4's hockey row reads as if only `shootout_break` is major.**
- `quarter_end` and `half_time` are major too (`period/kernel.ts:3296-3298`).
- Fix: write the size per kind, as the football row does.

**m14. G4b's timers break R50's import boundary.**
- G4b says "import `laterAsOf`, no copy" from `components/v2/scorepad/v3/skins/period-shared.ts` (:975-976).
- R50 (spec :75) lets `designs/**` import only:
  - `designs/types.ts`;
  - overlay styles and tokens;
  - React;
  - pure `lib/` helpers.
- `period-shared.ts` is a pad module that pulls `@seazn/engine/pad`, `../clock` and more (`:37-45`). R50's ESLint block
  will refuse it, and the plan forbids a copy.
- Fix: move `laterAsOf` verbatim into a pure `lib/` module that the pad re-exports, or have the core put each timer's
  remaining seconds in the frame.

---

## 5. Gap hunt

1. Window re-entry is routine for group 1, because clock taps count toward the window (I-1).
2. The whole-summary pass-through leaks ids for tennis, carrom and chess, not just hockey (I-5).
3. A `moment`-kind graphic reaches every design that draws `moment` (I-4). The same trap will catch any future graphic
   added to `OverlayMoment`.
4. Host airing and assignment contracts moved under the plan after its pin (I-6). Two rulings moved under it during
   review (I-7, m14). Re-read the spec's ruling table before dispatch.
5. Vacuous equality in the state-shaped R40 rows when both folds fall back (I-2).
6. C10 cannot leave HT up on a Correct from the pad (§3). I could not verify the organiser console's own clock writer.
   A non-pad screen whose Correct publishes `running: true` at HT would clear the interval.
7. P20 can be built more simply: `standingsDelta` takes the outcome as an argument (`period/kernel.ts:2908`), so "a
   decided copy of the ledger" (:634) is not needed. Passing a draw over the live state gives the same PIM.

## 6. The four questions

1. **Second call.**
   - Covered: re-sent windows keep ids; MATCH WON re-decided airs once; the cache bumps to v7.
   - Missing: window re-entry, where an old event comes back after an undo (I-1); undo and redo in one read (m12).
2. **Empty input.**
   - Covered, empty case first: the strip, `intermission`, `footballCards` zeros, `penaltyMinutes` `[0,0]`, the box
     before the first point.
   - Missing: a stopped replay (m3); zero break-card rows passing per-sport counts (I-3); both folds `UNFOLDED` (I-2).
3. **After a withdrawal or a void.**
   - Covered: 16 matrix rows; MATCH WON is never aired for a forfeit or a departed side.
   - Missing:
     - set piece, match tag and toss rows (m1);
     - the phone host now has an assignment to delete on undo (I-6);
     - no real-path row exists for five of the seven sports (I-2).
4. **Another sport.**
   - Missing:
     - tennis ids on the wire (I-5);
     - MATCH WON on cricket and group 3 (I-4);
     - hockey and ice hockey builder files that do not exist (I-2);
     - the every-sport strip sweep is red on carrom and chess (I-5);
     - R49's codes reach the match centre and hub too (I-7).

---

**Verdict: Needs fixes.** Seven things must change before the plan is ready for the owner:
- the R40 proof goes onto the cricket T3 retract guard and real-path harness;
- break-card rows become reachable and are counted per kind;
- MATCH WON is gated by design;
- tennis is added to the R38 strip, in the table shape group 3 expects;
- G8's host assertions are corrected;
- R49 moves to an Opus task;
- G4b's `laterAsOf` import is brought inside R50.
