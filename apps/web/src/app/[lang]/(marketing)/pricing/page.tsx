import type { Metadata } from "next";
import { marketingMeta } from "@/lib/seo-meta";
import { Fragment } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { MarketingShell } from "@/components/marketing/marketing-shell";
import { TrackOnMount } from "@/components/analytics-track-mount";
import { EVENTS } from "@/lib/analytics-events";
import {
  CONTACT_US_CELL,
  buildPricingSections,
  sectionsForColumns,
  PRICING_PLAN_KEYS,
  PRICING_COLUMN_LABEL_KEY,
  type MatrixData,
  type PricingPlanKey,
  type PricingRow,
} from "@/lib/pricing-matrix";
import { FEE_BPS_KEY, feeNumber, isFeeBps } from "@/lib/fee-rate";
import { lowestPricedRung } from "@/lib/pass-ladder";
import { creditWorthMinor } from "@/lib/stream-credit-worth";
import { streamPacksOnSale } from "@/lib/stream-packs-on-sale";
import { shownStreamPack } from "@/lib/stream-pack-shown";
import { streamCost } from "@/server/relay/domain/stream-cost";
import { PRICING_RAIL_SPORTS, pricingRailKey, PRICING_RAIL_FOOTER_KEY } from "@/lib/pricing-rail";
import {
  FREE_CARD_BULLETS,
  PASS_CARD_BULLETS,
  PASS_FEE_BULLET_KEY,
  PRO_CARD_BULLETS,
  capsPhrase,
  cardBullets,
  MARKETING_SPAN_KEY,
} from "@/lib/pricing-cards";
import { PASS_SPAN, passSpanFor } from "@/lib/event-pass-dates";
import { passOutgrowsProIn } from "@/lib/pass-comparison";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";
import {
  formatMinor,
  PASS_KEYS,
  passPrice,
  proPrice,
  type Currency,
} from "@/lib/currency";
import { viewerCurrency } from "@/lib/viewer-currency";
import { getActiveOrgId, getCurrentUser, getUserOrgs } from "@/lib/auth";
import { pickActiveOrg } from "@/lib/active-org";
import { isPaidPlan, orgPlanKey } from "@/lib/entitlements";
import { passCtaVariant, type PassCtaVariant } from "@/lib/pass-cta";
import { canBuyPass, hasPassCandidate, isOrgPayer } from "@/lib/pass-offerable";
import { routes } from "@/lib/routes";
import { passPitchAxes, pitchLead, pitchRows } from "@/lib/billing-pass-pitch";
import { planLabel } from "@/lib/plan-label";
import { inlineSalePrice } from "@/lib/discount-inline-price";
import { onSale } from "@/lib/on-sale";
import { activeDiscounts } from "@/lib/discount-read";
import { DiscountedPrice } from "@/components/discount-price";
import { shownPrice } from "@/lib/discount-price";
import { proAfterTrialLine, proFirstPaymentLine } from "@/lib/discount-pro-copy";
import { CurrencySwitcher } from "@/components/currency-switcher";
import { Hint } from "@/components/ui/hint";
import { ProPriceCard } from "@/components/pro-price-card";
import { getDictionary, plural, t } from "@/lib/i18n";
import { streamLength } from "@/lib/stream-figures";
import { hasLocale } from "@/lib/i18n-constants";
import { contactHref } from "@/lib/contact";
import { BRAND_NAME, siteConfig } from "@/lib/site-config";
import { JsonLd, breadcrumbLd, faqLd, pricingSoftwareApplicationLd } from "@/components/seo/json-ld";

// The switcher cookie re-renders prices per request.
export const dynamic = "force-dynamic";

/** Per-column cell styling. A `Record` so a plan added to PRICING_PLAN_KEYS
 *  without a tone is a compile error, not an unstyled column. Every pass rung
 *  takes the lime the Event Pass card uses — one offer, however many sizes.
 *
 *  THE LIME IS #3f6212, not the #4d7c0f it shipped as. Measured in the browser:
 *  #4d7c0f on the ticket's cream (#f5f0e8) is 4.40:1, against WCAG 1.4.4's 4.5
 *  floor for normal text — the "Event Pass" eyebrow is 13px/600, which is not
 *  large text by any reading (large needs 24px, or 18.66px bold). axe called it
 *  a SERIOUS violation on the first e2e run this page ever had.
 *
 *  It failed by 0.10, and only in one place: of the 99 elements carrying this
 *  colour, that eyebrow is the only one on the cream — every other sits on
 *  white, where the same value scores 5.01 and passes. Darkening only the
 *  eyebrow would have fixed the violation and left the page with two limes a
 *  shade apart, which reads as a mistake rather than a decision, so the single
 *  token moved instead. #3f6212 scores 6.24 on the cream and 7.08 on white. */
/** The comparison table's wrapper carries `scroll-x-fade` (globals.css): a PERMANENT 24px gradient (`after:w-6`) over its right edge, which is a
 *  scroll hint for a table that overflows. At desktop widths the table does not overflow, and the gradient sat on the last column's text, so the
 *  right-hand end of Pro's longest cell ("Format maximum", and the same in es/fr/nl) read as pale as the fade. The last column keeps 32px (`pr-8`,
 *  more than the fade's 24) of padding, so its text rests clear of the fade whether the table scrolls or not. Pinned by
 *  the "keeps its last column clear of the scroll fade" describe in `__tests__/pricing-page.test.tsx`. */
const LAST_COLUMN_CLEAR_OF_FADE = "pr-8";

/** A row whose cells are SENTENCES (`PricingRow.wide`, lib/pricing-matrix.ts): the table's cell may wrap, with a floor so it never narrows to one
 *  word a line, and the phone accordion stacks the value under its label (a 65-character value beside a label leaves the label 80px). */
const WIDE_CELL = "min-w-[10rem] whitespace-normal";
const WIDE_ROW = "flex flex-col items-start gap-0.5 py-1.5";
const PLAIN_ROW = "flex items-center justify-between gap-3 py-1.5";

const CELL_TONE: Record<PricingPlanKey, string> = {
  community: "text-slate-500",
  event_pass: "text-[#3f6212]",
  pro: "font-medium text-purple-700",
};

// "proPlus" removed (entitlements v18 — the plan is retired, and its
// {plus}/{plusAnnual}-interpolated answer went with it). The page already
// carries a Contact-us strip under the table (`pricing.contact.*`) for
// the above-Pro conversation; a proper FAQ entry for it is W3's redesign,
// not restored here as a stopgap.
// W3 fix round 2 (item 6): `platformFee` is a DEDICATED entry — the existing
// `fees` answer only covers the rates inside "Can I charge entry fees?",
// which nobody scans looking for the fee itself. Both are rendered CONDITIONALLY
// (see `platformFeeReadable` below; `fees`, `eventPass` and `groups` joined it in A2b, when
// their typed rates became placeholders): their rates are interpolated live from
// the same matrix the fee pills and comparison table read, and absence must
// suppress the entry rather than print an unfilled `{communityFee}`
// placeholder.
const FAQ_KEYS = [
  "card",
  "eventPass",
  "upgraded",
  "trialEnd",
  "fees",
  "platformFee",
  "groups",
  "currencies",
  "annual",
  "cancel",
] as const;

/** The FAQ answers that quote a card rate through `{communityFee}` / `{passFee}` / `{proFee}`. Each is shown only when all three
 *  rates read (`platformFeeReadable`): a missing one hides the entry rather than printing a placeholder or a guessed number. */
