import { formatMinor, proPrice, type Currency, type PassKey } from "@/lib/currency";
import { FEE_BPS_KEY, feeNumber, isFeeBps } from "@/lib/fee-rate";
// Mutually referential with pass-ladder (it reads PASS_CREDIT_GRANT from here).
// Safe and deliberate: neither side touches the other at module scope — both
// references sit inside function bodies — so there is no initialisation order
// in which either binding is unset. Both modules are pure, with no `server-only`
// and no module-scope `sql`.
import { lowestPassRung } from "@/lib/pass-ladder";
import { onSale } from "@/lib/on-sale";
import { t, type TKey } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { MatrixData } from "@/lib/pricing-matrix";

// Single source for plan-card bullets — shared by /pricing and the home
// ticket stubs so the two can never drift (design/v3/12 §4.8).
//
// ── THESE ARE KEYS, NOT SENTENCES (entitlements v18 W2) ─────────────────────
// Until this wave the three arrays below held plain ENGLISH STRINGS and both
// surfaces rendered them verbatim, in every locale. A Spanish visitor to
// /es/pricing read a localised crossover sentence, a localised FAQ and a
// localised comparison matrix, and then three cards of English bullets. It was
// deliberate once — the deleted Pro Plus card's own comment said its text "is
// fully localized, unlike the other three cards' hardcoded-English arrays" —
// and this wave changing five of those bullets' values is what made the debt
// due: "any new or CHANGED user-facing string → all four locale dictionaries".
//
// ── AND THE NUMBERS ARE INTERPOLATED, NOT WRITTEN ───────────────────────────
// Every figure a bullet quotes is a matrix claim, so each one names the
// `plan_entitlements` row it comes from and `cardBullets` fills it at render
// time. Copy that quotes a number goes stale under the row it describes — this
// programme has fixed exactly that four times (V393 re-cut community's
// active-competition cap to 3 against a card still promising 10; V396 took
// badge removal off Pro; V398 re-cut the fee ladder to 5/4/2/1; the withdrawn
// L rung's caps outlived its sale) — and a number typed into FOUR locale files
// goes stale four times and is corrected once. `pricing-card-i18n.test.ts`
// forbids a digit anywhere in these keys' copy, in any locale.
//
// What the copy still ASSERTS in words — that Pro's competitions are
// "unlimited", that a bullet's capability exists on its plan at all — is judged
// against the live matrix by `CARD_SURFACES` in `lib/__tests__/pricing-cards.test.ts`.

/** One bullet: the dictionary key it renders from, and the `plan_entitlements`
 *  rows its placeholders read.
 *
 *  `vars` maps a `{placeholder}` name to a `[feature_key, plan_key]` pair. The
 *  plan is NOT always the card's own — the Event Pass card quotes community's
 *  rate as the comparator its own rate is cheaper than. */
export interface CardBullet {
  key: TKey;
  vars?: Readonly<Record<string, readonly [feature: string, plan: string]>>;
  /** What to say when one placeholder's cell is NULL, as a second dictionary key (its other placeholders stay).
   *
   *  Only the ENTRANTS cell may be named here. A NULL `entrants.per_division.max` is not "unlimited": the plan sets no ceiling,
   *  so each format's own maximum applies, and the card says that in words. Every other NULL still drops its bullet, as it
   *  always did (a cap sentence has no number to print), and `cardBullets` enforces the restriction rather than trusting the
   *  declaration. */
  ifNull?: Readonly<Record<string, TKey>>;
}

/** The one cell a card may reword when it is NULL: the plan's entrants per division. */
const FORMAT_MAX_FEATURE = "entrants.per_division.max";

// The pass card sells the rungs in `SELLABLE_PASS_KEYS`, which is `event_pass`
// alone since the owner took the L rung off sale (2026-09-05). Named literally
// rather than derived: the copy says "N divisions, M entrants each" in the
// singular, so a second rung coming back on sale is a COPY change, not a
// silently-picked plan key. `pricing-cards.test.ts`'s "the pass bullet names
// the division cap of every rung on sale, and no other" is what reds the day
// that happens, and it reads SELLABLE_PASS_KEYS rather than this file.
const PASS_RUNG = "event_pass";

