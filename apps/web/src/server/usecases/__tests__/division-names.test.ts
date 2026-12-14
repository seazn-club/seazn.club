// P1 group 2 (#334): a second LIVE division of the same name in one competition is refused on create and on rename, and an
// archived division whose name is taken comes back with " (2)" (owner, 14 Dec). Names are compared ignoring case and
// surrounding spaces. Expected values come from the design (2026-12-14-p1-g2-create-flow-design.md).
//
// Single-sport by construction: the name rule reads no sport fact.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { archiveDivision, createDivision, patchDivision, restoreDivision } from "../divisions";
import { holdingAdvisoryLock } from "./_hold-division-lock";
import { seedOrg } from "./_seed";

const HAS_DB = !!process.env.DATABASE_URL;

async function competitionFor(auth: AuthCtx): Promise<string> {
  const competition = await createCompetition(auth, {
    name: `Names ${randomUUID().slice(0, 6)}`,
    visibility: "private",
    branding: {},
    ends_on: "2030-12-31",
  });
  return competition.id;
}

const make = (auth: AuthCtx, competitionId: string, name: string) =>
  createDivision(auth, competitionId, { name, sport_key: "generic", variant_key: "score", config: {} });

async function namesOf(competitionId: string): Promise<string[]> {
  const rows = await sql<{ name: string }[]>`
    select name from divisions where competition_id = ${competitionId} order by created_at, id`;
  return rows.map((r) => r.name);
}

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

describe.skipIf(!HAS_DB)("division names are unique among a competition's live divisions", () => {
  it('create refuses "  open " beside a live "Open", naming the first; another competition may use the name', async () => {
    const { auth } = await seedOrg();
    const competitionId = await competitionFor(auth);
    const first = await make(auth, competitionId, "Open");

    await expect(make(auth, competitionId, "  open ")).rejects.toMatchObject({
      status: 409,
      code: "DIVISION_NAME_TAKEN",
      extra: { divisionId: first.id, slug: first.slug, name: "Open" },
    });
    expect(await namesOf(competitionId)).toEqual(["Open"]);

    const other = await competitionFor(auth);
    await make(auth, other, "Open");
    expect(await namesOf(other)).toEqual(["Open"]);
  });

  // Review Focus 1: the answer to a create on the last free slot is lost and the organiser presses Create again. The
  // division exists, so the useful answer is its name and link, not the paywall.
  it("a create of a taken name in a full competition answers the name, not the cap", async () => {
    const { auth } = await seedOrg("community");
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, int_value, reason)
      values (${auth.orgId}, 'divisions.per_competition.max', 1, 'last-slot probe')`;
    await invalidateOrgEntitlements(auth.orgId);
    const competitionId = await competitionFor(auth);
    const first = await make(auth, competitionId, "Open");

    await expect(make(auth, competitionId, "Open")).rejects.toMatchObject({
      status: 409,
      code: "DIVISION_NAME_TAKEN",
      extra: { slug: first.slug },
    });
    // Another name on the same full competition is still the plan's answer.
    await expect(make(auth, competitionId, "Juniors")).rejects.toMatchObject({ status: 402, featureKey: "divisions.per_competition.max" });
  });

  it("rename to a taken name is refused; recasing your own name is allowed", async () => {
    const { auth } = await seedOrg();
    const competitionId = await competitionFor(auth);
    const open = await make(auth, competitionId, "Open");
    const juniors = await make(auth, competitionId, "Juniors");

    await expect(patchDivision(auth, juniors.id, { name: " OPEN " })).rejects.toMatchObject({
      status: 409,
      code: "DIVISION_NAME_TAKEN",
      extra: { divisionId: open.id, slug: open.slug, name: "Open" },
    });
    await patchDivision(auth, open.id, { name: "OPEN" });
    expect(await namesOf(competitionId)).toEqual(["OPEN", "Juniors"]);
  });

  it("restoring an archived division whose name is taken adds (2), keeping its slug; a second restore changes nothing", async () => {
    const { auth } = await seedOrg();
    const competitionId = await competitionFor(auth);
    const old = await make(auth, competitionId, "Open");
    await archiveDivision(auth, old.id);
    // An archived division does not hold its name.
    await make(auth, competitionId, "Open");

    const restored = await restoreDivision(auth, old.id);
    expect(restored).toMatchObject({ name: "Open (2)", slug: old.slug, archived_at: null });
    expect(await restoreDivision(auth, old.id)).toMatchObject({ name: "Open (2)" });
    expect(await namesOf(competitionId)).toEqual(["Open (2)", "Open"]);
  });

  // Creating takes the competition lock only in SHARED mode, so the name check has its own exclusive lock. `Promise.all`
  // proves nothing here: the lock is held by another transaction, and the create must be seen WAITING on it.
  it("a create waiting on the name lock sees the name committed ahead of it", async () => {
    const { auth } = await seedOrg();
    const competitionId = await competitionFor(auth);

    const { waited, outcome } = await holdingAdvisoryLock(
      "division-names:" + competitionId,
      () => make(auth, competitionId, "Open"),
      async () => {
        await sql`
          insert into divisions (competition_id, name, slug, sport_key, variant_key, config, module_version)
          values (${competitionId}, 'Open', 'open', 'generic', 'score', '{}'::jsonb, '1.0.0')`;
      },
    );

    expect(waited, "the create queued on the competition's name lock").toBe(true);
    expect(outcome).toMatchObject({ status: "rejected", reason: { status: 409, code: "DIVISION_NAME_TAKEN" } });
    expect(await namesOf(competitionId)).toEqual(["Open"]);
  });
});
