export const dynamic = "force-dynamic";
// Competition shell (v3/07 §3): resolves the Event Pass state for THIS
// competition once per request and provides it to every client island
// underneath, so gates stop being unable to ask. Every page below already
// declares force-dynamic; this repeats it because the layout itself does an
// uncached DB read.
//
// THREE facts, not one. "Is there a pass row" alone left an org already on a
// paid plan reading false, and the gate then offered it the Event Pass — which
// for a paid org is a DOWNGRADE, not a redundant sale: Pro's matrix is a strict
// superset of the pass's at every key the pass lifts. So the org's resolved plan
// rides along in the same read.
//
// The third is the pass's own RUNG plus the org's CURRENCY (v17 #294). Both
// exist only on the server — the rung is a column, the currency is a
// subscription/cookie/header resolution — and both are needed by client islands
// that were guessing: the paywall priced every reader on earth in hardcoded usd,
// and the "pass active" signals named the product family while two rungs sell at
// $29 and $59.
//
// The fourth is whether the pass STILL APPLIES (v17 gap #301). The read here
// was row existence and nothing more, so a pass the resolver had already
// stopped honouring reached every island underneath looking exactly like a
// live one, and they said "Event Pass active" to an org that was back on
// Community caps. Fixing it at the six surfaces would have been six copies of
// the rule; the question is asked once, here (`passLiveSql`, the resolver's
// own), and `passLockReason` names the answer.
//
// Deliberately NOT auth-gated. `requireCompetitionPage` 404s scorers and
// non-members, but the /o layout lets both through on purpose so an accepted
// official's fixture deep-link (design v2 §A2) can reach `requireFixturePage`
// further down. A layout that gated here would break that link before the page
// that owns the decision ever ran. Every child page still runs its own gate, so
// this adds no surface — only a boolean about a competition already in the URL.
//
// Anything unresolvable (missing org, missing competition, or a slug that only
// exists in slug_history) yields `false` and renders children untouched: the
// child page owns the 404 / permanent-redirect, and a pass state is never worth
// pre-empting it.
import { getCurrentUser, getOrgRole } from "@/lib/auth";
import { isPaidPlan, orgPlanKey } from "@/lib/entitlements";
import { getDictionary } from "@/lib/i18n";
import { resolveLocale } from "@/lib/resolve-locale";
import { passScopeOf, readPassRowOnce, type PassRowScope } from "@/server/usecases/event-pass";
import { PASS_KEYS, type Currency, type PassKey } from "@/lib/currency";
import { sellablePassRungs } from "@/lib/pass-vs-plan";
import { preferredCurrency } from "@/lib/currency-server";
import { orgBySlug, compBySlug } from "@/server/slug-resolve";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { viewerPlanFrom, type ViewerPlan } from "@/lib/viewer-plan";
import { passOutgrowsProIn } from "@/lib/pass-comparison";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";
import { log } from "@/server/logger";
import { sql } from "@/lib/db";
import { activeDiscounts } from "@/lib/discount-read";
import { proSaleTerms } from "@/lib/discount-eligibility";
import { passSalePercent } from "@/lib/pass-sale";

/**
 * `params` is a PROMISE in this version of Next and must be awaited —
 * confirmed in `node_modules/next/dist/docs/01-app/03-api-reference/
 * 03-file-conventions/layout.md` ("Props → params (optional): A promise that
 * resolves to an object containing the dynamic route parameters … You must use
 * async/await or React's `use` function"). The docs also offer a generated
 * `LayoutProps<'/o/[orgSlug]/c/[compSlug]'>` helper, but it only exists after
 * `next dev` / `next build` / `next typegen` has run, so `npx tsc --noEmit` on
 * a clean checkout would not see it. The explicit Promise type is what the rest
 * of this tree uses (see the sibling `/o/[orgSlug]/layout.tsx`).
 */
export default async function CompetitionLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ orgSlug: string; compSlug: string }>;
}) {
  const { orgSlug, compSlug } = await params;
  const { passKey, paidPlan, sellableRungs, currency, lockReason, passLine, viewerPlan, passAbovePro, proSalePercent: salePercent, proSaleMonths: saleMonths, discountPercent } = await passState(orgSlug, compSlug);
  return (
    <CompetitionPassProvider
      passKey={passKey}
      paidPlan={paidPlan}
      sellableRungs={sellableRungs}
      currency={currency}
      lockReason={lockReason}
      passLine={passLine}
      viewerPlan={viewerPlan}
      passAbovePro={passAbovePro}
      proSalePercent={salePercent}
      proSaleMonths={saleMonths}
      discountPercent={discountPercent}
    >
      {children}
    </CompetitionPassProvider>
  );
}

