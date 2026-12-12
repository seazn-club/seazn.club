// FULFILMENT of a size pack bought before the pack stopped being sold (v17 Phase 3 Task 3b; sale ended in plan-limits C1).
// The pack was a one-time add-on (+32 entrants.per_division.max for ONE competition): a one-time Stripe Checkout whose
// `checkout.session.completed` webhook is the SINGLE writer of the org_addons row. The pack's SHAPE lives in a DB catalog
// (size_pack_catalog, V325) but the GRANT reads the metadata SNAPSHOT stamped at checkout creation, so a later catalog edit never
// changes a bought pack. Nothing sells a pack any more, so a session opened before the deploy and completed after it is the only
// way this path runs in production, and it is the requirement most likely to rot: a pack someone paid for must still lift its
// competition, once, whatever else was removed around it.
//
// These tests drive the webhook (processStripeEvent) against real Postgres and assert on the resolver (getLimit).
//
// A paid pack that cannot be granted pages staff (phase 3 wave 5, kind `staff_size_pack_grant_failed`): queued on the email outbox
// to STAFF_ALERT_EMAIL, once per Checkout Session. Its tests read the row (`staffRows`) with their own staff address, and assert the
// writer dropped nothing (no STAFF_ALERT_QUEUE_FAILED line, no Sentry issue); the builder is a call-through spy, and the subject is
// the sender's inline English, typed from its source.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

// getLimit reads through resolve()'s entitlement cache; disable it so a
// just-written add-on row is seen on the very next read.
vi.mock("@/lib/cache", () => ({
  cacheEnabled: () => false,
  cacheGet: async () => null,
  cacheSet: async () => {},
  cacheDelPattern: async () => {},
  incrWindow: async () => ({ count: 1, ttlMs: 60_000 }),
}));

vi.mock("@/lib/stripe", () => ({ getStripe: () => ({}) }));

// The size-pack staff alert's builder, observed (call-through), and Sentry's issue capture (call-through).
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  return { ...actual, sizePackGrantFailedAlertEmail: vi.fn(actual.sizePackGrantFailedAlertEmail) };
});
vi.mock("@/lib/sentry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sentry")>();
  return { ...actual, captureError: vi.fn(actual.captureError) };
});

import { sql } from "@/lib/db";
import { sizePackGrantFailedAlertEmail } from "@/lib/email";
import { captureError } from "@/lib/sentry";
import { log } from "@/server/logger";
import { staffAlertDrops, staffRows } from "./_money-fixtures";
import { createOrgForUser } from "@/lib/auth";
import { walletIdFor } from "@/lib/credits";
import { getLimit } from "@/lib/entitlements";
import { processStripeEvent } from "../billing-events";

const HAS_DB = !!process.env.DATABASE_URL;
const FEATURE = "entrants.per_division.max";
const uniq = () => randomUUID().slice(0, 8);

async function makeUser(): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`sizepack-${uniq()}@test.local`}, 'Size Pack Owner', true) returning id`;
  return id;
}

async function makeComp(orgId: string): Promise<string> {
  const [{ id }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug)
    values (${orgId}, ${`Comp ${uniq()}`}, ${`comp-${uniq()}`}) returning id`;
  return id;
}

/** A completed size_pack checkout event as the webhook sees it — only the
 *  fields the size_pack branch reads. feature_key/delta_each default to the
 *  seeded catalog snapshot; the payment_intent id is the idempotency arbiter. */
function sizePackEvent(over: {
  targetOrgId: string;
  targetCompId: string;
  sizePackKey?: string;
  featureKey?: string | null;
  deltaEach?: number | null;
  paymentIntent?: string;
  paymentStatus?: string;
}): Stripe.Event {
  const md: Record<string, string> = {
    kind: "size_pack",
    size_pack_key: over.sizePackKey ?? "size_pack_32",
    target_org_id: over.targetOrgId,
    target_competition_id: over.targetCompId,
  };
  if (over.featureKey !== null) md.feature_key = over.featureKey ?? FEATURE;
  if (over.deltaEach !== null) md.delta_each = String(over.deltaEach ?? 32);
  return {
    id: `evt_${uniq()}`,
    type: "checkout.session.completed",
    data: {
      object: {
        id: `cs_${uniq()}`,
        payment_status: over.paymentStatus ?? "paid",
        payment_intent: over.paymentIntent ?? `pi_${uniq()}`,
        customer: null,
        currency: "usd",
        metadata: md,
      },
    },
  } as unknown as Stripe.Event;
}

