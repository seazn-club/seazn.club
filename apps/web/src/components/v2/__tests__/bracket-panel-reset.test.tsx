// W6 app PR B, Task 11 (X-DE-11, R24 picks 3 and 4): the ORGANISER's double-elimination bracket draws the grand-final reset by the form its stored row is in
// (`lib/reset-row.ts`, told by `ext_key`, never by `conditional`): "If needed" in a dashed tile before the grand final is settled, an ordinary tile when the
// reset is owed or played, and NOTHING once it is not needed - no tile, no "Reset" caption, no reserved column. Node env: read off the markup; `useMsg`
// answers the KEY (the file's sibling suites mock it the same way), and the words behind the keys are held by the dictionaries' own tests.
// Sport-free by construction (M6): the reset's forms are told by stored columns (ext_key, status, outcome, the two seats) that no sport's rule reads, and nothing in this renderer / builder reads a sport field to decide them, so ONE sport (or none) is the whole input space - the hub and match-page builders, which do take a sport, sweep the registry in server/public-site/__tests__/if-needed-header.test.ts.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";

vi.mock("@/components/i18n/dict-provider", () => ({
  useMsg: () => (key: string) => key,
}));

import { BracketPanel } from "../bracket-panel";

type Fx = {
  id: string; stage_id: string; division_id: string; pool_id: null; round_no: number; seq_in_round: number; fixture_no: number;
  home_entrant_id: string | null; away_entrant_id: string | null; home_slot_label: null; away_slot_label: null; scheduled_at: null; venue: null;
  court_label: null; officials: null; status: string; outcome: unknown; schedule_source: null; schedule_locked: boolean; created_at: string;
  ext_key?: string | null; conditional?: boolean; is_final?: boolean;
};
const FIX = (id: string, round: number, seq: number, home: string | null, away: string | null, outcome: unknown, status: string, no: number, extra: Partial<Fx> = {}): Fx => ({
  id, stage_id: "st1", division_id: "d1", pool_id: null, round_no: round, seq_in_round: seq, fixture_no: no, home_entrant_id: home, away_entrant_id: away,
  home_slot_label: null, away_slot_label: null, scheduled_at: null, venue: null, court_label: null, officials: null, status, outcome,
  schedule_source: null, schedule_locked: false, created_at: "", ...extra,
});
const names: Record<string, string> = { e1: "Alpha", e2: "Bravo", e3: "Charlie", e4: "Delta" };
const RESET_NO = 7;

/** The reset line in its four stored forms. `conditional` is false on every one: a reset written before that column holds false, and the key tells it. */
const RESET: Record<"if_needed" | "owed" | "not_owed" | "played", Partial<Fx>> = {
  if_needed: { status: "scheduled", outcome: null, home_entrant_id: null, away_entrant_id: null },
  owed: { status: "scheduled", outcome: null, home_entrant_id: "e1", away_entrant_id: "e2" },
  not_owed: { status: "abandoned", outcome: null, home_entrant_id: null, away_entrant_id: null },
  played: { status: "decided", outcome: { kind: "win", winner: "e1", loser: "e2" }, home_entrant_id: "e1", away_entrant_id: "e2" },
};

/** A 4-entrant double elimination (k=2: WB rounds 1-2, LB rounds 5-6, GF 9, reset 10). `reset` is the reset line's stored form; null = no reset line at all. */
function de(reset: Partial<Fx> | null, resetExtra: Partial<Fx> = { ext_key: "gf-reset", conditional: false, is_final: true }): Fx[] {
  const rows = [
    FIX("w1", 1, 1, "e1", "e2", null, "scheduled", 1),
    FIX("w2", 1, 2, "e3", "e4", null, "scheduled", 2),
    FIX("wf", 2, 1, null, null, null, "scheduled", 3),
    FIX("l1", 5, 1, null, null, null, "scheduled", 4),
    FIX("lf", 6, 1, null, null, null, "scheduled", 5),
    FIX("gf", 9, 1, "e1", "e2", null, "scheduled", 6, { ext_key: "gf", is_final: true }),
  ];
  if (reset !== null) rows.push(FIX("gfr", 10, 1, null, null, null, "scheduled", RESET_NO, { ...reset, ...resetExtra }));
  return rows;
}
const panel = (fx: Fx[]) =>
  renderToStaticMarkup(createElement(BracketPanel, { fixtures: fx as never, divisionFixtures: fx as never, entrantNames: names, orgSlug: "org", compSlug: "cup", divSlug: "open" }));
