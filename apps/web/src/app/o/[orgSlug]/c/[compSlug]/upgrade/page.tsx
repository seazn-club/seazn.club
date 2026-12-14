export const dynamic = "force-dynamic";
// The Event Pass page (v3/07 §3, spec D10). One-time embedded checkout that
// upgrades THIS competition for PASS_WINDOW_DAYS from its first match (and never
// past PASS_SAFETY_STOP_DAYS after the purchase, lib/event-pass-window.ts),
// reconciled on return like the billing page (webhook optional).
//
// It was built for one visitor — a community owner who had not bought yet — and
// served four others badly. A non-owner got a price they cannot pay. A buyer who
// came back after hitting the pass's OWN ceiling got the same "you're all set"
// green box as one who came to admire the purchase, with no receipt, no next
// step and nothing to click but "back". And an org on a paid plan was shown
// "You're on Pro" and nothing else, on a page whose whole job is to explain what
// their competition can do.
//
// Eight states now, decided once in `upgradePageState()` and rendered here:
//
//   offer (owner)     the ticket, priced, with the buy button
//   offer (non-owner) the same ticket, no button — the price stays visible so
//                     they can take a number to whoever can spend it
//   owned             the stub flips to floodlit "active": bought-on date,
//                     receipt link, and the Pro step the dead end never offered
//   ceiling           a pass is held and something still blocked them; Pro only,
//                     with the blocked limit picked out
//   ended             the pass is on the record but has stopped applying — its
//                     days are over: PASS_WINDOW_DAYS after the first match, or
//                     PASS_SAFETY_STOP_DAYS after the purchase, whichever came
//                     first. The competition's status and end date play no part
//                     (v17 gap #301, rewritten by C2). The stub
//                     keeps the rung, the date and the receipt (nothing bought
//                     is deleted) but loses the floodlight, and the page stops
//                     claiming the pass is active. It is never re-offered, so
//                     the two doors out are the plan and the next edition.
//   closed            past the same line as `ended`, but NOTHING WAS EVER
//                     BOUGHT (#376). Its own panel rather than the ticket: the
//                     ticket carries a rung name, a purchase date and a receipt
//                     stub, and all three would be invented for a competition
//                     that never held a pass. No price, no buy button and no
//                     pass column in the table either — the checkout answers
//                     this sale with 410 Gone whatever the plan, so every one
//                     of them would advertise a refusal.
//   off_sale          the Event Pass is switched off (A3, config/on-sale.json)
//                     and this competition holds none. Its own panel, like
//                     `closed`: no price, no buy control, no pass column — the
//                     checkout answers this sale with 409 not_on_sale — and the
//                     plan card below stays, because a plan is a different sale.
//   paid_plan         NO TICKET AND NO PRICE ANYWHERE. Every boolean the pass
//                     lifts is already true on a paid plan, and Pro raises the
//                     caps the pass raises, so an offer here sells a DOWNGRADE —
//                     the defect f70b8e52 fixed in the paywall. The sales object is absent rather than disabled,
//                     which is the only version that cannot regress into a
//                     re-sale.
//                     Not a strict superset since V577, mind: the pass takes
//                     the entrant cap off entirely, above Pro's. The copy on
//                     this state says "features" for that reason, and whether
//                     Pro may buy the pass at all is #327.
//
// Every figure in the comparison is read from `plan_entitlements` at render
// time. See lib/pass-comparison.ts for why nothing is written down.
import type { CSSProperties } from "react";
import Link from "@/components/ui/console-link";
import { sql } from "@/lib/db";
import { checkoutTrialDays, competitionHasRefusedPassPayment, reconcilePassCheckout } from "@/lib/billing";
import { captureError } from "@/lib/sentry";
import { requireCompetitionPage } from "@/server/page-auth";
import { routes, searchOf } from "@/lib/routes";
import { PassUpgradeButton } from "@/components/pass-upgrade";
import { Tip } from "@/components/ui/tip";
import {
  isPassKey,
  PASS_KEYS,
  proPrice,
  type Currency,
  type PassKey,
} from "@/lib/currency";
import { passExceedsPlan, rungsExceedingPlan } from "@/lib/pass-vs-plan";
import { onSale } from "@/lib/on-sale";
import { activeDiscounts } from "@/lib/discount-read";
import { proSaleTerms } from "@/lib/discount-eligibility";
import { proAfterTrialLine, proFirstPaymentLine } from "@/lib/discount-pro-copy";
import { DiscountedPrice } from "@/components/discount-price";
import { passSalePercent } from "@/lib/pass-sale";
import { heldRungName, offeredRungName, passLadderOptions, type PassRungOption } from "@/lib/pass-ladder";
import { preferredCurrency } from "@/lib/currency-server";
import { resolveLocale } from "@/lib/resolve-locale";
import { getDictionary, t, type Dict, type Locale } from "@/lib/i18n";
import { isPaidPlan, orgPlanKey, passLockReason } from "@/lib/entitlements";
import { passDatesSql, passLiveSql, passStatusOfRow } from "@/lib/event-pass-window";
import { passDayText, passLine, passStopSpan, passWindowSpan, type PassLine } from "@/lib/event-pass-dates";
import { PassLineView } from "@/components/pass-line";
import { resolveVenueTz } from "@/lib/tz";
import { competitionHasPlay } from "@/server/usecases/event-pass";
import { planLabel } from "@/lib/plan-label";
import { FEE_BPS_KEY, feeNumber, isFeeBps } from "@/lib/fee-rate";
import { getPassPurchases, type PassPurchaseRow } from "@/server/usecases/billing-manage";
import { upgradePageState, type UpgradePageState } from "@/lib/upgrade-page-state";
import {
  PASS_COMPARE_FEATURES,
  PASS_COMPARE_ROWS,
  compareCell,
  rowCovers,
  type CompareCell,
  type MatrixCell,
} from "@/lib/pass-comparison";

/** `plan_key → feature_key → cell` for the plans a given state compares. */
type Matrix = Map<string, Map<string, NonNullable<MatrixCell>>>;

/** Read beside the comparison rows: not a table row, but the one cell "no limit on how many competitions" is true of (see `ProNext`). */
const PRO_COMPETITIONS_FEATURE = "competitions.max_active";
const MATRIX_FEATURES: string[] = [...PASS_COMPARE_FEATURES, PRO_COMPETITIONS_FEATURE];

async function readMatrix(planKeys: string[]): Promise<Matrix> {
  const rows = await sql<
    { plan_key: string; feature_key: string; bool_value: boolean | null; int_value: number | null }[]
  >`
    select plan_key, feature_key, bool_value, int_value
    from plan_entitlements
    where plan_key in ${sql(planKeys)} and feature_key in ${sql(MATRIX_FEATURES)}`;
  const matrix: Matrix = new Map(planKeys.map((k) => [k, new Map()]));
  for (const r of rows)
    matrix.get(r.plan_key)?.set(r.feature_key, { bool: r.bool_value, int: r.int_value });
  return matrix;
}

