// P2 #259: Reinstate puts back the status the entrant left the field from. A paid entry is "confirmed"; withdrawing it wrote
// "withdrawn" over that and kept nothing, and the entrants panel's Reinstate sends `status: "registered"`, so a paid team came
// back looking unpaid. The status is now recorded as the entrant leaves (a trigger on `entrants.status`, so every door that
// takes an entrant out records it) and read back by the Reinstate.
//
// Through the real doors: the organiser's Withdraw (`withdrawEntrantCascade`, POST /entrants/{id}/withdraw) and the panel's
// Reinstate (`patchEntrant` with the body the button sends). The pair: an entry that left from "registered" comes back so.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition } from "../competitions";
import { createDivision } from "../divisions";
import { createEntrants, patchEntrant } from "../entrants";
import { withdrawEntrantCascade } from "../withdrawal";

const HAS_DB = !!process.env.DATABASE_URL;

const GENERIC_CONFIG = { resultMode: "score", allowDraws: true, points: { w: 3, d: 1, l: 0 }, progressScore: false };

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

async function seedDivision(): Promise<{ auth: AuthCtx; divisionId: string }> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Rs " + suffix}, ${"rs-" + suffix}) returning id`;
  await setOrgPlan(orgId);
  await invalidateOrgEntitlements(orgId);
  await sql`
    insert into sports (key, name, module_version, position_catalog)
    values ('generic', 'Generic', '1.0.0', ${sql.json({ groups: [], lineup: { size: 1, benchMax: 0 } })})
    on conflict (key) do nothing`;
  await sql`
    insert into sport_variants (sport_key, key, name, config, is_system)
    values ('generic', 'score', 'Score', ${sql.json(GENERIC_CONFIG)}, true)
    on conflict do nothing`;
  const auth: AuthCtx = { orgId, via: "session", userId: null, role: "owner", keyId: null };
  const comp = await createCompetition(auth, { ends_on: "2030-12-31", name: "Rs Cup " + suffix, visibility: "private", branding: {} });
  const division = await createDivision(auth, comp.id, { name: "Open", slug: "open", sport_key: "generic", variant_key: "score", config: GENERIC_CONFIG });
  return { auth, divisionId: division.id };
}

describe.skipIf(!HAS_DB)("Reinstate puts back the status the entrant left from (P2 #259)", () => {
  it("a confirmed (paid) entry withdrawn and reinstated is confirmed again; a registered one is registered again", async () => {
    const { auth, divisionId } = await seedDivision();
    const [paid, plain] = await createEntrants(auth, divisionId, [
      { kind: "individual", display_name: "Paid Player", members: [] },
      { kind: "individual", display_name: "Plain Player", members: [] },
    ]);
    await patchEntrant(auth, paid!.id, { status: "confirmed" });

    for (const e of [paid!, plain!]) {
      await withdrawEntrantCascade(auth, e.id);
      // The entrants panel's Reinstate button sends exactly this body.
      await patchEntrant(auth, e.id, { status: "registered" });
    }

    const rows = await sql<{ display_name: string; status: string }[]>`
      select display_name, status from entrants where division_id = ${divisionId} order by display_name`;
    expect(rows).toEqual([
      { display_name: "Paid Player", status: "confirmed" },
      { display_name: "Plain Player", status: "registered" },
    ]);
  });

  it("a Reinstate sent twice (a double tap, a stale tab) takes nothing off: the paid entry stays confirmed", async () => {
    const { auth, divisionId } = await seedDivision();
    const [paid] = await createEntrants(auth, divisionId, [{ kind: "individual", display_name: "Paid Twice", members: [] }]);
    await patchEntrant(auth, paid!.id, { status: "confirmed" });
    await withdrawEntrantCascade(auth, paid!.id);
    const first = await patchEntrant(auth, paid!.id, { status: "registered" });
    expect(first.status, "premise: the first Reinstate put back confirmed").toBe("confirmed");
    const second = await patchEntrant(auth, paid!.id, { status: "registered" });
    expect(second.status).toBe("confirmed");
  });

  it("an entry whose registration the registrant withdrew (and was refunded for) is not put back as confirmed", async () => {
    const { auth, divisionId } = await seedDivision();
    const [left] = await createEntrants(auth, divisionId, [{ kind: "individual", display_name: "Left Player", members: [] }]);
    await patchEntrant(auth, left!.id, { status: "confirmed" });
    // The registrant's own withdrawal (registrations/withdraw.ts): the registration and its entrant leave together.
    const [{ competition_id }] = await sql<{ competition_id: string }[]>`select competition_id from divisions where id = ${divisionId}`;
    const [group] = await sql<{ id: string }[]>`
      insert into registration_groups (competition_id, contact_name, contact_email, access_token_hash, currency)
      values (${competition_id}, 'Contact', ${`c-${randomUUID().slice(0, 8)}@test.local`}, ${`tok-${randomUUID()}`}, 'gbp')
      returning id`;
    await sql`
      insert into registrations (group_id, division_id, display_name, status, entrant_id)
      values (${group.id}, ${divisionId}, 'Left Player', 'withdrawn', ${left!.id})`;
    await sql`update entrants set status = 'withdrawn' where id = ${left!.id}`;

    await patchEntrant(auth, left!.id, { status: "registered" });

    const [row] = await sql<{ status: string; status_before_departure: string | null }[]>`
      select status, status_before_departure from entrants where id = ${left!.id}`;
    expect(row, "premise: the departure was recorded as from confirmed").toMatchObject({ status_before_departure: "confirmed" });
    expect(row!.status).toBe("registered");
  });
});
