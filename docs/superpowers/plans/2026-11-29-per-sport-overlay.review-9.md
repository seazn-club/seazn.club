# Per-sport overlay plan, round 11 review (review-9)

**Verdict: Needs fixes.** 0 critical, 2 important, 8 minor.

**The rule held on replay.** I attempted 38 sequences: review-8's 30 and 8 new ones. None of them replays a finished
moment. Rule 1 (a ledger id is never forgotten) is sound: a voided event never returns (`scoring.ts:588-594`), and a
redo is a new seq. The only way a ledger id comes back at the same seq is review-8's row 30, which needs two
out-of-order voids before that seq in one set. The bounded fold is safe for every reader of the fold. The cache keys
are in order, and V565–V567 are free.

**The rule breaks on a different axis.** The new per-source pull gate keeps an item on air while the source it is drawn
from has fallen back:
- **The sponsor case is money.** The stage draws a sponsor only from the CURRENT plan. So on a read whose plan fell
  back, the card is invisible while the queue holds it. Meanwhile the compositor logs a full, uncut showing (I1).
- **Most of the gate is unproven.** The loader marks that drive the gate are reached by a test at 3 of their 8 live
  sites, and no mark has a mutant (I2).

**Scope.**
- **The diff:** `a5d9d19a70..40856f9e2b` on the plan, checked against review-8.
- **The tree:** pinned at `origin/main` = `cb03490fcc`, fetched 2026-11-30, with no commit past it. Stage A paths are
  relative to `apps/web/src`.
- **Docs only:** everything below is a READ, and nothing was run.

**Round-11 pins re-read at `cb03490fcc` and holding:**
- `load.ts:95,116-122,125-148,169-175,201,207,208-214,252-255,280-281,291,302-305,316`
- `recent.ts:172-183,507-513,538-545,624,635,636-640,658-661`
- `assign.ts:268,322-327`
- `fold.ts:101-115,188,196`
- `moment-queue.ts:59,97,114,236-281,318-361`
- `use-moment-queue.ts:51-52,77`
- `overlay-moments.ts:58-59,83,433-437,460-466`
- `overlay-incoming.ts:22,44-45`
- `overlay-stage.tsx:271-272`
- `project.ts:203-206,227`
- `live-score-data.ts:100-108`
- `scoring.ts:588-607`
- `pad-host.tsx:731-740`
- `overlay-live-transport.ts:52`
- `overlay-access.ts:86`
- `public-not-found-uncached.test.ts:503,508`

## Spec compliance

- **Every review-8 item is placed, as checked by reading:**
  - r8-I1: rule 1, plan `:504-510`.
  - r8-I2: rule 7, `:593-608`.
  - r8-I3: rules 1 and 6, `:590-592`.
  - r8-I4: T9 (d)'s clock, `:3278-3321`.
  - r8-m1: `seedLastSeq` and S1–S6.
  - r8-m2: RP6's per-door key.
  - r8-m3: the zero advance in `settle()`.
  - r8-m4: the named rows, P1–P4 and BP1–BP7.
  - r8-m5: the hook row.
  - r8-m6: RP9 is green, and the killers are re-listed.
  - r8-m7: the toss position is null on a cricket fallback.
  - r8-m8: BP5.
  - r8-m9: A4's pair and RP10.
  - r8-m10: T7b's re-pins.
  - r8-m11: the `liveDeps` grep, and the OpenAPI summary left alone.
  - The R51 routing: to G2b, through T6a's verbatim-label row.
- **Two claims are defects:**
  - **Proof of play.** The Global Constraint "an aired sponsor is recorded once, cut short" (`:109`) and the R40 table's
    sponsor row "on air → pulled, `cutShort`" (`:691`) are false on a read whose plan fell back: one row,
    `cut_short = false`, for a card that was not drawn (I1).
  - **The fallback claims.** "A read whose source fell back pulls and forgets nothing" (`:108-109`, `:2119`) is a claim
    that 5 of the 8 loader sites never test (I2).
- **One deviation is harmless:** T3 does not edit the OpenAPI summary (`:1709-1711`). T5 still edits it and runs
  `openapi:gen` (`:2308`, `:2459`), so the drift check is covered.

## Strengths

- **Rule 1 is right by construction, and it deletes the whole class review-7 and review-8 kept finding.** It needs
  nothing from the read, and today's sponsor rule (`moment-queue.ts:254`) already proved its shape in production.