export default async function CompetitionUpgradePage({
  params,
  searchParams,
}: {
  params: Promise<{ orgSlug: string; compSlug: string }>;
  searchParams: Promise<{ checkout?: string; session_id?: string; feature?: string }>;
}) {
  const { orgSlug, compSlug } = await params;
  const sp = await searchParams;
  const page = await requireCompetitionPage(orgSlug, compSlug, { tail: "/upgrade", search: searchOf(sp) });
  const orgId = page.org.id;
  const compId = page.competition.id;

  // Reconcile straight from Stripe on return from checkout (best-effort,
  // idempotent) — the pass must lift gates before any webhook lands, and this
  // read decides which state the buyer lands in.
  if (sp.checkout === "success" && sp.session_id) {
    await reconcilePassCheckout(orgId, sp.session_id);
  }

  const [[compRow], planKey, currency, locale, [subRow], passUnderReview] = await Promise.all([
    // Presence is ROW EXISTENCE. `stripe_payment_intent` is nullable (V271) and
    // a staff-granted pass is fully active; it is selected only to tell a
    // PURCHASE from a GRANT further down, where the difference decides whether
    // a receipt can be promised at all.
    // `pass_key` names the RUNG (v17 #294).
    // `pass_live` says whether the pass is still APPLYING (v17 gap #301), asked
    // of the function the resolver asks, in the query that reads the row, so the
    // row and the verdict about it cannot be read a moment apart. What it means
    // together with the competition's status is `passLockReason`'s.
    //
    // FROM the competition, LEFT JOINing the pass (#376) — the same correction
    // the layout needed, and the same single round trip. The old INNER join
    // through `competition_passes` returned no row whatsoever for a competition
    // that had never been sold one, so `status` was never read and the sale could
    // not be judged in the very case it has to be. `page.competition` cannot
    // supply the status instead: it is a cached `{id, name, slug}` slug
    // resolution shared with every other console page, and widening it would put
    // a lifecycle read behind a 60-second cache.
    sql<
      {
        purchased_at: Date | string | null;
        stripe_payment_intent: string | null;
        pass_key: string | null;
        status: string;
        pass_live: boolean | null;
        pass_started: boolean | null;
        pass_at: Date | null;
        org_tz: string | null;
      }[]
    >`
      select cp.purchased_at, cp.stripe_payment_intent, cp.pass_key, c.status, ${passLiveSql(sql)} as pass_live, ${passDatesSql(sql)},
             o.timezone as org_tz
      from competitions c
      join organizations o on o.id = c.org_id
      left join competition_passes cp on cp.competition_id = c.id
      where c.id = ${compId}
      limit 1`,
    // The resolver's derivation, NOT `subscriptions.plan_key` raw — see
    // lib/upgrade-page-state.ts. pass-checkout/route.ts now judges eligibility
    // through this same `isPaidPlan(orgPlanKey(...))`, so the page and the route
    // agree: a lapsed comp or a past_due org beyond its 14-day grace is both
    // OFFERED a pass here and allowed to buy it there. orgPlanKey resolves
    // through the billing group (org→subscription join) internally.
    orgPlanKey(orgId),
    preferredCurrency(orgId),
    resolveLocale(),
    // The group's `trial_used_at` (v17 gap #354): the Go Pro CTA below must ask
    // the SAME question the checkout does — `checkoutTrialDays` — rather than
    // promise a trial a second, independent read might disagree with.
    // `stripe_subscription_id` rides along for the Pro sale (discount switch, Task 4): the group qualifies for it only while it has never had
    // Pro, which is `lib/discount-eligibility.ts` over these two columns, the very predicate the checkout route applies to the same row.
    sql<{ trial_used_at: string | null; stripe_subscription_id: string | null }[]>`
      select s.trial_used_at, s.stripe_subscription_id from organizations o join subscriptions s on s.id = o.subscription_id
      where o.id = ${orgId}`,
    // A payment for THIS competition was taken and then refused by the mint
    // guard (v17 gap #326, V342). Read here rather than inferred from the
    // reconcile above, because the reconcile only runs on the return from
    // checkout and this state has to survive every later visit — including the
    // webhook-only case, where the buyer never came back through the return URL
    // at all. Without it the page renders its ordinary offer, buy button and
    // all, to someone whose money we are already holding.
    //
    // WRAPPED, defaulting to FALSE — and both halves of that are deliberate.
    //
    // WRAPPED (#326 review round 3), because this page is a READ surface with no
    // money-moving side effect that never touched `pass_mint_refusals` before
    // this feature. Deployed ahead of V342 an unwrapped read 500s the whole
    // upgrade page: "the table does not exist yet" is not the same fact as "a
    // refusal exists", and the query cannot tell them apart.
    //
    // FALSE, not true (#326 review round 4) — this reverses the default this
    // catch shipped with, for the reason the `!pass` conjunct above exists.
    // `upgrade.passUnderReview` says "Your payment for this competition went
    // through … please don't pay again". On a read failure we do not know WHO
    // that is true for, and defaulting true renders it to every viewer of every
    // pass-less competition — including everyone during the very
    // deploy-ahead-of-V342 window this catch was added for. That is the same
    // false statement about someone's money that round 2 removed, arrived at
    // through a different door, and at far greater scale.
    //
    // Defaulting false claims nothing it cannot verify. The cost is that ONE
    // genuinely refused buyer sees a buy button — and clicking it is safe,
    // because `POST /api/billing/pass-checkout` reads the same table WITHOUT a
    // catch and refuses. So the trade is "a confusing dead click for one person
    // who cannot be charged" against "a false money claim shown to everyone",
    // and the route being the authority is what makes the first one survivable.
    // `pass-checkout-plan-gate.test.ts` pins that the route read stays unwrapped
    // precisely because this default now leans on it.
    //
    // Not silent: logged AND sent to Sentry. `console.error` alone reaches no
    // pager here (no `captureConsoleIntegration` is registered), so wrapping had
    // traded a loud failure for an invisible one.
    competitionHasRefusedPassPayment(compId).catch((err) => {
      console.error(
        `[billing] could not read pass_mint_refusals for competition ${compId} — ` +
          `rendering the ordinary page and leaving the refusal to the checkout route`,
        err,
      );
      captureError(err, {
        orgId,
        route: "upgrade/page",
        extra: { competitionId: compId, read: "pass_mint_refusals" },
      });
      return false;
    }),
  ]);
  const dict = await getDictionary(locale, "ui");

  // The pass row, or null — narrowed off the joined row's own nullable columns
  // rather than off row existence, which since the LEFT JOIN above is a fact
  // about the COMPETITION. `pass_key` is `not null` on the table, so it is null
  // here only when the join found nothing; `purchased_at` is carried into the
  // narrowing as well so the non-null date every consumer below relies on is
  // established once, here, instead of asserted at each use.
  const pass =
    compRow && compRow.pass_key !== null && compRow.purchased_at !== null
      ? {
          purchased_at: compRow.purchased_at,
          stripe_payment_intent: compRow.stripe_payment_intent,
          pass_key: compRow.pass_key,
        }
      : null;

  const paidPlan = isPaidPlan(planKey);
  // Asked with or without a pass row (#376). The old `pass ? … : null` asked the
  // question only where the answer could not matter: a finished competition that
  // never held a pass read `null` and fell through to the ordinary offer, whose
  // Buy button the checkout route answers with 410 Gone.
  const lockReason = compRow ? passLockReason(compRow.status, compRow.pass_live) : null;
  // v17 #327 — which rungs, if any, still raise something this PAID plan caps.
  // Asked only for a paid org with no pass: every rung beats community (so the
  // ordinary offer needs no query at all), and a paid org that already holds one
  // cannot buy a second for the same competition. The answer comes from
  // `plan_entitlements`, which is the same table the comparison below renders,
  // so the page cannot offer a column it would then show as no improvement.
  //
  // This list drives an OFFER — the columns beside a paying customer's plan and
  // the ladder under them. Whether the pass is on sale at all is the registry's
  // answer (`passOnSale` below), so a switched-off pass shows none of it.
  const exceedingRungs =
    paidPlan && !pass
      ? ((await rungsExceedingPlan(PASS_KEYS, planKey)) as PassKey[])
      : [];
  const state = upgradePageState({
    paidPlan,
    hasPass: !!pass,
    lockReason,
    isOwner: page.org.role === "owner",
    feature: sp.feature ?? null,
    exceedingRungs,
    passOnSale: onSale("event_pass"),
  });
  /** The #327 branch: a paying customer is being shown a pass, and why. */
  const beyondPlan = state.kind === "offer" && state.beyondPlan;

  // The pass's dates (plan C2b), finished HERE, in this page's language and the organisation's zone: the same line, from the same row, as
  // the competition page prints. Only where a pass exists: an unsold competition has no dates, and `none` yields null.
  const venueTz = resolveVenueTz(null, compRow?.org_tz);
  const line: PassLine | null =
    pass && compRow ? passLine({ dict, locale, tz: venueTz, status: passStatusOfRow(compRow), now: new Date() }) : null;
  // What the offer says about when the 30 days start. It asks the PURCHASE's own question (`competition_has_play`, through
  // `competitionHasPlay`), not a copy of it, so "start when you buy" is said exactly when the purchase will start the clock then. Only the
  // unsold offer is worded by it.
  const played = state.kind === "offer" ? await competitionHasPlay(compId) : false;

  // Which rung this competition holds, if any. A stored key that is not a rung
  // we sell (a larger-pass row the old app wrote) falls back to the one rung —
  // the same rule the reconcile and webhook paths apply (lib/billing.ts) —
  // because a ticket naming no rung at all is worse than one naming the rung
  // every historic row actually carries.
  const heldKey = pass?.pass_key;
  const heldRung: PassKey = isPassKey(heldKey) ? heldKey : "event_pass";

  // A paid org that HOLDS a pass which beats its plan (#337). Since V344 that
  // pass is not dormant — the resolver takes the better of the two per axis —
  // so the panel's "your plan already includes every Event Pass feature" would
  // be a plain falsehood for a holder on Pro, on the one screen that exists
  // to explain what they have.
  const heldExceeds = paidPlan && !!pass && (await passExceedsPlan(heldRung, planKey));

  // A paid org is compared against ITS OWN plan, never against a pass column —
  // rendering the $29 column for a Pro reader is the soft version of the same
  // downgrade sale.
  //
  // Once a pass is held, the held rung's column replaces the offered one: a
  // second pass column on the owned or ceiling state would advertise a purchase
  // this product cannot complete — the same defect as the paid-plan downgrade
  // sale, pointed the other way.
  //
  // The one paid-plan exception is #327: when a rung genuinely exceeds the plan
  // it gets a column beside it, because the whole claim being made to a paying
  // customer is "this raises something your plan caps" — and the comparison is
  // where they check that for themselves. Only a rung that exceeds the plan,
  // never as a matter of course: a pass column beside Pro that adds nothing
  // would be the downgrade sale.
  //
  // A CLOSED competition (#376) drops the rung for a third reason, and it is
  // the one that made the table a defect rather than a stale detail: the org can
  // buy neither, at any price, because the checkout refuses the sale outright.
  // The comparison is the page's SECOND offer surface, and a pass column here
  // advertises in figures exactly what the panel above has just refused.
  //
  // OFF SALE (A3) drops them for the same reason: a column is an offer, and the checkout refuses this sale whatever the plan.
  const closedToPasses = state.kind === "closed" || state.kind === "off_sale";
  const columns: string[] = paidPlan
    ? ["community", planKey, ...exceedingRungs]
    : pass
      ? ["community", heldRung, "pro"]
      : closedToPasses
        ? ["community", "pro"]
        // A comparison column IS an offer — it is where a reader checks the case
        // for spending the money. The off-sale state above drops it, so this arm
        // only ever runs while the pass can be bought. The HELD arm keeps naming
        // whichever rung was bought.
        : ["community", ...PASS_KEYS, "pro"];
  const [matrix, purchases] = await Promise.all([
    readMatrix(columns),
    // Only fetched where a receipt is rendered: one Stripe call per pass the ORG
    // holds, and no state but these two shows one.
    // "ended" included (v17 gap #301): the purchase is still a purchase.
    // Nothing bought is deleted, and the receipt is the concrete proof of that
    // on the one screen where an org is being told its pass has stopped
    // working.
    state.kind === "owned" || state.kind === "ceiling" || state.kind === "ended"
      ? getPassPurchases(orgId)
      : Promise.resolve<PassPurchaseRow[]>([]),
  ]);
  const receipt = purchases.find((p) => p.competitionId === compId) ?? null;

  // The ladder the stub offers (spec A7). Caps come out of the SAME
  // `matrix` the comparison table below renders from, so the two halves of this
  // page cannot quote different limits for the same rung. Only ever rendered in
  // the `offer` state — a paid org's `columns` has no pass rows at all, and the
  // ticket it gets is the held stub or nothing.
  // `.int` is read WITHOUT `?? null`: a stored NULL (no cap) and a missing row are different facts (F2-2) and the ladder prints them
  // differently, so collapsing the second into the first would turn a data fault into "Format maximum" / "Unlimited divisions".
  const rungCaps = (planKey: PassKey) => ({
    entrants: matrix.get(planKey)?.get("entrants.per_division.max")?.int,
    divisions: matrix.get(planKey)?.get("divisions.per_competition.max")?.int,
  });
  // The tip beside the buy link says what the pass's card rate is against Community's. Both come out of the same `matrix` the table
  // below prints, and a rate that cannot be read as one (absent, NULL, out of band) drops the tip — a footnote — rather than print
  // a hole or a stale figure. The rung is the first one ON SALE that has a readable rate.
  const feeBpsOf = (plan: string) => matrix.get(plan)?.get(FEE_BPS_KEY)?.int;
  const passFeeBps = PASS_KEYS.map((k) => feeBpsOf(k)).find(isFeeBps);
  const communityFeeBps = feeBpsOf("community");
  const passTipVars =
    isFeeBps(passFeeBps) && isFeeBps(communityFeeBps)
      ? { passFee: feeNumber(passFeeBps, locale), fee: feeNumber(communityFeeBps, locale), window: passWindowSpan(dict, locale) }
      : null;
  const ladderOptions: PassRungOption[] = passLadderOptions(currency, {
    event_pass: rungCaps("event_pass"),
  })
    // #327: a paid org is offered ONLY the rungs that beat its plan. Filtering
    // here rather than in `passLadderOptions` keeps the ladder itself a pure
    // function of price and caps — and it is not cosmetic: `rungCaps` reads the
    // matrix, which for a paid org carries only the exceeding rungs, so an
    // unfiltered ladder would read the missing rung's caps as `undefined` (no
    // row at all, which the ladder prints as a dash: a data fault, F2-2) for a
    // rung it never loaded, and offer a rung this org cannot buy.
    .filter((o) => !beyondPlan || exceedingRungs.includes(o.key));


  const purchasedAt = pass ? new Date(pass.purchased_at) : null;
  // v17 gap #354 — the SAME predicate the embedded checkout builds its
  // `trial_period_days` from (lib/billing.ts): an org whose `trial_used_at`
  // is already set must not be promised a trial the checkout will not grant.
  const trialAvailable = checkoutTrialDays(subRow) > 0;
  // The Pro sale, for the "go Pro next" card only (ProNext is not drawn on a paid plan). Judged on the group's own row, so a group that has had
  // Pro sees today's price; a failed read is "no sale" and the card renders at the list price.
  const proSale =
    state.kind !== "paid_plan" && !paidPlan ? proSaleTerms((await activeDiscounts().catch(() => null))?.pro, subRow) : null;
  // The Event Pass sale (discount switch, Task 3c), for the ladder only, which is drawn only on the offer: every other state shows no price to
  // pay, so it reads nothing. The pass checkout applies the same coupon to every buyer, so there is no per-group rule here.
  const passSale = state.kind === "offer" ? await passSalePercent() : null;

  const ceilingFeature = state.kind === "ceiling" ? state.feature : null;
  const title =
    state.kind === "paid_plan"
      ? t(dict, "upgrade.titlePlan", { name: page.competition.name })
      : pass
        ? t(dict, "upgrade.titleOwned", { name: page.competition.name })
        : t(dict, "upgrade.title", { name: page.competition.name });

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="page-title">{title}</h1>

      {/* Said BEFORE the ticket: the buy control below is refused server-side
          (409) while this is true, and a control that fails after the click is
          exactly the dead end this sentence exists to remove. Amber rather than
          red — nothing the reader did is wrong, and their money is not lost.

          `&& !pass` is NOT belt-and-braces, and the state it excludes is the one
          the alert email's own remedy walks staff into (#326 review round 2).
          The alert says "record the pass at the rung actually paid for", and
          stamping `pass_mint_refusals.resolved_at` is a SEPARATE manual step
          with no UI — so "pass granted, refusal not yet resolved" is not just
          reachable, it is the expected intermediate state of the documented
          fix. Without this conjunct the page tells a customer who has just been
          made whole that we are holding their money and will refund them,
          directly above their active pass ticket: a false statement about
          someone's money, which is worse than the silence this banner replaced.

          Ordered `passUnderReview && !pass` rather than the reverse only so the
          rare flag short-circuits first; both are already in hand. */}
      {passUnderReview && !pass && (
        <p
          role="status"
          className="mt-4 rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          {t(dict, "upgrade.passUnderReview")}
        </p>
      )}

      {/* v17 #327 — a PAYING customer is being shown a pass, which needs saying
          out loud. Without this line the page reads as an upsell to someone who
          has already bought the bigger thing; with it, the claim is specific and
          the comparison table underneath is where they check it. Rendered above
          the ticket because it is the reason the ticket is there at all. */}
      {beyondPlan && (
        <p className="mt-4 rounded-xl bg-slate-100 px-4 py-3 text-sm text-slate-700">
          {t(dict, "upgrade.beyondPlan", { plan: planLabel(planKey) })}
        </p>
      )}

      {state.kind === "paid_plan" ? (
        <PlanPanel
          dict={dict}
          planKey={planKey}
          orgSlug={orgSlug}
          orgName={page.org.name}
          holdsPass={!!pass}
          passAdds={heldExceeds}
        />
      ) : state.kind === "off_sale" ? (
        <OffSalePanel dict={dict} />
      ) : state.kind === "closed" ? (
        <ClosedPanel
          dict={dict}
          state={state}
          nextEditionHref={routes.competitionNew(orgSlug)}
        />
      ) : (
        <Ticket
          dict={dict}
          locale={locale}
          state={state}
          currency={currency}
          competitionId={compId}
          competitionName={page.competition.name}
          orgName={page.org.name}
          receipt={receipt}
          // The day it was bought or granted, in the organisation's zone like every other date on this page: the server's or the
          // browser's zone would print the day before or after it for an organisation far from UTC.
          purchasedOn={purchasedAt ? passDayText(locale, venueTz, purchasedAt) : null}
          granted={!!pass && !pass.stripe_payment_intent}
          heldRung={heldRung}
          ladderOptions={ladderOptions}
          passSale={passSale}
          line={line}
          played={played}
        />
      )}

      <Comparison
        dict={dict}
        locale={locale}
        columns={columns}
        matrix={matrix}
        // Whichever pass columns are on screen: both while both are for sale,
        // the held one afterwards. Derived rather than listed so it can never
        // name a column `columns` does not have.
        highlight={paidPlan && !beyondPlan ? null : columns.filter(isPassKey)}
        ceilingFeature={ceilingFeature}
      />

      {/* The table shows each offer's OWN matrix, which for a paying reader is
          half the story: beside Pro's own caps and card fee, a pass column's
          figures can read as a downgrade they are about to buy. They are not — the
          resolver takes the better of the two per axis (V344), so the only line
          that changes for this reader is the one the pass raises. Said here
          rather than by rewriting the table, because the table's job is to show
          what each offer IS. */}
      {beyondPlan && (
        <p className="mt-3 text-xs text-slate-500">{t(dict, "upgrade.beyondPlanTable")}</p>
      )}

      {state.kind === "offer" && (
        <p className="mt-3 flex items-start gap-1.5 text-xs text-slate-500">
          <span>
            {t(dict, "upgrade.slotNote")} {t(dict, "upgrade.creditsNote")}
          </span>
          {passTipVars && <Tip id="billing.event-pass" small vars={passTipVars} />}
        </p>
      )}

      {/* `!paidPlan`, not just `kind !== "paid_plan"` (#327): the new
          beyond-plan offer IS the `offer` kind, and ProNext's whole content is
          "go Pro next" — a Pro subscriber does not need selling their own plan. */}
      {state.kind !== "paid_plan" && !paidPlan && (
        <ProNext
          dict={dict}
          state={state}
          currency={currency}
          orgSlug={orgSlug}
          orgName={page.org.name}
          trialAvailable={trialAvailable}
          proSale={proSale}
          proCompetitionsUnlimited={matrix.get("pro")?.get(PRO_COMPETITIONS_FEATURE)?.int === null}
        />
      )}

      <p className="mt-8">
        <Link
          href={routes.competition(orgSlug, compSlug)}
          className="text-sm font-medium text-purple-700 hover:underline"
        >
          ← {t(dict, "upgrade.backToCompetition")}
        </Link>
      </p>
    </main>
  );
}

