// <UpgradeGate>'s three states (spec 2026-07-21 D1, task 17).
//
// The failure being fixed: a community org that has ALREADY BOUGHT the $29
// Event Pass for the competition it is looking at was still offered that same
// pass at every paywall underneath it. The gate inferred the pass CTA from
// usePathname() alone, so "am I in a competition" was the only question it
// could ask; "do we already own this one" was unanswerable.
//
// Task 16 made it answerable: the competition layout resolves
// `competition_passes` once and provides it through CompetitionPassProvider.
// This file pins what the gate does with that answer.
//
//   pass NOT held, liftable feature   → both paths (unchanged)
//   pass HELD, liftable feature       → Pro only; the pass is at its ceiling
//   pass HELD, non-pass feature       → Pro only; "not included in the Event Pass"
//   PAID PLAN, anything               → Pro only; the pass is moot
//   no provider (org-level page)      → exactly as before, no pass wording
//
// The fourth row is task 17's own deferred follow-up. `usePassActive()` answered
// only "does a pass ROW exist", so an org already on a paid plan read false and
// was offered the pass — which for a Pro org is a DOWNGRADE, not a redundant
// sale: Pro's matrix is a superset of the pass's at every key the pass lifts.
// The layout now carries the resolved plan alongside the pass row and the gate
// reads one union.
//
// Rendered through react-dom/server, like competition-pass-provider.test.tsx:
// the suite runs in the node environment and the gate has no effects.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { PlanBadge } from "@/components/plan-badge";
import type { ComponentProps, ReactNode } from "react";
import type { ViewerPlan } from "@/lib/viewer-plan";
import { CompetitionPassProvider } from "@/components/competition-pass-provider";
import { PASS_FEATURES, UpgradeGate } from "@/components/upgrade-gate";
import { PASS_ABOVE_PRO_KEYS } from "@/lib/pass-comparison";
import { formatMinor, passPrice, proPrice, type Currency, type PassKey } from "@/lib/currency";
import { lowestPassRung, passActiveLabel } from "@/lib/pass-ladder";
import { passLine, passLineText, type PassLine } from "@/lib/event-pass-dates";
// Type-only: `@/lib/entitlements` is a server module, and this file renders
// client components. The value side of it must never reach this bundle.
import type { PassLockReason } from "@/lib/entitlements";
import { DictProvider } from "@/components/i18n/dict-provider";
import { plural, t } from "@/lib/i18n-runtime";
import { featureReason } from "@/lib/feature-copy";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import { PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import type { Dict } from "@/lib/i18n-constants";
import { PRO_FIRST_PAYMENT_AT_50 } from "@/lib/__tests__/_pro-sale-literals";

// usePathname is the gate's only other input; a module-level handle lets each
// case place the gate on a different route.
let pathname: string | null = "/o/riverside/c/summer-league/d/new";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

/** The pill a staff-granted key wears (plan limits PR 5): the dictionary's own word, never typed here. */
const STAFF_BADGE_LABEL = (uiEn as Record<string, string>)["upgrade.badge.onRequest"]!;

const PASS_PRICE = formatMinor(passPrice("usd", "event_pass"), "usd"); // "$29"
// What a two-rung product may be quoted at on a surface offering no choice.
const FLOOR_USD = formatMinor(lowestPassRung("usd").amountMinor, "usd"); // "$29"
const FLOOR_GBP = formatMinor(lowestPassRung("gbp").amountMinor, "gbp"); // "£25"

/** A key the pass lifts, and one it can never lift.
 *
 *  `NOT_LIFTABLE` has now rotted TWICE, both times the same way — the matrix
 *  moved and a key chosen as "the pass never covers this" became one the pass
 *  covers, turning every assertion below into a claim about the opposite case:
 *
 *    `scheduling.multi_division`  until V353 (#382) put it on the pass column
 *    `officials.auto`             until V393 (v18 W2) did the same
 *
 *  `api.access` is a Pro key with NO `event_pass` row at all, so no pass overlay
 *  can reach it. The `expect` below is the alarm rather than a comment: if a
 *  future matrix lifts it too, this file says so in one line instead of three
 *  cases each failing on a copy string. `upgrade-gate-pass-features.test.ts`
 *  derives the real lifted set from the live matrix and reds if PASS_FEATURES
 *  itself drifts. */
const LIFTABLE = "divisions.per_competition.max";
const NOT_LIFTABLE = "api.access";

/**
 * `<UpgradeGate>` with `viewerPlan` defaulted to "community".
 *
 * Every case in this file predates the prop (v18 W3-B) and each one meant "a
 * community org" — that is what they all assert. Defaulting here rather than
 * repeating the same literal ~40 times keeps those assertions readable, and a
 * case that cares passes its own value.
 *
 * NOT a weakening of the required prop: the prop exists so `tsc` enumerates
 * every PRODUCTION paywall, and a test file is not one. The rule that a real
 * call site must state its answer is pinned separately, by
 * `viewer-plan-coverage.test.ts`.
 */
type GateProps = Omit<ComponentProps<typeof UpgradeGate>, "viewerPlan"> & {
  viewerPlan?: ViewerPlan;
};
const Gate = (props: GateProps) => <UpgradeGate viewerPlan="community" {...props} />;

// The CTA carries `?feature=<key>`: the upgrade page keys its ceiling state off
// that param, the gate is the only place that knows which key was refused, and
// without it the page falls back to the generic owned card. Asserted WITH the
// query rather than relaxed to a prefix — a bare `/upgrade` would satisfy a
// prefix match and silently lose the ceiling state again.
const UPGRADE_HREF = `/o/riverside/c/summer-league/upgrade?feature=${LIFTABLE}`;

/**
 * Render the gate with the competition layout's two facts.
 *
 * `provider` defaults to "a provider is mounted iff one of the facts is set",
 * which keeps every pre-existing call site meaning what it meant. Pass it
 * explicitly for the control arm: a community org with no pass IS inside a
 * competition, and must still see the $29 path.
 */
function render(
  node: ReactNode,
  {
    passKey = null,
    paidPlan = false,
    currency = "usd",
    lockReason = null,
    line = null,
    passAbovePro = false,
    proSalePercent = null,
    provider = passKey !== null || paidPlan || lockReason !== null || proSalePercent !== null,
  }: {
    passKey?: PassKey | null;
    paidPlan?: boolean;
    currency?: Currency;
    lockReason?: PassLockReason | null;
    line?: PassLine | null;
    passAbovePro?: boolean;
    proSalePercent?: number | null;
    provider?: boolean;
  } = {},
) {
  return renderToStaticMarkup(
    provider ? (
      <CompetitionPassProvider
        passKey={passKey}
        paidPlan={paidPlan}
        currency={currency}
        lockReason={lockReason}
        passLine={line}
        passAbovePro={passAbovePro}
        proSale={proSalePercent === null ? null : { percent: proSalePercent, months: 1 }}
      >
        {node}
      </CompetitionPassProvider>
    ) : (
      node
    ),
  );
}

describe("UpgradeGate — pass not held (unchanged behaviour)", () => {
  it("offers both paths for a liftable feature inside a competition", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />);
    expect(html).toContain("data-pass-gate");
    expect(html).toContain(`href="${UPGRADE_HREF}"`);
    expect(html).toContain(PASS_PRICE);
    expect(html).toContain("/settings/billing");
  });

  it("says nothing about an owned pass", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />);
    expect(html).not.toContain("data-pass-owned");
  });

  it("stays Pro-only on an org-level page, with no provider above it", () => {
    // The regression that matters most: usePassActive() defaults to false, so
    // /o/[orgSlug]/settings/billing must render exactly what it renders today.
    pathname = "/o/riverside/settings/billing";
    const html = render(<Gate feature={LIFTABLE} />);
    expect(html).not.toContain("data-pass-gate");
    expect(html).not.toContain("data-pass-owned");
    expect(html).toContain("See plans &amp; upgrade");
  });
});

