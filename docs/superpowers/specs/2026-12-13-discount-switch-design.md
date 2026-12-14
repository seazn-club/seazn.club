# Discount switch: staff-set automatic discounts, and affiliate pay on every product

Status: design, decisions by the owner on 2026-12-13 (incl. builder-check answers: Pro one-month coupon, never-had-Pro eligibility, AI packs reported). Badge mockups approved:
`~/seazn-artifacts/2026-12-13_discount-switch-badges_dsw1301/index.html` (local sign-off page, option A).
Ships as its own PR straight after plan-limits PR 4 (#1400), in the same prod release.

**Owner change, 2026-12-14 (relayed by the coordinator): the control goes on the EXISTING `/admin/settings` page** (staging:
https://stg.seazn.club/admin/settings) as a Discounts section, not on a new /admin Discounts page. No new page, no nav entry.
It reuses that page's `platform_settings` edit and staff-log pattern. Plan: `docs/superpowers/plans/2026-12-14-discount-switch.md`.

## Why

The owner wants to run a sale without touching code or Stripe. Example: put the Event Pass or Seazn credit
packs at X% off for a promotion, such as making online chess cheaper for a while, and switch it off later.
Buyers should not need a code: the price they see is the price they pay.

## Goals (owner decisions, 12-13)

1. **Products.** One switch for each of: **Seazn credit packs** (one switch covers all pack sizes), the **Pro
   subscription** (monthly and yearly), and the **Event Pass**. AI credit packs get no switch.
2. **The discount.** X% off the money price. Each switch has its own percentage and its own on/off.
3. **Automatic.** While a product's switch is on, every new checkout for it gets the discount. There is no
   customer code, because the server attaches the discount to the checkout.
4. **Pro.** The discount is on the first payment only, and only for organisations that have **never had Pro**
   (owner, 12-13). Existing subscriptions, renewals and returning (lapsed) customers pay full price.
5. **Duration.** A switch stays on until staff switch it off. There is no end date.
6. **Audit.** Every change (on, off, or a new %) is recorded in the staff log with who made it and when.
7. **Affiliates.** Pay the 40% commission on Event Pass, Seazn credit pack **and AI credit pack** payments too
   (owner, 12-13). Today only Pro
   payments are reported, yet the affiliate page promises "every payment". The commission is on what the
   customer actually paid, after the discount.

## Non-goals and anti-goals

- No customer-entered codes for these products while a switch is on, and no stacking. Stripe allows a code box
  or an automatic discount on a checkout, never both. Switch off ⇒ the code box comes back exactly as today.
- No change to list prices, to `config/stripe-plans.json` or to Stripe Price objects. The drift guards keep
  comparing Price objects, which a discount never touches.
- No scheduling, end dates, per-org targeting, per-currency percentages or fixed-amount discounts.
- **Anti-goal: a shown price that differs from the charged price.** Every surface that shows a price for a
  switched product shows the discounted price, from the same setting the checkout reads.
- **Anti-goal: a free product.** The percentage is a whole number from 5 to 90. 100% would give credits away,
  and those sales would drop out of the paid-sales report.

## Approaches (owner picked A)

- **A: one Discounts section on the existing /admin/settings page, with a % and a switch per product. The server creates
  and attaches the Stripe coupon.** Staff never touch Stripe. One place, and it cannot be configured wrong. It reuses the
  existing settings page pattern, the staff log and `lib/coupons.ts`. **Picked** (placement changed 2026-12-14, see the top).
- B: staff build coupons on the existing Coupons page, and each switch picks one. It is more flexible, but a
  coupon of the wrong kind (a fixed amount, or `forever`) slips through, and staff work in two places.
- C: lower the prices during a sale. Rejected: it trips the drift guards, and "first payment only" is
  impossible for a subscription.

## What exists today (re-pin before building; the tree moves)

- Checkout sessions: Seazn credit packs `lib/relay-checkout.ts` (`createRelayCheckout`), Event Pass
  `lib/billing.ts` `buildPassCheckoutParams` (route `api/billing/pass-checkout`), and Pro `lib/billing.ts` ~97
  (route `api/billing/checkout`). All set `allow_promotion_codes: true`; none sets `discounts`. Tests pin that
  `discounts` is absent on the Pro checkout. Checkout is embedded in our sheet, and Stripe draws the discount
  line itself.
- Grants accept `paid` and `no_payment_required` and read no amount. The pass limb matches price ids, and a
  discount does not move the price id.
- Refunds and disputes key on Stripe's full-refund flag and the payment intent, so they always use the amount
  actually paid.
- Buyer-facing prices come from static config through `lib/currency.ts` (`proPrice`, `passPrice`,
  `creditPackOptions`, `formatMinor`), `lib/stream-credit-packs.ts`, `lib/pass-ladder.ts` and
  `lib/pricing-cards.ts`.
- Surfaces:
  - pricing page;
  - `components/pass-upgrade.tsx`;
  - the competition upgrade page;
  - `components/buy-stream-credits.tsx`;
  - `components/upgrade-gate.tsx` ("from $X");
  - Plan & Billing.
- /admin pattern:
  - a server page;
  - a client `fetch`;
  - an API route guarded by `requireSuperadmin`;
  - `logStaffAction` into `staff_audit_log`.

  Example: `app/admin/settings` with `api/admin/settings`. Stored in `platform_settings` (key text, value jsonb,
  Redis-cached, cache cleared on write).
- Affiliates:
  - `server/usecases/billing-events/invoices.ts` `reportRevshareSale` reports Pro invoices only
    (`subscription_create` and `subscription_cycle`);
  - the amount reported is min(`amount_paid`, `total_excluding_tax`);
  - the referral is the ref code frozen on the paying group's `subscriptions.revshare_ref_code`;
  - every group has that row, Community included;
  - `lib/revshare.ts` `reportSale` is best-effort, a no-op while disabled, and skips zero amounts.

## Design

### Settings and the Stripe coupon
- **Storage.** One `platform_settings` key per product: `discount.stream_credit_packs`, `discount.pro` and
  `discount.event_pass`. The value is `{ percent, on, couponId, changedAt, changedBy }`. A missing key means
  off. *(My call: this reuses the cached settings store, so no new table is needed.)*
- **Coupon.** Switching on, or saving a new % while on, creates a new Stripe coupon through `lib/coupons.ts`
  with:
  - `percent_off` = the percentage; for packs and the pass `duration: "once"`; for Pro `duration: "repeating", duration_in_months: 1` (see Checkout);
  - `applies_to.products` = that product's Stripe product id(s), so the coupon can never discount anything
    else;
  - a name such as "Seazn sale 50%: Event Pass".

  Its id is stored. The previous coupon is left in Stripe, because a checkout opened a second earlier may still
  carry it. Switching off clears the setting's `on` flag only.
- **Failure.** If the Stripe call fails, the setting is not changed and staff see the error. A switch is never
  "on" without a coupon id.

### Checkout
- Each of the three checkout builders reads its product's setting. When on, it sets
  `discounts: [{ coupon: couponId }]` and omits `allow_promotion_codes`. When off, it is byte-for-byte today's
  params.
- **Pro (owner, 12-13: option A).** Every first-time Pro buyer starts on the 14-day no-card trial, so Stripe's first
  Pro invoice is the $0 trial invoice and a `once` coupon would be spent on it. Pro therefore uses a coupon that lasts
  **one month from signup** (`repeating`, 1 month), set on the session (never in `subscription_data`): it covers the $0
  trial invoice and the first paid invoice on day 14, and ends before the second payment.
  The builder **proves in the Stripe sandbox**, before building Pro surfaces, that exactly ONE paid invoice is discounted
  for: monthly with trial, yearly with trial, monthly without trial (`trial_used_at` set) and yearly without trial — the
  no-trial monthly case is the boundary (renewal at exactly one month). If any case discounts zero or two paid invoices,
  **stop and bring it back to the owner** (fallbacks: no trial while a sale is on, or Pro dropped from this PR).
- **Eligibility (Pro).** Only a billing group that has never had Pro gets the discount: no `trial_used_at` and no prior
  Stripe subscription on the group. The checkout re-checks this server-side; the shown price follows the same rule, so a
  signed-in returning customer sees the normal price, and the public pricing page labels the Pro discount "for new
  subscribers". Renewals, portal plan changes and `applyPromoCode` on existing subscriptions are untouched.

### What buyers see (approved option A)
- The old price struck through, the new price beside it, and a small "50% off" chip.
- Pro yearly leads with the first-year price: "$64.49 for your first year, then $128.99/yr". Monthly:
  "$7.49 for your first month, then $14.99/mo". Both say "after your trial" where the card offers the trial.
- Seazn credit packs show no price on /pricing today, so their discount shows only inside the app: the buy
  sheet and per-match prices.
- **One function** computes the shown amount: discount = price × percent rounded to the minor unit (half up), and the buyer pays price − discount (so 1499 at 50% shows 749). *(My call; it matches the approved mockups.)*
  Every surface uses it. The builder confirms with one sandbox checkout per currency that Stripe charges the
  same minor amount. If Stripe rounds differently, the function follows Stripe.
- Settings changes must reach cached pages: revalidate the pricing page and any cached price read when a
  switch changes.
- All new strings go in the 4 locales.

### /admin/settings → Discounts section (desktop only, 1280)
- A section on the existing Platform settings page, under the entry-fee card, in the same card style. One row per
  product: product, %, switch, "on since <date> by <staff>", and the last 3 changes from the staff log.
- Switching on, or saving a new % while on, asks for confirmation: "Every new checkout for <product> gets X% off
  until you switch it off." The % may be edited while on, with that confirmation.
- Superadmin only, as the rest of the page: a support-role staff member sees the rows read-only, and the route refuses
  the write. Each change is written to `logStaffAction` (target type "platform", with the product, old and new %, and
  on/off), exactly as the entry-fee write is.
- No new page, route or nav entry. The write goes through the page's existing `/api/admin/settings` route.

### Affiliates
- **Report Event Pass, Seazn credit pack and AI credit pack payments to Revshare** on checkout completion (`payment_status` =
  paid):
  - ref code: the paying group's `subscriptions.revshare_ref_code`;
  - amount: excluding tax and after any discount, so `amount_total` minus `total_details.amount_tax`, never
    above `amount_total`;
  - transaction id: the checkout session id;
  - customer id: the session's Stripe customer; if none (a first one-time payment creates no customer), the paying group's stored Stripe customer id; if the group has none, the group id. *(My call: a referred first purchase must not silently earn nothing.)* The ref code owner is the org's current billing group, as for Pro;
  - same best-effort and no-op rules (`reportSale` owns them);
  - a replayed webhook reports nothing new (Revshare ignores a repeated transaction id).
- The 24-month window is configured in the Revshare dashboard, not in this repo. **Staff check, before
  release, that the program counts one-off sales against the customer's first 24 months.** If it cannot, say
  so in the PR rather than building a window here.
- The affiliate page copy stays: it now matches the product.

## Tests owed (house rules: TEST-STRATEGY.md)
- Checkout builders, for each product × {off, on}:
  - off ⇒ today's params exactly (`allow_promotion_codes` true, no `discounts`);
  - on ⇒ `discounts` carries the stored coupon and the code box is absent;
  - a mutation that leaves the code box on reds.
- The shown-price function per currency, with a case where rounding matters (₹, and an odd minor amount). The
  expected values come from the rulebook rule, not from the function.
- /admin/settings API (the Discounts section's write):
  - one happy-path test: on, then a new %, then off;
  - each step writes the staff log; on and a new % each create exactly one coupon, off creates none;
  - a Stripe failure leaves the setting unchanged;
  - 4 and 91 are refused.
- Affiliates:
  - a pass checkout and a pack checkout each report once, at the ex-tax discounted amount, under the group's
    ref code;
  - no ref code ⇒ nothing reported;
  - a replay ⇒ no second report;
  - a Pro subscription is still reported only from invoices, never twice.
- Sandbox proof: one discounted checkout per product, including Pro after a trial, and the amount charged
  matches the shown price.
- e2e:
  - pricing page and buy sheet show the chip and struck price when on, and nothing when off;
  - one /admin happy path at 1280;
  - screens at 320, 768 and 1280 for buyer surfaces.
- Smoke: a suite that switches a product on in the smoke environment, opens a checkout, sees the discount
  line, then switches off.

## Left to the builder
- Exact component boundaries for the price display, and how the setting reaches client components.
- Where the shared "active discounts" read lives, and its caching.
- Help wording: a line in the billing help pages that a sale may apply automatically and the price shown is
  the price paid. Use tokens; there is no typed percentage.
