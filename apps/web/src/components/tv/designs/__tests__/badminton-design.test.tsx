// Hall TV Task 5: what the BADMINTON design draws (spec §5.2, the owner's rulings on the look): the court is the stage. The doubles court is
// drawn with its singles and service lines, each side's score sits in its own half, the serving dot marks the serving side AND its
// service court, the pill under the net holds the sets won, one signal colour means live or serving, the scoring QR is the one QR and
// takes the right corner only when the frame carries it. Everything the design shares with the generic one (plates, strip, QR, the
// between-matches screens) is held by `generic-design.test.tsx` and the contract sweep; this file holds what is badminton's own.
//
// Expected values come from the RULEBOOK, never from the design: the court's lines from the BWF Laws of Badminton (metres), the
// service court from the engine's own declaration (`badmintonPadRules.serviceCourt`, row BD-CT-1, BWF 10.1 and 11.1), the geometry of
// "the right-hand court" from where each side stands and faces on the drawing.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { badmintonPadRules } from "@seazn/engine/pad";
import { resolveSportPalette } from "@/components/v2/scorepad/v3/sport-theme";
import { BADMINTON_DESIGN } from "../badminton/badminton-design";
import { DESIGN_BY_SPORT, GENERIC_DESIGN, designFor } from "../index";
import type { CourtMatch, TvFrame } from "../types";
import { cssRules } from "./_design-sheets";
import { BADMINTON_SUMMARY, SCORING_URL, SIDES, countOf, frameOf, keyLabels, levelsOf, matchOf, partOf, partsOf, textOf } from "./_frame";

const board = (frame: TvFrame): string => renderToStaticMarkup(createElement(BADMINTON_DESIGN.Board, { frame }));
const cell = (frame: TvFrame): string => renderToStaticMarkup(createElement(BADMINTON_DESIGN.WallCell, { frame }));

/** A badminton summary one game down (21-17 closed) with the open game at `home`-`away`, read by the real `scoreLevels`. */
const gameAt = (home: number, away: number) =>
  levelsOf({
    headline: `1 — 0 · ${home}–${away}`,
    perSide: [{ line: "1" }, { line: "0" }],
    detail: {
      sets: [
        { home: 21, away: 17, closed: true },
        { home, away, closed: false },
      ],
    },
  })!;
/** A live frame whose server is `serving` with the open game at `home`-`away`. */
const servingFrame = (serving: 0 | 1 | null, home: number, away: number): TvFrame => frameOf({ match: matchOf({ serving, levels: gameAt(home, away) }) });

/** The design's own sheet, read when a test runs. */
const sheetText = (): string => readFileSync(join(dirname(fileURLToPath(import.meta.url)), "../badminton/badminton.css"), "utf8");

// ── the rulebook: BWF Laws of Badminton, Appendix 1 (the court), in metres ───────────────────────────────────────────────────────────
const LAW = {
  length: 13.4, // back boundary to back boundary; the net stands at half of it
  width: 6.1, // the doubles court's width
  singlesInset: 0.46, // each singles sideline is this far inside the doubles sideline
  shortService: 1.98, // the short service line is this far from the net
  doublesLongServiceInset: 0.76, // the doubles long service line is this far inside the back boundary
} as const;
/** The drawing is the court at ten units to the metre, the viewBox the generic glyph and every sport's surface share (134 by 61). */
const unit = (metres: number): number => Math.round(metres * 100) / 10;
const NET = LAW.length / 2;
const MID_Y = unit(LAW.width / 2); // the centre line, between the two service courts
type Seg = [x1: number, y1: number, x2: number, y2: number];
/** The lines of a badminton court, derived from the Laws alone (each segment normalised low-to-high so the order of its ends is free). */
const EXPECTED_LINES: Seg[] = [
  [0, unit(LAW.singlesInset), unit(LAW.length), unit(LAW.singlesInset)], // singles sideline, upper
  [0, unit(LAW.width - LAW.singlesInset), unit(LAW.length), unit(LAW.width - LAW.singlesInset)], // singles sideline, lower
  [unit(NET - LAW.shortService), 0, unit(NET - LAW.shortService), unit(LAW.width)], // short service line, home side
  [unit(NET + LAW.shortService), 0, unit(NET + LAW.shortService), unit(LAW.width)], // short service line, away side
  [unit(LAW.doublesLongServiceInset), 0, unit(LAW.doublesLongServiceInset), unit(LAW.width)], // doubles long service line, home end
  [unit(LAW.length - LAW.doublesLongServiceInset), 0, unit(LAW.length - LAW.doublesLongServiceInset), unit(LAW.width)], // ... away end
  [0, MID_Y, unit(NET - LAW.shortService), MID_Y], // centre line, home side (back boundary to short service line)
  [unit(NET + LAW.shortService), MID_Y, unit(LAW.length), MID_Y], // centre line, away side
  [unit(NET), 0, unit(NET), unit(LAW.width)], // the net
];
const key = (s: Seg): string => [Math.min(s[0], s[2]), Math.min(s[1], s[3]), Math.max(s[0], s[2]), Math.max(s[1], s[3])].map((n) => n.toFixed(1)).join(",");

