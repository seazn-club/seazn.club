// W6 app PR B, Task 11 (X-DE-11, R24 picks 3 and 4), the /present half: the big-screen double-elimination slide draws the grand-final reset by the form its
// stored row is in. `reset` rides each fixture on the slide's wire (`BracketSlideFixture.reset`, written by both slide builders from `resetFormOf`): "If needed" in a
// dashed tile before the grand final is settled, an ordinary tile when it is owed or played (no marker), and NOTHING once it is not needed - no tile, no "Reset"
// caption, no reserved column. Node env: read off the real `<Slideshow>` markup, in English.
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { Slideshow } from "@/components/v2/slideshow";
import { slideshowLabels } from "@/server/slideshow-labels";
import type { BracketSlideFixture, Slide } from "@/server/slideshow-data";

const FX = (id: string, round: number, seq: number, home: string | null, away: string | null, extra: Partial<BracketSlideFixture> = {}): BracketSlideFixture => ({
  id, round_no: round, seq_in_round: seq, home, away, home_slot_label: null, away_slot_label: null, line: null, status: "scheduled", ...extra,
});
type Reset = "if_needed" | "not_owed" | "owed" | "played" | null;
/** A four-entrant double elimination (k=2: WB 1-2, LB 5-6, GF 9, reset 10), the reset line in the wire form the slide builders write: `reset` marks the two forms the
 *  slide treats specially (and `noMatch` rides the unneeded one, as before); an owed or played reset is an ordinary node. `null` = no reset line at all. */
function slide(reset: Reset): Slide {
  const rows: BracketSlideFixture[] = [
    FX("w1", 1, 1, "Ants", "Bees"), FX("w2", 1, 2, "Cats", "Dogs"), FX("wf", 2, 1, "TBD", "TBD"), FX("l1", 5, 1, "TBD", "TBD"), FX("lf", 6, 1, "TBD", "TBD"),
    FX("gf", 9, 1, "Ants", "Bees"),
  ];
  if (reset === "if_needed") rows.push(FX("gfr", 10, 1, "Winner of Grand final", "Loser of Grand final", { reset: "if_needed" }));
  if (reset === "not_owed") rows.push(FX("gfr", 10, 1, null, null, { status: "abandoned", reset: "not_owed", noMatch: true }));
  if (reset === "owed") rows.push(FX("gfr", 10, 1, "Bees", "Ants"));
  if (reset === "played") rows.push(FX("gfr", 10, 1, "Ants", "Bees", { status: "decided", line: "2 – 0" }));
  return { kind: "bracket", division: "Open", title: "Double", stageKind: "double_elim", fixtures: rows };
}
const board = (s: Slide) =>
  renderToStaticMarkup(createElement(Slideshow, { competitionId: "c1", title: "Cup", slides: [s], backHref: "/", liveHref: "/live/o/c", labels: slideshowLabels("en") }));
const treeWidth = (h: string) => Number(/<div class="relative mx-auto" style="width:(\d+)px/.exec(h)?.[1] ?? NaN);
const captions = (h: string, word: string) => (h.match(new RegExp(`>${word}<`, "g")) ?? []).length;
const ifNeededTiles = (h: string) => [...h.matchAll(/<[a-z]+[^>]*data-testid="slide-reset-if-needed"[^>]*>[\s\S]*?<\/div>/g)].map((m) => m[0]);

describe("X-DE-11 /present's bracket slide: \"If needed\" before the grand final, nothing once it is not needed", () => {
  it("X-DE-11 an \"if needed\" reset is a dashed tile reading \"If needed\" with no names, under the Reset caption in the reserved column", () => {
    const h = board(slide("if_needed"));
    const tiles = ifNeededTiles(h);
    expect(tiles.length, "anti-vacuity: exactly one if-needed tile").toBe(1);
    expect(tiles[0], "the owner's word").toContain(">If needed<");
    expect(tiles[0], "dashed").toContain("border-dashed");
    // differential: today the tile read the two slot labels ("Winner of Grand final / Loser of Grand final")
    expect(h, "not the slot labels").not.toMatch(/Winner of Grand final|Loser of Grand final/);
    expect(captions(h, "Reset"), "the Reset caption stays over it").toBe(1);
    expect(treeWidth(h), "anti-vacuity: the slide has a width").toBeGreaterThan(0);
    expect(treeWidth(h), "the reserved column: as wide as an owed reset's slide").toBe(treeWidth(board(slide("owed"))));
  });

  it("X-DE-11 the sequence: \"if needed\", then GF1 settles and it is not needed - the tile, the caption and the column go; the slide is as wide as one with no reset", () => {
    const before = board(slide("if_needed"));
    const after = board(slide("not_owed"));
    expect(ifNeededTiles(before).length, "anti-vacuity: the tile was there").toBe(1);
    expect(captions(before, "Reset"), "anti-vacuity: so was the caption").toBe(1);
    expect(ifNeededTiles(after)).toEqual([]);
    expect(after, "no 'If needed' word").not.toContain("If needed");
    expect(captions(after, "Reset"), "no Reset caption").toBe(0);
    const none = board(slide(null));
    expect(treeWidth(none), "anti-vacuity: measured").toBeGreaterThan(0);
    expect(treeWidth(after), "as wide as a bracket with no reset").toBe(treeWidth(none));
    expect(treeWidth(after), "narrower than before").toBeLessThan(treeWidth(before));
    expect(captions(after, "Grand final"), "the grand final's caption stays").toBe(1);
  });

  it("X-DE-11 an owed and a played reset are ordinary tiles with the Reset caption", () => {
    let checked = 0;
    for (const form of ["owed", "played"] as const) {
      const h = board(slide(form));
      expect(captions(h, "Reset"), `${form}: the caption`).toBe(1);
      expect(ifNeededTiles(h), `${form}: not the if-needed tile`).toEqual([]);
      expect(h, `${form}: not the word`).not.toContain("If needed");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(2);
  });

  it("X-DE-11 a void line that is not the reset keeps its blank place and the column (`noMatch` alone does not remove it)", () => {
    const s = slide("owed");
    if (s.kind !== "bracket") throw new Error("test rig: a bracket slide");
    const withDead = { ...s, fixtures: s.fixtures.map((f) => (f.id === "l1" ? { ...f, noMatch: true as const, status: "abandoned" } : f)) };
    expect(treeWidth(board(withDead)), "the slide keeps every column").toBe(treeWidth(board(s)));
    expect(captions(board(withDead), "Reset"), "and the Reset caption").toBe(1);
  });
});
