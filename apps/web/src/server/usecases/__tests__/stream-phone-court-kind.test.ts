// The Phone tab's read model names the PLATFORM of the court link's channel (plan limits PR 4, D3 fix round: `court.targetKind`), so the
// panel can price a court-streamed match from the cost table instead of reading it as unknown (a credit). Two courts, two links - one to
// the org's own YouTube channel, one to Seazn - so a read that hard-coded either kind fails one of them. The kinds are the destinations
// the test itself created (`rigApiTarget` inserts a youtube row; the org's Seazn row is the one V541 gave it), never read from the code
// under test. The links are for REAL today (the switch guards read the clock themselves, court-stream-switch.test.ts's rig). Real Postgres required; skipped without DATABASE_URL. ONE SPORT on purpose (rule 6): the read names no sport.
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));
vi.mock("next/cache", () => ({ unstable_cache: (fn: (...args: unknown[]) => unknown) => fn, revalidateTag: vi.fn() }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));

import { sql } from "@/lib/db";
import { rigApiTarget } from "@/server/relay/__tests__/_session-rig";
import { installSeaznEnv } from "@/server/video/__tests__/_seazn-session-rig";
import { linkCourtStream, setCourtStream } from "../court-streams";
import { streamPhone } from "../stream-phone";
import { override } from "./_capture-rig";
import { place, seedDay } from "./_match-day-seed";

const HAS_DB = !!process.env.DATABASE_URL;
installSeaznEnv("court-kind");
// Court streaming needs a KEK to seal the court's code and a minimum app build (court-stream-switch.test.ts's env), put back afterwards.
const savedKek = process.env.RELAY_KEK;
const savedMin = process.env.COURT_MIN_APP_VERSION;
beforeAll(() => { process.env.RELAY_KEK = randomBytes(32).toString("hex"); });
beforeEach(() => { process.env.COURT_MIN_APP_VERSION = "1.0.14-1200"; });
afterAll(async () => {
  if (savedKek === undefined) delete process.env.RELAY_KEK; else process.env.RELAY_KEK = savedKek;
  if (savedMin === undefined) delete process.env.COURT_MIN_APP_VERSION; else process.env.COURT_MIN_APP_VERSION = savedMin;
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("the court-streamed match's read model names the link channel's platform", () => {
  it("a court linked to the org's own YouTube channel reads youtube; a court linked to Seazn reads seazn; no switch, no court (checked=2 kinds)", async () => {
    const day = await seedDay();
    await override(day.orgId, "streaming.relay", true);
    await override(day.orgId, "streaming.overlay", true);
    const [onYoutube, onSeazn] = [day.comp.fixtures[0]!.id, day.comp.fixtures[1]!.id];
    await place(day, onYoutube, 0, day.courts.c1);
    await place(day, onSeazn, 0, day.courts.c2);
    const own = await rigApiTarget(day.orgId, "Club channel");
    const [seazn] = await sql<{ id: string }[]>`select id from org_stream_targets where org_id = ${day.orgId} and kind = 'seazn'`;
    expect(seazn, "PREMISE: the org has its Seazn destination").toBeDefined();
    await linkCourtStream(day.auth, day.comp.id, { courtId: day.courts.c1, targetId: own.targetId });
    await linkCourtStream(day.auth, day.comp.id, { courtId: day.courts.c2, targetId: seazn!.id });
    const read = (fixtureId: string) => streamPhone(day.auth, fixtureId, { now: () => new Date() });

    expect((await read(onYoutube)).court, "switch off: the court is not named").toBeNull();
    await setCourtStream(day.auth, onYoutube, true);
    await setCourtStream(day.auth, onSeazn, true);
    const kinds = [
      [(await read(onYoutube)).court, "youtube"],
      [(await read(onSeazn)).court, "seazn"],
    ] as const;
    let checked = 0;
    for (const [court, kind] of kinds) {
      expect(court?.targetKind).toBe(kind);
      checked++;
    }
    expect(checked, "anti-vacuity: both kinds were read").toBe(2);
  });
});
