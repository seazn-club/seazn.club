// <BillingUsageBars>: the five usage meters and the one Manage credits link (plan-billing-redesign PR 6, Task 8).
//
// Rendered through react-dom/server (vitest runs `environment: "node"`, no DOM), once per locale. The rows come from the REAL `usageRows`
// builder, so the producer and this consumer meet. Every sentence is expected from the dictionary the component reads (never typed here), and
// the figures are the plain inputs below. Happy path only (owner 12-14). Another sport: N/A, the meters have no sport input.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BillingUsageBars } from "@/components/billing-usage-bars";
import { USAGE_KEYS, usageRows } from "@/lib/billing-usage";
import { routes } from "@/lib/routes";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import enUi from "@/dictionaries/en/ui.json";
import esUi from "@/dictionaries/es/ui.json";
import frUi from "@/dictionaries/fr/ui.json";
import nlUi from "@/dictionaries/nl/ui.json";

const UI = { en: enUi, es: esUi, fr: frUi, nl: nlUi } as unknown as Record<"en" | "es" | "fr" | "nl", Dict>;
const dictOf = (l: keyof typeof UI): Dict => ({ ...(enUi as unknown as Dict), ...UI[l] }) as Dict;

const plain = (html: string) =>
  html
    .replace(/<!-- -->/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ")
    .trim();

const HREF = routes.creditsStream("riverside");
// One row of each kind: comfortably under its cap, unlimited, near its cap, a Community-sized small cap, empty.
const ROWS = usageRows({
  competitions: { current: 1, limit: 2 },
  dashboards: { current: 4, limit: null },
  members: { current: 9, limit: 10 },
  teams: { current: 3, limit: 100 },
  clubs: { current: 0, limit: 5 },
});
const rowHtml = (html: string, key: string): string => {
  const at = html.indexOf(`data-testid="billing-usage-${key}"`);
  expect(at, `the ${key} row is drawn`).toBeGreaterThan(-1);
  return html.slice(at, html.indexOf("</li>", at));
};

describe("BillingUsageBars", () => {
  for (const locale of ["en", "es", "fr", "nl"] as const) {
    it(`${locale}: five rows in order, each named and counted from the dictionary, and one Manage credits link to Seazn credits`, () => {
      const dict = dictOf(locale);
      const html = renderToStaticMarkup(<BillingUsageBars rows={ROWS} dict={dict} manageCreditsHref={HREF} />);

      expect(ROWS.length, "anti-vacuity: the builder gave five rows").toBe(USAGE_KEYS.length);
      const at = USAGE_KEYS.map((k) => html.indexOf(`data-testid="billing-usage-${k}"`));
      expect(at.every((i) => i > -1), "every row is drawn").toBe(true);
      expect([...at].sort((a, b) => a - b), "in the builder's order").toEqual(at);

      for (const row of ROWS) {
        const text = plain(rowHtml(html, row.key));
        expect(text).toContain(t(dict, `billing.usage.${row.key}` as never));
        expect(text).toContain(
          row.limit === null
            ? `${row.current} · ${t(dict, "billing.usage.noLimit")}`
            : t(dict, "billing.usage.of", { current: row.current, limit: row.limit }),
        );
      }

      expect(html.match(/<a /g)?.length, "one link, not one per row").toBe(1);
      expect(html).toContain(`href="${HREF}"`);
      expect(plain(html)).toContain(t(dict, "billing.credits.manage"));
      expect(plain(html)).toContain(t(dict, "billing.credits.manageNote"));
    });
  }

  it("a row at 90 percent or more is amber, an unlimited row draws no fill, and a bar's width is its share of the cap", () => {
    const html = renderToStaticMarkup(<BillingUsageBars rows={ROWS} dict={dictOf("en")} manageCreditsHref={HREF} />);
    expect(rowHtml(html, "members")).toContain('data-tone="near"');
    expect(rowHtml(html, "members")).toContain("bg-amber-500");
    expect(rowHtml(html, "members")).toContain("width:90%");
    expect(rowHtml(html, "competitions")).toContain('data-tone="ok"');
    expect(rowHtml(html, "competitions")).toContain("width:50%");
    expect(rowHtml(html, "competitions")).not.toContain("bg-amber-500");
    expect(rowHtml(html, "dashboards"), "no limit, no fill").not.toContain("-fill");
    expect(rowHtml(html, "clubs"), "an empty meter keeps its track and an empty fill").toContain("width:0%");
  });
});
