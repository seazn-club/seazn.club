"use client";
// Event Pass state for the competition currently in view (v3/07 §3, v17 #301).
//
// The competition layout resolves every fact a gate needs ONCE per request —
// does a `competition_passes` row exist for this competition and at which rung,
// is the org on a paid plan, what currency does it buy in, and (if a row
// exists) WHY the pass has stopped applying if it has — and provides them here,
// so every gate under /o/[orgSlug]/c/[compSlug] reads an answer instead of
// issuing its own query. Client islands (UpgradeGate and friends) cannot query
// Postgres at all, which is the other half of why this crosses the RSC boundary
// as plain props.
//
// The default is deliberately the ABSENT/SAFE value on all of them: org-level
// pages have no competition in scope and never mount this provider, and a gate
// there must keep behaving exactly as it does today (offer Pro, no "already
// owned" state). Making the absent case indistinguishable from "community org,
// no pass" means an island can call the hooks unconditionally, wherever it
// renders.
//
// NOTE: pass presence is about the ROW EXISTING, never about payment.
// `competition_passes.stripe_payment_intent` is nullable — a staff-granted pass
// carries no intent and is fully active. Nothing downstream may filter on it.
import { createContext, startTransition, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { PASS_KEYS, type Currency, type PassKey } from "@/lib/currency";
import type { PassLockReason } from "@/lib/entitlements";
// Type-only: the line is finished on the server (lib/event-pass-dates.ts) and this client file only carries it, so no date is ever
// formatted in the browser and the server's text and the browser's cannot differ.
import type { PassLine } from "@/lib/event-pass-dates";
import { onSale } from "@/lib/on-sale";
import { isDiscountMonths, isDiscountPercent } from "@/lib/discount-products";
import { limitStep, type LimitStep, type ViewerPlan } from "@/lib/viewer-plan";

interface PassContext {
  /**
   * The RUNG on the `competition_passes` row for the competition in view, or
   * null when there is no row. Carries the rung and not just a boolean so the
   * surfaces that say "this competition has a pass" can name WHICH one.
   * `usePassActive()` still answers the plain row question.
   */
  passKey: PassKey | null;
  /**
   * The org's RESOLVED plan is not community — i.e. `isPaidPlan(orgPlanKey())`
   * as `lib/entitlements.ts` computes it, degradations and all. Derived on the
   * server so no plan-key vocabulary crosses into the client bundle.
   */
  paidPlan: boolean;
  /**
   * The currency this org would be CHARGED in — `preferredCurrency(org.id)`,
   * resolved on the server (a subscription's currency, then the switcher cookie,
   * then Accept-Language). A client island cannot compute any of that: cookies
   * and the org's subscription are both server-side, which is why the paywall
   * quoted a hardcoded "usd" to every reader on earth until v17 #294.
   */
  currency: Currency;
  /**
   * v17 #301 — WHY the held pass has stopped applying, or why none may be
   * bought; `null` while neither. Named server-side by `passLockReason` in
   * `lib/entitlements.ts`, the ONE place the arms live, from the database's own
   * answer about the pass, and never re-derived here: a second copy of the rule
   * is exactly how the UI and the resolver drift apart again.
   */
  lockReason: PassLockReason | null;
  /**
   * The rungs this org may still BUY here (v17 #327). The whole ladder on a free
   * plan; on a paid plan only the rungs that beat it.
   *
   * Carried so a buy surface can quote the floor of what is ACTUALLY for sale:
   * a price for something the checkout would refuse is the #294 mis-sale.
   */
  sellableRungs: readonly PassKey[];
  /**
   * The pass's dates as one finished line (plan C2b), or null where the competition holds no pass. Finished on the server, in the
   * viewer's language and the organisation's zone, so a client island draws it and never formats a date itself.
   */
  passLine: PassLine | null;
  /**
   * The org's resolved plan as a paywall classes it (`viewerPlanFrom(orgPlanKey())`), resolved by the layout. Carried so a refusal that
   * is plain text (no `UpgradeGate` to take the plan as a prop) can still name the right next step: a Pro organisation at its limit is
   * sent to the Event Pass, never to "raise your plan". `unknown` outside a competition and where an omission leaves it: the step is
   * then the plan, what every refusal said before.
   */
  viewerPlan: ViewerPlan;
  /**
   * The pass this competition holds is bigger than Pro on the divisions a competition can hold AND the teams or players a division can
   * hold (`passOutgrowsProIn`, read by the layout from the plan table, only for a competition that holds a pass). False where no pass is
   * held; TRUE where the table could not be read (fails closed: the reader is sent to us, never to a plan that may hold less). It decides one thing: whether a gate at a pass's own ceiling may still say "Go Pro". It may
   * not, when the pass holds more than Pro does.
   */
  passAbovePro: boolean;
  /**
   * The Pro sale for THIS organisation's billing group, or null (discount switch, Task 4): the switch is on AND the group has never had
   * Pro, which the layout judges with the checkout's own predicate (`proSaleTerms`). It is ONE value, the percent and the sale's length in
   * months together, so a mount cannot quote the percent and forget the length (tsc refuses it); a value that arrives with no valid months
   * anyway (a cast, a stale test double) is read as NO sale rather than as a guessed one-month sale. Null for every other reader, and where
   * the layout leaves it out, so a gate's Pro line reads exactly as it did before the switch existed. The layout's value is the FIRST PAINT: with an
   * `orgSlug` the provider replaces it by what `GET /api/billing/sale-percents` answers (`mergeSale`), because the layout outlives navigations.
   */
  proSale: { percent: number; months: number } | null;
  /**
   * The Event Pass sale's percent, or null (discount switch, Task 3c): the `event_pass` switch is on. The pass checkout applies the sale to
   * every buyer, so unlike the Pro sale there is no per-organisation test, and the layout reads it only where a pass is for sale here at
   * all. Carried so a gate can quote the buyer's price in its "from" line instead of a list price the checkout will not charge. Null where
   * the layout leaves it out, so a gate reads exactly as it did before the switch existed. Like the Pro sale, the layout's value is the first
   * paint; the fetched percent applies only where this competition has a pass to sell (`sellableRungs`), so it never turns "nothing to sell HERE" into a quote.
   */
  discountPercent: number | null;
}

/**
 * The two sale facts the paywalls quote, as ONE value so the layout's rendering and the route's answer are compared like with like: the Pro
 * sale (percent and length together, or null) and the Event Pass sale's percent (or null).
 */
export interface SaleTerms {
  proSale: { percent: number; months: number } | null;
  passPercent: number | null;
}

/**
 * What the paywalls show: the layout's `ssr` terms (the first paint), improved by `fetched`, the answer of `GET /api/billing/sale-percents`
 * (null while it has not answered, or when it failed: the layout's values stand, which is the offline first paint).
 *
 * The layout is built once and kept while a visitor moves between the pages below it, so what it rendered can be older than the visit. The
 * two facts are merged by different rules, on purpose:
 *   - PRO: the fetched value wins when there is one, including a fetched `null`. A layout that kept an old 35% is corrected by "no sale
 *     now", and a sale switched on since is picked up.
 *   - PASS: whether THIS competition has a pass to sell wins over the fetch. `passSellable` is the layout's own gate
 *     (`sellableRungs.length > 0`: no pass held, not past the line, something left to sell). Where nothing is sellable the percent is null
 *     whatever the organisation-level answer says, so the fetch can never turn "nothing to sell here" into a quote. Where something is
 *     sellable the fetched percent is taken as it is, including a fetched null (the sale was switched off) and a percent the layout did not
 *     have (the sale was switched on after it rendered).
 */
export function mergeSale(ssr: SaleTerms, fetched: SaleTerms | null, passSellable: boolean): SaleTerms {
  if (fetched === null) return ssr;
  const merged = { proSale: fetched.proSale, passPercent: passSellable ? fetched.passPercent : null };
  // An answer that says what the layout already said returns the layout's OWN object, so the context value keeps its identity and nothing
  // below re-renders. The first answer lands while the page below may still be hydrating; a new context value then forces React to
  // client-render a Suspense boundary that has not hydrated yet, and the streamed server copy of it is left in the page as a hidden
  // duplicate (two stage cards with one id).
  return sameTerms(ssr, merged) ? ssr : merged;
}

/**
 * The route's answer as `SaleTerms`, or null when it is not a well-formed answer (an error body, nothing, the wrong shape): a failed fetch,
 * so the layout's values stand. A Pro percent with no valid length is NO Pro sale rather than a guessed one-month sale, as at the layout.
 */
export function parseSalePercents(body: unknown): SaleTerms | null {
  if (typeof body !== "object" || body === null) return null;
  const { ok, data } = body as { ok?: unknown; data?: unknown };
  if (ok !== true || typeof data !== "object" || data === null) return null;
  const { pro_percent, pro_months, pass_percent } = data as Record<string, unknown>;
  for (const v of [pro_percent, pro_months, pass_percent]) if (v !== null && typeof v !== "number") return null;
  return {
    proSale: isDiscountPercent(pro_percent) && isDiscountMonths(pro_months) ? { percent: pro_percent, months: pro_months } : null,
    passPercent: isDiscountPercent(pass_percent) ? pass_percent : null,
  };
}

const sameTerms = (a: SaleTerms | null, b: SaleTerms): boolean =>
  a !== null && a.passPercent === b.passPercent && a.proSale?.percent === b.proSale?.percent && a.proSale?.months === b.proSale?.months;

/**
 * Asks the route for the sale terms on mount and again whenever the pathname changes (the layout persists across those navigations, so
 * this is what makes a sale switched off since read as off). Renders nothing. A request that is superseded is aborted, and a failed one is
 * ignored: the terms already held (the layout's, or the last answer) stand.
 *
 * Its own component, mounted only where an `orgSlug` is given, so a provider mounted without one (a test, an org-level page) needs no
 * router and makes no request.
 */
function SalePercentsFetcher({ orgSlug, onTerms }: { orgSlug: string; onTerms: (terms: SaleTerms) => void }) {
  const pathname = usePathname();
  useEffect(() => {
    const ctl = new AbortController();
    void fetch(`/api/billing/sale-percents?org=${encodeURIComponent(orgSlug)}`, { cache: "no-store", signal: ctl.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: unknown) => {
        const terms = parseSalePercents(body);
        if (terms !== null && !ctl.signal.aborted) onTerms(terms);
      })
      .catch(() => {});
    return () => ctl.abort();
  }, [orgSlug, pathname, onTerms]);
  return null;
}

const CompetitionPassContext = createContext<PassContext>({
  passKey: null,
  paidPlan: false,
  currency: "usd",
  lockReason: null,
  sellableRungs: PASS_KEYS,
  passLine: null,
  viewerPlan: "unknown",
  passAbovePro: false,
  proSale: null,
  discountPercent: null,
});

/**
 * Which Event Pass upsell is honest at this gate.
 *
 * - `none` — no pass, no paid plan (or no competition in scope): the $29 path
 *   is real and still offered.
 * - `held` — the org bought this competition's pass and it is STILL APPLYING.
 * - `ended` — the org bought this competition's pass, but it has stopped
 *   applying: its window is over. The row stays and the pass is never re-sold
 *   (one per competition, forever) but it is no longer lifting anything, so
 *   nothing may claim the org is still getting something from it. `held` used
 *   to swallow this case whole — v17 gap #301.
 * - `paid_plan` — the org is on a paid plan, so the pass is MOOT. Not merely
 *   redundant: every key the pass lifts, the paid matrix lifts further, so
 *   offering it sells the customer less than they already hold.
 * - `closed` — the competition is completed or archived, so no pass is sold for
 *   it, and NONE was ever held (#376). Distinct from `ended`, which reports
 *   a purchase that has stopped applying: there is no purchase here, so nothing
 *   to report as stopped — only a sale that is no longer available. `none`
 *   used to swallow this whole, which put the buy link on a checkout the route
 *   refuses with 410 Gone.
 */
export type PassGateState = "none" | "held" | "ended" | "paid_plan" | "closed";

/**
 * Provide the resolved Event Pass state to a competition subtree. Mounted by
 * `app/o/[orgSlug]/c/[compSlug]/layout.tsx`; nothing else should mount it (a page that read the
 * pass's row itself restates part of it with `CompetitionPassRowScope`).
 *
 * `passKey` is REQUIRED and carries null for "no pass" rather than pairing a
 * boolean with a rung: two sources for one fact is how a card ends up naming
 * one rung over a row that holds another.
 *
 * `paidPlan` defaults to false — the SAFE default, because it is today's
 * behaviour (offer the pass). Defaulting the other way would silently suppress
 * a real upsell for every community org the moment a caller forgot the prop.
 *
 * `currency` defaults to usd for the same reason: it is exactly what every
 * price under this provider rendered before v17 #294, so an omission degrades
 * to today rather than to a crash. The one production mount passes the real
 * `preferredCurrency`, and `pass-entry-points.test.ts` pins that it does.
 *
 * `lockReason` defaults to null on the same principle, pointed the other way:
 * "still applying" is what every call site meant before v17 #301, so an
 * omission cannot silently declare a live pass dead and strip an org of a
 * signal it paid for.
 */
export function CompetitionPassProvider({
  passKey,
  paidPlan = false,
  currency = "usd",
  lockReason = null,
  // Defaults to the WHOLE ladder for the same reason `currency` defaults to usd:
  // an omission has to degrade to the behaviour that shipped before #327, which
  // is "every rung is for sale", never to "nothing is".
  sellableRungs = PASS_KEYS,
  // Null for the same reason `lockReason` defaults to null: an omission says nothing about dates rather than the wrong thing.
  passLine = null,
  viewerPlan,
  // False for the reason `paidPlan` defaults to false: the safe default is today's behaviour (the plan stays on offer).
  passAbovePro = false,
  // Null for the same reason: no sale is today's behaviour (the list price).
  proSale = null,
  // Null for the same reason: no sale is today's behaviour (the list price).
  discountPercent = null,
  orgSlug,
  children,
}: {
  passKey: PassKey | null;
  paidPlan?: boolean;
  currency?: Currency;
  lockReason?: PassLockReason | null;
  sellableRungs?: readonly PassKey[];
  passLine?: PassLine | null;
  viewerPlan?: ViewerPlan;
  passAbovePro?: boolean;
  proSale?: { percent: number; months: number } | null;
  discountPercent?: number | null;
  /**
   * The organisation's slug (billing redesign PR 6, Task 5). Given, the provider asks `GET /api/billing/sale-percents?org=<slug>` on mount and
   * on every navigation and shows the answer over `proSale` / `discountPercent` (see `mergeSale`): the layout is kept across those
   * navigations, so what it rendered can be older than the visit. Omitted, nothing is fetched and the layout's values stand, which is what a
   * mount with no organisation in scope (a test double) wants.
   */
  orgSlug?: string;
  children: ReactNode;
}) {
  // The layout's own values are the first paint; a value that arrives with no valid months is NO sale (see `proSale` above).
  const ssr = useMemo<SaleTerms>(
    () => ({ proSale: proSale && isDiscountMonths(proSale.months) ? proSale : null, passPercent: discountPercent }),
    [proSale, discountPercent],
  );
  const [fetched, setFetched] = useState<SaleTerms | null>(null);
  // An answer identical to the one held is dropped, so a navigation that changed nothing re-renders no gate.
  // A transition, so an answer that does change the terms waits for hydration rather than forcing an unhydrated boundary to client-render.
  const onTerms = useCallback(
    (terms: SaleTerms) => startTransition(() => setFetched((held) => (sameTerms(held, terms) ? held : terms))),
    [],
  );
  const passSellable = sellableRungs.length > 0;
  const sale = useMemo(() => mergeSale(ssr, fetched, passSellable), [ssr, fetched, passSellable]);
  const value = useMemo(
    // `unknown` for an omission, for the reason `lockReason` defaults to null: it says nothing, rather than the wrong thing. Said here and not
    // as a destructure default, which `viewer-plan-coverage.test.ts` reads as a call site answering "unknown".
    () => ({ passKey, paidPlan, currency, lockReason, sellableRungs, passLine, viewerPlan: viewerPlan ?? ("unknown" as ViewerPlan), passAbovePro, proSale: sale.proSale, discountPercent: sale.passPercent }),
    [passKey, paidPlan, currency, lockReason, sellableRungs, passLine, viewerPlan, passAbovePro, sale],
  );
  return (
    <CompetitionPassContext.Provider value={value}>
      {orgSlug ? <SalePercentsFetcher orgSlug={orgSlug} onTerms={onTerms} /> : null}
      {children}
    </CompetitionPassContext.Provider>
  );
}

/**
 * A page that read the pass's row ITSELF, on this visit, restates the three facts that row decides (the rung, why it stopped applying, the
 * dates) for its whole subtree. The plan, the currency and the rungs on offer stay the layout's: they are not the row's.
 *
 * Why it exists: the competition layout is built once and kept while a visitor moves between the pages below it, so what it provided can be
 * older than the visit (a match started from another tab, a pass that has since ended). Restating only the line would let the card say
 * "Event Pass active" over "The pass ended on ..."; restating the rung and the lock reason beside it makes every island on the page, the entry
 * and any gate, agree with one read. Build the props with `passScopeOf` (server/usecases/event-pass), the one place a row becomes them.
 */
export function CompetitionPassRowScope({
  passKey,
  lockReason,
  passLine,
  children,
}: {
  passKey: PassKey | null;
  lockReason: PassLockReason | null;
  passLine: PassLine | null;
  children: ReactNode;
}) {
  const outer = useContext(CompetitionPassContext);
  const value = useMemo(() => ({ ...outer, passKey, lockReason, passLine }), [outer, passKey, lockReason, passLine]);
  return <CompetitionPassContext.Provider value={value}>{children}</CompetitionPassContext.Provider>;
}

/**
 * Does the org hold an Event Pass for the competition in view?
 *
 * Strictly the row question — it stays TRUE for an org that bought a pass and
 * later upgraded, because it did buy one. Ask `usePassGateState()` instead when
 * the question is "what should I offer here"; that one knows a paid plan makes
 * the pass moot.
 *
 * `false` outside a competition — this never throws for an unprovided context,
 * unlike the DictProvider hooks, because "no competition in scope" is a normal
 * place for a gate to render, not a wiring mistake.
 */
export function usePassActive(): boolean {
  return useContext(CompetitionPassContext).passKey !== null;
}

/**
 * WHICH rung the competition in view holds — null when it holds no pass.
 *
 * Strictly the row's own `pass_key`, with the same "presence, never payment"
 * semantics as `usePassActive()`. A surface that says a pass is active and
 * cannot say which one is naming the wrong product to a buyer; this is the only
 * thing on the client that knows the difference.
 */
export function usePassRung(): PassKey | null {
  return useContext(CompetitionPassContext).passKey;
}

/**
 * The currency prices under this provider must be quoted in.
 *
 * usd outside a competition — no provider, no org, nothing to resolve — which
 * is what every gate rendered everywhere before v17 #294.
 */
export function usePassCurrency(): Currency {
  return useContext(CompetitionPassContext).currency;
}

/**
 * WHY a held pass has stopped applying, or why none is sold here; `null` when
 * neither, or no competition in scope. Only worth reading when
 * `usePassGateState()` is `"ended"` or `"closed"`; a surface that just needs the
 * yes/no should use that instead.
 *
 * Carries the REASON rather than a boolean because the two want different
 * sentences: a pass whose window is over was bought and used, while a finished
 * competition that never held one has nothing to report as stopped.
 *
 * Like `usePassActive`/`usePassRung` this answers the PASS's own question and
 * ignores the plan — `usePassGateState()` is where the precedence lives.
 */
export function usePassLockReason(): PassLockReason | null {
  return useContext(CompetitionPassContext).lockReason;
}

/**
 * The pass's dates as one finished line, or null (no pass, or no competition in scope). Drawn as given: the server chose the words, the
 * zone and the language, so this never formats anything.
 */
export function usePassLine(): PassLine | null {
  return useContext(CompetitionPassContext).passLine;
}

/**
 * The one signal a paywall needs. Precedence is decided HERE, once.
 *
 * A paid plan beats everything: `lib/entitlements.ts` stops consulting
 * `competition_passes` entirely once the resolved plan is paid, so a gate that
 * fires for such an org was closed by its PLAN's ceiling. Explaining it with
 * "you've used everything the Event Pass includes" would name the wrong limit
 * and offer a credit against a purchase that may not exist.
 *
 * A locked pass beats "held": once `lockReason` is set the resolver has already
 * stopped honouring the row (SPEC-4 §7), so no surface may present it as still
 * active (v17 gap #301). It is not "none" either — the pass is never re-sold,
 * so offering the purchase again would be a second lie in the other direction.
 *
 * Note the ORDER of the last two: `passKey` is checked before `lockReason`,
 * and a lock reason with NO pass row resolves `closed` (#376) — never `ended`,
 * which would invent a purchase for a competition that never had one, and
 * never `none`, which would put the buy link on a sale the route answers with
 * 410 Gone.
 */
/** The rungs this org may still buy here (#327) — see `sellableRungs`. */
export function usePassSellableRungs(): readonly PassKey[] {
  return useContext(CompetitionPassContext).sellableRungs;
}

export function usePassGateState(): PassGateState {
  const { passKey, paidPlan, lockReason } = useContext(CompetitionPassContext);
  if (paidPlan) return "paid_plan";
  // No pass row, and the competition is past the line: `closed` (#376). This
  // used to resolve `none`, which put the buy link on a purchase the route
  // refuses with 410. It is NOT `ended` — nothing was bought, so there is no
  // purchase to report as stopped, which is what the note above was right
  // about and what `closed` exists to preserve.
  if (passKey === null) return lockReason !== null ? "closed" : "none";
  return lockReason !== null ? "ended" : "held";
}

/**
 * Where a refusal at a limit the Event Pass lifts sends its reader (see `limitStep`): the plan, the pass, or a conversation. Read from the
 * competition layout's own answers, so it agrees with the gate beside it. `viewerPlan` is for a surface outside a competition that
 * already holds the plan as a prop (the template gallery); omitted, the layout's is used.
 */
export function useLimitStep(viewerPlan?: ViewerPlan): LimitStep {
  const ctx = useContext(CompetitionPassContext);
  const gate = usePassGateState();
  return limitStep({
    viewerPlan: viewerPlan ?? ctx.viewerPlan,
    passGateState: gate,
    passOffered: ctx.sellableRungs.length > 0 && onSale("event_pass"),
    heldPassAbovePro: ctx.passAbovePro,
  });
}

/** The org's plan as a paywall classes it (`viewerPlanFrom(orgPlanKey())`), resolved by the competition layout; "unknown" outside one. */
export function useViewerPlan(): ViewerPlan {
  return useContext(CompetitionPassContext).viewerPlan;
}

/** The pass this competition holds is bigger than Pro on the limits a pass is bought for (see `passAbovePro`); false outside a competition. */
export function usePassAbovePro(): boolean {
  return useContext(CompetitionPassContext).passAbovePro;
}

/** The Pro sale (percent and length in months) for this organisation's billing group, or null (no sale, a group that has had Pro, or no competition in scope). */
export function useProSale(): { percent: number; months: number } | null {
  return useContext(CompetitionPassContext).proSale;
}

/** The Event Pass sale's percent for the competition in view, or null (no sale, or no competition in scope). */
export function usePassDiscountPercent(): number | null {
  return useContext(CompetitionPassContext).discountPercent;
}
