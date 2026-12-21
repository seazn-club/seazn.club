// X-TP-3 (R24 pick 2A): a bracket's SHARED place - two semi-final losers both 3rd - reads "3" on both rows with a small
// "Shared place" chip, the next row 5, from the stored RANK (C8). Medals follow the rank (two bronze); a joint 1st is two
// leaders; a vacant title (2, 2) has none. A league's level rank is NOT a shared place (positive/negative pair).
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import type { StandingsRow } from "@seazn/engine/competition";
import en from "@/dictionaries/en/public.json";
import es from "@/dictionaries/es/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { StandingsTable } from "../standings-table";

const row = (entrantId: string, rank: number): StandingsRow => ({ entrantId, played: 0, won: 0, drawn: 0, lost: 0, points: 0, metrics: {}, rank });
const names = (ids: string[]) => Object.fromEntries(ids.map((id) => [id, `Entrant ${id}`]));
const render = (ranks: readonly number[], stageKind: string, dict: Dict = en as Dict) => {
  const rows = ranks.map((r, i) => row(String.fromCharCode(97 + i), r));
  return renderToStaticMarkup(
    createElement(StandingsTable, { rows, metricSpecs: [], cascade: [], entrantNames: names(rows.map((r) => r.entrantId)), dict, stageKind }),
  );
};
const chips = (html: string) => [...html.matchAll(/data-testid="standings-shared-place-([a-z])"/g)].map((m) => m[1]);
const BRONZE = "bg-orange-300 text-orange-950";
const GOLD = "bg-amber-300 text-amber-950";

describe("X-TP-3 the table of a bracket's places", () => {
  it("empty case: no rows renders no chip and does not throw", () => {
    expect(chips(render([], "knockout"))).toEqual([]);
  });

  it("strict places (1, 2, 3, 4): no chip", () => {
    expect(chips(render([1, 2, 3, 4], "knockout"))).toEqual([]);
  });

  it("a shared 3rd (1, 2, 3, 3, 5): the two 3rds wear the chip, both bronze, the 5th is plain 5 - differential: today no row said shared", () => {
    const html = render([1, 2, 3, 3, 5], "knockout");
    expect(chips(html)).toEqual(["c", "d"]);
    expect(html.split(BRONZE).length - 1, "two bronze chips").toBe(2);
    expect(html).toContain(">5</span>");
    expect(html).not.toContain(">4</span>");
    expect(html).toContain("Shared place");
  });

  it("the chip never shares the name's flex row below md (a 43-character name was squeezed to four letters at 320, seen in a browser)", () => {
    const html = render([1, 2, 3, 3], "knockout");
    const chip = html.match(/<span data-testid="standings-shared-place-c" class="([^"]*)"/)?.[1] ?? "";
    expect(chip, "the chip was rendered").not.toBe("");
    expect(chip).toContain("max-md:mt-1");
    expect(chip).toContain("whitespace-nowrap");
    expect(chip, "not a shrink-0 sibling of the name inside the flex row").not.toContain("shrink-0");
    // the chip follows the closing of the name's row, it is not inside it
    expect(html).toMatch(/<\/span><span data-testid="standings-shared-place-c"/);
  });

  it("a joint 1st (1, 1, 3, 3, 5): two gold leaders, four chips", () => {
    const html = render([1, 1, 3, 3, 5], "knockout");
    expect(chips(html)).toEqual(["a", "b", "c", "d"]);
    expect(html.split(GOLD).length - 1).toBe(2);
    expect(html.split("bg-amber-50/60").length - 1, "two leader rows").toBe(2);
  });

  it("a vacant title (2, 2, 3, 3): no gold row and no leader", () => {
    const html = render([2, 2, 3, 3], "double_elim");
    expect(html).not.toContain(GOLD);
    expect(html).not.toContain("bg-amber-50/60");
    expect(chips(html)).toEqual(["a", "b", "c", "d"]);
  });

  it("the chip is the locale's words", () => {
    const html = render([1, 2, 3, 3], "knockout", es as Dict);
    expect(html).toContain(es["table.tieBreak.shared_place"]);
    expect(html).not.toContain("Shared place");
  });

  it("negative pair: the same ranks on a league (an unbroken tie) carry no chip", () => {
    expect(chips(render([1, 2, 3, 3, 5], "league"))).toEqual([]);
  });

  // W6 app PR B, Task 3 (X-FR-7, X-FR-9; RB6-R3, ruling 306(b)): a double elimination shares by exit round, so three may share one
  // place. The words are the knockout's own (the chip `table.tieBreak.shared_place`); "5=" is never printed.
  it("W6 a double elimination's 8-draw (1, 2, 3, 4, 5, 5, 7, 7): the four sharing wear the chip, in the chip's own words, the rest do not", () => {
    const html = render([1, 2, 3, 4, 5, 5, 7, 7], "double_elim");
    expect(chips(html)).toEqual(["e", "f", "g", "h"]);
    expect(html).toContain("Shared place");
    expect(html, "ruling 306(b): the number is the stored rank and nothing is appended to it").not.toMatch(/5=|5 =/);
    expect(html).not.toContain(">6</span>");
  });

  it("W6 THREE share 4th (1, 2, 3, 4, 4, 4, 7, 7): it renders - it threw 'held by 3 rows' - with the chip on all five sharing rows", () => {
    const html = render([1, 2, 3, 4, 4, 4, 7, 7], "double_elim");
    expect(chips(html)).toEqual(["d", "e", "f", "g", "h"]);
  });

  it("W6 two at 2nd after a double walkover in the losers' final (1, 2, 2, 4): the chip on the two, none on the champion", () => {
    expect(chips(render([1, 2, 2, 4], "double_elim"))).toEqual(["b", "c"]);
  });

  it("W6 negative pair: three at one rank still throws for a knockout, which shares between two at most (the guard stays for that kind)", () => {
    expect(() => render([1, 2, 3, 3, 3], "knockout")).toThrow(/held by 3 rows/);
    expect(() => render([1, 2, 3, 3, 3], "double_elim")).not.toThrow();
  });
});

// Owner's decision of 2026-12-16 (amends spec D6): "=1" only while the stage is played; complete, the real places and the podium colours.
describe("a tie the lots settled, on the table itself", () => {
  const ids = ["a", "b", "c"];
  const lots = (): StandingsRow[] =>
    ids.map((id, i) => ({ ...row(id, i + 1), points: 1, tieUnbroken: true, tieBreak: { key: "lots", with: ids.filter((o) => o !== id) } }));
  const draw = (stageComplete?: boolean) =>
    renderToStaticMarkup(
      createElement(StandingsTable, {
        rows: lots(), metricSpecs: [], cascade: [], entrantNames: names(ids), dict: en as Dict, stageKind: "league",
        ...(stageComplete === undefined ? {} : { stageComplete }),
      }),
    );
  const SILVER = "bg-slate-300 text-slate-900";

  it("playing: three =1 chips and no podium colour; complete: 1, 2, 3 in gold, silver and bronze", () => {
    const playing = draw(false);
    expect(playing.match(/>=1</g)?.length, "three joint firsts").toBe(3);
    expect([GOLD, SILVER, BRONZE].map((c) => playing.includes(c))).toEqual([false, false, false]);
    expect(draw(), "a caller that does not say is a stage still being played").toBe(playing);
    const done = draw(true);
    expect(done).not.toContain(">=1<");
    expect([">1</span>", ">2</span>", ">3</span>"].map((c) => done.includes(c))).toEqual([true, true, true]);
    expect([GOLD, SILVER, BRONZE].map((c) => done.split(c).length - 1)).toEqual([1, 1, 1]);
  });
});
