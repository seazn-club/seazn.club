# Review 3 — groups 1–2 stream overlay plan, round 5 (final pre-dispatch)

- **Plan under review:** `docs/superpowers/plans/2026-11-30-per-sport-overlay-groups-1-2.md` at `4ae273bdd1`
  (2170 lines). Rounds 3–5 had not been reviewed before this.
- **Base:** the cricket plan at `c3318522cd` (round 13, R53 phone primary). It was committed AFTER this round, so the
  groups plan still pins cricket round 12 (`3cf6822b8e`, `:39`).
- **Spec:** `docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md`, R1–R54 and §11.
- **App:** `origin/main` (Stage A merged as `cb03490fcc`).
- **Engine:** `v10.0.4`.

Every claim below was re-read against the tree. "App" paths are under `apps/web/src/`.

## Verdict: **Needs fixes**

There are 6 Important findings and 10 Minor ones. None is Critical.

- **Three steps cannot be built as written:**
  - G6 and G0 consume a frame field that cricket round 13 deleted (I1).
  - G1's one server edit has no sport key and sits in the wrong file (I2).
  - G3u's `amend()` sends the writes in the reverse of production's order, which is also the order R54 forbids (I5).
- **Two privacy and visual gaps:**
  - the public overlay door has no source for `masked` (I3);
  - G2b's reader sweep misses the poster, OG image and slate tiles that clip an 8-character label (I4).
- **One coverage gap:** the R40 matrix has no group-2 ACE or point-state rows (I6).

---

## 1. Spec Compliance

| Ruling | Where | Judgement |
|---|---|---|
| R37 / R22 (names, `masked` flag) | G2 `:905-911`, G4a `:1543-1547` | Implemented for the relay door and for persons. **Defect:** the public door has no masking decision (I3). |
| R38 (keyed strip, registry sweep) | G2 `:855-859`, `:975` | Implemented. It is keyed per sport over the engine registry, tennis is included, and a missing sport fails by name. Carrom's two-deep board persons are reachable only through group 3's widening (M1). |
| R40 (undo reverses every effect) | matrix `:259-395`, G3u, G5c | Mostly implemented. **Defects:** group 2's ACE and point-state slabs have no rows (I6), and the amendment model is inverted (I5). |
| R49 / R51 (labels, `BOX_NAME_MAX_CHARS`) | G2b `:1103-1235` | The ladders and rules are implemented, the constant is imported and never retyped, and every length is built from it. **Defect:** the reader and e2e sweep is incomplete (I4). |
| R50 (designs import boundary) | G4b `:1614-1630` (pure-module move) | Sanctioned. |
| R53 (phone primary) | G8 `:1995-1999`, G3u (`host=phone` first) | Phone first everywhere. **Defect:** G6/G0 still build on `frame.sceneBackdrop` and the full-frame panel, which R53 dropped (I1). G8 (c) adds new compositor-only work (M5). |
| R54 (atomic Correct) | not in the plan | Expected, since the probe has not confirmed it yet. The slot is given in §6 below. The plan's present model, "void + re-append" (`:268-269`), is the order R54 forbids (I5). |
| §11 amendments owed | `:249-255` | Still unapplied in the spec (M6). §11.6 still reads "Box: every side by its code … (C5)", and §11.3 lacks tennis. |

**Status of the round 1 and round 2 findings:**

- Review-2 I-1 to I-7 and m1 to m14 are closed in substance.
- Round 1's I1–I8 are still closed. No regression was found in their text, apart from the R53 drift in G6/G0 (I1).

## 2. Strengths

- **Guard v3 is consumed correctly.** Only the toss is position-keyed, and it goes through G1's replacement `toss` arm
  with no new `PositionProducer` member (`:588-591`, `:637`). Every other new producer is ledger-keyed.
- **HALF-TIME re-entry is modelled.** The `.clock` and `.sub` events in the 8-event window push it out (matrix
  `:332`, `:360`). This matches the window built by `recentWindow` (`server/overlay/recent.ts`) and football's phase table
  (engine `football.ts:742-752`).
- **MATCH WON is listed from `live.decidedSeq`, not from the window.** This removes the window-churn class.
- **The G5c stopped-replay row explains why a window-build throw would be vacuous** (`:1893-1895`). That is a
  correct anti-vacuity call.
- **G2b is one function under one constant.** Its mutants are aimed at the real branches: masked, pair, the `≤`
  boundary, C16, the overlay cut, and the page-facts flag (`:1203-1209`).
