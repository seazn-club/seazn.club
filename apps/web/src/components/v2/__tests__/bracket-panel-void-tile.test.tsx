// W6 Task 14c (owner option C, staff half): in the ORGANISER's double-elimination bracket a stored void line is a dashed, empty tile saying
// "No match" - no names, no link to a match page, no status - in the SAME place as the tile it replaces (the lanes keep their geometry). Node env:
// read off the markup; useMsg answers the KEY here (the file's sibling suites mock it the same way), so the copy is asserted as the dictionary's key
// and its words are held by the locale parity test of the dictionaries.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

vi.mock("@/components/i18n/dict-provider", () => ({
  useMsg: () => (key: string) => key,
}));

import { BracketPanel } from "../bracket-panel";

const FIX = (id: string, round: number, seq: number, home: string | null, away: string | null, outcome: unknown, status: string, no: number) => ({
  id, stage_id: "st1", division_id: "d1", pool_id: null, round_no: round, seq_in_round: seq, fixture_no: no, home_entrant_id: home, away_entrant_id: away,
  home_slot_label: null, away_slot_label: null, scheduled_at: null, venue: null, court_label: null, officials: null, status, outcome,
  schedule_source: null, schedule_locked: false, created_at: "",
});
type Fx = ReturnType<typeof FIX>;
const names: Record<string, string> = { e1: "Alpha", e2: "Bravo", e3: "Charlie", e4: "Delta" };

/** A 4-entrant double elimination (k=2: WB rounds 1-2, LB rounds 5-6, GF 9). `voidNo` makes that fixture a stored void line. */
function de(voidNo: number | null): Fx[] {
  const rows = [
    FIX("w1", 1, 1, "e1", "e2", null, "scheduled", 1),
    FIX("w2", 1, 2, "e3", "e4", null, "scheduled", 2),
    FIX("wf", 2, 1, null, null, null, "scheduled", 3),
    FIX("l1", 5, 1, null, null, null, "scheduled", 4),
    FIX("lf", 6, 1, null, null, null, "scheduled", 5),
    FIX("gf", 9, 1, null, null, null, "scheduled", 6),
  ];
  return rows.map((f) => (f.fixture_no === voidNo ? { ...f, status: "abandoned" } : f));
}
const panel = (fx: Fx[]) =>
  renderToStaticMarkup(createElement(BracketPanel, { fixtures: fx as never, divisionFixtures: fx as never, entrantNames: names, orgSlug: "org", compSlug: "cup", divSlug: "open" }));
const hrefOf = (no: number) => `href="/o/org/c/cup/d/open/f/${no}"`;
const voidTiles = (html: string) => [...html.matchAll(/<[a-z]+[^>]*data-testid="bracket-void-tile"[^>]*>[\s\S]*?<\/[a-z]+>/g)].map((m) => m[0]);
const styleOf = (el: string) => /style="([^"]*)"/.exec(el)?.[1] ?? "";

describe("W6 the organiser bracket's void tile", () => {
  it("W6 the void line is a dashed 'No match' tile with no link; the other five keep their links", () => {
    const html = panel(de(4));
    const tiles = voidTiles(html);
    expect(tiles.length, "anti-vacuity: exactly one void tile").toBe(1);
    expect(tiles[0], "says No match, by its dictionary key").toContain("bracket.voidTile");
    expect(tiles[0], "dashed").toContain("border-dashed");
    expect(html, "no link to the void line's match page").not.toContain(hrefOf(4));
    let linked = 0;
    for (const no of [1, 2, 3, 5, 6]) {
      expect(html, `fixture ${no} keeps its tile link`).toContain(hrefOf(no));
      linked++;
    }
    expect(linked).toBe(5);
    expect(tiles[0], "no names and no TBD on the void tile").not.toMatch(/bracket\.tbd|Alpha|Bravo/);
  });

  it("W6 the pair: the same shape without the void flag draws its ordinary linked tile and no void tile", () => {
    const html = panel(de(null));
    expect(voidTiles(html)).toEqual([]);
    expect(html).toContain(hrefOf(4));
  });

  it("W6 geometry: the void tile sits exactly where the ordinary tile for that line sits (position, size), so no lane reflows", () => {
    const ordinary = panel(de(null));
    const voided = panel(de(4));
    const ordinaryTile = new RegExp(`<a[^>]*${hrefOf(4)}[^>]*>`).exec(ordinary)![0];
    const voidTile = voidTiles(voided)[0]!;
    expect(styleOf(voidTile), "same left/top/width/height").toBe(styleOf(ordinaryTile));
    expect(styleOf(voidTile).length, "anti-vacuity: the style carries a position").toBeGreaterThan(0);
  });
});
