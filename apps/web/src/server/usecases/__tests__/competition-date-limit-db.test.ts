// No competition date more than five years ahead (P1 group 2, #35), on every server write that carries one: create, patch,
// from-template and the /start claim. Far dates are typed years out, so no clock value decides the answer. A competition
// already past the limit (written before it) must still be editable. Sport: not applicable — the rule reads dates only.
// Real Postgres; skipped without DATABASE_URL.
import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { consumeFunnelDraft, createFromDraft, createFunnelDraft } from "@/lib/funnel";
import type { AuthCtx } from "@/server/api-v1/auth";
import { createCompetition, patchCompetition } from "../competitions";
import { createFromTemplate } from "../templates";

const HAS_DB = !!process.env.DATABASE_URL;
const PAST_LIMIT = "2099-12-31";
const REFUSED = { status: 422, code: "DATE_TOO_FAR" };

async function seedOrg(): Promise<AuthCtx> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Dates " + suffix}, ${"dates-" + suffix})
    returning id`;
  return { orgId, via: "session", userId: null, role: "owner", keyId: null };
}
const competitionsOf = async (orgId: string) =>
  (await sql<{ n: number }[]>`select count(*)::int as n from competitions where org_id = ${orgId}`)[0]!.n;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("competition dates past five years", () => {
  it("create, patch and from-template refuse a date past the limit", async () => {
    const auth = await seedOrg();
    const base = { visibility: "private" as const, branding: {} };
    await expect(createCompetition(auth, { ...base, name: "Far", ends_on: PAST_LIMIT })).rejects.toMatchObject({
      ...REFUSED,
      extra: { field: "ends_on" },
    });
    await expect(
      createFromTemplate(auth, { template_key: "league-playoff", name: "Far", ends_on: PAST_LIMIT, visibility: "private" }),
    ).rejects.toMatchObject(REFUSED);
    expect(await competitionsOf(auth.orgId), "nothing was written").toBe(0);

    const comp = await createCompetition(auth, { ...base, name: "Near", ends_on: "2030-12-31" });
    await expect(patchCompetition(auth, comp.id, { starts_on: PAST_LIMIT, ends_on: PAST_LIMIT })).rejects.toMatchObject({
      ...REFUSED,
      extra: { field: "starts_on" },
    });
  });

  it("a competition already past it can still be renamed", async () => {
    const auth = await seedOrg();
    const [{ id }] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug, starts_on, ends_on)
      values (${auth.orgId}, 'Old Far Cup', ${"old-far-" + randomUUID().slice(0, 8)}, '2099-12-30', ${PAST_LIMIT})
      returning id`;
    // The settings form sends both stored dates back with the new name.
    const row = await patchCompetition(auth, id, { name: "New Far Cup", starts_on: "2099-12-30", ends_on: PAST_LIMIT });
    expect(row.name).toBe("New Far Cup");
  });

  it("the funnel refuses before it creates an organisation", async () => {
    const email = `far-${randomUUID().slice(0, 8)}@example.com`;
    const [{ id: userId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified) values (${email}, 'Far Claimant', true) returning id`;
    const { token } = await createFunnelDraft(email, { name: "Far Smash", sport: "Badminton", entrants: 8, start_date: PAST_LIMIT });
    const draft = (await consumeFunnelDraft(token))!;
    await expect(createFromDraft(userId, draft)).rejects.toMatchObject(REFUSED);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from organizations where created_by = ${userId}`;
    expect(n).toBe(0);
  });
});
