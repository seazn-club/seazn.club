# Plan limits, Event Pass, Enterprise removal and streaming credits: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Revision 1 (2026-12-06, before any build):** two owner requirements relayed by the coordinator. (1) The plan follows the `codebase-design` skill, the `frontend-design` skill and standard engineering practice: see **Architecture**, the engineering lines in **Global Constraints**, and the design direction in every UI task. (2) Every task names its agent types and models: the **Agents** line under each title and the **Agents and seats** table.
>
> **Revision 2 (2026-12-06):** the owner's answers to Q1–Q6 and the Opus approvals, in **Owner rulings**. Where a ruling differs from the design, the ruling wins. Q4 is the main case: free streaming on the pass covers every own channel, not only YouTube. A new owner requirement was added: the Seazn badge and watermark stay on every surface that shows them today (task E1b).
>
> **Revision 3 (2026-12-06):** the Fable plan review (verdict "Ready after fixes"; summary at `.superpowers/sdd/plan-limits/plan-review-fable-2026-12-06.md` in the main checkout), folded in whole.
> - **Superseded by the "PR split" section: the work ships as six PRs, and where this plan says "PR 2" for the contract (batch G), read PR 6.** The review had made it **two PRs**. PR 1 is batches A–F and carries an **expand-only** V577. PR 2 is batch G, the contract.
> - Prod syncs Stripe **after** deploy. The pass checkout gains a price-drift guard (A4).
> - The pass-credit buckets carry no foreign key (C3).
> - The clock-start predicate is one SQL function, run on every append (C2).
> - Changes from review findings I1–I15 and minors m1–m13, each at its task. I1, I2, I9 and m13 apply the coordinator's recommendations and are marked **"owner ruling 12-06 (confirmed)"**.

> **Revision 4 (2026-12-06):** two coordinator amendments.
> - The I1 grandfather rule is refined (still confirmed 12-06). An existing pass whose competition already has play starts its clock at deploy. One with no play waits for its first match, like a new pass. For both, the 90-day safety stop counts from deploy, not purchase (C2 §4b, test 10; census C9).
> - Each minor m1–m13 was re-checked against the review's full text:
>   - m2: no `event_pass` chess-rate row.
>   - m5: the lock audit includes `start.ts:464`.
>   - m6: a live-pass rollover test, a second mutation, and pre-V577 grants staying in `pack`.
>   - m7: the C2 expectations come from the design's figures.
>   - m8: the E1a seed key.
>   - m9: the default-destination cite.
>   - m10: the sources for the typed phrases.
>   - m11: the mobile specs run once per UI batch gate.
>   - m12: the deploy SELECTs cover every changed row.

**Goal:** the plan figures change as follows.
- Community gets tighter limits and more Seazn credits.
- Pro and a single Event Pass get the 2026-12-06 figures.
- Enterprise disappears.
- Streaming is charged per path: OBS free, own-channel streams free on a live pass, Seazn-hosted one credit. A courts-at-once limit applies.
- Every figure is read from one place, and every sellable thing has an off switch.

**Architecture:** the main parts are below; the full module table is in **Architecture**.
- **Figures** stay in `plan_entitlements`. They are read through the two interfaces that already exist: `getLimit`/`hasFeature` per organisation, and `loadPricingMatrix` per plan.
- **Prices** stay in `config/stripe-plans.json` and the Seazn-credit pack table.
- **On sale:** one switch registry decides what is on sale.
- **Migrations:** schema and data change in two migrations. PR 1's V577 only adds and repoints, so the app version still running in prod keeps working while the new one builds. PR 2's contract migration drops what PR 1 replaced.
- **Pass end and clock start:** each is ONE SQL function.
- **Stream cost:** ONE lookup table. The cost is decided at start and stored on the session.

**Tech stack:**
- Next.js 16: read `node_modules/next/dist/docs/` before touching a route.
- TypeScript 7, Node 26.
- Postgres + Flyway, `postgres.js`.
- Vitest (node environment); Playwright (CI dispatch only); `scripts/smoke/`.
- Stripe **sandbox** in tests only (fakes). No task runs a sandbox sync from the branch (I12).

**Spec:** `docs/superpowers/specs/2026-12-06-plan-limits-and-streaming-credits-design.md` (binding, amended by **Owner rulings**).
- Inputs, in the main checkout: `.superpowers/sdd/plan-limits-repin-2026-12-06.md` and `.superpowers/sdd/credits-economics-2026-12-06.md`.
- The 2026-11-22 plan is superseded.

**Tree pinned:** `feat/plan-limits-recut` = `origin/main` `d2fd0c489b` + the design commit.
- Every `file:line` below was read at that tree; revision 3's new cites were re-verified there on 2026-12-06.
- **Re-pin before editing.**

---

## Global Constraints

**Figures (design §2, §6; owner rulings):**
- **Community:**
  - entrants per division **32**; divisions per competition **4**; active competitions **2**; saved teams **16** (`teams.max`, org-wide; team entrants do not count)
  - advanced formats off
  - card fee **5%**
  - AI credits **3 / month**; Seazn credits **5 / month**
  - courts streaming at once **1**
- **Pro:**
  - price unchanged
  - entrants per division = format max (**NULL** in `plan_entitlements`); divisions **15**; active competitions unlimited; saved teams **100**
  - advanced formats on
  - card fee **3%**
  - AI credits **8 / month**; Seazn credits **20 / month per organisation**
  - courts at once **4**
- **Event Pass** (one-off, one rung):
  - price **$29.99 / €27.99 / £24.99 / ₹1,499**
  - entrants = format max (NULL); divisions **25**; active competitions and teams = the plan's
  - advanced formats on
  - card fee **2.5%**
  - AI credits **10** and Seazn credits **10**, both expiring with the pass
  - courts at once **8**
  - streams to the organiser's own channel are **free** while the pass applies: YouTube, Facebook, Twitch, Kick, custom RTMP (Q4)
- **Event Pass clock:**
  - Starts at the first match: the first qualifying event in any division, scored or started.
  - Ends at `least(clock start + 30 days, safety stop)`. The safety stop is purchase + 90 days, so a first match on day 75 gets 15 days (Q2).
  - Passes that exist at deploy are grandfathered (I1, refined, pending):
    - with play already recorded, the clock starts at deploy
    - with none, it starts at the first match, like a new pass
    - their 90-day safety stop counts from deploy, not from purchase
- **At expiry nothing stops mid-event:**
  - existing entrants stay, and nobody new is added above 32
  - the fee returns to 5% for unlocked competitions; a locked competition keeps its rate (Q3)
  - unused pass credits expire
  - a competition with a started, unfinished division keeps its place outside the active-competition count (I2, pending)
- **Streams:**
  - OBS: free on every plan.
  - Phone → own channel: 1 credit / match, free on a live pass (Q4). On the pass, only Seazn-hosted uses credits.
  - Seazn-hosted: 1 credit / match on every plan.
  - One credit = one match of at most `MAX_DURATION_MINUTES` (`server/relay/config.ts:73`, 180). Restart rules are unchanged.
  - Courts at once counts phone and Seazn-hosted sessions, never OBS, and also counts free pass streams.
- **Seazn-credit packs (1 / 5 / 20):**
  - USD **$1.99 / $8.99 / $29.99**
  - GBP **£1.79 / £7.49 / £24.99**
  - EUR **€1.99 / €8.49 / €27.99**
  - INR **₹99 / ₹449 / ₹1,499**
  - Credits bought at the old price stay valid.
- **Online chess:** **2 credits per 16 players, 4 with cameras**. A package keeps the rate it was priced at until it is changed (I6).
- **Fee lock:** a competition keeps its locked fee; the lock rule is unchanged.
- **Not in scope:** a plan-based match limit; a competition-wide entrant cap.

**Single source of truth (design §1b + engineering practice):**
- **One home per figure.** No figure is typed into product code, copy, help, blog, emails or Stripe product descriptions.
  - `plan_entitlements`: plan figures, including `streaming.credits.monthly`, `streaming.own_channel_free`, `streaming.courts_at_once.max`, `online_chess.credits_per_16` and `registration.fee_bps`.
  - `config/stripe-plans.json`: Pro, pass and AI-pack prices.
  - `lib/stream-credit-packs.ts`: Seazn-credit pack prices.
  - `config/on-sale.json`: switches.
  - `MAX_DURATION_MINUTES`: the per-credit match length.
- **Tests read the same sources.** Expected values come from `getLimit`, `loadPricingMatrix`, `stripePlans`, `STREAM_CREDIT_PACKS`, or a direct SQL read of `plan_entitlements`; they are never retyped.
  - A test never takes its expectation from the function under test (m7).
  - A design figure appears in a test only as a rulebook row, once, labelled "design §n".
- **Switches by kind.** A switch gates **new** sales and offers only, never what a customer already bought; a session opened while on sale is fulfilled after the switch goes off (I10).
  - A sale switch (Event Pass, each credit pack, Seazn-hosted) is a `config/on-sale.json` boolean.
  - Own-channel free on the pass is the `event_pass` row of `streaming.own_channel_free`.
  - Turning the court limit off means a NULL `streaming.courts_at_once.max`.
- **Who flips what.** A global figure or switch is a reviewed migration or config change. Per-organisation exceptions stay `org_entitlement_overrides` via /admin, and each writes its `staff_audit_log` row. There is no customer "request more" button.

**Engineering practice:**
- **Pure rules.** Pricing and limit rules are pure functions in `lib/` or `server/relay/domain/` with no I/O, tested apart from the database. The usecase reads; the rule decides.
- **Fail closed on an unread plan.** Where a number is owed (fee, chess rate, courts limit), a missing or unreadable row refuses by name. It never prices at 0, never falls back silently, and never admits unlimited by accident.
  - `NULL` = unlimited is an explicit catalogue value only on caps.
  - On the fee, NULL, missing or ≤ 0 all refuse `fee_rate_unread` (I4c).
- **Idempotent money writes.** Every ledger write carries its existing idempotency key or anchor. A webhook replay, a retried start and a second call write nothing new.
- **Never mid-event.** No change here may refuse an action on a running division or a running stream that was allowed before it.
- **Pool nesting.** Every `getLimit`/`hasFeature`/`frozenCompetitionIds` call runs **before** `withTenant`/`sql.begin`, never inside (`entitlement-freeze.ts:356-366`).
- **Server file sizes.** Read `apps/web/src/server/MODULARIZATION.md` first.
  - `server/usecases/entrants.ts` is **exactly 1,500 lines**: net zero lines.
  - `server/usecases/registration-submit.ts` (1,726 lines) is over the limit and B1 must edit it. B1 Step 0 first splits it verbatim, behind an identical barrel, in its own behaviour-neutral commit.
  - `lib/billing.ts` (1,659) and `lib/credits.ts` (1,688) may only shrink, except `lib/credits.ts` ≤ +15 net (C3).
  - New code goes in new modules.
- **Two PRs, expand then contract (C1, pending).** During `prod.yml`'s migrate → build → deploy window, the old app runs against the new schema.
  - **PR 1 (batches A–F):** one migration, `db/migration/deltas/V577__plan_limits_and_streaming_credits.sql`, amended inside the branch (never corrected forward). It only ADDS columns, rows and functions, REPOINTS rows, widens CHECKs and re-issues functions with the same signature. It drops and renames nothing.
  - **PR 2 (batch G):** the contract migration. It ships only after prod has run PR 1's app for at least 24 hours.
  - **Migration number:** re-check it at build (`git ls-tree -r origin/<every branch> db/migration/deltas`). V577 was free on every origin branch at `d2fd0c489b`. The W7a PR B plan also queues for it; whichever merges second renumbers.
- **Migration tests find files by suffix** (`*__plan_limits_and_streaming_credits.sql`), never by V-number, so a renumber breaks no test (m3).
  - One harness, `apps/web/src/server/__tests__/_v577-harness.ts`, applies up to the previous migration on a scratch schema, seeds, then applies V577. It is modelled on `server/__tests__/cron-gate-migration.test.ts`, built in A2a, and reused by C2, D4 and E2.
- **Seeds create real parent rows** (org, competition, `competition_passes`, subscription) through the existing rigs. No test disables a foreign key or inserts an orphan (m8).
- **Stripe:**
  - Tasks use fakes shaped like Stripe objects and never run `stripe:sync`.
  - All price amount edits land in ONE commit, the last before merge (D5) (I12).
  - After merge, `stg.yml` syncs the sandbox and `prod.yml` syncs live after the tag deploy (A4).
  - Hand archives are the only manual Stripe work (see **Deploy**).

**House rules (every task):**
- **`docs/superpowers/TEST-STRATEGY.md`:** list state transitions and the empty case. Test a second call, an empty input, after a withdrawal or void, and another sport. Every sweep prints its count, and zero is a failure. Mutate the guard you added once and record the killer.
- **Owner rules:**
  - No entitlement pin tests; test the doors.
  - A removed thing gets **no** absence test, refusal test or zero-hit grep acceptance clause. That covers the L rung, size-pack sales, Enterprise, `pass_applies` and the pass→Pro credit.
  - Edit or delete the tests that read a removed thing; test its replacement only. A grep to FIND the work, run once before editing, is fine.
- **All four test types where they apply:** unit, e2e, smoke, regression.
- **e2e:** agents **never run Playwright locally**.
  - Each task lists its spec files, and the orchestrator dispatches them: `gh workflow run e2e.yml --ref feat/plan-limits-recut -f specs="<files>"`.
  - The 19 `e2e/mobile/*.spec.ts` files (`ls apps/web/e2e/mobile/*.spec.ts` at the pin) are dispatched **once per UI batch gate** (B, D, F), listed explicitly, and never from a task: `-f specs=` is never a sweep (AGENTS.md). The gate checks that the run reports the same file count (m11).
  - ONE full CI e2e runs before merge.
- **No full local runs.** Never run the full vitest suite, full tsc or full e2e locally. Builds only go through `seazn-env`, never a bare `next build`.
- **Copy:**
  - Every new or changed user-facing string goes in all 4 locales (`dictionaries/{en,es,fr,nl}`), then `npm run i18n:gen-keys`.
  - Count copy uses plural keys (`.one` / `.other`) (m5).
  - Help and blog are English only. Credits are "Seazn credits".
- **UI:**
  - Required reading: the `frontend-design` skill. House theme and existing components first; mobile-first.
  - Screenshots at **320, 768, 1280**, with no horizontal page scroll; `/admin` at **1280 only**.
  - Take shots via `next dev` (one build at a time), show them for sign-off on the local server `:8765`, and never commit them.
  - Show 2 options on `:8765` before building any NEW placement.
