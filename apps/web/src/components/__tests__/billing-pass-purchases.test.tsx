// <BillingPassPurchases> — what the org actually bought, on the billing page
// (Task 14, and the rung it names since v17 #294).
//
// The failure being fixed here: `getPassPurchases` never selected `pass_key`,
// so this list rendered two different rungs as the same row (one rung is sold now, and a row that names a rung that is not is read as
// that rung at the read boundary; see billing-overview-passes.test.ts). The money column cannot make up for it — `amountMinor` is null for a
// staff-granted pass and null again whenever the Stripe invoice read failed,
// which are precisely the rows a reader has least else to go on.
//
// Rendered through react-dom/server (node env, no DOM), like the sibling
// pass-component suites: this section has no effects.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingPassPurchases } from "@/components/billing-pass-purchases";
import { heldRungName, PASS_RUNG_NAME_KEY, passActiveLabel } from "@/lib/pass-ladder";
import { PASS_KEYS, type PassKey } from "@/lib/currency";
import { t } from "@/lib/i18n-runtime";
import enUi from "@/dictionaries/en/ui.json";
import type { PassPurchaseRow } from "@/server/usecases/billing-manage";
import type { PassStatus } from "@/lib/event-pass-window";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";

const dictOf = (locale: "en" | "es" | "fr" | "nl"): Dict =>
  locale === "en" ? (enUi as unknown as Dict) : ({ ...enUi, ...({ es: esUi, fr: frUi, nl: nlUi }[locale] as object) } as unknown as Dict);
/** The markup as a reader gets it: React splits text into spans and the sentences are what a person reads, so compare those. */
const plain = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ·/g, " ·").trim();

// Read from the dictionary the component reads, so a copy change reaches this
// file instead of a literal here going quietly stale.
const NAME = (key: PassKey) => heldRungName(enUi, key);

function row(over: Partial<PassPurchaseRow> = {}): PassPurchaseRow {
  return {
    competitionId: "c1",
    competitionName: "Summer League",
    competitionSlug: "summer-league",
    passKey: "event_pass",
    purchasedIso: "2026-05-05T09:00:00.000Z",
    amountMinor: 2900,
    currency: "usd",
    hostedInvoiceUrl: "https://invoice.stripe.test/i/summer",
    ended: false,
    status: { kind: "running", endsAt: new Date("2026-06-04T09:00:00.000Z") },
    tz: "UTC",
    ...over,
  };
}

const render = (rows: PassPurchaseRow[]) =>
  renderToStaticMarkup(
    <BillingPassPurchases
      rows={rows}
      orgSlug="riverside"
      locale="en"
      dict={enUi}
      invoicesListed
    />,
  );

