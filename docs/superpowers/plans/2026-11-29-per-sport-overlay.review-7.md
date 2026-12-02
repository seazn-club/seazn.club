# Per-sport overlay plan, round 9 review (R40 undo; Stage A sponsor writes)

**Verdict: Needs fixes.** 0 critical, 6 important, 12 minor. The retract guard holds for newest-first undo. It breaks
on two non-undo tip drops (a fold that fell back, a staler read) and on one undo path the plan itself names (a void of
an event that is not the newest). Separately, the round-9 edit deleted T4's migration step, two T4 mutants cannot
die as written, and T9 (d)'s compositor rows ignore the compositor's presentation delay.

Scope: `b9b8fbfeb5..c38bce5547` on the plan, spec R40 and §11.8, and Stage A `feat/stage-a-phone-overlay`. Stage A HEAD
is now `e20916c777`, one commit past the plan's `2a82af37e2`. That commit touches only `openapi/v1.json`, so no pin moved.
Every Stage A pin that round 9 added was re-read at `e20916c777` and holds:
- `moment-queue.ts:236-281,254,257,276`
- `use-moment-queue.ts:71-89`
- `overlay-moments.ts:389-405,433-437,449-480`
- `overlay-incoming.ts:44-52`
- `recent.ts:176-183,445`
- `overlay-recent-types.ts:118`
- `overlay-end-of-over.ts:25-55`
- `overlay-cricket.ts:182-190`
- `scoring.ts:523-608`
- `assign.ts:17-18,181-187,248-253,270-273,317-318`
- `airings.ts:2-32,133-160`
- `report.ts:7-10`
- `overlay-compositor.ts:263`
- `load.ts:311-313`
- `overlay-access.ts:93-103`
- `capture-schemas.ts:89,238,314-315,398-399`
- `load-sponsor-plan.test.ts:40,147-150,153-173,315-418`
- `overlay-stage-undo-reopens.test.tsx:42,215-225,358,366`
- `overlay-stage-sponsor.test.tsx:19,215+`
- the 18 `type: "sync"` sites (17 dispatches plus the type at `moment-queue.ts:97`; the count matches)

All of this is from reading. Nothing was run, because the scope is docs only.

## Spec compliance

- R40 and §11.8 are mapped effect by effect: the Calls R40 table, plan `:396-404`, and each owning task. Each row is
  placed and paired, and each test file pins its count.
- The deviations are sanctioned and harmless:
  - "MATCH WON" is read as Result → Final.
  - The compositor's Final is deferred to the seazn-hosted session, through T2 Step 0a's message.
  - The generic pad's Correct is deferred to group 3.
- One defect: "redone → shown exactly once" (§11.8) is not met on three reachable paths (I2, I3, m1). The plan's
  Acceptance claims it unconditionally.
- Spec §line 304 still says "`host=phone`: … no assignment row is written". The tree contradicts it, and the plan
  records no F-row for it (m8).

## Findings

### Important

**I1. Round 9 deleted T4's migration step.** Plan `:1556`.

- **Evidence:** at `b9b8fbfeb5:1289` T4 had "**Step 2: FAIL. Step 3: Migration** (number from the tree) via the skill
  (`db:apply` + `sync:sports`)". The R40 block was inserted inside that line. The header is gone, and its tail is now
  glued to the end of the void-race bullet. T4 now jumps from Step 1 to Step 4.
- **Impact:** T4 widens both `source` CHECK pairs and takes V565 (Sequencing 7). No step builds the migration any more.
- **Fix:** restore `- [ ] **Step 2: FAIL. Step 3: Migration** (number from the tree) via the skill (…)` as its own line
  after the void-race bullet, and remove the glued tail. Then re-scan every `- [ ] **Step` sequence that round 9
  touched: T2, T3, T5, T6b and T9 are intact.

**I2. The tip drops to 0 on a fold that fell back, so the guard retracts everything and the next read replays.**
Plan `:378-386` (Calls) and `:1338` (`stageTip`).

