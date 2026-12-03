// Groups 1-2 G5b - the set design's BREAK CARD, every kind of every set sport: a REAL ledger walked to the whistle that opens the break,
// the card the REAL producer (`breakCardMoment`) raises over the loader's own window, staged by the core's `onAirOf`, drawn by the design.
// Expected values are the engine's: the break kinds and sizes are the module's own `naturalBreaks`, the set table and tallies its own
// `summary()`; the dictionary's words are the reader's; the unit word (SET / GAME) is the rulebook's (badminton and table tennis score in games).
// Counted: every figure reports how many it checked, and zero is a failure.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { BREAK_CARD_HOLD_MS } from "@/lib/overlay-break-card";
import { moduleOf } from "@/server/overlay/__tests__/_ledgers";
import { SetBreakCard, SET_MAX_CELLS_PER_ROW, SET_TWO_LINE_NAMES_CHARS } from "../break-card";
import { SET_BREAK_CARDS } from "../break-cards";
import { setCardOf } from "../break-rows";
import { setDesign } from "../set-design";
import { cardFrame, cardedKinds, setWalks, onAirBreakCard, breakCardsOf } from "./_set-card-frames";
import { SET_SPORTS, SIDES, engineOf, msgOf, point, points, setFrame, startedLedger, winSet } from "./_set-frames";
import type { SetSport } from "../box";

/** The unit word each set sport counts in (the rulebook: tennis and volleyball play sets, badminton and table tennis play games), in the
 *  words' own case: the dictionary writes the header's `Set {n}` mixed and the card's sentences upper-case; the sheet upper-cases the former. */
const UNIT: Readonly<Record<SetSport, "Set" | "Game">> = { tennis: "Set", volleyball: "Set", badminton: "Game", tabletennis: "Game" };
const SHOUT = (u: "Set" | "Game"): string => u.toUpperCase();
const unescape = (t: string): string => t.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const textOf = (html: string): string => unescape(html.replace(/<[^>]*>/g, ""));
const draw = (frame: Parameters<typeof SetBreakCard>[0]["frame"]): string => renderToStaticMarkup(createElement(SetBreakCard, { frame }));

interface DrawnCell {
  id: string;
  label: string;
  value: string;
}
function cellsOf(html: string): DrawnCell[] {
  return html
    .split('data-testid="ovl-break-cell" ')
    .slice(1)
    .map((chunk) => {
      const id = /^data-cell="([^"]+)"/.exec(chunk)![1]!;
      const label = /class="st-bc-cell-label">([^<]*)</.exec(chunk)![1]!;
      const rest = chunk.slice(chunk.indexOf("</span>") + "</span>".length);
      const value = textOf(rest.slice(0, rest.indexOf("</div>")));
      return { id, label: unescape(label), value };
    });
}
const titleOf = (html: string): string => unescape(/data-testid="ovl-break-title"[^>]*>([^<]*)</.exec(html)![1]!);
const scoresOf = (html: string): string[] => [...html.matchAll(/data-testid="ovl-break-score-\d">([^<]*)</g)].map((m) => m[1]!);

describe("every kind each set sport's engine declares carded, reached by playing the engine's own game", () => {
  it("the walks cover exactly SET_BREAK_CARDS for every set sport, and the producer raises each with the engine's declared size (count reported)", () => {
    const walks = setWalks();
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const declared = moduleOf(sport).naturalBreaks!.kinds;
      const walked = walks.filter((w) => w.sport === sport).map((w) => w.kind);
      expect([...walked].sort(), `${sport}: one walk per carded kind`).toEqual([...SET_BREAK_CARDS[sport]!].sort());
      expect([...cardedKinds(sport)].sort()).toEqual([...walked].sort());
      for (const w of walks.filter((x) => x.sport === sport)) {
        const card = breakCardsOf(setFrame(w.rig)).filter((m) => m.breakCard?.kind === w.kind).at(-1);
        expect(card, `${w.name}: the real producer raises the card`).toBeDefined();
        expect(card!.breakCard!.size, `${w.name}: the size is the engine's`).toBe(declared.find((k) => k.kind === w.kind)!.size);
        expect(card!.holdMs).toBe(BREAK_CARD_HOLD_MS);
        checked++;
      }
    }
    expect(checked, "walks checked").toBe(8);
  });
});