// Review I1 (plan 2026-12-06 Task C2b, fix rounds 1 and 2). The offer card's small print said "The Event Pass upgrades this competition for its
// lifetime", hard-coded English and false since C2; every copy guard stayed green because none reads TSX text. It is now a dictionary
// sentence in four languages, built from the window constant. Round 2 (the owner's ruling): ONE sentence, true before and after play, that
// says nothing about when the days start; the buy page, one tap further, words that by asking the database whether anything has been played.
describe("UpgradeGate - how long the pass lasts, on the offer card", () => {
  const LOCALIZED = [
    ["en", uiEn, /first match|when you buy|already been played/i],
    ["es", uiEs, /primer partido|al comprar|ya se han jugado/i],
    ["fr", uiFr, /premier match|à l.achat|déjà été joués/i],
    ["nl", uiNl, /eerste wedstrijd|bij aankoop|al wedstrijden gespeeld/i],
  ] as const;
  const note = (lang: string, dict: unknown) => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = renderToStaticMarkup(
      <DictProvider dict={dict as Dict} locale={lang as "en"}>
        <CompetitionPassProvider passKey={null}>
          <Gate feature={LIFTABLE} />
        </CompetitionPassProvider>
      </DictProvider>,
    );
    const m = /<p[^>]*data-pass-gate-note[^>]*>([^<]*)<\/p>/.exec(html);
    expect(m, `${lang}: the offer card carries its note`).not.toBeNull();
    return m![1]!.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
  };

  it("English: the window, then Pro, and nothing about when the days start", () => {
    expect(note("en", uiEn)).toBe(
      `The Event Pass upgrades this competition for ${PASS_WINDOW_DAYS} days. Pro covers every competition in your organization.`,
    );
  });

  it("every language: the window's figure is the constant, no placeholder is left, and nothing says lifetime or when the days start", () => {
    let checked = 0;
    for (const [lang, dict, startWords] of LOCALIZED) {
      const text = note(lang, dict);
      // The language's own words for that many days, from its own dictionary's plural forms: "30 días", "30 jours", "30 dagen".
      expect(text, `${lang}: the figure comes from PASS_WINDOW_DAYS, in this language`).toContain(
        plural(dict as Dict, "pass.span.days", PASS_WINDOW_DAYS, lang as "en"),
      );
      expect(text, `${lang}: no placeholder left`).not.toMatch(/[{}]/);
      expect(text, `${lang}`).not.toMatch(/lifetime|vie\b|vida|levensduur/i);
      // True before and after play: it must not say the days start at the first match (untrue for a buyer after play) or at the purchase.
      expect(text, `${lang}: says nothing about when the days start`).not.toMatch(startWords);
      checked += 1;
    }
    expect(checked, "anti-vacuity: every language").toBe(LOCALIZED.length);
  });

  it("the note leaves the card with no provider's say: outside a competition the card does not exist", () => {
    pathname = "/o/riverside/settings/billing";
    expect(render(<Gate feature={LIFTABLE} />)).not.toContain("data-pass-gate-note");
  });
});

// v17 #294. This card is the paywall AND the main inbound link to the upgrade
// page. It once quoted one rung's price flat, as though that were the price of the product — and it quoted it in hardcoded usd to
// every reader on earth.
describe("UpgradeGate — the pass price it quotes", () => {
  it("quotes the ladder's floor as a 'from' price, not one rung as the price", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, { passKey: null, provider: true });
    const cta = html.slice(html.indexOf("data-pass-cta"));
    expect(cta).toContain(FLOOR_USD);
    // The word matters as much as the number: without it the card states a
    // single price for a product that sells at two, which is the mis-sale.
    expect(cta).toMatch(/from/i);
  });

  it("prices in the currency the org is CHARGED in, not in hardcoded usd", () => {
    // `preferredCurrency` is a server resolution and this is a client island,
    // so the layout hands it down through the pass provider. Before that this
    // line read `passPrice("usd", …)` — a £-paying organiser was quoted $29
    // for a pass Stripe would charge them £25 for.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, {
      passKey: null,
      provider: true,
      currency: "gbp",
    });
    expect(html).toContain(FLOOR_GBP);
    expect(html).not.toContain(FLOOR_USD);
  });

  it("prices the Pro path in that same currency", () => {
    // One card, one currency. A pass in £ beside "Go Pro — $19/mo" is worse
    // than the hardcoded usd it replaced.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, {
      passKey: null,
      provider: true,
      currency: "gbp",
    });
    expect(html).not.toContain("$");
    expect(html).toContain("£");
  });

  it("still quotes usd on an org-level page, where no provider resolves one", () => {
    // The pass CTA cannot render without a competition, but the Pro price on
    // the paid-plan/owned cards can — and outside a provider that must be
    // exactly what it has always been.
    pathname = "/o/riverside/settings/billing";
    const html = render(<Gate feature={LIFTABLE} />);
    expect(html).not.toContain("£");
  });
});

describe("UpgradeGate — pass held (D1: never re-sell a pass the org holds)", () => {
  it("drops the $29 CTA at the pass's own ceiling", () => {
    // divisions.per_competition.max IS lifted by the pass (2 → 10). Seeing
    // this gate with a pass active means all 10 are used: another $29 buys
    // nothing, and Pro is the only real answer.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, { passKey: "event_pass" });
    expect(html).not.toContain(UPGRADE_HREF);
    expect(html).not.toContain(PASS_PRICE);
    expect(html).not.toContain("data-pass-gate");
    expect(html).toContain("data-pass-owned");
    expect(html).toContain("/settings/billing");
    // The footnote names what Pro covers, and that is the whole of it (design 2026-12-06, Q1: a pass does not count toward Pro).
    expect(html).toContain(">Pro covers every competition in your organization.</p>");
  });

  it("names the rung that is held, on the card that explains its ceiling", () => {
    // v17 #294. This card's whole argument is "you've used everything the Event Pass includes here"; the label it shows is the
    // dictionary's own for the held rung (`passActiveLabel`), and carries no un-substituted placeholder.
    pathname = "/o/riverside/c/summer-league/d/new";
    const dict = uiEn as unknown as Dict;

    const html = render(<Gate feature={LIFTABLE} />, { passKey: "event_pass" });
    expect(html).toContain(passActiveLabel(dict, "event_pass"));
    expect(html).not.toContain("{rung}");
  });

  it("still has an exemplar the pass genuinely cannot lift", () => {
    // Guards the two constants above, which have rotted twice (V353, V393).
    expect(PASS_FEATURES.has(LIFTABLE)).toBe(true);
    expect(PASS_FEATURES.has(NOT_LIFTABLE)).toBe(false);
  });

  it("says the feature is not on the pass when the pass could never lift it", () => {
    pathname = "/o/riverside/c/summer-league/schedule";
    const html = render(<Gate feature={NOT_LIFTABLE} />, { passKey: "event_pass" });
    expect(html).toContain("data-pass-owned");
    expect(html).toMatch(/not included in the Event Pass/i);
    expect(html).not.toContain(PASS_PRICE);
  });

  it("distinguishes the ceiling from a feature the pass never covered", () => {
    // Both are Pro-only cards; the two must not collapse into one message.
    // "You've used everything the pass gives" and "the pass never gave this"
    // are different sales conversations.
    pathname = "/o/riverside/c/summer-league/d/new";
    const ceiling = render(<Gate feature={LIFTABLE} />, { passKey: "event_pass" });
    const outside = render(<Gate feature={NOT_LIFTABLE} />, { passKey: "event_pass" });
    expect(ceiling).toMatch(/used everything the Event Pass includes/i);
    expect(ceiling).not.toMatch(/not included in the Event Pass/i);
    expect(outside).toMatch(/not included in the Event Pass/i);
    expect(outside).not.toMatch(/used everything the Event Pass includes/i);
  });

  it("never re-sells the pass for ANY key the pass lifts", () => {
    // The set is derived from the live matrix by
    // upgrade-gate-pass-features.test.ts, so a key added there is covered here
    // automatically — no second hand-written list to drift.
    pathname = "/o/riverside/c/summer-league/d/new";
    for (const feature of PASS_FEATURES) {
      const html = render(<Gate feature={feature} />, { passKey: "event_pass" });
      expect(html, feature).not.toContain(UPGRADE_HREF);
      expect(html, feature).not.toContain("data-pass-cta");
    }
  });

  it("offers Contact-us, not a price, for a key above Pro", () => {
    // A pass holder can hit a staff-granted gate inside the competition they
    // paid for — write API keys (entitlements v18: officials.auto moved to
    // plain Pro, so api.write is the above-Pro example now). The card
    // carries the staff badge, so a priced "Go Pro" button underneath it
    // would send them to buy the wrong (nonexistent) thing — it must be the
    // Contact-us link instead: the contact page, topic "other" (every key but
    // the organisation cap).
    pathname = "/o/riverside/c/summer-league/d/main";
    const dict = uiEn as unknown as Dict;
    const html = render(<Gate feature="api.write" />, { passKey: "event_pass" });
    expect(html).toContain('href="/contact?topic=other"');
    expect(html).not.toContain("mailto:");
    expect(html).toContain(t(dict, "upgrade.contactUs"));
    expect(html).not.toMatch(/Go Pro —/);
    expect(html).not.toContain("Go Pro Plus");
  });

  it("sends the compact pill to billing, not to a second checkout", () => {
    // The toolbar pill is one link with no room for two paths; with a pass
    // held it must not be the $29 one.
    pathname = "/o/riverside/c/summer-league/d/main/schedule";
    const html = render(<Gate feature={LIFTABLE} compact />, { passKey: "event_pass" });
    expect(html).not.toContain(UPGRADE_HREF);
    expect(html).toContain('href="/settings/billing"');
  });

  it("honours an explicit href for the Pro path", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} href="/settings/billing#plans" />, {
      passKey: "event_pass",
    });
    expect(html).toContain('href="/settings/billing#plans"');
  });
});

