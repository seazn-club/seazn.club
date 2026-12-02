# Per-sport overlay plan, round 10 review (review-8)

**Verdict: Needs fixes.** 0 critical, 4 important, 11 minor.

The redesigned retract rule closes all fifteen of review-7's sequences as posed. T4's and T7b's corrections check out by
reading. The rule breaks on three sequences review-7 did not pose, and T9 (d)'s new clock cannot pass:
- **I1.** The loader's other fallbacks still serve `recent: []`. Round 10 now reads that as a KNOWN empty window, and a
  known empty window proves every seen slab undone.
- **I2.** A page that MOUNTS on a fallback read takes its baselines from nothing, so it replays the window on recovery.
- **I3.** Rule 2 keys on the ROW's `lastSeq`. The window and the positions come from a fold of the LIVE ledger, cached
  per (fixture, row `last_seq`) on each machine. So the window can move backwards at an equal `lastSeq`, and
  review-7's stale read survives in that shape. With the exemption gone, a sponsor can re-air.
- **I4.** T9 (d) offsets each undo by `PUSH_STEP_MS`, which the plan defines as `KEEPALIVE_MS` (10 s). Every
  pull-by-timing assertion is therefore unsatisfiable.

**One simplification removes I1, and I3's ledger half, outright.** A ledger id can never legitimately return after its
event is voided, and a redo always carries a new seq. So forgetting a ledger id has no visible effect when the proof is
right, and causes a replay when it is wrong. The fix:
- Keep today's "never forget" for every LEDGER id: slab, sponsor and innings card.
- Prove only POSITION ids: the over card, the batter card and the toss.

Scope: `87fb4ea386..3c972cf1c4` on the plan, checked against review-7. Stage A HEAD is now `ab5f3a9412`, one commit
past the plan's `3edf6254a8`. That commit touches only `stream-composed-inputs.test.ts:1041+`; the plan's `:123-124,237`
did not move. Engine reads are at `seazn.club.engine` tag `v10.0.4`. Docs only: everything below is a READ, nothing
was run. Stage A paths are relative to `apps/web/src` at `ab5f3a9412`.

**Round-10 pins re-read and holding:**
- `load.ts:95,125-148,169-176,195-215,280-281,316-338`
- `project.ts:202-206,227,229`
- `live-score-data.ts:108`
- `overlay-incoming.ts:44-53`
- `overlay-openers.ts:17-39` (`seq: args.seq ?? 0` at `:32`)
- `overlay-moments.ts:433-437`
- `overlay-cricket.ts:154-224`
- `use-overlay-live.ts:42-57,82-125`
- `overlay-health.ts:44-69`
- `sponsor-plan.ts:140,271-371`
- `assign.ts:180-189,262-321`
- `airings.ts:12-13,140,151-189`
- `awarded-state.ts:295`
- `overlay-access.ts:86`
- `load-sponsor-plan.test.ts:320-328`
- `overlay-key.ts:34`
- `phone-overlay-key.ts:29`
- the realtime-token route's GET (`:28`)
- `fake-realtime.ts` (4b)
- `relay/config.ts:285-294`
- `eslint.config.mjs:133-153`
- `use-live-fixture.ts:78`
- `moment-timing.ts:13`
- `scorepad-v3-cricket.spec.ts:520-532`
- `seaznHosted.ts:249-284,500-510` at `3edf6254a8`
- `captureV2.ts:217-230,364`

## Spec compliance

- **Every review-7 item is placed:**
  - r7-I1: T4's migration step is restored (`:1866`). The step-header scan finds no other gap new in round 10; the
    T6a, T6b and T7 inline steps predate it.
  - r7-I2 and r7-I3: rules 1–4 (`:442-474`).
  - r7-I4: the harness seam, the mint and the clock (`:1121-1149`).
  - r7-I5 and P23: T4's mutants (`:1875-1886`).
  - r7-I6: T9 (d)'s clock (`:2829-2880`).
  - r7-m1 to r7-m12: each placed.