describe("the card's words and figures, every kind of every sport (engine tallies; counted)", () => {
  it("set / game end: END OF <unit> n, the sets won by each side, a cell per closed set and TO PLAY the next", () => {
    let checked = 0;
    for (const w of setWalks().filter((x) => x.kind === "set_end" || x.kind === "game_end")) {
      const sets = engineOf(w.rig).detail.sets;
      const closed = sets.filter((s) => s.closed);
      expect(closed.length, `${w.name}: premise - one set closed`).toBe(1);
      const html = draw(cardFrame(w));
      const unit = UNIT[w.sport];
      expect(titleOf(html), w.name).toBe(`END OF ${SHOUT(unit)} ${closed.length}`);
      expect(scoresOf(html), w.name).toEqual([String(closed.filter((s) => s.home > s.away).length), String(closed.filter((s) => s.away > s.home).length)]);
      expect(cellsOf(html), w.name).toEqual([
        ...closed.map((s, i) => ({ id: `set:${i + 1}`, label: `${unit} ${i + 1}`, value: `${s.home} – ${s.away}` })),
        { id: "toPlay", label: "TO PLAY", value: `${unit} ${closed.length + 1}` },
      ]);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the tennis change of ends: the games in the set, the live cell and who serves (the engine's own serve)", () => {
    const w = setWalks().find((x) => x.kind === "changeover")!;
    const d = engineOf(w.rig).detail;
    const open = d.sets.find((s) => !s.closed)!;
    const html = draw(cardFrame(w));
    expect(titleOf(html)).toBe("CHANGE OF ENDS, SET 1");
    expect(scoresOf(html)).toEqual([String(open.home), String(open.away)]);
    expect(open.home + open.away, "premise: three games played").toBe(3);
    const cells = cellsOf(html);
    expect(cells.find((c) => c.id === "live")).toEqual({ id: "live", label: "LIVE", value: `${open.home} – ${open.away}` });
    const serving = cells.find((c) => c.id === "serving");
    expect(d.serving, "premise: the engine knows the server").toBeDefined();
    const names = ["Harbour Hawks", "Riverside Royals"];
    expect(serving).toEqual({ id: "serving", label: "SERVING", value: names[d.serving === "home" ? 0 : 1] });
  });

  it("an interval or a timeout: the points of the set in play and its live cell (games for badminton and table tennis, sets for volleyball)", () => {
    let checked = 0;
    for (const w of setWalks().filter((x) => x.kind === "interval" || x.kind === "timeout")) {
      const open = engineOf(w.rig).detail.sets.find((s) => !s.closed)!;
      const html = draw(cardFrame(w));
      const unit = UNIT[w.sport];
      expect(titleOf(html), w.name).toBe(w.kind === "interval" ? `INTERVAL, ${SHOUT(unit)} 1` : `TIMEOUT, ${SHOUT(unit)} 1`);
      expect(scoresOf(html), w.name).toEqual([String(open.home), String(open.away)]);
      expect(cellsOf(html), w.name).toEqual([{ id: "live", label: "LIVE", value: `${open.home} – ${open.away}` }]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a second set break reads the SECOND set: both sets listed, TO PLAY set 3, the tally 1 - 1 (the sequence, not just the first)", () => {
    for (const sport of ["tennis", "volleyball"] as const) {
      const rig = startedLedger(sport);
      winSet(rig, 0);
      winSet(rig, 1);
      const html = draw(cardFrame({ name: "second", sport, kind: sport === "tennis" ? "set_end" : "set_end", rig }));
      expect(titleOf(html), sport).toBe("END OF SET 2");
      expect(scoresOf(html), sport).toEqual(["1", "1"]);
      expect(cellsOf(html).map((c) => c.id), sport).toEqual(["set:1", "set:2", "toPlay"]);
      expect(cellsOf(html).at(-1)!.value, sport).toBe("Set 3");
    }
  });

  it("a card is a pure function of the frame: a second draw is byte-identical, and its phase rides data-phase", () => {
    const w = setWalks()[0]!;
    const frame = cardFrame(w);
    expect(draw(frame)).toBe(draw(frame));
    for (const phase of ["in", "hold", "out"] as const) expect(draw(onAirBreakCard(setFrame(w.rig), w.kind, phase))).toContain(`data-phase="${phase}"`);
  });
});

describe("the card keeps its words when the window moves on (the kind is the card's payload, the figures the summary's)", () => {
  it("the next rally after a set end does not change the set-end card's title (no fold / window reads)", () => {
    const w = setWalks().find((x) => x.kind === "set_end" && x.sport === "volleyball")!;
    const before = cardFrame(w);
    const card = before.onAir;
    expect(card?.kind).toBe("break-card");
    // The page keeps the SAME on-air card while the scorer plays the next rally: only the frame's wire moves on.
    point(w.rig, 1);
    const after = { ...setFrame(w.rig), onAir: card, phase: "hold" as const };
    expect(titleOf(draw(after))).toBe(titleOf(draw(before)));
    expect(scoresOf(draw(after))).toEqual(scoresOf(draw(before)));
  });
});

describe("a frame with no set table draws the producer's own headline and the model's figures, never an invented number", () => {
  it("setCardOf is null without a set table; the card draws overlay.break.<kind> and the model's big figures (counted per sport)", () => {
    let checked = 0;
    for (const w of setWalks()) {
      const frame = cardFrame(w);
      const bare = { ...frame, live: { ...frame.live, summary: null } };
      expect(setCardOf(bare, { kind: w.kind }), `${w.name}: no set table`).toBeNull();
      const html = draw(bare);
      expect(html, w.name).toContain('data-testid="ovl-break-card"');
      expect(titleOf(html), `${w.name}: the producer's headline word`).toBe(frame.onAir?.kind === "break-card" ? frame.onAir.moment.headline : "?");
      expect(scoresOf(html), w.name).toEqual([frame.model.sides[0].big, frame.model.sides[1].big]);
      expect(cellsOf(html), `${w.name}: no cell invented`).toEqual([]);
      checked++;
    }
    expect(checked).toBe(8);
  });

  it("a card whose kind the card table does not hold draws nothing from the set reader (default branch)", () => {
    const w = setWalks()[0]!;
    expect(setCardOf(cardFrame(w), { kind: "half_time" })).toBeNull();
  });

  it("draws nothing when no break card is on air, and nothing when the moment carries no payload", () => {
    const w = setWalks()[0]!;
    const frame = cardFrame(w);
    expect(draw({ ...frame, onAir: null })).toBe("");
    if (frame.onAir?.kind !== "break-card") throw new Error("premise");
    const bare = { ...frame.onAir.moment, breakCard: undefined };
    expect(draw({ ...frame, onAir: { ...frame.onAir, moment: bare } })).toBe("");
  });
});

describe("layout of the names: team sides on one line, or two lines past the limit (R23; WHO is named - person, pair, masked - is `cards-names.test.tsx`)", () => {
  it("two short TEAM names share one line; both sides' names together past the limit take two lines, one per side with its score", () => {
    const w = setWalks().find((x) => x.kind === "set_end" && x.sport === "tennis")!;
    const short = draw(cardFrame(w));
    expect(short).toContain('data-lines="1"');
    expect(Array.from("Harbour Hawks").length + Array.from("Riverside Royals").length, "premise: the fixture's teams fit one line").toBeLessThanOrEqual(SET_TWO_LINE_NAMES_CHARS);
    const long = draw(
      cardFrame(w, {
        sides: [
          { id: SIDES[0].id, name: "Harbourside Hawks Academy", kind: "team", masked: false },
          { id: SIDES[1].id, name: "Riverside Royals Juniors", kind: "team", masked: false },
        ],
      }),
    );
    expect(long).toContain('data-lines="2"');
    expect(long).toContain("Harbourside Hawks Academy");
    expect(scoresOf(long), "both scores still drawn, one per side").toHaveLength(2);
  });

  it("every cell row holds at most SET_MAX_CELLS_PER_ROW cells and the card's widest walk fills one row (counted)", () => {
    let rows = 0;
    for (const w of setWalks()) {
      const html = draw(cardFrame(w));
      for (const row of html.split('data-testid="ovl-break-cell-row"').slice(1)) {
        expect(cellsOf('data-testid="ovl-break-cell" ' + row.split('data-testid="ovl-break-cell" ').slice(1).join('data-testid="ovl-break-cell" ')).length).toBeLessThanOrEqual(SET_MAX_CELLS_PER_ROW);
        rows++;
      }
    }
    expect(rows).toBeGreaterThanOrEqual(8);
  });
});

describe("the design wires the card (an inert seam is proven only through the design's own draw)", () => {
  it("setDesign(sport).Component draws the card for an on-air break card, and not for a sponsor on air (every sport; counted)", () => {
    let checked = 0;
    for (const w of setWalks()) {
      const frame = cardFrame(w);
      const html = renderToStaticMarkup(createElement(setDesign(w.sport).Component, { frame }));
      expect(html, w.name).toContain('data-testid="ovl-break-card"');
      expect(html, w.name).toContain(`data-kind="${w.kind}"`);
      const none = renderToStaticMarkup(createElement(setDesign(w.sport).Component, { frame: { ...frame, onAir: null } }));
      expect(none, `${w.name}: nothing on air`).not.toContain("ovl-break-card");
      checked++;
    }
    expect(checked).toBe(8);
  });

  it("the unit word of a points-only sequence stays the engine's: after two points the open set is not a closed one (empty case)", () => {
    const rig = startedLedger("volleyball");
    points(rig, "HA");
    expect(setCardOf(setFrame(rig), { kind: "set_end" }), "no closed set yet: a set-end card has nothing to say").toBeNull();
    expect(msgOf("en")("overlay.header.set", { n: 1 })).toBe("Set 1");
  });
});
