// W7a truth run (Task 1): the two pins that hold on `main` and must keep holding through App PR A.
//
// RB7-O11 and RB7-O10 were driven on 2026-12-03 against the worktree at 4da7d023ab and are GREEN today (no defect): the
// pair entrants an earlier round minted are not counted as players, and a withdrawn player is not seated again. They stay as
// regression pins for the tasks that rewrite the generator (9, 10) - a change that re-seats a leaver, or counts a minted pair
// as a person, turns them red.
//
// The per-row observations ("OBSERVED <n>: ...") of the truth run live in `$S/truth-run.md` and the uncommitted
// `americano-truth-observations.test.ts`; they assert nothing about a gap (pre-flight F9), so they are not committed.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { startDivision } from "../schedule";
import { generateStageFixtures } from "../stages";
import { withdrawEntrantCascade } from "../withdrawal";
import { fixturesOf, playGeneric, playRoundGeneric, truthRig } from "./_americano-truth-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe("RB7 pins that hold on main (W7a truth run, Task 1)", () => {
  it.skipIf(!HAS_DB)("RB7-O11 mexicano round two seats each person once (no minted pair counted)", async () => {
    const r = await truthRig({ mode: "mexicano", players: 8, rounds: 3 });
    const played = await playRoundGeneric(r, 1);
    expect(played, "premise: round 1 held matches and they are decided").toBe(2);
    // Round 1 minted pair entrants (`kind = 'pair'`) into the division: the premise that makes the next draw a trap.
    const [{ n: pairs }] = await sql<{ n: number }[]>`
      select count(*)::int as n from entrants where division_id = ${r.divisionId} and kind = 'pair'`;
    expect(pairs, "premise: round 1 minted pair entrants that the next Generate must not read as players").toBeGreaterThan(0);

    const out = await generateStageFixtures(r.auth, r.stageId);
    const round2 = (await fixturesOf(r.stageId)).filter((f) => f.round_no === 2);
    // 8 people fill two matches of four: the count comes from the field (8 / 4), not from the generator.
    // NOTE (Tasks 9/10): Task 9 (one standings reader for table and draw) and Task 10 (the draw door) rewrite how round two is
    // drawn; the SEATING claim below (each person once, no minted pair) must survive them, but they may legitimately flip
    // `created` / the match count if round two's rule changes (e.g. byes credited).
    expect(out.created, "round 2 is drawn").toBe(2);
    expect(round2.length).toBe(2);
    const seated = round2.flatMap((f) => f.people);
    expect(seated.length, "two matches seat eight places").toBe(8);
    expect(new Set(seated).size, "each person is seated exactly once").toBe(8);
    expect(new Set(seated), "and they are the eight individuals, nobody else").toEqual(new Set(r.persons));
  });

  it.skipIf(!HAS_DB)("RB7-O10 a withdrawn player is never re-seated (americano drawn after the withdrawal, americano re-Generate, mexicano round two)", async () => {
    // Americano, withdrawn BEFORE the draw: the generator's own active-entrant filter is what keeps the leaver out. (The later
    // arms cannot carry this claim: after a draw the cascade redraws the leaver out and a re-Generate draws nothing.)
    const pre = await truthRig({ mode: "americano", players: 8, rounds: 3, generate: false, start: false });
    const preLeaver = pre.persons[0]!;
    await withdrawEntrantCascade(pre.auth, pre.ids[0]!);
    const drawn = await generateStageFixtures(pre.auth, pre.stageId);
    await startDivision(pre.auth, pre.divisionId);
    const preFx = await fixturesOf(pre.stageId);
    expect(drawn.created, "premise: the seven who are left are drawn").toBeGreaterThan(0);
    expect(preFx.length, "premise: fixtures exist to be checked").toBeGreaterThan(0);
    expect(preFx.filter((f) => f.people.includes(preLeaver)), "no fixture of the draw names the leaver").toEqual([]);
    expect(preFx.flatMap((f) => f.people).every((p) => pre.persons.includes(p)), "every seat is one of the eight individuals").toBe(true);

    // Americano, withdrawn AFTER the draw: the cascade redraws the unplayed rounds without them (app PR B Task 8, RB7-O8) and a second
    // Generate draws nothing.
    const a = await truthRig({ mode: "americano", players: 8, rounds: 3 });
    await playRoundGeneric(a, 1);
    const leaver = a.persons[0]!;
    expect((await fixturesOf(a.stageId)).some((f) => f.status === "scheduled" && f.people.includes(leaver)), "premise: the leaver had unplayed matches").toBe(true);
    await withdrawEntrantCascade(a.auth, a.ids[0]!);
    const again = await generateStageFixtures(a.auth, a.stageId);
    expect(again.created, "a second Generate plans nothing new").toBe(0);
    const open = (await fixturesOf(a.stageId)).filter((f) => f.status === "scheduled" && f.people.includes(leaver));
    expect(open, "no scheduled match names the leaver").toEqual([]);

    // Mexicano: round 2 is drawn after the withdrawal and the field it draws from excludes them.
    // NOTE (Tasks 9/10): the round-2 shape asserted here (seven players fill one match) is the mexicano draw's current
    // behaviour; Task 9/10 may legitimately change what a round draws (credits, door) and flip this assertion.
    const m = await truthRig({ mode: "mexicano", players: 8, rounds: 3 });
    const mLeaver = m.persons[0]!;
    // Fix round 1 (I2/I3): her open round 1 is drawn again without her (never expunged), so round 1 is read AFTER the withdrawal.
    await withdrawEntrantCascade(m.auth, m.ids[0]!);
    const round1 = (await fixturesOf(m.stageId)).filter((f) => f.round_no === 1);
    expect(round1.flatMap((f) => f.people), "the leaver is not seated in round 1").not.toContain(mLeaver);
    for (const f of round1) {
      await playGeneric(m.auth, f.id, 24, 18);
    }
    await generateStageFixtures(m.auth, m.stageId);
    const round2 = (await fixturesOf(m.stageId)).filter((f) => f.round_no === 2);
    expect(round2.length, "premise: seven players still fill one match").toBe(1);
    expect(round2.flatMap((f) => f.people), "the leaver is not seated in round 2").not.toContain(mLeaver);
  });
});
