# Review 5: per-sport overlay implementation plan (final pre-dispatch review of rounds 5 and 6)

Date: 2026-11-30 · Reviewer: `reviewer` (read-only plan review, before dispatch)
Plan: `docs/superpowers/plans/2026-11-29-per-sport-overlay.md` at `a7e2129cf9` (cited `L<n>`). Round reviewed:
`git diff 196eaa773b..a7e2129cf9` against `...review-4.md` (I-1–I-4, r4-m1–r4-m9) and spec
`docs/superpowers/specs/2026-11-29-per-sport-overlay-design.md` §1 R26–R30 and §10 F13–F17 (at `2377b27365`).
Mock: `~/seazn-artifacts/2026-11-29_stream-menu-overlay-preview_smp29f02/index.html` (sections 1–6, Strings is §6).
Code read at Stage A HEAD **`547ae7a288`** (two commits past the plan's round-6 pin `267a01d95a`: `f5c649d65b`,
`547ae7a288`; e2e files unchanged since `f99e984461`) and `origin/main` `7dbf63488e`. Paths are relative to
`apps/web/src/` unless they start with `apps/`, `scripts/`, `db/`, `docs/` or `e2e/` (= `apps/web/e2e/`).

**Verdict: Needs fixes.** Review-4 is closed: I-1, I-2, I-3 and I-4 are fixed as asked, and all nine minors land.
R26–R29 each land in a named step, R30 is correctly left out, and the R27 split (T7 controls, T7b data) is sound in
shape. No production reader of a dropped column is missed: every one is in T7's or T7b's Files. Seven new Important
issues remain:

- **I5-1** E0's rejoin cannot happen. Under `EventSource`, a refused reconnect closes the source for good.
- **I5-2** The sponsor rotation switch (`putStreamSettings`) is a sponsor write that gets no nudge.
  `sponsors-edge-cases.spec.ts` E3 asserts its effect, and T2 does not list the spec.
- **I5-3** Step 5a's `state_changed` nudge also makes every scorer pad and match-centre viewer on the org's live
  fixtures re-read. The plan says "nothing else changes".
- **I5-4** Six test files that read or write the dropped columns are missing from T7's and T7b's Files, and two more
  have lines outside the listed ranges. One of the six, the DB-gated `relay-internal-routes.test.ts`, inserts both
  dropped settings columns in its shared helper.
- **I5-5** T7 Step 3's zero-hit sweep cannot reach zero. It matches the competition-template resolver, the relay
  contract's kept `themeId`, and files T7 keeps.
- **I5-6** The club page departs from the owner-approved mock: it uses the org's sponsors instead of the mock's sample
  sponsors, drops the mock's sample-note string, and deletes the subline the mock rewords. None of this is flagged.
- **I5-7** T7 and T7b drop data and change API contracts, yet are assigned Sonnet. The brief says Opus for both.

Counts: review-4 items **fixed 13 · partial 0 · not fixed 0**. New issues: **Critical 0 · Important 7 · Minor 14**.
Pins: **112 checked; 7 drifted against Stage A HEAD, all from its two newer commits; 1 right range with the wrong
reading; 1 false count**. See §7.

---

## 1. Review-4 items: status

| Id | Status | Plan lines | Note |
|---|---|---|---|
| I-1 | fixed | L397, L851-853, L783-784, L1363-1366, L1381-1390, L1397-1399 | The `frame.sceneBackdrop` field comes from `sceneBackdropFor(host)` and has a per-host row. Cricket draws its panel only on `"solid"`. The 9-row sweep is counted, and the "panel always" mutant is listed. The flat-colour camera check is repeated for cricket |
| I-2 | fixed | L858-873, L1367-1369 | R28's wording, with es, fr and nl mirroring each locale's camera line (`public.json:792` read ×4). The `reconnectingFeedFor` mutant is listed, with present and absent strings per host. `marketing.json:586` is the compositor case and stays true |
| I-3 | fixed (with residue, I5-2) | L585-647, L687-689 | Every spec line review-4 named has a new premise. All pins re-read at `547ae7a288`. Residue: the sweep count is false, and a `POLL_WAIT_MS` spec was missed (I5-2) |
| I-4 | fixed | L131-136, L545-552, L774-782, L804-805, L874-879, L1698-1701 | One `mintOverlayToken`, shared by the real deps and the bridge. Per-host tests cover the first mint, the re-mint and the replacement over 4b's fake, plus the drop-`relay` mutant. Step 9 builds on 4b's own test, and T9 Step 7 reads `sid`/`st` from the network log |
| r4-m1 | fixed | L1223-1242 | Empty case first, the differential row from `within`, `turnLength` read off the declaration, a void row, beach volleyball |
| r4-m2 | fixed | L280-282, L1161 | |
| r4-m3 | fixed | L1076, L1101-1104, L1138-1139 | |
| r4-m4 | fixed | L184-186, L1101, L1138 | |
| r4-m5 | fixed | L1391-1394 | |
| r4-m6 | fixed | L468-471 | |
| r4-m7 | fixed | spec R18 row, spec §10 F13/F14 | |
| r4-m8 | fixed | L562-566, L770-771 | Pin `streaming.md:714-716` checked |
| r4-m9 | fixed | L475-482 | |

