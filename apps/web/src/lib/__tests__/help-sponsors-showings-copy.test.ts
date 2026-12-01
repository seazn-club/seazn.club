// Truth-in-copy for the Sponsors hub help page's Showings section (sharing/sponsors-hub.md, "## Showings"; sponsor airtime web
// plan T9 Step 1). The hub's Overview gained a Showings link on every row and an in-hub panel (T7, owner pick R69 A), so the
// page names what the panel draws: the link, Back, the period picker, the two figures, the list's heading, an open showing's
// line, the no-picture line, a deleted sponsor's note (R66) and the box a reader who cannot manage sponsors sees (R71). Every one is a dictionary string the panel or the report's
// shared card draws (showings-panel.tsx, overview-tab.tsx, report-view.tsx), so a reworded label would leave the page wrong
// behind a green suite. The expected words are the English dictionary's own, never typed here.
// Sport: not applicable (the hub reads no sport).
import { describe, expect, it } from "vitest";
import en from "@/dictionaries/en/ui.json";
import { helpArticleBySlug } from "./_help-copy";

const EN = en as Record<string, string>;
const SLUG = "sharing/sponsors-hub";
/** Every label the section names, by the key the screen draws it from. */
const LABEL_KEYS = [
  "sponsors.overview.showings", // the row's link (overview-tab.tsx)
  "sponsors.overview.periodLabel", // the picker, kept inside the panel
  "sponsors.showings.back", // Back
  "sponsors.overview.col.timesShown", // the panel's two figures
  "sponsors.overview.col.onScreen",
  "sponsorReport.showings.title", // the list's heading (showings-panel.tsx)
  "sponsorReport.showing.open", // an open showing's line (report-view.tsx)
  "sponsorReport.frame.missing", // a showing with no picture
  "sponsorReport.showing.verdict.proven", // the three verdict lines a phone-drawn showing carries (report-view.tsx)
  "sponsorReport.showing.verdict.unproven",
  "sponsorReport.showing.verdict.notInVideo",
  "sponsors.showings.deletedNote", // a deleted sponsor (R66)
  "sponsors.showings.managersOnly", // a reader who cannot manage sponsors (R71)
] as const;

/** The section, from its heading to the next one. */
function section(): string {
  const md = helpArticleBySlug(SLUG);
  const start = md.indexOf("\n## Showings\n");
  expect(start, "the Showings section exists").toBeGreaterThan(-1);
  const next = md.indexOf("\n## ", start + 1);
  return md.slice(start, next === -1 ? undefined : next);
}

const boldIn = (s: string) => [...s.matchAll(/\*\*([^*]+)\*\*/g)].map((m) => m[1]!);

describe("help: the Sponsors hub's Showings panel", () => {
  it("names every label the panel draws, word for word from the dictionary, in bold (counted)", () => {
    const bold = boldIn(section());
    let named = 0;
    for (const key of LABEL_KEYS) {
      const words = EN[key];
      expect(words, `${key} exists in the English dictionary`).toBeTruthy();
      expect(bold, `${key}: "${words}" appears in bold`).toContain(words);
      named++;
    }
    expect(named, "anti-vacuity: every label was checked").toBe(LABEL_KEYS.length);
  });

  it("every bold phrase in the section is a label the screen draws (counted)", () => {
    const labels = new Set<string>(Object.values(EN));
    const bold = boldIn(section());
    expect(bold.length, "anti-vacuity: the section names labels at all").toBeGreaterThanOrEqual(LABEL_KEYS.length);
    for (const b of bold) expect(labels.has(b), `"${b}" is an English dictionary string`).toBe(true);
  });
});
