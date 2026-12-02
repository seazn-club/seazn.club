# Review 6: per-sport overlay implementation plan (round 7, the review-5 fixes)

Date: 2026-11-30 · Reviewer: `reviewer` (read-only plan review, before dispatch)
Plan: `docs/superpowers/plans/2026-11-29-per-sport-overlay.md` at `04b07d1780` (unchanged at `2aa3b8cf60`; cited `L<n>`).
Round reviewed: `git diff 60a9d38a2c..04b07d1780` against `...review-5.md` (I5-1–I5-7, m5-1–m5-14) and spec §1 R26–R31
(R31 at `2aa3b8cf60`). Mock: `~/seazn-artifacts/2026-11-29_stream-menu-overlay-preview_smp29f02/index.html` §6 Strings.
Code read at Stage A HEAD **`4bdcec9f9f`** (`feat/stage-a-phone-overlay`, no commit past it; not an ancestor of
`origin/main` `7dbf63488e`). Paths are relative to `apps/web/src/` unless they start with `apps/`, `scripts/`, `db/`,
`docs/` or `e2e/` (= `apps/web/e2e/`).

**Verdict: Needs fixes.** Every review-5 item lands in substance except two that are partial, and both partials sit in
T7. The new `sponsors_changed` event is sound: the call sites are complete, every call is deferred, the routing test has
its positive and negative pairs, and the constant is client-safe. The T2 sweep reproduces exactly (56 / 44, 4+4+4+44).
The agent types are right. Two Important issues remain, both on T7:

- **I6-1** T7's grep 1 ("ZERO hits, no exceptions") cannot reach zero. Its own Step 1 tests must name the retired
  fields, and two kept test files hit it on homonyms. Grep 2's test allow-list also omits T7's own refusal case. This is
  I5-5's class, brought back by I5-5's fix.
- **I6-2** I5-4's residue. Four test files break at T7 and are in neither T7's Files nor its grep allow-list. T1 hands two
  of them to T7 by name ("T7 later deletes what is left", L414-417), and one is DB-gated.

Counts: review-5 items **fixed 19 · partial 2 (I5-4, I5-5) · not fixed 0**. New issues: **Critical 0 · Important 2 ·
Minor 10**. Pins: **about 115 checked; 0 drifted at `4bdcec9f9f`; 1 left stale by this round (L834 `:95-150`); 2 ranges
wrong (`routes.test.ts:300-325`, `migration-shape.test.ts:99-135`); 1 count attached to the wrong command (L646 "→ 12")**.

---

## 1. Review-5 items: status

| Id | Status | Plan lines | Note |
|---|---|---|---|
| I5-1 | fixed | L615-616, L623-631, L701-705, L883-890, L906-907 | The refused GET answers a plain 404. The client recreates its source only on CLOSED, once per period, cancelled by the closer. Unit cases: CLOSED, CONNECTING negative, refused again, closer. The mutant is listed, and E0's budget allows one more refusal. Checked against the SSE "fail the connection" vs "reestablish" rules: consistent |
| I5-2 | fixed | L265-269, L315-317, L725-733, L935-937, L948-951, L963-964 | `putStreamSettings` is a call site with a row and a mutant. The E3 lines are pinned (`sponsors-edge-cases.spec.ts:97-102,224-229,241-245`, re-read; `:373,614,626` correctly left). The sweep is re-run and classified |
| I5-3 | fixed (see m6-1, m6-2) | L255-264, L916-922, L952-960 | Its own event, `FixtureUpdateReason` unwidened, the routing test 6 rows with pairs, and the "sends FIXTURE_CHANGED_EVENT" mutant |
| I5-4 | **partial → I6-2** | L1656-1682, L1816-1830 | The nine files named land, with T7/T7b halves. Still missing: four files that break at T7 |
| I5-5 | **partial → I6-1** | L1732-1748 | Anchored terms, the homonyms excluded, files-scanned > 0, survivors counted (14 lines / 12 files, re-counted: right). But "no exceptions" contradicts T7's own tests |
| I5-6 | fixed (see m6-6) | L232-240, L1571-1575, L1602-1614, L1716-1729, L1751 | Sample sponsors with no short code, the sample note, the subline re-valued, the pair test and its mutant |
| I5-7 | fixed | L1555-1557, L1780-1782 | T7 and T7b on `implementer` / `reviewer`. No `model:` override (L355) |
| m5-1 | fixed (see m6-10) | L33-38, L558-560, L1562, L1791 | Every transport pin re-read at `4bdcec9f9f`: `:23,45-49,52,54-55,57-87,66-67,95-153,124,131-143,155-160,156,158`, all right |
| m5-2 | fixed (see m6-3) | L909-951, L962-964 | 13 rows, the liveness mutant, `deferred`, never-rejects on a query throw |
| m5-3 | fixed | L1578-1581 | |
| m5-4 | fixed | L1590-1594 | |
| m5-5 | fixed (see m6-6) | L1596-1600 | |
| m5-6 | fixed | L1685-1687 | `:984-994` / `:996-998` / `:1385` re-read |
| m5-7 | fixed | L1707, L1801-1803, L1843-1844 | |
| m5-8 | fixed | L93-94 | |
| m5-9 | fixed | L1792-1795 | |
| m5-10 | fixed | L1295-1296 | |
| m5-11 | fixed | L1637-1638 | |
| m5-12 | fixed | L1678-1680 | 8 files at `4bdcec9f9f`, reproduced |
| m5-13 | fixed | L654-657 | |
| m5-14 | fixed | L778-779 | |