/**
 * Which pass rung does this competition hold, is the org on a paid plan, what
 * currency does it buy in, and is this competition past the line where a pass
 * applies (or may be sold) at all?
 *
 * The slug lookups go through the React-`cache()`d resolvers, which the org
 * layout and the child page already call with the same arguments — so in the
 * common request the extra work is the three reads below, issued CONCURRENTLY:
 * one round trip in wall-clock terms, and none depends on another.
 *
 * `pass_key` rather than `select 1`: same row, same index, one more column, and
 * it is the only place a client island can learn the rung (v17 #294).
 * `isPassKey` guards it rather than a cast — the column is `not null default
 * 'event_pass'` and a row that names a rung this build does not sell (a larger
 * pass the old app wrote) must degrade to a real label, not to a missing
 * dictionary key.
 *
 * The competition's `status` and whether its pass applies (`pass_live`, null
 * with no pass) ride the same lookup rather than adding a query: between them
 * they decide whether a pass lifts anything here, or may be sold here at all.
 * The read is FROM `competitions` and LEFT JOINs the pass (#376): the earlier
 * INNER join through `competition_passes` returned no row whatsoever for a
 * competition that had never been sold one, so the sale could not be judged in
 * the very case it has to be.
 *
 * The judgement itself is `passLockReason`'s, never this file's, and the pass's
 * window is the database's: `passLiveSql` calls the function the resolver and
 * `org_has_feature` call. A status list or a date comparison written here would
 * be a second copy.
 *
 * The pass's DATES (plan C2b) ride the same read (`readPassRowOnce`): `pass_at` is `pass_ends_at(...)` and `pass_started` says whether the
 * clock has begun, so one row answers waiting, running or ended. The line is finished HERE, on the server, in the viewer's language and the
 * organisation's venue zone, and crosses to the client as plain strings: a browser that formatted a date itself could print a different text
 * from the server's and fail to hydrate.
 *
 * Two things follow from where the line lives. First, only for a MEMBER of the organisation: this layout is not membership-gated (see the
 * top of the file), so a visitor who is not one would otherwise be sent the pass's dates in the page payload before the page below answers
 * them with a 404. Second, this layout is built once and kept while a visitor moves between pages below it, so what it provides about the
 * pass (the rung, whether it still applies, the line) can be older than the visit. The pages that draw the pass's state read the row
 * themselves on every visit, after their own membership check, and restate those three facts for their subtree (`CompetitionPassRowScope`);
 * this provider is what every other page under /c reads.
 *
 * `stripe_payment_intent` is NOT consulted: it is nullable by design (V271),
 * and a staff-granted pass with a null intent is fully active.
 *
 * The plan comes from `orgPlanKey`, the entitlement resolver's own derivation,
 * NOT from `subscriptions.plan_key` raw. The difference is customer-visible in
 * both directions: a live staff comp carries the Pro matrix with no Stripe
 * subscription at all (so must not be sold a pass), while a LAPSED comp and a
 * past_due subscription beyond its 14-day grace both still read `plan_key =
 * 'pro'` on the row yet resolve as community (so the pass genuinely lifts them
 * and must still be offered). Sharing the resolver's derivation is the only way
 * "what we sell" and "what we grant" cannot drift.
 */
async function passState(
  orgSlug: string,
  compSlug: string,
): Promise<
  PassRowScope & {
    paidPlan: boolean;
    sellableRungs: PassKey[];
    currency: Currency;
    viewerPlan: ViewerPlan;
    passAbovePro: boolean;
    proSalePercent: number | null;
    proSaleMonths: number | null;
    discountPercent: number | null;
  }
