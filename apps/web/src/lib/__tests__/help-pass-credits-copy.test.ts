// The credits that come with an Event Pass expire when the pass ends (design 2026-12-06 §4). Every help paragraph that says a pass adds
// credits says so too, so nobody plans on keeping them, and the two Credits pages name the line and the history row as the screens do.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HELP = fileURLToPath(new URL("../../../content/help/", import.meta.url));
const UI = JSON.parse(readFileSync(fileURLToPath(new URL("../../dictionaries/en/ui.json", import.meta.url)), "utf8")) as Record<string, string>;

const pages = readdirSync(HELP, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".md"));
/** Paragraphs and list items: the unit a reader takes a rule from. */
const blocks = (page: string) => readFileSync(join(HELP, page), "utf8").split(/\n\s*\n|\n(?=- )/);

describe("help: an Event Pass's credits expire with the pass", () => {
  it("every paragraph that says a pass adds credits says they expire when the pass ends", () => {
    const told = pages.flatMap((page) => blocks(page).filter((b) => /one-time (?:top-up|batch)/i.test(b) && /credits/i.test(b)).map((b) => ({ page, b })));
    console.info(`help-pass-credits: ${pages.length} pages read, ${told.length} paragraphs about a pass's credits checked`);
    // AI credits, Seazn credits, the Event Pass page and the plans page each have one.
    expect(told.map((x) => x.page).sort()).toEqual(["billing/credits.md", "billing/event-pass.md", "billing/match-credits.md", "billing/plans.md"]);
    expect(told.filter((x) => !/expires when the pass ends|until the pass ends\. What is left then expires/.test(x.b)).map((x) => x.page)).toEqual([]);
  });

  it("the two Credits pages name the balance line, its note and the history row with the screens' own words", () => {
    const label = UI["credits.pass.held"]!.replace(": {count}", "");
    expect(label).toBe("Event Pass credits");
    const rows = { "billing/credits.md": UI["billing.credits.action.passExpiry"]!, "billing/match-credits.md": UI["settings.credits.stream.kind.passExpired"]! };
    for (const [page, row] of Object.entries(rows)) {
      const text = readFileSync(join(HELP, page), "utf8");
      expect(text, page).toContain(`- **${label}**: `);
      expect(text, page).toContain(`*${UI["credits.pass.expires"]!}*`);
      expect(text, page).toContain(`shows **${row}**`);
    }
    expect(Object.keys(rows).length, "both pages").toBe(2);
  });
});
