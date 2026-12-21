// The note that asks an organisation for its time zone (server/usecases/org-time-zone-note.ts): shown only to an editor and only while
// no zone is set, with ONE real upcoming match to give the "09:00 becomes 10:00" example. Real Postgres; skipped without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { timeZoneNoteFor } from "../org-time-zone-note";
import { between, seedDay } from "./_match-day-seed";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("timeZoneNoteFor", () => {
  it("asks an editor of an organisation with no zone, with its next upcoming match as the example", async () => {
    const day = await seedDay();
    await sql`update organizations set timezone = null where id = ${day.orgId}`;
    const [pair1, pair2, pair3] = day.comp.pairs;
    const soon = between(day.comp, pair1!, pair2!);
    const later = between(day.comp, pair1!, pair3!);
    const past = between(day.comp, pair2!, pair3!);
    const asOf = (days: number) => sql`now() + ${days} * interval '1 day'`;
    await sql`update fixtures set scheduled_at = ${asOf(5)} where id = ${later.id}`;
    await sql`update fixtures set scheduled_at = ${asOf(2)} where id = ${soon.id}`;
    await sql`update fixtures set scheduled_at = ${asOf(-2)} where id = ${past.id}`;
    const [{ soonAt }] = await sql<{ soonAt: Date }[]>`select scheduled_at as "soonAt" from fixtures where id = ${soon.id}`;

    const note = await timeZoneNoteFor(day.auth, { id: day.orgId, timezone: null }, true);

    expect(note).toEqual({ orgId: day.orgId, example: new Date(soonAt).toISOString() });
  });

  it("with nothing ahead, the example is the most recent match that has a time, and never a cancelled one", async () => {
    const day = await seedDay();
    await sql`update organizations set timezone = null where id = ${day.orgId}`;
    const [pair1, pair2, pair3] = day.comp.pairs;
    const older = between(day.comp, pair1!, pair2!);
    const newer = between(day.comp, pair1!, pair3!);
    const cancelled = between(day.comp, pair2!, pair3!);
    const ago = (days: number) => sql`now() - ${days} * interval '1 day'`;
    await sql`update fixtures set scheduled_at = ${ago(9)} where id = ${older.id}`;
    await sql`update fixtures set scheduled_at = ${ago(3)}, status = 'in_play' where id = ${newer.id}`;
    // The most recent of the three, but cancelled: it is not a match anybody reads a time off.
    await sql`update fixtures set scheduled_at = ${ago(1)}, status = 'cancelled' where id = ${cancelled.id}`;
    await sql`update fixtures set scheduled_at = null where division_id = ${day.comp.divisionId} and id not in (${older.id}, ${newer.id}, ${cancelled.id})`;
    const [{ newerAt }] = await sql<{ newerAt: Date }[]>`select scheduled_at as "newerAt" from fixtures where id = ${newer.id}`;

    const note = await timeZoneNoteFor(day.auth, { id: day.orgId, timezone: null }, true);

    expect(note, "an in-play match three days back, not the cancelled one a day back").toEqual({ orgId: day.orgId, example: new Date(newerAt).toISOString() });
  });

  it("says nothing once a zone is set, and nothing to a viewer who may not set one", async () => {
    const day = await seedDay();
    expect(await timeZoneNoteFor(day.auth, { id: day.orgId, timezone: "Europe/Amsterdam" }, true)).toBeNull();
    expect(await timeZoneNoteFor(day.auth, { id: day.orgId, timezone: null }, false)).toBeNull();
  });

  it("has no example when no match has a time ahead", async () => {
    const day = await seedDay();
    await sql`update fixtures set scheduled_at = null where division_id = ${day.comp.divisionId}`;
    const note = await timeZoneNoteFor(day.auth, { id: day.orgId, timezone: null }, true);
    expect(note).toEqual({ orgId: day.orgId, example: null });
  });
});
