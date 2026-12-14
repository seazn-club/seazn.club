# Discount Switch Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let staff switch an automatic X% discount on or off for Seazn credit packs, the Pro subscription and the Event Pass from `/admin/settings`, with the shown price equal to the charged price on every buyer surface, and report Event Pass, Seazn pack and AI pack payments to Revshare.

**Architecture:** One `platform_settings` row per product (`discount.<product>`, value `{ percent, on, couponId, changedAt, changedBy }`) read through a new cache-aside module. Switching on, or saving a new % while on, creates a bare Stripe coupon (restricted by `applies_to.products`) and stores its id. Each checkout builder takes an optional `discountCouponId` and a single shared function swaps `allow_promotion_codes` for `discounts`. One pure function (`shownPrice`, built on `discountMinor`) computes every shown price, and a small `<DiscountedPrice>` component draws option A (struck price, new price, "N% off" chip). A single hook in `handleCheckoutCompleted` reports one-off sales to Revshare.

**Tech Stack:** Next.js (this repo's fork: read `node_modules/next/dist/docs/` before touching routes or pages), TypeScript 7 / Node 26, postgres.js (`sql`), Stripe node v22 pinned to apiVersion `2026-06-24.dahlia`, Redis cache-aside (`lib/cache.ts`, fail-open), vitest (`environment: "node"`), Playwright (CI only).

**Spec:** `docs/superpowers/specs/2026-12-13-discount-switch-design.md` (owner-approved 2026-12-13; admin placement amended 2026-12-14, see Rulings). Badge mockups, option A: `~/seazn-artifacts/2026-12-13_discount-switch-badges_dsw1301/index.html`. Standing rules: `docs/superpowers/RULES.md`, `docs/superpowers/TEST-STRATEGY.md`, `apps/web/src/server/MODULARIZATION.md`, `AGENTS.md`.

## Rulings recorded in this plan

- **Owner change, 2026-12-14 (relayed by the coordinator, not decided here):** the discount control goes on the EXISTING `/admin/settings` page (staging: https://stg.seazn.club/admin/settings) as a Discounts section, not on a new /admin Discounts page. No new page, no nav entry, no new route. It reuses that page's `platform_settings` edit and staff-log pattern for the three `discount.*` keys. Per product: an on/off control and a % field (5–90), editable while on with a confirm. One happy-path test, desktop 1280 only. The design doc's admin section was updated in the same commit as this plan.
- **Ruling (orchestrator), 2026-12-14, `lib/billing.ts`:** no split in this PR. The discount logic lives in its own modules, and `billing.ts` gets only a minimal call-site seam (one optional arg and one wrapped return per builder). Under `MODULARIZATION.md` a split is a separate verbatim-move PR, and behaviour changes never ride with one. Recorded as follow-up debt: the file is 1625 lines against the ~1500 rule.
- **Ruling (orchestrator), 2026-12-14, refunds:** no automated Revshare clawback. Pro has none today either (`invoices.ts` and `lib/revshare.ts` have no refund handling), so one-off sales behave like Pro. Staff can reject a refunded sale's transaction in the Revshare dashboard.
- **Owner request, 2026-12-14 (relayed by the coordinator):** fix the division builder's false "created, but its stages were not added" warning in this PR, as its own Stripe-independent task (Task 9).

## Global Constraints

- Products and keys: exactly `stream_credit_packs`, `pro`, `event_pass`; stored at `platform_settings` keys `discount.stream_credit_packs`, `discount.pro`, `discount.event_pass`. A missing key means off. AI credit packs get NO switch and keep `allow_promotion_codes: true` always.
- The percentage is a whole number from 5 to 90 (never 100, never fractional). Anything else is refused on write and reads as OFF.
- Coupon: `percent_off` = the %; packs and pass `duration: "once"`; Pro `duration: "repeating", duration_in_months: 1`; `applies_to.products` = that product's Stripe product ids; name like "Seazn sale 50%: Event Pass". On and a new % each create exactly one coupon; off creates none. The old coupon is left in Stripe. A switch is never on without a coupon id; a Stripe failure leaves the setting unchanged.
- Checkout, switch on: `discounts: [{ coupon: couponId }]` and the `allow_promotion_codes` key is ABSENT (not `undefined`: `canonicalJson` counts a key). Switch off: byte-for-byte today's params. The client can never choose a coupon.
- Pro: first payment only, only for a billing group that has never had Pro (no `trial_used_at` AND no prior Stripe subscription on the group). The Pro coupon is set on the session, never in `subscription_data`. Renewals, portal plan changes and `applyPromoCode` are untouched.
- Shown amount: discount = `round-half-up(price × percent / 100)` in the minor unit, buyer pays `price − discount` (1499 at 50% shows 749). If Task 0 shows Stripe rounds differently, the function follows Stripe.
- Option A on every buyer surface: old price struck through, new price beside it, a small "N% off" chip. Pro: "$7.49 for your first month, then $14.99/mo", yearly "$64.49 for your first year, then $128.99/yr", "after your trial" where the card offers the trial, and the public pricing page labels Pro's discount "for new subscribers".
- No change to list prices, `config/stripe-plans.json`, Stripe Price objects, `config/on-sale.json` or the price-drift guards.
- Affiliates: report Event Pass, Seazn credit pack and AI credit pack payments (`payment_status === "paid"`); ref code from the paying group's `subscriptions.revshare_ref_code`; amount = `amount_total − total_details.amount_tax`, never above `amount_total`; transaction id = the checkout session id; customer id = session customer, else the group's stored Stripe customer id, else the group id; `reportSale` owns best-effort, disabled and zero-amount behaviour; the 40% rate is Revshare's, not ours.
- All new buyer-facing strings go in all four dictionaries (`apps/web/src/dictionaries/{en,es,fr,nl}/ui.json`) and `npm run i18n:gen-keys` is re-run from the worktree root. `/admin` copy stays English like the rest of `/admin`. `content/help/**` is English only.
- `/admin` is verified at 1280 only and gets one happy-path test, no sweeps. Every other surface is verified by screenshot at 1280, 320 and 768 with no horizontal page scroll.
- Sandbox only: the Stripe key comes from `apps/web/.env.local` through the environment, never argv, never a live key.
- NEVER run the full vitest suite, full tsc, a full e2e run, or Playwright locally; never a bare `pnpm run build` (use `seazn-env`). Agents run only the scoped tests below. The orchestrator dispatches CI e2e per task with `gh workflow run e2e.yml --ref feat/discount-switch -f specs="<files>"`; one full run before merge.
- House test rules (TEST-STRATEGY.md): every sweep reports how many items it checked and zero is a failure; expected values come from the rulebook or the engine's declarations, never from the code under test; "cannot happen" is a guard plus a test that reaches it; mutate the guard you added once; test the sequence (second call, empty input, after off, another product).
- Prod ships with plan-limits (no prod release from main until plan-limits PRs 1-5 are on stg).

**VERIFY recipe** (every task's scoped run): from the worktree, `cd /Users/ashokhein/github/seazn.club-worktrees/discount-switch/apps/web && npx vitest run --reporter=json --outputFile=/tmp/ds-<task>.json <paths>`, then `jq '{total:.numTotalTests,passed:.numPassedTests,failed:.numFailedTests}' /tmp/ds-<task>.json` and `jq -r '.testResults[].name' /tmp/ds-<task>.json` (confirm every path resolves under `seazn.club-worktrees/discount-switch`). Pin `numTotalTests`. DB tests need the local DB from the `seazn-local-env` skill. Scoped tsc: a temporary `apps/web/tsconfig.ds.json` (`extends ./tsconfig.json`, `incremental:false`, `plugins:[]`, `include` = `next-env.d.ts` + changed files + tests that construct changed types), run, then DELETE it. Lint changed files via `rtk proxy npx eslint <files>` and read `✖ N problems`.

## Review Focus

Failure modes the spec implies that no happy-path test would catch, most likely first. Each has its pinning test in the owning task.

1. **A corrupt or hand-edited `discount.*` row** (jsonb `null`/`false`/`""`, percent 0, 100, 4, 91, 50.5, `"50"`, `on: true` with no coupon id) must read as OFF, never as a free product, a typed-string percent, or a crash. Same trap as the fee's `decodeFeePercent`. Task 1.
2. **Stripe succeeds, the write does not (or the reverse).** A failed coupon create must leave the setting unchanged; an orphaned coupon is harmless. The row is never `on` without a coupon id. Task 1.
3. **A returning or lapsed Pro customer** (a group with a prior Stripe subscription but `trial_used_at` null, and one with `trial_used_at` but no subscription) sees AND pays the full price; a never-had-Pro group sees and pays the discount. Task 4.
4. **A currency or pack the catalogue has no price for** (`streamPackAmountMinor` returns `undefined`) shows no chip and no crash; INR (no minor-unit surprise) and an odd minor amount round as the recorded Stripe behaviour says. Task 3 / 3b.
5. **The buyer cannot pick the coupon, and the setting is read at checkout time.** A request body carrying `coupon`/`discounts` is refused; a switch flipped between page render and checkout charges what the setting says at the click, and the AI pack door keeps its code box while the other three switches are on. Task 2.

## Premises re-pinned against the tree (false or partial)

- The design says the discount "reuses the cached settings store": **there is none.** `platform_settings` has only the fee's bespoke Redis cache-aside (`lib/platform-settings.ts`, key `platform:fee_percent:v2:<DB_SCHEMA>`, TTL 300 s, `cacheDelPattern` on write). Task 1 builds `lib/discount-settings.ts` on the same pattern.
- The design says to create the coupon "through `lib/coupons.ts`": **`createCoupon` always mints a customer-redeemable promotion code and has no `applies_to`.** A discount coupon must not be redeemable by code. Task 1 calls `stripe.coupons.create` directly in `lib/discount-coupon.ts`.
- "Revalidate cached pages when a switch changes": **there are no cached price pages.** `pricing/page.tsx` is `force-dynamic` and the home page reads the cookie-based `preferredCurrency`. The only cache to clear is the setting's own (Task 1).
- "Each step creates exactly one coupon": **off creates none.** Fixed in the design doc.
- The design's surface list is incomplete. Also showing a price: the Phone-tab credits tiles (`components/v2/fixture-stream-panel/credits.tsx`), the home ticket stubs (`components/marketing/ticket-stubs.tsx`), the pass "from" labels (`app/o/[orgSlug]/page.tsx:132`, `c/[compSlug]/settings/page.tsx:156`, `c/[compSlug]/page.tsx:520`), `UpgradeGate` on ~15 pages through `CompetitionPassProvider`, and the help tokens (`server/help-switches.ts:143-149`, deliberately LIST prices).
- The design's e2e ("buy sheet shows the chip when on") cannot create a coupon in most CI jobs: **only walkthrough legs hold the real Stripe key; serial/parallel/mobile run `sk_test_ci_e2e_dummy` with no Redis, and each job has its own Postgres.** Display specs seed the row by SQL with a fake coupon id; coupon creation is proven only in Task 0, smoke (real sandbox key in ci.yml) and one walkthrough spec.
- `platform_settings` rows leak across specs sharing a DB: a spec that turns a discount on changes every pricing assertion running beside it. Specs that flip it run serial or in the isolated `heavy` walkthrough leg, and restore state in `finally`.

## Execution order and CI dispatch

Task 9 is independent: run it first or in any order. Task 0 gates Task 4 only (and its rounding table feeds Task 3). Order: 9 (any time), 0, 1, 2, 3, 3b, 3c, 4, 5, 6, 7, 8.

| Task | CI e2e the orchestrator dispatches (`-f specs=`) |
|---|---|
| 0 | none (sandbox script) |
| 1 | none |
| 2 | `e2e/walkthrough/event-pass.spec.ts`, `e2e/walkthrough/stream-credits.spec.ts`, `e2e/billing.spec.ts` (off-state regression of today's params) |
| 3 | `e2e/pricing-v18.spec.ts`, `e2e/pricing-v3.spec.ts`, `e2e/marketing-product.spec.ts`, `e2e/seo-meta.spec.ts`, `e2e/i18n-pseudo.spec.ts` |
| 3b | `e2e/credits-tab-shots.spec.ts`, `e2e/walkthrough/stream-credits.spec.ts`, `e2e/walkthrough/online-chess-credits.spec.ts` |
| 3c | `e2e/walkthrough/event-pass.spec.ts`, `e2e/billing.spec.ts`, `e2e/billing-states.spec.ts`, `e2e/public-dashboards.spec.ts`, `e2e/mobile/setup-fixture.spec.ts` |
| 4 | `e2e/billing.spec.ts`, `e2e/billing-groups-journey.spec.ts`, `e2e/pricing-v18.spec.ts` |
| 5 | none (vitest seam + smoke in Task 8) |
| 6 | `e2e/walkthrough/settings-admin.spec.ts` (the existing fee test must stay green) |
| 7 | none (content tests are vitest) |
| 8 | `e2e/discount-display.spec.ts`, `e2e/walkthrough/discount-switch.spec.ts`; then ONE full run before merge |
| 9 | `e2e/walkthrough/division-builder.spec.ts`, `e2e/competition.spec.ts`, `e2e/formats.spec.ts` |

## Deploy notes (read before release)

- Prod releases together with plan-limits. No env var, secret, migration or manual step is added by this PR: the setting rows are created by staff from `/admin/settings`, and a missing row means off.
- **Staff step before release:** in the Revshare dashboard confirm the program counts one-off (non-recurring) sales within a customer's first 24 months. If it cannot, say so in the PR; do not build a window here.
- **Refunds:** one-off affiliate sales are not clawed back automatically (same as Pro). Staff reject a refunded sale's transaction in the Revshare dashboard.
- Run Task 0's script once against the sandbox before Task 4 starts; paste its table into the PR body.

## PR body: Found, not fixed

- `apps/web/src/lib/billing.ts` is 1625 lines, over the ~1500 rule. A verbatim-move split is follow-up debt (its own PR, no behaviour change).
- No Revshare clawback for refunded sales (Pro, packs, pass alike); staff reject the transaction by hand.
- `size_pack` purchases are not reported to Revshare: the product is off sale (absent from `config/on-sale.json`) and not one of the three the owner listed.
- The settings routes write the staff-log row after the setting changes (not one transaction), as the entry-fee write does today.

---

### Task 0: Stripe sandbox proof (before any Pro surface)

Proves in the sandbox that a one-month `repeating` coupon discounts exactly ONE paid Pro invoice in four cases, and records how Stripe rounds `percent_off` per currency. The exit gate is hard: **if any case fails, stop and report to the owner** (fallbacks the owner chose between: no trial while a sale is on, or Pro dropped from this PR). Tasks 1-3c, 5 and 6 may proceed; Task 4 may not.

**Files:**
- Create: `scripts/discount-proof.ts` (plain `node --experimental-strip-types`, so relative `.ts` imports only; it cannot import `@/`)
- Create: `scripts/lib/discount-proof-core.ts` (pure parts: case table, invoice classifier, key guard)
- Create: `scripts/__tests__/discount-proof.test.ts`
- Modify: `package.json` (add `"stripe:discount-proof": "node --env-file-if-exists=apps/web/.env.local --experimental-strip-types scripts/discount-proof.ts"`, next to `stripe:connect-fixture`)

**Interfaces:**
- Consumes: sandbox prices by lookup key `seazn_pro_monthly`, `seazn_pro_annual`, `seazn_event_pass`, `seazn_stream_pack_{1,5,20}` (synced by `npm run stripe:sync`); `scripts/stripe-connect-fixture.ts` as the style model.
- Produces: `export const PROOF_CURRENCIES` (the literal currency list), `export const PROOF_CASES: readonly { name: string; interval: "monthly" | "annual"; trial: boolean }[]` (exactly the four), `export function classifyInvoices(invoices: readonly { amount_paid: number; discountMinor: number }[]): { discountedPaid: number; zeroDiscountPaid: number; zeroValue: number }`, `export function assertSandboxKey(key: string | undefined): void` (throws unless it starts `sk_test_` or `rk_test_`), and a printed markdown table `currency | product | list | percent | stripe discount | half-up discount | match`.

- [ ] **Step 1: Write the failing tests** in `scripts/__tests__/discount-proof.test.ts`
  - `PROOF_CASES` names are exactly `monthly+trial`, `annual+trial`, `monthly no-trial`, `annual no-trial`.
  - `classifyInvoices([{amount_paid:0,discountMinor:0},{amount_paid:749,discountMinor:750},{amount_paid:1499,discountMinor:0}])` → `{ discountedPaid: 1, zeroDiscountPaid: 1, zeroValue: 1 }`; with two discounted paid invoices → `discountedPaid: 2`; with none → `0` (the empty case and both failure shapes).
  - `assertSandboxKey` accepts `sk_test_x` and `rk_test_x`; throws for `sk_live_x`, `rk_live_x`, `""` and `undefined` (5 inputs counted).
  - `PROOF_CURRENCIES` equals `SUPPORTED_CURRENCIES` imported from `apps/web/src/lib/currency.ts` (the script cannot import it, so the test is the guard, as for `stripe-sync.ts`; this is the one place the list is typed).
- [ ] **Step 2: Run to see it fail** (`cd .../discount-switch && npx vitest run --reporter=json --outputFile=/tmp/ds-0.json scripts/__tests__/discount-proof.test.ts`): fails on the missing module.
- [ ] **Step 3: Implement** `scripts/lib/discount-proof-core.ts` and `scripts/discount-proof.ts`. The script: refuse a non-test key via `assertSandboxKey` and print only the key's last 4 characters; create a 50% coupon `{ percent_off: 50, duration: "repeating", duration_in_months: 1, applies_to: { products: [<pro product id>] }, metadata: { seazn_proof: "discount-switch" } }`; for each case create a test clock, a customer on it, attach `pm_card_visa`, create the subscription with `discounts: [{ coupon }]` (and `trial_period_days: 14` when `trial`), advance the clock across the first paid invoice and one renewal (for `monthly no-trial` to one month plus one hour, the boundary), list the customer's invoices, run `classifyInvoices`, and require `discountedPaid === 1 && zeroDiscountPaid >= 1` for the renewal. Rounding: for each currency in the literal list and each of the one-off prices (pass, three packs) and Pro monthly/annual, read Stripe's discount for a 33% and a 50% coupon (draft invoice or invoice preview; delete drafts) and print the table. Delete the test clocks and coupons at the end (`finally`). Exit 1 and print "STOP: report to the owner" if any case fails.
- [ ] **Step 4: Run the unit test to green**, then `npx tsc -p tsconfig.scripts.json --noEmit` from the worktree root (this is the scripts type-check, not the full app tsc).
- [ ] **Step 5: Mutate once** the `discountedPaid === 1` check (accept `>= 1`): add a test case with two discounted invoices that goes red, restore from a `cp` backup.
- [ ] **Step 6: Run the script** (`npm run stripe:discount-proof` from the worktree root, key from `.env.local`). Paste the four case results and the rounding table into the task report and the PR body. If every Stripe row matches half-up, say so. If any row differs, STOP, record the difference, and amend the Global Constraints rounding line and the design doc before Task 3.
- [ ] **Step 7: Commit** `feat(discount): sandbox proof script for the Pro one-month coupon and percent_off rounding`

---

### Task 1: Settings, coupon and the /admin/settings API

**Files:**
- Create: `apps/web/src/lib/discount-products.ts` (pure, importable from client code)
- Create: `apps/web/src/lib/discount-settings.ts` (`import "server-only"`)
- Create: `apps/web/src/lib/discount-coupon.ts` (`import "server-only"`)
- Modify: `apps/web/src/app/api/admin/settings/route.ts` (GET gains `discounts`; PUT becomes a strict union)
- Test: `apps/web/src/lib/__tests__/discount-products.test.ts`, `discount-coupon.test.ts`, `discount-settings.test.ts`; `apps/web/src/app/api/admin/settings/__tests__/route.test.ts` (model: `app/api/admin/entitlements/__tests__/route.test.ts`)
- Do NOT touch: `lib/coupons.ts` and the Coupons admin page, `lib/platform-settings.ts` (the fee path stays byte-identical), `config/*.json`.

**Interfaces:**
- Consumes: `sql` (`@/lib/db`), `cacheGet/cacheSet/cacheDelPattern` (`@/lib/cache`), `getStripe` (`@/lib/stripe`), `SEAZN_ENV_KEY`/`seaznEnvName` (`@/lib/stripe-env`), `HttpError`, `requireSuperadmin`/`logStaffAction` (`@/lib/admin`), `STREAM_CREDIT_PACKS[].lookupKey`, `stripePlans.plans[0].prices.{monthly,annual}.lookup_key`, `stripePlans.passes[0].price.lookup_key`.
- Produces (`discount-products.ts`): `DISCOUNT_PRODUCTS` (`["stream_credit_packs","pro","event_pass"]`), `type DiscountProduct`, `DISCOUNT_PERCENT_MIN = 5`, `DISCOUNT_PERCENT_MAX = 90`, `isDiscountPercent(x: unknown): x is number` (integer in range), `DISCOUNT_PRODUCT_LABEL: Record<DiscountProduct, string>` (staff-facing English: "Seazn credit packs", "Pro subscription", "Event Pass").
- Produces (`discount-coupon.ts`): `discountCouponParams(product: DiscountProduct, percent: number, productIds: readonly string[]): Stripe.CouponCreateParams` (pure), `discountLookupKeys(product): readonly string[]` (from the declarations above), `createDiscountCoupon(product: DiscountProduct, percent: number): Promise<string>` (resolves product ids via `prices.list({ lookup_keys })` then `coupons.create`; throws `HttpError(502)` naming the lookup key when a price is missing, and never calls `coupons.create` with an empty product list).
- Produces (`discount-settings.ts`): `interface DiscountSetting { percent: number; on: boolean; couponId: string; changedAt: string; changedBy: string }`, `decodeDiscount(value: unknown): DiscountSetting | null` (strict; null = absent or invalid), `readDiscounts(): Promise<Record<DiscountProduct, DiscountSetting | null>>` (cache-aside, key `platform:discounts:v1:<DB_SCHEMA ?? "seazn_club">`, TTL 300 s), `activeDiscounts(): Promise<Record<DiscountProduct, { percent: number; couponId: string } | null>>` (only `on` rows), `setDiscount(args: { product: DiscountProduct; on: boolean; percent?: number; actorId: string }): Promise<{ before: DiscountSetting | null; after: DiscountSetting }>`, `recentDiscountChanges(product: DiscountProduct, limit = 3): Promise<{ at: string; actorEmail: string; detail: unknown }[]>` (reads `staff_audit_log` joined to `users`, `action = 'discount_set'`, `target_id = 'discount.<product>'`, newest first), `__discountsCacheKeyForTests(): string`.
- Route: `GET` returns `{ platform_fee_percent, discounts: Record<DiscountProduct, { on, percent, couponId, changedAt, changedBy } | null> }`; `PUT` body is `z.union([{ platform_fee_percent }.strict(), { discount: { product, on, percent? }.strict() }.strict()])`; the discount arm calls `setDiscount` then `logStaffAction(staff.id, "discount_set", "platform", "discount.<product>", { product, on, oldPercent, newPercent, oldOn, couponId })` (log AFTER success) and returns `{ discounts }`.

- [ ] **Step 1: Write the failing tests**
  - `discount-products.test.ts`: `DISCOUNT_PRODUCTS` equals the three keys and contains none of `credits_10|25|50|100`; `isDiscountPercent` accepts 5, 50, 90 and refuses 4, 91, 0, 100, 49.5, `"50"`, `NaN`, `null` (counts 3 and 8 asserted).
  - `discount-coupon.test.ts` (fake Stripe through `vi.mock("@/lib/stripe")`): `discountCouponParams("event_pass", 50, ["prod_pass"])` deep-equals `{ percent_off: 50, duration: "once", applies_to: { products: ["prod_pass"] }, name: "Seazn sale 50%: Event Pass", metadata: { seazn_discount: "event_pass", [SEAZN_ENV_KEY]: seaznEnvName() } }`; `("pro", 50, …)` has `duration: "repeating", duration_in_months: 1`; `("stream_credit_packs", …)` duration `once`. `discountLookupKeys("stream_credit_packs")` equals `STREAM_CREDIT_PACKS.map(p => p.lookupKey)` (declared, not typed); `("pro")` equals the two `stripePlans` Pro lookup keys; `("event_pass")` equals the pass lookup key. `createDiscountCoupon("stream_credit_packs", 40)` calls `prices.list` with exactly those keys, de-duplicates product ids shared by two prices, and passes them to `coupons.create`; when `prices.list` finds nothing for a key it throws and `coupons.create` is NOT called (guard: an empty `applies_to.products` must never ship).
  - `discount-settings.test.ts` (DB, `skipIf(!HAS_DB)` as `platform-settings.test.ts`, deletes `discount.%` rows in `afterEach`):
    - `decodeDiscount` table of at least 14 rows (valid; `null`, `false`, `""`, `"50"`, `[]`, `{}`; percent 0, 4, 91, 100, 50.5, `"50"`; `on: true` with missing and with empty `couponId`), counted, zero is a failure.
    - Empty case first: no rows → `activeDiscounts()` is all null.
    - `setDiscount` on 50 → `activeDiscounts().event_pass` is `{ percent: 50, couponId: <fake id> }`; a second `setDiscount` on 40 stores a DIFFERENT coupon id and the fake Stripe saw two `coupons.create` calls and no `update`/`del` (old coupon left); `setDiscount` off → `activeDiscounts().event_pass` null, create-count unchanged, the other two products untouched.
    - Stripe `coupons.create` rejecting → throws `HttpError` 502, the stored row is byte-equal before and after (anti-"on without coupon").
    - `percent` 4 and 91 with `on: true` → `HttpError` 422, no Stripe call. `on: false` ignores a bad percent.
    - Cache: warm `readDiscounts()`, `setDiscount`, read again sees the new value (invalidation); a hand-inserted `{percent:100,on:true,couponId:"co_x"}` row and a jsonb `false` row both read as OFF.
    - Two parallel `setDiscount` calls on one product both resolve, the row holds one of the two coupon ids, and both coupons were created.
  - `route.test.ts`: GET returns `platform_fee_percent` plus `discounts` with exactly the three keys; PUT `{ platform_fee_percent: 7 }` behaves as today and logs `platform_fee_default_set`; the happy path on 50 → new % 40 → off is three PUTs, three `discount_set` log rows with the detail above, two coupon creates; 4 and 91 → 422; an unknown product → 422; a body mixing both arms → 422; a non-superadmin (mocked `requireSuperadmin` throwing 403) → 403 and `setDiscount` not called; a Stripe failure → 502 and NO log row.
- [ ] **Step 2: Run to see them fail** (VERIFY with `-1` suffix on the paths above): each fails on the missing module, not on a typo.
- [ ] **Step 3: Implement** the three modules and the route change. `discount-settings.ts` mirrors `platform-settings.ts` (cache key function reading `process.env.DB_SCHEMA` lazily; `cacheDelPattern` on write; upsert with `on conflict (key) do update set value, updated_at = now(), updated_by`); `setDiscount` order is validate → (on: `createDiscountCoupon`) → upsert → cache delete, so a Stripe failure never reaches the write; off keeps the previous `percent` and `couponId` and flips `on`. Reads decode strictly and fail closed.
- [ ] **Step 4: Run to green**; scoped tsc over the new files, the route and its test; eslint on changed files.
- [ ] **Step 5: Mutate once**: make `decodeDiscount` accept `on: true` with an empty `couponId`, watch the table test red; restore from a `cp` backup. Then comment out the Stripe-failure guard ordering (upsert before create) and watch the unchanged-row test red.
- [ ] **Step 6: Commit** `feat(discount): discount settings, bare Stripe coupon and /api/admin/settings write`

---

### Task 2: Checkout wiring for packs and the pass

**Files:**
- Create: `apps/web/src/lib/discount-checkout.ts`
- Modify (minimal seam, no split): `apps/web/src/lib/billing.ts` `buildPassCheckoutParams` (~256-308, `allow_promotion_codes` at ~304); `apps/web/src/lib/relay-checkout.ts` `buildRelayCheckoutParams` (31-76, line ~71) and `createRelayCheckout` (176-205); `apps/web/src/app/api/billing/pass-checkout/route.ts`; `apps/web/src/app/api/billing/relay-checkout/route.ts`
- Test: `apps/web/src/lib/__tests__/discount-checkout.test.ts`; `apps/web/src/app/api/billing/__tests__/discount-doors.test.ts` (model: `on-sale-doors.test.ts` with `_fake-stripe-checkout.ts`); existing `lib/__tests__/billing-checkout.test.ts`, `relay-checkout.test.ts` and `app/api/billing/__tests__/*` must stay green unchanged.
- Do NOT touch: `lib/credit-packs.ts` (AI packs keep the code box), `buildEmbeddedCheckoutParams` (Task 4), the webhook limbs, the drift guards, idempotency-key functions.

**Interfaces:**
- Consumes (Task 1): `activeDiscounts()`.
- Produces: `withSaleDiscount<T extends Stripe.Checkout.SessionCreateParams>(params: T, couponId: string | null | undefined): T`. Falsy coupon → returns params unchanged (still carries `allow_promotion_codes: true`, no `discounts` key). Truthy → a copy with `discounts: [{ coupon: couponId }]` and NO `allow_promotion_codes` key; never mutates its input. `buildPassCheckoutParams` and `buildRelayCheckoutParams` gain an optional `discountCouponId?: string | null` arg and return `withSaleDiscount({...existing}, args.discountCouponId)`; `createRelayCheckout` forwards it. The idempotency keys already hash the full params, so no key change.

- [ ] **Step 1: Write the failing tests**
  - `discount-checkout.test.ts`: off (`null`, `undefined`, `""`) → deep-equal to the input, `allow_promotion_codes === true`, `"discounts" in out === false`; on → `out.discounts` deep-equals `[{ coupon: "co_x" }]`, `"allow_promotion_codes" in out === false`, every other key deep-equal to the input, input object unmutated. A sweep over the two builders × {off, on} asserts 4 cells checked.
  - `discount-doors.test.ts` (DB-backed so producer and consumer are one chain: seed the setting with the REAL `setDiscount` and a fake Stripe `coupons.create` returning `co_test_<product>`): pass-checkout with `event_pass` on → the `sessions.create` params carry that coupon and no code box; after `setDiscount` off → code box back and no `discounts`; relay-checkout the same for `stream_credit_packs`; with all three switches on, `credit-pack-checkout` (AI) still has `allow_promotion_codes: true` and no `discounts`; a request body carrying `coupon` or `discounts` is refused 400; with `event_pass` on, the relay-checkout params are untouched (another product).
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement** `withSaleDiscount`; add the arg and wrapped return to the two builders; the two routes call `await activeDiscounts()` at request time and pass `discountCouponId: active.event_pass?.couponId ?? null` / `active.stream_credit_packs?.couponId ?? null`.
- [ ] **Step 4: Run to green**, including the existing `billing-checkout.test.ts`, `relay-checkout.test.ts`, `on-sale-doors.test.ts`, `checkout-customer-wiring.test.ts` (off-state parity); scoped tsc; eslint.
- [ ] **Step 5: Mutate once**: leave `allow_promotion_codes` on in the `on` branch; watch the sweep and door tests red; restore.
- [ ] **Step 6: Commit** `feat(discount): attach the sale coupon to pass and Seazn pack checkouts`

---

### Task 3: The shown-price function and the pricing and home surfaces (option A)

**Files:**
- Create: `apps/web/src/lib/discount-price.ts` (pure, client-safe), `apps/web/src/components/discount-price.tsx`
- Modify: `apps/web/src/app/[lang]/(marketing)/pricing/page.tsx` (Event Pass ticket; read `activeDiscounts()` once), `apps/web/src/components/marketing/ticket-stubs.tsx` and `apps/web/src/app/[lang]/(marketing)/page.tsx:179` (pass the percent), `apps/web/src/dictionaries/{en,es,fr,nl}/ui.json` (`discount.chip` "{percent}% off", `discount.was` "Was {price}"), regenerate keys (`npm run i18n:gen-keys`)
- Test: `apps/web/src/lib/__tests__/discount-price.test.ts`, `apps/web/src/components/__tests__/discount-price.test.tsx` (hook harness `@/components/__tests__/_hook-harness`), `apps/web/src/app/[lang]/(marketing)/pricing/__tests__/pricing-page.test.tsx` (extend)
- Do NOT touch: `ticketTiers` / `lib/pricing-cards.ts` (they keep returning LIST prices), the Pro card (Task 4), `server/help-switches.ts`.

**Interfaces:**
- Consumes (Task 1): `activeDiscounts()`, `isDiscountPercent`. Consumes (Task 0): the recorded Stripe rounding table.
- Produces: `discountMinor(fullMinor: number, percent: number): number` (round-half-up of `fullMinor * percent / 100`; throws `RangeError` when `!isDiscountPercent(percent)` or `fullMinor` is not a positive integer), `shownPrice(fullMinor: number, percent: number | null): { fullMinor: number; payMinor: number; percent: number | null }` (null percent → `payMinor === fullMinor`), `<DiscountedPrice fullMinor percent currency locale />` rendering `data-testid="price-was"` (an `<s>`), `price-now`, `discount-chip`; with `percent` null it renders exactly today's plain `formatMinor` text and no chip or strike.

- [ ] **Step 1: Write the failing tests**
  - `discount-price.test.ts`, literals from the design and Task 0 (never recomputed): `[1499, 50] → pay 749`, `[12899, 50] → 6449`, `[179, 50] → 89` (half case), `[59900, 15] → 50915` (INR), `[1099, 33] → 736` (odd minor), `[2999, 90] → 300`, `[2999, 5] → 2849`. Task 0's per-currency table is pasted in as literal rows `[currency, full, percent, stripeDiscountMinor]` and asserts `full - discountMinor(full, percent) === full - stripeDiscountMinor`. A property sweep over `SUPPORTED_CURRENCIES × (1 pass + 2 Pro intervals + STREAM_CREDIT_PACKS.length packs) × [5, 33, 50, 90]` asserts `pay + discount === full`, `0 < pay < full`, discount non-decreasing in percent, and `checked === SUPPORTED_CURRENCIES.length * (3 + STREAM_CREDIT_PACKS.length) * 4` (zero checked fails). `discountMinor(1499, 4)` and `(1499, 91)` throw.
  - `discount-price.test.tsx`: percent null → text equals `formatMinor(…)`, no `discount-chip`, no `<s>` (the empty case); percent 50 → `price-was` shows the full price, `price-now` the discounted price, the chip reads "50% off" (en) from the dictionary key.
  - `pricing-page.test.tsx`: with an active pass discount of 50 the Event Pass ticket carries the chip and struck price; with none the ticket markup equals today's; the Pro card is unchanged in both.
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement** the function (integer math, no float drift: derive half-up from `Math.floor((full * percent * 2 + 100) / 200)`), the component, the page and ticket-stub wiring (server page reads `activeDiscounts()` and passes `discountPercent`), the dictionary keys in all four locales, then `npm run i18n:gen-keys`.
- [ ] **Step 4: Run to green** plus the dictionary parity tests (`apps/web/src/dictionaries/__tests__` or the repo's parity suite: grep for `ui.json` in `__tests__` and run those files); scoped tsc; eslint.
- [ ] **Step 5: Mutate once**: swap half-up for `Math.floor`; the `[179, 50]` and `[1499, 50]` literals go red; restore.
- [ ] **Step 6: Screenshot** the pricing page and home ticket with a seeded 50% pass discount at 1280, 320 and 768 (no horizontal scroll); look at them. Do not commit PNGs.
- [ ] **Step 7: Commit** `feat(discount): shown-price function and option A badges on pricing and home`

---

### Task 3b: Seazn credits surfaces (buy sheet and Phone tab tiles)

**Files:**
- Modify: `apps/web/src/components/buy-stream-credits.tsx`; `apps/web/src/components/v2/fixture-stream-panel/credits.tsx` (`creditsCard` ~249, `streamPackAmountMinor` use ~290, the per-match line); the server pages that mount them (grep `BuyStreamCredits`, `StreamCredits`, `StreamCreditsBody`, `creditsCard`, `FixtureStreamPanel` mounts under `app/` and `components/v2/fixture-console.tsx`) to read `activeDiscounts().stream_credit_packs` and pass `discountPercent`.
- Test: `apps/web/src/components/v2/fixture-stream-panel/__tests__/` (the existing credits tests; extend), a new `apps/web/src/components/__tests__/buy-stream-credits-discount.test.tsx`
- Do NOT touch: `lib/stream-credit-packs.ts` tables and drift guards, `relay-checkout.ts`.

**Interfaces:**
- Consumes (Task 3): `shownPrice`, `<DiscountedPrice>`. Produces: a `discountPercent?: number | null` prop on each credits component (default null = today's markup).

- [ ] **Step 1: Write the failing tests**: with `discountPercent: 50` and currency gbp each tile shows the struck list price, the discounted total and the chip; the 5-pack (list 749p) shows pay 374p and per-match `Math.round(374 / 5)` = 75p against list per-match 150p (literals, not recomputed); with null the tile text equals today's (empty case); a currency with no price option for a pack (`streamPackAmountMinor` undefined) shows no chip and does not throw; the checkout button posts the same body as today (the client sends no coupon).
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement** the prop and the render change; thread the percent from each server mount.
- [ ] **Step 4: Run to green**; scoped tsc; eslint.
- [ ] **Step 5: Mutate once**: drop the per-match discount (use list per-match); the 75p literal goes red; restore.
- [ ] **Step 6: Screenshot** the buy sheet and the Phone tab tiles at 1280, 320, 768, then commit `feat(discount): Seazn credits sheet and Phone tab show the sale price`

---

### Task 3c: Event Pass surfaces (gate, upgrade page, billing page, org and competition pages)

**Files:**
- Modify: `apps/web/src/components/competition-pass-provider.tsx` (add `discountPercent: number | null`, default null, and `usePassDiscountPercent()`); `apps/web/src/app/o/[orgSlug]/c/[compSlug]/layout.tsx:76` (feed it from `activeDiscounts().event_pass`); `apps/web/src/components/upgrade-gate.tsx` (`passFrom` ~270-280 applies `shownPrice`); `apps/web/src/components/pass-upgrade.tsx` and `apps/web/src/app/o/[orgSlug]/c/[compSlug]/upgrade/page.tsx` (~737 `PassUpgradeButton`, the rung price); `apps/web/src/app/o/[orgSlug]/settings/billing/page.tsx` (~628-633 `BillingPassOffer` price); `apps/web/src/app/o/[orgSlug]/page.tsx:132` (`passLabel`); `apps/web/src/app/o/[orgSlug]/c/[compSlug]/settings/page.tsx:156`; `apps/web/src/app/o/[orgSlug]/c/[compSlug]/page.tsx:520`; dictionaries (`discount.inlineOff` "{percent}% off" for plain-text slots) in four locales.
- Test: extend `apps/web/src/components/__tests__/` pass-entry tests (grep `pass-entry-points.test`), `apps/web/src/lib/__tests__/pass-ladder.test.ts` if present; new `apps/web/src/components/__tests__/upgrade-gate-discount.test.tsx`
- Do NOT touch: `server/help-switches.ts` (help prints LIST prices by design), the pass webhook limb, `pass-ladder.ts` rung logic.

**Interfaces:**
- Consumes (Task 3): `shownPrice`, `<DiscountedPrice>`, `discount.inlineOff`. In plain-text slots (menu label, button label) the discounted price is shown with the chip text appended, e.g. "Event Pass — from £14.99 (50% off)".

- [ ] **Step 1: Write the failing tests**: the gate's "from" price with `discountPercent: 50` equals the discounted floor of the SELLABLE rungs and carries the chip; null → today's text; the provider default is null; the org page label, the competition settings buy label and the billing offer each show the discounted price with `discount.inlineOff`; a held pass (no offer) shows nothing new; every call site above is covered by one named test (count asserted, zero fails).
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement** the provider field, the layout feed and each surface.
- [ ] **Step 4: Run to green**; scoped tsc; eslint.
- [ ] **Step 5: Mutate once**: make `passFrom` ignore the percent; the gate test goes red; restore.
- [ ] **Step 6: Screenshot** the upgrade page, billing page offer, org page menu and an `UpgradeGate` card at 1280, 320, 768, then commit `feat(discount): Event Pass surfaces show the sale price`

---

### Task 4: Pro (only after Task 0 is green): eligibility and copy

**Files:**
- Create: `apps/web/src/lib/discount-eligibility.ts`
- Modify (minimal seam): `apps/web/src/lib/billing.ts` `buildEmbeddedCheckoutParams` (97-185, `allow_promotion_codes` at ~181); `apps/web/src/app/api/billing/checkout/route.ts` (~51 reads the group row: `stripe_customer_id`, `stripe_subscription_id`, `status`, `trial_used_at`); the Pro price surfaces: `pricing/page.tsx` Pro card, `settings/billing/page.tsx` Pro lines (~669-703, uses `trialAvailable` at 161), the competition upgrade page's Go Pro CTA (~405) and `UpgradeGate`'s Pro line (re-pin every `proPrice(` caller that renders money to a buyer); dictionaries (`discount.newSubscribers` "for new subscribers", `discount.proFirstMonth`, `discount.proFirstYear`, `discount.afterTrial`) in four locales.
- Test: `apps/web/src/lib/__tests__/discount-eligibility.test.ts`, `apps/web/src/lib/__tests__/billing-checkout.test.ts` (extend; keep the existing off-state `discounts`-absent pins at lines ~321-323), `apps/web/src/app/api/billing/checkout/__tests__/route.test.ts` (extend; existing pin at :150), `apps/web/src/lib/__tests__/discount-price-sites.test.ts` (the source scanner, below)
- Do NOT touch: renewals, the portal, `applyPromoCode`, `trial_used_at` stamping, the Pro webhook limbs.

**Interfaces:**
- Consumes: `activeDiscounts().pro`, `withSaleDiscount` (Task 2), `shownPrice` (Task 3).
- Produces: `proDiscountEligible(group: { trial_used_at: string | null; stripe_subscription_id: string | null } | null): boolean` (true for no group row, and for a group with BOTH fields null; false otherwise); `buildEmbeddedCheckoutParams` gains optional `discountCouponId` and wraps its return in `withSaleDiscount`; the route passes the Pro coupon only when `proDiscountEligible(row)`. Shown Pro price helpers return the first-payment line only for an eligible viewer (anonymous visitors on the public pricing page see the discount labelled "for new subscribers").

- [ ] **Step 1: Write the failing tests**
  - `discount-eligibility.test.ts`: both null → true; `trial_used_at` set, no subscription → false; subscription id set, `trial_used_at` null → false (the lapsed customer); both set → false; no row (first-ever checkout) → true (4 cases plus the empty case, counted).
  - `billing-checkout.test.ts` / `route.test.ts`: Pro on + eligible group → params carry `discounts: [{coupon}]`, no code box, `subscription_data` has NO `discounts`/`coupon` key, `trial_period_days` unchanged; Pro on + ineligible group (each of the two shapes above) → today's params exactly; Pro off → today's params; the server re-checks eligibility (a body asking for a discount is ignored).
  - Surface tests: an eligible viewer sees "$7.49 for your first month, then $14.99/mo" and "$64.49 for your first year, then $128.99/yr" (USD literals; trial wording "after your trial" where `trialAvailable`); an ineligible signed-in viewer sees the normal price and no chip; the public pricing page shows the chip with "for new subscribers".
  - `discount-price-sites.test.ts` (source scanner, house style of the other scanners): walks `apps/web/src` for call sites of `passPrice(`, `proPrice(`, `streamPackAmountMinor(`, `streamPackPerMatchMinor(`, `creditPackOptions(`, `lowestPassRung(` outside tests, and requires each file to be either on an allow-list with a one-line reason (checkout builders, price-drift guards, help tokens, admin, emails) or to import `shownPrice`/`<DiscountedPrice>`. It reports the number of sites scanned and fails at zero, and fails on an unclassified file. This is the guard for the anti-goal "a shown price that differs from the charged price". (If Pro is dropped from this PR, move this step to Task 3c.)
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement** the predicate, the builder seam, the route read, and the Pro surfaces.
- [ ] **Step 4: Run to green** (the new files plus the existing Pro checkout tests); scoped tsc; eslint.
- [ ] **Step 5: Mutate once**: make `proDiscountEligible` ignore `stripe_subscription_id`; the lapsed-customer case goes red; restore. Remove one surface's `shownPrice` import; the scanner goes red; restore.
- [ ] **Step 6: Screenshot** the pricing Pro card (monthly and annual) and the billing Pro CTA at 1280, 320, 768, then commit `feat(discount): Pro first-payment discount for never-had-Pro groups`

---

### Task 5: Affiliate reporting for the pass, Seazn packs and AI packs

**Files:**
- Create: `apps/web/src/server/usecases/billing-events/one-off-sales.ts`
- Modify: `apps/web/src/server/usecases/billing-events/checkout.ts` (`handleCheckoutCompleted`, line 32; one call after the `registration_group` early return at ~40-43), `apps/web/src/server/usecases/billing-events/index.ts` only if it re-exports
- Test: `apps/web/src/server/usecases/__tests__/one-off-sale-seam.test.ts` (model: `revshare-sale-seam.test.ts`, drives the REAL handler and captures the outbound `fetch`)
- Do NOT touch: `lib/revshare.ts`, `invoices.ts` (Pro stays invoice-reported, never twice), the grant limbs.

**Interfaces:**
- Consumes: `reportSale(s: SaleInput)` (`lib/revshare.ts`), `checkoutGroupId(session, orgId)` (`./group-resolution`), `sql`.
- Produces: `type OneOffSaleKind = "event_pass" | "stream_credits" | "credit_pack"`, `oneOffSaleKind(session: Stripe.Checkout.Session): OneOffSaleKind | null` (null unless `mode === "payment"` and `payment_status === "paid"`; `stream_credits` and `credit_pack` by `metadata.kind`, `event_pass` by `metadata.pass_key`; never `registration_group`, `size_pack` or a subscription), `oneOffSaleAmountCents(session): number` (`amount_total − amount_tax`, clamped to `[0, amount_total]`), `reportOneOffSale(session): Promise<void>` (swallows and logs any error so a lookup failure never fails the webhook).

- [ ] **Step 1: Write the failing tests** (literals from the rule, shown in the file's comments)
  - pass: `amount_total 1799`, `amount_tax 300` → one POST, `amountCents 1499`, `transactionId` = the session id, `refCode` = the group's code, `currency` = the session's.
  - Seazn pack (`kind: "stream_credits"`): `amount_total 89`, tax 0 → 89. AI pack (`kind: "credit_pack"`): reported once at its ex-tax amount.
  - no `revshare_ref_code` on the group → no POST. `payment_status: "unpaid"` and `"no_payment_required"` → no POST. A `subscription`-mode Pro session → no POST from checkout, and the Pro invoice still reports exactly once from `invoices.ts`. A `registration_group` session → no POST.
  - the same event delivered twice through `runEvent` → one POST (ledger claim) and the same session id sent twice to `reportSale` would still be one transaction at Revshare.
  - customer id: session customer present → used; null session customer with a stored group `stripe_customer_id` → that; neither → the group id (3 cases).
  - a DB error in the group lookup → `handleCheckoutCompleted` still resolves and the grant limb still runs.
  - amount edge: `amount_tax > amount_total` → clamped to 0 → no POST (guard reached by a test).
- [ ] **Step 2: Run to see them fail.**
- [ ] **Step 3: Implement** the module and the single call (before the limbs, wrapped so a throw cannot reach them).
- [ ] **Step 4: Run to green** plus the existing `revshare-sale-seam.test.ts`; scoped tsc; eslint. Check `dispatch.ts` for an `async_payment_succeeded` path reaching these limbs and record the answer in the report.
- [ ] **Step 5: Mutate once**: drop the `payment_status === "paid"` guard; the unpaid case goes red. Replace `amount_total − amount_tax` with `amount_total`; the pass case goes red. Restore each from a `cp` backup.
- [ ] **Step 6: Commit** `feat(revshare): report Event Pass, Seazn pack and AI pack payments`

---

### Task 6: Discounts section on /admin/settings

Per the 2026-12-14 owner change: no new route, no nav entry.

**Files:**
- Create: `apps/web/src/components/admin-discount-settings.tsx` (client)
- Modify: `apps/web/src/app/admin/settings/page.tsx` (after `requireStaff()`, read `readDiscounts()` and `recentDiscountChanges` for each product, render the new component under the fee card; pass `canWrite={staff.staff_role === "superadmin"}`)
- Test: `apps/web/src/components/__tests__/admin-discount-settings.test.tsx` (hook harness, ONE happy-path test); the route's tests are Task 1
- Do NOT touch: `components/admin-platform-settings.tsx` (fee card, its aria-label "Platform fee percent"), the admin nav, `lib/admin.ts`.

**Interfaces:**
- Consumes (Task 1): `GET/PUT /api/admin/settings`, `DiscountSetting`, `recentDiscountChanges`, `DISCOUNT_PRODUCTS`, `DISCOUNT_PRODUCT_LABEL`, `DISCOUNT_PERCENT_MIN/MAX`; `useConfirm()` from `@/components/ui/confirm-provider` (house modal, no native dialogs).
- Produces: `<AdminDiscountSettings initial={Record<DiscountProduct, {on, percent, changedAt, actorEmail, history}>} canWrite />`. One card per product: label, a number input (`aria-label="Discount percent: <label>"`, min 5, max 90, step 1), a switch (`role="switch"`, `aria-label="Discount on: <label>"`), an Apply button, "On since <date> by <email>", and the last three changes. Switching on, or applying a new % while on, calls `confirm` with "Every new checkout for <label> gets X% off until you switch it off." and PUTs `{ discount: { product, on: true, percent } }` only when confirmed; switching off PUTs `{ discount: { product, on: false } }` with no confirm. Read-only (inputs disabled, no Apply) when `!canWrite`. A server error is shown inline and the displayed state stays as it was.

- [ ] **Step 1: Write the failing test** (one happy path): mount with all three off; turn `event_pass` on at 50 (confirm resolves true) → exactly one PUT with that body; change to 40 while on → a second confirm and PUT; turn off → a third PUT, no confirm; a rejected confirm sends no PUT; `canWrite: false` renders disabled controls and no Apply.
- [ ] **Step 2: Run to see it fail.**
- [ ] **Step 3: Implement** the component and the page wiring.
- [ ] **Step 4: Run to green**; scoped tsc; eslint.
- [ ] **Step 5: Mutate once**: skip the confirm on the on-while-on edit; the test goes red; restore.
- [ ] **Step 6: Screenshot at 1280 only** (`/admin` exemption), then commit `feat(admin): Discounts section on /admin/settings`

---

### Task 7: Help and marketing follow the product

Load the `docs-follow-product` skill first and follow its procedure (blog goldens, copy sweeps, the PR body's "Found, not fixed").

**Files:**
- Modify: `apps/web/content/help/billing/buy-an-event-pass.md`, `credits.md`, `match-credits.md`, `plans.md` (one short paragraph each: a sale may apply automatically at checkout, the price shown is the price paid, the promotion-code box is hidden while a sale is on; prices on the page are list prices). No percentage is typed; the existing price tokens stay list prices.
- Sweep (change only what the product made false): `apps/web/content/help/**`, `apps/web/content/blog/**`, the marketing pages and `apps/web/src/lib/copy-truth.ts` for any sentence that says a code can always be entered at checkout; the affiliate page copy ("every payment") is NOT edited, it is now true. Marketing demos or screenshots that draw the pricing page or a buy sheet are checked (section E of the skill); new selling lines are the owner's call.
- Test: the existing help renderer and copy tests (`apps/web/src/server/__tests__/help-switches*.test.ts`, `apps/web/src/lib/__tests__/copy-truth*.test.ts`, blog golden tests): re-run those that cover the touched files.

- [ ] **Step 1: Write the failing test** where a test can see it: each of the four help pages contains the sale sentence (a content test listing the four paths; count 4, zero fails).
- [ ] **Step 2: Run to see it fail.** **Step 3: Edit** the pages and any false sentence the sweep finds. **Step 4: Run** the content tests to green (help is English-only, so no dictionary work). **Step 5: Commit** `docs(discount): help and copy follow the discount switch`

---

### Task 8: Smoke and e2e

**Files:**
- Create: `scripts/smoke/suites/discountSwitch.ts`; register it in the four places: `scripts/smoke/index.ts` (import and `SELECTABLE_SUITES`), `scripts/smoke/main.ts` (import and `await suite(...)`), `scripts/smoke/harness.ts` (cleanup email list), `scripts/__tests__/smoke-select.test.ts` (pinned registry order and comment).
- Modify: `scripts/smoke/suites/revshareSale.ts` (a pass-session leg through the signed webhook: 200, ledger processed).
- Create: `apps/web/e2e/discount-display.spec.ts` (add its name to the `SERIAL_SPECS` regex in `apps/web/playwright.config.ts` so it runs alone in the serial job), `apps/web/e2e/walkthrough/discount-switch.spec.ts` (add to `WALKTHROUGH_HEAVY` in `playwright.config.ts`: that leg has the real Stripe key and no spec in it buys a pass, pack or Pro; re-verify by grep when writing).
- Modify: `apps/web/e2e/helpers.ts` (`setDiscountSql(product, percent, couponId)` and `clearDiscountsSql()`, modelled on `platformFeePercentSql`).
- Do NOT touch: `e2e.yml`.

**Interfaces:**
- Consumes: everything above; `setOwnerStaffRoleSql` (`e2e/helpers.ts`), `e2e/stripe-checkout-kit.ts`, `e2e/price-kit.ts`, `settings-admin.spec.ts` as the model.

- [ ] **Step 1: Write** the smoke suite: skip cleanly without a test-mode `STRIPE_SECRET_KEY`; make the smoke user a superadmin through `smokeDb()`; PUT `/api/admin/settings` to switch `event_pass` on at 50; open a pass checkout and assert the session has the discount (read it back with the smoke Stripe client: `discounts` set, no code box); switch off in `finally` and assert the next checkout is back to the code box. Run `npx vitest run scripts/__tests__/smoke-select.test.ts` and `npm run typecheck:scripts` from the worktree root.
- [ ] **Step 2: Write** `discount-display.spec.ts` (serial, display only, seeds rows by SQL with a fake coupon id, `finally` clears them): on, `/pricing` shows the chip and struck price, and the home ticket too; the buy sheet and an `UpgradeGate` card show the chip; off, none of them do; Pro shows "for new subscribers" on the public page; at each of 320, 360, 375, 390, 430, 768, 834 (via `page.setViewportSize` in one test) the pricing page and upgrade page have no horizontal scroll.
- [ ] **Step 3: Write** `discount-switch.spec.ts` (real sandbox, 1280): the owner signs in as superadmin, switches Event Pass on at 50 through the real section (confirm dialog accepted), a buyer opens the pass checkout, the embedded Stripe page shows the discount line and the total equals the shown price, then the section switches it off and the code box returns; the same for Seazn packs; for Pro assert the first-payment line on the checkout page. Written blind (agents never run Playwright locally); keep selectors on the testids above and the existing kits.
- [ ] **Step 4: Run** the scoped vitest parts and `node` syntax checks only; the orchestrator dispatches the CI specs from the table, then one full e2e run before merge.
- [ ] **Step 5: Commit** `test(discount): smoke suite and e2e for the discount switch`

---

### Task 9: Division builder shows the "created, but its stages were not added" warning only after a stages failure (independent of Stripe)

Owner request relayed 2026-12-14; seen on staging, pre-existing since commit `928c58c061`. In `apps/web/src/components/v2/division-builder.tsx` the amber `divBuilder.created.noStages` paragraph (`data-testid="division-builder-created-no-stages"`, rendered at ~1635-1639) shows whenever `created !== null`, and `setCreated(division)` (~829) runs BEFORE the stages POST/PUT (~834), so the false warning flashes through every in-flight stages request and the route change, even when it succeeds (most visible on a chess division). Re-pin these line numbers before editing.

**Files:**
- Modify: `apps/web/src/components/v2/division-builder.tsx` (a `stagesFailed` state, set in the catch when `phase === "stages"`, cleared when a submit starts at ~802 next to `setBusy(true)`; render guard `created !== null && stagesFailed`). `created` stays: it carries the retry's PUT path (`const retry = created !== null`, ~828), the saved-field locks and the `SavedNote`s. Keep the I1 retry semantics.
- Test: extend `apps/web/src/components/v2/__tests__/division-builder-steps.test.tsx` beside the existing "stages refused after the division was made" test (~432), reusing its local `mount`/`walkToReview`/`flush`/`posts` helpers and `_division-builder-driver.ts`. `apps/web` vitest is node-only, so the seam is the existing hook harness, not a new extracted predicate.
- E2E: extend `apps/web/e2e/walkthrough/division-builder.spec.ts` at its existing stages route (~574-580).
- No locale change (the string is unchanged). Help/blog: not affected (say so in the PR body).
- Do NOT touch: `stepForCreateError`, the PAYMENT_REQUIRED branch, the locks, the retry PUT.

**Interfaces:**
- Consumes: the existing `phase` variable (~803). Produces: no new export.

- [ ] **Step 1: Write the failing tests**
  - `"the created-no-stages warning is absent while the stages request is pending, and after it succeeds"`: `/divisions` resolves `{id:"d1",slug:"open"}`, `/stages` returns a held promise; `walkToReview`, `pressCreate`, `flush`; assert the stages POST was sent (`posts(/\/stages$/).length === 1`, anti-vacuity) and `byTestId(h, "division-builder-created-no-stages")` is undefined; release, `flush`; assert it is still undefined and `pushMock` was called with `/o/org/c/comp/d/open?tab=fixtures`.
  - `"…is shown after a stages-phase failure and gone again while the retry is in flight"`: first `/stages` throws (`STAGE_SWISS_ROUNDS_REQUIRED`), walk back to Review, assert the warning is present and contains "Open"; second `/stages` held → press Create, `flush`, assert the warning is absent and the second call was a PUT; release; assert absent and pushed.
  - `"…never shown when the division POST itself fails"`: `/divisions` throws; the warning is absent (empty case, `created` stays null).
  - The two existing assertions at ~454 and ~496 (warning present after a stages failure) stay as they are and must stay green.
- [ ] **Step 2: Run to see them fail** (`npx vitest run --reporter=json --outputFile=/tmp/ds-9.json src/components/v2/__tests__/division-builder-steps.test.tsx`): the pending and retry assertions fail because the warning is drawn, which is the bug.
- [ ] **Step 3: Implement** the flag and the render guard.
- [ ] **Step 4: Run to green**: the whole `division-builder-steps.test.tsx` file plus the sibling builder tests that touch create (`division-builder-competition-ended`, `division-builder-format-refusal`); pin `numTotalTests`; scoped tsc; eslint.
- [ ] **Step 5: Mutate the guard once** two ways, restoring from a `cp` backup each time: render on `created !== null` again (tests 1 and 2 red); drop the clear at submit start (the retry-in-flight assertion red).
- [ ] **Step 6: Extend the e2e** (written, not run locally): in `division-builder.spec.ts` hold the first stages request on a gate promise, assert `getByTestId("division-builder-created-no-stages")` has count 0 while held, release (the existing `route.fetch()` then `route.abort("failed")` path), assert it is visible on Review after the refusal, hold the retry the same way and assert count 0, then release into the existing landing.
- [ ] **Step 7: Commit** `fix(division-builder): show the created-no-stages warning only after a stages failure`

---

## Self-review

- **Spec coverage:** settings, coupon, failure rule, admin section, staff log, 5–90 → Tasks 1 and 6; checkout builders off/on and the code box → Task 2 (Pro in 4); eligibility and Pro copy → 4; shown-price function, option A, "for new subscribers", credits sheet, tiles, ticket, labels → 3, 3b, 3c, 4; affiliates (three products, ex-tax, customer fallback, replay, Pro unchanged) → 5; sandbox proof and rounding → 0; help and marketing → 7; smoke and e2e → 8; the staff Revshare check and the prod dependency → Deploy notes. "Revalidate cached pages" has no counterpart because no cached price page exists (recorded as a false premise).
- **Type consistency:** `DiscountProduct`, `DISCOUNT_PRODUCTS`, `isDiscountPercent` (Task 1) are the names used in Tasks 3, 6; `activeDiscounts()` returns `{ percent, couponId } | null` and is consumed as `.event_pass?.couponId` (2) and `.percent` (3 onward); `withSaleDiscount` (2) is reused by 4; `shownPrice` (3) is used by 3b, 3c, 4; `discountMinor` returns the discount, `shownPrice` returns `payMinor`, and no other function computes a shown amount.
- **Review Focus:** items 1 and 2 are pinned in Task 1, 3 in Task 4, 4 in Tasks 3 and 3b, 5 in Task 2.
- **Proportion:** the spec is 197 lines; each task states signatures, test names with literal values, and commit messages only, no function bodies.
