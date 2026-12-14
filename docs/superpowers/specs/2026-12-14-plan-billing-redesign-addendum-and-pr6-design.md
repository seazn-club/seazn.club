# Plan & Billing redesign — addendum (2026-12-14) + plan-limits PR 6

Status: APPROVED by the owner 2026-12-14. The owner said "build" on the r2 mockups. Rulings are quoted in chat and logged in
`.superpowers/sdd/billing-redesign-pr6/reassess-2026-12-14.md`.

This addendum amends `2026-11-23-plan-billing-page-redesign-design.md`. That spec was approved on 2026-11-23 and is
committed alongside this one. The base spec still governs where this file is silent. Where the two disagree, this file
wins: the page changed after 11-23 (Event Pass, Seazn credits, extra organisation places, the discount switch and
Enterprise's retirement all landed since).

Mockups of record: `~/seazn-artifacts/2026-12-14_billing-redesign-r2_3c845795/index.html`. The generator is in `src/`
beside it. Mocks fix the LAYOUT; the build uses the house theme. The figures in them are illustrative.

## 1. Intent

A payer opens Plan & Billing and sees, without scrolling on a phone, four things:
- what they pay;
- the next charge (amount AND date);
- the card;
- how many organisations are on the bill.

Every control they have today is still there, in a place that matches its state.

The same PR closes the plan-limits PR 6 money defects and the 2026-12-14 local billing walk findings. The owner asked for
one PR.

## 2. Layout (amends base §5)

### 2.1 Order

1. Banners.
2. Title and settings nav.
3. **Summary card.**
4. Four sections. From `md` they sit in two columns that fill top to bottom: left is Your plan, then Who's on this bill;
   right is Payment and invoices, then Event Pass. A phone shows the same DOM order in one column, never a second tree.

### 2.2 Summary card

- **Top line:** plan, status chip, cadence.
- **Facts:** You pay / Next charge / Card / "N of M organisations".
- **Next charge, amount first:** "$22.48 on Dec 28, 2026".
  - Trial: "Trial ends Dec 28 · then $9.74 (35% off your first payment), then $14.99/mo".
  - Cancelled: "Pro until Dec 7, 2027 — then Community".
- **The upcoming amount comes from Stripe's upcoming invoice,** exposed on BillingOverview. It is never computed in the
  client.
- **The ONE action the state needs is the real control** in the card:
  - Change plan (active);
  - Keep Pro (cancelled);
  - Retry payment (failed);
  - Add a card (no card);
  - Downgrade (Pro with no card subscription);
  - Start free trial (Community, lime).
- Cancel subscription and Switch to yearly stay in Your plan.
- A covered organisation (billed by another organisation's payer) sees who pays and no action. It keeps "Your past invoices" (§2.6) and its past pass purchases (§2.7).

### 2.3 Your plan

- Price lines, the interval switch and Cancel.
- 5 usage bars: competitions, dashboards, members, teams, clubs.
- One "Manage credits" link, which opens Credits on **Seazn credits**.
- **Active discount line,** under the price, only while the discount is unspent:
  "35% off your first payment — applied to your Jan 28 invoice". It is gone once spent. No hard-coded English, no
  "Remove" button.
- **Promo code:** a text link at the foot. It is absent while a discount shows.

### 2.4 Community viewer

- Pro card carrying the sale:
  - a "35% off" pill and "for new subscribers";
  - two price tiles: Yearly "$83.84 for your first year, then $128.99/yr" and Monthly "$9.74 for your first month,
    then $14.99/mo".
- The annual tile KEEPS "$10.75/month billed yearly · more than two months free". **Every price carries /mo or /yr.**
- The Event Pass is its own ticket section, not a third plan card in Your plan.

### 2.5 Who's on this bill

- BillingGroupPanel, then "N places left… Contact us" with topic=more-orgs, then OperatorConsole.
- One authority for organisation numbers: BillingGroupPanel's view. The add-ons page's `getAddOnsTab` figures go away
  with that page.
- Hidden for a solo payer.

### 2.6 Payment and invoices

As in base §5.5, with one change: a covered organisation (billed by another organisation's payer) keeps "Your past invoices" with its note. Those are the former payer's own receipts, a control that viewer has today. Only the payer's controls (card, billing details, current invoices, "Powered by Stripe") are hidden for it.

### 2.7 Event Pass

- Past pass purchases first, then the offer.
- **Community:** a ticket card with "15 divisions × 128 teams or players", "Unlimited streams to your own channel
  (YouTube)" highlighted, and "+10 Seazn credits, one-time".
- **Pro (owner ruling B, 12-14):** a pitch of ONLY the axes where the pass beats Pro, derived from `plan_entitlements`
  (pass > pro), never typed:

  > "Bigger event coming up? Add a pass to one competition: 15 divisions × 128 teams or players, 8 courts streaming at
  > once, unlimited streams to your own channel (YouTube) and a 2.5% registration fee."
  > [Add a pass · $29.99]

  Today those axes are divisions 15>10, entrants 128>64, courts 8>4, own_channel_free, and fee_bps 250<300. AI credits
  are left out.
- A covered organisation (billed by another organisation's payer) keeps its past pass purchases, read-only. Only the offer is hidden for it.

### 2.8 Monthly→annual preview

The existing ProrationSummary, plus the line "Includes your 35% first-payment discount" when Stripe's preview applies it.
The renewal label is localised: no hard-coded "yr"/"mo".

## 3. Navigation

- **Side nav stays.** The money group is Connect · Plan & Billing · Credits. The Connect label is kept (owner). The
  Add-ons entry and the `settings/add-ons/` page are removed.
- **Add-ons redirects:** `routes.addOns` and old links go to `billing#billing-group`. "Settings → Add-ons" copy becomes
  "Plan & Billing" in all 4 locales (base §6a.3).
- **New, owner 12-14:** the account dropdown gets a **"Plan & Billing"** item directly under "Organisation settings". It
  opens `/o/<org>/settings/billing`, so the settings shell opens with the Plan & Billing tab selected. It shows only to
  roles that can open the billing page for the current organisation (my call: the same rule as the tab).

## 4. /pricing (marketing)

- **Pro viewer's pass column.** It shows the same Pro pitch and an "Add a pass" button, replacing
  `pricing.pass.included` ("would sit dormant"), which is false: a pass overlays a paid plan per axis
  (`lib/entitlements.ts:302-345`).
- **Pro price card on sale:**
  - the annual headline gets "/yr";
  - the "$10.75/month … two months free" line stays alongside the sale line (`pro-price-card.tsx:119-148`,
    `pricing/page.tsx:329-331`).

## 5. Sale months (owner 12-14: "/admin field")

- **/admin field:** /admin → Settings → discount switch gets a **Months** field for Pro only, 1–12, default 1. It is
  stored in `platform_settings` `discount.pro` as `months`.
- **Coupon:** the Pro sale coupon is `duration: "repeating"`, `duration_in_months: months`
  (`lib/discount-coupon.ts:42`). Changing the months mints a fresh coupon, the same as changing the percent.
- **Months count from the trial start.** So N months cover the first N monthly payments only when N ≤ 12; an annual
  buyer's first year is discounted for any N ≥ 1.
- **Buyer copy, 4 locales:**
  - monthly, N=1: "first payment"; N>1: "your first N monthly payments";
  - annual: "your first year".
- **Staff confirm copy and sentence:** name the months.
- **Help:** the discount help sentences change from "first payment" to the N-aware wording, which is the owner's re-read.

## 6. PR 6 money fixes (from #1402 "Found, not fixed")

1. **Cache after switch-off:** a sale switched off can keep applying for up to 300 s through the cache on other
   instances. Switch-off must invalidate across instances, or the checkout must re-read the setting uncached.
2. **Old percent in the layout:** the competition layout keeps an old percent across in-app navigation. Fix this so the
   percent is read per request.
3. **Coupon deleted in the Stripe dashboard:** the page shows the sale but charges list price, with no staff alert. On a
   failed coupon lookup:
   - the buyer screens stop showing the sale;
   - staff get one alert per coupon id (Sentry plus the /admin card shows "coupon missing").
4. **Runner's key only:** `extraOrgAddon.ts:375` and `revshareSale.ts:103` check only the runner's Stripe key. They
   must use the same key gate as the rest (`/^[sr]k_test_/` vs live).
5. **Affiliate kit posts during a pass sale:** the copy-paste posts must carry the LIST price, or say "sale price until
   <date>".

## 7. Local walk findings (2026-12-14) folded in

- **F1:** see 2.3.
- **F2:** see 2.2, the trial end date and the next amount.
- **F3:** Stripe's checkout text. It is out of our control, so our own confirm line states the return to full price.
- **F4:** see 2.8.
- **F5:** see 2.4 and 4.
- **F6:** a raw Stripe error on screen. Every billing API error shows a localised message; the raw text goes to the log
  only.
- **F7:** a trial ending with no card is walked in the e2e.

## 8. Non-goals

- No change to prices, plans, entitlements or Stripe products.
- Pro does NOT gain unlimited own-channel streams (owner B).
- Credits and Connect pages unchanged apart from the nav.
- No Stripe Billing Portal.

## 9. Tests

Owner 12-14 rule: happy-path tests for new work, and existing tests stay green.

- Unit tests per change.
- e2e of the redesigned page per viewer state at the seven widths (`e2e/mobile/`), plus the existing billing specs
  re-run.
- The dropdown item.
- Sale months through the real coupon writer against the Stripe sandbox.
- Help, blog and marketing follow the product in this PR (docs-follow-product).
- Screens at 1280/768/320 for each viewer state.