- **Agent types are named per task, and there are no `model:` lines.** Opus is on G1, G2, G2b, G3, G3u and G5c.

## 3. Issues

### Important

**I1. G6 and G0 regress against cricket round 13 (R53).**

- **Plan lines:** G6 Step 1 (`:1938-1939`), Step 3 (`:1946`) and Step 4 (`:1948`); G0 (`:538-539`); G7 (`:1965`,
  "each match screen × backdrop"); G8 (c) (`:2013-2015`).
- **Evidence:** at `c3318522cd`, cricket dropped `frame.sceneBackdrop` ("No sceneBackdrop field (dropped, R53…)",
  cricket plan `:1530`) and dropped T6b Step 2a's full-frame scene panel (`:3095`, "DROPPED (R53): compositor-only").
  G6 still:
  - asserts "the full-frame panel only on `frame.sceneBackdrop === "solid"`";
  - mutates "the panel drawn regardless of backdrop";
  - captures "× backdrop".

  G0 still draws "Two backdrops each: solid (compositor) and see-through (phone/OBS)", and G7 still counts a gallery
  cell per backdrop. G6 was written against round 12, which was committed minutes before round 13.
- **Fix:**
  - Re-pin cricket at `c3318522cd`.
  - G6: no full-frame panel on any host. The card sits on its own plate (the cricket round-13 shape, e.g.
    `data-cover="card"`). Replace the backdrop mutant with an `inset: 0` panel mutant, which the phone and browser
    rows kill.
  - G0 and G7: one see-through backdrop.
  - Drop the compositor-only captures. The `{phone, browser, compositor}` × scene rows keep the compositor only as
    "compositor (dormant path)", with no compositor-only assertion.

**I2. G1's `scoringStarted` edit has no sport key, and the file named is not where the value is made.**

- **Plan lines:** `:592-593` and `:743-745`.
- **Evidence:**
  - `scoringStarted` is an INPUT to `projectOverlayLiveData` (`server/overlay/project.ts:218`, spread at `:233`).
  - The value is computed in `load.ts:333` from `cricket.scoringStarted`.
  - The projector receives no `sportKey`: its input (`project.ts:208-221`) has no sport key, and `CachedOverlay`
    does not keep `inputs.sportKey` (`load.ts:125-140` passes it only to `replayDerived`).
  - `playStartedOf(sportKey, active)` (plan `:641`) therefore has no `sportKey` to read at G1. The loader gains
    `sport_key` only in G2 (P27, `:821-822`), and G2 runs after G1.
  - `gallery-snapshots.ts:220,239` and `toss-warming-line.test.ts:64` also call the projector.
- **Fix:** pick one and write it into G1's Files.
  - (a) Move P27's `sport_key` resolution in `loadOverlayLiveData` into G1, and edit `load.ts:333`, not
    `project.ts`.
  - (b) Have the projector derive the toss sport from the arm it already set (`out.tennisToss` /
    `out.carromToss`, `project.ts:244-252`) and compute `scoringStarted` there.

  Either way, list every projector call site, and add a row that fails when `scoringStarted` stays cricket-only for a
  tennis mount after the first point.

**I3. `OverlaySide.masked` has no source on the public overlay door.**

- **Plan lines:** G2 `:824`, `:905-907`, `:1070` ("both doors (public, relay) agree"); G2b `:1118-1121`.
- **Evidence:**
  - G2 edits `page-facts.ts:126-150`, which is the relay door (`maskPublicEntrantNames` at `:126-129`).
  - The public door, `publicOverlayPageFacts` (`page-facts.ts:31-69`), builds its sides from
    `getPublicFixture`'s `entrantNames` and `matchCentre.header.sides`. It never asks for a masking decision.
  - The match-centre `Side` schema has no `masked` field (`server/public-site/match-centre-schema.ts:11-21`; only
    `Person` has one).

  So the public door can only default `masked`. That re-initials a youth "Arun K." to "A. K." on every card (R37), and
  the "both doors agree" row has no producer on one side of it.
- **Fix:** name the source in G2's Files. Either:
  - add `masked` to the match-centre `Side`, set in `match-centre-load.ts:300-330` from G2's exported predicate. This
    also needs:
    - a bump of the fixture-doc key (`server/public-site/fixture-doc-cache-key.ts:21-23`, `v3` → `v4`), or a v3 entry
      serves `masked` as undefined for its TTL;
    - an OpenAPI regeneration, since the CI drift check reads this schema;
  - or have `publicOverlayPageFacts` call the predicate from the division's policy fields, if `getPublicFixture`
    exposes them. Re-pin this.

  Add a DB-gated public-door row for a youth division.

