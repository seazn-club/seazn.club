// The help tree and the Event Pass's lengths of time (plan 2026-12-06 Task C2b, item 6).
//
// The 30, 90 and 7 days of a pass live in lib/event-pass-window.ts. A help page names them with `{{pass:window}}`, `{{pass:stop}}`,
// `{{pass:underway}}` and `{{pass:soon}}` (server/help-switches.ts), so the day a constant moves the page moves with it. This file holds the
// pages to that: no typed figure beside a pass, every token used by a page, and the worked example's dates the ones the constants give.
//
// Expected values come from the constants and from calendar arithmetic, never from the resolver under test. Sport: not applicable (billing
// copy, not a sport rule).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PASS_ENDING_SOON_DAYS, PASS_SAFETY_STOP_DAYS, PASS_UNDER_WAY_DAYS, PASS_WINDOW_DAYS } from "@/lib/event-pass-window";
import { allHelpArticles, HELP_ROOT } from "@/server/help-content";
import { helpArticle } from "./_help-copy";

const DAY = 86_400_000;
const FIGURES = [...new Set([PASS_WINDOW_DAYS, PASS_SAFETY_STOP_DAYS, PASS_UNDER_WAY_DAYS, PASS_ENDING_SOON_DAYS])];

/** A typed figure of days: "30 days", "30-day", "thirty days"? Only digits: a spelled-out number is a different review. */
const typedFigure = new RegExp(`\\b(?:${FIGURES.join("|")})[-\\s]days?\\b`, "i");

/** A line names a pass ("pass" is also a verb, so a bare one counts only after a determiner; same rule as help-pass-off-sale.test.ts). */
const namesAPass = /\bEvent Pass(?:es)?\b|\b(?:a|an|the|your|this|that|one|each|its|every|any|no) pass(?:es)?\b|\bpasses\b/i;

/**
 * The lines that type one of the figures and are NOT the pass's length, each with its reason. A line is cleared by its whole text, so a
 * different sentence that happens to contain the same words is still a fault.
 */
const NOT_A_PASS_LENGTH: ReadonlyArray<{ slug: string; startsWith: string; reason: string }> = [
  {
    slug: "billing/change-plan",
    startsWith: "If your most recent Event Pass was bought in the 30 days before you subscribe",
    reason: "the window in which a pass counts toward a Pro subscription (Task C5's module), a different rule with its own figure",
  },
  {
    slug: "billing/groups",
    startsWith: "**Does an Event Pass count toward the subscription?**",
    reason: "the same Pro-credit window, in the billing-group FAQ",
  },
  {
    slug: "billing/buy-an-event-pass",
    startsWith: "If you start Pro within 30 days of buying your most recent pass",
    reason: "the same Pro-credit window, on the buy page",
  },
];

/** The pages that carry the pass's lengths of time, raw (tokens unresolved). */
const PASS_PAGES = ["event-pass", "buy-an-event-pass", "event-pass-ends", "plans", "downgrade"] as const;
const rawPage = (slug: string): string => readFileSync(join(HELP_ROOT, "billing", `${slug}.md`), "utf8");

describe("the help tree types no length of a pass", () => {
  it("no line of any help page types a pass's figure, apart from the Pro-credit window", () => {
    let checked = 0;
    let cleared = 0;
    const faults: string[] = [];
    for (const article of allHelpArticles().values()) {
      for (const line of article.markdown.split("\n")) {
        checked++;
        if (!typedFigure.test(line) || !namesAPass.test(line)) continue;
        const exempt = NOT_A_PASS_LENGTH.find((e) => e.slug === article.slug && line.trimStart().startsWith(e.startsWith));
        if (exempt) {
          cleared++;
          continue;
        }
        faults.push(`${article.slug}: ${line.trim().slice(0, 120)}`);
      }
    }
    expect(faults, "a typed figure of days beside a pass: use the {{pass:...}} token").toEqual([]);
    // Anti-vacuity: lines were scanned, and every allowed line was found (an allowance for a sentence that is gone is a fault).
    expect(checked, "lines scanned").toBeGreaterThan(1000);
    expect(cleared, "every allowance is used").toBe(NOT_A_PASS_LENGTH.length);
  });

  it("the detector sees a typed figure (it is not vacuous)", () => {
    expect(typedFigure.test(`A pass lasts ${PASS_WINDOW_DAYS} days.`)).toBe(true);
    expect(typedFigure.test(`a ${PASS_ENDING_SOON_DAYS}-day warning`)).toBe(true);
    expect(typedFigure.test("A pass lasts a limited time.")).toBe(false);
    // A figure of days that is not about a pass (the archive purge wait) is not this file's business.
    expect(namesAPass.test("Purge unlocks after a 30-day wait.")).toBe(false);
    expect(namesAPass.test("The Event Pass lasts 30 days.")).toBe(true);
  });
});

describe("every {{pass:...}} token is used, and each page that states a length uses one", () => {
  it("window, stop, underway and soon are each named by at least one page", () => {
    const text = PASS_PAGES.map(rawPage).join("\n");
    for (const name of ["window", "stop", "underway", "soon"]) {
      expect(text, `{{pass:${name}}} is on no page`).toContain(`{{pass:${name}}}`);
    }
  });

  it("each page of the five names a length through a token", () => {
    for (const slug of PASS_PAGES) {
      expect(rawPage(slug), slug).toMatch(/\{\{pass:(?:window|stop|underway|soon)\}\}/);
    }
    expect(PASS_PAGES.length).toBe(5);
  });
});

describe("the worked example in 'When an Event Pass ends' uses the dates the constants give", () => {
  const fmt = (ms: number): string => new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
  const bought = Date.UTC(2026, 11, 8);
  const firstMatch = Date.UTC(2026, 11, 12);
  const example = helpArticle("event-pass-ends")
    .split("\n")
    .filter((l) => l.startsWith("> "))
    .join(" ");

  it("the purchase, the first match, the end and the latest date", () => {
    expect(example.length, "the example was found").toBeGreaterThan(200);
    const dates = {
      bought: fmt(bought),
      firstMatch: fmt(firstMatch),
      // The clock: the first match plus the window.
      ends: fmt(firstMatch + PASS_WINDOW_DAYS * DAY),
      // The stop: the purchase plus its figure.
      latest: fmt(bought + PASS_SAFETY_STOP_DAYS * DAY),
    };
    for (const [what, date] of Object.entries(dates)) expect(example, `${what} (${date})`).toContain(date);
    // The four dates are four different days, or the example proves nothing about which rule gave which.
    expect(new Set(Object.values(dates)).size).toBe(4);
    // The pass ends at the EARLIER of the two, and in this story that is the clock's.
    expect(firstMatch + PASS_WINDOW_DAYS * DAY).toBeLessThan(bought + PASS_SAFETY_STOP_DAYS * DAY);
  });
});