/**
 * The ticket. The page's one bold object, and the only place state is signalled:
 * the STUB carries it, which is where a real ticket carries whether it has been
 * used. Unsold it prints a price; held it goes floodlit — night, lime tick,
 * condensed caps — because that is already this console's vocabulary for "this
 * is on" (globals.css `.app-eyebrow`, the LIVE fixture treatment task 17 and
 * task 19 both used for the pass). The green box it replaces belonged to no
 * palette in this product.
 */
function Ticket({
  dict,
  locale,
  state,
  currency,
  competitionId,
  competitionName,
  orgName,
  receipt,
  purchasedOn,
  granted,
  heldRung,
  ladderOptions,
  passSale,
  line,
  played,
}: {
  dict: Dict;
  locale: Locale;
  /**
   * `paid_plan`, `closed` and `off_sale` are handled by their own panels above. The
   * exclusion is load-bearing, not tidiness: this component's stub renders
   * `<PassUpgradeButton canBuy={state.canBuy}>` in its else-branch, and
   * `closed` also carries a `canBuy`, so a `closed` state reaching here would
   * typecheck perfectly and render a Buy button on the exact page this change
   * exists to stop selling from. `off_sale` is the same hazard with a 409 behind it.
   */
  state: Exclude<UpgradePageState, { kind: "paid_plan" } | { kind: "closed" } | { kind: "off_sale" }>;
  currency: Currency;
  competitionId: string;
  competitionName: string;
  orgName: string;
  receipt: PassPurchaseRow | null;
  /** The day the pass was bought (or granted), already written in the organisation's zone; null where there is no pass. */
  purchasedOn: string | null;
  granted: boolean;
  /** The rung on the pass this competition holds; ignored unless one is held. */
  heldRung: PassKey;
  /** Both rungs, smallest first. Rendered only in the unsold state. */
  ladderOptions: PassRungOption[];
  /** The Event Pass sale's percent for the ladder (a price drawn in option A), or null with no sale. Read only on the offer. */
  passSale: number | null;
  /** The pass's dates, finished on the server; null where there is no pass. Printed on the owned, ceiling and ended states. */
  line: PassLine | null;
  /** Has anything been played here? Words the unsold offer: the 30 days start at the first match, or when you buy. */
  played: boolean;
}) {
  const held = state.kind === "owned" || state.kind === "ceiling";
  // A pass that is still ON THE RECORD but no longer applying (v17 gap #301).
  // Kept separate from `held` throughout rather than folded into it: the two
  // share a shape — same stub, same rung, same receipt — but say opposite
  // things about whether the org's limits are currently lifted, and every place
  // below that treats them alike is a place that would have to be re-checked if
  // that ever stopped being true.
  const ended = state.kind === "ended";

  return (
    <section
      className="pass-ticket mt-6 flex flex-col overflow-hidden rounded-2xl bg-white shadow-[0_1px_2px_rgba(21,11,54,0.06),0_18px_40px_-24px_rgba(21,11,54,0.45)] sm:flex-row"
      data-pass-ticket
    >
      <div className="flex-1 p-6 sm:p-8">
        <p className="app-eyebrow">{t(dict, "upgrade.eventPass")}</p>
        <h2 className="app-display mt-3 text-2xl font-bold text-slate-900 sm:text-3xl">
          {competitionName}
        </h2>
        <p className="mt-1 text-sm text-slate-500">{orgName}</p>

        {state.kind === "ceiling" ? (
          <>
            <p className="mt-5 text-sm font-semibold text-slate-900">
              {t(dict, "upgrade.ceiling.title")}
            </p>
            <p className="mt-1 text-sm text-slate-600">
              {t(
                dict,
                state.liftable ? "upgrade.ceiling.included" : "upgrade.ceiling.notIncluded",
              )}
            </p>
          </>
        ) : state.kind === "ended" ? (
          <>
            <p className="mt-5 text-sm font-semibold text-slate-900">
              {t(dict, "pass.entry.ended")}
            </p>
            {/* The pass's own ended line: nothing is deleted, the day it ended, and that the plan's limits apply again. */}
            {line && <PassLineView line={line} size="body" className="mt-1" />}
          </>
        ) : (
          <>
            <p className="mt-5 text-sm text-slate-600">
              {t(dict, held ? "upgrade.active.body" : played ? "upgrade.introPlayed" : "upgrade.intro", {
                // The figures are the window constants, written as that many days in this language; never typed into the dictionary.
                window: passWindowSpan(dict, locale),
                stop: passStopSpan(dict, locale),
              })}
            </p>
            {/* An owned pass says when it ends (or, before the first match, when it ends at the latest), under the sentence about what it
                unlocks. The offer has no line: there are no dates until there is a pass. */}
            {held && line && <PassLineView line={line} size="body" className="mt-2" />}
          </>
        )}
      </div>

      {/* The perforation: a dashed rule with a punched bite at each end.
          Vertical between body and stub on desktop, horizontal when the stub
          stacks underneath. See globals.css `.ticket-seam`. */}
      <div className="ticket-seam" aria-hidden />

      <div className="ticket-stub flex flex-col justify-center gap-3 p-6 text-center sm:w-56 sm:p-7">
        {held || ended ? (
          <div data-pass-active={held || undefined} data-pass-ended={ended || undefined}>
            {/* `.app-eyebrow` is the console's floodlit "this is on" device —
                condensed caps with a lime tick. An ended pass gets the plain
                muted treatment instead: wearing the lit one over "Event Pass
                ended" would contradict the words inside it, and on this stub
                the badge is read before the prose. */}
            <p
              className={
                ended
                  ? "justify-center text-[0.6875rem] font-semibold uppercase tracking-wide text-white/70"
                  : "app-eyebrow justify-center"
              }
            >
              {t(dict, ended ? "pass.entry.ended" : "upgrade.active.title")}
            </p>
            {/* WHICH pass. The attribute carries the KEY, matching the dashboard
                seal and <CompetitionPassEntry>. It was a valueless flag here, so
                `[data-pass-held-rung="event_pass"]` — which is how the other
                two are selected — silently matched nothing on this page: a
                selector that can only ever be wrong, never red. */}
            <p
              data-pass-held-rung={heldRung}
              className={`app-display mt-2 text-sm font-bold ${ended ? "text-white/80" : "text-lime-300"}`}
            >
              {heldRungName(dict, heldRung)}
            </p>
            {purchasedOn && (
              <p className="mt-3 text-xs text-white/70">
                {t(dict, granted ? "upgrade.owned.granted" : "upgrade.owned.bought", { date: purchasedOn })}
              </p>
            )}
            {/* The amount is deliberately NOT reprinted here. It is on the
                receipt, one click away, and a large "$29" on a stub that used
                to carry a price reads as a price — on the one page whose worst
                possible failure is selling the same pass twice. Holding that
                invariant ("no price anywhere once a pass is held") is worth
                more than a figure the buyer already knows. */}
            {/* Only ever a real Stripe-hosted invoice. A grant has none because
                nothing was charged; a Stripe read that failed has none because
                we could not look — and a dead "receipt" link is worse than the
                sentence that explains why there isn't one. */}
            {receipt?.hostedInvoiceUrl ? (
              <a
                href={receipt.hostedInvoiceUrl}
                target="_blank"
                rel="noreferrer"
                data-pass-receipt
                className="mt-3 inline-block text-xs font-semibold text-lime-300 underline underline-offset-2 hover:text-lime-200"
              >
                {t(dict, "upgrade.owned.receipt")} ↗
              </a>
            ) : (
              !granted && (
                <p className="mt-3 text-xs text-white/60">
                  {t(dict, "upgrade.owned.receiptPending")}
                </p>
              )
            )}
          </div>
        ) : (
          // Two rungs means two prices, so the stub's single hero figure is
          // gone: it could only ever have been honest about one of them, and a
          // buyer choosing between sizes compares prices side by side. Each
          // rung now carries its own, and the ladder is the price display.
          <PassUpgradeButton
            competitionId={competitionId}
            options={ladderOptions}
            currency={currency}
            dict={dict}
            canBuy={state.canBuy}
            discountPercent={passSale}
          />
        )}
      </div>
    </section>
  );
}