- **The bound (rule 6) loses nothing.** `match_states.last_seq` is written in the same transaction as every event
  (`server/engine-db/append-event.ts:691-704`). Line voids take the same path (`appendEventInTx`,
  `server/usecases/void-lines.ts:105`). So `seq ≤ last_seq` equals the row's ledger on both doors, and `foldedThrough`
  becomes exact.
- **Position ids are consistent.** A position id present in the list always equals its producer's position (the over
  card at `endOfOverSeq`, the batter card at `(i+1)·1000+m`, the toss at 0). So "position below seq" can only fire on
  an absent id, which makes the rule-2 test tight.
- **T9 (d)'s clock now composes.** The over-card bound (2 750 ms of lag) and the sponsor bound (3 900 ms for
  `c + ℓ`) follow from the imported constants. The OUT row correctly drops the compositor's pull.

## Issues

### Important

**I1. Rule 3 keeps an item on air whose face is drawn from the source that fell back. A sponsor held across a plan
fallback is invisible, and the compositor records it as a full showing.** Plan `:544-548` (rule 3), `:578-579`,
`:659` (row 16), `:1866-1867` (C4), `:1745` (`onAirOf(current, plan)`), `:2677` (T6b: "nothing for a card missing from
the plan").

**Evidence.**
- **How a plan fallback reaches the page.** When the plan threw (`load.ts:302-305`) or the planner refused
  (`assign.ts:322-326`), the wire carries `sponsorPlan: null`. C4 builds exactly that snapshot.
- **What rule 3 keeps:** the on-air sponsor in `hold`, and a queued sponsor in the queue. The queued one is promoted
  when its turn comes.
- **How the stage draws a sponsor.** It looks the card up in the CURRENT plan: `sponsorPlan?.cards.find(...)`, and a
  missing card "draws nothing rather than a blank box" (`overlay-stage.tsx:302,351-357`). T3's `onAirOf(current, plan)`
  and T6b keep that shape.
- **What the compositor logs.** Proof-of-play lines come from the QUEUE alone: `sponsorQueueLines` takes `cardId`,
  `style` and `breakKind` off the moment, and `cutShort` from the queue (`lib/overlay-compositor.ts:250-285`). So a
  promoted card logs a START, and both cases end with `cutShort: false`. The heartbeat then writes one
  `sponsor_airings` row for a full showing that nobody saw. With no assignment, the rule-3 fallback records it anyway
  (`airings.ts:19-26`).
- **Today's behaviour is honest:** a null plan pulls the card, with `cutShort: true`. So round 11 turns an error-path
  short showing into a phantom full one.

**The same shape, cosmetic:**
- **The batter card** draws its batter's live line from `cricketLive` by `batterOrder` (T6b `:2675-2676`). If the
  cricket source falls back while it holds, the card goes blank for the rest of its 6 s.
- **The innings card** loses its TARGET the same way.
- **The title lockup** (`titleSponsorOf(plan)`) blinks off for that read.
- The over card, slabs and the toss carry their own payload, so they are unaffected.

**Fix (pick one):**
1. **(Preferred)** The core keeps, per source, the last snapshot whose source was known. It draws a KEPT item from
   that snapshot: `onAirOf(current, lastKnownPlan)`, and the batter and innings cards from the last known
   `cricketLive`. This keeps the "pulls nothing" promise honest.
2. Stamp the face onto the moment at enqueue (`sponsor.card`, the batter line). This is simple, but the moment then
   carries copied data.
3. For the sponsor only, drop `plan` from the gate. Pulling is replay-safe under rule 1 and writes an honest
   `cutShort`, but a queued card is lost.

**Rows:**
- C4 asserts that the FRAME's `onAir` still carries the card, not only the reducer's `hold`.
- **A real-path compositor row:** the plan is stubbed to throw for one read while the card holds. `ovl-sponsor-slot`
  stays drawn until `out`, and the end line's `cutShort` matches what was drawn. Pair: rotation off (a known null) →
  pulled, `cutShort: true`.
- **Mutant:** the draw takes the current plan → the row dies.

**I2. The per-source marks are the mechanism r8-I1's fix rests on, and they are mostly untested at the loader. None
has a mutant.** Plan `:569-580` (the table), `:1690-1706` (the loader files), `:2075-2106` (Step 5), `:672` (row 29).

**Evidence.** Of the eight live catch sites the table classifies, a row reaches the loader's mark at three:
- the fold (RP6);
- the window throw (RP7);
- the scorecard throw (T5 BP7).

**No row reaches the other five:**
- `complete: false` → `window` and `plan` (`recent.ts:538-545`);
- `breaksComplete: false` → `plan` (`:507-513`);
- an unparsed cfg → `cricket` (`:636-640`), which is the whole of row 29's claim;
- the plan threw → `plan` (`load.ts:302-305`);
- the planner refused → `undefined` → `plan` (`assign.ts:322-326` through the loader). This is row 16's claim. Only the
  planner-level `undefined` is re-pinned (`:1706`), not the loader's mapping of it.

**Why the C rows do not cover them:** they build fallback snapshots by hand, "the way the loader builds one" (`:1829`).
That proves the reducer, not the loader.

**What Step 5 is missing:**
- No mutant for any mark. Deleting the `plan` push on the refusal kills nothing.
- No mutant for `stageRead`'s "`fold` ⇒ all four unknown" (rule 4, `:557-559`). Existing rows would kill it (C1, RP6,
  B2), but it is neither listed nor claimed.