describe("BillingPassPurchases", () => {
  it("names the competition and links at it", () => {
    const html = render([row()]);
    expect(html).toContain("Summer League");
    expect(html).toContain('href="/o/riverside/c/summer-league"');
  });

  it("names the rung each purchase was, by the same rule the buy button uses", () => {
    // `NAME` goes through `heldRungName`, not the raw `PASS_RUNG_NAME_KEY`: a held rung is named with its size letter only when it is
    // NOT the single rung on offer, so with one rung sold the receipt reads plain "Event Pass", matching what the buy button offered
    // and what Stripe's own product name for that rung has always been.
    const m = render([row({ passKey: "event_pass" })]);
    expect(m).toContain(NAME("event_pass"));
    // The row carries no size letter. `toContain("Event Pass")` above is satisfied by "Event Pass M" too, so without this the
    // assertion could not witness the letter coming back. Asserted on the COMPOSED name, never the bare letter: the size code is a
    // single character and `not.toContain("M")` matches half the markup — class names, ids, entities.
    expect(m).not.toContain(t(enUi, PASS_RUNG_NAME_KEY.event_pass));
  });

  it("names every rung it lists, once per purchase", () => {
    // The real billing page: several purchases in one list. The row count is asserted so a loop over nothing cannot pass.
    const html = render([
      row({ competitionId: "c1", competitionName: "Small Open", passKey: "event_pass" }),
      row({ competitionId: "c2", competitionName: "Big Open", competitionSlug: "big-open", passKey: "event_pass" }),
    ]);
    const rows = html.match(/data-pass-rung="/g) ?? [];
    expect(rows.length, "anti-vacuity: both purchases rendered a rung line").toBe(2);
    for (const key of PASS_KEYS) expect(html).toContain(`data-pass-rung="${key}"`);
  });

  it("still names the rung when there is no amount to show", () => {
    // A staff grant was never charged, and a failed Stripe read reports no
    // amount either. Those rows used to carry a date and nothing else.
    const html = render([
      row({ passKey: "event_pass", amountMinor: null, currency: null, hostedInvoiceUrl: null }),
    ]);
    expect(html).toContain(NAME("event_pass"));
    expect(html).not.toContain("$");
  });

  it("pins the rung to the KEY, not only to its label", () => {
    // A rename of `upgrade.rung.m` must not be able to empty the assertions above without anything going red.
    expect(render([row({ passKey: "event_pass" })])).toContain('data-pass-rung="event_pass"');
  });

  it("renders nothing when the org holds no pass", () => {
    expect(render([])).toBe("");
  });
});

describe("BillingPassPurchases — Active/Ended badge (v17 gap #301)", () => {
  // `getPassPurchases` has computed `row.ended` correctly since SPEC-4
  // (billing-manage.ts, from the pass's own window) and NOTHING rendered it. So the
  // one page that lists what an org has bought showed a pass whose competition
  // finished last season identically to one still lifting limits today — on the
  // screen where someone is deciding whether to spend more.
  const ACTIVE_M = passActiveLabel(enUi, "event_pass");
  const ENDED = t(enUi, "pass.entry.ended");

  it("marks a still-applying pass active", () => {
    const html = render([row({ ended: false })]);
    expect(html).toContain(ACTIVE_M);
    expect(html).not.toContain(ENDED);
  });

  it("marks a locked pass ended, not active", () => {
    const html = render([row({ ended: true })]);
    expect(html).toContain(ENDED);
    expect(html).not.toContain(ACTIVE_M);
  });

  it("carries a stable per-row status hook distinguishing the two", () => {
    expect(render([row({ ended: false })])).toContain('data-pass-status="active"');
    expect(render([row({ ended: true })])).toContain('data-pass-status="ended"');
  });

  it("badges each row independently — one ended pass does not tar the others", () => {
    // The real shape of this list: an org accumulates passes season after
    // season, so a MIXED list is the ordinary case, not the edge one.
    const html = render([
      row({ competitionId: "c1", competitionName: "Summer League", ended: true }),
      row({
        competitionId: "c2",
        competitionName: "Winter Cup",
        competitionSlug: "winter-cup",
        ended: false,
      }),
    ]);
    expect(html).toContain('data-pass-status="ended"');
    expect(html).toContain('data-pass-status="active"');
    expect(html).toContain("Summer League");
    expect(html).toContain("Winter Cup");
  });

  it("leaves no un-substituted placeholder in the badge", () => {
    // `pass.entry.active` is "{rung} active". Read through `t()` directly —
    // which is what this task's brief specified — it renders that brace to a
    // customer. `passActiveLabel` is the reason it cannot.
    for (const ended of [false, true]) {
      expect(render([row({ ended })])).not.toContain("{rung}");
    }
  });

  it("keeps the rung line and the date beside the badge", () => {
    const html = render([row({ ended: true, status: { kind: "ended", endedAt: new Date("2026-06-04T09:00:00.000Z") } })]);
    expect(html).toContain('data-pass-rung="event_pass"');
    // The purchase day, day-month as the approved page prints it ("8 Dec 2026"), in the organisation's zone. A literal on purpose:
    // the other dates on the screen are read from the same helper, and a test that asked the helper would agree with a wrong one.
    expect(plain(html)).toContain("5 May 2026");
  });
});

describe("BillingPassPurchases: when each pass starts, ends or ended (plan C2b)", () => {
  // The owner's approved lines (page 2026-12-08, section 3): "starts at the first match", "ends 11 Jan 2027", "ended 14 Oct 2026".
  const when = (status: PassStatus, over: Partial<PassPurchaseRow> = {}, locale: "en" | "es" | "fr" | "nl" = "en") =>
    plain(
      renderToStaticMarkup(
        <BillingPassPurchases
          rows={[row({ status, ended: status.kind === "ended", ...over })]}
          orgSlug="riverside"
          locale={locale}
          dict={dictOf(locale)}
          invoicesListed
        />,
      ),
    );

  it("a pass whose first match has not been played says it starts at the first match", () => {
    expect(when({ kind: "waiting", stopsAt: new Date("2027-03-08T09:00:00.000Z") })).toContain(
      "Event Pass · 5 May 2026 · $29 · starts at the first match",
    );
  });

  it("a running pass says when it ends, a date and no time", () => {
    expect(when({ kind: "running", endsAt: new Date("2027-01-11T10:05:00.000Z") })).toContain("· ends 11 Jan 2027");
  });

  it("an ended pass says the day it ended", () => {
    expect(when({ kind: "ended", endedAt: new Date("2026-10-14T10:05:00.000Z") })).toContain("· ended 14 Oct 2026");
  });

  it("prints the day in the organisation's zone: noon UTC is already the next morning in Auckland", () => {
    const status: PassStatus = { kind: "running", endsAt: new Date("2027-01-11T12:00:00.000Z") };
    expect(when(status, { tz: "Pacific/Auckland" })).toContain("ends 12 Jan 2027");
    expect(when(status, { tz: "America/Los_Angeles" })).toContain("ends 11 Jan 2027");
  });

  it("is also written for the invoice-less rows (a staff grant has no amount, and still says when)", () => {
    expect(when({ kind: "running", endsAt: new Date("2027-01-11T10:05:00.000Z") }, { amountMinor: null, currency: null, hostedInvoiceUrl: null })).toContain(
      "Event Pass · 5 May 2026 · ends 11 Jan 2027",
    );
  });

  it("each row says its own: a mixed list reads waiting, running and ended once each", () => {
    const html = plain(
      renderToStaticMarkup(
        <BillingPassPurchases
          rows={[
            row({ competitionId: "a", status: { kind: "waiting", stopsAt: new Date("2027-03-08T09:00:00.000Z") } }),
            row({ competitionId: "b", status: { kind: "running", endsAt: new Date("2027-01-11T10:05:00.000Z") } }),
            row({ competitionId: "c", ended: true, status: { kind: "ended", endedAt: new Date("2026-10-14T10:05:00.000Z") } }),
          ]}
          orgSlug="riverside"
          locale="en"
          dict={enUi}
          invoicesListed
        />,
      ),
    );
    const phases = html.match(/starts at the first match|ends 11 Jan 2027|ended 14 Oct 2026/g) ?? [];
    expect(phases, "anti-vacuity: three rows, three lines").toHaveLength(3);
    expect(new Set(phases).size).toBe(3);
  });

  it("every language writes the three lines with its own words and leaves no token behind", () => {
    let checked = 0;
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const lines = [
        when({ kind: "waiting", stopsAt: new Date("2027-03-08T09:00:00.000Z") }, {}, locale),
        when({ kind: "running", endsAt: new Date("2027-01-11T10:05:00.000Z") }, {}, locale),
        when({ kind: "ended", endedAt: new Date("2026-10-14T10:05:00.000Z") }, {}, locale),
      ];
      for (const line of lines) {
        expect(line, locale).not.toMatch(/[{}]/);
        checked++;
      }
      // Waiting and running differ in every language, and the two dates are formatted into their lines.
      expect(new Set(lines).size, `${locale}: three different lines`).toBe(3);
    }
    expect(checked).toBe(12);
  });
});
