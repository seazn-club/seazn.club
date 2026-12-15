export const dynamic = "force-dynamic";
import { sql } from "@/lib/db";
import { reconcileCheckout, hasLiveSubscription } from "@/lib/billing";
import { requireBillingPage } from "@/server/page-auth";
import { BillingBanner } from "@/components/billing-banner";
import { BillingSummary } from "@/components/billing-summary";
import { summaryModel, type SummaryViewer } from "@/lib/billing-summary";
import { UpgradeButton, DowngradeButton } from "@/components/billing-actions";
import {
  BillingDetailsCard,
  CancelSubscriptionButton,
  CardsUnavailableNotice,
  PaymentMethodsManager,
  PlanIntervalSwitcher,
  PromoCodeLink,
  ResumeSubscriptionButton,
  RetryPaymentButton,
} from "@/components/billing-manage";
import { BillingPassSection, type PassOffer } from "@/components/billing-pass-section";
import type { PassCandidate } from "@/components/billing-pass-offer";
import { passPitchAxes, passTicketLines, planCapsActiveCompetitions } from "@/lib/billing-pass-pitch";
import {
  getBillingOverview,
  getFormerPayerInvoices,
  getPassPurchases,
} from "@/server/usecases/billing-manage";
import { InvoiceList } from "@/components/billing-invoice-list";
import { getCreditsTab } from "@/server/usecases/credits-tab";
import {
  countActiveCompetitions,
  countClubsAndTeams,
  countMembers,
  countPublicDashboards,
} from "@/server/usecases/entitlement-freeze";
import { usageRows } from "@/lib/billing-usage";
import { BillingUsageBars } from "@/components/billing-usage-bars";
import { BillingDiscountLine } from "@/components/billing-discount-line";
import { discountUnspent } from "@/lib/billing-manage";
import { type Subscription } from "@/lib/types";
import { getLimit, isPaidPlan, isPlanLapsed, orgPlanKey } from "@/lib/entitlements";
import { knownPlanKey } from "@/lib/plan-keys";
import { TrackOnMount } from "@/components/analytics-track-mount";
import { EVENTS } from "@/lib/analytics-events";
import { asCurrency, formatMinor, proPrice, onSaleCreditPackOptions } from "@/lib/currency";
import { lowestPassRung } from "@/lib/pass-ladder";
import { inlineSalePrice } from "@/lib/discount-inline-price";
import { passSalePercent } from "@/lib/pass-sale";
import { canBuyPass } from "@/lib/pass-offerable";
import { activeDiscounts } from "@/lib/discount-read";
import { proSaleTerms } from "@/lib/discount-eligibility";
import { proAfterTrialLine, proFirstPaymentLine } from "@/lib/discount-pro-copy";
import { preferredCurrency } from "@/lib/currency-server";
import { planLabel } from "@/lib/plan-label";
import { PoweredByStripe } from "@/components/powered-by-stripe";
import { Tip } from "@/components/ui/tip";
import { BillingGroupPanel } from "@/components/billing-group-panel";
import { BillingOrgsLine } from "@/components/billing-orgs-line";
import { orgFacts } from "@/lib/billing-group-view";
import { listPayerGroups } from "@/server/usecases/billing-groups-list";
import { log } from "@/server/logger";
import { planFeeBps } from "@/server/usecases/registrations";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";
import { communityPlanRows, proPlanRows, type PlanRow } from "@/lib/billing-plan-rows";
import type { MatrixData } from "@/lib/pricing-matrix";
import { feeBpsOrNull } from "@/server/usecases/registrations/fee-unread";
import { feeNumber } from "@/lib/fee-rate";
import { OperatorConsole } from "@/components/operator-console";
import { SettingsShell, navContext } from "../_components/settings-nav";
import { allocationConsole } from "@/server/usecases/operator-allocation";
import { IncomingTransferOffers } from "@/components/incoming-transfer-offers";
import { routes, searchOf } from "@/lib/routes";
import { resolveLocale } from "@/lib/resolve-locale";
import { getDictionary, t } from "@/lib/i18n";

/** The Pro card's tile buttons' accessible names ("Start free trial, yearly"): the summary's action prints the same visible words, so each tile
 *  says which interval it buys. Literal keys, so the dictionary checks can see every one. */
const TILE_BUTTON_NAME = {
  annual: { trial: "billing.cta.startTrialYearly", pro: "billing.cta.goProYearly" },
  monthly: { trial: "billing.cta.startTrialMonthly", pro: "billing.cta.goProMonthly" },
} as const;

function daysUntil(iso: string | null): number | null {
  if (!iso) return null;
  return Math.ceil((new Date(iso).getTime() - Date.now()) / 86_400_000);
}