describe("UpgradeGate — pass ended (v17 gap #301: a locked pass is not 'active')", () => {
  // The row still exists, so `usePassActive()` is true and every pre-#301
  // surface read that as "the pass is on". The resolver disagrees: once
  // `passLockReason` returns a reason, org_has_feature has already dropped back
  // to Community caps for this competition. This gate was therefore telling a
  // blocked org that its pass was ACTIVE and that it had "used everything the
  // Event Pass includes here" — two false statements about money, on the one
  // screen where the org is deciding whether to spend more.
  const dictEn = uiEn as unknown as Dict;
  // A pass that is held and over reads `expired` and nothing else: `passLockReason` answers terminal only where there is no pass.
  const ENDED_LINE = passLine({ dict: dictEn, locale: "en", tz: "UTC", status: { kind: "ended", endedAt: new Date("2027-01-11T10:05:00.000Z") }, now: new Date("2027-02-01T00:00:00.000Z") })!;
  const ended = (line: PassLine | null = null) => ({ passKey: "event_pass" as PassKey, lockReason: "expired" as PassLockReason, line });

  it("does not say the pass is active, or that everything on it was used up", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, ended());
    expect(html).not.toContain(passActiveLabel(dictEn, "event_pass"));
    expect(html).not.toMatch(/used everything the Event Pass includes/i);
    expect(html).toContain("data-pass-ended");
    expect(html).not.toContain("data-pass-owned");
  });

  it("never re-offers the pass once ended, same as held", () => {
    // Decision #248 Q4: one pass per competition, forever. There is no second
    // sale to make here, so a price or a checkout link would be an offer the
    // product cannot honour.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, ended());
    expect(html).not.toContain(UPGRADE_HREF);
    expect(html).not.toContain(PASS_PRICE);
    expect(html).not.toContain(FLOOR_USD);
    expect(html).not.toContain("data-pass-gate");
    expect(html).not.toContain("data-pass-cta");
  });

  it("still sends the reader to Pro — the only real path left", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, ended());
    expect(html).toContain("/settings/billing");
  });

  it("says, in the pass's own ended line, that nothing is deleted, when it ended and that the plan's limits apply again", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, ended(ENDED_LINE));
    expect(html).toContain("Nothing is deleted. The pass ended on 11 Jan 2027, so your plan’s limits apply again.");
    // Control: the sentence is the one the layout supplied, not one the card carries itself.
    const none = render(<Gate feature={LIFTABLE} />, ended(null));
    expect(none).toContain("data-pass-ended");
    expect(none).not.toContain("Nothing is deleted");
  });

  it("does not wear the console's 'this is on' eyebrow", () => {
    // .app-eyebrow is the floodlit lime-tick treatment the pass-HELD card
    // earns. On this card it would contradict the sentence beneath it, and a
    // reader scanning for state reads the badge before the prose.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, ended());
    expect(html).not.toContain("app-eyebrow");
  });

  it("marks the compact pill too, without changing its state-agnostic copy", () => {
    pathname = "/o/riverside/c/summer-league/d/main/schedule";
    const html = render(<Gate feature={LIFTABLE} compact />, ended());
    expect(html).toContain("data-pass-ended");
    expect(html).toContain('href="/settings/billing"');
    expect(html).not.toContain(UPGRADE_HREF);
  });

  it("says the same for a feature the pass never lifted", () => {
    // The ended card explains the PASS's state, not the feature's, so it does
    // not branch on liftability the way the owned card does.
    pathname = "/o/riverside/c/summer-league/schedule";
    const html = render(<Gate feature={NOT_LIFTABLE} />, ended(ENDED_LINE));
    expect(html).toContain("data-pass-ended");
    expect(html).toContain(passLineText(ENDED_LINE));
  });

  it("paid_plan still beats an ended pass", () => {
    // usePassGateState decides precedence once. A paid org's gate was closed by
    // its PLAN, so explaining it with a dead pass would name the wrong limit.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, {
      passKey: "event_pass",
      paidPlan: true,
      lockReason: "terminal",
    });
    expect(html).not.toContain("data-pass-ended");
    expect(html).not.toContain("data-pass-owned");
    // W3-B: the paid arm now renders the beyond-plan card. It used to render
    // "See plans & upgrade →" — a link to a picker holding the plan this org
    // is already paying for.
    expect(html).toContain("data-beyond-plan");
    expect(html).not.toContain("See plans &amp; upgrade");
  });

  it("does not invent an ended pass when a lock reason arrives with no pass row", () => {
    // REWRITTEN for #376, and the half that survives is the half that was
    // always right: the provider checks `passKey` before `lockReason`, so a
    // lock on a competition that never held a pass must never render the ended
    // card — there is no purchase to report as stopped.
    //
    // What it asserted BEFORE — that such an org "must still be offered the
    // pass it can genuinely buy" — was true only while the layout could not
    // judge the lock without a pass row. Since #376 it judges every
    // competition, and this org genuinely CANNOT buy: the same
    // `passLockReason` verdict makes `POST /api/billing/pass-checkout` answer
    // 410 Gone. The old assertion was pinning a live CTA to a dead checkout.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, { lockReason: "terminal" });
    expect(html).not.toContain("data-pass-ended");
    expect(html).not.toContain("data-pass-owned");
    expect(html).not.toContain("data-pass-gate");
    expect(html).not.toContain("data-pass-cta");
    expect(html).not.toContain(UPGRADE_HREF);
    expect(html).not.toContain(FLOOR_USD);
  });

  it("quotes the Pro price in the org's own currency, not hardcoded usd", () => {
    // Same rule #294 established for the cards either side of this one: every
    // amount on a card uses the currency the org is actually charged in.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, {
      ...ended(),
      currency: "gbp",
    });
    expect(html).toContain(formatMinor(proPrice("monthly", "gbp"), "gbp"));
    expect(html).not.toContain(formatMinor(proPrice("monthly", "usd"), "usd"));
  });
});