export const FREE_CARD_BULLETS: readonly CardBullet[] = [
  // 3, not 10: V393 (entitlements v18 W2 T1) re-cut community's active
  // competition cap. Both figures are read from the matrix now, so this
  // sentence cannot be wrong about either of them again.
  {
    key: "pricing.community.f1",
    vars: {
      competitions: ["competitions.max_active", "community"],
      divisions: ["divisions.per_competition.max", "community"],
    },
  },
  { key: "pricing.community.f2", vars: { entrants: ["entrants.per_division.max", "community"] } },
  { key: "pricing.community.f3" },
  // V310: charging entry fees is free on every plan — only the platform cut
  // differs (5 / 4 / 2 / 1% since V398). "Free-event" undersold Community and
  // made the pass look like it unlocked payment rather than a cheaper rate.
  { key: "pricing.community.f4", vars: { fee: [FEE_BPS_KEY, "community"] } },
  { key: "pricing.community.f5" },
  { key: "pricing.community.f6" },
];

// Every bullet here must be something the event_pass column actually LIFTS off
// community. "Custom branding & PDF/XLSX exports" was neither: `branding` and
// `exports` are true for Community (V310) and `dashboard.branding` — the org
// theme colour — stays denied to the pass. The real grant is `exports.branded`.
// The first four are also the home-page stub (ticketTiers slices them).
export const PASS_CARD_BULLETS: readonly CardBullet[] = [
  // v17 gap wave 7 (#298): "forever" was false. V328/V334 (`org_has_feature`)
  // bind the pass to the competition's OWN lifecycle — the pass arm drops out
  // once the competition is archived or completed, or more than 7 days past its
  // end date. This is the same bound `pricing.pass.note` and `upgrade.intro`
  // state in all four dictionaries, and now this bullet states it in the same
  // four rather than in English alone.
  { key: "pricing.pass.f1" },
  // v17 #294 made this line name BOTH rungs' ceilings, because leading with
  // M's alone read as "an Event Pass caps at 128" — the exact limit an L buyer
  // was paying to remove. Owner decision 2026-09-05 took the L rung off sale,
  // so the second half named an offer with no checkout behind it: the card
  // would be advertising 512 entrants that nothing on the site will sell. It
  // went, and the line is the sellable rung's ceilings — which is the whole
  // ladder now.
  {
    key: "pricing.pass.f2",
    vars: {
      divisions: ["divisions.per_competition.max", PASS_RUNG],
      entrants: ["entrants.per_division.max", PASS_RUNG],
    },
    ifNull: { entrants: "pricing.pass.f2.formatMax" },
  },
  { key: "pricing.pass.f3" },
  // BOTH rates, because the claim is a comparison: the pass is cheaper per
  // pound of entry fees THAN COMMUNITY. Quoting only the pass's own rate would
  // survive a change to community's and stop being a saving at all.
  {
    key: "pricing.pass.f4",
    vars: {
      fee: [FEE_BPS_KEY, PASS_RUNG],
      communityFee: [FEE_BPS_KEY, "community"],
    },
  },
  { key: "pricing.pass.f5" },
  { key: "pricing.pass.f6" },
  { key: "pricing.pass.f7" },
  // v17 (SPEC-6 A1): the retired "10 AI schedule runs per division" line is
  // gone — the graded run cap became the credit wallet (V322). The pass's
  // credit story is the dedicated credits line on the card (PASS_CREDIT_GRANT),
  // not a bullet, so it reads as one of the two v17 differentiators (fee % +
  // credits) rather than being buried in the list.
];

