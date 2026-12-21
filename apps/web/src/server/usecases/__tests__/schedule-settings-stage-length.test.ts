// Task 8 (match length by stage): the setting is stored per stage, an id that is not a stage of the division is dropped on
// save, and a division with no saved row loads its sport's own length. Real Postgres; skipped without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { getScheduleSettings, putScheduleSettings } from "../schedule";
import { createStages, replaceStages } from "../stages";
import { seedFootballDivision } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

const baseConfig = { matchMinutes: 30, gapMinutes: 0, courts: [], perEntrantMinRest: 0, blackouts: [], sessionWindows: [] };

const league = { seq: 1, kind: "league" as const, name: "League", config: {}, progression: null };
const knockout = { seq: 2, kind: "knockout" as const, name: "Knockout", config: {}, progression: null };

/** The stored row as it sits in the table, or undefined when the division has none. */
const storedRow = async (divisionId: string) =>
  (await sql<{ config: Record<string, unknown> }[]>`select config from schedule_settings where division_id = ${divisionId}`)[0];

describe.skipIf(!HAS_DB)("schedule settings: a length per stage", () => {
  it("keeps the length of a stage of this division and drops an id that is not one", async () => {
    const ctx = await seedFootballDivision();
    const stray = randomUUID();
    const wire = await putScheduleSettings(ctx.auth, ctx.divisionId, {
      config: { ...baseConfig, stageMatchMinutes: { [ctx.stageId]: 20, [stray]: 15 } },
    });
    expect(wire.config.stageMatchMinutes).toEqual({ [ctx.stageId]: 20 });
    const stored = await getScheduleSettings(ctx.auth, ctx.divisionId);
    expect(Object.keys(stored.config.stageMatchMinutes ?? {})).toEqual([ctx.stageId]);
  });

  it("a division with no saved settings loads its sport's length; a saved 25 loads 25", async () => {
    const ctx = await seedFootballDivision();
    await sql`update divisions set variant_key = '5-a-side' where id = ${ctx.divisionId}`;
    expect((await getScheduleSettings(ctx.auth, ctx.divisionId)).config.matchMinutes).toBe(40);
    await putScheduleSettings(ctx.auth, ctx.divisionId, { config: { ...baseConfig, matchMinutes: 25 } });
    expect((await getScheduleSettings(ctx.auth, ctx.divisionId)).config.matchMinutes).toBe(25);
  });

  it("a format change moves each length to its slot's new stage id, and drops a slot that is gone", async () => {
    const ctx = await seedFootballDivision();
    const [cup] = await createStages(ctx.auth, ctx.divisionId, [knockout]);
    await putScheduleSettings(ctx.auth, ctx.divisionId, {
      config: { ...baseConfig, gapMinutes: 5, stageMatchMinutes: { [ctx.stageId]: 20, [cup!.id]: 45 } },
    });
    const before = (await storedRow(ctx.divisionId))!.config;

    const [group, final] = await replaceStages(ctx.auth, ctx.divisionId, [league, knockout]);
    expect([group!.id, final!.id], "premise: the change makes new rows").not.toContain(ctx.stageId);
    expect([group!.id, final!.id]).not.toContain(cup!.id);
    expect((await storedRow(ctx.divisionId))!.config).toEqual({ ...before, stageMatchMinutes: { [group!.id]: 20, [final!.id]: 45 } });

    const [only] = await replaceStages(ctx.auth, ctx.divisionId, [league]);
    expect((await storedRow(ctx.divisionId))!.config).toEqual({ ...before, stageMatchMinutes: { [only!.id]: 20 } });

    // The same position holding another kind of stage is another slot: nothing is left to keep, and the key goes with it.
    await replaceStages(ctx.auth, ctx.divisionId, [{ ...knockout, seq: 1 }]);
    const others = { ...before };
    delete others.stageMatchMinutes;
    expect((await storedRow(ctx.divisionId))!.config).toEqual(others);
  });

  it("a format change on a division with no saved settings creates none", async () => {
    const ctx = await seedFootballDivision();
    await replaceStages(ctx.auth, ctx.divisionId, [league, knockout]);
    expect(await storedRow(ctx.divisionId)).toBeUndefined();
  });
});