const attr = (tag: string, name: string): string | null => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? null;
const num = (tag: string, name: string): number => Number(attr(tag, name));

/** The badminton court svgs in `markup`, each as its raw outer markup. */
const courtsIn = (markup: string): string[] => [...markup.matchAll(/<svg\b[^>]*\bdata-court="badminton"[^>]*>[\s\S]*?<\/svg>/g)].map((m) => m[0]);
/** The segments of one court svg, with the stroke width each carries (null = the court's own). */
const linesOf = (svg: string): { seg: Seg; width: string | null }[] =>
  [...svg.matchAll(/<line\b[^>]*>/g)].map((m) => ({
    seg: [num(m[0], "x1"), num(m[0], "y1"), num(m[0], "x2"), num(m[0], "y2")] as Seg,
    width: attr(m[0], "stroke-width"),
  }));

describe("badminton's court drawing", () => {
  it("PREMISE: the Laws' figures build the lines the mock drew (so the derivation below is the rulebook, not a tuned copy)", () => {
    // The owner-signed mock's `bcourt` symbol, for the five numbers that carry the geometry: singles lines y 4.6 / 56.4, short service
    // x 47.2 / 86.8, long service x 7.6 / 126.4, centre y 30.5, net x 67.
    expect(unit(LAW.singlesInset)).toBe(4.6);
    expect(unit(LAW.width - LAW.singlesInset)).toBe(56.4);
    expect(unit(NET - LAW.shortService)).toBe(47.2);
    expect(unit(NET + LAW.shortService)).toBe(86.8);
    expect(unit(LAW.doublesLongServiceInset)).toBe(7.6);
    expect(unit(LAW.length - LAW.doublesLongServiceInset)).toBe(126.4);
    expect(MID_Y).toBe(30.5);
    expect(unit(NET)).toBe(67);
  });

  it("the live board draws ONE court whose lines are exactly the Laws' lines: singles, short and long service, both centre lines, the net (counted, no stray line)", () => {
    const courts = courtsIn(board(frameOf()));
    expect(courts.length, "one court on the board").toBe(1);
    const lines = linesOf(courts[0]!);
    expect(lines.length, "anti-vacuity: lines were read").toBe(EXPECTED_LINES.length);
    expect(lines.map((l) => key(l.seg)).sort()).toEqual(EXPECTED_LINES.map(key).sort());
    expect(courts[0], "the 134 by 61 box every design's surface fits").toContain('viewBox="0 0 134 61"');
    expect(courts[0]).toContain('aria-hidden="true"');
  });

  it("the outer boundary is the doubles court, 13.40 m by 6.10 m", () => {
    const rect = /<rect\b[^>]*>/.exec(courtsIn(board(frameOf()))[0]!)?.[0];
    expect(rect, "a boundary rectangle").toBeDefined();
    // The stroke's own half width is inset so the line is not clipped by the box: width plus twice the inset is the court.
    expect(num(rect!, "width") + 2 * num(rect!, "x")).toBeCloseTo(unit(LAW.length), 5);
    expect(num(rect!, "height") + 2 * num(rect!, "y")).toBeCloseTo(unit(LAW.width), 5);
  });

  it("the net is the one heavier line (positive pair: it is the line at the middle of the court)", () => {
    const lines = linesOf(courtsIn(board(frameOf()))[0]!);
    const heavy = lines.filter((l) => l.width !== null);
    expect(heavy.length).toBe(1);
    expect(key(heavy[0]!.seg)).toBe(key([unit(NET), 0, unit(NET), unit(LAW.width)]));
    expect(Number(heavy[0]!.width)).toBeGreaterThan(0);
  });

  it("the same court is drawn on the wall cell (live and idle) and as the ghost behind the between-matches screens; the neutral screen draws none", () => {
    const sameLines = (svg: string) => linesOf(svg).map((l) => key(l.seg)).sort();
    const want = EXPECTED_LINES.map(key).sort();
    let courts = 0;
    for (const [what, markup] of [
      ["live cell", cell(frameOf())],
      ["idle cell, next", cell(frameOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }) }))],
      ["idle cell, free", cell(frameOf({ state: "upnext", match: null }))],
      ["up next", board(frameOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }) }))],
      ["standings", board(frameOf({ state: "standings", match: null }))],
    ] as const) {
      const found = courtsIn(markup);
      expect(found.length, `${what}: one court`).toBe(1);
      expect(sameLines(found[0]!), what).toEqual(want);
      courts++;
    }
    expect(courts).toBe(5);
    expect(courtsIn(board(frameOf({ state: "unavailable", match: null }))), "a link that opens nothing draws no court").toEqual([]);
    for (const sport of ["tennis", "football", "no-such-sport"]) {
      const other = renderToStaticMarkup(createElement(designFor(sport).Board, { frame: frameOf({ sportKey: sport }) }));
      expect(courtsIn(other).length, `${sport} draws the generic design, never badminton's court`).toBe(0);
    }
    expect(courtsIn(renderToStaticMarkup(createElement(GENERIC_DESIGN.Board, { frame: frameOf() }))).length, "the generic design never draws it").toBe(0);
  });
});

