# Plan limits, Event Pass, Enterprise removal and streaming credits: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task by task. Steps use checkbox (`- [ ]`) syntax for tracking.

> **Revised 2026-12-06 (same day, before any build)** for two owner requirements relayed by the coordinator: (1) the plan follows the `codebase-design` skill, the `frontend-design` skill and standard engineering practice (see **Architecture**, the engineering lines in **Global Constraints**, and the design direction in every UI task); (2) every task names its agent types and models (the **Agents** line under each title and the **Agents and seats** table).

> **Revised 2026-12-06 (second pass) with the owner's answers to Q1–Q6 and the Opus approvals** — see **Owner rulings** below. Where a ruling differs from the design (Q4: free streaming on the pass covers every own channel, not only YouTube), the ruling wins. New owner requirement folded in: the Seazn badge and watermark stay on every surface that shows them today (E1).

**Goal:** Community gets tighter limits and more Seazn credits, Pro and a single Event Pass get the 2026-12-06 figures, Enterprise disappears, and streaming is charged per path (OBS free, own-channel streams free on a live pass, Seazn-hosted one credit) with a courts-at-once limit. Every figure is read from one place, and every sellable thing has an off switch.

**Architecture:** Figures stay in `plan_entitlements` and are read through the two interfaces that already exist (`getLimit`/`hasFeature` per organisation, `loadPricingMatrix` per plan). Prices stay in `config/stripe-plans.json` and the Seazn-credit pack table. One new switch registry decides what is on sale. One Flyway migration (V577, amended inside the branch) carries every data and schema change. The pass's end is ONE SQL function. A stream's cost is ONE lookup table, decided at start and stored on the session.

**Tech stack:** Next.js 16 (read `node_modules/next/dist/docs/` before touching a route), TypeScript 7, Node 26, Postgres + Flyway, `postgres.js`, Vitest (node environment), Playwright (CI dispatch only), `scripts/smoke/`, Stripe **sandbox**.

**Spec:** `docs/superpowers/specs/2026-12-06-plan-limits-and-streaming-credits-design.md` (binding). Inputs: `.superpowers/sdd/plan-limits-repin-2026-12-06.md`, `.superpowers/sdd/credits-economics-2026-12-06.md` (main checkout). Executors read the spec and this plan; the 2026-11-22 plan is superseded (its premise, dropping the Event Pass, is reversed).

**Tree pinned:** `feat/plan-limits-recut` = `origin/main` `d2fd0c489b` + the design commit. Every `file:line` below was read at that tree. **Re-pin before editing.**

---

## Global Constraints

**Figures (design §2, §6; owner rulings):**
- Community: entrants per division **32**; divisions per competition **4**; active competitions **2**; saved teams (`teams.max`, org-wide, team entrants do not count) **16**; advanced formats off; card fee **5%**; AI credits **3 / month**; Seazn credits **5 / month**; courts streaming at once **1**.
- Pro: price unchanged; entrants per division = format max (**NULL** in `plan_entitlements`); divisions **15**; active competitions unlimited; saved teams **100**; advanced formats on; card fee **3%**; AI credits **8 / month**; Seazn credits **20 / month per organisation**; courts at once **4**.
- Event Pass (one-off, one rung): **$29.99 / €27.99 / £24.99 / ₹1,499**; entrants = format max (NULL); divisions **25**; active competitions and teams = the plan's (no pass row); advanced formats on; card fee **2.5%**; AI credits **10**, expire with the pass; Seazn credits **10**, expire with the pass; courts at once **8**; streams to the organiser's own channel (YouTube, Facebook, Twitch, Kick, custom RTMP) **free** while the pass applies (owner ruling Q4).
- Event Pass clock: starts at the first match (scored or started, any division), runs **30 days**, safety stop **90 days after purchase**: the pass ends at `least(first match + 30 days, purchase + 90 days)`, so a first match on day 75 gets 15 days (owner ruling Q2). At expiry nothing stops mid-event: existing entrants stay, nobody new is added above 32, the fee returns to 5% (lock rule: Q3), unused pass credits expire.
- Streams: OBS free on every plan; phone → the organiser's own channel (any non-Seazn destination) 1 credit / match, free on a live pass (Q4); on the pass only Seazn-hosted uses credits; Seazn-hosted 1 credit / match on every plan. One credit = one match ≤ 3 hours; restart rules unchanged. Courts at once counts phone and Seazn-hosted sessions, never OBS, and applies to free pass streams.
- Seazn-credit packs (1 / 5 / 20): USD **$1.99 / $8.99 / $29.99**; GBP **£1.79 / £7.49 / £24.99**; EUR **€1.99 / €8.49 / €27.99**; INR **₹99 / ₹449 / ₹1,499**. Credits bought at the old price stay valid.
- Online chess: **2 credits per 16 players, 4 with cameras**.
- A competition keeps its locked fee (lock unchanged). No plan-based match limit; no competition-wide entrant cap.

**Single source of truth (design §1b + engineering practice):**
- A figure lives in exactly one place: `plan_entitlements` (plan figures, including `streaming.credits.monthly`, `streaming.own_channel_free`, `streaming.courts_at_once.max`, `online_chess.credits_per_16`), `config/stripe-plans.json` (Pro, pass and AI-pack prices), `lib/stream-credit-packs.ts` (Seazn-credit pack prices), `config/on-sale.json` (switches). No figure is typed into product code, copy, help, blog, emails or Stripe product descriptions.
- Tests take expected values from those same sources (`getLimit`, `loadPricingMatrix`, `stripePlans`, `STREAM_CREDIT_PACKS`), never retyped. A design figure appears in a test only as a rulebook row when the thing under test is the reader (and then once, labelled "design §n").
- Switches by kind: a sale switch (Event Pass, each credit pack, Seazn-hosted) is a `config/on-sale.json` boolean; own-channel free on the pass is the `event_pass` row of `streaming.own_channel_free`; the court limit off is a NULL `streaming.courts_at_once.max`. A switch gates **new** sales and offers only, never what a customer already bought.
- Who flips what: a global figure or switch is a reviewed migration or config change; per-organisation exceptions stay `org_entitlement_overrides` via /admin. No customer "request more" button.

**Engineering practice:**
- Pricing and limit rules are pure functions in `lib/` or `server/relay/domain/` (no I/O), tested apart from the database; the usecase reads, the rule decides.
- **Fail closed on an unread plan**: a missing or NULL row where a number is owed (chess rate, courts limit, fee) refuses by name, never prices at 0 or admits unlimited by accident. (`NULL` = unlimited is an explicit catalogue value, distinct from a missing row.)
- **Money writes are idempotent**: every ledger write carries its existing idempotency key or anchor; a webhook replay, a retried start and a second call write nothing new.
- **Never mid-event**: no change here may refuse an action on a running division or a running stream that was allowed before it.
- Pool nesting: every `getLimit`/`hasFeature`/`frozenCompetitionIds` runs **before** `withTenant`/`sql.begin`, never inside (`entitlement-freeze.ts:356-366`).
- Server files: read `apps/web/src/server/MODULARIZATION.md` first. `server/usecases/entrants.ts` is **exactly 1,500 lines**: net zero lines in this PR. `registration-submit.ts` (1,726) is **not edited**. `lib/billing.ts` (1,659) and `lib/credits.ts` (1,688) may only shrink, except `lib/credits.ts` ≤ +15 net (C3); new code goes in new modules.
- One migration: `db/migration/deltas/V577__plan_limits_and_streaming_credits.sql`, amended inside the branch (never corrected forward). Re-check the number at build (`git ls-tree -r origin/<every branch> db/migration/deltas`): V577 was free on all origin branches at `d2fd0c489b`, and the W7a PR B plan also queues for the next number; whichever merges second renumbers.
- Stripe: **sandbox only** inside tasks (`npm run stripe:sync` against sandbox keys; manual sandbox archives). Live prices and archives are an owner-go step at deploy, never a task.