**Why it matters:** a missing mark degrades to a pull on an error path. Rule 1 means that never replays, but it loses
the item. The Acceptance (`:2118-2120`: "a read whose source fell back pulls and forgets nothing … every guard surface
is killed by its mutant") is not met.

**Fix.**
- **A loader table test**, `server/overlay/__tests__/load-fell-back.test.ts` (DB-gated, with a one-shot stub per
  site), one named row per classified site, counted 8:
  - Each row asserts the route answer's exact `fellBack` set, and for the cricket and plan sites the emptied fields.
  - Pair: the same fixture with no fault, whose answer has NO `fellBack` key (anchored on the key, not a value).
  - The `complete: false` and `breaksComplete: false` rows need a module whose `apply`/`opensAt` throws at seq k: a
    `vi.mock` of the registry with `importOriginal`.
  - The cfg row seeds a `config_snapshot` the schema rejects.
- **Mutants:** one per mark (the push removed), plus "`fold` ⇒ only `fold`".
- **Row 29 as a real-path row:** a cricket fixture whose cfg never parses, an OUT undone → pulled, and
  `fellBack: ["cricket"]` on every read.

### Minor

**m1. `readKey` ignores known-ness.** Plan `:613`, `:1784`.
- **The gap:** a recovery read at an EQUAL `lastSeq` with an unchanged id list does not re-run `sync`. One example is
  the `sponsors_changed` nudge's read that follows a plan-fallback read which carried the undo of a sponsor's break.
  Both lists lack the sponsor, so the kept card finishes its hold, invisibly (I1).
- **Fix:** `readKey = String(lastSeq ?? 0) + "|" + sorted fellBack`.
- **Row:** the fallback read at N carries the undo, then a known read at N → the card is pulled.
- **Mutant:** `readKey` without `fellBack`.

**m2. What a fallen-back read does to a QUEUED voided item is unstated.** Plan `:544-548`, R40 table `:685-696`
("Queued: dropped"), Review Focus 3 (`:128-133`).
- **What happens:** "queued stays queued", but the queue advances, so the voided item is promoted and airs in full
  unless a known read lands first.
- **How long that takes:** reads are event-driven (`changed`, rejoin, the nudge; a heartbeat retry only in `loading` or
  `stale`). So in a quiet spell the next known read can be a ball away. An on-air item runs its own hold: slab 2 s,
  over card 5 s, batter card 6 s, innings card 10 s, sponsor 8 s or 15 s.
- **The verdict:** acceptable under R40. It is an error path, and the alternative is what replayed.
- **Fix:** say so in rule 3 and in the R40 table's carve-out. Extend C2: the FOUR's event is voided on the fallback
  read → the FOUR holds once, and the next known read replays nothing.

**m3. Row 30's acceptance is justified, but it owes a pin.** Plan `:315-317`, `:673`.
- **Why it is rare:** a single void cannot restore an annotation at the same seq, because voids only remove events.
  `setWon` and `point.*` are the only derived kinds (`overlay-moments.ts:350-404`); every other kind is read off the
  payload. So the corner needs two out-of-order activity Voids before seq S in one set. The strip shows the corrected
  score, and only the corrected slab's numbers are lost.
- **The pin:** BP5's precedent is to pin a skip-rare outcome. Add one volleyball reducer row (26–24, then 25–24, then
  25–23) recording "not re-aired".
