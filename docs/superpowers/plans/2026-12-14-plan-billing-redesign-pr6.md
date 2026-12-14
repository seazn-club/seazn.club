# Plan & Billing redesign + plan-limits PR 6 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild `/o/<org>/settings/billing` as one summary card plus four sections (money facts first, every existing control kept), fold the Add-ons tab into it, add the account-dropdown "Plan & Billing" item, make the Pro sale's length configurable, and close the five plan-limits PR 6 money defects and the 12-14 local-walk findings, all in one PR.

**Architecture:** Server-derived facts feed pure view models (`lib/billing-summary.ts`, `lib/billing-pass-pitch.ts`, `orgFacts` in `lib/billing-group-view.ts`); thin hook-free server components render them; the real client controls (`billing-manage.tsx`, `billing-actions.tsx`, `BillingGroupPanel`) are reused and re-homed, not rewritten. Every task mounts its piece into the LIVE page, so no seam is inert; Task 14 only re-orders and wraps. The Stripe upcoming invoice is the single source of every "next charge" figure; the group listing is the single source of every organisation number.

**Tech Stack:** Next.js (the repo's breaking-changes version: read `node_modules/next/dist/docs/` before touching a route, layout or page), React server components plus `"use client"` islands, TypeScript, Stripe API `2026-06-24.dahlia` (stripe 22.3.0), postgres.js, Redis cache-aside, vitest (`environment: "node"`, no DOM), four-locale dictionaries, `scripts/smoke` suites.

**Spec:** `docs/superpowers/specs/2026-12-14-plan-billing-redesign-addendum-and-pr6-design.md` (wins on conflict) and `docs/superpowers/specs/2026-11-23-plan-billing-page-redesign-design.md`. Mockups (layout only, house theme in the build): `~/seazn-artifacts/2026-12-14_billing-redesign-r2_3c845795/index.html`. Reassessment: `.superpowers/sdd/billing-redesign-pr6/reassess-2026-12-14.md` in the main checkout.

## Global Constraints

Every task's requirements include this section.

- Worktree `/Users/ashokhein/github/seazn.club-worktrees/billing-redesign`, branch `feat/billing-redesign-pr6`. Prefix every shell call with `cd` to it. Never `git stash`. Commits end with the attribution trailer the harness supplies.
- Tests: **scoped vitest only**, from `cd apps/web`, `npx vitest run --reporter=json --outputFile=/tmp/r.json <paths>`, then read `numTotalTests`/`numFailedTests` and confirm `.testResults[].name` resolves under the worktree. Never the full suite, never `lib/__tests__` or `tools/matrix` as a folder, never `rtk` summaries. `DATABASE_URL=` for non-DB web vitest. Run `tsc --noEmit` on touched files (scoped temp tsconfig) and `npx eslint` from `apps/web`.
- **No local Playwright.** Each task names the e2e specs it affects; Task 16 writes them; CI runs them (orchestrator dispatches, `-f specs=`). No bare builds: use `seazn-env`. Screens (1280, 768, 320; no horizontal page scroll) come from the local `seazn-env` server with headless Chrome, kept in the scratchpad, never committed. `/admin` changes are verified at 1280 only.
- Owner 12-14: happy-path tests for new work, existing tests stay green. House rules still bind each new test: anti-vacuity (report how many items were checked, zero fails), expected values from the rulebook, the engine's declarations or measured Stripe objects never from the code under test, a guard needs a test that reaches it. Mutate each NEW guard once, restoring from a `cp` backup (never `git checkout <file>`). Removed code gets no absence test; tests of removed behaviour are deleted, tests of surviving behaviour move beside their code.
- Any new or changed UI string goes into all four dictionaries (`apps/web/src/dictionaries/{en,es,fr,nl}/ui.json`, or `marketing.json` for marketing pages), then `pnpm i18n:gen-keys` at the repo root and `pnpm i18n:check`. Help is English only (`apps/web/content/help/**`); `/admin` strings stay English. Approved-copy pin files (`lib/__tests__/_approved-dictionary-copy.ts`, `dictionary-copy-truth.test.ts`, `help-billing-ui-quotes.test.ts`) are updated in the task that changes the pinned string.
- Plan numbers, limits and prices are never typed into copy: read them from `plan_entitlements` (`loadPricingMatrix`), the price readers (`proPrice`, `passPrice`) or Stripe. Every call that prints a price carries a `// price-site:` marker where `lib/__tests__/discount-price-sites.test.ts` demands one.
- One DOM per page, branched with `max-md:` / `md:hidden`. Never a second phone tree. `truncate` needs `min-w-0` on the whole ancestor chain. The page must not scroll sideways at 320 with a 43-character organisation name.
- Anchors and hooks keep their values: `#upgrade`, `#billing-group`, `#payment-methods`, `data-tour="billing-plan"`, `TrackOnMount` events, the `?checkout=success&session_id` return, every existing `data-testid` on a surviving control. An e2e assertion may be re-scoped to the container that now holds its element; none is weakened or dropped.
- No billing behaviour change beyond the addendum's PR 6 list: no price, plan, entitlement or Stripe product change; Pro does not gain unlimited own-channel streams; no Stripe Billing Portal.
- Server code under `apps/web/src/server` follows `apps/web/src/server/MODULARIZATION.md`: verbatim moves behind an identical barrel, no behaviour change riding along.
- Money claims are proven against the Stripe **sandbox** (`/^[sr]k_test_/`), never live. Local Stripe walks follow the `seazn-local-env` skill.

## Review Focus

Five conditions the spec implies and no happy path exercises, most likely first. Each is pinned by a test in the owning task.

1. **A viewer meets a control they cannot use, or loses one they have.** A covered guest owner must see no card, invoice, plan or pass-offer control; a payer who is not a member (`viaPayer`) gets no settings rail; a payer loses nothing. Pinned in Task 14 by a control-set test over four rendered viewers, and by `summaryActions` in Task 7.
2. **A spent or absent discount is still announced.** The "35% off your first payment" line must vanish once the upcoming invoice no longer carries it, and the promo link must reappear. Pinned in Task 9.
3. **Two organisation counts on one page.** The summary's "N of M", "K places left" and the group panel read one helper, including unlimited cap, solo organisation and Community's cap of 1 (the empty and degenerate cases). Pinned in Task 10.
4. **A sale that was switched off or whose coupon was deleted still applies or is still quoted.** Checkout re-reads the setting uncached; a dead coupon stops being quoted everywhere and alerts staff once per coupon id. Pinned in Task 4.
5. **An old Add-ons link, email or bookmark 404s, or loses its `#billing-group` hash.** Pinned in Task 10 (redirect), with the legacy `discount.pro` row (no `months`) reading as 1 month pinned in Task 2.

## File Structure

New: `lib/billing-summary.ts`, `lib/billing-pass-pitch.ts`, `lib/billing-error.ts`, `lib/billing-usage.ts`, `lib/sale-percents.ts`, `components/billing-summary.tsx`, `components/billing-usage-bars.tsx`, `components/billing-pass-section.tsx`, `components/billing-orgs-line.tsx`, `app/api/billing/sale-percents/route.ts`, `app/o/[orgSlug]/settings/billing/_sections/*.tsx` (page split, verbatim moves in Task 14), `e2e/mobile/billing-page.spec.ts`. Removed: `app/o/[orgSlug]/settings/add-ons/page.tsx` (becomes a redirect), `server/usecases/add-ons-tab.ts` and their tests. All paths are under `apps/web/src/` unless they start with `e2e/`, `content/`, `scripts/` (repo root) or `docs/`.

## Sequencing

Run in numeric order. Only Tasks 1 and 2 are provably file-disjoint and may run in parallel; every other neighbour shares files (Tasks 2-4 share the discount modules and the admin card, Tasks 3 and 5 share the provider and the competition layout, Tasks 3 and 6 share the discount smoke suite, and Tasks 3, 7, 8, 9, 10, 11 and 14 all edit `billing/page.tsx`: strictly sequential). Task 12 needs Task 11's `passPitchAxes`. Task 13 is independent of the others. Task 15 edits `billing-manage.tsx` after Task 9. Tasks 16-17 run last.
---

### Task 1: BillingOverview carries the upcoming invoice and structured discount facts

**Files:**
- Modify: `lib/billing-manage.ts` (types, `discountSummary` at ~373), `server/usecases/billing-manage.ts` (`BillingOverview` ~237, `getBillingOverview` ~275-374)
- Test: `lib/__tests__/billing-manage.test.ts`, `server/usecases/__tests__/billing-overview-passes.test.ts`, `server/usecases/__tests__/billing-overview-stripe-failure.test.ts`

**Interfaces:**
- Produces (`lib/billing-manage.ts`):
  - `interface UpcomingInvoice { amountMinor: number; listMinor: number; discountMinor: number; currency: string }` where `amountMinor` is Stripe's `total`, `listMinor` is `subtotal` (before invoice-level discount and exclusive tax), `discountMinor` sums `total_discount_amounts[].amount`.
  - `upcomingFrom(invoice: { total: number; subtotal: number; currency: string; total_discount_amounts?: { amount: number }[] | null }): UpcomingInvoice`
  - `DiscountSummary` gains `percentOff: number | null; amountOffMinor: number | null; currency: string | null; duration: "once" | "repeating" | "forever" | null; months: number | null` (the existing `label` and `description` stay; Task 9 stops rendering `description`).
- Produces (`BillingOverview`): `upcoming: UpcomingInvoice | null`.
- Consumes: nothing.

- [ ] **Step 1: Write failing tests.** In `billing-manage.test.ts`: `upcomingFrom` sums two discount entries; a missing or null `total_discount_amounts` gives 0; `discountSummary` of a `percent_off: 35, duration: "repeating", duration_in_months: 1` coupon returns `percentOff 35, duration "repeating", months 1`, and an `amount_off` coupon returns `amountOffMinor`. In the overview suites: with a stub Stripe whose `invoices.createPreview` resolves, `getBillingOverview` returns `upcoming` equal to the stub's own fields; the stub is called with exactly `{ customer, subscription }` (Stripe's contract for "the next invoice of this subscription", not `subscription_details`); when it rejects, `upcoming` is `null` and cards, invoices and billing details are unchanged (the existing failure-isolation rule); with no `stripe_subscription_id` it is never called and `upcoming` is `null` (empty case).
- [ ] **Step 2: Run, confirm FAIL** (`upcomingFrom` is not exported; `upcoming` undefined).
- [ ] **Step 3: Implement** the types and `upcomingFrom`; add the preview to the existing `Promise.all` in `getBillingOverview` as `sub.stripe_subscription_id ? stripe.invoices.createPreview({ customer: customerId, subscription: sub.stripe_subscription_id }).then(upcomingFrom).catch(warn-and-null) : null`; extend `discountSummary`.
- [ ] **Step 4: Sandbox proof (not committed).** Follow the `seazn-local-env` billing-walk recipe: a Pro trial carrying the sale coupon; confirm on `2026-06-24.dahlia` that `createPreview({customer, subscription})` returns `total` equal to the sale price, `subtotal` equal to the list price, and `total_discount_amounts[0].amount` equal to the difference. If a field name differs, fix `upcomingFrom` and its fixtures to the MEASURED object and say so in the commit body.
- [ ] **Step 5: Run the three suites, confirm PASS, read counts.** Mutate `upcomingFrom` (drop the discount sum), watch the first test fail, restore from backup.
- [ ] **Step 6: Commit** `feat(billing): upcoming invoice and structured discount facts on the overview`.