> {
  const none = {
    passKey: null,
    paidPlan: false,
    // Unresolvable org/competition: the child page owns the 404, and the rung
    // stays nominally for sale, which is what shipped before #327.
    sellableRungs: [...PASS_KEYS] as PassKey[],
    currency: "usd" as Currency,
    lockReason: null,
    passLine: null,
    viewerPlan: "unknown" as ViewerPlan,
    passAbovePro: false,
    proSalePercent: null,
    proSaleMonths: null,
    discountPercent: null,
  };
  const org = await orgBySlug(orgSlug);
  if (!org || "renamedTo" in org) return none;
  const comp = await compBySlug(org.id, compSlug);
  if (!comp || "renamedTo" in comp) return none;
  const [row, planKey, currency, member] = await Promise.all([
    // FROM the competition, and the pass LEFT-joined (#376): a competition with no pass still returns its status, so the sale can be
    // judged in the very case it has to be. The same read, once per request, as the pages below make for the state and dates they draw.
    readPassRowOnce(org.id, comp.id),
    orgPlanKey(org.id),
    preferredCurrency(org.id),
    viewerIsMember(org.id),
  ]);
  const hasPass = row?.pass_key != null;
  // The rung, why the pass stopped applying (judged for every competition, pass or none) and the dates: `passScopeOf` is where a row becomes
  // them, the one the pages below use too. Only a competition that holds a pass has dates, and only a member of its organisation is sent
  // them: the dictionary is read only then, so every other page under /c pays nothing for it.
  const locale = hasPass && member ? await resolveLocale() : null;
  const scope = passScopeOf(row, locale ? { locale, dict: await getDictionary(locale, "ui") } : undefined);
  const { lockReason } = scope;
  // `paidPlan` here means "the plan already covers everything a pass could add
  // to this competition", which is what every consumer of the flag actually
  // uses it for: `usePassGateState` returns `paid_plan` and the buy chip
  // disappears. Since v17 #327 that is no longer the same as "the org pays" —
  // the pass lifts Pro's entrant ceiling — and treating them as the same
  // would leave the sale the checkout now accepts with no way to reach it.
  //
  // Asked only when the org IS on a paid plan, so a community competition pays
  // for no extra query. A pass already held short-circuits it too: there is
  // nothing more to sell for that competition either way.
  const paid = isPaidPlan(planKey);
  // Nothing is sellable past the line — the route refuses it (410), so a rung
  // column here could only ever advertise a refusal. A held pass short-circuits
  // for the older reason: one pass per competition, forever (#248 Q4).
  const sellableRungs =
    hasPass || lockReason !== null
      ? []
      : ((await sellablePassRungs(PASS_KEYS, planKey, paid)) as PassKey[]);
  const covered = paid && sellableRungs.length === 0;
  // Is the pass this competition holds bigger than Pro on the limits it is bought for? Asked only for a competition that holds one, so
  // every other page under /c pays for no read. A table that cannot be read says YES, which fails CLOSED: the reader of a limit is then sent
  // to us ("contact"), where a "no" would tell them Pro is the step up from a pass that may well hold more than Pro does (D8b, M-c). The
  // one thing a guess may not do is send a customer to buy a plan that holds less than they already have.
  let passAbovePro = false;
  if (scope.passKey !== null) {
    try {
      passAbovePro = passOutgrowsProIn(await loadPricingMatrix(), scope.passKey);
    } catch (err) {
      passAbovePro = true;
      log.warn({ err, orgId: org.id, competitionId: comp.id }, "the plan table for the held pass could not be read; the gate sends the reader to us");
    }
  }
  // The Pro sale's percent and length, read together so one cannot arrive without the other.
  const proSale = paid || !member ? null : await proSaleFor(org.id);
  return {
    ...scope,
    paidPlan: covered,
    sellableRungs,
    currency,
    viewerPlan: viewerPlanFrom(planKey),
    passAbovePro,
    proSalePercent: proSale?.percent ?? null,
    proSaleMonths: proSale?.months ?? null,
    // The Event Pass sale (Task 3c), read only where a pass is for sale here: the pass checkout applies it to every buyer, so there is no
    // group rule to judge, and a competition that holds a pass, is past the line, or has nothing left to sell reads nothing and quotes none.
    discountPercent: sellableRungs.length > 0 ? await passSalePercent() : null,
  };
}

/**
 * The Pro sale for this organisation's billing group (discount switch, Task 4), for the paywalls' "Go Pro" line: the percent and the sale's
 * length in months while the `pro` switch is on AND the group has never had Pro, else null. Asked only of a member on an unpaid plan (the one reader a Go Pro button is
 * drawn for), and the group row is read only while the switch is on, so a sale that is off costs one cached read. The predicate is the
 * checkout's own (`lib/discount-eligibility.ts`) over the same two columns, so the line quotes what the checkout will carry. A read that
 * fails is "no sale": the gate prints the list price rather than the page failing.
 */
async function proSaleFor(orgId: string): Promise<{ percent: number; months: number } | null> {
  try {
    const pro = (await activeDiscounts()).pro;
    if (!pro) return null;
    const [group] = await sql<{ trial_used_at: string | null; stripe_subscription_id: string | null }[]>`
      select s.trial_used_at, s.stripe_subscription_id
      from organizations o join subscriptions s on s.id = o.subscription_id
      where o.id = ${orgId}`;
    return proSaleTerms(pro, group);
  } catch (err) {
    log.warn({ err, orgId }, "the Pro sale could not be read; the paywall quotes the list price");
    return null;
  }
}

/** Is the viewer a member of this organisation? The membership lists the org layout above already reads, through the same Redis cache-aside
 *  (`getCurrentUser`, `getOrgRole` over `getUserOrgs`), so a member costs no query of its own. Signed out, or a scorer who is not a member:
 *  no. */
async function viewerIsMember(orgId: string): Promise<boolean> {
  const user = await getCurrentUser();
  return user !== null && (await getOrgRole(orgId, user.id)) !== null;
}
