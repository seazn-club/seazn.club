// W6 app PR B, Task 16 fix wave A1 (item 1, the Task 3 / Task 9 carry): what a stored seed proposal's slate says STANDS while a completed
// DOUBLE ELIMINATION source is mid-correction (`slateStands(decided = false)`, via `correctBracketDependent`). The reading used to be a
// KNOCKOUT's - "a cut at a whole round is that round's seats" - which a double elimination does not have: its places 1 and 2 are the two
// FINALISTS (the winners' champion and the losers' champion, wherever the grand final goes), and its champion is told by the stored reset
// row (lib/reset-row.ts: `not_owed` - GF1 decides it, `owed` / `if_needed` - nobody is proven, `played` - the reset's winner).
//
// Driven through the real doors on a real database: the scorer (`scoreEvent`, whose `onDecided` hook is the seam under test),
// Complete, propose and confirm; the correction is what an organiser does (void a line's live events, newest first, then record the
// other result). EXPECTED values are the rulebook read by hand off the played lines (who the finalists are, who won what), never the
// code's own reading: places 1 and 2 are the grand final's two seats (RB6-R3), the champion is the grand final's winner unless the
// reset is owed, in which case the reset's winner (X-DE-11).
//
// One sport (badminton singles): the slate reads seats and proposals, which no sport field reaches.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, withTenant } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { CreateStage } from "@/server/api-v1/schemas";
import { playBadminton, post, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { createCompetition } from "../competitions";
import { slateStands, type BracketDependent } from "../knockout-cut-drift";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { completeStage, createStages, generateStageFixtures, getSeedProposal } from "../stages";
import { confirmResolvingTies } from "./_confirm-with-ties";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;
const dbDescribe = HAS_DB ? describe : describe.skip;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  deId: string;
  destId: string;
  nameOf: Map<string, string>;
}

/** A started division of 4 badminton entrants: a double elimination with the reset ON, feeding a league of its TOP TWO (setup timing). */
async function rig(): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const slug = randomUUID().slice(0, 6);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "A1 slate " + slug, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open-" + slug, sport_key: "badminton", variant_key: "bwf", config: {} });
  const made = await createEntrants(
    auth,
    division.id,
    Array.from({ length: 4 }, (_, i) => ({ kind: "individual" as const, display_name: `B${i + 1}`, seed: i + 1, members: [] })),
  );
  const [de] = await createStages(
    auth,
    division.id,
    CreateStage.parse({ seq: 1, kind: "double_elim", name: "Double", config: { bracketReset: true }, progression: null }),
  );
  const [dest] = await createStages(
    auth,
    division.id,
    CreateStage.parse({
      seq: 2,
      kind: "league",
      name: "Top two",
      config: {},
      progression: { timing: "setup", placement: "rank_order", sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 2 }] }] },
    }),
  );
  await generateStageFixtures(auth, de!.id);
  await startDivision(auth, division.id);
  await generateStageFixtures(auth, dest!.id);
  return { auth, divisionId: division.id, deId: de!.id, destId: dest!.id, nameOf: new Map(made.map((e) => [e.id, e.display_name])) };
}

const GF = "gf";
const RESET = "gf-reset";
const line = async (r: Rig, extKey: string): Promise<FixtureRow> => {
  const f = (await rowsOf(r.deId)).find((x) => x.ext_key === extKey);
  if (f === undefined) throw new Error(`rig: no ${extKey} line`);
  return f;
};

/** Play every seated, scheduled line but the grand final and its reset, the home seat winning, until none is left. */
async function playToTheGrandFinal(r: Rig): Promise<{ wbChampion: string; lbChampion: string }> {
  for (let guard = 0; guard < 20; guard++) {
    const next = (await rowsOf(r.deId)).find(
      (f) => f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null && f.ext_key !== GF && f.ext_key !== RESET,
    );
    if (next === undefined) break;
    await playBadminton(r.auth, next.id, true);
  }
  const rows = await rowsOf(r.deId);
  const gf = rows.find((f) => f.ext_key === GF)!;
  expect(gf.home_entrant_id !== null && gf.away_entrant_id !== null, "rig: both finalists are seated in the grand final").toBe(true);
  // The winners' champion is the winner of the line that feeds the grand final's winner edge from the WINNERS' lane; the other seat is the
  // losers' champion - read off the stored feed edges, never off which side is home (RB6-D6).
  const wbFinal = rows.find((f) => f.winner_to_fixture === gf.id && f.ext_key?.startsWith("wb-") === true);
  expect(wbFinal, "rig: a winners'-lane line feeds the grand final").toBeDefined();
  const wbChampion = wbFinal!.outcome!.winner!;
  const lbChampion = [gf.home_entrant_id!, gf.away_entrant_id!].find((id) => id !== wbChampion)!;
  expect(lbChampion, "rig: the grand final's other seat is the losers' champion").toBeDefined();
  return { wbChampion, lbChampion };
}