- **Two claims are defects:**
  - The Acceptance lines (`:1734-1738`, `:2972-2977`) and Global Constraints (`:97-104`) claim "across a fold that
    fell back and a stale read … retract nothing" unconditionally. This is false on I1's and I3's paths.
  - Row 8's "recovery … replays nothing" (`:493`) is false for a page that mounts on the fallback (I2).
- **F18 has been adopted:** the spec took it in `97a7350dbd`, after this plan's commit. `:303` and `:136-139` can say
  "adopted" rather than "routed".
- **R51 is unplaced:** see the Gap hunt.

## Strengths

- Rule 3 plus omitting `recent` correctly types the UNFOLDED case. Its list really is empty there: no window, no
  closed over, no toss, and the planner gets `breaks: []` (`load.ts:296-298`).
- Review-7 row 6 holds by reading the engine. `cricketBreaksOpened` opens `over_end` at the re-closing delivery
  (engine `cricket.ts:4887-4899`), and `lastClosedOverFromScorecard` reads only the complete-over count
  (`overlay-cricket.ts:182-191`). So the void of 40 drops the position to 1002, and ball 43 restores 1003.
- P23 is right:
  - Inside the transaction the delete receives `r.undone`, bounded only by `foldedThrough` (`assign.ts:318`). So
    `:186`'s `not exists` is the only proof-of-play guard on every read that opens the transaction.
  - `recordAirings` counts `resent` as neither written nor refused (`airings.ts:185-189`), so T4's direct re-send row
    can witness the `on conflict` mutant.
- The premise that `last_seq` is monotone holds:
  - `awarded-state.ts:295` deletes a row only when no event exists.
  - `rebuild.ts:45` and `refreeze.ts:87` re-fold the same ledger.

## Issues

### Important

**I1. "Unknown" covers one of the loader's three window fallbacks; the other two still prove every seen slab undone.**
Plan `:245-255`, `:450-452`, `:1487-1488` (T3 changes only `load.ts:195-201`), `:1713-1716`.

**Evidence.** `recentOrEmpty` (`load.ts:195-215`) answers `[]` on three paths:
- `!folded` (`:201`): the one round 10 changes.
- `!home || !away` (`:207`): unreachable today, by its own comment.
- the catch around `buildOverlayRecent` (`:208-214`, "recent window failed, serving without it").

The catch fires after a SUCCESSFUL fold. Round 10 leaves it `[]`, which `stageRead` types as
`{ known: true, seqs: [], full: false }`. `isProvenUndone`'s `!full` then answers true for every seen ledger id, so
every slab that aired is forgotten. Sponsor airings stay in the list, because the planner takes its own window from
`recentWindow` (`load.ts:296`). On the next good read, up to 8 slabs that aired before the failure re-enter above
`momentBaseline` unseen, and they air again. This is r7-I2's break by the sibling path.

**The plan's "Not mutated" reason (`:1713-1716`) is also wrong in two places:**
- "the list is empty on an unknown read by construction" is true for UNFOLDED only. Type the catch path unknown, and
  its list still carries the over card, the toss and the sponsor airings.
- "no reachable sequence can tell the exemption apart" is false: I3's flip forgets a sponsor id that then returns.

**Fix (preferred): never forget a LEDGER id; prove only position ids.**
- **Why it is safe:** a voided event never returns (`scoring.ts:588-594`; the plan's own reason for dropping the
  exemption, `:483-486`), and a redo always has a new seq. So the ledger branch of `isProvenUndone` is unobservable
  when right and a replay when wrong.
- **What it deletes:** the span test, `full`, the table's six ledger rows, and two mutants (span, `retractBy` ignored).
- **What it fixes:** I1 outright, and I3's ledger half.
- **One more risk it removes, not verified:** `cricketBreaksOpened` opens `innings_break` on ANY event that closes an
  innings. If a `core.lineup.*` event can close one, which is excluded from `recent`, the innings card's seq would
  never sit in `seqs`.

**Alternative fix:** `recentOrEmpty` answers `undefined` from all three paths, and the `:1713` reason is corrected.

