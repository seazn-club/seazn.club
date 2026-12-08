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
    const html = render([row({ ended: true })]);
    expect(html).toContain('data-pass-rung="event_pass"');
    // Formatted the way the component formats it rather than re-typed: the
    // literal depends on the ICU locale data, so a hardcoded "5 May 2026" is a
    // test that fails on the runtime rather than on the code.
    const shown = new Date("2026-05-05T09:00:00.000Z").toLocaleDateString("en", {
      day: "numeric",
      month: "short",
      year: "numeric",
    });
    expect(html).toContain(shown);
  });
});