## 2. R26–R30 and F13–F17 against the plan

| Ruling | Plan | Verdict |
|---|---|---|
| R26 | Calls L201-215; T7 L1415-1559 | Two surfaces only, and the Phone tab's absence is paired with its positive (L1525-1528, L1539-1541). Six chips in order, see-through, the score line, one "Design follows the sport" line, no picker. **Club page data and strings deviate from the mock (I5-6).** The Phone-tab note and the hidden Camera only follow Stage A (F17), where the mock shows a pre-Stage-A panel. That deviation is sanctioned |
| R27 | Calls L216-226; T7 (controls), T7b (data) | Faithful. The delay's only source is `overlayDelayDefaultMs(court)` (`server/relay/config.ts:285-294`, re-read), and the session create still writes `fixture_stream_sessions.overlay_delay_ms` (`stream-sessions/start.ts:526-552`: passthrough 0, composed default). `?delay=` is kept and named for the owner. Nothing beyond the ruling |
| R28 | T2 Step 8b | Faithful |
| R29 | Calls L227-229; T2 Step 5a L806-832 | Every roster-write site is named, including the webhook (`sponsors.ts:1081`, `:1358`) and the sweep tail (`sponsor-deals.ts:771-777`). Org isolation and not-live negatives are tested. **The rotation switch is missing (I5-2), and the cost claim is false (I5-3)** |
| R30 | Self-review L1733-1735 | Correctly not placed. The group 3 sports stay on the legacy bug |
| F13–F14 | spec §10 | Present |
| F15–F17 | spec §10 (`2377b27365`) | Present. The plan's L69-72 still says F15 and F17 are owed to the spec (m5-8) |

The other R27 checks hold:
- `org_stream_defaults` holds only `overlay_template`, `overlay_delay_ms` and bookkeeping (`db/migration/deltas/V558__org_stream_defaults.sql:23-30`), so dropping the whole table is right.
- `start.ts:526` is the only session insert. Its `od` join (`:562`) serves only the template (`:534`, T7) and the delay (`:449`, `:551`, T7b).

---

## 3. Issues

### Critical

None. No production reader of `overlay_template`, `theme_id`, `fixture_stream_settings.overlay_delay_ms` or
`org_stream_defaults` is missing from T7's or T7b's Files. Checked with `git grep -a` at `547ae7a288` over `apps/`,
`scripts/`, `packages/` and `docs/contracts`.

### Important

**I5-1. E0's rejoin cannot happen: a refused `EventSource` reconnect never retries.** (L567-569, L570-576, L621-630,
L767-773, L788-790)

What the plan says:
- The cut "ends every open stream … and refuses new ones until POST restore". After the restore, "the page's
  `EventSource` reconnects after `E2E_BRIDGE_RETRY_MS`, joins and reads once".
- The client maps `error → on.left` and relies on "the browser's own reconnect".

Why it fails:
- When the server ends a stream, the browser does retry. But a non-200 or non-`text/event-stream` answer *fails the
  connection* (HTML Living Standard, server-sent events): `readyState` becomes CLOSED, and the user agent "does not
  attempt to reconnect".
