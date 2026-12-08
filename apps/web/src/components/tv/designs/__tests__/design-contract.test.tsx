// Hall TV Task 4: the contract EVERY TV design keeps, swept over every design the table can hand out (its rows plus the
// fallback), counted. A design added later inherits these by being registered (the overlay's `design-contract.test.tsx`, same
// idea). What the generic design draws in detail is `generic-design.test.tsx`.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { forEachSport } from "@seazn/engine/testkit";
import { SPORT_PALETTES } from "@/components/v2/scorepad/v3/sport-theme";
import { BADMINTON_DESIGN } from "../badminton/badminton-design";
import { DESIGN_BY_SPORT, GENERIC_DESIGN, designFor } from "../index";
import { TV_STATES, type TvDesign, type TvFrame, type TvState } from "../types";
import { cssRules, designSheetPaths, startsAnimation } from "./_design-sheets";
import { LONG_URL, SCORING_URL, SIDES, STANDINGS, countOf, frameOf, keyLabels, matchOf, partOf, textOf, wordsOf } from "./_frame";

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
              // The fields only one screen draws ride on EVERY frame: a screen that draws them where it should not shows up in the sweeps.
              matchClock: { reading: "63:10", period: "⟦period⟧" },
              nextAt: "14:50",
              standings: STANDINGS,
            }),
          });
        }
      }
    }
  }
  return out;
}