describe("UpgradeGate — competition closed to passes (#376: past the line, never bought)", () => {
  // The fourth gate state, and the one this paywall had no branch for. Until
  // #376 the layout could only judge the lock for a competition that HELD a
  // pass, so a community org inside a finished competition read `none` and was
  // shown the $29 path — a checkout that answers 410 Gone. With the lock now
  // judged from the competition, that org reads `closed`, and the card has to
  // say the true thing instead of falling through to the generic Pro card,
  // which explains nothing about why the pass it was just offered has gone.
  const dictEn = uiEn as unknown as Dict;
  // A competition with no pass is closed to one for exactly one reason: `passLockReason` answers terminal where there is no pass.
  const closed = (reason: PassLockReason) => ({ passKey: null, lockReason: reason });
  const ENDED_LINE = passLine({ dict: dictEn, locale: "en", tz: "UTC", status: { kind: "ended", endedAt: new Date("2027-01-11T10:05:00.000Z") }, now: new Date("2027-02-01T00:00:00.000Z") })!;

  it("offers no pass at any price, and does not claim one ended", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, closed("terminal"));
    expect(html).toContain('data-pass-closed-gate="');
    expect(html).not.toContain("data-pass-cta");
    expect(html).not.toContain("data-pass-gate");
    expect(html).not.toContain(UPGRADE_HREF);
    expect(html).not.toContain(PASS_PRICE);
    expect(html).not.toContain(FLOOR_USD);
    expect(html).not.toContain("data-pass-ended");
    expect(html).not.toContain("data-pass-owned");
  });

  it("uses the never-bought sentence, not the line about a purchase that ended", () => {
    // The ended line talks about a pass that ran out ("The pass ended on …"), a claim about money this org never spent. The closed card
    // reads its sentence from the dictionary, so a hardcoded literal, a typo'd key and a reworded string all fail here; and a line the
    // layout would never supply to a competition with no pass is not drawn even if one arrives.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, { ...closed("terminal"), line: ENDED_LINE });
    expect(html).toContain(t(dictEn, "upgrade.closed.reasonTerminal"));
    expect(html).not.toContain("The pass ended on");
  });

  it("still sends the reader to Pro — the only path that is actually open", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, closed("terminal"));
    expect(html).toContain("/settings/billing");
  });

  it("does not wear the console's 'this is on' eyebrow", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    expect(render(<Gate feature={LIFTABLE} />, closed("terminal"))).not.toContain(
      "app-eyebrow",
    );
  });

  it("marks the compact pill and sends it to billing, not to a dead checkout", () => {
    pathname = "/o/riverside/c/summer-league/d/main/schedule";
    const html = render(<Gate feature={LIFTABLE} compact />, closed("terminal"));
    expect(html).toContain('data-pass-closed-gate="terminal"');
    expect(html).toContain('href="/settings/billing"');
    expect(html).not.toContain(UPGRADE_HREF);
  });

  it("says the same for a feature the pass could never have lifted", () => {
    // The card explains the COMPETITION's state, not the feature's, so it does
    // not branch on liftability the way the pass-owned card does.
    pathname = "/o/riverside/c/summer-league/schedule";
    const html = render(<Gate feature={NOT_LIFTABLE} />, closed("terminal"));
    expect(html).toContain('data-pass-closed-gate="');
    expect(html).toContain(t(dictEn, "upgrade.closed.reasonTerminal"));
  });

  it("is beaten by a paid plan, which closed the gate for a different reason", () => {
    // usePassGateState decides precedence once: a paid org's block is its
    // PLAN's, and explaining it with the competition's lifecycle would name the
    // wrong limit entirely.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, {
      paidPlan: true,
      lockReason: "terminal",
    });
    expect(html).not.toContain("data-pass-closed-gate");
    expect(html).toContain("data-beyond-plan");
    expect(html).not.toContain("See plans &amp; upgrade");
  });

  it("leaves a competition still inside the line offering the pass", () => {
    // The control arm. Without it every assertion above would pass on a gate
    // that had simply stopped offering the pass anywhere.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, { provider: true });
    expect(html).not.toContain("data-pass-closed-gate");
    expect(html).toContain("data-pass-gate");
    expect(html).toContain(`href="${UPGRADE_HREF}"`);
  });
});