---

### Task 2: Sale months: data, coupon, writer, /admin field

**Files:**
- Modify: `lib/discount-products.ts`, `lib/discount-read.ts`, `lib/discount-coupon.ts`, `lib/discount-settings.ts`, `app/api/admin/settings/route.ts`, `app/admin/settings/page.tsx`, `components/admin-discount-settings.tsx`
- Test: `lib/__tests__/discount-products.test.ts`, `discount-settings.test.ts`, `discount-coupon.test.ts`, `components/__tests__/admin-discount-settings.test.tsx`, `app/api/admin/settings/__tests__/route.test.ts`, `lib/__tests__/_discount-test-kit.ts` (row builder gains `months`)

**Interfaces:**
- Produces (`discount-products.ts`, zero imports): `DISCOUNT_MONTHS_MIN = 1`, `DISCOUNT_MONTHS_MAX = 12`, `DISCOUNT_MONTHS_DEFAULT = 1`, `isDiscountMonths(x: unknown): x is number` (whole number 1-12, JSON number only).
- Produces (`discount-read.ts`): `DiscountSetting.months?: number` (absent on legacy rows and on non-Pro rows). `decodeDiscount` accepts an absent `months`, and refuses a present one that is not `isDiscountMonths` (the row then reads as OFF, the fail-closed rule). `activeDiscounts()` return type becomes `{ pro: { percent; couponId; months: number } | null; stream_credit_packs: {percent; couponId} | null; event_pass: {percent; couponId} | null }`, with `months = setting.months ?? DISCOUNT_MONTHS_DEFAULT`.
- Produces (`discount-coupon.ts`): `discountCouponParams(product, percent, productIds, months: number)` (Pro: `duration: "repeating", duration_in_months: months`; others unchanged), `createDiscountCoupon(product, percent, months?)` (422 on an invalid `months` for Pro, 422 when `months` is given for another product).
- Produces (`discount-settings.ts`): `setDiscount({ product, on, percent?, months?, actorId })`. ON for Pro with no `months` stores `DISCOUNT_MONTHS_DEFAULT`. OFF keeps the last `months` like it keeps `percent`. The `discount_set` staff-log detail gains `oldMonths`/`newMonths`.
- Consumes: nothing.

- [ ] **Step 1: Failing tests.**
  - `isDiscountMonths`: 1 and 12 accept; 0, 13, 1.5, `"3"`, `null` refuse (counts reported).
  - `decodeDiscount`: a legacy row without `months` decodes and `activeDiscounts().pro.months === 1` (**Review Focus 5**); `months: 13` decodes to `null`.
  - `discountCouponParams("pro", 35, ids, 3)` is `repeating` with `duration_in_months: 3`; `("event_pass", 35, ids, 1)` stays `once` (another product).
  - `setDiscount({ product: "pro", on: true, percent: 35, months: 3 })` stores `months: 3` and mints through the (mocked) Stripe with `duration_in_months: 3`; a second ON at the same percent and `months: 4` mints a NEW coupon (a changed length is a new coupon); `months` on `event_pass` rejects 422 before any Stripe call and writes nothing; OFF keeps `months: 3`.
  - Route: body `{ discount: { product: "pro", on: true, percent: 35, months: 3 } }` reaches `setDiscount` with `months`; a stray key still 422.
  - Component: Pro's card shows a Months input (1-12, default 1), the other two cards do not; the confirm sentence and the card's current-state sentence name the months ("for the first 3 months"); sending posts `months`.
- [ ] **Step 2: Run, confirm FAIL** for the right reasons (missing exports, `months` ignored).
- [ ] **Step 3: Implement** per the Interfaces. The admin card and page pass `months` through `DiscountCards`; copy stays English.
- [ ] **Step 4: Run the six files, confirm PASS, counts.** Mutate `decodeDiscount`'s months guard (accept 13) and the `activeDiscounts` default (`?? 0`); each must fail a test; restore.
- [ ] **Step 5: Commit** `feat(discount): configurable Pro sale length (months) with legacy default`.
- e2e: none. Screen: `/admin/settings` at 1280 only.

---

### Task 3: Sale months: buyer copy on every surface, help, sandbox proof

**Files:**
- Modify: `lib/discount-pro-copy.ts`, `lib/discount-eligibility.ts`, `components/upgrade-gate.tsx`, `components/competition-pass-provider.tsx`, `components/marketing/ticket-stubs.tsx`, `app/o/[orgSlug]/settings/billing/page.tsx` (3 call sites), `app/o/[orgSlug]/c/[compSlug]/upgrade/page.tsx` (1), `app/[lang]/(marketing)/pricing/page.tsx` (2), `app/[lang]/(marketing)/page.tsx` (home pass-through), `app/o/[orgSlug]/c/[compSlug]/layout.tsx`, four `ui.json`, `content/help/billing/change-plan.md`, `content/help/billing/plans.md`, any other help page `rtk grep -a` finds saying the Pro discount is "first payment" or "first month"
- Test: `lib/__tests__/discount-pro-copy.test.ts`, `discount-eligibility.test.ts`, `help-discount-sale-copy.test.ts`, `components/__tests__/upgrade-gate-discount.test.tsx`, `app/o/[orgSlug]/settings/billing/__tests__/page-pro-sale.test.tsx`, `scripts/smoke/suites/discountSwitch.ts` (Pro leg)

**Interfaces:**
- Consumes: `activeDiscounts().pro.months` (Task 2).
- Produces: `proFirstPaymentLine(args: { dict; interval; currency; percent: number; months: number; locale? })` and `proPriceLabel(args: { ...; months: number })` with `months` REQUIRED, so a surface that forgets it fails `tsc` (the inert-seam guard). `proSaleTerms(sale: { percent; months } | null | undefined, group): { percent: number; months: number } | null` beside `proSalePercent`. Provider and layout carry `proSaleMonths: number | null` next to `proSalePercent`; hook `useProSaleMonths(): number | null`.
- Copy (English; es/fr/nl by the implementer): monthly with `months === 1` keeps today's `discount.proFirstMonth`; `months > 1` uses new `discount.proFirstMonths` = "{first} for your first {n} monthly payments, then {then}/mo"; annual always keeps `discount.proFirstYear` (the first year, any N). `discount.afterTrial` keeps its text for N=1; new `discount.afterTrialMonths` = "The discount applies after your trial: to your first year if you pay yearly, or to your first {n} monthly payments." Help sentences move from "first payment"/"first month" to the N-aware wording ("for the first month, or for the first few months when the sale says so; a yearly payer's first year").