**House rules (every task):**
- `docs/superpowers/TEST-STRATEGY.md`: list state transitions and the empty case; test a second call, an empty input, after a withdrawal or void, and another sport; every sweep prints its count and zero is a failure; mutate the guard you added once and record the killer.
- Owner rules: no entitlement pin tests (test the doors); a removed thing (the L rung, size-pack sales, Enterprise, `pass_applies`, the pass→Pro credit) gets **no** absence test, refusal test or zero-hit grep acceptance clause; edit or delete the tests that read it and test its replacement only. A grep to FIND the work, run once before editing, is fine.
- All four test types where they apply (unit, e2e, smoke, regression). Agents **never run Playwright locally**: each task lists its e2e spec files and the orchestrator dispatches them on CI (`gh workflow run e2e.yml --ref feat/plan-limits-recut -f specs="<files>"`); ONE full CI e2e before merge.
- Never run the full vitest suite, full tsc or full e2e locally. Builds only through `seazn-env` (never a bare `next build`).
- Copy: every new or changed user-facing string in all 4 locales (`dictionaries/{en,es,fr,nl}`), then `npm run i18n:gen-keys`. Help and blog are English only. Credits are "Seazn credits".
- UI: required reading `frontend-design` skill; house theme and existing components first; mobile-first; screenshots at **320, 768, 1280**, no horizontal page scroll; `/admin` at **1280 only**. Shots via `next dev` (one build at a time), shown for sign-off on the local server `:8765`, never committed. Show 2 options on `:8765` before building any NEW placement.
- Help/blog/marketing follow the product in this PR (`.claude/skills/docs-follow-product/SKILL.md`, sections B, C, E).
- Before every commit: `npm run openapi:gen && git status --porcelain` empty after the regen commit.
- Commit trailer: `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>` (or the harness reminder's line, if it differs).

---

## Owner rulings (2026-12-06, answers to the plan's questions)

| # | Ruling | Where it lands |
|---|---|---|
| Q1 | The Event Pass price does **not** count toward Pro (approved with the design). | C5 runs unconditionally: removes the pass→Pro credit path; no credit-toward-Pro work anywhere. |
| Q2 | The 90-day stop stays: `least(first match + 30 d, purchase + 90 d)`; a first match on day 75 gets 15 days. | C2 test 3 pins day 89 applies / day 91 does not. |
| Q3 | A competition that locked 2.5% during the pass keeps it after expiry (fee lock unchanged). | A2 lock test; C4 sequence. |
| Q4 | Free streaming on the pass covers **any own-channel destination** (YouTube, Facebook, Twitch, Kick, custom RTMP); only Seazn-hosted uses credits. "YouTube-free" is renamed "own-channel free" everywhere (key `streaming.own_channel_free`, copy). | A1 key; D1 cost table; D3 and F1 copy. |
| Q5 | Badge removal (`dashboard.branding`) is staff-granted per organisation via `org_entitlement_overrides`, like `api.write`; no plan grants it. **New requirement:** the Seazn badge / watermark still appears everywhere it appears today; Enterprise removal must not drop it from any surface. | E1 (staff grant + surface list + regression over Community / Pro / Event Pass). |
| Q6 | An organisation already over the new limits gets a staff override so its existing events are untouched; the new limits apply to new competitions. | A0 census → A1 Step 0 override list → deploy-day staff step with audit rows. |
| Opus | Proposals accepted as written: A2, C2, C3, C5, D1, D4, D5, E2 and the final whole-branch review. | **Agents and seats** table. |

---

## Review Focus (five likeliest uncovered failures; each is pinned in its owning task)

1. **A figure still typed somewhere** — a pack price, the pass price, `1 · 5 · 20`, "about a coffee", "60 on Enterprise" or an old cap left in a dictionary, help page, blog post, email or Stripe description. Expected: every money figure and plan figure a person reads is interpolated from its source. *Pinned:* F5 `no-typed-figures` sweep, built from the sources, count > 0.
2. **A switch-off that leaves a checkout path open** — the menu hides the pass but `POST /api/billing/pass-checkout`, `relay-checkout`, `credit-pack-checkout` or a Seazn start from the phone/API still sells it. Expected: every sale door refuses an off-sale id; the menu is not the guard. *Pinned:* A3 door sweep over every `SellableId`.
3. **The pass clock with no match ever started** — and the first score event being a withdrawal's `core.abandon{expunge}`, which `appendEvent` sees as event 1 (`append-event.ts:555`). Expected: the pass stops at purchase + 90 days; an expunge never starts the clock. *Pinned:* C2 tests 1 and 4.
4. **Concurrency counted across organisations on one bill** — and a court stream moving to its next match counting its own outgoing session. Expected: the limit is per organisation (each org on a Pro bill gets 4); a court's next match on the same court link is never refused at the limit. *Pinned:* D2 tests 4 and 5.
5. **A legacy Enterprise org on deploy day** — a `subscriptions.plan_key = 'enterprise'` row, or a Stripe event naming an unknown price. Expected: it resolves to Community (rate limit 60), or, when the census found it and the owner chose repoint, it lands on Pro with `api.write` kept by override; nothing throws. *Pinned:* E1 `an org on an unknown plan key resolves Community everywhere`, E2 `an Enterprise org before V577 is a Pro org with api.write and badge removal after it`.

---

## False premises found (re-pinned at `d2fd0c489b`)

| # | Premise (source) | What the tree says | Consequence |
|---|---|---|---|
| FP1 | The Event Pass 2.5% fee is a one-line data change (design §1b, §2) | `plan_entitlements.int_value` is `integer` (`V101__billing.sql:50`, `v1-baseline/V024:5`); the lock columns `competitions.fee_percent` (`V316:25`) and `registration_groups.fee_percent` (`V363:84`; moved off `registrations` by `V364:78`) are `integer`. 2.5 cannot be stored. | A2 moves every fee rate to basis points (`registration.fee_bps`: 500 / 300 / 250). |
| FP2 | "A competition keeps the fee it locked at creation" (§2) | The lock is taken at the first **paid** entry (`V316`; `registrations/helpers.ts:56-73`; stamped at `checkout-completion.ts:461`). A competition that locks 2.5% during the pass keeps it after expiry, which collides with §4 "the fee returns to 5%". | Lock rule unchanged. Owner ruling Q3: the lock wins; a competition locked at 2.5% keeps 2.5% after expiry; "returns to 5%" applies to unlocked and new competitions (C4 pins it). |
| FP3 | `api.write` is the only Enterprise-only grant (§5) | `ENTERPRISE_FEATURES = {api.write, dashboard.branding}` (`lib/feature-copy.ts:387-390`); badge removal is Enterprise-only since V396. | Owner ruling Q5: both staff-granted per organisation (E1); the badge itself stays on every surface that shows it today (E1 surface regression). |
| FP4 | An unknown plan key resolves to Community (§5, as if already so) | `viewerPlanFrom` maps every unknown key to `"enterprise"` (`lib/viewer-plan.ts:55-58`); `isPaidPlan` is `planKey !== "community"` (`lib/entitlements.ts:102`), so an unknown key counts as paid. | E1 adds one pure `knownPlanKey` guard at each entry point. |
| FP5 | "At expiry nothing stops mid-event" (§4) holds today | When a pass stops applying, its competition counts toward `competitions.max_active` again (`entitlement-freeze.ts:138-146`), and `frozenCompetitionIds` (`:367`) freezes the least-recently-active one. With a 30-day clock this fires mid-event routinely. | C2 makes the quota exclusion bare pass **existence**; the clock only governs entitlements. |
| FP6 | Start is an entrant door (2026-11-22 plan Task 2) | Start adds no entrant; refusing it on the plan cap after a downgrade or a pass expiry stops an event whose entrants "stay" (§4). | Start keeps only the format-max refusal (`schedule/publish.ts:308`); B1 tests that a pre-start division above the cap starts. |
| FP7 | "Destination is chosen per match" and "Seazn-hosted the organiser turns on" are new (§6) | Both exist: the per-fixture pick (`fixture_stream_settings.target_chosen`, V431; picker at the Phone tab Ready step, `phone-tab-body.tsx:252-260`) and the org switch (`org_stream_targets.offered`, V559; `stream-targets.ts:96`), behind `SEAZN_HOSTED_LIVE` (`relay/config.ts:425`). | D3 adds the cost at the pick and the copy reasons; no new pick model, no new toggle. |
| FP8 | Chess 2/4 per 16 is a price edit | `quote.ts:179` values what a paid package holds at **today's** price (`packagePrice(paid.size, …)`): after the re-price a 16-player package bought for 1 credit is valued at 2, so a resize undercharges and a move-down refunds credits never paid. | D4 reads what a package holds from its own row (`credits_paid − credits_refunded − credits_forfeited`, V560:27-28). |
| FP9 | Size packs only need dropping from the copy (§4) | `size_pack_32` is live: `stripe-plans.json:156-170`, `app/api/billing/size-pack-checkout/`, `app/api/admin/size-packs/`, `server/usecases/size-pack-checkout.ts`, a `/pricing` add-on line; bought rows raise caps through `addonBonus` (`lib/entitlements.ts`). | C1 stops the sale and keeps honouring bought `org_addons` rows. |
| FP10 | Pass credits are plan figures (§1b) | The pass's AI grant is a typed constant `PASS_CREDIT_GRANT` = 5 / 8 (`lib/pricing-cards.ts:161`); stale comments say 4% and "25 on M" (`stripe-plans.json:56`, `lib/billing.ts:924`). | C3 reads the grant from the `event_pass` rows; the constant and the stale comments go. |
| FP11 | OBS streams use "realtime messages only" (§6 table) | The overlay page still polls for non-phone hosts (Stage A decision 19, per the economics note). | No pricing consequence (OBS starts no session); recorded only. |
| FP12 | Online chess's Community cap is 64 in tests | Literal 64s at `online-entrant-cap.test.ts:75,111,164,363`, `online-entrant-cap-doors.test.ts:68,134,187-189`, `online-entrant-cap-wiring.test.tsx:363`, `_online-size-rig.ts:89-90`, `online-entrant-size-doors.test.ts:459-461`. | B2 derives them from `getLimit`. |

---

## Architecture (codebase-design vocabulary)

| Module (seam) | Interface | Pattern | Why it is deep enough to exist |
|---|---|---|---|
| **Plan resolver** `lib/entitlements.ts` (existing) | `getLimit(org, key, competition?)`, `hasFeature(...)`, `requireFeature(...)` | — | Overrides, pass overlay (`betterInt`), add-on bonus, plan degradation and a 5-minute cache behind three functions. Every door and money path calls it; new keys need no new reader. |
| **Plan catalogue** `lib/pricing-matrix-server.ts` `loadPricingMatrix()` (existing) | `() => MatrixData` | — | The per-plan read for surfaces that quote a plan before an org is on it (pricing, cards, help tokens, desk "Pro raises this", /admin). Extended to the new keys; `enterprise` dropped from its read list (`:32`). |
| **Fee rate** `lib/fee-rate.ts` (new, pure, client-safe) | `applicationFeeMinor(feeMinor, bps)`, `formatFeePercent(bps, locale)`, `feeNumber(bps)`, `percentToBps(pct)` | — | Replaces percent arithmetic spread over registrations, pricing, emails and admin; one place knows that 250 means 2.5%. |
| **On-sale registry** `config/on-sale.json` + `lib/on-sale.ts` (new) | `onSale(id: SellableId): boolean`, `SELLABLE_IDS` | Registry | One switch per sellable consulted at every sale door and every offer render; a reviewed config, not a staff screen (design §1b). |
| **Pass window** SQL `pass_ends_at(purchased_at, clock_started_at)` (new) | one immutable function | — | The single authority for "is the pass live" and "when does it end": the TS resolver, `org_has_feature`, the billing page and expiry all call it, so there is no TS twin to drift. Clock stamp seam: `appendEvent`'s first-event branch, the one function every score path passes through. |
| **Pass credit bucket** (extends both ledgers) | `pass` bucket + `pass_competition_id`; spend order list per ledger | Strategy (ordered bucket list) | Mirrors the existing monthly/grant use-or-lose bucket; lazy expiry under the existing money lock. |
| **Stream cost** `server/relay/domain/stream-cost.ts` (new, pure) | `streamPathOf(...)`, `streamCost(path, { ownChannelFree })` | Lookup table (strategy as data) | Replaces an if/else on mode × destination × plan; a future change to which paths the pass waives is one table line. The cost is decided at start and stored on the session, so go-live charges what the organiser was shown. |
| **Admission ladder** `server/relay/domain/session.ts` `admit()` (existing) | `admit(AdmitInput)` | Policy (ordered refusals) | Courts-at-once is one more rung, ordered with the others; the count is a SQL read in the usecase. |
| **Plan-key guard** `lib/plan-keys.ts` (new, pure) | `knownPlanKey(raw): PlanKey` | — | One answer for "unknown or legacy plan key" at the four places a raw key enters. |
| **Chess price** `lib/online-chess-package.ts` (existing) | `packagePrice(size, cameras, creditsPer16)` | — | Stays pure; the rate is read once per request; what a package holds comes from its row. |

**Rejected candidates (no present need):** a `PlanFiguresService` over `getLimit` (pass-through: fails the deletion test); a DB table plus staff screen for sale switches (design: reviewed config); a Stripe price adapter interface (one adapter, `scripts/stripe-sync.ts` + `resolveStreamPackPriceId`, is a hypothetical seam); a `CourtLimitPolicy` class (one rule, one caller; the ladder already orders refusals); a TS twin of the pass window (two authorities drift); moving `KEY_RATE` into `plan_entitlements` (not asked).

---

## Agents and seats

Default for every task: implementer `implementer-sonnet` (Sonnet), reviewer `reviewer-sonnet` (Sonnet). **Opus (owner-approved)** rows run their implementer seat on `implementer` (Opus); their task review stays `reviewer-sonnet`, and the final whole-branch review is `reviewer` (Opus).

| Task | Implementer | Reviewer | Opus | Reason |
|---|---|---|---|---|
| A0 census (orchestrator, read-only) | — | — | n | |
| A1 V577 figures, new keys, override list | Sonnet | Sonnet | n | |
| A2 fee rates in basis points | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | the application fee charged on every card entry |
| A3 on-sale registry | Sonnet | Sonnet | n | |
| B1 entrant doors | Sonnet | Sonnet | n | |
| B2 other doors, capacity save, chess literals | Sonnet | Sonnet | n | |
| B3 builder cap line | Sonnet | Sonnet | n | |
| B4 desk notice + player sweep | Sonnet | Sonnet | n | |
| C1 one rung, new price, size packs off sale, `passGrants` suite | Sonnet | Sonnet | n | |
| C2 pass clock | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | Event Pass clock/expiry decides paid entitlements |
| C3 pass credits expire | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | Event Pass expiry writes ledger rows |
| C4 expiry sequence | Sonnet | Sonnet | n | |
| C5 pass→Pro credit removal (Q1: remove) | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | Stripe credit path on a subscription |
| D1 stream cost + charge | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | credit charge per path |
| D2 courts at once | Sonnet | Sonnet | n | |
| D3 streaming choice surfaces (UI) | Sonnet | Sonnet | n | |
| D4 chess price | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | re-sized package after the re-price under- or over-charges (FP8) |
| D5 pack re-price | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | pack re-price |
| E1 plan-key guard, rate limit, staff-granted features, badge surfaces | Sonnet | Sonnet | n | |
| E2 Enterprise repoint-then-delete | **Opus** (`implementer`) | Sonnet | **Opus (owner-approved)** | the Enterprise repoint-then-delete migration |
| E3 Enterprise residue | Sonnet | Sonnet | n | |
| F1 marketing | Sonnet | Sonnet | n | |
| F2 in-product + emails | Sonnet | Sonnet | n | |
| F3 /admin | Sonnet | Sonnet | n | |
| F4 help and blog | Sonnet | Sonnet | n | |
| F5 typed-figure sweep | Sonnet | Sonnet | n | |
| Batch gates (whole-batch review) | — | Sonnet | n | |
| Final whole-branch review | — | **Opus** (`reviewer`) | **Opus (owner-approved)** | whole-branch review |

**Seats (same-shape work on one implementer seat, run in order):** doors seat B1 → B2; organiser-prompt UI seat B3 → B4; copy-and-locale seat E3 → F1 → F2 (all dictionary-heavy, sequential so the four locale files never conflict); help seat F4 → F5. Every money task (A2, C2, C3, C5, D1, D4, D5, E2) gets a fresh seat. One reviewer seat per task; minors fold into the next task's review.

---

## File map

New (by task):
- `db/migration/deltas/V577__plan_limits_and_streaming_credits.sql` — A1 opens it; A2 §3, C1 §4a, C2 §4b, C3 §5, D1 §6, E2 §8 append (one migration, amended in-branch).
- `lib/fee-rate.ts` (A2) · `config/on-sale.json` + `lib/on-sale.ts` (A3) · `server/usecases/entrant-plan-cap.ts` (B1) · `lib/plan-cap-notice.ts`, `server/usecases/plan-cap-notice.ts`, `components/plan-cap-notice.tsx`, `lib/player-plan-copy.ts` (B4) · `lib/pass-clock.ts`, `server/usecases/event-pass/{index,clock,credits}.ts` (C2, C3) · `lib/ai-pass-credits.ts` (C3) · `server/relay/domain/stream-cost.ts` (D1) · `server/usecases/stream-sessions/courts.ts` (D2) · `lib/plan-keys.ts` (E1).
- Smoke: `scripts/smoke/suites/planLimits.ts` (B1). e2e: `e2e/plan-limits.spec.ts` (B1), `e2e/player-no-plan-copy.spec.ts` (B4).

Modified hot spots (size rule in Global Constraints): `lib/entitlements.ts` (A2, C2, E1) · `server/external-play/online-entrant-cap.ts` (B1) · `server/usecases/entrants.ts` (B1, net zero) · `server/usecases/imports.ts` (B1) · `server/engine-db/append-event.ts` (C2, one call) · `server/usecases/entitlement-freeze.ts` (C2) · `server/usecases/stream-credits.ts` (C3) · `server/relay/domain/session.ts` (D1, D2) · `server/usecases/stream-sessions/{start,apply}.ts` (D1, D2) · `server/usecases/online-package/*` (C3, D4) · `lib/stream-credit-packs.ts` (D5) · `config/stripe-plans.json` (C1) · `lib/currency.ts` (C1, E3) · `server/api-v1/auth.ts` (E1) · `lib/viewer-plan.ts`, `lib/feature-copy.ts`, `lib/types.ts` (E1) · `server/help-tokens.ts` (A2, D4, F4) · dictionaries ×4 (B2–B4, D2, D3, E3, F1, F2).

Deleted: `scripts/smoke/suites/passRungL.ts`, the size-pack checkout and admin routes and usecase (C1); `server/usecases/pass-credit.ts` and its admin pages (C5, Q1).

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
# T: scoped tsc = a scratch tsconfig extending apps/web/tsconfig.json that includes the changed files AND their importers
cd $WT/apps/web && rtk proxy npx tsc --noEmit -p $OUT/tsconfig.changed.json; echo EXIT=$?
cd $WT/apps/web && rtk proxy npx eslint --max-warnings 0 <changed files>; echo EXIT=$?
# SM(suite): smoke, one suite, against a seazn-env prod server
$S up --label plc --server && cd $WT && SMOKE_ONLY=<suite> SMOKE_BASE=http://localhost:<port> npm run test:smoke; echo EXIT=$?
```

A DB-backed red against a schema without the current V577 is a false red: re-apply (`$S up --label plc` is a fresh schema) before judging. Confirm `.testResults[].name` resolves under `$WT`.

---

## Task A0 (orchestrator, before A1 commits; read-only): census

**Agents:** orchestrator only (read-only SELECTs; no implementer or reviewer seat)

Prod and stg, SELECT only (standing OK). Record each count in V577's header comment.

- [ ] C1 Community-resolved orgs holding > 2 competitions in `draft/published/live`, split by any `live`.
- [ ] C2 Community divisions not started (`status not in ('active','completed')`) with > 32 entrants not withdrawn/disqualified.
- [ ] C3 Community `registration_settings.capacity > 32`.
- [ ] C4 Pro competitions with > 15 divisions.
- [ ] C5 `subscriptions.plan_key = 'enterprise'` (with org ids) and every `org_entitlement_overrides` row on `api.write` or `dashboard.branding`.
- [ ] C6 `competition_passes` by `pass_key`, and whether each competition has play; `event_pass_l` count.
- [ ] C7 `org_addons` rows for `size_pack_32`; `org_entitlement_overrides` on `registration.fee_percent`.
- [ ] C8 (information) per org, the most stream sessions open at once in the last 90 days against the new 1 / 4 / 8.
- [ ] **Output (owner ruling Q6):** no owner gate. C1–C4 rows feed A1 Step 0 (the staff override list); C5 feeds E2 (repoint); C6 feeds C1 §4a; C7 feeds A2 §3 and the size-pack honouring in C1. Save the raw counts and org ids in the orchestrator's ledger (main checkout), never in the repo.

---

## Batch A — one source for figures, fee rates, on-sale switches

### Task A1: V577 opens with the plan figures and the new streaming keys

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `db/migration/deltas/V577__plan_limits_and_streaming_credits.sql` (sections §1–§2 here; later tasks append §3–§9)
- Test: `apps/web/src/server/usecases/__tests__/plan-catalogue-v577.test.ts` (DB)

**Interfaces:**
- Produces: rows read by later tasks — `streaming.own_channel_free` (bool), `streaming.courts_at_once.max` (int), `online_chess.credits_per_16` (int) on `community`, `pro`, `event_pass`; `ai.credits.monthly` on `event_pass` (read ONCE at purchase, like `streaming.credits.monthly` is for a pass key, `stream-credits.ts:1071-1077`).

**V577 §1–§2 (data; mechanics are the implementer's):** each write goes through a `pg_temp` helper that raises unless exactly one row is written (a missing row resolves to 0 = deny).

| plan | key | value |
|---|---|---|
| community | `entrants.per_division.max` / `teams.max` / `competitions.max_active` / `streaming.credits.monthly` | 32 / 16 / 2 / 5 |
| pro | `entrants.per_division.max` / `divisions.per_competition.max` / `streaming.credits.monthly` | NULL / 15 / 20 |
| event_pass | `entrants.per_division.max` / `divisions.per_competition.max` / `streaming.credits.monthly` / `ai.credits.monthly` (insert) | NULL / 25 / 10 / 10 |
| community, pro, event_pass | `streaming.own_channel_free` (insert, bool) | false / false / true |
| community, pro, event_pass | `streaming.courts_at_once.max` (insert, int) | 1 / 4 / 8 |
| community, pro, event_pass | `online_chess.credits_per_16` (insert, int) | 2 / 2 / 2 |

- [ ] **Step 0: staff override list from the A0 census** (owner ruling Q6). For each organisation in C1–C4, one row: org id, slug, `feature_key`, `int_value`, `expires_at`, reason `"plan limits 2026-12: existing events kept"`.
  - Keys: C1 → `competitions.max_active` = its current active count; C2/C3 → `entrants.per_division.max` = the largest active roster or stored capacity it holds; C4 → `divisions.per_competition.max` = its largest division count. The value is the org's current usage (never above the old figure), so nothing it already runs is refused.
  - `expires_at` (V266 column) = the latest `ends_on` among the affected competitions + 7 days (the `PASS_END_GRACE_DAYS` figure being retired); a competition with no end date is listed for staff to choose a date. After expiry the new limits apply. Overrides are per organisation, not per competition: a new competition created before `expires_at` also gets the override value (accepted trade; stated in the PR body).
  - Staff apply each row through `/admin/orgs/[id]` (route `app/api/admin/orgs/[id]/entitlement-override/route.ts:52` writes the `staff_audit_log` row via `logStaffAction`) on stg first, then on prod **before** V577 deploys (deploy-day step below). No override is written by the migration. The list goes in the PR body as a table with counts; zero rows is a valid outcome and is stated as such.
- [ ] **Step 1: failing tests.**
  - `an org over the new limits with a staff override at its current usage keeps its existing event: no competition frozen, a pre-start division at 40 entrants takes its 41st only up to the override` (Q6; values from the override row and `getLimit`, second call after the override expires refuses at the plan figure)
  - `streaming credits: an org granted the old monthly rate this period is topped up to the new rate on its next read` — seed a Community org's `monthly` grant at the pre-V577 value, read `streamMonthlyRate(org)` (expected from `plan_entitlements`), call `ensureMonthlyStreamGrant(org)`, assert the monthly bucket equals the new rate and a second call writes nothing (`streamMonthlyDeltaKey`).
  - `new keys resolve on every plan an org can hold` — for a fresh Community org, a Pro org and a passed competition, `getLimit`/`hasFeature` for the three new keys return a value (never the no-row 0); prints `checked=9`, and fewer is a failure.
- [ ] **Step 2: run, expect FAIL** (keys absent; top-up asserts the old rate). `V(that file)`.
- [ ] **Step 3: write V577 §1–§2.** Header carries the A0 census and "one migration, amended in-branch".
- [ ] **Step 4: run, expect PASS.** Re-apply on a fresh schema first. Then run the scoped "old truth" list: `git grep -l -a -E 'teams\.max|competitions\.max_active|streaming\.credits\.monthly' -- 'apps/web/src/**/__tests__/**'`; fix only reds this task causes, by deriving from `getLimit`/`loadPricingMatrix` (never retyping).
- [ ] **Step 5: smoke.** None new here (B1 adds `planLimits`); PR smoke CI covers `walkoverCredit`/`streamCreditsAdmin`.
- [ ] **Step 6: e2e.** None new; listed at the Batch A gate.
- [ ] **Step 7: mutation.** Drop the `streaming.courts_at_once.max` insert for `pro`: the `checked=9` test must red. Restore from `cp` backup.
- [ ] **Step 8: commit** `feat(plans): 2026-12-06 plan figures and the streaming keys (V577)`.

**Do NOT touch:** any door code; fee rows (A2); `event_pass_l` or `enterprise` rows (C1, E2).

---

### Task A2: card fee rates in basis points

**Agents:** implementer `implementer` (Opus, owner-approved: the application fee on every card entry is computed here) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `apps/web/src/lib/fee-rate.ts`; test `apps/web/src/lib/__tests__/fee-rate.test.ts`
- Modify: V577 §3; `server/usecases/registrations/helpers.ts:22-80` (`feePercentFor`/`planFeePercent`/`effectiveFeePercentFor`/`applicationFeeCents`), `registrations/checkout.ts:307,347,352,391`, `registrations/checkout-completion.ts:461`, `lib/pass-vs-plan.ts:39`, `server/help-tokens.ts` (renderer per key), every reader listed by `git grep -l -a -E 'fee_percent|feePercent|FeePercent' -- apps/web/src scripts` (35 files at the pin), help tokens `{{plan:registration.fee_percent:*}}` in 5 help files
- Test: `apps/web/src/server/usecases/__tests__/registration-fee-bps.test.ts` (DB)

**Interfaces (Produces):**
```ts
// lib/fee-rate.ts — pure, client-safe
export function applicationFeeMinor(feeMinor: number, bps: number): number;   // min(fee, round(fee*bps/10_000))
export function feeNumber(bps: number): string;                               // 250 → "2.5", 300 → "3"
export function formatFeePercent(bps: number, locale: string): string;        // Intl percent, ≤ 2 fraction digits
export function percentToBps(percent: number): number;                        // platform default only
// registrations/helpers.ts (renamed, same order of resolution)
export async function feeBpsFor(orgId: string, competitionId?: string): Promise<number>;
export async function planFeeBps(planKey: PlanKey): Promise<number>;
export async function effectiveFeeBpsFor(competitionId: string, orgId: string): Promise<number>;
```
V577 §3: insert `registration.fee_bps` = community 500, pro 300, event_pass 250; convert any `org_entitlement_overrides` fee row ×100 into the new key (census C7); delete the `registration.fee_percent` rows; rename `competitions.fee_percent` → `fee_bps` and `registration_groups.fee_percent` → `fee_bps`, multiplying stored values by 100. The admin platform default stays an integer percent and converts once through `percentToBps`. `LOWER_IS_BETTER = new Set(["registration.fee_bps"])`.

- [ ] **Step 1: failing tests.**
  - Pure: `applicationFeeMinor(1250, 250) === 31` and `(1250, 300) === 38` (hand-computed: amount × rate, rounded half-up as today's `applicationFeeCents`, `helpers.ts:77-79`, and capped at the fee); a case where integer-percent truncation would differ (`(1999, 250)` vs `(1999, 200)`); `feeNumber(250) === "2.5"`; `formatFeePercent(250, "fr")` uses the locale's decimal comma.
  - DB: `a card entry on a passed competition charges round(fee × bps / 10 000) with bps read from the event_pass row`; `a Pro org with a pass resolves the pass's lower rate, not Pro's`; `the first paid entry locks fee_bps; a later plan change does not move it` (second call).
- [ ] **Step 2: run, expect FAIL** (no module; 2.5 unstorable).
- [ ] **Step 3: implement** (tsc drives the rename; Stripe metadata key becomes `fee_bps`; any metadata reader is updated in the same commit).
- [ ] **Step 4: run, expect PASS** plus the registration checkout, completion, pricing-cards and help-token suites (`V(...)`), then `T`.
- [ ] **Step 5: smoke.** PR smoke CI runs `registrationPaidLoop` and `registrationRefundReversal` (they read the fee); both must pass unchanged in shape.
- [ ] **Step 6: e2e** (orchestrator): `payments-hardening.spec.ts`, `billing.spec.ts`, `walkthrough/registration-pay-page-card.spec.ts`.
- [ ] **Step 7: mutation.** Remove `registration.fee_bps` from `LOWER_IS_BETTER`: the Pro-with-pass test must red (300).
- [ ] **Step 8: commit** `feat(fees)!: card fee rates in basis points; the Event Pass charges 2.5%`.

**Do NOT touch:** the lock rule itself; copy beyond replacing the formatter (F2 owns wording).

---

### Task A3: one on-sale switch per sellable, consulted at every door

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `apps/web/src/config/on-sale.json`, `apps/web/src/lib/on-sale.ts`; tests `apps/web/src/lib/__tests__/on-sale.test.ts`, `apps/web/src/app/api/billing/__tests__/on-sale-doors.test.ts`
- Modify (doors): `app/api/billing/pass-checkout/route.ts` (after the schema parse, `:37`), `app/api/billing/relay-checkout/` route, `app/api/billing/credit-pack-checkout/` route, `lib/stream-destinations`/`stream-targets.ts:76` (`seaznClosed` also requires `onSale("seazn_hosted")`), `stream-targets.ts:96` (turning Seazn ON refused when off sale; OFF always allowed)
- Modify (offers): pricing page pass hero and add-on lines, competition layout buy chip (`app/o/[orgSlug]/c/[compSlug]/layout.tsx`), `/upgrade` page, billing page pass offer, `components/buy-stream-credits.tsx`, AI pack list, Streaming page Seazn card

**Interfaces (Produces):**
```ts
// config/on-sale.json: { "event_pass": true, "stream_pack_1": true, "stream_pack_5": true, "stream_pack_20": true,
//   "credits_10": true, "credits_25": true, "credits_50": true, "credits_100": true, "seazn_hosted": true }
export type SellableId = keyof typeof onSaleJson;
export const SELLABLE_IDS: readonly SellableId[];
export function onSale(id: SellableId, registry?: Readonly<Record<SellableId, boolean>>): boolean;
export class NotOnSaleError extends HttpError {}   // 409, code "not_on_sale"
```

- [ ] **Step 1: failing tests.**
  - `every sellable in stripe-plans.json (passes, packs) and STREAM_CREDIT_PACKS has a registry entry, and no entry is orphaned` — counts printed, zero fails.
  - Door sweep: for each `SellableId` with its switch off (registry injected), the server door refuses 409 `not_on_sale` and creates no Stripe session / no session row; with it on, the door proceeds to its next check. `checked=N` with N = `SELLABLE_IDS.length`.
  - `already bought keeps working`: with `event_pass` off, an existing pass still lifts its competition (`getLimit` divisions); with `stream_pack_5` off, bought pack credits still spend; with `seazn_hosted` off, a live Seazn session still stops and its replay still plays.
- [ ] **Step 2: run, expect FAIL.**
- [ ] **Step 3: implement.** Offers call the same `onSale`; no surface keeps its own list (`HIDDEN_PASS_KEY_LIST` goes in C1).
- [ ] **Step 4: run, expect PASS.**
- [ ] **Step 5: smoke.** None: the registry is build-time config, so a smoke server cannot flip a switch; the door sweep injects the registry at unit level. PR smoke CI's checkout rows prove the doors still sell with every switch on.
- [ ] **Step 6: e2e** (orchestrator): `billing.spec.ts`, `walkthrough/stream-credits.spec.ts`, `walkthrough/seazn-hosted.spec.ts`.
- [ ] **Step 7: mutation.** Remove the `onSale` call from the pass-checkout door: the door sweep must red on `event_pass`.
- [ ] **Step 8: commit** `feat(billing): one on-sale switch per sellable, checked at every sale door`.

**Batch A gate:** scoped counts for A1–A3 pasted; `T` clean; reviewer-sonnet whole-batch pass answering the four questions; orchestrator dispatches the A specs.

---

## Batch B — limits at every entrant door, organiser prompts

### Task B1: entrant cap on the active roster at every entrant door; running divisions exempt

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `apps/web/src/server/usecases/entrant-plan-cap.ts`; `scripts/smoke/suites/planLimits.ts` (register in `scripts/smoke/index.ts:65` `SELECTABLE_SUITES`); `apps/web/e2e/plan-limits.spec.ts` (desktop; a fresh Community org, never `AUTH_STATE`)
- Modify: `server/external-play/online-entrant-cap.ts:224-266` (`assertOnlineHeldRoom`, `assertEntrantRoom`, `assertEntrantRoomIn`), `server/usecases/entrants.ts:428` (lock condition; net zero lines), `server/usecases/imports.ts:390` and `:744` (`entrant.create` arm)
- Test: `apps/web/src/server/usecases/__tests__/entrant-plan-cap.test.ts` (DB)

**Interfaces (Produces):**
```ts
export async function activeEntrantCount(tx: Tx, divisionId: string): Promise<number>;  // not in DEPARTED_STATUS_KEYS
export function isRunningDivision(status: string): boolean;                              // 'active' | 'completed'
// online-entrant-cap.ts: counts.rows becomes counts.active; new arg `running: boolean` — the PLAN arm is skipped when running;
// the online 256 cap and the paid size still apply when running.
```
Rules: create, import and registration promotion judge active roster + adding ≤ cap before Start; a running division takes late entry and Reinstate past the plan cap; Start never refuses on the plan cap (FP6). `createEntrants` takes `lockDivisionForCap` when the sport can play online **or** the plan cap is non-null and the division is not running (`division:` first, the global order).

- [ ] **Step 1: failing tests.** `cap = await getLimit(org, "entrants.per_division.max")`; everything derives from `cap`. Chess (individual) and football (team) divisions both, for "another sport".
  1. `create: cap accepted, cap+1 refused 402 entrants.per_division.max; a batch of 2 at cap-1 inserts nothing`
  2. `withdraw then add: cap active + 1 withdrawn refuses; withdrawing one of the cap lets 1 in`
  3. `late entry into a started root league past the cap is accepted; past formatMaxEntrants it is refused FORMAT_TOO_MANY_ENTRANTS`
  4. `Reinstate past the cap on a started division is accepted, online chess included`
  5. `import: a commit taking a pre-start division to cap+1 is refused 402 and inserts nothing; into a started division it is accepted`
  6. `Start: a pre-start division holding cap+5 (lifted by an override, then the override dropped) starts` (FP6)
  7. `Pro: a league at formatMaxEntrants starts; +1 is refused 422 FORMAT_TOO_MANY_ENTRANTS with extra.max === formatMaxEntrants(league)`
  8. `race: two concurrent createEntrants at cap-1 seat at most cap` (`Promise.allSettled`, exactly one fulfilled)
- [ ] **Step 2: run, expect FAIL** (1 on value, 2/3/4/5/8 on behaviour). Record which and why.
- [ ] **Step 3: implement** the module and wire the three doors.
- [ ] **Step 4: run, expect PASS** plus `registration-format-max`, `registration-promote-capacity`, `registration-approval`, `imports`, `competition-schedule-publish`, `online-entrant-cap*` suites.
- [ ] **Step 5: smoke.** `SM(planLimits)`: create 32 ok / 33 → 402; late add into a started league past 32 ok; Reinstate past 32 ok; each row prints its count, zero fails.
- [ ] **Step 6: e2e** (orchestrator): new `plan-limits.spec.ts` (the 33rd entrant shows `[data-feature="entrants.per_division.max"]` whose link ends `/settings/billing`; a started league takes the 33rd); existing `walkthrough/directory-clubs-import-limits.spec.ts`, `walkthrough/frozen-competition.spec.ts`, `walkthrough/settings-competition-gates.spec.ts`, every `e2e/mobile/*.spec.ts`.
- [ ] **Step 7: mutations, one at a time:** `isRunningDivision` → `false` (test 3 reds); `activeEntrantCount` counts all rows (test 2 reds); drop the plan-cap lock condition (test 8 reds at least once in 5 runs; record the rate).
- [ ] **Step 8: commit** `feat(plans): entrant cap on the active roster at create, import and promotion; running divisions exempt`.

**Do NOT touch:** `registration-submit.ts` (its `hardCap` already takes min(capacity, plan, format)); `lib/format-max-entrants.ts`; `places-left.ts` arithmetic.

---

### Task B2: the other doors at the new figures; a stored capacity never blocks an unrelated save; chess literals derived

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — same seat as B1.

**Files:**
- Modify: `server/usecases/registrations/settings.ts:198-212` (compare against the stored capacity; English 422 → a refusal code with copy in 4 locales); the FP12 chess test files (derive from `getLimit`)
- Test: `apps/web/src/server/usecases/__tests__/plan-limits-doors.test.ts` (DB), `registration-settings-capacity.test.ts` (DB)
- Extend: `scripts/smoke/suites/planLimits.ts`, `apps/web/e2e/plan-limits.spec.ts`

- [ ] **Step 1: failing tests** (caps from `getLimit`):
  - `teams: the cap-th saved team is accepted, cap+1 refused 402 teams.max; a division's 20 team entrants leave the teams count unchanged`
  - `competitions: the (cap+1)-th active competition is refused; archiving one lets it through; reopening the archived one at cap is refused`
  - `divisions: Pro's (cap+1)-th division is refused; on a passed competition the pass's cap applies (betterInt)`; `a Pro competition already above the cap keeps every division and plays` (census C4)
  - `capacity: a NEW capacity of cap+1 is refused 422 CAPACITY_OVER_PLAN; re-saving an unchanged stored capacity above the cap with a new closes_at is accepted; public places-left reads min(capacity, cap) − active`
- [ ] **Step 2: run, expect FAIL** (values; the unchanged-capacity save).
- [ ] **Step 3: implement** the stored-capacity comparison and the refusal code; `npm run i18n:gen-keys`.
- [ ] **Step 4: run, expect PASS**, then the FP12 files (`V(...)`).
- [ ] **Step 5: smoke.** `planLimits` rows: 17th team → 402; 3rd competition → 402, archive, ok; capacity 33 → 422, stored 64 + new `closes_at` → 200.
- [ ] **Step 6: e2e** (orchestrator): `plan-limits.spec.ts` (3rd competition shows the gate; a hub save of an unrelated field shows no error toast), `walkthrough/settings-registration-bounds.spec.ts`, `walkthrough/online-chess-credits.spec.ts`.
- [ ] **Step 7: mutation.** Drop the "unchanged" comparison: the re-save test reds.
- [ ] **Step 8: commit** `feat(plans): teams, competitions and divisions at the new figures; stored capacity never walls an unrelated save`.

---

### Task B3: the builder states the limit before the wall

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Required reading:** `frontend-design` skill. **Design direction:** house theme; the line sits where `divBuilder.card.maxEntrants` renders today (`format-picker.tsx:257`), same type size and muted tone; no badge, no colour, no upgrade button in the builder (the wall's `UpgradeGate` stays the only CTA). Mobile-first: one line that wraps, never truncates.

**Files:**
- Modify: `lib/division-builder/format-choice.ts:201-247` (`planCap` input, `capLine` on the view), `components/v2/format-picker.tsx:257`, `components/v2/division-builder.tsx` (thread one prop only; 1,647 lines), `app/o/[orgSlug]/c/[compSlug]/d/new/page.tsx:76` (already resolves the cap)
- Copy (4 locales): `divBuilder.card.capCommunity` = "Community: up to {cap} entrants · Pro: up to {max}"; `divBuilder.card.capCommunityNoMax` = "Community: up to {cap} entrants"
- Test: extend `components/v2/__tests__/division-builder-format-max.test.tsx`

**Interfaces (Produces):**
```ts
export type CapLine = { kind: "none" } | { kind: "format"; max: number } | { kind: "plan"; cap: number; max: number | null };
export function capLine(planCap: number | null, pickedMax: number | null): CapLine;   // "plan" only when max === null || max > planCap
```

- [ ] **Step 1: failing tests.** Sweep every offered template × fields {2, 16, 64}: `capLine(cap, formatMaxEntrants(first))` obeys the rule (count printed); Community markup interpolates `cap` from the prop and `max` from `formatMaxEntrants`; a Pro viewer never sees the word "Community"; empty case (no stages) → `none`; differential `capLine(32, 20)` → `format`.
- [ ] **Step 2: run, expect FAIL.** **Step 3: implement**, `i18n:gen-keys`. **Step 4: run, expect PASS.**
- [ ] **Step 5: smoke.** `planLimits`: `/o/<org>/c/<comp>/d/new` HTML as a Community organiser carries the line (anchor on `="`); count ≥ 1.
- [ ] **Step 6: e2e** (orchestrator): `walkthrough/division-builder.spec.ts`, `e2e/mobile/setup-fixture.spec.ts`.
- [ ] **Step 7: UI.** Two placements on `:8765` first (inline under the card title / footer line); recommend one; owner picks. Then 320 / 768 / 1280 shots, no horizontal scroll.
- [ ] **Step 8: mutation.** `max > planCap` → `max >= 0`: the differential reds.
- [ ] **Step 9: commit** `feat(builder): state the plan and format entrant limits before the wall`.

---

### Task B4: the 80% line and the at-cap prompt on the desks; no plan copy reaches a player

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — same seat as B3.

**Required reading:** `frontend-design`. **Design direction:** a quiet inline line under the roster count (sentence case, slate text, the saving in money as the one emphasised token); at cap, the existing compact `UpgradeGate` beneath it. No banner colour, no icon row. Organiser surfaces only.

**Files:**
- Create: `apps/web/src/lib/plan-cap-notice.ts` (pure), `apps/web/src/server/usecases/plan-cap-notice.ts` (one read pass, all `getLimit` before any tx), `apps/web/src/components/plan-cap-notice.tsx`, `apps/web/src/lib/player-plan-copy.ts` (scanner), `apps/web/e2e/player-no-plan-copy.spec.ts`
- Modify: `components/v2/entrants-panel.tsx` (mount only; 2,603 lines), `components/registration-hub-division-row.tsx`, `app/o/[orgSlug]/c/[compSlug]/registration/data.ts`, the division page
- Copy (4 locales): `planCap.near` = "{n} of {cap} places. Pro raises this to {max}."; `planCap.nearSaving` = "{n} of {cap} places. Pro raises this to {max}, and your card fee drops from {from} to {to}, saving about {saving} on this division."; `planCap.at` = "This division is at your plan's {cap}-entrant limit."
- Test: `lib/__tests__/plan-cap-notice.test.ts`, `lib/__tests__/player-plan-copy.test.ts`, one DB test for the data function

**Interfaces (Produces):**
```ts
export interface PlanCapNoticeInput { planCap: number | null; formatMax: number | null; active: number;
  feeMinor: number | null; takesCard: boolean; feeLocked: boolean; fromBps: number; toBps: number; currency: string }
export type PlanCapNotice = { kind: "none" } | { kind: "near"; n: number; cap: number; max: number | null; savingMinor: number | null }
  | { kind: "at"; cap: number; max: number | null };
export function planCapNotice(i: PlanCapNoticeInput): PlanCapNotice;   // empty case first: planCap null → none
export function findPlanCopy(text: string, vocabulary: readonly string[]): string[];
```
Rules: `formatMax !== null && formatMax <= planCap` → none; near when `active*5 >= planCap*4 && active < planCap`; at when `active >= planCap`; `savingMinor = round(feeMinor × active × (fromBps − toBps) / 10 000)` only when `takesCard && feeMinor > 0 && !feeLocked` (FP2, Q3), with from/to from the community/pro `registration.fee_bps` rows via `loadPricingMatrix`; money through `formatMinor`; percents through `formatFeePercent`. Scanner vocabulary is read from the dictionaries (`upgrade.*`, `planCap.*`, plan names), never typed.

- [ ] **Step 1: failing tests.** Boundaries with cap from the matrix (cap−7 none, cap−6 near when `5n ≥ 4·cap`, cap and cap+1 at); Pro none; format max ≤ cap none; saving present unlocked, null locked, null with no fee, null offline; one value no default produces (fee 1,250 × 26 entrants × (500 − 300) bps / 10 000 = 650 minor units, hand-computed). Scanner flags each locale's "Upgrade to Pro" and passes "Full · join the waiting list"; empty text → `[]` and still counted.
- [ ] **Step 2: run, expect FAIL.** **Step 3: implement.** **Step 4: run, expect PASS.**
- [ ] **Step 5: smoke.** `planLimits`: organiser desk HTML at near and at cap shows the line (anchor `="`); the player sweep over `/live/<org>`, `/live/<org>/<comp>`, `/live/<org>/<comp>/<div>`, `/register`, `/register/status`, `/register/join`, `/players/<id>`, `/embed/divisions/<id>/<widget>` prints `pagesChecked=N findings=0` with N ≥ 8, and the register page DOES show `register.capacity.fullWaitlist` (positive pair).
- [ ] **Step 6: e2e** (orchestrator): `player-no-plan-copy.spec.ts` (desktop + one phone project), `plan-limits.spec.ts`, `e2e/mobile/registration.spec.ts`, `e2e/mobile/organiser-console.spec.ts`.
- [ ] **Step 7: UI.** Two options on `:8765` (inline line / slim strip with CTA); recommend; owner picks; 320 / 768 / 1280 shots.
- [ ] **Step 8: mutations, one at a time:** remove `!feeLocked` (locked test reds); `>=` → `>` on the 80% rule (boundary reds); mount `<PlanCapNotice>` on the public register panel (smoke sweep and spec red).
- [ ] **Step 9: commit** `feat(desk): organisers see the plan cap at 80% and at the limit, with the fee saving while the rate is unlocked`.

**Batch B gate:** counts for B1–B4; `SM(planLimits)`; orchestrator dispatches the B specs plus every `e2e/mobile/*.spec.ts` (never a `-g` slice); whole-batch reviewer-sonnet; owner per-screen sign-off for B3 and B4.

---

## Batch C — Event Pass: one rung, first-match clock, credits that expire

### Task C1: one rung at the new price; size packs off sale; `passGrants` a named suite

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Modify: `config/stripe-plans.json:56-80` (one `event_pass` entry: `unit_amount` 2999, `eur` 2799, `gbp` 2499, `inr` 149900; figure-free product description; delete `event_pass_l`, `size_packs`, `$comment_size_packs`, the stale `$comment_passes`), `lib/currency.ts:132-225` (`PASS_KEYS = ["event_pass"]`; `HIDDEN_PASS_*` and `SELLABLE_PASS_KEYS` replaced by `onSale`), `app/api/billing/pass-checkout/route.ts:22`, V577 §4a, `scripts/smoke/main.ts:19-20,933,940`, `scripts/smoke/index.ts:65`
- Delete: `scripts/smoke/suites/passRungL.ts`; `app/api/billing/size-pack-checkout/`, `server/usecases/size-pack-checkout.ts`, `app/api/admin/size-packs/`, the purchase half of `lib/size-packs.ts` and its add-ons-page UI, the `/pricing` size-pack line; every L-only and size-pack-only test (re-list with `git grep -l -a -E 'event_pass_l|size_pack|sizePack'`)
- Keep: `org_addons` rows and `addonBonus` (bought packs keep lifting their competition)

V577 §4a: repoint `competition_passes.pass_key = 'event_pass_l'` → `'event_pass'` (the new rung beats L on every axis: divisions 25 > 20, entrants NULL > 512, fee 250 < 300 bps); delete the `event_pass_l` entitlement rows, then its `plans` row. Count in a `raise notice` (census C6).

- [ ] **Step 1: failing tests.**
  - `pass checkout charges passPrice(currency, "event_pass") in each of usd/eur/gbp/inr` (from `stripePlans`, never typed; `checked=4`).
  - `a Pro org can buy the pass` (the `route.ts:91` gate passes because `passExceedsPlan` finds the pass's divisions row above Pro's; design §4) and `a Community org can buy it` (empty case of the gate).
  - `an L pass, repointed, lifts its competition at least as far as before on every key` (sweep the old L row set read before §4a; count printed).
  - `a bought size pack still lifts its competition's entrant cap after the sale is gone`.
- [ ] **Step 2: run, expect FAIL.** **Step 3: implement.** Sandbox: `npm run stripe:sync` (mints the replacement `seazn_event_pass` price, archives the old one); archive the L price and the size-pack price in the sandbox by hand (sync never archives a removed spec). Record the ids.
- [ ] **Step 4: run, expect PASS.**
- [ ] **Step 5: smoke.** Move `passGrants` into `SELECTABLE_SUITES` (it takes no context, `passGrants.ts:48`); rewrite its L checks to the one rung; `SM(passGrants)` prints its counts.
- [ ] **Step 6: e2e** (orchestrator): `walkthrough/event-pass.spec.ts`, `price-kit.ts` users (`pricing-v18.spec.ts`, `pricing-v3.spec.ts`), `billing.spec.ts`, `payments-hardening.spec.ts`.
- [ ] **Step 7: mutation.** Point the checkout line at `event_pass`'s old amount in the JSON: the currency test reds.
- [ ] **Step 8: commit** `feat(event-pass)!: one rung at the new price; size packs off sale; passGrants runs alone`.

---

### Task C2: the pass clock starts at the first match and stops 30 days later (90-day safety stop)

**Agents:** implementer `implementer` (Opus, owner-approved: Event Pass clock/expiry decides which paid entitlements apply) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `apps/web/src/lib/pass-clock.ts` (pure: which events start the clock), `apps/web/src/server/usecases/event-pass/index.ts` + `clock.ts` (barrel maps each module)
- Modify: V577 §4b; `server/engine-db/append-event.ts:555-775` (one call in the first-event branch); `lib/billing.ts:965` (the insert stamps the clock when play already started; net ≤ 0 lines); `lib/entitlements.ts:123-215, 378-412` (pass arm reads `pass_ends_at`; `PASS_END_GRACE_DAYS` and the terminal/past_ends_on reasons go; `PassLockReason = "expired"`); `server/usecases/entitlement-freeze.ts:138-146` (exclusion = a pass row exists); `app/o/[orgSlug]/settings/billing/page.tsx:250`; the six lock-reason consumers (`git grep -l -a -E 'passLockReason|isPassLocked|PassLockReason'`)
- Test: `apps/web/src/server/usecases/__tests__/event-pass-clock.test.ts` (DB), `lib/__tests__/pass-clock.test.ts`; update `entitlements-sql-parity.test.ts`, `resolvers-plpgsql.test.ts` (point at V577)

V577 §4b:
```sql
alter table competition_passes add column clock_started_at timestamptz;
create function competition_has_play(p_competition_id uuid) returns boolean stable ...;   -- a fixture with a non-expunge score event
create function pass_ends_at(p_purchased_at timestamptz, p_clock_started_at timestamptz) returns timestamptz immutable
  -- least(coalesce(p_clock_started_at, 'infinity') + interval '30 days', p_purchased_at + interval '90 days')
-- backfill: clock_started_at = greatest(purchased_at, first non-expunge score event in the competition), null if none
-- re-issue org_has_feature (V537 body verbatim; the pass arm reads pass_ends_at(cp.purchased_at, cp.clock_started_at) > now());
-- re-issue every other live caller of pass_applies (list them on a fresh schema: select proname from pg_proc where prosrc like '%pass_applies%';
-- print the count, ≥ 1), then drop function pass_applies(text, date, date).
```

**Interfaces (Produces):**
```ts
export function startsPassClock(e: { type: string; payload: unknown }): boolean;   // lib/pass-clock.ts — false for a withdrawal expunge and every non-play type
export async function startPassClock(tx: Tx, fixtureId: string): Promise<void>;    // event-pass/clock.ts — coalesce, never overwrites
export async function passStatus(competitionId: string): Promise<
  { kind: "none" } | { kind: "waiting"; stopsAt: Date } | { kind: "running"; endsAt: Date } | { kind: "ended"; endedAt: Date }>;
```

- [ ] **Step 1: failing tests** (instants forged by moving `purchased_at`/`clock_started_at` into the past; values from `pass_ends_at`):
  1. `no match ever: applies until purchase + 90 days, not after` (Review Focus 3)
  2. `first match on day 5: applies on day 34, not on day 36`
  3. `first match on day 75: applies on day 89, not on day 91 — 15 days of play` (owner ruling Q2; `pass_ends_at` = purchase + 90 days)
  4. `a withdrawal's core.abandon{expunge} as the first event does not start the clock` (Review Focus 3)
  5. `a void or Correct of the first event neither clears nor restarts the clock; a second event is a no-op`
  6. `a pass bought after play started starts its clock at purchase`
  7. `the first match in division B starts the clock for the whole competition`
  8. `TS hasFeature and SQL org_has_feature agree at day {0, 29, 31, 89, 91} × {no match, match on day 5}` (`checked=10`)
  9. `expiry freezes nothing: a Community org holding 2 other active competitions and the passed one, after expiry, frozenCompetitionIds is empty` (FP5)
  - Pure: `startsPassClock` sweeps every core event type the engine declares (`@seazn/engine` core declarations; count printed, zero fails).
- [ ] **Step 2: run, expect FAIL.** **Step 3: implement.** **Step 4: run, expect PASS**, plus parity, plpgsql, `public-dashboard-usage-meter` and frozen-competition suites.
- [ ] **Step 5: smoke.** `passGrants` adds: a pass with no play applies; the same pass forged past 90 days does not (`/api/orgs/<id>/entitlements` reads); `SM(passGrants)`.
- [ ] **Step 6: e2e** (orchestrator): `walkthrough/event-pass.spec.ts`, `walkthrough/frozen-competition.spec.ts`, `public-dashboards.spec.ts`, `pass-scope-w2.spec.ts`, `pass-scope-officials.spec.ts`.
- [ ] **Step 7: mutations, one at a time:** `least(` → `greatest(` (test 3 reds); drop the expunge exclusion (test 4 reds); exclusion back to `pass_ends_at > now()` (test 9 reds).
- [ ] **Step 8: commit** `feat(event-pass): the clock starts at the first match; 30 days with a 90-day stop (V577)`.

---

### Task C3: pass credits come from the catalogue and expire with the pass

**Agents:** implementer `implementer` (Opus, owner-approved: expiry writes ledger rows on two money ledgers) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `apps/web/src/server/usecases/event-pass/credits.ts`, `apps/web/src/lib/ai-pass-credits.ts`
- Modify: V577 §5; `server/usecases/stream-credits.ts:80` (`creditBreakdown` gains `pass`), `:196-248` (spend order), `:1071-1110` (grant into `pass`); `server/usecases/online-package/ledger.ts:66` (`planDebit` order); `lib/credits.ts:783` (`recordPassGrant` into `pass`; ≤ +15 net); `lib/billing.ts:954-955`; `lib/pricing-cards.ts:161` (delete `PASS_CREDIT_GRANT`) and `lib/pricing-matrix.ts:7,260-268` (read the `event_pass` row)
- Test: `apps/web/src/server/usecases/__tests__/event-pass-credits.test.ts` (DB)

V577 §5: both `org_stream_credits` and `ai_credit_ledger` — re-issue the bucket CHECK (`('monthly','pass','pack')` / `('grant','pass','pack')`; confirm the auto-generated names with `pg_constraint` first), add `pass_competition_id uuid references competition_passes(competition_id)`, and `check ((bucket = 'pass') = (pass_competition_id is not null))`.

**Interfaces (Produces):**
```ts
export async function grantPassCredits(a: { orgId: string; competitionId: string; anchor: string }): Promise<{ seazn: number; ai: number }>;
  // amounts = the event_pass rows of streaming.credits.monthly and ai.credits.monthly; existing keys stream-pass:{anchor}, pass_grant:{anchor}
export async function expirePassCredits(tx: Tx, orgId: string, now: Date): Promise<number>;        // Seazn ledger, under lockOrg
export async function expirePassAiCredits(tx: Tx, walletId: string, now: Date): Promise<number>;   // AI ledger, under its wallet lock
// spend order: Seazn monthly → pass (soonest pass_ends_at first) → pack; AI grant → pass → pack
```
Expiry is lazy, at the existing rollover points (`ensureMonthlyStreamGrant`, the chess debit, the AI reserve/grant), writing one `expire` row per pass bucket whose pass has ended, of exactly its leftover.

- [ ] **Step 1: failing tests.** Grants equal the `event_pass` rows; a webhook replay grants once (second call); spend order with monthly 1 / pass 10 / pack 3 (first go-live draws monthly, the next draws pass, a chess debit draws pass); after expiry the leftover is expired and the pack untouched; a refund of a pass-drawn consume after expiry is swept on the next read; empty case: a pass never used expires all of it; AI side the same; `a Community org holding a pass gets Community's monthly grant from ensureMonthlyStreamGrant, never the pass's 10` (the `event_pass` row is a one-time grant, not a monthly rate).
- [ ] **Step 2: run, expect FAIL.** **Step 3: implement.** **Step 4: run, expect PASS**, plus `stream-credits*`, `online-package*`, `credits*` suites.
- [ ] **Step 5: smoke.** `passGrants`: buying the pass shows `pass` credits on the Credits tab read; a forged-expired pass shows them gone.
- [ ] **Step 6: e2e** (orchestrator): `walkthrough/stream-credits.spec.ts`, `walkthrough/online-chess-credits.spec.ts`, `walkthrough/event-pass.spec.ts`.
- [ ] **Step 7: mutation.** Spend pack before pass: the spend-order test reds.
- [ ] **Step 8: commit** `feat(event-pass): pass credits from the catalogue; unused ones expire with the pass (V577)`.

---

### Task C4: the expiry sequence, end to end

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:** Test `apps/web/src/server/usecases/__tests__/event-pass-expiry-sequence.test.ts` (DB); fixes only where it reds, in the module that owns the rule.

- [ ] **Step 1: write the sequence.** A Community org; a passed competition with division A pre-start at 40 entrants and division B started; one competition locked during the pass, one unlocked; 10 pass credits, 4 spent. Cross the expiry, then assert: A's 40 stay and A starts; a 41st pre-start add to A is refused 402; a late add to B is accepted; the unlocked competition charges the community `fee_bps`, the locked one keeps 250 (owner ruling Q3); 6 credits expired, pack untouched; no competition frozen; the next own-channel go-live costs 1 (D1 lands later: mark that line `todo` and enable it in D1). Withdraw one of A's entrants after expiry: adding one back is still refused (40 − 1 > 32).
- [ ] **Step 2: run.** Each red is a finding: fix it in its owner module, never in the test.
- [ ] **Step 3: smoke/e2e.** Covered by C2/C3 rows and `walkthrough/event-pass.spec.ts`.
- [ ] **Step 4: mutation.** Re-point the quota exclusion at `pass_ends_at > now()`: the "no competition frozen" line reds.
- [ ] **Step 5: commit** `test(event-pass): the expiry sequence stops nothing mid-event`.

---

### Task C5: the pass price no longer counts toward Pro (owner ruling Q1)

**Agents:** implementer `implementer` (Opus, owner-approved: a Stripe credit path on subscription checkout) · reviewer `reviewer-sonnet` (Sonnet)

Owner ruling Q1: the pass price does not count toward Pro. This task removes the whole credit-toward-Pro path; no other task builds or keeps any part of it.

**Files:** Delete `server/usecases/pass-credit.ts` (1,065 lines), `app/admin/pass-credit-reversals/`, `app/api/admin/pass-credit-reversals/`, pass-credit-only tests. Modify its importers: `app/api/billing/checkout/route.ts`, `lib/billing.ts`, `server/usecases/admin-adjustments-log.ts`, `billing-events/refunds.ts`, `billing-events/subscriptions.ts`, the upgrade page.

- [ ] **Step 1: failing regression test** `Pro checkout after a pass purchase charges the full Pro price and applies no coupon` (sandbox-shaped fake; red while the credit applies).
- [ ] **Step 2: run, expect FAIL. Step 3: delete and modify (tsc-driven). Step 4: run, expect PASS** plus billing-events suites.
- [ ] **Step 5: smoke.** PR smoke CI `billingGroupRoundTrip` and the Pro checkout rows. **Step 6: e2e:** `billing.spec.ts`, `payments-hardening.spec.ts`.
- [ ] **Step 7: mutation.** Re-add the coupon line: the regression reds.
- [ ] **Step 8: commit** `refactor(billing)!: the Event Pass price no longer counts toward Pro`.

**Batch C gate:** counts for C1–C5; `SM(passGrants)`; reviewer-sonnet on the money path with sandbox evidence (Stripe ids recorded); orchestrator dispatch of the C specs.

---

## Batch D — streaming: cost per path, courts at once, the choice, chess, packs

### Task D1: a stream's cost is decided at start from one table and charged at go-live

**Agents:** implementer `implementer` (Opus, owner-approved: credit charge per path) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `apps/web/src/server/relay/domain/stream-cost.ts`; tests `server/relay/domain/__tests__/stream-cost.test.ts`, `server/usecases/__tests__/stream-credit-charge.test.ts` (DB)
- Modify: V577 §6; `server/relay/domain/session.ts:91-145` (`AdmitInput.cost`; `balance < cost && !restartWithinReuseWindow` → `no_credits`); `server/usecases/stream-sessions/start.ts:357-401` (read `hasFeature(orgId, "streaming.own_channel_free", competitionId)` with overlay/relay; insert writes `credit_cost`), `stream-sessions/apply.ts:112-140` (consume only when `creditCost === 1`; else record event `credit_waived` with its reason), `session-row.ts`/`persist.ts` (map the column)

V577 §6: `alter table fixture_stream_sessions add column credit_cost smallint not null default 1 check (credit_cost in (0, 1));`

**Interfaces (Produces):**
```ts
export type StreamPath = "obs" | "own_channel" | "seazn" | "composed";
export type StreamCostReason = "obs_free" | "event_pass" | "per_match";
export interface StreamCost { credits: 0 | 1; reason: StreamCostReason }
export function streamPathOf(a: { mode: "passthrough" | "composed"; targetKind: TargetKind | "obs" }): StreamPath;
export function streamCost(path: StreamPath, a: { ownChannelFree: boolean }): StreamCost;
const COST_TABLE: Readonly<Record<StreamPath, { credits: 0 | 1; waivedBy: "streaming.own_channel_free" | null }>>;
  // obs 0/null · own_channel 1/own_channel_free (youtube, facebook, twitch, kick, custom_rtmp) · seazn 1/null · composed 1/null
  // composed = the overlay drawn on Seazn servers (API only), not a destination: it keeps its credit on every plan;
  // the owner's Q4 ruling is about destinations. Reviewer: confirm with the owner if composed is still sold.
```

- [ ] **Step 1: failing tests.** Pure: every `StreamPath` × `ownChannelFree` against the design §6 table as amended by Q4 (the rulebook), `checked=8`; `streamPathOf` sweeps every `org_stream_targets` kind (V541: youtube, facebook, twitch, kick, custom_rtmp, seazn) and maps all but `seazn` to `own_channel` (`checked=6`). DB:
  - `a go-live to each own-channel kind on a passed competition with balance 0 is admitted, writes no consume row, stores credit_cost 0 and a credit_waived event` (sweep the five kinds, count printed)
  - `the same org on a competition without a pass is refused no_credits`
  - `a Seazn-hosted go-live on the passed competition consumes 1`
  - `the pass ending between start and go-live does not change what is charged` (decided at start)
  - `a restart of a free session inside the window stays free; composed via the API consumes 1`
  - `OBS starts no session and writes no ledger row` (regression)
- [ ] **Step 2: run, expect FAIL. Step 3: implement. Step 4: run, expect PASS** plus `stream-sessions*`, `relay/domain*`, `stream-credits*`. Enable C4's `todo` line.
- [ ] **Step 5: smoke.** A relay-less smoke server refuses every start `ingest_unavailable` before admission (`start.ts` drivers check), so the charge is not smoke-reachable; the row asserts the Phone tab HTML carries the per-destination cost (D3). Stated, not skipped.
- [ ] **Step 6: e2e** (orchestrator): `walkthrough/stream-credits.spec.ts`, `walkthrough/capture-panel-pr2.spec.ts`, `walkthrough/seazn-hosted.spec.ts`, `walkthrough/stream-relay.spec.ts`.
- [ ] **Step 7: mutation.** Drop the `creditCost === 1` guard in `apply.ts`: the waived test reds (a consume row appears).
- [ ] **Step 8: commit** `feat(streaming): OBS free, own-channel streams free on a live pass, Seazn-hosted one credit; cost decided at start (V577)`.

---

### Task D2: courts streaming at once

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `apps/web/src/server/usecases/stream-sessions/courts.ts`; test `server/usecases/__tests__/stream-courts-at-once.test.ts` (DB)
- Modify: `server/relay/domain/session.ts:21,91,129` (`COURT_HOLDING_STATES`, `"courts_at_once"` rung, `AdmitInput.courts`), `stream-sessions/start.ts:401,444` (limit pre-tx; inside the insert tx `lockOrg` FIRST, count, re-admit), `stream-sessions/refusals.ts` (402, feature `streaming.courts_at_once.max`), the Phone tab refusal copy (4 locales: `stream.refusal.courtsAtOnce` = "{n} courts are streaming, the most your plan allows at once. End one to start this match.")

**Interfaces (Produces):**
```ts
export const COURT_HOLDING_STATES: readonly SessionState[];   // ACTIVE_STATES minus "ending"
export async function countCourtSessions(tx: Tx, orgId: string, exceptCourtLinkId: string | null): Promise<number>;
// AdmitInput.courts: { open: number; limit: number | null } — rung after the phone gates, before no_credits
```
Before adding `lockOrg` at the head of the insert transaction, confirm no path takes the target lock and then the org lock (`apply.ts:101` takes org then row); record the check.

- [ ] **Step 1: failing tests** (limit from `getLimit(org, "streaming.courts_at_once.max", competition)`):
  1. `Community: the limit-th start is admitted; the next, on another fixture, is refused 402 courts_at_once`
  2. `an ending session does not hold a court`
  3. `a passed competition takes the pass's limit, free streams included`
  4. `two orgs on one Pro bill each run their limit; the next start in org A is refused while org B is full too` (Review Focus 4)
  5. `a court link moving to its next match is admitted at the limit` (its outgoing session excluded; Review Focus 4)
  6. `race: two starts at limit−1 admit exactly one` (allSettled)
  7. `NULL limit (switch off) admits any number` and `OBS is never counted`
- [ ] **Step 2: run, expect FAIL. Step 3: implement**, `i18n:gen-keys`. **Step 4: run, expect PASS.**
- [ ] **Step 5: smoke.** Not reachable on a relay-less server (as D1); stated.
- [ ] **Step 6: e2e** (orchestrator): `walkthrough/court-stream.spec.ts`, `walkthrough/stream-credits.spec.ts`, `walkthrough/capture-auto.spec.ts`.
- [ ] **Step 7: mutations, one at a time:** count `ACTIVE_STATES` (test 2 reds); drop `lockOrg` (test 6 reds at least once in 5; record); drop the court-link exclusion (test 5 reds).
- [ ] **Step 8: commit** `feat(streaming): courts streaming at once, per organisation, 1 / 4 / 8`.

---

### Task D3: the streaming choice shows its cost; Seazn-hosted says when it is the better choice

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Required reading:** `frontend-design`. **Design direction:** existing picker rows and the Seazn destination card; the cost is a quiet second line on each row ("Free with your Event Pass" in the existing emerald, "1 Seazn credit" in slate); the "Uses 1 Seazn credit" line follows the picked row; the Seazn card's reasons are a short plain list under its title, no icons, sentence case; no per-match suggestion and no detection (design §6).

**Files:**
- Modify: `server/stream-panel-context.ts` (per-destination `StreamCost` for this fixture), `components/v2/fixture-stream-panel/phone-tab-body.tsx:252-275`, `components/v2/seazn-destination-card.tsx:181`, `app/o/[orgSlug]/streaming/page.tsx:32`
- Copy (4 locales): `stream.cost.freeEventPass` "Free with your Event Pass"; `stream.cost.oneCredit` "1 Seazn credit"; `streaming.seazn.cost` → "Uses one Seazn credit per match."; `streaming.seazn.why.title` "When Seazn-hosted is the better choice"; `.short` "Short matches"; `.newChannel` "A YouTube channel newly approved for live streaming, or a newly opened account"; `.under18` "Matches with players under 18"; `.reason` "It keeps YouTube from blocking or restricting your channel."
- Test: extend `components/v2/__tests__/fixture-stream-panel.test.tsx`, `seazn-destination-card.test.tsx`

- [ ] **Step 1: failing tests.** Static render: each picker row shows the cost from `streamCost` for that row's kind (free on a passed fixture for every own-channel kind, 1 Seazn credit for Seazn-hosted; 1 for every row without a pass); the credits line follows the picked row; the card renders the four reason keys in every locale; with `onSale("seazn_hosted")` false the card is absent.
- [ ] **Step 2: run, expect FAIL. Step 3: implement**, `i18n:gen-keys`. **Step 4: run, expect PASS.**
- [ ] **Step 5: smoke.** The fixture page HTML for a passed competition carries `stream.cost.freeEventPass` text on each own-channel row and `stream.cost.oneCredit` on the Seazn row (anchor `="`).
- [ ] **Step 6: e2e** (orchestrator): `walkthrough/capture-panel-pr2.spec.ts`, `walkthrough/streaming-destinations.spec.ts`, `walkthrough/seazn-hosted.spec.ts`, every `e2e/mobile/*.spec.ts`.
- [ ] **Step 7: UI.** Two options on `:8765` for the cost line (inline right / second line); recommend; owner picks; 320 / 768 / 1280.
- [ ] **Step 8: mutation.** Render a fixed "1 Seazn credit": the passed-fixture row test reds.
- [ ] **Step 9: commit** `feat(streaming): each destination shows its cost (own channels free on a pass); Seazn-hosted says when it is the better choice`.

**Do NOT touch:** the phone's own start in the capture app (another repo); it streams the saved pick, whose cost the panel shows.

---

### Task D4: online chess at 2 credits per 16 (4 with cameras), priced from the catalogue

**Agents:** implementer `implementer` (Opus, owner-approved: a re-sized package after the re-price would under- or over-charge (FP8)) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Modify: `lib/online-chess-package.ts:13-33` (rate as a parameter; camera ×2 stays the rule), `server/usecases/online-package/{quote,pay,format,view}.ts` (read the rate once via `getLimit(org, "online_chess.credits_per_16", competition)` before the tx; fail closed), `quote.ts:179,189` (held = the row's `credits_paid − credits_refunded − credits_forfeited`), `lib/online-receipt.ts:198`, `lib/online-size-options.ts:43-97`, the three client callers (`division-builder.tsx:580`, `online-chess/package-host.tsx:154`, `rules/division-rules-strip.tsx:722`: one prop each), `server/api-v1/schemas/online-package.ts:17,36-37` (drop the price-derived `.max`; examples from a declared rate), `server/help-tokens.ts:95-96` (reads the community row)
- Test: `server/usecases/__tests__/online-package-reprice.test.ts` (DB); update `lib/__tests__/online-chess-package.test.ts`, `quote.test.ts`, `pay.test.ts`

**Interfaces (Produces):**
```ts
export function packagePrice(size: OnlineSize, cameras: boolean, creditsPer16: number): number;
export async function chessCreditsPer16(orgId: string, competitionId: string): Promise<number>;  // missing/0/NULL → 500 online_price_unread
```

- [ ] **Step 1: failing tests.** `a 16-player package bought at the old rate (credits_paid 1), resized to 32, owes the new 32 price minus 1` (bug: minus the new 16 price) and `a 32-player package bought at the old rate (credits_paid 2), moved down to 16, refunds nothing` (bug: refunds credits never paid) — FP8, held amount from the row; `a fresh quote for 16 with cameras costs 2 × the catalogue rate` (from `getLimit`); `an unread rate refuses online_price_unread and debits nothing`; sweep `ONLINE_SIZES` × cameras (`checked=10`, from `ONLINE_SIZES.length × 2`).
- [ ] **Step 2: run, expect FAIL. Step 3: implement. Step 4: run, expect PASS** plus `online-package*`, `online-receipt`, `online-size-options`, help-token suites; `npm run openapi:gen`.
- [ ] **Step 5: smoke.** PR smoke CI runs the online chess rows; the help page `/help/sports/chess` renders the table from the catalogue (row count = `ONLINE_SIZES.length`).
- [ ] **Step 6: e2e** (orchestrator): `walkthrough/online-chess-credits.spec.ts`, `online-chess-desk.spec.ts`, `online-chess-credits-tab-shots.spec.ts`.
- [ ] **Step 7: mutation.** Restore `packagePrice(paid.size, …)` in `quote.ts:179`: the resize test reds.
- [ ] **Step 8: commit** `feat(chess): 2 credits per 16 players from the catalogue; a paid package keeps what it paid`.

---

### Task D5: Seazn-credit packs at the new prices

**Agents:** implementer `implementer` (Opus, owner-approved: pack re-price) · reviewer `reviewer-sonnet` (Sonnet)

**Files:** Modify `lib/stream-credit-packs.ts:86-88` (gbp 179 / 749 / 2499; eur 199 / 849 / 2799; usd 199 / 899 / 2999; inr 9900 / 44900 / 149900); `lib/__tests__/stream-pack-prices-final.test.ts` (asserts the table against the design §6 pack table as the rulebook, once). Sandbox `npm run stripe:sync` (replacement prices carry the lookup keys; old ones archived, `scripts/stripe-sync.ts:333-361`).

- [ ] **Step 1: failing tests.** `the checkout line for each pack × currency charges streamPackAmountMinor(pack, currency)` against a sandbox-shaped price; `credits bought at the old price stay spendable after the re-price` (seed a pack purchase row at the old amount; consume it); `resolveStreamPackPriceId refuses a live price that drifts from the table` (existing guard, new values).
- [ ] **Step 2: run, expect FAIL. Step 3: implement**, sandbox sync, record the new price ids. **Step 4: run, expect PASS.**
- [ ] **Step 5: smoke.** `streamCreditsAdmin` (PR smoke CI). **Step 6: e2e:** `walkthrough/stream-credits.spec.ts`, `walkthrough/stream-credits-admin.spec.ts`.
- [ ] **Step 7: mutation.** Change one `options.inr`: the drift guard test reds.
- [ ] **Step 8: commit** `feat(streaming): Seazn-credit packs re-priced; bought credits keep their value`.

**Batch D gate:** counts for D1–D5; reviewer-sonnet; orchestrator dispatch of the D specs and every `e2e/mobile/*.spec.ts`; owner per-screen sign-off for D3; sandbox price ids in the gate note.

---

## Batch E — Enterprise removed

### Task E1: unknown plan keys resolve to Community; the API rate reads the resolved plan; `api.write` and badge removal are staff-granted; the Seazn badge stays everywhere

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:**
- Create: `apps/web/src/lib/plan-keys.ts`; test `lib/__tests__/plan-keys.test.ts`, `server/api-v1/__tests__/api-key-rate-plan.test.ts` (DB), `server/__tests__/seazn-mark-surfaces.test.ts` (DB; the badge regression below)
- Modify: `lib/types.ts:246` (`PLAN_KEYS = ["community", "pro"]`), `lib/entitlements.ts:102,248-315`, `lib/billing.ts:716-722`, `lib/viewer-plan.ts:36-58,82`, `server/api-v1/auth.ts:96-101`, `lib/feature-copy.ts:168,180,327-408` (`STAFF_GRANTED_FEATURES`, `featurePlan(): "pro" | "staff"`), `components/upgrade-gate.tsx:135,176-188` (contact state without a plan name)

**Interfaces (Produces):**
```ts
export function knownPlanKey(raw: string | null | undefined): PlanKey;    // PLAN_KEYS member, else "community"
export function isPaidPlan(planKey: string): boolean;                     // knownPlanKey(planKey) === "pro"
export type ViewerPlan = "community" | "pro" | "unknown";
export function featurePlan(featureKey: string): "pro" | "staff";
```

- [ ] **Step 0: list every surface that shows the Seazn badge or watermark today** (owner requirement, Q5). Re-pin each line at build; grep `-a -i -E 'branded|showBadge|poweredBy|AttributionLink|OverlayWatermark|seazn\.club|Seazn Club|SEAZN_QR_LOGO'` over `app/`, `components/`, `server/`, `lib/` and add any surface this list missed. Found at `d2fd0c489b`:

  | # | Surface | Renders the mark | Gate today |
  |---|---|---|---|
  | 1 | Public site footer ("Powered by Seazn Club" + attribution link), every `/live/<org>/…` page | `app/(public)/live/[orgSlug]/layout.tsx:127-132` | hidden when `org.branded` |
  | 2 | `org.branded` itself (feeds 1, 3, 4) | `server/public-site/data.ts:568` (`org_has_feature(o.id, 'dashboard.branding')`) | the gate |
  | 3 | News post OG image and story PNG badge | `server/og/post-card.tsx:73,250`; callers `news/[postSlug]/opengraph-image.tsx:42`, `news/[postSlug]/story.png/route.tsx:45` | `showBadge: !branded` |
  | 4 | Competition hub payload `branded` | `server/public-site/competition-hub.ts:1194` (consumer re-pinned at build) | `org.branded` |
  | 5 | Embed widgets attribution | `app/embed/divisions/[id]/[widget]/page.tsx:296` | always |
  | 6 | Stream overlay watermark (every design, every scene) | `components/overlay/core/overlay-core.tsx:497` → `core/watermark.tsx:26` | always |
  | 7 | Match poster PNG ("Powered by") | `server/og/match-poster.tsx:826`; copy from `server/og/match-poster-data.ts:116` | always |
  | 8 | Competition poster PDF footer (`seazn.club`) | `app/(public)/live/[orgSlug]/[competitionSlug]/poster.pdf/route.ts:223` | always |
  | 9 | Every email (header wordmark, footer link, © line) | `lib/email-templates/html/base.html:56,102,105` | always |
  | 10 | YouTube broadcast description footer | `server/youtube/title.ts:90`; copy from `server/youtube/prepare.ts:336` | always |
  | 11 | Every QR code (Seazn logo in the centre) | `lib/seazn-qr.ts:19,69,113` | always |
  | 12 | Seazn Games pages | `app/games/page.tsx:94`, `app/games/[slug]/page.tsx:80,107` | always; not organisation-scoped |

- [ ] **Step 0b: badge regression test** `seazn-mark-surfaces.test.ts`. One table row per surface above (id, file:line, a driver that produces the surface's real output — HTML for 1 and 5, the model or rendered bytes for 3, 6, 7, 8 and 10, the composed email for 9, the SVG for 11 — and a matcher for the mark). For each organisation-scoped row × {a Community org, a Pro org, a Community org with an Event Pass on the competition}, assert the mark renders. Row 12 is not organisation-scoped: asserted once, with that reason in the test body. Prints `surfaces=N cases=M`; `N` below the table's row count or `M = 0` fails. Positive pair (Q5): an org with a staff `dashboard.branding` override hides rows 1 and 3 and still shows 5–11 (today's behaviour of the removable badge). Smoke: `planLimits` adds `/live/<org>` HTML for a Community, a Pro and a passed competition, each containing the `layout.poweredBy` text (anchor `="` where an attribute; count printed).
- [ ] **Step 1: failing tests.** `knownPlanKey` sweep over `PLAN_KEYS` plus `enterprise`, `event_pass`, `""`, `null` (count printed); DB: `a key of an org whose row says pro but resolves community (cancelled) gets the free rate`, `a Pro org gets the Pro rate` (values from `KEY_RATE`), `an org on an unknown plan key resolves Community everywhere: getLimit, viewer plan, API rate` (Review Focus 5); `a manage-scoped key is 402 without an api.write override and created with one`; `badge removal follows the same override`.
- [ ] **Step 2: run, expect FAIL. Step 3: implement. Step 4: run, expect PASS** plus `api-keys`, `upgrade-gate`, `feature-copy`, `viewer-plan` suites.
- [ ] **Step 5: smoke.** `v1` suite (selectable): a read key on a cancelled-Pro org reports the free limit in its rate headers.
- [ ] **Step 6: e2e** (orchestrator): `enterprise-gate.spec.ts` (rewritten as the staff-granted gate), `walkthrough/settings-entitlement-gates.spec.ts`, `e2e/mobile/public-pages.spec.ts` (footer badge visible), `public-dashboards.spec.ts`.
- [ ] **Step 7: mutations, one at a time.** `auth.ts` back to the raw `plan_key`: the cancelled-Pro test reds. Then make `featurePlan("dashboard.branding")` resolve as granted on Pro (or set the Pro `dashboard.branding` row true in a scratch schema): the badge regression reds on rows 1 and 3 for Pro.
- [ ] **Step 8: commit** `fix(plans): unknown plan keys are Community; the API rate reads the resolved plan; staff grant api.write and badge removal; the Seazn badge stays on every surface`.

---

### Task E2: repoint, then delete the Enterprise rows

**Agents:** implementer `implementer` (Opus, owner-approved: the Enterprise repoint-then-delete migration) · reviewer `reviewer-sonnet` (Sonnet)

**Files:** V577 §8; test `apps/web/src/server/__tests__/v577-enterprise-migration.test.ts` (DB; model: `server/__tests__/cron-gate-migration.test.ts` — apply up to V576 on a scratch schema, seed, apply V577).

V577 §8 (order is load-bearing; FKs without cascade at `V101:30,47`): per census C5 and Q6 — repoint `subscriptions.plan_key = 'enterprise'` to `'pro'` and insert `org_entitlement_overrides` for `api.write` and `dashboard.branding` (reason `'enterprise retired 2026-12'`) for each such org, raising a notice with the count; delete `plan_entitlements where plan_key = 'enterprise'`; delete `plans where key = 'enterprise'`. Sandbox: list Stripe products/prices named Enterprise; archive any (inventory found none in config; record the result).

- [ ] **Step 1: failing test.** `an Enterprise org before V577 is a Pro org with api.write and badge removal after it` (Review Focus 5); `a Community org and a Pro org are untouched by §8` (empty case).
- [ ] **Step 2: run, expect FAIL. Step 3: append §8. Step 4: run, expect PASS** plus parity and plpgsql suites.
- [ ] **Step 5: smoke.** Delete `setPlan(…,'enterprise')` usages (`scripts/smoke/main.ts`, `suites/aboveProRung.ts`), rewriting the above-Pro rung as a staff override; PR smoke CI.
- [ ] **Step 6: e2e** (orchestrator): `enterprise-gate.spec.ts`, `walkthrough/settings-add-ons-drive.spec.ts`.
- [ ] **Step 7: mutation.** Swap the repoint and the delete: the migration test reds (FK).
- [ ] **Step 8: commit** `refactor(plans)!: Enterprise rows repointed, then deleted (V577)`.

---

### Task E3: no customer or staff surface names Enterprise

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — copy-and-locale seat, first.

**Files:** `components/plan-badge.tsx:6-16`, `lib/currency.ts:243-248`, `lib/entitlement-admin.ts:45-57`, `lib/pricing-matrix-server.ts:32`, `lib/pricing-matrix.ts` (`isEnterpriseOnlyFeature` → staff-granted rows with `pricing.matrix.staffGranted.note`), `app/[lang]/(marketing)/pricing/page.tsx:531-546` (a "Contact us" strip without the word), `lib/copy-truth.ts:896-1020,3235,3646-3651`, dictionaries (4 locales), help `{{plan:*:enterprise}}` tokens and the `billing/plans.md` and `api/keys.md` paragraphs, tests and `_approved*` pins that name it.

- [ ] **Step 1: find the work** (run once, before editing; never re-run as a check — owner 11-30): `git grep -I -i -n enterprise -- apps/web/src apps/web/content apps/web/e2e scripts` (repin: 641 lines / 153 files in src+content+scripts, plus 44 in e2e). Work the list file by file.
- [ ] **Step 2: failing test** (the replacement behaviour): `the pricing page's staff-granted rows (api.write, dashboard.branding) render pricing.matrix.staffGranted.note "Contact us" in every locale` (render with the loaded matrix; `checked=8`).
- [ ] **Step 3: edit** in 4 locales; `i18n:gen-keys`; help sweeps with a DB (docs-follow-product B.4). Edit or delete existing tests that read Enterprise; add no test proving it is gone.
- [ ] **Step 4: run** scoped vitest over every touched test file and the new test, expect PASS.
- [ ] **Step 5: smoke.** `pricingV3` / `marketing` rows (PR smoke CI). **Step 6: e2e:** `pricing-v18.spec.ts`, `pricing-v3.spec.ts`, `e2e/mobile/public-pages.spec.ts`.
- [ ] **Step 7: mutation.** Render the staff-granted rows through the plan-cell path (a tick under Pro): the new test reds.
- [ ] **Step 8: commit** `docs(copy)!: Enterprise removed from every surface`.

**Batch E gate:** counts (including `seazn-mark-surfaces` `surfaces=N cases=M`); reviewer-sonnet; orchestrator dispatch.

---

## Batch F — every surface reads the data

All four UI tasks: required reading `frontend-design`; house theme; mobile-first; 320 / 768 / 1280 (F3 at 1280 only); copy rules from the skill's writing section (plain verbs, say what happens and what it costs, no all-caps labels, no "→"). Owner per-screen sign-off on `:8765`.

### Task F1: marketing reads the figures

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — copy-and-locale seat.

**Design direction:** the Event Pass hero ticket keeps its place and is the page's one bold element; its price comes from `passPrice`, its bullets from the `event_pass` rows; the comparison matrix gains rows "Courts streaming at once" and "Streams to your own channel free" (`streaming.own_channel_free`) read from the catalogue; Pro's entrant cell reads `pricing.matrix.formatMax` ("Format maximum"), never "∞" or a number.

**Files:** `app/[lang]/(marketing)/pricing/page.tsx`, `lib/pricing-cards.ts`, `lib/pricing-matrix.ts`, `components/marketing/ticket-stubs.tsx`, `app/[lang]/(marketing)/product/streaming/page.tsx:79` (pack sizes from `STREAM_CREDIT_PACKS`), the product chess and formats pages, `dictionaries/*/marketing.json` keys at `:479,480,532,559,564,572,580,641,721,1408,1409,1422,1483,1484` (en lines; interpolate or make figure-free), marketing demos and screenshots that draw a changed figure (docs-follow-product E.3–E.4).

- [ ] **Step 0: find the work** (once, before editing): grep the 4 `marketing.json` files and `app/[lang]/(marketing)/**` for the old pack and pass prices (from `git show origin/main:` of the two price sources), the old plan figures and `1 · 5 · 20`; the 13-file list in the repin note is the starting set, not the whole set.
- [ ] **Step 1: failing tests.** `pricing page: every plan-card figure equals its catalogue cell` (sweep, count printed); `the pass hero price equals passPrice(currency) for each currency`; `the streaming product page's pack line lists STREAM_CREDIT_PACKS sizes`; `Pro's entrants cell is the format-max prose`.
- [ ] **Step 2–4:** fail, implement (4 locales, `i18n:gen-keys`), pass (`pricing-page`, `pricing-cards`, `pricing-matrix`, `pricing-card-i18n`, `parts.test.tsx:135` re-derived).
- [ ] **Step 5: smoke.** `pricingV3`, `marketing` (PR smoke CI). **Step 6: e2e:** `marketing-home.spec.ts`, `marketing-product.spec.ts`, `pricing-v18.spec.ts`, `pricing-v3.spec.ts`, `i18n-pseudo.spec.ts`, `e2e/mobile/public-pages.spec.ts`.
- [ ] **Step 7: UI** shots 320 / 768 / 1280. **Step 8: mutation.** Type "$29.99" into the hero: F5's sweep and the hero test red.
- [ ] **Step 9: commit** `feat(marketing): pricing and product pages read every figure from the catalogue`.

### Task F2: in-product surfaces and emails read the figures

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — copy-and-locale seat.

**Design direction:** existing billing cards and Credits tab layout; the pass status reads "Starts at your first match" / "Ends {date}" / "Ended {date}" from `passStatus` (C2), in the existing pass row, no new chrome.

**Files:** `app/o/[orgSlug]/settings/billing/page.tsx`, `components/billing-pass-purchases.tsx`, `components/competition-pass-entry.tsx`, `components/upgrade-gate.tsx` copy, `components/billing-stream-credits.tsx:197`, `components/buy-stream-credits.tsx:115-119`, `components/v2/fixture-stream-panel/credits.tsx:273-277`, `components/v2/online-chess/package-host.tsx:182`, `open-pay-receipt.tsx:63`, `dictionaries/*/ui.json` keys at `:1875,7505,7506,7509-7512` (en lines), `dictionaries/*/emails.json` pass and plan mails (15 en lines mention the pass), `lib/feature-copy.ts` sentences.

- [ ] **Step 0: find the work** (once, before editing): grep the 4 `ui.json` and `emails.json` files and `components/**` for the old figures, as F1 Step 0.
- [ ] **Step 1: failing tests.** Credits tab monthly note uses the plural key with `n` from the plan's rate (Community renders the `.other` form, not a literal "1"); pass status renders each `passStatus` kind; the pass purchase email lists figures from the `event_pass` rows.
- [ ] **Step 2–4:** fail, implement (4 locales), pass (`fixture-stream-panel`, billing page, email template suites).
- [ ] **Step 5: smoke.** PR smoke CI `streamCreditsAdmin`, `passGrants`. **Step 6: e2e:** `billing.spec.ts`, `walkthrough/stream-credits.spec.ts`, `e2e/mobile/billing-panel.spec.ts`, `walkthrough/event-pass.spec.ts`.
- [ ] **Step 7: UI** shots. **Step 8: mutation.** Restore `stream.credits.monthlyNote.one` with a literal "1" for Community: the plural test reds.
- [ ] **Step 9: commit** `feat(billing): in-product plan, pass and credit copy reads the catalogue`.

### Task F3: /admin shows the new catalogue (1280 only)

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet)

**Files:** `app/admin/entitlements/page.tsx`, `app/admin/orgs/[id]/page.tsx` and its adjustment labels, `server/usecases/admin-plan.ts`, `server/usecases/admin-adjustments-log.ts` (labels for `pass` bucket, `expire`, `credit_waived`), the overrides UI (staff-granted keys labelled "Staff-granted"). Light tests only (owner 12-06: /admin, no mutation sweep).

- [ ] **Step 1: failing test** `the entitlements page renders one column per PLAN_KEYS plus event_pass and a row for each new key` (count printed).
- [ ] **Step 2–4:** fail, implement, pass (`entitlements-page.test.tsx`).
- [ ] No mutation (owner 12-06: /admin gets light tests only).
- [ ] **Step 5: e2e:** `walkthrough/settings-admin.spec.ts`, `walkthrough/stream-credits-admin.spec.ts`, `walkthrough/admin-extra-org-places.spec.ts`. **Step 6: UI** 1280 shot only.
- [ ] **Step 7: commit** `feat(admin): the plan matrix, org page and ledger labels show the new catalogue`.

### Task F4: help and blog follow the product

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — help seat.

**Files:** `server/help-tokens.ts:38-49` (a per-feature NULL phrase table: `entrants.per_division.max` → "the format's maximum"; any other NULL still throws), help pages with `{{plan:entrants.per_division.max:pro}}` (6, re-list), `{{plan:*:event_pass}}`, `{{plan:registration.fee_bps:*}}` (A2 renamed), `billing/event-pass.md`, `event-pass-ends.md`, `buy-an-event-pass.md` (clock with the 90-day stop, one rung, credits that expire, own-channel streams free, courts at once, the pass price does not count toward Pro), `billing/match-credits.md:10`, `scheduling/match-day-stream.md:32`, `blog/what-you-need-to-stream-a-match.md:67`, `sports/chess.md:55` (still true: verify), `server/help-content.ts`.

Prices in help: `help-tokens.ts:15-17` says "a price stays typed until a task decides that". This task decides: a `{{price:<SellableId>}}` token renders every currency of that sellable, joined as the design writes it (`$29.99 / €27.99 / £24.99 / ₹1,499`), from `stripePlans` / `STREAM_CREDIT_PACKS` through `formatMinor` (one-off charges, so no interval; help is English). An off-sale id (A3) throws, like a NULL cell. The blog does not run help tokens (only `help-content.ts` and `help-search-index.ts` import them), so the blog sentence becomes figure-free and links to `/pricing`.

- [ ] **Step 0: find the work** (once, before editing): grep `content/help` and `content/blog` for the old pack and pass prices (from `git show origin/main:` of the two price sources) and for the old plan figures.
- [ ] **Step 1: failing tests.** `help: {{price:event_pass}} renders the four currencies from stripePlans` and `{{price:stream_pack_5}} from STREAM_CREDIT_PACKS` (expected built from the same sources through `formatMinor`); `help: Pro's entrant token renders "the format's maximum"`; `a NULL cell on a feature outside the phrase table still throws`; `every help page renders against the live matrix` (count of pages > 0, existing sweep).
- [ ] **Step 2–4:** fail, implement, pass; docs-follow-product B.4 and C.4 sweeps with a DB (pending 0).
- [ ] **Step 5: smoke.** `/help/billing/event-pass` and `/help/billing/plans` render 200 with no raw token. **Step 6: e2e:** `e2e/mobile/help.spec.ts`, `blog.spec.ts`.
- [ ] **Step 7: mutation.** Remove the phrase-table entry: the Pro-token test reds.
- [ ] **Step 8: commit** `docs(help): plan figures as tokens; Pro entrants read as the format's maximum; the pass clock explained`.

### Task F5: no typed figure survives; residue greps reach zero

**Agents:** implementer `implementer-sonnet` (Sonnet) · reviewer `reviewer-sonnet` (Sonnet) — help seat, second.

**Files:** Create `apps/web/src/lib/__tests__/no-typed-figures.test.ts`.

This is a positive single-source rule (design §1b), not a removal guard. Needles are built from the sources at test time: every Seazn-credit pack amount × currency and the pass price × currency, each formatted the way surfaces format money (`formatMinor` per locale), plus the pack-size line built from `STREAM_CREDIT_PACKS` (today's typed `1 · 5 · 20`). Integer plan figures are not scanned (too common as prose numbers); they are covered by the per-surface tests in F1–F4. It scans the 4 locales' dictionaries, `content/help`, `content/blog`, `app/[lang]/(marketing)/**`, the email templates and the Stripe product descriptions in `stripe-plans.json`, and prints `needles=N files=M hits=0`; `N=0` or `M=0` fails.

- [ ] **Step 1: write it; run, expect FAIL** where F1–F4 interpolated a price but a typed one survived (or PASS if they caught all; then rely on Step 2's mutation for the red). Each hit is fixed in its owning file — Review Focus 1.
- [ ] **Step 2: mutation.** Type the 5-credit GBP price into `en/marketing.json`: the sweep reds.
- [ ] **Step 3: commit** `test(copy): no money figure is typed into copy, help, blog, emails or Stripe descriptions`.

Old figures (the pre-change pack and pass prices) are found by a one-off grep in F1/F2/F4 Step 1 before editing, from `git show origin/main:apps/web/src/lib/stream-credit-packs.ts` and `config/stripe-plans.json`; that grep is a work-finder, never re-run as a check.

**Batch F gate:** counts; owner per-screen sign-off; orchestrator dispatches F specs plus every `e2e/mobile/*.spec.ts`.

---

## Final gate (orchestrator)

- [ ] Re-run every batch's scoped counts; `T` over the whole branch diff vs `origin/main` (plus importers); eslint `--max-warnings 0`; `npm run openapi:gen` clean.
- [ ] Re-check the migration number against every origin branch; renumber if taken.
- [ ] ONE full CI e2e dispatch on the branch; read every job.
- [ ] Final whole-branch review: `reviewer` (Opus, owner-approved), answering the four questions per batch.
- [ ] PR body: docs-follow-product checklist, pages touched, sweeps with counts, Found-not-fixed, sandbox price ids.

**Deploy-day owner-go steps (never tasks), in order:** (1) re-run the A0 census on prod and refresh A1's override list; (2) staff apply the overrides through `/admin` (each writes its `staff_audit_log` row) BEFORE V577 deploys; (3) deploy; (4) live `stripe:sync` (pass and pack prices); archive the live `seazn_event_pass_l` price, the size-pack price and any Enterprise prices; (5) prod SELECTs: `registration.fee_bps` rows present; every former Enterprise org on Pro with its `api.write` / `dashboard.branding` overrides; every override from step 2 still present.

---

## Open questions

None. Q1–Q6 were answered by the owner on 2026-12-06; see **Owner rulings** near the top.