/**
 * The competition is over, nothing ever bought (#376). Deliberately NOT the ticket: the
 * ticket renders a rung name, a purchase date and a receipt stub, and all
 * three would be invented here. A plain card says the true thing and offers
 * the one next step that exists.
 */
function ClosedPanel({
  dict,
  state,
  nextEditionHref,
}: {
  dict: Dict;
  state: Extract<UpgradePageState, { kind: "closed" }>;
  nextEditionHref: string;
}) {
  return (
    <section className="card mt-6 p-6" data-pass-closed-panel data-pass-closed-reason={state.reason}>
      <h2 className="app-display text-lg font-bold text-slate-900">
        {t(dict, "upgrade.closed.title")}
      </h2>
      {/* One sentence: a competition that never held a pass is closed to one for exactly one reason, that it is finished or archived. A
          pass that has run out is the ended ticket, never this panel; the layout reads `terminal` here and nothing else. */}
      <p className="mt-2 text-sm text-slate-600">{t(dict, "upgrade.closed.reasonTerminal")}</p>
      {/* Only for someone who can act on it. `canBuy` is the page's one word
          for "this viewer is the owner", and the one next step here, creating
          next season's competition, is owner work; a link an admin can only be
          refused by is a second dead end under a card that exists to remove one. */}
      {state.canBuy && (
        <Link
          href={nextEditionHref}
          data-pass-closed-link
          className="-my-1 mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-purple-700 underline decoration-purple-300 underline-offset-2 hover:text-purple-800 hover:decoration-purple-500"
        >
          {t(dict, "pass.entry.ended.nextEdition")} →
        </Link>
      )}
    </section>
  );
}