// v17 AI credit wallet (SPEC-6 A1 / A7): the Event Pass tops the org wallet up
// by a one-time grant when a competition is upgraded. Unlike the monthly plan
// grants (community/pro), the pass has NO `ai.credits.monthly` row in
// plan_entitlements — it is a one-off top-up, so this is the single source for
// the number the pricing card quotes. Pinned by pricing-cards.test.ts.
//
// ENTITLEMENTS V18 / W2 T5 (design R9, owner ruling 2026-09-03): the grant is
// now PER RUNG — M grants 25, L grants 35. It was flat, and the reason recorded
// for that (`L buys a bigger competition, not more credits`) was reversed: a
// bigger competition is exactly the one that needs more AI scheduling.
//
// W2 T12 (owner ruling 2026-09-03) re-cut L from 50 to 35, in the same pass
// that took Pro's monthly grant 35 -> 25 and its trial 20 -> 15 (V395; V526 later took both to 8). The
// rungs still differ — that is the whole point of pricing the grant — but L is
// no longer double M. Every figure in the copy that quotes it moved with this
// line; `passCreditGrantFaults` / `passCreditProseFaults` /
// `localeCreditGrantFaults` (lib/copy-truth.ts) read the constant, so a half
// update reds rather than shipping.
//
// Owner ruling 2026-11-16 (V526): AI use is priced low across the board — Free 3 a month, the pass a one-time 5,
// Pro 8 a month. The ruling named one pass figure; L (not on sale) is set to Pro's 8 so the rungs still differ.
//
// A `Record` keyed by `PassKey`, not two constants and not a lookup with a
// default: `tsc` then enumerates every reader the day a third rung is added,
// which is the same discipline `recordPassPurchase`'s required `passKey` and
// `PASS_RUNG_MARKETING_KEY` already apply. There is deliberately NO fallback
// anywhere — a `?? 25` would restore the flat grant silently for a new rung.
//
// The credits are a ONE-TIME TOP-UP and they STAY: no expiry, no clawback on
// downgrade, no cap (`recordPassGrant` writes the never-expiring `pack` bucket).
// The only thing that pulls them back is a refund of the pass itself
// (`recordPassRefund`), which is money returned rather than a grant expiring.
export const PASS_CREDIT_GRANT: Record<PassKey, number> = {
  event_pass: 5,
  event_pass_l: 8,
};

export const PRO_CARD_BULLETS: readonly CardBullet[] = [
  // HALF of this was true and half was not. `competitions.max_active` is still
  // null on pro; `divisions.per_competition.max` is 20 since V393. One bullet
  // covering two rows outlives a change to either, which is exactly how it
  // came to promise a cap the resolver enforces at 20.
  //
  // Only the division cap is interpolated: "Unlimited" is a claim about a NULL
  // row, which has no number to render. `CARD_SURFACES`'s `unlimited` regex is
  // what holds it — move `competitions.max_active` off null on pro and
  // `cardMatrixFaults` reds with "card claims UNLIMITED … but the matrix caps
  // pro at N".
  { key: "pricing.pro.f1", vars: { divisions: ["divisions.per_competition.max", "pro"] } },
  {
    key: "pricing.pro.f2",
    vars: { entrants: ["entrants.per_division.max", "pro"] },
    ifNull: { entrants: "pricing.pro.f2.formatMax" },
  },
  { key: "pricing.pro.f3", vars: { fee: [FEE_BPS_KEY, "pro"] } },
  // W1 (entitlements v18, owner ruling 2026-08-30): was "Ball-by-ball & rally
  // scoring, player stats". V390 deleted `scoring.ball_by_ball` and
  // `scoring.rally_by_rally` from `plan_entitlements`, so two thirds of that
  // bullet promised rows that no longer exist — and, worse, sold a capability
  // Community now has in full. `stats.player` is the third of the three and is
  // still Pro-only, so the bullet keeps its row and loses its falsehood.
  { key: "pricing.pro.f4" },
  { key: "pricing.pro.f5" },
  // WAS "Remove the “Powered by Seazn” badge". V396 (W2 T15, owner ruling
  // 2026-09-03) made badge removal ENTERPRISE-only — every self-serve plan
  // carries the badge now, Pro included — so this bullet promised a row Pro no
  // longer holds. V397 then split the accent colour onto `dashboard.theme`,
  // which IS a Pro grant and is the visual differentiator the badge line used
  // to stand in for. Replaced rather than dropped: the card keeps a claim about
  // how a Pro org's public pages look, and it is one the matrix backs.
  { key: "pricing.pro.f6" },
  // v16 league-ops (T84): suspensions/discipline, official ratings and
  // auto-drafted news posts all seed true on Pro (V293/V294/V295).
  { key: "pricing.pro.f7" },
  // V393 brought `officials.auto` down from the deleted Pro Plus to Pro, so the
  // Pro card can make this claim for the first time. Folded into the ratings
  // bullet rather than added as a tenth: one bullet, two rows
  // (`officials.auto` + `officials.marks`), both pinned in CARD_SURFACES.
  { key: "pricing.pro.f8" },
  { key: "pricing.pro.f9" },
];

