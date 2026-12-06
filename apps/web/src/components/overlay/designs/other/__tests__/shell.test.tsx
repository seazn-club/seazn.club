// Per-sport overlay group 3 H6 (C1) - the SHELL the carrom, generic (and, in H8, chess) rows plug into: the header strip, the two rows
// and their grid, whatever cells a sport hands it. Driven with hand-built rows on purpose: this file proves the SHELL (every sport's
// cells, a missing header, a malformed pair), and the sports' own readings are `carrom.test.tsx` / `generic.test.tsx` over real ledgers.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BoxShell, columnsOf, type OtherCell, type OtherHead, type OtherRow } from "../box-shell";
import { allOf, textOf } from "./_other-frames";

const row = (side: 0 | 1, over: Partial<OtherRow> = {}): OtherRow => ({ side, label: side === 0 ? "RAMAN" : "LIN", mark: null, kit: null, winner: false, cells: [], ...over });
const cells = (...values: string[]): OtherCell[] => values.map((value) => ({ kind: "game", value }));
const draw = (rows: readonly [OtherRow, OtherRow], header: OtherHead | null = { label: "GAME 1 · BOARD 2 OF 8", timer: null }, decided = false, sport = "carrom"): string =>
  renderToStaticMarkup(createElement(BoxShell, { sport, header, rows, decided }));