let planBase: number;

beforeAll(async () => {
  if (!HAS_DB) return;
  const [row] = await sql<{ int_value: number | null }[]>`
    select int_value from plan_entitlements
     where plan_key = 'community' and feature_key = ${FEATURE}`;
  planBase = row?.int_value ?? 0;
});

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("size-pack fulfilment — a pack bought before sale ended, webhook → resolver", () => {
  it("a completed pack lifts ONLY the target comp's entrant cap by +32", async () => {
    const org = await createOrgForUser(await makeUser(), "SizePack Org");
    const comp = await makeComp(org.id);
    const otherComp = await makeComp(org.id);
    const walletId = await walletIdFor(org.id);
    expect(await getLimit(org.id, FEATURE, comp)).toBe(planBase);

    await processStripeEvent(sizePackEvent({ targetOrgId: org.id, targetCompId: comp }));

    // Only the bought comp is lifted; org-level and a sibling comp are NOT.
    expect(await getLimit(org.id, FEATURE, comp)).toBe(planBase + 32);
    expect(await getLimit(org.id, FEATURE)).toBe(planBase);
    expect(await getLimit(org.id, FEATURE, otherComp)).toBe(planBase);

    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from org_addons
       where wallet_id = ${walletId} and status = 'active'`;
    expect(n).toBe(1);
  });

  it("a replayed webhook (same payment_intent) is idempotent — one row, lifted once", async () => {
    const org = await createOrgForUser(await makeUser(), "SizePack Idem");
    const comp = await makeComp(org.id);
    const walletId = await walletIdFor(org.id);
    const intent = `pi_${uniq()}`;
    const event = sizePackEvent({ targetOrgId: org.id, targetCompId: comp, paymentIntent: intent });

    await processStripeEvent(event);
    await processStripeEvent(event);

    expect(await getLimit(org.id, FEATURE, comp)).toBe(planBase + 32);
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from org_addons where wallet_id = ${walletId}`;
    expect(n).toBe(1);
  });

  it("the grant reads the metadata snapshot, not the live catalog (snapshot-first)", async () => {
    const org = await createOrgForUser(await makeUser(), "SizePack Snapshot");
    const comp = await makeComp(org.id);

    // The catalog DRIFTS to 64 BEFORE the webhook fires, but the paid session's
    // metadata snapshot is still 32 (what the buyer actually paid for). The
    // grant must honour the snapshot, not re-derive from the live catalog —
    // else a webhook lagging an admin edit would grant the wrong amount. (A
    // post-grant edit can't test this: the org_addons row is frozen at insert,
    // so it stays +32 either way — that only re-proves the resolver, test #1.)
    await sql`update size_pack_catalog set delta_each = 64 where key = 'size_pack_32'`;
    try {
      await processStripeEvent(
        sizePackEvent({ targetOrgId: org.id, targetCompId: comp, deltaEach: 32 }),
      );
      // +32 (snapshot) — NOT +64 (live catalog). A grant that read the catalog
      // would lift by 64 here and fail this assertion.
      expect(await getLimit(org.id, FEATURE, comp)).toBe(planBase + 32);
    } finally {
      await sql`update size_pack_catalog set delta_each = 32 where key = 'size_pack_32'`;
    }
  });

  it("an unpaid session grants nothing", async () => {
    const org = await createOrgForUser(await makeUser(), "SizePack Unpaid");
    const comp = await makeComp(org.id);
    await processStripeEvent(
      sizePackEvent({ targetOrgId: org.id, targetCompId: comp, paymentStatus: "unpaid" }),
    );
    expect(await getLimit(org.id, FEATURE, comp)).toBe(planBase);
  });

  it("a 100%-promotion-code session ('no_payment_required') still lifts the cap", async () => {
    // The pack's checkout allowed promotion codes, so a coupon covering the whole price was reachable
    // in production. Such a session completes with
    // `payment_status: "no_payment_required"` — never `"paid"` — and it is
    // SETTLED, not unpaid. Gating on `"paid"` alone wrote no org_addons row
    // at all: the buyer redeemed a valid code and the cap never moved.
    const org = await createOrgForUser(await makeUser(), "SizePack Promo");
    const comp = await makeComp(org.id);
    const walletId = await walletIdFor(org.id);
    await processStripeEvent(
      sizePackEvent({
        targetOrgId: org.id,
        targetCompId: comp,
        paymentStatus: "no_payment_required",
      }),
    );
    expect(await getLimit(org.id, FEATURE, comp)).toBe(planBase + 32);
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from org_addons
       where wallet_id = ${walletId} and status = 'active'`;
    expect(n).toBe(1);
  });
});

describe.skipIf(!HAS_DB)("size-pack add-on — a paid pack that cannot be granted pages staff", () => {
  const RUN = `spa-${uniq()}`;
  const KIND = "staff_size_pack_grant_failed";
  /** A paid session whose metadata has no snapshot and names a size pack the catalog does not have: nothing can be granted. */
  const ungrantable = (targetOrgId: string, targetCompId: string) =>
    sizePackEvent({ targetOrgId, targetCompId, sizePackKey: "nope", featureKey: null, deltaEach: null });
  const sessionOf = (event: Stripe.Event): string => (event.data.object as { id: string }).id;

  beforeEach(() => {
    vi.mocked(sizePackGrantFailedAlertEmail).mockClear();
    vi.mocked(captureError).mockClear();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    if (!HAS_DB) return;
    await sql`delete from email_outbox where kind = ${KIND} and lower(recipient) like ${`staff-${RUN}-%`}`;
  });

  it("a paid size-pack session with no usable snapshot and no catalog entry queues one alert", async () => {
    const staff = `staff-${RUN}-${uniq()}@x.test`;
    vi.stubEnv("STAFF_ALERT_EMAIL", staff);
    const errors = vi.spyOn(log, "error");
    const org = await createOrgForUser(await makeUser(), "SizePack Ungranted");
    const comp = await makeComp(org.id);
    const event = ungrantable(org.id, comp);
    const sessionId = sessionOf(event);

    await processStripeEvent(event);

    expect(await getLimit(org.id, FEATURE, comp), "premise: nothing was granted").toBe(planBase);
    expect(await staffRows(KIND, "checkout_session", sessionId)).toEqual([
      { ref_id: sessionId, dedupe_key: sessionId, status: "queued", recipient: staff, subject: `Size pack purchase could not be granted: ${sessionId}` },
    ]);
    expect(sizePackGrantFailedAlertEmail, "what the alert says").toHaveBeenCalledWith({
      sessionId,
      targetOrgId: org.id,
      competitionId: comp,
      sizePackKey: "nope",
      reason: "no snapshot and no resolvable size_pack_key",
    });
    expect(staffAlertDrops(errors, vi.mocked(captureError)), "the alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });
  });

  it("a redelivered session pages once", async () => {
    const staff = `staff-${RUN}-${uniq()}@x.test`;
    vi.stubEnv("STAFF_ALERT_EMAIL", staff);
    const errors = vi.spyOn(log, "error");
    const org = await createOrgForUser(await makeUser(), "SizePack Redelivered");
    const comp = await makeComp(org.id);
    const event = ungrantable(org.id, comp);

    await processStripeEvent(event);
    await processStripeEvent(event); // Stripe's "at least once" redelivery

    expect(sizePackGrantFailedAlertEmail, "premise: both deliveries reached the alert").toHaveBeenCalledTimes(2);
    expect(await staffRows(KIND, "checkout_session", sessionOf(event))).toMatchObject([{ ref_id: sessionOf(event), status: "queued", recipient: staff }]);
    expect(staffAlertDrops(errors, vi.mocked(captureError)), "the redelivery was deduplicated, not dropped").toEqual({ logged: 0, issues: 0 });
  });
});