**Either way, add a real-path row:** an OUT has aired; one projector throws on the next read (stub it once); then the
read recovers. The OUT never holds again. Its pair: an undo of the OUT on a known read retracts it.

**I2. A page that mounts on a fallback read takes its baselines from nothing and replays the window on recovery.**
Plan `:450-452`, `:475-478`, `:493`, `:1687-1688`.

**Evidence.**
- **How the baselines are taken:** `overlay-stage.tsx:271-272` takes `momentBaseline = maxSeq(props.initial.recent)`
  and `closedOverBaseline = closedOverBaselineOf(props.initial.lastClosedOver)`. `maxSeq` answers 0 for an absent
  window (`overlay-moments.ts:433-437`). An UNFOLDED read carries no `lastClosedOver`, which gives
  `CLOSED_OVER_BASELINE_NONE` (`overlay-end-of-over.ts:25`).
- **Every door is affected:** every door, the phone's included, server-renders `initial` through
  `loadOverlayLiveData` (`app/overlay/fixtures/[fixtureId]/page.tsx:140-141`).
- **The consequence:** a transient error inside `cachedFold`'s `sql.begin` (`load.ts:126-145`) at mount gives a page
  that has "seen nothing". Its first known read then airs the whole window: up to 8 slabs, the last over card, and
  every window sponsor (`overlay-incoming.ts:51` filters only `seq > momentBaseline`). On the compositor that is on
  air. T5's batter baseline takes the same path.

**Why the plan misses it:**
- Rule 3 and row 8 treat a fallback mid-match only.
- Rule 5 lowers a baseline, but nothing RAISES one that was taken from an unknown read.
- Step 3's reader sweep invites "treat absent … as no window" (`:1687-1688`), which is exactly this defect.

Today does the same (`[]` gives 0), so this is pre-existing, but round 10 claims the fallback is handled.

**Fix.**
- **Where the baselines come from:** the first KNOWN read. Use `initial` if it is known, else the first applied known
  read.
- **Until then:** `stageIncoming` returns empty, on the `awaitingDelay` precedent (`overlay-incoming.ts:45`).
- **Row, on both page paths:** the server-render fold throws once and the first client read recovers. Nothing at or
  below that read's tip holds. Its pair: a known server render gives the same result.
- **Mutant:** the baseline taken from the unknown `initial`.

**I3. Rule 2 is monotone in the ROW, not in the window, so a window can go backwards at an equal `lastSeq`.** Plan
`:447-449`, `:457-459`, `:1200-1204`, `:1490-1491`.

**Evidence.**
- **The two sources:** the wire's `lastSeq` is the row's (`project.ts:227`). On the public door the row is the Redis
  doc, "up to 30 s behind" (`load.ts:280-281`).
- **What the fold reads:** the fold is cached under `["overlay-fold-v5", fixtureId, String(row.last_seq)]`
  (`load.ts:146-148`, revalidate 300), but it folds the LIVE ledger: every `score_events` row, with no seq bound
  (`engine-db/fold.ts:113-114`). So an entry computed while the doc lags holds events past `lastSeq`.
- **The cache is per machine:** it is `unstable_cache` with no shared handler in `next.config.js`, on up to 3 machines
  (`fly.toml:32-36`).
- **The result:** two reads at an EQUAL `lastSeq` can carry different windows and different positions.

**Sequence:**
1. The doc lags at row N.
2. Read 1 lands on machine A, whose key-N entry was folded at ledger N+1. The OUT at N+1 airs and finishes.
3. Read 2 lands on machine B, whose key-N entry was folded at ledger N. Its `lastSeq` is equal, so rule 2 applies it.
   N+1 ∉ seqs and N+1 ≥ min, so the OUT is "proven undone": forgotten, and pulled if still on air.
4. The doc refreshes. Read 3 (row N+1) has the OUT, now unseen, and it airs twice.

Positions flip the same way, so the over card can replay too. With the exemption gone, a sponsor at N+1 re-airs. That
re-airing writes no billing row on OBS, which records no airings; on the relay door the lag is only a millisecond race
between the row read and the fold.