- **Evidence:**
  - `foldOrNull` serves `UNFOLDED` on any fold error (`load.ts:169-175`; `UNFOLDED` is defined at `:95`), and
    `projectOverlayLiveData` turns that into `recent: []` (`project.ts:229`) with `lastClosedOver: null`.
  - So `stageTip = maxSeq(recent)` is 0, and every absent id stamped above 0 counts as retracted.
  - On the next good read, up to 8 slabs, the over card and the batter card above the mount baseline re-air. This
    breaks R40's "never replayed once finished".
  - Today's `sync` already does this, so the defect is pre-existing. But the guard is the plan's fix for replay, and
    as specified it inherits the hole.
- **Second non-undo drop:** a read older than the last one applied. On the public door the row is "a cached doc up
  to 30 s behind" (`load.ts:280-281`). Reads are serialised (`use-overlay-live.ts:82`), but a cache that serves a
  staler entry after a fresher one still lowers the tip with no undo.
- **This also invalidates the plan's "redundant" claim.** The sponsor "never forgotten" rule is called redundant at
  `:384-385`, but the fold-failure case is exactly where it still matters. No row kills a mutant that removes it, so
  as planned it is an unkilled guard.
- **Fix:**
  - The wire distinguishes an unfolded read: `recent` absent, not `[]`. `stageTip` then returns `null` and `sync`
    retracts nothing on a null tip.
  - The page ignores any read whose `lastSeq` (`live-score-data.ts:70`, the ledger's last seq, voids included) is
    below the last applied one.
  - Add a real-path row in `overlay-stage-undo-moments.test.tsx`: an OUT that has aired, then one fold failure
    (stub `cachedFold` to throw once), then recovery. Nothing re-holds. Its pair: undo the OUT and it is retracted.
  - Mutate in two ways: unfolded treated as tip 0, and the sponsor exemption dropped. The same row kills both.

**I3. A void of an event that is not the newest does not lower the tip, so a re-derived card's redo never airs
(class 13).** Plan `:92-93` (the undo paths, "the activity Void" among them) and `:378-386`.

- **Evidence:** `assertUndoTarget` refuses an out-of-order void only for a cricket wicket with a later ball
  (`scoring.ts:595-607`). Any other ball, and every event of every other sport, can be voided by the activity Void
  while newer module events survive. Those newer events include `cricket.review`, `.powerplay`, `.interruption`,
  extras and `football.clock`, none of which is `core.*` (`recent.ts:181`). So the tip does not move.
- **Concrete break:**
  1. Over 3 closes at seq 40. Card id `1003:endOfOver` is stamped at 40 and airs.
  2. A wide at 41 (over 4, no legal ball).
  3. The activity Void of 40, appended at 42. Over 3 now has 5 legal balls, so `lastClosedOver` is 2 and the card is
     absent. But the tip is still 41, and 41 < 40 is false, so the id is kept.
  4. A legal ball at 43 closes over 3 again. The card is present and already seen, so it never re-airs. The redo's
     break (new seq 43) is a new sponsor id, so the sponsor airs alone.
- **The batter card has the same shape:** a wicket followed only by non-ball module events stays voidable
  (`scoring.ts:598-600`).
- **The groups plan inherits it:** "Group 1 and group 2 effects … on the same guard" (`:418-423`). Its synthetic
  period cards are raised by voidable module events (`hockey.period.advance`, `football.period`).
- **Fix:** either one of
  - (a) each synthetic moment carries its raising ledger seq, the wire carries the void targets since the page's last
    read, and `sync` forgets an absent id iff its raising seq was voided; or
  - (b) per synthetic producer, forget ids above the live derived position when that position falls within the same
    innings or period (no fall on `live === null`). This is not the rejected "tip per identity space", because it
    never fires at an innings break.
- **Or, if the owner rules it rare:** record it under "Found, not fixed", narrow the Calls claim "one rule for every
  identity space" to newest-first undo, and pin the sequence above as a row that shows today's outcome.

**I4. T2's rewire of the only real-path undo harness cannot be run as written.** Plan `:990-994` and `:1061-1068`.
T3's R40 real path is built on it (`:1395`).

Three things are unspecified:
- **(a) How the fake client reaches the real stage.** `useOverlayLive(opts, overrides?)` (`:1005`) takes the deps,
  but the stage and core call it, and no core or page prop and no `vi.mock` target is named. 4b's own tests inject
  into the hook directly (`overlay-live-token.test.tsx:9-12`), not through `OverlayStage`.
- **(b) The token mint.** The harness's `fetch` stub throws on every URL but the overlay route
  (`overlay-stage-undo-reopens.test.tsx:73-76`), so the page's mint (`realtimeTokenPath`) fails. With no grant,
  §C4 leaves the page on one read. The stub must also answer the real token route, with a real `?key=` on the
  harness's pro org.
- **(c) Which timers are faked.** The harness fakes only intervals on purpose, because Postgres and the route need
  real timers (`:69-71`). `settle()` waits on a real `setTimeout(r, 5)` (`:93-101`). The queue's holds read
  `Date.now()` and arm `setTimeout` (`use-moment-queue.ts:76,102-105`), and so does `RESULT_TO_FINAL_MS`. Faking
  `setTimeout` hangs `settle()`; leaving it real runs every hold in real time.

`overlay-stage-sponsor.test.tsx` has the same gap for (a).

**Fix:** name (a) the injection seam (for example a test-only `liveDeps` passed through the core to `useOverlayLive`),
(b) the token route answered through its real handler, and (c) `toFake: ["setInterval", "clearInterval",
"setTimeout", "clearTimeout", "Date"]`, with `settle()` yielding through `setImmediate` (not faked).

**I5. Two of T4's R40 mutants cannot die as specified.** Plan `:1566-1569`.

- **`deletable` ignoring `aired` (`assign.ts:272`).** `deletable` only decides whether to open the transaction
  (`:302,306`). The delete itself is `deleteUndoneUnaired`, which refilters on `foldedThrough` (`:318`) and keeps its
  own `not exists (select 1 from sponsor_airings …)` (`:186`; the comment at `:317` says so). With the mutant, an aired
  undone row still survives the delete, so the "kept assignment" and "aired title-claim" rows stay green. These are
  two guards covering for each other.
- **`on conflict (session_id, moment_id) do nothing` dropped (`airings.ts:140`).** The unique index the clause names
  then raises on the re-send. The beat's savepoint rolls back and the beat still answers 200 (`airings.ts:12-13`), so
  "still one row, `cut_short` false" holds and the mutant survives.
- **Fix:**
  - Mutate `:186`'s `not exists` (this is the real proof-of-play guard). Either test `deletable`'s observable (no
    transaction or lock for an aired undone row: spy on `sql.begin`) or state why it goes unmutated.
  - For the re-send, assert the beat's outcome: `recordAirings` returns `{ written: 0, refused: 0 }` for the re-sent
    pair. Or put a fresh item in the same beat after the re-send and assert it was recorded; a thrown conflict rolls
    it back.

**I6. T9 (d)'s compositor rows ignore the compositor's presentation delay.** Plan `:2478-2503`.

- **The delay:** after T7b, a composed MATCH session's page delay is `overlayDelayDefaultMs(court)` = 3 100 ms (F16).
  The rig's override, `overlay-compositor.spec.ts:218-219`, goes with the column. The drain presents only the newest
  matured snapshot every `DRAIN_MS` = 1 000 ms (`use-live-fixture.ts:78,355-388`, moved verbatim by T2).
- **The wicket row is vacuous on the compositor.** An OUT slab holds `OVERLAY_MOMENT_HOLD_MS` = 2 000 ms
  (`moment-timing.ts:13`). The spec undoes after asserting the slab is holding on that page, and the undo reaches the
  compositor's stage at least 3.1 s later. By then the slab has folded on its own, and "OUT goes `out` … within
  `PUSH_STEP_MS` + fold" passes without a pull.
- **The over-end row races.** The card holds `OVER_CARD_HOLD_MS` = 5 000 ms against roughly 3.1–4.1 s plus push
  latency. If it loses, the sponsor enters `hold` and logs `SIGNAL_SPONSOR_START`, and "the sponsor never holds" reds.
- **The "aired, then undone" row asserts the opposite of what its sequence produces.** It POSTs the start line with
  the end line after the undo. But the undo's read, from either open page, runs first and finds no `sponsor_airings`
  row, so it deletes the assignment (`assign.ts:181-187`). The late start then takes rule 3's fallback, `source
  'rotation'` (`airings.ts:124-127`). "The assignment row kept" is false as sequenced: this is T4's void race, not the
  aired path.
- **Fix:**
  - Run the compositor rows on a court session (0 s), or derive every compositor wait from
    `overlayDelayDefaultMs` + `DRAIN_MS`.
  - Prove a pull by its timing: `out` must begin before `hold` start + the hold. Issue the undo from the ledger side
    right after the write, not after observing `hold` on a delayed page.
  - POST the start line while the sponsor holds (and assert the open row) before the undo, then POST the end.
  - Space each undo and its redo by more than `DRAIN_MS`, or one presented frame swallows the undo (`:390`'s carve-out).
  - Add the delay to the budget line (`:2501-2502`, class 20).

### Minor

**m1. The mount baselines swallow a redo below the mount.** Plan `:1338` and T5 `:1600-1602`.

- **Over card:** `closedOverBaseline` is an over number compared strictly (`overlay-end-of-over.ts:40-50`). Mount
  during over n+1, undo over n's closing ball, re-bowl it: over n is never "after" n, so its card never airs. The
  redo's sponsor (seq > `momentBaseline`) airs without it.
- **Batter card:** T5's `maxOrder` baseline does the same.
- **Not covered:** nothing in T3, T5, T6b or T9 tests a remount followed by an undo.
- **Fix:** lower each number baseline when the live position falls below it. Add one row per card.

**m2. The tip storage is under-specified.** Plan `:1336-1341`.

- **No stored tip:** the interface adds only `seenAt`. Stamping in `enqueue`/`discard` "with the tip of the latest
  `sync`" needs a stored tip on the state.
- **Stale-tip trap:** `sync`'s early return (`moment-queue.ts:257`) returns `state` unchanged when nothing else moved.
  A tip stored only on change goes stale-low, so stamps are too low and the redo never re-airs.
- **Undefined start value:** `INITIAL`'s tip is not given.
- **Existing rows will fail:** `moment-queue.test.ts:285-336` enqueue from `INITIAL` before any `sync`. They cannot
  "keep their assertions" (`:1321`) unless they gain a leading `sync` with a tip.
- **Fix:**
  - Add `tip` to `MomentQueueState` and to `INITIAL` (value stated).
  - Make `sync` store it even when nothing else changes.
  - Add the leading `sync` to those rows.
  - Add a mutant: the early return drops the tip update.
  - Consider adding `tip` to the hook's effect deps (`use-moment-queue.ts:89`). Today the hook syncs only on an
    identity change, while the R11 property syncs on every step.

**m3. Step 2's red-first claim cannot be observed as written.** Plan `:1412-1414`.

- **One row passes today.** The "undo and redo in ONE `sync`" row passes on today's reducer: the id is present in
  `live`, so `:254` keeps it. It is a pin, not a red.
- **The files cannot reach the P17 assertions.** They import T3-only exports (`stageTip`, `isRetracted`) and read
  `data-onair`, so they fail to collect, or fail anti-vacuity, before any P17 assertion runs.
- **Fix:** add a pre-Step-3 run on today's surface, record what it shows, then switch to the new surface:
  - reducer: `sync` with an extra `tip` that today ignores, and lists from `momentsFor`/`endOfOverMoment`;
  - stage: the slabs' `data-seq`/`data-kind`/`data-phase` (`overlay-moment.tsx:22-25`), plus the over card's
    `data-phase` and its headline.
- **Contradiction:** P17 (c) "never hand-typed" (`:1385`) conflicts with "fixture moments until T5's producers"
  (`:1376`). Say that (c) uses a fixture moment here and the real producer in T5/T6b.
- **Missing scenarios:** spell out the "finished" scenario for the two-beat over card and for the innings card (undo
  of innings 2's first ball).

**m4. The match tag is claimed for T3 (`:402`), but T3 has no match-tag undo row.** Neither
`match-tag.test.ts` (`:1370-1371`) nor Step 1a has one. Only T6b proves it. Either add a T3 row (`onAir` null after
the pull → `matchTagVisible` false, with its pair) or drop T3 from the row's Proof column.

**m5. T2's mutant claim may be wrong for row 1.** Plan `:1066-1068`. "The reset on leaving `ended` removed → the first
and third rows die". Row 1 (still `"live"` at first decide + 60 000) dies only if `endedForMs` is computed independently
of the slate. If the caller nulls it whenever the slate is not ended, only row 3 dies. Say that row 3 is the killer,
and give row 1 its own mutant (for example, `overlayPhaseFor` ignoring `slate` while `endedForMs` is set).

**m6. The toss changes behaviour unannounced.** `tossMoment` sits at seq 0 (`overlay-openers.ts:32`) and is stamped at
the `cricket.toss` tip. Today a Reconnecting scene or a slate toggling `showMatchCard` makes the toss absent, and
`sync` forgets it, so it re-airs when the card goes. Under the guard it does not. This is probably right, but
unlisted and unpinned. Add one row, or a line in Calls R40.

**m7. The re-derived `:153` expectation must come from the planner.** Plan `:1478`. With gold 2 and silver 1, the
smooth weighted round robin (`sponsor-tiers.ts:12-19`) yields G, S, G, G, not an alternation like T, G, T, G. "The
same way" invites a typed G, S, G, S. State that every re-derived sequence is computed from `SPONSOR_TIER_WEIGHTS`
through the planner, never typed.

**m8. The new spec divergence is not recorded.** Spec `:304` ("`host=phone` … no assignment row … `mint-only`")
contradicts Stage A `567b69b752`. The plan records the tree fact (`:219-221`) but adds no F18 row. Acceptance still
lists "F1–F17" for the PR body (`:2553`). Add F18 and route it to the spec owner, as F15–F17 were.

**m9. Premise wording and the pad leg.**
- `:92` says "Every undo path appends `core.void` through `scoreEvent`". A Reinstate's `voidLineEvents`
  (`void-lines.ts:1-20`) appends `core.void` in one transaction outside it. It voids only `core.*` decisions, so the
  queue is unaffected and the Result re-derives through the read, but the sentence is false. Say "every scorer undo
  path".
- R40 asks for "pad → engine → wire → overlay". Every R40 row here starts at `scoreEvent` or the scoring API.
  Either name one e2e row that drives the cricket pad's Take back, or state why the API stands in for it.

**m10. The R11 property's generator needs a tip model.** Its existing `sync` op draws `live` as `fc.subarray(pool)`
(`moment-queue-sponsor.test.ts:625-643`). That is not a ledger and has no tip model. Say whether this op is replaced
by the ledger-shaped generator `:1391` describes, or what tip it passes. A constant tip silently turns off forgetting
for the property's old coverage.

**m11. The void race is the common case on the compositor, not a rare race.**
- **Why:** the undo's read deletes an unaired assignment at once. The compositor page presents 3.1 s plus up to
  1 s later, and start lines reach the server only on the next heartbeat. So any sponsor that starts in that window
  airs, and is recorded as `rotation` (`airings.ts:124-127`).
- **Where the plan understates it:**
  - Calls `:413-417` frames it as an edge.
  - The R40 table's "on air … assignment kept" (`:400`) holds only when the start line was ingested before the
    undo's read.
- **Fix:** say this in Calls, in the PR body's "Found, not fixed" entry, and in T2 Step 0a's message to the
  seazn-hosted session.

**m12. Nits.**
- "Its five hits are the pad and engine tests" (`:216-217`): it is 7 hits in 5 files, and one,
  `app/q/[token]/__tests__/page.test.tsx`, is neither.
- The head pin `2a82af37e2` (`:44`) is one commit behind `e20916c777`, which is openapi only, so nothing moved.
- Calls says "tsc finds all 18 sites" (`:1337`): the count is 17 dispatch sites plus the type.

## Retract guard: attempted breaks

**Rule under test** (plan `:377-386`, `:1336-1341`): `seen` forgets an absent id only when `tip < seenAt[id]`, where
`tip = maxSeq(recent)` and `recent` is the last 8 void-resolved non-`core.*`, non-lineup events (`recent.ts:176-183`).

**Is "tip" well-defined?** Yes, as defined.
- `core.void` is filtered out (`recent.ts:181`), so the void's own seq never raises the tip.
- Removing the target lowers the tip if and only if the target was the newest surviving module event.
- It is not monotone, though, and it does not fall only on an undo:
  - it falls to 0 on an unfolded read (I2);
  - it falls on a staler read (I2);
  - it does not fall on an out-of-order void (I3).
- The wire already carries a monotone signal, `lastSeq` (`live-score-data.ts:70`). It rises on every void. So "`lastSeq`
  rose and the module tip fell" is the precise signature of an undo, and "`lastSeq` fell" marks a read to discard.

**Holds for seq-keyed ids generally (proof sketch).** If id X is raised by event s and stamped at t ≥ s, then s was in
`recentWindow` at t. X can be absent at a later tip T < t only if s was voided. For s to age out, the window at T must
contain 8 newer surviving module events, and that needs T beyond the 8th surviving event after s, which is past t.
So `tip < seenAt` implies s was voided. The converse fails only for out-of-order voids (I3), which is harmless for
seq-keyed ids because a re-record gets a new seq.

| # | Sequence | Outcome |
|---|---|---|
| 1 | Mount with a full 8-event window (baseline = tip 20), then undo 20, then re-record at seq 22 | **Holds** (guard). Nothing is stamped. Events ≤ 20 re-entering stay below `momentBaseline` (`overlay-moments.ts:461`). The redo's slab (22) airs once. **Breaks R40 through the baselines (m1):** if 20 closed over n, the re-bowled over n's card never airs (`isClosedOverAfter` is strict), while its sponsor airs. |
| 2 | An older event re-entering after an undo (P17 a): FOUR, then 8 module events, then undo the newest | **Holds.** While aged out, tip ≥ stamp keeps it. On re-entry it is present and already seen. It also holds when the re-entry comes from a mid-window activity Void (tip unchanged). Today's `sync` replays it (`moment-queue.ts:254`), so P17 (a) is confirmed by reading. |
| 3 | Undo, then a new event at the same position (P18: no redo, new seq; `scoring.ts:588-594` refuses voiding a void) | **Holds** for slabs (new seq, new id, airs once). For synthetic ids in separate presented frames: retracted, then re-aired once. Undo and redo in ONE presented frame: no re-air (the documented carve-out, `:390`). On the compositor one frame is one `DRAIN_MS` = 1 s drain (`use-live-fixture.ts:355-388`), not one read (I6, m11). |
| 4 | Two undos in a row (separate frames, or coalesced into one) | **Holds.** Each drop forgets the ids stamped above the new tip. A coalesced drop forgets both. |
| 5 | A void of an event that was never seen (pre-mount newest, mid-ledger, or a coalesced write+void the page never received) | **Holds.** Pre-mount newest: the tip falls below the baseline and nothing is stamped above it. Mid-ledger: the tip is unchanged. Never received: nothing changes. |
| 6 | A void of an event that is not the newest: activity Void of over 3's closing ball 40 after a wide at 41, then a legal ball at 43 | **Breaks (I3).** The tip stays 41, so `1003:endOfOver` is kept. The re-closed over 3's card never airs, and its sponsor (new seq) airs alone. Allowed by `scoring.ts:595-607` for every event but a wicket with a later ball. |
| 7 | Sponsor id vs moment id | **Holds.** Sponsor ids are never forgotten (`:254` is kept), and the redo's break is a new seq and a new id. The plan's "redundant" is wrong: row 8 still needs the exemption, and no row kills it (I2). |
| 8 | Fold failure mid-match: `UNFOLDED` gives `recent: []` (`load.ts:169-175`, `project.ts:229`), then recovery | **Breaks (I2).** The tip is 0, every absent non-sponsor id is retracted, and recovery replays up to 8 slabs plus the over card and the batter card. Same today. |
| 9 | Over card (synthetic seq `(inningsIndex+1)*1000+over`, `overlay-end-of-over.ts:53-55`), newest-first undo | **Holds.** The stamp is ≥ the closing ball, and undoing it drops the tip below the stamp. Over n−1 was stamped lower and stays seen (P17 b, confirmed by reading `overlay-cricket.ts:182-190`). A coalesced acceptance at a later tip still holds: the later event must be undone first, while the card is present. |
| 10 | Batter card (synthetic seq `(inningsIndex+1)*1000+m`), newest-first undo of wicket k ≥ 2 | **Holds.** The undone arrival is retracted and the previous arrival's card stays seen (P17 c). Live is null at the innings break, so nothing falls and nothing is forgotten. **Breaks (I3)** when the wicket is voided by the activity Void with only non-ball module events after it (`scoring.ts:598-600`). |
| 11 | A staler read after a fresher one (public door's cached row, `load.ts:280-281`) | **Breaks (I2).** It reads as an undo of everything above the stale tip, and the next fresh read re-airs it. Rare: reads are serialised (`use-overlay-live.ts:82`), so it needs the cache to serve an older entry. |
| 12 | Reconnect mid-match (same tree; the rejoin read coalesces what was missed) | **Holds**, inside the one-frame carve-out. An undo alone retracts. An undo plus later events above the stamp do not retract, which is harmless for seq ids; for a synthetic id the re-closed card is present, so it is the carve-out again. |
| 13 | Re-mount mid-match | `INITIAL` state, so nothing replays. A later undo below the new baseline behaves as row 1, including m1. |
| 14 | Toss (`0:toss`, stamped at the `cricket.toss` tip), a match card toggling it absent | **Changed (m6).** It is no longer re-aired after a Reconnecting scene. Undoing the toss event itself drops the tip to 0 (below the stamp), so it retracts correctly. |
| 15 | Reducer: a stored tip updated only on change (`moment-queue.ts:257`) | **Would break (m2).** The stamp goes stale-low and the redo never re-airs. Step 1a's redo rows should catch it; name it. |

**P17 (a)–(c) by reading at `e20916c777`:**
- (a) is confirmed: `:254` forgets aged-out ids, and `momentsFor` re-derives on re-entry above the baseline.
- (b) is confirmed: `lastClosedOverFromScorecard` falls back to n−1, whose id was forgotten.
- (c) is confirmed by T5's own design.

None of these was run. m3 says how to make Step 2 show them red before Step 3.

## The four questions

1. **Second call.**
   - A repeated read with the same ids and tip changes nothing (`:257`, or its tip-aware replacement, m2).
   - A second undo retracts the next layer (row 4).
   - A re-sent heartbeat pair keeps one row, but the mutant meant to prove it survives (I5).
   - A second phone read keeps the one assignment (`load-sponsor-plan.test.ts:380-381`).
2. **Empty input.**
   - Empty `recent` is ambiguous. A fixture with no events is a correct tip of 0, but a fold that fell back is the
     wrong one (I2).
   - Empty rule sets (`boardgame`, `carrom`, `generic`) are skipped and counted by name.
   - Every R40 file pins its own count, and 0 counts as a failure.
3. **After a withdrawal or a void.**
   - The scorer's void is the subject of this round. Rows 1–15 cover it, with breaks at I2, I3 and m1.
   - A Reinstate's line voids go through `voidLineEvents`, not `scoreEvent` (m9). They touch only `core.*` decisions,
     so the queue is unaffected and T2's Result row covers the phase through the read.
4. **Another sport.**
   - The guard is sport-free. P17 (a) is swept over the 8 non-empty `MOMENT_RULES` entries.
   - Synthetic ids are cricket's here. The groups plan's period cards inherit I2 and I3 "on the same guard".
   - The `derived.*` sports re-derive a re-entered event's `setWon`/`pointState` from a probe that starts one event
     before the window (`recent.ts:451-455`), so their kinds and ids are stable on re-entry. No break found there.

## Gap hunt

Beyond the findings above:
- T4's phone premise is fully re-pinned.
- The `sponsors_changed` R40 row is sound: an undo publishes only `fixtureMessage(event)` (`scoring.ts:527`, fallback
  `:542`), and both go through `broadcast`.
- T5's memoised `unstable_cache` stub for the wire-after-undo rows correctly gives the `last_seq` key mutant a
  witness.
- T6b's 16-row arithmetic checks out: 3 × 4 + 2 + 2.
- No other glued or deleted step header was found in the round-9 inserts.