const hrefOf = (no: number) => `href="/o/org/c/cup/d/open/f/${no}"`;
const treeWidth = (html: string) => Number(/data-testid="bracket-panel-de"[\s\S]*?<div class="relative" style="width:(\d+)px/.exec(html)?.[1] ?? NaN);
const resetTiles = (html: string) => [...html.matchAll(/<[a-z]+[^>]*data-testid="bracket-reset-if-needed"[^>]*>[\s\S]*?<\/[a-z]+>/g)].map((m) => m[0]);
const captions = (html: string, key: string) => (html.match(new RegExp(`>${key}<`, "g")) ?? []).length;

describe("X-DE-11 the console bracket: \"If needed\" before the grand final is settled", () => {
  it("X-DE-11 an \"if needed\" reset is a dashed tile reading the owner's word, with no names - under the Reset caption, in the reserved column", () => {
    const html = panel(de(RESET.if_needed));
    const tiles = resetTiles(html);
    expect(tiles.length, "anti-vacuity: exactly one if-needed tile").toBe(1);
    expect(tiles[0], "the word, by its dictionary key").toContain("fixture.status.ifNeeded");
    expect(tiles[0], "dashed").toContain("border-dashed");
    expect(tiles[0], "no names and no TBD").not.toMatch(/bracket\.tbd|Alpha|Bravo/);
    // differential: today the tile read two slot labels ("Winner of R9·1 / Loser of R9·1"), a promise of a match
    expect(tiles[0], "not the two slot labels").not.toMatch(/slot\.|Winner of|Loser of/);
    expect(captions(html, "bracket.reset"), "the Reset caption stays over it").toBe(1);
    // The pair: the reserved column is there - as wide as an owed reset's.
    expect(treeWidth(html), "anti-vacuity: the tree has a width").toBeGreaterThan(0);
    expect(treeWidth(html)).toBe(treeWidth(panel(de(RESET.owed))));
  });

  it("X-DE-11 fix round 1 (M2) the word is never clipped: no `truncate` on its span (its overflow clip cut the italic final \"d\"), and `pr-1` leaves the italic overhang its room", () => {
    const tiles = resetTiles(panel(de(RESET.if_needed)));
    expect(tiles.length, "anti-vacuity: the tile is there").toBe(1);
    const label = /<span class="([^"]*)">fixture\.status\.ifNeeded<\/span>/.exec(tiles[0]!);
    expect(label, "the word sits in its own span").not.toBeNull();
    const tokens = label![1]!.split(" ");
    expect(tokens, "no overflow clip on the word").not.toContain("truncate");
    expect(tokens, "the italic overhang's room").toContain("pr-1");
    expect(tiles[0], "and the tile is italic - the reason for the room").toContain("italic");
  });

  it("X-DE-11 the sequence: the reset is \"if needed\", then GF1 settles and it is not needed - the tile, the caption and the column go; and a reset-less bracket is the same size", () => {
    const before = panel(de(RESET.if_needed));
    const after = panel(de(RESET.not_owed));
    expect(resetTiles(before).length, "anti-vacuity: the tile was there").toBe(1);
    expect(captions(before, "bracket.reset"), "anti-vacuity: so was the caption").toBe(1);
    expect(resetTiles(after), "no if-needed tile").toEqual([]);
    expect(after, "no void tile either (the unneeded reset is not 'No match')").not.toContain('data-testid="bracket-void-tile"');
    expect(after, "no 'If needed' word at all").not.toContain("fixture.status.ifNeeded");
    expect(captions(after, "bracket.reset"), "no Reset caption").toBe(0);
    expect(after, "no link to the reset's match page").not.toContain(hrefOf(RESET_NO));
    // The oracle for the width is a bracket that never had a reset line (a reset-off division): the same tree.
    const none = panel(de(null));
    expect(treeWidth(none), "anti-vacuity: measured").toBeGreaterThan(0);
    expect(treeWidth(after), "the column is gone: as wide as a bracket with no reset").toBe(treeWidth(none));
    expect(treeWidth(after), "and narrower than before").toBeLessThan(treeWidth(before));
    // the grand final itself is untouched
    expect(after).toContain(hrefOf(6));
  });

  it("X-DE-11 an owed reset and a played reset are ordinary tiles: linked, named, with the Reset caption", () => {
    let checked = 0;
    for (const form of ["owed", "played"] as const) {
      const html = panel(de(RESET[form]));
      expect(html, `${form}: linked`).toContain(hrefOf(RESET_NO));
      expect(html, `${form}: names`).toContain("Alpha");
      expect(captions(html, "bracket.reset"), `${form}: the Reset caption`).toBe(1);
      expect(html, `${form}: not dashed if-needed`).not.toContain('data-testid="bracket-reset-if-needed"');
      expect(html, `${form}: not the void tile`).not.toContain('data-testid="bracket-void-tile"');
      expect(html, `${form}: not the word`).not.toContain("fixture.status.ifNeeded");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(2);
  });

  it("X-DE-11 told by the key, never by `conditional`: a void-shaped line that only CARRIES `conditional` keeps the 'No match' tile, and a reset row no form can read is an ordinary tile", () => {
    // another line (not the reset) that is the stored void shape and is `conditional`: the draw-dead tile, not removed and not the reset's word
    const other = de(RESET.not_owed, { ext_key: "lb-r0-i0", conditional: true });
    const html = panel(other);
    expect(html, "the draw-dead 'No match' tile").toContain('data-testid="bracket-void-tile"');
    expect(html, "not the reset's word").not.toContain("fixture.status.ifNeeded");
    expect(captions(html, "bracket.reset"), "still the Reset caption: the column is kept (that line is not THE reset)").toBe(1);
    // a cancelled reset has no readable form: neither removed nor the If-needed tile
    const cancelled = panel(de({ status: "cancelled", outcome: null, home_entrant_id: null, away_entrant_id: null }));
    expect(cancelled).toContain(hrefOf(RESET_NO));
    expect(cancelled).not.toContain('data-testid="bracket-reset-if-needed"');
    expect(captions(cancelled, "bracket.reset")).toBe(1);
  });
});

