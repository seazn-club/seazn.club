// An API key's rate limit follows the plan the organisation RESOLVES to, not the `plan_key` on its subscription row
// (plan limits PR 5, E1a). The row is stale in exactly the cases that matter: a cancelled subscription keeps `plan_key =
// 'pro'` for ever, and a row can name a key the product does not know. Both read as Pro at 300 a minute under the raw read.
//
// The limits are `KEY_RATE`, the declaration in auth.ts, read here and never typed; the test refuses to run if the two
// rates are equal, because then no case could tell the plans apart.
//
// A key only reaches the rate check if its organisation passes `api.access` (a cancelled Pro org resolves Community, which
// does not hold it), so the degraded cases carry a staff override for that one key: the same grant the smoke suite uses.
// DB-backed: real organisations, real subscriptions, the real door (`requireOrgAuth`).
import { afterAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { createApiKey } from "@/server/usecases/api-keys";
import { seedOrg } from "@/server/usecases/__tests__/_seed";
import { KEY_RATE, requireOrgAuth } from "../auth";
import { rateLimitHeaders, runV1Context } from "../context";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

/** A Pro org with one read key, minted while it was Pro. */
async function proOrgWithKey(): Promise<{ orgId: string; secret: string }> {
  const { auth } = await seedOrg("pro");
  const key = await createApiKey(auth, { name: "rate", scopes: ["read"] });
  return { orgId: auth.orgId, secret: key.secret };
}

/** `api.access` for one org, so a key of an org that no longer resolves Pro still reaches the rate check. */
async function grantApiAccess(orgId: string): Promise<void> {
  await sql`
    insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
    values (${orgId}, 'api.access', true, 'test rig: the subject is the key rate, not the door')
    on conflict (org_id, feature_key) do update set bool_value = true`;
  await invalidateOrgEntitlements(orgId);
}

/** The limit the real door reports for one keyed read: the `X-RateLimit-Limit` header's source. */
async function limitFor(orgId: string, secret: string): Promise<number> {
  const req = new Request("https://test.local/api/v1/competitions", { headers: { authorization: `Bearer ${secret}` } });
  const headers = await runV1Context(async () => {
    const ctx = await requireOrgAuth(req, orgId, "read");
    expect(ctx.via).toBe("api_key");
    return rateLimitHeaders();
  });
  return Number(headers?.["X-RateLimit-Limit"]);
}

async function setPlan(orgId: string, plan: "community" | "pro" | "event_pass", status = "active"): Promise<void> {
  await setOrgPlan(orgId, plan, status);
  await invalidateOrgEntitlements(orgId);
}

describe.skipIf(!HAS_DB)("an API key's rate limit follows the resolved plan", () => {
  it("a cancelled Pro org's API key gets the free rate; a Pro org gets the Pro rate", async () => {
    expect(KEY_RATE.pro, "premise: the two rates differ, or no case below can tell the plans apart").not.toBe(KEY_RATE.free);
    let checked = 0;

    const live = await proOrgWithKey();
    expect(await limitFor(live.orgId, live.secret), "a Pro org").toBe(KEY_RATE.pro);
    checked++;

    // The same org, cancelled. The row still says `pro`; the resolver says Community.
    await setPlan(live.orgId, "pro", "canceled");
    await grantApiAccess(live.orgId);
    const [row] = await sql<{ plan_key: string; status: string }[]>`
      select s.plan_key, s.status from subscriptions s join organizations o on o.subscription_id = s.id where o.id = ${live.orgId}`;
    expect(row, "premise: the row still names Pro and is cancelled").toMatchObject({ plan_key: "pro", status: "canceled" });
    expect(await limitFor(live.orgId, live.secret), "the same org once cancelled").toBe(KEY_RATE.free);
    checked++;

    // And back: a resubscription restores the Pro rate on the very next call.
    await setPlan(live.orgId, "pro", "active");
    expect(await limitFor(live.orgId, live.secret), "the same org resubscribed").toBe(KEY_RATE.pro);
    checked++;

    console.info(`api key rate by resolved plan: ${checked} cases checked`);
    expect(checked).toBe(3);
  });

  it("a row naming a key the product does not know, a Community org, and a Pro org past due beyond the grace window all get the free rate", async () => {
    const unknown = await proOrgWithKey();
    await setPlan(unknown.orgId, "event_pass");
    await grantApiAccess(unknown.orgId);
    expect(await limitFor(unknown.orgId, unknown.secret), "unknown plan key on an active row").toBe(KEY_RATE.free);

    const community = await proOrgWithKey();
    await setPlan(community.orgId, "community");
    await grantApiAccess(community.orgId);
    expect(await limitFor(community.orgId, community.secret), "Community").toBe(KEY_RATE.free);

    // The case that tells the resolved plan from the raw row: the row still says `pro`, and not `canceled` either, but the
    // resolver has already degraded the organisation (past due for longer than the grace window).
    const lapsed = await proOrgWithKey();
    await setPlan(lapsed.orgId, "pro", "past_due");
    await sql`
      update subscriptions set status_changed_at = now() - interval '30 days', updated_at = now() - interval '30 days'
       where id = (select subscription_id from organizations where id = ${lapsed.orgId})`;
    await grantApiAccess(lapsed.orgId);
    const [row] = await sql<{ plan_key: string; status: string }[]>`
      select s.plan_key, s.status from subscriptions s join organizations o on o.subscription_id = s.id where o.id = ${lapsed.orgId}`;
    expect(row, "premise: the row still names Pro, and is past due rather than cancelled").toMatchObject({ plan_key: "pro", status: "past_due" });
    expect(await limitFor(lapsed.orgId, lapsed.secret), "Pro past due beyond the grace window").toBe(KEY_RATE.free);
  });
});
