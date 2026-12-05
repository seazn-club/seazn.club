// W7a Task 9 fix round 1 (Q5; spec 326/B1): an odd-field mexicano rotates who sits out. Engine ^11.2.0's `pairMexicanoRound` seats the
// first 4·courts of its input and benches the tail, so a player at 0 sat every round (their average, and so their bye credit, stays 0);
// with no round cap (M5) that was unbounded. Interim until engine 12: the app picks the seated four per court - fewest sit-outs (byes
// + credits) play, and among equal sit-outs the lowest placed sits. Expected values are the rulebook's: in a field of n with 4·c seats,
// nobody sits twice before everyone has sat once. Who sat is read from the stored fixtures, never from the code under test.
import { afterAll, describe, expect, it } from "vitest";
import { generateStageFixtures } from "../stages";
import { fixturesOf, playGeneric, truthRig, type TruthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

/** Draws and plays `rounds` rounds (round 1 is drawn by the rig), the home pair winning 21-(10+round); returns who sat out each round. */
async function sitOuts(r: TruthRig, rounds: number): Promise<string[][]> {
  const out: string[][] = [];
  for (let round = 1; round <= rounds; round++) {
    if (round > 1) expect((await generateStageFixtures(r.auth, r.stageId)).created, `round ${round} drawn`).toBeGreaterThan(0);
    const courts = (await fixturesOf(r.stageId)).filter((f) => f.round_no === round);
    const seated = new Set(courts.flatMap((f) => f.people));
    out.push(r.persons.filter((p) => !seated.has(p)));
    for (const c of courts) await playGeneric(r.auth, c.id, 21, 10 + round);
  }
  return out;
}

describe("W7a Task 9 fix round 1: an odd-field mexicano rotates its sit-outs (Q5, interim until engine 12)", () => {
  it.skipIf(!HAS_DB)("RB7-B1 five players on one court for five rounds: each sits out exactly once", async () => {
    // differential: engine 11.2.0 alone benched the same 0-point player in every round.
    const r = await truthRig({ mode: "mexicano", players: 5, rounds: 7, stageConfig: { courtCount: 1 } });
    const sat = await sitOuts(r, 5);
    expect(sat.map((s) => s.length), "one sits each round").toEqual([1, 1, 1, 1, 1]);
    expect(new Set(sat.flat()), "five different people").toEqual(new Set(r.persons));
    // Among equal sit-outs the LOWEST placed sits: before round 1 all five share place 1, shown by name, so the last by name ("Pad 5",
    // the rig's fifth person) sits first.
    expect(sat[0], "round 1: the lowest placed (last by name) sits").toEqual([r.persons[4]]);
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
});