- [ ] **Step 1: Failing tests.** `proFirstPaymentLine` for `months` 1 and 3, monthly and annual, over four currencies, with figures taken from `shownPrice` of the seed price (the independent authority), never typed; the N=1 monthly string is byte-identical to today's. Over the four locales the `{n}` placeholder is present and the string quotes the month count, and every first-payment sentence (N=1, N>1, annual) still carries `{then}`: the return to the list price is stated on every surface (**F3**; Stripe's own checkout text is out of our hands). `proSaleTerms` returns months with percent and null for an ineligible group. The page-pro-sale harness: with `months: 3` the monthly tile prints the plural line and the trial line prints `afterTrialMonths`. `help-discount-sale-copy.test.ts` pins the new help wording (update the sentences it pins; keep its anti-vacuity count).
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement.** Thread `months` through the 8 call sites listed under Files; make the argument required first so `tsc` lists every site, then fix each. Regenerate keys.
- [ ] **Step 4: Sandbox proof in the smoke suite.** Extend the Stripe arm of `scripts/smoke/suites/discountSwitch.ts` (already gated by `stripeArmTarget`, which Task 6 widens): when the Pro catalogue is synced, switch `pro` ON at a percent with `months: 3` through the real route, retrieve the coupon from Stripe and assert `duration === "repeating"` and `duration_in_months === 3` (expected from the request body, not from the coupon the code made), then a second ON with `months: 5` mints a different coupon id; restore the row and delete the minted coupons in `finally`. Counted SKIP, never a pass, when the catalogue is not synced.
- [ ] **Step 5: Run the scoped suites, `tsc` on touched files, `i18n:check`. Mutate** `proFirstPaymentLine` (ignore `months`), watch the plural test fail, restore.
- [ ] **Step 6: Commit** `feat(discount): N-aware first-payment copy on every Pro price surface, help follows`.
- e2e: specs asserting the sale lines are `e2e/pricing*.spec.ts`, `e2e/discount*.spec.ts`; list them in the PR body (grep the selectors `data-pro-sale-line`, `pro-sale-trial`).

---

### Task 4: Sale read correctness: checkout reads uncached, a deleted coupon is marked and alerted once

**Files:**
- Modify: `lib/discount-read.ts`, `lib/discount-checkout.ts`, `lib/discount-settings.ts` (or a new `lib/discount-coupon-missing.ts` if the file passes 300 lines), `app/admin/settings/page.tsx`, `components/admin-discount-settings.tsx`
- Test: `lib/__tests__/discount-checkout.test.ts`, `discount-settings.test.ts`, `components/__tests__/admin-discount-settings.test.tsx`; a new case in `lib/__tests__/e2e-discount-cache-drop.test.ts` only if it pins cache keys this change moves

**Interfaces:**
- Produces (`discount-read.ts`): `readDiscountsFresh(): Promise<Record<DiscountProduct, DiscountSetting | null>>` (database only, no cache read or write); `DiscountSetting.couponMissingAt?: string` (ISO, optional in the decode); `activeDiscounts(opts?: { fresh?: boolean })` reads `readDiscountsFresh` when `fresh` is true, the cached `readDiscounts` otherwise, and in both cases treats a product with `couponMissingAt` as OFF.
- Produces: `markSaleCouponMissing(product: DiscountProduct, couponId: string): Promise<boolean>`: one SQL `update platform_settings set value = value || jsonb_build_object('couponMissingAt', now()) where key = 'discount.<product>' and value->>'couponId' = <id> and not (value ? 'couponMissingAt') returning key`; returns true only for the call that changed a row; then drops the cache entry. A fresh ON (`setDiscount`) writes a new row without the field, which clears it.
- Changes: `saleCouponId(product)` calls `activeDiscounts({ fresh: true })`. `openWithSaleCoupon` on "No such coupon" calls `markSaleCouponMissing` and sends the Sentry capture ONLY when it returns true (once per coupon id across instances); the per-process log line and `deadCoupons` fast path stay.
- Admin card: `DiscountCards[product].couponMissing: boolean`; the card shows "Coupon missing in Stripe: switch the sale off and on to mint a new one" in red.