// W6 app PR B, Task 16 fix wave A2 (T86): the tree outgrows its card at every width up to 1280 (the reset column is the last one), so the scroller is a named,
// keyboard-reachable group that fades the edge with more behind it. Rule 23: any scrolling region owes a tabindex, a role and an accessible name; the name is the
// card's OWN heading by reference (no new string), so the id on the `h3` and the `aria-labelledby` on the scroller must be the SAME id.
describe("T86 the console bracket's sideways scroller is a named, focusable group", () => {
  it("the scroller is role=group, tabindex=0, labelled by the card's heading, and the heading carries that id", () => {
    const html = panel(de(RESET.owed));
    const scroller = /<div[^>]*role="group"[^>]*>/.exec(html)?.[0] ?? "";
    expect(scroller, "a scroller group inside the double-elimination card").not.toBe("");
    expect(scroller).toMatch(/\btabindex="0"/);
    expect(scroller).toMatch(/\bclass="[^"]*\boverflow-x-auto\b/);
    const labelledBy = /\baria-labelledby="([^"]+)"/.exec(scroller)?.[1] ?? "";
    expect(labelledBy, "names itself by reference").not.toBe("");
    const heading = new RegExp(`<h3 id="${labelledBy.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}"[^>]*>bracket\\.title</h3>`);
    expect(html, "the id it points at is the card's heading, which reads the card's title key").toMatch(heading);
    expect(html.indexOf("role=\"group\""), "inside the card, after the heading").toBeGreaterThan(html.indexOf(labelledBy));
  });

  it("the group wraps the whole tree - the reset column included - not a fragment of it", () => {
    const html = panel(de(RESET.owed));
    const open = html.indexOf('role="group"');
    const close = html.indexOf("</section>", open);
    const inside = html.slice(open, close);
    expect(inside, "the grand final's tile is inside the scroller").toContain(hrefOf(6));
    expect(inside, "and so is the reset's").toContain(hrefOf(RESET_NO));
  });
});