**The plan's false step:** "it needs no `lastSeq` comparison because rule 2 already keeps `lastSeq` monotone"
(`:457-459`). The codebase already knows the fold and the row disagree: `assign.ts:269-273,318` bound undone deletions
by `foldedThrough` for exactly this drift.

**Scope:** pre-existing (today forgets any absent id) and rare (several machines plus a lagging doc), but it is the
stale read r7-I2 named.

**Fix.**
- **Key on the fold's own tip.** Put it on the wire (`FoldedFixture.lastSeq`, `fold.ts:56`, voids included) and key
  rule 2 and `readKey` on it; an unknown read keeps the row's. Or bound the fold at the row's `last_seq`, so the cached
  value is a function of its key.
- **Under I1's preferred fix,** only positions still need this.
- **Row:** the stub serves two route answers recorded at the same `lastSeq` from two ledger times. Nothing is
  forgotten and nothing is pulled.
- **Or, if the owner rules it rare:** list it under "Found, not fixed" and narrow the claims at `:102-104` and
  `:1736`.

**I4. T9 (d)'s clock offsets undos by a 10 s ceiling, so its pull-by-timing assertions cannot pass.** Plan
`:2840-2867`, against `:962`.

**Evidence.** The plan defines `PUSH_STEP_MS = KEEPALIVE_MS` (`:962`), and `KEEPALIVE_MS` is 10 000
(`overlay-live-transport.ts:52`). That is a ceiling on paint latency, not a latency. T9 (d) uses it as an undo offset:
- **The wicket.** The undo is issued `PUSH_STEP_MS` after the write (`:2849-2850`) and must pull the OUT "before its
  `hold` start + `OVERLAY_MOMENT_HOLD_MS`" (2 000 ms, `moment-timing.ts:13`) on the browser host. The slab folds 8 s
  before the undo is even issued: `out` lands exactly at hold start + hold, so the strict "before" never passes.
- **The over end.** The undo comes `DRAIN_MS + PUSH_STEP_MS` = 11 s after the write (`:2858`), against
  `OVER_CARD_HOLD_MS` = 5 000. On both pages the card has folded and the sponsor is in `hold`, so "the sponsor never
  holds" reds.
- **The plan's own bound** "5 000 ms against at most `DRAIN_MS + 2 × PUSH_STEP_MS`" (`:2860`) works out to 21 000 ms.

**Fix.**
- **Time from the zero-delay page.** Issue each undo when the browser host's recorder logs the item's `hold`, plus a
  margin `M`. Two bounds:
  - `M > DRAIN_MS`, so the compositor presents the write and the undo in separate drains.
  - `M + DRAIN_MS + measured push lag < hold`, so the compositor still pulls.
- **Per item:** for the 5 s over card, `M ≈ DRAIN_MS + 300 ms` fits. For the 2 s OUT, assert only the browser-host
  pull, which the plan already does on the compositor side.
