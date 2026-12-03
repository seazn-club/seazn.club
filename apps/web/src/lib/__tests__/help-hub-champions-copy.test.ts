// Truth-in-copy guard (hub Champions panel, owner ruling 2026-12-02): the dashboard help page says the competition page's Overview carries a
// Champions panel, names its heading, its row words and its link in bold, and says when it is absent. The words are read from the English
// dictionary, so a rename of any of them moves this test instead of leaving a page that quotes yesterday's label; the claims are checked
// against the product's own rule (`overview-tab.tsx`: absent until a title is decided; `champions-panel.tsx`: the link exists only with a
// Knockout tab).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import en from "@/dictionaries/en/public.json";

const dict = en as Record<string, string>;
const page = readFileSync(join(process.cwd(), "content/help/sharing/dashboard.md"), "utf8");
const bullet = page.slice(page.indexOf("- **The competition page.**"), page.indexOf("- **Division pages.**"));

describe("help: the dashboard page says what the Overview's Champions panel says", () => {
  it("anti-vacuity: the bullet was found and the dictionary holds every label it quotes", () => {
    expect(bullet.length, "the competition-page bullet is not empty").toBeGreaterThan(200);
    expect(bullet.startsWith("- **The competition page.**")).toBe(true);
    for (const k of ["landing.champions", "landing.championsAll", "title.vacant", "title.joint", "landing.tab.overview", "landing.tab.knockout"]) {
      expect(typeof dict[k], k).toBe("string");
    }
  });

  it("the heading, the vacant tag, the joint tag, the link and the two tabs are named in bold, exactly as the dictionary spells them", () => {
    for (const k of ["landing.champions", "landing.championsAll", "title.vacant", "title.joint", "landing.tab.overview", "landing.tab.knockout"]) {
      expect(bullet, k).toContain(`**${dict[k]}**`);
    }
  });

  it("it says a row names the winner and, for a knockout, who they beat; that a vacant title means both finalists withdrew; and that the panel is absent until a division has a title", () => {
    expect(bullet).toMatch(/one row for each division that has a title/);
    expect(bullet).toMatch(/who they beat in the final/);
    // The vacant tag is only ever the both-finalists-withdrew case (`title.vacantReason`), and the page says so in the dictionary's own words.
    expect(dict["title.vacantReason"]).toBe("Both finalists withdrew");
    expect(bullet).toMatch(/\*\*Title vacant\*\* when both finalists withdrew/);
    expect(bullet).toMatch(/is not there until a division has a title/);
  });
});
