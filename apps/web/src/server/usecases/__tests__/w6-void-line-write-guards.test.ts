// W6 Task 14c fix round 1 (review): a stored VOID line (`isStoredVoidLine`) is no match, so the writers that could reach it BY ID refuse it by name
// (VOID_LINE_NOT_A_MATCH, the knockout refusal family beside BYE_LINE_NOT_PLACEABLE) or skip it: the board's move, the officials' patch and apply,
// and the officials' auto proposal. Driven through the real doors on Postgres, on a double elimination of five (the reference's `doubleElimDeadLines`
// owes exactly one void line, LB 1.2), with every line given a time and a court so the line is reachable by every door.
// Every refusal is paired with a neighbour that goes through (the positive pair), and a refused write leaves nothing behind.
// Single-sport (badminton): none of these doors reads a sport field.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { isStoredVoidLine } from "@/lib/bye-line";
import { KNOCKOUT_REFUSALS } from "@/lib/knockout-refusals";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { startDivision, moveFixture } from "../schedule";
import { createStages, generateStageFixtures } from "../stages";
import { applyOfficialAssignments, autoAssignOfficials, createOfficial, listOfficials, patchFixtureOfficials } from "../officials";
import { buildOfficialsPack } from "../officials-ai";
import { createCourt, createVenue } from "../venues";
import { seedOrg } from "./_seed";
import { post, rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";

const HAS_DB = !!process.env.DATABASE_URL;
afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

const N = 5;
const POLICY = { roles: ["referee"], poolLock: false, blockStay: true, fairness: "tournament" as const, teamRefKeepDivision: false, restMinMinutes: 0, blockGapMinutes: 30 };
const REFUSAL = { status: 422, code: "VOID_LINE_NOT_A_MATCH", message: KNOCKOUT_REFUSALS.VOID_LINE_NOT_A_MATCH.en };

type Shape = { n: number; kind: "double_elim" | "knockout"; config: Record<string, unknown> };
const DOUBLE_ELIM: Shape = { n: N, kind: "double_elim", config: {} };

async function rig(shape: Shape = DOUBLE_ELIM) {
  const m = builtinModules.find((x) => x.key === "badminton")!;
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 void guards " + suffix, visibility: "private", branding: {} });
  const variant = Object.keys(m.variants)[0]!;
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: "badminton",
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  await createEntrants(
    auth,
    division.id,
    Array.from({ length: shape.n }, (_, i) => ({ kind: m.entrantModel?.defaultKind ?? "individual", display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: shape.kind, name: "Stage", config: shape.config, progression: null });
  await generateStageFixtures(auth, stage!.id);
  await startDivision(auth, division.id);
  const venue = await createVenue(auth, { name: "V", sort: 0 });
  const court = await createCourt(auth, venue.id, { name: "C1", sort: 0, tags: [] });
  const lines = await sql<{ id: string; status: string; outcome: unknown; home_entrant_id: string | null; away_entrant_id: string | null }[]>`
    select id, status, outcome, home_entrant_id, away_entrant_id from fixtures where division_id = ${division.id} order by round_no, seq_in_round`;
  const t0 = Date.parse("2030-08-01T09:00:00Z");
  for (let i = 0; i < lines.length; i++) {
    await sql`update fixtures set scheduled_at = ${new Date(t0 + i * 30 * 60_000).toISOString()}, court_id = ${court.id} where id = ${lines[i]!.id}`;
  }
  const voids = lines.filter(isStoredVoidLine);
  const real = lines.filter((f) => f.status === "scheduled" && f.home_entrant_id !== null && f.away_entrant_id !== null);
  await createOfficial(auth, { display_name: "Ref One", role_keys: ["referee"] });
  await createOfficial(auth, { display_name: "Ref Two", role_keys: ["referee"] });
  const officials = await listOfficials(auth);
  return { auth, division, court, lines, voids, real, official: officials[0]!.id, stageId: stage!.id };
}

const officialsOn = async (fixtureId: string) => (await sql<{ n: number }[]>`select count(*)::int as n from fixture_officials where fixture_id = ${fixtureId}`)[0]!.n;

describe.runIf(HAS_DB)("W6 the writers that reach a fixture by id refuse or skip a stored void line", () => {
  it("W6 anti-vacuity: n=5 owes a void line (the reference's), and it holds a time and a court here so every door can reach it", async () => {
    const r = await rig();
    expect(doubleElimDeadLines(N).filter((d) => d.dead === 2).length, "the reference owes a void line at n=5").toBeGreaterThan(0);
    expect(r.voids.length, "the stored void lines are the reference's").toBe(doubleElimDeadLines(N).filter((d) => d.dead === 2).length);
    expect(r.real.length, "premise: real, seated lines exist").toBeGreaterThan(0);
    const [held] = await sql<{ scheduled_at: string | null }[]>`select scheduled_at from fixtures where id = ${r.voids[0]!.id}`;
    expect(held!.scheduled_at, "the void line is reachable: it holds a time").not.toBeNull();
  }, 240_000);

  it("W6 move: a void line takes no time, court or pin (named); its neighbour moves", async () => {
    const r = await rig();
    const v = r.voids[0]!;
    const at = "2030-09-01T10:00:00.000Z";
    let refused = 0;
    for (const patch of [{ scheduled_at: at }, { court_id: r.court.id }, { scheduled_at: at, court_id: r.court.id }, { schedule_locked: true }]) {
      await expect(moveFixture(r.auth, v.id, patch), JSON.stringify(patch)).rejects.toMatchObject(REFUSAL);
      refused++;
    }
    expect(refused, "anti-vacuity: four placements refused").toBe(4);
    const [after] = await sql<{ scheduled_at: Date | null; schedule_locked: boolean }[]>`select scheduled_at, schedule_locked from fixtures where id = ${v.id}`;
    expect(after!.schedule_locked, "nothing written by a refused move").toBe(false);
    expect(after!.scheduled_at?.toISOString(), "the time is untouched").not.toBe(at);
    await expect(moveFixture(r.auth, r.real[0]!.id, { scheduled_at: "2030-07-01T10:00:00.000Z" }), "positive pair: a real line moves").resolves.toBeDefined();
  }, 240_000);

  it("W6 move: a knockout third-place cascade void is refused by name too (review I-1, controller ruling: keep); its neighbour moves", async () => {
    // single-sport: badminton - the move door reads no sport field. The void is made by the REAL producer: a recorded double walkover (core.forfeit by both)
    // on each semi-final leaves the third-place line with two dead, non-departed loser feeds, so the cascade voids it (bracket-seats.ts).
    const r = await rig({ n: 4, kind: "knockout", config: { thirdPlace: true } });
    const semis = (await rowsOf(r.stageId)).filter((f) => f.home_entrant_id && f.away_entrant_id);
    expect(semis.length, "rig: two seated semi-finals").toBe(2);
    const thirdId = semis[0]!.loser_to_fixture;
    expect(thirdId, "rig: both semi-finals' losers feed one third-place line").not.toBeNull();
    expect(semis[1]!.loser_to_fixture).toBe(thirdId);
    // The positive pair, in sequence: while the third-place line waits on its semi-finals it is an ordinary line and moves.
    await expect(moveFixture(r.auth, thirdId!, { scheduled_at: "2030-09-01T10:00:00.000Z" }), "positive pair: the live third-place line moves (after its feeders)").resolves.toBeDefined();
    for (const sf of semis) await post(r.auth, sf.id, "core.forfeit", { by: "both", reason: "walkover" });
    const [third] = await sql<{ id: string; status: string; outcome: unknown; home_entrant_id: string | null; away_entrant_id: string | null }[]>`
      select id, status, outcome, home_entrant_id, away_entrant_id from fixtures where id = ${thirdId}`;
    expect(isStoredVoidLine(third!), "the cascade voided the third-place line").toBe(true);
    await expect(moveFixture(r.auth, thirdId!, { scheduled_at: "2030-10-01T10:00:00.000Z" })).rejects.toMatchObject(REFUSAL);
    const [after] = await sql<{ scheduled_at: Date | null }[]>`select scheduled_at from fixtures where id = ${thirdId}`;
    expect(after!.scheduled_at?.toISOString(), "a refused move writes nothing: the time is the one the live move set").toBe("2030-09-01T10:00:00.000Z");
  }, 240_000);

  it("W6 officials patch: a void line takes no official (named, nothing written); clearing it and a real line stay open", async () => {
    const r = await rig();
    const v = r.voids[0]!;
    await expect(patchFixtureOfficials(r.auth, v.id, { set: [{ official_id: r.official, role_key: "referee", locked: false }] })).rejects.toMatchObject(REFUSAL);
    expect(await officialsOn(v.id), "nothing written").toBe(0);
    await expect(patchFixtureOfficials(r.auth, v.id, { set: [] }), "an empty set only clears").resolves.toBeDefined();
    await expect(patchFixtureOfficials(r.auth, r.real[0]!.id, { set: [{ official_id: r.official, role_key: "referee", locked: false }] }), "positive pair").resolves.toBeDefined();
    expect(await officialsOn(r.real[0]!.id)).toBe(1);
  }, 240_000);

  it("W6 officials apply: one void line in the set refuses the whole apply (named, nothing written, the neighbour's assignment included); without it the apply goes through", async () => {
    const r = await rig();
    const v = r.voids[0]!;
    const a = (fixture_id: string) => ({ fixture_id, official_id: r.official, role_key: "referee", locked: false });
    await expect(applyOfficialAssignments(r.auth, r.division.id, { assignments: [a(r.real[0]!.id), a(v.id)] })).rejects.toMatchObject(REFUSAL);
    expect(await officialsOn(v.id), "nothing on the void line").toBe(0);
    expect(await officialsOn(r.real[0]!.id), "the refusal wrote nothing for the neighbour either").toBe(0);
    await expect(applyOfficialAssignments(r.auth, r.division.id, { assignments: [a(r.real[0]!.id)] }), "positive pair").resolves.toEqual({ applied: 1 });
    expect(await officialsOn(r.real[0]!.id)).toBe(1);
  }, 240_000);

  it("W6 officials auto: the proposal assigns no official to a void line that holds a time, and still proposes for every other line", async () => {
    const r = await rig();
    const voidIds = new Set(r.voids.map((x) => x.id));
    const expected = r.lines.filter((f) => !voidIds.has(f.id) && f.status !== "decided").map((f) => f.id).sort();
    expect(expected.length, "premise: lines to propose for").toBeGreaterThan(0);
    const proposal = await autoAssignOfficials(r.auth, r.division.id, { policy: POLICY, rng_seed: "t" });
    const proposed = new Set(proposal.assignments.map((x) => x.fixtureId));
    expect([...proposed].filter((id) => voidIds.has(id)), "no official for a void line").toEqual([]);
    expect([...proposed].sort(), "every other line is proposed for").toEqual(expected);
  }, 240_000);

  it("W6 AI officials pack: a void line that holds a time (or is given one by the dry run) is not in the pack; every other open line still is", async () => {
    const r = await rig();
    const voidIds = new Set(r.voids.map((x) => x.id));
    const expected = r.lines.filter((f) => !voidIds.has(f.id) && f.status !== "decided").map((f) => f.id).sort();
    expect(expected.length, "premise: open lines to staff").toBeGreaterThan(0);
    const pack = await buildOfficialsPack(r.auth, r.division.id, { instruction: "x", policy: POLICY });
    expect(pack.fixtures.filter((f) => voidIds.has(f.id)), "no void line in the pack").toEqual([]);
    expect(pack.fixtures.map((f) => f.id).sort(), "every other open line is").toEqual(expected);
    // A dry-run time on the void line does not bring it in either.
    const dry = await buildOfficialsPack(r.auth, r.division.id, {
      instruction: "x",
      policy: POLICY,
      schedule: [...voidIds].map((fixture_id) => ({ fixture_id, scheduled_at: "2030-08-02T09:00:00.000Z", court_label: r.court.id })),
    });
    expect(dry.fixtures.filter((f) => voidIds.has(f.id)), "no void line in the dry-run pack").toEqual([]);
  }, 240_000);
});
