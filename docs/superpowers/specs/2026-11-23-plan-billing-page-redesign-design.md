# Plan & Billing page redesign: design

Date: 2026-11-23. Status: APPROVED by the owner 2026-11-23. Build plan is written after the billing-groups and plan-limits PRs merge (the plan must be pinned to the page as it is then).
Mockups (layout only): `~/seazn-artifacts/2026-11-23_billing-page-redesign-mockups_b1ll9a6e/index.html`
(served at http://127.0.0.1:8765/2026-11-23_billing-page-redesign-mockups_b1ll9a6e/index.html).

## 1. Intent

The Plan & Billing page (`/o/<org>/settings/billing`) is one column of about ten stacked
cards with its own heading and card styles. A payer has to scroll to learn what they pay,
and the upgrade offer is the last card on the page. The owner wants it redesigned to
**match the existing design and theme**: no new visual language, the same house theme as
the rest of the app, the same reference as the other redesigns.

## 2. Goals, non-goals, anti-goals

Goals
- A payer sees what they pay, when the next charge is, which card, and how many
  organisations are on the bill, without scrolling on a phone.
- About ten cards become one summary card plus four sections.
- The upgrade offer sits beside the limits it lifts, not at the bottom.
- The page uses the shared settings styles (`page-title`, `card`, the shared section
  heading) that Credits and the other settings pages use.
- The Add-ons tab is removed; what is left of it lives on this page.

Non-goals
- No billing behaviour changes. No change to what is charged, when, or to any API.
- No change to Credits or Payments (Connect) pages.
- No move out of Org Settings; the address stays `/o/<org>/settings/billing`.
- The extra member seat screen (wherever it is mounted) is not redesigned here.

Anti-goals
- A control that exists today disappearing (every action reachable today stays reachable).
- A button shown to someone who cannot use it (a member of a covered organisation, a
  non-payer).
- A second phone tree: one DOM, branched with `max-md:*` / `md:hidden`.
- Any broken inbound link, tour anchor or analytics event.

## 3. Constraints

- **Sequenced after two PRs** that change this page's content: the billing-groups fixes
  (`fix/billing-groups`: staff-only extra organisations, truthful attach/remove dialogs)
  and the plan-limits re-cut (one Event Pass at $29.99, new limits). Build on `main`
  after both merge; inventory the controls from the tree at that point, not from this doc.
- House rules: mobile-first; verified by screenshot at 320, 768 and 1280 with no
  horizontal page scroll; the seven-width e2e matrix under `apps/web/e2e/mobile/`;
  every user-facing string in en/es/fr/nl then `i18n:gen-keys`; scoped tests only.
- Mockups are layout and behaviour only; the build uses the house theme and the
  frontend-design skill.
- Existing anchors and hooks must survive: `#payment-methods`, `#upgrade`,
  `#billing-group`, `data-tour="billing-plan"`, the analytics mount events, and the
  Stripe return (`checkoutComplete`) banner.

## 4. Approaches considered

- **A. Summary first, then four sections (chosen by the owner, 2026-11-23).** One page.
  Keeps every inbound link working; answers "what am I paying" first.
- **B. Tabs inside the page** (Overview / Bill and organisations / Payments and
  invoices). Shorter screens, but one more tap per task, two rows of tabs on a phone, and
  inbound links must name a tab. Rejected.
- **C. Restyle only.** Cheapest; keeps the ten-card stack and the buried upgrade.
  Rejected.

Also decided by the owner (2026-11-23, "apply rec"): the page **stays in Org Settings**
at the same address, and the **Add-ons tab is folded in and removed**.

## 5. The design

### 5.1 Page order

1. Banners, unchanged: `BillingBanner` (payment failed, trial ended, lapsed), the
   checkout-complete notice, incoming hand-over offers (`IncomingTransferOffers`).
2. Page title and the settings navigation (money group now has three entries:
   Payments, Plan & Billing, Credits).
3. **Summary card.**
4. Four sections, two columns from `md`, one column below:
   **Your plan**, **Who's on this bill**, **Payment and invoices**, **Event Pass**.

### 5.2 Summary card

Plan name, status chip, billing cadence. Four facts: **You pay** (total per cycle),
**Next charge** (date; or "Pro until {date}, then Community" when cancelling; or trial
end), **Card** (brand and last four, or "None on file"), **On this bill** ("N of M
organisations"). Actions on the right (below on a phone): Change plan, Update card.

Three variants, decided by who is looking:
- **Payer of a paid plan:** as above.
- **Community organisation:** "Community · Free", You pay: nothing, the card fee on
  entries, and a primary "Start free trial" / "Go Pro" button (existing trial rules and
  copy decide which).
- **Organisation covered by someone else's bill:** who pays, that the plan applies in
  full, and no card, invoice or plan buttons.

Account credit ("{amount} account credit applies to your next invoice") shows as a line
inside the summary when present.

### 5.3 Your plan

Usage rows with a bar each (active competitions, public dashboards, team members; the
set the page shows today). For a paid plan: the price lines that make up "You pay" (first
organisation, further organisations), then Switch to monthly/yearly and Cancel plan
(today's `BillingActions`). For Community: the upgrade box (price, yearly saving, what
Pro lifts, trial copy, the trial button). The `#upgrade` anchor and
`data-tour="billing-plan"` live on this section.

### 5.4 Who's on this bill

Today's `BillingGroupPanel` (organisations on the bill, Add an organisation, Remove,
Hand over this bill) with its dialogs unchanged. Under it: "N places left. Need more
than {max}? Contact us" linking to `/contact?topic=more-orgs` (this replaces the Add-ons
tab). The operator console (`OperatorConsole`, shown only to an operator group's payer)
stays directly under this section, full width. `#billing-group` lives here. Hidden for a
Community organisation with nothing to show and for a covered organisation.

### 5.5 Payment and invoices

Card on file with Update (`#payment-methods`), billing details with Edit
(`BillingDetailsCard`), then invoices: the three most recent with Download and an "All
invoices" expander showing the rest (today's `BillingInvoiceList`). "Your past invoices"
(invoices from when the viewer used to pay for this group) stays as its own short list
under it, with its existing note. "Powered by Stripe" stays at the foot of this section.
Hidden for a covered organisation.

### 5.6 Event Pass

Purchased passes (`BillingPassPurchases`) with their state, then the offer
(`BillingPassOffer`), using whatever the plan-limits PR leaves as the offer's rules.

### 5.7 Add-ons tab removal

Remove the `add-ons` entry from `settings-nav.tsx` and the page at
`settings/add-ons/`. Its address redirects to `/o/<org>/settings/billing#billing-group`.
Every `routes.addOns` caller is re-pointed. Help pages that name the Add-ons tab are
updated (English only).

## 6. Calls made by the designer (not owner rulings)

- Invoices show three, with the rest behind "All invoices" on the same page. Reason:
  keeps the section short on a phone without a new route.
- The operator console stays full width under "Who's on this bill" rather than becoming
  a fifth section. Reason: only operator payers see it, and its "Add organisation"
  already scrolls to the group panel.
- The old Add-ons address redirects rather than 404s. Reason: emails and bookmarks.
- Section order on a phone is Your plan, Who's on this bill, Payment and invoices,
  Event Pass. Reason: frequency of use by a payer.

## 6a. Answers from the builder check (2026-11-23)

1. **The extra-organisation purchase control is gone for customers.** The billing-groups
   PR (its Task 7) removes `ExtraOrgsControl` and its notices from the customer UI; staff
   add places from `/admin/orgs/[id]`. Nothing of it is ported: not its branching, not the
   `capReduced` rule, not `Tip billing.addons.extra-org`. If any of it is still on `main`
   when this is built, that PR has not merged and this work must not start.
2. **One authority for the organisation numbers.** "On this bill" and "N places left" read
   the same values `BillingGroupPanel` already shows (its view), never a second
   computation. Finite cap above 1: "N of M organisations" and "K places left. Need more
   than M? Contact us". Unlimited cap: "N organisations", no "need more" line. A single
   organisation with no group, or Community's cap of 1: "1 organisation", and the line
   reads "Need more organisations? Contact us" only on a paid plan.
3. **Copy that names the Add-ons tab.** Any text still saying "Settings → Add-ons" on
   `main` at build time (`lib/feature-copy.ts`, dictionaries, help) changes to
   "Settings → Plan & Billing" in all 4 locales (help is English only), with its tests.
4. **Four viewers, not three.** The payer who is not a member of the organisation
   (`viaPayer`, no settings rail) keeps today's navless layout and is a fourth verified
   viewer. Which summary variant shows is decided by the organisation's bill: its payer
   on a paid plan gets the payer variant, whatever else they are.
5. **Tests follow their code.** Tests of behaviour that no longer exists are deleted with
   it; tests of behaviour that survives move beside the code that now owns it.
6. **Test ids and anchors stay fixed.** Every existing `data-testid`, `id` and
   `data-tour` on a control that survives keeps its value. An e2e assertion on DOM order
   may be re-ordered to the new order; no assertion is weakened or removed.

## 6b. Owner additions (2026-11-23, after approval)

- **Event Pass is shown in the page's existing plan-card style** (the Community / Pro
  comparison cards with a tick list). For a Community organisation, "Your plan" ends with
  three cards side by side: Community (today), Event Pass, Pro (highlighted). They stack
  on a phone. For a paid organisation, the Event Pass section uses the same card for the
  offer. The card's figures come from plan settings, never typed.