/** Take a line's decision back: every live event, newest first, as a scorer's Undo does. */
async function undecide(r: Rig, fixtureId: string): Promise<void> {
  const live = await sql<{ id: string }[]>`
    select e.id from score_events e
     where e.fixture_id = ${fixtureId} and e.type <> 'core.void'
       and not exists (select 1 from score_events v where v.fixture_id = e.fixture_id and v.voids_event_id = e.id)
     order by e.seq desc`;
  expect(live.length, "rig: the line holds live events to take back").toBeGreaterThan(0);
  for (const e of live) await post(r.auth, fixtureId, "core.void", { event_id: e.id });
}

/** Record `winner` as the winner of `extKey`'s line (it must be seated, and `winner` one of its two seats). */
async function recordWinner(r: Rig, extKey: string, winner: string): Promise<void> {
  const f = await line(r, extKey);
  expect([f.home_entrant_id, f.away_entrant_id], `rig: ${extKey} is seated with the winner`).toContain(winner);
  await playBadminton(r.auth, f.id, f.home_entrant_id === winner);
}

const proposalsOf = (stageId: string) =>
  sql<{ id: string; status: string }[]>`select id, status from stage_seed_proposals where stage_id = ${stageId} order by created_at, id`;
const seatsOf = async (stageId: string): Promise<string[]> =>
  (await sql<{ h: string | null; a: string | null }[]>`select home_entrant_id as h, away_entrant_id as a from fixtures where stage_id = ${stageId} order by fixture_no`)
    .flatMap((f) => [f.h, f.a])
    .filter((x): x is string => x !== null)
    .sort();

/** The destination's confirmed proposal, which must be the only live one, and its slate in seed order. */
async function confirmed(r: Rig): Promise<{ id: string; slate: string[] }> {
  const all = await proposalsOf(r.destId);
  const live = all.filter((p) => p.status === "confirmed");
  expect(live.length, `a single confirmed proposal (proposals: ${JSON.stringify(all.map((p) => p.status))})`).toBe(1);
  const [row] = await sql<{ computed: { qualifiers: { rank: number; entrantId: string }[] } }[]>`select computed from stage_seed_proposals where id = ${live[0]!.id}`;
  return { id: live[0]!.id, slate: [...row!.computed.qualifiers].sort((a, b) => a.rank - b.rank).map((q) => q.entrantId) };
}

/** Complete the double elimination, propose its top two for the league and confirm. Returns the slate in seed order. */
async function completeAndConfirm(r: Rig): Promise<string[]> {
  const done = await completeStage(r.auth, r.deId);
  expect(done.completed, "rig: the double elimination completed").toBe(true);
  const proposal = await getSeedProposal(r.auth, r.destId);
  expect(proposal?.status, "rig: completing proposed the league's field").toBe("draft");
  await confirmResolvingTies(r.auth, r.destId, proposal!.id);
  return (await confirmed(r)).slate;
}

