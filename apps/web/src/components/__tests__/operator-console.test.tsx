// The operator console's members table, in the half-width column the billing page gives it (plan-billing-redesign PR 6, Task 14 fix round 1).
// It was a table with `min-w-[32rem]` in a scroll region: in a column about 400px wide the burn and the Edit control were clipped. It now reads
// its own width (a container query on the wrapper): block rows with the cap and the burn under the organisation while narrow, the three-column
// fixed table from 32rem. The markup stays a table, one `tbody tr` per member, which the walkthrough reads. Happy path only (owner 12-14).
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import enUi from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t } from "@/lib/i18n-runtime";

// The top-up button is a Stripe checkout island of its own; this file is about the table.
vi.mock("@/components/buy-credits", () => ({ BuyCredits: () => null }));

const { OperatorConsole } = await import("../operator-console");
const dict = enUi as unknown as Dict;

const MEMBERS = [
  { orgId: "o1", orgName: "Northside Featherstonehaugh Athletic Junior", monthlyCap: null, spentThisPeriod: 12 },
  { orgId: "o2", orgName: "Weir Lane Juniors", monthlyCap: 40, spentThisPeriod: 10 },
];

const markup = renderToStaticMarkup(
  <OperatorConsole poolBalance={100} members={MEMBERS} resetsInDays={9} addOrgHref="#billing-group" packs={[]} currency="usd" dict={dict} locale="en" />,
);
const classesOf = (tag: string) => [...markup.matchAll(new RegExp(`<${tag}\\b[^>]*class="([^"]*)"`, "g"))].map((m) => m[1]!.split(/\s+/));

describe("the members table fits the column it is in", () => {
  it("is the container its own width queries read, with no minimum width and no scroll region left", () => {
    const containers = [...markup.matchAll(/class="([^"]*)"/g)].filter((m) => /(^|\s)@container(\s|$)/.test(m[1]!));
    expect(containers, "exactly one container: the wrapper of the table").toHaveLength(1);
    expect(markup.indexOf('class="@container min-w-0"'), "and it is the table's wrapper").toBeLessThan(markup.indexOf("<table"));
    expect(markup, "no min-w-[..] on anything").not.toMatch(/min-w-\[/);
    expect(markup, "nothing scrolls, so nothing is a focusable region").not.toMatch(/tabindex=|role="region"|scroll-x/);
    const table = classesOf("table")[0]!;
    expect(table, "blocks while narrow, a fixed three-column table from 32rem").toEqual(expect.arrayContaining(["block", "@lg:table", "@lg:table-fixed"]));
  });

  it("keeps one tbody row per member, each with its cap control, and names the cap and burn in the stacked layout", () => {
    const body = /<tbody[^>]*>(.*)<\/tbody>/s.exec(markup)![1]!;
    expect(body.match(/<tr\b/g), "one row per member").toHaveLength(MEMBERS.length);
    expect(markup.match(/data-testid="allocation-cap"/g), "one cap control per member").toHaveLength(MEMBERS.length);
    // The header row is hidden while stacked, so each row carries the two column names itself (shown only while narrow): the header's own
    // plus one per member, taken from the dictionary.
    for (const key of ["billing.operator.col.cap", "billing.operator.col.used"]) {
      expect(markup.split(`>${t(dict, key)}<`).length - 1, key).toBe(1 + MEMBERS.length);
    }
    for (const m of MEMBERS) expect(markup).toContain(m.orgName);
  });
});
