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

  // Double elimination: every entrant but the champion loses twice and the champion at most once, so a field of n plays
  // 2n-2 matches, and one more when the grand final can reset. Byes are never played.
  it("double-elim counts only playable matches when byes leave losers-bracket lines short", () => {
    let checked = 0;
    for (const n of [5, 6, 9]) {
      for (const bracketReset of [true, false]) {
        const res = generateToolDraw({ tool: "bracket-generator", variant: "double", entrants: names(n), bracketReset });
        if (res.tool !== "bracket-generator") throw new Error("unexpected");
        const playable = 2 * n - 2 + (bracketReset ? 1 : 0);
        expect(res.matchCount, `n=${n} reset=${bracketReset}`).toBe(playable);

        const played = res.fixtures.filter((f) => f.awardName === undefined && !f.phantom);
        expect(played).toHaveLength(playable);
        expect(played.map((f) => f.matchNo)).toEqual(Array.from({ length: playable }, (_, i) => i + 1));
        const playedIds = new Set(played.map((f) => f.id));
        for (const f of played) {
          // Both sides are filled: a named entrant, or the result of a match that is itself played.
          for (const [name, from] of [[f.homeName, f.homeFrom], [f.awayName, f.awayFrom]] as const) {
            if (name === null) expect(playedIds.has(from?.fixtureId ?? ""), `${f.id} feed`).toBe(true);
          }
        }

        const copy = formatBracketCopy(res, "Cup", "meta", bracketToolLabels(en, "seaznsports.com"));
        expect(copy.split("\n").filter((l) => /^- M\d+: /.test(l))).toHaveLength(playable);
        expect(copy).not.toMatch(/(WB|LB|SE)-R\d/);
        // The only other lines are the first-round byes: the frame size less the field.
        const byes = 2 ** Math.ceil(Math.log2(n)) - n;
        expect(copy.split("\n").filter((l) => l.startsWith("- "))).toHaveLength(playable + byes);
        checked++;
      }
    }
    expect(checked).toBe(6);
  });

  it("numbers the matches and labels later slots with those numbers", () => {
    const res = generateToolDraw({ tool: "bracket-generator", variant: "single", entrants: names(8), thirdPlace: true });
    if (res.tool !== "bracket-generator") throw new Error("unexpected");
    // Quarter-finals are matches 1-4, semi-finals 5-6, then the final and the 3rd-place playoff.
    const copy = formatBracketCopy(res, "Cup", "meta", bracketToolLabels(en, "seaznsports.com"));
    expect(copy).toContain("- M5: Winner M1 vs Winner M2");
    expect(copy).toContain("- M7: Winner M5 vs Winner M6");
    expect(copy).toContain("- M8: Loser M5 vs Loser M6");

    // A bye is not a match: it takes no number, and its entrant is already seated in round 2.
    const five = generateToolDraw({ tool: "bracket-generator", variant: "single", entrants: names(5) });
    if (five.tool !== "bracket-generator") throw new Error("unexpected");
    const fiveCopy = formatBracketCopy(five, "Cup", "meta", bracketToolLabels(en, "seaznsports.com"));
    expect(fiveCopy).toContain("- #1 Team 1 (Bye)");
    expect(fiveCopy).toContain("- M2: #1 Team 1 vs Winner M1");
    expect(fiveCopy).toContain("- M3: #3 Team 3 vs #2 Team 2");
  });

  it("swiss round 2 keeps entrants in seed order and returns the standings separately", () => {
    // Every Black wins, so the lower half of the field leads: standings order cannot be seed order.
    const res = generateToolDraw({
      tool: "swiss-pairing",
      pairing: "fold",
      entrants: names(8),
      roundNo: 2,
      round1Results: [1, 2, 3, 4].map((board) => ({ board, result: "black" })),
    });
    if (res.tool !== "swiss-pairing") throw new Error("unexpected");
    expect(res.entrants.map((e) => e.name)).toEqual(names(8));
    expect(res.entrants.map((e) => e.seed)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    expect(res.standings.map((s) => s.name)).toEqual(
      ["Team 5", "Team 6", "Team 7", "Team 8", "Team 1", "Team 2", "Team 3", "Team 4"],
    );
    expect(res.standings.map((s) => s.score)).toEqual([1, 1, 1, 1, 0, 0, 0, 0]);
    expect(res.standings.map((s) => s.rank)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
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