/**
 * The Event Pass is off sale and this competition holds none (A3). Same shape as `closed` and for the same reason it is not the
 * ticket: the ticket prints a price and mounts the buy control, and this sale is refused (409 `not_on_sale`). It says the one true
 * thing and ends there; the plan card the page renders under it is the next step that exists.
 */
function OffSalePanel({ dict }: { dict: Dict }) {
  return (
    <section className="card mt-6 p-6" data-pass-off-sale-panel>
      <h2 className="app-display text-lg font-bold text-slate-900">{t(dict, "upgrade.offSale.title")}</h2>
      <p className="mt-2 text-sm text-slate-600">{t(dict, "upgrade.offSale.body")}</p>
    </section>
  );
}

/**
 * The already-Pro panel. Deliberately NOT a ticket: no price, no buy button, no
 * `$29` anywhere in the subtree. A Pro reader is told what their plan already
 * does for this competition and where to manage it, and — if the competition
 * happens to hold a pass from before the upgrade — that the pass is still
 * theirs, because it survives a downgrade (U15) and a silent page would read as
 * if the $29 had been absorbed.
 */
function PlanPanel({
  dict,
  planKey,
  orgSlug,
  orgName,
  holdsPass,
  passAdds,
}: {
  dict: Dict;
  planKey: string;
  orgSlug: string;
  orgName: string;
  holdsPass: boolean;
  /** The held pass beats this plan on some axis (#337) — so it is not dormant,
   *  and the panel must not claim the plan already includes everything. */
  passAdds: boolean;
}) {
  return (
    <section
      data-plan-covered
      className="mt-6 overflow-hidden rounded-2xl bg-[linear-gradient(135deg,var(--mk-night),var(--mk-night-2))] p-6 text-cream shadow-[0_18px_40px_-24px_rgba(21,11,54,0.45)] sm:p-8"
    >
      <p className="app-eyebrow !text-cream">{t(dict, "upgrade.pro.title")}</p>
      <h2 className="app-display mt-3 text-2xl font-bold sm:text-3xl">{planLabel(planKey)}</h2>
      <p className="mt-3 max-w-xl text-sm text-white/75">
        {t(dict, passAdds ? "upgrade.pro.bodyPassAdds" : "upgrade.pro.body", { org: orgName })}
      </p>
      {holdsPass && (
        <p data-pass-dormant className="mt-3 max-w-xl text-sm text-white/60">
          {t(dict, "upgrade.pro.dormantPass")}
        </p>
      )}
      <Link
        href={routes.billing(orgSlug)}
        className="btn btn-ghost mt-5 inline-block border-white/25 bg-white/10 px-5 py-2.5 text-cream hover:bg-white/20"
      >
        {t(dict, "upgrade.pro.billingCta")} →
      </Link>
    </section>
  );
}