describe("badminton board, live", () => {
  it("each side's score sits INSIDE its own half: the open game's points, side 0 left and side 1 right", () => {
    const levels = levelsOf(BADMINTON_SUMMARY)!;
    const b = board(frameOf());
    expect(partOf(b, "tv-half-0")).toContain('data-testid="tv-figure-0"');
    expect(partOf(b, "tv-half-1")).toContain('data-testid="tv-figure-1"');
    expect(partOf(b, "tv-half-0")).not.toContain('data-testid="tv-figure-1"');
    expect(partOf(b, "tv-half-1")).not.toContain('data-testid="tv-figure-0"');
    expect(textOf(partOf(b, "tv-figure-0")!)).toBe(levels.live!.sides[0]);
    expect(textOf(partOf(b, "tv-figure-1")!)).toBe(levels.live!.sides[1]);
  });

  // THE SET-HISTORY PILL (Task 6b; the owner-signed mock's "Game 1 21-17 | Game 2 in play"). The pill under the net lists each COMPLETED
  // game's own scores, from the court view's `levels.closed` (the engine's closed set entries), then the game in play as "in play". It
  // replaces the generic board's "sets won" pill for badminton: the won count is the sum of the closed games, so it is not said twice.
  const game = (n: number) => keyLabels.historyGame.replace("{n}", String(n));
  const entriesOf = (markup: string) => partsOf(partOf(markup, "tv-levels")!, "tv-levels-entry").map(textOf);

  it("the pill under the net lists the completed games' scores, then the game in play, from `levels.closed` (the typed scores, in order)", () => {
    const b = board(frameOf());
    // BADMINTON_SUMMARY: game 1 closed 21-17, game 2 open at 14-11.
    expect(entriesOf(b)).toEqual([`${game(1)} 21–17`, `${game(2)} ${keyLabels.historyInPlay}`]);
    // Two games down and a decider open: the pill grows by one entry and numbers it 3.
    const decider = levelsOf({
      perSide: [{ line: "1" }, { line: "1" }],
      detail: { sets: [{ home: 21, away: 17, closed: true }, { home: 19, away: 21, closed: true }, { home: 3, away: 2, closed: false }] },
    })!;
    expect(entriesOf(board(frameOf({ match: matchOf({ levels: decider }) })))).toEqual([
      `${game(1)} 21–17`,
      `${game(2)} 19–21`,
      `${game(3)} ${keyLabels.historyInPlay}`,
    ]);
    expect(partOf(b, "tv-levels"), "the sets-won pill is replaced, not drawn beside it").not.toContain(keyLabels.levelWon);
  });

  it("the game in play is the pill's one 'open' entry and the completed ones are not (the sheet marks it with the signal colour)", () => {
    const pill = partOf(board(frameOf()), "tv-levels")!;
    const entries = partsOf(pill, "tv-levels-entry");
    expect(entries.map((e) => /data-open="true"/.test(e))).toEqual([false, true]);
  });

  it("the first game in play with none completed: the pill says only that the game is in play (a pill is still drawn)", () => {
    const first = levelsOf({ perSide: [{ line: "0" }, { line: "0" }], detail: { sets: [{ home: 3, away: 1, closed: false }] } })!;
    expect(entriesOf(board(frameOf({ match: matchOf({ levels: first }) })))).toEqual([`${game(1)} ${keyLabels.historyInPlay}`]);
  });

  it("between games the completed ones are listed with none in play (the halves read the games won; the pill reads the scores)", () => {
    const levels = levelsOf({ perSide: [{ line: "1" }, { line: "0" }], detail: { sets: [{ home: 21, away: 17, closed: true }] } })!;
    expect(levels.live).toBeNull();
    const b = board(frameOf({ match: matchOf({ levels, lines: ["1", "0"] }) }));
    expect(textOf(partOf(b, "tv-figure-0")!)).toBe("1");
    expect(entriesOf(b)).toEqual([`${game(1)} 21–17`]);
  });

  it("no pill before anything is in progress or finished (no completed game, no game in play), and none for a sport with no set table", () => {
    const none = levelsOf({ perSide: [{ line: "0" }, { line: "0" }], detail: { sets: [] } });
    expect(countOf(board(frameOf({ match: matchOf({ levels: none }) })), "tv-levels")).toBe(0);
    expect(countOf(board(frameOf({ match: matchOf({ levels: null, lines: ["2", "1"] }) })), "tv-levels")).toBe(0);
  });

  it("history belongs to badminton: the generic board for the same match still draws its sets-won pill (the shared part is not forked)", () => {
    const generic = renderToStaticMarkup(createElement(GENERIC_DESIGN.Board, { frame: frameOf() }));
    expect(partOf(generic, "tv-levels")).toContain(keyLabels.levelWon);
    expect(generic).not.toContain(keyLabels.historyInPlay);
  });

  it("draws in badminton's own palette: the sport's board colour is on the root, from the palette table", () => {
    expect(partOf(board(frameOf()), "tv-board")).toContain(`--sport-board:${resolveSportPalette("badminton").board}`);
    expect(partOf(cell(frameOf()), "tv-cell")).toContain(`--sport-board:${resolveSportPalette("badminton").board}`);
  });
});