// The Pro Plus CARD ARRAYS were deleted here in W2 (entitlements v18, V393 +
// T2): `PLUS_CARD_FEATURES`, `PLUS_COMING_SOON` and the whole "Everything in
// Pro, plus…" surface. The plan does not exist — V393 deleted `pro_plus` from
// `plans` and `plan_entitlements` outright — and `/pricing` had already stopped
// rendering them: the page reads `pricing.pro.cta` as the PRO card's CTA label
// and nothing else from that family, and `components/marketing/plus-reveal.tsx`
// is imported by no page at all.
//
// Leaving them was not neutral. Every bullet was read under an EXCLUSIVITY
// frame, and four of the five named rows that no longer exist on any plan
// (`officials.auto` came back to Pro, `api.write` is enterprise-only,
// `support.priority` was deleted by V393, `clubs.hierarchy` is free) — so the
// guards that judged them reported five live falsehoods against a card nobody
// can see, which is noise that hides the real ones.
//
// The `pricing.plus.f1-5` / `soon1-8` DICTIONARY keys stay for now: pruning the
// four locale trees is W3's, and an unrendered key costs nothing while an
// unrendered ARRAY costs a guard's attention. Enterprise is a Contact-us strip
// (design §4), not a priced column, so nothing replaces this here.

/**
 * Render a card's bullets in one locale, filling every figure from the live
 * matrix.
 *
 * A bullet whose numbers are not all readable is DROPPED, not rendered with a
 * hole. Two reasons, and the first is the page's own standing rule for this
 * data: `loadPricingMatrix` fails soft to `{}` when the DB is unreachable at
 * build, and "absence must suppress the block, not embellish it" is exactly how
 * the M/L ladder above the bullets already behaves. The second is mechanical —
 * `interpolate` leaves an unknown `{name}` in the output VERBATIM, so a missing
 * row would otherwise ship a literal "{entrants} entrants per division" onto a
 * buyer's screen.
 *
 * A null `int_value` is a legitimate value meaning NO PLAN CEILING, and it is not a
 * number a cap sentence can render, so it suppresses the bullet too — with ONE
 * exception, declared per bullet through `ifNull`: a NULL ENTRANTS cell (V577: Pro
 * and the pass) means each format's own maximum applies, and the bullet renders
 * its second key, which says so in words. Any other NULL — a NULL division cap,
 * a NULL fee — still drops the bullet, so "null divisions" can never print.
 * Pro's "Unlimited competitions" says the word instead of reading a NULL.
 */
export function cardBullets(
  d: Dict,
  bullets: readonly CardBullet[],
  matrix: MatrixData,
  locale?: string,
): string[] {
  const out: string[] = [];
  for (const bullet of bullets) {
    const vars: Record<string, string | number> = {};
    let key: TKey = bullet.key;
    let readable = true;
    for (const [name, [feature, plan]] of Object.entries(bullet.vars ?? {})) {
      const cell = matrix[feature]?.[plan];
      const value = cell?.int_value;
      // A PRESENT cell that is NULL, on the one feature whose NULL has words, and a bullet that declared them: say the
      // words. (A missing cell is `undefined`, not NULL, and is unreadable like any other.)
      const formatMax = bullet.ifNull?.[name];
      if (cell && value === null && feature === FORMAT_MAX_FEATURE && formatMax) {
        key = formatMax;
        continue;
      }
      if (typeof value !== "number") {
        readable = false;
        break;
      }
      if (feature === FEE_BPS_KEY) {
        // A card fee is stored in basis points (250 = 2.5%) and the copy writes its own "%": the number is the rate in percent, in
        // the page's locale (a French card reads 2,5). A row that is not a whole rate suppresses the bullet like an absent one.
        if (!isFeeBps(value)) {
          readable = false;
          break;
        }
        vars[name] = feeNumber(value, locale);
        continue;
      }
      vars[name] = value;
    }
    if (!readable) continue;
    out.push(t(d, key, vars));
  }
  return out;
}

