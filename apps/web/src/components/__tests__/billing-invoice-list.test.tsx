import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { InvoiceList } from "../billing-invoice-list";
import { t } from "@/lib/i18n-runtime";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import type { InvoiceRow } from "@/lib/billing-manage";

const dict = uiEn as unknown as Dict;

const row = (over: Partial<InvoiceRow> = {}): InvoiceRow => ({
  id: "in_1",
  number: "A-1",
  createdIso: "2026-02-01T00:00:00.000Z",
  totalMinor: 1550,
  currency: "gbp",
  status: "paid",
  hostedUrl: "https://s/1",
  pdfUrl: "https://s/1.pdf",
  isOpen: false,
  ...over,
});

const plain = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

const render = (invoices: InvoiceRow[], note?: string, initialCount?: number) =>
  renderToStaticMarkup(
    createElement(InvoiceList, {
      invoices,
      heading: "Your past invoices",
      note,
      initialCount,
      dict,
      locale: "en",
    }),
  );

describe("InvoiceList", () => {
  it("renders a row with heading, amount, status and PDF link", () => {
    const html = render([row()]);
    expect(html).toContain("Your past invoices");
    expect(html).toContain("£15.50");
    expect(html).toContain("paid");
    expect(html).toContain("PDF");
    expect(html).toContain("https://s/1.pdf");
  });

  it("shows the optional note under the heading", () => {
    expect(render([row()], "From when you paid.")).toContain("From when you paid.");
  });

  it("renders nothing when the list is empty", () => {
    expect(render([])).toBe("");
  });

  it("shows the Pay-now link only for an open invoice", () => {
    // The pay-now link is the only amber-700 element.
    expect(render([row({ isOpen: true })])).toContain("text-amber-700");
    expect(render([row({ isOpen: false })])).not.toContain("text-amber-700");
  });
});

describe("InvoiceList initialCount (the payer's list shows the latest three and tucks the rest behind an expander)", () => {
  const five = [1, 2, 3, 4, 5].map((n) => row({ id: `in_${n}`, number: `A-${n}`, totalMinor: 1000 + n }));
  /** The invoice rows in a markup fragment, by the number each one prints. */
  const numbers = (html: string) => [...html.matchAll(/A-(\d)/g)].map((m) => Number(m[1]));
  const split = (html: string) => {
    const at = html.indexOf('data-testid="invoices-all"');
    return at < 0 ? { visible: html, folded: "" } : { visible: html.slice(0, at), folded: html.slice(at) };
  };

  it("with a count, that many rows show and the rest sit in a native details expander labelled with the dictionary's text", () => {
    const html = render(five, undefined, 3);
    const { visible, folded } = split(html);
    expect(html).toContain('<details data-testid="invoices-all"');
    expect(numbers(visible), "the first three stay visible, in order").toEqual([1, 2, 3]);
    expect(numbers(folded), "the other two are inside the expander").toEqual([4, 5]);
    // The label is the key's own text, with the count of the rows the expander opens to: the page fetches only the latest 24, so it never
    // claims to be "all" of anything (final review m6).
    expect(plain(folded)).toContain(t(dict, "billing.invoices.earlier", { n: 2 }));
    expect(numbers(visible).length + numbers(folded).length, "anti-vacuity: all five rows are drawn").toBe(five.length);
  });

  it("with no count every row shows and there is no expander (the past-invoices use is unchanged)", () => {
    const html = render(five);
    expect(numbers(html)).toEqual([1, 2, 3, 4, 5]);
    expect(html).not.toContain("invoices-all");
  });

  it("a list no longer than the count has no expander", () => {
    const html = render(five.slice(0, 3), undefined, 3);
    expect(numbers(html)).toEqual([1, 2, 3]);
    expect(html).not.toContain("invoices-all");
  });
});
