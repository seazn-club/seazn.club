// V305 — the scheduling timezone moved to the ORGANISATION. Since "one time
// zone" (owner, 2026-12-15) a division has no zone of its own: every division
// reports the organisation's (else UTC), and a zone stored by an older save is
// not read.
// Real Postgres required; skipped without DATABASE_URL (CI runs them).
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { getScheduleSettings, putScheduleSettings } from "../schedule";
import { seedCourts } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

const DIVISION_CONFIG = {
  resultMode: "score",
  allowDraws: true,
  points: { w: 3, d: 1, l: 0 },
  progressScore: false,
};

// P9 pass 3b: `ScheduleConfig.courts` is `z.array(CourtId)` — real `courts.id`
// values. Nothing in this file asserts on a court's identity, so `makeConfig`
// just takes whatever `seedCourts` handed back.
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

async function seedOrg(timezone: string | null): Promise<AuthCtx> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, timezone)
    values (${"TZ Org " + suffix}, ${"tz-org-" + suffix}, ${timezone})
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

async function seedDivision(auth: AuthCtx): Promise<{ divisionId: string; courts: string[] }> {
  const competition = await createCompetition(auth, {
    ends_on: "2030-12-31",
    name: "TZ Cup",
    visibility: "public",
    branding: {},
  });
  const division = await createDivision(auth, competition.id, {
    name: "Open",
    sport_key: "generic",
    variant_key: "score",
    config: { points: { w: 3, d: 1, l: 0 }, progressScore: false },
  });
  const courts = await seedCourts(auth.orgId, 1);
  return { divisionId: division.id, courts };
}

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("venue timezone inheritance (V305)", () => {
  it("inherits the org timezone when the division stores none", async () => {
    const auth = await seedOrg("Europe/Madrid");
    const { divisionId, courts } = await seedDivision(auth);

    // No settings row at all.
    expect((await getScheduleSettings(auth, divisionId)).tz).toBe("Europe/Madrid");

    // …and still after a settings save, which never sends tz.
    const saved = await putScheduleSettings(auth, divisionId, { config: makeConfig(courts) });
    expect(saved.tz).toBe("Europe/Madrid");
    const [row] = await sql<{ tz: string | null }[]>`
      select tz from schedule_settings where division_id = ${divisionId}`;
    expect(row.tz).toBeNull(); // inheriting, not stamped
  });

  it("reads a division that still holds a stored zone in the organisation's", async () => {
    const auth = await seedOrg("Europe/Madrid");
    const { divisionId, courts } = await seedDivision(auth);
    await putScheduleSettings(auth, divisionId, { config: makeConfig(courts) });
    await sql`update schedule_settings set tz = 'Asia/Kolkata' where division_id = ${divisionId}`;
    expect((await getScheduleSettings(auth, divisionId)).tz).toBe("Europe/Madrid");
  });

  it("falls back to UTC when neither the division nor the org has a zone", async () => {
    const auth = await seedOrg(null);
    const { divisionId } = await seedDivision(auth);
    expect((await getScheduleSettings(auth, divisionId)).tz).toBe("UTC");
  });
});
