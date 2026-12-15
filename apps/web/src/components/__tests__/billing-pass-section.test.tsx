// <BillingPassSection> — the Event Pass section of Plan & Billing (PR 6 Task 11, addendum 2.7). Rendered through react-dom/server (no DOM here):
// the Community ticket, the Pro pitch derived from the plan table, and the covered owner who keeps the past purchases and loses the offer.
// The figures come from the fixture matrix below, never from the live table, so a number in the markup is the fixture's.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingPassSection, type PassOffer } from "@/components/billing-pass-section";
import { passPitchAxes, passTicketLines, planCapsActiveCompetitions } from "@/lib/billing-pass-pitch";
import { passWindowSpan } from "@/lib/event-pass-dates";
import type { MatrixCell, MatrixData } from "@/lib/pricing-matrix";
import type { PassPurchaseRow } from "@/server/usecases/billing-manage";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";

const int = (n: number | null): MatrixCell => ({ bool_value: null, int_value: n });
const flag = (b: boolean): MatrixCell => ({ bool_value: b, int_value: null });

// Pass first, Pro second, as in `plan_entitlements`: the pass beats Pro on every axis the pitch knows.
const FIXTURE: MatrixData = {
  "divisions.per_competition.max": { event_pass: int(18), pro: int(11) },
  "entrants.per_division.max": { event_pass: int(160), pro: int(70) },
  "streaming.courts_at_once.max": { event_pass: int(9), pro: int(5) },
  "streaming.own_channel_free": { event_pass: flag(true), pro: flag(false) },
  "registration.fee_bps": { event_pass: int(225), pro: int(300) },
  "streaming.credits.monthly": { event_pass: int(12), pro: int(100) },
  // The cap a pass lifts a competition out of: a number on Community, NULL (no limit at all) on Pro.
  "competitions.max_active": { community: int(3), pro: int(null) },
};

const dictOf = (locale: "en" | "es"): Dict => (locale === "en" ? (enUi as unknown as Dict) : ({ ...enUi, ...esUi } as unknown as Dict));
const plain = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

const ROWS = [
  { id: "c1", name: "Summer League", slug: "summer-league" },
  { id: "c2", name: "Winter Cup", slug: "winter-cup" },
];
const PURCHASE: PassPurchaseRow = {
  competitionId: "c9",
  competitionName: "Autumn Open",
  competitionSlug: "autumn-open",
  passKey: "event_pass",
  purchasedIso: "2026-05-05T09:00:00.000Z",
  amountMinor: 2999,
  currency: "usd",
  hostedInvoiceUrl: null,
  ended: false,
  status: { kind: "running", endsAt: new Date("2026-06-04T09:00:00.000Z") },
  tz: "UTC",
};

// Built the way the page builds them: the viewer's own plan cell decides `activeCapped`, never the plan's name.
const ticket: PassOffer = {
  kind: "ticket",
  ticket: passTicketLines(FIXTURE, "event_pass"),
  rows: ROWS,
  price: "$29.99",
  activeCapped: planCapsActiveCompetitions(FIXTURE, "community"),
};
const pitch: PassOffer = {
  kind: "pitch",
  axes: passPitchAxes(FIXTURE, "event_pass", "pro"),
  rows: ROWS,
  price: "$29.99",
  activeCapped: planCapsActiveCompetitions(FIXTURE, "pro"),
};

const render = (props: { purchases?: PassPurchaseRow[]; offer: PassOffer | null; locale?: "en" | "es" }) => {
  const locale = props.locale ?? "en";
  return renderToStaticMarkup(
    <BillingPassSection
      purchases={props.purchases ?? []}
      offer={props.offer}
      orgSlug="riverside"
      invoicesListed
      dict={dictOf(locale)}
      locale={locale}
    />,
  );
};