dbDescribe("W6 A1 item 1: slateStands on a double elimination whose reset is ON", () => {
  it("the top-two slate STANDS through every correction that leaves the same two finalists: GF1 voided, GF1 re-recorded the other way (reset owed), GF1 corrected back", async () => {
    const r = await rig();
    const { wbChampion, lbChampion } = await playToTheGrandFinal(r);
    await recordWinner(r, GF, wbChampion); // the winners' champion wins GF1: the reset is not owed, the stage decides
    const slate = await completeAndConfirm(r);
    // RB6-R3: first and second are the two finalists, the champion first.
    expect(slate, "premise: the slate names the champion then the runner-up").toEqual([wbChampion, lbChampion]);
    const { id: proposalId } = await confirmed(r);
    const seated = await seatsOf(r.destId);
    expect(seated, "premise: the confirm seated both finalists in the league").toEqual([wbChampion, lbChampion].sort());

    const stands = async (what: string) => {
      expect((await confirmed(r)).id, `${what}: the proposal is the one that was confirmed`).toBe(proposalId);
      expect(await seatsOf(r.destId), `${what}: its seats are still filled`).toEqual(seated);
    };

    // 1. the grand final is taken back: both finalists are still seated in it, so the same two are the top two.
    await undecide(r, (await line(r, GF)).id);
    await stands("GF1 voided (the two finalists still hold GF1's seats)");
    // 2. GF1 corrected so the LOSERS' champion wins: the reset is owed, the stage is undecided - the same two finalists.
    await recordWinner(r, GF, lbChampion);
    await stands("GF1 re-recorded for the losers' champion (the reset is owed)");
    // 3. corrected back - the second correction of the sequence.
    await undecide(r, (await line(r, GF)).id);
    await recordWinner(r, GF, wbChampion);
    await stands("GF1 corrected back to the winners' champion (the reset is void again, the stage decides, same order)");
    // a probe that the sequence was not vacuous: the stage is decided again and the reset holds no seat.
    const reset = await line(r, RESET);
    expect(reset.home_entrant_id === null && reset.away_entrant_id === null, "the reset is a stored void line again").toBe(true);
    expect(await proposalsOf(r.destId), "no second proposal was ever made").toHaveLength(1);
  }, 300_000);

  it("the champion first: a reset that changes the champion moves the slate's ORDER, so the seats go back and a re-proposal names the new order - and a second correction back restores it", async () => {
    const r = await rig();
    const { wbChampion, lbChampion } = await playToTheGrandFinal(r);
    await recordWinner(r, GF, lbChampion); // the losers' champion wins GF1: the reset is owed ...
    expect((await line(r, RESET)).home_entrant_id, "premise: the reset is seated, so owed").not.toBeNull();
    await recordWinner(r, RESET, wbChampion); // ... and the winners' champion takes it: the champion is the winners' champion
    const slate = await completeAndConfirm(r);
    expect(slate, "premise: champion first, then the runner-up").toEqual([wbChampion, lbChampion]);
    const { id: proposalId } = await confirmed(r);
    const seated = await seatsOf(r.destId);

    // the reset is taken back: both finalists still hold its seats, the same two are the top two
    await undecide(r, (await line(r, RESET)).id);
    expect((await confirmed(r)).id, "reset voided: the confirmed proposal stands").toBe(proposalId);
    expect(await seatsOf(r.destId), "reset voided: its seats are still filled").toEqual(seated);

    // re-recorded for the losers' champion: the champion changed, so the ORDER did (the same two people, the other way round)
    await recordWinner(r, RESET, lbChampion);
    expect((await proposalsOf(r.destId)).find((p) => p.id === proposalId)?.status, "the old proposal went stale").toBe("stale");
    expect(await seatsOf(r.destId), "its seats went back (the destination has not started)").toEqual([]);
    const reproposed = await getSeedProposal(r.auth, r.destId);
    expect(reproposed?.status, "a new proposal was made").toBe("draft");
    expect(reproposed!.id).not.toBe(proposalId);
    expect([...reproposed!.computed.qualifiers].sort((a, b) => a.rank - b.rank).map((q) => q.entrantId), "it names the new champion first").toEqual([lbChampion, wbChampion]);

    // the second correction back: the draft stands through the void (the same two finalists) and is replaced when the champion changes back
    const draftId = reproposed!.id;
    await undecide(r, (await line(r, RESET)).id);
    expect((await getSeedProposal(r.auth, r.destId))?.id, "reset voided again: the draft stands (same two finalists)").toBe(draftId);
    expect((await getSeedProposal(r.auth, r.destId))?.status).toBe("draft");
    await recordWinner(r, RESET, wbChampion);
    const back = await getSeedProposal(r.auth, r.destId);
    expect(back?.id, "the draft was replaced").not.toBe(draftId);
    expect([...back!.computed.qualifiers].sort((a, b) => a.rank - b.rank).map((q) => q.entrantId), "and names the winners' champion first again").toEqual([wbChampion, lbChampion]);
  }, 300_000);

  it("the champion-only slate, read on the real rows, in every state of the title: stands only while the title is SETTLED on that person (the reset owed proves nobody)", async () => {
    const r = await rig();
    const { wbChampion: a, lbChampion: b } = await playToTheGrandFinal(r);
    const dependent: BracketDependent = {
      id: r.destId,
      division_id: r.divisionId,
      seq: 2,
      kind: "league",
      progression: { placement: "rank_order", sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 1 }] }] },
    };
    const standsOf = (who: string) =>
      withTenant(r.auth.orgId, (tx) => slateStands(tx, dependent, { qualifiers: [{ rank: 1, entrantId: who, source: { stageId: r.deId } }] }, r.deId, false));
    let checked = 0;
    const expectState = async (state: string, wantA: boolean, wantB: boolean) => {
      expect(await standsOf(a), `${state}: the slate naming the winners' champion`).toBe(wantA);
      expect(await standsOf(b), `${state}: the slate naming the losers' champion`).toBe(wantB);
      checked += 2;
    };
    await expectState("GF1 not played", false, false);
    await recordWinner(r, GF, a);
    await expectState("GF1 won by the winners' champion (the reset is not owed)", true, false);
    await undecide(r, (await line(r, GF)).id);
    await expectState("GF1 taken back", false, false);
    await recordWinner(r, GF, b);
    // the differential: a knockout's final would read the losers' champion as proven here
    await expectState("GF1 won by the losers' champion (the reset is OWED)", false, false);
    await recordWinner(r, RESET, a);
    await expectState("the reset played, taken by the winners' champion", true, false);
    await undecide(r, (await line(r, RESET)).id);
    await expectState("the reset taken back", false, false);
    await recordWinner(r, RESET, b);
    await expectState("the reset played, taken by the losers' champion", false, true);
    expect(checked, "anti-vacuity: every state asked both slates").toBe(14);
  }, 300_000);
});