- So the first refused retry during the cut kills the source. Nothing recreates it, because the hook does not reconnect
  on `left` and 4b's replacement lives in the real transport, not the bridge. E0's "fresh again" never arrives.
- Answering the refusal with 200 does not help either. `open` → `joined` → one read → `drawn` refreshes health every
  second, so "stale" never comes.

Fix:
- The bridge client recreates its `EventSource` itself. When `error` leaves `readyState === CLOSED`, it opens a new
  source after `E2E_BRIDGE_RETRY_MS`: one attempt per period, never while CONNECTING or OPEN. This is e2e-only code,
  and it is a connect, not a read.
- The refused GET answers a plain 404, which fails the connection as intended.
- Add `e2e-bridge-transport.test.ts` cases: `error with readyState CLOSED → a new EventSource after
  E2E_BRIDGE_RETRY_MS, open → joined` and `error while CONNECTING → no new source`.
- Mutate the recreate away; the E0 rejoin and the new case both die.

**I5-2. The rotation switch is a sponsor write with no nudge, and `sponsors-edge-cases.spec.ts` asserts it.**
(L274-279, L589-593, L806-832)

The missing call site:
- `putStreamSettings` (`server/sponsors/stream-settings.ts:64-83`, route `app/api/v1/orgs/[id]/sponsor-stream-settings/route.ts:19`)
  writes `sponsor_stream_settings.enabled` and `frequency`.
- The overlay's plan reads both: `server/sponsors/assign.ts:78-85`, and `:268` returns no plan when the switch is off.
- The route never calls `expirePublicSponsors`, so Step 5a's call sites miss it.
- After T2, switching sponsors off mid-stream leaves the open overlay's carousel and lockup up until the next score or
  rejoin. On a Starting soon scene, that may be never: the F15 defect class, on a write R29's list does not name.

The e2e that reds on `main`:
- `e2e/sponsors-edge-cases.spec.ts:241-245` ("the rotation switched OFF … the card leaves the stream", timeout
  `POLL_WAIT_MS + SCENE_CAROUSEL_MS`). Its tick case `:224-229` ("after the overlay's next poll") and `POOL_HOLD`
  `:97-102` also price a poll.
- T2's list never names it. Its sweep cannot find it: the spec imports `POLL_WAIT_MS` (`e2e/helpers/stream-slot-pool.ts:111`
  = `STREAM_POLL_MS + 5_000`), which the `POLL_MS` pattern does not match.
- T9 lists the spec (L1662) but may not touch production code, so it cannot add the call.

The sweep claim is false:
- "→ 16 files" (L589-590) is **44** at both `f99e984461` and `547ae7a288`.
- It is 14 without the bare `POLL_MS`, which also matches non-overlay pad budgets.

Fix:
- Add `putStreamSettings` as a Step 5a call site, after its commit. Name it in the PR body as the rotation switch,
  R29's recommendation applied to a sponsor settings write.
- Add a sweep row "rotation switched off → nudged" and its mutant.
- Add `sponsors-edge-cases.spec.ts:97-102,224-229,241-245` to Step 0b's list and Files, with `PUSH_STEP_MS` budgets,
  and run it in Step 6.
- Re-run the sweep with `POLL_WAIT_MS` and `/overlay/fixtures` added. Write the true count and the classification into
  the ledger. That sweep also turns up `e2e/walkthrough/scorepad-v3-football-shared-clock.spec.ts:40-46,79-82`
  (m5-13).

**I5-3. The nudge reaches every `state_changed` subscriber, not only overlays, and the plan says "nothing else
changes".** (L811-814)

- The scorer pad (`components/v2/scorepad/use-fixture-stream.ts:64`, on the same `fixture:<id>` token channel,
  `:214`, `:232`) and the match centre (`components/public-site/match-centre/use-live-fixture.ts:329`) both re-read on
  any `state_changed`. The slideshow listens on `division:` channels (`components/v2/slideshow.tsx:273`), so it is
  unaffected.
- No consumer branches on `payload.reason` (grep: none).
- So each sponsor edit (a drag-reorder fires one per drop) makes every scorer pad and every match-centre viewer on all
  of the org's live fixtures re-read, on Pro orgs where they subscribe.