describe("BoxShell", () => {
  it("draws the header strip and two rows for the cells of any sport: carrom's columns, generic's one cell, a row with none", () => {
    const shapes: { name: string; rows: [OtherRow, OtherRow]; want: number }[] = [
      { name: "carrom: three games and the live cell", rows: [row(0, { cells: cells("25", "14", "9") }), row(1, { cells: cells("11", "25", "9") })], want: 3 },
      { name: "generic: the engine's one line", rows: [row(0, { cells: cells("W") }), row(1, { cells: cells("L") })], want: 1 },
      { name: "a sport with no cell yet", rows: [row(0), row(1)], want: 0 },
    ];
    let checked = 0;
    for (const s of shapes) {
      const html = draw(s.rows);
      expect(allOf(html, "ot-head"), `${s.name}: one header strip`).toHaveLength(1);
      expect(textOf(html, "ot-head-label"), s.name).toBe("GAME 1 · BOARD 2 OF 8");
      expect(allOf(html, "ovl-side-home"), `${s.name}: the home row`).toHaveLength(1);
      expect(allOf(html, "ovl-side-away"), `${s.name}: the away row`).toHaveLength(1);
      expect(textOf(html, "ot-label-0"), s.name).toBe("RAMAN");
      expect(textOf(html, "ot-label-1"), s.name).toBe("LIN");
      for (const side of [0, 1]) expect(allOf(html, `ot-cell-${side}-\\d+`), `${s.name}: row ${side}'s cells`).toHaveLength(s.want);
      checked++;
    }
    expect(checked, "every shape drawn").toBe(shapes.length);
  });

  it("the header carries a timer beside its label only when it has one; a null header draws no strip and the rows still draw", () => {
    const withTimer = draw([row(0), row(1)], { label: "LIVE", timer: "12:41" });
    expect(textOf(withTimer, "ot-head-timer")).toBe("12:41");
    expect(allOf(draw([row(0), row(1)], { label: "LIVE", timer: null }), "ot-head-timer"), "no timer, no element").toHaveLength(0);
    const bare = draw([row(0), row(1)], null);
    expect(allOf(bare, "ot-head"), "no strip").toHaveLength(0);
    expect(textOf(bare, "ot-label-0"), "the rows draw").toBe("RAMAN");
  });

  it("a mark leads a row (coin white or black, the winner's tick); the kit bar is drawn only where a side has a colour", () => {
    const html = draw([
      row(0, { mark: { kind: "coin", colour: "white" }, kit: "#ff0066" }),
      row(1, { mark: { kind: "coin", colour: "black" }, kit: "#0066ff" }),
    ]);
    expect(allOf(html, "ot-mark-0")[0]!.tag).toContain('data-mark="white"');
    expect(allOf(html, "ot-mark-1")[0]!.tag).toContain('data-mark="black"');
    expect(html).toMatch(/data-testid="ot-bar-0"[^>]*background:#ff0066|background:#ff0066[^>]*data-testid="ot-bar-0"/);
    expect(allOf(html, "ot-bar-1"), "the other side's bar").toHaveLength(1);
    const ticked = draw([row(0, { mark: { kind: "tick" }, winner: true }), row(1)], undefined, true);
    expect(allOf(ticked, "ot-mark-0")[0]!.tag).toContain('data-mark="tick"');
    expect(ticked).toContain('data-decided="true"');
    expect(allOf(ticked, "ovl-side-home")[0]!.tag, "the winner's row says so").toContain('data-winner="true"');
    expect(allOf(draw([row(0), row(1)]), "ot-bar-0"), "no colour, no bar").toHaveLength(0);
  });

  it("the chess additions (H8): a colour tile leads a row in the colour it plays, an engine line is drawn on the box's own ink (never lime), a loser's name reads dim, and the chip sits between the label and the timer", () => {
    const html = draw([
      row(0, { mark: { kind: "tile", colour: "white" }, winner: true, cells: [{ kind: "result", value: "1" }] }),
      row(1, { mark: { kind: "tile", colour: "black" }, loser: true, cells: [{ kind: "line", value: "0", tone: "lost" }] }),
    ], { label: "BOARD 3 · RAPID 15+10", timer: null, chip: "TIE-BREAK" }, true, "boardgame");
    expect(allOf(html, "ot-mark-0")[0]!.tag, "white tile").toContain('data-mark="white"');
    expect(allOf(html, "ot-mark-1")[0]!.tag, "black tile").toContain('data-mark="black"');
    expect(html, "the tiles are tiles, not coins").toContain('class="ot-tile ot-tile--white"');
    expect(html).toContain('class="ot-tile ot-tile--black"');
    expect(allOf(html, "ot-cell-0-0")[0]!.tag, "the winner's figure is the lime result cell").toContain("ot-c--result");
    const loserCell = allOf(html, "ot-cell-1-0")[0]!.tag;
    expect(loserCell, "an engine line is on the box's own ink").toContain("ot-c--line");
    expect(loserCell, "...never lime").not.toContain("ot-c--result");
    expect(loserCell, "...its tone is the dim one").toContain("ot-c--lost");
    expect(allOf(html, "ot-label-0")[0]!.tag, "the winner's name").toContain("ot-nm--win");
    expect(allOf(html, "ot-label-1")[0]!.tag, "the loser's name reads dim").toContain("ot-nm--lose");
    expect(allOf(html, "ot-label-0")[0]!.tag).not.toContain("ot-nm--lose");
    // The chip is the strip's own element, after the label and before any timer.
    expect(textOf(html, "ot-head-chip")).toBe("TIE-BREAK");
    expect(html.indexOf('data-testid="ot-head-label"'), "label first").toBeLessThan(html.indexOf('data-testid="ot-head-chip"'));
    const timed = draw([row(0), row(1)], { label: "BOARD 3", timer: "12:41", chip: "TIE-BREAK" });
    expect(timed.indexOf('data-testid="ot-head-chip"'), "chip before the timer").toBeLessThan(timed.indexOf('data-testid="ot-head-timer"'));
    // Absent, null and empty-of-chip draw no chip element; a row that is no loser carries no dim class.
    expect(allOf(draw([row(0), row(1)], { label: "A", timer: null }), "ot-head-chip"), "no chip field").toHaveLength(0);
    expect(allOf(draw([row(0), row(1)], { label: "A", timer: null, chip: null }), "ot-head-chip"), "a null chip").toHaveLength(0);
    expect(draw([row(0), row(1)]), "an ordinary row is never dim").not.toContain("ot-nm--lose");
  });

  it("the grid has one track per drawn column: mark, [kit bar], name, one per cell, and the strip spans them all", () => {
    const two: [OtherRow, OtherRow] = [row(0, { cells: cells("25", "14") }), row(1, { cells: cells("11", "9") })];
    const plain = columnsOf(two).split(" fit-content(var(--ot-name-max))");
    expect(plain, "the name column is the capped one").toHaveLength(2);
    expect(plain[0]!.trim().split(/\s+/), "the mark's track leads").toHaveLength(1);
    expect(plain[1]!.trim().split(/\s+(?![^()]*\))/).filter(Boolean), "a track per cell").toHaveLength(2);
    const kit: [OtherRow, OtherRow] = [row(0, { kit: "#fff", cells: cells("1") }), row(1, { kit: "#000", cells: cells("0") })];
    expect(columnsOf(kit).split(/\s+(?![^()]*\))/), "one more track for the kit bar").toHaveLength(columnsOf([row(0, { cells: cells("1") }), row(1, { cells: cells("0") })]).split(/\s+(?![^()]*\))/).length + 1);
    expect(draw(two), "the strip spans every track").toMatch(/data-testid="ot-head"[^>]*grid-column:1 \/ -1|grid-column:1 \/ -1[^>]*data-testid="ot-head"/);
  });

  it("GUARD: rows with different numbers of cells are refused by name (the two rows share one set of columns)", () => {
    expect(() => draw([row(0, { cells: cells("25", "14") }), row(1, { cells: cells("11") })])).toThrow(/same number of cells/);
  });
});