**I4. G2b's reader list and sweep miss surfaces that clip an 8-code-point label.**

- **Plan lines:** `:1124-1133` (readers), `:1210-1220` (e2e), `:1221-1229` (visual).
- **Evidence:**
  - The reader sweep is scoped to `components/public-site` and `app/(public)` (`:1124-1125`). That excludes
    `server/og` and `components/overlay`. The readers of `.short` at `origin/main` that are not listed are:
    - **The OG/share poster** (`server/og/match-poster.tsx:304,481`): `side.short` at `shortFs` 104 px in a 400 px
      tile, and at 50 px in a 180 px OG tile, inside `overflow: hidden`. Estimated from the font size, not measured:
      8 bold capitals at 104 px are well over 400 px. This clips silently, and no test names it.
    - **The slate tiles** (`components/overlay/overlay-slate.tsx:163,186,260`): `.ovl-slate-tile-code` is a fixed
      64 px cell in a `min-width` 164 px tile (globals.css).
    - **`overlay-stage.tsx:318`** (`sideShorts`): this feeds `setWonLine` (`lib/overlay-moments.ts:363-376`), so the
      group-2 SET/GAME slab line now carries an 8-character label.
    - **`server/public-site/match-centre.ts:338`:** the cricket innings line, which is text only.
  - **The legacy bug's code cell:** the plan lists it, but its fit is not judged. `codeFitScale`
    (`components/overlay/name-ladder.ts:85-104`) fits a 96 px column with a D9 floor of 30 px. By those constants an
    8-capital label needs a scale of about 0.48, below the floor, so it either overflows or the floor is breached.
    Step 7 must state which is ruled.
  - **The hub:** no component under `components/public-site` renders `SideT.short`. The hub cards draw
    `EntityLogo` initials from the name (`components/public-site/matches-hub/match-card.tsx:188`). Step 7's "the hub
    at 320/768/1280 shows … `O/P`" therefore has nothing to look at, and the builder cannot run it as written.
  - **The e2e sweep regex misses:**
    - `overlay-gallery.spec.ts:298-299,803,955` (slate and code rows);
    - the poster/OG specs (`e2e/walkthrough/live-public-path.spec.ts:137`, `e2e/seo-meta.spec.ts`).
- **Fix:**
  - Widen the sweep to `git grep -a -n -F '.short' -- apps/web/src` with homonyms excluded by name. The 2026-11-30
    run of that grep returns exactly the readers above plus the listed ones.
  - Add the poster, OG, slate and slab-line readers, each with a fit rule. Ship no new `overflow: hidden`: the
    poster's is already a clip, so rule there whether it reads the label or the code.
  - Add `server/og` and `components/overlay` to the e2e regex, together with `ovl-slate-tile-code`.
  - For the hub, either name a real reader or keep only the producer row and the API document, and drop the hub
    visual.

**I5. G3u's `amend` = "void + re-append" is the reverse of production, and is the order R54 forbids.**

- **Plan lines:** matrix preamble `:268-269`; G3u `:1339-1340`. The matrix "amendment" column and G2's amendment row
  depend on it.
- **Evidence:**
  - `runAmend` (`components/v2/scorepad/v3/pad-host.tsx:1728-1734`) holds the REPLACEMENT first (`submitHeld`), then
    sends `core.void` with `dropWith: held.heldId`.
  - `activity.tsx:180-183` describes the logical model, not the wire order.
  - Correct is offered only on a partial, newest row (`canAmendRow`, `activity.tsx:228`), and `amendPlan` re-appends
    the payload verbatim (`pad-host.tsx:1653`).

  So a driver that voids and then re-appends through `scoreEvent`:
  - proves an order the product never sends;
  - misses R54's real between-writes state (both events visible);
  - amends rows the pad would not offer.

  Group 3's H5u already drives `runAmend(amendPlan(…))` with the offer asserted (group-3 plan `:1442`, `:1538`). G3u
  is the shared driver (group-3 `:1436-1437`), so the two plans disagree on one verb.
- **Fix:**
  - `amend()` drives `runAmend(amendPlan(eventId, events), io)` over the harness, and asserts the `canAmendRow` offer.
  - Matrix amendment rows exist only where the offer holds. Football's "an amendment of the outcome re-airs once" and
    the set-piece outcome amendment are re-checked against `isPartialDockAnswer` (`pad-host.tsx:1587`).
  - Add one between-writes read row: a read after `submitHeld`, before the void. Today it is R54's witness; after the
    R54 task it must be unreachable.
  - See §6 for the R54 slot.

