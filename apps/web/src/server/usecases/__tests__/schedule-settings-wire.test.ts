// The WIRE contract of GET/PUT /api/v1/divisions/{id}/schedule-settings.
//
// The route returns `getScheduleSettings` / `putScheduleSettings` unmapped, so
// whatever key those two functions emit IS the public payload. That payload is
// pinned twice over: by the `ScheduleSettings` response schema in
// api-v1/schemas/, and by openapi/v1.json, which documents GET's `data` as
// exactly { division_id, config, tz, updated_at }.
//
// The INTERNAL settings object (`ScheduleSettingsOut`, what `loadSettings`
// returns) names the zone `orgTz` (#397/#448); the PUBLIC key is `tz`. Renaming
// the public key along with the internal one is a breaking change that nothing
// else in this repo would catch — the pages read `.tz` off the same object and
// would simply follow the rename. This suite is the tripwire: it fails if
// either boundary function stops emitting `tz`, starts emitting an extra field,
// or stops putting the ORGANISATION's zone in it.
//
// Real Postgres required; skipped without DATABASE_URL (CI runs them).
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { ScheduleSettings } from "@/server/api-v1/schemas";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { getScheduleSettings, putScheduleSettings } from "../schedule";
import { seedCourts } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

/** Exactly what openapi/v1.json documents for this route's `data`. */
const WIRE_KEYS = ["config", "division_id", "tz", "updated_at"];

const DIVISION_CONFIG = {
  resultMode: "score",
  allowDraws: true,
  points: { w: 3, d: 1, l: 0 },
  progressScore: false,
};

// P9 pass 3b: `ScheduleConfig.courts` is `z.array(CourtId)` — real
// `courts.id` values, seeded per org below.
function makeConfig(courts: string[]) {
  return {
    startAt: "2026-08-01T09:00:00.000Z",
    matchMinutes: 30,
    gapMinutes: 0,
    courts,
    perEntrantMinRest: 0,
    blackouts: [],
    sessionWindows: [],
  };
}

/** Org zone and the zone an old division row holds must DIFFER, or "tz carries the organisation's zone" and "tz carries the
 *  stored one" agree and the assertion is vacuous. */
const ORG_TZ = "Europe/London";
const DIVISION_TZ = "Europe/Madrid";

async function seedOrg(): Promise<AuthCtx> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, timezone)
    values (${"Wire Org " + suffix}, ${"wire-org-" + suffix}, ${ORG_TZ})
    returning id`;
  await sql`
    insert into sports (key, name, module_version, position_catalog)
    values ('generic', 'Generic', '1.0.0', ${sql.json({ groups: [], lineup: { size: 1, benchMax: 0 } })})
    on conflict (key) do nothing`;
  await sql`
    insert into sport_variants (sport_key, key, name, config, is_system)
    values ('generic', 'score', 'Score', ${sql.json(DIVISION_CONFIG)}, true)
    on conflict do nothing`;
  return { orgId, via: "session", userId: null, role: "owner", keyId: null };
}

/** A division whose old `schedule_settings` row still holds another zone — it is not read. */
async function seedDivision(auth: AuthCtx): Promise<{ divisionId: string; courts: string[] }> {
  const competition = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: "Wire Cup",
    visibility: "public",
    branding: {},
  });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    slug: "open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const courts = await seedCourts(auth.orgId, 1);
  await sql`
    insert into schedule_settings (division_id, config, tz, updated_at)
    values (${division.id}, ${sql.json(makeConfig(courts) as never)}, ${DIVISION_TZ}, now())
    on conflict (division_id) do update set tz = excluded.tz`;
  return { divisionId: division.id, courts };
}

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("schedule-settings wire contract", () => {
  it("GET emits exactly { division_id, config, tz, updated_at }", async () => {
    const auth = await seedOrg();
    const { divisionId } = await seedDivision(auth);

    const wire = await getScheduleSettings(auth, divisionId);
    expect(Object.keys(wire).sort()).toEqual(WIRE_KEYS);
  });

  it("PUT emits the same key set — it must not leak the internal shape", async () => {
    const auth = await seedOrg();
    const { divisionId, courts } = await seedDivision(auth);

    const wire = await putScheduleSettings(auth, divisionId, { config: makeConfig(courts) });
    expect(Object.keys(wire).sort()).toEqual(WIRE_KEYS);
  });

  it("`tz` carries the organisation's zone, not the one an old division row holds", async () => {
    const auth = await seedOrg();
    const { divisionId, courts } = await seedDivision(auth);

    expect((await getScheduleSettings(auth, divisionId)).tz).toBe(ORG_TZ);
    expect((await putScheduleSettings(auth, divisionId, { config: makeConfig(courts) })).tz).toBe(ORG_TZ);
  });

  it("round-trips through the ScheduleSettings response schema unchanged", async () => {
    const auth = await seedOrg();
    const { divisionId, courts } = await seedDivision(auth);

    // zod STRIPS unknown keys, so an extra field on the payload makes the
    // parsed object differ from the emitted one — this is what catches a new
    // undocumented field sneaking onto the wire.
    const wire = await getScheduleSettings(auth, divisionId);
    expect(ScheduleSettings.parse(wire)).toEqual(wire);

    const put = await putScheduleSettings(auth, divisionId, { config: makeConfig(courts) });
    expect(ScheduleSettings.parse(put)).toEqual(put);
  });
});