- **A related pre-existing effect (not a replay):** an out-of-order void re-derives `point.*` and `setWon` for every
  later rally in the window. A NEW kind at an OLD seq is a new id, so it airs late ("SET POINT" for a rally five back).
  List it under "Found, not fixed", or accept it in one line.

**m4. `load-bounded-fold.test.ts` cannot stub the relay door's row read as written.** Plan `:1937-1946`.
- **Why:** `relayFixtureRow` is module-private SQL (`load.ts:262-269`), so `vi.mock` cannot reach it.
- **Recipe that works on both doors with no module mock:** after the N + 1 write, run
  `update match_states set last_seq = N` and drop the doc key (`publicFixtureCacheKey`). Both doors then read N over a
  ledger at N + 1.

**m5. T9 (d)'s OUT row has no browser-host bound and no named failure.** Plan `:3290-3318`.
- **The bound:** the browser pull needs `M + ℓ < H`, which is 750 ms at `M` = 1 250. If CI lag exceeds that, the row
  reds as a "missing pull", the class-20 confusion this round removes elsewhere.
- **Fix:** state the bound and fail it by name.
- **Or widen the margin:** bound 1 (`M > DRAIN_MS`) matters only where the compositor's pull is asserted, so the OUT
  row may use `M = F + ε` (about 1 750 ms of margin).

**m6. Two position ids on one seq have no undo row.** Plan `:2367`, `:2398`; T3 `:1833-1859`.
- **The gap:** `1003:endOfOver` and `1003:batterCard` (the wicket that closes over 3 and brings batter 3) are pinned
  only as both queued. A builder that keys `retractBy` by seq passes every row.
- **Fix:** add one row: that ball undone → both forgotten; redone → each holds exactly once.

**m7. A persistent `complete: false` makes `window` unknown on every read of that fixture.** Plan `:574`, `:582-583`.
- **The effect:** no undo ever pulls its slabs. This is the row-29 argument the plan uses against one global bit,
  applied inside `window`. The replay is deterministic per key, so a refusal at seq k recurs on every read.
- **Fix:** it is rare (an engine refusal), so accept it in one sentence beside row 29. Or mark only moments at
  seq ≥ `failedAt`, which needs `failedAt` on the cached value.

**m8. Nits.**
- **The catch sweep** (`:2061-2064`) hits a doc comment, `recent.ts:412`, that the table does not name, and "a hit the
  table does not name stops the step". Say that comments are classified "not a site".
- **The groups plan `:366`** still credits `-v6` to "T5's". The number is unchanged; only the owner moved to T3.
- **T5's and T5b's "ships alone → `-v7`"** (`:2311`, `:2514`) would collide with the groups plan's `-v7`. Say "the next
  key after every sibling plan's".
- **The bound paragraph** (`:630-638`) is right. It could add two things:
  - `seen` is a `string[]` (`moment-queue.ts:59`) rebuilt into a Set on each `enqueue` (`:337`), which round 11 now
    dispatches on every new `lastSeq`. That is O(|seen|) per read.
  - The long-format number: a multi-day Test of about 3 000 events gives a few thousand ids, which is sub-millisecond.

## Attempted breaks, under the round-11 rule

**The rule:**
- (1) A ledger id is never forgotten.
- (2) A position id is forgotten iff its producer's known position is below its seq; null is no evidence.
- (3) A queued or on-air absent item is pulled iff its own source is known.
- (5) The stale drop stays.
- (6) The fold is bounded at `last_seq` (`-v6`).
- (7) The mount baseline is the row's `lastSeq`; a cricket baseline is taken at the first cricket-known read.