Cost:
- The nudge's own cost is bounded: one query and ⌈n/100⌉ POSTs.
- The fan-out is (live fixtures) × (subscribers per fixture), unstated and untested.
- CI cannot show it, because only the overlay uses the bridge.

Fix (recommend the first):
- (a) Give the nudge its own event, e.g. `SPONSORS_CHANGED_EVENT = "sponsors_changed"` in `lib/realtime-events.ts`.
  Only the two overlay transports listen for it: the real channel filter beside `overlay-live-transport.ts:124`, and
  the bridge client mapping it to `on.changed`. The pads and the match centre then never see it. Unit-test that
  `use-fixture-stream`'s filter ignores it.
- (b) Keep `state_changed`, but state the fan-out in the plan and the PR body. Add a test that 150 live fixtures make
  one query and two broadcast chunks.

Either way, correct L813-814.

**I5-4. T7's and T7b's Files miss six test files that read or write the dropped columns, and two more files have
lines outside the listed ranges.** (L1493-1508, L1592-1599)

The first six are named in neither task's Files; the last two are files T7 already edits. All were checked at
`547ae7a288`:
- **`server/usecases/__tests__/relay-internal-routes.test.ts`** (DB-gated).
  - Its `session()` helper inserts `fixture_stream_settings (overlay_delay_ms, overlay_template)` at `:128-131` for any
    case that passes `settings`.
  - So after T7's migration, the delay cases `:2250-2264` (T7b's subject) and the template cases `:2295-2315`
    ("test 10") all fail at that insert.
  - `:2212-2221` reads the session's `theme_id`.
- `server/usecases/__tests__/stream-codes.test.ts:54` (`NO_PREFS` with `overlayTemplate`, `overlayDelayMs`).
- `app/api/v1/fixtures/[id]/stream-code/__tests__/routes.test.ts`:
  - `:67`: `NO_PREFS`;
  - `:214`: the refine message;
  - `:265-287`: reads both settings columns, plus the delay PUT cases.
- `server/api-v1/__tests__/stream-contract.test.ts:242-244` (`CreateStreamSession.themeId`, which T7 removes).
- `server/usecases/__tests__/capture-court.test.ts:282,655` (`CommonSession.themeId`).
- `components/v2/__tests__/fixture-console-authority-band.test.tsx:213` (`clubStyle`).
- In files T7 already edits:
  - `components/v2/__tests__/fixture-stream-panel.test.tsx:3429-3450,5842-5852,6002`: Go live's `themeId` and
    `ScoreLiveSummary`'s `themeId`, outside the ranges L1493-1494 lists;
  - `server/usecases/__tests__/capture-get.test.ts:327,432-436`, which writes the session's `theme_id`. T7 Step 1
    names this file only for its `style=` case.

The zero-hit sweep would surface them, but that backstop is itself broken (I5-5).

Fix: add each file to the task that breaks it, with its new expectation.
- The helper's insert is split per column. T7 drops `overlay_template` from it and deletes test 10 and `:2295`'s sweep.
- T7b deletes the settings-delay cases. It keeps one case, "a composed session copies `RELAY_OVERLAY_DELAY_DEFAULT_MS`",
  with the expected value imported from config.

**I5-5. T7 Step 3's zero-hit sweep cannot reach zero.** (L1531-1535)

- **`resolveTemplate` also names the competition-template resolver**: `server/templates/resolve.ts:45`,
  `components/v2/template-gallery.tsx:42,295,447`, `server/usecases/templates.ts:63,108`, `lib/template-choice.ts:58`
  and its test.
- **`themeId`**:
  - The kept relay contract has `docs/contracts/relay-job.v1.json:38,168` and the fixtures
    `docs/contracts/fixtures/relay-job.v1/*.json:5`, one of them `"themeId": "bug"`.
  - The generator has `scripts/gen-relay-contracts.ts:50`.
  - `RelayJobSession.themeId` (`server/api-v1/schemas/streaming.ts:763`) and `StreamSessionCurrent.overlay.themeId`
    (`:148`) are both kept.
  - `e2e/mobile/match-surfaces.spec.ts:462`.
  - None of these is the excepted "`themeId: null` field".
- **`stream-club`** matches files T7 keeps: `server/stream-club-score.ts` and, if the card keeps its name,
  `components/v2/stream-club-score.tsx` and its import.