describe("UpgradeGate — paid plan (D1: any paid plan → Pro path only)", () => {
  // Every key the pass lifts is one a paid plan lifts FURTHER — that is why
  // lib/entitlements.ts applies the pass arm only when the resolved plan is
  // community. Selling the pass to a paid org therefore sells strictly less
  // than they hold: 64 entrants against Pro's 256.
  // (scheduling.ai.runs_per_division.max used to be a second such row — 10 AI
  // runs per division against Pro's 20 — retired in v17 Phase 2 Task 5, V322:
  // the credit wallet meters runs on every tier now, not a plan-graded count.)
  const DOWNGRADE_KEYS = [
    "entrants.per_division.max",
  ];

  it("drops the $29 path for a paid org that hits a liftable ceiling", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, { paidPlan: true });
    expect(html).not.toContain(UPGRADE_HREF);
    expect(html).not.toContain(PASS_PRICE);
    expect(html).not.toContain("data-pass-gate");
    expect(html).not.toContain("data-pass-cta");
    // …and does not answer "Go Pro" to an org already on Pro (W3-B). This is
    // the dead end a pass that adds nothing over the plan leaves: there is no
    // self-serve route left, so the only honest next step is a conversation.
    expect(html).toContain("data-beyond-plan");
    expect(html).not.toContain("See plans &amp; upgrade");
    expect(html).toContain('href="/contact?topic=other"');
    // The SENTENCE, not just the container: a card carrying the right
    // attribute over a missing dictionary key renders a lock icon, a reason
    // and a button with nothing between them, and every assertion above
    // passes on it. Read through `t` so a reworded string moves this with it.
    expect(html).toContain(t(uiEn as unknown as Dict, "upgrade.beyondPlan.body"));
    // No tier badge on the card either, for the same reason as the pill:
    // "Pro ✦" over a reader on Pro names the thing being sold. Rendered from
    // the component so a relabelled badge moves this with it.
    expect(html).not.toContain(renderToStaticMarkup(<PlanBadge feature={LIFTABLE} />));
  });

  it("never offers a pass that grants LESS than the plan already held", () => {
    // The two rows from the live matrix where the pass is a strict downgrade.
    pathname = "/o/riverside/c/summer-league/d/main";
    for (const feature of DOWNGRADE_KEYS) {
      expect(PASS_FEATURES.has(feature), feature).toBe(true);
      const html = render(<Gate feature={feature} />, { paidPlan: true });
      expect(html, feature).not.toContain(UPGRADE_HREF);
      expect(html, feature).not.toContain(PASS_PRICE);
    }
  });

  it("suppresses the pass for EVERY key the pass lifts", () => {
    // Derived from the live matrix by upgrade-gate-pass-features.test.ts, so a
    // key added there is covered here with no second list to drift.
    pathname = "/o/riverside/c/summer-league/d/new";
    for (const feature of PASS_FEATURES) {
      const html = render(<Gate feature={feature} />, { paidPlan: true });
      expect(html, feature).not.toContain(UPGRADE_HREF);
      expect(html, feature).not.toContain("data-pass-cta");
    }
  });

  it("does not tell a paid org it holds an Event Pass", () => {
    // The pass-owned card explains a block by the PASS's ceiling. A paid org
    // was blocked by its PLAN and may never have bought a pass at all.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, { paidPlan: true });
    expect(html).not.toContain("data-pass-owned");
    expect(html).not.toMatch(/Event Pass/i);
  });

  it("reaches the SAME card at org level once the call site states the plan", () => {
    // The history of this one test is the history of the whole change.
    //
    // It first asserted `inComp === orgLevel` byte for byte, under the heading
    // "no new state was invented". W3-B's first half invented exactly that
    // state on purpose, and this became an assertion that the two DIFFER —
    // with the org-level arm named as the known gap, because outside a
    // competition there is no CompetitionPassProvider and `usePassGateState()`
    // answers "none", indistinguishable from a community org.
    //
    // The `viewerPlan` prop closes it, and the two cards are identical again
    // for the opposite reason to the original: not because the paid state was
    // never distinguished, but because the gate can now recognise it from
    // EITHER signal. That is what the required prop bought, and asserting the
    // equality is how a call site that silently stopped passing a real plan
    // would show up here.
    pathname = "/o/riverside/c/summer-league/d/new";
    const inComp = render(<Gate feature={LIFTABLE} />, { paidPlan: true });
    pathname = "/o/riverside/settings/billing";
    const orgLevel = render(<Gate feature={LIFTABLE} viewerPlan="pro" />);

    expect(inComp).toBe(orgLevel);
    expect(orgLevel).toContain("data-beyond-plan");
    expect(orgLevel).toContain('href="/contact?topic=other"');
    expect(orgLevel).not.toContain("See plans &amp; upgrade");
  });

  it("still offers the plan at org level to an org that is NOT paying", () => {
    // The control the equality above needs. Without it "the org-level card is
    // the beyond-plan card" is satisfied by a gate that renders it for
    // everybody, which would withdraw the upsell from every community org on
    // every org-level page — a strictly worse defect than the one being fixed.
    pathname = "/o/riverside/settings/billing";
    const html = render(<Gate feature={LIFTABLE} viewerPlan="community" />);
    expect(html).not.toContain("data-beyond-plan");
    expect(html).toContain("See plans &amp; upgrade");
  });

  it("degrades 'unknown' to the pre-prop behaviour, and NOT to silence", () => {
    // app/directory, app/clubs/[id] and app/import render paywalls with no
    // organization in server scope, so "unknown" is what they can honestly
    // say. It must behave exactly as this gate did before the prop existed:
    // offer the plan. The failure to avoid is the other direction — treating
    // "I don't know" as "they're covered" would silently remove the upsell
    // from three whole route trees and look like nothing at all.
    pathname = "/directory";
    const html = render(<Gate feature={LIFTABLE} viewerPlan="unknown" />);
    expect(html).not.toContain("data-beyond-plan");
    expect(html).toContain("See plans &amp; upgrade");
  });

  it("lets the competition's own signal answer even when the route cannot", () => {
    // "unknown" is not an override — it contributes nothing and falls through
    // to the pass gate state, which the competition layout resolved on the
    // server. A route that cannot name the plan still gets the right card
    // inside a competition.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} viewerPlan="unknown" />, { paidPlan: true });
    expect(html).toContain("data-beyond-plan");
  });

  it("sends the compact pill to the conversation, not to the $29 checkout OR to billing", () => {
    // Billing was the OLD destination and is no better than the checkout for
    // this reader: it is the page that lists the plan they hold. The pill has
    // no room to explain, so its href is the whole message.
    pathname = "/o/riverside/c/summer-league/d/main/schedule";
    const html = render(<Gate feature={LIFTABLE} compact />, { paidPlan: true });
    expect(html).not.toContain(UPGRADE_HREF);
    expect(html).not.toContain('href="/settings/billing"');
    expect(html).toContain('href="/contact?topic=other"');
    expect(html).toContain("data-beyond-plan");
    expect(html).not.toContain("data-pass-owned");
    // …and no tier badge. <PlanBadge> names the tier the FEATURE belongs to —
    // "Pro ✦" — which above a reader already on Pro reads as the thing being
    // sold. Rendered from the component itself rather than typed here, so a
    // relabelled badge moves this assertion with it; a mutation sweep found
    // this the one part of the card no test could see.
    expect(html).not.toContain(renderToStaticMarkup(<PlanBadge feature={LIFTABLE} />));
  });

  it("keeps the compact pill pointed at billing for an org that is NOT paying", () => {
    // The control arm for the test above. Without it, "the pill does not link
    // to billing" is satisfied by a pill that links nowhere useful in any
    // state, and the change would read as green while breaking every community
    // org's route to the plan picker.
    pathname = "/o/riverside/c/summer-league/d/main/schedule";
    const html = render(<Gate feature={NOT_LIFTABLE} compact />, { provider: true });
    expect(html).toContain('href="/settings/billing"');
    expect(html).not.toContain("data-beyond-plan");
    expect(html).not.toContain('href="/contact?topic=');
    // The badge's POSITIVE pair. Without it "the paid pill has no badge" is
    // satisfied by a badge that renders for nobody, which would strip every
    // community org of the tier signal the pill exists to give.
    expect(html).toContain(renderToStaticMarkup(<PlanBadge feature={NOT_LIFTABLE} />));
  });

  it("beats a pass row the org still holds", () => {
    // A community org can buy a pass and then upgrade; the row survives. Under
    // a paid plan lib/entitlements.ts stops consulting the pass entirely, so a
    // gate firing here is the PLAN's ceiling and the pass explains nothing.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, {
      passKey: "event_pass",
      paidPlan: true,
    });
    expect(html).not.toContain("data-pass-owned");
    expect(html).not.toContain(PASS_PRICE);
    expect(html).not.toMatch(/used everything the Event Pass includes/i);
  });

  it("still offers the $29 path to a community org in the same competition", () => {
    // The control arm. Without it every assertion above would pass on a gate
    // that had simply stopped rendering the pass CTA anywhere.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, {
      provider: true,
      paidPlan: false,
    });
    expect(html).toContain("data-pass-gate");
    expect(html).toContain(`href="${UPGRADE_HREF}"`);
    expect(html).toContain(PASS_PRICE);
  });

  it("leaves the pass-held card untouched for a community org", () => {
    // The other control arm: task 17's state must survive this change.
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={LIFTABLE} />, { passKey: "event_pass" });
    expect(html).toContain("data-pass-owned");
    expect(html).toMatch(/used everything the Event Pass includes/i);
    expect(html).not.toContain(PASS_PRICE);
  });
});

describe("UpgradeGate — the pass CTA still appears where it should", () => {
  it("is absent on /c/new, which is not a competition yet", () => {
    pathname = "/o/riverside/c/new";
    const html = render(<Gate feature={LIFTABLE} />);
    expect(html).not.toContain("data-pass-cta");
  });

  it("is absent for a feature the pass does not lift", () => {
    pathname = "/o/riverside/c/summer-league/schedule";
    const html = render(<Gate feature={NOT_LIFTABLE} />);
    expect(html).not.toContain("data-pass-cta");
    expect(html).not.toContain("data-pass-owned");
  });
});

// Bug fix (2026-08-18): a "formats.double_elim" gate on a Page playoff
// template read "Double-elimination brackets are a Pro format." — wrong
// format name for the same shared entitlement (feature-copy.ts's
// doubleElimFormatReason). The gate itself always derived its sentence from
// `featureReason(feature)` alone, with no way for a caller who already knows
// the actual gated STAGE KIND (template-gallery.tsx) to say so — this `reason`
// override is that seam.
describe("UpgradeGate — reason override", () => {
  it("uses the passed reason instead of featureReason(feature) when given one", () => {
    pathname = "/o/riverside/settings/billing";
    const html = render(
      <Gate feature="formats.double_elim" reason="Page playoffs are a Pro format." />,
    );
    expect(html).toContain("Page playoffs are a Pro format.");
    expect(html).not.toMatch(/double-elimination/i);
  });

  it("falls back to featureReason(feature) when no override is passed (every pre-existing call site)", () => {
    pathname = "/o/riverside/settings/billing";
    const html = render(<Gate feature="formats.double_elim" />);
    // Derived from the live map, not typed here — W3 fix round 2 reworded
    // this entry (community grants `formats.double_elim` too, so "a Pro
    // format" was false); pinning the STRING would have made this test the
    // thing standing in the way of that correction.
    expect(html).toContain(featureReason("formats.double_elim"));
  });
});