describe("BillingPassSection: the Community ticket", () => {
  const html = render({ offer: ticket });
  const text = plain(html);

  it("is the section's own anchor, and the offer card keeps its hook", () => {
    expect(html).toMatch(/^<section id="event-pass"/);
    expect(html).toContain("data-pass-offer");
  });

  it("prints the pass's size, the own-channel line and the one-off credits, from the fixture's cells", () => {
    expect(text).toContain("18 divisions × 160 teams or players");
    expect(text).toContain("Unlimited streams to your own channel (YouTube)");
    expect(text).toContain("+12 Seazn credits, one-time");
  });

  it("highlights the own-channel line and is not the pitch sentence", () => {
    expect(html).toMatch(/data-pass-lead-own-channel[^>]*class="[^"]*bg-lime-400/);
    expect(text).not.toContain("Bigger event coming up?");
  });

  it("each competition links to its own upgrade page, labelled with the price", () => {
    for (const row of ROWS) expect(html).toContain(`href="/o/riverside/c/${row.slug}/upgrade"`);
    expect(text).toContain(t(enUi as unknown as Dict, "billing.pitch.cta", { price: "$29.99" }));
  });
});

describe("BillingPassSection: the Pro pitch", () => {
  const html = render({ offer: pitch });
  const text = plain(html);

  it("leads with the sentence, its list built from the fixture's cells in the order size, courts, own channel, fee", () => {
    expect(text).toContain(
      "Bigger event coming up? Add a pass to one competition: 18 divisions × 160 teams or players, 9 courts streaming at once, unlimited streams to your own channel (YouTube) and a 2.25% registration fee.",
    );
    expect(html, "the pitch is not the ticket").not.toContain('data-pass-lead="ticket"');
  });

  it("keeps the per-competition rows and their button label", () => {
    for (const row of ROWS) expect(html).toContain(`href="/o/riverside/c/${row.slug}/upgrade"`);
    expect(text).toContain("Add a pass · $29.99");
  });

  it("joins the list with the language's own word", () => {
    const es = plain(render({ offer: pitch, locale: "es" }));
    // The fixture's fee is 225 bps: Spanish writes it 2,25, and the list's last item follows " y ".
    expect(es).toContain(` y ${t(dictOf("es"), "billing.pitch.fee", { fee: "2,25" })}.`);
    expect(es).not.toMatch(/[{}]/);
  });
});

describe("BillingPassSection: purchases first, and a covered owner", () => {
  it("lists the past purchase before the offer", () => {
    const html = render({ purchases: [PURCHASE], offer: pitch });
    expect(html.indexOf("data-pass-purchases")).toBeGreaterThan(-1);
    expect(html.indexOf("data-pass-purchases")).toBeLessThan(html.indexOf("data-pass-offer"));
    expect(plain(html)).toContain("Autumn Open");
  });

  it("a covered owner (no offer) still sees the past purchases, and nothing to buy", () => {
    const html = render({ purchases: [PURCHASE], offer: null });
    expect(html).toMatch(/^<section id="event-pass"/);
    expect(html).toContain("data-pass-purchases");
    expect(html).not.toContain("data-pass-offer");
  });

  it("nothing to show draws nothing at all: no purchases, and an offer with no competition to buy for", () => {
    expect(render({ offer: null })).toBe("");
    expect(render({ offer: { ...pitch, rows: [] } })).toBe("");
  });
});

describe("BillingPassSection: the active-competition clause follows the viewer's own cap", () => {
  it("a capped plan cell prints the clause, a NULL cell prints only the price and the window", () => {
    const capped = FIXTURE["competitions.max_active"]!.community!.int_value;
    const uncapped = FIXTURE["competitions.max_active"]!.pro!.int_value;
    expect(capped, "premise: Community is capped").not.toBeNull();
    expect(uncapped, "premise: Pro is not").toBeNull();

    const dict = dictOf("en");
    const slots = { price: "$29.99", window: passWindowSpan(dict, "en") };
    const withClause = t(dict, "billing.passOffer.note", slots);
    const withoutClause = t(dict, "billing.passOffer.noteUncapped", slots);
    expect(withClause, "premise: the two sentences differ").not.toBe(withoutClause);

    const community = plain(render({ offer: ticket }));
    expect(community).toContain(withClause);

    const pro = plain(render({ offer: pitch }));
    expect(pro).toContain(withoutClause);
    expect(pro, "Pro is not told about a limit it does not have").not.toContain(withClause);
  });
});
