// W6 double elimination, app PR A, Task 12b (review I1 of Task 12): a roster change on a double elimination BEFORE Start reaches play unreconciled
// when Start, Update draw and the vacant-line banner treat only a knockout as a bracket that reconciles. Driven through the real doors
// (`createEntrants`, `patchEntrant`, `deleteEntrant`, `startDivision`, `generateStageFixtures`, `getStageRosterDrift`) on a real database.
//
// What an organiser must get (the knockout's own rule, RB4-G1, with the double elimination's lane role as the line identity):
//   - an ARRIVAL that fits the frame is seated in a real line at Start (a winners'-bracket round-1 bye), the draw's dead seats re-worked;
//   - a change that needs the draw made again (a departure, or a frame crossed) is refused AT START by name (KO_START_NEEDS_UPDATE_DRAW),
//     with nothing written; Update draw (this Generate) is then the redraw and Start goes through;
//   - the desk offers Update draw and the banner reads the vacant line for a double elimination, as for a knockout;
//   - a FED double elimination (config.qualified) is closed to all of it (RB6-L1).
// Expected values: the draw marks are the reference's dead-seat table (`doubleElimDeadLines`, written from the rulebook RB6-B1..B3), never a
// fresh Generate's output; who sits where is read from the stored seats.
//
// single-sport note: badminton carries the sweeps (a bracket reads no sport field); the registry's first team-default sport repeats the add.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-start-reconcile.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { knockoutUpdateDrawOffered } from "@/lib/bracket-reconcile";
import { isDrawMark } from "@/lib/draw-dead-seats";
import { rosterDriftShown } from "@/lib/roster-drift-eligibility";
import { matchesBegun, type MatchLineRow } from "@/lib/run-sheet-groups";
import type { AuthCtx } from "@/server/api-v1/auth";
import { rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { doubleElimDeadLines } from "../../../../../../packages/reference/src/index.ts";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, deleteEntrant, patchEntrant } from "../entrants";
import { setDivisionLocks } from "../history";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures, getStageRosterDrift } from "../stages";
import { seedOrg } from "./_seed";
import { attachStageSetup } from "./_stage-setup-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

/** The second sport: the first engine sport (registry order) whose entrants are teams. */
function secondSport(): string {
  const m = builtinModules.find((x) => x.entrantModel?.defaultKind === "team");
  if (m === undefined) throw new Error("premise: the engine declares no team sport");
  return m.key;
}
const SECOND_SPORT = secondSport();

/** Start's refusal, typed here from the Task 8 sentence: the code is the contract. */
const NEEDS_UPDATE_DRAW = "KO_START_NEEDS_UPDATE_DRAW";

interface Rig {
  auth: AuthCtx;
  divisionId: string;
  entrants: string[];
  stageId: string;
  kind: string;
}

/** A pro org, a division of `n` entrants (`E1`..`En`, seeded 1..n unless `seeded: false`) and one generated root `double_elim` stage. */
async function rig(n: number, opts: { sport?: string; seeded?: boolean; fed?: boolean } = {}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 start reconcile " + suffix, visibility: "private", branding: {} });
  const sport = opts.sport ?? "badminton";
  const m = builtinModules.find((x) => x.key === sport)!;
  const variant = Object.keys(m.variants)[0]!;
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: sport,
    variant_key: variant,
    config: m.variants[variant] as Record<string, unknown>,
  });
  const kind = m.entrantModel?.defaultKind ?? "individual";
  const created = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind, display_name: `E${i + 1}`, seed: opts.seeded === false ? null : i + 1, members: [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: "double_elim", name: "DE", config: {}, progression: null });
  if (opts.fed === true) {
    await sql`update stages set config = ${sql.json({ qualified: created.map((e) => e.id) } as never)} where id = ${stage!.id}`;
  }
  await generateStageFixtures(auth, stage!.id);
  return { auth, divisionId: division.id, entrants: created.map((e) => e.id), stageId: stage!.id, kind };
}

async function addLate(r: Rig, name: string, seed: number | null) {
  const [e] = await createEntrants(r.auth, r.divisionId, [{ kind: r.kind, display_name: name, seed, members: [] }] as never);
  return e!;
}

async function refusal(p: Promise<unknown>): Promise<HttpError> {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err, "the call is refused").toBeInstanceOf(HttpError);
  return err as HttpError;
}

const activeIds = async (divisionId: string): Promise<string[]> =>
  (await sql<{ id: string }[]>`select id from entrants where division_id = ${divisionId} and status in ('registered', 'confirmed') order by id`).map((e) => e.id);

