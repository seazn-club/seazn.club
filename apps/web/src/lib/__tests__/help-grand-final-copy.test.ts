// Truth-in-copy guard (W6 app PR B Task 10, fix round 1, I1): two help pages tell an organiser about the double elimination's Grand final choice -
// the bracket page (beside Third place, on the stage card) and the Add a division page (the builder's Format step). Every label and the one
// sentence they quote are read from the English dictionary, and "opens at Reset if needed" is read from the format template's own draft, so a
// change to a label, to the default or to the lock's sentence moves this test instead of leaving a page that says yesterday's thing.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "@/dictionaries/en/ui.json";
import { buildTemplateStages } from "@/lib/format-templates";

const dict = en as Record<string, string>;
const page = (relative: string) => readFileSync(join(process.cwd(), "content/help", relative), "utf8");
const PAGES: [string, string][] = [
  ["divisions/bracket-view.md", page("divisions/bracket-view.md")],
  ["getting-started/add-a-division.md", page("getting-started/add-a-division.md")],
];
const LABEL = dict["grandFinal.label"]!;
const RESET = dict["grandFinal.reset"]!;
const SINGLE = dict["grandFinal.single"]!;
const LOCKED = dict["grandFinal.locked"]!;

describe("help: the Grand final choice is described as the screen shows it", () => {
  it("anti-vacuity: the dictionary holds the labels, and the two pages are the ones read", () => {
    for (const [k, v] of [["label", LABEL], ["reset", RESET], ["single", SINGLE], ["locked", LOCKED]] as const) {
      expect(typeof v, `grandFinal.${k}`).toBe("string");
      expect(v.length, `grandFinal.${k} is not empty`).toBeGreaterThan(3);
    }
    expect(PAGES.map(([name]) => name)).toEqual(["divisions/bracket-view.md", "getting-started/add-a-division.md"]);
  });

  it("each page names the control and both its choices in bold, exactly as the dictionary spells them", () => {
    let checked = 0;
    for (const [name, text] of PAGES) {
      expect(text, `${name}: the control`).toContain(`**${LABEL}**`);
      expect(text, `${name}: the first choice`).toContain(`**${RESET}**`);
      expect(text, `${name}: the second choice`).toContain(`**${SINGLE}**`);
      checked++;
    }
    expect(checked, "pages checked").toBe(2);
  });

  it("each page says a new double elimination opens at the choice the template's own draft is stored with (and never at the other)", () => {
    const drafts = buildTemplateStages("double_elim", { qualified: 4, swissRounds: 3, poolCount: 2, legs: 1 }).filter((d) => d.kind === "double_elim");
    expect(drafts.length, "anti-vacuity: the template draws one double elimination").toBe(1);
    const opensAt = drafts[0]!.config?.bracketReset === true ? RESET : SINGLE;
    const other = opensAt === RESET ? SINGLE : RESET;
    for (const [name, text] of PAGES) {
      expect(text, `${name}: opens at the default`).toMatch(new RegExp(`opens at \\*\\*${opensAt}\\*\\*`));
      expect(text, `${name}: not at the other choice`).not.toMatch(new RegExp(`opens at \\*\\*${other}\\*\\*`));
    }
  });

  it("each page says when the choice can no longer change: once the first grand final has a result", () => {
    for (const [name, text] of PAGES) expect(text, name).toMatch(/until the first grand final has a result/);
  });

  it("the bracket page quotes the lock's sentence verbatim in bold and says what a flip to Single match does to the reset's slot", () => {
    const text = PAGES[0]![1];
    expect(text, "the lock's sentence, verbatim").toContain(`**${LOCKED}**`);
    // the product's own notice says the slot is free again, and that a turned-back-on reset must be placed again
    expect(dict["grandFinal.released"], "premise: the notice says the slot is free again").toContain("free again");
    expect(dict["grandFinal.released"], "premise: and that the new reset match must be placed again").toContain("place the new reset match again");
    expect(text).toMatch(/free again/);
    expect(text).toMatch(/has no time or court yet/);
  });
});