| # | Sequence | Round 11 | Evidence |
|---|---|---|---|
| 1 | mount on a full window, undo 20, re-record at 22 | **Holds** | rule 7; `overlay-end-of-over.ts:25-50` |
| 2 | P17 (a), window re-entry | **Holds** (rule 1) | `moment-queue.ts:254` generalised |
| 3 | undo, then a new event at the same position | **Holds**; the one-frame carve-out is pinned (A4 pair, RP10) | — |
| 4 | two undos | **Holds** | — |
| 5 | a void of an event never seen | **Holds** | — |
| 6 | activity Void of 40 after a wide at 41, then 43 | **Holds** | engine `cricket.ts:4887-4899` (r8) |
| 7 | a sponsor id against a moment id | **Holds** (one rule) | — |
| 8 | fold failure, then recovery | **Holds** | `load.ts:169-175` |
| 9 | over card, newest-first undo | **Holds** | — |
| 10 | batter card, in order or by the activity Void | **Holds** | `scoring.ts:595-607` |
| 11 | a staler read after a fresher one | **Holds** (rule 5) | — |
| 12 | reconnect, coalesced rejoin | **Holds** | — |
| 13 | re-mount mid-match | **Holds**, known or unknown | rule 7 |
| 14 | toss under a match card; the toss undone | **Holds** (changed from today, pinned D1/D2) | `overlay-incoming.ts:48-50` |
| 15 | stored tip | **Moot** | — |
| 16 | null plan, then the plan back | **Holds** for "rotation off". A planner failure **breaks**: invisible hold, full airing (I1) | `assign.ts:268,322-327`; `overlay-stage.tsx:351-357` |
| 17 | undo outside the window | **Holds** | — |
| 18 | the mount's fold fails, the first client read recovers | **Holds** | `project.ts:227` (the row's `lastSeq`, untouched by the fold) |
| 19 | out-of-order void and redo while away | **Holds** (carve-out) | — |
| 20 | a retired batter returns | **Holds**; two retirements pinned (BP5) | engine `DOMAIN.md:115-117` |
| 21 | a sponsor aired, then undone (known plan) | **Holds** | `airings.ts:136-175` |
| 22 | a stale read after a fallback read | **Holds** | — |
| 23 | `host=phone` | **Holds** (base-table reads) | `overlay-access.ts:86` |
| 24 | `buildOverlayRecent` throws after a good fold | **Holds** (`window` unknown; rule 1) | `load.ts:208-214`; RP7 |
| 25 | equal `lastSeq`, different ledger times | **Holds** (rule 6; rule 1 even unbounded) | `append-event.ts:691-704`; `fold.ts:196` |
| 26 | the cricket bundle falls back before the first ball | **Holds** (position null) | `recent.ts:636-640,658-661` |
| 27 | toss hidden, undone, list unchanged | **Holds** via `readKey` (now with a row and a mutant) | — |
| 28 | a derived break vanishes without its seq voided | **Holds** | D5 |
| 29 | the cricket cfg never parses | **Holds** by reading; **no row reaches it** (I2) | `recent.ts:636-640` |
| 30 | a set-based kind leaves and returns at the same seq | **Accepted**, rightly: needs two out-of-order voids before S in one set; owes a pin (m3) | `overlay-moments.ts:350-404,462-466` |
| 31 | a sponsor on air or queued when the read's PLAN source falls back (`sponsorPlan: null`) | **Breaks (I1).** Kept by rule 3, not drawn (no card in the current plan); the compositor logs START and END `cutShort: false` → one full airing row for an invisible card | `overlay-stage.tsx:351-357`; `overlay-compositor.ts:250-285` |
| 32 | an item undone on a read whose own source fell back | **Holds** for replay. On air: keeps its hold to its natural end. Queued: promoted and airs in full unless a known read lands first (reads are event-driven). Unstated (m2) | rule 3 |
| 33 | a recovery read at an EQUAL `lastSeq` with an unchanged list, after a fallback read that carried an undo | **Gap (m1):** `incomingKey` and `readKey` unchanged → no `sync`; the kept item finishes | `use-moment-queue.ts:75-90` |
| 34 | a full-day or multi-day stream on one page | **Holds:** `seen` is per page and per fixture (one route, `app/overlay/fixtures/[fixtureId]`), linear in moments; a few thousand ids at worst; O(\|seen\|) per read (m8) | `moment-queue.ts:59,321,337` |
| 35 | over card and batter card on one seq (over 3, batter 3) | **Holds** by reading (ids differ by kind, `retractBy` keyed by id); **no undo row** (m6) | `overlay-end-of-over.ts:53-55`; plan `:2367` |
| 36 | a redo at the same position | **Holds:** the position falls and the id is forgotten; the re-close re-derives the same id, which is unseen, so it airs once and is re-stamped seen | rule 2 |
| 37 | a position read as null across a reconnect (a fallback, or the innings break) | **Holds:** nothing forgotten; the next known read proves a fall; an undo and redo both inside the gap is the carve-out | rules 2, 7 |
| 38 | a persistent `complete: false` | **Holds** for replay; slabs on that fixture are never pulled (m7) | `recent.ts:538-545` |

**Verdict on the rule:**
- **It holds against replay** in every sequence.
- **It breaks** on row 31 (I1), and it is unproven at the loader for rows 16 and 29 (I2).
- **It has gaps** at rows 32, 33 and 38 (m2, m1, m7).