A builder held to "zero hits" either fails the step or edits the competition-template feature or the cross-repo
contract. The contract is the seazn-hosted session's: T7b says "Do NOT touch relay-job.v1".

Fix:
- Anchor the overlay terms: `template-registry`, `resolveTemplate(` only under `components/overlay` and `stream`
  files, `stream-template-picker`.
- List the allowed hits by file:line, counted: the contract and its generator, `:148`, `:763`, `match-surfaces:462`,
  and the kept club-score files.
- Require the scanned-file count to be > 0 (anti-vacuity).

**I5-6. The club page departs from the owner-approved mock in data and copy, unflagged.** (L210-215, L1431-1432,
L1449-1454, L1456-1464)

- **Sponsors.** The mock's club page draws sample sponsors (Northstar, Kestrel Tyres, Bluemill, Orchard Cafe) under the
  note "A sample match with sample sponsors. Your matches show their own." (mock §4, text at its 1280, 768 and 320
  frames; the key `streaming.club.preview.sample` in §6).
  - The plan reads the org's real on-stream sponsors org-wide instead (L1453-1454), and shows the sponsors hint there.
  - `streaming.club.preview.sample` is missing from T7's New strings (L1456-1457), although L213-215 says the mock's
    strings "are used as written".
- **`streaming.club.sub`.** Mock §6 "Value changes" rewords it to "How the score looks on your video. Each sport has its
  own design.", shown on the club page in §4. The plan deletes the key (L1461).

Fix:
- Follow the mock: sample sponsors from the same sample-match source, `streaming.club.preview.sample` added in 4
  locales, `streaming.club.sub` re-valued, with no sponsors hint on the club page.
- Or put the org's-sponsors variant to the owner as a recommendation.
- Add a club-page test: the sample note is present and the sponsors hint absent; the match panel is the reverse.

**I5-7. T7 and T7b are assigned Sonnet, but drop data and change API contracts.** (L1417, L1563)

- T7 drops three columns. It also removes `themeId` and `overlayTemplate` from strict v1 schemas (`streaming.ts:85`,
  `:264-279`, `:292-319`), regenerates OpenAPI and changes the session create.
- T7b drops a column and a table. It also removes the `stream-defaults` route, `OverlayDelayOverrideMs` and
  `CreateStreamSession.overlayDelayMs`, and rewrites the session-create rule.
- The brief's rule is Opus for contracts, data drops and sponsors, and Sonnet for CSS and mocks.

Fix:
- T7b: `implementer` / `reviewer`.
- T7: `implementer` / `reviewer`. Or split it into T7-data (migration, schemas, OpenAPI, server; Opus) and T7-ui (the
  card, strings, panel and page; `implementer-sonnet`, `frontend-design`, reviewed by `reviewer`).
- T5b (a wire contract) is m5-10.
- No `model:` override, as the conventions say (L313).

### Minor

- **m5-1 (pins moved again).** Stage A has two commits past round 6's pin (`f5c649d65b`, `547ae7a288`). At HEAD:
  - Transport: `:121` → `:124`, `:128-140` → `:131-143`, `:152-157` → `:155-160`, `:153` → `:156`, `:155` → `:158`.
  - Keeper: `:56-58` → `:59`.
  - `capture-phone.ts:599` → `:608`.
  - The Stage A worktree also has uncommitted edits to `server/relay/config.ts` and `fly-client.ts`.

  Have T2 Step 0 print `git log -1 --format=%h` of `main` and re-pin from it. "Re-pin by opening" already covers the
  rest.