- **A refused action's message sits beside the control that caused it** (designer call):
  "Your card was declined" shows directly under "Add an organisation", not at the foot of
  the card.
- **The main upgrade button is lime** (owner, 2026-11-23): "Start free trial" / "Go Pro"
  uses the app's existing lime button (lime background, night text, as on the top bar's
  call to action in `components/nav.tsx`). Only that one button per screen is lime; every
  other button keeps the house purple styles.
- **"Your plan" shows five usage bars** (owner, 2026-11-23): active competitions, public
  dashboards, team members (today's three) plus **teams** (`teams.max`) and **clubs**
  (`clubs.max`). Each reads its limit from plan settings and its count from the
  organisation; an unlimited limit shows the count with "no limit" and no fill target.
  AI and stream credits stay on the Credits tab, with one "Manage credits" link here.
  Limits that apply inside a competition or division (divisions per competition, entrants
  per division, squad size) get no bar on this page.
- **Option B is dropped for good; add / update card is shown from the real build** (owner,
  2026-11-23: "skip B ... let's do the real design when it comes then show me"). The card
  form stays today's `PaymentMethodsManager` (Stripe's own iframe, opened in place, with
  the saved cards list and the default-card choice), re-homed inside "Payment and
  invoices". The build's sign-off screens must include: no card on file, add a card
  (form open), a saved card, update / replace, a second card and choosing the default,
  and a refused card, at 320, 768 and 1280.
- **Stream credits are called "Seazn credits"** (owner, 2026-11-23). The rename itself
  ships as a copy-only PR from the chess session;
  this page uses whatever name is on `main` when it is built and never the old one.

## 7. Left to the builder

- The exact shared class names and components (read the Credits and Organisation
  settings pages; reuse, do not invent).
- Whether the summary's facts are a `dl` grid or cards; it must not scroll sideways at
  320 with a long plan name or a 43-character organisation name.
- Splitting `billing/page.tsx` (721 lines) into section components where that makes the
  page readable; verbatim moves, no behaviour change.

## 8. Verification

- A control-set diff from the live DOM, old page against new, for each of the three
  viewers (payer, Community owner, covered organisation): every control present before
  is present after, apart from the Add-ons tab.
- Screens at 320, 768 and 1280 for each viewer, plus payment-failed and trial states.
- e2e that asserts a control on this page is re-run; new seven-width coverage for the
  summary and the section order under `apps/web/e2e/mobile/`.
- Inbound links: every `routes.billing(` and `routes.addOns` caller, the anchors in §3,
  the tour step, and the Stripe return land where they did.