export default async function BillingPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string }>;
  searchParams: Promise<{ checkout?: string; session_id?: string }>;
}) {
  const { orgSlug } = await params;
  // Read before the gate so a checkout return (`?checkout&session_id`) survives an org rename's redirect.
  const sp = await searchParams;
  const { org, user, viaPayer } = await requireBillingPage(orgSlug, {
    tail: "/settings/billing",
    search: searchOf(sp),
  });
  const orgId = org.id;
  const locale = await resolveLocale();
  const dict = await getDictionary(locale, "ui");
  // The rail's plan + credit-balance header. Skipped for a payer who is not a
  // member: they get no rail at all (see SettingsShell.showNav), so the two
  // reads would be paid for nothing.
  const navCtx = viaPayer ? null : await navContext(org.id);

  // Reconcile straight from Stripe on return from checkout, so the plan updates
  // even if the webhook is delayed or missing (best-effort, never throws).
  const justCheckedOut = sp.checkout === "success";
  if (justCheckedOut && sp.session_id) {
    await reconcileCheckout(orgId, sp.session_id);
  }

  // WHO PAYS, not who owns this org (V314). A billing group can fund many orgs,
  // each with its own owner, and everything below the plan summary —
  // invoices, billing address, tax ids, cards, the credit balance, and every
  // mutating control — belongs to the PAYER. Gating those on `org.role` would
  // hand one club's owner another club's billing data, and show them buttons
  // requireBillingOwner then 403s. A non-payer org owner gets the read-only
  // treatment below instead.
  const [payer] = await sql<{ owner_user_id: string; payer_name: string | null }[]>`
    select s.owner_user_id, u.display_name as payer_name
    from organizations o
    join subscriptions s on s.id = o.subscription_id
    join users u on u.id = s.owner_user_id
    where o.id = ${orgId}`;
  const isPayer = !!payer && payer.owner_user_id === user.id;
  // The org's OWNER, which is separate from who pays: Event Pass purchases are
  // per-org, so the owner sees them whether or not they pay for the group.
  const isOwner = org.role === "owner";
  // Someone who owns this org but does not pay for it. Not an error state —
  // it is the normal shape for a club inside an association's group.
  const isGuestOwner = org.role === "owner" && !isPayer;

  // Live Stripe read for the manage sections (payer only). Runs BEFORE the
  // subscription select because it also performs the lazy renewal re-sync
  // (missed webhook / past_due self-heal) that may rewrite the row.
  // Billing overview is the PAYER's (they manage the group's subscription);
  // Event Pass purchases ride ALONGSIDE it and are per-org, so the org OWNER
  // sees them whether or not they pay. getBillingOverview returns null for an
  // org with no Stripe customer or an unreachable Stripe, and passes are local
  // rows — an org that holds one must see it either way.
  const [overview, passes, pastInvoices] = await Promise.all([
    isPayer ? getBillingOverview(orgId) : null,
    isOwner ? getPassPurchases(orgId) : [],
    // A former payer's own invoices from when they paid for this group. Self-
    // gates: [] for the current payer, or anyone who never paid here (#privacy).
    isPayer ? [] : getFormerPayerInvoices(orgId, user.id),
  ]);

  // The billing GROUP behind this org (V314). `org_id` is projected from the
  // org, not read from subscriptions — the column is gone, and the row may be
  // shared with sibling orgs.
  const [sub] = await sql<Subscription[]>`
    select s.*, o.id as org_id from subscriptions s
    join organizations o on o.subscription_id = s.id
    where o.id = ${orgId}`;

  // The plan the row names as the PRODUCT knows it: a key it does not know (a pass rung, a retired plan) is Community here as it is in every
  // resolver, so the "Current plan" card and the buttons below read Community, never the raw key.
  const planKey = knownPlanKey(sub?.plan_key);
  const status = sub?.status ?? "active";
  // "Paid" is the one definition (`isPaidPlan`: a plan the product knows, and not Community). A row naming a key the product does not
  // know (a pass rung, a retired plan) resolves Community everywhere else, so it must not read as paid here and hide the upgrade section.
  const isPaid = isPaidPlan(planKey);
  // One trial per org (V277): the upgrade CTA must not promise a trial the
  // checkout won't grant.
  const trialAvailable = !sub?.trial_used_at;
  // A comped/dev-granted Pro org — or a departed org whose cancelled row
  // still carries a dead id — has no LIVE Stripe subscription; it gets the
  // in-app downgrade instead of the cancel-at-period-end/manage flow, which
  // would otherwise throw at Stripe against a dead subscription id.
  const hasStripeSubscription = hasLiveSubscription(sub);

  // The resolver's verdict, computed once (it also feeds `passOfferable` below).
  // The raw row can lie: a trial that lapsed past its 1-day grace, an expired
  // staff comp, or a past_due sub deep in dunning all still carry
  // `plan_key = 'pro'`, while `orgPlanKey` degrades them to community. The
  // "Current plan" card must show THIS, not the stale row — otherwise it prints
  // "Pro / trialing" with a contradictory "Trial ended" note.
  const effectivePlanKey = await orgPlanKey(orgId);
  const planLapsed = isPlanLapsed(planKey, effectivePlanKey);
  // The plan the card should actually name: the resolved one when lapsed
  // (→ "Community"), the raw one otherwise (a live trial still reads "Pro").
  const displayPlanKey = planLapsed ? effectivePlanKey : planKey;

  // v2 usage vs plan quotas (doc 10 §1) — v1 seasons/tournaments died at the
  // PROMPT-15 cutover; overrides are honoured via getLimit.
  //
  // Both competition counts come from the functions ENFORCEMENT counts with
  // (server/usecases/entitlement-freeze.ts), not from this page's own SQL. A
  // meter and a cap are two faces of one fact, and this page held the other
  // implementation of it — which is how it once read 6/5 in red for an org the
  // write path was still letting create another competition. That symptom was
  // patched by copying the pass clause in; the copy then drifted again on its
  // own terms (it asked whether a pass ROW EXISTS, which V343 retired because a
  // lapsed pass kept its exemption for ever) while the public-dashboard count
  // beside it never grew a status or pass clause at all and went on metering
  // archived seasons. Agreeing copies are the defect, so there are none: see
  // `quotaCount`.
  //
  // Clubs, teams and members are the same story: `createClub` / `createTeam` / the import commit enforce with `countClubs` / `countTeams`,
  // an accepted invite with `countMembers`, and this page meters with the same three, so the five bars below are five caps each read once,
  // with the count each cap is enforced with.
  const competitionsActive = await countActiveCompetitions(orgId);
  const dashboardsPublic = await countPublicDashboards(orgId);
  const { clubs: clubsCount, teams: teamsCount } = await countClubsAndTeams(orgId);
  const membersCount = await countMembers(sql, orgId);
  const [competitionsLimit, dashboardsLimit, membersLimit, teamsLimit, clubsLimit] = await Promise.all([
    getLimit(orgId, "competitions.max_active"),
    getLimit(orgId, "dashboard.public.max"),
    getLimit(orgId, "members.max"),
    getLimit(orgId, "teams.max"),
    getLimit(orgId, "clubs.max"),
  ]);
  const usage = usageRows({
    competitions: { current: competitionsActive, limit: competitionsLimit },
    dashboards: { current: dashboardsPublic, limit: dashboardsLimit },
    members: { current: membersCount, limit: membersLimit },
    teams: { current: teamsCount, limit: teamsLimit },
    clubs: { current: clubsCount, limit: clubsLimit },
  });

  const trialDays = daysUntil(sub?.trial_end ?? null);
  const currency = await preferredCurrency(orgId);

  // AI-credit wallet home (SPEC-6 §A3). The wallet is group-shared, so every
  // member reaching this page sees the pool they spend from — not payer-gated.
  const creditsView = await getCreditsTab(orgId);

  // Operator console (SPEC-6 §B1/B2, Pro Plus 🔒). The multi-org command
  // center — per-member credit caps + burn + the shared pool — for the group
  // PAYER. Payer-only (`allocationConsole` gates on `subscriptions.owner_user_id`),
  // and shown only when THIS org's group is that operator group AND it has more
  // than one member, so a solo/community org never sees it. allocationConsole
  // resolves the payer's largest owned group; matching its wallet to this org's
  // subscription ties the console to the org whose billing page we're on. Its
  // 403 (a non-payer, or a payer with no live group) surfaces as "not shown".
  const operator =
    isPayer && sub?.id ? await allocationConsole(user.id).catch(() => null) : null;
  const showOperator = !!operator && operator.walletId === sub?.id && operator.members.length > 1;

  // Community's live entry-fee rate in basis points, for the group panel's past-due remove
  // dialog ("…New competitions there use Community's {fee}% fee"). Read from plan_entitlements here, never typed into the
  // panel; only fetched when the panel is mounted. A row that cannot be read leaves it null and the dialog drops the fee sentence:
  // this page hosts payment recovery and must never 500 over a quoted rate (feeBpsOrNull logs the unreadable row for staff).
  const communityFeeBps = isPayer && sub?.id ? await feeBpsOrNull(() => planFeeBps("community")) : null;

  // The organisation numbers (Task 10): ONE function, `orgFacts`, over the payer's group listing (the route's own query), feeds the summary's
  // "3 of 5 organisations", the line under the group panel and, through `groupView`, the panel's own count, so the three cannot disagree.
  // Payer-only, like the listing itself: the route names every organisation in every group the user pays for, which a guest owner has no
  // claim on, so a covered viewer gets no figure (the summary hides the fact). A listing that cannot be read draws no figure either: this
  // page hosts payment recovery and must never 500 over a count, and a guessed "1 organisation" would be a wrong number. The swallow is
  // logged, never silent (the competition page's pattern): without it a listing that has been failing for every payer reads as a page
  // that simply has no organisation numbers.
  const payerGroups =
    isPayer && sub?.id
      ? await listPayerGroups(user.id).catch((err: unknown) => {
          log.error({ event: "billing_payer_groups_failed", orgId, subscriptionId: sub.id, err }, "billing_payer_groups_failed");
          return null;
        })
      : null;
  const thisGroup = payerGroups?.find((g) => g.id === sub!.id) ?? null;
  const orgsFacts = payerGroups ? orgFacts(thisGroup, planKey) : null;

  // The upgrade comparison below quotes both plans' card rates ("(5%)" / "(3%)"), read from the same rows a checkout charges
  // from (`registration.fee_bps`), never typed into the dictionary. Only fetched when that section renders. A plan whose rate cannot
  // be read drops ITS line (null) and the rest of the grid still renders.
  const upgradeFeeText = async (plan: "community" | "pro"): Promise<string | null> => {
    const bps = await feeBpsOrNull(() => planFeeBps(plan));
    return bps === null ? null : feeNumber(bps, locale);
  };
  const upgradeFees =
    (!isPaid || planLapsed) && isPayer
      ? { community: await upgradeFeeText("community"), pro: await upgradeFeeText("pro") }
      : null;
  // …and the same section's figure rows (competitions, divisions, entrants, dashboards) read the rows the resolver enforces too, never a
  // number typed into the dictionary. A row that cannot be built from them is dropped (lib/billing-plan-rows.ts), and a failed read
  // draws no figure rows at all (null, not an empty matrix: an empty matrix would read as one data fault per cell) while the grid
  // still renders.
  // The Pro sale (discount switch, Task 4): read only where the offer is drawn, and shown only to a billing group the checkout would give it
  // to. `sub` is the group's real row (`select s.*` above), and `proSaleTerms` is the predicate the checkout route applies to the same two
  // columns, so what is quoted here is what the checkout carries: the percent AND the sale's length in months, which every sentence below
  // names. A failed read is "no sale": the offer renders at the list price.
  const proSale = upgradeFees ? proSaleTerms((await activeDiscounts().catch(() => null))?.pro, sub) : null;
  // Event Pass offer (task 19, entry point 2 of 4; the section is PR 6 Task 11) — see <BillingPassSection>.
  //
  // WHO is offered one: the org's OWNER who is not a guest in another organisation's group, with the pass ON SALE (A3). A covered
  // organisation keeps its past purchases (`passes` above, read-only: they are the org's own local rows) and loses only the offer.
  //
  // The plan test is the RESOLVER's (`effectivePlanKey`), not the `isPaid` above. They disagree, in the direction that matters: a past_due
  // subscription 14 days into dunning, and a staff comp past its end date, both still carry `plan_key = 'pro'` on the row (so `isPaid` is
  // true) while `orgPlanKey` degrades them to community, and for those orgs the pass genuinely lifts entitlements: they are shown the
  // ticket. A paid org is pitched a pass only on the axes where it beats its plan (`passPitchAxes`), never one that is strictly less than
  // what it holds. `isPaidPlan(effectivePlanKey)` is the one definition of "already paid for more than this"; nothing here re-invents it.
  const passOfferable = canBuyPass({ role: org.role, isPayer });
  const passOnPaidPlan = isPaidPlan(effectivePlanKey);
  // The plan table, read ONCE for both of its readers on this page: the upgrade comparison's figure rows and the pass's ticket and pitch.
  const planMatrix: MatrixData | null = upgradeFees || passOfferable ? await loadPricingMatrix().catch(() => null) : null;
  const upgradeMatrix: MatrixData | null = upgradeFees ? planMatrix : null;
  const upgradeRows = upgradeMatrix ? { community: communityPlanRows(upgradeMatrix), pro: proPlanRows(upgradeMatrix) } : null;
  const figureRow = (row: PlanRow | null | undefined) => (row ? <li>✓ {t(dict, row.key, row.vars)}</li> : null);

  // The one rung the page quotes ("From": the offer names no rung, so it quotes the ladder's floor rather than one rung's price as the
  // price, v17 #294). Its key picks the pass's column of the plan table; its amount is only ever printed through `inlineSalePrice`, in the
  // same statement as the rung is read, so the price a reader is quoted is the buyer's price with its "N% off" while the sale is on.
  const passRung = ((rung) => ({
    key: rung.key,
    quote: (percent: number | null) => inlineSalePrice({ fullMinor: rung.amountMinor, percent, currency, dict }),
  }))(lowestPassRung(currency));
  const passAxes = passOfferable && passOnPaidPlan && planMatrix ? passPitchAxes(planMatrix, passRung.key, effectivePlanKey) : [];
  // Community is told what a pass is (the ticket); a paid plan is pitched the axes where the pass beats it, and has no offer when it has none.
  const passKind = !passOfferable ? null : !passOnPaidPlan ? "ticket" : passAxes.length > 0 ? "pitch" : null;
  // Competitions the pass would actually do something for: active, and not
  // already passed. `not exists` is presence-only — a staff-granted pass has a
  // null `stripe_payment_intent` and is fully active, so filtering on payment
  // would re-offer a pass the org already holds.
  //
  // The active statuses are the whole of it: the checkout refuses a completed or
  // an archived competition (v17 gap #353) and nothing else, whatever the end
  // date says.
  const passCandidates = passKind !== null
    ? await sql<PassCandidate[]>`
        select c.id, c.name, c.slug
        from competitions c
        where c.org_id = ${orgId}
          and c.status in ('draft','published','live')
          and not exists (
            select 1 from competition_passes cp where cp.competition_id = c.id)
        order by c.created_at desc
        limit 5`
    : [];
  // The Event Pass sale (discount switch, Task 3c), read only where the offer is drawn: it renders nothing without a candidate competition.
  const passSale = passCandidates.length > 0 ? await passSalePercent() : null;
  const passPriceText = passRung.quote(passSale);
  // Whether the viewer's own plan caps active competitions: read from the plan table's cell for the resolved plan, so the offer's sentence
  // promises "stops counting against your limit" only to a plan that has one (Pro's cell is NULL).
  const passActiveCapped = planCapsActiveCompetitions(planMatrix, effectivePlanKey);
  const passOffer: PassOffer | null =
    passKind === "ticket"
      ? { kind: "ticket", ticket: passTicketLines(planMatrix ?? {}, passRung.key), rows: passCandidates, price: passPriceText, activeCapped: passActiveCapped }
      : passKind === "pitch"
        ? { kind: "pitch", axes: passAxes, rows: passCandidates, price: passPriceText, activeCapped: passActiveCapped }
        : null;

  // The summary card (Task 7). `viewer` is who is looking: the payer of a paid plan, the payer of a free one (Community), or anyone who
  // does not pay (a guest owner inside another organisation's group, or a plain member), who is billed for nothing and offered no control.
  // The organisation numbers are `orgsFacts` above; a viewer who has none (a covered owner, an unreadable listing) gets no such fact.
  const cancelling = sub?.cancel_at_period_end ?? false;
  const viewer: SummaryViewer = !isPayer ? "covered" : isPaid ? "payer" : "community";
  const summary = summaryModel({
    viewer,
    rowPlanKey: planKey,
    displayPlanKey,
    isPaid,
    planLapsed,
    status,
    hasStripeSubscription,
    cancelAtPeriodEnd: cancelling,
    trialAvailable,
    trialDaysLeft: trialDays,
    periodEndIso: sub?.current_period_end ?? null,
    trialEndIso: sub?.trial_end ?? null,
    interval: overview?.interval ?? null,
    cards: overview?.paymentMethods ?? [],
    cardsUnavailable: overview?.cardsUnavailable ?? false,
    // The MIRROR, not the list: the list is empty both when there is no card and when the Stripe read failed, and the mirror still knows.
    mirrorHasCard: sub?.has_payment_method ?? false,
    hasOpenInvoice: overview?.hasOpenInvoice ?? false,
    // The payment section (`#payment-methods`) is drawn only when the Stripe read answered: an anchor to it is offered only then.
    hasOverview: !!overview,
    upcoming: overview?.upcoming ?? null,
    discount: overview?.discount ?? null,
    creditMinor: overview?.creditMinor ?? 0,
    currency: overview?.currency ?? currency,
    orgs: orgsFacts,
    // Only a guest owner is told who pays (their display name; never an email or an instrument).
    coveredBy: isGuestOwner ? { payerName: payer?.payer_name ?? null } : null,
  });
  // The ONE real control `summaryAction` names: each exists once on the page (Your plan keeps only the ones the summary is not carrying).
  const summaryActionNode = (() => {
    switch (summary.action) {
      case "changePlan":
        return (
          <a href="#your-plan" className="btn btn-ghost">
            {t(dict, "billing.summary.changePlan")}
          </a>
        );
      case "keepPlan":
        return <ResumeSubscriptionButton planKey={planKey} />;
      case "retryPayment":
        return <RetryPaymentButton />;
      case "updateCard":
        return (
          <a href="#payment-methods" className="btn btn-primary">
            {t(dict, "billing.summary.updateCard")}
          </a>
        );
      case "addCard":
        return (
          <a href="#payment-methods" className="btn btn-primary">
            {t(dict, "billing.summary.addCard")}
          </a>
        );
      case "downgrade":
        return <DowngradeButton />;
      case "restore":
        return (
          <a href="#upgrade" className="btn btn-primary">
            {t(dict, "billing.lapsed.cta", { plan: planLabel(planKey) })}
          </a>
        );
      case "startTrial":
      case "goPro":
        return (
          <UpgradeButton
            interval="annual"
            lime
            label={t(dict, summary.action === "startTrial" ? "billing.cta.startTrial" : "billing.cta.goPro")}
          />
        );
      default:
        return null;
    }
  })();
  // Which of Your plan's controls are on the page. The failed-payment retry normally lives in the summary; it stays here only when a
  // cancelling subscription is also past due (the summary then carries Keep Pro, and Retry must not become unreachable).
  const managesPlan = isPayer && isPaid && hasStripeSubscription;
  const showRetryInPlan = status === "past_due" && !!overview?.hasOpenInvoice && summary.action !== "retryPayment";
  const showDowngradeInPlan = isPayer && isPaid && !hasStripeSubscription && summary.action !== "downgrade";
  const showSwitcher = !!overview?.interval && !cancelling && status !== "past_due";
  const showCancel = !cancelling && status !== "past_due";
  const showResume = cancelling && summary.action !== "keepPlan";
  const planCardHasControls =
    showDowngradeInPlan || (managesPlan && (showRetryInPlan || showSwitcher || showCancel || showResume || !!overview));

  return (
    <>
      <TrackOnMount
        event={EVENTS.BILLING_VIEWED}
        properties={{ plan_key: sub?.plan_key ?? "community" }}
      />
      {orgId && <BillingBanner orgId={orgId} />}
      <SettingsShell orgSlug={orgSlug} context={navCtx} active="billing" dict={dict} showNav={!viaPayer}>
        {/* No "back to Settings" link here any more. It existed because this page
        had no navigation of its own — #190 removed it as duplication, it was
        reported missing twice, and it came back. The rail beside it now goes
        everywhere the link went and marks where you are, so the link is the
        duplication #190 thought it was. A payer who is not a member has no rail,
        and had no link either (v17 gap #333): the Settings index is member-gated
        and would 404 on them. */}
        <div className="mb-6">
          <h1 className="page-title">
            {t(dict, "billing.title")}
          </h1>
        </div>

        {justCheckedOut && (
          <div className="mb-6 rounded-xl border border-green-200 bg-green-50 px-4 py-3 text-sm text-green-800">
            {t(dict, "billing.checkoutComplete")} <span className="font-semibold">{planLabel(planKey)}</span>
            {status === "trialing" ? t(dict, "billing.trialSuffix") : ""}.
          </div>
        )}

        {/* A bill someone wants to hand to YOU. Mounted UNCONDITIONALLY — not
            behind `isPayer` — because the recipient of an offer is precisely a
            non-payer of this group (BillingGroupPanel below is payer-only, so it
            never reaches them). Renders itself away when there is no incoming
            offer, and sits high so a recipient meets it first. */}
        <IncomingTransferOffers />

        {/* The summary card (plan-billing-redesign PR 6, Task 7): the plan, its status, what the payer pays, the next payment with its
            amount, the card, and the ONE action this state needs. The plan name, status chip, trial and lapsed notes, the renewal line,
            the account credit and the card's action buttons that used to sit in "Current plan" live here now. `data-tour="billing-plan"`
            moved with them (it is the top of the page, and the six specs that scope to it keep their target). */}
        <BillingSummary
          model={summary}
          dict={dict}
          locale={locale}
          action={summaryActionNode}
          tip={isGuestOwner ? <Tip id="billing.billed-by" className="ml-1 align-middle" /> : undefined}
        />

        {/* Your plan: what the summary does not carry. The price it is paying, the discount still to come, and the controls (the interval switch,
            Cancel, the promo link, the failed-payment retry when the summary is not carrying it, Downgrade when the summary is not), each
            ONCE on the page. A viewer with none of them has no card at all rather than an empty one. `id="your-plan"` is where the
            summary's "Change plan" lands. */}
        {planCardHasControls && (
          <section id="your-plan" className="card mb-6 min-w-0 p-5">
            <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
              {t(dict, "billing.yourPlan")}
              {/* A subscription can cover several organisations, so "your plan"
                  is a property of the GROUP, not of this org alone. The chip is
                  what stops that reading as a per-org plan. */}
              <Tip id="billing.groups" className="ml-1 align-middle" small />
            </h2>

            {/* Downgrade stays here only while the summary is not carrying it. NOT gated on !planLapsed: a departed/canceled org (dead
                id) resolves community so planLapsed is true, yet it must still offer Downgrade to clean up. A lapsed TRIAL keeps a live
                Stripe sub, so !hasStripeSubscription already hides Downgrade there. */}
            {showDowngradeInPlan && <DowngradeButton />}

            {/* In-app plan management (v3/11) — no Stripe portal. */}
            {managesPlan && (
              <div className="flex min-w-0 flex-col gap-4">
                {/* The price line: what the plan costs per period, Stripe's own list amount (the summary's "You pay"), so the switch
                    below is read against it. Absent when Stripe could not be asked, and while a trial or cancellation says something else. */}
                {summary.youPay.kind === "amount" && (
                  <div data-testid="your-plan-price" className="flex items-baseline justify-between gap-3 border-b border-slate-100 pb-3 text-sm">
                    <span className="min-w-0 text-slate-600">{t(dict, "billing.summary.youPay")}</span>
                    <b className="whitespace-nowrap font-semibold tabular-nums text-slate-800">
                      {formatMinor(summary.youPay.amountMinor, asCurrency(summary.youPay.currency), locale)}
                      {t(dict, summary.youPay.per === "yr" ? "billing.perYr" : "billing.perMo")}
                    </b>
                  </div>
                )}
                {/* The discount still to come, from Stripe's upcoming invoice; gone once an invoice has used it. It lands on the trial's
                    end while the group trials, and on the period's end otherwise. */}
                {overview && (
                  <BillingDiscountLine
                    discount={overview.discount}
                    upcoming={overview.upcoming}
                    dateIso={status === "trialing" ? (sub?.trial_end ?? null) : (sub?.current_period_end ?? null)}
                    dict={dict}
                    locale={locale}
                  />
                )}
                {/* The failed-payment sentence is the summary's (it prints whenever the subscription is past due); only the button stays here. */}
                {showRetryInPlan && <RetryPaymentButton />}
                <div className="flex flex-wrap items-center gap-3">
                  {showSwitcher && overview?.interval && <PlanIntervalSwitcher current={overview.interval} />}
                  {showResume && <ResumeSubscriptionButton planKey={planKey} />}
                  {showCancel && <CancelSubscriptionButton periodEnd={sub?.current_period_end ?? null} planKey={planKey} />}
                </div>
                {/* The promo code is a quiet link at the foot, and is offered only while no discount is still to come (one shows the line
                    above instead). The same predicate decides both, so the line and the link are never on the page together. */}
                {overview && !discountUnspent(overview.discount, overview.upcoming) && <PromoCodeLink />}
                {/* The Pro -> Pro Plus upsell (PlanKeySwitcher) and the Plus
                    priority-support mailto that used to sit here are gone with
                    the plan (entitlements v18, V393) — Pro is the ceiling of
                    self-serve now; the above-Pro conversation is Contact-us,
                    owned by W3's ladder redesign, not restored here as a
                    stopgap (owner ruling: W2 ships no design work on this
                    page). */}
              </div>
            )}
          </section>
        )}

        {/* Who's on this bill: the organisations this subscription covers, then the places-left line with its Contact link (what the Add-ons
            tab used to say, folded in), then the operator console. Payer-only, and the panel hides itself for a solo organisation with
            nothing to add (the line is its footer, so it goes with it) — see the component. Placed directly under the plan because the
            plan card now describes the GROUP, and this is the list that makes that concrete. `#billing-group` is where the old Add-ons
            address lands. */}
        {isPayer && sub?.id && (
          <div id="billing-group">
            <BillingGroupPanel
              subscriptionId={sub.id}
              currentUserId={user.id}
              communityFeeBps={communityFeeBps}
              planKey={planKey}
              footer={
                // While adding is paused (`cap_reduced`) the panel leads with the notice and quotes no room, so the places-left line is not
                // drawn either: its "N places left. Need more than N? Contact us" would be built on the resolver's degraded cap, the very
                // figure the notice says not to trust.
                orgsFacts && !thisGroup?.cap_reduced ? <BillingOrgsLine facts={orgsFacts} dict={dict} locale={locale} /> : undefined
              }
            />
          </div>
        )}

        {/* Operator console (SPEC-6 §B1/B2) — the Pro Plus multi-org command
            center. Sits with the group panel (its "Add organisation" scrolls
            there) and the credit wallet; shown only to the operator group's
            payer. "Top up" reuses the A4 Buy Credits modal; the per-org editor
            PUTs the cap via /api/billing/group/allocation. */}
        {showOperator && operator && (
          <OperatorConsole
            poolBalance={operator.poolBalance}
            members={operator.members}
            resetsInDays={creditsView.grantResetsInDays}
            addOrgHref="#billing-group"
            packs={onSaleCreditPackOptions(currency)}
            currency={currency}
            dict={dict}
            locale={locale}
          />
        )}

        {/* Payment methods — card entry stays in Stripe's iframe (SAQ A). */}
        {isPayer && overview && (
          <section id="payment-methods" className="card mb-6 p-5">
            <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
              {t(dict, "billing.paymentMethods")}
            </h2>
            {overview.cardsUnavailable ? (
              <CardsUnavailableNotice />
            ) : (
              <PaymentMethodsManager
                methods={overview.paymentMethods}
                autoOpen={status === "trialing" && overview.paymentMethods.length === 0}
              />
            )}
            {/* Official "Powered by Stripe" lockup on the card-entry surface —
                Stripe's brand policy, linked to stripe.com. */}
            <div className="mt-4 border-t border-slate-100 pt-3">
              <PoweredByStripe variant="blurple" width={110} className="inline-block opacity-70 transition hover:opacity-100" />
            </div>
          </section>
        )}

        {/* Billing details — address drives automatic_tax; VAT/GST id prints
            on invoices and flips EU B2B to reverse charge. */}
        {isPayer && overview && (
          <section className="card mb-6 p-5">
            <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
              {t(dict, "billing.billingDetails")}
            </h2>
            <BillingDetailsCard
              name={overview.billingName}
              address={overview.billingAddress}
              taxIds={overview.taxIds}
            />
          </section>
        )}

        {/* Invoices — Stripe-hosted view/PDF links; we never render documents. */}
        {isPayer && overview && (
          <InvoiceList
            invoices={overview.invoices}
            heading={t(dict, "billing.invoices")}
            dict={dict}
            locale={locale}
          />
        )}

        {/* A former payer's OWN invoices from when they paid for this group.
            Scoped to their tenure(s) by getFormerPayerInvoices — never the
            current payer's, whose name/address the PDFs would carry (#privacy).
            Read-only, same look as the payer's list. */}
        {!isPayer && (
          <InvoiceList
            invoices={pastInvoices}
            heading={t(dict, "billing.pastInvoices.title")}
            note={t(dict, "billing.pastInvoices.note")}
            dict={dict}
            locale={locale}
          />
        )}

        {/* Usage: five meters (competitions, dashboards, members, teams, clubs) and ONE link to the credits wallet. It opens Seazn credits,
            the side the Credits tab leads with; the AI side is one tap away on the tab's own switch. A meter is read-only information, so
            it is drawn for every viewer, a covered guest owner included. */}
        <section className="card mb-6 p-5">
          <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
            {t(dict, "billing.usage")}
          </h2>
          <BillingUsageBars rows={usage} dict={dict} manageCreditsHref={routes.creditsStream(orgSlug)} />
        </section>

        {/* Event Pass (PR 6 Task 11): the passes this organisation bought (local rows, so not gated on `overview`, and kept by a covered owner,
            read-only), then, for an owner who may buy one, the Community ticket or the Pro pitch above the competitions a pass could be
            bought for. Draws nothing at all when there is none of either. The price is "From": the offer names no rung, so it quotes the
            ladder's floor. While the Event Pass sale is on it is the buyer's price with its "N% off": the pass checkout charges the sale,
            and the sentences have a `{price}` slot, so it is the plain-text form (`inlineSalePrice`), not the struck-through component. */}
        <BillingPassSection
          purchases={passes}
          offer={passOffer}
          orgSlug={orgSlug}
          invoicesListed={!!overview && overview.invoices.length > 0}
          dict={dict}
          locale={locale}
        />

        {/* Upgrade / plan comparison. Shown on Community, and also when a paid
            plan has LAPSED (raw pro, resolver → community) so a lapsed payer
            has a way back — the summary's resubscribe CTA anchors here. */}
        {upgradeFees && (
          <section id="upgrade" className="card p-5">
            <h2 className="mb-4 text-xs font-semibold uppercase tracking-wide text-purple-600">
              {t(dict, "billing.upgradeToPro")}
            </h2>
            {/* Stacks under `xs` — two 160px columns don't fit a 375px phone. */}
            <div className="mb-5 grid gap-3 text-sm xs:grid-cols-2">
              <div className="rounded-xl border border-slate-200 p-4">
                <p className="mb-1 font-semibold text-slate-700">Community</p>
                <p className="text-2xl font-bold text-slate-800">
                  {t(dict, "billing.plan.free")}
                </p>
                <ul className="mt-3 space-y-1 text-slate-500">
                  {figureRow(upgradeRows?.community.f1)}
                  {figureRow(upgradeRows?.community.f2)}
                  {figureRow(upgradeRows?.community.f3)}
                  {upgradeFees.community !== null && (
                    <li>✓ {t(dict, "billing.community.f4", { fee: upgradeFees.community })}</li>
                  )}
                  <li className="text-slate-300">✗ {t(dict, "billing.community.f5")}</li>
                  <li className="text-slate-300">✗ {t(dict, "billing.community.f6")}</li>
                  <li className="text-slate-300">✗ {t(dict, "billing.community.f7")}</li>
                </ul>
              </div>
              <div data-testid="pro-card" className="min-w-0 rounded-xl border-2 border-purple-500 bg-purple-50 p-4">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
                  <p className="font-semibold text-purple-700">Pro</p>
                  {/* The sale, said once on the card: its percent and who it is for. Lime on night, as the chip is everywhere else. */}
                  {proSale !== null && (
                    <span className="flex flex-wrap items-center gap-1.5">
                      <span
                        data-testid="discount-chip"
                        className="inline-flex items-center whitespace-nowrap rounded-full bg-lime-400 px-2 py-1 text-[11px] font-bold leading-none text-night"
                      >
                        {t(dict, "discount.chip", { percent: proSale.percent })}
                      </span>
                      <span className="inline-flex items-center whitespace-nowrap rounded-full bg-white px-2 py-1 text-[11px] font-semibold leading-none text-purple-700 ring-1 ring-purple-200">
                        {t(dict, "discount.newSubscribers")}
                      </span>
                    </span>
                  )}
                </div>
                {/* Two price tiles, the yearly one first (annual leads, v3/07 §4). Each carries its price with /yr or /mo, and its own buy
                    button (purple: only the summary's is lime). On sale a tile says the first payment and the return to the list price; with
                    no sale it prints the list price. */}
                <div className="grid min-w-0 gap-3">
                  {(["annual", "monthly"] as const).map((interval) => (
                    <div
                      key={interval}
                      data-testid={`pro-tile-${interval}`}
                      className="flex min-w-0 flex-col gap-1.5 rounded-xl border border-purple-200 bg-white p-3"
                    >
                      <p className="text-xs font-semibold text-purple-700">
                        {t(dict, interval === "annual" ? "billing.tile.yearly" : "billing.tile.monthly")}
                      </p>
                      {proSale !== null ? (
                        <p data-testid={`pro-tile-${interval}-price`} data-pro-sale-line className="text-sm font-semibold text-slate-800 [overflow-wrap:anywhere]">
                          {proFirstPaymentLine({ dict, interval, currency, percent: proSale.percent, months: proSale.months })}
                        </p>
                      ) : (
                        <p data-testid={`pro-tile-${interval}-price`} className="text-2xl font-bold text-slate-800">
                          {/* price-site: list the no-sale branch of the proSale ternary above, so list is what is charged */}
                          {formatMinor(proPrice(interval, currency), currency)}
                          <span className="text-base font-normal text-slate-500">{t(dict, interval === "annual" ? "billing.perYr" : "billing.perMo")}</span>
                        </p>
                      )}
                      {interval === "annual" && (
                        <>
                          <p className="text-xs text-slate-600">
                            {/* price-site: list the plan's own monthly equivalent of the yearly price, stated beside the sale on purpose */}
                            {formatMinor(Math.round(proPrice("annual", currency) / 12), currency)}
                            {t(dict, "billing.perMoBilledYearly")}
                          </p>
                          <p className="text-xs text-emerald-700">{t(dict, "billing.annualSaves")}</p>
                        </>
                      )}
                      <div className="mt-auto pt-1">
                        <UpgradeButton
                          interval={interval}
                          label={trialAvailable ? t(dict, "billing.cta.startTrial") : t(dict, "billing.cta.goPro")}
                          ariaLabel={t(dict, TILE_BUTTON_NAME[interval][trialAvailable ? "trial" : "pro"])}
                          ghost={interval === "monthly"}
                        />
                      </div>
                    </div>
                  ))}
                </div>
                <ul className="mt-3 space-y-1 text-slate-700">
                  {figureRow(upgradeRows?.pro.f1)}
                  {figureRow(upgradeRows?.pro.f2)}
                  {upgradeFees.pro !== null && <li>✓ {t(dict, "billing.pro.f3", { fee: upgradeFees.pro })}</li>}
                  <li>✓ {t(dict, "billing.pro.f4")}</li>
                  <li>✓ {t(dict, "billing.pro.f5")}</li>
                  <li>✓ {t(dict, "billing.pro.f6")}</li>
                  <li>✓ {t(dict, "billing.pro.f7")}</li>
                </ul>
                <p className="mt-3 text-xs text-slate-600">
                  {trialAvailable ? t(dict, "billing.trialCopy.available") : t(dict, "billing.trialCopy.used")}
                </p>
                {/* Eligible implies the trial is still available (both read `trial_used_at`), but the line is asked of the trial itself: it says
                    the discount lands on the first payment AFTER the trial, so it is only true where a trial comes first. */}
                {proSale !== null && trialAvailable && (
                  <p data-testid="pro-sale-trial" className="mt-1 text-xs text-slate-600">
                    {proAfterTrialLine({ dict, months: proSale.months })}
                  </p>
                )}
              </div>
              {/* The Pro Plus card that used to sit here is gone with the
                  plan (entitlements v18, V393) — Pro is the top of this
                  ladder now; W3 owns the redesigned Contact-us strip. */}
            </div>
            {/* The second "Pro Plus goes straight to checkout" button row
                that used to sit here is gone with the plan (entitlements
                v18, V393); Pro's two tiles above carry the only self-serve
                checkout buttons now. */}
          </section>
        )}
      </SettingsShell>
    </>
  );
}
