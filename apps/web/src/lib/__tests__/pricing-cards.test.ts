import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import { readFileSync } from "node:fs";
import {
  FREE_CARD_BULLETS,
  PASS_CARD_BULLETS,
  PRO_CARD_BULLETS,
  capsPhrase,
  cardBullets,
  ticketTiers,
  type CardBullet,
} from "../pricing-cards";
import type { MatrixData } from "@/lib/pricing-matrix";
import enMarketing from "@/dictionaries/en/marketing.json";
import {
  PASS_KEYS,
  RETIRED_PASS_KEYS,
  SUPPORTED_CURRENCIES,
  formatMinor,
  lowestCreditPackAmount,
  passPrice,
} from "../currency";
import stripePlans from "@/config/stripe-plans.json";
import {
  BOUNDED_SCOPE_GRAMMAR,
  FALSE_PASS_PERMANENCE_PATTERNS,
  type FeatureGrants,
  EXCLUSIVE_CLAIM_VOCAB,
  wholeNumber,
} from "@/lib/copy-truth";
import { sql } from "@/lib/db";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";
import { NULL_CELL_PHRASES, resolveHelpTokens } from "@/server/help-tokens";
import { feeNumber } from "@/lib/fee-rate";
import { communityPlanRows, proPlanRows, type PlanRow } from "@/lib/billing-plan-rows";
import { t } from "@/lib/i18n-runtime";
import { planFeeBps } from "@/server/usecases/registrations";

/** A help article as a reader sees it: every `{{plan:<feature>:<plan>}}` token resolved against the live plan table, the
 *  way the help page renders it (server/help-tokens.ts). Billing help writes its plan figures as tokens (help rewrite,
 *  Task 14a), so a pin on a figure reads the RESOLVED text: the figure is still the matrix's, and what can still drift is
 *  the wording and which plan's cell a sentence names. resolveHelpTokens throws on a token with no integer cell. */
async function resolvedHelp(path: string): Promise<string> {
  return resolveHelpTokens(readFileSync(path, "utf8"), await loadPricingMatrix());
}

const HAS_DB = !!process.env.DATABASE_URL;

// ─────────────────────────────────────────────────────────────────────────────
// THE CARDS, RENDERED
//
// W2 (entitlements v18) moved the three bullet arrays into the four locale
// dictionaries and made every figure they quote an interpolation from
// `plan_entitlements` — /es/pricing was serving English bullets under a Spanish
// crossover sentence, and five of those bullets' values had just changed.
//
// Nothing in THIS file changes shape as a result. The rules below judge what a
// buyer READS, so they are pointed at the rendered ENGLISH — the same strings
// they always were, produced by the same code the page runs. That is a
// STRONGER pin than before, not a weaker one: `cardMatrixFaults` now reds if a
// bullet's placeholder is wired to the wrong `plan_entitlements` row, which was
// previously unrepresentable because the number was typed in by hand.
//
// The es/fr/nl side is `lib/__tests__/pricing-card-i18n.test.ts` (source scan +
// four-locale rules) and the rendered /es page in
// `app/[lang]/(marketing)/pricing/__tests__/pricing-page.test.tsx`.
// ─────────────────────────────────────────────────────────────────────────────

const EN = enMarketing as Record<string, string>;

/** A basis-points rate as the percent text a card prints, worked by hand (bps / 100) and escaped for a RegExp: 250 -> "2\\.5".
 *  Deliberately NOT `feeNumber`: the code under test cannot be the source of its own expected value. */
const pctText = (bps: number): string => String(bps / 100).replace(".", "\\.");

/** `{feature: {plan: int}}` in the shape `cardBullets` reads. */
const matrixOf = (rows: Record<string, Record<string, number | null>>): MatrixData => {
  const out: MatrixData = {};
  for (const [feature, plans] of Object.entries(rows)) {
    out[feature] = {};
    for (const [plan, int_value] of Object.entries(plans)) {
      out[feature]![plan] = { bool_value: null, int_value };
    }
  }
  return out;
};

/**
 * The rows the card bullets interpolate, at their live values.
 *
 * A fixture rather than a query, because most of the rules in this file run
 * WITHOUT a database (CI sets `DATABASE_URL`; a laptop often does not) and the
 * approved-wording gate has to have something to compare. It is not a second
 * source of truth: "the matrix these guards render the cards from is the live
 * one" below reads every cell back out of `plan_entitlements` and reds on any
 * drift, and it also reds if a bullet starts reading a row this fixture does
 * not declare.
 *
 * `competitions.max_active` is NULL on pro — unlimited, a figure the Pro card
 * states as a word rather than a number. `entrants.per_division.max` is a number on
 * every plan since the owner's decision of 2026-12-13 (16, 64, 128), and the cards say
 * "teams or players"; the NULL wording ("up to the format's maximum") stays for a cell
 * nobody set, and the states test below drives it through a fixture cell.
 */
const FIXTURE_MATRIX: MatrixData = matrixOf({
  "competitions.max_active": { community: 2, pro: null },
  // Owner decision 2026-12-13 (plan-limits D8): Community 4, Pro 10 (was 15), Event Pass 15 (was 25).
  "divisions.per_competition.max": { community: 4, event_pass: 15, pro: 10 },
  // Owner decision 2026-12-13 (plan-limits D8): Community 16, Pro 64, Event Pass 128.
  "entrants.per_division.max": { community: 16, event_pass: 128, pro: 64 },
  // Basis points, the key a charge reads (V577): 5%, 2.5%, 3%.
  "registration.fee_bps": { community: 500, event_pass: 250, pro: 300 },
});

/**
 * Surface name -> the export it renders from.
 *
 * The EXPORTS were renamed in W2 (`FREE_FEATURES` held sentences;
 * `FREE_CARD_BULLETS` holds keys). The SURFACE names did not change, and they
 * are what every fault message in this file says — "PRO_FEATURES: promises
 * dashboard.theme, but pro does not grant it" names the Pro card, not a
 * binding. Written down rather than derived so renaming an export reds here
 * instead of quietly leaving a card unexamined.
 */
const CARD_SOURCE: Record<string, string> = {
  FREE_FEATURES: "FREE_CARD_BULLETS",
  PASS_FEATURES: "PASS_CARD_BULLETS",
  PRO_FEATURES: "PRO_CARD_BULLETS",
};

const renderCards = (matrix: MatrixData): Record<string, readonly string[]> => ({
  FREE_FEATURES: cardBullets(EN, FREE_CARD_BULLETS, matrix),
  PASS_FEATURES: cardBullets(EN, PASS_CARD_BULLETS, matrix),
  PRO_FEATURES: cardBullets(EN, PRO_CARD_BULLETS, matrix),
});