**I6. The R40 matrix and G3u have no group-2 ACE or point-state slab rows.**

- **Plan lines:** matrix group-2 rows (`:340-343`); G3u slab list "group 2: SET/GAME" (`:1370-1371`).
- **Evidence:**
  - Group 2 airs three slab families: `ace`, `pointState` (BREAK/SET/GAME/MATCH POINT, `fresh`-gated) and `setWon`
    (`lib/overlay-moments.ts:332-376`). G5a renders all three (`:1766-1767`).
  - The matrix's "point" row only re-derives cells, and G3u lists only SET/GAME.
  - `pointState.fresh` comes from `prevPoint` in `replayDerived` (`recent.ts` probe loop). The following are therefore
    untested sequences:
    - a void of the point that created match point;
    - a void of the saving point;
    - a re-record (a new seq with `fresh` true again).
  - An ACE undone while QUEUED or ON AIR also has no row.
- **Fix:**
  - Add ACE and `point.{break,set,match}` (`point.game` where `GAME_UNIT_SPORTS`) to the matrix and to G3u's slab list,
    each with the four timings.
  - Add one row where the void changes `fresh` for the NEXT point (match point re-reached after a void → airs once
    for the new seq, never for the old).
  - Count the rows per sport × kind. A kind with zero rows fails (the matrix's own rule, `:389`, and G3u `:1368-1369`).

### Minor

- **M1. Two owners for one recursive `PersonPath`** (G2 `:855-859`).
  - Group 3 widens `PersonPath` "unless G2 lands it first" (group-3 `:1132-1134`).
  - **Fix:** give the one recursive member (`{ list, each: PersonPath }`) to exactly one task. G2 owns the walker, so
    G2 is the natural home. Write it in both plans so the shared type has one editor.
- **M2. G5c's stopped-replay row mocks the function under test** (`:1889-1895`).
  - A `vi.mock` passthrough that makes `replayDerived` answer `complete: false` skips the production catch
    (`recent.ts:538-545`).
  - **Fix:** use cricket T3's L3 shape (cricket `c3318522cd:2189-2192`): a one-shot throw in a replay-only call
    (`probePointState`/`summaryOf`) on a set-sport fixture, which drives the real catch.
- **M3. C16 compares labels, not the final strings** (`:218-220`).
  - A label equal to the other side's CODE (e.g. a team named "OKO" against a pair coded `OKO/PAT`'s rung) is not
    covered.
  - **Fix:** state "never equal" over the final pair of strings `disambiguatedShorts` returns. The counted
    never-equal assertion at `:1183` already does this for its rows, so extend it to a mixed label-against-code row.
- **M4. The tennis toss card's name** (G0 `:540-541`, G1 `:624`).
  - G1's generic `tossMoment` takes `sideNames` strings (plan `:624`), as today's cricket-only one builds its headline
    from them (`lib/overlay-openers.ts:17-39`).
  - **Fix:** carry `tossSide` on the moment and name it from `frame.model.sides` per R37 at render time, so a masked
    youth side is not re-initialled by a string built upstream.
- **M5. G8 (c) adds a new compositor-only proof** (`:2013-2020`, ice hockey heartbeat airings).
  - R53 says "no new compositor-only work".
  - **Fix:** label it "compositor (dormant path)", and either drop it or reduce it to the existing cricket airing
    contract run with one hockey fixture. It should not be a new compositor walkthrough.
- **M6. The spec §11 amendments are still owed** (`:249-255`).
  - §11.6 still says "Box: every side by its code … (C5)" against R49/R51, and §11.3 lacks tennis.
  - **Fix:** apply them before dispatch, so a builder reading §11 does not build C5.
- **M7. Cricket T3's moment-source sweep counts the toss once and stamps it "cricket"** (cricket `c3318522cd`
  `:2118-2133`).
  - Once G1 replaces the arm, that sweep must count one toss row per toss-declaring sport, or it stays green with
    tennis unregistered.
  - **Fix:** G1 owns that edit; list it in G1's Files.
- **M8. Sonnet tasks touching non-design code.**
  - G4b moves a pad function into a pure module with a re-export (`:1620-1623`).
  - G7 edits `server/overlay/gallery-snapshots.ts` (`:1957`).
  - G8, the class-1 seam proof, is `implementer-sonnet`, though its reviewer is Opus.
  - **Fix:** either move G4b's pad move into G1 or G3 (Opus), or add one line per task saying why Sonnet suffices.
    Keep G8's reviewer on Opus.