const FEE_FAQ_KEYS: ReadonlySet<string> = new Set(["fees", "platformFee", "eventPass", "groups"]);

/** What no plan withholds, in the owner's order: the ticked items of the "Included on every plan" band above the comparison table
 *  (owner's pick 2026-12-14, layout A; live scores added the same day, beside remote scoring). Scoring.device_links, streaming.relay and
 *  streaming.overlay are true on every plan row; Match Day has no gate at all, and the public pages show live scores on every plan (the
 *  plan only decides how soon: the `realtime` row) (`dictionary-copy-truth` pins the wording). "Included", never "free": a stream still
 *  uses a Seazn credit. */
const INCLUDED_BAND_ITEM_KEYS = [
  "pricing.includedBand.matchDay",
  "pricing.includedBand.remoteScoring",
  "pricing.includedBand.liveScores",
  "pricing.includedBand.streaming",
] as const;

// `pricing.meta.description` quotes USD amounts deliberately, unlike the page
// body, which honours the currency switcher. Metadata is what a crawler reads,
// and a crawler carries no switcher cookie — it would always resolve to the
// USD default anyway, so reading the cookie here would buy nothing and make the
// <meta> vary per visitor for no SEO gain. One canonical currency, kept
// accurate: the amounts must be re-checked whenever stripe-plans.json moves.
export async function generateMetadata({
  params,
}: {
  params: Promise<{ lang: string }>;
}): Promise<Metadata> {
  const { lang } = await params;
  if (!hasLocale(lang)) return {};
  const d = await getDictionary(lang, "marketing");
  return marketingMeta({
    lang,
    path: "/pricing",
    title: t(d, "pricing.meta.title"),
    description: t(d, "pricing.meta.description"),
  });
}

/** Who is reading the Event Pass column: where its button goes, and, for a reader on a paid plan, the plan the pass is pitched against. */
interface PassColumnViewer {
  cta: PassCtaVariant;
  /** The resolved plan of a signed-in reader whose plan is paid; null for a signed-out visitor and for a Community reader. */
  paidPlanKey: string | null;
  /** Where the button goes: a paid reader's own Plan & Billing pass section, the console for any other signed-in reader (unused signed out). */
  href: string;
  /** Plan & Billing's own verdict (`canBuyPass`) on whether this reader may buy a pass for the active organisation. */
  canBuy: boolean;
}

const SIGNED_OUT_VIEWER: PassColumnViewer = { cta: "signup", paidPlanKey: null, href: "/login?tab=signup", canBuy: false };

/**
 * Resolve the viewer's Event Pass call-to-action.
 *
 * The plan comes from `orgPlanKey` + `isPaidPlan` — the entitlement resolver's
 * own derivation — so "what we sell here" cannot drift from "what we grant".
 * A user with no org yet reads as community: they are one signup step from one.
 */
async function passColumnViewer(): Promise<PassColumnViewer> {
  const user = await getCurrentUser();
  if (!user) return { ...SIGNED_OUT_VIEWER, cta: passCtaVariant({ signedIn: false }) };
  const orgs = await getUserOrgs(user.id);
  // No path segment to read on a marketing page — the cookie is all there is.
  const active = pickActiveOrg(orgs, { cookieOrgId: await getActiveOrgId() });
  const effectivePlanKey = active ? await orgPlanKey(active.id) : null;
  const paidPlanKey = effectivePlanKey !== null && isPaidPlan(effectivePlanKey) ? effectivePlanKey : null;
  // The same predicate Plan & Billing draws its pass offer from (lib/pass-offerable.ts): the org's owner, who pays its bill, with the pass on
  // sale. A reader it says no to (a member who is not the owner, a club inside someone else's group) is shown no pitch and no button.
  const canBuy = active !== null && canBuyPass({ role: active.role, isPayer: await isOrgPayer(active.id, user.id) });
  // A paid reader's pass is bought on Plan & Billing: the console's competition list offers it under a paid plan only where a rung beats the plan, so `/dashboard` is no hand-off for them.
  // That section draws only with a competition to buy a pass for, so an owner with none is sent to create one (final review m3), not to a page with no pass.
  const hasCandidate = paidPlanKey !== null && canBuy && active !== null ? await hasPassCandidate(active.id) : true;
  return {
    cta: passCtaVariant({ signedIn: true }),
    paidPlanKey,
    href:
      paidPlanKey !== null && active !== null
        ? hasCandidate
          ? `${routes.billing(active.slug)}#event-pass`
          : routes.competitionNew(active.slug)
        : "/dashboard",
    canBuy,
  };
}