- [ ] **Step 1: Failing tests.**
  - **Review Focus 4:** the cache holds `pro` ON (poisoned entry) while the database row is OFF: `saleCouponId("pro")` is `null` and the checkout params carry no `discounts` and still carry `allow_promotion_codes: true`; with the row ON it returns the coupon id (the positive pair).
  - A row with `couponMissingAt` reads as OFF through `activeDiscounts()` and `saleCouponId`, and `readDiscounts()` still returns it (the admin card needs it).
  - `markSaleCouponMissing`: first call true and the row now carries the field; second call false; a call naming a DIFFERENT coupon id than the stored one false and writes nothing (a stale id from an older sale must not mark the new sale); a cache drop follows only the true call.
  - `openWithSaleCoupon` driven twice by a "No such coupon" Stripe error for the same id from a fresh `deadCoupons` (a second instance): `captureError` called once in total.
  - Card test: `couponMissing` shows the red line; absent otherwise.
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement.** Comment, where `saleCouponId` reads fresh, the residual: a page rendered from a poisoned cache entry can quote a sale the checkout no longer gives (the lesser fault, already named in `openWithSaleCoupon`'s header).
- [ ] **Step 4: Run, PASS, counts; mutate** `saleCouponId` back to the cached read and the `markSaleCouponMissing` id guard (drop the `couponId` predicate); each must fail; restore.
- [ ] **Step 5: Commit** `fix(discount): checkout re-reads the sale uncached; a deleted coupon is marked once and stops being quoted`.
- e2e: none (the Stripe leg is the smoke suite; Task 3's discount smoke already covers the sandbox).

---

### Task 5: The competition layout's sale percents are read per request

**Files:**
- Create: `lib/sale-percents.ts`, `app/api/billing/sale-percents/route.ts`
- Modify: `app/o/[orgSlug]/c/[compSlug]/layout.tsx` (`proSaleFor` moves to the lib), `components/competition-pass-provider.tsx`
- Test: `lib/__tests__/sale-percents.test.ts`, `app/api/billing/sale-percents/__tests__/route.test.ts`, `components/__tests__/competition-pass-provider.test.tsx`, `app/o/[orgSlug]/c/[compSlug]/__tests__/competition-pass-layout-pro-sale.test.tsx` and `...-pass-sale.test.tsx` (imports move)

**Interfaces:**
- Produces (`lib/sale-percents.ts`, server): `saleTermsForOrg(orgId: string, opts: { member: boolean; paid: boolean }): Promise<{ pro: { percent: number; months: number } | null; pass: number | null }>` (Pro only for a member on an unpaid plan whose group the checkout's own predicate (`proSaleTerms`) accepts; pass is `passSalePercent()`; a failed read is null, logged).
- Produces (route): `GET /api/billing/sale-percents` answers `{ ok: true, data: { pro_percent, pro_months, pass_percent } }` for the active org (`getActiveOrgId()` then `requireOrgRole(orgId, ORG_ROLES)`); 400 without an active org.
- Produces (provider): a pure `mergeSale(ssr: { proPercent; proMonths; passPercent }, fetched: ... | null): same` (fetched wins when present) and an effect that fetches on mount and on `usePathname()` change, with the SSR values as first paint. `useProSalePercent`, `useProSaleMonths`, `usePassDiscountPercent` return the merged values. Hook signatures do not change.

- [ ] **Step 1: Failing tests.** `saleTermsForOrg`: a non-member or paid plan gets `pro: null`; a member on Community with a never-subscribed group gets the percent and months; a group that trialled gets null (eligibility parity with checkout, expected from `lib/discount-eligibility.ts`'s documented rule). Route: 200 with the fields for a member; 400 with no active org; 401 signed out. `mergeSale`: fetched `null` keeps the SSR values (offline first paint), fetched values replace them including a fetched `null` (**the layout kept an old percent**: SSR says 35, fetch says null, hook says null).
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement.** The route reads nothing from the client but the active org. Read `node_modules/next/dist/docs/` for the route-handler and layout-persistence conventions before writing the route.
- [ ] **Step 4: Run, PASS; mutate** `mergeSale` to prefer SSR; test fails; restore.
- [ ] **Step 5: Commit** `fix(billing): competition paywalls read the sale percents per request`.
- e2e: `e2e/walkthrough/upgrade-gate*.spec.ts` (grep `useProSalePercent` consumers' testids) re-run by CI.

---

### Task 6: Smoke Stripe arms share one key-and-target gate; kit posts carry the list pass price

**Files:**
- Modify: `scripts/smoke/stripe-target.ts`, `scripts/smoke/suites/extraOrgAddon.ts` (~375), `scripts/smoke/suites/revshareSale.ts` (~106), `scripts/smoke/suites/discountSwitch.ts` (~134), `lib/affiliate-kit.ts`, `app/[lang]/(marketing)/affiliates/kit/page.tsx`
- Test: `scripts/__tests__/smoke-stripe-target.test.ts`, `lib/__tests__/affiliate-kit.test.ts`, `lib/__tests__/affiliate-kit-posts.test.ts`, `app/[lang]/(marketing)/__tests__/affiliate-kit.test.tsx`

**Interfaces:**
- Produces (`stripe-target.ts`, zero imports): `isTestModeKey(key: string | undefined): boolean` (`/^[sr]k_test_/`, the one spelling) and `stripeArmGate(base: string, key: string | undefined): { ok: true } | { ok: false; why: string }` (loopback target AND a test-mode key). All three suites call `stripeArmGate`, replacing three different spellings (`startsWith("sk_test")`, `/^[sr]k_test_/`, the discount suite's own).
- Produces (`affiliate-kit.ts`): `KitPrices.passListMinor: number | null` (the cheapest rung at LIST, null while the pass is off sale). `passMinor` stays the on-screen sale price. The audience posts (`buildAudiences({ pass })`) receive `passListMinor`, so a copy-pasted post never quotes a sale that ends.

- [ ] **Step 1: Failing tests.** `isTestModeKey` swept over `sk_test_x`, `rk_test_x`, `sk_live_x`, `rk_live_x`, `sk_testing` (the old `startsWith("sk_test")` accepted it), `pk_test_x`, `""`, `undefined`: expected verdicts written from Stripe's key prefix rule, count reported. `stripeArmGate` over loopback+test key (ok), loopback+live key, remote+test key (the m6 case), unparsable URL. The existing test that RUNS `discountSwitch` over a fake harness keeps proving a remote base sends no accepted write. For the other two suites a scanner test over `scripts/smoke/suites/*.ts` asserts that every suite reading `STRIPE_SECRET_KEY` imports `stripeArmGate` (suite count reported, zero fails) and that none spells its own `startsWith("sk_test` or `/^[sr]k_test_/` check. Kit: during a pass sale (`passSalePercent: 50`) `kitPrices(...).passMinor < passListMinor`, and every audience's pass post contains the formatted LIST price and not the sale one (derive both from `passPrice` and `shownPrice`); off sale both are `null`; the sale note line still renders.
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, PASS; mutate** `isTestModeKey` to `startsWith("sk_test")`; the `sk_testing` case fails; restore.
- [ ] **Step 5: Commit** `fix(smoke): every Stripe arm checks key and target; kit posts quote the list pass price`.
- e2e: `e2e/affiliate*.spec.ts` if present (grep `kit-sale-note`).

---

### Task 7: Summary card

**Files:**
- Create: `lib/billing-summary.ts`, `components/billing-summary.tsx`
- Modify: `app/o/[orgSlug]/settings/billing/page.tsx` (mount above the cards; the plan name, status chip, trial note, lapsed note, renewal line, account credit and the card's action buttons MOVE out of the old "Current plan" card into the summary; `data-tour="billing-plan"` moves to the summary), `components/billing-actions.tsx` (`UpgradeButton` gains `lime?: boolean`: lime background, night text, as `components/nav.tsx:292`), four `ui.json`
- Test: `lib/__tests__/billing-summary.test.ts`, `components/__tests__/billing-summary.test.tsx`, the four `billing/__tests__/page-*.test.tsx` harnesses (imports and the plan-name probe)

**Interfaces:**
- Produces (`lib/billing-summary.ts`, pure):
  - `type SummaryViewer = "payer" | "community" | "covered"` (`covered` is a guest owner; a member who pays nothing and owns nothing never sees this page's money).
  - `summaryActions(s: { viewer: SummaryViewer; isPaid: boolean; planLapsed: boolean; status: string; hasStripeSubscription: boolean; cancelAtPeriodEnd: boolean; hasCard: boolean; hasOpenInvoice: boolean; trialAvailable: boolean }): SummaryActionId[]` with `SummaryActionId = "changePlan" | "updateCard" | "addCard" | "keepPlan" | "retryPayment" | "downgrade" | "restore" | "startTrial" | "goPro"`.
  - `nextCharge(s: { status; planLapsed; cancelAtPeriodEnd; periodEndIso: string | null; trialEndIso: string | null; upcoming: UpcomingInvoice | null; discountPercent: number | null }): { kind: "charge" | "trial" | "ending" | "none"; amountMinor: number | null; listMinor: number | null; discountPercent: number | null; dateIso: string | null }`.
  - `summaryModel(input): SummaryModel` composing the two plus `{ planKey, statusKey, cadence, youPay, card, orgs: OrgFacts | null, creditMinor }`.
- Produces (`components/billing-summary.tsx`, server, hook-free): `BillingSummary({ model, dict, locale, actions }: { model: SummaryModel; dict: Dict; locale: Locale; actions: Partial<Record<SummaryActionId, ReactNode>> })`: the page builds each real control (`ResumeSubscriptionButton`, `RetryPaymentButton`, `DowngradeButton`, `UpgradeButton lime`, an `<a href="#payment-methods">`/`#your-plan` link styled `.btn`) and passes it in; the component only places them. Test ids `billing-summary`, `billing-summary-pay`, `billing-summary-next`, `billing-summary-card`, `billing-summary-orgs`. The plan name keeps `<span class="text-xl font-bold text-slate-800">` so the existing plan-name probes still match.
- Consumes: `BillingOverview.upcoming`, `DiscountSummary` (Task 1); `OrgFacts`, a TYPE this task adds to `lib/billing-group-view.ts` (`{ onBill: number; max: number | null; placesLeft: number | null; unlimited: boolean; needMoreLine: "none" | "needMore" }`); Task 10 adds the function that fills it. Until then `orgs` is `null` and the "On this bill" fact is hidden when null; Task 10's page test drives the real producer into this consumer.

Rules the tests pin: active with a live subscription is `changePlan` (anchor `#your-plan`) plus `updateCard`; trial without card is `addCard` plus `changePlan` (or plus `downgrade` with no live Stripe subscription); cancelling is `keepPlan` plus `updateCard`; past due with an open invoice is `retryPayment` plus `updateCard`; a paid plan with no live Stripe subscription is `downgrade` (and `restore` first when lapsed); Community is `startTrial` or `goPro` by `trialAvailable` (the lime `UpgradeButton interval="annual"`, labelled `billing.cta.startTrial` or `billing.cta.goPro` only: the price lines live on the Pro card's tiles); `covered` is the empty list. `nextCharge` prints amount first, "Trial ends {date}" with the upcoming figure and the discount percent, "{plan} until {date} then Community" when ending, and falls back to the date alone when `upcoming` is null.

- [ ] **Step 1: Failing tests.** `summaryActions` swept over the viewer/status matrix (anti-vacuity: the sweep reports its row count, 6+ rows per viewer); button counts for the four no-Stripe states equal the existing `e2e/mobile/billing-panel.spec.ts` expectations (lapsed Pro 2, trial without card 2, active 1, past due 1), taken from that spec's own table. `nextCharge`: figures built from fixtures shaped like Task 1's measured preview; the null-`upcoming` case; the trial-no-card case. Component: the four variants render the facts, the covered variant renders who pays and no control, long plan and organisation names carry `min-w-0 truncate` on the whole chain.
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement** the lib, the component, the page mount, `UpgradeButton lime`. Dictionary keys `billing.summary.*` (you pay, next charge, card, none on file, organisations, trial ends, then, until-then-Community, update card, change plan, keep plan, retry payment, add a card, "per month"/"per year" suffix keys `billing.perMo`/`billing.perYr`).
- [ ] **Step 4: Run all touched suites, `tsc`, `i18n:check`; mutate** `summaryActions` (return `["changePlan"]` always) and `nextCharge` (swap amount and list), both fail; restore.
- [ ] **Step 5: Screens** (1280/768/320) for Community, active Pro, trial without card, cancelling, past due, covered.
- [ ] **Step 6: Commit** `feat(billing): summary card with the real action per state`.
- e2e touched: `e2e/billing.spec.ts`, `e2e/payments-hardening.spec.ts`, `e2e/walkthrough/event-pass.spec.ts`, `e2e/enterprise-gate.spec.ts`, `e2e/mobile/billing-panel.spec.ts` all scope to `[data-tour="billing-plan"]`; the anchor now sits on the summary, which holds the plan name and the action buttons, so none changes.

---

### Task 8: Usage meters: five bars on the live page, one Manage credits link

**Files:**
- Create: `lib/billing-usage.ts`, `components/billing-usage-bars.tsx`
- Modify: `server/usecases/entitlement-freeze.ts` (two counters), `server/usecases/clubs.ts` (~73), `server/usecases/teams.ts` (~89) (call the counters), `app/o/[orgSlug]/settings/billing/page.tsx` (the old usage card and the "Manage AI credits" link card are replaced by the bars; `UsageRow` at ~765 is removed with its last caller), four `ui.json`
- Test: `lib/__tests__/billing-usage.test.ts`, `server/usecases/__tests__/entitlement-counts.test.ts` (DB-gated like its siblings), `components/__tests__/billing-usage-bars.test.tsx`, `billing/__tests__/page-*.test.tsx`, `lib/__tests__/credits-route-sides.test.ts` (it classifies every `routes.credits*` link: classify the new one)

**Interfaces:**
- Produces (`entitlement-freeze.ts`): `countClubs(tx: Tx): Promise<number>` and `countTeams(tx: Tx): Promise<number>` (`select count(*)::int from clubs|teams` inside a tenant transaction). They are the ONE count `createClub`/`createTeam` enforce with and the page meters with: a meter and a cap are two faces of one fact, and an agreeing copy is the defect. `createClub` and `createTeam` call them; behaviour identical. Limits come from `getLimit(orgId, "clubs.max" | "teams.max")`.
- Produces (`lib/billing-usage.ts`, pure): `usageRows(args: { competitions; dashboards; members; teams; clubs: { current: number; limit: number | null } }): UsageRow[]`, in that order, with `UsageRow = { key: "competitions" | "dashboards" | "members" | "teams" | "clubs"; current: number; limit: number | null; pct: number | null; tone: "ok" | "near" }` (`limit === null` is unlimited: no fill, label "no limit"; `near` from 90%).
- Produces (`billing-usage-bars.tsx`, server): `BillingUsageBars({ rows, dict, manageCreditsHref }: { rows: UsageRow[]; dict: Dict; manageCreditsHref: string })`, with one "Manage credits" link; the page passes `routes.creditsStream(orgSlug)` (Seazn credits side, owner 12-14). Keys `billing.usage.teams`, `billing.usage.clubs`, `billing.usage.noLimit`, `billing.credits.manage`; the old `billing.credits.link` ("Manage AI credits") is removed once unused.
- Consumes: nothing.

- [ ] **Step 1: Failing tests.** `usageRows`: five rows in order; unlimited has `pct: null`; `0 / 0` is not NaN; 9 of 10 is `near`. Counters: with n clubs and teams in a tenant, `countClubs`/`countTeams` equal n and a second call after a delete equals n-1 (state transition); the existing `createTeam`/`createClub` at-cap refusals stay green. Page harness: five bars render in four locales with the limits the harness's `getLimit` returns (not typed in the test), "Manage credits" points at the Seazn credits route, and a covered guest owner still sees the meters (read-only information).
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement** and mount the bars where the usage card was.
- [ ] **Step 4: Run, PASS, counts; mutate** a counter (`count(*) + 1`) and `usageRows` (`near` at 50%); each fails; restore.
- [ ] **Step 5: Commit** `feat(billing): five usage meters sharing the enforcement counters`.
- e2e touched: `e2e/billing.spec.ts` if it asserts the usage labels (grep `billing.usage` text), the three-bar assumptions anywhere (`rtk grep -a "Team members"`).

---

### Task 9: Your plan: discount line, promo link, localised preview, Community Pro card

**Files:**
- Modify: `components/billing-manage.tsx` (`PromoCodeBox` ~912-986, `ProrationSummary` ~291-389, `renewalLabel` ~277, `fmtDate`, fallbacks at ~410/423/432), `app/o/[orgSlug]/settings/billing/page.tsx` (the old "Current plan" card, now stripped of what Task 7 moved, becomes `<section id="your-plan">` holding the price lines, the interval switcher, Cancel, the discount line, the promo link; the `#upgrade` Pro card restyled), four `ui.json`
- Test: `components/__tests__/proration-summary.test.tsx`, `components/__tests__/billing-promo-box.test.tsx` (new), `billing/__tests__/page-*.test.tsx`

**Interfaces:**
- Changes (`billing-manage.tsx`): `PromoCodeBox({ discount })` becomes `PromoCodeLink()`: ONLY a text link that reveals the code input (no discount display, no Remove button; every string through `useMsg`, the hard-coded English at ~938/947/949 gone: **F1**); `renewalLabel` and `fmtDate` take the locale and read `billing.perMo`/`billing.perYr` and `toLocaleDateString(locale)`: no literal "yr", "mo" or "en-GB" (**F4**); the three fallbacks become dictionary keys; `ProrationSummary` gains the line "Includes your {percent}% first-payment discount" (`billing.proration.includesDiscount`) when Stripe's preview carries a discount (**F4**).
- Page (new keys, four locales): the discount line `billing.discount.lineFirst` ("{percent}% off your first payment, applied to your {date} invoice") when the coupon is `once` or one month, `billing.discount.line` ("{percent}% off, applied to your {date} invoice") otherwise, `billing.discount.lineAmount` ("{amount} off, applied to your {date} invoice") for an amount coupon. It shows only when `overview.discount !== null` AND `overview.upcoming.discountMinor > 0`; the promo link shows only when `overview.discount === null`. `{date}` is the subscription's trial end or period end from the row. No "Remove" button anywhere (the old one is removed with its test).
- Community viewer's `#upgrade` keeps its two plan cards (Community as today, Pro highlighted; the Event Pass is NOT a third card, it is Task 11's section). The Pro card gains the sale pill (`discount.chip` plus `discount.newSubscribers`) and two price tiles, Yearly (the annual `proFirstPaymentLine`, illustratively "$83.84 for your first year, then $128.99/yr") and Monthly (the monthly line), the annual tile keeping `billing.perMoBilledYearly` plus `billing.annualSaves`; with no sale the yearly tile prints the list price with new `billing.perYr`. Every price carries /mo or /yr (**F5**). The tiles' buy buttons stay purple (only the summary's button is lime).
- Consumes: `UpcomingInvoice`, `DiscountSummary` (Task 1), `proFirstPaymentLine` with `months` (Task 3), the summary (Task 7).

- [ ] **Step 1: Failing tests.**
  - **Review Focus 2:** discount present and `upcoming.discountMinor === 0` (spent) shows NO line and the promo link; discount present with `discountMinor > 0` shows the line with the date and no promo link; no discount shows the link; a null `upcoming` shows no line; an amount coupon shows the amount variant.
  - `ProrationSummary` renders the discount line only when the preview says so; `renewalLabel("annual", "es")` has no "yr"; the fallbacks render from the dictionary in four locales and none of the former English literals appears.
  - Page harness: the Community card prints both tiles with `/yr` and `/mo`; with the sale on, the first-payment lines come from `shownPrice` of the seed price.
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement.** Keep Cancel, the interval switcher and the promo link inside `#your-plan`.
- [ ] **Step 4: Run, PASS, counts; mutate** the discount-line predicate (drop the `discountMinor > 0` clause); fails; restore.
- [ ] **Step 5: Screens** at 1280/768/320: Community with the sale on and off, active Pro with a live discount, trial with a discount, a spent discount.
- [ ] **Step 6: Commit** `feat(billing): Your plan section with a truthful discount line and localised preview`.
- e2e touched: `e2e/billing.spec.ts`, `e2e/payments-hardening.spec.ts` (promo box), `e2e/walkthrough/settings-billing-panels.spec.ts` (the promo test at ~626 asserts the box; the link now reveals it: re-scope the click, keep every assertion).

---

### Task 10: Who's on this bill, and the Add-ons tab folded in

**Files:**
- Create: `components/billing-orgs-line.tsx`
- Modify: `lib/billing-group-view.ts` (`orgFacts`, `atCapKey` copy), `app/api/billing/groups/route.ts` (query extracted), new `server/usecases/billing-groups-list.ts` (`listPayerGroups`), `app/o/[orgSlug]/settings/billing/page.tsx`, `app/o/[orgSlug]/settings/add-ons/page.tsx` (now a redirect), `app/o/[orgSlug]/settings/_components/settings-nav.tsx`, `lib/routes.ts`, `lib/breadcrumb-chain.ts`, four `ui.json`, `content/help/billing/{add-ons,groups,add-an-organisation}.md`
- Delete: `server/usecases/add-ons-tab.ts`, `server/usecases/__tests__/add-ons-tab.test.ts`, `app/o/[orgSlug]/settings/add-ons/__tests__/add-ons-page.test.tsx`, `e2e/walkthrough/settings-add-ons-drive.spec.ts` (behaviour that no longer exists), and the `addOns.*` keys nothing renders after this task (`rtk grep -a` each before removing)
- Test: `lib/__tests__/billing-group-view.test.ts`, `app/api/billing/groups/route.test.ts` (query moved, contract identical), `components/__tests__/billing-orgs-line.test.tsx`, `app/o/[orgSlug]/settings/__tests__/settings-nav-everywhere.test.tsx` (drop `"add-ons"` from the route sweep at ~136), `.../payer-billing-access.test.ts` (drop `add-ons/page.tsx` at ~190), `components/__tests__/create-org-form.test.tsx` (still no `/settings/add-ons` href)

**Interfaces:**
- Produces (`billing-groups-list.ts`, server): `listPayerGroups(userId: string): Promise<ViewGroup[]>` (the route's query and its per-group `groupAcceptsOrgs`/`groupOrgLimit`/`rideOutAvailable` resolution moved VERBATIM; the route calls it; response unchanged).
- Produces (`billing-group-view.ts`, pure): `orgFacts(group: ViewGroup | null, planKey: string): OrgFacts` (the `OrgFacts` type Task 7 declared, `{ onBill; max; placesLeft; unlimited; needMoreLine }`): finite cap above 1 gives `onBill`, `max`, `placesLeft = max - onBill` (floor 0) and `needMore`; unlimited cap gives `unlimited`, no line; a solo organisation, no group row, or Community's cap of 1 gives `onBill: 1`, and `needMore` only on a paid plan. `groupView` derives its own `onBill` and `atCap` from `orgFacts`, so the panel, the summary and the line cannot disagree.
- Produces (`billing-orgs-line.tsx`, server): `BillingOrgsLine({ facts, dict })` renders "K places left. Need more than {max}? Contact us" linking `contactHref("more-orgs")` (a plain anchor, as the old page did), or "N organisations", or "Need more organisations? Contact us" per `facts`. Keys `billing.group.placesLeft.one/other`, `billing.group.needMore`, `billing.group.contactUs`, `billing.group.orgsOnBill.one/other`.
- Copy: `billing.group.atCapAddOn` is reworded in all four locales to "...Our team can add extra organisations to this bill: use Contact us below. Each is charged on the same billing cycle as your plan." The old wording named "Settings → Add-ons"; this panel now lives on Plan & Billing itself, so naming that page from inside it would be a dead direction. The test at `billing-group-view.test.ts:~348` ("names the Add-ons tab exactly as each locale's nav labels it") is rewritten to pin that the line points at the Contact link and that the page renders that link whenever `atCapKey` is `atCapAddOn`.
- Page: the section order inside the old single column is the group panel (`id="billing-group"`), the line, then `OperatorConsole` full width; hidden for a covered organisation and where `groupView.hidden`. `routes.addOns(org)` returns `` `${routes.billing(org)}#billing-group` `` (callers are none after the e2e deletion); `/o/<org>/settings/add-ons` redirects there with `permanentRedirect`, keeping the hash. The nav entry, `PackagePlus` import and breadcrumb entry go. The help article keeps its slug (`tips.billing.addons.extra-org` points at it) and is rewritten to say the places and the Contact line live in **Who's on this bill** on **Plan & Billing**.

- [ ] **Step 1: Failing tests.** `orgFacts` over a table (anti-vacuity: row count asserted): cap 5 with 3 on bill, at cap, cap 1 paid, Community cap 1, unlimited, no group row, 0 orgs. **Review Focus 3:** one rendered page (harness) prints the summary's "N of M", the line's "K places left" and the panel's counts from the same `ViewGroup`, and a changed fixture moves all three. **Review Focus 5:** the add-ons route handler returns a permanent redirect to the billing URL with `#billing-group` for a member, a non-member payer and a stranger (the stranger still 404s on the billing page, not on the redirect). `settings-nav` has no `add-ons` entry; the nav-everywhere sweep still covers connect, billing, credits and reports its count.
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement** and move the route query verbatim; the page calls `listPayerGroups(user.id)` only for the payer and takes the group whose `id` equals `sub.id`, passes it to `orgFacts` and into the Task 7 summary model (`orgs`); `rtk grep -a -rn getAddOnsTab src` first and delete `add-ons-tab.ts` only if the page was its last caller; delete the other listed files.
- [ ] **Step 4: Run, PASS; mutate** `orgFacts` (`placesLeft = max` instead of `max - onBill`); fails; restore. `rtk grep -a -rn "add-ons\|addOns" src e2e content` and read every hit.
- [ ] **Step 5: Screens** 1280/768/320: Community solo (section hidden), Pro with 2 of 5, full bill, unlimited, operator payer, covered guest.
- [ ] **Step 6: Commit** `feat(billing): Who's on this bill with one organisation authority; Add-ons tab folded in and redirected`.
- e2e touched: `e2e/billing-groups.spec.ts`, `e2e/billing-groups-journey.spec.ts` (assert the at-cap line by its clause: update to the new clause), `e2e/walkthrough/settings-billing-panels.spec.ts`.

---

### Task 11: Event Pass section: Community ticket, Pro pitch from `plan_entitlements`

**Files:**
- Create: `lib/billing-pass-pitch.ts`, `components/billing-pass-section.tsx`
- Modify: `components/billing-pass-offer.tsx` (gains `lead`), `app/o/[orgSlug]/settings/billing/page.tsx`, four `ui.json`
- Test: `lib/__tests__/billing-pass-pitch.test.ts`, `components/__tests__/billing-pass-section.test.tsx`, `components/__tests__/billing-pass-offer.test.tsx`, `billing/__tests__/page-pass-sale.test.tsx`

**Interfaces:**
- Produces (`lib/billing-pass-pitch.ts`, pure): `passPitchAxes(matrix: MatrixData, passKey: string, planKey: string): PitchAxis[]` where `PitchAxis` is one of `{ id: "size"; divisions: number; entrants: number | null }`, `{ id: "courts"; n: number }`, `{ id: "ownChannel" }`, `{ id: "fee"; bps: number }`, in that order, each present ONLY where the pass beats the plan on `intIsBetter` / pass `true` and plan not `true` (the same comparators as `passBeatsPlan`; `size` when either `divisions.per_competition.max` or `entrants.per_division.max` is better, carrying the PASS's own two figures; courts `streaming.courts_at_once.max`; `streaming.own_channel_free`; fee `registration.fee_bps`, lower is better). AI credits are never an axis. `passTicketLines(matrix, passKey): { size; ownChannel: boolean; credits: number | null }` for the Community ticket (credits from `streaming.credits.monthly` on the pass, one-off).
- Produces (`billing-pass-section.tsx`, server): `BillingPassSection({ purchases, offer, dict, locale })` renders past purchases first (`BillingPassPurchases`, unchanged), then, when `offer` is set, either the ticket (`kind: "ticket"`: size line "15 divisions x 128 teams or players", the own-channel line highlighted, "+10 Seazn credits, one-time") or the pitch (`kind: "pitch"`: lead "Bigger event coming up? Add a pass to one competition: {list}." with `Intl.ListFormat(locale)` joining the axis fragments, each from keys `billing.pitch.size`, `.sizeFormatMax`, `.courts`, `.ownChannel`, `.fee`), the button label `billing.pitch.cta` = "Add a pass · {price}" (price via `inlineSalePrice`), and the existing candidate rows (`BillingPassOffer`, `data-pass-offer` kept) each linking `routes.competitionUpgrade`.
- Gating, in the page: `offer` is set when `isOwner && !isGuestOwner && onSale("event_pass")` and (the resolver's plan is Community: ticket, or paid with `passPitchAxes(...).length > 0`: pitch). A covered organisation sees past purchases and no offer (the local rows are the org's own; the spec hides the offer). No candidates (no competition to buy for) renders no card, the empty case `BillingPassOffer` already honours.

- [ ] **Step 1: Failing tests.** `passPitchAxes` on a matrix fixture shaped like `plan_entitlements` where the expected axes come from the fixture's own cells (divisions 15 vs 10, entrants 128 vs 64, courts 8 vs 4, own channel true vs false, fee 250 vs 300 gives all four); then four mutated fixtures, each removing exactly one advantage, expect exactly that axis gone and the other three kept (**the pitch derives, never types**); all advantages gone gives `[]` and the section renders no pitch; a `null` entrants cell yields `entrants: null` and the format-maximum phrase; fee equal or higher than Pro's drops `fee`. Component: Community gets the ticket with the three lines and no pitch sentence; Pro gets the pitch whose rendered list contains the numbers of the fixture; a covered owner gets purchases only; list formatting checked in `en` and `es` (the joiner differs: "and" vs "y").
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement.** Move the page's `passOfferable`/`passCandidates`/`passSale` block into the new gating without changing the query.
- [ ] **Step 4: Run, PASS; mutate** `intIsBetter` use for fee (treat higher as better); the fee fixture fails; restore.
- [ ] **Step 5: Screens** 1280/768/320: Community ticket, Pro pitch with competitions, Pro pitch with none, covered.
- [ ] **Step 6: Commit** `feat(billing): Event Pass section with a Community ticket and a Pro pitch derived from the plan table`.
- e2e touched: `e2e/walkthrough/event-pass.spec.ts`, `e2e/billing.spec.ts` (the offer), `e2e/mobile/` pass offer overflow checks if any (grep `data-pass-offer`).

---

### Task 12: /pricing: Pro viewer's pass pitch, annual headline "/yr", the "two months free" line kept

**Files:**
- Modify: `lib/pass-cta.ts` (`included` removed), `app/[lang]/(marketing)/pricing/page.tsx` (~329-331, ~577-630), `components/pro-price-card.tsx` (~119-148), `marketing.json` x4 (`pricing.pass.included` removed), `lib/__tests__/pricing-cards.test.ts`/`dictionary-copy-truth.test.ts` pins for the removed and added keys
- Test: `lib/__tests__/pass-cta.test.ts`, `app/[lang]/(marketing)/pricing/__tests__/pricing-page.test.tsx`, `.../pricing-on-sale.test.tsx`, `components/__tests__/pro-price-card*.test.tsx`

**Interfaces:**
- Consumes: `passPitchAxes` (Task 11; the pricing page loads the same `matrix`).
- Changes: `PassCtaVariant = "signup" | "console"` (a paid signed-in viewer takes `console` too, the hand-off to `/dashboard` where each competition offers its pass); the paid column shows the pitch sentence, read from the `billing.pitch.*` keys of the `ui` dictionary the page already loads (one set of keys, no marketing twins), when `passPitchAxes(matrix, offeredRung.key, "pro").length > 0`, else just the ticket facts; the false `pricing.pass.included` ("would sit dormant") is deleted in four locales.
- Pro price card on sale: the annual headline reads `{price}/yr` (the sale price node plus a `/yr` suffix; `pricing.pro.per` stays `/month` for the monthly headline), and the `{perMonth}/month billed yearly ... more than two months free` line (`labels.annualBilled` plus `annualSaving`) renders alongside the sale line instead of being replaced by it.

- [ ] **Step 1: Failing tests.** `passCtaVariant({ signedIn: true, paidPlan: true })` is `console` (rewrite the existing `included` expectation: that behaviour is removed, assert only the replacement). Page render as a signed-in Pro viewer: no `data-pass-column-cta="included"`, a `console` CTA present, the pitch present when the fixture matrix has an advantage and absent when none. Pro card with a sale: annual headline contains `/yr`; both `data-pro-sale-line` and `data-pro-annual-saving` present (**Every price carries /mo or /yr**; the monthly headline carries its suffix in the same test).
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement.** Marketing pages keep the house design; screen `/pricing` as Pro, Community and signed-out at 1280/768/320.
- [ ] **Step 4: Run, PASS, `i18n:check`; mutate** the annual suffix (drop `/yr`); fails; restore.
- [ ] **Step 5: Commit** `fix(pricing): the Pro viewer's pass pitch replaces the false "dormant" note; annual sale headline says /yr`.
- e2e touched: `e2e/pricing*.spec.ts` (grep `data-pass-column-cta`, `pricing.pass.included` text), marketing mobile specs.

---

### Task 13: Account dropdown gets "Plan & Billing"

**Files:**
- Modify: `lib/account-menu.ts` (`billingHref`), `components/account-menu.tsx` (item after Organisation settings), `components/nav.tsx` (~110 label), four `ui.json` (reuse `payments.planBilling`, the tab's own label key, so the two cannot drift)
- Test: `components/__tests__/account-menu.test.tsx`, `components/__tests__/nav-account-menu.test.tsx`, `lib/__tests__/account-menu.test.ts` (create if absent)

**Interfaces:**
- Produces: `AccountMenuModel.billingHref: string | null` = `routes.billing(current.slug)` when a current org exists, else `null`; `AccountMenuLabels.planBilling: string`. The item is `data-testid="account-menu-billing"`, a `Link` with `role="menuitem"` directly under `account-menu-settings`, icon `CreditCard`.
- Rule: visible to every member of the current organisation: the Plan & Billing tab and `requireBillingPage` admit every member and a non-member payer gets the page by URL, and "Organisation settings" has no role filter either, so the dropdown follows the tab's rule exactly.

- [ ] **Step 1: Failing tests.** The panel renders items in the order orgs, new org, Organisation settings, Plan & Billing, Account, Player home; with no orgs there is no billing item (the empty case, matching `settingsHref`); its `href` equals `routes.billing(slug)` of the CURRENT org after the current org changes (second call); a viewer-role org still shows it; labels come from `payments.planBilling` in four locales (checked by reading each dictionary).
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run, PASS; mutate** (`billingHref: null` always); fails; restore.
- [ ] **Step 5: Screens** of the open menu at 1280 and 320 (bottom sheet).
- [ ] **Step 6: Commit** `feat(nav): Plan & Billing in the account dropdown`.
- e2e: Task 16 asserts click-through.

---

### Task 14: Page assembly: two columns, payment and invoices, section split

**Files:**
- Create: `app/o/[orgSlug]/settings/billing/_sections/{your-plan,whos-on-bill,payment-invoices,event-pass}.tsx` (verbatim moves of what Tasks 7-11 mounted, props named below)
- Modify: `app/o/[orgSlug]/settings/billing/page.tsx`, `components/billing-invoice-list.tsx`
- Test: `billing/__tests__/page-viewers.test.tsx` (new), the four existing `page-*.test.tsx`, `components/__tests__/billing-invoice-list.test.tsx`

**Interfaces:**
- `InvoiceList` gains `initialCount?: number` (default: all, so the past-invoices use and the existing test are unchanged); with a count, the rest sit behind a native `<details data-testid="invoices-all">` expander "All invoices ({n})" (key `billing.invoices.all`). The payer's list passes `initialCount={3}`.
- Section props (each a server component taking already-fetched data, no fetching inside): `YourPlanSection(props: { viewer; sub; overview; dict; locale; usage: UsageRow[]; ...Task 9 props })`, `WhosOnBillSection(props: { subscriptionId; userId; communityFeeBps; facts: OrgFacts; showOperator; operator; ... })`, `PaymentInvoicesSection(props: { overview; status; pastInvoices; isPayer; dict; locale })`, `EventPassSection(props: Task 11's)`.
- Layout: below the summary, `<div className="grid gap-6 md:grid-cols-2 md:items-start">` holding two column wrappers (`flex flex-col gap-6`): left Your plan then Who's on this bill; right Payment and invoices then Event Pass. DOM order is plan, bill, payment, pass, which is exactly the phone order: one DOM. Payment and invoices holds the card (`id="payment-methods"`), billing details, invoices (3 plus expander), the former payer's "Your past invoices" with its note, and the Stripe lockup; hidden for a covered organisation; the covered viewer's column collapses without an empty hole (an empty wrapper renders nothing).
- The `viaPayer` non-member keeps `showNav={false}`, no rail.

- [ ] **Step 1: Failing tests.** **Review Focus 1:** `page-viewers.test.tsx` renders the real page (the harness style of `page-fee-unread.test.tsx`, every module mocked except the dictionary, the formatter and the section components) for payer-Pro, Community owner, covered guest owner and viaPayer-non-member, and asserts the control set by test id/anchor: the payer has summary actions, `#payment-methods`, `#billing-group`, plan controls; Community has `#upgrade` and the lime button and no card section; the covered guest has none of `#payment-methods`, `#upgrade`, invoices, plan buttons, offer; the viaPayer has no `settings-rail`. Counts reported, any zero fails. DOM order: the four section ids appear in plan, bill, payment, pass order. Invoice list: 5 invoices with `initialCount: 3` renders 3 visible rows plus the expander holding 2 (expected from the fixture's length); `initialCount` absent renders all.
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement** the verbatim moves and the wrapper; keep every anchor id and `TrackOnMount`; keep the checkout-complete banner and `IncomingTransferOffers` above the title block as today.
- [ ] **Step 4: Control-set diff** (spec §8): list every `button`, `a[href]`, `[id]`, `[data-testid]` from the OLD page's render and the NEW one for the four viewers, in the vitest harness (not Playwright), rendering the OLD page from a scratch copy (`git show origin/main:<path>/page.tsx` written beside the new one as `page.old.tsx`, imports unchanged, deleted before the commit); every old control is present after, apart from the Add-ons nav entry and the old credits link card (replaced by "Manage credits"). Save the diff to the scratchpad and paste the counts into the PR body.
- [ ] **Step 5: Run, PASS; mutate** (render the payment section for the covered viewer); fails; restore.
- [ ] **Step 6: Screens** 1280/768/320 per viewer plus past-due and trial-without-card, no horizontal scroll, a 43-character organisation name.
- [ ] **Step 7: Commit** `feat(billing): two-column page assembly and section split`.

---

### Task 15: A billing API error never shows raw text

**Files:**
- Create: `lib/billing-error.ts`
- Modify: `components/billing-manage.tsx` (the 13 `setError(data.error ?? "<English>")` sites at ~86, 194, 240, 410, 423, 561, 590, 620, 762, 816, 829, 924, 938), `components/billing-actions.tsx` (`UpgradeButton` renders `result.error`, `DowngradeButton` prefers `data.error` at ~111), `components/billing-group-panel.tsx` (~263, 274, 352, 439 prefer `res.error` over their localised fallback), four `ui.json`
- Test: `lib/__tests__/billing-error.test.ts`, `components/__tests__/billing-manage-errors.test.tsx`

**Interfaces:**
- Produces: `billingErrorKey(res: { status: number | null; code?: string | null }, fallback: MessageKey): MessageKey`: `409 not_on_sale` gives the existing on-sale key; a Stripe card decline code the routes already forward keeps `billing.cardDeclined`; `401` and `403` give `billing.error.signedOut`/`billing.error.forbidden`; any other status gives the caller's own `fallback` (each site's localised "Could not preview the change" etc., new keys `billing.error.*`). `data.error` is never rendered; it goes to `console.warn` only. Modeled on `passCheckoutErrorKey` (`lib/pass-ladder.ts`).
- Each site becomes `setError(msg(billingErrorKey(res, "billing.error.<site>")))`; the 13 English literals become dictionary keys in four locales, and the checkout, downgrade and group-panel sites pass their existing localised fallbacks (`billing.downgrade.genericError`, `billing.group.error`) so nothing new is invented there. `UpgradeButton`'s mapping reuses `passCheckoutErrorKey`'s shape for the plan checkout.
- Server: `handler` is NOT changed (it serves the whole API); raw text stays in the log and Sentry that already receive it.

- [ ] **Step 1: Failing tests.** `billingErrorKey` over the (status, code) table with a count; a raw Stripe-shaped body (`{ ok: false, error: "No such coupon: 'x'" }`, 502) renders the site's localised fallback and the raw string appears nowhere in the markup, in four locales (**F6**). The positive pair: `409 not_on_sale` renders its specific sentence.
- [ ] **Step 2: Run, confirm FAIL.**
- [ ] **Step 3: Implement**; `rtk grep -a "data.error" src/components/billing-*.tsx` returns no render of it afterwards (read the hits).
- [ ] **Step 4: Run, PASS, `i18n:check`; mutate** (return `res.error` for the default branch); fails; restore.
- [ ] **Step 5: Commit** `fix(billing): billing API errors always show localised copy`.
- e2e touched: `e2e/walkthrough/settings-billing-panels.spec.ts` (refusal sentences at ~626), `e2e/payments-hardening.spec.ts`.

---

### Task 16: e2e: the redesigned page per viewer state at seven widths, dropdown, existing specs re-scoped

**Files:**
- Create: `e2e/mobile/billing-page.spec.ts`
- Modify: `e2e/billing-states.spec.ts` (trial ending with no card), `e2e/billing.spec.ts`, `e2e/payments-hardening.spec.ts`, `e2e/enterprise-gate.spec.ts`, `e2e/mobile/billing-panel.spec.ts`, `e2e/walkthrough/settings-billing-panels.spec.ts`, `e2e/walkthrough/event-pass.spec.ts`, `e2e/billing-groups.spec.ts`, `e2e/billing-groups-journey.spec.ts`
- Do NOT run Playwright. Write the specs, `tsc` them, list them in the PR body; the orchestrator dispatches CI per spec set.

**Interfaces:** consumes the test ids from Tasks 7-14; fixtures `setOrgSubscriptionSql`, `splitOrgIntoOwnGroupSql`, `releaseSeededOrgSql` from `e2e/helpers.ts`; the covered-guest fixture the existing billing-groups specs already seed (`rtk grep -a "guest" e2e/billing-groups*.spec.ts`). `e2e/mobile/*.spec.ts` runs at all seven widths; the file is not `serial` (no shared module state), each test cleans its org in `finally`.

- [ ] **Step 1: Write `billing-page.spec.ts`.** Per viewer state (Community, active Pro without Stripe, trial without card, cancelling, past due, covered guest): the summary shows the state's facts and its action by test id; at the page level no horizontal scroll (`expectNoHorizontalScroll`); the four section anchors exist in plan, bill, payment, pass order; at `md` and above the sections sit in two columns (bounding boxes: plan and bill share x, payment and pass share the other x), below `md` one column; every `.btn` of the summary lies inside the card (the existing panel spec's measurement). Anti-vacuity: each loop asserts its iteration count.
- [ ] **Step 2: Dropdown test.** Open the account menu, click `account-menu-billing`, expect URL `/settings/billing` and the Plan & Billing tab `aria-current="page"`; at 320 the bottom-sheet row is tappable (`elementFromPoint` hit-test).
- [ ] **Step 3: F7.** In `billing-states.spec.ts`, a `trialing` org with `trial_end` in the past and no card shows the lapsed-trial note with its date, `Subscribe to restore`/Downgrade actions and no negative days; the live trial without card shows "Trial ends {date}" and an Add a card action.
- [ ] **Step 4: Re-scope, never weaken.** Update the specs above only where an assertion pointed at a container that moved (plan card to summary or `#your-plan`, the add-ons clause, the promo box now opened by its link); read each with `rtk grep -a` and list the changed assertions in the PR body.
- [ ] **Step 5: `tsc` the e2e project files; commit** `test(e2e): billing page per viewer state at seven widths, dropdown item, trial end without card`.

---

### Task 17: docs-follow-product sweep and the scoped final check

**Files:** Load `.claude/skills/docs-follow-product/SKILL.md` first. Modify: `content/help/billing/*.md` (plans: **Current plan** and **Usage** sentences, the five usage rows, Manage credits; change-plan; groups: "**Plan & Billing**, **Credits** and **Add-ons**" at ~44; add-ons; add-an-organisation; credits.md only where it names the page), `content/help/scheduling/...` only if a grep finds a Pro "first payment" claim, blog posts and marketing copy that name the Add-ons tab or the Pro discount length, `lib/__tests__/help-billing-ui-quotes.test.ts` and its quote list.

- [ ] **Step 1: Sweep by behaviour, not filename.** `rtk grep -a -rn -i` for "Add-ons", "Settings -> Add", "Current plan", "first payment", "first month", "Usage", "Manage AI credits", "dormant", "included" across `content/help`, `content/blog`, marketing dictionaries; read each hit; change only what the change made false.
- [ ] **Step 2: Update pins** (`help-billing-ui-quotes.test.ts` quotes the new labels, `help-discount-sale-copy.test.ts`, copy-truth where it pins the sentences) and run exactly those tests.
- [ ] **Step 3: PR body** carries: the control-set diff counts (Task 14), the e2e spec list for CI (all of Task 16's plus every spec named under a task), the sandbox proofs (Tasks 1 and 3), the screens' scratchpad paths, the residual named in Task 4, and a "Found, not fixed" section.
- [ ] **Step 4: Final scoped run.** Union of every test path named in Tasks 1-15, JSON reporter, counts recorded; `tsc` on the touched set; `eslint` from `apps/web`; `i18n:check`. No full suite.
- [ ] **Step 5: Commit** `docs(help): Plan & Billing redesign and the Pro sale length`.

---

## Spec coverage

| Spec item | Task |
|---|---|
| 2.2 summary, upcoming invoice, one real action per state | 1, 7 |
| 2.3 Your plan: 5 bars, Manage credits (8); discount line, promo link (9) | 8, 9 |
| 2.4 Community Pro card, every price /mo or /yr | 9 |
| 2.5 Who's on this bill, one authority | 10 |
| 2.6 Payment and invoices (3 + expander), two-column order | 14 |
| 2.7 Event Pass ticket and Pro pitch from `plan_entitlements` | 11 |
| 2.8 Preview discount line, localised renewal label | 9 |
| 3 Add-ons removal, redirect, copy (10); dropdown item (13) | 10, 13 |
| 4 /pricing Pro pitch, annual /yr, kept line | 12 |
| 5 Sale months | 2, 3 |
| 6.1 and 6.3 sale cache and dead coupon (4); 6.2 layout percent (5); 6.4 and 6.5 key gate, kit posts (6) | 4, 5, 6 |
| 7 F1 (9), F2 (7), F3 (3: every N-aware first-payment sentence ends with the return to the list price; Stripe's own checkout text is untouched), F4 (9), F5 (9, 12), F6 (15), F7 (16) | as listed |
| 9 tests, dropdown, seven widths, docs follow | 16, 17 |
