// W6 app PR B, Task 11 (X-DE-11, R24 picks 3 and 4), the /present half: the big-screen double-elimination slide draws the grand-final reset by the form its
// stored row is in. `reset` rides each fixture on the slide's wire (`BracketSlideFixture.reset`, written by both slide builders from `resetFormOf`): "If needed" in a
// dashed tile before the grand final is settled, an ordinary tile when it is owed or played (no marker), and NOTHING once it is not needed - no tile, no "Reset"
// caption, no reserved column. Node env: read off the real `<Slideshow>` markup, in English.
// Sport-free by construction (M6): the reset's forms are told by stored columns (ext_key, status, outcome, the two seats) that no sport's rule reads, and nothing in this renderer / builder reads a sport field to decide them, so ONE sport (or none) is the whole input space - the hub and match-page builders, which do take a sport, sweep the registry in server/public-site/__tests__/if-needed-header.test.ts.
import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

import { Slideshow } from "@/components/v2/slideshow";
import { slideshowLabels } from "@/server/slideshow-labels";
import type { BracketSlideFixture, FixtureSlideItem, Slide } from "@/server/slideshow-data";

const FX = (id: string, round: number, seq: number, home: string | null, away: string | null, extra: Partial<BracketSlideFixture> = {}): BracketSlideFixture => ({
  id, round_no: round, seq_in_round: seq, home, away, home_slot_label: null, away_slot_label: null, score: null, status: "scheduled", ...extra,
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
  if (reset === "played") rows.push(FX("gfr", 10, 1, "Ants", "Bees", { status: "decided", score: { kind: "board", figures: [{ main: "2" }, { main: "0" }], columns: [] }, winner: 0 }));
  return { kind: "bracket", key: "bracket:s1", division: "Open", title: "Double", stageKind: "double_elim", fixtures: rows };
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

describe("X-DE-11 fix round 1 (M2) the /present tile shows the whole word", () => {
  it("the tile's label is not clipped: no `truncate` (its overflow clip cut the italic final \"d\"), and `pr-1` leaves the italic overhang its room", () => {
    const tiles = ifNeededTiles(board(slide("if_needed")));
    expect(tiles.length, "anti-vacuity: the tile is there").toBe(1);
    const label = /<span class="([^"]*)">If needed<\/span>/.exec(tiles[0]!);
    expect(label, "the label span is the tile's child").not.toBeNull();
    const tokens = label![1]!.split(" ");
    expect(tokens, "no overflow clip on the word").not.toContain("truncate");
    expect(tokens, "the italic overhang's room").toContain("pr-1");
    expect(tiles[0], "the tile itself is italic - the reason for the room").toContain(" italic ");
  });
});

describe("X-DE-11 fix round 1 (I1) /present's \"Coming up\" list reads \"If needed\" for the reset", () => {
  const item = (home: string, away: string, over: Partial<FixtureSlideItem> = {}): FixtureSlideItem => ({
    home, away, homeLogo: null, awayLogo: null, score: null, status: "scheduled", round: 9, roundName: "Grand final (reset)", ...over,
  });
  const list = (items: FixtureSlideItem[]): Slide => ({ kind: "fixtures", key: "upnext", scene: "upnext", division: "Open", title: "Coming up", items });
  const labels = slideshowLabels("en");
  const rows = (h: string) => h.split("<li ").slice(1);

  it("the marked row draws the word in place of the two slot labels, the vs and the status word; an ordinary row keeps all four", () => {
    const html = board(list([item("Winner of Grand final", "Loser of Grand final", { ifNeeded: true }), item("Ants", "Bees", { round: 3, roundName: "Round 3" })]));
    const [reset, plain] = rows(html);
    expect(rows(html).length, "anti-vacuity: two rows").toBe(2);
    expect(reset, "the marked row").toContain('data-testid="slide-row-if-needed"');
    expect(reset).toContain(`>${labels.ifNeeded}</span>`);
    expect(reset, "no slot label").not.toMatch(/Winner of Grand final|Loser of Grand final/);
    expect(reset, "no 'Scheduled'").not.toContain(labels.status["scheduled"]!);
    expect(reset, "no vs").not.toContain(`>${labels.vs}<`);
    expect(reset, "the round's name stays").toContain("Grand final (reset)");
    expect(plain, "the pair: an ordinary row has no marker").not.toContain('data-testid="slide-row-if-needed"');
    expect(plain).toContain("Ants");
    expect(plain).toContain("Bees");
    expect(plain, "and still says Scheduled").toContain(labels.status["scheduled"]!);
  });

  it("every locale's slide carries its own word (the labels are the board's dictionary's)", () => {
    const words = new Set<string>();
    for (const locale of ["en", "es", "fr", "nl"] as const) {
      const l = slideshowLabels(locale);
      const html = renderToStaticMarkup(createElement(Slideshow, { competitionId: "c1", title: "Cup", slides: [list([item("a", "b", { ifNeeded: true })])], backHref: "/", liveHref: "/live/o/c", labels: l }));
      expect(html, locale).toContain(`data-testid="slide-row-if-needed"`);
      expect(html, locale).toContain(`>${l.ifNeeded}</span>`);
      words.add(l.ifNeeded);
    }
    expect(words.size, "four distinct words").toBe(4);
  });
});

// W6 app PR B, Task 16 fix wave A2 (T74): /present is a kiosk and nothing on it scrolls, so the double-elimination slide is SCALED to the width it has (FitToWidth)
// instead of left in a scroller that cut the reset column. The tree keeps its natural size inside the fitter (every position in it is computed in that space);
// the fitter's box is sized to the scaled tree.
describe("T74 /present's double-elimination slide scales to fit rather than scrolling", () => {
  for (const form of ["if_needed", "owed", "not_owed", null] as const) {
    it(`the tree (reset ${form ?? "absent"}) is inside the fitter at its natural width, with no scroller around it`, () => {
      const h = board(slide(form));
      const fitter = h.indexOf('data-testid="fit-to-width"');
      const tree = h.indexOf('<div class="relative mx-auto"');
      expect(fitter, "anti-vacuity: the fitter is on the slide").toBeGreaterThan(-1);
      expect(tree, "anti-vacuity: so is the tree").toBeGreaterThan(-1);
      expect(fitter, "the tree is INSIDE the fitter").toBeLessThan(tree);
      expect(h.slice(fitter, tree), "and the fitter's own box is the tree's width (scale 1 on the server, before any measure)").toContain(`width:${treeWidth(h)}px`);
      expect(h.slice(fitter - 200, tree), "no sideways scroller wraps it").not.toContain("overflow-x-auto");
    });
  }
});
