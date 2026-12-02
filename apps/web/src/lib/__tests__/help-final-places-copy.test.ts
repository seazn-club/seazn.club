// Truth-in-copy guard (W6 app PR B, owner ruling 2026-12-02): the help page's Final places section names the card's two titles in bold and says which stages carry it.
// The titles are read from the English dictionary, so a rename of either moves this test instead of leaving a page that quotes yesterday's words. The page text
// is read whole, and its claims are checked against the product's own rule: the card is on a bracket that feeds no later stage; a Plate has its own title; a
// qualifying knockout has none; and the note about places below the semi-finals is described as the card says it, never as the old "follow the elimination round".
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "@/dictionaries/en/ui.json";

const dict = en as Record<string, string>;
const text = readFileSync(join(process.cwd(), "content/help/divisions/bracket-view.md"), "utf8");
const section = text.slice(text.indexOf("## Final places"), text.indexOf("## Print a poster"));

describe("help: the Final places section says what the card and its notes say", () => {
  it("anti-vacuity: the section was found, and the dictionary holds both titles and the note", () => {
    expect(section.length, "the section is not empty").toBeGreaterThan(500);
    expect(section.startsWith("## Final places")).toBe(true);
    for (const k of ["finalPlaces.title", "finalPlaces.titlePlate", "finalPlaces.noteKnockoutPlayOff"]) expect(typeof dict[k], k).toBe("string");
  });

  it("both titles are named in bold, exactly as the dictionary spells them", () => {
    expect(section).toContain(`**${dict["finalPlaces.title"]}**`);
    expect(section).toContain(`**${dict["finalPlaces.titlePlate"]}**`);
  });

  it("it says the card is on a bracket that feeds no later stage, a qualifying knockout has none, a Plate has its own, and the main draw of a Knockout + Plate keeps its card", () => {
    expect(section).toMatch(/does not feed a later stage/);
    expect(section).toMatch(/qualifying knockout[^.]*has no card/);
    expect(section).toMatch(/\*\*Plate\*\* stage[^.]*card titled \*\*Plate places\*\*/);
    // Both ways the product builds a Plate (the Knockout + Plate template's `firstLosses`, and a named round's `roundLosers`) are named, and neither is
    // narrowed to the first round alone.
    expect(section).toMatch(/lost their first match/);
    expect(section).toMatch(/losers of a round you name/);
    expect(section).toMatch(/main draw of a Knockout \+ Plate keeps its \*\*Final places\*\* card/);
  });

  it("below the semi-finals it says what the card's note says (not decided by a match, not listed), and no longer promises an order the card does not show", () => {
    expect(dict["finalPlaces.noteKnockoutPlayOff"]).toContain("aren't decided by a match");
    expect(section).toContain("not decided by a match");
    expect(section).toMatch(/does not list them/);
    expect(section).not.toMatch(/follow the elimination round/);
  });
});