// Streaming R1 Task 14b (V426, owner 2026-09-29: "no enterprise, even community can do livestreaming"). Both streaming
// keys are granted by EVERY plan, so a streaming gate is reachable only through a staff override set to false — and no
// copy it renders may name Enterprise. Swept over both keys, every viewer plan, and both arms (compact pill, full card),
// inside a competition and at org level: the pill is what the Phone tab renders, the card is what a future caller would.
describe("UpgradeGate — the streaming gates never name Enterprise (V426)", () => {
  it("renders no 'Enterprise' for streaming.overlay or streaming.relay, on any viewer plan, compact or card", () => {
    const plans: ViewerPlan[] = ["community", "pro"];
    let checked = 0;
    for (const feature of ["streaming.overlay", "streaming.relay"]) {
      for (const viewerPlan of plans) {
        for (const compact of [true, false]) {
          for (const [path, provider] of [["/o/riverside/c/summer-league/d/main", true], ["/o/riverside/settings", false]] as const) {
            pathname = path;
            const html = render(<Gate feature={feature} viewerPlan={viewerPlan} compact={compact} />, { provider, paidPlan: viewerPlan !== "community" && provider });
            const where = `${feature} · ${viewerPlan} · ${compact ? "pill" : "card"} · ${path}`;
            expect(html, where).not.toMatch(/Enterprise/);
            // The positive pair: the gate DID render (its own marker), so "no Enterprise" is not an empty string.
            expect(html, where).toContain(`data-feature="${feature}"`);
            checked++;
          }
        }
      }
    }
    expect(checked).toBe(2 * 2 * 2 * 2);
  });

  // Plan limits PR 5: Enterprise is gone. The two keys no self-serve plan grants (api.write, badge removal) wear the staff badge
  // and offer Contact us — never a price, never the word Enterprise. Both arms (pill, card) and both keys, each with its positive
  // pair (a Pro key beside them is still sold at a price).
  it("the positive control: api.write and dashboard.branding — above every self-serve plan — wear the staff badge, pill and card, and name no plan", () => {
    pathname = "/o/riverside/settings";
    let checked = 0;
    for (const feature of ["api.write", "dashboard.branding"]) {
      for (const compact of [true, false]) {
        const html = render(<Gate feature={feature} compact={compact} />);
        const where = `${feature} · ${compact ? "pill" : "card"}`;
        expect(html, where).toContain(STAFF_BADGE_LABEL);
        expect(html, where).not.toMatch(/Enterprise/);
        expect(html, where).toContain(`data-feature="${feature}"`);
        checked++;
      }
    }
    expect(checked).toBe(2 * 2);
    // The org-level card's way on is Contact us for a staff key (the conversation, never the plan picker), and the plan picker for a
    // Pro key; and the pill likewise. Each arm differs from the other's, so neither passes on the other's value.
    const contactUs = t(uiEn as unknown as Dict, "upgrade.contactUs");
    const staffCard = render(<Gate feature="api.write" />);
    expect(staffCard).toContain(contactUs);
    expect(staffCard).toContain('href="/contact?topic=other"');
    expect(staffCard).not.toContain("See plans &amp; upgrade");
    const proCard = render(<Gate feature={NOT_LIFTABLE} />);
    expect(proCard).toContain("See plans &amp; upgrade");
    expect(proCard).not.toContain(contactUs);
    expect(proCard).not.toContain(STAFF_BADGE_LABEL);
    const staffPill = render(<Gate feature="dashboard.branding" compact />);
    expect(staffPill).toContain(contactUs);
    expect(staffPill).not.toContain("Upgrade →");
    // The pill has no room to explain, so its href is the message: the conversation for a staff key, never the plan picker.
    expect(staffPill).toContain('href="/contact?topic=other"');
    expect(staffPill).not.toContain('href="/settings/billing"');
    expect(staffPill).not.toContain(UPGRADE_HREF);
    const proPill = render(<Gate feature={NOT_LIFTABLE} compact />);
    expect(proPill).toContain("Upgrade →");
    expect(proPill).not.toContain(contactUs);
    // The pair: a Pro key's pill goes to the plan picker and not to the conversation, so neither href passes on the other's.
    expect(proPill).toContain('href="/settings/billing"');
    expect(proPill).not.toContain('href="/contact?topic=');
  });
});

// E1b review m3: the badge's "On request" is a phrase, so it is the reader's language, never a hardcoded English word.
describe("the staff badge speaks the reader's language (E1b review m3)", () => {
  it("renders each locale's own word on a staff key, pill and card, and the English word on none of the other three", () => {
    pathname = "/o/riverside/settings";
    const dicts = { en: uiEn, es: uiEs, fr: uiFr, nl: uiNl } as unknown as Record<"en" | "es" | "fr" | "nl", Dict>;
    const words = Object.fromEntries(Object.entries(dicts).map(([loc, d]) => [loc, t(d, "upgrade.badge.onRequest")])) as Record<string, string>;
    // The differential: four words that are not all one, or the loop below could pass on a badge that ignored the locale.
    expect(new Set(Object.values(words)).size, "the four locales name it four ways").toBe(4);
    let checked = 0;
    for (const [loc, dict] of Object.entries(dicts) as ["en" | "es" | "fr" | "nl", Dict][]) {
      for (const compact of [true, false]) {
        const html = renderToStaticMarkup(
          <DictProvider dict={dict} locale={loc}>
            <Gate feature="api.write" compact={compact} />
          </DictProvider>,
        );
        const where = `${loc} · ${compact ? "pill" : "card"}`;
        expect(html, where).toContain(`${words[loc]} ◆`);
        if (loc !== "en") expect(html, `${where}: no English word`).not.toContain(words.en!);
        checked++;
      }
    }
    expect(checked).toBe(4 * 2);
    // A Pro key's badge is the plan's own name in every locale: unchanged.
    expect(
      renderToStaticMarkup(
        <DictProvider dict={dicts.fr} locale="fr">
          <Gate feature={NOT_LIFTABLE} />
        </DictProvider>,
      ),
    ).toContain("Pro ✦");
  });
});

// Billing-groups fixes Task 6b (owner 2026-11-22): the contact arm goes to the contact page with its topic chosen, never a mailto.
// Controller ruling: the organisation cap is "more-orgs" (the page opens on "More organisations" with its helper),
// every other key "other". Anchored on `href="/contact?topic=`, never a bare substring.
describe("the contact arm's destination (Task 6b)", () => {
  it("a Pro org at the organisation cap is sent to /contact?topic=more-orgs, never a mailto", () => {
    pathname = "/o/riverside/settings/billing";
    const html = render(<Gate feature="orgs.max_owned" viewerPlan="pro" />);
    expect(html).toContain("data-beyond-plan");
    expect(html).toContain('href="/contact?topic=more-orgs"');
    expect(html).not.toContain('href="/contact?topic=other"');
    expect(html).not.toContain("mailto:");
  });

  it("another key on the same plan goes to /contact?topic=other (the two arms differ, so neither passes on the other's value)", () => {
    pathname = "/o/riverside/settings/billing";
    const html = render(<Gate feature={LIFTABLE} viewerPlan="pro" />);
    expect(html).toContain('href="/contact?topic=other"');
    expect(html).not.toContain('href="/contact?topic=more-orgs"');
  });

  it("the positive pair: a Community org at the organisation cap is sold Pro, not sent to the contact page", () => {
    pathname = "/o/riverside/settings/billing";
    const html = render(<Gate feature="orgs.max_owned" />);
    expect(html).not.toContain('href="/contact?topic=');
    expect(html).not.toContain("data-beyond-plan");
  });
});