/** Who holds a winners'-bracket round-1 seat (round_no = 1 is WB round 1 and nothing else, stored). */
async function roundOneSeats(stageId: string): Promise<string[]> {
  return (await rowsOf(stageId))
    .filter((f) => f.round_no === 1)
    .flatMap((f) => [f.home_entrant_id, f.away_entrant_id])
    .filter((x): x is string => x !== null)
    .sort();
}

/** Draw marks per LB line, keyed by the rulebook's `LB a.b` (`lb-r{a-1}-i{b-1}`), as a count of marked seats. */
async function marksByLine(stageId: string): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const f of await rowsOf(stageId)) {
    const n = (isDrawMark(f.home_slot_label) ? 1 : 0) + (isDrawMark(f.away_slot_label) ? 1 : 0);
    if (n > 0) out.set(f.ext_key!, n);
  }
  return out;
}

/** The reference's dead lines of an n-field, as the same `ext_key -> dead seats` map. */
function referenceMarks(n: number): Map<string, number> {
  return new Map(doubleElimDeadLines(n).map((d) => [`lb-r${d.round - 1}-i${d.game - 1}`, d.dead]));
}

/** What is stored, as plain data: per `ext_key`, status and the two seats. */
async function snapshot(stageId: string): Promise<string> {
  const rows = await rowsOf(stageId);
  return JSON.stringify(rows.map((f) => [f.ext_key, f.status, f.home_entrant_id, f.away_entrant_id, f.home_slot_label, f.away_slot_label]));
}

async function deskOffer(r: Rig, drift: Awaited<ReturnType<typeof getStageRosterDrift>>): Promise<boolean> {
  const [stage] = await sql<{ kind: string; progression: unknown; config: unknown }[]>`select kind, progression, config from stages where id = ${r.stageId}`;
  const [d] = await sql<{ status: string }[]>`select status from divisions where id = ${r.divisionId}`;
  const rows = await rowsOf(r.stageId);
  return knockoutUpdateDrawOffered({
    stage: stage!,
    divisionStatus: d!.status,
    fixtureCount: rows.length,
    // The desk's OWN rule (`matchesBegun`, lib/run-sheet-groups.ts), the function stages-panel.tsx calls - never a count typed here.
    matchesBegun: matchesBegun(rows as unknown as MatchLineRow[]),
    rosterDrifted: rosterDriftShown(drift),
  });
}