describe("badminton's serving dot: the side and the service court", () => {
  it("is absent when the data names no side, and present in the serving side's half only (positive pair, both sides)", () => {
    expect(countOf(board(servingFrame(null, 14, 11)), "tv-dot"), "null: no dot, never a player").toBe(0);
    expect(countOf(cell(servingFrame(null, 14, 11)), "tv-dot")).toBe(0);
    for (const serving of [0, 1] as const) {
      for (const [what, markup] of [["board", board(servingFrame(serving, 14, 11))], ["cell", cell(servingFrame(serving, 14, 11))]] as const) {
        expect(countOf(markup, "tv-dot"), `${what} serving ${serving}`).toBe(1);
        expect(partOf(markup, `tv-half-${serving}`), `${what} serving ${serving}: its own half`).toContain('data-testid="tv-dot"');
        expect(partOf(markup, `tv-half-${1 - serving}`), `${what} serving ${serving}: not the other`).not.toContain('data-testid="tv-dot"');
        expect(partOf(markup, "tv-dot")).toContain(keyLabels.servingAria);
      }
    }
  });

  // THE SERVICE COURT. BWF 10.1/11.1, row BD-CT-1: the server serves from the RIGHT service court when its own score in the game is even
  // (0 included), the LEFT when odd. "Right" is the server's right hand, facing the net: the home side stands in the left half and faces
  // the net to its right on the drawing, so its right hand is DOWN the page (screen y grows downward); the away side stands in the right half
  // facing left, so its right hand is UP. The oracle for the court is the engine's own declaration; the geometry is worked from the facing.
  const facing = (side: 0 | 1) => ({ x: side === 0 ? 1 : -1, y: 0 });
  /** The hand's direction on a y-down screen: facing (dx, dy), the right hand is (-dy, dx). */
  const rightHand = (side: 0 | 1) => ({ x: -facing(side).y, y: facing(side).x });
  const spotOf = (side: 0 | 1, court: "right" | "left"): "upper" | "lower" => {
    const hand = rightHand(side);
    const towardsLower = court === "right" ? hand.y > 0 : hand.y < 0;
    return towardsLower ? "lower" : "upper";
  };

  it("PREMISE: the geometry worked from the facing puts home's right court down the page and away's up (diagonal opposites, as on a real court)", () => {
    expect(spotOf(0, "right")).toBe("lower");
    expect(spotOf(0, "left")).toBe("upper");
    expect(spotOf(1, "right")).toBe("upper");
    expect(spotOf(1, "left")).toBe("lower");
    expect(badmintonPadRules.serviceCourt(0), "0 is even: the right court").toBe("right");
    expect(badmintonPadRules.serviceCourt(1)).toBe("left");
  });

  it("the dot names the service court of the serving side's own score, for every score of a game and both sides (counted)", () => {
    let checked = 0;
    const seen = new Set<string>();
    for (const serving of [0, 1] as const) {
      for (let score = 0; score <= 30; score++) {
        // The other side's score is an odd/even decoy distinct from the server's, so a dot read from the WRONG side's score is caught.
        const other = score % 2 === 0 ? 7 : 8;
        const frame = serving === 0 ? servingFrame(0, score, other) : servingFrame(1, other, score);
        const want = spotOf(serving, badmintonPadRules.serviceCourt(score));
        for (const [what, markup] of [["board", board(frame)], ["cell", cell(frame)]] as const) {
          expect(partOf(markup, "tv-dot"), `${what}: side ${serving} serving at ${score}`).toContain(`data-at="${want}"`);
        }
        seen.add(`${serving}:${want}`);
        checked++;
      }
    }
    expect(checked, "2 sides x 31 scores").toBe(62);
    expect([...seen].sort(), "positive pair: every side reaches both courts").toEqual(["0:lower", "0:upper", "1:lower", "1:upper"]);
  });

  it("a server whose court cannot be read draws on the centre line between the two courts, the side kept and no court guessed (junk, no open game)", () => {
    const junk = (sides: [string, string]): CourtMatch["levels"] => ({ won: [1, 0], mid: null, live: { sides, kind: "set" }, closed: [] });
    const cases: [string, CourtMatch["levels"]][] = [
      ["no open game (between games)", levelsOf({ perSide: [{ line: "1" }, { line: "0" }], detail: { sets: [{ home: 21, away: 17, closed: true }] } })],
      ["no levels at all", null],
      ["a non-number", junk(["x", "3"])],
      ["a negative", junk(["-1", "3"])],
      ["a fraction", junk(["1.5", "3"])],
      ["empty", junk(["", "3"])],
    ];
    for (const [what, levels] of cases) {
      const b = board(frameOf({ match: matchOf({ serving: 0, levels }) }));
      expect(partOf(b, "tv-dot"), what).toContain('data-at="mid"');
      expect(partOf(b, "tv-half-0"), `${what}: still the serving side's half`).toContain('data-testid="tv-dot"');
    }
    expect(cases.length).toBe(6);
  });

  describe("the sheet puts each spot where its name says (read from the sheet and the court's own lines)", () => {
    // Read inside each test (not at collection), so a missing sheet is a failing test rather than a suite that never collects.
    const rulesNow = () => cssRules(sheetText());
    const px = (decl: string, body: string): number => {
      const m = new RegExp(`${decl}:\\s*(-?[\\d.]+)%`).exec(body);
      expect(m, `${decl} is declared as a percentage`).not.toBeNull();
      return Number(m![1]);
    };
    const xOf = (half: 0 | 1): number => {
      const r = rulesNow().filter((x) => x.selector.includes(`.tv-half-${half} .tv-dot[data-at]`) && /--tv-bx/.test(x.body));
      expect(r.length, `half ${half}: one x rule`).toBe(1);
      expect(r[0]!.selector, "both the board and the wall cell").toMatch(/\.tv-board[\s\S]*\.tv-cell/);
      return px("--tv-bx", r[0]!.body); // a percentage of the HALF's width
    };
    const yOf = (spot: string): number => {
      const r = rulesNow().filter((x) => x.selector.includes(`.tv-dot[data-at="${spot}"]`) && /--tv-by/.test(x.body));
      expect(r.length, `${spot}: one y rule`).toBe(1);
      expect(r[0]!.selector, "both the board and the wall cell").toMatch(/\.tv-board[\s\S]*\.tv-cell/);
      return px("--tv-by", r[0]!.body); // a percentage of the court's height
    };

    it("every spot is wholly inside the service court it names, or on the centre line for `mid` (valid for singles and doubles alike)", () => {
      // The dot's radius in court units, taken generously: the wall cell's dot is the larger (3.6 of a pitch's 100 wide, 134 units).
      const R = 2.5;
      const longService = (half: 0 | 1) => (half === 0 ? unit(LAW.doublesLongServiceInset) : unit(NET + LAW.shortService));
      const shortService = (half: 0 | 1) => (half === 0 ? unit(NET - LAW.shortService) : unit(LAW.length - LAW.doublesLongServiceInset));
      let checked = 0;
      for (const half of [0, 1] as const) {
        const x = half * unit(NET) + (xOf(half) / 100) * unit(NET);
        expect(x - R, `half ${half}: clear of the line towards the back`).toBeGreaterThanOrEqual(longService(half));
        expect(x + R, `half ${half}: clear of the line towards the net`).toBeLessThanOrEqual(shortService(half));
        for (const spot of ["upper", "lower"] as const) {
          const y = (yOf(spot) / 100) * unit(LAW.width);
          // Inside the SINGLES sideline as well as the centre line, so the one dot is in the right court whether the match is singles or doubles.
          const [lo, hi] = spot === "upper" ? [unit(LAW.singlesInset), MID_Y] : [MID_Y, unit(LAW.width - LAW.singlesInset)];
          expect(y - R, `${spot}`).toBeGreaterThanOrEqual(lo);
          expect(y + R, `${spot}`).toBeLessThanOrEqual(hi);
          checked++;
        }
        expect(Math.abs((yOf("mid") / 100) * unit(LAW.width) - MID_Y), "mid is ON the centre line").toBeLessThan(0.05);
        checked++;
      }
      expect(checked, "2 halves x (upper, lower, mid)").toBe(6);
    });

    it("the home and the away halves mirror each other (the same distance from their own back line)", () => {
      expect(xOf(0) + xOf(1)).toBeCloseTo(100, 0);
    });
  });
});