describe("the TV design contract", () => {
  it("PREMISE: the sweep has designs, states and frames to sweep (the generic design and badminton's: two designs today)", () => {
    expect(DESIGNS.length).toBeGreaterThanOrEqual(2);
    expect(DESIGNS).toContain(GENERIC_DESIGN);
    expect(DESIGNS, "a sport's own design is swept, not only the fallback").toContain(BADMINTON_DESIGN);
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
    const names = [...SIDES.map((s) => s.name), ...STANDINGS.rows.map((r) => r.name)];
    // A pair's name may be drawn a player to a line, so each player is the frame's word too (whole names first, longest match).
    const data = [...names, ...names.flatMap((n) => n.split(" / ")), STANDINGS.divisionName, "Court 3", "Northfield Sports"];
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
      "tv-board", "tv-mark", "tv-ctx", "tv-period", "tv-clock", "tv-live", "tv-plate-0", "tv-plate-1", "tv-half-0", "tv-half-1", "tv-figure-0", "tv-figure-1",
      "tv-dot", "tv-levels", "tv-levels-entry", "tv-qr", "tv-qr-symbol", "tv-strip", "tv-upnext", "tv-upnext-at", "tv-standings", "tv-standings-for",
      "tv-table", "tv-table-row", "tv-unavailable",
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
    // EXACT, not "more than ten": a listed part no frame ever draws is an anatomy that has drifted from the boards.
    expect(seen).toEqual(new Set(ANATOMY));
  });

  // The sides' plates: the names the owner reads. The old check summed the two plate testids to 2, which a board drawing plate-0
  // twice and plate-1 never would also satisfy; each is counted on its own, and a duplicate name must still be two plates.
  it("a live board names each side on its own plate: exactly two, plate-0 and plate-1 once each, none of a third entrant (a duplicate name too)", () => {
    const cases: { name: string; sides: [(typeof SIDES)[0], (typeof SIDES)[1]] }[] = [
      { name: "two entrants", sides: [SIDES[0], SIDES[1]] },
      { name: "both sides share one name (a duplicate)", sides: [SIDES[0], { ...SIDES[1], name: SIDES[0].name }] },
    ];
    let checked = 0;
    for (const d of DESIGNS) {
      for (const c of cases) {
        const b = board(d, frameOf({ match: matchOf({ sides: c.sides }) }));
        expect(countOf(b, "tv-plate-0"), `${c.name}: plate-0 once`).toBe(1);
        expect(countOf(b, "tv-plate-1"), `${c.name}: plate-1 once`).toBe(1);
        expect([...b.matchAll(/data-testid="tv-plate-[^"]*"/g)].length, `${c.name}: no third plate`).toBe(2);
        expect(textOf(partOf(b, "tv-plate-0")!), `${c.name}: plate-0 names side 0`).toBe(c.sides[0].name);
        expect(textOf(partOf(b, "tv-plate-1")!), `${c.name}: plate-1 names side 1`).toBe(c.sides[1].name);
        checked++;
      }
    }
    expect(checked, "designs x cases").toBe(DESIGNS.length * cases.length);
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

  // `data-at` is a sport's own word for WHERE its serving dot rests (badminton: the service court). The sheet that keys on it is loaded
  // on EVERY stage, so the attribute must reach the dot of that sport and no other: a dot of any other sport carrying it would be moved by
  // a sheet that was never meant to touch it. Swept over every engine sport x every server (none, home, away) x board and wall cell,
  // through the design the product picks for the sport, and again through the generic design, which draws every other sport's frame.
  const OWN_SPOT = ["badminton"]; // the sports whose sheet keys on data-at; add one here when its own sheet does
  it("`data-at` is on a badminton dot only: no other sport's Board or WallCell carries it, and the generic design never does (counted)", () => {
    let checked = 0;
    let dots = 0;
    let withAt = 0;
    const keys: string[] = [];
    const n = forEachSport(({ key }) => {
      keys.push(key);
      for (const serving of [null, 0, 1] as const) {
        const frame = frameOf({ sportKey: key, match: matchOf({ serving }) });
        for (const [who, d] of [["its design", designFor(key)], ["the generic design", GENERIC_DESIGN]] as const) {
          for (const [surface, markup] of [["Board", board(d, frame)], ["WallCell", cell(d, frame)]] as const) {
            const at = `${key} / ${who} / ${surface} / serving ${String(serving)}`;
            checked++;
            const dot = partOf(markup, "tv-dot");
            expect(dot === null, `${at}: a dot is drawn exactly when a side serves`).toBe(serving === null);
            if (dot === null) continue;
            dots++;
            if (who === "its design" && OWN_SPOT.includes(key)) {
              expect(dot, `${at}: the sport's own dot names its spot`).toMatch(/data-at="(?:upper|lower|mid)"/);
              withAt++;
            } else {
              expect(markup, `${at}: no data-at anywhere`).not.toContain("data-at");
            }
          }
        }
      }
    });
    expect(n, "anti-vacuity: the registry has sports").toBeGreaterThan(0);
    expect(checked, "sports x servers x (design, generic) x (board, cell)").toBe(n * 3 * 2 * 2);
    expect(dots, "every serving frame drew a dot: the sweep looked at dots").toBe(n * 2 * 2 * 2);
    const own = OWN_SPOT.filter((k) => keys.includes(k)).length;
    expect(own, "every sport that owns a spot is a registered sport").toBe(OWN_SPOT.length);
    expect(withAt, "positive pair: the sport that owns a spot DOES carry it (2 servers x 2 surfaces)").toBe(own * 2 * 2);
  });

  // Motion (spec §5.2: one signal colour, calm). Swept over EVERY design sheet the stage loads, so a sport's own sheet that animates
  // something inherits the rule by being registered: the animation sits behind data-motion="on" (the frame's say-so), and the OS's own
  // reduced-motion setting stops it too, in a block that comes AFTER the animation in the cascade (the same specificity, so the later
  // rule wins; a block written above the animation is dead).
  it("every design sheet that animates gates it behind data-motion=on and stops it under prefers-reduced-motion, AFTER the animation (counted)", () => {
    const MEDIA = /@media\s*\(prefers-reduced-motion:\s*reduce\)/;
    // PREMISE: the reader tells an animation from a stop, and sees where each sits.
    const probe = cssRules(".a{animation:x 1s}@media (prefers-reduced-motion: reduce){.a{animation: none}}.b{animation:  none ;}");
    expect(probe.map(startsAnimation), "an animation starts one; `animation: none` (any spacing) stops one").toEqual([true, false, false]);
    expect(MEDIA.test("@media (prefers-reduced-motion: reduce) {")).toBe(true);

    const sheets = designSheetPaths();
    let animatedRules = 0;
    for (const p of sheets) {
      const css = readFileSync(p, "utf8");
      const animated = cssRules(css).filter(startsAnimation);
      if (animated.length === 0) continue;
      animatedRules += animated.length;
      for (const r of animated) expect(r.selector, `${p}: ${r.selector}`).toContain('[data-motion="on"]');
      const media = MEDIA.exec(css);
      expect(media, `${p}: a prefers-reduced-motion block exists`).not.toBeNull();
      expect(media!.index, `${p}: the reduced-motion block comes after the last animation rule`).toBeGreaterThan(Math.max(...animated.map((r) => r.at)));
      const block = /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?\})\s*\}/.exec(css);
      expect(block, `${p}: the block parses`).not.toBeNull();
      const stopped = cssRules(block![1]!)
        .filter((r) => /animation\s*:\s*none/.test(r.body))
        .flatMap((r) => r.selector.split(",").map((x) => x.trim()));
      for (const sel of animated.flatMap((r) => r.selector.split(",").map((x) => x.trim()))) expect(stopped, `${p}: ${sel} is stopped`).toContain(sel);
    }
    expect(sheets.length, "anti-vacuity: sheets were read (generic and badminton)").toBeGreaterThanOrEqual(2);
    expect(animatedRules, "anti-vacuity: something animates (the serving dot's pulse)").toBeGreaterThan(0);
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

// Task 10 review I2 (2026-12-07): a name a guest typed can be one unbroken 60-character word or 30 emoji, and `overflow-wrap: anywhere`
// alone lets it wrap to six lines and run off the screen (seen at 1280x720). Every side name a design draws, on every frame shape, must be
// BOUNDED by the sheets the page loads: one line cut with an ellipsis (`white-space: nowrap`, here or inherited, with `overflow: hidden`
// and `text-overflow: ellipsis`), or a clamp of at most two lines (`-webkit-line-clamp` with `overflow: hidden`). Read with CSS's own
// rules from the markup's real ancestor chain, so a name drawn in a new place, or a rule that drops its bound, reds here. The browser
// proof is `e2e/quick-match/tv.spec.ts` (each up-next name inside the board, at most two lines).
describe("every side name is bounded by the sheet (task 10 review I2)", () => {
  type El = { tag: string; classes: string[] };
  const VOID = new Set(["img", "br", "hr", "input", "meta", "link", "source", "area", "col", "embed", "track", "wbr"]);
  /** The ancestor chain (outermost first) of every text node of `html` that holds `needle`. */
  function chainsTo(html: string, needle: string): El[][] {
    const stack: El[] = [];
    const out: El[][] = [];
    for (const m of html.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>|([^<]+)/g)) {
      if (m[5] !== undefined) {
        if (m[5].includes(needle)) out.push([...stack]);
        continue;
      }
      const tag = m[2]!.toLowerCase();
      if (m[1] === "/") {
        expect(stack.pop()?.tag, `well-formed markup: </${tag}>`).toBe(tag);
        continue;
      }
      if (m[4] === "/" || VOID.has(tag)) continue;
      stack.push({ tag, classes: (/\bclass="([^"]*)"/.exec(m[3]!)?.[1] ?? "").split(/\s+/).filter(Boolean) });
    }
    return out;
  }
  /** One compound selector (`b`, `.tv-board`, `.a.b`) against one element. An attribute or pseudo part never matches: a bound
   *  that holds only under an attribute or on a pseudo-element is not counted as a bound. */
  function compoundMatches(compound: string, el: El): boolean {
    if (/[[:>+~*]/.test(compound)) return false;
    const m = /^([a-z][\w-]*)?((?:\.[\w-]+)*)$/i.exec(compound);
    if (m === null) return false;
    if (m[1] !== undefined && m[1].toLowerCase() !== el.tag) return false;
    return m[2]!.split(".").filter(Boolean).every((c) => el.classes.includes(c));
  }
  /** A descendant-combinator selector against the element at `chain[i]`, its ancestors being `chain[0..i)`. */
  function selectorMatches(selector: string, chain: El[], i: number): boolean {
    const parts = selector.trim().split(/\s+/);
    if (!compoundMatches(parts.at(-1)!, chain[i]!)) return false;
    let j = i - 1;
    for (let k = parts.length - 2; k >= 0; k--) {
      while (j >= 0 && !compoundMatches(parts[k]!, chain[j]!)) j--;
      if (j < 0) return false;
      j--;
    }
    return true;
  }
  const RULES = designSheetPaths()
    // Comments out first: `cssRules` would read a comment above a rule as part of its selector.
    .flatMap((p) => cssRules(readFileSync(p, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")))
    .filter((r) => !r.selector.startsWith("@"))
    .map((r) => ({ selectors: r.selector.split(","), decls: Object.fromEntries([...r.body.matchAll(/([\w-]+)\s*:\s*([^;]+)/g)].map((d) => [d[1]!.trim(), d[2]!.trim()])) }));
  /** The declarations every rule matching `chain[i]` gives it, later rules winning (the sheets' own order). */
  const declsOf = (chain: El[], i: number): Record<string, string> =>
    Object.assign({}, ...RULES.filter((r) => r.selectors.some((s) => selectorMatches(s, chain, i))).map((r) => r.decls));
  /** The element of the chain that bounds its text, or null. */
  function boundOf(chain: El[]): string | null {
    for (let i = chain.length - 1; i >= 0; i--) {
      const own = declsOf(chain, i);
      if (own.overflow !== "hidden") continue;
      const clamp = Number(own["-webkit-line-clamp"]);
      if (Number.isInteger(clamp) && clamp >= 1 && clamp <= 2 && own.display === "-webkit-box") return `${chain[i]!.tag}.${chain[i]!.classes.join(".")} clamp ${clamp}`;
      const nowrap = chain.slice(0, i + 1).some((_, k) => declsOf(chain, k)["white-space"] === "nowrap");
      if (own["text-overflow"] === "ellipsis" && nowrap) return `${chain[i]!.tag}.${chain[i]!.classes.join(".")} ellipsis`;
    }
    return null;
  }

  // Two names no box holds: one unbroken word of 60, and 30 emoji (each a grapheme a line may break after).
  const WORD = `NAMEW${"W".repeat(55)}`;
  const EMOJI = `NAMEE${"🏸".repeat(30)}`;

  it("PREMISE: the reader finds an ellipsis bound and a clamp in a hand-made chain, and no bound where there is none", () => {
    expect(boundOf([{ tag: "div", classes: ["tv-board"] }, { tag: "span", classes: ["tv-plate-name"] }]), "a plate name: one line").toMatch(/ellipsis$/);
    expect(boundOf([{ tag: "div", classes: ["tv-board"] }]), "the board clips, but cuts no line: not a bound").toBeNull();
    expect(boundOf([{ tag: "div", classes: ["tv-cell"] }, { tag: "div", classes: ["tv-cell-names"] }, { tag: "span", classes: ["tv-cell-na"] }]), "nowrap inherited from the names row").toMatch(/ellipsis$/);
  });

  it("on every design, every frame shape, board and wall: each drawn side name sits in a bounded box (counted)", () => {
    let checked = 0;
    const unbounded: string[] = [];
    // The two names alone, then each as one player of a pair (drawn a player to a box of its own).
    const sidePairs: [string, string][] = [
      [WORD, EMOJI],
      [`${WORD} / ${EMOJI}`, `${EMOJI} / ${WORD}`],
    ];
    for (const d of DESIGNS) {
      for (const { name, frame } of frames()) {
        for (const [a, b] of sidePairs) {
          const named: TvFrame = {
            ...frame,
            match: frame.match === null ? null : { ...frame.match, sides: [{ ...SIDES[0], name: a }, { ...SIDES[1], name: b }] },
            standings: frame.standings === null ? null : { ...frame.standings, rows: [{ rank: "1", name: a, played: "3", points: "9" }, { rank: "2", name: b, played: "3", points: "6" }] },
          };
          for (const [screen, html] of [["board", board(d, named)], ["wall", cell(d, named)]] as const) {
            for (const needle of ["NAMEW", "NAMEE"]) {
              for (const chain of chainsTo(html, needle)) {
                checked += 1;
                if (boundOf(chain) === null) unbounded.push(`${name} ${screen}: ${chain.map((e) => `${e.tag}.${e.classes.join(".")}`).join(" > ")}`);
              }
            }
          }
        }
      }
    }
    expect(checked, "anti-vacuity: names were drawn and read").toBeGreaterThan(100);
    expect([...new Set(unbounded)].join("\n"), "every name bounded").toBe("");
  });

  // Task 10b: a flex row shrank BOTH names in proportion to their length, so "Jo & Al" read "J…" beside a long name. The row now wraps
  // (owner, 2026-12-07: a name uses the row's free width before it shrinks): side by side when both fit, else a row each, so neither is
  // squeezed by the other. The widths themselves are the browser's (`e2e/tv/court-wall.spec.ts`); this holds the rule on every design.
  it("on every design the wall cell's names share a row only while both fit, and neither is squeezed for the other (counted)", () => {
    const names: [string, string] = ["NAMEONE", "NAMETWO"];
    let checked = 0;
    for (const [i, d] of DESIGNS.entries()) {
      const live = frames().find((f) => f.frame.match !== null && cell(d, f.frame).includes("tv-cell-names"));
      expect(live, `design ${i}: a live frame draws the names row`).toBeDefined();
      const frame: TvFrame = { ...live!.frame, match: { ...live!.frame.match!, sides: [{ ...SIDES[0], name: names[0] }, { ...SIDES[1], name: names[1] }] } };
      for (const needle of names) {
        const chains = chainsTo(cell(d, frame), needle);
        const chain = chains.find((c) => c.some((e) => e.classes.includes("tv-cell-names")));
        expect(chain, `design ${i}: ${needle} sits in the names row`).toBeDefined();
        const row = declsOf(chain!, chain!.findIndex((e) => e.classes.includes("tv-cell-names")));
        expect([row.display, row["flex-wrap"]], `design ${i}`).toEqual(["flex", "wrap"]);
        expect(row["justify-content"], `design ${i}: the names sit at their own sides`).toBe("space-between");
        const own = declsOf(chain!, chain!.length - 1);
        expect([own.flex, own.width, own["max-width"]], `design ${i}: a name is as wide as its words, up to the row`).toEqual([undefined, undefined, "100%"]);
        checked += 1;
      }
    }
    expect(DESIGNS.length, "premise: both designs").toBeGreaterThanOrEqual(2);
    expect(checked).toBe(DESIGNS.length * 2);
  });
});
