// W6 double elimination, app PR B, Task 0 Step 6c: no double-elimination fixture can lack a lane.
//
// After the engine 11 bump a bracket row with no lane makes completion refuse `lane_missing`. The lane is read from the row's `ext_key`
// (`parseExtKey`), and the schema allows a null (`fixtures_stage_ext_key_idx` is a unique index `where ext_key is not null`, not a constraint).
// The writers of fixture rows are read in `$S/ext-key-writers.md` (the task report): the ones that can write into a `double_elim` stage are
// Generate / Rebuild (`generate-tx.ts`), the setup-timing fed draw (`setup-fixtures.ts`) and the history RESTORE (`history/restore.ts`) whose
// snapshots are optional-field JSON. This file holds the sweep over each of those, the ad-hoc pin, and the restore refusal pair.
//
// Expected values are the rulebook's lane vocabulary (`wb-`, `lb-`, `gf`), through `parseExtKey`, plus the stored `lane` column the generator
// wrote from the engine's own declaration. No count is typed from the code under test: the number of brackets is the product of the axes below,
// the number of rows per bracket is read from the rows themselves and must be positive (anti-vacuity).
//
// single-sport: badminton - a bracket reads no sport field, so a second sport proves nothing about a lane (the fidelity file's restore cases are
// sport-agnostic for the same reason).
//
// TO RUN (scoped):
//   cd <worktree>/apps/web && eval "$(~/.claude/skills/seazn-local-env/scripts/seazn-env.sh env --label <label>)" && \
//   npx vitest run --reporter=json --outputFile=<tmp>.json src/server/usecases/__tests__/double-elim-ext-key.test.ts
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import type { AuthCtx } from "@/server/api-v1/auth";
import { parseExtKey } from "@/server/engine-db/competition/bracket-stage";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants } from "../entrants";
import { snapshotFixtures } from "../fixture-snapshot";
import { createCheckpoint, restoreCheckpoint, undoDivision } from "../history";
import { restoreFixtures } from "../history/restore";
import { startDivision } from "../schedule";
import { addFixture, createStages, generateStageFixtures, rebuildStageFixtures } from "../stages";
import { GENERIC_CONFIG, seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

interface Stored {
  id: string;
  ext_key: string | null;
  lane: string | null;
}
const rowsOfStage = (stageId: string) =>
  sql<Stored[]>`select id, ext_key, lane from fixtures where stage_id = ${stageId} order by round_no, seq_in_round`;

/** The sweep: every stored row of the stage has a non-null `ext_key` that parses to a lane, and the stored `lane` column says the same lane.
 *  Returns how many rows it checked (zero is a failure). */
async function expectEveryRowHasALane(stageId: string, label: string): Promise<number> {
  const rows = await rowsOfStage(stageId);
  expect(rows.length, `${label}: anti-vacuity - the stage holds rows`).toBeGreaterThan(0);
  for (const r of rows) {
    expect(r.ext_key, `${label}: ${r.id} has an ext_key`).not.toBeNull();
    const parsed = parseExtKey(r.ext_key);
    expect(parsed.bracket, `${label}: ${String(r.ext_key)} parses to a lane (wb / lb / gf)`).toBeDefined();
    expect(r.lane, `${label}: the stored lane column agrees with the key's lane (${String(r.ext_key)})`).toBe(parsed.bracket);
  }
  return rows.length;
}

/** A pro org, a division of `n` seeded generic entrants, and one DOUBLE ELIMINATION stage (seq 1), generated unless `generate: false`;
 *  plus a league at seq 2 when `later` (the "later edit" a restore walks back past). */
async function seedDe(n: number, opts: { config?: Record<string, unknown>; generate?: boolean; later?: boolean; kind?: "double_elim" | "knockout" } = {}) {
  const { auth } = await seedOrg("pro");
  const suffix = randomUUID().slice(0, 8);
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 lane " + suffix, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, {
    name: "Open",
    slug: "open-" + suffix,
    sport_key: "generic",
    variant_key: "score",
    config: GENERIC_CONFIG,
  });
  const entrants = await createEntrants(
    auth,
    division.id,
    Array.from({ length: n }, (_, i) => ({ kind: "individual" as const, display_name: `E${i + 1}`, seed: i + 1, members: [] })),
  );
  const [stage] = await createStages(auth, division.id, { seq: 1, kind: opts.kind ?? "double_elim", name: "DE", config: opts.config ?? {}, progression: null });
  const later = opts.later === true ? (await createStages(auth, division.id, { seq: 2, kind: "league", name: "Later", config: {} }))[0]!.id : null;
  if (opts.generate !== false) await generateStageFixtures(auth, stage!.id);
  return { auth, divisionId: division.id, stageId: stage!.id, laterId: later, entrants };
}