describe("the scoring QR on the badminton board", () => {
  it("draws in the right corner only when the frame carries a URL, and the court makes room (positive pair)", () => {
    const on = board(frameOf({ qr: { scoring: SCORING_URL } }));
    expect(countOf(on, "tv-qr")).toBe(1);
    expect(partOf(on, "tv-board")).toContain('data-qr="on"');
    const off = board(frameOf());
    expect(countOf(off, "tv-qr")).toBe(0);
    expect(partOf(off, "tv-board")).toContain('data-qr="off"');
  });

  it("the URL is nowhere in the page as text (the symbol holds it), and there is no follow QR at all", () => {
    const b = board(frameOf({ qr: { scoring: SCORING_URL } }));
    expect(b).not.toContain(SCORING_URL);
    expect(b.toLowerCase()).not.toContain("follow");
    expect(countOf(b, "tv-qr")).toBe(1);
    expect(countOf(b, "tv-qr-symbol")).toBe(1);
  });

  it("the wall cell never carries it, whatever the frame says", () => {
    expect(countOf(cell(frameOf({ qr: { scoring: SCORING_URL } })), "tv-qr")).toBe(0);
  });
});

describe("badminton wall cell", () => {
  it("a live cell: a figure in each half, both names, the court's name and the live chip; no QR, no strip, no clock slot", () => {
    const c = cell(frameOf());
    const root = partOf(c, "tv-cell")!;
    expect(root).toContain('data-idle="false"');
    expect(textOf(partOf(c, "tv-figure-0")!)).toBe("14");
    expect(textOf(partOf(c, "tv-figure-1")!)).toBe("11");
    expect(partOf(c, "tv-half-0")).toContain('data-testid="tv-figure-0"');
    expect(partOf(c, "tv-half-1")).toContain('data-testid="tv-figure-1"');
    for (const s of SIDES) expect(textOf(root!)).toContain(s.name);
    expect(textOf(partOf(c, "tv-cell-name")!)).toBe("Court 3");
    expect(countOf(c, "tv-live")).toBe(1);
    for (const id of ["tv-qr", "tv-strip", "tv-ctx", "tv-clock"]) expect(countOf(c, id), id).toBe(0);
  });

  it("an idle court is the dashed variant: next names both sides, free says free", () => {
    const next = cell(frameOf({ state: "upnext", match: matchOf({ status: "scheduled", elapsed: null }) }));
    expect(partOf(next, "tv-cell")).toContain('data-idle="true"');
    for (const s of SIDES) expect(textOf(partOf(next, "tv-cell-next")!)).toContain(s.name);
    expect(countOf(next, "tv-figure-0")).toBe(0);
    expect(partOf(cell(frameOf({ state: "upnext", match: null })), "tv-cell-free")).toContain(keyLabels.free);
  });
});