- **m5-2 (Step 5a's guards, L818-832).**
  - The call-site sweep has no row for the refunded webhook (`sponsors.ts:1358`), a dispute branch
    (`bustPublicSponsors`, `:1611`) or the organiser refund (`:1295`), so deleting any of those calls stays green. Add
    the rows; the count becomes 12, or 13 with I5-2's row.
  - No mutant drops the liveness filter. Add one: the scheduled-fixture case must die.
  - "Awaited where the site awaits" departs from the analogue, which is fire-and-forget (`void publishFixtureUpdate`,
    `server/usecases/scoring.ts:542`, `void-lines.ts:166`). It puts a query plus up to `BROADCAST_TIMEOUT_MS` (3 s,
    `lib/realtime.ts:43`) on every organiser sponsor write. Use `deferred(...)` or `void`.
  - `broadcast` never throws (`lib/realtime.ts:93-125`), so make the never-rejects case "the fixtures query throws".
- **m5-3.** `stream.scene.final` is read by `components/overlay/overlay-scenes.ts:26`, so the grep gate at L1459
  keeps it. The mock deletes it (§6) because the chip is now "Stream ended". Say that `OVERLAY_SCENES`' `final` label
  becomes `stream.scene.ended`, and then delete the key.
- **m5-4.** L214 cites the mock's strings as "§5". They are §6. L1446-1447's "242 px at 320, 312 at 390 … (mock
  §2–3)" are not the mock's figures, which are "336px at 390 and 266px at 320". Measure the frame against the card's
  width rather than typed numbers. The 560 px figure is correct.
- **m5-5.** The card needs `OverlayPreview` (`components/overlay/overlay-preview.tsx:21-36`) to take a `host` (for
  `sceneBackdrop` and `reconnectingFeed`) and a Break sponsor item. Today it has `scene` and `moment` only. Add the
  file and its test to T7's Files.
- **m5-6.** L1500's `overlay-compositor.spec.ts:987-998` "(`openScoreRow`, deleted)" also covers `sessionModeOf`
  (`:996-998`), which `:1385` still uses. Delete `:987-994`. Keep `sessionModeOf`, minus `theme_id`.
- **m5-7.** T7's migration test pairs the drop with "`fixture_stream_settings.overlay_delay_ms` is still there"
  (L1515-1516), and T7b's migration makes that red. Name the rewrite in T7b Step 1. Also, after T7b,
  `start.ts`'s `left join fixture_stream_settings st` (`:561`) is dead; drop it.
- **m5-8.** L69-72 says F15 and F17 are "owed to §10". The spec carries both at `2377b27365`. Update the line, and the
  PR body's list to F1–F17 (L1720).
- **m5-9.** T7b Step 0b (L1572-1573) reads stg and prod. A builder needs the method: which connection, read-only
  role, and the two queries. Name it, or move it to the orchestrator (stg and prod reads are standing-OK for the owner,
  not necessarily for a subagent).
- **m5-10.** T5b (L1158) is `implementer-sonnet` on a wire contract (`OverlayLiveData.serve`, the OpenAPI summary).
  The brief says Opus for contracts. The reviewer is already `reviewer`.
- **m5-11.** T7's API list includes `streaming.ts:763` (`RelayJobSession.themeId`), which is the kept contract. Mark
  it "doc comment only, shape unchanged", or drop it from the list.
- **m5-12.** L1496-1497's grep `editor:\|courtEditor\|overlayDelayDefaultMs\|clubStyle` hits 57 files at
  `547ae7a288`, mostly `prose-editor`, `lineup-editor` and stage-rules. Anchor it to `editor: scoreEditor` and the
  other three.
- **m5-13.** `e2e/walkthrough/scorepad-v3-football-shared-clock.spec.ts:40-46,79-82` (budget `OVERLAY_MS`
  `:83`) says "the overlay polls every 15 s". On the shared Pro org the keyless page joins the bridge, so it should
  still pass, but the premise is false (AGENTS.md class 4). Ledger it.
- **m5-14.** T2's Files line (L687-689) omits `walkthrough/sponsor-stream-matrix.spec.ts`, which Step 0b (L643-647)
  and Step 6 change. Add it, and I5-2's spec.

---

## 4. Gap hunt (beyond the diff)

- **Other subscribers on the same channel** (I5-3). A new producer on `fixture:<id>` reaches the scorer pads and the
  match centre, not only the overlay.
- **A sponsor write outside the roster's cache-bust path** (I5-2). `putStreamSettings` never calls
  `expirePublicSponsors`, because the public page does not read it, so a nudge hung on that function misses it.
