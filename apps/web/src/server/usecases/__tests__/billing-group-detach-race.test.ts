// detachOrgFromGroup reads the group's capacity basis BEFORE its transaction
// (capacityBasis goes through the module pool; taking a second connection while
// the detach holds the org and group row locks deadlocks the pool). The basis
// decides whether a ride_out may hand on a comp (`rideOutAvailable`), so a basis read for one group must never decide another's.
// If the org moves between that read and the lock, the detach refuses (409)
// rather than deciding on the wrong group.
//
// The window is two statements wide, so it is opened on purpose: capacityBasis
// is wrapped (delegating to the real one) and, when armed, moves the org to
// another group just before handing the basis back.
//
// Real Postgres; skipped without DATABASE_URL.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

const hook = vi.hoisted(() => ({ beforeReturn: null as null | (() => Promise<void>), calls: 0 }));
vi.mock("@/lib/billing-group", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/billing-group")>();
  return {
    ...real,
    capacityBasis: async (...args: Parameters<typeof real.capacityBasis>) => {
      const basis = await real.capacityBasis(...args);
      hook.calls++;
      const fn = hook.beforeReturn;
      hook.beforeReturn = null;
      if (fn) await fn();
      return basis;
    },
  };
});

import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { detachOrgFromGroup } from "@/server/usecases/billing-groups";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);

async function makeUser(): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`detach-race-${uniq()}@test.local`}, 'Payer', true) returning id`;
  return id;
}

/** A paying Pro group (no Stripe: the sync after the detach returns early)
 *  holding `n` orgs owned by `ownerId`. */
async function makeGroup(ownerId: string, n: number): Promise<{ groupId: string; orgIds: string[] }> {
  const [{ id: groupId }] = await sql<{ id: string }[]>`
    insert into subscriptions (owner_user_id, plan_key, status, quantity_paid, current_period_end)
    values (${ownerId}, 'pro', 'active', ${n}, now() + interval '20 days') returning id`;
  const orgIds: string[] = [];
  for (let i = 0; i < n; i++) {
    const s = uniq();
    const [{ id }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values (${`Race ${s}`}, ${`race-${s}`}, ${ownerId}, ${groupId}) returning id`;
    await sql`insert into org_members (org_id, user_id, role) values (${id}, ${ownerId}, 'owner')`;
    orgIds.push(id);
  }
  return { groupId, orgIds };
}

async function groupOf(orgId: string): Promise<string | null> {
  const [row] = await sql<{ subscription_id: string | null }[]>`
    select subscription_id from organizations where id = ${orgId}`;
  return row?.subscription_id ?? null;
}

beforeEach(() => {
  hook.beforeReturn = null;
  hook.calls = 0;
});

afterAll(async () => {
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("detachOrgFromGroup: the pre-read basis belongs to the locked group", () => {
  it("refuses a ride_out (409) when the org moved group between the basis read and the lock", async () => {
    const payer = await makeUser();
    const a = await makeGroup(payer, 2);
    const b = await makeGroup(payer, 2);
    const leaver = a.orgIds[1]!;
    hook.beforeReturn = async () => {
      await sql`update organizations set subscription_id = ${b.groupId} where id = ${leaver}`;
    };

    const err = await detachOrgFromGroup({ actorUserId: payer, orgId: leaver }).catch((e: unknown) => e);

    // The hook fired, so the window was really open.
    expect(hook.calls).toBe(1);
    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).status).toBe(409);
    // Nothing was written: the org is still where the move put it.
    expect(await groupOf(leaver)).toBe(b.groupId);
  });

  it("the same ride_out with no move in between goes through (the positive pair)", async () => {
    const payer = await makeUser();
    const a = await makeGroup(payer, 2);
    const leaver = a.orgIds[1]!;

    await detachOrgFromGroup({ actorUserId: payer, orgId: leaver });

    // The detach's own read, then syncGroupQuantity's after it.
    expect(hook.calls).toBe(2);
    const landed = await groupOf(leaver);
    expect(landed).not.toBe(a.groupId);
    const [row] = await sql<{ plan_key: string; comped_until: Date | null }[]>`
      select plan_key, comped_until from subscriptions where id = ${landed}`;
    // A paying group with no paid extra place in use: the ride-out is honoured.
    expect(row?.plan_key).toBe("pro");
    expect(row?.comped_until).not.toBeNull();
  });

  it("a release reads no basis of its own (only the sync after it does)", async () => {
    const payer = await makeUser();
    const a = await makeGroup(payer, 2);
    await detachOrgFromGroup({ actorUserId: payer, orgId: a.orgIds[1]!, mode: "release" });
    expect(hook.calls).toBe(1);
  });
});