// THE GEOMETRY THE DOT SPOTS ASSUME. The sheet places the dot in PERCENTAGES OF ITS HALF (`--tv-bx`, `--tv-by`) and the CSS-geometry test above
// proves each percentage lands inside the service court it names, in court units. That proof holds only if (1) the half IS the court's half:
// half the court's width, the whole court's height, at the court's own place, with no padding or border enlarging it; and (2) the spot is
// the dot's CENTRE, not its corner. Neither is badminton's to declare (the half belongs to the shared sheet), so this reads both, against the
// court drawing's own viewBox, and goes red if the shared sheet resizes the half or the badminton sheet stops centring the dot.
describe("the geometry the dot spots assume: the half is the court's half, and the spot is the dot's centre", () => {
  const stripComments = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");
  const here = dirname(fileURLToPath(import.meta.url));
  const genericRules = () => cssRules(stripComments(readFileSync(join(here, "../generic/generic.css"), "utf8")));
  const squash = (v: string): string => v.trim().replace(/\s+/g, " ");
  /** The declarations of the ONE rule whose selector list holds exactly `selector` (so a rule that was split, duplicated or renamed fails here). */
  const declsOf = (rules: ReturnType<typeof cssRules>, selector: string): Record<string, string> => {
    const hit = rules.filter((r) => r.selector.split(",").map(squash).includes(selector));
    expect(hit.length, `exactly one rule styles ${selector}`).toBe(1);
    return Object.fromEntries([...hit[0]!.body.matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, squash(m[2]!)]));
  };
  /** The court drawing's own viewBox (its width and height in units), read off the markup the design draws. */
  const courtBox = (): [number, number] => {
    const svg = /<svg[^>]*data-court="badminton"[^>]*>/.exec(board(frameOf()));
    expect(svg, "the board draws the badminton court").not.toBeNull();
    const m = /viewBox="0 0 (\d+) (\d+)"/.exec(svg![0]);
    expect(m, "the court has a viewBox").not.toBeNull();
    return [Number(m![1]), Number(m![2])];
  };

  it("board: the half is the court's half (half the width, the full height, the court's own top and left), and border-box keeps its padding inside it", () => {
    const [W, H] = courtBox();
    const g = genericRules();
    const court = declsOf(g, ".tv-board .tv-court");
    expect(court["aspect-ratio"], "the court drawn at its own proportions").toBe(`${W} / ${H}`);
    expect(court["width"]).toBe("var(--tv-court-w)");
    const half = declsOf(g, ".tv-board .tv-half");
    expect(half["position"], "the half is the dot's containing block").toBe("absolute");
    expect(half["width"], "half the court's width").toBe("calc(var(--tv-court-w) / 2)");
    expect(half["height"], "the court's whole height").toBe("var(--tv-court-h)");
    expect(half["top"], "at the court's own top").toBe(court["top"]);
    expect(court["top"], "the court's top is declared").toBeTruthy();
    expect(declsOf(g, ".tv-board .tv-half-0")["left"], "the home half starts at the court's left").toBe(court["left"]);
    expect(court["left"]).toBe("var(--tv-court-left)");
    expect(declsOf(g, ".tv-board .tv-half-1")["left"], "the away half starts half a court on").toBe("calc(var(--tv-court-left) + var(--tv-court-w) / 2)");
    // The court's height is its width at the drawing's proportions (the variable the half's height reads).
    const css = stripComments(readFileSync(join(here, "../generic/generic.css"), "utf8"));
    expect(css).toMatch(new RegExp(`--tv-court-h:\\s*calc\\(var\\(--tv-court-w\\)\\s*\\*\\s*${H}\\s*/\\s*${W}\\)`));
    // The half carries padding (it lifts the figure off the pill), so border-box must hold or the half grows by it and every % moves.
    const all = genericRules().filter((r) => r.selector.split(",").map(squash).includes(".tv-board *") && r.selector.split(",").map(squash).includes(".tv-cell *"));
    expect(all.length, "one rule sets border-box on everything inside a board and a cell").toBe(1);
    expect(squash(all[0]!.body)).toContain("box-sizing: border-box");
  });

  it("wall cell: the pitch is the court's proportions, the court fills it, the two halves are its two equal columns, and each half is a positioned box", () => {
    const [W, H] = courtBox();
    const g = genericRules();
    expect(declsOf(g, ".tv-cell .tv-cell-pitch")["aspect-ratio"]).toBe(`${W} / ${H}`);
    const court = declsOf(g, ".tv-cell .tv-cell-court");
    expect([court["inset"], court["width"], court["height"]], "the court fills the pitch").toEqual(["0", "100%", "100%"]);
    const halves = declsOf(g, ".tv-cell .tv-cell-halves");
    expect(halves["inset"], "the halves layer fills the pitch").toBe("0");
    expect(halves["grid-template-columns"], "two equal columns: half the court each").toBe("1fr 1fr");
    expect(declsOf(g, ".tv-cell .tv-half")["position"], "the half is the dot's containing block").toBe("relative");
    expect(declsOf(g, ".tv-cell .tv-half")["padding"] ?? "", "no padding in a cell's half").toBe("");
  });

  it("the spot is the dot's centre: the badminton rule that sets left and top also pulls the dot back by half its own size", () => {
    const rules = cssRules(stripComments(sheetText()));
    const placed = rules.filter((r) => /\bleft\s*:\s*var\(--tv-bx\)/.test(r.body));
    expect(placed.length, "one rule places the dot").toBe(1);
    const d = declsOf(rules, placed[0]!.selector.split(",").map(squash)[0]!);
    expect(d["left"]).toBe("var(--tv-bx)");
    expect(d["top"]).toBe("var(--tv-by)");
    expect(d["transform"], "the centre of the dot is the spot").toBe("translate(-50%, -50%)");
    expect([d["right"], d["bottom"]], "the generic sheet's right/bottom anchors are released").toEqual(["auto", "auto"]);
  });
});