- **Measure the push lag** in each run (from the write to the browser host's `hold`), and fail by name when it
  exceeds the margin. `PUSH_STEP_MS` stays only as the ceiling in waits and in the budget.
- **The pad leg:** the pad must show the closing ball before Take back. Otherwise `decideUndo` voids the previous
  event. Wait on the pad's own receipt, inside the same window.
- **The aired-then-undone row:** state the same inequality for the sponsor's hold against capture + POST + `D` +
  `DRAIN_MS` + lag.

### Minor

**m1. T2's stale drop is underspecified against the health protocol.** Plan `:1162-1164`, `:1200-1204`, `:1237-1241`.
- **No seed parameter:** the drop is "seeded from the page's SSR data", and a row tests a seed at 7. But
  `useOverlayLive(opts, overrides?)` and `OverlayLiveTarget` carry no seed.
- **`hasData` and `retried` are unstated** for a dropped read. Today both are set beside `setSnap`
  (`use-overlay-live.ts:96-101`), and either choice has a cost:
  - If a dropped read sets `hasData`, a LOADING page whose first read is dropped never reads again on a heartbeat
    (`:121`), and `ready` waits for the next `changed`.
  - If it does not, a STALE page re-reads on every keepalive until the doc catches up: the loop `:115-117` forbids.
- **It is compatible with `nextHealth` otherwise:**
  - A dropped read feeds no `drawn`.
  - `message` still arrives through `changed` and `heard` (`:143-153`).
  - So a drop can cause neither `stale` nor `fresh`. It can DELAY `fresh`, and with it the browser host's Reconnecting
    scene (`:1189-1190`), by the doc lag.
- **The row cannot witness the drop as written:** "no `drawn` follows the second read" is unobservable in phase
  `ready`, where a `drawn` emits no title (`overlay-health.ts:49-52`).
- **Production exposure:** only the public door can drop, since the phone and the relay read base tables
  (`overlay-access.ts:86`). No title consumer reads the public door.
- **Fix:**
  - Add `seedLastSeq` to the hook's options.
  - State what a dropped read sets.
  - Add one pair in `loading` (no `ready`) and one in `stale` (no `fresh`; its pair: an equal `lastSeq` gives
    `fresh`).

**m2. T3's fallback row cannot fall back on the phone path.** Plan `:1655-1656`.
- **The mismatch:** the stub throws for `overlay-fold-v5`. The phone door folds under `overlay-fold-relay-v5`:
  `readsBaseTables` is true for every door but public (`overlay-access.ts:86`; `load.ts:146-148`).
- **The effect:** on `host=phone` the row's premise ("no `recent`", asserted) fails.
- **Fix:** key the throw on the door's namespace.

**m3. `_live-harness.ts`'s `settle()` will not drive 4b's fake socket.** Plan `:1142-1149`.
- **Why:** the fake reports joins and delivers broadcasts through `setTimeout(…, 0)` (`fake-realtime.ts:66,161-166`).
  This config fakes `setTimeout`, so `setImmediate` turns alone never join the channel or deliver `changed`. The rows
  go vacuous or time out.
- **Fix:** `settle()` also advances the fake clock by 0 (`vi.advanceTimersByTimeAsync(0)`) until no request is in
  flight.

**m4. Counts.**
- **`isProvenUndone` (`:1621-1624`)** describes 10 rows against "counted 9": 4 ledger, 2 for the synthetic-seq case
  ("true and false both shown"), and 4 position. It also lacks the commonest undo: an absent seq ABOVE `max(seqs)`. A
  builder reading "inside the span" as `[min, max]` would bound it, and no row would catch it.
- **T5 (`:2014-2023`)** describes 5 rows, 6 with the retired return, against "6, or 7". The count is not conditional:
  the engine at `v10.0.4` folds a resume. `cricket.retire` takes the reasons hurt and other; a retired-not-out batter
  named `incoming` resumes; and a retiree resumes automatically when no one else is left (engine
  `src/sports/cricket/DOMAIN.md:114-116`).
- **Fix:** name every row, so the pinned count can be checked.

**m5. `readKey` has no mutant.** Plan `:1490-1491`.
- **When it matters:** only when an id left the list for a not-proven reason and is proven later by a read that leaves
  the list unchanged. Example: the toss hidden by a match card, then undone, then re-recorded after the card goes
  (rule 6).
- **Fix:** only a hook-level row can kill `readKey → constant`. Add that row and the mutant.

**m6. Expected outcomes and named killers.**
- **Step 2 (`:1675-1681`)** expects the real-path stale row to be RED on today's surface. T2's drop has already
  landed, so the hook drops that read and the row is GREEN.
- **Step 5 (`:1705`)** names the over card's out-of-order row as a killer of "`retractBy` ignored". That row survives
  the mutant: 1003 ∉ seqs and 1003 ≥ min, so the ledger test proves it undone too. The real killers are the table's
  synthetic-seq row and the innings-break row.

**m7. `TOSS_ABSENT` conflates an undone toss with the cricket bundle's own fallbacks.** Plan `:464-466`, `:479-481`.
- **The fallbacks:** both run inside a successful fold and answer `toss: null` and `scoringStarted: false`
  (`server/overlay/recent.ts:635-639` cfg not parsed, `:657-660` scorecard threw).
- **The effect:** before the first ball, such a failure proves `0:toss` undone, and the toss re-airs when the bundle
  recovers.
- **Fix:** it is rare. Give the toss position `null` when the bundle fell back (one bit on the wire), or pin today's
  outcome.

**m8. Retired batter: the justification fails in one corner.** Plan `:466-469`.
- **The claim:** "the card it forgets belongs to a batter who is out".
- **The corner:**
  1. A retired-not-out batter m holds the pair's highest order.
  2. He is replaced by a LOWER-order retiree named `incoming`. The engine allows this: `resolveIncoming` takes a
     retired-not-out batter (engine `cricket.ts:1395-1422`).
  3. The position falls below m, so card m is forgotten while m can still resume.
  4. When m resumes as the highest, card m re-airs.
- **Fix:** it needs two retirements, so the owner's skip-rare rule applies. Soften the sentence and let T5's row pin
  the outcome.

**m9. The one-frame carve-out's sponsor half is unstated.** Plan `:507-509`; rows 3 and 12 (`:484-497`).
- **The case:** an undo and its redo land in one presented frame: one `DRAIN_MS` on the compositor, or a whole rejoin
  read.
- **What happens:** the over card is not re-aired, but the redo's break sponsor (a new seq) does air, so the sponsor
  shows with no over card in front.
- **Fix:** say so in Calls, and pin it in row 12's real-path form.

**m10. T7b re-pin nits.** Plan `:2711-2715`, `:2739`.
- **The header range:** the 3c header paragraph is `:26-28`, not `:26-27`. Line `:28` ("Left at { bar, 4500 }: step
  10's Seazn session copies exactly that") was already false at `3edf6254a8`, and it goes with the block.
- **A missed re-pin:** Step 1's "where its CLUB DEFAULTS block was (`:247-282`)" is now `:249-284`.
- **Wrong owner named:** "only the step-3c `theme_id` half goes" names T7's half. `:2524-2525` gives `:500-510`'s
  `theme_id` to T7, so T7b leaves `:500-510` as T7 left it, allow-listed (`:2753`).
- **The substance is right:**
  - `:500-510` pins passthrough and `overlay_delay_ms === 0` (`:509-510`).
  - `captureV2.ts:217-230` still asserts the composed `RELAY_OVERLAY_DELAY_DEFAULT_MS`.
- **Stage A HEAD:** now `ab5f3a9412`. See Scope; nothing cited moved.

**m11. Small.**
- **The `liveDeps` grep (`:1126`)** covers `apps/web/src/app` only. The core is also rendered from `components/**`
  (the console preview, the gallery). Grep all of `apps/web/src` except `__tests__`.
- **The OpenAPI summary** (`server/api-v1/openapi.ts:372`) still says the payload carries "the last eight surviving
  ledger events".
  - The drift check cannot see the change, because the response schema is `data: {}`. No other reader of the field
    exists: the match centre, the relay and the compositor load the page, not the route. So the update is optional.
  - If the summary is edited, `openapi:gen` ships with T3.

## Retract rule: attempted breaks

**The rule under test** (`:442-481`):
1. Each read is typed.
2. A read whose row `lastSeq` is below the highest applied is dropped.
3. An unknown read is a no-op.
4. On a known read, an absent id is forgotten iff it is proven undone:
   - a ledger id when `seq ∉ seqs && (!full || seq ≥ min(seqs))`;
   - a position id when the producer's position is non-null and below its seq.

Sponsors have no exemption.

**Review-7's fifteen sequences, and the plan's sixteenth:**

| # | Sequence | Round 10 | Evidence |
|---|---|---|---|
| 1 | Mount on a full window (baseline 20), undo 20, re-record at 22 | **Holds** (rule 5 lowers the over baseline) | `overlay-end-of-over.ts:25-50` |
| 2 | P17 (a): a FOUR ages out, then the newest is undone; or a mid-window activity Void | **Holds**: the FOUR's seq is below `min(seqs)` of a full window, so it is kept | `recent.ts:176-183`; `buildOverlayRecent` maps the window 1:1 (`:226-241`), so `full ⇔` 8 survivors |
| 3 | Undo, then a new event at the same position | **Holds**; the carve-out applies to one presented frame (m9) | — |
| 4 | Two undos, separate or coalesced | **Holds** | — |
| 5 | A void of an event never seen | **Holds** | — |
| 6 | Activity Void of 40 after a wide at 41, then a legal ball at 43 | **Holds**: the position goes 1003 → 1002 → 1003; `43:sponsor.over_end` is a new break | engine `cricket.ts:4887-4899`; `overlay-cricket.ts:182-191` |
| 7 | A sponsor id against a moment id | **Holds** for a true void; **breaks** under I3's false proof (the sponsor re-airs) | — |
| 8 | Fold failure mid-match, then recovery (UNFOLDED) | **Holds** | `load.ts:95,169-176` |
| 9 | Over card, newest-first undo | **Holds** | — |
| 10 | Batter card, in order or by the activity Void | **Holds** (T5's position) | engine `scoring.ts:598-600` via the plan |
| 11 | A staler read after a fresher one (the row behind) | **Holds** (rule 2) | — |
| 12 | Reconnect, with the rejoin read coalescing | **Holds**; the carve-out shows the sponsor alone (m9) | — |
| 13 | Re-mount mid-match | **Holds** when the mount read is known; **breaks** on an unknown one (row 18) | `overlay-stage.tsx:271-272` |
| 14 | Toss under a match card; the toss undone | **Changed** as documented; for a bundle fallback, see row 26 | — |
| 15 | A stored tip updated only on change | **Moot** | — |
| 16 | Null sponsor plan, then the plan back | **Holds**: the break's seq is still in `seqs` | `sponsor-plan.ts:273-275,354-358` |

**The sequences the brief asked for, plus the ones this review found:**

| # | Sequence | Round 10 | Evidence |
|---|---|---|---|
| 17 | An undo whose raising event is OUTSIDE the proven span | **Holds.** A ledger id is kept, which is harmless since a voided event never returns. A position id follows its fall; if re-bucketing leaves the position unchanged, the card is "finished, not replayed", which R40 accepts | engine `cricket.ts:4896` |
| 18 | A window that cannot prove completeness at mount: the server render's fold fails, the first client read recovers | **Breaks (I2).** The baselines are 0 and none, so the whole window, the over card and the sponsors air | `overlay-stage.tsx:271-272`; `overlay-moments.ts:433-437` |
| 19 | Reconnect after an out-of-order void and a redo, both while away | **Holds:** card 1003 is present and seen, `40:` is proven undone, and the redo's `43:` sponsor airs, with no card in front (m9) | — |
| 20 | A retired batter returns | **Holds** in the common shapes (a resumer below the pair's highest forgets only cards of batters who are out). **Breaks** in m8's two-retirement corner | engine `DOMAIN.md:114-116`; `cricket.ts:1395-1422` |
| 21 | A sponsor aired and then undone, with no exemption | **Holds:** forgotten after a true void, never re-listed. One `sponsor_airings` row: `recordStart`'s `on conflict` keeps the first row and `recordEnd` closes only an open one, so `cut_short` stays honest | `airings.ts:136-175` |
| 22 | A stale read arriving AFTER an unknown read | **Holds:** the unknown read is applied and raises the watermark, then the stale one is dropped | — |
| 23 | The phone path (`host=phone`, realtime-only) | **Holds** in production: base-table reads, no stale row, the same core. T3's fallback row cannot fall back on it as written (m2) | `overlay-access.ts:86`; `load.ts:262-268` |
| 24 | `buildOverlayRecent` throws after a successful fold (`recent: []`) | **Breaks (I1).** The known empty window proves every seen slab undone, and recovery replays them | `load.ts:208-214` |
| 25 | Two reads at an EQUAL `lastSeq` whose cached folds were taken at different ledger times (public door, several machines) | **Breaks (I3).** A false proof, then the slab, card or sponsor re-airs | `load.ts:146-148`; `fold.ts:113-114`; `fly.toml:32-36` |
| 26 | The cricket bundle falls back inside a known read before the first ball | **Breaks (m7).** The toss re-airs | `recent.ts:635-660` |
| 27 | The toss hidden by a match card, then undone, with the list unchanged | **Holds** only through `readKey`, which has no mutant (m5) | — |

**Verdict on the rule:**
- **It holds** for every sequence review-7 posed.
- **It breaks** on rows 18, 24 and 25, and on the corners in rows 20 and 26.

## Gap hunt

- **R51 is unplaced for cricket's box.**
  - R51 (spec `:76`; its threshold X = 8 came in `e131393c91`, after this plan's commit) changes what every overlay
    box shows, cricket's included.
  - Neither this plan nor the groups 1-2 plan names R51 (0 hits in each). Only the group 3 plan places it, and it
    places it in the groups plan's G5a.
  - **Fix:** T6a/T6b need one line saying the cricket box consumes that function, or route R51 to G5a by name.
- **The fallback family is wider than the round's rule.** On the overlay path, every best-effort catch that answers
  SHORTER instead of ABSENT becomes a false proof under a "known" read:
  - `load.ts:207,208-214`;
  - `recent.ts:635-660`;
  - `sponsorPlanOrNull` → `null` (`load.ts:302-305`): safe, because a null plan is a not-proven absence.
  - **Fix:** T3 Step 3's reader sweep should also sweep the `log.(warn|error)` + `return` sites on the overlay path,
    each classified as unknown, shorter-but-safe, or fixed.
- **The phone path's stale row proves the hook only.** It cannot fire in production (base-table reads), so say so
  rather than count it as path coverage.
- **Checked and sound:**
  - T4's direct `recordAirings` row and its `:186` mutant;
  - T6b's 18 rows per path (3 × 4 + 2 + 2 + 2);
  - T9 (d)'s clock imports: `overlayDelayDefaultMs` from the import-free `config.ts`, and `DRAIN_MS` from
    `use-live-fixture.ts:78`;
  - the harness's real token route, which needs a pro org: the `?purpose=overlay&key=` branch of the token route.

## The four questions

1. **Second call.**
   - A read at an equal `lastSeq` is applied, and its `readKey` is unchanged. So `sync` runs only if the list moved,
     which is idempotent, except that the window itself can differ at that `lastSeq` (I3).
   - A second undo retracts the next layer.
   - A second dropped read changes nothing, but its retry rule is unstated (m1).
   - A re-sent airing is `resent` (`airings.ts:185-189`), asserted directly in T4.
2. **Empty input.**
   - Round 10's core distinction is `[]` (known empty) against absent (unknown). `Math.min(...[])` is never reached,
     because `!full` short-circuits it.
   - But `[]` still comes from two fallbacks over a non-empty ledger (I1), and an absent `recent` at mount reads as an
     empty history (I2).
   - Empty rule sets are skipped and counted by name.
3. **After a withdrawal or a void.**
   - Rows 1–27 above, with breaks at I1, I2 and I3, and at the m7 and m8 corners.
   - A Reinstate's line voids touch only `core.*` decisions, so they are unchanged.
   - The proof-of-play rows hold, `:186` included.
4. **Another sport.**
   - The guard is sport-free, and I1, I2 and I3 reach every sport's slabs. The P17 sweep over 8 sports has no row for
     a fallback or for a mount on an unknown read. Add both to the sweep, or give the one-line reason.
   - Positions are cricket's here. The groups plan's period cards inherit I2 (baselines taken from an unknown mount)
     and I3 (positions flipping at an equal `lastSeq`).

## Verdict

**Needs fixes.** The rule holds for every sequence review-7 posed, but:
- three new sequences still replay finished moments (I1, I2 and I3);
- T9 (d) cannot pass as timed (I4).