- **Browser stream semantics** (I5-1). "Refuse, then restore" is not a recoverable state for `EventSource`.
- **A zero-hit sweep on a generic name** (I5-5). `resolveTemplate` is two unrelated functions in this repo.
- Below the bar, noted only (owner: skip rare cases):
  - A billing plan change mid-stream (J4's downgrade) changes the plan's tiers with no nudge. J4 asserts the carousel
    only after archive and unarchive, which are nudged.
  - Status writes outside scoring publish nothing: `usecases/joint-winners.ts:110`, `quick-match-skip.ts:110`,
    `stages/bracket-seats.ts:379,520,532`.
- Checked and clean:
  - Every production reader of the dropped columns.
  - The session create still writes `overlay_delay_ms`.
  - `org_stream_defaults` holds nothing else.
  - No e2e or seed inserts `theme_id` outside the listed files (`scripts/smoke/suites/seaznHosted.ts:328` and
    `sponsors.ts:67` name neither column).
  - Help and blog have no hits for the retired copy (`apps/web/content`, grep clean).
  - The I-4 mint seam.
  - The R20 core/design split.

## 5. The four questions (this round)

1. **Second call.**
   - Covered: a re-mint and a replacement carry `relay` (I-4); a second Go live after T7b copies the fixed default;
     each chip click redraws one frame.
   - Gaps:
     - a second connect after a refused one never happens on the bridge (I5-1);
     - each repeated sponsor edit re-reads every subscriber of every live fixture (I5-3).
2. **Empty input.**
   - Covered:
     - an org with no live fixture makes no broadcast and returns 0;
     - a club with one sport gets no switch;
     - no on-stream sponsor gives the `noSponsors` hint and no Break sponsor;
     - a fixture with no settings row gets the default.
   - Gap: the club page with the org's empty roster shows a hint, where the mock shows sample sponsors (I5-6).
3. **After a withdrawal or a void.**
   - Covered: archive, delete, deal end, write-off, the sweep's expiry, and refund through `expirePublicSponsors`; an
     ended session stops being nudged.
   - Gaps:
     - the rotation switched off is not nudged (I5-2);
     - the refunded webhook and the dispute branches have no test row (m5-2).
4. **Another sport.**
   - Covered: every sport × 6 chips, counted; the nudge and the delay are sport-agnostic, with the court/match
     differential on the delay; `sponsor-stream-matrix` is single-sport with its reason stated.
   - Gap: the legacy bug draws Break and the scenes for the ten non-cricket sports, where the mock showed dashed
     stand-ins for football's four scenes. That is a review stand-in, "not something to build", so this is a
     sanctioned difference.

## 6. Dispatch readiness

**Nothing can start now.** Every task starts from a `main` that has Stage A (Prerequisites, L31-36), and Stage A has
not merged:
- `feat/stage-a-phone-overlay` is at `547ae7a288`, is not an ancestor of `origin/main` `7dbf63488e`, and has no remote
  branch.
- Its worktree has uncommitted edits.

Stage A carries `V563`, so T4's migration takes ≥ V564, T7's the next, and T7b's the one after (L58-61, read at the
time). All tasks run sequentially (L233).

| Task | Agent in plan | Per the brief | Can start | Before dispatch |
|---|---|---|---|---|
| T1 | `implementer` / `reviewer` | ok | after Stage A merges | none (untouched by this round) |
| T2 | `implementer` / `reviewer` | ok | after T1, its Step 0 grep (passes at `547ae7a288`) and the Step 0a hand-back | fix I5-1, I5-2, I5-3, m5-2, m5-14 |
| T3 | `implementer` / `reviewer` | ok | after T2 | none |
| T4 | `implementer` / `reviewer` | ok | after T3 and its Step 0 hand-back | none |
| T5 | `implementer` / `reviewer` | ok | after T4 | none |
| T5b | `implementer-sonnet` / `reviewer` | Opus (contract) | after T5 | m5-10 |
| T6a | `implementer-sonnet` / `reviewer-sonnet` | ok (CSS, mock) | after T5b | none |
| T6b | `implementer-sonnet` / `reviewer-sonnet` | ok | after T6a | none |
| T7 | `implementer-sonnet` / `reviewer-sonnet` | Opus (data drop, contract), or split | after T6b and its Step 0 hand-back | I5-4, I5-5, I5-6, I5-7, m5-3 to m5-6, m5-11, m5-12 |
| T7b | `implementer-sonnet` / `reviewer-sonnet` | Opus | after T7, its Step 0 hand-back and Step 0b counts | I5-4, I5-7, m5-7, m5-9 |
| T8 | `implementer-sonnet` / `reviewer-sonnet` | ok (`/admin`, 1280) | after T7b | none |
| T9 | `implementer-sonnet` / `reviewer` | ok | after T8; Step 7 after the PR's stg deploy | I5-2's spec in the ledger |
| Final | `reviewer` | ok | after T9 | none |