describe("badminton stylesheet", () => {
  it("holds no colour of its own: no hex literal, no rgb()/hsl(), no colour property (colour authority is sport-theme.ts, through the generic sheet's tokens)", () => {
    const CSS = sheetText();
    expect(CSS.match(/#[0-9a-fA-F]{3,8}\b/g) ?? []).toEqual([]);
    expect(CSS.match(/\b(?:rgb|rgba|hsl|hsla)\(/g) ?? []).toEqual([]);
    const decls = [...CSS.matchAll(/([a-z-]+)\s*:/g)].map((m) => m[1]!);
    expect(decls.length, "anti-vacuity: the sheet declares things").toBeGreaterThan(5);
    for (const d of decls) expect(d, `${d} is a colour property`).not.toMatch(/^(?:color|background|background-color|fill|stroke|border-color|outline-color|box-shadow)$/);
  });

  // The sheet loads on EVERY stage (`core/design-sheets.ts`), so a rule keyed on a class every sport's board carries would move another
  // sport's dot the day anything gave it a `data-at`. Every selector starts at a badminton ROOT, the board or the cell carrying
  // `data-sport=<the sport this design is registered under>` (what `rootAttrs` puts on both).
  it("every rule is scoped to a badminton root: `.tv-board` / `.tv-cell` with data-sport of the sport the design is registered under (counted)", () => {
    const sports = Object.entries(DESIGN_BY_SPORT).filter(([, d]) => d === BADMINTON_DESIGN).map(([k]) => k);
    expect(sports, "the design is registered under exactly one sport").toHaveLength(1);
    const sport = sports[0]!;
    const rules = cssRules(sheetText().replace(/\/\*[\s\S]*?\*\//g, ""));
    const roots = new Set<string>();
    let selectors = 0;
    for (const r of rules) {
      for (const sel of r.selector.split(",").map((x) => x.trim())) {
        const m = /^\.(tv-board|tv-cell)\[data-sport="([^"]+)"\]\s/.exec(sel);
        expect(m, `${sel}: starts at a badminton root`).not.toBeNull();
        expect(m![2], `${sel}: the sport the design is registered under`).toBe(sport);
        roots.add(m![1]!);
        selectors++;
      }
    }
    expect(selectors, "0 selectors checked is a failure").toBeGreaterThan(0);
    expect([...roots].sort(), "both surfaces are scoped").toEqual(["tv-board", "tv-cell"]);
    // Each rule is a PAIR, the board's selector and the cell's, and the two read the same thing after their root prefix: a rule whose cell
    // half drifted from its board half (a typo in one tail) would place the dot differently on the wall than on the court.
    const tailOf = (sel: string) => sel.replace(/^\.(?:tv-board|tv-cell)\[data-sport="[^"]+"\]/, "");
    let pairs = 0;
    for (const r of rules) {
      const sels = r.selector.split(",").map((x) => x.trim());
      expect(sels.length, `${r.selector}: a board selector and a cell selector`).toBe(2);
      const [boardSel, cellSel] = sels as [string, string];
      expect(boardSel.startsWith(".tv-board["), `${boardSel}: the board's first`).toBe(true);
      expect(cellSel.startsWith(".tv-cell["), `${cellSel}: the cell's second`).toBe(true);
      expect(tailOf(cellSel), `${r.selector}: the cell reads what the board reads`).toBe(tailOf(boardSel));
      expect(tailOf(boardSel).trim(), `${boardSel}: a real tail`).not.toBe("");
      pairs++;
    }
    expect(pairs, "every rule was a pair").toBe(rules.length);
    expect(pairs, "0 pairs checked is a failure").toBeGreaterThan(0);
    // The consumer: the roots really carry that attribute, so the scoped rules DO apply to this design (not an inert seam).
    expect(partOf(board(frameOf()), "tv-board")).toContain(`data-sport="${sport}"`);
    expect(partOf(cell(frameOf()), "tv-cell")).toContain(`data-sport="${sport}"`);
    // And a frame of another sport draws a root the scope does not match.
    for (const other of ["tennis", "football"]) {
      expect(partOf(renderToStaticMarkup(createElement(designFor(other).Board, { frame: frameOf({ sportKey: other }) })), "tv-board")).not.toContain(`data-sport="${sport}"`);
    }
  });

  it("animates nothing of its own: the dot's pulse stays the generic sheet's, behind data-motion and stopped under reduced motion (counted)", () => {
    const CSS = sheetText();
    const rules = cssRules(CSS);
    expect(rules.length, "anti-vacuity: rules were read").toBeGreaterThan(3);
    for (const r of rules) expect(r.body, r.selector).not.toMatch(/\banimation(?:-name)?\s*:|\btransition\s*:/);
    expect(CSS).not.toContain("@keyframes");
  });
});
