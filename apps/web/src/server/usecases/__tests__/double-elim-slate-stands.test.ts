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
// A DE source that is mid-correction is also refused to the proposal readers (Recompute and Confirm: SEEDING_SOURCE_INCOMPLETE), as a knockout's is
// (X-QM-4), and a departed finalist proves nobody else for a DE slate: its cut has no lucky loser (`LUCKY_LOSER_SOURCE_KINDS` is the knockout alone).
//
// The champion-only take (rankRange 1..1) is a shape `createStages` cannot make yet (the engine's progression validator, `competition/progression`, refuses a cut
// of fewer than two qualifiers, and `stages/setup-fixtures.ts:109` repeats the refusal when the setup fixtures are generated), so the third test hand-builds that dependent: it guards the reading for the day the shape can be saved, not a path an organiser reaches today.
//
// One sport (badminton singles): the slate reads seats and proposals, which no sport field reaches.
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql, withTenant } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { CreateStage } from "@/server/api-v1/schemas";
import { playBadminton, post, rowsOf, type FixtureRow } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { createCompetition } from "../competitions";
import { slateStands, type BracketDependent } from "../knockout-cut-drift";
import { declareJointWinners } from "../joint-winners";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision } from "../schedule";
import { completeStage, computeSeedProposal, confirmSeedProposal, createStages, generateStageFixtures, getSeedProposal } from "../stages";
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

  // The proposal readers' own gate (stage-seeding.ts `sourcesToTables`): nothing is proposed or confirmed from the stored ranks of a stage whose decision is
  // being taken back - its ranks are the ones about to change. A knockout has been refused since X-QM-4; a double elimination is in the same
  // PLACEMENT_REFRESH_KINDS and was read from its stale snapshot, naming the OLD champion first.

  it("Recompute is refused while the double elimination is mid-correction, and works again once GF1 is decided: the gate follows the decision, not the stage's status", async () => {
    const r = await rig();
    const { wbChampion, lbChampion } = await playToTheGrandFinal(r);
    await recordWinner(r, GF, wbChampion);
    expect((await completeStage(r.auth, r.deId)).completed, "rig: the stage completed").toBe(true);
    const draft = await getSeedProposal(r.auth, r.destId);
    expect(draft?.status, "premise: completing proposed the league's field").toBe("draft");
    expect([...draft!.computed.qualifiers].sort((a, b) => a.rank - b.rank).map((q) => q.entrantId), "premise: champion first").toEqual([wbChampion, lbChampion]);

    await undecide(r, (await line(r, GF)).id);
    expect((await withTenant(r.auth.orgId, (tx) => tx<{ status: string }[]>`select status from stages where id = ${r.deId}`))[0]!.status, "premise: the stage still reads complete (nothing reopens it)").toBe("complete");
    // the 409 says WHY (`extra.reason`): the stage reads complete, so "complete it first" would be the wrong remedy (the copy: `seeding.sourceMidCorrection`)
    await expect(computeSeedProposal(r.auth, r.destId), "recompute").rejects.toMatchObject({ status: 409, code: "SEEDING_SOURCE_INCOMPLETE", extra: { reason: "mid_correction" } });
    expect((await getSeedProposal(r.auth, r.destId))?.id, "the refusal wrote nothing: the draft is the one that was there").toBe(draft!.id);

    // the positive pair: decided again, the same call proposes (a correction that changes the champion names the new order)
    await recordWinner(r, GF, lbChampion);
    await recordWinner(r, RESET, lbChampion); // the reset owed: the losers' champion takes it
    const again = await computeSeedProposal(r.auth, r.destId);
    expect([...again.computed.qualifiers].sort((a, b) => a.rank - b.rank).map((q) => q.entrantId), "decided again: the new champion first").toEqual([lbChampion, wbChampion]);
  }, 300_000);

  it("a source that never completed is refused WITHOUT the correction reason: its remedy is to complete it (the pair of the two tests around it)", async () => {
    const r = await rig();
    await playToTheGrandFinal(r); // the stage is played up to the grand final and still active
    const err = await computeSeedProposal(r.auth, r.destId).then(
      () => null,
      (e: unknown) => e as { status?: number; code?: string; extra?: Record<string, unknown> },
    );
    expect(err, "premise: the recompute was refused").not.toBeNull();
    expect(err).toMatchObject({ status: 409, code: "SEEDING_SOURCE_INCOMPLETE" });
    expect(err!.extra?.sourceStageId, "it names the source").toBe(r.deId);
    expect(err!.extra?.reason, "and no correction reason: the stage is not complete").toBeUndefined();
  }, 300_000);

  it("Confirm is refused the same way: a draft left standing through a void is not confirmed from the stale ranks, and nothing is seated", async () => {
    const r = await rig();
    const { wbChampion, lbChampion } = await playToTheGrandFinal(r);
    await recordWinner(r, GF, wbChampion);
    expect((await completeStage(r.auth, r.deId)).completed).toBe(true);
    const draft = await getSeedProposal(r.auth, r.destId);
    expect(draft?.status, "premise: a draft is waiting").toBe("draft");
    await undecide(r, (await line(r, GF)).id);
    expect((await getSeedProposal(r.auth, r.destId))?.id, "premise: the draft stood through the void (same two finalists)").toBe(draft!.id);

    await expect(confirmSeedProposal(r.auth, r.destId, { proposalId: draft!.id }), "confirm").rejects.toMatchObject({ status: 409, code: "SEEDING_SOURCE_INCOMPLETE", extra: { reason: "mid_correction" } });
    expect(await seatsOf(r.destId), "nothing was seated").toEqual([]);
    expect((await proposalsOf(r.destId)).map((p) => p.status), "and the draft is still a draft").toEqual(["draft"]);

    // the positive pair: the decision is back (GF1 again by the winners' champion), the very same draft confirms and seats both finalists
    await recordWinner(r, GF, wbChampion);
    await confirmResolvingTies(r.auth, r.destId, (await getSeedProposal(r.auth, r.destId))!.id);
    expect(await seatsOf(r.destId), "decided again: both finalists are seated").toEqual([wbChampion, lbChampion].sort());
  }, 300_000);

  it("a departed finalist proves nobody else: a double elimination's cut has no lucky loser, so the champion-only slate still needs the title SETTLED on that person", async () => {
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
    const setStatus = async (id: string, status: string) => {
      const hit = await sql`update entrants set status = ${status} where id = ${id}`;
      expect(hit.count, "rig: the entrant row was updated").toBe(1);
    };
    const statusOf = async (id: string) => (await sql<{ status: string }[]>`select status from entrants where id = ${id}`)[0]!.status;
    await recordWinner(r, GF, b); // the losers' champion wins GF1: the reset is OWED, nobody is proven champion
    expect((await line(r, RESET)).home_entrant_id, "premise: the reset is seated, so owed").not.toBeNull();
    expect([await standsOf(a), await standsOf(b)], "premise: with both in the stage, neither champion-only slate stands").toEqual([false, false]);
    let checked = 0;
    for (const [departed, other] of [[b, a], [a, b]] as const) {
      const before = await statusOf(departed);
      await setStatus(departed, "withdrawn");
      try {
        // the departed one on a slate is no correction (the empty case: stands); the other still waits on the reset, as before the departure
        expect(await standsOf(departed), "the departed finalist's own slate has nobody left to judge").toBe(true);
        expect(await standsOf(other), "the remaining finalist is NOT proven champion because the other left (a knockout's lucky loser would prove her)").toBe(false);
        checked += 2;
      } finally {
        await setStatus(departed, before);
      }
    }
    expect(checked, "anti-vacuity: both finalists were departed in turn, both slates asked").toBe(4);
    expect([await standsOf(a), await standsOf(b)], "restored: the same answers as before the departure").toEqual([false, false]);
  }, 300_000);

  // `provenCut` reads the source's kind from the source the dependent names for THIS stage (`resolveProgressionSource` -> `parseStageKind`), and judges nothing when it
  // names none (Task 16 A2, folded from the A1 re-review): a dependent drawing from a double elimination AND a knockout is judged per source, each by its own kind.

  /** A knockout stage after the double elimination (seq 3), a SECOND source for a dependent hand-built at seq 4. Nothing is generated: only its row and kind are read. */
  async function addKnockoutSource(r: Rig): Promise<string> {
    const [ko] = await createStages(r.auth, r.divisionId, CreateStage.parse({ seq: 3, kind: "knockout", name: "Knockout", config: {}, progression: null }));
    expect(ko?.kind, "rig: the second source is a knockout").toBe("knockout");
    return ko!.id;
  }
  const twoSources = (r: Rig, order: readonly string[]): BracketDependent => ({
    id: r.destId,
    division_id: r.divisionId,
    seq: 4,
    kind: "league",
    progression: {
      placement: "rank_order",
      sources: order.map((stageId) => ({ stage: { stageId }, take: [{ kind: "rankRange" as const, from: 1, to: 1 }] })),
    },
  });

  it("a dependent drawing from a double elimination AND a knockout judges the double elimination by ITS kind, whichever source is listed first: the reset owed proves nobody", async () => {
    const r = await rig();
    const koId = await addKnockoutSource(r);
    const { wbChampion: a, lbChampion: b } = await playToTheGrandFinal(r);
    await recordWinner(r, GF, b); // the losers' champion wins GF1: the reset is OWED, so the title is proven for nobody (a knockout's final would prove `b`)
    expect((await line(r, RESET)).home_entrant_id, "premise: the reset is seated, so owed").not.toBeNull();
    const standsOf = (dependent: BracketDependent, who: string) =>
      withTenant(r.auth.orgId, (tx) => slateStands(tx, dependent, { qualifiers: [{ rank: 1, entrantId: who, source: { stageId: r.deId } }] }, r.deId, false));
    let checked = 0;
    for (const order of [[r.deId, koId], [koId, r.deId]]) {
      const dependent = twoSources(r, order);
      expect(await standsOf(dependent, b), `${order[0] === r.deId ? "DE first" : "knockout first"}: the losers' champion is not proven while the reset is owed`).toBe(false);
      expect(await standsOf(dependent, a), `${order[0] === r.deId ? "DE first" : "knockout first"}: nor is the winners' champion`).toBe(false);
      checked += 2;
    }
    // the positive pair: the reset played, the winners' champion takes it - the double elimination's own reading proves her, with the knockout listed on either side
    await recordWinner(r, RESET, a);
    for (const order of [[r.deId, koId], [koId, r.deId]]) {
      const dependent = twoSources(r, order);
      expect(await standsOf(dependent, a), `reset played ${order[0] === r.deId ? "(DE first)" : "(knockout first)"}: the champion stands`).toBe(true);
      expect(await standsOf(dependent, b), `reset played ${order[0] === r.deId ? "(DE first)" : "(knockout first)"}: the runner-up is not the champion`).toBe(false);
      checked += 2;
    }
    expect(checked, "anti-vacuity: two orders x two slates x two states").toBe(8);
  }, 300_000);

  it("a dependent that names no source for the stage judges nothing and the slate stands (the empty case: nothing to read the kind from)", async () => {
    const r = await rig();
    const koId = await addKnockoutSource(r);
    const { lbChampion: b } = await playToTheGrandFinal(r);
    await recordWinner(r, GF, b); // the reset is owed: a dependent that DID draw from the double elimination would say the slate does not stand
    const slate = { qualifiers: [{ rank: 1, entrantId: b, source: { stageId: r.deId } }] };
    const standsFor = (dependent: BracketDependent) => withTenant(r.auth.orgId, (tx) => slateStands(tx, dependent, slate, r.deId, false));
    expect(await standsFor(twoSources(r, [r.deId])), "premise: drawing from the double elimination, the slate does not stand").toBe(false);
    expect(await standsFor(twoSources(r, [koId])), "naming only the knockout, there is no double-elimination source to judge: the slate stands").toBe(true);
  }, 300_000);
});