/**
 * What actually changes, in figures, for the competition in the URL.
 *
 * A table because the content genuinely is a grid — three plans against nine
 * limits — and a reader deciding between them compares down a column. The
 * figures are `tabular-nums` so they line up like a scoreboard rather than
 * drifting by digit width.
 */
function Comparison({
  dict,
  locale,
  columns,
  matrix,
  highlight,
  ceilingFeature,
}: {
  dict: Dict;
  /** The viewer's locale: the fee row prints a decimal (2.5% reads "2,5" in French). */
  locale: Locale;
  columns: string[];
  matrix: Matrix;
  /** Plan columns to emphasise, or null when nothing is being sold. */
  highlight: string[] | null;
  ceilingFeature: string | null;
}) {
  const sold = (planKey: string) => !!highlight?.includes(planKey);
  const heading = (planKey: string) =>
    planKey === "community"
      ? t(dict, "upgrade.compare.free")
      : planKey === "event_pass"
        ? // Plain "Event Pass" while one rung sells, "Event Pass M" the day two
          // do — the same derived rule as the picker's stamp and buy button
          // (lib/pass-ladder.ts's `rungNamingRequired`).
          offeredRungName(dict, "event_pass", PASS_KEYS.length)
        : planLabel(planKey);

  return (
    <section className="mt-8">
      <h2 className="app-eyebrow">{t(dict, "upgrade.compare.title")}</h2>
      {/* Wide content scrolls inside its own container; the page body never
          scrolls sideways (v3/02 pattern 4).

          Focusable and named, because at 375 px this container really does
          overflow and its only content is a table — nothing inside it can take
          focus, so a keyboard user had no way to scroll it and axe flagged
          `scrollable-region-focusable` (serious) on the mobile audit added in
          task 22. `role="region"` + the section's own heading text is what
          turns the tab stop into something a screen reader can announce. */}
      <div
        className="relative mt-3 overflow-x-auto"
        tabIndex={0}
        role="region"
        aria-label={t(dict, "upgrade.compare.title")}
      >
        {/* BELOW md the table is a stack, not a grid of columns: each row's label sits on a line of its own and the plans
            share the line under it, side by side, in equal columns. The table that was here sized its columns by their
            longest word, and "competiciones" / "Maximum van het format" in the three plan columns plus a label column
            made it 334 (en) to 382 (es) px wide in a 288 px box, so the last plan sat past the edge. Equal thirds fit all
            four languages with no sideways scroll. `--cols` is the column count, set once on the table.

            ONE table in the DOM, branched by classes, never a second copy. Changing a table part's `display` can make a
            browser drop its table roles, so every part names its own role: the roles are what a screen reader reads, and
            they hold whatever `display` says. The plan's name is repeated above each figure for the eye only
            (`aria-hidden`; the column header is what a screen reader reads) so a figure far down the list is still
            under its plan. `relative` makes this box the containing block of the `sr-only` spans in the cells: absolutely
            positioned inside a scroller that was not positioned, they sat at the cell's own x and pushed the PAGE sideways. */}
        <table
          role="table"
          style={{ "--cols": columns.length } as CSSProperties}
          className="w-full min-w-0 border-collapse text-sm max-md:block sm:min-w-[22rem]"
        >
          <thead role="rowgroup" className="max-md:block">
            <tr role="row" className={`border-b border-purple-100 ${STACKED_ROW}`}>
              <th
                scope="col"
                role="columnheader"
                className="py-2 pr-3 text-left font-normal text-slate-500 max-md:hidden"
              >
                <span className="sr-only">{t(dict, "upgrade.compare.rowHeader")}</span>
              </th>
              {columns.map((planKey) => (
                <th
                  key={planKey}
                  scope="col"
                  role="columnheader"
                  // The column's PLAN KEY, not its label. `upgrade.compare.*`
                  // is copy and copy gets renamed — "Event Pass" became
                  // "Event Pass M" once, which silently
                  // emptied the downgrade-sale guard that had been matching on
                  // the heading text (f70b8e52). A guard has to name the thing
                  // that is being sold, and that is the key.
                  data-compare-col={planKey}
                  className={`px-2 py-2 text-center text-xs font-semibold uppercase tracking-wider md:w-24 ${
                    sold(planKey) ? "text-purple-700" : "text-slate-400"
                  }`}
                >
                  {heading(planKey)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup" className="max-md:block">
            {PASS_COMPARE_ROWS.map((row) => {
              const isCeiling = rowCovers(row, ceilingFeature);
              return (
                <tr
                  key={row.labelKey}
                  role="row"
                  data-ceiling-row={isCeiling || undefined}
                  className={`border-b border-slate-100 last:border-0 ${STACKED_ROW} ${
                    isCeiling ? "bg-lime-50/70" : ""
                  }`}
                >
                  <th
                    scope="row"
                    role="rowheader"
                    className="py-2.5 pr-3 text-left text-sm font-normal text-slate-600 max-md:col-span-full max-md:pb-1 max-md:pr-0 max-md:pt-2.5"
                  >
                    {isCeiling && (
                      <span
                        aria-hidden
                        className="mr-2 inline-block h-3 w-1 rounded-full align-middle bg-lime-400"
                      />
                    )}
                    {t(dict, row.labelKey)}
                    {row.noteKey && (
                      <span className="mt-0.5 block text-xs font-normal text-slate-500">{t(dict, row.noteKey)}</span>
                    )}
                  </th>
                  {columns.map((planKey) => (
                    <td
                      key={planKey}
                      role="cell"
                      className={`px-2 py-2.5 text-center tabular-nums max-md:pt-1 ${
                        sold(planKey)
                          ? "bg-purple-50/60 font-semibold text-purple-900"
                            : "text-slate-600"
                      }`}
                    >
                      <PlanNameAbove name={heading(planKey)} />
                      <Cell
                        dict={dict}
                        cell={compareCell(row.kind, matrix.get(planKey)?.get(row.features[0]), locale)}
                      />
                    </td>
                  ))}
                </tr>
              );
            })}
            <tr role="row" className={STACKED_ROW}>
              <th
                scope="row"
                role="rowheader"
                className="py-2.5 pr-3 text-left text-sm font-normal text-slate-600 max-md:col-span-full max-md:pb-1 max-md:pr-0 max-md:pt-2.5"
              >
                {t(dict, "upgrade.compare.appliesTo")}
              </th>
              {columns.map((planKey) => (
                <td
                  key={planKey}
                  role="cell"
                  className={`px-2 py-2.5 text-center text-xs max-md:pt-1 ${
                    sold(planKey)
                      ? "bg-purple-50/60 font-semibold text-purple-900"
                        : "text-slate-500"
                  }`}
                >
                  <PlanNameAbove name={heading(planKey)} />
                  {/* A pass upgrades ONE competition — the difference from a plan
                      is how many it covers. A pass column reading "every
                      competition" would promise a subscription. */}
                  {t(
                    dict,
                    isPassKey(planKey) ? "upgrade.compare.thisComp" : "upgrade.compare.everyComp",
                  )}
                </td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** A row of the comparison below `md`: the plan columns in equal thirds (or halves), the row's label across the top of them. */
const STACKED_ROW = "max-md:grid max-md:[grid-template-columns:repeat(var(--cols),minmax(0,1fr))]";

/** The plan's name above its figure, below `md` only, for the eye: the column header is what a screen reader reads. */
function PlanNameAbove({ name }: { name: string }) {
  return (
    <span aria-hidden data-plan-name className="mb-0.5 block text-[10px] font-normal uppercase tracking-wide text-slate-400 md:hidden">
      {name}
    </span>
  );
}

function Cell({ dict, cell }: { dict: Dict; cell: CompareCell }) {
  if (cell.type === "value") return <>{cell.text}</>;
  if (cell.type === "unlimited") return <>{t(dict, "upgrade.compare.unlimited")}</>;
  if (cell.type === "formatMax") return <>{t(dict, "upgrade.compare.formatMax")}</>;
  if (cell.type === "missing")
    return (
      <span title={t(dict, "upgrade.compare.unavailable")} className="text-slate-300">
        <span aria-hidden>—</span>
        <span className="sr-only">{t(dict, "upgrade.compare.unavailable")}</span>
      </span>
    );
  if (cell.type === "yes")
    return (
      <span title={t(dict, "upgrade.compare.included")}>
        <span aria-hidden>✓</span>
        <span className="sr-only">{t(dict, "upgrade.compare.included")}</span>
      </span>
    );
  return (
    <span title={t(dict, "upgrade.compare.excluded")} className="text-slate-300">
      <span aria-hidden>—</span>
      <span className="sr-only">{t(dict, "upgrade.compare.excluded")}</span>
    </span>
  );
}

/**
 * The step after the pass. This is the half of the page the old owned state did
 * not have at all: it confirmed a purchase and offered nothing next.
 *
 * At the ceiling it is the ONLY action, because there is nothing left to buy for
 * this competition — the same shape task 17 gave the pass-owned paywall.
 */
function ProNext({
  dict,
  state,
  currency,
  orgSlug,
  orgName,
  trialAvailable,
  proSale,
  proCompetitionsUnlimited,
}: {
  dict: Dict;
  state: UpgradePageState;
  currency: Currency;
  orgSlug: string;
  orgName: string;
  /** v17 gap #354 — `checkoutTrialDays(sub) > 0`, read where the page fetches
   *  the org's subscription. The CTA below drops its trial clause once this
   *  is false, whatever pass state put the card on screen. */
  trialAvailable: boolean;
  /** The Pro sale's percent and length in months for THIS group (`proSaleTerms`), or null: no sale, or a group that has had Pro. Null draws today's card exactly. */
  proSale: { percent: number; months: number } | null;
  /** Pro's `competitions.max_active` is a STORED NULL. A missing row is not "no limit", so it never reaches `true` here. */
  proCompetitionsUnlimited: boolean;
}) {
  const held = state.kind === "owned" || state.kind === "ceiling";
  // An ended pass reads as "already bought something here" for this panel's
  // purposes — the solid border and the "what's next" framing both still fit.
  // What it adds is the second door: the plan is not the only sensible move
  // when the competition itself is over.
  const ended = state.kind === "ended";

  return (
    <section className={`card mt-6 p-6 ${held || ended ? "" : "border-dashed"}`}>
      <p className="app-eyebrow">
        {t(dict, held || ended ? "upgrade.owned.nextTitle" : "upgrade.proCard.title")}
      </p>
      <p className="mt-2 text-3xl font-bold text-slate-900 tabular-nums">
        <DiscountedPrice
          fullMinor={proPrice("monthly", currency)}
          percent={proSale?.percent ?? null}
          currency={currency}
          dict={dict}
          suffix={<span className="text-base font-normal text-slate-500">{t(dict, "upgrade.perMonth")}</span>}
        />
      </p>
      {proSale !== null && (
        <p data-pro-sale-line className="mt-1 text-sm font-medium text-slate-700">
          {proFirstPaymentLine({ dict, interval: "monthly", currency, percent: proSale.percent, months: proSale.months })}
          {trialAvailable && <span className="font-normal text-slate-600"> {proAfterTrialLine({ dict, months: proSale.months })}</span>}
        </p>
      )}
      {/* The ended state gets its OWN body, not the owned one. That string
          opens "The pass stays with this competition whatever you do next",
          which reads as "it still works" — directly contradicting the card
          above, which has just said the pass stopped lifting this
          competition's limits. Two claims about the same purchase, in
          opposite directions, on one screen. The ended copy says the true
          part (the pass and its receipt are still here) without the part
          that stopped being true. */}
      <p className="mt-3 max-w-xl text-sm text-slate-600">
        {t(
          dict,
          ended
            ? "pass.entry.ended.nextBody"
            : held
              ? // "no limit on how many competitions" is a claim about Pro's competitions cap, so it is made only while that cell is a
                // stored NULL (the billing panel's "Unlimited competitions" row is guarded the same way).
                proCompetitionsUnlimited
                ? "upgrade.owned.nextBody"
                : "upgrade.owned.nextBodyCapped"
              : "upgrade.proCard.body",
          { org: orgName },
        )}
      </p>
      {/* Wrapped and wrapping: at 375px two buttons on one row would either
          overflow or squeeze, and `flex-wrap` lets the second drop under the
          first rather than shrinking both. */}
      <div className="mt-5 flex flex-wrap gap-3">
        <Link href={routes.billing(orgSlug)} className="btn btn-primary inline-block px-5 py-2.5">
          {t(dict, trialAvailable ? "upgrade.proCard.cta" : "upgrade.proCard.ctaNoTrial")} →
        </Link>
        {/* The honest alternative to a re-buy. The pass cannot be bought again
            for THIS competition (decision #248 Q4), but next season's edition
            is a new competition and can have its own — so this is the one
            place the product can still say yes. */}
        {ended && (
          <Link
            href={routes.competitionNew(orgSlug)}
            data-pass-next-edition
            className="btn btn-ghost inline-block px-5 py-2.5"
          >
            {t(dict, "pass.entry.ended.nextEdition")} →
          </Link>
        )}
      </div>
    </section>
  );
}
