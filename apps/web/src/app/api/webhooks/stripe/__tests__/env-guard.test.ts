// The webhook's environment and unknown-org guard, end to end on a real database (stg 2026-11-30).
//
// Staging and local dev share one Stripe TEST account, and Stripe delivers every event in an account to every endpoint
// registered on it. A match-credit purchase made on a developer's machine therefore also reached staging, whose
// database has no such org: `recordPurchase` raised 23503 on org_stream_credits_org_id_fkey, the route answered 500, and
// Stripe retried the event for three days. The first test below is that incident, reproduced: before the guard it
// answered 500 with exactly that constraint.
//
// The route, the claim (runEvent) and the purchase writer are all REAL here; only the signature secret is the suite's
// own. No Stripe API call is made: constructEvent verifies the signature locally.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import Stripe from "stripe";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { seedOrg } from "@/server/usecases/__tests__/_rig";

const HAS_DB = !!process.env.DATABASE_URL;
const SECRET = "whsec_envguardenvguardenvguardenvg";

function sign(payload: string): string {
  return Stripe.webhooks.generateTestHeaderString({ payload, secret: SECRET });
}

/** A paid match-credit Checkout Session, the shape `lib/relay-checkout.ts` mints. `env` undefined = an untagged object. */
function purchase(orgId: string, env: string | undefined): { eventId: string; sessionId: string; payload: string } {
  const sessionId = `cs_envguard_${randomUUID()}`;
  const eventId = `evt_envguard_${randomUUID()}`;
  const metadata: Record<string, string> = { kind: "stream_credits", org_id: orgId, pack: "5", credits: "5" };
  if (env !== undefined) metadata.seazn_env = env;
  const payload = JSON.stringify({
    id: eventId,
    object: "event",
    type: "checkout.session.completed",
    data: {
      object: {
        id: sessionId,
        object: "checkout.session",
        payment_status: "paid",
        currency: "gbp",
        amount_total: 2500,
        customer: null,
        payment_intent: `pi_${sessionId}`,
        metadata,
      },
    },
  });
  return { eventId, sessionId, payload };
}

async function deliver(payload: string): Promise<Response> {
  const { POST } = await import("../route");
  return POST(
    new Request("http://localhost/api/webhooks/stripe", {
      method: "POST",
      headers: { "stripe-signature": sign(payload) },
      body: payload,
    }),
  );
}

async function creditRows(sessionId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`
    select count(*)::int as n from org_stream_credits where stripe_event_id = ${sessionId}`;
  return n;
}

async function ledgerRows(eventId: string): Promise<number> {
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from billing_events where id = ${eventId}`;
  return n;
}

describe.skipIf(!HAS_DB)("stripe webhook — another environment's events and unknown orgs (real database)", () => {
  const eventIds: string[] = [];
  const sessionIds: string[] = [];
  const savedEnvName = process.env.ENV_NAME;

  beforeEach(() => {
    process.env.STRIPE_SECRET_KEY = "sk_test_dummy";
    process.env.STRIPE_WEBHOOK_SECRET = SECRET;
    // This deployment is staging for the whole suite: every tag below is read against it.
    process.env.ENV_NAME = "stg";
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    if (savedEnvName === undefined) delete process.env.ENV_NAME;
    else process.env.ENV_NAME = savedEnvName;
    if (!HAS_DB) return;
    if (sessionIds.length) await sql`delete from org_stream_credits where stripe_event_id = any(${sessionIds})`;
    if (eventIds.length) await sql`delete from billing_events where id = any(${eventIds})`;
    const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
    const client = globalForDb._sql;
    globalForDb._sql = undefined;
    await client?.end();
  });

  const track = (p: { eventId: string; sessionId: string }) => {
    eventIds.push(p.eventId);
    sessionIds.push(p.sessionId);
  };

  it("an untagged purchase for an org this database does not have: 200, a warning, nothing written (the stg incident)", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const unknownOrg = randomUUID();
    const [{ present }] = await sql<{ present: boolean }[]>`
      select exists(select 1 from organizations where id = ${unknownOrg}) as present`;
    expect(present, "precondition: the org is not in this database").toBe(false);
    const p = purchase(unknownOrg, undefined);
    track(p);

    const res = await deliver(p.payload);

    expect(res.status).toBe(200);
    expect(error, "an unknown org is not a fault").not.toHaveBeenCalled();
    expect(await creditRows(p.sessionId)).toBe(0);
    expect(await ledgerRows(p.eventId), "not even the ledger row").toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toEqual({ eventId: p.eventId, eventType: "checkout.session.completed", orgId: unknownOrg });
  });

  it("an org id that is not even a uuid names no org here: 200, nothing written, no query error", async () => {
    vi.spyOn(log, "warn").mockImplementation(() => undefined);
    const error = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const p = purchase("org-from-elsewhere", undefined);
    track(p);

    const res = await deliver(p.payload);

    expect(res.status).toBe(200);
    expect(error).not.toHaveBeenCalled();
    expect(await ledgerRows(p.eventId)).toBe(0);
  });

  it("a purchase tagged by another environment: 200, one warning naming both environments, nothing written", async () => {
    const warn = vi.spyOn(log, "warn").mockImplementation(() => undefined);
    // A KNOWN org on purpose: the environment alone must stop it, before any org lookup.
    const { auth } = await seedOrg();
    const p = purchase(auth.orgId, "local");
    track(p);

    const res = await deliver(p.payload);

    expect(res.status).toBe(200);
    expect(await creditRows(p.sessionId)).toBe(0);
    expect(await ledgerRows(p.eventId)).toBe(0);
    expect(warn).toHaveBeenCalledTimes(1);
    // The event id, its type and both environment names, and nothing else from the payload.
    expect(warn.mock.calls[0]![0]).toEqual({
      eventId: p.eventId,
      eventType: "checkout.session.completed",
      eventEnv: "local",
      here: "stg",
    });
  });

  it("a purchase tagged by THIS environment for a known org is written as before", async () => {
    const { auth } = await seedOrg();
    const p = purchase(auth.orgId, "stg");
    track(p);

    const res = await deliver(p.payload);

    expect(res.status).toBe(200);
    expect(await creditRows(p.sessionId)).toBe(1);
    expect(await ledgerRows(p.eventId)).toBe(1);
  });

  it("an untagged purchase (an older object) for a known org is written as before", async () => {
    const { auth } = await seedOrg();
    const p = purchase(auth.orgId, undefined);
    track(p);

    const res = await deliver(p.payload);

    expect(res.status).toBe(200);
    expect(await creditRows(p.sessionId)).toBe(1);
  });
});