## 2. The five checks the dispatch asked for

**(1) The `sponsors_changed` call sites are complete.** I traced every write to `sponsors`, `sponsor_stream_settings` and
`sponsor_orders`, and every `applyDealsToSponsor` call (`git grep -a` at `4bdcec9f9f`). Each one reaches a listed site:
- organiser writes → `expirePublicSponsors` (`server/usecases/sponsors.ts:269,352,431,465,482,523,1295`);
- every console deal action → `runAction` (`sponsor-deals.ts:188-210`, expire `:208`), plus `createDeal` (`:358`);
- the online and offline invoice sends → `afterInvoiceSend` (`:459`);
- the paid webhook → `:1081` (only when `applied`);
- the refunded webhook → `:1358`;
- park, unpark and lost → the four `bustPublicSponsors` calls (`:1611,1632,1676,1728`);
- the sweep → `:769-775`;
- the rotation switch → `server/sponsors/stream-settings.ts:64-83`. The tick's `ensureOrgStreamSettings` (`:96-100`) runs
  inside `patchSponsor`, which expires at `:352`.

Not writers:
- `payInvoice` (`sponsor-deals.ts:537-566`) and `handleSponsorPaymentFailed` (`sponsors.ts:1231-1241`) never move the
  sponsor;
- `clicks.ts:89` writes `click_count` only.

**Fire-and-forget.** `deferred` registration cannot throw: `after()` is tried, then the inline fallback
(`lib/deferred.ts:17-29`). Nesting inside bust's existing `deferred` is allowed: Next's `after.md:56` says `after` nests.
`putStreamSettings`'s call comes after `withTenant` resolves. A trap remains in how a builder writes the read (m6-4).

**Routing.** No subscriber in the tree registers `"*"` (every `.on("broadcast", …)` at `4bdcec9f9f`: transport `:124`,
`use-fixture-stream.ts:64`, `use-live-fixture.ts:329,336`, `use-room.ts:193,197`, `use-live-competition.ts:343-344`,
`use-board-actions.ts:889`, `slideshow.tsx:273-274`). So a new event name reaches no handler except the two overlay
transports. The 6-row test has the right pairs:
- the positives prove the fake reaches the pad and the match centre;
- the negatives show they ignore the new event;
- the mutant that sends `state_changed` kills both negatives.

The realtime RLS policies filter by topic only (`V403:60-61`, `V537:310`), so the new event name needs no policy.

**Client-safe.** `lib/realtime-events.ts` is new and has no imports. `server-only` is aliased under vitest
(`vitest.config.ts:217-218`), so only CI's build would catch a server import there. That is acceptable for a constants
file.

**(2) T7's two exact greps.** The survivor count is right. Grep 2 at `4bdcec9f9f` gives exactly the listed 14 production
and contract lines in 12 files. But grep 1 cannot reach zero, and grep 2's test list is short (I6-1).

**(3) The T2 Step 0b sweep.** Reproduced from `apps/web/` at `4bdcec9f9f`: **56**, and **44** without
`POLL_WAIT_MS`/`/overlay/fixtures`. The intersection is **12**, split 4 + 4 + 4. None of the 44 opens an overlay page
indirectly: I grepped them for `"stream-link"`, `overlay?`, `obsUrl`, `overlayHref` and `overlay_url`, and found 0. The
second command prints 15, not 12 (m6-5).

