# Review 4: per-sport overlay implementation plan (scoped re-review of round 4)

Date: 2026-11-29 · Reviewer: `reviewer` (read-only plan re-review, before dispatch)
Plan: `docs/superpowers/plans/2026-11-29-per-sport-overlay.md` at `e39fb1c039` (unchanged at `c6a48a8c75`; cited `L<n>`)
Round reviewed: `git diff 6448adc429..e39fb1c039`, against `...review-3.md` (P1–P4, r3-m1–r3-m8, partials N7/N11/m11/I20,
the wrong pin) and spec §1 R18–R25 (R18 as corrected in `c6a48a8c75`).
Code read at Stage A `b6a8242cc7` (the plan's pin) and, where it moved, at Stage A HEAD `f99e984461`; engine at
`seazn.club.engine` tag `v10.0.4` and the installed `@seazn-club/seazn-engine@10.0.4`. Paths are relative to
`apps/web/src/` unless they start with `apps/`, `scripts/`, `.github/` or `e2e/` (= `apps/web/e2e/`). T7's picker text is
out of scope (pending owner decision) and was not reviewed.

**Verdict: Needs fixes.** Round 4 fixes all four review-3 Importants and seven of the eight minors. Every owner ruling
R20–R25 lands in a named step with tests. F13 and F14 are true. T5b is sound in shape. Four new Important issues remain:
- **I-1** Cricket's Option A scene cards are full-frame panels at 90–94 % opacity. Nothing tells T6b to drop the panel on
  see-through hosts, and the frame does not say which host it is on. Cricket therefore defeats R20 on phone and OBS.
- **I-2** T2 makes the Reconnecting card reachable on phone and browser hosts. Its copy reads "Camera reconnecting, back
  shortly", which is wrong where only the score feed dropped, and false over the visible camera that R20 asks for.
- **I-3** T2's e2e edit list misses specs that assume the overlay poll. One line the plan does list (`:1409`) gets the
  wrong value. All of them would go red on `main`.
- **I-4** Stage A 4b has landed on the Stage A branch since the pin. The transport the plan pins is gone. Under 4b's shape
  the widened target can silently lose `relay` in the mint, and no test or CI e2e would see it.

T1 is untouched by all four and can be dispatched now. Fix I-2, I-3 and I-4 before T2, and I-1 before T6b (its frame field
lands in T2 Step 8).

Counts: review-3 items **fixed 15 · partial 1 · not fixed 0** (P1–P4, r3-m1–r3-m8, partials N7/N11/m11/I20, the wrong
pin). New issues: **Critical 0 · Important 4 · Minor 9**. Pins: **86 checked; 0 wrong at the pinned commits; 1 right line
with the wrong reading (`stream-overlay.spec.ts:1409`); 4 stale against Stage A HEAD** (§7).

---

## 1. Review-3 items: status

| Id | Status | Plan lines | Note |
|---|---|---|---|
| P1 | fixed | L37-39, L440-455, L559-568, L580-582, L585-586 | The keepalive is now a NAMED `heard` event every `KEEPALIVE_MS`, and `state_changed` is named too. The client uses `addEventListener` for both and no `onmessage`. `e2e-bridge-transport.test.ts` covers open, changed, other, heard, error and closer, and the heard-listener mutant is listed. Mechanism checked: `overlay-health.ts:44-58` and `use-overlay-live.ts:114-116,143-145`. With 4b, liveness counts only while the channel is joined (`overlay-live-transport.ts:63-67` at `f99e984461`), and the bridge's heard frames arrive only on an open stream, so they agree |
| P2 | fixed | L213-214, L433-439, L476-478 | `lib/realtime-events.ts` has no `server-only`. Pin `lib/realtime.ts:28` is correct; review-3's own `:11` was wrong |
| P3 | fixed | L144-149, L784-785, L797-798, L804-827, L842-849, L856-858 | Order plus innings index, a synthetic stable id, stateless after mount. `BattingLine.order` is append-only per innings (engine `scorecard.ts:413-421`, `:860-863`). Undo drops a queued card because `sync` drops ids missing from `incoming` (`lib/overlay-incoming.ts:13`). Residuals are m3 and m4 |
| P4 | fixed | L130-133, L186-188, L480-482, L589-602, L1071-1073 | Core step T2 Step 8. The sweep runs over `forEachSport` × scenes × hosts with both mutants. Residual I-1: cricket's own card |
| r3-m1 | fixed | L156-157, L311, L654-655, L671-673, L1002-1003, L1242 | |
| r3-m2 | fixed | L447-449, L563-565, L581-582 | |
| r3-m3 | fixed | L331-337, L362-363, L1201-1205 | |
| r3-m4 | fixed | L373-377 | |
| r3-m5 | **partial** | L464-467 | `:1300` and `:1314` are right. `:1409` is wrong (keyless Pro page, so `bridge`, not `none`). `:778-867` is missed. See I-3 |
| r3-m6 | fixed | L23-28, L186-193, L409-410 | Every owner hold released; 4b narrowed to Step 9 plus the merge. Overtaken by I-4 |
| r3-m7 | fixed (moot) | L134-136, L726-728, L763-766 | R21 ruled operator-first |
| r3-m8 | fixed | L459-462 | |
| N7 / I20 | fixed | via P3 | |
| N11 | fixed (core) | via P4 | See I-1 for the design half |
| m11 | fixed (values) | L527 | The spec half is I-3 |
| wrong pin (`brand-badge.test.tsx:150-193`) | fixed | L373-377 | The cap and delay stay in `use-match-elapsed.test.ts` `:28-32` and `:24-26` (checked) |

## 2. Released holds against spec R18–R25

| Ruling | Plan | Verdict |
|---|---|---|
| R18 | T5 (cricket), T5b (group 2 wire), F13, F14 | Implemented. The spec row still says "Group 1/2 data rides in each group's own design plan", but T5b brings group 2 here (m7) |
| R19 | not in this plan (L150-152, L1235-1236) | correct |
| R20 | T2 Step 8 (L589-602) | Core: see-through on phone and browser, solid on the compositor. Swept over every sport × 3 scenes × 3 hosts, counted, with a mutant in each direction and a CSS-reader case. **But cricket's design re-covers the frame (I-1), and the Reconnecting copy is camera copy (I-2)** |
| R21 | T4 Step 5 (L739-749, L763-769) | Has the differential row: a GOLD operator pick at a major break with a ticked title, where operator-first and title-first give different answers. Also the consumed-cursor row, the unticked-choice row and the swap mutant. Pins `lib/sponsor-plan.ts:322-336`, `:338-339` correct |
| R22 | T6a `initialSurname` (L1004-1019), T6b (L1054-1056) | Expected values come from the ruling's example and the mock, never from the function. Mutant to identity |
| R23 | T6b (L1057-1059, L1074-1075, L1081-1085) | Banner `max-width` set to the box. FIT floor and ellipsis are measured in the browser. Mutant listed |
| R24 | T1 Step 9b (L383-389) | The constant is asserted to be 0.65 |
| R25 | T1 Step 9a (L369-382) | Cricket draws no timer (L979-980, L1013). The cricket-on-bug interim is stated (L127-129) |

## 3. T5b, F13 and F14

**F13: true.**
- Engine `v10.0.4` puts `game: gameScoreLine(...)`, `gameKind` and `serving` (a `Side`, `null` unless live) into `detail`
  at `src/sports/nested/kernel.ts:2510-2512`. `gameScoreLine` is `:1605-1620`.
- The overlay passes `summary: row.summary` through whole (`server/overlay/project.ts:225`), and `detail` is typed
  `unknown` (`components/public-site/live-score-data.ts:18-24`).
- `scoreLevels` reads `detail.game`/`gameKind` (`lib/score/levels.ts:70-106`, `:83`). `servingSide` reads `detail.serving`
  (`lib/public-site.ts:438-444`), and the bug's serve dot uses it (`overlay-bug.tsx:108`, via `lib/overlay-model.ts:572,605,654`).

**F14: true.**
- Badminton declares `serve: { within: "rally-winner", setStart: "set-winner" }` with no `serverFromPairOrder`
  (`src/sports/setbased/badminton.ts:90-96`).
- The reader names a person only under `serverFromPairOrder === true` (`kernel.ts:1488-1503`), and its own docstring says
  so for badminton and indoor volleyball (`:1045-1048`).
- Table tennis (`tabletennis.ts:96-102`) and volleyball (`volleyball.ts:72-80`; beach-only pair order, libero barred) do
  name a person.
- Set-based `summary()` carries no server (`kernel.ts:2671-2711`).

**T5b shape: sound.**
- Computed inside `cachedFold` (`server/overlay/load.ts:125-149`), off the in-memory fold rather than a deserialised one.
  `foldMatchWithStoppage` returns raw module state (engine `src/core/events.ts:936-961`).
- Named outside the cache through the one `overlayPersonOf` read (`:242-251`).
- The cache key rides T5's v6.
- TDD order, engine-derived expected values, counted sweeps, the "wire only" pin on the bug, and three mutants are all
  present.
- Agent types exist (`.claude/agents/implementer-sonnet.md`, `reviewer.md`), with no `model:` in any dispatch. The Sonnet
  choice is the orchestrator's to cite (M14, L223-226).
- Builders exist: `components/v2/scorepad/v3/skins/__tests__/{badminton,tabletennis,volleyball,tennis}.test.ts`.

Its test defects are Minor (m1, m2).

---

## 4. Issues

### Critical

None.

### Important

**I-1. R20 is defeated for cricket by cricket's own scene cards** (L1060-1073, L1079-1080; T1 interface L300-307).
- T6b Step 2 builds "Starting soon A (full screen) … Reconnecting A … Stream ended A". Option A's panel is a full-frame
  layer, `.cms .panel{position:absolute;inset:0;z-index:1;…linear-gradient(rgba(14,7,38,.9),rgba(14,7,38,.94))}`
  (`~/seazn-artifacts/2026-11-29_cricket-match-screens_cms29c01/v2.html:293`, `:296` for `.calm`). The mock itself says
  this panel "hides the picture" (`:517`, `:571`).
- Step 2a only says the cards "sit on whatever backdrop the core draws" (L1071-1073). `OverlayFrame` carries `scene` but
  no host and no backdrop (L300-307), so the design cannot draw a see-through variant even if told to.
- Result: on phone, OBS and YoloBox, cricket's three scenes cover the camera at about 92 %, which is exactly what R20 ruled
  out. T2 Step 8's flat-colour visual (L600-602) checks the core backdrop only. T6b Step 6 (L1079-1080) checks that images
  differ, not that the camera shows.

*Fix:*
- T2 Step 8 adds `sceneBackdrop: "solid" | "see-through"` to `OverlayFrame`, filled from `sceneBackdropFor(host)`.
- T6b draws Option A's full-frame panel only when the frame says `solid`, and the card alone when it says `see-through`.
- Render test: cricket × {starting, reconnecting, final} × {phone, browser, compositor}, counted. The `.panel` is present
  on the compositor rows only.
- Mutate "panel always drawn"; the browser rows die.
- T6b Step 6 repeats T2 Step 8's flat-colour check for cricket's three scenes on a browser host.

Alternative: move the panel's look into a design-declared solid backdrop that the core draws on the compositor only.

**I-2. T2 makes "Camera reconnecting, back shortly" reachable where the camera is fine** (L522-523, L589-595).
- The Reconnecting card draws `overlay.scene.reconnecting.line` = "Camera reconnecting, back shortly"
  (`dictionaries/en/public.json:792`, rendered at `components/overlay/overlay-slate.tsx:330`) for every host.
- Today only the compositor reaches it, where the camera really did drop. T2's phase rule puts it on phone and browser
  hosts when the data channel was joined and is now stale (L522-523), so the score feed dropped, not the camera.
- Under R20 that camera is visible behind the card, so all ten legacy sports and cricket (Reconnecting A) would tell
  viewers the camera is reconnecting over a live picture. The plan never mentions this copy.

*Fix (recommendation; owner-facing copy):*
- The compositor keeps the camera line. Phone and browser hosts draw a score line, e.g. a new
  `overlay.scene.reconnecting.scoreLine` "Score reconnecting…", in 4 locales plus gen-keys.
- Pick the line from the host in T2 (the core decides, the card draws).
- Test: on a browser-host Reconnecting card the camera string is absent and the score string present; the compositor
  pair is the reverse. Mutate the pick to always use the camera line; the browser row dies.
- Help line per `docs-follow-product` if a help page quotes the card.

**I-3. T2's e2e edits miss poll-premised specs, and the one at `:1409` is mis-mapped** (L464-467, L493-494, L583-587).
e2e runs only on `main`, so each of these goes red after the merge.

- **`stream-overlay.spec.ts:1395-1409`** ("subscribes private and paints a goal well under POLL_MS", `:1359`).
  - This is a keyless page on a Pro org, which mints 200 (`:1374`), so under the bridge it joins and reads
    `data-transport="bridge"`.
  - Its wait accepts only `"realtime"` (`:1398-1399`), so it falls through to the `:1409` branch. There the plan says
    `"none"`, and the page reads `"bridge"`, so the test fails.
  - Fix: accept `"realtime" | "bridge"`, assert the bridge join, and make the fall-through a failure under
    `requireRealtime`.
  - This test is the natural CI proof of "push paints fast". Its budget must come from a constant that survives T2:
    `POLL_MS` is imported from `use-live-fixture` (`:41`) and means nothing for the overlay afterwards.
- **`stream-overlay.spec.ts:778-867`** (UNDO_CASES, badminton and cricket, both on a Pro org:
  `e2e/overlay-kit.ts:606-608`).
  - `:817` asserts the transport is one of `["realtime","poll"]`, so `"bridge"` fails it.
  - The step budget and path logic (`:745-751`, `:839-841`) price a poll that no longer exists.
  - Fix: path = realtime-or-bridge for the whole step, a realtime budget, and `requireRealtime`.
- **`overlay-compositor.spec.ts:598-640`** (E0 score stale).
  - It cuts the `/overlay` reads and asserts `blocked > 0` (`:625`) and a stale line within
    `SCORE_STALE_AFTER_MS + STREAM_POLL_MS` (`:621`).
  - After T2 there is no poll to block (`blocked` stays 0), and the bridge's `heard` frames keep health `ready`, so no
    stale line ever comes.
  - Its premise needs replacing, not a retune: cut the CHANNEL (abort the bridge stream response), expect stale at the
    20 s health rule (`STALE_AFTER_MS`), and fresh after the rejoin read.
- **`overlay-compositor.spec.ts:718-760`** (E6) says the phase "arrives by the poll" (`:737`, `:748`). After T2 it arrives
  by the heartbeat nudge (L486-488). Retitle it, and derive its `STREAM_POLL_MS` budgets (`:738`, `:749`, `:755`) from
  the nudge path.
- Also re-read under T2: `:703` (E5), `:787`, `:1164`, `:1180` and `:1469` budget on `STREAM_POLL_MS`.

*Fix:* add all of the above to T2's Files (L493-494) and Step 6 with their new premises. Grep `e2e/` for
`data-transport` and `STREAM_POLL_MS`/`POLL_MS` (the sweep that found these) and write any remainder into the E2E ledger.

**I-4. Stage A 4b has landed. The plan's transport pins are stale, and the widened target can drop `relay` in the
mint, with no test to see it** (L23-28, L409-416, L436, L474-478, L603-606).
- 4b is on `feat/stage-a-phone-overlay`: `cc0ed7018e` (re-mint, 22:54) and `f99e984461` (closed channel replaced, 23:03),
  both before this round's commit (23:04). The plan still says 4b "was not in … the transport at `b6a8242cc7`" (L25-26).
  That was true at the pin and is now overtaken.
- The transport is now `createOverlayChannelConnector(deps: OverlayChannelDeps)` (`overlay-live-transport.ts:41-45,53-81`
  at `f99e984461`).
  - `KEEPALIVE_MS` is at `:48`, not `:21`.
  - The event literal is at `:126`, not `:41`.
  - The supabase import is at `:217`, not `:29`.
  - The mint is `BROWSER_CHANNEL_DEPS.mint` (`:214-219`).
  - Re-mint and channel replacement both call `deps.mint(target)` (`:188-194`, `:204-206`).
- The defect: that mint destructures `{ fixtureId, overlayKey }` and calls
  `fetchPublicRealtimeToken(fixtureId, OVERLAY_REALTIME_PURPOSE, overlayKey)`. When T2 widens the target with `relay`
  (L505), TypeScript still compiles it unchanged, and `relay` is silently dropped.
  - A compositor would then mint on the keyless door, which is 403 for any org without `realtime`. It gets no channel,
    and with no poll its score freezes.
  - Nothing catches it:
    - the bridge does its own token fetch (L450-451), so CI e2e never runs the real mint;
    - `route-hosts.test.ts` feeds the route URLs `realtimeTokenPath` builds, not what the transport sends;
    - the N4 transport test checks the subscribe only (L569-570).
  - Only T9 Step 7 on staging would see it, after the merge.

*Fix:*
- Update L23-28, L409-416 and Sequencing 9: 4b is on the Stage A branch, and Step 9 runs once Stage A merges.
- Re-pin T2's transport lines against `f99e984461`.
- Widen `OverlayChannelDeps.mint` to the widened target, and give the real transport and the bridge ONE mint function,
  so the e2e proves the real mint.
- Unit test on 4b's fake (`live/__tests__/fake-realtime.ts`): for phone key, OBS `?key=` and compositor `sid`+`st`, the
  FIRST mint and a RE-MINT past `remintDueAt` both request `realtimeTokenPath(fixtureId, purpose, key, relay)` with that
  host's credentials. Mutate "drop `relay` in the mint"; the compositor row dies.
- Build Step 9's C2 case on 4b's `overlay-live-token.test.tsx` ("a session longer than the token's life keeps receiving
  changes with no timed read", `:46`) per host, rather than a fresh case in `use-overlay-live.test.tsx`.

### Minor

- **m1 (T5b's sweep, L929-937).**
  - "After a rally the RECEIVER wins (the answer flips)" is false for table tennis. Its serve is
    `within: "fixed-turns", turnLength: 2` (`tabletennis.ts:96-102`), so one rally never changes the server; it flips
    after `turnLength` rallies.
  - The expected values call the same reader on the same `folded.state` and `.active` the implementation uses. If every
    row is null (a plumbing fault such as a ledger mismatch), the equality still passes. On each row with a declared
    server, also assert the rulebook side: non-null, flipped after a receiver-won rally under `rally-winner` (BWF 10.3,
    FIVB 12.2.2), and after two rallies for table tennis.
  - The labelled "empty case" (a finished match) is `match-over`. The rule set's empty case is a ledger with no declared
    first server (`undeclared`), which should be stated first.
  - Add a void row: a receiver-won rally voided flips the answer back.
  - Beach volleyball naming is not sampled; add one row or a one-line reason.
- **m2.** "It depends on nothing in T1–T4" (L194, L870) is false. Its `legacy-bug-design.test.tsx` row (L950-951) needs
  T1's design and frame. The order makes this harmless; fix the wording.
- **m3.** `batterCardMoment` takes no `msg` (L816-817), but `OverlayMoment` requires `headline` and `tone`
  (`lib/overlay-model.ts:239-247`). `batterOrder` (L820) is a new `OverlayMoment` field that no task's Files list adds
  (`lib/overlay-moments.ts:47-63`). Add both to T5.
- **m4.** The batter-card baseline when `live` is null at mount (pre-match, or the innings break) is unstated. Say
  `{ inningsIndex: -1, maxOrder: 0 }`, as `CLOSED_OVER_BASELINE_NONE` does (`lib/overlay-end-of-over.ts:25`), and add the
  row "mounted at the innings break → the 2nd innings' first wicket cards".
- **m5.** T6b Step 5 says the backdrop sweep's "count grows by cricket's rows" (L1078). It does not: the count is
  sports × 3 × 3, and cricket is already counted while on the bug. Assert instead that cricket's rows now render
  `CRICKET_DESIGN`.
- **m6.** T1 Step 9a moves timer cases whose positive pair is "the badge stays" (`brand-badge.test.tsx:165,175,183`).
  9b deletes the badge, so pair each moved negative with the bug header's presence instead (negative needs its positive).
- **m7.** The spec R18 row (after `c6a48a8c75`) still says "Group 1/2 data rides in each group's own design plan", while
  T5b ships group 2 data here (L150-152). Align the row. F13 and F14 are still owed to spec §10 (L80-81).
- **m8 (unverified risk, cheap).** The bridge route should send `Cache-Control: no-cache, no-transform` and write one
  `heard` frame on subscribe. That lets `open` and the kit's response detector fire at once, and stops response compression
  (`next.config.js` sets no `compress`, so the default is on) from holding frames. Next's own docs warn about this
  (`node_modules/next/dist/docs/01-app/02-guides/streaming.md:721-723`).
- **m9.** T1 Step 9a's four-locale fit check (L378-382) needs a locale axis. The gallery renders in the reader's locale
  (`app/admin/overlay-gallery/page.tsx:71`), and its every-locale mechanism is the stress mode
  (`app/admin/overlay-gallery/gallery-stress.ts`). Name it, and derive "non-clock sports on the bug" from `designFor`
  minus `CLOCK_SPORT_KEYS`.

## 5. Gap hunt (beyond the diff)

- **A ruling the core implements and a design undoes** (I-1). R20 was placed in the core (P4). The cricket mock's
  full-frame panel re-covers the camera, and the frame does not tell the design its host.
- **Copy written for one host, made reachable on others** (I-2). "Camera reconnecting" was right only while scenes were
  compositor-only.
- **Removing the poll removes e2e premises, not only e2e values** (I-3). E0 cut the poll to make stale. After T2,
  cutting reads changes nothing while `heard` flows.
- **A dependency that landed mid-review** (I-4). The plan pinned 4b's absence. 4b's mint is now the seam T2 widens, and
  the bridge bypasses it in CI.
- **One authority for "who serves".** `serveOf` falls back to `servingSide` for tennis, and the "exactly one of the two
  sources" sweep (L941-943) guards against a second source. Clean.
- **Cache shape.** T5b's `serve` is computed from the in-memory fold, never the deserialised one, and rides T5's v6
  bump. Clean.
- **Consent.** `serve.name` resolves through the one `overlayPersonOf` read, and the person id stays in the cache. The
  batter card carries `order`, never a person id. Clean.
- Checked and clean: R21's differential row; R24's constant assert; R25's no-timer for cricket; the deploy guard reuse;
  the bus lifecycle; the per-call `requireRealtime`; the channel-matched bridge join detector.

## 6. The four questions (this round)

1. **Second call.** Covered:
   - a reloaded page opens a second stream and gets each message once (L447-449, L563-565);
   - a re-sent state or the next ball gives the same batter-card id (L844-845);
   - the next major after an operator major gets the title the round robin owes (L742-743);
   - T5b reads a cached serve and resolves its name per read.
   Gap: the second MINT (4b's re-mint and replacement) on the compositor and OBS doors must carry `relay` and the key
   (I-4).
2. **Empty input.** Covered:
   - the openers give no card (L842-843);
   - a module without `serveRotation`, and an unfolded row, give no serve;
   - an idle bridge stream still says `heard`.
   Gaps: the baseline when `live` is null at mount (m4); T5b's real empty case is an undeclared server, not
   `match-over` (m1).
3. **After a withdrawal or a void.** Covered:
   - undo of the wicket lowers `max(order)` and drops the card;
   - an unticked operator choice falls to the title claim and stays pending (L747-748);
   - a forfeit or finished match gives a null serve.
   Gap: T5b has no voided-rally row (m1).
4. **Another sport.** Covered:
   - R20's sweep over every sport;
   - T5b's sweep over every module that declares serve, with the non-declaring sweep;
   - the bug pinned unchanged for badminton.
   Gaps: the Reconnecting copy reaches all eleven sports on browser hosts (I-2); cricket's panel undoes R20 (I-1); beach
   volleyball naming is unsampled (m1).

## 7. Pins checked

**86 pins of this round checked: Stage A `b6a8242cc7`, engine `v10.0.4` (source) and the installed 10.0.4 `.d.ts`.
0 wrong at the pinned commits.**

Correct:

| Area | Pins |
|---|---|
| Engine | `nested/kernel.ts:1605-1620`, `:2510-2512`; `setbased/kernel.ts:1022-1026`, `:1045-1048`, `:1441-1515`, `:2548`, `:2671-2711`; `badminton.ts:90-96`; `tabletennis.ts:96-102`; `volleyball.ts:55-57`, `:72-80`; `cricket/scorecard.ts:413-421`, `:860-863`; installed `scorecard-types.d.ts:6-7`, `:6-13`, `:106-128` |
| Realtime and health | `lib/realtime.ts:28`, `:58-63`, `:93`, `:96`, `:166-168`, `:182`, `:539`; `overlay-health.ts:28`, `:44-58`; `use-overlay-live.ts:114-116`, `:143-145`; `overlay-live-transport.ts:21`, `:29`, `:41`, `:12-55` (at the pin) |
| CI and kit | `e2e.yml:865-870`; `realtime-propagation-kit.ts:103`, `:132-147`, `:143`; `settled-poll-override.test.ts:26-64`, `:67-94`; `scripts/ci-local.sh:320-346`; `stream-overlay.spec.ts:1285-1292`, `:1295-1301`, `:1300`, `:1314` |
| Scenes | `overlay-scene.tsx:80-82`; `overlay-stage.tsx:197-199`, `:225`, `:448`; `globals.css:2214-2220`, `:2646-2661`; `overlay-stage-compositor.test.tsx:158`; `overlay-scenes.ts:35`; `lib/overlay-compositor.ts:27` |
| Sponsors | `lib/sponsor-plan.ts:179-185`, `:322-336`, `:338-339` |
| Cricket wire | `lib/overlay-cricket.ts:21-59`, `:61-68`, `:75`, `:80`; `lib/overlay-end-of-over.ts:53-55`, `:78`; `server/overlay/recent.ts:430-446`, `:624-662`, `:671-689`, `:691-696` |
| Load and project | `load.ts:39-51`, `:72-95`, `:116-118`, `:125-149`, `:147-148`, `:242-251`, `:258-262`, `:262-269`, `:317-339`; `project.ts:208-237`, `:225`; `live-score-data.ts:18-24`, `:69-127`, `:154-164`, `:203-210`; `engine-db/fold.ts:54-65`, `:193` |
| Group 2 readers | `lib/score/levels.ts:70-106`, `:83`; `lib/public-site.ts:438-444`; `overlay-bug.tsx:57-63`, `:74-83`, `:91`, `:108`; pad `badminton.tsx:406-413`; `tabletennis.tsx:317-337`, `:345-352` |
| T1 and T2 rest | `brand-badge.test.tsx:149-195` (and sub-ranges); `use-match-elapsed.test.ts:24-26`, `:28-32`; `public.json:781`, `:212`; `overlay-access.ts:93-108`; `heartbeat.ts:41-46`; `use-live-fixture.ts:78`; `use-moment-queue.ts:63,76,103-104`; `openapi.ts:367`, `:372` |

Right line, wrong reading:
- `stream-overlay.spec.ts:1409`, said to become `"none"`. It is a keyless Pro page that joins the bridge (I-3).

Stale against Stage A HEAD `f99e984461` (4b landed):
- `overlay-live-transport.ts:12-55` → the connector is `:41-81` plus `:214-221`.
- `:21` → `:48`.
- `:29` → `:217`.
- `:41` → `:126`.

See I-4.

Also checked (mechanism, not plan pins):
- `overlay-slate.tsx:330` and `public.json:792` (I-2);
- `e2e/overlay-kit.ts:606-608` (Pro org);
- `overlay-compositor.spec.ts:598-640`, `:718-760` (I-3);
- `lib/overlay-incoming.ts:13`, `:51` (sync drops missing ids; the mount filter does not touch synthetic seqs);
- `lib/overlay-model.ts:239-247` (m3);
- cricket mock `v2.html:293`, `:296`, `:500`, `:517` (I-1);
- engine `core/events.ts:936-961` (raw state);
- `testkit/for-each-sport.ts:14,57` (`module` on each case).

## Verdict

**Needs fixes.**
- I-1 and I-2 put a covered or mislabelled camera on every OBS and phone stream.
- I-3 reds `main`'s e2e on merge.
- I-4 can leave a compositor with no channel, invisible to every test before staging.

T1 can be dispatched now. Fix I-2, I-3 and I-4 before T2, and I-1 by T2 Step 8 (frame field) and T6b (its use). The
minors can ride the same edit.