export default async function PricingPage({
  params,
}: {
  params: Promise<{ lang: string }>;
}) {
  const { lang } = await params;
  if (!hasLocale(lang)) notFound();
  // `ui` carries the two `discount.*` words (the chip and the screen-reader "Was"); it is read for the server render only and never
  // reaches the browser.
  const [d, ui] = await Promise.all([getDictionary(lang, "marketing"), getDictionary(lang, "ui")]);

  // The pass price is quoted in the currency the app quotes: the signed-in reader's active organisation's, else the visitor's own guess (#21).
  const { currency, orgFixed }: { currency: Currency; orgFixed: boolean } = await viewerCurrency(await getCurrentUser().catch(() => null));
  // The discount switch (spec 2026-12-13), read ONCE for the page. A read that fails is "no sale": a marketing page renders
  // from the list prices rather than not at all, and the buyer is then charged by the same read at checkout.
  const discounts = await activeDiscounts().catch(() => null);
  const passDiscount = discounts?.event_pass?.percent ?? null;
  // The comparison table AND the per-card credit lines render from
  // plan_entitlements so marketing can never drift from what the resolver
  // enforces (spec 2026-07-18 pro-plus-tier §5; v17 SPEC-6 A1 for credits). DB
  // may be unreachable at build: fail soft to an empty table.
  const matrix: MatrixData = await loadPricingMatrix().catch(() => ({}));

  // The credit chip on each card names STREAMING credits (owner, 2026-11-16: "remove AI credit and say Streaming");
  // AI credits are a row of the comparison table below. The count is the live `streaming.credits.monthly` value —
  // the row the monthly grant itself reads — so the marketing number cannot drift. A subscription column is granted
  // every month; a pass's row is a ONE-OFF amount granted when the pass is bought. A missing or zero row prints no
  // chip, never "0".
  const streamCredits = (plan: string): number | null => {
    const n = matrix["streaming.credits.monthly"]?.[plan]?.int_value;
    return n != null && n > 0 ? n : null;
  };
  const communityCredits = streamCredits("community");
  const proCredits = streamCredits("pro");
  // Owner-approved 2026-12-14: each included credit line says what those credits are worth (e.g. "N Seazn credits / month, worth <price>"):
  // the count at the cheapest per-credit price of a pack on sale, at LIST price (`lib/stream-credit-worth.ts`, the same function the
  // comparison table's rows read). A currency the packs carry no price for, or no pack on sale, has no worth, and the line is then the
  // plain count, never "worth $0".
  const monthlyCreditsLine = (count: number | null): string | null => {
    if (count === null) return null;
    const worth = creditWorthMinor(count, currency);
    return worth === null
      ? plural(d, "pricing.streams.perMonth", count, lang)
      : plural(d, "pricing.streams.perMonthWorth", count, lang, { price: formatMinor(worth, currency) });
  };
  const communityCreditsLine = monthlyCreditsLine(communityCredits);
  // W2 T5 (design R9): the top-up is sized by rung. It names the grant of the
  // rung actually being offered — the cheapest one on sale, the same rung the
  // headline price quotes, so the two figures on this card are about the same
  // product.
  const offeredRung = lowestPricedRung(
    PASS_KEYS.map((key) => ({ key, amountMinor: passPrice(currency, key) })), // price-site: list only picks the cheapest rung, no amount is printed from this call
  );
  const passCredits = streamCredits(offeredRung.key);
  const passWorth = passCredits === null ? null : creditWorthMinor(passCredits, currency);
  const passCreditsLine =
    passCredits === null
      ? null
      : passWorth === null
        ? plural(d, "pricing.streams.passGrant", passCredits, lang)
        : plural(d, "pricing.streams.passGrantWorth", passCredits, lang, { price: formatMinor(passWorth, currency) });
  const proCreditsLine = monthlyCreditsLine(proCredits);
  // The ticket's own-channel line (owner, 2026-12-14; its lime accent too, 2026-12-14: the unlimited line is the ticket's highlight, the credits
  // line under it is muted like the divisions line): the SAME words as the comparison table's Event Pass cell (one dictionary key, so the
  // two cannot drift), shown only when the offered rung's `streaming.own_channel_free` cell is READ as true and the engine's own cost table
  // agrees that such a stream is free (`streamCost`, the decision the table's cell and the go-live charge both take). A cell that is missing or
  // NULL, or false, prints nothing, never an assumed "Unlimited". The whole ticket is already absent while the pass is off sale.
  const passOwnChannelFree = matrix["streaming.own_channel_free"]?.[offeredRung.key]?.bool_value;
  const passOwnChannelLine =
    typeof passOwnChannelFree === "boolean" && streamCost("own_channel", { ownChannelFree: passOwnChannelFree }).credits === 0
      ? t(d, "pricing.matrix.streaming.own_channel_free.unlimited")
      : null;

  const passMinor = passPrice(currency, "event_pass"); // price-site: list feeds passLabel, the FAQ sentence that quotes the list price on purpose; the ticket and its "Add a pass" button take it through the sale helpers
  // The LIST price, which is what the FAQ quotes (like the help tokens, a sentence about the pass names its price, not today's
  // sale). The ticket's own price line draws the sale through `<DiscountedPrice>` below.
  const passLabel = formatMinor(passMinor, currency);

  // A3: the Event Pass is one switch (config/on-sale.json). Off sale, the ticket above the plans is not rendered at all (no empty
  // frame, no orphaned margin), and its column leaves the comparison: a column for an offer with no checkout behind it is a
  // choice that cannot be taken.
  const passOnSale = onSale("event_pass");
  const planColumns = PRICING_PLAN_KEYS.filter((plan) => plan !== "event_pass" || passOnSale);
  // A row only the pass ticks would print dashes under every column left, which reads as "not free": it leaves with its column
  // (lib/pricing-matrix `sectionsForColumns`). The own-channel row is not one of those any more: it says something in every column (the pass's
  // "Unlimited streams", the cost of a match on the others), so it stays, minus the pass's column and the sentence that promised it.
  const sections = sectionsForColumns(buildPricingSections(matrix, { locale: lang, dict: d, currency }), planColumns);
  // The add-ons strip's "Seazn credits from …" quotes the cheapest Seazn credit pack ON SALE at what a buyer pays (`shownStreamPack`: the
  // list price, or the sale price while the credit-pack switch is on, the figure the tiles draw), and is dropped when no pack on sale carries
  // a price in this currency. Never "from $0".
  const streamPackPercent = discounts?.stream_credit_packs?.percent ?? null;
  const streamPackPrices = streamPacksOnSale().flatMap((pack) => {
    const shown = shownStreamPack(pack, currency, streamPackPercent);
    return shown === undefined ? [] : [shown.payMinor];
  });
  const lowestStreamPackPrice = streamPackPrices.length === 0 ? null : Math.min(...streamPackPrices);

  // The fee-percent pill Free and Pro cards both print (R14 composition —
  // the mockup repeats this pill across every offer). Absence must suppress
  // it, never render a hole: `feeCell`'s own "—" is a matrix-table concept,
  // not something a marketing pill should ever say.
  const feeBps = (plan: string): number | undefined => {
    const bps = matrix[FEE_BPS_KEY]?.[plan]?.int_value;
    return isFeeBps(bps) ? bps : undefined;
  };
  const feePill = (plan: string): string | null => {
    const bps = feeBps(plan);
    return bps !== undefined ? t(d, "pricing.card.feePill", { fee: feeNumber(bps, lang) }) : null;
  };

  // ── R14 stub slot 1: Size M — its price, caps, and one-time credit grant.
  // Every figure read from the SAME matrix/catalogue the comparison table
  // renders from; nothing here is typed. `divisions` must be a NUMBER (the
  // copy reads "{divisions} divisions ×…") while `entrants` may legitimately
  // be null (the format's own maximum) — the same asymmetry the old M/L ladder pinned.
  // `capsPhrase` is the ONE reader of the pass's two caps cells (the FAQ answer below reads it too): numbers when both are
  // numbers, the format-maximum words when the entrants cell is NULL (each format has its own ceiling, so NULL is never
  // "unlimited"), and nothing at all for a cell it cannot read.
  const stubCapsLine = capsPhrase(d, matrix, offeredRung.key, {
    numeric: "pricing.pass.stub.caps",
    formatMax: "pricing.pass.stub.capsFormatMax",
  });
  const faqCaps = capsPhrase(d, matrix, offeredRung.key, {
    numeric: "pricing.faq.eventPass.caps",
    formatMax: "pricing.faq.eventPass.capsFormatMax",
  });
  // The one-time AI top-up the offered rung's purchase grants, for the Event Pass answer: the rung's own `ai.credits.monthly` cell, the
  // same row `grantPassAiCredits` pays out and the comparison table prints, so the sentence cannot name a second figure. A row it cannot
  // read (missing, NULL, zero) is `null`, and the answer is then not shown at all rather than printing a gap.
  const faqAiCredits = ((n) => (n != null && Number.isInteger(n) && n > 0 ? n : null))(
    matrix["ai.credits.monthly"]?.[offeredRung.key]?.int_value,
  );

  // Who is reading the Event Pass column? An anonymous visitor still gets the signup path; a signed-in Community reader is handed to the
  // console's competition list, where the pass is bought per competition; a signed-in reader on a paid plan is handed to their Plan & Billing
  // pass section (`PassColumnViewer.href`: the console offers a paid plan the pass only where a rung beats it). The nav on this very page already resolves the
  // viewer this way (MarketingNav → /dashboard). Fail soft to the anonymous column — a marketing page must render even if the session or the
  // plan read is unavailable.
  const passBiggerThanPro = passOutgrowsProIn(matrix, offeredRung.key);
  const passViewer = await passColumnViewer().catch((): PassColumnViewer => SIGNED_OUT_VIEWER);
  const passCta = passViewer.cta;
  // A reader on a paid plan is not told the pass would sit dormant (it overlays any plan, the better value per axis): they are pitched the
  // axes where the pass beats THEIR plan, in the sentence Plan & Billing prints (`billing.pitch.*` of the `ui` dictionary: one set of keys,
  // no marketing twin), and offered "Add a pass", but only when Plan & Billing would offer them one (`canBuy`). Where the pass beats their plan
  // nowhere, or the reader cannot buy it, there is nothing to pitch and no button; the ticket head then reads as it does for any visitor.
  const passAxes =
    passViewer.paidPlanKey === null || !passViewer.canBuy ? [] : passPitchAxes(matrix, offeredRung.key, passViewer.paidPlanKey);
  const passPitch = passAxes.length > 0 ? pitchLead(ui, lang, passAxes) : null;
  // The same axes again as a comparison under the sentence, one row each: what the pass gives and what THEIR plan gives, both from the plan table.
  const passRows =
    passPitch !== null && passViewer.paidPlanKey !== null ? pitchRows(ui, lang, matrix, passViewer.paidPlanKey, passAxes) : [];
  const passPlanName = passViewer.paidPlanKey === null ? "" : planLabel(passViewer.paidPlanKey);
  // The ticket's bullets are written against Community ("2.5% ..., not 5%"). A reader on a paid plan who is shown them (a member who cannot buy,
  // so is not pitched) is not on Community, and that comparison is false for them: they get the bullets without the fee one (final review m4).
  const passBullets = passViewer.paidPlanKey === null ? PASS_CARD_BULLETS : PASS_CARD_BULLETS.filter((b) => b.key !== PASS_FEE_BULLET_KEY);
  const proMonthly = formatMinor(proPrice("monthly", currency), currency); // price-site: sale the list figure ProPriceCard strikes beside the sale (sale={proSale} below)
  // The Pro sale (discount switch, Task 4). This page is public, so there is no group to judge: every visitor is shown the sale, and the
  // card says who it is for ("for new subscribers"). The signed-in surfaces (billing, the upgrade page, the paywalls) show it only to a group
  // the checkout would give it to. A failed read is `null` above: the card stays at its list price.
  const proTerms = discounts?.pro ?? null;
  const proSale =
    proTerms === null
      ? null
      : {
          monthlyPrice: (
            <DiscountedPrice
              fullMinor={proPrice("monthly", currency)}
              percent={proTerms.percent}
              currency={currency}
              dict={ui}
              suffix={<span className="text-lg font-normal text-slate-600">{t(d, "pricing.pro.per")}</span>}
            />
          ),
          // The yearly headline says /yr (the `ui` dictionary's own word, `billing.perYr`), as the monthly one says /month: every price carries its period.
          annualPrice: (
            <DiscountedPrice
              fullMinor={proPrice("annual", currency)}
              percent={proTerms.percent}
              currency={currency}
              dict={ui}
              suffix={<span className="text-lg font-normal text-slate-600">{t(ui, "billing.perYr")}</span>}
            />
          ),
          monthlyLine: proFirstPaymentLine({ dict: ui, interval: "monthly", currency, percent: proTerms.percent, months: proTerms.months }),
          annualLine: proFirstPaymentLine({ dict: ui, interval: "annual", currency, percent: proTerms.percent, months: proTerms.months }),
          qualifier: t(ui, "discount.newSubscribers"),
          afterTrial: proAfterTrialLine({ dict: ui, months: proTerms.months }),
        };

  const proFeeBps = feeBps("pro");
  const passFeeBps = feeBps(offeredRung.key);
  // W3 fix round 2 (item 6): the three live rates the new Platform fee FAQ
  // entry names — read once here so the FAQ, the fee pills and the crossover
  // comparator can never quote different numbers for the same plan.
  const communityFeeBps = feeBps("community");
  const platformFeeReadable =
    communityFeeBps !== undefined && passFeeBps !== undefined && proFeeBps !== undefined;
  // The FAQ used to hardcode "$19/mo" while the cards above it honoured the
  // currency switcher — a GBP visitor saw £ and $ on one page. Every answer is
  // interpolated with the same switched amounts instead; `t()` leaves an answer
  // without placeholders untouched, so only the ones that quote a price change.
  // `plus`/`plusAnnual` dropped with the Pro Plus card (entitlements v18).
  const faqVars = {
    pass: passLabel,
    pro: proMonthly,
    proAnnual: formatMinor(proPrice("annual", currency), currency), // price-site: list the FAQ quotes the list price on purpose, like the help tokens
    // Read by `pricing.faq.platformFee.a` and `pricing.faq.fees.a` (A2b took the typed rates out of the latter), and only
    // rendered when `platformFeeReadable` is true (see the FAQ_KEYS filter below) — the
    // `?? 0` here is unreachable in practice, never a rendered "0%".
    communityFee: feeNumber(communityFeeBps ?? 0, lang),
    passFee: feeNumber(passFeeBps ?? 0, lang),
    proFee: feeNumber(proFeeBps ?? 0, lang),
    // Read by `pricing.faq.eventPass.a`, and only rendered when `faqCaps` and `faqAiCredits` are non-null (see the FAQ_KEYS filter
    // below), so the empty string is unreachable in practice, never a rendered gap.
    caps: faqCaps ?? "",
    credits: faqAiCredits === null ? "" : plural(d, "pricing.faq.eventPass.credits", faqAiCredits, lang),
    // Read by `pricing.faq.eventPass.a`: the pass's two lengths of time, from lib/event-pass-window.ts in the page's own plural.
    window: passSpanFor(d, lang, PASS_SPAN.window, MARKETING_SPAN_KEY),
    stop: passSpanFor(d, lang, PASS_SPAN.stop, MARKETING_SPAN_KEY),
  };

  // The streams row's note ("... up to {length}") reads the relay's own cap, with its unit and plural; every other note has no placeholder, and `t()`
  // leaves it untouched.
  const noteVars = { length: streamLength(d, lang) };

  // A row's label, in the table and in the phone accordion alike (ONE place, so the two cannot drift). A row with a note is a dotted label
  // that opens its note in a bubble (components/ui/hint.tsx); a row with none is the bare label.
  // `{host}` is for the one row that names the site (`pricing.matrix.discovery.listed`); every other label has no placeholder.
  const labelVars = { host: siteConfig().host };
  const rowLabel = (r: PricingRow) =>
    r.noteKey ? <Hint note={t(d, r.noteKey, noteVars)}>{t(d, r.labelKey, labelVars)}</Hint> : t(d, r.labelKey, labelVars);

  // Most matrix cells are locale-free literals (numbers, ∞, ✓, —); only the
  // "passedEvent" prose cell is a real dict key (see lib/pricing-matrix).
  const cellText = (value: string): string =>
    value.startsWith("pricing.matrix.") ? t(d, value) : value;

  // A staff-granted row's "Contact us" is a way in, not a dead word: it opens the contact page on "Something else", the topic the upgrade
  // gate and the help page send the same request to (`billing/plans`). Every other cell is its own text.
  const cellNode = (value: string) =>
    value === CONTACT_US_CELL ? (
      <a href={contactHref("other")} className="underline decoration-dotted underline-offset-4 hover:text-purple-900">
        {cellText(value)}
      </a>
    ) : (
      cellText(value)
    );

  // A cell's second line ("worth $7.50", "up to 8 courts at once"), in the table and the phone accordion alike. It inherits the column's
  // colour and is smaller and lighter than the value above it, so the figure stays what the eye lands on. It sits the way its value sits:
  // centred under the count in the table (the cell is `text-center`), right under the count in the accordion's side-by-side row, and left
  // under a sentence in the accordion's stacked (wide) row.
  const cellDetail = (r: PricingRow, plan: PricingPlanKey, where: "table" | "accordion") => {
    const detail = r.details?.[plan];
    const align = where === "table" ? "text-center" : r.wide ? "" : "text-right";
    return detail ? (
      <span className={`block text-xs font-normal ${align}`.trimEnd()} data-pricing-cell-detail>
        {detail}
      </span>
    ) : null;
  };

  // The pass card's CTA — one Link, reused both on the stub and at the ticket's foot on phone (the phone-only repeat action, md:hidden).
  // Signed out: the signup path. Signed in: the console, whose competition list offers the pass per competition. The words differ by plan: a
  // Community reader is told to "Pick a competition", a paid reader is offered "Add a pass · {price}" (`billing.pitch.cta`, the label Plan & Billing
  // uses; the price is the one the ticket prints, on sale through the same helper). A paid reader the pass would add nothing for has no button.
  const passCtaLabel: string | null =
    passCta === "signup"
      ? t(d, "pricing.pass.cta")
      : passViewer.paidPlanKey === null
        ? t(d, "pricing.pass.ctaSignedIn")
        : passPitch === null
          ? null
          : t(ui, "billing.pitch.cta", { price: inlineSalePrice({ fullMinor: passMinor, percent: passDiscount, currency, dict: ui }) });
  const passCtaHref = passViewer.href;

  const visibleFaqKeys = FAQ_KEYS.filter(
    (k) => (!FEE_FAQ_KEYS.has(k) || platformFeeReadable) && (k !== "eventPass" || (faqCaps !== null && faqAiCredits !== null)),
  );
  const formatSchemaPrice = (minor: number) =>
    minor % 100 === 0 ? String(minor / 100) : (minor / 100).toFixed(2);
  const passOfferMinor = shownPrice(passMinor, passDiscount).payMinor;
  const jsonLdOffers = [
    { name: t(d, "pricing.community.name"), price: "0", priceCurrency: currency.toUpperCase() },
    ...(passOnSale
      ? [{ name: t(d, "pricing.pass.name"), price: formatSchemaPrice(passOfferMinor), priceCurrency: currency.toUpperCase() }]
      : []),
    {
      name: t(d, "pricing.table.pro"),
      // price-site: list standard Pro catalog offer in structured data (intro sale is first-period only inside ProPriceCard)
      price: formatSchemaPrice(proPrice("monthly", currency)),
      priceCurrency: currency.toUpperCase(),
    },
  ];

  return (
    <>
      <JsonLd data={breadcrumbLd([{ name: BRAND_NAME, path: `/${lang}` }, { name: t(d, "nav.pricing"), path: `/${lang}/pricing` }])} />
      <JsonLd data={pricingSoftwareApplicationLd({ description: t(d, "pricing.subhead"), path: `/${lang}/pricing`, offers: jsonLdOffers })} />
      <JsonLd data={faqLd(visibleFaqKeys.map((k) => ({ q: t(d, `pricing.faq.${k}.q`), a: t(d, `pricing.faq.${k}.a`, faqVars) })))} />
      <TrackOnMount event={EVENTS.PRICING_VIEWED} />
      <MarketingShell lang={lang} hideBackButton>
        <main>
          {/* ══ Box office marquee (R14) ═══════════════════════════════════
              A night band, matching the home page's own marquee/finale
              sections — the eyebrow, the promise, and the sport board that
              answers "which sports?" without an eleventh "and more" line. */}
          <section className="relative overflow-hidden bg-[linear-gradient(180deg,var(--mk-night-2),var(--mk-night))] px-4 pb-10 pt-16 text-cream sm:pb-14 sm:pt-20">
            <div className="mx-auto max-w-6xl">
              <p className="mk-display mb-3 text-xs font-medium tracking-[0.22em] text-lime-400">
                {t(d, "pricing.eyebrow")}
              </p>
              <h1 className="mk-display max-w-[16ch] text-4xl font-bold leading-[0.95] text-cream sm:text-6xl">
                {t(d, "pricing.title")}
              </h1>
              <p className="mt-4 max-w-[56ch] text-base leading-relaxed text-[#bdb4e2] sm:text-lg">
                {t(d, "pricing.subhead")}
              </p>

              {/* The board: ten sports in hairline-ruled slots, `generic` as
                  the foot line rather than an eleventh sport. A wrapping
                  ribbon at 320, 5×2 from 768, ten across from 1280 — a
                  different DEVICE per width, not one narrowed. */}
              <ul
                className="pr-board mt-7 divide-x divide-y divide-[rgb(124,58,237,0.35)] overflow-hidden rounded-lg border border-[rgb(124,58,237,0.35)] bg-[#100827]"
                data-pricing-rail
              >
                {PRICING_RAIL_SPORTS.map((sport) => (
                  <li
                    key={sport}
                    data-rail-sport={sport}
                    className="mk-cond px-3 py-2.5 text-[15px] leading-tight text-[#ded7f5] sm:text-sm"
                  >
                    {t(d, pricingRailKey(sport))}
                  </li>
                ))}
                <li
                  data-rail-footer
                  className="col-span-full px-3 py-2 text-xs leading-snug text-[#a99ad4]"
                >
                  {t(d, PRICING_RAIL_FOOTER_KEY)}
                </li>
              </ul>
            </div>
          </section>

          {/* Currency switcher — its own light strip. The component's own
              colours assume a light background (shared with Settings →
              Preferences), so it sits just off the night band rather than
              inside it. */}
          <div className="border-b border-purple-100 bg-white py-3">
            <div className="mx-auto flex max-w-6xl justify-center px-4">
              {/* A signed-in reader whose organisation's subscription fixed the currency gets a line instead: the switcher would write a cookie
                  the pass, the plans and the checkout all ignore for them (#21). */}
              {orgFixed ? (
                <p data-testid="pricing-currency-fixed" className="text-center text-sm text-slate-500">
                  {t(d, "pricing.currency.orgFixed", { currency: currency.toUpperCase() })}
                </p>
              ) : (
                <CurrencySwitcher current={currency} label={t(d, "pricing.currency.label")} />
              )}
            </div>
          </div>

          {/* ══ The counter (R14): a real ticket, then the two subscribe-or-
              not offers, then the Contact-us strip — all on one night band,
              matching the marquee above. ══ */}
          <section className="bg-[linear-gradient(180deg,var(--mk-night),var(--mk-night-2))] px-4 pb-16 pt-12 sm:pt-14">
            <div className="mx-auto max-w-6xl">
              {/* ══ EVENT PASS — the hero: a real ticket with a tear-off stub.
                  Portrait at 320 (stub across the top, tear horizontal),
                  landscape from 768 (stub down the right, tear vertical) —
                  one DOM, branched by `.pr-pass`'s CSS grid. ══ */}
              {passOnSale && (
              <article className="relative mb-8 min-w-0 overflow-hidden rounded-2xl bg-cream text-night shadow-[0_0_0_1px_rgba(163,230,53,0.35),0_26px_70px_-28px_rgba(163,230,53,0.55),0_10px_40px_-20px_rgba(124,58,237,0.7)] sm:mb-10">
                <div className="pr-pass">
                  {/* head — the promise, above the stub on phone, top of the
                      left column on desktop. */}
                  <div className="pr-pass-head min-w-0 px-6 pb-5 pt-7 sm:px-8 md:pb-0 md:pt-9">
                    <p className="mk-display mb-2 text-[13px] font-semibold tracking-[0.26em] text-[#3f6212]">
                      {t(d, "pricing.pass.name")}
                    </p>
                    <p className="max-w-[48ch] text-[0.9375rem] leading-snug text-[#5a4b78]">
                      {t(d, "pricing.pass.note", { window: passSpanFor(d, lang, PASS_SPAN.window, MARKETING_SPAN_KEY) })}
                    </p>
                    {/* Owner-approved 2026-12-13: what the pass is FOR, said beside the ticket. Shown only while the plan table backs it
                        (`passOutgrowsPro`), and its "for 30 days" is the same window the note above prints. */}
                    {passPitch !== null ? (
                      <p className="mt-2 max-w-[48ch] text-[0.9375rem] font-medium leading-snug text-night" data-pass-pitch>
                        {passPitch}
                      </p>
                    ) : (
                      passBiggerThanPro && (
                        <p className="mt-2 max-w-[48ch] text-[0.9375rem] font-medium leading-snug text-night" data-pass-vs-pro>
                          {t(d, "pricing.pass.vsPro", { window: passSpanFor(d, lang, PASS_SPAN.window, MARKETING_SPAN_KEY) })}
                        </p>
                      )
                    )}
                  </div>

                  {/* the lit tear-off stub: serial, ADMIT ONE, the M rung and
                      the pass/Pro crossover, and the buy action. */}
                  <div
                    className="pr-pass-stub relative min-w-0 bg-[linear-gradient(158deg,var(--mk-night-2),var(--mk-night))] px-6 pb-7 pt-5 text-cream sm:px-7 md:pr-12 md:pt-8"
                    data-pass-stub
                  >
                    <p
                      aria-hidden
                      className="mk-cond mb-4 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-b border-[#3b2a6e] pb-3 text-[10.5px] tracking-[0.16em] text-[#9a8cc9] md:mb-5 md:block md:border-0 md:pb-0"
                    >
                      <span>№ 0001</span>
                      <span className="md:block">ADMIT ONE COMPETITION</span>
                    </p>

                    {/* W3 fix round 2 (item 1): ALWAYS one column. With the L
                        rung off sale, slot 2 is the crossover PARAGRAPH, not a
                        second short price — a 2-up phone layout squeezed it
                        into an 84px column and produced 22 wrapped lines. Two
                        full-width row cards, stacked, at every width this stub
                        grid renders at (phone AND the narrow desktop stub
                        column) — never a side-by-side comparison. */}
                    <div className="grid grid-cols-1 gap-3 md:gap-4">
                      <div
                        className="rounded-xl border border-[#3b2a6e] bg-black/25 px-3.5 py-3"
                        data-pass-stub-slot="m"
                      >
                        <p className="mk-cond text-[12.5px] font-semibold tracking-[0.22em] text-lime-400">
                          {t(d, "pricing.pass.stub.label")}
                        </p>
                        {/* W3 fix round 2 (item 1): `whitespace-nowrap` keeps
                            the price and its "/ event" qualifier on one
                            line — it used to orphan onto its own line two
                            lines below the number. */}
                        <p
                          data-pass-price
                          className="mk-cond mt-0.5 whitespace-nowrap text-[2.25rem] font-bold leading-[0.95] text-cream"
                        >
                          <DiscountedPrice
                            fullMinor={passMinor}
                            percent={passDiscount}
                            currency={currency}
                            dict={ui}
                            tone="dark"
                            suffix={
                              <span className="text-sm font-normal text-[#bdb4e2]">
                                {t(d, "pricing.pass.per")}
                              </span>
                            }
                          />
                        </p>
                        {stubCapsLine && (
                          <p className="mt-1.5 text-[0.78rem] leading-snug text-[#bdb4e2]">
                            {stubCapsLine}
                          </p>
                        )}
                        {passOwnChannelLine && (
                          <p className="mt-1 text-[0.78rem] leading-snug text-lime-300" data-pass-stub-own-channel>
                            {passOwnChannelLine}
                          </p>
                        )}
                        {passCreditsLine && (
                          <p className="mt-1 text-[0.78rem] leading-snug text-[#bdb4e2]" data-pass-stub-credits>
                            {passCreditsLine}
                          </p>
                        )}
                      </div>

                    </div>

                    {/* Three readers, three honest endings (task 19, spec D3; Task 12): sign up, pick a competition, or add a pass. A paid
                        reader the pass would add nothing for has no button at all, which is the honest ending for them. */}
                    {passCtaLabel !== null && (
                      <Link
                        href={passCtaHref}
                        data-pass-column-cta={passCta}
                        className="mk-display mt-5 block w-full rounded-lg bg-lime-400 px-4 py-4 text-center text-[15px] font-bold tracking-[0.1em] text-night transition hover:bg-lime-300 md:py-3.5"
                      >
                        {passCtaLabel}
                      </Link>
                    )}
                  </div>

                  <div className="pr-pass-seam pr-seam" aria-hidden />

                  {/* body — the bullets, and (phone only) the buy action
                      repeated at the thumb. */}
                  <div className="pr-pass-body flex min-w-0 flex-col px-6 pb-8 pt-7 sm:px-8 md:pb-9 md:pt-6">
                    {/* `content-start` because `flex-1` stretches this grid to
                        the height of the tall stub column beside it, and a
                        grid's default align-content distributes that slack
                        BETWEEN the rows: seven one-line bullets were rendering
                        with 137px gaps where gap-y-3 asks for 10. The slack
                        now collects at the foot of the column instead. */}
                    {/* A reader the pass is PITCHED to (a paid plan it beats, in the head above) gets a comparison instead of the bullets: those are
                        written against Community ("2.5% platform fee, not 5%"), which tells a Pro reader, who pays 3%, a figure that is not theirs.
                        One row per axis the pass beats THEIR plan on: the pass's figure, then their plan's. */}
                    {passRows.length > 0 ? (
                      <ul className="grid flex-1 content-start" data-pass-pitch-rows>
                        {passRows.map((r) => (
                          <li
                            key={r.id}
                            data-pass-pitch-row={r.id}
                            className="grid min-w-0 gap-x-8 gap-y-1 border-t border-dashed border-[#cfc3ae] py-3.5 first:border-t-0 first:pt-0 sm:grid-cols-[10.5rem_minmax(0,1fr)]"
                          >
                            <span className="text-[0.9rem] leading-snug text-[#5a4b78]">{r.label}</span>
                            <span className="min-w-0">
                              <span className="block text-[1.0625rem] font-semibold leading-snug text-night">
                                <span aria-hidden className="mr-2 text-[#3f6212]">
                                  ✓
                                </span>
                                {r.pass}
                                <span className="ml-2 whitespace-nowrap text-[0.85rem] font-normal text-[#5a4b78]">{t(ui, "billing.pitch.row.withPass")}</span>
                              </span>
                              {r.plan !== null && (
                                <span className="mt-0.5 block pl-[1.4rem] text-[0.9rem] leading-snug text-[#5a4b78]">
                                  {r.plan}
                                  <span className="ml-2 whitespace-nowrap text-[0.85rem]">{t(ui, "billing.pitch.row.onPlan", { plan: passPlanName })}</span>
                                </span>
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <ul className="grid flex-1 content-start gap-x-7 gap-y-3 text-[0.95rem] leading-snug text-[#463a60] sm:grid-cols-2 sm:gap-y-2.5 sm:text-[0.9rem] lg:grid-cols-3">
                        {cardBullets(d, passBullets, matrix, lang).map((f) => (
                          <li key={f} className="flex gap-2.5">
                            <span aria-hidden className="mt-[3px] shrink-0 text-[#3f6212]">
                              ✓
                            </span>
                            {f}
                          </li>
                        ))}
                      </ul>
                    )}

                    {/* The mobile ticket is a screen and a half tall; the buy
                        action repeats where the thumb already is. Pointless
                        at desktop, where the stub button never leaves the
                        screen — hence md:hidden. No button, no repeat. */}
                    {passCtaLabel !== null && (
                      <Link
                        href={passCtaHref}
                        data-pass-cta-repeat={passCta}
                        className="mk-display mt-6 block w-full rounded-lg bg-lime-400 px-4 py-4 text-center text-[15px] font-bold tracking-[0.1em] text-night transition hover:bg-lime-300 md:hidden"
                      >
                        {passCtaLabel}
                      </Link>
                    )}
                  </div>
                </div>
              </article>
              )}

              {/* ══ The two subscriptions-or-nothing offers, quieter ═══════ */}
              <div className="grid gap-6 md:grid-cols-2">
                {/* Community — a torn counterfoil, cream on the night band. */}
                <div className="card pr-tear-top flex flex-col p-8 pt-9">
                  {/* slate-500, not slate-400. #94a3b8 on white is 2.85:1 and
                      this label is 12px/600 — nowhere near large text — so axe
                      called it a SERIOUS contrast violation on the first e2e
                      run this page ever had. slate-500 measures 4.76:1 and
                      stays the muted eyebrow the accordion wants; slate-600
                      (7.58:1) reads as a heading and competes with the plan
                      name underneath it. */}
                  <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-slate-500">
                    {t(d, "pricing.community.name")}
                  </p>
                  <p className="mb-1 text-4xl font-bold text-slate-900">
                    {t(d, "pricing.community.price")}
                  </p>
                  <p className="mb-4 text-sm text-slate-500">{t(d, "pricing.community.note")}</p>
                  {communityCreditsLine && (
                    <p className="mb-4 flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold text-slate-700">
                      <span aria-hidden>⚡</span>
                      {communityCreditsLine}
                    </p>
                  )}
                  <ul className="mb-6 flex-1 space-y-2.5 text-sm text-slate-600">
                    {cardBullets(d, FREE_CARD_BULLETS, matrix, lang).map((f) => (
                      <li key={f} className="flex items-start gap-2">
                        <span className="mt-0.5 text-emerald-500">✓</span>
                        {f}
                      </li>
                    ))}
                  </ul>
                  {feePill("community") && (
                    <p
                      data-community-fee-pill
                      className="mb-5 inline-flex w-fit max-w-full items-baseline gap-1 rounded border border-slate-200 px-2.5 py-1.5 text-[11px] font-semibold tracking-[0.08em] text-slate-500"
                    >
                      {feePill("community")}
                    </p>
                  )}
                  <Link href="/login?tab=signup" className="btn btn-ghost w-full justify-center py-3">
                    {t(d, "pricing.community.cta")}
                  </Link>
                </div>

                {/* Pro — annual toggle default-on */}
                <ProPriceCard
                  monthly={proMonthly}
                  annualPerMonth={formatMinor(Math.round(proPrice("annual", currency) / 12), currency)} // price-site: sale the list figure ProPriceCard strikes beside the sale (sale={proSale} below)
                  features={cardBullets(d, PRO_CARD_BULLETS, matrix, lang)}
                  creditsLine={proCreditsLine ?? undefined}
                  feeLine={feePill("pro") ?? undefined}
                  sale={proSale}
                  // Every string the card paints, resolved HERE. The component
                  // carries no copy and no English fallback — see
                  // components/pro-price-card.tsx and the source scan in
                  // lib/__tests__/pricing-card-i18n.test.ts.
                  labels={{
                    // `pricing.table.pro`, NOT a `pricing.pro.name` — there is
                    // no such key. Community and the pass have `.name`; the Pro
                    // column's label has only ever lived on the comparison
                    // table's key, which is what `ticketTiers` reads for the home
                    // stub too (lib/pricing-cards.ts).
                    tier: t(d, "pricing.table.pro"),
                    perMonth: t(d, "pricing.pro.per"),
                    annualBilled: t(d, "pricing.pro.annualBilled", {
                      total: formatMinor(proPrice("annual", currency), currency), // price-site: list the yearly total the "two months free" claim is measured against; it stays beside the sale line, which says what the first year costs
                    }),
                    annualSaving: t(d, "pricing.pro.annualSaving"),
                    monthlyNote: t(d, "pricing.pro.monthlyNote"),
                    annualToggle: t(d, "pricing.pro.annualToggle"),
                    // W3: the retired `pricing.plus.cta` key. Pro's own CTA now
                    // has its own name — the last of the `pricing.plus.*` family
                    // was pruned in the same commit that stopped reading it.
                    cta: t(d, "pricing.pro.cta"),
                  }}
                />
              </div>

              {/* ══ Contact us — a hairline band, not a priced column ══════ */}
              <div className="mt-10 rounded-2xl border border-[#3b2a6e] bg-[#1d1145] px-6 py-7 sm:px-8">
                <div className="flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
                  <div className="min-w-0">
                    <h2 className="mk-display text-2xl font-bold text-cream">
                      {t(d, "pricing.contact.heading")}
                    </h2>
                    <p className="mt-2 max-w-[60ch] text-sm leading-relaxed text-[#bdb4e2]">
                      {t(d, "pricing.contact.text")}
                    </p>
                  </div>
                  <a
                    href={contactHref("other")}
                    className="mk-display block shrink-0 rounded-lg border-2 border-lime-400 px-6 py-3.5 text-center text-[15px] font-semibold tracking-[0.1em] text-lime-400 transition hover:bg-lime-400 hover:text-night lg:w-auto lg:py-3"
                  >
                    {t(d, "pricing.contact.link")}
                  </a>
                </div>
              </div>
            </div>
          </section>

          <section className="mx-auto max-w-6xl px-4 pb-20 pt-12">
            {/* Add-ons strip (SPEC-6 A1): the recurring + one-time extras sit
                beneath the tier ladder. Non-committal labels — the actual
                purchase surfaces are later SPEC-6 billing tabs — so these are
                static, not links, and never gate money. */}
            <div className="rounded-2xl border border-purple-100 bg-purple-50/60 px-6 py-4">
              <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-600">
                {/* purple-600, not purple-500. #a855f7 on white is 3.40:1 and this
                    eyebrow is 12px/600 — normal text, so the floor is 4.5.
                    axe caught it on the pricing page's first ever e2e run,
                    one violation behind the lime and one behind the slate:
                    each fix uncovered the next, because the assertion prints
                    a single node per violation. purple-600 is 5.39:1. */}
                <span className="text-xs font-semibold uppercase tracking-wider text-purple-600">
                  {t(d, "pricing.addons.label")}
                </span>
                {lowestStreamPackPrice !== null && (
                  <span className="flex items-center gap-1.5">
                    <span aria-hidden>⚡</span>
                    {t(d, "pricing.addons.seaznCredits", {
                      price: formatMinor(lowestStreamPackPrice, currency),
                    })}
                  </span>
                )}
                <span className="flex items-center gap-1.5">
                  <span aria-hidden>＋</span>
                  {t(d, "pricing.addons.onlineChess")}
                </span>
                <span className="flex items-center gap-1.5">
                  <span aria-hidden>＋</span>
                  {t(d, "pricing.addons.org")}
                </span>
              </div>
            </div>

            {/* Feature comparison — a real TABLE at ≥768 (unchanged markup —
                same `data-pricing-matrix`, same `data-pricing-column={plan}`,
                the e2e/smoke suites read those), a per-plan ACCORDION at 320
                so a comparison table never becomes a horizontally-scrolling
                desktop table shrunk to fit a phone. Both render from the SAME
                `sections` — one data source, two renderers. */}
            {sections.length > 0 && (
              <>
                <h2 className="sr-only">{t(d, "pricing.table.compareLabel")}</h2>
                {/* The "Included on every plan" band (owner's pick 2026-12-14, layout A; the eyebrow and the small line were re-worded the same
                    day, because "free" was false for a stream): the night of the Event Pass ticket in a lime frame, so what every plan
                    includes reads as one block instead of a grey footnote. The eyebrow names the list. lime-400 and white on night are
                    far above 4.5:1, and the small line is the page's own #bdb4e2 (9.5:1 on night). Below `md` it stacks: eyebrow, then the
                    items one to a line; from `md` the eyebrow and the items share a row and the small line sits under them. */}
                <div
                  className="mt-8 flex flex-col gap-x-8 gap-y-3 rounded-2xl border-2 border-lime-400 bg-night px-4 py-4 text-white sm:px-6 sm:py-5 md:flex-row md:flex-wrap md:items-center"
                  data-pricing-every-plan
                >
                  <p id="pricing-included-band-eyebrow" className="text-xs font-bold uppercase tracking-wider text-lime-400 md:flex-none">
                    {t(d, "pricing.includedBand.eyebrow")}
                  </p>
                  <ul
                    aria-labelledby="pricing-included-band-eyebrow"
                    className="flex min-w-0 flex-col gap-2 md:flex-1 md:basis-[25rem] md:flex-row md:flex-wrap md:gap-x-7 md:gap-y-2.5"
                  >
                    {INCLUDED_BAND_ITEM_KEYS.map((key) => (
                      <li key={key} className="flex min-w-0 items-start gap-2 text-sm font-semibold md:text-[15px]">
                        <span aria-hidden="true" className="font-extrabold text-lime-400">
                          ✓
                        </span>
                        {t(d, key)}
                      </li>
                    ))}
                  </ul>
                  <p className="text-[13px] leading-snug text-[#bdb4e2] md:basis-full">{t(d, "pricing.includedBand.note")}</p>
                </div>

                <div
                  className="scroll-x scroll-x-fade mt-12 hidden rounded-2xl border border-purple-100 bg-white md:block"
                  tabIndex={0}
                  role="region"
                  aria-label={t(d, "pricing.table.compareLabel")}
                >
                  <table className="table w-full" data-pricing-matrix>
                    <thead>
                      <tr>
                        <th className="py-3 text-left">{t(d, "pricing.table.feature")}</th>
                        {planColumns.map((plan, i) => (
                          <th
                            key={plan}
                            data-pricing-column={plan}
                            className={`py-3 text-center whitespace-nowrap ${i === planColumns.length - 1 ? LAST_COLUMN_CLEAR_OF_FADE : ""}`}
                          >
                            {t(d, PRICING_COLUMN_LABEL_KEY[plan])}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="text-sm">
                      {sections.map((section) => (
                        <Fragment key={section.labelKey}>
                          <tr>
                            <td
                              colSpan={planColumns.length + 1}
                              className="bg-purple-50/60 pt-5 pb-1.5 text-xs font-semibold uppercase tracking-wider text-purple-600"
                            >
                              {t(d, section.labelKey)}
                            </td>
                          </tr>
                          {section.rows.map((r) => (
                            <tr key={r.labelKey}>
                              <td className="font-medium text-slate-700">{rowLabel(r)}</td>
                              {planColumns.map((plan, i) => (
                                <td
                                  key={plan}
                                  className={`${r.wide ? WIDE_CELL : "whitespace-nowrap"} text-center ${CELL_TONE[plan]} ${i === planColumns.length - 1 ? LAST_COLUMN_CLEAR_OF_FADE : ""}`}
                                >
                                  {cellNode(r.cells[plan])}
                                  {cellDetail(r, plan, "table")}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </Fragment>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* The phone accordion: one collapsible `<details>` per plan,
                    each listing that plan's OWN values grouped by the same
                    ENTITLEMENT_DOMAINS sections. Native disclosure — no client
                    JS needed, so the page stays a server component. */}
                <div className="mt-8 space-y-2 md:hidden" data-pricing-accordion>
                  {planColumns.map((plan) => (
                    <details
                      key={plan}
                      className="group rounded-xl border border-purple-100 bg-white px-4 py-3"
                      data-pricing-accordion-plan={plan}
                    >
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-1 font-semibold text-purple-900">
                        {t(d, PRICING_COLUMN_LABEL_KEY[plan])}
                        <span aria-hidden className="text-purple-400 transition group-open:rotate-180">
                          ⌄
                        </span>
                      </summary>
                      <div className="mt-3 space-y-4 border-t border-purple-50 pt-3">
                        {sections.map((section) => (
                          <div key={section.labelKey}>
                            <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-purple-400">
                              {t(d, section.labelKey)}
                            </p>
                            <dl className="divide-y divide-purple-50 text-sm">
                              {section.rows.map((r) => (
                                <div
                                  key={r.labelKey}
                                  className={r.wide ? WIDE_ROW : PLAIN_ROW}
                                  data-pricing-accordion-row={r.labelKey}
                                >
                                  <dt className="min-w-0 text-slate-600">{rowLabel(r)}</dt>
                                  <dd className={`${r.wide ? "min-w-0" : "shrink-0"} font-medium ${CELL_TONE[plan]}`}>
                                    {cellNode(r.cells[plan])}
                                    {cellDetail(r, plan, "accordion")}
                                  </dd>
                                </div>
                              ))}
                            </dl>
                          </div>
                        ))}
                      </div>
                    </details>
                  ))}
                </div>
              </>
            )}
          </section>

          {/* FAQ */}
          <section className="bg-purple-50 py-16">
            <div className="mx-auto max-w-3xl px-4">
              <h2 className="mb-10 text-center text-2xl font-bold text-purple-900">
                {t(d, "pricing.faq.heading")}
              </h2>
              <div className="space-y-6">
                {visibleFaqKeys.map((k) => (
                  <div key={k} className="card p-6">
                    <h3 className="mb-2 font-semibold text-slate-800">
                      {t(d, `pricing.faq.${k}.q`)}
                    </h3>
                    <p className="text-sm text-slate-600">{t(d, `pricing.faq.${k}.a`, faqVars)}</p>
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="bg-purple-900 py-14 text-center text-white">
            <h2 className="mb-3 text-2xl font-bold">{t(d, "pricing.final.title")}</h2>
            <p className="mb-6 text-purple-200">{t(d, "pricing.final.subhead")}</p>
            <Link
              href="/login?tab=signup"
              className="btn bg-white px-8 py-3 text-base font-semibold text-purple-900 hover:bg-purple-50"
            >
              {t(d, "pricing.final.cta")}
            </Link>
          </section>
        </main>
      </MarketingShell>
    </>
  );
}
