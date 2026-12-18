import { describe, expect, it } from "vitest";
import {
  doubleElimBracket,
  generateAmericano,
  generateDoubleElim,
  generateRoundRobin,
  generateSingleElim,
  pairRound,
  roundRobinFixtureCount,
  twoSidedBracket,
} from "@seazn/engine/scheduling";
import { generateToolDraw, initialToolDraw } from "@/server/tools-draw";
import { parseToolHandoff, serializeToolHandoff } from "@/lib/marketing/tool-handoff";
import { TOOL_PAGES } from "@/lib/marketing/tool-pages";
import { parseEntrantLines } from "@/lib/marketing/tool-draw-types";
import { formatBracketCopy, formatRoundRobinCopy, formatSwissCopy } from "@/components/marketing/tools/draw-copy";
import { bracketToolLabels, roundRobinToolLabels, swissToolLabels } from "@/components/marketing/tools/tool-labels";
import en from "@/dictionaries/en/marketing.json";

const names = (n: number) => Array.from({ length: n }, (_, i) => `Team ${i + 1}`);

describe("tools-draw server generator", () => {
  it("produces valid SSR opening draws for every shipped tool", () => {
    let checked = 0;
    for (const slug of TOOL_PAGES) {
      const res = initialToolDraw(slug);
      expect(res.tool).toBe(slug);
      expect(res.entrants.length).toBeGreaterThanOrEqual(6);
      checked++;
    }
    expect(checked).toBe(TOOL_PAGES.length);
  });

  it("single-elim parity + twoSidedBracket layout compatibility across sizes 2..16 (with and without byes & 3rd place, clamping n<4)", () => {
    let checked = 0;
    for (const n of [2, 3, 6, 8, 12, 16]) {
      for (const thirdPlace of [false, true]) {
        const entrants = names(n);
        const ids = entrants.map((_, i) => `e${i + 1}`);
        const expected = generateSingleElim({ entrants: ids, thirdPlace: thirdPlace && n >= 4 });
        const res = generateToolDraw({ tool: "bracket-generator", variant: "single", entrants, thirdPlace });
        expect(res.tool).toBe("bracket-generator");
        if (res.tool !== "bracket-generator") continue;
        expect(res.thirdPlace).toBe(thirdPlace && n >= 4);
        expect(res.rounds).toBe(expected.rounds);
        expect(res.fixtures.length).toBe(expected.fixtures.length);
        expect(res.matchCount).toBe(expected.fixtures.filter((f) => f.award === undefined).length);
        const layout = twoSidedBracket(
          res.fixtures.map((f) => ({ id: f.id, round_no: f.layoutRoundNo, seq_in_round: f.seqInRound })),
        );
        expect(layout.ok, `twoSidedBracket ok for n=${n}, thirdPlace=${thirdPlace}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(12);
  });

  it("double-elim parity + doubleElimBracket layout compatibility for n=2, 3, 4, 6, 8, 16, 32, 64", () => {
    let checked = 0;
    for (const n of [2, 3, 4, 6, 8, 16, 32, 64]) {
      for (const bracketReset of [true, false]) {
        const entrants = names(n);
        const ids = entrants.map((_, i) => `e${i + 1}`);
        const expected = generateDoubleElim({ entrants: ids, bracketReset });
        const res = generateToolDraw({ tool: "bracket-generator", variant: "double", entrants, bracketReset });
        if (res.tool !== "bracket-generator") throw new Error("unexpected");
        expect(res.fixtures.length).toBe(expected.fixtures.length);
        const layout = doubleElimBracket(
          res.fixtures.map((f) => ({ id: f.id, round_no: f.layoutRoundNo, seq_in_round: f.seqInRound })),
        );
        expect(layout.ok, `doubleElimBracket ok for n=${n}, reset=${bracketReset}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(16);
  });

  it("round-robin & groups+knockout parity with generateRoundRobin and roundRobinFixtureCount", () => {
    const rr6 = generateToolDraw({ tool: "round-robin-generator", variant: "league", entrants: names(6), legs: 2 });
    if (rr6.tool !== "round-robin-generator") throw new Error("unexpected");
    const expectedRr = generateRoundRobin({ entrants: names(6).map((_, i) => `e${i + 1}`), config: { legs: 2 } });
    expect(rr6.groups).toHaveLength(1);
    expect(rr6.matchCount).toBe(roundRobinFixtureCount(6, 2));
    expect(rr6.groups[0]!.rounds).toHaveLength(expectedRr.rounds.length);

    // Odd count emits a bye per round
    const rr5 = generateToolDraw({ tool: "round-robin-generator", variant: "league", entrants: names(5), legs: 1 });
    if (rr5.tool !== "round-robin-generator") throw new Error("unexpected");
    expect(rr5.groups[0]!.rounds.every((r) => r.byeName !== null)).toBe(true);

    // Groups + knockout splits into snake pools and computes knockout preview
    const gk12 = generateToolDraw({ tool: "round-robin-generator", variant: "groups-knockout", entrants: names(12), legs: 1 });
    if (gk12.tool !== "round-robin-generator") throw new Error("unexpected");
    expect(gk12.groups.length).toBeGreaterThanOrEqual(2);
    expect(gk12.knockoutPreview).not.toBeNull();
    expect(gk12.knockoutPreview!.qualifiedCount).toBeGreaterThanOrEqual(4);
  });

  it("swiss pairing round 1 and round 2 never repeats a pairing", () => {
    const r1 = generateToolDraw({ tool: "swiss-pairing", pairing: "fold", entrants: names(8), roundNo: 1 });
    if (r1.tool !== "swiss-pairing") throw new Error("unexpected");
    const expectedR1 = pairRound(
      names(8).map((_, i) => ({ entrantId: `e${i + 1}`, score: 0, rank: i + 1 })),
      { played: new Set() },
      { chess: true, pairing: "fold" },
    );
    expect(expectedR1.ok).toBe(true);
    if (expectedR1.ok) {
      expect(r1.pairings.length).toBe(expectedR1.pairings.length);
    }

    const r2 = generateToolDraw({
      tool: "swiss-pairing",
      pairing: "fold",
      entrants: names(8),
      roundNo: 2,
      round1Results: [
        { board: 1, result: "white" },
        { board: 2, result: "black" },
        { board: 3, result: "draw" },
        { board: 4, result: "white" },
      ],
    });
    if (r2.tool !== "swiss-pairing") throw new Error("unexpected");
    const pairKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
    const r1Keys = new Set(r1.pairings.map((p) => pairKey(p.whiteId, p.blackId)));
    for (const p of r2.pairings) {
      expect(r1Keys.has(pairKey(p.whiteId, p.blackId)), "round 2 must not repeat round 1").toBe(false);
    }
    expect(r2.pairings.length).toBe(4);
  });

  it("rejects empty, under-minimum, and over-maximum entrant inputs", () => {
    expect(() => generateToolDraw({ tool: "bracket-generator", entrants: [] })).toThrow();
    expect(() => generateToolDraw({ tool: "bracket-generator", entrants: ["Solo"] })).toThrow();
    expect(() => generateToolDraw({ tool: "bracket-generator", entrants: names(65) })).toThrow();
    expect(() =>
      generateToolDraw({ tool: "round-robin-generator", variant: "groups-knockout", entrants: names(3) }),
    ).toThrow();
    expect(() =>
      generateToolDraw({ tool: "swiss-pairing", entrants: names(2), roundNo: 2 }),
    ).toThrow(/round 2/i);
    expect(() =>
      generateToolDraw({ tool: "americano-generator", entrants: names(3) }),
    ).toThrow();
    expect(() =>
      generateToolDraw({ tool: "americano-generator", entrants: names(33) }),
    ).toThrow();
  });

  it("americano-generator parity across 4..32 players (exact whist on 8p, fair byes on odd counts, mexicano round 1-2)", () => {
    const am8 = generateToolDraw({
      tool: "americano-generator",
      variant: "americano",
      entrants: names(8),
      courtCount: 2,
      rounds: 7,
    });
    if (am8.tool !== "americano-generator") throw new Error("unexpected");
    const expected8 = generateAmericano(names(8).map((_, i) => `e${i + 1}`), { courtCount: 2, rounds: 7, drawSeed: 0 });
    expect(am8.rounds).toHaveLength(expected8.length);
    expect(am8.matchCount).toBe(14);
    expect(am8.rounds.every((r) => !r.partnerRepeat)).toBe(true);

    // Odd player count (9 players on 2 courts = 1 sit-out per round, rotating fairly)
    const am9 = generateToolDraw({
      tool: "americano-generator",
      variant: "americano",
      entrants: names(9),
      courtCount: 2,
      rounds: 9,
    });
    if (am9.tool !== "americano-generator") throw new Error("unexpected");
    expect(am9.rounds.every((r) => r.byes.length === 1)).toBe(true);

    // Cap 32 players on 8 courts
    const am32 = generateToolDraw({
      tool: "americano-generator",
      variant: "americano",
      entrants: names(32),
      courtCount: 8,
      rounds: 3,
    });
    if (am32.tool !== "americano-generator") throw new Error("unexpected");
    expect(am32.rounds).toHaveLength(3);
    expect(am32.matchCount).toBe(24);

    // Mexicano draws 2 distinct rounds sorted on Round 1 scores
    const mx = generateToolDraw({
      tool: "americano-generator",
      variant: "mexicano",
      entrants: names(8),
      courtCount: 2,
      rounds: 4,
    });
    if (mx.tool !== "americano-generator") throw new Error("unexpected");
    expect(mx.variant).toBe("mexicano");
    expect(mx.rounds).toHaveLength(2);
    expect(mx.rounds[0]!.matches).toHaveLength(2);
    expect(mx.rounds[1]!.matches).toHaveLength(2);
  });

  it("parseEntrantLines trims, splits on commas/newlines, drops blanks, and caps at 64", () => {
    expect(parseEntrantLines("")).toEqual([]);
    expect(parseEntrantLines(" Alpha , \n Beta \r\n\n Gamma ")).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(parseEntrantLines(names(80).join("\n"))).toHaveLength(64);
  });

  it("shuffleSeed is deterministic and alters seed order", () => {
    const a = generateToolDraw({ tool: "bracket-generator", entrants: names(8), shuffleSeed: 42 });
    const b = generateToolDraw({ tool: "bracket-generator", entrants: names(8), shuffleSeed: 42 });
    expect(a).toEqual(b);
    const unshuffled = generateToolDraw({ tool: "bracket-generator", entrants: names(8), shuffleSeed: 0 });
    expect(a.entrants.map((e) => e.name)).not.toEqual(unshuffled.entrants.map((e) => e.name));
  });

  it("formats plain-text copy output and serializes/expires tool handoff drafts cleanly", () => {
    const brk = initialToolDraw("bracket-generator");
    if (brk.tool !== "bracket-generator") throw new Error("unexpected");
    const brkText = formatBracketCopy(brk, "Summer Cup", "8 entrants · 7 matches", bracketToolLabels(en, "seaznsports.com"));
    expect(brkText).toContain("Summer Cup (8 entrants · 7 matches)");
    expect(brkText).toContain("#1 Southend Swifts vs #8 Hockley Heat");

    const rr = initialToolDraw("round-robin-generator");
    if (rr.tool !== "round-robin-generator") throw new Error("unexpected");
    const rrText = formatRoundRobinCopy(rr, "League", "6 entrants · 15 matches", roundRobinToolLabels(en, "seaznsports.com"));
    expect(rrText).toContain("Round 1");
    expect(rrText).toContain("Southend Swifts vs Canvey Comets");

    const sw = initialToolDraw("swiss-pairing");
    if (sw.tool !== "swiss-pairing") throw new Error("unexpected");
    const swText = formatSwissCopy(sw, "Rapidplay", "8 entrants · 4 matches", swissToolLabels(en, "seaznsports.com"));
    expect(swText).toContain("Board 1: Meena A. vs Isha Rao");

    const now = 1_700_000_000_000;
    const raw = serializeToolHandoff({ eventTitle: "  Club Cup  ", entrants: [" A ", "", "B"], format: "knockout", now });
    expect(parseToolHandoff(raw, now + 1000)).toEqual({
      eventTitle: "Club Cup",
      entrants: ["A", "B"],
      format: "knockout",
      savedAt: now,
    });
    expect(parseToolHandoff(raw, now + 13 * 3600 * 1000)).toBeNull();
    expect(parseToolHandoff("{bad", now)).toBeNull();
  });
});