**(4) Agents.** Per task:

| Task | Implementer | Reviewer |
|---|---|---|
| T1–T5, T5b, T7, T7b | `implementer` | `reviewer` |
| T6a, T6b, T8 | `implementer-sonnet` | `reviewer-sonnet` |
| T9 | `implementer-sonnet` | `reviewer` |
| Final | — | `reviewer` |

Unchanged except the three that moved. No `model:` in any dispatch line.

**(5) R31.** Nothing in the plan touches `stream.mode`:
- the 40 deleted keys contain no `stream.mode.*`;
- grep 1 cannot match it;
- T7 keeps the Camera only branch (`phone-tab-body.tsx:585-588`) and the toggle (`:836-872`);
- T7's Do NOT touch names the mode controls (L1703).

But the plan does not cite R31, and one T7 range clips the server's only Camera only test (m6-7).

---

## 3. Issues

### Critical

None.

### Important

**I6-1. T7's grep 1 cannot reach zero, and grep 2's test allow-list is short.** (L1732-1748; T7b's sweep L1851-1856)

Grep 1 says "ZERO hits, no exceptions", over `apps packages scripts docs/contracts`. These hits are required or kept:
- **T7's own Step 1 tests**:
  - L1708's refusal case ("a body naming overlayTemplate is a 400") must contain `overlayTemplate`;
  - L1706's migration case ("the three template columns are gone") must name `overlay_template` and `theme_id`. Only
    `db/` is unscanned, and a migration test lives under `apps/`.
- **Kept test files that match on homonyms**:
  - `lib/__tests__/overlay-dict-coverage.test.ts:299` (a comment naming `template-registry`) and `:445` (the
    stripper's synthetic `"stream.tab.bar"`, a parser self-test, not a reader);
  - `server/usecases/__tests__/stream-club-style.test.ts:40` (`AUTH_SECRET = "stream-club-style-test-secret"` matches
    `"stream-club[a-z-]*"`). T7 keeps this file and T7b deletes it.
- **Grep 2**: L1669 turns `stream-contract.test.ts:242-244` into "a body naming `themeId` is refused". That case must
  contain `themeId`, yet L1746-1748 allows only three null pins.
- **T7b** has the same shape. Its sweep allows "only the KEPT session column and its readers" (L1854), but its own Step 1
  refusal cases (`overlayDelayMs` → 400, twice), the `stream-defaults` 404 case and the drop test all name retired terms.

A builder held to the text either fails the step or deletes its own proofs. That is the I5-5 failure again.

Fix:
- Give each grep a test allow-list by name and line, counted:
  - T7: the refusal case, the migration case and the `stream-contract` refusal;
  - `overlay-dict-coverage.test.ts:299,445`, or reword its comment and synthetic key, a two-line edit added to Files;
  - `stream-club-style.test.ts:40`, gone at T7b.
- In T7b, allow "a test that proves the retired field is refused or dropped" by name. Any other hit is a miss.

**I6-2. Four test files break at T7 and are in no T7 list.** (L1654-1682; T1's hand-off L413-417; T7b L1805, L1815-1818)

Checked at `4bdcec9f9f`. Each is red after T7's migration, schema or registry deletion, and each hits grep 1:
- **`server/usecases/__tests__/org-stream-defaults.test.ts`** (DB-gated, 15 hits; `:25-37` save and read
  `overlayTemplate`). T7 changes the module's template half (L1630).
- **`app/api/v1/orgs/[id]/stream-defaults/__tests__/route.test.ts`** (23 hits; `:63`, `:99-105` PUT `overlayTemplate`).
  T7 changes the route and its `PutOrgStreamDefaults` schema (L1637-1639).
- T1 hands both files to T7 in words ("T7 later deletes what is left", L414-417). T7b deletes them later (L1805, L1817),
  but between T7 and T7b they are red and they block grep 1.
- **`lib/__tests__/stream-settings.test.ts`**:
  - `:9` imports `defaultTemplateFor`, `OverlayTemplateDef` and `TemplateRegistry` from the module T7 deletes whole
    (L1654), so the file fails to COLLECT;
  - `:209-211` hold `overlayTemplate` rows.
  - Only T7b lists it (L1818).
- **`server/relay/__tests__/migration-shape.test.ts:130-131,136`** (DB-gated). The V558 case selects
  `org_stream_defaults.overlay_template` and inserts `overlay_template = 'bar'`, a column T7 drops. T7b's range
  `:99-135` (L1815) also misses `:136`.

Lines outside the listed ranges in files T7 already edits all fail to compile or collect once the registry goes:
- the template-registry imports: `e2e/walkthrough/streaming-destinations.spec.ts:41`, `capture-get.test.ts:18`,
  `stream-club-style.test.ts:18`, `stream-start-mode.test.ts:18`;
- `stream-start-mode.test.ts:24,318-320,358`: the `writeOverlayTemplate` import, the covered-writers list and the
  lock-sweep list.

The admin gallery (`app/admin/overlay-gallery/{page.tsx:10,overlay-gallery.tsx:17}`, test `:10`) also imports
`OVERLAY_TEMPLATES`. T1 narrows that symbol but keeps it (L397-400), and nothing between T1 and T8 says who removes the
import before T7 deletes the module.

Fix:
- Add the four files to T7's Files with their template halves:
  - delete the `overlayTemplate` cases of both stream-defaults tests;
  - drop `stream-settings.test.ts`'s registry import and template rows;
  - remove `overlay_template` from the V558 case's select and insert. T7b then rewrites the rest.
- Extend T7b's migration-shape range to `:99-140`.
- Make T7 Step 0 run `git grep -l -a template-registry -- apps scripts`. Every importer it prints is T7's to edit, or a
  hand-back if it is T8's `/admin` file.

### Minor

- **m6-1 (L834 vs L749, L918). The Do NOT touch line contradicts the Files line.**
  - L834 forbids touching 4b's channel keeper at a stale `:95-150` (now `:95-153`).
  - The Files line (L749) and Step 5a (L918) add a second `.on("broadcast", …)` beside `:124`, which is inside that
    keeper's `open()` (`overlay-live-transport.ts:119-130`).
  - Fix: carve out "the two event filters in `open()`, both behind the same `live()` generation fence (`:121`)". An
    unfenced sponsors callback would let a replaced channel speak for the current one, and no listed test kills it.
- **m6-2 (L891-893, Step 9 L1009-1014). 4b's fake records one callback only.**
  - `live/__tests__/fake-realtime.ts:39,117` keeps one `broadcastCb`, and the second `.on` overwrites it.
  - Every 4b test, including Step 9's past-the-TTL proof, then delivers through whichever filter registered LAST.
  - L891's `overlay-live-transport.test.ts` case "each → changed" cannot witness "each" on that fake.
  - Fix: key the fake's callbacks by event, keeping `broadcastCb` as the `state_changed` one; or run L891's case on the
    routing test's event-keyed fake.
- **m6-3 (L948-950, L962). The organiser refund nudges twice, and its row cannot die under the named mutant.**
  - `refundSponsorOrder` calls `handleSponsorChargeRefunded` (`sponsors.ts:1288`), whose tail nudges at `:1358`. It then
    calls `expirePublicSponsors` (`:1295`).
  - So the `:1295` row sees two messages and survives "the call removed from `expirePublicSponsors`". L962's "every
    organiser row dies" is false for it.
  - Fix: assert the count (2) and name the double in the PR body. Or drive the row through the offline refund
    (`refundDeal` → `runAction`, `sponsor-deals.ts:640-656`), which reaches `:208` alone.
- **m6-4 (L909-915). Nothing stops the nudge gating its read on publishing.**
  - The two nearest analogues skip their read when `realtimePublishEnabled()` is false: `schedule/after-write.ts:82` and
    `match-day-nudges.ts:119`. So does that function's own doc (`lib/realtime.ts:65-66`).
  - Publishing is off both in CI e2e (no `SUPABASE_SERVICE_ROLE_KEY`) and locally (`REALTIME_PUBLISH=Off`,
    `lib/realtime.ts:58`).
  - A nudge built "like the analogue" never reaches the bus. J1–J4 and E3 would then red with no defect in the page.
  - Fix: one sentence ("never gated on `realtimePublishEnabled()`; the bus tap needs the call"), plus an
    `overlay-nudge.test.ts` row "publishing off, bus active → the bus receives `sponsors_changed`".
- **m6-5 (L645-647). "→ 12" is the intersection's count, not the command's.** The command as written prints **15**
  (adding `e2e/helpers.ts`, `e2e/overlay-kit.ts`, `e2e/visual/capture.spec.ts`). Write both counts and the intersect
  command (`comm -12` of the two sorted lists), or a builder will "re-classify" a correct tree.
- **m6-6 (L1596-1600, L1602-1614). `gallerySponsorPlan` cannot pin the card's sponsors.**
  - It plans only `GALLERY_SPONSOR_CARDS` filtered by `cardId`, and throws when no gallery card airs
    (`components/overlay/gallery-matrix.ts:237-261`).
  - So it cannot pin a `CLUB_PREVIEW_SPONSORS` card or an org's real card.
  - Fix: widen it with a `cards` argument (default `GALLERY_SPONSOR_CARDS`) and add `gallery-matrix.ts` to T7's Files.
    It is T8's file, so name the forced edit as L284 does for T4.
- **m6-7 (L20, L306-308, L1667). R31 is not in the plan, and one range clips its proof.**
  - The header says R1–R30, and the coverage map stops at R30.
  - L1667's `stream-code/__tests__/routes.test.ts:300-325` runs into the R31 case at `:324` ("streamMode: 'passthrough'
    (Camera only) …"). The template cases end at `:322`.
  - Fix:
    - cite R31 (no task; held by T7's Do NOT touch);
    - set the range to `:300-322`;
    - add one keep-pin to T7's panel test: with `SCORE_CHOICE_OFFERED` on, `stream-mode-toggle` and
      `stream-camera-only` still render.
- **m6-8 (L1732-1733, L1851). `git grep` skips untracked files.**
  - T7 creates `overlay-preview-card.tsx`, its tests and a migration. A sweep run before `git add` never scans them.
  - Fix: `git grep --untracked …`, or run after staging, and print the scanned count the same way.
- **m6-9 (L1685-1689 vs L1835-1836).** `overlay-compositor.spec.ts:1166` (the typed 1500) lies inside T7's `:1000-1238`
  removal of "every style and timing half", yet T7b lists it as its own edit. Name one owner.
- **m6-10 (L558, L1562, L1791). Step 0 reads a stale ref.**
  - "Print `git log -1 --format=%h main`" reads a local ref. In this checkout, local `main` (`6572281909`) is **10
    commits behind** `origin/main` (`7dbf63488e`).
  - Fix: `git fetch origin && git log -1 --format=%h origin/main`, and re-pin from that.

---

## 4. Gap hunt (beyond the diff)

- **A single-slot test double hides a new subscription** (m6-2). Adding a second listener to a channel the 4b fake
  models with one callback silently moves every existing test onto the new listener.
- **The analogue's optimisation is the trap** (m6-4). "Diff a new write path against its nearest analogue" leads
  straight to the publish gate that blinds the e2e bus.
- **An earlier task's hand-off names a later task that never lists the file** (I6-2). L414-417 says "T7 later deletes
  what is left", and T7's Files never say so.
- **A zero-hit sweep must allow the task's own refusal and drop proofs** (I6-1). A test that proves a field is refused
  has to name that field.
- **Callers that double-fire** (m6-3). The console refund reuses the webhook handler, so any tail added to both fires
  twice.
- Checked and clean:
  - every sponsor write path, as in §2(1);
  - no `"*"` broadcast subscriber;
  - RLS filters by topic only;
  - `captureError` exists (`lib/sentry.ts:8`);
  - `SPONSOR_TIERS` has 4 tiers (`lib/sponsor-tiers.ts:9`), matching the mock's four sample sponsors;
  - `SponsorCard` has `onStream`, `logoUrl` and an optional `shortCode` (`lib/sponsor-plan.ts:49-62`);
  - the mock's Deleted list is 12 + 7 + 13 + 8 = 40, and each `ui.json` and `i18n-keys.ts` gives exactly 40 grep-1
    hits;
  - `CLUB_STYLE_WIDTHS` is `e2e/helpers/seazn-hosted-clock.ts:81`, re-derived at `e2e-ci-wiring.test.ts:2642-2651`;
  - `capture-phone.ts:200`'s `od` join serves only the template, so T7 can drop it before T7b drops the table.

## 5. The four questions (this round)

1. **Second call.**
   - Covered:
     - a refused recreate retries once per period, never sooner;
     - a repeated sponsor edit costs one query and one read per open overlay, with no pad or spectator re-read;
     - a second Go live copies the fixed default.
   - Gap: the organiser refund nudges twice (m6-3).
2. **Empty input.**
   - Covered:
     - an org with no live fixture: no broadcast, returns 0;
     - no on-stream sponsor: the `noSponsors` hint;
     - the club page never empty (sample sponsors);
     - files scanned > 0 on both greps.
   - Gap: an untracked new file is outside the scan (m6-8).
3. **After a withdrawal or a void.**
   - Covered:
     - the rotation switched off: nudged, and E3 asserts it;
     - refund, dispute, sweep expiry and delete: each has a row;
     - the cut-off bridge recovers after the restore.
   - Gap: none new.
4. **Another sport.**
   - The nudge and the routing are sport-agnostic.
   - The six-chip sweep is `forEachSport`, counted.
   - Sample sponsors are sport-free.
   - Gap: none new.

## 6. Dispatch readiness

**Nothing can start yet.** Stage A (`4bdcec9f9f`) is still not on `origin/main` (`7dbf63488e`).

| Task | Agent | Before dispatch |
|---|---|---|
| T1 | `implementer` / `reviewer` | none |
| T2 | `implementer` / `reviewer` | m6-1, m6-2, m6-4, m6-5, m6-10 (all one-line edits) |
| T3–T6b | as planned | none |
| T7 | `implementer` / `reviewer` | **I6-1, I6-2**, m6-6, m6-7, m6-8, m6-9 |
| T7b | `implementer` / `reviewer` | I6-1's T7b half, I6-2's `:136` range, m6-8 |
| T8, T9, Final | as planned | none |

Steps a builder cannot run as written:
- T7 Step 3, grep 1 (I6-1);
- T7 Step 4 for `stream-settings.test.ts` (I6-2: collection fails).

## 7. Pins checked (about 115, at `4bdcec9f9f`)

Correct:

| Area | Pins |
|---|---|
| Realtime | `lib/realtime.ts:28,43,58-66,78,93-125,127,166-168,182,473,517,527,539` |
| Transport | `overlay-live-transport.ts:23,45-49,52,54-55,57-87,66-67,95-153,124,131-143,155-160,156,158` |
| Sponsor sites | `sponsors.ts:189-191,196-202,269,352,431,465,482,523,561,1081,1288,1295,1358,1611,1632,1676,1728`; `sponsor-deals.ts:208,358,459,769-775`; `stream-settings.ts:64-83`; `assign.ts:78-85,268` |
| Nudge scope | `lib/fixture-status.ts:11`; `relay/domain/session.ts:21`; `capture-phone.ts:200`; `lib/deferred.ts:17` |
| Subscribers | `use-fixture-stream.ts:51-74,64`; `use-live-fixture.ts:329`; `use-live-fixture.test.ts:21` |
| Delay | `server/relay/config.ts:285,291,294` |
| E2E | `sponsors-edge-cases.spec.ts:97-102,224-229,241-245,373,614,626`; `helpers/stream-slot-pool.ts:111`; `overlay-compositor.spec.ts:984-994,996-998,1121,1129,1166,1385`; `streaming-destinations.spec.ts:1351-1451`; `seazn-hosted-clock.ts:81-82`; `e2e-ci-wiring.test.ts:2642-2651` |
| T7/T7b tests | `relay-internal-routes.test.ts:91,128-131,133,2212,2221,2246-2268,2252-2263,2269-2286,2288-2301,2302-2316`; `routes.test.ts:67,214,265-267,275-298,328`; `stream-contract.test.ts:242-244`; `fixture-stream-panel.test.tsx:44-45,3429-3455,5838-5860,5863-5986,5991-6007` |
| Card | `gallery-matrix.ts:237`; `overlay-preview.tsx:21-36`; `overlay-scenes.ts:26`; `server/stream-club-score.ts:21-25`; `lib/sponsor-plan.ts:49` |
| Survivors | `lib/overlay-delay.ts:9`; `lib/overlay-model.ts:224`; `api-v1/schemas/streaming.ts:145-148,763`; `e2e/mobile/match-surfaces.spec.ts:462`; grep 2's 14 lines / 12 files |
| Counts | sweep 56 / 44 / 12; props grep 8 files; mock Deleted 40 |

Wrong:
- stale: L834 `:95-150` (m6-1);
- ranges: `routes.test.ts:300-325` (m6-7), `migration-shape.test.ts:99-135` (I6-2);
- count on the wrong command: L646 (m6-5).

## Verdict

**Needs fixes.** T2's half of round 7 is sound: the event, its routing, its call sites and the sweep are all verified.
It needs only one-line minors. T7 would still fail its own retirement grep (I6-1) and red four test files nobody owns
(I6-2). Fix both before T7.