const watermarkOf = async (divisionId: string) =>
  (await sql<{ edit_watermark: number | null }[]>`select edit_watermark from divisions where id = ${divisionId}`)[0]!.edit_watermark;
const eventCount = async (divisionId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from division_events where division_id = ${divisionId}`)[0]!.n;

/** Undo the generation (the step that snapshots the stage's rows into the ledger), optionally strip `ext_key` from every snapshot of the
 *  `fixtures_cleared` row, make a later edit so that undo becomes history, and undo the later edit: the NEXT Undo is the raw re-insert. */
async function undoneGenerationWithALaterEdit(
  auth: AuthCtx,
  divisionId: string,
  laterId: string,
  mode: "keep" | "strip",
): Promise<{ snapshotRows: number }> {
  expect((await undoDivision(auth, divisionId)).applied.type).toBe("fixtures_cleared");
  const [{ rows }] = await sql<{ rows: number }[]>`
    select jsonb_array_length(payload -> 'fixtures')::int as rows from division_events
     where division_id = ${divisionId} and type = 'fixtures_cleared' order by seq desc limit 1`;
  expect(rows, "premise: the undo recorded a snapshot of the rows it deleted").toBeGreaterThan(0);
  const [{ keyed }] = await sql<{ keyed: number }[]>`
    select count(*)::int as keyed from division_events e, jsonb_array_elements(e.payload -> 'fixtures') f
     where e.division_id = ${divisionId} and e.type = 'fixtures_cleared' and f ? 'ext_key' and f ->> 'ext_key' is not null`;
  expect(keyed, "premise: every snapshot row carries its ext_key before any strip").toBe(rows);
  if (mode === "strip") {
    await sql`
      update division_events
         set payload = jsonb_set(payload, '{fixtures}', (select jsonb_agg(f - 'ext_key') from jsonb_array_elements(payload -> 'fixtures') f))
       where division_id = ${divisionId} and type = 'fixtures_cleared'`;
    const [{ left }] = await sql<{ left: number }[]>`
      select count(*)::int as left from division_events e, jsonb_array_elements(e.payload -> 'fixtures') f
       where e.division_id = ${divisionId} and e.type = 'fixtures_cleared' and f ? 'ext_key'`;
    expect(left, "premise: the strip left no snapshot row with an ext_key").toBe(0);
  }
  await generateStageFixtures(auth, laterId);
  expect((await undoDivision(auth, divisionId)).applied.type, "the later edit is undone").toBe("fixtures_cleared");
  return { snapshotRows: rows };
}

describe.skipIf(!HAS_DB)("W6 no double-elimination fixture can lack a lane (every writer of a bracket's rows)", () => {
  it.skipIf(!HAS_DB)("W6 every generated double-elimination fixture has an ext_key and a lane", async () => {
    let brackets = 0;
    let rowsChecked = 0;
    for (let n = 2; n <= 9; n++) {
      for (const bracketReset of [false, true]) {
        const r = await seedDe(n, { config: { bracketReset } });
        const rows = await expectEveryRowHasALane(r.stageId, `n=${n} reset=${bracketReset}`);
        brackets++;
        rowsChecked += rows;
      }
    }
    console.log(`ext-key sweep (Generate): ${brackets} brackets, ${rowsChecked} rows`);
    expect(brackets, "the product of the axes: n = 2..9 (8 sizes) x reset on and off").toBe(16);
    expect(rowsChecked, "anti-vacuity: rows checked").toBeGreaterThan(brackets);
  }, 240_000);

  // Two doors draw a drawn stage again after the roster changed, before Start: Generate (`generateStageFixtures`, which re-runs the
  // generator over the stage) and the explicit Rebuild button (`rebuildStageFixtures`, delete + regenerate in one transaction). Both are driven.
  const DOORS = [
    ["Generate again (generateStageFixtures)", (auth: AuthCtx, stageId: string) => generateStageFixtures(auth, stageId)],
    ["an explicit Rebuild (rebuildStageFixtures)", (auth: AuthCtx, stageId: string) => rebuildStageFixtures(auth, stageId)],
  ] as const;
  for (const [door, redraw] of DOORS) {
    it.skipIf(!HAS_DB)(`W6 ${door} after the roster grew keeps every double-elimination fixture keyed and laned`, async () => {
      const r = await seedDe(5, { config: { bracketReset: true } });
      const before = await expectEveryRowHasALane(r.stageId, "n=5 before");
      // five -> nine: a frame of 8 becomes a frame of 16, so the redraw visibly drew the new field (six would draw the same 15 lines as five).
      await createEntrants(
        r.auth,
        r.divisionId,
        [6, 7, 8, 9].map((seed) => ({ kind: "individual" as const, display_name: `E${seed}`, seed, members: [] })),
      );
      await redraw(r.auth, r.stageId);
      const after = await expectEveryRowHasALane(r.stageId, `n=9 after ${door}`);
      expect(after, `${door} drew the new field (a frame of 16 holds more lines than a frame of 8)`).toBeGreaterThan(before);
    });
  }

  it.skipIf(!HAS_DB)("W6 a history restore puts back every double-elimination fixture keyed and laned", async () => {
    const r = await seedDe(8, { config: { bracketReset: true }, later: true });
    const generated = await rowsOfStage(r.stageId);
    expect(generated.length, "premise: the stage was generated").toBeGreaterThan(0);
    const checkpoint = await createCheckpoint(r.auth, r.divisionId, "generated");
    expect((await undoDivision(r.auth, r.divisionId)).applied.type).toBe("fixtures_cleared");
    expect(await rowsOfStage(r.stageId), "premise: the undo removed the rows").toEqual([]);
    await generateStageFixtures(r.auth, r.laterId!);
    // two undo steps; the second is the raw re-insert (the generator is never re-run on this path)
    expect(await restoreCheckpoint(r.auth, r.divisionId, checkpoint.id, true)).toMatchObject({ steps: 2 });
    const rows = await expectEveryRowHasALane(r.stageId, "after the restore");
    expect(rows, "the restore put every row back").toBe(generated.length);
    expect(
      (await rowsOfStage(r.stageId)).map((x) => x.ext_key).sort(),
      "the restored keys are the generated keys (ids are kept by the restore)",
    ).toEqual(generated.map((x) => x.ext_key).sort());
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 a late entry into a started double elimination leaves every fixture keyed and laned", async () => {
    const r = await seedDe(5, { config: { bracketReset: true } });
    await startDivision(r.auth, r.divisionId);
    const before = await expectEveryRowHasALane(r.stageId, "n=5 started");
    const [late] = await createEntrants(r.auth, r.divisionId, [{ kind: "individual" as const, display_name: "Late", seed: null, members: [] }]);
    // Premise guard: the arrival really was seated on a line of the bracket. Without it "no new row, every row keyed" would also hold for a
    // late entry that placed nobody.
    const [seated] = await sql<{ n: number }[]>`
      select count(*)::int as n from fixtures where stage_id = ${r.stageId} and (home_entrant_id = ${late!.id} or away_entrant_id = ${late!.id})`;
    expect(seated!.n, "premise: the late player sits on a line of the bracket").toBeGreaterThan(0);
    const after = await expectEveryRowHasALane(r.stageId, "n=5 after the late entry");
    expect(after, "a late entry places the newcomer on a reopened line and writes no new row").toBe(before);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 a setup-timing double elimination drawn through setup-fixtures has every fixture keyed and laned", async () => {
    // A league of six feeding a double elimination of the top five, timing "setup": the finals are drawn day-one (setup-fixtures.ts), their
    // seats filled by the confirm - the writer at setup-fixtures.ts:308 writes `ext_key: g.extKey` for each line.
    const { auth } = await seedOrg("pro");
    const suffix = randomUUID().slice(0, 8);
    const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "W6 lane fed " + suffix, visibility: "private", branding: {} });
    const division = await createDivision(auth, comp.id, {
      name: "Open",
      slug: "open-" + suffix,
      sport_key: "generic",
      variant_key: "score",
      config: GENERIC_CONFIG,
    });
    await createEntrants(
      auth,
      division.id,
      Array.from({ length: 6 }, (_, i) => ({ kind: "individual" as const, display_name: `E${i + 1}`, seed: i + 1, members: [] })),
    );
    const [league] = await createStages(auth, division.id, { seq: 1, kind: "league", name: "League", config: {}, progression: null });
    const [finals] = await createStages(auth, division.id, {
      seq: 2,
      kind: "double_elim",
      name: "Finals",
      config: { bracketReset: true },
      progression: { sources: [{ stage: "previous", take: [{ kind: "rankRange", from: 1, to: 5 }] }], placement: "rank_order", timing: "setup" },
    });
    await generateStageFixtures(auth, league!.id);
    await startDivision(auth, division.id);
    await generateStageFixtures(auth, finals!.id);
    const rows = await expectEveryRowHasALane(finals!.id, "the setup-timing finals");
    const seated = await sql<{ n: number }[]>`
      select count(*)::int as n from fixtures where stage_id = ${finals!.id} and (home_entrant_id is not null or away_entrant_id is not null)`;
    expect(seated[0]!.n, "premise: the finals are drawn day-one, with no seat filled yet (the confirm fills them)").toBe(0);
    console.log(`ext-key sweep (setup-timing fed): ${rows} rows`);
  }, 240_000);

  it.skipIf(!HAS_DB)("W6 an ad-hoc line cannot be added to a double elimination", async () => {
    // A pin (not new behaviour): ADHOC_STAGE_KINDS already shuts a bracket, so the loose-line writers (ad-hoc.ts:198 ladder only, :356) can never
    // write a null-key row into a double elimination.
    const r = await seedDe(5);
    const before = await rowsOfStage(r.stageId);
    const [a, b] = r.entrants;
    await expect(
      addFixture(r.auth, r.stageId, { home_entrant_id: a!.id, away_entrant_id: b!.id } as never),
    ).rejects.toMatchObject({ status: 422, message: expect.stringMatching(/bracket/i) });
    expect(await rowsOfStage(r.stageId), "the refused add wrote nothing").toEqual(before);
  });

  describe("W6 a snapshot with no ext_key is refused at restore, by name", () => {
    it.skipIf(!HAS_DB)("W6 a snapshot with no ext_key is refused at restore, by name: nothing is inserted, the watermark and the ledger do not move", async () => {
      const r = await seedDe(8, { config: { bracketReset: true }, later: true });
      const generated = await rowsOfStage(r.stageId);
      const { snapshotRows } = await undoneGenerationWithALaterEdit(r.auth, r.divisionId, r.laterId!, "strip");
      expect(snapshotRows, "the snapshot holds every generated row").toBe(generated.length);
      const watermark = await watermarkOf(r.divisionId);
      const events = await eventCount(r.divisionId);

      let refusal: unknown;
      try {
        await undoDivision(r.auth, r.divisionId);
      } catch (e) {
        refusal = e;
      }
      expect(refusal, "the Undo is refused").toBeInstanceOf(HttpError);
      expect(refusal).toMatchObject({ status: 422, code: "DE_SNAPSHOT_HAS_NO_LANE" });
      expect(await rowsOfStage(r.stageId), "nothing was inserted").toEqual([]);
      expect(await watermarkOf(r.divisionId), "the watermark did not move").toBe(watermark);
      expect(await eventCount(r.divisionId), "no ledger row was appended").toBe(events);
    }, 240_000);

    it.skipIf(!HAS_DB)("W6 a snapshot WITH its ext_key restores as today (the pair of the refusal above)", async () => {
      const r = await seedDe(8, { config: { bracketReset: true }, later: true });
      const generated = await rowsOfStage(r.stageId);
      await undoneGenerationWithALaterEdit(r.auth, r.divisionId, r.laterId!, "keep");
      expect((await undoDivision(r.auth, r.divisionId)).applied.type, "the restore step").toBe("fixtures_generated");
      const rows = await expectEveryRowHasALane(r.stageId, "after the restore");
      expect(rows, "every row came back").toBe(generated.length);
    }, 240_000);

    it.skipIf(!HAS_DB)("W6 the refusal is double elimination's only: a knockout snapshot with no ext_key restores as before", async () => {
      // Scope pin: a knockout's own lines carry their key the same way, but nothing reads a lane off a knockout row, so its restore is untouched.
      const r = await seedDe(8, { kind: "knockout", later: true });
      const generated = await rowsOfStage(r.stageId);
      expect(generated.length, "premise: a knockout of 8 was generated").toBeGreaterThan(0);
      await undoneGenerationWithALaterEdit(r.auth, r.divisionId, r.laterId!, "strip");
      expect((await undoDivision(r.auth, r.divisionId)).applied.type, "the restore step is NOT refused").toBe("fixtures_generated");
      expect((await rowsOfStage(r.stageId)).length, "every row came back").toBe(generated.length);
    }, 240_000);

    it.skipIf(!HAS_DB)("W6 a restored double-elimination row that would lose its ext_key to a live row is refused by the same name (the collision arm)", async () => {
      // The restore leaves a key off a row whose key a live row of the stage holds (`restoreFixtures`, the KEPT list: never a 23505 that sticks
      // Undo). For a knockout that is harmless; for a double elimination it is a laneless row, so the whole step refuses instead. Reached
      // here directly: a snapshot of a LIVE line under a fresh id collides on the key with the line that holds it.
      const r = await seedDe(8, { config: { bracketReset: true } });
      const live = await rowsOfStage(r.stageId);
      const snapshots = await snapshotFixtures(sql as never, { ids: [live[0]!.id] });
      expect(snapshots, "premise: one snapshot").toHaveLength(1);
      const collider = { ...snapshots[0]!, id: randomUUID(), fixture_no: undefined };
      let refusal: unknown;
      try {
        await sql.begin(async (tx) => {
          await restoreFixtures(tx as never, r.divisionId, [collider], "fixtures_generated");
        });
      } catch (e) {
        refusal = e;
      }
      expect(refusal, "the step is refused").toBeInstanceOf(HttpError);
      expect(refusal).toMatchObject({ status: 422, code: "DE_SNAPSHOT_HAS_NO_LANE" });
      expect(await rowsOfStage(r.stageId), "the transaction rolled back: the stage is as it was").toEqual(live);
    });
  });
});