describe("W6 Start over a double elimination whose roster moved since the draw (Task 12 review I1)", () => {
  it.skipIf(!HAS_DB)("W6 Start seats an entrant added after the draw (5 -> 6, the frame holds): placed in a real line, marks are the reference's, nobody stranded", async () => {
    // differential: today Start does not reconcile a double elimination, so the division starts with E6 in no seat and Generate then answers
    // KO_GENERATE_AFTER_START.
    const r = await rig(5);
    const late = await addLate(r, "E6", 6);
    expect(await roundOneSeats(r.stageId), "premise: the newcomer holds no seat before Start").not.toContain(late.id);
    const out = await startDivision(r.auth, r.divisionId);
    expect([out.started, out.generated], "Start went through and drew nothing new").toEqual([true, 0]);
    const seats = await roundOneSeats(r.stageId);
    expect(seats, "the newcomer is in a real winners'-bracket round-1 line").toContain(late.id);
    expect(seats, "every active entrant holds exactly one round-1 seat").toEqual(await activeIds(r.divisionId));
    expect(seats.length, "anti-vacuity: seats compared").toBe(6);
    const ref = referenceMarks(6);
    expect(ref.size, "the reference lists dead lines for n=6").toBeGreaterThan(0);
    expect(await marksByLine(r.stageId), "RB6-B3: the draw marks are the rulebook's for 6").toEqual(ref);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 Start with an unseeded newcomer into a field of unseeded entrants places them (the tie-break by draw position)", async () => {
    const r = await rig(5, { seeded: false });
    const late = await addLate(r, "E6", null);
    const out = await startDivision(r.auth, r.divisionId);
    expect(out.started).toBe(true);
    const seats = await roundOneSeats(r.stageId);
    expect(seats).toContain(late.id);
    expect(seats).toEqual(await activeIds(r.divisionId));
    expect(await marksByLine(r.stageId)).toEqual(referenceMarks(6));
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 Start repeats the placement in a second sport", async () => {
    const r = await rig(5, { sport: SECOND_SPORT });
    const late = await addLate(r, "E6", 6);
    expect((await startDivision(r.auth, r.divisionId)).started).toBe(true);
    const seats = await roundOneSeats(r.stageId);
    expect(seats).toContain(late.id);
    expect(seats).toEqual(await activeIds(r.divisionId));
    expect(await marksByLine(r.stageId)).toEqual(referenceMarks(6));
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 Start with a frame crossed (4 -> 5) is refused by name and writes nothing; Update draw redraws and Start then goes through", async () => {
    // differential: today Start passes and the newcomer is left out of a started division.
    const r = await rig(4);
    const late = await addLate(r, "E5", 5);
    const before = await snapshot(r.stageId);
    const err = await refusal(startDivision(r.auth, r.divisionId));
    expect([err.status, err.code], "the start needs Update draw").toEqual([409, NEEDS_UPDATE_DRAW]);
    expect(await snapshot(r.stageId), "nothing was written").toBe(before);
    const [d] = await sql<{ status: string }[]>`select status from divisions where id = ${r.divisionId}`;
    expect(d!.status, "the division did not start").not.toBe("active");
    const drawn = await generateStageFixtures(r.auth, r.stageId);
    expect((drawn.reconcile as { kind: string }).kind, "Update draw is the redraw").toBe("regenerated");
    expect((await startDivision(r.auth, r.divisionId)).started).toBe(true);
    const seats = await roundOneSeats(r.stageId);
    expect(seats).toContain(late.id);
    expect(seats).toEqual(await activeIds(r.divisionId));
    expect(await marksByLine(r.stageId)).toEqual(referenceMarks(5));
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 Start after a withdrawal (6 -> 5) is refused by name; Update draw settles the departed line, Start goes through, nobody withdrawn is left on a line", async () => {
    // differential: today Start passes with the withdrawn entrant still on a scheduled round-1 line.
    const r = await rig(6);
    const gone = r.entrants[5]!;
    await patchEntrant(r.auth, gone, { status: "withdrawn" });
    const before = await snapshot(r.stageId);
    const err = await refusal(startDivision(r.auth, r.divisionId));
    expect([err.status, err.code]).toEqual([409, NEEDS_UPDATE_DRAW]);
    expect(await snapshot(r.stageId), "nothing was written").toBe(before);
    const drawn = await generateStageFixtures(r.auth, r.stageId);
    expect((drawn.reconcile as { kind: string }).kind, "a departure on a double elimination is the draw made again").toBe("regenerated");
    expect((await startDivision(r.auth, r.divisionId)).started).toBe(true);
    const seats = await roundOneSeats(r.stageId);
    expect(seats, "the withdrawn entrant holds no seat").not.toContain(gone);
    expect(seats).toEqual(await activeIds(r.divisionId));
    expect(seats.length, "anti-vacuity: seats compared").toBe(5);
    expect(await marksByLine(r.stageId)).toEqual(referenceMarks(5));
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 Start after an add then a withdrawal of the same newcomer finds nothing to reconcile and changes no line (the sequence)", async () => {
    const r = await rig(5);
    const late = await addLate(r, "E6", 6);
    await patchEntrant(r.auth, late.id, { status: "withdrawn" });
    const before = await snapshot(r.stageId);
    const out = await startDivision(r.auth, r.divisionId);
    expect([out.started, out.generated]).toEqual([true, 0]);
    expect(await snapshot(r.stageId), "no line moved").toBe(before);
    expect(await marksByLine(r.stageId)).toEqual(referenceMarks(5));
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 Start with the roster unchanged changes no line, and a second Start and a Generate after it are no-ops", async () => {
    const r = await rig(6);
    const before = await snapshot(r.stageId);
    expect((await startDivision(r.auth, r.divisionId)).started).toBe(true);
    expect(await snapshot(r.stageId), "an unchanged roster is never redrawn at Start").toBe(before);
    const again = await startDivision(r.auth, r.divisionId);
    expect([again.started, again.generated], "a second Start is a no-op").toEqual([false, 0]);
    const gen = await generateStageFixtures(r.auth, r.stageId);
    expect((gen.reconcile as { kind: string }).kind, "Generate after Start is the named no-op").toBe("noop");
    expect(await snapshot(r.stageId)).toBe(before);
    expect(before.length, "anti-vacuity").toBeGreaterThan(2);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 Start on a frozen board marks the newcomer waiting and seats nobody (a double elimination, as for a knockout)", async () => {
    const r = await rig(5);
    const late = await addLate(r, "E6", 6);
    await setDivisionLocks(r.auth, r.divisionId, { schedule_locked: true });
    const before = await snapshot(r.stageId);
    const out = await startDivision(r.auth, r.divisionId);
    expect(out.started).toBe(true);
    const waiting = (await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId} and knockout_waiting_stage_id is not null`).map((e) => e.id);
    expect(waiting, "the newcomer waits for the organiser's tap").toEqual([late.id]);
    expect(await snapshot(r.stageId), "the frozen board's lines are untouched").toBe(before);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 Start leaves a FED double elimination alone: a roster change does not reconcile it (closed to late entry, RB6-L1)", async () => {
    const r = await rig(5, { fed: true });
    const late = await addLate(r, "E6", 6);
    const before = await snapshot(r.stageId);
    const out = await startDivision(r.auth, r.divisionId);
    expect([out.started, out.generated]).toEqual([true, 0]);
    expect(await snapshot(r.stageId), "a fed field is fixed when the stage is drawn").toBe(before);
    expect(await roundOneSeats(r.stageId)).not.toContain(late.id);
    const drift = await getStageRosterDrift(r.auth, r.stageId);
    expect(drift.vacantLines, "a fed bracket reads no vacant line").toBe(0);
  }, 240_000);
});

describe("W6 the desk over a double elimination whose roster moved since the draw", () => {
  it.skipIf(!HAS_DB)("W6 Update draw is offered for a double elimination whose roster drifted, and not for one that did not", async () => {
    // differential: today `knockoutUpdateDrawOffered` answers false for every kind but a knockout.
    const r = await rig(5);
    const clean = await getStageRosterDrift(r.auth, r.stageId);
    expect([rosterDriftShown(clean), await deskOffer(r, clean)], "premise: a fresh draw is not drifted").toEqual([false, false]);
    await addLate(r, "E6", 6);
    const drift = await getStageRosterDrift(r.auth, r.stageId);
    expect(drift.unplaced.length, "the banner names the unplaced entrant").toBe(1);
    expect(rosterDriftShown(drift), "the banner is shown").toBe(true);
    expect(await deskOffer(r, drift), "Update draw is offered").toBe(true);
    await generateStageFixtures(r.auth, r.stageId);
    const settled = await getStageRosterDrift(r.auth, r.stageId);
    expect([rosterDriftShown(settled), await deskOffer(r, settled)], "after Update draw the drift is gone and the offer with it").toEqual([false, false]);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 Update draw is not offered after Start, nor for a fed double elimination", async () => {
    const started = await rig(5);
    await addLate(started, "E6", 6);
    await startDivision(started.auth, started.divisionId);
    expect(await deskOffer(started, await getStageRosterDrift(started.auth, started.stageId)), "after Start").toBe(false);
    const fed = await rig(5, { fed: true });
    await addLate(fed, "E6", 6);
    expect(await deskOffer(fed, await getStageRosterDrift(fed.auth, fed.stageId)), "a fed bracket").toBe(false);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 the banner reads the vacant round-1 line of a double elimination (a deleted entrant), as for a knockout", async () => {
    // differential: today `vacantLines` is 0 for a double elimination.
    const r = await rig(6);
    const lines = (await rowsOf(r.stageId)).filter((x) => x.round_no === 1 && x.home_entrant_id !== null && x.away_entrant_id !== null);
    expect(lines.length, "premise: a real round-1 match exists at n=6").toBeGreaterThan(0);
    const clean = await getStageRosterDrift(r.auth, r.stageId);
    expect(clean.vacantLines, "premise: a fresh draw has no vacant line").toBe(0);
    await deleteEntrant(r.auth, lines[0]!.away_entrant_id!);
    const drift = await getStageRosterDrift(r.auth, r.stageId);
    expect(drift.vacantLines, "the match with an empty seat").toBe(1);
    expect(rosterDriftShown(drift), "the banner shows").toBe(true);
    expect(await deskOffer(r, drift), "Update draw is offered").toBe(true);
    const fed = await rig(6, { fed: true });
    const fedLines = (await rowsOf(fed.stageId)).filter((x) => x.round_no === 1 && x.home_entrant_id !== null && x.away_entrant_id !== null);
    await deleteEntrant(fed.auth, fedLines[0]!.away_entrant_id!);
    expect((await getStageRosterDrift(fed.auth, fed.stageId)).vacantLines, "a fed bracket reads no vacant line").toBe(0);
  }, 240_000);

  for (const n of [5, 9, 17]) {
    it.skipIf(!HAS_DB)(`W6 Update draw is offered after a ${n + 1}th entrant is added to a drawn field of ${n}, though the draw holds void lines (RB6-B3)`, async () => {
      // differential: today the desk counted a stored void line (abandoned, no outcome) as a begun match, so the offer was hidden here while Start's
      // refusal told the organiser to press it.
      const r = await rig(n);
      const want = doubleElimDeadLines(n).filter((d) => d.dead === 2).map((d) => `lb-r${d.round - 1}-i${d.game - 1}`).sort();
      expect(want.length, `premise: the reference lists a void line at n=${n}`).toBeGreaterThan(0);
      const stored = (await rowsOf(r.stageId)).filter((f) => f.status === "abandoned" && f.outcome === null).map((f) => f.ext_key!).sort();
      expect(stored, "the stored void lines are the reference's").toEqual(want);
      await addLate(r, `E${n + 1}`, n + 1);
      const drift = await getStageRosterDrift(r.auth, r.stageId);
      expect(rosterDriftShown(drift), "the banner is shown").toBe(true);
      expect(await deskOffer(r, drift), `n=${n}: Update draw is offered`).toBe(true);
    }, 240_000);
  }
});

describe("W6 Start over a double elimination: the inherited refusals reach it", () => {
  for (const [left, why] of [[1, "one"], [0, "no"]] as const) {
    it.skipIf(!HAS_DB)(`W6 Start with ${why} active entrant left on a drawn double elimination is refused by name (RB6-E1, E2)`, async () => {
      const r = await rig(3);
      for (const id of r.entrants.slice(left)) await patchEntrant(r.auth, id, { status: "withdrawn" });
      expect((await activeIds(r.divisionId)).length, "premise: the field").toBe(left);
      const before = await snapshot(r.stageId);
      const err = await refusal(startDivision(r.auth, r.divisionId));
      expect([err.status, err.code], "RB6-E1/E2: the double elimination's own named refusal").toEqual([422, "DE_TOO_FEW_ENTRANTS"]);
      expect(await snapshot(r.stageId), "nothing was written").toBe(before);
      const [d] = await sql<{ status: string }[]>`select status from divisions where id = ${r.divisionId}`;
      expect(d!.status, "the division did not start").not.toBe("active");
    }, 240_000);
  }

  it.skipIf(!HAS_DB)("W6 Start on a frozen board with a departure that needs the draw made again is refused with the FROZEN code, and nobody is marked waiting", async () => {
    // A newcomer on a frozen board only WAITS (the reconcile is then a no-op for the rest), so the refusal is the departure's: a double elimination
    // takes none in place. A newcomer is marked in the same Start - the mark must roll back with the refusal.
    const r = await rig(6);
    await patchEntrant(r.auth, r.entrants[5]!, { status: "withdrawn" });
    await addLate(r, "E7", 7);
    await setDivisionLocks(r.auth, r.divisionId, { schedule_locked: true });
    const before = await snapshot(r.stageId);
    const err = await refusal(startDivision(r.auth, r.divisionId));
    expect([err.status, err.code]).toEqual([409, "KO_START_NEEDS_UPDATE_DRAW_FROZEN"]);
    expect(await snapshot(r.stageId), "nothing was written").toBe(before);
    const waiting = await sql<{ id: string }[]>`select id from entrants where division_id = ${r.divisionId} and knockout_waiting_stage_id is not null`;
    expect(waiting.length, "the mark rolled back with the refusal").toBe(0);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 a redraw over match setup on a double elimination is refused by name, Start first and Update draw after", async () => {
    const r = await rig(4);
    const line = (await rowsOf(r.stageId)).find((f) => f.round_no === 1 && f.home_entrant_id !== null && f.away_entrant_id !== null)!;
    await attachStageSetup(r.auth, "official", line.id);
    await addLate(r, "E5", 5);
    const before = await snapshot(r.stageId);
    expect((await refusal(startDivision(r.auth, r.divisionId))).code, "Start: press Update draw").toBe(NEEDS_UPDATE_DRAW);
    const err = await refusal(generateStageFixtures(r.auth, r.stageId));
    expect([err.status, err.code], "Update draw: the redraw would clear the setup").toEqual([409, "KO_REDRAW_WOULD_CLEAR_SETUP"]);
    expect(await snapshot(r.stageId), "nothing was written by either").toBe(before);
  }, 240_000);
});
