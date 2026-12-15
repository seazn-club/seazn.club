export const dynamic = "force-dynamic";
import { sql } from "@/lib/db";
import { reconcileCheckout, hasLiveSubscription } from "@/lib/billing";
import { requireBillingPage } from "@/server/page-auth";
import { BillingBanner } from "@/components/billing-banner";
import { BillingSummary } from "@/components/billing-summary";
import { summaryModel, type SummaryViewer } from "@/lib/billing-summary";
import { UpgradeButton, DowngradeButton } from "@/components/billing-actions";
import { ResumeSubscriptionButton, RetryPaymentButton } from "@/components/billing-manage";
import type { PassOffer } from "@/components/billing-pass-section";
import type { PassCandidate } from "@/components/billing-pass-offer";
import { passPitchAxes, passTicketLines, planCapsActiveCompetitions } from "@/lib/billing-pass-pitch";
import {
  getBillingOverview,
  getFormerPayerInvoices,
  getPassPurchases,
} from "@/server/usecases/billing-manage";
import { getCreditsTab } from "@/server/usecases/credits-tab";
import {
  countActiveCompetitions,
  countClubsAndTeams,
  countMembers,
  countPublicDashboards,
} from "@/server/usecases/entitlement-freeze";
import { usageRows } from "@/lib/billing-usage";
import { type Subscription } from "@/lib/types";
import { getLimit, isPaidPlan, isPlanLapsed, orgPlanKey } from "@/lib/entitlements";
import { knownPlanKey } from "@/lib/plan-keys";
import { TrackOnMount } from "@/components/analytics-track-mount";
import { EVENTS } from "@/lib/analytics-events";
import { onSaleCreditPackOptions } from "@/lib/currency";
import { lowestPassRung } from "@/lib/pass-ladder";
import { inlineSalePrice } from "@/lib/discount-inline-price";
import { passSalePercent } from "@/lib/pass-sale";
import { canBuyPass } from "@/lib/pass-offerable";
import { activeDiscounts } from "@/lib/discount-read";
import { proSaleTerms } from "@/lib/discount-eligibility";
import { preferredCurrency } from "@/lib/currency-server";
import { planLabel } from "@/lib/plan-label";
import { Tip } from "@/components/ui/tip";
import { orgFacts } from "@/lib/billing-group-view";
import { listPayerGroups } from "@/server/usecases/billing-groups-list";
import { log } from "@/server/logger";
import { planFeeBps } from "@/server/usecases/registrations";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";
import { communityPlanRows, proPlanRows } from "@/lib/billing-plan-rows";
import type { MatrixData } from "@/lib/pricing-matrix";
import { feeBpsOrNull } from "@/server/usecases/registrations/fee-unread";
import { feeNumber } from "@/lib/fee-rate";
import { SettingsShell, navContext } from "../_components/settings-nav";
import { YourPlanSection } from "./_sections/your-plan";
import { WhosOnBillSection } from "./_sections/whos-on-bill";
import { PaymentInvoicesSection } from "./_sections/payment-invoices";
import { EventPassSection } from "./_sections/event-pass";
import { allocationConsole } from "@/server/usecases/operator-allocation";
import { IncomingTransferOffers } from "@/components/incoming-transfer-offers";
import { searchOf } from "@/lib/routes";
import { resolveLocale } from "@/lib/resolve-locale";
import { getDictionary, t } from "@/lib/i18n";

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

  // The one rung the page quotes (the offer names no rung, so it quotes the ladder's floor, the one rung sold today, as the pass's price, with no "from"). Its key picks the pass's column of the plan table; its amount is only ever printed through `inlineSalePrice`, in the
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
    compedUntilIso: sub?.comped_until ?? null,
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
    // Every viewer who does not pay is told the organisation is billed by someone else (a plain member reads "You pay: Nothing" otherwise); only
    // a guest owner is told WHO (their display name; never an email or an instrument). On a Community bill nobody pays, so the summary says
    // that instead (it reads the plan, not this flag).
    coveredBy: !isPayer ? { payerName: isGuestOwner ? (payer?.payer_name ?? null) : null } : null,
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
          tip={!isPayer ? <Tip id="billing.billed-by" className="ml-1 align-middle" /> : undefined}
        />

        {/* The four sections, in two columns from `md` and in ONE DOM: the order below is the phone order, and on a wide screen the columns fill
            top to bottom (left: Your plan then Who's on this bill; right: Payment and invoices then Event Pass), so the heights stay balanced
            instead of leaving a hole beside a short section. A column or a section with nothing to show renders nothing (`empty:hidden` takes an
            empty wrapper out of the flow), so no viewer is left with a gap; and when the right column is the empty one the left takes the whole width (`has-[...:empty]`) rather than sit in half of it. While the upgrade card is drawn (`#upgrade`, a Community or lapsed payer) the page is ONE column at every width, so Community and Pro sit
            side by side at full width and Payment and Event Pass follow underneath. Each section is a file under `_sections/`, takes what this page has
            already read, and carries its own anchor on its root (`#your-plan`, `#billing-group`, `#payment-invoices`, `#event-pass`). */}
        <div data-testid="billing-columns" className="grid gap-6 md:grid-cols-2 md:items-start md:has-[>[data-testid=billing-col-right]:empty]:grid-cols-1 md:has-[#upgrade]:grid-cols-1">
          <div data-testid="billing-col-left" className="flex min-w-0 flex-col gap-6 empty:hidden">
            <YourPlanSection
              orgSlug={orgSlug}
              dict={dict}
              locale={locale}
              viewer={viewer}
              summary={summary}
              planKey={planKey}
              status={status}
              cancelling={cancelling}
              hasStripeSubscription={hasStripeSubscription}
              periodEndIso={sub?.current_period_end ?? null}
              trialEndIso={sub?.trial_end ?? null}
              overview={overview}
              usage={usage}
              upgrade={upgradeFees ? { fees: upgradeFees, rows: upgradeRows, proSale, trialAvailable, currency } : null}
            />

            {/* Who's on this bill: the organisations this subscription covers, then the places-left line with its Contact link (what the
                Add-ons tab used to say, folded in), then the operator console. Payer-only. Placed directly under the plan because the plan
                card now describes the GROUP, and this is the list that makes that concrete. */}
            {isPayer && sub?.id && (
              <WhosOnBillSection
                subscriptionId={sub.id}
                userId={user.id}
                communityFeeBps={communityFeeBps}
                planKey={planKey}
                facts={orgsFacts}
                capReduced={!!thisGroup?.cap_reduced}
                operator={
                  showOperator && operator
                    ? {
                        poolBalance: operator.poolBalance,
                        members: operator.members,
                        resetsInDays: creditsView.grantResetsInDays,
                        packs: onSaleCreditPackOptions(currency),
                        currency,
                      }
                    : null
                }
                dict={dict}
                locale={locale}
              />
            )}
          </div>

          <div data-testid="billing-col-right" className="flex min-w-0 flex-col gap-6 empty:hidden">
            {/* Payment and invoices: the payer's card, billing details and invoices; for a covered viewer ONLY "Your past invoices" (R7). */}
            <PaymentInvoicesSection overview={overview} status={status} pastInvoices={pastInvoices} isPayer={isPayer} dict={dict} locale={locale} />

            {/* Event Pass (PR 6 Task 11): the passes this organisation bought (local rows, so not gated on `overview`, and kept by a covered
                owner, read-only), then, for an owner who may buy one, the Community ticket or the Pro pitch above the competitions a pass could
                be bought for. Draws nothing at all when there is none of either. The price carries no "from": the offer names no rung, so it quotes
                the ladder's floor, the one rung sold today. While the Event Pass sale is on it is the buyer's price with its "N% off": the pass checkout charges the
                sale, and the sentences have a `{price}` slot, so it is the plain-text form (`inlineSalePrice`), not the struck-through
                component. */}
            <EventPassSection
              purchases={passes}
              offer={passOffer}
              orgSlug={orgSlug}
              invoicesListed={!!overview && overview.invoices.length > 0}
              dict={dict}
              locale={locale}
            />
          </div>
        </div>
      </SettingsShell>
    </>
  );
}