/** The dictionary keys a caps sentence reads: one for two numbers, one for a NULL entrants cell (the format's own maximum). */
export interface CapsKeys {
  numeric: TKey;
  formatMax: TKey;
}

/**
 * "N divisions, M entrants" for one plan, read from ITS two cells and nothing else — the sentence the Event Pass stub and the
 * Event Pass FAQ answer both print. `keys.numeric` takes `{divisions}` and `{entrants}`; `keys.formatMax` takes `{divisions}`
 * and is used when the plan's entrants cell is NULL (each format's own maximum applies — never "unlimited").
 *
 * Returns null, so the caller drops the sentence (or hides the block), for anything it cannot print as a whole: no divisions
 * cell, a NULL divisions cell (a division count has no words), or no entrants cell at all. A MISSING entrants cell is not a
 * NULL one: the first is a table that did not load, and must suppress rather than embellish.
 */
export function capsPhrase(d: Dict, matrix: MatrixData, plan: string, keys: CapsKeys): string | null {
  const divisions = matrix["divisions.per_competition.max"]?.[plan]?.int_value;
  const entrantsCell = matrix[FORMAT_MAX_FEATURE]?.[plan];
  if (typeof divisions !== "number" || !entrantsCell) return null;
  const entrants = entrantsCell.int_value;
  if (entrants === null) return t(d, keys.formatMax, { divisions });
  if (typeof entrants !== "number") return null;
  return t(d, keys.numeric, { divisions, entrants });
}

export interface TicketTier {
  tier: string;
  price: string;
  /** Small qualifier rendered BEFORE the price — "from" on a tier that is a
   *  ladder rather than a single price (v17 #294: the Event Pass sells at two
   *  rungs, so its cheapest is a floor, not the cost). Absent means the price
   *  is the price. */
  prefix?: string;
  period?: string;
  bullets: string[];
  glow?: boolean;
}

/** The three home-page ticket stubs (design/v3/12 §4.8): headline bullets
 *  only — the full matrix lives on /pricing. Home STAYS 3 stubs (Community /
 *  Event Pass / Pro).
 *
 *  Takes the dictionary and the matrix rather than reading either itself: the
 *  home page is a Server Component that already has both in hand, and this
 *  module must stay pure (no `server-only`) because `lib/billing.ts` and
 *  `lib/pass-ladder.ts` import `PASS_CREDIT_GRANT` from it. */
export function ticketTiers(currency: Currency, d: Dict, matrix: MatrixData, locale?: string): TicketTier[] {
  const passTier: TicketTier = {
    tier: t(d, "pricing.pass.name"),
    // The LOWEST rung, marked as a floor — the stub has no room to compare
    // two, and "from" hands the reader to /pricing for the difference.
    //
    // DERIVED, not named. This read the literal "event_pass", which is honest
    // only while M is the cheapest rung — precisely the assumption
    // `lowestPassRung` exists to delete. A discount on L, or a rung added
    // underneath, now moves this number with it.
    prefix: t(d, "pricing.pass.from"),
    price: formatMinor(lowestPassRung(currency).amountMinor, currency),
    period: t(d, "home.stub.once"),
    bullets: cardBullets(d, PASS_CARD_BULLETS, matrix, locale).slice(0, 4),
    glow: true,
  };
  return [
    {
      tier: t(d, "pricing.community.name"),
      price: t(d, "pricing.community.price"),
      bullets: cardBullets(d, FREE_CARD_BULLETS, matrix, locale).slice(0, 4),
    },
    // The Event Pass stub is an offer, so it leaves with the sale (A3, config/on-sale.json): off sale the finale shows the two
    // tiers that can still be bought, not a stub whose button leads to a refusal.
    ...(onSale("event_pass") ? [passTier] : []),
    {
      tier: t(d, "pricing.table.pro"),
      price: formatMinor(proPrice("monthly", currency), currency),
      period: t(d, "home.stub.perMonth"),
      bullets: cardBullets(d, PRO_CARD_BULLETS, matrix, locale).slice(0, 4),
    },
  ];
}