Steps a builder cannot run as written:
- T2 Step 0b's sweep count ("16 files", really 44; misses `POLL_WAIT_MS`; I5-2).
- T2 Step 6's E0 rejoin (I5-1).
- T7 Step 3's zero-hit sweep (I5-5).
- T7's grep gate on `stream.scene.final` (m5-3).
- T7b Step 0b's prod and stg read (m5-9).

## 7. Pins checked

**112 pins checked at Stage A `547ae7a288` (e2e at `f99e984461`, identical), mock `smp29f02`, and the Next docs.**

Correct:

| Area | Pins |
|---|---|
| Session create | `stream-sessions/start.ts:13,186,248,251,270,447-449,526-534,545-552,562`; `job-facts.ts:6,35,79`; `current.ts:109`; `session-row.ts:14,36`; `server/relay/config.ts:285,291,294` |
| Capture | `capture-phone.ts:23,120-157,194,200,217,279`; `capture-court.ts:97,195-197,258` |
| Settings | `stream-codes.ts:479-497,584-600,601-616,632-636`; `org-stream-defaults.ts:18-45`; `lib/stream-settings.ts` symbols |
| Schemas | `api-v1/schemas/streaming.ts:73-89,85,145-148,263-284,287-327,755-779,763` |
| Migrations | `V462:40,41`; `V558:23-30`; `V410:119,120` |
| UI | `panel.tsx:115,145-169,172-176,186-216,217-300,397-399,507-517`; `phone-tab-body.tsx:5,576-580,944`; `streaming/page.tsx:28-30,105-111,126-136` |
| Strings | `ui.json:1880-1890,7359-7364,7570-7598`; `public.json:792` ×4 locales; `overlay-slate.tsx:327-332` |
| Sponsors | `sponsors.ts:189-191,196-202,269,352,431,465,482,523,1081,1295,1358,561`; `sponsor-deals.ts:208,358,459,771-777`; `server/overlay/load.ts:78-79,325` |
| Realtime and lifecycle | `lib/realtime.ts:78,93,127,166-168`; `relay/domain/session.ts:21`; `lib/fixture-status.ts:11` |
| Transport | `overlay-live-transport.ts:23,45-49,52,54-55,57-87,66-67` |
| 4b token code | `overlay-token-life.ts:7,10`; `overlay-live-token.test.tsx:15,49` |
| e2e | `stream-overlay.spec.ts` (32 lines, 718–2271); `overlay-compositor.spec.ts:45,598,615,621,625,627,632,693,703,718,737,738,748,749,755,787,1164,1180,1469`; `sponsor-stream-matrix.spec.ts:101-103,633,639,717,724,793,825,890,894` |
| Other | `gallery-snapshots.ts:283-299`; `streaming.md:714-716` |

Drifted at Stage A HEAD (m5-1):
- `overlay-live-transport.ts:121`, `:128-140`, `:152-157`, `:153`, `:155`;
- `overlay-token-keeper.ts:56-58`;
- `capture-phone.ts:599`.

Right range, wrong reading: `overlay-compositor.spec.ts:987-998`, which includes `sessionModeOf` (m5-6).

False count: the e2e sweep's "16 files" is 44 (I5-2).

## Verdict

**Needs fixes.** Review-4 is fully closed and no production reader of a dropped column is missed. Before dispatch:
- T2 would ship an E0 that cannot rejoin (I5-1), a sponsor switch that never reaches an open overlay (I5-2), and an
  unstated fan-out to every pad and spectator (I5-3).
- T7 and T7b would ship a broken sweep and red DB-gated tests (I5-4, I5-5), a club page that departs from the approved
  mock (I5-6), and data drops on Sonnet (I5-7).

T1 is unaffected and can go as soon as Stage A merges. Fix I5-1, I5-2 and I5-3 before T2, and I5-4 to I5-7 before T7.