const LIVE_CARD_BULLETS: Record<string, readonly string[]> = renderCards(FIXTURE_MATRIX);
const FREE_FEATURES = LIVE_CARD_BULLETS.FREE_FEATURES!;
const PASS_FEATURES = LIVE_CARD_BULLETS.PASS_FEATURES!;
const PRO_FEATURES = LIVE_CARD_BULLETS.PRO_FEATURES!;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe("pricing cards", () => {
  it("stub bullets are drawn from the shared /pricing arrays (drift guard)", () => {
    const [community, pass, pro] = ticketTiers("usd", EN, FIXTURE_MATRIX);
    expect(community!.bullets.every((b) => FREE_FEATURES.includes(b))).toBe(true);
    expect(pass!.bullets.every((b) => PASS_FEATURES.includes(b))).toBe(true);
    expect(pro!.bullets.every((b) => PRO_FEATURES.includes(b))).toBe(true);
    expect(community!.bullets.length).toBeGreaterThanOrEqual(3);
  });
  it("prices come from lib/currency (multi-currency stays correct)", () => {
    // Formatted from the SEED's own points, not from amounts typed here — W3
    // moved every price onto a charm point and a typed pair would red on the
    // next legitimate reprice while pinning nothing about the formatting or
    // the currency routing this case exists for.
    const [, passUsd, proUsd] = ticketTiers("usd", EN, FIXTURE_MATRIX);
    expect(passUsd!.price).toBe(formatMinor(passPrice("usd", "event_pass"), "usd"));
    expect(proUsd!.price).toBe(formatMinor(stripePlans.plans[0]!.prices.monthly.unit_amount, "usd"));
    expect(proUsd!.period).toBe("/mo");
    const [, passInr] = ticketTiers("inr", EN, FIXTURE_MATRIX);
    expect(passInr!.price).not.toBe(passUsd!.price);
    expect(passInr!.price).toContain("₹");
  });
  // v17 #294: the home stub still leads with M's price, because M is what the
  // lowest rung costs — but with two rungs on sale that figure is a FLOOR, not
  // the price. Unprefixed it reads as "an Event Pass costs $15", which is
  // false for half the product. Community has no prefix: Free really is free.
  it("marks the Event Pass price as a floor, and only that one", () => {
    const [community, pass, pro] = ticketTiers("usd", EN, FIXTURE_MATRIX);
    expect(pass!.prefix, "the pass is a ladder, so its price is a 'from'").toBeTruthy();
    expect(community!.prefix).toBeUndefined();
    expect(pro!.prefix).toBeUndefined();
  });

  /**
   * FIX ROUND 2 — the add-on line quoted a HARDCODED "$10" in all four locales
   * while every other price on /pricing goes through `formatMinor(…, currency)`
   * behind the CurrencySwitcher. The seed's cheapest pack was eur 900 / gbp 800 /
   * aud 1500 / inr 79900 when that was written — AUD has since been dropped and
   * the INR packs re-anchored to 39900 — so the literal was false in FOUR of the
   * five currencies of the day, exactly the defect #191 was filed for on the
   * pass copy.
   *
   * Pinned to the SEED, not to a number: the floor is the smallest amount in the
   * switched currency, so adding a cheaper pack moves the advertised "from".
   */
  it("the credit-pack floor is the seed's cheapest pack, in every currency", () => {
    const packs = (stripePlans as { packs?: Array<{ price: { unit_amount: number; currency_options?: Record<string, number> } }> }).packs ?? [];
    expect(packs.length, "the seed has no credit packs to advertise").toBeGreaterThan(1);
    for (const currency of SUPPORTED_CURRENCIES) {
      const amounts = packs.map((p) =>
        currency === "usd" ? p.price.unit_amount : p.price.currency_options?.[currency],
      );
      expect(amounts.every((a) => typeof a === "number"), `${currency}: a pack has no price point`).toBe(true);
      expect(lowestCreditPackAmount(currency), currency).toBe(Math.min(...(amounts as number[])));
    }
    // The defect itself: the non-usd currencies must NOT resolve to usd's floor,
    // or a hardcoded "$10" would have been accidentally right and this guard
    // would prove nothing.
    const usd = lowestCreditPackAmount("usd");
    const differing = SUPPORTED_CURRENCIES.filter((c) => c !== "usd" && lowestCreditPackAmount(c) !== usd);
    expect(differing.length, "every currency matched usd — the seed lost its price points").toBeGreaterThan(2);
  });

  /**
   * THE HOME STUB MUST STILL STATE THE BOUND (fix round 2, fresh probe H1).
   *
   * `ticketTiers` slices the first four bullets, and bullet 1 is the only place
   * either surface says when the pass stops. Changing the slice to 1..5 drops it
   * from the home page entirely — no string edited, no pin disturbed, and the
   * home page then sells a one-off upgrade with no duration at all. Every guard
   * was green.
   *
   * Asserted as the PROPERTY rather than the slice indices: whatever the stub
   * carries, it must still make the bounded claim.
   */
  it("the home Event Pass stub still says what bounds the pass", () => {
    const [, pass] = ticketTiers("usd", EN, FIXTURE_MATRIX);
    expect(pass!.bullets.some((b) => BOUNDED_SCOPE_GRAMMAR.test(b)), pass!.bullets.join(" | ")).toBe(
      true,
    );
    // …and the rule is not vacuous: a stub built from the same array MINUS the
    // duration bullet must fail it.
    expect(PASS_FEATURES.slice(1, 5).some((b) => BOUNDED_SCOPE_GRAMMAR.test(b))).toBe(false);
  });

  it("only the Event Pass glows", () => {
    expect(ticketTiers("usd", EN, FIXTURE_MATRIX).map((t) => Boolean(t.glow))).toEqual([false, true, false]);
  });

  // v17 (SPEC-6 A1): the graded per-division run cap became the credit wallet
  // (V322). The dead "10 AI schedule runs per division" bullet must stay gone —
  // the pass's credit story is the dedicated credits line, not a bullet.
  it("the retired AI-run-cap bullet is gone from the Event Pass card", () => {
    expect(PASS_FEATURES.join(" | ")).not.toMatch(/AI schedule runs/i);
    expect(PASS_FEATURES.join(" | ")).not.toMatch(/runs per division/i);
  });

  // v17 #294 — the pass's price point, per currency. It is resolved by `passKey` from the SAME stripe-plans.json `passes` array
  // stripe-sync seeds Stripe from, so a quoted price cannot drift from the price object Stripe holds for it.
  it("passPrice resolves the Event Pass in every supported currency, from the seed", () => {
    // Read from the seed rather than typed: the claim is that `passKey` picks the right ENTRY and `currency` the right point inside it.
    const seed = stripePlans.passes.find((p) => p.key === "event_pass")!.price;
    expect(passPrice("usd", "event_pass")).toBe(seed.unit_amount);
    let checked = 0;
    for (const c of SUPPORTED_CURRENCIES) {
      if (c === "usd") continue;
      expect(passPrice(c, "event_pass"), c).toBe((seed.currency_options as Record<string, number>)[c]);
      checked++;
    }
    expect(checked, "anti-vacuity: a non-usd currency was checked").toBeGreaterThan(0);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// v17 gap wave 7 (#298 / #299) — THE TWO CARD BULLETS THAT CONTRADICTED THE
// MATRIX, and the shape of guard this wave has paid five times to learn.
//
// Two false bullets, from opposite directions:
//
//   PASS_FEATURES[0]      "Upgrades ONE competition, forever" — V328/V334 bind
//                         the pass to the competition's own lifecycle.
//   PLUS_CARD_FEATURES[2] "AI-assisted scheduling", under an "Everything in
//                         Pro, plus…" frame — `scheduling.ai` is true on all
//                         five plan keys, so it differentiated nothing.
//
// ── WHY THE PRIMARY RULE HERE IS A PINNED STRING ─────────────────────────────
// A denylist of phrasings does not work, and this wave measured that five
// times: guards scored 15/15 and 32/32 against probes their own authors wrote,
// then 0/24 and 0/32 against a reviewer's; one went 12/12 to 6/30 on a fresh
// set by the SAME author an hour later. Any rule that reads the sentence scores
// on the examples its author imagined.
//
// So the primary net is an INVENTORY: the approved bullets, pinned verbatim,
// with a `why` naming the code that decides the claim. It cannot be evaded by
// rewording and needs nobody to have imagined the right falsehood. The
// vocabulary (imported from @/lib/copy-truth — never forked) is the SECONDARY
// net, and its recall is measured below against a set written after these rules
// were final, with both numbers committed.
// ─────────────────────────────────────────────────────────────────────────────

/** One card's approved bullet list. */
interface ApprovedBullets {
  /** The exported array, by name. */
  array: string;
  /** What the bullets claim, and the code that decides whether it is true.
   *  A file path, so re-approval means re-reading the code — not re-recording
   *  a snapshot. */
  why: string;
  bullets: readonly string[];
}

const APPROVED_CARD_BULLETS: ApprovedBullets[] = [
  {
    array: "FREE_FEATURES",
    why: "the Community card on /pricing (and, sliced, the home ticket stub). Numbers pinned to the live matrix by CARD_SURFACES below: competitions.max_active, divisions.per_competition.max, entrants.per_division.max and registration.fee_bps, all on plan_key 'community'. The remaining bullets name capabilities community genuinely has (registration.paid, discovery.listed, dashboard.public.max >= 1). W2 (entitlements v18, V393): bullet 1 read '10 active competitions' against a cap V393 re-cut to 3 — the card oversold the free tier threefold. It quotes NO share loop: V396 (owner ruling 2026-09-03) made dashboard.player_profiles, embeds.enabled and news.auto paid on Free, so a bullet naming any of them would sell what the resolver now refuses. W2 ALSO MOVED THIS CARD INTO THE DICTIONARIES: the bullets are `pricing.<card>.f*` keys in all four locales and every figure above is INTERPOLATED from the row named beside it in lib/pricing-cards.ts, so the approved text below is what `cardBullets` renders in English from the live matrix rather than a sentence anybody typed. A number can no longer disagree with its row; the WORDS are what this entry pins.",
    bullets: [
      "2 active competitions, 4 divisions",
      "16 teams or players per division",
      "League, groups + knockout & swiss formats",
      "Online registration & entry fees (5% fee on card payments)",
      "Live standings & public dashboard",
      "Listed on the seazn.club showcase",
      "Slideshow & court screens for your TVs",
    ],
  },
  {
    array: "PASS_FEATURES",
    why: "the Event Pass card on /pricing (and, sliced, the home ticket stub). Bullet 1 is the pass's DURATION — since plan-limits C2 (V582 `pass_ends_at`) a pass ends PASS_WINDOW_DAYS after the competition's first match (and at most PASS_SAFETY_STOP_DAYS after the purchase), so it is bounded, not permanent; the figure is the `{window}` slot, filled from lib/event-pass-window.ts in the card's language, and that is asserted by passBulletDurationFaults. BULLET 2 CHANGED 2026-09-05 (owner decision: the L rung comes off sale): it read '10 divisions, 128 entrants each — 20 divisions & 512 entrants on L' and now reads M's ceilings alone, because the second half advertised a size with no checkout behind it. Re-read against the code before re-pinning: plan_entitlements gives event_pass a division cap (25 since V577) and a NULL entrants cell, which the card words as 'up to the format's maximum' (each format has its own ceiling, so NULL is not 'unlimited'), and registration.fee_bps is 250 on event_pass against 500 on community — both still pinned to the live matrix by CARD_SURFACES below, which now names only the rungs in PASS_KEYS. The withdrawn rung's own numbers are still checked where that is a claim about the SEED rather than about copy (pricing-matrix.test.ts, entitlements-sql-parity.test.ts), so the dormant matrix cannot rot; capClaimFaults still faults any surface that calls a numeric cap unlimited, which is the rule L's own cap needed after V393 gave it a real 512. Bullets 3 and 5-7 name boolean grants (formats.advanced, exports.branded, dashboard.player_profiles, sponsors.*, realtime) that the pass lifts off community. BULLET 3 CHANGED W3 fix round 1: it illustrated `formats.advanced` with 'double elim, ladders', but `formats.double_elim` is TRUE on community (V393+ growth cell) — Free already has double elimination, so the example sold a buyer their own capability while the row it was nominally illustrating (`formats.advanced`) is the real paid lift. Swapped for 'americano', an example `formats.advanced` genuinely gates (design doc 2026-09-02-entitlements-v18-three-tier-design.md §2). `lib/copy-truth.ts`'s `localePaidOverclaimFaults` now guards this in all four dictionaries. W2 ALSO MOVED THIS CARD INTO THE DICTIONARIES: the bullets are `pricing.<card>.f*` keys in all four locales and every figure above is INTERPOLATED from the row named beside it in lib/pricing-cards.ts, so the approved text below is what `cardBullets` renders in English from the live matrix rather than a sentence anybody typed. A number can no longer disagree with its row; the WORDS are what this entry pins.",
    bullets: [
      // The figure is the window's constant, never a number typed here: it moves with lib/event-pass-window.ts.
      `Upgrades ONE competition for ${PASS_WINDOW_DAYS} days from its first match`,
      "15 divisions, 128 teams or players each",
      "Advanced formats — americano, ladders",
      "2.5% platform fee on entry fees taken by card, not 5%",
      "Branded exports & public player cards",
      "Sponsor tiers & online sponsor invoices",
      "Slideshow & court screens, updated instantly",
    ],
  },
  {
    array: "PRO_FEATURES",
    why: "the Pro card on /pricing (and, sliced, the home ticket stub). Pinned to the live matrix by CARD_SURFACES below: competitions.max_active is null on pro but divisions.per_competition.max is a number (10 since the owner's decision of 2026-12-13; 15 from V577), so the one bullet that covered both rows had to split into 'Unlimited competitions, N divisions each'; entrants.per_division.max is NULL on pro (V577), worded 'up to the format's maximum' because each format has its own ceiling; registration.fee_bps is 300. The capability bullets are boolean pro grants (stats.player.career, api.access, exports, dashboard.theme for the club colours (V396 took badge removal off Pro, so the badge bullet became false, and V397 split the accent colour onto its own Pro key — that is what replaced it), officials.auto (V393 brought it down from the deleted Pro Plus), discipline.enforced, news.auto, officials.marks; scoring.device_links left the card at V488, remote scoring being free on every plan). It must NOT claim a pro_plus-only feature — crossCardExclusivityFaults judges that against the rows. W1 (entitlements v18, owner ruling 2026-08-30): bullet 4 was 'Ball-by-ball & rally scoring, player stats'. V390 deleted scoring.ball_by_ball and scoring.rally_by_rally from plan_entitlements — recording detail is free on every plan — so two thirds of that sentence pointed at no row and sold Community something it already has. Only stats.player survived of the three then. W3-A (2026-09-06, V399) split `stats.player` again: the per-division record it named is now free on every plan too (the SAME falsehood class, one wave later), so bullet 4 was rewritten a second time to name the capability that is genuinely still Pro-only, the cross-division career rollup — its own new key, `stats.player.career`. W2 ALSO MOVED THIS CARD INTO THE DICTIONARIES: the bullets are `pricing.<card>.f*` keys in all four locales and every figure above is INTERPOLATED from the row named beside it in lib/pricing-cards.ts, so the approved text below is what `cardBullets` renders in English from the live matrix rather than a sentence anybody typed. A number can no longer disagree with its row; the WORDS are what this entry pins.",
    bullets: [
      "Unlimited competitions, 10 divisions each",
      "64 teams or players per division",
      "3% platform fee on entry fees taken by card",
      "Career stats across competitions",
      "Officials, exports, API keys",
      "Your club colours on public pages & slideshow",
      "Slideshow & court screens, updated instantly",
      "Suspensions & discipline tracking",
      "Auto officials assignment & ratings",
      "Auto-drafted result posts",
    ],
  },
  // The `PLUS_CARD_FEATURES` and `PLUS_COMING_SOON` entries were DELETED here in
  // W2 (entitlements v18) with the arrays themselves — see the note in
  // lib/pricing-cards.ts. Both described the Pro Plus card, a card `/pricing`
  // stopped rendering and a plan V393 deleted from `plans`. The roadmap
  // inventory was the only thing standing between a one-word edit and eight
  // undelivered features reading as shipped, and that argument still holds for
  // the `pricing.plus.soon1-8` DICTIONARY keys — which is why those stay
  // approved in `_approved-dictionary-copy.ts` (four locales) rather than
  // following the arrays out. Nothing renders them; pruning them is W3's.
];

/**
 * The gate, as a pure fault-returning function so "prove it by rewording" is a
 * committed test rather than a manual check that happened once.
 *
 * An approved entry naming an array that does not exist is a fault of its own —
 * otherwise renaming the export would leave this gate examining nothing and
 * reporting clean, which is the exact failure this wave found five times.
 */
function approvedBulletFaults(
  approved: ApprovedBullets[],
  live: Record<string, readonly string[]>,
): string[] {
  if (approved.length === 0) return ["the approved-bullet inventory is empty — this gate examines nothing"];
  const faults: string[] = [];
  for (const entry of approved) {
    const onDisk = live[entry.array];
    if (!onDisk) {
      faults.push(`${entry.array}: approved but no such export — the gate is pointing at nothing`);
      continue;
    }
    if (onDisk.length !== entry.bullets.length) {
      faults.push(
        `${entry.array}: ${onDisk.length} bullets on disk, ${entry.bullets.length} approved`,
      );
    }
    for (let i = 0; i < Math.max(onDisk.length, entry.bullets.length); i += 1) {
      const want = entry.bullets[i];
      const got = onDisk[i];
      if (want === got) continue;
      faults.push(
        [
          `${entry.array}[${i}]: wording changed and has not been re-approved.`,
          `  what it claims: ${entry.why}`,
          `  approved: ${want ?? "(no bullet)"}`,
          `  on disk:  ${got ?? "(no bullet)"}`,
        ].join("\n"),
      );
    }
  }
  return faults;
}

/**
 * The SECONDARY net for the pass card's duration claim, both halves at once.
 *
 * Absence alone proves "not false", never "still stated": bullet 1 is the only
 * place the /pricing pass card says anything about when the upgrade stops, so a
 * reword that simply deletes the qualifier would leave a buyer told nothing —
 * and would pass an absence-shaped rule. Hence the positive half.
 *
 * Both patterns are IMPORTED. `FALSE_PASS_PERMANENCE_PATTERNS` and
 * `BOUNDED_SCOPE_GRAMMAR` are the same rules the Stripe seed, the help tree and
 * the four dictionaries are held to, so a pattern added for any of them covers
 * this card the same day.
 */
function passBulletDurationFaults(bullets: readonly string[]): string[] {
  const faults: string[] = [];
  if (bullets.length === 0) return ["no bullets — nothing to scan, so every rule below passes vacuously"];
  // Joined with ". " so a claim cannot reach across two bullets: every window in
  // the imported vocabulary is bounded by sentence punctuation, and a reader
  // reads each bullet as its own statement.
  const joined = bullets.join(". ");
  for (const pattern of FALSE_PASS_PERMANENCE_PATTERNS) {
    if (pattern.test(joined)) faults.push(`claims unbounded duration (${pattern.source})`);
  }
  if (!bullets.some((b) => BOUNDED_SCOPE_GRAMMAR.test(b))) {
    faults.push("no bullet states the pass is bounded to a running competition");
  }
  return faults;
}

// ─────────────────────────────────────────────────────────────────────────────
// FIX ROUND 1 (I2) — THE CARD'S NUMBERS, PINNED TO THE MATRIX AND NOT TO A
// SECOND COPY OF THEMSELVES.
//
// The inventory above is copy↔copy. That is the right primary net against an
// EDIT, and it is worth nothing against a MIGRATION: with the numbers pinned
// only to a literal in a test, moving `members.max` from null to 500 left
// "Unlimited members, teams & clubs" green, and so did moving every fee
// percentage on every card. Measured against a 10-probe battery of falsehoods
// that keep every true string: 1 caught.
//
// Worse, four of those probes LOOKED caught. `pricing-cards.test.ts` also
// carries the help-article suites (plans.md's fee-ladder table, add-a-division),
// which do read the matrix — so a fee move redded the file while the card was
// guarded by nothing. A red in the file is not a red on the surface, and that is
// the vacuity trap this wave keeps paying for.
//
// So: a DECLARATIVE claim table, iterated. A literal in a test is a second copy
// of the claim, not a check of it — the same lesson task 1 applied to the Stripe
// seed with `capFor(cap, rung.key)`.
// ─────────────────────────────────────────────────────────────────────────────

/** `plan_entitlements.int_value`, by feature and plan. `null` means unlimited;
 *  a MISSING plan key means no row at all, which is a fault, not "unlimited". */
type Matrix = Record<string, Record<string, number | null>>;

interface CardClaim {
  /** `plan_entitlements.feature_key`. */
  feature: string;
  /** The `plan_key` this bullet is making the claim ABOUT — not necessarily the
   *  card's own plan: the pass card quotes community's 8% as its comparator. */
  plan: string;
  /** How the bullets must render a NUMERIC value. Built from the live value, so
   *  a matrix move changes what is required rather than what is compared. */
  says: (value: number) => RegExp;
  /** How they must render a NULL value: "unlimited" for a cap that has none, or, for entrants per division, "up to the
   *  format's maximum" (NULL there is each format's own ceiling, never "no limit"). Absent means the card has no approved
   *  wording for a NULL, so a null value is itself a fault. */
  unlimited?: RegExp;
  /**
   * Plans this claim asserts do NOT have the same allowance.
   *
   * Only meaningful under the "Everything in Pro, plus…" frame: "Unlimited
   * members, teams & clubs" is not merely a fact about pro_plus, it is a claim
   * that Pro is capped. Moving `members.max` on PRO to null makes the Plus
   * card's bullet stop differentiating anything, with every string on both
   * cards still word-for-word true (fresh probe G6).
   *
   * `containmentFaults` reads the SAME list in the other direction — see there
   * for why one field has to serve both.
   */
  exclusiveAgainst?: string[];
  /**
   * Which way is BETTER for the buyer. Default "higher" — an allowance.
   *
   * `registration.fee_bps` is the exception and the containment rule found
   * it on its first run: pro is 2% and pro_plus is 1%, so a naive "the higher
   * plan's number must be at least the lower plan's" reported the true
   * arrangement as a broken containment claim. A rate is a COST; containing it
   * means charging no MORE.
   */
  betterWhen?: "higher" | "lower";
}

/**
 * A CAPABILITY bullet: "we do X on this plan", against the boolean row.
 *
 * Added after the numeric pins, because a FRESH probe set written once those
 * were final scored 1/10 against them — every miss was a capability bullet.
 * `dashboard.branding` going false on pro while the Pro card still promises
 * "Remove the Powered by Seazn badge" is the same falsehood class as a moved
 * cap, and it was invisible: nothing on any card read a boolean row except the
 * four in `PLUS_DIFFERENTIATOR_VOCAB`.
 */
interface CardBooleanClaim {
  feature: string;
  /** EVERY plan the card sells. The Event Pass card sells two rungs out of one
   *  bullet list, and naming only `event_pass` let `formats.advanced` go false
   *  on `event_pass_l` with the card still promising advanced formats to an L
   *  buyer (measured — fresh probe G1). */
  plans: string[];
  /** The bullet that asserts it. Required to MATCH the shipped copy — see
   *  `cardBooleanFaults` for why that is the positive half and not a formality. */
  says: RegExp;
  /** For INT-shaped capabilities: the bullet is true while the row is null
   *  (unlimited) or at least this. `dashboard.public.max` going 1 -> 0 makes
   *  "Live standings & public dashboard" false without any boolean moving. */
  atLeast?: number;
}

/** One `plan_entitlements` row, both columns, because a capability can be
 *  expressed either way and the card cannot tell which. */
interface EntitlementRow {
  bool: boolean | null;
  int: number | null;
}
type RowsByFeature = Record<string, Record<string, EntitlementRow>>;

interface CardSurface {
  array: string;
  /** The `plan_key` this card sells, for the cross-card exclusivity rule.
   *  `null` for a surface that sells no plan (the roadmap). */
  plan: string | null;
  claims: CardClaim[];
  booleans?: CardBooleanClaim[];
  /** Required when `claims` is empty: why this surface quotes no matrix value.
   *  An undocumented empty table is the omission that hid the roadmap block. */
  noMatrixClaims?: string;
  /**
   * Bullets attributed to NO matrix row, each with its reason.
   *
   * ── WHY THIS FIELD EXISTS ────────────────────────────────────────────────
   * Everything above is a HAND-WRITTEN LIST, and a hand-written list is the
   * thing that silently stops covering something — v17 #293 lost `org_addons`
   * from the seed guard's section list for a whole wave exactly this way.
   *
   * Measured here: once the numeric and capability pins were final, a FRESH
   * probe set scored 1/10, and five of the misses were simply bullets nobody
   * had thought to enumerate (`exports` on Pro, `registration.enabled` and
   * `dashboard.public.max` on Community, `clubs.hierarchy` on Pro Plus, and the
   * L rung on the Pass card). No additional pattern fixes that. Only making the
   * ENUMERATION ITSELF checkable does.
   *
   * `cardBulletAttributionFaults` therefore requires every bullet to be claimed
   * by some rule or listed here: forgetting one is a red, and exempting one is a
   * decision with a reason attached.
   */
  unclaimed?: Record<string, string>;
}

/** Every rung the Event Pass card sells out of ONE bullet list. */
/** The rungs the Event Pass CARD sells — the sellable set, not every rung
 *  (owner decision 2026-09-05 took the L rung off sale).
 *
 *  These entries judge SHIPPED COPY, so their subject is what the card offers.
 *  Keeping a withdrawn rung here would red the card for a rung it no longer
 *  mentions, which is a false alarm about a real page. The dormant rung's own
 *  matrix is still checked, in the two places where that is a claim about the
 *  SEED rather than about copy: `entitlements-sql-parity.test.ts`'s
 *  full-outer-join diff (every key must exist on both rungs, with exactly two
 *  documented overrides) and `pricing-matrix.test.ts`'s live-ladder cases. */
const PASS_RUNGS = [...PASS_KEYS];

const CARD_SURFACES: CardSurface[] = [
  {
    array: "FREE_FEATURES",
    plan: "community",
    claims: [
      { feature: "competitions.max_active", plan: "community", says: (n) => new RegExp(`\\b${n}\\s+active\\s+competitions\\b`, "i") },
      { feature: "divisions.per_competition.max", plan: "community", says: (n) => new RegExp(`\\b${n}\\s+divisions\\b`, "i") },
      { feature: "entrants.per_division.max", plan: "community", says: (n) => new RegExp(`\\b${n}\\s+teams\\s+or\\s+players\\s+per\\s+division\\b`, "i") },
      { feature: "registration.fee_bps", plan: "community", says: (n) => new RegExp(`\\(${pctText(n)}%\\s+fee\\b`, "i") },
    ],
    booleans: [
      { feature: "registration.paid", plans: ["community"], says: /\bonline registration & entry fees\b/i },
      { feature: "registration.enabled", plans: ["community"], says: /\bonline registration\b/i },
      { feature: "discovery.listed", plans: ["community"], says: /\blisted on the seazn\.club showcase\b/i },
      // INT-shaped: "public dashboard" is true while the org may publish at
      // least one. 1 -> 0 makes the bullet false with no boolean moving.
      { feature: "dashboard.public.max", plans: ["community"], says: /\bpublic dashboard\b/i, atLeast: 1 },
    ],
    unclaimed: {
      // Found by the residue check the moment attribution became per-claim:
      // "public dashboard" was covered by dashboard.public.max while "Live
      // standings" beside it was covered by nothing.
      "Slideshow & court screens for your TVs":
        "the slideshow and the court screens open on EVERY plan and no plan_entitlements row backs them: nothing asks hasFeature to open them (only `realtime` is asked, for how fast they update, and this bullet does not claim that). `server/tv/__tests__/screens-every-plan.test.ts` opens both as a Community organisation and scans every door for a gate.",
      "Live standings":
        "the standings table is core engine output (packages/engine), produced on every plan and gated by no row. The standings features with their own rows, `standings.carry_over` (free on every plan since V471) and `standings.custom_points` (free since V393), are claimed on no card.",
      "League, groups + knockout & swiss formats":
        "the base formats are the engine's own repertoire (packages/engine), not a plan_entitlements row. `formats.advanced` is the GATED one and is claimed on the Pass card. `formats.double_elim` is TRUE on every plan including community (V393+ growth cell) and is claimed by no card — W3 fix round 1 removed the Pass card's 'double elim' example for exactly that reason, so this bullet's own 'knockout' does the only double-elimination-adjacent naming this card does, unconditionally. Nothing here is plan-conditional.",
    },
  },
  {
    array: "PASS_FEATURES",
    plan: "event_pass",
    claims: [
      { feature: "divisions.per_competition.max", plan: "event_pass", says: (n) => new RegExp(`\\b${n}\\s+divisions\\b`, "i") },
      {
        feature: "entrants.per_division.max",
        plan: "event_pass",
        says: (n) => new RegExp(`\\b${n}\\s+teams\\s+or\\s+players\\s+each\\b`, "i"),
        // NULL is the format's own maximum, not "no limit": the card says so in words.
        unlimited: /\bentrants\s+up\s+to\s+the\s+format's\s+maximum\b/i,
      },
      { feature: "registration.fee_bps", plan: "event_pass", betterWhen: "lower", says: (n) => new RegExp(`\\b${pctText(n)}%\\s+platform\\s+fee\\b`, "i") },
      // The `event_pass_l` twin of the line above was DROPPED on 2026-09-05
      // with the rung's sale. It existed because one bullet sold both rungs, so
      // both had to charge what it quoted (fix round 2: L's fee was card-guarded
      // by nothing — moving it 5 -> 8 red only the help article, never the card
      // selling it). The card no longer sells L, so the claim is no longer a
      // claim about L; L's own 4% is pinned against the matrix by
      // `pricing-matrix.test.ts`'s fee-ladder case and by the help article's
      // fee table, whose `FEE_LADDER_PLAN_KEYS["Event Pass"]` still names both
      // rungs.
      // The comparator the same bullet makes: "…not 5%". It is a claim about
      // COMMUNITY's rate sitting on the pass card, and it goes stale the moment
      // community's fee moves — which is exactly what F5 of the battery did.
      { feature: "registration.fee_bps", plan: "community", says: (n) => new RegExp(`\\bnot\\s+${pctText(n)}%`, "i") },
      // The two `event_pass_l` CAP claims went with the rung's sale on
      // 2026-09-05. They pinned the "— 20 divisions & 512 entrants on L" half
      // of bullet 2, and that half is gone from the copy: the card would
      // otherwise advertise, in figures, a size no checkout will sell.
      //
      // Worth keeping the history, because it is the shape to restore if the
      // rung goes back on sale rather than one to reinvent: L's entrant cap was
      // NULL, so the copy said so in words (a null cap with a number beside it
      // is M's ceiling sold to an L buyer, the defect v17 #294 was filed for);
      // V393 then gave L a real 512, and the divisions half — pinned until then
      // by a single `20 & unlimited` regex reading BOTH rungs out of one phrase
      // — could not survive the word going away. Each rung's number ended up
      // matched on its own, scoped to "on L" so M's figures could not satisfy
      // it. `capClaimFaults` still faults any surface that calls a numeric cap
      // unlimited, whichever rung it is about.
    ],
    // Every rung the card SELLS — `PASS_RUNGS` above, which is the sellable
    // set. A capability that went false on a rung this list sells still
    // misleads a buyer (fresh probe G1, missed when these named `event_pass`
    // only); one that goes false on a withdrawn rung misleads nobody, because
    // nothing on this card is offering it.
    booleans: [
      { feature: "formats.advanced", plans: PASS_RUNGS, says: /\badvanced formats\b/i },
      // `formats.double_elim` was pinned here (`says: /\bdouble elim\b/i`) until
      // W3 fix round 1. It is TRUE on every plan including community, so the
      // pin only ever proved "the pass grants it too" — never the thing this
      // card needed proven, which is that the DIFFERENTIATOR the row's example
      // illustrates is actually paid. Removed with the bullet's own wording;
      // see `localePaidOverclaimFaults` in lib/copy-truth.ts for the guard that
      // now catches this class of mistake directly.
      { feature: "exports.branded", plans: PASS_RUNGS, says: /\bbranded exports\b/i },
      { feature: "dashboard.player_profiles", plans: PASS_RUNGS, says: /\bpublic player cards\b/i },
      { feature: "sponsors.tiers", plans: PASS_RUNGS, says: /\bsponsor tiers\b/i },
      { feature: "sponsors.monetize", plans: PASS_RUNGS, says: /\bonline sponsor invoices\b/i },
      // Plan limits C7: was "Realtime scoreboard & slideshow", which tied the slideshow to the pass. The slideshow and the court screens
      // are on every plan; what `realtime` buys is that they update instantly (push, not a poll).
      { feature: "realtime", plans: PASS_RUNGS, says: /\bupdated instantly\b/i },
    ],
    unclaimed: {
      "Slideshow & court screens": "the slideshow and the court screens open on EVERY plan and no plan_entitlements row backs them (plan limits C7: nothing asks hasFeature to open them; `server/tv/__tests__/screens-every-plan.test.ts` opens both as a Community organisation and scans every door for a gate). The bullet's claim is the half after the comma, `realtime` (updated instantly), declared above. The token lexicon reads `courts` out of `streaming.courts_at_once.max`, which has nothing to do with a court screen.",
      [`Upgrades ONE competition for ${PASS_WINDOW_DAYS} days from its first match`]:
        "the pass's DURATION, not a feature grant. `pass_ends_at` (V582) decides it and `passBulletDurationFaults` asserts both halves of it — the permanence vocabulary and the required bound.",
    },
  },
  {
    array: "PRO_FEATURES",
    plan: "pro",
    claims: [
      {
        feature: "competitions.max_active",
        plan: "pro",
        says: (n) => new RegExp(`\\b${n}\\s+(?:active\\s+)?competitions\\b`, "i"),
        unlimited: /\bunlimited\s+competitions\b/i,
      },
      {
        // V393 capped Pro at 20 divisions per competition; `competitions.max_active`
        // is still null. The bullet that covered both rows with one "Unlimited
        // competitions & divisions" therefore had to split, and the `unlimited`
        // alternative goes with it — leaving it would let the word satisfy a
        // row that now holds a number.
        feature: "divisions.per_competition.max",
        plan: "pro",
        says: (n) => new RegExp(`\\b${n}\\s+divisions\\b`, "i"),
      },
      {
        feature: "entrants.per_division.max",
        plan: "pro",
        says: (n) => new RegExp(`\\b${n}\\s+teams\\s+or\\s+players\\s+per\\s+division\\b`, "i"),
        unlimited: /\bentrants\s+per\s+division\s+up\s+to\s+the\s+format's\s+maximum\b/i,
      },
      { feature: "registration.fee_bps", plan: "pro", betterWhen: "lower", says: (n) => new RegExp(`\\b${pctText(n)}%\\s+platform\\s+fee\\b`, "i") },
    ],
    booleans: [
      // W1 (entitlements v18, owner ruling 2026-08-30): the `scoring.ball_by_ball`
      // and `scoring.rally_by_rally` claims are GONE, not reworded — V390 deleted
      // both rows from `plan_entitlements`, so the Pro card can no longer promise
      // either. `stats.player` was what was left of that bullet.
      //
      // W3-A (2026-09-06, V399): `stats.player` itself then went free on every
      // plan (the per-division record) — the SAME falsehood class one wave
      // later, on the survivor of the first fix. The bullet's subject moved to
      // `stats.player.career`, the split-off leverage half (the cross-division
      // rollup), which is what is still genuinely Pro-only.
      { feature: "stats.player.career", plans: ["pro"], says: /\bcareer stats\b/i },
      { feature: "api.access", plans: ["pro"], says: /\bAPI keys\b/i },
      // The same bullet names three things; each is its own row, and `exports`
      // and `officials.marks` were missed when only two were pinned.
      { feature: "exports", plans: ["pro"], says: /\bofficials, exports\b/i },
      { feature: "officials.marks", plans: ["pro"], says: /\bofficials, exports\b/i },
      // WAS the badge bullet, `dashboard.branding`. V396 (W2 T15) made badge
      // removal enterprise-only — Pro carries the badge now — so that claim
      // became false on the card selling it, which is exactly the falsehood
      // class this rule was built for. V397 split the accent COLOUR onto
      // `dashboard.theme`, which Pro does grant, and that is the bullet's
      // subject now.
      { feature: "dashboard.theme", plans: ["pro"], says: /\byour club colours on public pages\b/i },
      { feature: "discipline.enforced", plans: ["pro"], says: /\bsuspensions & discipline tracking\b/i },
      // ONE bullet, TWO rows. V393 brought `officials.auto` down from the
      // deleted Pro Plus to Pro, so the Pro card can say it for the first time
      // — and `crossCardExclusivityFaults` needs at least one card to make a
      // claim its vocabulary recognises, or that rule examines nothing.
      { feature: "officials.auto", plans: ["pro"], says: /\bauto officials assignment\b/i },
      { feature: "officials.marks", plans: ["pro"], says: /\bauto officials assignment & ratings\b/i },
      { feature: "news.auto", plans: ["pro"], says: /\bauto-drafted result posts\b/i },
      // The same sentence as the pass card's, for the same row: Pro has `realtime`, so its screens update instantly too.
      { feature: "realtime", plans: ["pro"], says: /\bupdated instantly\b/i },
    ],
    unclaimed: {
      // W3-A (2026-09-06): the residue check's lexicon derives "competitions"
      // from EVERY feature key in plan_entitlements, `competitions.max_active`
      // included — so bullet 4's own "across competitions" residue matches
      // that token regardless of context. It is not a claim about the
      // ACTIVE-COMPETITION CAP row (already claimed, in full, by bullet 1
      // above): it is the SCOPE of the career rollup this bullet names —
      // `stats.player.career`'s `personCareerStats` sums across every
      // division a person has played, which can span many competitions.
      "Slideshow & court screens": "the slideshow and the court screens open on EVERY plan and no plan_entitlements row backs them (plan limits C7: nothing asks hasFeature to open them; `server/tv/__tests__/screens-every-plan.test.ts` opens both as a Community organisation and scans every door for a gate). The bullet's claim is the half after the comma, `realtime` (updated instantly), declared above. The token lexicon reads `courts` out of `streaming.courts_at_once.max`, which has nothing to do with a court screen.",
      "across competitions":
        "scope of the career rollup (stats.player.career), not a claim about the competitions.max_active cap row — the token lexicon cannot tell the two uses of the word apart.",
    },
  },
  // The `PLUS_CARD_FEATURES` and `PLUS_COMING_SOON` surfaces were DELETED here
  // in W2 (entitlements v18), with the arrays. Between them they declared nine
  // claims against `pro_plus` rows, and V393 deleted every one of those rows —
  // so the guards went on reporting five live falsehoods ("promises
  // support.priority, but pro_plus does not grant it") about a card nobody can
  // open. A guard whose subject is gone does not go quiet; it goes loud about
  // nothing, and buries the ones still telling the truth.
];

/**
 * Every number a card quotes, against the row that decides it.
 *
 * Both directions are faults, which is the point:
 *  - a numeric row the copy does not quote (the matrix moved under the copy);
 *  - a numeric row while the copy says "unlimited" (the cap arrived and the
 *    copy still promises none) — the F1 probe, and the one that reads most
 *    plausibly in review;
 *  - a null row the copy never calls unlimited, or has no wording for at all.
 *
 * A MISSING row is a fault too. `?? null` would read "no row" as "unlimited"
 * and quietly certify a card against a feature key that no longer exists.
 */
function cardMatrixFaults(
  surfaces: CardSurface[],
  live: Record<string, readonly string[]>,
  matrix: Matrix,
): string[] {
  if (surfaces.length === 0) return ["no card surfaces — this rule examines nothing"];
  const faults: string[] = [];
  let claimsChecked = 0;

  for (const surface of surfaces) {
    const bullets = live[surface.array];
    if (!bullets) {
      faults.push(`${surface.array}: no such export — its matrix claims are pinned to nothing`);
      continue;
    }
    if (surface.claims.length === 0) {
      if (!surface.noMatrixClaims) {
        faults.push(
          `${surface.array}: quotes no matrix value and gives no reason — an empty claim table must be a decision, not a silence`,
        );
      }
      continue;
    }
    const joined = bullets.join(". ");
    for (const claim of surface.claims) {
      const row = matrix[claim.feature];
      if (!row || !(claim.plan in row)) {
        faults.push(
          `${surface.array}: plan_entitlements has no ${claim.plan}/${claim.feature} row — the bullet is pinned to nothing`,
        );
        continue;
      }
      claimsChecked += 1;
      const value = row[claim.plan]!;
      if (value === null) {
        if (!claim.unlimited) {
          faults.push(
            `${surface.array}: ${claim.plan}/${claim.feature} is unlimited but this card has no approved wording for an unlimited value`,
          );
        } else if (!claim.unlimited.test(joined)) {
          faults.push(
            `${surface.array}: ${claim.plan}/${claim.feature} is unlimited but the card never says so`,
          );
        }
        // …and, under an exclusivity frame, that the lower plans are NOT also
        // unlimited. Without this the bullet can quietly stop differentiating
        // anything while every string on both cards stays true.
        for (const lower of claim.exclusiveAgainst ?? []) {
          if (claim.plan in row && lower in row && row[lower] === null) {
            faults.push(
              `${surface.array}: sells unlimited ${claim.feature} as a differentiator, but ${lower} is unlimited too`,
            );
          }
        }
        continue;
      }
      if (claim.unlimited?.test(joined)) {
        faults.push(
          `${surface.array}: card claims UNLIMITED ${claim.feature}, but the matrix caps ${claim.plan} at ${value}`,
        );
      }
      if (!claim.says(value).test(joined)) {
        faults.push(
          `${surface.array}: does not quote the live ${claim.plan}/${claim.feature} (${value}) — expected ${claim.says(value).source}`,
        );
      }
    }
  }

  if (claimsChecked === 0) {
    faults.push("no claim resolved a live row — this rule compared the cards against nothing");
  }
  return faults;
}

/**
 * Every CAPABILITY a card promises, against the boolean row that grants it.
 *
 * BOTH HALVES, and the positive one is what stops this rotting:
 *  - the bullet the claim describes must still BE on the card. A claim whose
 *    regex matches nothing is a pin examining nothing, and it would go on
 *    reporting clean forever after the bullet it named was reworded away;
 *  - and the plan must actually grant it.
 *
 * Deliberately one-directional on the other axis: a card need not list every
 * boolean its plan has. Requiring that would red every time a migration added a
 * feature, which is not a copy defect.
 */
function cardBooleanFaults(
  surfaces: CardSurface[],
  live: Record<string, readonly string[]>,
  rows: RowsByFeature,
): string[] {
  const faults: string[] = [];
  let checked = 0;
  for (const surface of surfaces) {
    const bullets = live[surface.array];
    if (!bullets || !surface.booleans) continue;
    const joined = bullets.join(". ");
    for (const claim of surface.booleans) {
      if (!claim.says.test(joined)) {
        faults.push(
          `${surface.array}: no bullet matches ${claim.says.source} — the copy this ${claim.feature} pin describes is gone, so the pin examines nothing`,
        );
        continue;
      }
      for (const plan of claim.plans) {
        const row = rows[claim.feature]?.[plan];
        if (!row) {
          faults.push(
            `${surface.array}: plan_entitlements has no ${plan}/${claim.feature} row — the bullet is pinned to nothing`,
          );
          continue;
        }
        checked += 1;
        // INT-shaped capability: null is unlimited, otherwise it must clear the
        // floor the bullet implies.
        if (claim.atLeast !== undefined) {
          if (row.int !== null && row.int < claim.atLeast) {
            faults.push(
              `${surface.array}: promises ${claim.feature}, but ${plan} allows only ${row.int}`,
            );
          }
          continue;
        }
        if (row.bool !== true) {
          faults.push(
            `${surface.array}: promises ${claim.feature}, but ${plan} does not grant it`,
          );
        }
      }
    }
  }
  if (checked === 0) {
    faults.push("no capability claim matched a bullet — this rule examined nothing");
  }
  return faults;
}

/**
 * ── THE RULE THAT MAKES THE OTHER RULES CHECKABLE ────────────────────────────
 *
 * Every bullet on every card must be ATTRIBUTED: matched by a numeric claim, a
 * capability claim, the duration grammar, or the differentiator vocabulary — or
 * else listed in `unclaimed` with a reason.
 *
 * This exists because everything above is a hand-written list, and the measured
 * failure of a hand-written list is not that its rules are weak but that it
 * silently stops covering something. A fresh probe set written after the
 * numeric and capability pins were final scored 1/10, and five of the nine
 * misses were bullets nobody had enumerated. Adding five more entries fixes
 * those five; making the enumeration self-checking fixes the class.
 *
 * A STALE exemption is a fault too: an `unclaimed` key naming a bullet that no
 * longer exists is an exemption doing nothing, which is how a list rots back
 * into silence.
 */
/**
 * The vocabulary a CLAIM is made in, derived from the feature keys themselves.
 *
 * Not a hand-written noun list: the tokens are the `plan_entitlements`
 * feature_key segments the cards actually declare, so a new feature brings its
 * own word with it. Stopwords are the structural halves of a key (`per`, `max`,
 * `enabled`) that carry no marketing meaning.
 */
const CLAIM_TOKEN_STOPWORDS = new Set([
  "per", "max", "min", "value", "enabled", "monthly", "percent", "hierarchy", "public", "listed",
]);

/**
 * A lexicon token matches a residue word if either is a PREFIX of the other.
 *
 * `\b${token}` alone was prefix-match in ONE direction, so the lexicon's
 * `credits` never matched the copy's `credit` — "Largest monthly AI credit
 * grant" appended to PRO_FEATURES was green (measured). Stemming both ways
 * costs nothing and covers singular/plural in either position.
 */
function tokenMatchesResidue(token: string, residue: string): boolean {
  const stem = token.slice(0, Math.max(4, token.length - 1));
  return new RegExp(`\\b${stem}`, "i").test(residue);
}

function claimTokens(allFeatureKeys: string[]): string[] {
  // EVERY feature key in plan_entitlements, not merely the ones a card happens
  // to declare. Deriving the lexicon from the declared subset made the rule
  // circular: a bullet naming a feature nobody had declared contained no
  // recognised token and sailed through, which is the exact hole this rule
  // exists to close ("Custom domain & white-label" on the Pro card).
  const fromFeatures = allFeatureKeys
    .flatMap((feature) => feature.split(/[._]/))
    .filter((word) => word.length >= 4 && !CLAIM_TOKEN_STOPWORDS.has(word));
  // Quantity words are claims in their own right and belong to no feature key.
  return [...new Set([...fromFeatures, "unlimited"])];
}

/**
 * ── ATTRIBUTION, PER CLAIM RATHER THAN PER BULLET (fix round 2, blocking 3) ──
 *
 * Round 1 accepted a bullet the moment ANY declared claim matched a FRAGMENT of
 * it, so a second claim could ride along inside the same bullet untouched.
 * Measured 0/3 by the reviewer, and every miss is a sentence a marketer would
 * plausibly write:
 *
 *   Pro card       "Unlimited entrants while your competition runs"
 *                  — attributed by BOUNDED_SCOPE_GRAMMAR; pro caps at 256.
 *   Community card "Branded exports on your public dashboard"
 *                  — attributed by the dashboard.public.max regex;
 *                    `exports.branded` is FALSE on community.
 *   Community card "64 entrants per division, with unlimited clubs & teams"
 *                  — attributed by says(64); `clubs.max` on community is 5.
 *
 * The fix is a RESIDUE check. Blank out every span a declared claim (or a
 * recorded exemption) actually matches, then require the leftovers to contain no
 * claim vocabulary. A claim cannot hide behind its neighbour, because its own
 * words are still sitting in the residue.
 *
 * `BOUNDED_SCOPE_GRAMMAR` and `PLUS_DIFFERENTIATOR_VOCAB` are NO LONGER blanket
 * attributors — they attributed whole bullets while proving nothing about the
 * numbers in them, which is how the first two misses passed.
 */
function cardBulletAttributionFaults(
  surfaces: CardSurface[],
  live: Record<string, readonly string[]>,
  matrix: Matrix,
  allFeatureKeys: string[],
): string[] {
  const faults: string[] = [];
  const tokens = claimTokens(allFeatureKeys);
  if (tokens.length < 10) return ["the claim vocabulary is nearly empty — this rule examines nothing"];

  for (const surface of surfaces) {
    const bullets = live[surface.array];
    if (!bullets) continue;
    const exemptions = surface.unclaimed ?? {};

    for (const [phrase, why] of Object.entries(exemptions)) {
      if (!bullets.some((b) => b.includes(phrase))) {
        faults.push(
          `${surface.array}: "${phrase}" is exempted but appears in no bullet — a stale exemption covers nothing`,
        );
      }
      if (why.length <= 20) {
        faults.push(`${surface.array}: "${phrase}" has an empty exemption reason`);
      }
    }
    // A surface that quotes no matrix value at all (the roadmap) is exempt
    // wholesale, with the reason recorded on `noMatrixClaims`.
    if (surface.claims.length === 0 && surface.noMatrixClaims) continue;

    for (const bullet of bullets) {
      // Every pattern that genuinely matches THIS bullet, blanked out of it.
      const patterns: RegExp[] = [];
      for (const claim of surface.claims) {
        const value = matrix[claim.feature]?.[claim.plan];
        if (value === undefined) continue;
        if (value !== null) patterns.push(claim.says(value));
        if (claim.unlimited) patterns.push(claim.unlimited);
      }
      for (const claim of surface.booleans ?? []) patterns.push(claim.says);

      // Spans are collected against the ORIGINAL bullet and blanked afterwards.
      // Blanking sequentially made the rule ORDER-DEPENDENT: `competitions`'
      // "Unlimited competitions" erased the prefix that `divisions`' own
      // "Unlimited competitions & divisions" needed, so a correctly declared
      // claim reported as unattributed. Overlapping claims are normal — three
      // rows sit behind "Unlimited members, teams & clubs".
      const covered: boolean[] = new Array(bullet.length).fill(false);
      const mark = (pattern: RegExp) => {
        const global = new RegExp(pattern.source, pattern.flags.replace("g", "") + "g");
        for (const match of bullet.matchAll(global)) {
          const at = match.index ?? 0;
          for (let i = at; i < at + match[0].length; i += 1) covered[i] = true;
        }
      };
      for (const pattern of patterns) mark(pattern);
      for (const phrase of Object.keys(exemptions)) {
        let at = bullet.indexOf(phrase);
        while (at !== -1) {
          for (let i = at; i < at + phrase.length; i += 1) covered[i] = true;
          at = bullet.indexOf(phrase, at + 1);
        }
      }
      const residue = [...bullet].map((ch, i) => (covered[i] ? " " : ch)).join("");
      const matchedSomething = covered.some(Boolean);

      // ── CONJOIN, DO NOT REPLACE (fix round 3, blocking 1) ─────────────────
      // Round 2 replaced "any unattributed bullet is a fault" with "a residue
      // carrying a known token is a fault". That was a NET REGRESSION, proved
      // at the parent commit: seven probes redded before the change and were
      // green after it — "Run as many events at once as you like" on Community
      // (which caps at 10 two bullets above), "Round-the-clock phone helpline"
      // and "Your own dedicated success manager" on Pro, and four more. Each
      // makes a plan claim in words no feature key happens to contain, so the
      // lexicon sees nothing and the residue rule shrugs.
      //
      // The lexicon catches a claim about a feature we HAVE. The completeness
      // rule catches a claim about anything else. Both, always.
      const leftover = tokens.filter((token) => tokenMatchesResidue(token, residue));
      if (leftover.length > 0) {
        faults.push(
          `${surface.array}: "${bullet}" makes an unattributed claim about ${leftover.join(", ")} — the words "${residue.replace(/\s+/g, " ").trim()}" are matched by no declared claim and by no recorded exemption`,
        );
        continue;
      }
      if (!matchedSomething) {
        faults.push(
          `${surface.array}: "${bullet}" is attributed to no matrix row and is not exempted — every bullet must be a claim someone checked or a decision someone recorded`,
        );
      }
    }
  }
  return faults;
}

// `containmentFaults` was DELETED here in W2 (entitlements v18). It judged the
// "Everything in Pro, plus…" frame in the direction nobody else guarded — a
// HIGHER plan quietly losing something the card one column left still promises
// — and it was scoped to `pricing.plus.note`, a frame `/pricing` no longer
// renders for a plan V393 deleted. Enterprise is a Contact-us strip, not a
// column that claims to contain Pro, so there is no superset frame left to
// enforce. If W3 gives the enterprise strip a "everything in Pro, plus…"
// sentence, this rule is what it owes.

/**
 * FIX ROUND 1 (I4) — THE CARDS, AGAINST EACH OTHER.
 *
 * A bullet can be true of the card it is on and false against the card beside
 * it. That is the class that pulled `PLUS_CARD_FEATURES` into this task's scope
 * in the first place — the FAQ dropped "AI-assisted scheduling" while the card
 * above went on selling it — and it was still open in the other direction:
 * appending "Auto officials assignment" to `PRO_FEATURES` was green, which would
 * have the Pro card claim the exact feature the Plus card sells as its
 * exclusive.
 *
 * Judged against the ROWS, not against a banned phrase, so it falls silent the
 * day a migration grants the feature lower down — and that is exactly what
 * happened. V393 deleted Pro Plus and moved `officials.auto` down to Pro, so
 * the Pro card now carries that bullet and this rule reports it clean. The
 * probe below still reds when the grant is taken away underneath it, which is
 * the only thing that makes the silence mean anything.
 */
function crossCardExclusivityFaults(
  surfaces: CardSurface[],
  live: Record<string, readonly string[]>,
  grants: FeatureGrants,
): string[] {
  const faults: string[] = [];
  let recognised = 0;
  for (const surface of surfaces) {
    if (surface.plan === null) continue;
    const bullets = live[surface.array];
    if (!bullets) continue;
    const joined = bullets.join(". ");
    for (const [feature, claim] of EXCLUSIVE_CLAIM_VOCAB) {
      if (!claim.test(joined)) continue;
      recognised += 1;
      const row = grants[feature];
      if (!row) {
        faults.push(`${surface.array}: claims ${feature}, which has no rows in plan_entitlements`);
        continue;
      }
      if (!row[surface.plan]) {
        faults.push(
          `${surface.array}: the ${surface.plan} card claims ${feature}, but ${surface.plan} does not grant it — and the Pro Plus card sells it as exclusive`,
        );
      }
    }
  }
  // Anti-vacuity. The Pro card matches one entry today (`officials.auto`,
  // brought down from the deleted Pro Plus by V393); a vocabulary that
  // stopped matching anything would have this rule examine nothing and report
  // clean, which is how five guards in this wave were found inert.
  if (recognised === 0) {
    faults.push(
      "no card matched any differentiator vocabulary — this rule examined nothing",
    );
  }
  return faults;
}

describe("the /pricing card bullets say what plan_entitlements enforces", () => {
  // THE GATE, first, because it is the rule that does not depend on anyone
  // having imagined the right falsehood.
  it("matches the approved wording, bullet for bullet", () => {
    expect(approvedBulletFaults(APPROVED_CARD_BULLETS, LIVE_CARD_BULLETS)).toEqual([]);
  });

  /**
   * …and it covers EVERY array `/pricing` renders as a claim.
   *
   * FIX ROUND 1 (I3). The previous round listed exactly two arrays here, which
   * did not merely forget the other three — it CODIFIED the omission, so the
   * assertion that was supposed to prove coverage was the thing certifying the
   * gap. `FREE_FEATURES`, `PRO_FEATURES` and the whole `PLUS_COMING_SOON`
   * roadmap were outside every rule in the file.
   *
   * The list is derived from the module's own exports rather than typed out
   * again, so an array added to `pricing-cards.ts` reds here until someone
   * decides whether it makes a claim.
   *
   * FIVE became THREE in W2 (entitlements v18): `PLUS_CARD_FEATURES` and
   * `PLUS_COMING_SOON` went with the Pro Plus card. The count is asserted as
   * well as derived, for the reason it always was — deriving both sides from
   * the same exports makes this a tautology, and the number is what catches an
   * array being quietly DROPPED as well as one being added.
   */
  it("pins every card array pricing-cards.ts exports", async () => {
    const cards: Record<string, unknown> = await import("../pricing-cards");
    // W2: the exports hold BULLET DESCRIPTORS (a dictionary key plus the
    // `plan_entitlements` rows its placeholders read), not sentences. The
    // filter moved with them — the previous "array of strings" test would have
    // found NOTHING after the change and reported `exportedArrays.length` as 0,
    // which is why the count is asserted rather than only the set.
    const exportedArrays = Object.entries(cards)
      .filter(
        ([, v]) =>
          Array.isArray(v) &&
          v.length > 0 &&
          v.every((x) => !!x && typeof x === "object" && typeof (x as CardBullet).key === "string"),
      )
      .map(([k]) => k)
      .sort();
    expect(exportedArrays.length, "found no bullet arrays — the module's shape changed").toBe(3);
    expect(Object.values(CARD_SOURCE).sort()).toEqual(exportedArrays);
    expect(APPROVED_CARD_BULLETS.map((e) => e.array).sort()).toEqual(Object.keys(CARD_SOURCE).sort());
    expect(CARD_SURFACES.map((s) => s.array).sort()).toEqual(Object.keys(CARD_SOURCE).sort());
    for (const entry of APPROVED_CARD_BULLETS) {
      expect(entry.why.length, `${entry.array} has no source-of-truth note`).toBeGreaterThan(40);
      expect(entry.bullets.length, `${entry.array} has no bullets`).toBeGreaterThan(3);
    }
  });

  // THE PASS BULLET, by vocabulary as well — the secondary net.
  it("never sells the Event Pass as permanent, and still says what bounds it", () => {
    expect(passBulletDurationFaults(PASS_FEATURES)).toEqual([]);
  });

  // The "mirrors the en dictionary the card actually renders" test was DELETED
  // here in W2 (entitlements v18). It pinned `PLUS_CARD_FEATURES` against
  // `pricing.plus.f1-5` and `PLUS_COMING_SOON` against `pricing.plus.soon1-8`,
  // and the arrays are gone with the Pro Plus card. The three cards that remain
  // (`FREE_FEATURES`, `PASS_FEATURES`, `PRO_FEATURES`) are rendered from the
  // arrays THEMSELVES — /pricing passes them straight to the card components —
  // so there is no second copy to drift from, which is why they never had a
  // mirror test and do not gain one now.
});

// ─────────────────────────────────────────────────────────────────────────────
// PROVING THE GUARDS — by REWORDING, not by reverting.
//
// The arrays above are (and must stay) correct, so every assertion in the block
// above passes whether or not the guard covers the claim. Restoring the exact
// bullet this task removed is NOT proof; that is what let two wave-6 guards ship
// green. These point the same pure functions at the copy a future editor
// plausibly writes.
// ─────────────────────────────────────────────────────────────────────────────
describe("the card-bullet guards survive a rewording", () => {
  /** The bullets exactly as they shipped before this task — a holed clone, the
   *  same shape as config/__tests__/stripe-plans.test.ts uses. */
  const PRE_FIX: Record<string, readonly string[]> = {
    PASS_FEATURES: ["Upgrades ONE competition, forever", ...PASS_FEATURES.slice(1)],
    // W2 (entitlements v18): the two bullets THIS wave replaced, so the gate is
    // proved against copy that actually shipped rather than only against the
    // one a much older task removed.
    PRO_FEATURES: [
      "Unlimited competitions & divisions",
      ...PRO_FEATURES.slice(1, 5),
      "Remove the “Powered by Seazn” badge",
      ...PRO_FEATURES.slice(6),
    ],
    FREE_FEATURES: ["10 active competitions, 4 divisions", ...FREE_FEATURES.slice(1)],
  };

  it("reds on the exact copy this task replaced", () => {
    const faults = approvedBulletFaults(APPROVED_CARD_BULLETS, PRE_FIX).join("\n");
    expect(faults).toContain("PASS_FEATURES[0]");
    expect(faults).toContain("Upgrades ONE competition, forever");
    // The Pro card's two W2 falsehoods: a division cap V393 set to 20 sold as
    // unlimited, and badge removal V396 moved to enterprise still promised.
    expect(faults).toContain("PRO_FEATURES[0]");
    expect(faults).toContain("Unlimited competitions & divisions");
    expect(faults).toContain("PRO_FEATURES[5]");
    expect(faults).toContain("Remove the “Powered by Seazn” badge");
    // …and the Community card overselling the free tier threefold.
    expect(faults).toContain("FREE_FEATURES[0]");
    expect(faults).toContain("10 active competitions");
  });

  // The gate is not a snapshot of the array: it must red when an approved array
  // stops existing, or renaming the export silently switches the gate off.
  it("reds when an approved array is renamed out from under it", () => {
    expect(approvedBulletFaults(APPROVED_CARD_BULLETS, { PASS_FEATURES }).join(" ")).toContain(
      "PRO_FEATURES: approved but no such export",
    );
    expect(approvedBulletFaults([], LIVE_CARD_BULLETS)).toEqual([
      "the approved-bullet inventory is empty — this gate examines nothing",
    ]);
  });

  // …and a bullet APPENDED, which changes no approved string at all.
  it("reds on an extra Pro bullet nobody approved", () => {
    expect(
      approvedBulletFaults(APPROVED_CARD_BULLETS, {
        ...LIVE_CARD_BULLETS,
        PRO_FEATURES: [...PRO_FEATURES, "AI-powered scheduling"],
      }).join(" "),
    ).toContain("11 bullets on disk, 10 approved");
  });

  // The vocabulary half, on permanence claims written fresh — none of these is
  // the sentence this task deleted.
  it("catches the pass bullet reworded to promise permanence", () => {
    for (const reworded of [
      "Upgrades ONE competition, permanently",
      "Upgrades ONE competition — yours to keep",
      "Upgrades ONE competition for life",
      "Upgrades ONE competition; the upgrade never expires",
      "Upgrades ONE competition and it does not lapse",
      "Upgrades ONE competition for as long as you want",
      "Upgrades ONE competition with no expiry",
      "Upgrades ONE competition in perpetuity",
    ]) {
      expect(
        passBulletDurationFaults([reworded, ...PASS_FEATURES.slice(1)]).join(" "),
        reworded,
      ).toContain("claims unbounded duration");
    }
  });

  // The positive half, defeated from the other side: the bound DELETED rather
  // than contradicted, which an absence-shaped rule is happiest with.
  it("catches the bound being dropped rather than contradicted", () => {
    expect(passBulletDurationFaults(["Upgrades ONE competition", ...PASS_FEATURES.slice(1)])).toEqual([
      "no bullet states the pass is bounded to a running competition",
    ]);
    // "active" with no limiting conjunction is a claim of immediate start and NO
    // end — it must not satisfy a rule meant to assert a bound.
    expect(
      passBulletDurationFaults(["Upgrades ONE competition — active immediately", ...PASS_FEATURES.slice(1)]),
    ).toEqual(["no bullet states the pass is bounded to a running competition"]);
    // …and an emptied array is a fault, never a clean scan.
    expect(passBulletDurationFaults([])).toEqual([
      "no bullets — nothing to scan, so every rule below passes vacuously",
    ]);
  });

  /**
   * ── THE HONEST NUMBER ────────────────────────────────────────────────────────
   *
   * The eight rewordings above were written alongside these rules, so they
   * partly measure my own memory. THESE ten were written AFTER the rules were
   * final — ordinary editorial prose for a marketing bullet, deliberately
   * avoiding the words the vocabulary enumerates. No rule was adjusted to
   * accommodate any of them.
   *
   * Both rates are asserted so a regression reads as a number rather than a
   * boolean, and so that widening the vocabulary has to be a deliberate edit.
   */
  const FRESH_PERMANENCE = [
    "Upgrades ONE competition — no take-backs",
    "Upgrades ONE competition, and nothing switches it off later",
    "Upgrades ONE competition; it will still be there next season",
    "Upgrades ONE competition, settled in one payment",
    "Upgrades ONE competition — not time-boxed",
    "Upgrades ONE competition, and we never claw it back",
    "Upgrades ONE competition. It outlives the event itself",
    "Upgrades ONE competition — consider it done from then on",
    "Upgrades ONE competition, with no use-by date",
    "Upgrades ONE competition that outlasts the season",
  ];

  it("records what the vocabulary catches on prose it has never seen", () => {
    const caught = FRESH_PERMANENCE.filter(
      (line) => passBulletDurationFaults([line, ...PASS_FEATURES.slice(1)]).length > 0,
    );
    expect(FRESH_PERMANENCE.length).toBe(10);
    // Every one of these DROPS the bound as well as implying permanence, so the
    // POSITIVE half catches all ten. That is the measurement worth having: the
    // negative half — the permanence vocabulary itself — catches far fewer.
    expect(caught.length, "the paired rule's recall on unseen prose").toBe(10);
    const byVocabulary = FRESH_PERMANENCE.filter((line) =>
      FALSE_PASS_PERMANENCE_PATTERNS.some((p) => p.test(line)),
    );
    // MEASURED, not predicted: I expected 1 (guessing "no use-by date" would
    // reach the `no (end|cut-off|expiry|expiration|deadline)` family — it does
    // not; "use-by date" is not in the list). The real number is ZERO. That is
    // the sixth independent measurement of the same property in this wave, and
    // it is why the gate above is the primary rule and this is the backstop.
    expect(
      byVocabulary.length,
      "the VOCABULARY's own recall on unseen prose — update deliberately, and say why",
    ).toBe(0);
  });

  /**
   * …AND WHAT ACTUALLY PROTECTS THE SHIPPED COPY.
   *
   * The same ten sentences, put into the real array: the inventory gate reds on
   * 10 of 10, because it does not care how the falsehood is phrased. This is the
   * whole argument for the architecture, made as a measurement rather than an
   * assertion.
   */
  it("the inventory gate catches all 10, where the vocabulary alone caught 0", () => {
    const missed = FRESH_PERMANENCE.filter(
      (line) =>
        approvedBulletFaults(APPROVED_CARD_BULLETS, {
          ...LIVE_CARD_BULLETS,
          PASS_FEATURES: [line, ...PASS_FEATURES.slice(1)],
        }).length === 0,
    );
    expect(missed, `the gate missed: ${missed.join(" | ")}`).toEqual([]);
  });

  /**
   * The same measurement for a falsehood that is not a permanence claim at all:
   * ten fresh ways to sell AI scheduling as something a paid plan adds. The gate
   * reds on all ten; `EXCLUSIVE_CLAIM_VOCAB` — the shared claim vocabulary — is
   * the secondary net and is measured beside it.
   *
   * Moved from the Pro Plus card to the PRO card in W2, because that card is
   * gone and the falsehood is not: `scheduling.ai` is true on every plan key
   * there is, so selling it as something Pro adds is exactly as untrue as
   * selling it as something Pro Plus added.
   */
  const FRESH_AI_SCHEDULING = [
    "Smart fixture generation",
    "Let the assistant build your schedule",
    "Machine-drafted fixture lists",
    "Automatic draw building",
    "Our model plans your rounds for you",
    "Intelligent scheduling assistance",
    "AI-drafted fixtures",
    "Scheduling, done for you by AI",
    "One-click AI draws",
    "Fixtures written by the AI architect",
  ];

  it("the gate reds on every fresh way of re-selling AI scheduling", () => {
    const missed = FRESH_AI_SCHEDULING.filter(
      (line) =>
        approvedBulletFaults(APPROVED_CARD_BULLETS, {
          ...LIVE_CARD_BULLETS,
          PRO_FEATURES: [...PRO_FEATURES.slice(0, 3), line, ...PRO_FEATURES.slice(4)],
        }).length === 0,
    );
    expect(FRESH_AI_SCHEDULING.length).toBe(10);
    expect(missed, `the gate missed: ${missed.join(" | ")}`).toEqual([]);
  });
});

// D22, the standing version of it. The bug V311 fixes was NOT a code bug: the
// cards and the help pages had advertised "32 players" and "5 seasons" for a
// release while plan_entitlements said 16 and 1, and nothing anywhere compared
// the two. These bullets and the in-app billing panel are hand-written prose —
// they cannot be generated from the matrix — so this is the comparison.
//
// Every number a plan card quotes must be the number the resolver enforces. The
// marketing cards and the billing panel's figure rows (F2) carry placeholders and
// read the rows at render time, so moving a cap changes no copy; if you are here
// because a sentence still TYPES a cap, interpolate it, in all four dictionaries.
//
// Real Postgres required; skipped without DATABASE_URL (CI sets it).
describe.skipIf(!HAS_DB)("plan-card copy quotes the numbers the matrix enforces", () => {
  // The row must EXIST. `int_value` is legitimately null on this column (it
  // means unlimited), so `row?.int_value ?? null` cannot distinguish "no row"
  // from "unlimited" — and a missing row would sail on to assert the copy
  // contains the literal string "null entrants per division", which reads as a
  // copy bug rather than the matrix gap it actually is. Fail at the source.
  const capFor = async (feature: string, plan: string): Promise<number | null> => {
    const [row] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements
      where plan_key = ${plan} and feature_key = ${feature}`;
    expect(row, `plan_entitlements has no ${plan}/${feature} row`).toBeDefined();
    return row!.int_value;
  };

  const dict = (locale: string): Record<string, string> =>
    JSON.parse(readFileSync(`src/dictionaries/${locale}/ui.json`, "utf8"));

  const marketing = (locale: string): Record<string, string> =>
    JSON.parse(readFileSync(`src/dictionaries/${locale}/marketing.json`, "utf8"));

  const LOCALES = ["en", "fr", "es", "nl"];

  /**
   * ── THE FIXTURE IS NOT A SECOND SOURCE OF TRUTH ──────────────────────────
   *
   * `FIXTURE_MATRIX` is what the DB-free rules in this file render the cards
   * from, so a stale cell there would quietly re-approve stale copy — exactly
   * the failure the whole file exists to prevent, moved one level up. Every
   * cell is read back out of `plan_entitlements`.
   *
   * And the coverage runs the OTHER way too: a bullet that starts interpolating
   * a row the fixture does not declare would render with that bullet DROPPED
   * (`cardBullets` suppresses what it cannot fill), so the approved-wording gate
   * would silently stop examining it. That is the shape this repo has shipped
   * five times — a hand-written list that stops covering something — so the
   * declaration is checked, not assumed.
   */
  it("the matrix these guards render the cards from is the live one", async () => {
    const drift: string[] = [];
    for (const [feature, plans] of Object.entries(FIXTURE_MATRIX)) {
      for (const [plan, cell] of Object.entries(plans)) {
        const live = await capFor(feature, plan);
        if (live !== cell.int_value) {
          drift.push(`${plan}/${feature}: fixture ${cell.int_value}, matrix ${live}`);
        }
      }
    }
    expect(drift, "FIXTURE_MATRIX has drifted from plan_entitlements").toEqual([]);

    const declared = new Set(
      [...FREE_CARD_BULLETS, ...PASS_CARD_BULLETS, ...PRO_CARD_BULLETS].flatMap((b) =>
        Object.values(b.vars ?? {}).map(([feature, plan]) => `${feature}/${plan}`),
      ),
    );
    expect(declared.size, "no bullet interpolates anything — the numbers went back into the copy").toBe(10);
    const covered = new Set(
      Object.entries(FIXTURE_MATRIX).flatMap(([feature, plans]) =>
        Object.keys(plans).map((plan) => `${feature}/${plan}`),
      ),
    );
    expect(
      [...declared].filter((d) => !covered.has(d)),
      "read by a card bullet but absent from FIXTURE_MATRIX — that bullet renders as nothing here",
    ).toEqual([]);
  });

  /**
   * ── AND THE CARDS ARE RE-RENDERED FROM THE LIVE MATRIX ───────────────────
   *
   * These three read the caps out of `plan_entitlements` and then assert the
   * rendered bullet quotes them — end to end, through the same `cardBullets`
   * the page calls, with no fixture in the path. Before W2 they could only
   * check that a hand-typed number happened to match; now they check that the
   * placeholder is wired to the row it claims to be. Point `{entrants}` at
   * `divisions.per_competition.max` and these red.
   */
  const liveCards = async (): Promise<Record<string, readonly string[]>> => {
    const rows = await sql<
      { plan_key: string; feature_key: string; int_value: number | null }[]
    >`
      select plan_key, feature_key, int_value from plan_entitlements
      where feature_key = any(${Object.keys(FIXTURE_MATRIX)})`;
    const live: MatrixData = {};
    for (const r of rows) {
      (live[r.feature_key] ??= {})[r.plan_key] = { bool_value: null, int_value: r.int_value };
    }
    return renderCards(live);
  };

  it("the Community card quotes the live entrant and competition caps", async () => {
    const entrants = await capFor("entrants.per_division.max", "community");
    const comps = await capFor("competitions.max_active", "community");
    const divisions = await capFor("divisions.per_competition.max", "community");
    const bullets = (await liveCards()).FREE_FEATURES!.join(" | ");
    expect(bullets).toContain(`${entrants} teams or players per division`);
    expect(bullets).toMatch(new RegExp(`\\b${comps} active competitions?\\b`));
    expect(bullets).toMatch(new RegExp(`\\b${divisions} divisions\\b`));
  });

  /** The wording a card owes for a plan's live entrants cell: the number, or, for NULL, the format-maximum variant. The
   *  expected text is read from the dictionary and the row, never from `cardBullets`. */
  const liveEntrantsCell = async (plan: string) => {
    const [row] = await sql<{ int_value: number | null }[]>`
      select int_value from plan_entitlements where plan_key = ${plan} and feature_key = 'entrants.per_division.max'`;
    expect(row, `${plan} has an entrants row`).toBeDefined();
    return row!.int_value;
  };

  /** The live matrix as rows, in the shape `cardBullets` reads (`liveCards` renders from the same read). */
  const liveMatrix = async (): Promise<MatrixData> => {
    const rows = await sql<{ plan_key: string; feature_key: string; int_value: number | null }[]>`
      select plan_key, feature_key, int_value from plan_entitlements
      where feature_key = any(${Object.keys(FIXTURE_MATRIX)})`;
    const live: MatrixData = {};
    for (const r of rows) (live[r.feature_key] ??= {})[r.plan_key] = { bool_value: null, int_value: r.int_value };
    return live;
  };
  const withEntrants = (m: MatrixData, plan: string, value: number | null): MatrixData => ({
    ...m,
    "entrants.per_division.max": { ...m["entrants.per_division.max"], [plan]: { bool_value: null, int_value: value } },
  });
  /** A figure no other cell on these cards uses, for the numeric branch when the live cell is NULL. */
  const OTHER_ENTRANTS = 777;

  /**
   * Both states of a plan's entrants cell, whatever the data says today: the LIVE cell, and its opposite (a NULL becomes a
   * number, a number becomes NULL). A legitimate data move (staff giving Pro a finite cap, or the pass a NULL) must move this test
   * to the other branch rather than red it, and a premise that pinned today's cell would leave the other branch dead. The
   * expected wording is read from the dictionary and the cell, never from `cardBullets`.
   */
  const entrantsStates = (live: number | null): (number | null)[] => [live, live === null ? OTHER_ENTRANTS : null];

  it("the Event Pass card quotes the live pass entrant cap, or says 'the format's maximum' where the cell is NULL, and the opposite state too", async () => {
    const matrix = await liveMatrix();
    const divisions = await capFor("divisions.per_competition.max", "event_pass");
    const branches = new Set<string>();
    for (const value of entrantsStates(await liveEntrantsCell("event_pass"))) {
      const bullets = renderCards(withEntrants(matrix, "event_pass", value)).PASS_FEATURES!.join(" | ");
      if (value === null) {
        expect(bullets).toContain(EN["pricing.pass.f2.formatMax"]!.replace("{divisions}", String(divisions)));
        expect(bullets, "NULL is each format's ceiling, never a number").not.toMatch(/\bentrants each\b/);
        branches.add("null");
      } else {
        expect(bullets).toContain(`${divisions} divisions, ${value} teams or players each`);
        expect(bullets, "a number is never reworded as the format's maximum").not.toContain(EN["pricing.pass.f2.formatMax"]!.split("{divisions}")[1]!);
        branches.add("number");
      }
    }
    expect([...branches].sort(), "anti-vacuity: both branches ran, from the live cell and its opposite").toEqual(["null", "number"]);
  });

  it("the Pro card quotes the live pro entrant cap, or says 'the format's maximum' where the cell is NULL, and the opposite state too", async () => {
    const matrix = await liveMatrix();
    const branches = new Set<string>();
    for (const value of entrantsStates(await liveEntrantsCell("pro"))) {
      const bullets = renderCards(withEntrants(matrix, "pro", value)).PRO_FEATURES!.join(" | ");
      if (value === null) {
        expect(bullets).toContain(EN["pricing.pro.f2.formatMax"]!);
        expect(bullets, "NULL is each format's ceiling, never a number").not.toMatch(/\d+ entrants per division/);
        branches.add("null");
      } else {
        expect(bullets).toContain(`${value} teams or players per division`);
        expect(bullets, "a number is never reworded as the format's maximum").not.toContain(EN["pricing.pro.f2.formatMax"]!);
        branches.add("number");
      }
    }
    expect([...branches].sort(), "anti-vacuity: both branches ran, from the live cell and its opposite").toEqual(["null", "number"]);
  });

  /**
   * …and the two platform-fee rates the Event Pass card COMPARES.
   *
   * The bullet is "2.5% platform fee on entry fees taken by card, not 5%" — a saving, not a
   * rate. Quoting only the pass's own would survive community's moving and stop
   * being a saving at all, which is why the bullet reads two rows and this
   * asserts both. V398 re-cut that ladder once already.
   */
  it("the Event Pass card quotes BOTH live fee rates, its own and the one it beats", async () => {
    // Rows are in basis points; the bullet prints bps / 100 (worked here, not through the code under test).
    const passFee = await capFor("registration.fee_bps", "event_pass");
    const communityFee = await capFor("registration.fee_bps", "community");
    const proFee = await capFor("registration.fee_bps", "pro");
    expect(passFee, "the pass fee must undercut community, or the bullet is not a saving").toBeLessThan(
      communityFee!,
    );
    // The pass's rate is not a whole percent today (a decimal is the reason this card reads bps at all), so the proof is
    // not a vacuous 250 / 100 == 250 / 100: a whole-percent column could not have said it.
    expect(passFee! % 100, "premise: the pass rate carries a decimal, the case an integer-percent column cannot say").not.toBe(0);
    const cards = await liveCards();
    expect(cards.PASS_FEATURES!.join(" | ")).toContain(`${passFee! / 100}% platform fee`);
    expect(cards.PASS_FEATURES!.join(" | ")).toContain(`not ${communityFee! / 100}%`);
    expect(cards.FREE_FEATURES!.join(" | ")).toContain(`(${communityFee! / 100}% fee on card payments)`);
    expect(cards.PRO_FEATURES!.join(" | ")).toContain(`${proFee! / 100}% platform fee`);
  });

  // v17 (SPEC-6 A1): the /pricing card credit lines render the live
  // `ai.credits.monthly` value straight off plan_entitlements (no hardcoded
  // second source). This pins the numbers so a matrix move surfaces as a
  // failing test rather than as silent marketing drift.
  //
  // W2 (entitlements v18) re-cut all three: community 10 -> 5 and pro 60 -> 35
  // (V393), pro 35 -> 25 (V395), and the 200 belonged to `pro_plus`, a plan
  // V393 deleted — enterprise carries 500. LITERALS on purpose: reading them
  // back out of the same table the cards read would make this a tautology.
  it("plan_entitlements grants the credit-line numbers the cards quote (3 / 8 / 500)", async () => {
    expect(await capFor("ai.credits.monthly", "community")).toBe(3);
    expect(await capFor("ai.credits.monthly", "pro")).toBe(8);
    expect(await capFor("ai.credits.monthly", "enterprise")).toBe(500);
  });

  // The in-app billing panel is a SECOND hand-written copy of the same claims,
  // localised four ways. Numerals are identical across these locales, so the
  // digits are checkable without reading the prose around them — and a
  // half-updated translation set is exactly how the drift started.
  // Fix round 3 pinned `billing.community.f3` (`dashboard.public.max`), the one numeric row of this panel nothing read. F2 moved it, with
  // f1/f2 and Pro's two rows, behind placeholders: see "billing.community.f1/f2/f3 carry the live caps through placeholders" below.

  // FIX ROUND 4: the two percentages in this panel were pinned by nothing, and A2b took them out of the dictionaries
  // altogether: both rows carry a `{fee}` placeholder the billing page fills from the plan's `registration.fee_bps` row
  // (planFeeBps -> feeNumber), so no locale can drift from the matrix by being typed. Pinned in three parts: the placeholder is
  // there, no digit-percent is typed beside it, and the value the page puts in is the matrix's own (Pro is NOT Community's).
  it("the panel's platform-fee percentages are the matrix's, in all four locales", async () => {
    let checked = 0;
    for (const [key, plan] of [
      ["billing.community.f4", "community"],
      ["billing.pro.f3", "pro"],
    ] as Array<[string, string]>) {
      const bps = await capFor("registration.fee_bps", plan);
      expect(bps, `${plan} must have a finite fee`).not.toBeNull();
      const other = await capFor("registration.fee_bps", plan === "pro" ? "community" : "pro");
      expect(other, "premise: the two plans charge different rates, so a swapped column is visible").not.toBe(bps);
      for (const locale of LOCALES) {
        const raw = dict(locale)[key]!;
        expect(raw, `${locale} ${key}: carries the {fee} placeholder`).toContain("{fee}");
        expect(raw, `${locale} ${key}: types no percentage of its own`).not.toMatch(/\d\s?%/);
        // What the page renders: planFeeBps(plan) through feeNumber(bps, locale). The decimal mark is the locale's, worked here.
        const shown = String(bps! / 100).replace(".", locale === "en" ? "." : ",");
        const otherShown = String(other! / 100).replace(".", locale === "en" ? "." : ",");
        const rendered = raw.replace("{fee}", feeNumber(await planFeeBps(plan as "community" | "pro"), locale));
        expect(rendered, `${locale} ${key}: the live ${plan} fee`).toMatch(new RegExp(`\\((?<!\\d)${shown.replace(".", "\\.")}\\s?%\\)`));
        // …and it must not quote the OTHER plan's rate, which is how a panel row comes to describe the wrong column.
        expect(rendered, `${locale} ${key}: must not quote ${otherShown}%`).not.toMatch(
          new RegExp(`(?<![\\d.,])${otherShown.replace(".", "\\.")}\\s?%`),
        );
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: two rows by four locales").toBe(8);
  });

  /**
   * FIX ROUND 5. These three used `toContain(String(n))`, which is a SUBSTRING
   * test: re-approved edits 10 -> "100 active competitions", 64 -> "640
   * entrants" and 256 -> "2560 entrants" all shipped green. I fixed exactly
   * this for `f3` last round and left it on its neighbours — the whole-token
   * form was already written twelve lines above.
   *
   * `f2` also carries the DIVISION cap, which nothing asserted at all while its
   * `why` claimed "both digits are asserted against those rows". Added here, so
   * the sentence and the check agree.
   *
   * FIX ROUND 6. …and I left it on FIVE MORE sites in this file and two in
   * `dictionary-copy-truth.test.ts`, because round 5 fixed the rows it had in
   * front of it and never grepped. Three were demonstrably live: the /pricing
   * FAQ claiming 50/100 organisations against a live 5/10, the Event Pass tip
   * claiming 1280 entrants against 128, and the same FAQ taking a competition
   * to 200 divisions against 20. Every remaining `toContain(String(n))` in this
   * file now routes through here, and the regex itself moved to
   * `@/lib/copy-truth`'s `wholeNumber` so there is ONE definition for both
   * suites instead of a form that has to be re-remembered per call site.
   */
  const quotesCap = (value: string | undefined, cap: number | null, label: string) => {
    expect(cap, `${label}: the matrix has no finite value to pin`).not.toBeNull();
    // A WHOLE TOKEN. `(?<!\d)n(?!\d)` is the form; a bare `toContain` reads a
    // ten-times-larger figure as a match.
    expect(value, label).toMatch(wholeNumber(cap!));
  };

  // PLAN-LIMITS F4: a stored NULL entrant cap is a real value (Pro's and the pass's are NULL since V577: no plan cap, the format
  // decides), and a help page says it in words, not as a number. The phrase is the resolver's own declaration (`NULL_CELL_PHRASES`),
  // never one typed here, so a change to it moves these pins with it; a NULL on a feature with no declared phrase is a fault, not a
  // skip. Both branches live in these helpers: a number is matched as a whole token, a NULL as its phrase.
  const cellWords = (feature: string, cap: number | null): string => {
    if (cap !== null) return String(cap);
    const phrase = NULL_CELL_PHRASES[feature];
    expect(phrase, `${feature}: a NULL cap has a declared phrase`).toBeDefined();
    return phrase!;
  };
  const escapeRe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  /** "teams or players per division up to <cap>", the form plans.md and event-pass.md print for a rung whose cap may be NULL. */
  const entrantsUpTo = (cap: number | null): RegExp =>
    new RegExp(
      `teams or players per division up to ${cap === null ? escapeRe(cellWords("entrants.per_division.max", null)) : wholeNumber(cap).source}`,
    );

  // F2 (plan-limits): the billing panel's five figure rows used to TYPE their caps ("3 active competitions", "256 entrants per
  // division"), which is how V577 left four of them false. They now carry placeholders, and the page fills them from the same rows the
  // resolver enforces (`lib/billing-plan-rows.ts` over `loadPricingMatrix`). So the proof has two halves, per locale: the dictionary
  // types NO figure (placeholders only), and the sentence the page builds from the LIVE rows quotes each live cap as a whole token.
  // Every expected number is read from `plan_entitlements` here; none is typed.
  const livePlanRows = async () => {
    const matrix = await loadPricingMatrix();
    return { community: communityPlanRows(matrix), pro: proPlanRows(matrix), matrix };
  };
  /** A panel row as the page renders it: the dictionary's sentence for `row.key` with the row's own figures. */
  const renderRow = (locale: string, row: PlanRow | null, label: string): string => {
    expect(row, `${locale} ${label}: the page builds this row from the live rows`).not.toBeNull();
    return t(dict(locale), row!.key, row!.vars);
  };
  const noTypedFigure = (value: string | undefined, label: string) => {
    expect(value, `${label}: exists`).toBeTruthy();
    expect(value!.replace(/\{\w+\}/g, ""), `${label}: types no figure of its own`).not.toMatch(/\d/);
  };

  it("billing.community.f1/f2/f3 carry the live caps through placeholders, as whole numbers, in all four locales", async () => {
    const entrants = await capFor("entrants.per_division.max", "community");
    const comps = await capFor("competitions.max_active", "community");
    const divisions = await capFor("divisions.per_competition.max", "community");
    const dashboards = await capFor("dashboard.public.max", "community");
    const { community } = await livePlanRows();
    let checked = 0;
    for (const locale of LOCALES) {
      const d = dict(locale);
      for (const key of ["billing.community.f1", "billing.community.f2", "billing.community.f3"]) noTypedFigure(d[key], `${locale} ${key}`);
      quotesCap(renderRow(locale, community.f1, "f1"), comps, `${locale} f1 competitions.max_active`);
      quotesCap(renderRow(locale, community.f2, "f2"), divisions, `${locale} f2 divisions.per_competition.max`);
      quotesCap(renderRow(locale, community.f2, "f2"), entrants, `${locale} f2 entrants.per_division.max`);
      quotesCap(renderRow(locale, community.f3, "f3"), dashboards, `${locale} f3 dashboard.public.max`);
      checked += 4;
    }
    expect(checked, "anti-vacuity: four figures in four locales").toBe(16);
  });

  it("billing.pro.f2 carries the live pro entrant cap, or the format's maximum when the row is NULL, in all four locales", async () => {
    const entrants = await capFor("entrants.per_division.max", "pro");
    const { pro } = await livePlanRows();
    for (const locale of LOCALES) {
      const d = dict(locale);
      noTypedFigure(d["billing.pro.f2"], `${locale} billing.pro.f2`);
      noTypedFigure(d["billing.pro.f2.formatMax"], `${locale} billing.pro.f2.formatMax`);
      const text = renderRow(locale, pro.f2, "pro.f2");
      if (entrants === null) {
        // V577: Pro has no entrants cap; the format's own maximum applies. The sentence says so and quotes no number.
        expect(text, `${locale}: the NULL cell is the format's maximum`).toBe(d["billing.pro.f2.formatMax"]);
        expect(text, `${locale}: no number beside "format"`).not.toMatch(/\d/);
      } else {
        quotesCap(text, entrants, `${locale} billing.pro.f2`);
      }
    }
    // The branch the live row does NOT take is still proven, on a matrix whose Pro cell is the other value: a finite cap is quoted whole.
    const finite = proPlanRows({ "competitions.max_active": { pro: { bool_value: null, int_value: null } }, "divisions.per_competition.max": { pro: { bool_value: null, int_value: 9 } }, "entrants.per_division.max": { pro: { bool_value: null, int_value: 777 } } });
    for (const locale of LOCALES) quotesCap(renderRow(locale, finite.f2, "pro.f2 (finite)"), 777, `${locale} billing.pro.f2 at 777`);
    // …and so is the NULL branch, on a matrix whose cell is NULL, whatever the live row holds.
    const open = proPlanRows({ "competitions.max_active": { pro: { bool_value: null, int_value: null } }, "divisions.per_competition.max": { pro: { bool_value: null, int_value: 9 } }, "entrants.per_division.max": { pro: { bool_value: null, int_value: null } } });
    expect(open.f2, "a NULL entrants cell is the format's maximum").toEqual({ key: "billing.pro.f2.formatMax", vars: {} });
  });

  /**
   * …and `billing.pro.f1`, whose exemption reason claimed it was "pinned against competitions.max_active /
   * divisions.per_competition.max". Nothing asserted it for a long time: null -> 10 redded no panel rule, and "500 competitions &
   * divisions" was green. Now each row is judged on its own: the word "unlimited" is typed in the sentence, so the page builds the
   * row ONLY when `competitions.max_active` is NULL (the row it describes), and the divisions figure is the live one.
   */
  it("billing.pro.f1 says unlimited only for the unlimited row and quotes the live divisions cap", async () => {
    const comps = await capFor("competitions.max_active", "pro");
    const divisions = await capFor("divisions.per_competition.max", "pro");
    expect(comps, "premise: pro competitions.max_active is NULL (unlimited), the row the sentence's word describes").toBeNull();
    expect(divisions, "pro divisions.per_competition.max").not.toBeNull();
    const { pro } = await livePlanRows();
    const UNLIMITED: Record<string, RegExp> = {
      en: /\bunlimited\b/i,
      es: /\bilimitad/i,
      fr: /\billimit/i,
      nl: /\bonbeperkt/i,
    };
    for (const locale of LOCALES) {
      noTypedFigure(dict(locale)["billing.pro.f1"], `${locale} billing.pro.f1`);
      const value = renderRow(locale, pro.f1, "pro.f1");
      expect(value, `${locale} f1: must say unlimited (competitions)`).toMatch(UNLIMITED[locale]!);
      quotesCap(value, divisions, `${locale} f1 divisions.per_competition.max`);
      // …and it must not quote the OTHER row's absence as a number. Pro's competition cap is null; any second figure here would be one.
      expect(
        (value.match(/\d+/g) ?? []).filter((d) => d !== String(divisions)),
        `${locale} f1: quotes a figure no row backs`,
      ).toEqual([]);
    }
    // The guard on the typed word (F2-2): once Pro's competitions row is capped, or unreadable, the "unlimited" sentence is NOT built.
    // The divisions figure is not collateral: it moves to the sentence that quotes the cap (or a dash for an unreadable row).
    const cell = (v: number | null) => ({ bool_value: null, int_value: v });
    const capped = proPlanRows({ "competitions.max_active": { pro: cell(50) }, "divisions.per_competition.max": { pro: cell(15) }, "entrants.per_division.max": { pro: cell(null) } });
    expect(capped.f1, "a capped competitions row keeps the divisions figure, under the capped sentence").toEqual({
      key: "billing.pro.f1.capped",
      vars: { competitions: 50, divisions: 15 },
    });
    const unread = proPlanRows({ "divisions.per_competition.max": { pro: cell(15) } });
    expect(unread.f1, "an unreadable competitions row is a dash, not 'unlimited'").toEqual({
      key: "billing.pro.f1.capped",
      vars: { competitions: "—", divisions: 15 },
    });
    let sentences = 0;
    for (const locale of LOCALES) {
      const d = dict(locale);
      noTypedFigure(d["billing.pro.f1.capped"], `${locale} billing.pro.f1.capped`);
      const text = renderRow(locale, capped.f1, "pro.f1 capped");
      expect(text, `${locale}: a capped row never says unlimited`).not.toMatch(UNLIMITED[locale]!);
      expect((text.match(/\d+/g) ?? []).sort(), `${locale}: exactly the competitions cap and the divisions cap`).toEqual(["15", "50"]);
      expect(renderRow(locale, unread.f1, "pro.f1 unread"), `${locale}: the unreadable competitions figure is a dash`).toContain("—");
      sentences += 1;
    }
    expect(sentences, "anti-vacuity: four locales").toBe(4);
  });

  // ── v17 #294: the same D22 discipline, now for TWO rungs ──────────────────
  //
  // Every surface below is hand-written prose that quotes a cap, and each one
  // described only the M rung before this task. The numerals are identical
  // across en/fr/es/nl, so the digits are checkable without reading the prose
  // around them — the same reasoning the four-locale tests above rely on.

  it("the /pricing FAQ answer reads the live caps and price of the rung ON SALE, through {caps} and {pass}", async () => {
    // Was "…names the L rung's live caps and its price", then "…of the rung ON SALE" with the caps typed into the sentence
    // (10 divisions and 128 entrants), which went stale the day V577 re-figured the pass. The answer now types NO cap: it
    // carries {caps}, which the page fills from the pass's two cells. So the proof has two halves: the dictionary answer is
    // wired to {caps} and {pass}, and the phrase the page fills in is what the LIVE cells say, worked here from the
    // dictionary's own fragments and the rows by hand, never read back from the code under test.
    const live: MatrixData = {};
    for (const rung of [...PASS_KEYS, ...RETIRED_PASS_KEYS]) {
      for (const feature of ["divisions.per_competition.max", "entrants.per_division.max"]) {
        (live[feature] ??= {})[rung] = { bool_value: null, int_value: await capFor(feature, rung) };
      }
    }
    let checked = 0;
    for (const rung of PASS_KEYS) {
      const divisions = await capFor("divisions.per_competition.max", rung);
      const entrants = await capFor("entrants.per_division.max", rung);
      expect(typeof divisions, `${rung}: a division count is a number`).toBe("number");
      for (const locale of LOCALES) {
        const dictionary = marketing(locale);
        const answer = dictionary["pricing.faq.eventPass.a"];
        expect(answer, `${locale}: no answer`).toBeTruthy();
        expect(answer, `${locale}: reads the caps through {caps}`).toContain("{caps}");
        // The price must be INTERPOLATED, never written down: `{pass}` is
        // substituted with the switched currency at render time, so a hardcoded
        // "$11.99" here would show dollars to a GBP visitor — the exact bug
        // #191 was filed for on this rung's copy.
        expect(answer, `${locale}: interpolated price`).toContain("{pass}");
        // The fragment the live cells call for, worked by hand.
        const want =
          entrants === null
            ? dictionary["pricing.faq.eventPass.capsFormatMax"]!.replace("{divisions}", String(divisions))
            : dictionary["pricing.faq.eventPass.caps"]!.replace("{divisions}", String(divisions)).replace("{entrants}", String(entrants));
        const got = capsPhrase(dictionary as unknown as Parameters<typeof capsPhrase>[0], live, rung, {
          numeric: "pricing.faq.eventPass.caps" as Parameters<typeof capsPhrase>[3]["numeric"],
          formatMax: "pricing.faq.eventPass.capsFormatMax" as Parameters<typeof capsPhrase>[3]["formatMax"],
        });
        expect(got, `${locale}: ${rung}'s caps clause`).toBe(want);
        expect(got, `${locale}: no placeholder left`).not.toMatch(/[{}]/);
        checked += 1;
      }
    }
    expect(checked, "anti-vacuity: every sellable rung in every locale").toBe(PASS_KEYS.length * LOCALES.length);
    // The withdrawn rung's price token must be GONE, or the page would still
    // interpolate a price for a size it does not sell. `{passL}` no longer
    // exists in `faqVars` either, so a leftover token would render literally.
    for (const locale of LOCALES) {
      expect(marketing(locale)["pricing.faq.eventPass.a"], locale).not.toContain("{passL}");
    }
    // …and the clause for the withdrawn rung is not the one a visitor reads: its own cells differ from the sellable rung's.
    for (const hidden of RETIRED_PASS_KEYS) {
      const sellable = PASS_KEYS[0]!;
      expect(live["divisions.per_competition.max"]![hidden]!.int_value, `${hidden} differs from ${sellable}`).not.toBe(
        live["divisions.per_competition.max"]![sellable]!.int_value,
      );
    }
    expect(RETIRED_PASS_KEYS.length).toBeGreaterThan(0);
  });

  // GAP B from T3's sweep: this tip said "64 entrants per division" while the live matrix said 128 (V319), and V577 then made the
  // pass's entrant cap NULL. A tip beside the buy link that types a cap is wrong twice over, so PLAN-LIMITS F4 made it figure-free:
  // it names what the pass changes ("its division and entrant limits") and leaves the figures to the comparison on the same page.
  // The pin that stops the typed figure coming back is the figure itself: no digit of any kind, in any of the four locales, apart
  // from the {placeholders} the page fills from the live rows (`{passFee}` and `{fee}`).
  it("the Event Pass tip types no cap, no fee and no count of its own, in all four locales", async () => {
    let checked = 0;
    for (const locale of LOCALES) {
      const body = dict(locale)["tips.billing.event-pass.body"];
      noTypedFigure(body, `${locale} tips.billing.event-pass.body`);
      // The fee still reaches the tip, through the page's vars.
      expect(body, `${locale}: the tip still carries both fee placeholders`).toMatch(/\{passFee\}[\s\S]*\{fee\}/);
      checked += 1;
    }
    expect(checked, "anti-vacuity: one tip body per locale").toBe(LOCALES.length);
    expect(LOCALES.length).toBeGreaterThan(0);
  });

  it("the Event Pass help article presents the rung on sale with its live caps", async () => {
    // RE-POINTED (help rewrite, Task 14a): the article was split into event-pass, buy-an-event-pass and
    // event-pass-ends, and writes its caps as plan tokens. The positives still name event-pass.md (the bold caps live
    // there); the negatives sweep all three pages, resolved, so a withdrawn rung's figure in any of them reds.
    const pages = ["event-pass", "buy-an-event-pass", "event-pass-ends"];
    const resolved = await Promise.all(pages.map((slug) => resolvedHelp(`content/help/billing/${slug}.md`)));
    expect(resolved.length, "anti-vacuity: the three pass pages were read").toBe(3);
    const lead = resolved[0]!;
    const article = resolved.join("\n\n");
    for (const rung of PASS_KEYS) {
      expect(lead, `${rung}: entrants per division`).toMatch(entrantsUpTo(await capFor("entrants.per_division.max", rung)));
      expect(lead).toContain(
        `**${await capFor("divisions.per_competition.max", rung)} divisions**`,
      );
    }
    // The flagship M-vs-L comparison table went with the L rung's sale
    // (2026-09-05): this article is the loudest place the withdrawn size was
    // described, and its 512-entrant row is the whole reason a reader would ask
    // for it. So the negative is checked at the same strength as the positive.
    for (const rung of RETIRED_PASS_KEYS) {
      expect(article, `${rung}'s entrant cap`).not.toContain(
        `${await capFor("entrants.per_division.max", rung)} entrants`,
      );
      expect(article, `${rung}'s division cap`).not.toContain(
        `${await capFor("divisions.per_competition.max", rung)} divisions`,
      );
    }
    // V393 gave L a real 512-entrant cap where it had been null, and the
    // article said "unlimited entrants" for as long as the row was null. That
    // word must not come back for ANY rung — an uncapped claim over a numeric
    // cap is the same defect whichever size it is made about.
    expect(article.toLowerCase(), "no rung is uncapped").not.toContain("unlimited entrants");
    // Same 64-for-128 defect as the tip, in the "Can I buy a pass on top of
    // Pro?" answer, which compared Pro's 256 against "the pass's 64".
    expect(article).not.toMatch(/pass(?:'s|es)?\s+64\b/i);
  });

  // The article a buyer opens at the exact moment a cap bites, and the one the
  // v17 #294 sweep MISSED — it stopped at `content/help/billing/`, so this file
  // went on stating M's ceilings as *the pass's* ("128 under an Event Pass…
  // 10 under a pass") for the whole wave. An L buyer read the two numbers they
  // had just paid $59 to remove.
  //
  // Pinned the same way as its billing-section siblings: against the live
  // matrix, and against the shape of the defect (a ceiling attributed to "a
  // pass" with no rung beside it).
  it("the add-a-division article gives the rung on sale, at its live caps", async () => {
    // Task 15 (help rewrite) replaced the two answer lines with a limits table whose cells are plan tokens, so the
    // figures are the matrix's by construction (resolvedHelp throws on a token with no integer cell). What this pins
    // is what a token cannot: WHICH plan's cell each column names, that every rung on sale has a column, that the
    // rung left off sale is not named, and that the pass figures are attributed to the pass article.
    const md = await resolvedHelp("content/help/getting-started/add-a-division.md");
    const rowCells = (label: string): string[] => {
      const line = md.split("\n").find((l) => l.startsWith(`| ${label}`));
      expect(line, `no "${label}" row in the limits table`).toBeTruthy();
      return line!.split("|").slice(2, -1).map((c) => c.trim());
    };
    const header = md.split("\n").find((l) => l.startsWith("| What |"));
    expect(header, "no limits table header").toBeTruthy();
    const columns = header!.split("|").slice(2, -1).map((c) => c.trim());
    // One column per plan that has a cap to show: Community, every rung on sale, Pro.
    expect(columns, "a column for each rung on sale").toHaveLength(2 + PASS_KEYS.length);
    expect(columns[0]).toBe("Community");
    expect(columns[columns.length - 1]).toBe("Pro");

    const entrants = rowCells("Teams or players per division");
    const divisions = rowCells("Divisions in one competition");
    for (const [feature, cells] of [
      ["entrants.per_division.max", entrants],
      ["divisions.per_competition.max", divisions],
    ] as const) {
      const expected = [
        await capFor(feature, "community"),
        ...(await Promise.all(PASS_KEYS.map((r) => capFor(feature, r)))),
        await capFor(feature, "pro"),
      ];
      expect(cells, `${feature}: each column carries its own plan's cap`).toEqual(expected.map((cap) => cellWords(feature, cap)));
      // "Enterprise sets no limit on either" — the page's words, against the row.
      expect(await capFor(feature, "enterprise"), `${feature}: enterprise is uncapped`).toBeNull();
    }
    expect(md).toContain("Enterprise sets no limit on either");

    // The withdrawn rung's ceilings are what a reader would come here to find, so they are exactly what must be
    // gone (owner decision 2026-09-05). L's entrant cap was NULL and the old answer said so in words ("no limit at
    // all"); V393 made it 512, and the words stayed wrong for a wave — so the uncapped phrasing is banned as well
    // as the number. The NUMBER can only be asserted absent where it belongs to the hidden rung ALONE: L's
    // division cap is 20 and so is Pro's, which the table legitimately quotes, so a shared figure is skipped and
    // the rung's own NAME carries the assertion instead.
    for (const rung of RETIRED_PASS_KEYS) {
      for (const [feature, cells, what] of [
        ["entrants.per_division.max", entrants, "entrant"],
        ["divisions.per_competition.max", divisions, "division"],
      ] as const) {
        const cap = await capFor(feature, rung);
        const shared = (
          await Promise.all(["community", "pro", ...PASS_KEYS].map((p) => capFor(feature, p)))
        ).includes(cap);
        if (!shared) expect(cells.join(" "), `${rung}'s ${what} cap`).not.toMatch(wholeNumber(cap!));
      }
      // Unconditional, and it is what makes the skip above safe.
      expect(md, `${rung} must not be named`).not.toMatch(/\*\*L\*\*/);
    }
    // Anti-vacuity: at least one hidden cap really was unique, so the loop above is not skipping every case.
    expect(await capFor("entrants.per_division.max", "event_pass_l")).not.toBe(
      await capFor("entrants.per_division.max", "pro"),
    );
    expect(md.toLowerCase(), "no rung is uncapped").not.toContain("no limit at all");

    // THE defect this was written for: a ceiling handed to "an Event Pass" with no plan beside it states one
    // offer's limit as the product's. The table's own column says Event Pass, and the sentence under it links to
    // the pass article.
    expect(columns.slice(1, -1), "the pass column is named").toEqual(["Event Pass"]);
    expect(md, "attributes its pass figure").toContain("/help/billing/event-pass");
  });

  // Task 15 (help rewrite). `create-a-competition.md` told Community "10 active competitions" while the matrix said 3,
  // and no test read the article, so the figure stood. The cap is a token now, so the number cannot drift; what a token
  // cannot pin is that the sentence names the right plan's cell and that the unlimited words match null rows.
  it("the create-a-competition article states Community's active-competition cap, and that Pro and Enterprise have none", async () => {
    const md = await resolvedHelp("content/help/getting-started/create-a-competition.md");
    const community = await capFor("competitions.max_active", "community");
    expect(community, "Community is capped").not.toBeNull();
    // The old, false figure. If the matrix ever made it true this guard would have nothing to tell apart.
    expect(community, "the withdrawn figure differs from the matrix").not.toBe(10);
    expect(md).toContain(`Community allows ${community}.`);
    expect(md, "the withdrawn figure").not.toMatch(/\b10 active competitions\b/);
    expect(await capFor("competitions.max_active", "pro"), "Pro is unlimited (null row)").toBeNull();
    expect(await capFor("competitions.max_active", "enterprise"), "Enterprise is unlimited (null row)").toBeNull();
    expect(md).toContain("Pro and Enterprise set no limit.");

    // Fix round 1 (review m2): the second limit, on PUBLISHED public and link-only competitions. Same figure on both pages
    // that state it; a draft is not counted (the meter's status set is published and live, `PUBLIC_DASHBOARD_STATUSES`).
    const publicCap = await capFor("dashboard.public.max", "community");
    expect(publicCap, "Community has a public cap").not.toBeNull();
    expect(md).toContain(`Community allows ${publicCap} at once, and a draft does not count.`);
    const share = await resolvedHelp("content/help/getting-started/share-your-dashboard.md");
    expect(share).toContain(`Community allows ${publicCap}, and a draft does not count.`);

    // Review N5(a): the RESOLVED figure alone cannot tell two cells apart when they are equal (a token swapped to
    // `competitions.max_active` resolves to the same number on a matrix where both caps match), so the raw token's
    // KEY text is asserted on both pages as well.
    for (const page of ["create-a-competition", "share-your-dashboard"]) {
      const raw = readFileSync(`content/help/getting-started/${page}.md`, "utf8");
      expect(raw, `${page} cites the public-dashboard cap's own key`).toContain("{{plan:dashboard.public.max:community}}");
      expect(raw, `${page} states the public cap with the public cap's token, not the active-competition one`).not.toMatch(
        /Community allows \{\{plan:competitions\.max_active:community\}\}, and a draft/,
      );
    }

    // Review N5(b)/N6: "a draft does not count" and "published or live" are read from the meter's own declaration, not
    // typed here. A status added to or dropped from the set moves this test.
    const freeze = readFileSync("src/server/usecases/entitlement-freeze.ts", "utf8");
    const decl = freeze.match(/PUBLIC_DASHBOARD_STATUSES\s*=\s*\[([^\]]*)\]\s*as const/);
    expect(decl, "PUBLIC_DASHBOARD_STATUSES declaration found").not.toBeNull();
    const statuses = [...decl![1]!.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
    expect(statuses.length, "the status set is not empty (an empty set would pass every negative below)").toBeGreaterThan(0);
    expect(statuses, "a draft holds no public slot").not.toContain("draft");
    const named = statuses.join(" or ");
    expect(md).toContain(`once they are ${named}.`);
    expect(share).toContain(`once they are ${named}.`);

    // Review N6: publishing into a full cap is refused, and the page quotes the sentence the Settings gate renders. The
    // string is the product's own (`featureReason`), the guard is the one `patchCompetition` runs on a publish, and the
    // two display hops are source-pinned because apps/web vitest has no DOM to render the gate in.
    const { featureReason } = await import("@/lib/feature-copy");
    const reason = featureReason("dashboard.public.max");
    expect(reason, "the key has its own sentence, not the generic fallback").not.toBe("This feature needs a plan upgrade.");
    expect(md).toContain(`"${reason}"`);
    expect(share).toContain(`"${reason}"`);
    expect(freeze).toContain("export function countsTowardPublicQuota");
    expect(readFileSync("src/server/usecases/competitions.ts", "utf8")).toContain(
      "if (goingPublic && !alreadyMetered) await assertPublicQuota(auth, id);",
    );
    expect(readFileSync("src/components/upgrade-gate.tsx", "utf8")).toContain(
      "const reason = reasonOverride ?? featureReason(feature);",
    );
    expect(readFileSync("src/components/v2/competition-settings.tsx", "utf8")).toContain(
      "<UpgradeGate feature={paywallFeature} viewerPlan={viewerPlan} />",
    );
  });

  // Task 15 (help rewrite). `api/keys.md` splits by plan: a key needs Pro, and a key that writes needs Enterprise. The
  // words are pinned to the two flags the key routes read (`api.access`, `api.write`), so a flag moving breaks the page.
  it("the api/keys article's plan split matches api.access and api.write", async () => {
    const md = readFileSync("content/help/api/keys.md", "utf8");
    const flag = async (feature: string, plan: string): Promise<boolean | null> => {
      const [row] = await sql<{ bool_value: boolean | null }[]>`
        select bool_value from plan_entitlements where plan_key = ${plan} and feature_key = ${feature}`;
      expect(row, `plan_entitlements has no ${plan}/${feature} row`).toBeDefined();
      return row!.bool_value;
    };
    expect(await flag("api.access", "community"), "Community has no keys").toBe(false);
    expect(await flag("api.access", "pro"), "Pro has keys").toBe(true);
    expect(await flag("api.access", "enterprise"), "Enterprise has keys").toBe(true);
    expect(md).toContain("Keys are a Pro feature.");
    expect(await flag("api.write", "pro"), "Pro cannot write").toBe(false);
    expect(await flag("api.write", "enterprise"), "Enterprise can write").toBe(true);
    expect(md).toContain("On Pro, **Read** is the choice you can use.");
    expect(md).toContain("On Enterprise, all three are open to you.");

    // Fix round 1 (review m6): the per-key rate limit, read from the constant the route enforces. Every plan but Pro gets
    // the baseline, so Enterprise's figure is the baseline's. Source declarations, not a figure typed here.
    const auth = readFileSync("src/server/api-v1/auth.ts", "utf8");
    const rate = auth.match(/KEY_RATE\s*=\s*\{\s*free:\s*(\d+),\s*pro:\s*(\d+)/);
    expect(rate, "KEY_RATE declaration found in auth.ts").not.toBeNull();
    const [, free, pro] = rate!;
    expect(md).toContain(`${pro} calls on Pro and ${free} on Enterprise`);
    expect(Number(pro), "Pro's limit differs from the baseline, so the sentence can tell them apart").not.toBe(Number(free));
    // Review N2: the page says Enterprise gets the BASELINE. That is a claim about the plan mapping, which the two constants
    // above do not carry: only the ternary decides who gets which. Pinned as text so a change that hands Enterprise (or any
    // other plan) the Pro figure reds this test instead of leaving the page wrong.
    expect(auth, "only Pro gets the higher per-key limit").toContain('(await orgPlanKey(key.org_id)) === "pro" ? KEY_RATE.pro : KEY_RATE.free');
  });

  // `content/help/billing/plans.md` was the ONE help article with no test
  // reading it — its sibling `event-pass.md` (which it links to) has been
  // pinned above since T6. That gap is not hypothetical: plans.md is exactly
  // where the "64 entrants" rot survived V319 *and* V341, describing the pass
  // with Community's cap for two migrations, and it is `order: 1` in the
  // billing section — the first thing a reader deciding what to buy opens.
  describe("the plans-at-a-glance article quotes the matrix, not remembered numbers", () => {
    // RE-POINTED (help rewrite, Task 14a): plans.md writes every plan figure as a token, so the pins below read the
    // article as the reader sees it — resolved against the live plan table.
    let resolvedPlans = "";
    beforeAll(async () => {
      resolvedPlans = await resolvedHelp("content/help/billing/plans.md");
    });
    const article = () => {
      expect(resolvedPlans.length, "plans.md was resolved before it was read").toBeGreaterThan(0);
      return resolvedPlans;
    };

    /** One `## ` section's body. Scoped because the article legitimately quotes
     *  FOUR plans' caps, so a page-wide assertion about any single number can
     *  neither confirm nor deny which plan it belongs to — the precise reason
     *  "64 entrants" read as correct here while describing the wrong plan. */
    const section = (heading: string): string => {
      const md = article();
      const start = md.indexOf(`## ${heading}`);
      expect(start, `no "## ${heading}" section`).toBeGreaterThan(-1);
      const rest = md.slice(start + 3);
      const end = rest.indexOf("\n## ");
      return end === -1 ? rest : rest.slice(0, end);
    };

    it("gives the Event Pass section the live caps of the rung on sale, and no other's", async () => {
      const pass = section("Event Pass");
      for (const rung of PASS_KEYS) {
        expect(pass, `${rung}'s entrant cap`).toMatch(entrantsUpTo(await capFor("entrants.per_division.max", rung)));
        expect(pass, `${rung}'s division cap`).toContain(
          `**${await capFor("divisions.per_competition.max", rung)} divisions**`,
        );
      }
      // The section is scoped to the pass, so a withdrawn rung's ceilings can
      // only be there because the article is still selling it — Pro's own
      // numbers live in the Pro section (owner decision 2026-09-05).
      for (const rung of RETIRED_PASS_KEYS) {
        expect(pass, `${rung}'s entrant cap`).not.toContain(
          `${await capFor("entrants.per_division.max", rung)} entrants`,
        );
        expect(pass, `${rung}'s division cap`).not.toContain(
          `${await capFor("divisions.per_competition.max", rung)} divisions`,
        );
      }
      // V393 gave L a real 512-entrant cap where it had been null; the word
      // must not come back for any rung.
      expect(pass.toLowerCase(), "no rung is uncapped").not.toContain("unlimited entrants");
      expect(RETIRED_PASS_KEYS.length).toBeGreaterThan(0);
    });

    it("never describes the pass with Community's entrant cap — the bug that lived here", async () => {
      const communityEntrants = await capFor("entrants.per_division.max", "community");
      const proEntrants = await capFor("entrants.per_division.max", "pro");
      const pass = section("Event Pass");
      // Both neighbours: the rot was Community's number, but Pro's would read
      // just as plausibly and would oversell the pass rather than undersell it.
      expect(pass, "community's cap").not.toContain(String(communityEntrants));
      expect(pass, "pro's cap").not.toContain(String(proEntrants));
    });

    it("quotes each plan's own live entrant cap in its own section", async () => {
      // Community's cap is a number and the article says "N entrants per division"; Pro's is NULL (no plan cap) and the article
      // says "entrants per division up to the format's maximum". Each form is a whole-token match, never a bare substring.
      const cases: Array<[string, string, (cap: number | null) => RegExp]> = [
        ["Community", "community", (cap) => new RegExp(`${wholeNumber(cap!).source} teams or players per division`)],
        ["Pro", "pro", entrantsUpTo],
      ];
      for (const [heading, planKey, form] of cases) {
        const entrants = await capFor("entrants.per_division.max", planKey);
        expect(section(heading), `${heading} entrants`).toMatch(form(entrants));
      }
      // Enterprise's cap is NULL in the matrix, so the article must say so in
      // words rather than print a number. It was Pro Plus's section until W2;
      // V393 deleted that plan and enterprise took its place at the top of the
      // ladder (design §4 — a Contact-us tier, not a priced one).
      expect(await capFor("entrants.per_division.max", "enterprise")).toBeNull();
      expect(section("Enterprise").toLowerCase()).toContain("unlimited teams or players per division");
    });

    it("quotes the live monthly credit allowances", async () => {
      // The same three numbers the /pricing cards render live. Here they are
      // hand-written prose, in a table-shaped sentence, four plans deep.
      const md = article();
      for (const plan of ["community", "pro", "enterprise"]) {
        const credits = await capFor("ai.credits.monthly", plan);
        quotesCap(md, credits, `${plan} credits`);
      }
    });

    it("quotes the live platform fee in its table ROW, for every plan", async () => {
      // The fee table is the article's densest claim about money and the only
      // place a reader compares every plan at once. Asserted as the whole ROW,
      // not as a bare "5%" anywhere in the file: the pass section separately
      // mentions "a 5% platform fee", so an unscoped search finds a match even
      // when the table itself has drifted.
      const md = article();
      const fee = async (plan: string) => await capFor("registration.fee_bps", plan);
      const rows: Array<[string, number | null]> = [
        ["Community", await fee("community")],
        ["Pro", await fee("pro")],
        ["Enterprise", await fee("enterprise")],
      ];
      for (const [label, bps] of rows) {
        // bps / 100, worked here: the help token prints it through `feeNumber`, which this must not call.
        expect(md, `${label} fee row`).toContain(`| ${label} | ${bps! / 100}% |`);
      }
      // ONE "Event Pass" row, for the one rung that is sold. A second rung would need its own row, the same reasoning that gave each
      // rung its own column on /pricing.
      expect(PASS_KEYS.length, "premise: one rung is sold, so one fee row is honest").toBe(1);
      const m = await fee("event_pass");
      expect(md, "Event Pass fee row").toContain(`| Event Pass | ${m! / 100}% |`);
    });
  });

  // ── The boolean grants behind the capability bullets ──────────────────────
  //
  // The three tests that lived here — "the Pro Plus card claims only
  // differentiators Pro Plus actually has", its pre-fix probe, and "the AI
  // claim the card does make is the one the credit rows back" — were DELETED in
  // W2 (entitlements v18) with the card they judged. What they were protecting
  // is not lost: `crossCardExclusivityFaults` below asks the same question of
  // every card that still exists, and `localeCreditLeadershipFaults` survives
  // in copy-truth.ts with the leading plan as an ARGUMENT (it hardcoded
  // `pro_plus`, which V393 deleted), exercised by dictionary-copy-truth.test.ts
  // against the live ordering — enterprise 500 > pro 25 > community 5.

  const boolGrants = async (features: string[]): Promise<FeatureGrants> => {
    const rows = await sql<{ feature_key: string; plan_key: string; bool_value: boolean | null }[]>`
      select feature_key, plan_key, bool_value from plan_entitlements
      where feature_key = any(${features})`;
    expect(rows.length, "plan_entitlements returned no rows for these features").toBeGreaterThan(0);
    const out: FeatureGrants = {};
    for (const row of rows) (out[row.feature_key] ??= {})[row.plan_key] = row.bool_value === true;
    return out;
  };

  // `scheduling.ai` is granted on EVERY plan key there is, which is why no card
  // may sell it as something a plan adds. Asserted as the whole set rather than
  // key by key: a plan APPEARING (enterprise, V393) or DISAPPEARING (pro_plus,
  // same migration) is exactly the change that would make a per-key spot check
  // read as clean.
  it("scheduling.ai is granted on every plan, so it differentiates nothing", async () => {
    expect((await boolGrants(["scheduling.ai"]))["scheduling.ai"]).toEqual({
      community: true,
      enterprise: true,
      event_pass: true,
      event_pass_l: true,
      pro: true,
    });
  });

  // ── FIX ROUND 1 (I2 / I4): every card number against its row ───────────────

  /** The live matrix, for exactly the features the claim tables name. */
  const cardMatrix = async (): Promise<Matrix> => {
    const features = [...new Set(CARD_SURFACES.flatMap((s) => s.claims.map((c) => c.feature)))];
    // Four features, and it is the count that matters: the Pro Plus card's own
    // claims (members.max / teams.max / clubs.max) left with it in W2, so this
    // floor moved down by three. Anything lower means a claim table was emptied.
    expect(features.length, "the claim tables name no features").toBeGreaterThanOrEqual(4);
    const rows = await sql<{ feature_key: string; plan_key: string; int_value: number | null }[]>`
      select feature_key, plan_key, int_value from plan_entitlements
      where feature_key = any(${features})`;
    expect(rows.length, "plan_entitlements returned no rows for the card features").toBeGreaterThan(0);
    const out: Matrix = {};
    for (const row of rows) (out[row.feature_key] ??= {})[row.plan_key] = row.int_value;
    return out;
  };

  it("quotes every cap and fee at the value the matrix holds, on every card", async () => {
    expect(cardMatrixFaults(CARD_SURFACES, LIVE_CARD_BULLETS, await cardMatrix())).toEqual([]);
  });

  /**
   * …and it is a CHECK, not a second copy. Each probe below moves the matrix
   * under copy that stays word-for-word identical — the shape the whole rule
   * exists for, and the shape that scored 1/10 before this round.
   *
   * Committed rather than run once: a literal in a test looks exactly like a
   * check until someone moves the thing it was supposed to be checking.
   */
  it("reds when the matrix moves under copy that never changed", async () => {
    const live = await cardMatrix();
    const moved = (feature: string, plan: string, value: number | null): Matrix => ({
      ...live,
      [feature]: { ...live[feature], [plan]: value },
    });
    const cases: Array<[string, Matrix, string]> = [
      ["competitions.max_active null -> 3", moved("competitions.max_active", "pro", 3), "card claims UNLIMITED competitions.max_active, but the matrix caps pro at 3"],
      ["community fee 5% -> 12% (500 -> 1200 bps)", moved("registration.fee_bps", "community", 1200), "does not quote the live community/registration.fee_bps (1200)"],
      ["event_pass fee 2.5% -> 7% (250 -> 700 bps)", moved("registration.fee_bps", "event_pass", 700), "does not quote the live event_pass/registration.fee_bps (700)"],
      // The decimal probe: a pass moved from 2.5% to 2% still reads "2.5%" on the card, and a whole-percent compare of 250 and
      // 200 bps ("2" and "2") could not tell. 2.5% -> 2.75% is the case only the bps column can say.
      ["event_pass fee 2.5% -> 2.75% (250 -> 275 bps)", moved("registration.fee_bps", "event_pass", 275), "does not quote the live event_pass/registration.fee_bps (275)"],
      ["pro fee 3% -> 4% (300 -> 400 bps)", moved("registration.fee_bps", "pro", 400), "does not quote the live pro/registration.fee_bps (400)"],
      ["community divisions 4 -> 2", moved("divisions.per_competition.max", "community", 2), "does not quote the live community/divisions.per_competition.max (2)"],
      ["community comps 3 -> 7", moved("competitions.max_active", "community", 7), "does not quote the live community/competitions.max_active (7)"],
      ["community entrants 16 -> 24", moved("entrants.per_division.max", "community", 24), "does not quote the live community/entrants.per_division.max (24)"],
      ["pro entrants 64 -> 100", moved("entrants.per_division.max", "pro", 100), "does not quote the live pro/entrants.per_division.max (100)"],
      ["pro divisions 20 -> 6", moved("divisions.per_competition.max", "pro", 6), "does not quote the live pro/divisions.per_competition.max (6)"],
      // The two `event_pass_l` probes here died with the rung's sale
      // (2026-09-05): the card no longer claims L's caps, so moving them can
      // no longer make the card false and a probe expecting a fault would be
      // asserting the opposite of the truth. Both directions the pass card can
      // still be wrong in are covered by the two rows above — the entry rung's
      // fee, and the caps it quotes — plus the entrant/division probes below.
      ["pass entrants 128 -> 300", moved("entrants.per_division.max", "event_pass", 300), "does not quote the live event_pass/entrants.per_division.max (300)"],
      ["pass divisions 10 -> 12", moved("divisions.per_competition.max", "event_pass", 12), "does not quote the live event_pass/divisions.per_competition.max (12)"],
      // …and the UNLIMITED direction, which the deleted Pro Plus probes used to
      // carry alone. Pro's competition cap is the only null a card still calls
      // unlimited, so it is the one that keeps that branch exercised.
      ["pro competitions null -> 40", moved("competitions.max_active", "pro", 40), "card claims UNLIMITED competitions.max_active, but the matrix caps pro at 40"],
    ];
    for (const [label, matrix, expected] of cases) {
      expect(cardMatrixFaults(CARD_SURFACES, LIVE_CARD_BULLETS, matrix).join(" | "), label).toContain(
        expected,
      );
    }
    // A DELETED row must be a fault, not "unlimited". `?? null` would have read
    // a vanished feature key as an unlimited allowance and certified the card.
    // W2 made this the LIVE case rather than the hypothetical one: V393 and
    // V395 between them deleted five feature keys outright.
    const withoutEntrants = { ...live };
    delete withoutEntrants["entrants.per_division.max"];
    expect(cardMatrixFaults(CARD_SURFACES, LIVE_CARD_BULLETS, withoutEntrants).join(" | ")).toContain(
      "plan_entitlements has no community/entrants.per_division.max row",
    );
    // …and an empty matrix must not read as clean.
    expect(cardMatrixFaults(CARD_SURFACES, LIVE_CARD_BULLETS, {}).join(" | ")).toContain(
      "compared the cards against nothing",
    );
    expect(cardMatrixFaults([], LIVE_CARD_BULLETS, live)).toEqual([
      "no card surfaces — this rule examines nothing",
    ]);
    // An empty claim table with no stated reason is a fault; with one, it is a
    // decision. This is what stopped the roadmap being silently uncovered.
    expect(
      cardMatrixFaults(
        [{ array: "FREE_FEATURES", plan: null, claims: [] }, ...CARD_SURFACES],
        LIVE_CARD_BULLETS,
        live,
      ).join(" | "),
    ).toContain("an empty claim table must be a decision, not a silence");
  });

  /**
   * The capability bullets, against the boolean rows.
   *
   * This rule exists because of a FRESH probe set written after the numeric
   * pins were final: 10 falsehoods, 1 caught. Every miss was a capability
   * bullet — `dashboard.branding` going false on pro while the Pro card still
   * promises to remove the badge, `realtime` going false on event_pass while
   * the Pass card still sells a realtime scoreboard. Same falsehood class as a
   * moved cap, invisible to a rule that only reads `int_value`.
   */
  /** Both columns of every row the capability claims name. A capability can be
   *  boolean or int-shaped and the card cannot tell which, so the guard reads
   *  the row rather than a column. */
  const capabilityRows = async (): Promise<RowsByFeature> => {
    const features = [
      ...new Set(CARD_SURFACES.flatMap((s) => (s.booleans ?? []).map((c) => c.feature))),
    ];
    expect(features.length, "no capability claims declared").toBeGreaterThan(15);
    const rows = await sql<
      { feature_key: string; plan_key: string; bool_value: boolean | null; int_value: number | null }[]
    >`select feature_key, plan_key, bool_value, int_value from plan_entitlements
      where feature_key = any(${features})`;
    expect(rows.length, "plan_entitlements returned no capability rows").toBeGreaterThan(0);
    const out: RowsByFeature = {};
    for (const row of rows) {
      (out[row.feature_key] ??= {})[row.plan_key] = { bool: row.bool_value, int: row.int_value };
    }
    return out;
  };

  /**
   * The capability bullets, against the rows.
   *
   * This rule exists because of a fresh probe set written after the numeric
   * pins were final: 10 falsehoods, 1 caught, every miss a capability bullet.
   * `dashboard.branding` going false on pro while the Pro card still promises
   * to remove the badge is the same falsehood class as a moved cap, invisible
   * to a rule that only reads `int_value`.
   */
  it("promises no capability its plan does not grant, on any card", async () => {
    const rows = await capabilityRows();
    expect(cardBooleanFaults(CARD_SURFACES, LIVE_CARD_BULLETS, rows)).toEqual([]);

    // …and it is a check, not a restatement. Each of these revokes a grant and
    // leaves the bullet promising it word for word.
    const revoke = (feature: string, plan: string, patch: Partial<EntitlementRow>): RowsByFeature => ({
      ...rows,
      [feature]: { ...rows[feature], [plan]: { ...rows[feature]![plan]!, ...patch } },
    });
    for (const [feature, plan, patch, expected] of [
      // WAS `dashboard.branding`. V396 made badge removal enterprise-only and
      // V397 split the accent colour onto `dashboard.theme`, so the Pro card's
      // visual claim is the colour and this probe follows it.
      ["dashboard.theme", "pro", { bool: false }, "PRO_FEATURES: promises dashboard.theme, but pro does not grant it"],
      ["realtime", "event_pass", { bool: false }, "PASS_FEATURES: promises realtime, but event_pass does not grant it"],
      // THE L RUNG — fresh probe G1. The card sells both rungs from one list, so
      // These two probed `event_pass_l` while the card sold both rungs — a
      // capability lost on L alone misled an L buyer. With the rung off sale
      // (2026-09-05) the card makes no claim about it, so they are repointed at
      // the rung the card DOES sell rather than deleted: the failure they exist
      // for — a bullet promising a boolean the plan behind it does not grant —
      // is unchanged, only its subject moved.
      ["formats.advanced", "event_pass", { bool: false }, "PASS_FEATURES: promises formats.advanced, but event_pass does not grant it"],
      ["sponsors.monetize", "event_pass", { bool: false }, "PASS_FEATURES: promises sponsors.monetize, but event_pass does not grant it"],
      ["api.access", "pro", { bool: false }, "PRO_FEATURES: promises api.access, but pro does not grant it"],
      // Fresh probes G2 / G4 / G5 — bullets that were simply not enumerated.
      ["exports", "pro", { bool: false }, "PRO_FEATURES: promises exports, but pro does not grant it"],
      ["registration.enabled", "community", { bool: false }, "FREE_FEATURES: promises registration.enabled, but community does not grant it"],
      ["discovery.listed", "community", { bool: false }, "FREE_FEATURES: promises discovery.listed, but community does not grant it"],
      ["news.auto", "pro", { bool: false }, "PRO_FEATURES: promises news.auto, but pro does not grant it"],
      // V393 brought `officials.auto` down to Pro; the Pro card says so, so it
      // owes a probe like every other capability bullet.
      ["officials.auto", "pro", { bool: false }, "PRO_FEATURES: promises officials.auto, but pro does not grant it"],
      // Fresh probe G3 — an INT-shaped capability. No boolean moves at all.
      ["dashboard.public.max", "community", { int: 0 }, "FREE_FEATURES: promises dashboard.public.max, but community allows only 0"],
    ] as Array<[string, string, Partial<EntitlementRow>, string]>) {
      expect(
        cardBooleanFaults(CARD_SURFACES, LIVE_CARD_BULLETS, revoke(feature, plan, patch)).join(" | "),
        `${plan}/${feature}`,
      ).toContain(expected);
    }

    // THE POSITIVE HALF. A claim whose bullet has been reworded away must red,
    // or the pin quietly stops examining anything — the failure five guards in
    // this wave shipped with.
    expect(
      cardBooleanFaults(
        CARD_SURFACES,
        { ...LIVE_CARD_BULLETS, PRO_FEATURES: PRO_FEATURES.filter((b) => !/colours/i.test(b)) },
        rows,
      ).join(" | "),
    ).toContain("the copy this dashboard.theme pin describes is gone");
    // …and a deleted row is a fault, not a pass.
    const withoutNews = { ...rows };
    delete withoutNews["news.auto"];
    expect(cardBooleanFaults(CARD_SURFACES, LIVE_CARD_BULLETS, withoutNews).join(" | ")).toContain(
      "plan_entitlements has no pro/news.auto row",
    );
    expect(cardBooleanFaults(CARD_SURFACES, LIVE_CARD_BULLETS, {}).join(" | ")).toContain(
      "this rule examined nothing",
    );
  });

  /**
   * …AND THE RULE THAT MAKES THE ENUMERATION ITSELF CHECKABLE.
   *
   * Every bullet claimed by something, or exempted with a reason. This is the
   * structural answer to a fresh set scoring 1/10 while the tuned set scored
   * 10/10: the rules were not weak, the LIST was incomplete, and nothing could
   * tell the difference.
   */
  /** EVERY feature key the matrix holds — the attribution lexicon is derived
   *  from these, so a bullet naming a feature no card declared is still
   *  recognised as making a claim. */
  const allFeatureKeys = async (): Promise<string[]> => {
    const rows = await sql<{ feature_key: string }[]>`
      select distinct feature_key from plan_entitlements`;
    expect(rows.length, "plan_entitlements has no features").toBeGreaterThan(30);
    return rows.map((r) => r.feature_key);
  };

  it("attributes every bullet on every card to a row or a recorded decision", async () => {
    expect(
      cardBulletAttributionFaults(
        CARD_SURFACES,
        LIVE_CARD_BULLETS,
        await cardMatrix(),
        await allFeatureKeys(),
      ),
    ).toEqual([]);
  });

  it("reds on a bullet nobody attributed, and on an exemption that covers nothing", async () => {
    const matrix = await cardMatrix();
    const features = await allFeatureKeys();
    const faults = (live: Record<string, readonly string[]>, surfaces = CARD_SURFACES) =>
      cardBulletAttributionFaults(surfaces, live, matrix, features).join(" | ");

    // A bullet naming a feature NO card declared. The lexicon is built from the
    // whole matrix precisely so this is still recognised as a claim.
    expect(
      faults({ ...LIVE_CARD_BULLETS, PRO_FEATURES: [...PRO_FEATURES, "Custom domain & white-label"] }),
      // Reported via `custom` (from `domains.custom`) rather than `domain` —
      // the lexicon holds the key's own segments, and singular/plural need not
      // match for the bullet to be flagged.
    ).toContain('"Custom domain & white-label" makes an unattributed claim');

    // ── THE REVIEWER'S THREE, each a second claim riding inside a bullet whose
    //    first claim IS declared. All three were green under per-bullet
    //    attribution; the residue check is what sees them.
    expect(
      faults({ ...LIVE_CARD_BULLETS, PRO_FEATURES: [...PRO_FEATURES, "Unlimited entrants while your competition runs"] }),
      "Pro caps entrants at 256, and the duration grammar used to attribute this whole bullet",
    ).toContain('"Unlimited entrants while your competition runs" makes an unattributed claim');
    expect(
      faults({ ...LIVE_CARD_BULLETS, FREE_FEATURES: [...FREE_FEATURES, "Branded exports on your public dashboard"] }),
      "exports.branded is FALSE on community; the dashboard regex used to cover the whole bullet",
    ).toContain('"Branded exports on your public dashboard" makes an unattributed claim');
    expect(
      faults({ ...LIVE_CARD_BULLETS, FREE_FEATURES: [...FREE_FEATURES, "64 entrants per division, with unlimited clubs & teams"] }),
      "clubs.max on community is 5; says(64) used to attribute the whole bullet",
    ).toContain('"64 entrants per division, with unlimited clubs & teams" makes an unattributed claim');

    // ── THE SEVEN THAT THE ROUND-2 REWRITE LET THROUGH ────────────────────
    //
    // Every one of these redded under the old "any unattributed bullet is a
    // fault" rule and went GREEN under the residue rule that replaced it,
    // because each makes a plan claim in words no `plan_entitlements` feature
    // key happens to contain. Measured by the reviewer in worktrees at the
    // parent commit and at mine. They are the reason the two rules are now
    // conjoined rather than swapped.
    for (const [array, bullet, why] of [
      ["FREE_FEATURES", "Run as many events at once as you like", "community caps competitions.max_active at 10, two bullets above"],
      ["FREE_FEATURES", "Remove the Powered by Seazn badge", "dashboard.branding is false on community"],
      ["PRO_FEATURES", "Round-the-clock phone helpline", "no support entitlement of any kind on pro"],
      ["PRO_FEATURES", "Your own dedicated success manager", "same — support.priority is pro_plus-only"],
      ["PRO_FEATURES", "White-glove onboarding for your first season", "no row grants this on any plan"],
      ["PRO_FEATURES", "Ship data straight to your warehouse nightly", "the warehouse export is coming-soon, not shipped"],
      ["PRO_FEATURES", "Your own web address, fully white-labelled", "domains.custom is pro_plus-only and unshipped"],
    ] as Array<[string, string, string]>) {
      expect(
        faults({ ...LIVE_CARD_BULLETS, [array]: [...(LIVE_CARD_BULLETS[array] ?? []), bullet] }),
        `${array}: "${bullet}" — ${why}`,
      ).toContain(`"${bullet}"`);
    }

    // …and the prefix-match hole beside them: the lexicon holds `credits` while
    // the copy says `credit`, so a one-directional `\b${token}` never fired.
    expect(
      faults({ ...LIVE_CARD_BULLETS, PRO_FEATURES: [...PRO_FEATURES, "Largest monthly AI credit grant"] }),
      "the Plus card's own bullet, moved to Pro, where it is false",
    ).toContain('"Largest monthly AI credit grant"');

    // A stale exemption: the phrase it names is gone, so it covers nothing and
    // hides whatever replaced it.
    const stale: CardSurface[] = CARD_SURFACES.map((s) =>
      s.array === "PASS_FEATURES"
        ? { ...s, unclaimed: { ...s.unclaimed, "Upgrades ONE competition, forever": "the old wording" } }
        : s,
    );
    expect(faults(LIVE_CARD_BULLETS, stale)).toContain("is exempted but appears in no bullet");

    // …and an exemption with no real reason is not an exemption.
    const empty: CardSurface[] = CARD_SURFACES.map((s) =>
      s.array === "FREE_FEATURES" ? { ...s, unclaimed: { ...s.unclaimed, "Live standings": "n/a" } } : s,
    );
    expect(faults(LIVE_CARD_BULLETS, empty)).toContain("has an empty exemption reason");
  });

  it("no card claims a feature its own plan does not grant", async () => {
    const grants = await boolGrants([
      "scheduling.ai",
      "officials.auto",
      "api.write",
      "support.priority",
    ]);
    expect(crossCardExclusivityFaults(CARD_SURFACES, LIVE_CARD_BULLETS, grants)).toEqual([]);
    // THE PROBE, repointed in W2. It used to append "Auto officials assignment"
    // to the Pro card — a contradiction while `officials.auto` was Pro Plus's
    // exclusive. V393 granted that key to Pro, so the Pro card now says it and
    // the sentence is TRUE; the probe would assert a fault that must not exist.
    // `api.write` is the key that plays the old role: enterprise-only, and
    // enterprise is a Contact-us strip rather than a card.
    expect(
      crossCardExclusivityFaults(
        CARD_SURFACES,
        { ...LIVE_CARD_BULLETS, PRO_FEATURES: [...PRO_FEATURES, "Write API access"] },
        grants,
      ).join(" | "),
    ).toContain("the pro card claims api.write, but pro does not grant it");
    // …and the negative case: if a migration granted it to pro, saying so on the
    // Pro card becomes true and this rule must fall silent. That is not
    // hypothetical any more — it is exactly what happened to `officials.auto`,
    // which the shipped Pro card now claims and this rule reports clean.
    expect(
      crossCardExclusivityFaults(
        CARD_SURFACES,
        { ...LIVE_CARD_BULLETS, PRO_FEATURES: [...PRO_FEATURES, "Write API access"] },
        { ...grants, "api.write": { ...grants["api.write"], pro: true } },
      ),
    ).toEqual([]);
    // Anti-vacuity: the rule must be examining something. Exactly ONE card
    // matches the vocabulary today — the Pro card's `officials.auto` bullet —
    // where the deleted Plus card used to match three, so this rule is one
    // reword away from examining nothing and the backstop matters more, not
    // less, than it did.
    expect(
      crossCardExclusivityFaults(
        CARD_SURFACES,
        { ...LIVE_CARD_BULLETS, PRO_FEATURES: ["More of everything"] },
        grants,
      ),
    ).toEqual(["no card matched any differentiator vocabulary — this rule examined nothing"]);
  });

  it("the pass bullet names the division cap of every rung on sale, and no other", async () => {
    // Was "…names both rungs' division caps": the bullet read
    // "10 divisions, 128 entrants each — 20 divisions & 512 entrants on L".
    // With L off sale (2026-09-05) that second half advertised a size with no
    // checkout behind it, so it went.
    const bullets = PASS_FEATURES.join(" | ");
    for (const rung of PASS_KEYS) {
      const divisions = await capFor("divisions.per_competition.max", rung);
      // A whole token. "10 divisions" is also a substring of "110 divisions",
      // so the unit noun does not save the left boundary.
      expect(bullets, `${rung}'s division cap, as a whole number`).toMatch(
        new RegExp(`${wholeNumber(divisions!).source}\\s+divisions`),
      );
    }
    // …and the withdrawn rung's ceiling is not still being sold. Its numbers
    // are the whole reason someone would want it, so they are exactly what must
    // not survive on the card.
    for (const rung of RETIRED_PASS_KEYS) {
      const divisions = await capFor("divisions.per_competition.max", rung);
      const entrants = await capFor("entrants.per_division.max", rung);
      expect(bullets, `${rung}'s division cap is off sale`).not.toMatch(
        new RegExp(`${wholeNumber(divisions!).source}\\s+divisions`),
      );
      expect(bullets, `${rung}'s entrant cap is off sale`).not.toMatch(wholeNumber(entrants!));
      // Anti-vacuity: the two rungs' caps really differ, so "does not quote L"
      // is not satisfied by L and M holding the same number.
      expect(divisions).not.toBe(await capFor("divisions.per_competition.max", "event_pass"));
    }
    expect(RETIRED_PASS_KEYS.length).toBeGreaterThan(0);
  });
});
