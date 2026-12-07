// Hall TV Task 4: the contract EVERY TV design keeps, swept over every design the table can hand out (its rows plus the
// fallback), counted. A design added later inherits these by being registered (the overlay's `design-contract.test.tsx`, same
// idea). What the generic design draws in detail is `generic-design.test.tsx`.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { forEachSport } from "@seazn/engine/testkit";
import { SPORT_PALETTES } from "@/components/v2/scorepad/v3/sport-theme";
import { DESIGN_BY_SPORT, GENERIC_DESIGN, designFor } from "../index";
import { TV_STATES, type TvDesign, type TvFrame, type TvState } from "../types";
import { LONG_URL, SCORING_URL, SIDES, countOf, frameOf, keyLabels, matchOf, partOf, wordsOf } from "./_frame";

const DESIGNS: readonly TvDesign[] = [...new Set([...Object.values(DESIGN_BY_SPORT), GENERIC_DESIGN])];

const board = (d: TvDesign, frame: TvFrame): string => renderToStaticMarkup(createElement(d.Board, { frame }));
const cell = (d: TvDesign, frame: TvFrame): string => renderToStaticMarkup(createElement(d.WallCell, { frame }));

/** Every frame shape the contract sweeps: each state, with and without a match, the QR on and off, and every health. */
function frames(): { name: string; frame: TvFrame }[] {
  const out: { name: string; frame: TvFrame }[] = [];
  for (const state of TV_STATES) {
    for (const hasMatch of [true, false]) {
      for (const qr of [null, SCORING_URL]) {
        for (const health of ["live", "stale", "offline"] as const) {
          out.push({
            name: `${state} match=${hasMatch} qr=${qr !== null} ${health}`,
            frame: frameOf({
              state,
              match: hasMatch ? matchOf({ status: state === "live" ? "in_play" : "scheduled", serving: 0 }) : null,
              qr: { scoring: qr },
              health,
              sponsor: { name: "Northfield Sports", logoUrl: null, colour: null },
            }),
          });
        }
      }
    }
  }
  return out;
}

