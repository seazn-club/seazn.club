// Copy-truth, every sport (fix round 1 of W6 app PR B Task 0, after the engine 11.0.0 bump put "head-to-head re-applied" into football's
// own order and left football.md's cascade without it): a sport's help page that states the division's "Tie-break cascade" must state the
// order the sport DECLARES for a league, in the words the Standings tab prints it in. The expected line is built from the engine's own
// declaration (`defaultOrderOf`) and the blog's reading of the Standings tab's labels (`standingsLabel`), never typed here.
//
// Two named exceptions, each asserted to still be true so the list cannot rot: pages that do not state a cascade at all, and a page that
// words the steps more briefly than the tab does (a pre-existing difference, recorded in the fix round's report, not changed here).
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defaultOrderOf, forEachSport } from "@seazn/engine/testkit";
import { standingsLabel } from "@/blog/labels-screens";

/** The help page of each sport module key (chess is the `boardgame` module). */
const PAGE_OF = (key: string) => (key === "boardgame" ? "chess" : key);
const PAGE_DIR = join(process.cwd(), "content/help/sports");

const NO_CASCADE_STATED: readonly string[] = ["badminton", "hockey"];
const BRIEFER_WORDING: readonly string[] = ["tennis"];

const cascadeOf = (md: string): string | null => {
  const at = md.indexOf('"Tie-break cascade": ');
  if (at < 0) return null;
  return md.slice(at + '"Tie-break cascade": '.length).split(/\.\s|\.$/, 1)[0] ?? null;
};

describe("help: each sport's page states the cascade its league order declares", () => {
  it("every page that states a cascade states the declared order, and the exceptions are still exceptions", () => {
    let matched = 0;
    let noCascade = 0;
    let briefer = 0;
    const visited = forEachSport(({ module }) => {
      const page = join(PAGE_DIR, `${PAGE_OF(module.key)}.md`);
      expect(existsSync(page), `${module.key}: its help page ${page} exists`).toBe(true);
      const order = defaultOrderOf(module, "league");
      expect(order[order.length - 1], `${module.key}: the declared order ends on drawing of lots`).toBe("lots");
      const labels = order.map((k) => standingsLabel(k, module.key));
      const want = `${labels.slice(0, -1).join(", ")}, then a ${labels[labels.length - 1]}`;
      const stated = cascadeOf(readFileSync(page, "utf8"));
      if (NO_CASCADE_STATED.includes(module.key)) {
        expect(stated, `${module.key}: listed as stating no cascade, so it must state none`).toBeNull();
        noCascade++;
      } else if (BRIEFER_WORDING.includes(module.key)) {
        expect(stated, `${module.key}: listed as wording the steps briefly, so it must state a cascade`).not.toBeNull();
        expect(stated, `${module.key}: ... that differs from the tab's wording`).not.toBe(want);
        briefer++;
      } else {
        expect(stated, `${module.key}: the page states the cascade the module declares`).toBe(want);
        matched++;
      }
    });
    expect(visited, "anti-vacuity: the registry's sports").toBeGreaterThan(0);
    expect(matched, "anti-vacuity: pages checked against the declaration").toBeGreaterThan(0);
    expect(matched + noCascade + briefer, "every sport is checked or a named exception").toBe(visited);
  });
});
