// Task 8 (match length by stage): the setting is stored per stage, an id that is not a stage of the division is dropped on
// save, and a division with no saved row loads its sport's own length. Real Postgres; skipped without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { getScheduleSettings, putScheduleSettings } from "../schedule";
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
});