- **Docs follow the product.** Help, blog and marketing change in the same PR (`.claude/skills/docs-follow-product/SKILL.md`, sections B, C, E).
- **Before every commit:** after the regen commit, `npm run openapi:gen && git status --porcelain` must print nothing.
- **Commit trailer:** `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (or the harness reminder's line, if it differs).

---

## Owner rulings (2026-12-06)

| # | Ruling | Where it lands |
|---|---|---|
| Q1 | The Event Pass price does **not** count toward Pro (approved with the design). | C5 removes the credit-toward-Pro path. It keeps only the refund-reversal half, and only if the census finds redemptions (I5). |
| Q2 | The 90-day stop stays: `least(clock + 30 d, purchase + 90 d)`. A first match on day 75 gets 15 days. | C2 pins it: day 89 applies, day 91 does not. |
| Q3 | A competition that locked 2.5% during the pass keeps it after expiry (fee lock unchanged). | A2a lock test; C4 sequence. |
| Q4 | Free streaming on the pass covers **any own-channel destination**; only Seazn-hosted uses credits. "YouTube-free" is renamed "own-channel free" (key `streaming.own_channel_free`). | A1, D1, D3, F1. |
| Q5 | Badge removal (`dashboard.branding`) is staff-granted per organisation, like `api.write`; no plan grants it. **Requirement:** the Seazn badge and watermark still appear everywhere they appear today. | E1b. |
| Q6 | An organisation over the new limits gets a staff override, so its existing events are untouched. New limits apply to new competitions. | A0 → A1 Step 0 → deploy step 2, with audit rows. |
| Opus | Accepted as written: A2, C2, C3, C5, D1, D4, D5, E2 and the final review. Review I15 moves D5's seat to D2, adds E1a, and adds an Opus review at the Batch C gate. A2 is split; Opus sits on A2a. | **Agents and seats**. |
| C1 | **Owner ruling 12-06 confirmed 12-06.** TWO PRs: PR 1 has an expand-only V577 with dual-write; PR 2 is the contract (batch G), shipped after prod runs PR 1. | Global Constraints; batch G. |
| I1 | **Owner ruling 12-06 confirmed 12-06 (refined 12-06).** Grandfather every pass that exists at V577 and applies today. If its competition already has a qualifying play event, the clock starts at deploy. If it has no play yet, the clock stays NULL and starts at the first match, the same as a new pass. For these passes the 90-day safety stop counts from deploy, not purchase, so an old purchase date cannot end a pass at once. A pass that does not apply today (competition completed, archived, or ended more than 7 days ago; `V343`) stays ended. | C2 §4b backfill, test 10; A0 C9. |
| I2 | **Owner ruling 12-06 confirmed 12-06.** A competition leaves the active count only while its pass is live OR it has a started, unfinished division. This closes defect #347's permanent free slot. | C2; C4. |
| I9 | **Owner ruling 12-06 confirmed 12-06.** The 80% line shows the saving over the REMAINING unpaid places only, and no figure when the fee is locked. Copy covers `max === null`. | B4. |
| m13 | **Owner ruling 12-06 confirmed 12-06.** No code. Staff email the Pro payers about 2% → 3% before deploy. | **Deploy** step 3. |

---

## PR split (owner ruling 2026-12-06)

The build ships as SIX sequential PRs. Each branches from main after the previous one merges, takes its own migration number (V577 for PR 1, then the next free number at build time), gets its own whole-PR review and ONE full CI e2e run before merge, and deploys to stg on merge. There is ONE prod release, after PR 5. The tag push is the owner go.

| PR | Tasks | Ships |
|---|---|---|
| 1. One source of figures | A0–A4, F1–F6 | figures, fee basis points, on-sale switches, sync after deploy; every surface reads the data (the A1 copy reds clear here) |
| 2. Limits and prompts | B1–B4 | entrant cap at every door, builder line, 80% and at-cap prompts |
| 3. Event Pass | C1–C5 | one rung, first-match clock, 90-day stop, expiry, pass credits, refunds, no Pro credit |
| 4. Streaming and chess | D1–D5 | cost per path, courts at once, per-match destination, Seazn-hosted option, chess 2/4, packs |
| 5. Enterprise removal | E1a–E3b | staff-granted api.write and badge removal, badge kept everywhere, Enterprise repoint with overrides |
| 6. Contract | G1–G2 | drops the expand-only leftovers, after prod has run PR 5 |

The F tasks in PR 1 make surfaces READ the catalogue. Copy that exists only for a later PR's feature (the pass hero for C, the streaming menu for D, Enterprise strings for E) moves with that PR. Each task in C, D and E owns the surface edits for its own feature.

## Review Focus (the five likeliest uncovered failures; each is pinned in its owning task)

1. **A figure still typed somewhere.**
   - Examples: a pack price, the pass price, `1 · 5 · 20`, "3 hours", "about a coffee", "60 on Enterprise", or an old cap left in a dictionary, help page, blog post, email or Stripe description.
   - Expected: every figure a person reads is interpolated from its source.
   - *Pinned:* the F5 sweep built from the sources (count > 0); F6 for e2e and smoke pins.
2. **A sale path open after a switch-off, or charging an amount nobody quoted.**
   - Examples: the menu hides the pass but a door still sells it; or the live Stripe price has moved before the app that quotes it.
   - Expected: every door refuses an off-sale id; a checkout whose live price ≠ the table is refused before a session exists; Stripe syncs only after the new app deploys.
   - *Pinned:* the A3 door sweep; the A4 drift guard and workflow-order test.
3. **The pass clock started by something that is not a match.**
   - Examples: a withdrawal's cascade forfeit or expunge arriving as event 1; a note before play that the `lastSeq === 0` gate missed; a pass with no match ever; a pass that exists on deploy day.
   - Expected: only a qualifying event starts the clock, on whichever append first carries one. No match ⇒ the safety stop ends it. On deploy day:
     - an existing pass with play runs 30 days from deploy
     - one without play waits for its first match
     - no old purchase date stops either at once
   - *Pinned:* C2 tests 1, 4, 5, 10 and 11.
4. **Concurrency counted across organisations on one bill**, or a court's outgoing session counted against its own next match.
   - Expected: the limit is per organisation, and a court link moving on is never refused at the limit.
   - *Pinned:* D2 tests 4 and 5.
5. **A legacy Enterprise org, or an old-app write, on deploy day.**
   - Cases: an `enterprise` subscription; a Stripe event naming an unknown price; a checkout session minted by the old app carrying `fee_percent`.
   - Expected: the subscription is repointed to Pro with an override for every key where Enterprise was better. An unknown price resolves Community. A legacy session locks `fee_percent × 100` bps. Nothing throws.
   - *Pinned:* E1a, E2 and A2a test 6.

---

## False premises found (re-pinned at `d2fd0c489b`)

| # | Premise (source) | What the tree says | Consequence |
|---|---|---|---|
| FP1 | The Event Pass 2.5% fee is a one-line data change (design §1b, §2) | `plan_entitlements.int_value` is `integer` (`V101__billing.sql:50`). The lock columns `competitions.fee_percent` (`V316:25`) and `registration_groups.fee_percent` (`V363:84`; moved off `registrations` by `V364:78`) are `integer`. | A2a adds basis points beside the percent columns (expand-only, dual-write). G1 drops the percent columns. |
| FP2 | "A competition keeps the fee it locked at creation" (§2) | The lock is taken at the first **paid** entry: `checkout-completion.ts:461-465` stamps `competitions.fee_percent` from the session's `fee_percent` metadata (`:163`). | Lock rule unchanged; Q3 (the lock wins). Sessions minted by the old app carry percent and are read ×100 (A2a). |
| FP3 | `api.write` is the only Enterprise-only grant (§5) | `ENTERPRISE_FEATURES = {api.write, dashboard.branding}` (`lib/feature-copy.ts:387-390`). | Q5: both are staff-granted (E1b). |
| FP4 | An unknown plan key resolves to Community (§5) | `viewerPlanFrom` maps unknown keys to `"enterprise"` (`lib/viewer-plan.ts:55-58`). `isPaidPlan` is `planKey !== "community"` (`lib/entitlements.ts:102`). | E1a: one `knownPlanKey` guard. |
| FP5 | "At expiry nothing stops mid-event" (§4) holds today | When a pass stops applying, its competition counts toward `competitions.max_active` again (`entitlement-freeze.ts:138-146`) and can be frozen (`:367`). Making the exclusion bare pass existence would revive defect #347: a permanent free slot (`entitlement-freeze.ts:115-121`, `competitions.ts:126-133`). | C2 bounds the exclusion: pass live OR a started, unfinished division (I2). |
| FP6 | Start is an entrant door | Start adds no entrant. | Start keeps only the format-max refusal (`schedule/publish.ts:308`). |
| FP7 | The per-match destination pick and the Seazn-hosted switch are new (§6) | Both exist: `fixture_stream_settings.target_chosen` (V431); the Phone tab picker (`phone-tab-body.tsx:252-260`); `org_stream_targets.offered` (V559, `stream-targets.ts:96`); `SEAZN_HOSTED_LIVE` (`relay/config.ts:425`). | D3 adds the cost at the pick and the copy reasons. |
| FP8 | Chess 2/4 per 16 is a price edit | **Six** sites value a paid package at today's rate: `pay.ts:122` (`assertBooks` value invariant, `:111-128`), `quote.ts:179`, `quote.ts:189`, `online-receipt.ts:198`, `online-size-options.ts:43`, `online-size-options.ts:97`. After the re-price, every untouched old-rate package fails `assertBooks` with a 500 on its next payment, a resize undercharges, and a move-down refunds credits never paid. | D4 stores the rate on the package row (`credits_per_16`, V577 §7) and values held credits from the row. |
| FP9 | Size packs only need dropping from the copy | `size_pack_32` is live: checkout and admin routes, `addonBonus`, and a webhook fulfilment limb (`billing-events/checkout.ts:50`). | C1 stops the sale; bought rows stay honoured; the limb stays until G2 (I10). |
| FP10 | Pass credits are plan figures | `PASS_CREDIT_GRANT` = 5 / 8 is typed at `lib/pricing-cards.ts:161`. | C3 reads the `event_pass` rows. |
| FP11 | OBS streams use "realtime messages only" | The overlay page still polls for non-phone hosts. | No pricing consequence; recorded. |
| FP12 | The online chess Community cap is 64 in tests | Literal 64s in five test files (repin §5). | B2 derives them. |
| FP13 | Stripe sync is safe where it sits | `prod.yml` runs live `stripe:sync` (`:119-133`) after migrate (`:106`) but BEFORE build and `flyctl deploy` (`:205`); `stg.yml` does the same (`:109-123`, deploy `:206`). The old app then charges the new pass price, and pack checkouts hit the drift guard for the whole build. | A4 moves sync after deploy and gives pass checkout the pack-style drift guard. |
| FP14 | A pass-credit row can reference its pass | A refund deletes `competition_passes` (`lib/billing.ts:1069`), and so does a lost dispute (`billing-events/disputes.ts:86`). With a foreign key the webhook would loop on error 23503. | C3: plain uuid, no FK; a missing pass reads as ended. |
| FP15 | The registration cap counts the roster | `hardCap` is judged against registrations only (`registration-submit.ts:901-936`; the comment at `:941` says so), so the plan's figure is not yet checked against entrants and sign-ups together. Only online divisions count both (`countOnlineHeld`, `online-entrant-cap.ts:180`). | B1 judges the plan arm on entrants plus sign-ups through `countOnlineHeld`. |
| FP16 | `feePercentFor`'s fallback is a safety net | A missing or ≤ 0 fee row silently charges the admin platform default (`registrations/helpers.ts:35-38`). | A2a fails closed (`fee_rate_unread`). |

---

## Architecture (codebase-design vocabulary)

| Module (seam) | Interface | Pattern | Why it is deep enough to exist |
|---|---|---|---|
| **Plan resolver** `lib/entitlements.ts` (existing) | `getLimit`, `hasFeature`, `requireFeature` | — | Overrides, the pass overlay (`betterInt`), the add-on bonus, plan degradation and a 5-minute cache, behind three functions. New keys need no new reader. |
| **Plan catalogue** `lib/pricing-matrix-server.ts` `loadPricingMatrix()` (existing) | `() => MatrixData` | — | The per-plan read for surfaces that quote a plan before an org is on it. |
| **Fee rate** `lib/fee-rate.ts` (new, pure) | `applicationFeeMinor`, `feeNumber`, `formatFeePercent`, `percentToBps` | — | One place knows that 250 means 2.5%. |
| **On-sale registry** `config/on-sale.json` + `lib/on-sale.ts` (new) | `onSale(id)`, `SELLABLE_IDS` | Registry | One switch per sellable, read at every door, offer and help block. |
| **Price drift guard** (existing pattern, `lib/relay-checkout.ts:85-120`) | `passPriceDrift(passKey, price)` beside `streamPackPriceDrift` (`lib/stream-credit-packs.ts:152`) | — | The checkout refuses an amount the table does not quote. This extends the existing guard; it is not a new adapter interface. |
| **Pass window** SQL `pass_ends_at(purchased_at, clock_started_at, safety_stop_at)` (new, `stable`) | one function | — | The single authority for "live" and "ends". The resolver, `org_has_feature`, billing copy, the quota exclusion and expiry all call it. |
| **Clock start** SQL `starts_pass_clock(fixture_id, type, payload)` (new, `stable`) | one function | — | The single predicate for "this event is play". It is called by `appendEvent`'s stamp and by the V577 backfill, so there is no TS twin (I3). |
| **Pass credit bucket** (extends both ledgers) | `pass` bucket + `pass_competition_id` (no FK) | Strategy (spend order by soonest expiry) | Mirrors the existing use-or-lose bucket. Expiry is lazy, under the existing money lock. |
| **Stream cost** `server/relay/domain/stream-cost.ts` (new, pure) | `streamPathOf`, `streamCost` | Lookup table | Mode × destination × plan as one table, decided at start and stored on the session. |
| **Admission ladder** `server/relay/domain/session.ts` `admit()` (existing) | `admit(AdmitInput)` | Policy (ordered refusals) | Courts-at-once is one more rung. |
| **Plan-key guard** `lib/plan-keys.ts` (new, pure) | `knownPlanKey(raw)` | — | One answer for unknown or legacy keys. |
| **Chess price** `lib/online-chess-package.ts` (existing) | `packagePrice(size, cameras, creditsPer16)` | — | Pure. The rate is read from the catalogue for new quotes and from the row for held value. |

**Rejected candidates (no present need):**
- a `PlanFiguresService` (pass-through)
- a DB table plus staff screen for switches (the design says reviewed config)
- a Stripe price adapter interface (one adapter)
- a `CourtLimitPolicy` class (one rule)
- a TS twin of the pass window or the clock predicate (two authorities drift)
- moving `KEY_RATE` into entitlements (not asked)

---

## Agents and seats

**Defaults:**
- Every task: implementer `implementer-sonnet` (Sonnet), reviewer `reviewer-sonnet` (Sonnet).
- **Opus (owner-approved)** rows run their implementer seat on `implementer` (Opus); their task review stays `reviewer-sonnet`.
- The Batch C gate review and the final whole-branch review are `reviewer` (Opus).

| Task | Implementer | Reviewer | Opus | Reason |
|---|---|---|---|---|
| A0 census | orchestrator | — | n | |
| A1 figures, keys, override list | Sonnet | Sonnet | n | |
| A2a fee bps core | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | the application fee on every card entry |
| A2b fee bps readers | Sonnet | Sonnet | n | |
| A3 on-sale registry | Sonnet | Sonnet | n | |
| A4 Stripe sync order + pass drift guard | Sonnet | Sonnet | n | |
| B1 entrant doors | Sonnet | Sonnet | n | |
| B2 other doors | Sonnet | Sonnet | n | |
| B3 builder cap line | Sonnet | Sonnet | n | |
| B4 desk notice + player sweep | Sonnet | Sonnet | n | |
| C1 one rung, size packs off sale, `passGrants` | Sonnet | Sonnet | n | |
| C2 pass clock | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | Event Pass clock/expiry |
| C3 pass credits | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | expiry writes ledger rows |
| C4 expiry sequence | Sonnet | Sonnet | n | |
| C5 pass→Pro credit removal | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | Stripe credit path |
| Batch C gate review | — | **Opus** (`reviewer`) | **Opus (owner-approved, I15)** | money path batch |
| D1 stream cost | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | credit charge per path |
| D2 courts at once | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved, moved from D5 by I15)** | lock order on the start path |
| D3 streaming choice surfaces | Sonnet | Sonnet | n | |
| D4 chess price | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | re-priced packages (FP8) |
| D5 prices commit (packs + pass) | Sonnet | Sonnet | n (moved to D2) | |
| E1a plan-key guard, rate, unknown price | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved, I15)** | access and billing resolution |
| E1b staff-granted features + badge surfaces | Sonnet | Sonnet | n | |
| E2 Enterprise repoint + overrides | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | the Enterprise migration |
| E3a Enterprise tests | Sonnet | Sonnet | n | |
| E3b Enterprise copy | Sonnet | Sonnet | n | |
| F1 marketing | Sonnet | Sonnet | n | |
| F2 in-product + emails | Sonnet | Sonnet | n | |
| F3 /admin | Sonnet | Sonnet | n | |
| F4 help and blog | Sonnet | Sonnet | n | |
| F5 typed-figure sweep | Sonnet | Sonnet | n | |
| F6 e2e and smoke pins | Sonnet | Sonnet | n | |
| G1 contract migration (PR 2) | Sonnet | Sonnet | n — **Opus proposed:** it drops the money columns the old app read | |
| G2 contract code (PR 2) | Sonnet | Sonnet | n | |
| Final whole-branch review | — | **Opus** (`reviewer`) | **Opus (owner-approved)** | whole-branch review |

**Seats** (same-shape work on one implementer seat, run in order):
- doors: B1 → B2
- organiser-prompt UI: B3 → B4
- copy and locale: E3b → F1 → F2 (sequential, so the four locale files never conflict)
- tests: E3a → F6
- help: F4 → F5
- Every Opus task gets a fresh seat.
- One reviewer seat per task; minors fold into the next review.

---

## File map

**New:**
- `db/migration/deltas/V577__plan_limits_and_streaming_credits.sql` (PR 1), with sections §1–§8:
  - §1 figures (A1)
  - §2 new keys (A1)
  - §3 fee bps (A2a)
  - §4a L passes repointed (C1)
  - §4b clock (C2)
  - §5 pass buckets (C3)
  - §6 `credit_cost` (D1)
  - §7 chess package rate (D4)
  - §8 Enterprise repoint (E2)
- Every V577 section has one owning task; there is no unassigned section (m4).
- The PR 2 contract migration (G1; next free number at build).
- By task:
  - A2a: `lib/fee-rate.ts`, `server/__tests__/_v577-harness.ts`
  - A3: `config/on-sale.json`, `lib/on-sale.ts`
  - A4: `lib/pass-price-drift.ts`
  - B1: `server/usecases/entrant-plan-cap.ts`, the `registration-submit/` split folder
  - B4: `lib/plan-cap-notice.ts`, `server/usecases/plan-cap-notice.ts`, `components/plan-cap-notice.tsx`, `lib/player-plan-copy.ts`
  - C2, C3: `server/usecases/event-pass/{index,clock,credits}.ts`
  - D1: `server/relay/domain/stream-cost.ts`
  - D2: `server/usecases/stream-sessions/courts.ts`
  - E1a: `lib/plan-keys.ts`
- Smoke `scripts/smoke/suites/planLimits.ts` (B1); e2e `e2e/plan-limits.spec.ts` (B1) and `e2e/player-no-plan-copy.spec.ts` (B4).

**Modified hot spots:**
- `.github/workflows/{prod,stg}.yml` (A4)
- `lib/entitlements.ts` (A2a, C2, E1a)
- `server/external-play/online-entrant-cap.ts` (B1)
- `server/usecases/entrants.ts` (B1, net zero)
- `server/usecases/imports.ts` (B1)
- `server/engine-db/append-event.ts` (C2, one statement)
- `server/usecases/entitlement-freeze.ts` (C2)
- `server/usecases/stream-credits.ts` (C3)
- `server/relay/domain/session.ts` (D1, D2)
- `stream-sessions/{start,apply}.ts` (D1, D2)
- `server/usecases/online-package/*` (C3, D4)
- `lib/stream-credit-packs.ts` (D5)
- `config/stripe-plans.json` (C1 structure, D5 amounts)
- `lib/currency.ts` (C1, E3b)
- `server/api-v1/auth.ts` (E1a)
- `server/help-tokens.ts` (A2b, D4, F4)
- dictionaries ×4

**Deleted in PR 1:**
- `scripts/smoke/suites/passRungL.ts`
- the size-pack checkout and admin routes and their usecase (C1)
- the pass→Pro redemption half of `server/usecases/pass-credit.ts` (C5; the reversal half stays if C10 > 0)

**Deleted in PR 2 (G):** the percent fee columns and rows, `pass_applies`, the `enterprise` and `event_pass_l` rows, the dual-write, the legacy-metadata reader, and the size-pack fulfilment limb.

---

## Command templates

```bash
WT=/Users/ashokhein/github/seazn.club-worktrees/plan-limits
OUT=<your scratchpad>/plc                      # never the repo
S=~/.claude/skills/seazn-local-env/scripts/seazn-env.sh
$S up --label plc                              # fresh pg + db:apply + sync:sports; confirm `show data_directory` is yours
# V(paths): scoped vitest, raw counts from the JSON file
cd $WT/apps/web && npx vitest run <paths> --reporter=json --outputFile=$OUT/<task>.json; echo EXIT=$?
jq '{total:.numTotalTests,passed:.numPassedTests,failed:.numFailedTests,pending:.numPendingTests,files:[.testResults[].name]}' $OUT/<task>.json
# T: scoped tsc = a scratch tsconfig extending apps/web/tsconfig.json with the changed files AND their importers
cd $WT/apps/web && rtk proxy npx tsc --noEmit -p $OUT/tsconfig.changed.json; echo EXIT=$?
cd $WT/apps/web && rtk proxy npx eslint --max-warnings 0 <changed files>; echo EXIT=$?
# SM(suite): smoke, one suite, against a seazn-env prod server
$S up --label plc --server && cd $WT && SMOKE_ONLY=<suite> SMOKE_BASE=http://localhost:<port> npm run test:smoke; echo EXIT=$?
```

A DB-backed red against a schema without the current V577 is a false red: re-apply first. Confirm that `.testResults[].name` resolves under `$WT`.

---

## Task A0: census (orchestrator, before A1 commits; read-only)

**Agents:** orchestrator only (read-only SELECTs; no implementer or reviewer seat)

Run on prod and stg, SELECT only. Record the counts in V577's header comment. Keep the org ids in the orchestrator's ledger (main checkout), never in the repo.

- [ ] **C1** Community-resolved orgs holding > 2 competitions in `draft/published/live`, split by any `live`.
- [ ] **C2** Community divisions not started (`status not in ('active','completed')`, `entrants.ts:452`) with > 32 entrants not withdrawn or disqualified, **plus** sign-ups holding a place.
- [ ] **C3** Community `registration_settings.capacity > 32`.
- [ ] **C4** Pro competitions with > 15 divisions.
- [ ] **C5** `subscriptions.plan_key = 'enterprise'`:
  - split by `stripe_subscription_id is null` (comped, with `comped_until`) versus paying (I7)
  - plus every `org_entitlement_overrides` row on `api.write` or `dashboard.branding`
- [ ] **C6** `competition_passes` by `pass_key`; the `event_pass_l` count.
- [ ] **C7** `org_addons` rows for `size_pack_32`; every `org_entitlement_overrides` row on `registration.fee_percent`, with its value (a 0 is a finding for A2a).
- [ ] **C8** (information) per org, the most stream sessions open at once in the last 90 days, against the new 1 / 4 / 8.
- [ ] **C9** (I1, refined) passes that `pass_applies` today:
  - split by whether their competition already has a qualifying play event
  - plus the subset with `purchased_at` more than 90 days ago. Without the deploy-based safety stop these would be stopped at once.
- [ ] **C10** (I5) `pass_credit_redemptions` rows (`V335:22`): count, and the latest one still inside its refund window.
- [ ] **C11** (I6) `division_online_packages` with `credits_paid > 0` whose division is not completed, by size and cameras.
- [ ] **C12** (m13) the count of Pro organisations paying by subscription (`stripe_subscription_id is not null`): the email list for the deploy step.
- [ ] **Output:** no owner gate.
  - C1–C4 → A1 Step 0 (staff override list)
  - C5 → E2
  - C6 → C1
  - C7 → A2a
  - C9 → C2 and the PR body
  - C10 → C5
  - C11 → D4
  - C12 → **Deploy**

---

## PR 1 — Batches A–F

## Batch A — one source for figures, fee rates, on-sale switches, safe price sync

### Task A1: V577 opens with the plan figures and the new streaming keys

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `db/migration/deltas/V577__plan_limits_and_streaming_credits.sql` (§1–§2; later tasks append §3–§8).
- Test: `apps/web/src/server/usecases/__tests__/plan-catalogue-v577.test.ts` (DB).

**Interfaces (Produces):**
- Rows on `community`, `pro` and `event_pass`: `streaming.own_channel_free` (bool), `streaming.courts_at_once.max` (int).
- `online_chess.credits_per_16` (int) on `community` and `pro` only (m2). A missing pass key falls through to the org's plan. A pass row would also lose: `betterInt` takes the HIGHER value for any key outside `LOWER_IS_BETTER` (`lib/pass-vs-plan.ts:39,50-61`), which on a price is the worse one.
- `ai.credits.monthly` on `event_pass`, read once at purchase (as `streaming.credits.monthly` is for a pass key, `stream-credits.ts:1071-1077`).

**V577 §1–§2 (data, expand-only):** each write goes through a `pg_temp` helper that raises unless exactly one row is written.

| plan | key | value |
|---|---|---|
| community | `entrants.per_division.max` / `teams.max` / `competitions.max_active` / `streaming.credits.monthly` | 32 / 16 / 2 / 5 |
| pro | `entrants.per_division.max` / `divisions.per_competition.max` / `streaming.credits.monthly` | NULL / 15 / 20 |
| event_pass | `entrants.per_division.max` / `divisions.per_competition.max` / `streaming.credits.monthly` / `ai.credits.monthly` (insert) | NULL / 25 / 10 / 10 |
| community, pro, event_pass | `streaming.own_channel_free` (insert, bool) | false / false / true |
| community, pro, event_pass | `streaming.courts_at_once.max` (insert, int) | 1 / 4 / 8 |
| community, pro | `online_chess.credits_per_16` (insert, int; no `event_pass` row, m2) | 2 / 2 |

- [ ] **Step 0: staff override list from A0** (Q6). One row per organisation in C1–C4: org id, slug, `feature_key`, `int_value`, `expires_at`, and reason `"plan limits 2026-12: existing events kept"`.
  - Keys and values, each set to the org's current usage (never above the old figure):
    - C1 → `competitions.max_active` = its active count.
    - C2/C3 → `entrants.per_division.max` = its largest held count (entrants + sign-ups) or stored capacity.
    - C4 → `divisions.per_competition.max` = its largest division count.
  - `expires_at` (V266 column) = the latest `ends_on` among the affected competitions + 7 days. A competition with no end date is listed for staff to choose a date.
  - Overrides are per organisation: a competition created before `expires_at` also gets the value. This is an accepted trade, stated in the PR body.
  - Staff apply each row through `/admin/orgs/[id]`. The route (`app/api/admin/orgs/[id]/entitlement-override/route.ts:52`) writes `staff_audit_log` via `logStaffAction`. Apply on stg first, then on prod **before** the deploy.
  - No override is written by a migration. Zero rows is a valid outcome and is stated in the PR body.
- [ ] **Step 1: failing tests.**
  - `an org over the new limits with a staff override at its current usage keeps its existing event`
    - no competition frozen; a pre-start division at 40 takes entrants only up to the override
    - after the override's `expires_at`, the second call refuses at the plan figure
  - `streaming credits: an org granted the old monthly rate this period is topped up to the new rate on its next read`
    - The expected rate is a **direct SQL read** of the `community` row, not `streamMonthlyRate` (m7).
    - A second `ensureMonthlyStreamGrant` writes nothing.
  - `new keys resolve on every plan an org can hold`
    - Community org, Pro org, passed competition × the three keys; never the no-row 0. The passed competition's chess rate is its plan's (fall-through).
    - Prints `checked=9`; fewer fails.
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: write V577 §1–§2.** The header carries the A0 counts and "expand-only; amended in-branch".
- [ ] **Step 4: run, expect PASS.** Then fix only the reds this task causes in the "old truth" test list (`git grep -l -a -E 'teams\.max|competitions\.max_active|streaming\.credits\.monthly' -- 'apps/web/src/**/__tests__/**'`), deriving from the sources.
- [ ] **Step 5: smoke.** None new (B1 adds `planLimits`).
- [ ] **Step 6: e2e.** None new; dispatched at the Batch A gate.
- [ ] **Step 7: mutation.** Drop the `pro` `streaming.courts_at_once.max` insert: the `checked=9` test reds.
- [ ] **Step 8: commit** `feat(plans): 2026-12-06 plan figures and the streaming keys (V577)`.

**Do NOT touch:** door code; fee rows (A2a); `event_pass_l` or `enterprise` rows.

---

### Task A2a: card fee rates in basis points — schema, resolver, checkout and lock

**Agents:** implementer `implementer` (Opus, owner-approved: the application fee on every card entry is computed here) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create:
  - `lib/fee-rate.ts` and `lib/__tests__/fee-rate.test.ts`
  - `server/__tests__/_v577-harness.ts` (the shared migration harness)
  - `server/__tests__/v577-fee-bps-migration.test.ts`
- Modify:
  - V577 §3
  - `server/usecases/registrations/helpers.ts:22-80`
  - `registrations/checkout.ts:321-352` (session metadata carries `fee_bps` AND `fee_percent`)
  - `registrations/checkout-completion.ts:160-170, 454-466` (read `fee_bps`, else legacy `fee_percent × 100`; dual-write both lock columns)
  - `lib/pass-vs-plan.ts:39` (`LOWER_IS_BETTER` gains `registration.fee_bps` beside `registration.fee_percent`; G2 removes the percent key)
  - `app/api/admin/orgs/[id]/entitlement-override/route.ts:8-14` (range guard; I4d)
- Test: `server/usecases/__tests__/registration-fee-bps.test.ts` (DB).

**Interfaces (Produces):**
```ts
// lib/fee-rate.ts — pure, client-safe
export function applicationFeeMinor(feeMinor: number, bps: number): number;   // min(fee, Math.round(fee*bps/10_000)) — today's rounding, helpers.ts:77-79
export function feeNumber(bps: number): string;                               // 250 → "2.5"
export function formatFeePercent(bps: number, locale: string): string;
export function percentToBps(percent: number): number;
export function bpsToLegacyPercent(bps: number): number;                      // Math.floor(bps/100) — the dual-write value
// registrations/helpers.ts
export async function feeBpsFor(orgId: string, competitionId?: string): Promise<number>;   // null | missing | <= 0 → throws FeeRateUnreadError (500 "fee_rate_unread")
export async function effectiveFeeBpsFor(competitionId: string, orgId: string): Promise<number>;
```

**V577 §3 (expand-only):**
- Insert `registration.fee_bps` = community 500, pro 300, event_pass 250.
- Insert a `registration.fee_bps` override beside each `registration.fee_percent` override (×100).
- Add `competitions.fee_bps integer` and `registration_groups.fee_bps integer`, backfilled = `fee_percent × 100`.
- Keep every `fee_percent` row and column for the old app. G1 drops them.

**Writes and reads:**
- The new app writes both lock columns. `fee_percent = bpsToLegacyPercent(bps)` rounds down, so a rollback never overcharges a customer.
- It reads `fee_bps` only.
- The admin platform default is no longer a silent fallback (FP16).

- [ ] **Step 1: failing tests.**
  1. Pure (hand-computed):
     - `applicationFeeMinor(1250, 250) === 31` and `(1250, 300) === 38`
     - `(1999, 250) === 50` against the integer-percent 2% value 40
     - `feeNumber(250) === "2.5"`
     - `formatFeePercent(250, "fr")` has a decimal comma
  2. `a card entry on a passed competition charges round(fee × bps / 10 000), with bps read from the event_pass row`.
  3. `a Pro org with a pass resolves 250, not 300`.
  4. `the first paid entry locks fee_bps and writes fee_percent = floor(bps/100); a later plan change does not move it` (second call).
  5. `a missing or 0 fee row refuses paid checkout fee_rate_unread and creates no session` (I4c).
  6. `a session minted by the old app (metadata fee_percent "2", no fee_bps) completes under the new app and locks 200 bps` (I4a).
  7. Through `_v577-harness.ts`: `pre-migration locked competitions and registration groups at 2 and 5 read 200 and 500 bps after V577; null stays null` (I4b).
  8. `the override route refuses fee_bps 0 and 10 001, accepts 250, and the admin label renders "2.5%"` (I4d).
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: implement.**
- [ ] **Step 4: run, expect PASS**, plus the registration checkout, completion and refund suites; then `T`.
- [ ] **Step 5: smoke.** PR smoke CI runs `registrationPaidLoop` and `registrationRefundReversal`.
- [ ] **Step 6: e2e** (orchestrator): `payments-hardening.spec.ts`, `billing.spec.ts`, `walkthrough/registration-pay-page-card.spec.ts`.
- [ ] **Step 7: mutation.** Remove the legacy ×100 branch: test 6 reds (it locks 2 bps).
- [ ] **Step 8: commit** `feat(fees): card fee rates in basis points beside the percent columns; the Event Pass charges 2.5%`.

**Do NOT touch:** the lock rule; wording (F2).

---

### Task A2b: every other fee reader moves to basis points

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Every remaining reader listed by `git grep -l -a -E 'fee_percent|feePercent|FeePercent' -- apps/web/src scripts`, minus A2a's. The review counted 77 files with tests; re-measure.
- Plus `server/help-tokens.ts`: the `registration.fee_bps` cell renders through `feeNumber`.
- Plus the `{{plan:registration.fee_percent:*}}` help tokens, renamed in place.
- Plus the admin override UI, which labels `fee_bps` as a percent.

- [ ] **Step 0: find the work** (once).
- [ ] **Step 1: failing tests.**
  - `the pricing card and the past-due dialog quote 2.5% for the pass and 3% for Pro, from the fee_bps rows`.
  - `the help token for the pass fee renders "2.5"`.
- [ ] **Step 2–4:** fail, swap each reader to `fee_bps` + `fee-rate.ts`, pass. Then `T` over the readers and their importers.
- [ ] **Step 5: smoke.** `registrationPayPage` (selectable).
- [ ] **Step 6: e2e:** `walkthrough/registration-pay-page-card.spec.ts`, `pricing-v3.spec.ts`.
- [ ] **Step 7: mutation.** Render `feeNumber` with `toFixed(0)`: the help-token test reds.
- [ ] **Step 8: commit** `refactor(fees): every fee reader uses basis points`.

---

### Task A3: one on-sale switch per sellable, consulted at every door

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `config/on-sale.json`, `lib/on-sale.ts`; tests `lib/__tests__/on-sale.test.ts` and `app/api/billing/__tests__/on-sale-doors.test.ts`.
- Modify (doors):
  - `pass-checkout/route.ts` (after the parse)
  - the `relay-checkout` and `credit-pack-checkout` routes
  - `stream-targets.ts:76` (`seaznClosed` also requires `onSale("seazn_hosted")`)
  - `stream-targets.ts:96` (turning Seazn on is refused when off sale)
- Modify (offers): the pricing hero and add-on lines; the competition buy chip; `/upgrade`; the billing pass offer; `buy-stream-credits.tsx`; the AI pack list; the Streaming page card.

**Interfaces (Produces):**
```ts
// config/on-sale.json: event_pass, stream_pack_1/5/20, credits_10/25/50/100, seazn_hosted — all true
export type SellableId = keyof typeof onSaleJson;
export const SELLABLE_IDS: readonly SellableId[];
export function onSale(id: SellableId, registry?: Readonly<Record<SellableId, boolean>>): boolean;
export class NotOnSaleError extends HttpError {}   // 409 "not_on_sale"
```

- [ ] **Step 1: failing tests.**
  - `every sellable in stripe-plans.json and STREAM_CREDIT_PACKS has a registry entry, and none is orphaned` (counts printed).
  - Door sweep, `checked = SELLABLE_IDS.length`:
    - off ⇒ 409 `not_on_sale`, with no Stripe session and no session row
    - on ⇒ the door proceeds to its next check
  - `already bought keeps working`:
    - an existing pass still lifts its competition
    - bought pack credits still spend
    - a live Seazn session still stops, and its replay plays
  - **I10:** `a checkout session opened while on sale and completed after the switch turns off is fulfilled once`.
    - Covers the pass, a stream pack and an AI pack.
    - A replay of the webhook writes nothing.
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: implement.** Offers call the same `onSale`. Help hides off-sale blocks in F4 (I11).
- [ ] **Step 4: run, expect PASS.**
- [ ] **Step 5: smoke.** None: the registry is build-time config. PR smoke CI's checkout rows prove the doors sell with every switch on.
- [ ] **Step 6: e2e:** `billing.spec.ts`, `walkthrough/stream-credits.spec.ts`, `walkthrough/seazn-hosted.spec.ts`.
- [ ] **Step 7: mutation.** Remove `onSale` from the pass door: the sweep reds on `event_pass`.
- [ ] **Step 8: commit** `feat(billing): one on-sale switch per sellable, checked at every sale door`.

---

### Task A4: Stripe syncs after the new app deploys; the pass checkout refuses a drifted price

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Modify `.github/workflows/prod.yml`:
  - Move the "Sync Stripe products/prices" step and its "skipped" sibling (`:119-133`) to after "flyctl deploy" (`:205`).
  - Rewrite their comment (today it says sync "must land before the app" because an unsynced checkout 503s): syncing after deploy means the old app never sees a new price. Between deploy and sync (minutes), the new app refuses any drifted checkout (502 `checkout_unavailable`), and a brand-new sellable with no price id yet 503s. Neither charges an unquoted amount. That trade is stated in the comment.
- Modify `.github/workflows/stg.yml`: the same move (`:109-123` → after `:206`).
- Create `lib/pass-price-drift.ts`: a pure comparator mirroring `streamPackPriceDrift` (`lib/stream-credit-packs.ts:152`).
- Modify `app/api/billing/pass-checkout/route.ts:197-211`:
  - Retrieve the live price (`stripe_price_id_onetime`) with `currency_options` before creating the session.
  - Refuse on drift with the relay-checkout guard's error, log and once-a-day alert (`lib/relay-checkout.ts:85-120`).
- Test: `lib/__tests__/pass-price-drift.test.ts` and `lib/__tests__/deploy-workflow-order.test.ts`.

- [ ] **Step 1: failing tests.**
  - `pass checkout refuses 502 checkout_unavailable and creates no session when the live amount in any currency differs from passPrice`.
    - Sweep the four currencies (count printed). The expectation comes from `stripePlans`.
  - `an equal price proceeds`.
  - `a second drifted checkout the same day alerts once`.
  - `in prod.yml and stg.yml the Stripe sync step comes after flyctl deploy` (parse both files; `checked=2`).
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: implement.**
- [ ] **Step 4: run, expect PASS.**
- [ ] **Step 5: smoke.** PR smoke CI's pass checkout row (with sandbox prices in sync) still opens a session.
- [ ] **Step 6: e2e:** `walkthrough/event-pass.spec.ts`.
- [ ] **Step 7: mutation.** Skip the drift call: the refusal test reds.
- [ ] **Step 8: commit** `fix(billing): sync Stripe after deploy; the pass checkout refuses a price the table does not quote`.

**Batch A gate:**
- scoped counts for A1–A4 pasted
- `T` clean
- a reviewer-sonnet whole-batch pass answering the four questions
- the orchestrator dispatches the A specs

---

## Batch B — limits at every entrant door, organiser prompts

### Task B1: entrant cap on held places at every entrant door; running divisions exempt

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- **Step 0 first:** a verbatim split of `server/usecases/registration-submit.ts` (1,726 lines) per MODULARIZATION, behind an identical barrel, in its own commit with no behaviour change.
- Create:
  - `server/usecases/entrant-plan-cap.ts`
  - `scripts/smoke/suites/planLimits.ts`, registered in `SELECTABLE_SUITES` (`scripts/smoke/index.ts:65`)
  - `e2e/plan-limits.spec.ts`, which uses a fresh Community org, never `AUTH_STATE`
- Modify:
  - `online-entrant-cap.ts:224-266`
  - `entrants.ts:428` (lock condition; net zero)
  - `imports.ts:390, :744`
  - the split module holding `registration-submit.ts:901-936`: the plan arm judges `countOnlineHeld` (`online-entrant-cap.ts:180`, entrants + sign-ups let in) for every division (FP15)
- Test: `server/usecases/__tests__/entrant-plan-cap.test.ts` (DB).

**Interfaces (Produces):**
```ts
export async function heldPlaces(tx: Tx, divisionId: string): Promise<number>;   // = countOnlineHeld; one count for every door
export function isRunningDivision(status: string): boolean;                      // 'active' | 'completed' (entrants.ts:452)
```

**Rules:**
- Create, import, registration submit and promotion judge held places + adding ≤ cap before Start.
- A running division takes late entry and Reinstate past the plan cap.
- Start never refuses on the plan cap.

- [ ] **Step 0: split commit.** `refactor(registrations): split registration-submit.ts verbatim (MODULARIZATION)`. The scoped registration suites must stay green with unchanged counts.
- [ ] **Step 1: failing tests.** The cap comes from `getLimit`. Run chess and football both.
  1. `create: cap accepted, cap+1 refused 402; a batch of 2 at cap−1 inserts nothing`.
  2. `withdraw then add`.
  3. `late entry into a started league past the cap is accepted; past the format max it is refused`.
  4. `Reinstate past the cap on a started division is accepted, online chess included`.
  5. `import past the cap pre-start refused; into a started division accepted`.
  6. `Start: a pre-start division above the cap starts`.
  7. `Pro at the format max`.
  8. `race at cap−1 seats at most cap`.
  9. **FP15:** `a mixed roster — direct entrants plus sign-ups — never holds more than the cap`.
     - 20 direct + 12 sign-ups at cap 32 ⇒ the 33rd sign-up waits (football team and chess individual).
     - Reproduce the 62-seat case red first.
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: implement.**
- [ ] **Step 4: run, expect PASS**, plus these suites: `registration-format-max`, `registration-promote-capacity`, `registration-approval`, `imports`, `competition-schedule-publish`, `online-entrant-cap*`, and the registration submit suites.
- [ ] **Step 5: smoke.** `SM(planLimits)`:
  - create 32 ok, 33 → 402
  - late add past 32 ok
  - Reinstate past 32 ok
  - 20 direct + 13 sign-ups ⇒ the last one waitlisted
  - counts printed
- [ ] **Step 6: e2e:**
  - `plan-limits.spec.ts`
  - `walkthrough/directory-clubs-import-limits.spec.ts`
  - `walkthrough/frozen-competition.spec.ts`
  - `walkthrough/settings-competition-gates.spec.ts`
  - `walkthrough/rs007-registration-journey.spec.ts`
  - (the mobile specs run at the Batch B gate, m11)
- [ ] **Step 7: mutations, one at a time:**
  - `isRunningDivision` → false: test 3 reds.
  - Count registrations only: test 9 reds.
  - Drop the lock condition: test 8 reds at least once in 5 runs.
- [ ] **Step 8: commit** `feat(plans): entrant cap on held places at create, import, sign-up and promotion; running divisions exempt`.

---

### Task B2: the other doors at the new figures; a stored capacity never blocks an unrelated save; chess literals derived

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — same seat as B1.

**Files:**
- `registrations/settings.ts:198-212`
- the FP12 chess test files
- `plan-limits-doors.test.ts`, `registration-settings-capacity.test.ts` (DB)
- `planLimits` smoke
- `plan-limits.spec.ts`

- [ ] **Step 1: failing tests** (caps from `getLimit`):
  - teams cap ± 1
  - the competitions cap; archive, then reopen
  - Pro divisions cap; the pass's 25 via `betterInt`; a Pro competition already above 15 keeps playing
  - capacity: a NEW value of cap+1 is refused 422 `CAPACITY_OVER_PLAN` (plural copy keys); re-saving an unchanged stored value above the cap is accepted
- [ ] **Step 2–4:** fail, implement, pass; then the FP12 files.
- [ ] **Step 5: smoke.** `planLimits`:
  - 17th team → 402
  - 3rd competition → 402
  - capacity 33 → 422
  - stored 64 + a new `closes_at` → 200
- [ ] **Step 6: e2e:** `plan-limits.spec.ts`, `walkthrough/settings-registration-bounds.spec.ts`, `walkthrough/online-chess-credits.spec.ts`.
- [ ] **Step 7: mutation.** Drop the "unchanged" comparison: the re-save test reds.
- [ ] **Step 8: commit** `feat(plans): teams, competitions and divisions at the new figures; stored capacity never walls an unrelated save`.

---

### Task B3: the builder states the limit before the wall

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Required reading:** `frontend-design`.

**Design direction:**
- House theme. The line sits where `divBuilder.card.maxEntrants` renders today (`format-picker.tsx:257`), in the same type size and muted tone.
- No badge, no colour, no button.
- Mobile-first: one line that wraps.

**Files:**
- `lib/division-builder/format-choice.ts:201-247`
- `format-picker.tsx:257`
- `division-builder.tsx` (one prop)
- `d/new/page.tsx:76`
- Copy (4 locales): `divBuilder.card.capCommunity` "Community: up to {cap} entrants · Pro: up to {max}"; `.capCommunityNoMax` "Community: up to {cap} entrants · Pro: up to the format's maximum".
- Test: `division-builder-format-max.test.tsx`.

**Interfaces:** `capLine(planCap, pickedMax): CapLine`. The `"plan"` variant applies only when `max === null || max > planCap`.

- [ ] **Step 1: failing tests.**
  - Sweep every template × fields {2, 16, 64} (count printed). The expected kind comes from the template's `formatMaxEntrants` against the `community` row read directly (m7), not from `capLine`.
  - A Pro viewer never sees "Community".
  - Empty case → `none`.
  - Differential `capLine(32, 20)` → `format`.
- [ ] **Step 2–4:** fail, implement, `i18n:gen-keys`, pass.
- [ ] **Step 5: smoke.** The builder HTML carries the line (anchored on `="`).
- [ ] **Step 6: e2e:** `walkthrough/division-builder.spec.ts`, `e2e/mobile/setup-fixture.spec.ts`.
- [ ] **Step 7: UI.**
  - Two placements on `:8765`; recommend one; the owner picks.
  - Shots at 320 / 768 / 1280.
- [ ] **Step 8: mutation.** `max > planCap` → `max >= 0`: the differential reds.
- [ ] **Step 9: commit** `feat(builder): state the plan and format entrant limits before the wall`.

---

### Task B4: the 80% line and the at-cap prompt on the desks; no plan copy reaches a player

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — same seat as B3.

**Required reading:** `frontend-design`.

**Design direction:**
- A quiet inline line under the roster count. The saving in money is the one emphasised token.
- At the cap, the existing compact `UpgradeGate` sits beneath it.
- Organiser surfaces only.

**Files:**
- Create: `lib/plan-cap-notice.ts`, `server/usecases/plan-cap-notice.ts`, `components/plan-cap-notice.tsx`, `lib/player-plan-copy.ts`, `e2e/player-no-plan-copy.spec.ts`.
- Modify: `entrants-panel.tsx` (mount only), `registration-hub-division-row.tsx`, `registration/data.ts`, the division page.
- Copy (4 locales, plural keys on `{n}`; m5):

| Key | English |
|---|---|
| `planCap.near` | "{n} of {cap} places. Pro raises this to {max}." |
| `planCap.nearNoMax` | "{n} of {cap} places. Pro raises this to the format's maximum." |
| `planCap.nearSaving` | "… and your card fee drops from {from} to {to}, about {saving} less on the places still to be paid." |
| `planCap.nearSavingNoMax` | as `nearSaving`, with "the format's maximum" |
| `planCap.at` | "This division is at your plan's {cap}-entrant limit." |

**Interfaces:**
```ts
export interface PlanCapNoticeInput { planCap: number | null; formatMax: number | null; held: number; paid: number;
  feeMinor: number | null; takesCard: boolean; feeLocked: boolean; fromBps: number; toBps: number; currency: string }
export function planCapNotice(i: PlanCapNoticeInput): PlanCapNotice;   // empty case first: planCap null → none
```

**Rules:**
- `formatMax ≤ planCap` → none.
- Near: `held*5 >= planCap*4 && held < planCap`.
- At: `held >= planCap`.
- **I9 (pending):**
  - `remainingUnpaid = max(0, planCap − paid)`.
  - `savingMinor = round(feeMinor × remainingUnpaid × (fromBps − toBps) / 10 000)`.
  - The saving exists only when `takesCard && feeMinor > 0 && !feeLocked && remainingUnpaid > 0`; otherwise no figure.
- `fromBps` and `toBps` come from the `registration.fee_bps` rows via `loadPricingMatrix`.

- [ ] **Step 1: failing tests.**
  - Boundaries at 25 / 26 / 32 / 33 for cap 32.
  - Hand-computed saving: fee 1,250, cap 32, paid 26 → 1,250 × 6 × 200 / 10 000 = **150**. The I9 differential: the old "held × fee" formula gives 650.
  - paid 32 → no figure; `feeLocked` → no figure; offline → no figure.
  - `max === null` → the `NoMax` copy.
  - The scanner flags "Upgrade to Pro" in each locale and passes "Full · join the waiting list". An empty text is counted.
- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: smoke.**
  - The desk HTML shows the line at near and at cap.
  - The player sweep over 8 public routes prints `pagesChecked=N findings=0` (N ≥ 8).
  - The register page shows `register.capacity.fullWaitlist`.
- [ ] **Step 6: e2e:** `player-no-plan-copy.spec.ts`, `plan-limits.spec.ts`, `e2e/mobile/registration.spec.ts`, `e2e/mobile/organiser-console.spec.ts`.
- [ ] **Step 7: UI.** Two options on `:8765`; recommend; the owner picks; shots at 320 / 768 / 1280.
- [ ] **Step 8: mutations, one at a time:**
  - Remove `!feeLocked`.
  - Use `held` instead of `remainingUnpaid`: the 150 test reds.
  - Mount the notice on the public register panel.
- [ ] **Step 9: commit** `feat(desk): organisers see the plan cap at 80% and at the limit, with the saving on places still to be paid`.

**Batch B gate:**
- counts
- `SM(planLimits)`
- the B specs plus all 19 `e2e/mobile/*.spec.ts`, listed
- reviewer-sonnet
- owner per-screen sign-off for B3 and B4

---

## Batch C — Event Pass: one rung, first-match clock, credits that expire

### Task C1: one rung; size packs off sale; `passGrants` a named suite

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Modify:
  - `config/stripe-plans.json:56-80`: remove the `event_pass_l` entry, `size_packs` and the stale comments; give `event_pass` a figure-free description. **Amounts are unchanged here: D5 owns them.**
  - `lib/currency.ts:132-225`: `PASS_KEYS = ["event_pass"]`; the hidden lists are replaced by `onSale`.
  - `pass-checkout/route.ts:22`
  - V577 §4a
  - `scripts/smoke/main.ts:19-20,933,940`
  - `scripts/smoke/index.ts:65`
- Delete:
  - `scripts/smoke/suites/passRungL.ts`
  - the size-pack checkout route, admin routes, usecase, add-ons UI and `/pricing` line
  - the L-only and size-pack-only tests
- Keep:
  - `org_addons`, `addonBonus`, and the size-pack **fulfilment limb** `billing-events/checkout.ts:50` (until G2; I10)
  - every `event_pass_l` DB row (until G1)

**V577 §4a (expand-only):**
- Repoint `competition_passes.pass_key = 'event_pass_l'` → `'event_pass'`, with a count notice (census C6).
- The `event_pass_l` `plans` and entitlement rows stay for the old app.

- [ ] **Step 1: failing tests.**
  - `a Pro org can buy the pass` and `a Community org can buy it`.
  - `an L pass, repointed, lifts its competition at least as far on every key` (sweep the L rows; count printed).
  - `a bought size pack still lifts its competition`.
  - **I10:** `a size-pack session opened before the deploy and completed after it is fulfilled once`.
- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: smoke.**
  - Move `passGrants` into `SELECTABLE_SUITES` (`passGrants.ts:48` takes no context) and rewrite its L checks.
  - Fold `passLockEnforcement` into it as clock rows (C2).
  - Run `SM(passGrants)`.
- [ ] **Step 6: e2e:** `walkthrough/event-pass.spec.ts`, `pricing-v18.spec.ts`, `pricing-v3.spec.ts`, `billing.spec.ts`, `payments-hardening.spec.ts`.
- [ ] **Step 7: mutation.** Skip the §4a repoint: the L sweep reds.
- [ ] **Step 8: commit** `feat(event-pass): one rung; size packs off sale; passGrants runs alone`.

---

### Task C2: the pass clock starts at the first qualifying event and stops 30 days later (90-day safety stop)

**Agents:** implementer `implementer` (Opus, owner-approved: Event Pass clock/expiry decides which paid entitlements apply) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `server/usecases/event-pass/index.ts` + `clock.ts`.
- Modify:
  - V577 §4b
  - `server/engine-db/append-event.ts`: one stamp statement in the append transaction, run on **every** append rather than only `lastSeq === 0` (`:555`)
  - re-pin any "start match" write that is not a score event: if one exists, it runs the same statement
  - `lib/billing.ts:965` (the insert sets `safety_stop_at`, and the clock when play already started; net ≤ 0)
  - `lib/entitlements.ts:123-215, 378-412` (the pass arm reads `pass_ends_at`)
  - `entitlement-freeze.ts:115-146` (I2 bound; rewrite the #347 comment)
  - `competitions.ts:126-133` (the #347 comment; the `:929` money guard stays bare existence)
  - `settings/billing/page.tsx:250`
  - the lock-reason consumers
- Test:
  - `server/usecases/__tests__/event-pass-clock.test.ts` (DB)
  - `server/__tests__/v577-pass-clock-migration.test.ts` (harness)
  - rewrite `lib/__tests__/pass-quota-freeze-lock.test.ts` (the #347 tests) to the bounded rule
  - update `entitlements-sql-parity.test.ts`, `resolvers-plpgsql.test.ts` (suffix lookup)

**V577 §4b (expand-only; `pass_applies` stays until G1):**
```sql
alter table competition_passes add column clock_started_at timestamptz, add column safety_stop_at timestamptz;
create function starts_pass_clock(p_fixture_id uuid, p_type text, p_payload jsonb) returns boolean stable ...
  -- false: the engine's declared non-play types (re-pin the names), and core.abandon with expunge = true;
  -- true only if the match has online moves on file (fixture_external_play.move_count > 0): every other core.abandon, core.forfeit by both
  --   sides, and core.forfeit whose reason is cascade-only (CASCADE_ONLY_FORFEIT_REASONS, lib/forfeit-phase-refusal.ts — today 'withdrew');
  -- true otherwise
create function competition_has_play(p_competition_id uuid) returns boolean stable ...
  -- an event that starts_pass_clock and still stands, on a match no standing expunge has taken out (the purchase and the backfill)
create function pass_ends_at(p_purchased_at timestamptz, p_clock_started_at timestamptz, p_safety_stop_at timestamptz)
  returns timestamptz stable ...   -- least(coalesce(p_clock_started_at + interval '720 hours', 'infinity'),
                                   --       coalesce(p_safety_stop_at, p_purchased_at + interval '2160 hours'))
  -- hour intervals: no DST drift (m1); a NULL safety stop (an old-app insert in the build window) = purchase + 90 days
-- backfill (I1 grandfather, refined, pending), every existing row, after starts_pass_clock exists:
--   pass_applies(...) today AND the competition has a score_events row (via its fixtures; re-pin the join)
--     with starts_pass_clock(fixture_id, type, payload)  → clock_started_at = now(), safety_stop_at = now() + 2160 h
--   pass_applies(...) today, no qualifying event yet → clock_started_at null, safety_stop_at = now() + 2160 h
--   pass_applies(...) false today (V343)              → clock_started_at null, safety_stop_at = now()   (stays ended)
-- the stop counts from deploy for every pass alive at V577, so no old purchase date ends one at once
-- re-issue org_has_feature (V537 body, same signature; the pass arm reads pass_ends_at(...) > now())
```
- **Stamp statement:** `update competition_passes … set clock_started_at = coalesce(clock_started_at, now()) where competition_id = <fixture's> and clock_started_at is null and starts_pass_clock($fixture, $type, $payload)`. It is one primary-key read per append and a no-op once stamped.
- **I2 bound (owner, 2026-12-08):** a competition is excluded from the active count while `pass_ends_at(...) > now()`, and after that only while a division of it is started and unfinished, until 90 days after the pass ended (`PASS_UNDER_WAY_DAYS`, `lib/event-pass-window.ts`; the clause is in `liveUnpassedCompetition`, `entitlement-freeze.ts`). Then it counts, finished or not. (Built in C2 fix round 1; this replaces the earlier "or while it has a division with `status = 'active'`", which had no end.)

**Interfaces:** `readPassRow(orgId, competitionId)` (`server/usecases/event-pass/read.ts`; `readPassRowOnce` is the per-request form the pages use) reads the row; `passStatusOfRow(row)` (`lib/event-pass-window.ts`) reads it as `none | waiting{stopsAt} | running{endsAt} | ended{endedAt}`, from `pass_ends_at`; `passScopeOf(row, i18n?)` (`event-pass/scope.ts`) turns it into the rung, the lock reason and the line the client draws. (`passStatus(competitionId)` was written here first and does not exist: every screen reads the row.)

- [ ] **Step 1: failing tests.** Instants are forged. Expected instants are computed in the test from the design's 30 and 90 days (one rulebook row, design §4), never from `pass_ends_at` (m7).
  1. `no qualifying event ever: applies until purchase + 90 days, not after`.
  2. `first match on day 5: applies on day 34, not day 36`.
  3. `first match on day 75: applies on day 89, not day 91 — 15 days` (Q2).
  4. `a withdrawal's cascade forfeit (core.forfeit reason withdrew) as the first event does not start the clock` (I3).
  5. `a non-play event first, then a play event: the clock starts at the play event` (I3, note-then-play; red under the `lastSeq === 0` gate).
  6. `an expunge first does not start the clock; a void or Correct neither clears nor restarts it; a second event is a no-op`.
  7. `a pass bought after play started: clock at purchase`.
  8. `TS hasFeature and SQL org_has_feature agree at day {0, 29, 31, 89, 91} × {no match, match on day 5}` (`checked=10`).
  9. **I2:** `a passed competition with a started, unfinished division stays out of the active count after expiry (nothing freezes mid-event); one whose pass ended with no started division counts again` (#347: the slot is not permanent).
  10. **I1 (refined), through the harness:**
      - a. `an existing pass whose competition has a qualifying event: clock = migration time; it applies 29 days later and not 31, even if bought 80 days before`.
      - b. `an existing pass with no play: the clock stays NULL; a first match 10 days after migration starts it; it applies 29 days after that match and not 31`.
      - c. `an existing pass bought 120 days before migration with no play: it applies the day after migration and on day 89 after it, not day 91` (the stop counts from deploy).
      - d. `an existing pass whose only event is a withdrawal's cascade forfeit is treated as no play` (the backfill calls `starts_pass_clock`).
      - e. `a pass on a completed competition stays ended`.
  11. **m1:** `pass_ends_at` is the same instant under `set timezone 'Europe/London'` across a DST change and under `'UTC'`.
  12. Parity:
      - every reason in `CASCADE_ONLY_FORFEIT_REASONS` → SQL false (count printed)
      - `forEachSport` sweeps every declared event type through `starts_pass_clock`: everything except the named exclusions is true (count printed; zero fails)
- [ ] **Step 2–4:** fail, implement, pass; plus the parity, plpgsql, `public-dashboard-usage-meter` and frozen-competition suites.
- [ ] **Step 5: smoke.** `passGrants` rows:
  - no play ⇒ applies
  - forged past 90 days ⇒ does not
  - after one point is scored ⇒ the status (`passStatusOfRow` over `readPassRow`) is running
- [ ] **Step 6: e2e (I13 browser proof):**
  - `walkthrough/event-pass.spec.ts` shows "Starts at your first match" before play and "Ends {date}" after the first point.
  - Also `walkthrough/frozen-competition.spec.ts`, `public-dashboards.spec.ts`, `pass-scope-w2.spec.ts`, `pass-scope-officials.spec.ts`.
- [ ] **Step 7: mutations, one at a time:**
  - `least(` → `greatest(`: test 3 reds.
  - Drop the cascade-forfeit exclusion: test 4 reds.
  - Reinstate the `lastSeq === 0` gate: test 5 reds.
  - Bare existence instead of the I2 bound: test 9 reds.
  - Backfill the safety stop from `purchased_at`: test 10c reds.
  - Backfill every applying pass with a clock: test 10b reds.
- [ ] **Step 8: commit** `feat(event-pass): the clock starts at the first qualifying event; 30 days with a 90-day stop (V577)`.

---

### Task C3: pass credits come from the catalogue and expire with the pass

**Agents:** implementer `implementer` (Opus, owner-approved: expiry writes ledger rows on two money ledgers) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `server/usecases/event-pass/credits.ts`.
- Modify:
  - V577 §5
  - `stream-credits.ts:80, :196-248, :1071-1110`
  - `online-package/ledger.ts:66` (`planDebit`)
  - `lib/credits.ts:783` (≤ +15 net)
  - `lib/billing.ts:954-955`
  - `lib/pricing-cards.ts:161` (delete `PASS_CREDIT_GRANT`)
  - `lib/pricing-matrix.ts:260-268`
  - the refund and lost-dispute handlers (`lib/billing.ts:1069`, `billing-events/disputes.ts:86`): expire the pass's leftovers in the same transaction as the delete
- Test: `server/usecases/__tests__/event-pass-credits.test.ts` (DB).

**V577 §5 (expand-only):**
- On `org_stream_credits` and `ai_credit_ledger`, re-issue the bucket CHECK, widened with `'pass'`. Confirm the auto-generated names via `pg_constraint` first.
- Add `pass_competition_id uuid` with **no foreign key** (FP14).
- Add `check ((bucket = 'pass') = (pass_competition_id is not null))`.

**Rules:**
- A pass row missing (refunded or lost dispute) reads as ended.
- **Spend order (m6):** soonest-expiring first between the monthly/grant bucket (period end) and pass buckets (`pass_ends_at`); ties go to monthly; then pack.
- The same order applies to `planDebit`.
- Pass stream credits granted before V577 stay in the `pack` bucket they were granted into (`grantPassStreamCredits`, `stream-credits.ts:1080`; the AI side through `recordPassGrant`, `lib/billing.ts:954`). No backfill moves them, so they never expire (m6).

**Interfaces:** `grantPassCredits`, `expirePassCredits(tx, orgId, now)`, `expirePassAiCredits(tx, walletId, now)`. Expiry is lazy, at the existing rollover points, plus the refund and dispute handlers.

- [ ] **Step 1: failing tests.**
  - Grants equal the `event_pass` rows; a webhook replay grants once.
  - Spend order with monthly 1 / pass 10 / pack 3, where the pass ends before the month: pass first. With the month ending first: monthly first.
  - After expiry: the leftover is expired; the pack is untouched.
  - Empty case: a pass never used expires all of it.
  - AI side the same.
  - `a Community org holding a pass gets Community's monthly grant`.
  - **C3 review:** `refund webhook: 2xx, pass leftovers expired once, replay writes nothing`.
  - **C3 review:** `lost dispute: the same`.
  - **C3 review:** `re-purchasing a pass for the same competition after a refund grants again` (new anchor).
  - `a pass row deleted out of band reads as ended at the next rollover`.
  - **m6, the other direction:** `a rollover read while the pass is live expires nothing from the pass bucket`.
  - `a pre-V577 pass grant in pack is untouched by expiry`.
- [ ] **Step 2–4:** fail, implement, pass; plus `stream-credits*`, `online-package*`, `credits*`, `billing-events*`.
- [ ] **Step 5: smoke.** `passGrants`: buying shows `pass` credits; a forged-expired pass shows them gone.
- [ ] **Step 6: e2e:** `walkthrough/stream-credits.spec.ts`, `walkthrough/online-chess-credits.spec.ts`, `walkthrough/event-pass.spec.ts`.
- [ ] **Step 7: mutations, one at a time:**
  - Spend pack before pass: the spend-order test reds.
  - Expire every pass bucket at rollover, ignoring `pass_ends_at`: the live-pass rollover test reds.
- [ ] **Step 8: commit** `feat(event-pass): pass credits from the catalogue; unused ones expire with the pass or its refund (V577)`.

---

### Task C4: the expiry sequence, end to end

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:** `server/usecases/__tests__/event-pass-expiry-sequence.test.ts` (DB). Fixes go only in the owning module.

- [ ] **Step 1: the sequence.**
  - **Setup:**
    - A Community org with a passed competition: division A pre-start at 40, division B started.
    - One competition locked during the pass, one unlocked.
    - 10 pass credits, 4 spent.
  - **Cross the expiry, then assert:**
    - A's 40 stay, and A starts.
    - A 41st pre-start add to A is refused.
    - A late add to B is accepted.
    - The unlocked competition charges the community `fee_bps`; the locked one keeps 250 (Q3).
    - 6 credits are expired; the pack is untouched.
    - **No freeze while B runs (I2).**
    - The next own-channel go-live costs 1 (`todo` until D1).
  - **Then:**
    - Complete B while A is still running: the competition stays out of the active count (A is a started, unfinished division).
    - Complete A as well: the competition counts toward the active count again, as the bounded #347 rule says. It may now be frozen; nothing is running.
    - Withdraw one of A's entrants: adding one back is still refused.
- [ ] **Step 2: run.** Each red is a finding for its owner module.
- [ ] **Step 3: smoke/e2e.** Covered by C2 and C3.
- [ ] **Step 4: mutation.** Exclusion = `pass_ends_at > now()` only: "no freeze while B runs" reds.
- [ ] **Step 5: commit** `test(event-pass): the expiry sequence stops nothing mid-event`.

---

### Task C5: the pass price no longer counts toward Pro (Q1)

**Agents:** implementer `implementer` (Opus, owner-approved: a Stripe credit path on subscription checkout) · reviewer `reviewer-sonnet` (Sonnet)

**Files:** `server/usecases/pass-credit.ts` (1,065 lines) and its importers: `api/billing/checkout/route.ts`, `lib/billing.ts`, `admin-adjustments-log.ts`, `billing-events/refunds.ts`, `billing-events/subscriptions.ts`, the upgrade page.

- **I5:** census C10 decides how much goes.
  - **Zero redemptions:** delete the whole module, its admin pages and pass-credit-only tests.
  - **Any redemption:** delete only the redemption (offer) half. Keep the refund-reversal half and `/admin/pass-credit-reversals` until the last redemption's refund window closes. Record that date in the PR body for G2.

- [ ] **Step 1: failing tests.**
  - `Pro checkout after a pass purchase charges the full Pro price with no coupon`.
  - If C10 > 0: `refunding a pass whose credit was redeemed still reverses the credit` (existing behaviour, kept).
- [ ] **Step 2–4:** fail, delete or modify, pass; plus the `billing-events` suites.
- [ ] **Step 5: smoke.** PR smoke CI `billingGroupRoundTrip`.
- [ ] **Step 6: e2e:** `billing.spec.ts`, `payments-hardening.spec.ts`.
- [ ] **Step 7: mutation.** Re-add the coupon line: the first test reds.
- [ ] **Step 8: commit** `refactor(billing): the Event Pass price no longer counts toward Pro`.

**Batch C gate:**
- counts
- `SM(passGrants)`
- an **Opus review** (`reviewer`) of the batch's money path (I15), answering the four questions
- the C specs dispatched

---

## Batch D — streaming: cost per path, courts at once, the choice, chess

### Task D1: a stream's cost is decided at start from one table and charged at go-live

**Agents:** implementer `implementer` (Opus, owner-approved: credit charge per path) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `server/relay/domain/stream-cost.ts`; tests `stream-cost.test.ts` and `stream-credit-charge.test.ts` (DB).
- Modify:
  - V577 §6
  - `session.ts:91-145`
  - `start.ts:357-401` (reads `hasFeature(orgId, "streaming.own_channel_free", competitionId)`)
  - `apply.ts:112-140` (consumes only when `creditCost === 1`; otherwise records a `credit_waived` event)
  - `session-row.ts`/`persist.ts`

**V577 §6:** `alter table fixture_stream_sessions add column credit_cost smallint not null default 1 check (credit_cost in (0, 1));`. An old-app insert gets 1, which is what it charges.

**Interfaces:**
```ts
export type StreamPath = "obs" | "own_channel" | "seazn" | "composed";
export function streamPathOf(a: { mode: "passthrough" | "composed"; targetKind: TargetKind | "obs" }): StreamPath;
export function streamCost(path: StreamPath, a: { ownChannelFree: boolean }): { credits: 0 | 1; reason: "obs_free" | "event_pass" | "per_match" };
// obs 0 · own_channel 1, waived by own_channel_free (youtube, facebook, twitch, kick, custom_rtmp) · seazn 1 · composed 1
// composed = overlay drawn on Seazn servers (API only), not a destination; Q4 is about destinations. Reviewer: confirm with the owner.
```

- [ ] **Step 1: failing tests.**
  - Pure, against the design §6 table as amended by Q4:
    - every path × `ownChannelFree` (`checked=8`)
    - `streamPathOf` over the six V541 kinds (`checked=6`)
  - DB:
    - `a go-live to each own-channel kind on a passed competition with balance 0 is admitted, writes no consume row, stores 0 and a credit_waived event` (five kinds, count printed)
    - `without a pass: refused no_credits`
    - `Seazn-hosted on the pass consumes 1`
    - `the pass ending between start and go-live does not change what is charged`
    - `OBS writes nothing`
  - **I13 sequences:**
    - `start → end → start again on the next match charges per its own destination`
    - `a restart inside the window stays free`
    - `switching the destination between matches from own channel to Seazn charges 1 on the second match only`
- [ ] **Step 2–4:** fail, implement, pass; plus `stream-sessions*`, `relay/domain*`, `stream-credits*`. Enable C4's `todo`.
- [ ] **Step 5: smoke.** The charge is unreachable on a relay-less server (start refuses `ingest_unavailable`). The Phone tab HTML carries the per-destination cost (D3).
- [ ] **Step 6: e2e (I13 browser proof):**
  - Extend `walkthrough/stream-credits.spec.ts`: a passed competition's own-channel go-live leaves the balance unchanged and shows "Free with your Event Pass".
  - Also `walkthrough/capture-panel-pr2.spec.ts`, `walkthrough/seazn-hosted.spec.ts`, `walkthrough/stream-relay.spec.ts`.
- [ ] **Step 7: mutation.** Drop the `creditCost === 1` guard: the waived test reds.
- [ ] **Step 8: commit** `feat(streaming): OBS free, own-channel streams free on a live pass, Seazn-hosted one credit; cost decided at start (V577)`.

---

### Task D2: courts streaming at once

**Agents:** implementer `implementer` (Opus, owner-approved: moved from D5 by the review — lock order on the one start path) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `stream-sessions/courts.ts`; test `stream-courts-at-once.test.ts` (DB).
- Modify:
  - `session.ts:21,91,129`
  - `start.ts:401,444` (limit pre-tx; in the insert tx, `lockOrg` first, then count, then re-admit)
  - `refusals.ts`
- Copy (plural, m5): `stream.refusal.courtsAtOnce.one` / `.other`, "{n} court is streaming…" / "{n} courts are streaming, the most your plan allows at once. End one to start this match."

**Interfaces:** `COURT_HOLDING_STATES` (`ACTIVE_STATES` minus `ending`); `countCourtSessions(tx, orgId, exceptCourtLinkId)`; `AdmitInput.courts`.

- [ ] **Step 0: lock-order audit (m5).** Write a table into the task report: every path that takes the `org:` lock or a stream-target/session lock, with file:line and order. This includes `apply.ts:101` (org, then row), `consumeForSession`, chess `planDebit`, `start.ts:444`, and the `fixture_stream_settings … for update` row lock at `start.ts:464` (taken on a court link's start; `setCourtStream` holds the same lock). No path may take a target or row lock before the org lock.
- [ ] **Step 1: failing tests.**
  1. Community at the limit: the next start is refused 402.
  2. `ending` holds no court.
  3. The pass's 8 applies, free streams included.
  4. Two orgs on one Pro bill each run 4.
  5. A court link moving to its next match is admitted.
  6. A race at limit−1 admits exactly one.
  7. A NULL limit admits any number; OBS is never counted.
  8. **I13 sequence:** `end one, then start: admitted`.
- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: smoke.** Unreachable (as D1); stated.
- [ ] **Step 6: e2e (I13):**
  - Extend `walkthrough/court-stream.spec.ts`: a Community second court start shows the refusal copy.
  - Also `walkthrough/stream-credits.spec.ts`, `walkthrough/capture-auto.spec.ts`.
- [ ] **Step 7: mutations, one at a time:**
  - Count `ACTIVE_STATES`: test 2 reds.
  - Drop `lockOrg`: test 6 reds at least once in 5 runs.
  - Drop the court-link exclusion: test 5 reds.
- [ ] **Step 8: commit** `feat(streaming): courts streaming at once, per organisation, 1 / 4 / 8`.

---

### Task D3: the streaming choice shows its cost — per match and on the court switch

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Required reading:** `frontend-design`.

**Design direction:**
- Existing picker rows and cards. The cost is a quiet second line per destination: "Free with your Event Pass" in the existing emerald, "1 Seazn credit" in slate.
- The court-stream sheet's destination radios carry the same line (m9).
- No per-match suggestion and no detection.

**Files:**
- `server/stream-panel-context.ts`
- `phone-tab-body.tsx:252-275`
- `seazn-destination-card.tsx:181`
- `app/o/[orgSlug]/streaming/page.tsx:32`
- **m9:** `components/v2/match-day/court-stream-sheet.tsx:40,75`. Court, auto and phone starts stream to the org's default destination when nothing was chosen (`server/usecases/stream-codes.ts:498-519`), so a credit is spent with no pick and no cost shown. The court switch is where that cost shows: its destination radios carry the cost line when the default would spend a credit.
- Copy (4 locales):
  - `stream.cost.freeEventPass`, `stream.cost.oneCredit`
  - `streaming.seazn.cost`
  - `streaming.seazn.why.*`
  - `matchDay.courtStream.costPerMatch`: "Uses 1 Seazn credit per match."
- Tests: `fixture-stream-panel.test.tsx`, `seazn-destination-card.test.tsx`, `court-stream-sheet.test.tsx`.

- [ ] **Step 1: failing tests.**
  - Each picker row shows `streamCost` for its kind: free on a passed fixture for own channels, 1 for Seazn, 1 everywhere without a pass.
  - The court sheet shows the cost line on a costed default and none on a free one.
  - The card's reasons render in every locale.
  - Off sale ⇒ the card is absent.
- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: smoke.** The fixture page HTML carries the costs (anchored on `="`).
- [ ] **Step 6: e2e:** `walkthrough/capture-panel-pr2.spec.ts`, `walkthrough/streaming-destinations.spec.ts`, `walkthrough/seazn-hosted.spec.ts`, `walkthrough/court-stream.spec.ts`. The mobile specs run at the Batch D gate (m11).
- [ ] **Step 7: UI.** Two options; recommend; the owner picks; shots at 320 / 768 / 1280.
- [ ] **Step 8: mutation.** Hard-code "1 Seazn credit": the passed-fixture test reds.
- [ ] **Step 9: commit** `feat(streaming): every destination and the court switch show their cost; Seazn-hosted says when it is the better choice`.

---

### Task D4: online chess at 2 credits per 16 (4 with cameras); a package keeps the rate it was priced at

**Agents:** implementer `implementer` (Opus, owner-approved: a re-sized or untouched old-rate package must be neither overcharged, refunded unpaid credits, nor refused (FP8)) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- `lib/online-chess-package.ts:13-33`
- the six valuation sites (FP8): `pay.ts:111-128` (`assertBooks`), `quote.ts:179`, `quote.ts:189`, `online-receipt.ts:198`, `online-size-options.ts:43`, `online-size-options.ts:97`
- `quote.ts:175` and `format.ts:128` (new quotes at the catalogue rate)
- the three client callers
- `api-v1/schemas/online-package.ts:17,36-37`
- `help-tokens.ts:95-96`
- V577 §7

**V577 §7 (expand-only):** `alter table division_online_packages add column credits_per_16 smallint not null default 1;`. Existing rows and old-app inserts are rate 1, which is what they were charged.

**Rules:**
- A new purchase stores the catalogue rate (`getLimit(org, "online_chess.credits_per_16", competition)`, read before the transaction; missing → `online_price_unread`).
- Held value = `credits_paid − credits_refunded − credits_forfeited`.
- `assertBooks` values the row at **its own** `credits_per_16`.
- Any paid change re-prices at the catalogue rate and writes it to the row.

- [ ] **Step 1: failing tests.**
  - **I6:** `an untouched old-rate package passes assertBooks, its receipt holds what it paid, and its size options show its own price`.
  - `16 at rate 1 resized to 32 owes the new 32 price − 1`.
  - `32 at rate 1 moved down to 16 refunds nothing`.
  - `a fresh quote for 16 with cameras costs 2 × the catalogue rate`.
  - `an unread rate refuses and debits nothing`.
  - Sweep `ONLINE_SIZES` × cameras (`checked=10`).
  - Harness: `rows before V577 read rate 1`.
- [ ] **Step 2–4:** fail, implement, pass; `openapi:gen`.
- [ ] **Step 5: smoke.** PR smoke CI chess rows. `/help/sports/chess` renders `ONLINE_SIZES.length` rows.
- [ ] **Step 6: e2e:** `walkthrough/online-chess-credits.spec.ts`, `online-chess-desk.spec.ts`, `online-chess-credits-tab-shots.spec.ts`.
- [ ] **Step 7: mutation.** `assertBooks` at the catalogue rate: the untouched-package test reds.
- [ ] **Step 8: commit** `feat(chess): 2 credits per 16 players; a package keeps the rate it was priced at (V577)`.

---

### Task D5: the prices commit — Seazn-credit packs and the Event Pass (last commit before merge)

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**When:** this runs after every other PR 1 task and after F6, as the **last commit before merge** (I12). No task runs `stripe:sync` from the branch. After merge, `stg.yml` syncs the sandbox; `prod.yml` syncs live after the tag deploy (A4).

**Files:**
- `lib/stream-credit-packs.ts:86-88`:
  - gbp 179 / 749 / 2499
  - eur 199 / 849 / 2799
  - usd 199 / 899 / 2999
  - inr 9900 / 44900 / 149900
- `config/stripe-plans.json` `event_pass`: `unit_amount` 2999, `eur` 2799, `gbp` 2499, `inr` 149900
- `lib/__tests__/stream-pack-prices-final.test.ts`

- [ ] **Step 1: failing tests.**
  - The pack table and pass amounts match the design §6/§2 tables, as the rulebook, once.
  - `credits bought at the old price stay spendable`.
  - The pack drift guard and the A4 pass drift guard refuse a fake live price at the old amount.
- [ ] **Step 2–4:** fail, edit, pass; plus F5's sweep, which now finds the new amounts typed nowhere.
- [ ] **Step 5: smoke.** `streamCreditsAdmin` (PR smoke CI; sandbox is synced after merge).
- [ ] **Step 6: e2e:** `walkthrough/stream-credits.spec.ts`, `walkthrough/event-pass.spec.ts`, after the merge-time sandbox sync.
- [ ] **Step 7: mutation.** Change one `inr` amount: the rulebook test reds.
- [ ] **Step 8: commit** `feat(prices): Seazn-credit packs and the Event Pass at the 2026-12-06 prices`.

**Batch D gate:**
- counts
- reviewer-sonnet
- the D specs and all 19 mobile specs
- owner sign-off for D3

---

## Batch E — Enterprise removed

### Task E1a: unknown plan keys and unknown prices resolve to Community; the API rate reads the resolved plan

**Agents:** implementer `implementer` (Opus, owner-approved via the I15 split: access and billing resolution for every org) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `lib/plan-keys.ts`; tests `plan-keys.test.ts`, `api-key-rate-plan.test.ts` (DB).
- Modify:
  - `lib/types.ts:246`
  - `lib/entitlements.ts:102,248-315`
  - `lib/billing.ts:716-722` (`planKeyForPrice`: unknown price → community)
  - `lib/viewer-plan.ts:36-58,82`
  - `server/api-v1/auth.ts:96-101`

**Interfaces:** `knownPlanKey(raw): PlanKey`; `isPaidPlan = knownPlanKey(k) === "pro"`; `ViewerPlan = "community" | "pro" | "unknown"`.

- [ ] **Step 1: failing tests.** Seed the unknown-key cases with `subscriptions.plan_key = 'event_pass'`. The FK (`V101__billing.sql:30`, `plan_key … REFERENCES plans(key)`) refuses a key with no `plans` row, and the `enterprise` row goes in G1 (m8).
  - `knownPlanKey` sweep (count printed).
  - `a cancelled Pro org's API key gets the free rate; a Pro org gets the Pro rate` (from `KEY_RATE`).
  - `an unknown plan key resolves Community everywhere`.
  - `a subscription webhook naming an unknown price resolves Community and throws nothing`.
- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: smoke.** `v1`: a cancelled-Pro read key reports the free limit.
- [ ] **Step 6: e2e:** `walkthrough/settings-entitlement-gates.spec.ts`.
- [ ] **Step 7: mutation.** `auth.ts` back to the raw key: the cancelled-Pro test reds.
- [ ] **Step 8: commit** `fix(plans): unknown plan keys and prices are Community; the API rate reads the resolved plan`.

---

### Task E1b: `api.write` and badge removal are staff-granted; the Seazn badge stays everywhere

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- `lib/feature-copy.ts:168,180,327-408` (`STAFF_GRANTED_FEATURES`; `featurePlan(): "pro" | "staff"`)
- `components/upgrade-gate.tsx:135,176-188`
- test `server/__tests__/seazn-mark-surfaces.test.ts` (DB)

- [ ] **Step 0: surfaces that show the Seazn badge or watermark today** (Q5). Re-pin each at build. Grep `-a -i -E 'branded|showBadge|poweredBy|AttributionLink|OverlayWatermark|seazn\.club|Seazn Club|SEAZN_QR_LOGO'` and add any surface missed.

  | # | Surface | Renders the mark | Gate today |
  |---|---|---|---|
  | 1 | Public site footer, every `/live/<org>/…` page | `app/(public)/live/[orgSlug]/layout.tsx:127-132` | hidden when `org.branded` |
  | 2 | `org.branded` (feeds 1, 3, 4) | `server/public-site/data.ts:568` | the gate |
  | 3 | News post OG image and story PNG | `server/og/post-card.tsx:73,250`; callers `news/[postSlug]/opengraph-image.tsx:42`, `story.png/route.tsx:45` | `showBadge: !branded` |
  | 4 | Competition hub payload | `server/public-site/competition-hub.ts:1194` | `org.branded` |
  | 5 | Embed widgets | `app/embed/divisions/[id]/[widget]/page.tsx:296` | always |
  | 6 | Stream overlay watermark | `components/overlay/core/overlay-core.tsx:497` → `core/watermark.tsx:26` | always |
  | 7 | Match poster PNG | `server/og/match-poster.tsx:826`; `match-poster-data.ts:116` | always |
  | 8 | Competition poster PDF | `poster.pdf/route.ts:223` | always |
  | 9 | Every email | `lib/email-templates/html/base.html:56,102,105` | always |
  | 10 | YouTube broadcast description | `server/youtube/title.ts:90`; `prepare.ts:336` | always |
  | 11 | Every QR code | `lib/seazn-qr.ts:19,69,113` | always |
  | 12 | Seazn Games pages | `app/games/page.tsx:94`, `app/games/[slug]/page.tsx:80,107` | always; not organisation-scoped |

- [ ] **Step 1: failing tests.**
  - `a manage-scoped key is 402 without an api.write override and created with one`.
  - `badge removal follows the dashboard.branding override`.
  - **The badge regression:** one row per surface, with a driver that produces its real output and a matcher.
    - For each org-scoped row × {Community, Pro, Community + Event Pass}, the mark renders.
    - Row 12 is asserted once, with its reason.
    - Prints `surfaces=N cases=M`; N below the table count, or M = 0, fails.
    - Positive pair: a staff `dashboard.branding` override hides rows 1 and 3 and still shows rows 5–11.
- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: smoke.** `planLimits`: `/live/<org>` HTML for Community, Pro and a passed competition contains the `layout.poweredBy` text (count printed).
- [ ] **Step 6: e2e:** `enterprise-gate.spec.ts` (rewritten as the staff gate), `e2e/mobile/public-pages.spec.ts`, `public-dashboards.spec.ts`.
- [ ] **Step 7: mutation.** Grant `dashboard.branding` on Pro in a scratch schema: the regression reds on rows 1 and 3.
- [ ] **Step 8: commit** `feat(plans): staff grant api.write and badge removal; the Seazn badge stays on every surface`.

---

### Task E2: Enterprise subscriptions repointed to Pro, with an override for everything Enterprise did better

**Agents:** implementer `implementer` (Opus, owner-approved: the Enterprise repoint migration) · reviewer `reviewer-sonnet` (Sonnet)

**Files:** V577 §8; `server/__tests__/v577-enterprise-migration.test.ts` (harness).

**V577 §8 (expand-only; the `enterprise` rows stay until G1):**
- For each `subscriptions.plan_key = 'enterprise'` (census C5): repoint to `'pro'`.
- **I7:** compute the full `enterprise`-vs-`pro` row diff inside the migration, from `plan_entitlements`. Insert an `org_entitlement_overrides` row with Enterprise's value for EVERY key where Enterprise is better:
  - bool: true beats false or missing
  - caps: NULL beats an int, then the larger wins
  - fee keys: the lower wins
  - `api.write` and `dashboard.branding` are among them.
- Exception: keys the owner lists as an accepted loss. The default list is empty; the PR body prints each key and value written.
- **`expires_at` = the subscription's `comped_until`** (null for paying subscriptions). Reason: `'enterprise retired 2026-12'`.

- [ ] **Step 1: failing tests.**
  - `an Enterprise org before V577 is a Pro org after it, resolving every key at least as well as before` (sweep the enterprise rows; count printed).
  - `a comped Enterprise org's overrides expire with its comp`.
  - `Community and Pro orgs are untouched`.
- [ ] **Step 2–4:** fail, append §8, pass; plus parity and plpgsql.
- [ ] **Step 5: smoke.** Rewrite the `setPlan(…,'enterprise')` usages (`scripts/smoke/main.ts`, `suites/aboveProRung.ts`) as staff overrides.
- [ ] **Step 6: e2e:** `enterprise-gate.spec.ts`, `walkthrough/settings-add-ons-drive.spec.ts`.
- [ ] **Step 7: mutation.** Skip the `pro` comparison and write only `api.write`: the "at least as well" sweep reds.
- [ ] **Step 8: commit** `feat(plans): Enterprise subscriptions move to Pro with overrides for everything Enterprise did better (V577)`.

---

### Task E3a: tests stop reading Enterprise

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — tests seat.

- [ ] **Step 1: find the work** (once): `git grep -I -i -l enterprise -- 'apps/web/src/**/__tests__/**' apps/web/e2e scripts/smoke`.
- [ ] **Step 2: edit or delete** each test that reads Enterprise. Add no absence test.
- [ ] **Step 3: run** each touched file; counts are pasted.
- [ ] **Step 4: commit** `test: no test reads the Enterprise plan`.

---

### Task E3b: no customer or staff surface names Enterprise

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — copy seat, first.

**Files:**
- `plan-badge.tsx:6-16`
- `lib/currency.ts:243-248`
- `entitlement-admin.ts:45-57`
- `pricing-matrix-server.ts:32`
- `pricing-matrix.ts` (staff-granted rows)
- `pricing/page.tsx:531-546`
- `copy-truth.ts:896-1020,3235,3646-3651`
- dictionaries
- help tokens and pages

- [ ] **Step 1: find the work** (once): the non-test half of the Enterprise grep.
- [ ] **Step 2: failing test.** `the pricing page's staff-granted rows render "Contact us" in every locale` (`checked=8`).
- [ ] **Step 3–4:** edit in 4 locales, then pass.
- [ ] **Step 5: smoke.** PR smoke CI.
- [ ] **Step 6: e2e:** `pricing-v18.spec.ts`, `pricing-v3.spec.ts`, `e2e/mobile/public-pages.spec.ts`.
- [ ] **Step 7: mutation.** Render the staff rows as a Pro tick: the test reds.
- [ ] **Step 8: commit** `docs(copy): Enterprise removed from every surface`.

**Batch E gate:**
- counts, including `surfaces=N cases=M`
- reviewer-sonnet
- dispatch

---

## Batch F — every surface reads the data

- **m10:** "Up to 3 hours" and "1 credit per match" are typed in 13 files (the review's count).
  - Re-measure in F1 Step 0: `git grep -a -i -l -E '3 hours|1 (seazn )?credits? (per|a) match' -- apps/web`.
  - Their sources are `MAX_DURATION_MINUTES` (`server/relay/config.ts:73`) and the `stream-cost.ts` table (`streamCost`).
  - F1 and F2 interpolate both. F5's needles include both.

All UI tasks:
- Required reading: `frontend-design`. House theme; mobile-first.
- Shots at 320 / 768 / 1280 (F3 at 1280).
- Owner per-screen sign-off on `:8765`.

### Task F1: marketing reads the figures

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — copy seat.

**Design direction:**
- The pass hero ticket's price comes from `passPrice`.
- The matrix gains rows "Courts streaming at once" and "Streams to your own channel free".
- Pro's entrant cell reads "Format maximum".

**Files:**
- `pricing/page.tsx`, `pricing-cards.ts`, `pricing-matrix.ts`, `ticket-stubs.tsx`
- `product/streaming/page.tsx:79`
- `marketing.json` keys `:479,480,532,559,564,572,580,641,721,1408,1409,1422,1483,1484` (en lines). The "3 hours" lines `:480,564,580` interpolate from `MAX_DURATION_MINUTES / 60` (m10).
- demos and screenshots

- [ ] **Step 0: find the work** (once), including the m10 phrases (see the Batch F header).
- [ ] **Step 1: failing tests.**
  - Every plan-card figure equals its catalogue cell (count printed).
  - The hero price equals `passPrice` per currency.
  - The pack line comes from `STREAM_CREDIT_PACKS`.
  - The match length comes from `MAX_DURATION_MINUTES`.
- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: smoke.** `marketing`.
- [ ] **Step 6: e2e:** `marketing-home.spec.ts`, `marketing-product.spec.ts`, `pricing-v18.spec.ts`, `pricing-v3.spec.ts`, `i18n-pseudo.spec.ts`, `e2e/mobile/public-pages.spec.ts`.
- [ ] **Step 7: shots.**
- [ ] **Step 8: mutation.** Type the pass price into the hero: F5 and the hero test red.
- [ ] **Step 9: commit** `feat(marketing): pricing and product pages read every figure`.

### Task F2: in-product surfaces and emails read the figures

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — copy seat.

**Design direction:** pass status "Starts at your first match" / "Ends {date}" / "Ended {date}" from `passStatusOfRow` (over `readPassRow`), in the existing pass row.

**Files:**
- billing page, `billing-pass-purchases.tsx`, `competition-pass-entry.tsx`, `upgrade-gate.tsx` copy
- `billing-stream-credits.tsx:197`, `buy-stream-credits.tsx:115-119`, `fixture-stream-panel/credits.tsx:273-277`
- `package-host.tsx:182`, `open-pay-receipt.tsx:63`
- `ui.json` keys `:1875,7505,7506,7509-7512`; the "3 hours" at `:7505` and `:7548` come from `MAX_DURATION_MINUTES` (m10)
- `emails.json` pass and plan mails
- `feature-copy.ts`

- [ ] **Step 0: find the work**, including the m10 phrases (see the Batch F header).
- [ ] **Step 1: failing tests.**
  - Plural monthly note with `n` from the plan's rate.
  - Each status kind (`passStatusOfRow`) renders.
  - The pass email lists the `event_pass` rows.
  - The match length comes from the constant.
- [ ] **Step 2–4:** fail, implement, pass.
- [ ] **Step 5: smoke.** PR CI.
- [ ] **Step 6: e2e:** `billing.spec.ts`, `walkthrough/stream-credits.spec.ts`, `e2e/mobile/billing-panel.spec.ts`, `walkthrough/event-pass.spec.ts`.
- [ ] **Step 7: shots.**
- [ ] **Step 8: mutation.** A literal "1" in the monthly note: the plural test reds.
- [ ] **Step 9: commit** `feat(billing): in-product plan, pass and credit copy reads the catalogue`.

### Task F3: /admin shows the new catalogue (1280 only)

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- `app/admin/entitlements/page.tsx`
- `app/admin/orgs/[id]/page.tsx`
- `admin-plan.ts`
- `admin-adjustments-log.ts` (labels for `pass`, `expire`, `credit_waived`)
- the overrides UI (staff-granted keys labelled; `fee_bps` shown as a percent, from A2a)

- [ ] **Step 1: failing test.** One column per plan, plus `event_pass`, and a row per new key (count printed).
- [ ] **Step 2–4:** fail, implement, pass. No mutation (owner 12-06, /admin).
- [ ] **Step 5: e2e:** `walkthrough/settings-admin.spec.ts`, `walkthrough/stream-credits-admin.spec.ts`, `walkthrough/admin-extra-org-places.spec.ts`.
- [ ] **Step 6: shot** at 1280.
- [ ] **Step 7: commit** `feat(admin): the plan matrix, org page and ledger labels show the new catalogue`.

### Task F4: help and blog follow the product; off-sale and switched-off offers hide in help

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — help seat.

**Files:**
- `server/help-tokens.ts:15-49`
- the help pages listed in revision 2 (Pro entrants token ×6, the pass pages, `match-credits.md:10`, `match-day-stream.md:32`)
- `blog/what-you-need-to-stream-a-match.md:67` (made figure-free, linking `/pricing`: the blog runs no help tokens)
- `server/help-content.ts`

**Tokens:**
- `{{price:<SellableId>}}` renders every currency of that sellable from `stripePlans` / `STREAM_CREDIT_PACKS`.
- **I11 (off sale):** `{{#onsale <SellableId>}}…{{/onsale}}` renders its body only while the id is on sale. A bare `{{price:id}}` for an off-sale id outside such a block throws, naming the page.
- **I11 (booleans):** `{{#feature <key> <plan>}}…{{/feature}}` renders its body only while the cell is true, e.g. `streaming.own_channel_free`. No boolean is typed in prose.
- NULL phrase table: `entrants.per_division.max` → "the format's maximum". Any other NULL throws.

- [ ] **Step 0: find the work** (once).
- [ ] **Step 1: failing tests.**
  - `{{price:event_pass}}` renders the four currencies from `stripePlans`.
  - `{{#onsale event_pass}}` hides its body with the switch off, and shows it on.
  - `{{#feature streaming.own_channel_free event_pass}}` hides when the cell is false.
  - Pro entrants render "the format's maximum".
  - An unlisted NULL throws.
  - Every help page renders (count > 0).
- [ ] **Step 2–4:** fail, implement, pass; docs-follow-product B.4 and C.4 sweeps.
- [ ] **Step 5: smoke.** `/help/billing/event-pass` and `/help/billing/plans`: 200, with no raw token.
- [ ] **Step 6: e2e:** `e2e/mobile/help.spec.ts`, `blog.spec.ts`.
- [ ] **Step 7: mutation.** Ignore the switch in `{{#onsale}}`: the hide test reds.
- [ ] **Step 8: commit** `docs(help): figures, prices and switches as tokens; the pass clock explained`.

### Task F5: no money figure is typed anywhere a person reads

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — help seat, second.

**Files:** `lib/__tests__/no-typed-figures.test.ts`. This is a positive single-source rule, not a removal guard.

**The sweep:**
- **Needles:** every pack and pass amount × currency, formatted as surfaces format money; plus the pack-size line from `STREAM_CREDIT_PACKS`; plus `MAX_DURATION_MINUTES / 60` + " hours"; plus "{n} credit per match" for each `streamCost` value (m10).
- **Scanned:** dictionaries ×4, `content/help`, `content/blog`, `app/[lang]/(marketing)/**`, email templates and the Stripe descriptions.
- **Report:** prints `needles=N files=M hits=0`; N = 0 or M = 0 fails.

- [ ] **Step 1: write and run.** Each hit is fixed in its owning file.
- [ ] **Step 2: mutation.** Type the 5-credit GBP price into `en/marketing.json`: the sweep reds.
- [ ] **Step 3: commit** `test(copy): no money figure or match length is typed into copy, help, blog, emails or Stripe descriptions`.

### Task F6: e2e and smoke pins move with the catalogue

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — tests seat, after E3a.

**Files:** the e2e specs and smoke suites that pin an old figure. The review counted 27 e2e files and 13 smoke files; re-measure in Step 0.

- [ ] **Step 0: find the work** (once): grep `apps/web/e2e` and `scripts/smoke` for the old caps (64, 8 teams, 3 competitions, 20 divisions), the old fee percents, the old pack and pass amounts, `event_pass_l` and size packs. List the files with counts in the task report.
- [ ] **Step 1: re-derive each pin** from the catalogue: the entitlements API, the config import, or `MAX_DURATION_MINUTES`. Never retype a figure. Delete a pin whose subject is removed; add no absence test.
- [ ] **Step 2: verify.**
  - Smoke: `SM(<suite>)` for each selectable suite touched; PR smoke CI for the rest.
  - e2e: the orchestrator dispatches every touched spec, listed.
- [ ] **Step 3: mutation.** Re-type one cap as a literal: its spec reds on the next dispatch, which proves the pin reads the catalogue. Record the run id.
- [ ] **Step 4: commit** `test(e2e,smoke): figure pins read the catalogue`.

**Batch F gate:**
- counts
- owner per-screen sign-off
- the F specs plus all 19 mobile specs, listed

---

## PR 1 final gate (orchestrator)

- [ ] Re-run every batch's scoped counts.
- [ ] `T` over the whole branch diff vs `origin/main`, plus importers; eslint `--max-warnings 0`; `openapi:gen` clean.
- [ ] Re-check V577's number against every origin branch.
- [ ] **D5's prices commit is the last commit.**
- [ ] ONE full CI e2e dispatch; read every job, and check that the mobile file count is 19.
- [ ] Final whole-branch review: `reviewer` (Opus, owner-approved), answering the four questions per batch.
- [ ] PR body:
  - docs-follow-product checklist
  - the A1 override list
  - the E2 override table
  - census C9 / C10 / C11 outcomes
  - Found, not fixed
  - "PR 2 (batch G) follows after prod has run this ≥ 24 h"

---

## PR 2 — Batch G: the contract (after prod has run PR 1's app for at least 24 hours)

**Precondition (orchestrator):**
- The PR 1 tag is deployed to prod, at least 24 hours ago. That is longer than any Stripe Checkout session minted by the old app can stay open.
- If C5 kept the pass-credit reversal half, its last refund window has also closed.
- A new branch from `origin/main`, in a new worktree.

### Task G1: the contract migration

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) · Opus proposed: it drops the money columns the previous app version read (owner decides)

**Files:** `db/migration/deltas/V<next>__plan_limits_contract.sql` (next free number at build); its harness test (suffix lookup).

**What it drops:**
- `competitions.fee_percent`, `registration_groups.fee_percent`
- the `registration.fee_percent` plan and override rows
- `pass_applies(text, date, date)`. List live callers first with `select proname from pg_proc where prosrc like '%pass_applies%'` and print the count; `org_has_feature` must already be off it after V577.
- the `event_pass_l` and `enterprise` entitlement rows, then their `plans` rows. The FKs at `V101:30,47` and `V271:9` refuse if any subscription or pass still points at them; that refusal is the guard.

- [ ] **Step 1: test.**
  - `the contract applies on a PR-1 schema seeded with every repointed row`.
  - `the PR-1 app's suites for fees, pass clock and plans stay green on the contracted schema` (the scoped list from A2a, C2 and E2).
  - No absence test.
- [ ] **Step 2–4:** fail, write, pass.
- [ ] **Step 5: commit** `refactor(db): drop the percent fee columns, pass_applies and the retired plan rows`.

### Task G2: the contract code

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Remove:**
- the `fee_percent` dual-write (A2a)
- the legacy-metadata ×100 reader (`checkout-completion.ts:160-170`)
- `registration.fee_percent` from `LOWER_IS_BETTER`
- the size-pack fulfilment limb (`billing-events/checkout.ts:50`) and `lib/size-packs.ts`'s remainder
- the pass-credit reversal half, if C5 kept it and its window has closed

`addonBonus` keeps honouring bought `org_addons` rows.

- [ ] **Step 1:** edit or delete the tests that read the removed code. The replacements' positive tests from PR 1 stay.
- [ ] **Step 2:** scoped vitest plus `T`; `openapi:gen` clean.
- [ ] **Step 3: commit** `refactor(billing): remove the expand-phase dual-writes and legacy readers`.

**PR 2 gate:**
- counts
- reviewer-sonnet
- the specs covering fees and the pass (`payments-hardening.spec.ts`, `walkthrough/event-pass.spec.ts`, `walkthrough/registration-pay-page-card.spec.ts`) dispatched
- PR smoke CI

---

## Deploy (owner go = the tag push; only the hand archives are manual)

**PR 1:**
1. The orchestrator re-runs the A0 census on prod (SELECT) and refreshes A1's override list.
2. Staff apply the overrides through `/admin` (each writes its `staff_audit_log` row), **before** the tag.
3. (m13, pending) Staff email the Pro payers (census C12) that the card fee moves from 2% to 3%, before the tag.
4. **The owner pushes the tag. This is the go.** `prod.yml` then runs on its own: Flyway migrate (V577, expand-only, so the running app is unaffected), build, `flyctl deploy`, then `stripe:sync` (live prices, after deploy; A4).
5. (m12) Post-deploy prod SELECTs, all positive. With no pin tests, these are the only witness for a typo in a figure:
   - every `plan_entitlements` row V577 inserted or changed (A1 §1–§2, A2a §3), compared by hand with the design's §2/§6 tables; print the number of rows compared
   - the synced `event_pass` and pack amounts in `plans` and Stripe, compared with design §2/§6
   - every row with a `fee_percent` has `fee_bps = fee_percent × 100` (the counts match)
   - existing passes match C9's split: with play, `clock_started_at` = the migration time; without, NULL; every live one has `safety_stop_at` = migration + 90 days
   - every former Enterprise org is on `pro` with its §8 overrides
   - every step-2 override is present
   - `plans.stripe_price_id_onetime` for `event_pass` is the newly synced id
6. Hand archives, the only manual Stripe work:
   - after merge, in the **sandbox**: the L price, the size-pack price, and any Enterprise price
   - after the prod deploy, the same in **live**

**PR 2:** after the 24-hour precondition, the owner pushes its tag. There are no manual steps.

---

## Open questions

These rulings are pending the owner's confirmation; the coordinator is confirming them. They are applied in this plan as recommended:
- C1 (two PRs)
- I1 (grandfather, refined: an existing pass with play starts at deploy; one without waits for its first match; the stop counts from deploy)
- I2 (bounded exclusion)
- I9 (saving on remaining unpaid places)
- m13 (Pro fee email)

D1 carries one reviewer note: the server-composed path (API only) keeps its credit on the pass, read as outside Q4's "destinations".