## Gap hunt

- **The bounded fold, reader by reader:**
  - **Who reads it:** `cachedFold` is module-private. Its only callers reach it through `loadOverlayLiveData`: the
    overlay route (`app/api/v1/public/fixtures/[id]/overlay/route.ts:48,55`) and the overlay page (`page.tsx:140`).
  - **The match centre** reads `publicFixture` and `loadMatchCentre`, and never this cache.
  - **The relay and phone doors** fold under the `relay` key, bounded at the base-table row.
  - **The public door** is bounded at the Redis doc's `last_seq`. Its moments now wait with its score, an improvement.
  - **OpenAPI:** the summary's "last eight surviving ledger events" (`openapi.ts:372`) stays true.
  - **The cache-site ledger test** (`public-not-found-uncached.test.ts:503,508`) is in T3's Update list;
    `page-relay.test.ts:228` matches by prefix.
  - **The verdict:** safe.
- **Cache-key order:** T3 sets `-v6` and T5 and T5b ride it (`:2309-2311`, `:2513-2515`). The groups plan takes `-v7`
  (`:366-367`) and group 3 takes `-v8` (`:456-459`). The order is consistent (one attribution nit, m8).
- **Migrations:** `origin/main` ends at V564, so V565, V566 and V567 are consistent in this plan (`:116-118`, `:751`,
  `:2143`, `:2857`, `:3114`) and in the groups plan (`:40-41`).
- **Group 3 is stale against round 11.** Its round 3 (`0063458a4a`) predates this round. It still specifies round 10's
  ledger branch: `seq ∉ seqs && (!full || seq ≥ min(seqs))` (`group-3.md:90,1232-1233`). It also kills its redo rows
  with `isProvenUndone → false` (`:401-403,1312`), which under round 11 never sees a ledger id such as MATCH WON. The
  groups 1-2 plan's round 3 adopted round 11 (`groups-1-2.md:279-285`). Group 3 owes a round on this contract (route
  it, do not fix it here).
- **The root of I1 is an interface choice:** `onAirOf(current, plan)` (`:1745`) ties the face of an item to the
  current read. Any later design (the groups plans' period cards) that draws from the frame instead of the moment
  inherits I1. Say which in Calls.
- **Checked and sound:**
  - T2's stale drop with `seedLastSeq`, and S1–S6 with their three mutants;
  - the `settle()` zero advance;
  - every T7b re-pin;
  - RP6's per-door key;
  - the counts, which are arithmetic only: 45 = 24 + 6 + 5 + 6 + 3 + 1; 68 = 2 × (10 + 3 × 8), where `MOMENT_RULES`
    has 8 non-empty entries and 3 empty at `cb03490fcc`; the registration sweep 7 → 9; the moment-source sweep 4 → 6.

## The four questions

1. **Second call.**
   - An equal-`lastSeq` read now carries an equal window and equal positions (rule 6). It runs no `sync` unless the
     list moved, which misses a known-ness change (m1).
   - A second undo retracts the next layer.
   - A second fallback read is a no-op.
   - A re-sent airing is `resent`.
2. **Empty input.**
   - `recent: []` is either known-empty (it pulls) or `fellBack: ["window"]` (it does not).
   - An absent `fellBack` means nothing fell back.
   - An absent `recent` (the panel's seed) means the window is unknown.
   - A null position is no evidence.
   - An empty bounded filter is `UNFOLDED`, which is unreachable, since `last_seq` is the ledger tip.
   - A null known plan pulls; a null fallen-back plan holds invisibly (I1).
3. **After a withdrawal or a void.** Rows 1–38 above. There is no replay anywhere. The breaks are I1 (sponsor proof
   of play on a plan fallback) and m2 (a voided queued item airs on a fallback read).
4. **Another sport.**
   - Rules 1 and 3 are sport-free.
   - Row 30 is set-based only, and so is m3's late re-derivation.
   - Positions are cricket's here.
   - The per-sport sweep covers 8 sports × 3 rows, and the 3 empty rule sets are skipped by name.
   - Group 3 is stale against this round (Gap hunt).

## Verdict

**Needs fixes.** The guard now holds against every replay sequence anyone has posed. But:
- round 11's pull gate keeps a sponsor on air that the frame cannot draw, and bills it as a full showing (I1);
- the per-source marks that carry r8-I1's fix are unproven at five of eight loader sites, with no mutants (I2).