// MB-012 follow-up (review I-1): a joint ruling on a stage that already completed refreshes its stored places (usecases/joint-winners.ts), and a score that does the same
// also moves the proposals the stage seeds (usecases/scoring.ts: refresh, then markDependentSeedProposalsStale with includeConfirmed). The ruling is no exception: Complete ->
// Correct GF1 (the reset is owed) leaves a top-two proposal STANDING (`slateStands` proves both finalists while the bracket is undecided), and the joint ruling then
// moves the ranks from 1, 2 to 1, 1 under it. EXPECTED values: the finalists are the grand final's two seats (RB6-R3), both of them in a top two, so the field a re-proposal
// names and a confirm seats is those two entrants whichever way the title went.
dbDescribe("MB-012 follow-up: a joint ruling on a completed double elimination moves the proposal its ranks seed, as a score does", () => {
  /** The state MB-012 names, with the league's proposal in `confirmFirst`'s state: Complete (the winners' champion), propose, [confirm], Correct GF1 to the losers' champion. */
  async function correctedWithProposal(r: Rig, confirmFirst: boolean) {
    const { wbChampion, lbChampion } = await playToTheGrandFinal(r);
    await recordWinner(r, GF, wbChampion);
    expect((await completeStage(r.auth, r.deId)).completed, "rig: the double elimination completed").toBe(true);
    const draft = await getSeedProposal(r.auth, r.destId);
    expect(draft?.status, "rig: completing proposed the league's field").toBe("draft");
    if (confirmFirst) await confirmResolvingTies(r.auth, r.destId, draft!.id);
    await undecide(r, (await line(r, GF)).id);
    await recordWinner(r, GF, lbChampion);
    const reset = await line(r, RESET);
    expect([reset.home_entrant_id, reset.away_entrant_id].sort(), "premise: the corrected GF1 owes the reset, both finalists seated").toEqual([wbChampion, lbChampion].sort());
    const stage = (await sql<{ status: string }[]>`select status from stages where id = ${r.deId}`)[0]!.status;
    expect(stage, "premise: the correction left the stage complete").toBe("complete");
    return { wbChampion, lbChampion, reset, proposalId: draft!.id };
  }
  const slateOf = (p: { computed: { qualifiers: { entrantId: string }[] } }) => p.computed.qualifiers.map((q) => q.entrantId).sort();

  it("a DRAFT top-two proposal that stood through the correction goes stale on the joint ruling, a fresh draft names both finalists, and it confirms (not 409 SEEDING_PROPOSAL_STALE)", async () => {
    const r = await rig();
    const { wbChampion, lbChampion, reset, proposalId } = await correctedWithProposal(r, false);
    const finalists = [wbChampion, lbChampion].sort();
    expect((await proposalsOf(r.destId)).map((p) => [p.id, p.status]), "premise: the draft stood through the correction (the same two finalists)").toEqual([[proposalId, "draft"]]);

    await declareJointWinners(r.auth, reset.id);

    const all = await proposalsOf(r.destId);
    expect(all.find((p) => p.id === proposalId)?.status, "the draft read from the old ranks went stale").toBe("stale");
    const fresh = await getSeedProposal(r.auth, r.destId);
    expect(fresh?.status, "and a fresh draft was proposed from the refreshed ranks").toBe("draft");
    expect(fresh!.id).not.toBe(proposalId);
    expect(slateOf(fresh!), "it names both finalists").toEqual(finalists);
    expect(await seatsOf(r.destId), "nothing is seated before the confirm").toEqual([]);
    await confirmResolvingTies(r.auth, r.destId, fresh!.id);
    expect(await seatsOf(r.destId), "the confirm seats both finalists").toEqual(finalists);
  }, 300_000);

  it("a CONFIRMED proposal that named a champion first no longer stands on the joint ruling (two finalists level, no champion): its seats go back, it goes stale, a fresh draft names both and confirms", async () => {
    // The champion comes from the PLAYED reset here: the losers' champion wins GF1 and then the reset, so the confirmed slate is [losers' champion, winners' champion]. Taking the
    // reset back leaves the same two finalists (the slate stands through it); the joint ruling then makes them level, and a level pair is ordered by seed (the better seed
    // first), which is the winners' champion's here (the home seat wins every line, so she is seed 1) - so the champion-first order is no longer the cut.
    const r = await rig();
    const { wbChampion, lbChampion } = await playToTheGrandFinal(r);
    await recordWinner(r, GF, lbChampion);
    await recordWinner(r, RESET, lbChampion);
    const slate = await completeAndConfirm(r);
    expect(slate, "premise: the slate names the champion (the losers' champion) first").toEqual([lbChampion, wbChampion]);
    const seedOf = async (id: string) => (await sql<{ seed: number }[]>`select seed from entrants where id = ${id}`)[0]!.seed;
    expect(await seedOf(wbChampion), "premise: the winners' champion is the better seed, so a level pair is ordered winners' champion first").toBeLessThan(await seedOf(lbChampion));
    const { id: confirmedId } = await confirmed(r);
    const finalists = [wbChampion, lbChampion].sort();
    expect(await seatsOf(r.destId), "premise: both finalists are seated").toEqual(finalists);

    await undecide(r, (await line(r, RESET)).id);
    expect((await confirmed(r)).id, "premise: the reset taken back leaves the same two finalists: the confirmed proposal stands").toBe(confirmedId);
    expect(await seatsOf(r.destId), "premise: and its seats").toEqual(finalists);
    expect((await sql<{ status: string }[]>`select status from stages where id = ${r.deId}`)[0]!.status, "premise: the stage stays complete").toBe("complete");

    // the lines the seats go back from are the league's own, read BEFORE the ruling; the publication must name them (the cache and the realtime push re-read those lines)
    const seatedLines = (await sql<{ id: string }[]>`select id from fixtures where stage_id = ${r.destId} and (home_entrant_id is not null or away_entrant_id is not null)`).map((x) => x.id);
    expect(seatedLines.length, "premise: the league holds seated lines to give back").toBeGreaterThan(0);
    const reset = await line(r, RESET);
    const publication = vi.spyOn(await import("../schedule"), "afterScheduleWrite");
    try {
      await declareJointWinners(r.auth, reset.id);
      const named = publication.mock.calls.at(-1)![3] as string[];
      expect([...named].sort(), "the publication names the ruled reset and every league line whose seats went back").toEqual([reset.id, ...seatedLines].sort());
    } finally {
      publication.mockRestore();
    }

    expect((await proposalsOf(r.destId)).find((p) => p.id === confirmedId)?.status, "the proposal that named a champion is stale").toBe("stale");
    expect(await seatsOf(r.destId), "its seats went back (the league has not started)").toEqual([]);
    const fresh = await getSeedProposal(r.auth, r.destId);
    expect(fresh?.status, "a fresh draft was proposed from the refreshed ranks").toBe("draft");
    expect(slateOf(fresh!), "it names both finalists").toEqual(finalists);
    await confirmResolvingTies(r.auth, r.destId, fresh!.id);
    expect(await seatsOf(r.destId), "the confirm seats both finalists again").toEqual(finalists);
  }, 300_000);
});
