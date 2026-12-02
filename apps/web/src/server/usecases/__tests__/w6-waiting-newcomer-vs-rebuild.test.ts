// W6 double elimination, app PR A, Task 14d fix 2 (sign-off screen 6a): on a STARTED bracket (double elimination, and the knockout before it) whose schedule is frozen, a newcomer is MARKED waiting
// (Start does not seat on a frozen board), and the desk drew two surfaces for the one person: the "Waiting to join the bracket" strip (Add to bracket) and the
// older "Fixtures don't match the roster" banner (Rebuild fixtures). The INVESTIGATION this file records, on a real database, before the banner was changed:
//   1. the two producers name the same person - `getStageRosterDrift` lists her as unplaced and `listKnockoutWaiting` lists her as waiting;
//   2. Rebuild is the wrong door after Start: a FROZEN board refuses it (SCHEDULE_LOCKED); one with a result refuses it (STAGE_HAS_RESULTS); and where it is legal
//      (an unfrozen board nothing was played on) it deletes and redraws EVERY line, while the strip's own tap seats her in place and keeps every line;
//   3. the one predicate (`withoutWaiting`) takes her out of the drift, so the banner has nothing to say and the strip is the single truth.
// Expected values come from the doors' own answers (codes from `lib/schedule-lock.ts` and the guard's sentence's code), never from the component under change.
// single-sport note: a bracket reads no sport field; badminton plays the one result.
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/w6-waiting-newcomer-vs-rebuild.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { builtinModules } from "@seazn/engine/sports";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { SCHEDULE_LOCKED_CODE } from "@/lib/schedule-lock";
import { rosterDriftShown, withoutWaiting } from "@/lib/roster-drift-eligibility";
import type { AuthCtx } from "@/server/api-v1/auth";
import { fixtureRow, playBadminton, rowsOf } from "@/server/engine-db/__tests__/helpers/w2b-rig";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { setDivisionLocks } from "../history";
import { listKnockoutWaiting } from "../knockout-desk";
import { placeWaitingKnockoutEntrant } from "../knockout-late-entry";
import { startDivision } from "../schedule";
import { createStages, generateStageFixtures, getStageRosterDrift, rebuildStageFixtures } from "../stages";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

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
  stageId: string;
  newcomerId: string;
}

/** A pro org, a `kind` bracket of `n` drawn entrants, the schedule FROZEN, one late entrant added, and Start pressed (it marks the newcomer waiting). */
async function startedFrozenWithNewcomer(n: number, kind: "double_elim" | "knockout" = "double_elim", opts: { freeze?: boolean } = {}): Promise<Rig> {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 waiting " + suffix, visibility: "private", branding: {} });
  const m = builtinModules.find((x) => x.key === "badminton")!;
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
    Array.from({ length: n }, (_, i) => ({ kind: "individual", display_name: `E${i + 1}`, seed: i + 1, members: [] })) as never,
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind, name: "Bracket", config: {}, progression: null });
  await generateStageFixtures(auth, stage!.id);
  const [late] = await createEntrants(auth, division.id, [{ kind: "individual", display_name: "Newcomer", seed: n + 1, members: [] }] as never);
  if (opts.freeze === false) return { auth, divisionId: division.id, stageId: stage!.id, newcomerId: late!.id };
  await setDivisionLocks(auth, division.id, { schedule_locked: true });
  await startDivision(auth, division.id);
  return { auth, divisionId: division.id, stageId: stage!.id, newcomerId: late!.id };
}

const ids = async (stageId: string): Promise<string[]> => (await rowsOf(stageId)).map((f) => f.id).sort();

async function refusal(p: Promise<unknown>): Promise<HttpError> {
  const err = await p.then(() => null, (e: unknown) => e);
  expect(err, "the call is refused").toBeInstanceOf(HttpError);
  return err as HttpError;
}

