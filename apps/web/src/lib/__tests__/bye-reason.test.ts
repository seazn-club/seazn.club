// P1 G3 #81 (owner 14 Dec): who had a bye in the first round of a bracket, and why. The holders come from the server's own draw
// (`knockoutDrawOrder` -> `generate` -> `generatedAward`, what Generate stores) and the reason is read against `knockoutDraws`, the
// draw rule itself, never against a table typed here.
// single-sport: the draw reads seeds only, never a sport rule.
import { describe, expect, it } from "vitest";
import { byeReason, placedByQualifying, roundOneByes } from "@/lib/bye-reason";
import { generate, generatedAward, knockoutDraws, knockoutDrawOrder } from "@/server/usecases/stages/generators";

const STAGE = "99999999-9999-4999-8999-999999999999";

/** A bracket as Generate stores it: the drawn field, the generator's lines and each bye line's award. Entrant `eN` has `seeds[N-1]`. */
function drawn(seeds: (number | null)[], cfg: Record<string, unknown> = {}, kind = "knockout") {
  const active = seeds.map((seed, i) => ({ id: `e${i + 1}`, seed, swiss_first_round: null }));
  const rows = generate(kind, cfg, knockoutDrawOrder(STAGE, active, cfg), new Map()).map((g) => ({
    round_no: g.roundNo,
    seq_in_round: g.seqInRound,
    lane: g.lane ?? null,
    home_entrant_id: g.home,
    away_entrant_id: g.away,
    outcome: g.award === undefined ? null : generatedAward(g.award, g.home, g.away),
    home_slot_label: null,
    away_slot_label: null,
  }));
  const seedOf = Object.fromEntries(active.map((e) => [e.id, e.seed]));
  return { active, seeds: seedOf, rows, ...roundOneByes(rows, seedOf) };
}
const UNSEEDED = [null, null, null, null, null];

describe("byeReason", () => {
  it("null with no byes or no entrants yet", () => {
    const full = drawn([1, 2, 3, 4]);
    expect(full.rows.length, "premise: a bracket was drawn").toBeGreaterThan(0);
    expect(full.holders, "four entrants fill four places").toEqual([]);
    expect(byeReason({ ...full, fed: false })).toBeNull();
    expect(byeReason({ ...roundOneByes([], {}), seeds: {}, fed: true })).toBeNull();
  });

  it("the holders are read off the stored bye lines, best seed first", () => {
    expect(drawn([3, 1, 5, 2, 4]).holders, "five entrants: seeds 1, 2 and 3 sit out").toEqual(["e2", "e4", "e1"]);
    // A double elimination's losers' bracket is not a first-round bye.
    expect(drawn([1, 2, 3, 4, 5], {}, "double_elim").holders).toEqual(["e1", "e2", "e3"]);
  });

  it("the reason agrees with knockoutDraws: all seeded, none seeded, mixed, fed (five entrants, three byes)", () => {
    const qualified = ["e1", "e2", "e3", "e4", "e5"];
    const cases = [
      { seeds: [3, 1, 5, 2, 4], cfg: {}, fed: false, draws: false, reason: "seeds" },
      { seeds: UNSEEDED, cfg: {}, fed: false, draws: true, reason: "draw" },
      { seeds: [1, null, null, 2, null], cfg: {}, fed: false, draws: true, reason: "seedsAndDraw" },
      { seeds: UNSEEDED, cfg: { qualified }, fed: true, draws: false, reason: "qualifiers" },
    ] as const;
    let checked = 0;
    for (const c of cases) {
      const d = drawn([...c.seeds], c.cfg);
      expect(d.holders, c.reason).toHaveLength(3);
      expect(knockoutDraws(d.active, c.cfg), `${c.reason}: the draw rule`).toBe(c.draws);
      expect(byeReason({ holders: d.holders, others: d.others, seeds: d.seeds, fed: c.fed })).toBe(c.reason);
      checked++;
    }
    expect(checked, "all four reasons").toBe(4);
  });

  it("no reason once a seed edited after the draw puts someone without a bye above a holder", () => {
    const d = drawn([1, 2, 3, 4, 5]);
    expect([...d.others].sort(), "premise: the one first-round match is between seeds 4 and 5").toEqual(["e4", "e5"]);
    expect(byeReason({ ...d, fed: false })).toBe("seeds");
    expect(byeReason({ ...d, seeds: { ...d.seeds, e4: 1, e1: 4 }, fed: false })).toBeNull();
  });

  it("a fed field is placed by qualifying, except a Plate's, which is re-seeded like a root bracket", () => {
    const from = (kind: string) => ({ sources: [{ stage: "previous", take: [{ kind }] }] });
    const qualified = ["e1", "e2"];
    expect(placedByQualifying(null, {}), "a root bracket").toBe(false);
    expect(placedByQualifying(from("rankRange"), {})).toBe(true);
    expect(placedByQualifying(null, { qualified })).toBe(true);
    let plates = 0;
    for (const kind of ["firstLosses", "roundLosers"]) {
      expect(placedByQualifying(from(kind), { qualified }), kind).toBe(false);
      plates++;
    }
    expect(plates).toBe(2);
  });
});