// Plan limits PR 4, D8 (owner decision 2026-12-13: Pro holds 64 places per division, the Event Pass 128). A Pro organisation at its limit is
// no longer past everything self-serve: the pass beats its plan there, and the layout leaves the pass on offer (`sellablePassRungs`: the gate
// state stays "none", not "paid_plan"). The gate used to answer such a viewer "Go Pro", or "Contact us" in the pill. It offers the pass alone.
describe("UpgradeGate — a Pro organisation the Event Pass beats (D8)", () => {
  const ENTRANTS = "entrants.per_division.max";
  const PASS_HREF = `/o/riverside/c/summer-league/upgrade?feature=${ENTRANTS}`;
  const FROM = t(uiEn as unknown as Dict, "pass.entry.buy", { price: FLOOR_USD });

  it("the card offers the pass and not Pro, and drops the note whose second sentence says Pro covers it", () => {
    pathname = "/o/riverside/c/summer-league/d/main";
    const html = render(<Gate feature={ENTRANTS} viewerPlan="pro" />, { provider: true });
    expect(html).toContain("data-pass-cta");
    expect(html).toContain(`href="${PASS_HREF}"`);
    expect(html).not.toMatch(/Go Pro/);
    expect(html).not.toContain("data-pass-gate-note");
    expect(html).not.toContain("data-beyond-plan");
  });

  it("the control: a Community viewer on the same gate is still offered both, Go Pro included, with the note", () => {
    pathname = "/o/riverside/c/summer-league/d/main";
    const html = render(<Gate feature={ENTRANTS} viewerPlan="community" />, { provider: true });
    expect(html).toContain("data-pass-cta");
    expect(html).toMatch(/Go Pro/);
    expect(html).toContain("data-pass-gate-note");
  });

  // Final fix wave: the pass offer drew <PlanBadge> for everyone, so a Pro organisation refused at its limit read "PRO" beside the button that
  // sells it a PASS. <PlanBadge> names the tier the FEATURE belongs to, and this reader already holds it (the sibling cards say the same).
  // Swept over every key the pass lifts and for which a Community reader is shown a badge at all (a key Community already grants shows none to
  // anyone, so it would pass the Pro half for the wrong reason); each key is judged on both sides.
  it("a Pro viewer's pass offer wears no plan badge, and a Community viewer's on the same key still does (every pass-lifted key)", () => {
    pathname = "/o/riverside/c/summer-league/d/main";
    const judged: string[] = [];
    for (const key of PASS_FEATURES) {
      const badge = renderToStaticMarkup(<PlanBadge feature={key} />);
      const community = render(<Gate feature={key} viewerPlan="community" />, { provider: true });
      if (badge === "" || !community.includes(badge)) continue; // no badge for a Community reader: nothing for the Pro half to prove
      const pro = render(<Gate feature={key} viewerPlan="pro" />, { provider: true });
      expect(pro, `${key}: the pass is still offered to a Pro viewer`).toContain("data-pass-cta");
      expect(pro, `${key}: no plan badge on a pass offer to a Pro viewer`).not.toContain(badge);
      expect(community, `${key}: the Community card still carries the badge`).toContain(badge);
      judged.push(key);
    }
    // Anti-vacuity: both of the keys a Pro organisation actually meets a limit on are judged, and so is at least one more.
    expect(judged, `judged ${judged.length} of ${PASS_FEATURES.size} pass-lifted keys`).toEqual(expect.arrayContaining([ENTRANTS, "divisions.per_competition.max"]));
    expect(judged.length).toBeGreaterThan(2);
  });

  it("the pill links to the pass and says so, not to the contact page", () => {
    pathname = "/o/riverside/c/summer-league/d/main";
    const html = render(<Gate feature={ENTRANTS} viewerPlan="pro" compact />, { provider: true });
    expect(html).toContain(`href="${PASS_HREF}"`);
    expect(html).toContain(FROM);
    expect(html).not.toContain("/contact?topic=");
    expect(html).not.toContain(t(uiEn as unknown as Dict, "upgrade.contactUs"));
  });

  it("with no pass on offer (the layout says the plan covers it: paid_plan) a Pro pill still goes to the conversation", () => {
    pathname = "/o/riverside/c/summer-league/d/main";
    const html = render(<Gate feature={ENTRANTS} viewerPlan="pro" compact />, { paidPlan: true });
    expect(html).toContain('href="/contact?topic=other"');
    expect(html).not.toContain(PASS_HREF);
  });

  it("outside a competition (no pass href) a Pro pill goes to the conversation too: nothing there can sell a pass", () => {
    pathname = "/o/riverside/settings/billing";
    const html = render(<Gate feature={ENTRANTS} viewerPlan="pro" compact />, { provider: true });
    expect(html).toContain('href="/contact?topic=other"');
  });
});

// Plan limits PR 4, D8 fix 1 (review I2): a competition whose HELD pass is bigger than Pro on the divisions and the teams or players per
// division. At that pass's own ceiling "Go Pro" is no way on (Pro holds less) and "Pro covers every competition" is false; the card says
// the way on is a conversation. The layout says whether the held pass is bigger (`passAbovePro`); a pass that is not bigger keeps the plan.
describe("UpgradeGate — a held pass bigger than Pro (D8 fix 1)", () => {
  const ABOVE_PRO = ["divisions.per_competition.max", "entrants.per_division.max"] as const;
  const CONTACT = 'href="/contact?topic=other"';
  const CONTACT_US = t(uiEn as unknown as Dict, "upgrade.contactUs");

  it("premise: the two keys the held pass carries past Pro are lifted by the pass, and some other lifted key exists for the control", () => {
    expect([...PASS_ABOVE_PRO_KEYS].sort()).toEqual([...ABOVE_PRO].sort());
    for (const key of ABOVE_PRO) expect(PASS_FEATURES.has(key), key).toBe(true);
    expect([...PASS_FEATURES].some((k) => !PASS_ABOVE_PRO_KEYS.has(k)), "a pass-lifted key outside the two").toBe(true);
  });

  it.each(ABOVE_PRO)("%s: the card drops Go Pro, the Pro badge and the 'Pro covers every competition' claim, and sends the reader to us", (key) => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={key} />, { passKey: "event_pass", passAbovePro: true });
    expect(html).toContain("data-pass-owned");
    expect(html, "still says the pass is used up").toMatch(/used everything the Event Pass includes/i);
    expect(html).not.toMatch(/Go Pro/);
    expect(html).not.toContain("Pro covers every competition");
    expect(html).not.toContain("/settings/billing");
    expect(html).toContain(CONTACT);
    expect(html).toContain(CONTACT_US);
    expect(html, "and never the pass again").not.toContain(`/upgrade?feature=${key}`);
  });

  it.each(ABOVE_PRO)("%s: the pill says Contact us and goes to the conversation, not 'Upgrade' to billing", (key) => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const html = render(<Gate feature={key} compact />, { passKey: "event_pass", passAbovePro: true });
    expect(html).toContain(CONTACT);
    expect(html).toContain(CONTACT_US);
    expect(html).not.toContain("Upgrade →");
    expect(html).not.toContain("/settings/billing");
  });

  it.each(ABOVE_PRO)("%s, the control: a held pass that is NOT bigger than Pro still sends the reader to Pro, card and pill", (key) => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const card = render(<Gate feature={key} />, { passKey: "event_pass", passAbovePro: false });
    expect(card).toMatch(/Go Pro/);
    expect(card).toContain("Pro covers every competition in your organization.");
    const pill = render(<Gate feature={key} compact />, { passKey: "event_pass", passAbovePro: false });
    expect(pill).toContain("Upgrade →");
  });

  it("a pass-lifted key outside the two still sends a held pass to Pro, whatever the layout says about the pass", () => {
    pathname = "/o/riverside/c/summer-league/d/new";
    const other = [...PASS_FEATURES].find((k) => !PASS_ABOVE_PRO_KEYS.has(k))!;
    const html = render(<Gate feature={other} />, { passKey: "event_pass", passAbovePro: true });
    expect(html, other).toMatch(/Go Pro/);
  });
});