describe("the TV design contract", () => {
  it("PREMISE: the sweep has designs, states and frames to sweep", () => {
    expect(DESIGNS.length).toBeGreaterThan(0);
    expect(DESIGNS).toContain(GENERIC_DESIGN);
    expect(TV_STATES.length).toBe(4);
    expect(frames().length).toBe(TV_STATES.length * 2 * 2 * 3);
  });

  // A design only DRAWS its frame: every timer, fetch and piece of state is the core's. React throws on a hook called outside a
  // render, so calling each design's top components as plain functions, over every frame shape, proves they hold none.
  it("every design's Board and WallCell are hookless (called as plain functions, over every frame shape)", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      for (const { name, frame } of frames()) {
        expect(() => (d.Board as unknown as (p: { frame: TvFrame }) => unknown)({ frame }), `Board × ${name}`).not.toThrow();
        expect(() => (d.WallCell as unknown as (p: { frame: TvFrame }) => unknown)({ frame }), `WallCell × ${name}`).not.toThrow();
        checked += 2;
      }
    }
    expect(checked, "designs × frames × 2").toBe(DESIGNS.length * frames().length * 2);
    expect(checked, "0 checked is a failure").toBeGreaterThan(0);
  });

  it("every state renders, with a match and with none, without throwing, and says which screen it drew", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      for (const state of TV_STATES) {
        for (const hasMatch of [true, false]) {
          const frame = frameOf({ state, match: hasMatch ? matchOf({ status: state === "live" ? "in_play" : "scheduled" }) : null });
          const b = board(d, frame);
          const root = partOf(b, "tv-board");
          expect(root, `${state} match=${hasMatch}: a board`).not.toBeNull();
          // A live screen with no match is bad data: it draws the between-matches screen, never a blank scoreboard.
          const drew: TvState = state === "live" && !hasMatch ? "upnext" : state;
          expect(root, `${state} match=${hasMatch}`).toContain(`data-state="${drew}"`);
          const c = cell(d, frame);
          expect(partOf(c, "tv-cell"), `${state} match=${hasMatch}: a wall cell`).not.toBeNull();
          checked++;
        }
      }
    }
    expect(checked).toBe(DESIGNS.length * TV_STATES.length * 2);
  });

  // The owner's wording rule (and the repo's): no English in a design. Every label is a sentinel carrying its own key, so a word
  // that is not one of them, the frame's own data (names, court, sponsor) or a figure is a hardcoded string.
  it("every word a design draws is the frame's: a label, a name, a court, a sponsor or a figure", () => {
    const data = [...SIDES.map((s) => s.name), "Court 3", "Northfield Sports"];
    let checked = 0;
    let words = 0;
    for (const d of DESIGNS) {
      for (const { name, frame } of frames()) {
        for (const [which, markup] of [["Board", board(d, frame)], ["WallCell", cell(d, frame)]] as const) {
          for (const w of wordsOf(markup)) {
            let rest = w.replace(/⟦[A-Za-z]+⟧/g, " ");
            for (const s of data) rest = rest.split(s).join(" ");
            expect(/\p{L}/u.test(rest), `${which} × ${name}: "${w}" holds words of its own`).toBe(false);
            words++;
          }
          checked++;
        }
      }
    }
    expect(checked).toBe(DESIGNS.length * frames().length * 2);
    expect(words, "anti-vacuity: words were read").toBeGreaterThan(0);
  });

  // THE SCORING QR (spec §5.4). One QR on a TV screen, only the scoring one, only where there is a match to score, never on the
  // wall. Each negative has its positive pair: a sweep that found no QR anywhere would pass every "absent" check.
  it("the scoring QR draws iff the frame carries one and there is a match to score (live or up next); at most one QR, ever", () => {
    let drawn = 0;
    let absent = 0;
    for (const d of DESIGNS) {
      for (const state of TV_STATES) {
        for (const hasMatch of [true, false]) {
          const frame = frameOf({ state, match: hasMatch ? matchOf({ status: state === "live" ? "in_play" : "scheduled" }) : null, qr: { scoring: SCORING_URL } });
          const b = board(d, frame);
          const qrs = countOf(b, "tv-qr");
          const scorable = (state === "live" || state === "upnext") && hasMatch;
          expect(qrs, `${state} match=${hasMatch}`).toBe(scorable ? 1 : 0);
          if (scorable) drawn++;
          else absent++;
          // Off: the same frame without the URL has none.
          expect(countOf(board(d, { ...frame, qr: { scoring: null } }), "tv-qr"), `${state} match=${hasMatch} qr off`).toBe(0);
        }
      }
    }
    expect(drawn, "positive pair: the QR drew somewhere").toBeGreaterThan(0);
    expect(absent, "negative pair: and was refused somewhere").toBeGreaterThan(0);
  });

  // A URL the encoder cannot draw (empty, blank, longer than any symbol holds) must never take a screen down: a design is hookless
  // and a throw in it is a blank TV in a hall. The core already turns an empty URL into null; a design refuses what is left.
  it("an empty, blank or unencodable scoring URL draws no QR and throws nowhere, on any state, board or wall (positive pair: a real URL draws)", () => {
    const bad = ["", "   ", LONG_URL];
    let checked = 0;
    for (const d of DESIGNS) {
      for (const state of TV_STATES) {
        for (const hasMatch of [true, false]) {
          for (const url of bad) {
            const frame = frameOf({ state, match: hasMatch ? matchOf({ status: state === "live" ? "in_play" : "scheduled" }) : null, qr: { scoring: url } });
            const label = `${state} match=${hasMatch} url=${JSON.stringify(url).slice(0, 24)}`;
            let b = "";
            expect(() => (b = board(d, frame)), `Board × ${label}`).not.toThrow();
            expect(() => cell(d, frame), `WallCell × ${label}`).not.toThrow();
            expect(countOf(b, "tv-qr"), label).toBe(0);
            expect(partOf(b, "tv-board"), label).toContain('data-qr="off"');
            checked++;
          }
        }
      }
      expect(countOf(board(d, frameOf({ qr: { scoring: SCORING_URL } })), "tv-qr"), "positive pair").toBe(1);
    }
    expect(checked, "designs × states × match × bad urls").toBe(DESIGNS.length * TV_STATES.length * 2 * bad.length);
  });

  it("the wall never shows a QR, even when its frame carries a URL (positive pair: the same frame draws one on a board)", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      for (const state of TV_STATES) {
        const frame = frameOf({ state, match: matchOf({ status: state === "live" ? "in_play" : "scheduled" }), qr: { scoring: SCORING_URL } });
        expect(countOf(cell(d, frame), "tv-qr"), `${state}`).toBe(0);
        expect(cell(d, frame), `${state}: no QR symbol of any kind`).not.toMatch(/<svg[^>]*viewBox="0 0 \d+ \d+"[^>]*shape-rendering="crispEdges"/);
        checked++;
      }
      expect(countOf(board(d, frameOf({ qr: { scoring: SCORING_URL } })), "tv-qr"), "positive pair").toBe(1);
    }
    expect(checked).toBe(DESIGNS.length * TV_STATES.length);
  });

  it("there is no follow QR: a QR board draws exactly one QR, the scoring one, and never says follow", () => {
    const frame = frameOf({ qr: { scoring: SCORING_URL }, sponsor: { name: "Northfield Sports", logoUrl: null, colour: null } });
    let checked = 0;
    for (const d of DESIGNS) {
      const b = board(d, frame);
      expect(b.toLowerCase(), "no follow wording").not.toContain("follow");
      expect(countOf(b, "tv-qr"), "exactly one QR: the scoring one").toBe(1);
      checked++;
    }
    expect(checked).toBe(DESIGNS.length);
  });

  // The owner ruling is "no other-court chips". A chip is an element, so the witness is the INVENTORY of parts a board may draw:
  // every data-testid across every frame shape must be on this list (a chip of other courts would be a part that is not). The list
  // is the design's declared anatomy (the owner's look rulings), not read back from the markup.
  it("a board draws only the parts of the court-as-stage anatomy: no other-court chip, no extra rail (positive pair: every listed part is seen somewhere)", () => {
    const ANATOMY = [
      "tv-board", "tv-mark", "tv-ctx", "tv-clock", "tv-live", "tv-plate-0", "tv-plate-1", "tv-half-0", "tv-half-1", "tv-figure-0", "tv-figure-1",
      "tv-dot", "tv-levels", "tv-qr", "tv-qr-symbol", "tv-strip", "tv-upnext", "tv-standings", "tv-unavailable",
    ];
    const seen = new Set<string>();
    let boards = 0;
    for (const d of DESIGNS) {
      for (const { name, frame } of frames()) {
        const b = board(d, { ...frame, qr: { scoring: frame.qr.scoring ?? null } });
        for (const m of b.matchAll(/data-testid="([^"]+)"/g)) {
          expect(ANATOMY, `${name}: "${m[1]}" is not a part of the court-as-stage anatomy`).toContain(m[1]);
          seen.add(m[1]!);
        }
        boards++;
      }
    }
    expect(boards, "0 boards checked is a failure").toBe(DESIGNS.length * frames().length);
    expect(seen.size, "anti-vacuity: parts were seen").toBeGreaterThan(10);
  });

  it("the bottom strip is the sponsor lockup only, and absent when there is no sponsor (positive pair)", () => {
    let checked = 0;
    for (const d of DESIGNS) {
      const none = board(d, frameOf());
      expect(countOf(none, "tv-strip"), "no sponsor, no strip").toBe(0);
      const some = board(d, frameOf({ sponsor: { name: "Northfield Sports", logoUrl: null, colour: null } }));
      const strip = partOf(some, "tv-strip");
      expect(strip, "a sponsor draws the strip").not.toBeNull();
      expect(strip).toContain("Northfield Sports");
      expect(strip).toContain(keyLabels.presentedBy);
      expect(strip, "the strip holds no QR").not.toContain("tv-qr");
      checked++;
    }
    expect(checked).toBe(DESIGNS.length);
  });

  // Every engine sport reaches a design and is painted in its own palette: the sweep reads the sport set from the engine, the
  // expected tokens from the sport-theme table's own declarations.
  it("every engine sport draws a board and a wall cell in its own palette (counted)", () => {
    let withOverride = 0;
    const n = forEachSport(({ key }) => {
      const d = designFor(key);
      for (const markup of [board(d, frameOf({ sportKey: key })), cell(d, frameOf({ sportKey: key }))]) {
        expect(markup, key).toContain(`data-sport="${key}"`);
        const overrides = SPORT_PALETTES[key];
        if (overrides?.board !== undefined) {
          expect(markup, `${key}: its own board colour`).toContain(`--sport-board:${overrides.board}`);
        } else {
          expect(markup, `${key}: no override, so it inherits the product's defaults`).not.toContain("--sport-board");
        }
      }
      if (SPORT_PALETTES[key]?.board !== undefined) withOverride++;
    });
    expect(n, "anti-vacuity: the registry has sports").toBeGreaterThan(0);
    expect(withOverride, "anti-vacuity: some sport carries a palette override").toBeGreaterThan(0);
    expect(withOverride, "and some does not (the negative pair)").toBeLessThan(n);
  });

  it("an unknown sport key still draws, in the product's default palette (never blank)", () => {
    const frame = frameOf({ sportKey: "no-such-sport" });
    const d = designFor("no-such-sport");
    expect(d).toBe(GENERIC_DESIGN);
    const b = board(d, frame);
    expect(partOf(b, "tv-board")).not.toBeNull();
    expect(partOf(b, "tv-figure-0")).not.toBeNull();
    expect(b).not.toContain("--sport-board");
  });
});
