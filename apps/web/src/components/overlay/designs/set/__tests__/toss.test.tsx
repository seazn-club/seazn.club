// Groups 1-2 G5a - the TOSS card (tennis only): the card G1's generic producer stages (`tossMoment`, off the REAL wire's `tennisToss`),
// drawn by the set design and read back through its testids. Which side serves first is the ENGINE's (`tennis.toss { serving }` ->
// the fold's opener); the name is the R37 rule's form for the side's kind; the words are the dictionary's. A sport with no toss draws
// none, even when handed a toss moment.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { declaresToss, overlayTossOf } from "@/lib/overlay-toss";
import { tossMoment } from "@/lib/overlay-openers";
import { HOME, AWAY, SET_SPORTS, SIDES, msgOf, points, setFrame, startedLedger } from "./_set-frames";
import { setDesign } from "../set-design";
import { tossOf } from "../toss";
import type { OverlayFrame } from "../../types";
import type { LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import type { SetSport } from "../box";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const draw = (frame: OverlayFrame, sport: SetSport): string => renderToStaticMarkup(createElement(setDesign(sport).Component, { frame }));
const decode = (s: string): string => s.replace(/&#x27;/g, "'").replace(/&amp;/g, "&");
const textOf = (html: string, id: string): string | undefined => {
  const m = new RegExp(`data-testid="${id}"[^>]*>([\\s\\S]*?)</`).exec(html);
  return m === null ? undefined : decode(m[1]!.replace(/<[^>]*>/g, ""));
};

/** A tennis ledger with the toss written for `serving`; the frame has the REAL producer's toss moment on air. */
function tossFrame(serving: 0 | 1, opts: Parameters<typeof setFrame>[1] = {}): { frame: OverlayFrame; rig: LedgerRig } {
  const rig = startedLedger("tennis");
  rig.add("tennis.toss", { serving: serving === 0 ? HOME : AWAY });
  const base = setFrame(rig, opts);
  const sides = opts.sides ?? SIDES;
  const moment = tossMoment({
    toss: overlayTossOf(base.live),
    sideNames: [sides[0].name, sides[1].name],
    scoringStarted: base.live.scoringStarted ?? false,
    msg: base.msg,
  });
  if (moment === null) throw new Error("premise: the real producer stages the toss");
  return { rig, frame: { ...base, onAir: { kind: "toss", moment }, phase: "hold" } };
}

describe("the toss card", () => {
  it("names the side the ENGINE seated as the opener, both ways, in the team's full name", () => {
    let checked = 0;
    for (const side of [0, 1] as const) {
      const { frame } = tossFrame(side);
      const html = draw(frame, "tennis");
      expect(frame.live.tennisToss?.servesFirstSide, "premise: the wire's toss is the engine's opener").toBe(side);
      expect(textOf(html, "st-toss-name"), `side ${side}`).toBe(side === 0 ? "Harbour Hawks" : "Riverside Royals");
      expect(textOf(html, "st-toss-coin"), "the coin carries the winner's initial").toBe(side === 0 ? "H" : "R");
      expect(html).toContain('data-testid="ovl-toss-card"');
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("every locale: the kicker and the SERVES FIRST line are the dictionary's own words", () => {
    const lines = new Set<string>();
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const { frame } = tossFrame(1, { msg });
      const html = draw(frame, "tennis");
      expect(textOf(html, "st-toss-kicker"), locale).toBe(msg("overlay.toss.kicker"));
      expect(textOf(html, "st-toss-line"), locale).toBe(msg("overlay.toss.servesFirstLine"));
      lines.add(msg("overlay.toss.servesFirstLine"));
    }
    expect(lines.size, "the line differs by locale").toBe(4);
  });

  it("R37: a person, a masked youth and a pair are named as a slab names them - never the full name the headline carries", () => {
    const cases: { sides: typeof SIDES; want: string; headlineHas: string }[] = [
      { sides: [{ id: HOME, name: "Nkechi Okonkwo", kind: "person", masked: false }, SIDES[1]], want: "N. Okonkwo", headlineHas: "Nkechi Okonkwo" },
      { sides: [{ id: HOME, name: "Arun K.", kind: "person", masked: true }, SIDES[1]], want: "Arun K.", headlineHas: "Arun K." },
      { sides: [{ id: HOME, name: "Nkechi Okonkwo / Tom Ashdown", kind: "pair", masked: false }, SIDES[1]], want: "N. Okonkwo / T. Ashdown", headlineHas: "Nkechi Okonkwo / Tom Ashdown" },
    ];
    for (const c of cases) {
      const { frame } = tossFrame(0, { sides: c.sides });
      expect(frame.onAir?.kind === "toss" && frame.onAir.moment.headline, "premise: the headline carries the name as handed").toContain(c.headlineHas);
      const html = draw(frame, "tennis");
      expect(textOf(html, "st-toss-name")).toBe(c.want);
      // The headline is never drawn: the full name must not appear anywhere in the card unless the masked form IS the name.
      if (c.want !== c.headlineHas) expect(html).not.toContain(c.headlineHas);
    }
  });

  it("a toss that names no side, or a side the model does not hold, draws no card (never a card for nobody)", () => {
    const { frame } = tossFrame(0);
    const noSide: OverlayFrame = { ...frame, onAir: { kind: "toss", moment: { ...(frame.onAir as { moment: object }).moment, tossSide: undefined } as never } };
    expect(tossOf(noSide)).toBeNull();
    expect(draw(noSide, "tennis")).not.toContain("ovl-toss-card");
    expect(tossOf(frame), "and the same frame with its side is a card").not.toBeNull();
  });

  it("only tennis declares a toss: no other set sport draws one, even handed a toss moment", () => {
    const { frame } = tossFrame(0);
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const html = draw({ ...frame, sportKey: sport }, sport);
      const draws = setDesign(sport).draws.includes("toss");
      expect(draws, `${sport}: declares toss iff the engine's arm exists`).toBe(declaresToss(sport));
      expect(html.includes("ovl-toss-card"), `${sport}: draws a card iff it declares one`).toBe(draws);
      checked++;
    }
    expect(checked).toBe(4);
    expect(SET_SPORTS.filter((s) => declaresToss(s)), "premise: tennis is the one").toEqual(["tennis"]);
  });

  it("after the first point the producer stages no toss at all (second call / sequence)", () => {
    const rig = startedLedger("tennis");
    rig.add("tennis.toss", { serving: HOME });
    points(rig, "H");
    const frame = setFrame(rig);
    expect(frame.live.scoringStarted, "premise: scoring has started").toBe(true);
    expect(tossMoment({ toss: overlayTossOf(frame.live), sideNames: ["a", "b"], scoringStarted: frame.live.scoringStarted ?? false, msg: frame.msg })).toBeNull();
  });
});
