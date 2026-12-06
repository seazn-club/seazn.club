// W7a Task 9 fix round 1 (Q5; spec 326/B1): an odd-field mexicano rotates who sits out. Engine ^11.2.0's `pairMexicanoRound` seats the
// first 4·courts of its input and benches the tail, so a player at 0 sat every round (their average, and so their bye credit, stays 0);
// with no round cap (M5) that was unbounded. PR A's interim had the app pick the seated four; app PR B Task 2 (engine 12.0.0,
// X-AM-5) hands the table's rows to `drawMexicanoRound`, which sits the fewest sit-outs (byes + credits), ties the lowest placed. Expected values are the rulebook's: in a field of n with 4·c seats,
// nobody sits twice before everyone has sat once. Who sat is read from the stored fixtures, never from the code under test.
import { afterAll, describe, expect, it } from "vitest";
import { generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

/** Draws and plays rounds `from`..`rounds` (round 1 is drawn by the rig), the home pair winning 21-(10+round); returns who sat out
 *  each round among `field` (default: every rig person). */
async function sitOuts(r: TruthRig, rounds: number, from = 1, field: readonly string[] = r.persons): Promise<string[][]> {
  const out: string[][] = [];
  for (let round = from; round <= rounds; round++) {
    if (round > 1) expect((await generateStageFixtures(r.auth, r.stageId)).created, `round ${round} drawn`).toBeGreaterThan(0);
    const courts = (await fixturesOf(r.stageId)).filter((f) => f.round_no === round);
    const seated = new Set(courts.flatMap((f) => f.people));
    out.push(field.filter((p) => !seated.has(p)));
    for (const c of courts) await playGeneric(r.auth, c.id, 21, 10 + round);
  }
  return out;
}

describe("W7a Task 9 fix round 1: an odd-field mexicano rotates its sit-outs (Q5; engine 12.0.0 draws it)", () => {
  it.skipIf(!HAS_DB)("RB7-B1 five players on one court for five rounds: each sits out exactly once", async () => {
    // differential: engine 11.2.0 alone benched the same 0-point player in every round.
    const r = await truthRig({ mode: "mexicano", players: 5, rounds: 7, stageConfig: { courtCount: 1 } });
    const sat = await sitOuts(r, 5);
    expect(sat.map((s) => s.length), "one sits each round").toEqual([1, 1, 1, 1, 1]);
    expect(new Set(sat.flat()), "five different people").toEqual(new Set(r.persons));
    // Among equal sit-outs the LOWEST placed sits; round 1 has no table, so it is ordered by the entrants' seeds (X-MX-1, RB7-M1: the
    // rig seeds them 1..5), and the fifth seed sits first.
    expect(sat[0], "round 1: the lowest seed sits").toEqual([r.persons[4]]);
  }, 240_000);

  it.skipIf(!HAS_DB)("RB7-B1 nine players on two courts: nobody sits twice before everyone has sat once (nine rounds, counted)", async () => {
    const r = await truthRig({ mode: "mexicano", players: 9, rounds: 7, stageConfig: { courtCount: 2 } });
    const sat = await sitOuts(r, 9);
    let checked = 0;
    const seen = new Set<string>();
    for (const [i, s] of sat.entries()) {
      expect(s.length, `round ${i + 1}: one sits`).toBe(1);
      expect(seen.has(s[0]!), `round ${i + 1}: ${s[0]} sits a second time before everyone sat once`).toBe(false);
      seen.add(s[0]!);
      checked++;
    }
    expect(checked).toBe(9);
    expect(seen.size).toBe(9);
  }, 480_000);

  // Fix round 2 (Q5 re-review): a field SMALLER than the stage's seats (the shipped Mexicano template stores courtCount 2, so 5-7
  // players, or 8 less a leaver) fills only floor(n/4) courts; the engine benches the tail of what it is given, so the app must choose
  // the sitters against the courts that can actually be filled. Fairness by hand: after every round each player's sit-out count is
  // within 1 of everyone else's.
  const evenAfterEachRound = (sat: string[][], field: readonly string[], perRound: number) => {
    const count = new Map(field.map((p) => [p, 0]));
    let rounds = 0;
    for (const [i, s] of sat.entries()) {
      expect(s.length, `round ${i + 1}: ${perRound} sit`).toBe(perRound);
      for (const p of s) count.set(p, count.get(p)! + 1);
      const c = [...count.values()];
      expect(Math.max(...c) - Math.min(...c), `round ${i + 1}: sit-outs ${c.join(",")} stay within 1`).toBeLessThanOrEqual(1);
      rounds++;
    }
    return rounds;
  };

  it.skipIf(!HAS_DB)("RB7-B1 seven players on a two-court stage: one court is filled, three sit each round, and sit-outs stay within 1 of each other", async () => {
    const r = await truthRig({ mode: "mexicano", players: 7, rounds: 7, stageConfig: { courtCount: 2 } });
    const sat = await sitOuts(r, 7);
    expect(evenAfterEachRound(sat, r.persons, 3)).toBe(7);
  }, 480_000);

  it.skipIf(!HAS_DB)("RB7-O10 eight players on two courts, one withdraws after round 1: the seven left rotate three sitters, within 1 of each other", async () => {
    const r = await truthRig({ mode: "mexicano", players: 8, rounds: 7, stageConfig: { courtCount: 2 } });
    const [first] = await sitOuts(r, 1);
    expect(first, "round 1 seats all eight").toEqual([]);
    const leaver = r.persons[7]!;
    await withdrawEntrantCascade(r.auth, r.ids[7]!);
    const stayed = r.persons.filter((p) => p !== leaver);
    const sat = await sitOuts(r, 7, 2, stayed);
    expect(evenAfterEachRound(sat, stayed, 3)).toBe(6);
  }, 480_000);
});