describe("W6 a newcomer waiting on a started double elimination: the strip's, never the Rebuild banner's", () => {
  // The defect predates W6 for the knockout (W4's strip + the older banner): the same pair shows, so the one fix covers every kind that draws the strip.
  for (const kind of ["double_elim", "knockout"] as const) {
    it.skipIf(!HAS_DB)(`W6 ${kind}: both producers name her; the one predicate leaves the banner nothing to say; Rebuild on the frozen board is refused`, async () => {
      const r = await startedFrozenWithNewcomer(3, kind);
      const [e] = await sql<{ id: string }[]>`select id from entrants where id = ${r.newcomerId} and knockout_waiting_stage_id = ${r.stageId}`;
      expect(e?.id, "premise: Start marked her waiting on this stage").toBe(r.newcomerId);

      const drift = await getStageRosterDrift(r.auth, r.stageId);
      const waiting = (await listKnockoutWaiting(r.auth, r.divisionId)).filter((w) => w.stageId === r.stageId);
      expect(drift.unplaced.map((u) => u.id), "producer 1 (the drift read) names her").toContain(r.newcomerId);
      expect(waiting.map((w) => w.entrantId), "producer 2 (the strip's source) names her").toContain(r.newcomerId);
      expect(rosterDriftShown(drift), "premise: today's banner is drawn for her").toBe(true);

      const banner = withoutWaiting(drift, waiting);
      expect(banner?.unplaced.map((u) => u.id), "the banner no longer names her").not.toContain(r.newcomerId);
      expect(rosterDriftShown(banner), "and, with her the only drift, is not drawn at all").toBe(false);

      const before = await ids(r.stageId);
      const err = await refusal(rebuildStageFixtures(r.auth, r.stageId));
      expect([err.status, err.code], "Rebuild is refused on a frozen board").toEqual([422, SCHEDULE_LOCKED_CODE]);
      expect(await ids(r.stageId), "nothing was written").toEqual(before);
    }, 240_000);
  }

  it.skipIf(!HAS_DB)("W6 a started bracket with a result refuses Rebuild by name, and she keeps waiting", async () => {
    const r = await startedFrozenWithNewcomer(3);
    await setDivisionLocks(r.auth, r.divisionId, { schedule_locked: false });
    const played = (await rowsOf(r.stageId)).find((f) => f.round_no === 1 && f.home_entrant_id !== null && f.away_entrant_id !== null)!;
    await playBadminton(r.auth, played.id, true);
    const before = await ids(r.stageId);
    const err = await refusal(rebuildStageFixtures(r.auth, r.stageId));
    expect([err.status, err.code]).toEqual([409, "STAGE_HAS_RESULTS"]);
    expect(await ids(r.stageId), "nothing was written").toEqual(before);
    expect((await fixtureRow(played.id)).status, "the played line stands").toBe("decided");
    const [e] = await sql<{ w: string | null }[]>`select knockout_waiting_stage_id as w from entrants where id = ${r.newcomerId}`;
    expect(e!.w, "she still waits").toBe(r.stageId);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 where Rebuild is legal it redraws EVERY line of the started bracket; the strip's tap seats her and keeps every line", async () => {
    const viaRebuild = await startedFrozenWithNewcomer(3);
    await setDivisionLocks(viaRebuild.auth, viaRebuild.divisionId, { schedule_locked: false });
    const linesBefore = await ids(viaRebuild.stageId);
    expect(linesBefore.length, "premise: the bracket has lines").toBeGreaterThan(0);
    await rebuildStageFixtures(viaRebuild.auth, viaRebuild.stageId);
    const linesAfter = await ids(viaRebuild.stageId);
    expect(linesAfter.filter((id) => linesBefore.includes(id)), "Rebuild kept no line: every id is new").toEqual([]);

    const viaTap = await startedFrozenWithNewcomer(3);
    await setDivisionLocks(viaTap.auth, viaTap.divisionId, { schedule_locked: false });
    const tapBefore = await ids(viaTap.stageId);
    const out = await placeWaitingKnockoutEntrant(viaTap.auth, viaTap.stageId, viaTap.newcomerId);
    expect(out.case, "the tap seated her in round 1's free seat (a bye)").toBe("bye");
    expect(await ids(viaTap.stageId), "the tap kept every line").toEqual(tapBefore);
  }, 240_000);
});

describe("W6 Start's refusal names the stage whose Update draw answers it", () => {
  for (const kind of ["double_elim", "knockout"] as const) {
    it.skipIf(!HAS_DB)(`W6 ${kind}: KO_START_NEEDS_UPDATE_DRAW carries stageId (the field the Start doors read to offer Update draw), and Update draw is that stage's Generate`, async () => {
      // 4 drawn + 1 late crosses the frame (no free seat): the redraw is Update draw's, Start refuses by name.
      const r = await startedFrozenWithNewcomer(4, kind, { freeze: false });
      const err = await refusal(startDivision(r.auth, r.divisionId));
      expect([err.status, err.code]).toEqual([409, "KO_START_NEEDS_UPDATE_DRAW"]);
      expect(err.extra?.stageId, "the refusal names the stage").toBe(r.stageId);
      // The remedy it names is the stage's own Generate: after it, Start goes through (the refusal is answered, not just re-worded).
      await generateStageFixtures(r.auth, r.stageId);
      const out = await startDivision(r.auth, r.divisionId);
      expect(out.started, "Start lands once the draw is updated").toBe(true);
    }, 240_000);
  }
});