// ── The discount switch, option A (Task 4): the paywall's "Go Pro" line under the Pro sale. ─────────────────────────────────────────────
//
// The layout hands the provider the Pro sale's percent only for a group that has never had Pro (layout test: competition-pass-layout-pro-sale);
// the gate prints it wherever it quotes Pro's price: `Go Pro - <price>` in every priced card, and the offer card's second button. With no
// sale the line is exactly "<price>/mo". Every figure is a literal from `_pro-sale-literals.ts` (Stripe's measured rule applied by hand).
describe("UpgradeGate - the Pro line under the Pro sale (option A)", () => {
  const SALE = "$7.49 for your first month, then $14.99/mo";
  const norm = (html: string) => html.replace(/&#x27;|&#39;/g, "'").replace(/&amp;/g, "&").replace(/<!-- -->/g, "");
  const inCompetition = () => {
    pathname = "/o/riverside/c/summer-league/d/new";
  };
  // One card for each way the gate sells Pro: the offer (both paths, Pro is the second button), and the three single-path cards (a held pass
  // at its ceiling, an ended pass, a closed competition) whose button is the shared `PlanCtaButton`.
  const CARDS: [string, Parameters<typeof render>[1]][] = [
    ["the offer card (pass or Pro)", {}],
    ["a held pass at its ceiling", { passKey: "event_pass" }],
    ["an ended pass", { passKey: "event_pass", lockReason: "expired" as PassLockReason }],
    ["a closed competition that never held a pass", { lockReason: "expired" as PassLockReason }],
  ];

  it("OFF: every card quotes today's '<price>/mo' and an explicit null sale is byte-identical to no sale at all", () => {
    inCompetition();
    let checked = 0;
    for (const [name, opts] of CARDS) {
      const base = render(<Gate feature={LIFTABLE} />, { ...opts, provider: true });
      const explicit = render(<Gate feature={LIFTABLE} />, { ...opts, proSalePercent: null });
      expect(explicit, name).toBe(base);
      expect(norm(base), name).toContain("Go Pro — $14.99/mo");
      expect(norm(base), `${name}: no sale wording`).not.toContain("first month");
      expect(base, `${name}: no after-trial qualifier`).not.toContain("data-pro-sale-trial");
      checked++;
    }
    expect(checked).toBe(CARDS.length);
    expect(checked).toBe(4);
  });

  it("ON at 50 percent: every priced card says 'Go Pro - <first month>, then <list>/mo' and never the bare list price beside it", () => {
    inCompetition();
    let checked = 0;
    for (const [name, opts] of CARDS) {
      const html = norm(render(<Gate feature={LIFTABLE} />, { ...opts, proSalePercent: 50 }));
      expect(html, name).toContain(`Go Pro — ${SALE}`);
      expect(html, `${name}: the list-price-only line is gone`).not.toContain("Go Pro — $14.99/mo");
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a key the pass never lifts: a held pass sends the reader to Pro at the sale price; the plain 'See plans' card quotes no price at all", () => {
    inCompetition();
    expect(norm(render(<Gate feature={NOT_LIFTABLE} />, { passKey: "event_pass", proSalePercent: 50 }))).toContain(`Go Pro — ${SALE}`);
    expect(norm(render(<Gate feature={NOT_LIFTABLE} />, { passKey: "event_pass" }))).toContain("Go Pro — $14.99/mo");
    const plain = norm(render(<Gate feature={NOT_LIFTABLE} />, { proSalePercent: 50 }));
    expect(plain, "positive: that card is the plain link").toContain("See plans & upgrade");
    expect(plain, "no price on it, so no sale wording").not.toContain("first month");
  });

  // The qualifier: a group that is eligible for the sale is always given the trial (both read `trial_used_at`), and the discount lands on the
  // first payment AFTER it. The card says so beside the Pro button, from the dictionary (`discount.afterTrial`), never typed here.
  const TRIAL_NOTE = /<p data-pro-sale-trial[^>]*>[^<]*<\/p>/g;
  const AFTER_TRIAL_EN = (uiEn as Record<string, string>)["discount.afterTrial"]!;

  it("ON: every priced card carries the after-trial qualifier exactly once, in the dictionary's words; OFF carries none", () => {
    inCompetition();
    let checked = 0;
    for (const [name, opts] of CARDS) {
      const on = norm(render(<Gate feature={LIFTABLE} />, { ...opts, proSalePercent: 50 }));
      expect(on.match(TRIAL_NOTE), `${name}: one qualifier`).toHaveLength(1);
      expect(on, name).toContain(AFTER_TRIAL_EN);
      const off = render(<Gate feature={LIFTABLE} />, { ...opts, provider: true });
      expect(off, `${name}: none without a sale`).not.toContain("data-pro-sale-trial");
      expect(norm(off), `${name}: nor its words`).not.toContain(AFTER_TRIAL_EN);
      checked++;
    }
    expect(checked).toBe(CARDS.length);
  });

  it("the qualifier follows the Pro button's own presence: a Pro viewer the pass beats sees no Go Pro and no qualifier; the pill and Contact cards neither", () => {
    pathname = "/o/riverside/c/summer-league/d/main";
    const beaten = render(<Gate feature="entrants.per_division.max" viewerPlan="pro" />, { proSalePercent: 50 });
    expect(beaten, "premise: this card sells the pass").toContain("data-pass-cta");
    expect(beaten).not.toMatch(/Go Pro/);
    expect(beaten).not.toContain("data-pro-sale-trial");
    expect(render(<Gate feature={LIFTABLE} compact />, { proSalePercent: 50 })).not.toContain("data-pro-sale-trial");
    expect(render(<Gate feature="api.write" />, { proSalePercent: 50 })).not.toContain("data-pro-sale-trial");
  });

  it("the sale changes ONLY the Pro price text and adds the qualifier: the rest of each card is byte-identical", () => {
    inCompetition();
    let checked = 0;
    for (const [name, opts] of CARDS) {
      const off = render(<Gate feature={LIFTABLE} />, { ...opts, provider: true });
      const on = render(<Gate feature={LIFTABLE} />, { ...opts, proSalePercent: 50 });
      expect(on, name).not.toBe(off);
      expect(norm(on).replace(TRIAL_NOTE, "").replace(SALE, "$14.99/mo"), name).toBe(norm(off));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the pill carries no price, so the sale does not reach it", () => {
    inCompetition();
    const off = render(<Gate feature={LIFTABLE} compact />, { provider: true });
    expect(render(<Gate feature={LIFTABLE} compact />, { proSalePercent: 50 })).toBe(off);
  });

  it("a paid plan, or a key above Pro, is a Contact-us card: no Pro price, so no sale wording", () => {
    inCompetition();
    for (const html of [
      render(<Gate feature={LIFTABLE} viewerPlan="pro" />, { paidPlan: true, proSalePercent: 50 }),
      render(<Gate feature="api.write" />, { proSalePercent: 50 }),
    ]) {
      expect(norm(html)).not.toContain("first month");
      expect(norm(html)).not.toMatch(/Go Pro/);
    }
  });

  it("every currency: the sentence is Stripe's rule applied to that currency's list price (4 cells)", () => {
    inCompetition();
    let checked = 0;
    for (const currency of ["usd", "eur", "gbp", "inr"] as const) {
      const sentence = PRO_FIRST_PAYMENT_AT_50.find(([c, i]) => c === currency && i === "monthly")![2];
      expect(norm(render(<Gate feature={LIFTABLE} />, { currency, proSalePercent: 50 })), currency).toContain(`Go Pro — ${sentence}`);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("every language: the sentence is that language's own wording of the same two figures (four distinct lines)", () => {
    inCompetition();
    const seen = new Set<string>();
    for (const [lang, dict] of [["en", uiEn], ["es", uiEs], ["fr", uiFr], ["nl", uiNl]] as const) {
      const html = norm(
        renderToStaticMarkup(
          <DictProvider dict={dict as Dict} locale={lang}>
            <CompetitionPassProvider passKey={null} proSale={{ percent: 50, months: 1 }}>
              <Gate feature={LIFTABLE} />
            </CompetitionPassProvider>
          </DictProvider>,
        ),
      );
      const line = (dict as Record<string, string>)["discount.proFirstMonth"]!.replace("{first}", "$7.49").replace("{then}", "$14.99");
      expect(html, lang).toContain(`Go Pro — ${line}`);
      expect(html, `${lang}: no raw key`).not.toMatch(/discount\.[a-zA-Z]+/);
      expect(html, `${lang}: the qualifier in that language`).toContain((dict as Record<string, string>)["discount.afterTrial"]!);
      seen.add(line);
    }
    expect(seen.size).toBe(4);
  });
});