- **M9. Cricket line pins are at round 12** (`:39`), but they must consume round 13.
  - Examples: `:788`, `:813-815` and `:1392` resolve at `3cf6822b8e` but are 50–60+ lines off at `c3318522cd`
    (e.g. the void race is `:798` → `:847`).
  - **Fix:** re-pin every cricket line to `c3318522cd`.
- **M10. G2b Step 4 runs a glob with no target** (`:1199`).
  - `server/overlay/__tests__/*page-facts*` matches no file at `origin/main`. In zsh an unmatched glob aborts the
    command, and quoted it is a literal vitest filter that matches nothing.
  - "The three producers' tests" (`:1138`) assumes a page-facts test exists.
  - **Fix:** name the new file (e.g. `server/overlay/__tests__/page-facts.test.ts`, DB-gated) in Files, and list exact
    paths in Step 4.

## 4. Gap Hunt (beyond the diff)

- **Doc cache key:** see I3. Any field added to the match-centre document needs `publicFixtureCacheKey` bumped. The
  overlay fold key bump `-v6` → `-v7` (G2 `:820`) does not cover the fixture document.
- **OpenAPI drift:** `competition-hub-schema.ts:27` imports `Side`, so a `Side.masked` field changes two documented
  schemas. G2's Files lists `openapi.ts` only for the overlay summary.
- **Sticky faces against G2b labels:** T3's `nextFaces` keeps a last-good face across a fallback. A kept face built
  before a label change (masked flag flips mid-match, an entrant renamed) keeps the old label until the next good
  read. This is acceptable, but G3u's "kept on air" rows should state that the label is read from the kept face, not
  re-derived.
- **The R54 between-writes state reaches more than BOARD:** a football goal Correct, if offered, airs GOAL twice in
  the window between `submitHeld` and the void. That is I5's row.
- **Unwired call sites, fail-open fallbacks, tests that cannot fail:** none found beyond I2 (the projector callers),
  I4 (the readers) and M2 (the mocked replay).

## 5. The four questions

1. **Second call.**
   - Re-staging is position-keyed only for the toss. A second identical read stages nothing (the ledger id is
     already known, guard rule 1).
   - A second G2b call over the same pair is pure and stable.
   - Not covered: the second request of a Correct (I5). The read between the two requests is the R54 defect, and no
     row exists for it.
2. **Empty input.**
   - G2b states its empty case first (`:1169`), and G2's strip passes a non-object summary through.
   - The window can be `[]` on a fallback; the plan handles it (`:384`).
   - Not covered: the public door's `masked` source is undefined rather than decided (I3), which is an "empty" that
     fails open to "unmasked".
3. **After a withdrawal or a void.**
   - Covered for slabs, the shoot-out, HALF-TIME, the toss, MATCH WON and sponsors.
   - Not covered: ACE and point-state (I6), and an amend in production order (I5). MATCH WON after a level
     withdrawal reads `decidedSeq`, so it holds.
4. **Another sport.**
   - The strip is keyed per registry sport, with a sweep. Tennis is in.
   - Carrom's nested persons go to group 3 (M1).
   - `scoringStarted` stays cricket-only until I2 is fixed.
   - The toss sweep counts one sport (M7).

## 6. R54 — where the atomic-Correct task slots in (not invented)

- **When:** only after the probe CONFIRMS both events are visible (spec R54: "First CONFIRM by running the real pad
  path").
- **What:** one Opus task in Batch A, after G2 and before G3u. It is server and pad work, a wire change: a single
  request that voids and re-records in one transaction with one nudge, replacing `runAmend`'s two requests.
- **Why there:**
  - G3u's `amend()` (I5) and the matrix's amendment column then drive the atomic path through the real pad.
  - The between-writes row turns from "witness" into "unreachable".
  - G8's walkthrough Corrects inherit it.
- **Group 3:** H5u consumes the same verb.
- **If the probe does not confirm:** G3u keeps `runAmend`'s order, with the between-writes row asserting no double
  airing.

## 7. Verdict

**Needs fixes.** I1, I2 and I5 are steps a builder cannot run as written. I3 and I4 would ship a privacy regression
on the public door and silent clipping on the poster and slate. I6 leaves group 2's ACE and point-state slabs outside
R40.
