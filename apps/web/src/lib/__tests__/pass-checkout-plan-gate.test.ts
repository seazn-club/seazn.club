// The pass-checkout route refuses a paid org — "Your plan already includes
// every Event Pass feature." It used to decide that from the raw
// `subscriptions.plan_key` column, which keeps saying 'pro' after a comp lapses
// or a subscription is cancelled. So a lapsed org was told its plan covered the
// pass when it no longer did, and was blocked from a purchase it was entitled to
// make. Task 21 then made the upgrade page render from `orgPlanKey`, which
// applies those read-time degradations — leaving a visible buy button that 400s.
//
// The route now judges eligibility through the same resolver as the page, so
// there is one answer to "is this org on a paid plan".
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, afterEach, beforeAll, beforeEach, describe, it, expect, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

const stripeMock = vi.hoisted(() => {
  const checkoutCreate = vi.fn().mockResolvedValue({ client_secret: "cs_secret_test" });
  // v17 gap #326: the MINT guard reads the session's line items back off
  // Stripe. Its suite lives in this file for the reason the second describe
  // below spells out — one capture/restore of the global `plans` price ids.
  const listLineItems = vi.fn();
  const retrieve = vi.fn();
  // The pass checkout retrieves the LIVE price before it opens a session (lib/pass-price-guard.ts): an in-sync fake answers by default.
  const priceRetrieve = vi.fn();
  const refundCreate = vi.fn().mockResolvedValue({ id: "re_test" });
  return {
    checkoutCreate,
    listLineItems,
    retrieve,
    priceRetrieve,
    refundCreate,
    stripe: {
      checkout: { sessions: { create: checkoutCreate, listLineItems, retrieve } },
      prices: { retrieve: priceRetrieve },
      refunds: { create: refundCreate },
      paymentMethods: { list: vi.fn().mockResolvedValue({ data: [] }) },
    },
  };
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));

// "The pass has no stored price" is modelled in THIS file's process, never in the database. The pass has one price row, shared by every
// suite that opens a pass checkout and run in parallel workers against the same database: writing NULL to it for the length of a test
// turned a neighbouring suite's checkout into a 503 (the larger rung's row, which these two tests used to null, is no longer sold and
// cannot stand in). So the one query that reads the sold pass's price answers "no price" while `noPassPrice.hidden` is set, and every
// other statement goes to the real client untouched. The 503 test shows the interposer is live: the same buyer 503s with it on and
// checks out with it off.
const noPassPrice = vi.hoisted(() => ({ hidden: false }));
vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  const sql = new Proxy(actual.sql, {
    apply(target, thisArg, args: unknown[]) {
      const [strings, ...values] = args as [TemplateStringsArray, ...unknown[]];
      const isPassPriceRead =
        noPassPrice.hidden &&
        Array.isArray(strings) &&
        values[0] === "event_pass" &&
        /select stripe_price_id_onetime as price_id from plans where key = \?/.test(strings.join("?").replace(/\s+/g, " "));
      return isPassPriceRead ? Promise.resolve([{ price_id: null }]) : Reflect.apply(target, thisArg, args);
    },
  });
  return { ...actual, sql };
});
afterEach(() => {
  noPassPrice.hidden = false;
});

// PARTIAL mock: lib/billing.ts and usecases/billing-events/ import a dozen other
// exports from this module and a full replacement breaks them. The rung
// mismatch alert is queued on the email outbox (phase 3 wave 5, kind
// `staff_pass_rung_mismatch`, once per Checkout Session) to this suite's own
// STAFF_ALERT_EMAIL, so the tests read its row (`staffRows`); its builder is a
// spy that calls through (what the alert says, and how many calls reached it),
// and Sentry's issue capture is observed (call-through) so a test can assert
// the writer dropped nothing.
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  return { ...actual, passRungMismatchAlertEmail: vi.fn(actual.passRungMismatchAlertEmail) };
});
vi.mock("@/lib/sentry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sentry")>();
  return { ...actual, captureError: vi.fn(actual.captureError) };
});

const authState = vi.hoisted(() => ({
  orgId: null as string | null,
  user: {
    id: "d0d0d0d0-0000-4000-8000-000000000009",
    display_name: "Gate Owner",
    email: "gate-owner@test.local",
    avatar_url: null,
    timezone: null as string | null,
    locale: null as string | null,
  },
}));
// The ONE export intercepted, and only while the flag is on: every other export
// stays REAL, so the mint-guard suite below still exercises the production
// `reconcilePassCheckout` / `passSessionRungMatchesPrice`. A full replacement
// would make that whole describe vacuous.
const billingState = vi.hoisted(() => ({ refusalReadThrows: false }));
vi.mock("@/lib/billing", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/billing")>();
  return {
    ...actual,
    competitionHasRefusedPassPayment: async (competitionId: string) => {
      if (billingState.refusalReadThrows) {
        throw new Error('relation "pass_mint_refusals" does not exist');
      }
      return actual.competitionHasRefusedPassPayment(competitionId);
    },
  };
});

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getActiveOrgId: vi.fn(async () => authState.orgId),
  requireOrgRole: vi.fn(async () => ({ user: authState.user, role: "owner" as const })),
}));

import { sql } from "@/lib/db";
import { POST as passCheckoutPOST } from "@/app/api/billing/pass-checkout/route";
import { maybeAlertPassRungMismatch, reconcilePassCheckout } from "@/lib/billing";
import { passCheckoutErrorKey } from "@/lib/pass-ladder";
import { fetchPassCheckoutClientSecret } from "@/lib/billing-checkout-client";
import { orgPlanKey, PASS_END_GRACE_DAYS } from "@/lib/entitlements";
import { passBeatsPlan, passExceedsPlan, type EntitlementRow } from "@/lib/pass-vs-plan";
import { passGrantsByRung, planFiniteInt } from "./_plan-catalogue";
import { retrieveInSyncPassPrice } from "./_pass-price-fixture";
import { processStripeEvent } from "@/server/usecases/billing-events";
import { balance, walletIdFor } from "@/lib/credits";
import type { PassKey } from "@/lib/currency";
import { passRungMismatchAlertEmail } from "@/lib/email";
import { captureError } from "@/lib/sentry";
import { log } from "@/server/logger";
import { staffAlertDrops, staffRows } from "@/server/usecases/__tests__/_money-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;

/** What each rung's purchase grants, read from the catalogue (`passGrantsByRung`): never typed, never the code under test. */
let GRANT = {} as Record<PassKey, number>;
beforeAll(async () => {
  if (HAS_DB) GRANT = await passGrantsByRung(sql);
});
const KIND = "staff_pass_rung_mismatch";
const RUN = `prm-${randomUUID().slice(0, 8)}`;
const alertMock = vi.mocked(passRungMismatchAlertEmail);
/** The sender's subject, typed from its source. */
const rungSubject = (sessionId: string) => `Event Pass NOT granted — price/rung mismatch: ${sessionId}`;

async function seedOrgWithComp(): Promise<{ orgId: string; compId: string }> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug)
    values (${"Gate Org " + suffix}, ${"gate-org-" + suffix}) returning id`;
  const [{ id: compId }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug)
    values (${orgId}, ${"Gate Cup " + suffix}, ${"gate-cup-" + suffix}) returning id`;
  return { orgId, compId };
}

/** `seedOrgWithComp` plus the `subscriptions` row every org gets at creation,
 *  on the free plan — an org that is genuinely eligible to buy a pass, with
 *  `authState` already pointed at it. Module-scope (it was local to the #301
 *  describe) so the #353 suite below buys from the same fixture: a refusal is
 *  only meaningful against an org that could otherwise have bought. */
async function seedCommunityOrgWithComp(): Promise<{ orgId: string; compId: string }> {
  const { orgId, compId } = await seedOrgWithComp();
  await sql`with _owner as (
    insert into users (email, display_name, email_verified)
    values ('seedowner-' || gen_random_uuid() || '@test.local', 'Seed Owner', true)
    returning id
  ),
  _seed_sub as (
    insert into subscriptions (owner_user_id, plan_key, status, currency)
    select coalesce(o.created_by, (select id from _owner)), 'community', 'active', 'usd' from organizations o where o.id = ${orgId}
    returning id
  )
  update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
  authState.orgId = orgId;
  return { orgId, compId };
}

const req = (competitionId: string, body?: Record<string, unknown>) =>
  new Request("http://test.local/api/billing/pass-checkout", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ competition_id: competitionId, ...body }),
  });

// `plans` is global; the route 503s without a one-time price id. Capture and
// restore it — the shared dev DB is the same database, and leaving a stub here
// breaks local Event Pass checkout for everyone (see billing-pass-duplicate).
let priorOnetime: string | null = null;
let captured = false;
// v17 #294: the retired larger rung's one-time price is a SECOND global row this file stubs (its `plans` row stays until the
// contract migration, and the mint guard reads it for a session opened before the change), and it needs the same capture/restore
// discipline.
let priorOnetimeL: string | null = null;
let capturedL = false;
// A THIRD global row, for the one test that needs a price some OTHER plan holds (a plan that is not a pass rung at all): the mint guard
// must accept the retired rung's stored price and no other plan's.
const OTHER_PLAN = "enterprise";
let priorOnetimeOther: string | null = null;
let capturedOther = false;

afterAll(async () => {
  if (!HAS_DB) return;
  await sql`delete from email_outbox where kind = ${KIND} and lower(recipient) like ${`staff-${RUN}-%`}`;
  if (captured) {
    await sql`update plans set stripe_price_id_onetime = ${priorOnetime}
              where key = 'event_pass'`;
  }
  if (capturedL) {
    await sql`update plans set stripe_price_id_onetime = ${priorOnetimeL}
              where key = 'event_pass_l'`;
  }
  if (capturedOther) {
    await sql`update plans set stripe_price_id_onetime = ${priorOnetimeOther}
              where key = ${OTHER_PLAN}`;
  }
});

beforeEach(() => {
  stripeMock.checkoutCreate.mockClear();
  stripeMock.listLineItems.mockClear();
  stripeMock.retrieve.mockClear();
  stripeMock.priceRetrieve.mockReset().mockImplementation(retrieveInSyncPassPrice);
  stripeMock.refundCreate.mockClear();
  alertMock.mockClear();
  vi.mocked(captureError).mockClear();
  billingState.refusalReadThrows = false;
});

/** Stub the pass's one-time price id, capturing the real one first. `price_test_pass`
 *  is the literal the sibling pass-checkout suites use too, so a concurrent
 *  worker writing the same global row writes the same value. (An environment where
 *  `stripe:sync` has not written the price is modelled by `noPassPrice`, never by a write.) */
const givePrice = async (priceId = "price_test_pass") => {
  if (!captured) {
    const [prior] = await sql<{ id: string | null }[]>`
      select stripe_price_id_onetime as id from plans where key = 'event_pass'`;
    priorOnetime = prior?.id ?? null;
    captured = true;
  }
  await sql`update plans set stripe_price_id_onetime = ${priceId}
            where key = 'event_pass'`;
};

/** Same for the retired larger rung (v17 #294). `null` models an environment where its price was never written. */
const giveLPrice = async (priceId: string | null) => {
  if (!capturedL) {
    const [prior] = await sql<{ id: string | null }[]>`
      select stripe_price_id_onetime as id from plans where key = 'event_pass_l'`;
    priorOnetimeL = prior?.id ?? null;
    capturedL = true;
  }
  await sql`update plans set stripe_price_id_onetime = ${priceId}
            where key = 'event_pass_l'`;
};

/** Stub a one-time price id onto a plan that is NOT a pass rung, capturing the real one first (see OTHER_PLAN). */
const giveOtherPlanPrice = async (priceId: string | null) => {
  if (!capturedOther) {
    const [prior] = await sql<{ id: string | null }[]>`
      select stripe_price_id_onetime as id from plans where key = ${OTHER_PLAN}`;
    priorOnetimeOther = prior?.id ?? null;
    capturedOther = true;
  }
  const rows = await sql`update plans set stripe_price_id_onetime = ${priceId} where key = ${OTHER_PLAN} returning key`;
  expect(rows.length, `premise: the ${OTHER_PLAN} plans row exists`).toBe(1);
};

describe.skipIf(!HAS_DB)("pass-checkout eligibility uses the resolver, not raw plan_key", () => {

  /** A temporary `plans` row that COVERS the rung: it carries a copy of the rung's rows for exactly the keys where the rung beats Pro
   *  (the keys the one-rung pass added over Pro: divisions, courts at once, own-channel streaming, AI credits, and since V577 §3 the
   *  card fee in basis points, the pass's 2.5% under Pro's 3%; `registration.fee_bps` is lower-is-better). `passBeatsPlan`
   *  compares only keys present on both sides, so a plan holding those keys at the rung's own values leaves nothing for the rung to
   *  add. Deliberately NOT a copy of every row: the streaming suites scan `streaming.overlay`, `.relay` and `.credits.monthly` raw
   *  across all plans, and a worker running them in parallel would see a stray row. The refusal witness, now that no seeded paid plan
   *  covers the one-rung pass. Torn down in `finally` (subscriptions repointed first), never left for a sweep to see. */
  const withCoveringPlan = async (passKey: string, run: (planKey: string) => Promise<void>): Promise<void> => {
    const key = `tmp_cover_${randomUUID().slice(0, 8)}`;
    await sql`insert into plans (key, name) values (${key}, ${"Temp " + key})`;
    try {
      const rowsOf = (plan: string) =>
        sql<EntitlementRow[]>`select feature_key, bool_value, int_value from plan_entitlements where plan_key = ${plan}`;
      const proRows = await rowsOf("pro");
      const beating = (await rowsOf(passKey)).filter((r) => passBeatsPlan([r], proRows)).map((r) => r.feature_key);
      expect(
        beating.sort(),
        "premise: the keys where the pass beats Pro are the five the one-rung pass added",
      ).toEqual([
        "ai.credits.monthly",
        "divisions.per_competition.max",
        "registration.fee_bps",
        "streaming.courts_at_once.max",
        "streaming.own_channel_free",
      ]);
      const copied = await sql`
        insert into plan_entitlements (plan_key, feature_key, bool_value, int_value)
        select ${key}, feature_key, bool_value, int_value from plan_entitlements
         where plan_key = ${passKey} and feature_key in ${sql(beating)}`;
      expect(copied.count, "every beating key was copied").toBe(beating.length);
      await run(key);
    } finally {
      await sql`update subscriptions set plan_key = 'community' where plan_key = ${key}`;
      await sql`delete from plan_entitlements where plan_key = ${key}`;
      await sql`delete from plans where key = ${key}`;
    }
  };

  it("lets an org whose COMP HAS LAPSED buy a pass, though plan_key still says a plan that covers it", async () => {
    // The raw `subscriptions.plan_key` keeps naming the covering plan after the comp lapses, and that plan really does cover the pass,
    // so a route that read the raw key would REFUSE. The resolver (`orgPlanKey`) degrades the org to community, which may buy. (Pro
    // can no longer carry this guard: the one-rung pass beats Pro, so a raw 'pro' read would also answer 200.)
    await withCoveringPlan("event_pass", async (planKey) => {
      const { orgId, compId } = await seedOrgWithComp();
      await givePrice();
      // `comped_until` is in the past, so the resolver degrades the org to community.
      await sql`with _owner as (
        insert into users (email, display_name, email_verified)
        values ('seedowner-' || gen_random_uuid() || '@test.local', 'Seed Owner', true)
        returning id
      ),
      _seed_sub as (
        insert into subscriptions (owner_user_id, plan_key, status, currency, comped_until)
        select coalesce(o.created_by, (select id from _owner)), ${planKey}, 'active', 'usd', now() - interval '1 day' from organizations o where o.id = ${orgId}
        returning id
      )
      update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
      authState.orgId = orgId;

      // Both halves of the premise, so the 200 below can only come from the resolver: the raw key refuses, the resolved plan allows.
      const [{ raw }] = await sql<{ raw: string }[]>`
        select s.plan_key as raw from subscriptions s join organizations o on o.subscription_id = s.id where o.id = ${orgId}`;
      expect(raw, "premise: the raw column still names the covering plan").toBe(planKey);
      expect(await passExceedsPlan("event_pass", raw), "premise: the raw plan covers the pass, so a raw read would refuse").toBe(false);
      expect(await orgPlanKey(orgId), "premise: the resolver degrades the lapsed comp to community").toBe("community");
      expect(await passExceedsPlan("event_pass", "community"), "premise: community may buy").toBe(true);

      const res = await passCheckoutPOST(req(compId));
      expect(res.status).toBe(200);
      expect(stripeMock.checkoutCreate).toHaveBeenCalledTimes(1);
    });
  });

  it("still refuses an org on a genuinely live paid plan that covers the pass", async () => {
    await withCoveringPlan("event_pass", async (planKey) => {
      const { orgId, compId } = await seedOrgWithComp();
      await givePrice();
      await sql`with _owner as (
        insert into users (email, display_name, email_verified)
        values ('seedowner-' || gen_random_uuid() || '@test.local', 'Seed Owner', true)
        returning id
      ),
      _seed_sub as (
        insert into subscriptions (owner_user_id, plan_key, status, currency)
        select coalesce(o.created_by, (select id from _owner)), ${planKey}, 'active', 'usd' from organizations o where o.id = ${orgId}
        returning id
      )
      update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
      authState.orgId = orgId;

      const res = await passCheckoutPOST(req(compId));
      expect(res.status).toBe(400);
      expect(stripeMock.checkoutCreate).not.toHaveBeenCalled();
    });
  });

  // v17 gap #327 — the refusal above is now about COVERAGE, not about being
  // paid. Pro holds fewer divisions and courts than the pass, so a Pro organiser
  // running a larger event has something real to buy and used to be refused it
  // while being told their plan covered it.
  const seedPaid = async (orgId: string, planKey: string) => {
    await sql`with _owner as (
      insert into users (email, display_name, email_verified)
      values ('seedowner-' || gen_random_uuid() || '@test.local', 'Seed Owner', true)
      returning id
    ),
    _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency)
      select coalesce(o.created_by, (select id from _owner)), ${planKey}, 'active', 'usd' from organizations o where o.id = ${orgId}
      returning id
    )
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
  };

  it("sells a PRO org the pass exactly when the pass beats the plan, and the one-rung pass does (design 2026-12-06 section 4)", async () => {
    // The pair that makes the rule a rule rather than a special case. The expectation is the catalogue's, read from the
    // real rows (never typed): the pass is behind Pro on nothing and ahead of it on divisions (25 against 15), courts at once,
    // own-channel streaming and AI credits, so the gate that refused this org when the pass was the smaller rung now opens. The
    // refusal side of the rule is the covering plan above.
    const rowsOf = (plan: string) =>
      sql<EntitlementRow[]>`select feature_key, bool_value, int_value from plan_entitlements where plan_key = ${plan}`;
    const [passRows, proRows] = [await rowsOf("event_pass"), await rowsOf("pro")];
    expect(passRows.length, "anti-vacuity: both rungs have rows").toBeGreaterThan(10);
    expect(proRows.length).toBeGreaterThan(10);
    const beats = passBeatsPlan(passRows, proRows);
    // An independent witness of why, so a catalogue edit that closes the gap reds here rather than flipping the expectation.
    expect(
      await planFiniteInt(sql, "event_pass", "divisions.per_competition.max"),
      "premise: the pass allows more divisions than Pro",
    ).toBeGreaterThan(await planFiniteInt(sql, "pro", "divisions.per_competition.max"));
    expect(beats, "premise: the one-rung pass beats Pro on at least one key").toBe(true);

    const { orgId, compId } = await seedOrgWithComp();
    await givePrice();
    await seedPaid(orgId, "pro");
    authState.orgId = orgId;

    const res = await passCheckoutPOST(req(compId, { pass_key: "event_pass" }));
    expect(res.status).toBe(beats ? 200 : 400);
    expect(stripeMock.checkoutCreate).toHaveBeenCalledTimes(beats ? 1 : 0);
  });

  it("refuses ENTERPRISE the pass — that plan really is a superset", async () => {
    // Enterprise carries no entrant ceiling at all, so the pass adds nothing to it. This
    // is what stops #327 from becoming "paid orgs may buy passes": the gate is
    // computed from plan_entitlements, one plan at a time.
    const { orgId, compId } = await seedOrgWithComp();
    await givePrice();
    await seedPaid(orgId, "enterprise");
    authState.orgId = orgId;

    const res = await passCheckoutPOST(req(compId, { pass_key: "event_pass" }));
    expect(res.status).toBe(400);
    expect(stripeMock.checkoutCreate).not.toHaveBeenCalled();
  });

  it("still lets a plain community org buy", async () => {
    const { orgId, compId } = await seedOrgWithComp();
    await givePrice();
    await sql`with _owner as (
      insert into users (email, display_name, email_verified)
      values ('seedowner-' || gen_random_uuid() || '@test.local', 'Seed Owner', true)
      returning id
    ),
    _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency)
      select coalesce(o.created_by, (select id from _owner)), 'community', 'active', 'usd' from organizations o where o.id = ${orgId}
      returning id
    )
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
    authState.orgId = orgId;

    const res = await passCheckoutPOST(req(compId));
    expect(res.status).toBe(200);
  });
});

// v17 #294 — the route must buy the rung the caller ASKED for, and it sells exactly one. The price AND the `pass_key` in the session
// metadata move together: had either half been widened without the other, the buyer would be charged one price and entitled to
// another's caps. A body that names the retired larger rung is refused before any Stripe call.
//
// Lives in this file rather than its own so it shares ONE capture/restore of the global `plans` price ids: vitest runs files in
// parallel workers, and a second file stubbing the same rows races this one.
describe.skipIf(!HAS_DB)("pass-checkout buys the rung it was asked for, and refuses a rung that is not sold (v17 #294)", () => {
  /** A community org with a competition, eligible to buy the pass. The
   *  subscription's `currency` is not decoration: without it preferredCurrency
   *  falls through to next/headers `cookies()`, which throws outside a request
   *  scope and 500s the route. */
  const seedBuyer = async () => {
    const { orgId, compId } = await seedOrgWithComp();
    await sql`with _owner as (
      insert into users (email, display_name, email_verified)
      values ('rungowner-' || gen_random_uuid() || '@test.local', 'Rung Owner', true)
      returning id
    ),
    _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency)
      select coalesce(o.created_by, (select id from _owner)), 'community', 'active', 'usd'
        from organizations o where o.id = ${orgId}
      returning id
    )
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
    authState.orgId = orgId;
    // The pass priced, and the retired rung's row stubbed with a DISTINCT id — identical stubs would pass against a lookup that read
    // the wrong row and prove nothing.
    await givePrice();
    await giveLPrice("price_test_pass_l");
    return { orgId, compId };
  };

  const createdParams = (n = 0) =>
    stripeMock.checkoutCreate.mock.calls[n]![0] as Stripe.Checkout.SessionCreateParams;

  it("defaults to the pass when the body names no rung (every pre-#294 client)", async () => {
    const { compId } = await seedBuyer();

    expect((await passCheckoutPOST(req(compId))).status).toBe(200);
    expect(createdParams().line_items).toEqual([{ price: "price_test_pass", quantity: 1 }]);
    expect(createdParams().metadata).toMatchObject({ pass_key: "event_pass" });
  });

  it("buys the pass off its own price id and stamps it into the metadata", async () => {
    const { orgId, compId } = await seedBuyer();

    expect((await passCheckoutPOST(req(compId, { pass_key: "event_pass" }))).status).toBe(200);
    // Price and metadata must move TOGETHER, and the price is the pass's, not the retired rung's stub.
    expect(createdParams().line_items).toEqual([{ price: "price_test_pass", quantity: 1 }]);
    expect(createdParams().metadata).toEqual({
      org_id: orgId,
      competition_id: compId,
      pass_key: "event_pass",
      // The deployment's tag (lib/stripe-env.ts; its value is pinned in stripe-env.test.ts).
      seazn_env: expect.any(String),
    });
    // The buyer's invoice names the pass.
    expect(createdParams().invoice_creation?.invoice_data?.description).toMatch(/^Event Pass — /);
  });

  it("503s when the pass's price has not reached this environment yet", async () => {
    const { compId } = await seedBuyer();
    // stripe:sync has not been run here, so the pass has no one-time price id. Falling back to another row's would charge the
    // wrong price.
    noPassPrice.hidden = true;

    expect((await passCheckoutPOST(req(compId, { pass_key: "event_pass" }))).status).toBe(503);
    expect(stripeMock.checkoutCreate).not.toHaveBeenCalled();
    // The price guard is the LAST gate before the session (batch A gate M5; the other eight refusals are swept in
    // pass-checkout-price-guard.test.ts): a rung with no price id never asks Stripe for one.
    expect(stripeMock.priceRetrieve, "the no-price refusal came before the guard: Stripe was never asked for a price").not.toHaveBeenCalled();

    // The positive pair, and the sequence: once the sync has run, the same buyer reaches the guard, which reads the price exactly once.
    // Without it the "never asked" line above would pass for a spy that cannot see a read.
    noPassPrice.hidden = false;
    await givePrice();
    const afterSync = await passCheckoutPOST(req(compId, { pass_key: "event_pass" }));
    expect(afterSync.status, "control: with a price id the checkout proceeds").toBe(200);
    expect(stripeMock.priceRetrieve).toHaveBeenCalledTimes(1);
    expect(stripeMock.priceRetrieve).toHaveBeenCalledWith("price_test_pass", { expand: ["currency_options"] });
    expect(stripeMock.checkoutCreate).toHaveBeenCalledTimes(1);
  });

  it("rejects a rung that is not a pass key at all", async () => {
    const { compId } = await seedBuyer();

    for (const bogus of ["event_pass_xl", "pro", ""]) {
      const res = await passCheckoutPOST(req(compId, { pass_key: bogus }));
      expect(res.status, `pass_key=${JSON.stringify(bogus)} must not be accepted`).toBe(400);
    }
    expect(stripeMock.checkoutCreate).not.toHaveBeenCalled();
  });

  it("refuses the retired larger rung with a 400 before any Stripe call, though its price row is still stubbed", async () => {
    // A link or a script written before the larger pass stopped being sold still posts its key. The route validates the key against
    // the rungs that are sold, so nothing is opened or charged. Its `plans` row (and the price stub on it) stays until the contract
    // migration, so the refusal below can only be the key's: with the price present, the old route would have sold it.
    const { compId } = await seedBuyer();
    const retired = "event_pass_l";
    const [row] = await sql<{ price_id: string | null }[]>`select stripe_price_id_onetime as price_id from plans where key = ${retired}`;
    expect(row?.price_id, "premise: the retired rung's price row is stubbed, so only the key can refuse it").toBe("price_test_pass_l");

    const res = await passCheckoutPOST(req(compId, { pass_key: retired }));
    expect(res.status).toBe(400);
    expect(stripeMock.checkoutCreate).not.toHaveBeenCalled();
    expect(stripeMock.priceRetrieve).not.toHaveBeenCalled();
    // The positive pair: the same buyer, asking for the pass, is sold it.
    expect((await passCheckoutPOST(req(compId, { pass_key: "event_pass" }))).status).toBe(200);
    expect(stripeMock.checkoutCreate).toHaveBeenCalledTimes(1);
  });
});


// v17 gap #326 — the MINT guard. The suite above proves the checkout ROUTE
// builds a session whose price and metadata agree. Nothing checked it again
// after the sale: both mint paths (reconcilePassCheckout and the webhook) took
// the rung from `session.metadata.pass_key` and never compared it against the
// price the buyer was actually charged. A desync — a stale `stripe:sync`, a
// price id edited in the Dashboard, a future third rung wired to the wrong
// lookup key — therefore produced a customer who paid $29 and held the $59 rung
// (or the reverse) with no error, no failing test and nothing in the data to
// find it by afterwards. The two witnesses that DO catch it
// (e2e/event-pass.spec.ts and pass-checkout.live.test.ts) are both opt-in and
// neither runs in CI, and both look only BEFORE the sale.
//
// Lives in THIS file for the same reason the rung suite does: it stubs the
// global `plans.stripe_price_id_onetime` rows, and vitest runs files in
// parallel workers, so a second file stubbing them races this one.
describe.skipIf(!HAS_DB)("Event Pass mint refuses a rung/price desync (v17 gap #326)", () => {
  /** A community org + competition + the `subscriptions` row every org gets at
   *  creation (lib/auth.ts). A raw `insert into organizations` does not make
   *  one, and the wallet the pass credit lands in is that row. */
  const seedMintBuyer = async (): Promise<{ orgId: string; compId: string }> => {
    const { orgId, compId } = await seedOrgWithComp();
    await sql`with _owner as (
      insert into users (email, display_name, email_verified)
      values ('mintowner-' || gen_random_uuid() || '@test.local', 'Mint Owner', true)
      returning id
    ),
    _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency)
      select coalesce(o.created_by, (select id from _owner)), 'community', 'active', 'usd'
        from organizations o where o.id = ${orgId}
      returning id
    )
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
    return { orgId, compId };
  };

  /** A PAID pass session as either mint path sees it. `id` is load-bearing here
   *  (unlike the older pass fixtures): the guard reads the line items back BY
   *  session id. `customer: null` keeps linkStripeCustomer out of the way —
   *  this suite is about what is minted, not the money trace.
   *
   *  `passKey` is a raw string, not `PassKey`: two tests below feed the gate a
   *  rung it does NOT recognise, which is the whole point of them. */
  const paidSession = (
    orgId: string,
    compId: string,
    passKey: string,
    over?: { lineItems?: Stripe.LineItem[] },
  ): Stripe.Checkout.Session =>
    ({
      id: "cs_mint_" + randomUUID().slice(0, 8),
      metadata: { org_id: orgId, competition_id: compId, pass_key: passKey },
      payment_status: "paid",
      payment_intent: "pi_mint_" + randomUUID().slice(0, 8),
      customer: null,
      currency: "usd",
      ...(over?.lineItems ? { line_items: { data: over.lineItems } } : {}),
    }) as unknown as Stripe.Checkout.Session;

  const passEvent = (session: Stripe.Checkout.Session) =>
    ({ type: "checkout.session.completed", data: { object: session } }) as unknown as Stripe.Event;

  const lineItem = (priceId: string, lookupKey?: string) =>
    ({ price: { id: priceId, lookup_key: lookupKey ?? null } }) as unknown as Stripe.LineItem;

  /** What Stripe reports the session was actually BUILT ON, for the FETCHING
   *  path (the webhook, whose session comes off an event payload). */
  const builtOn = (priceId: string, lookupKey?: string) =>
    stripeMock.listLineItems.mockResolvedValue({ data: [lineItem(priceId, lookupKey)] });

  const passKeyHeld = async (compId: string): Promise<string | null> => {
    const [row] = await sql<{ pass_key: string }[]>`
      select pass_key from competition_passes where competition_id = ${compId}`;
    return row?.pass_key ?? null;
  };

  const refusalFor = async (compId: string) => {
    const [row] = await sql<
      {
        stripe_ref: string;
        session_id: string;
        pass_key: string;
        reason: string;
        expected_price_id: string | null;
        actual_price_id: string | null;
      }[]
    >`select stripe_ref, session_id, pass_key, reason, expected_price_id, actual_price_id
        from pass_mint_refusals where competition_id = ${compId}`;
    return row ?? null;
  };

  /** The pass priced, and the retired larger rung's row stubbed with a DISTINCT id — identical stubs would let a guard that
   *  compares nothing look correct. A session built on the retired rung's price is the desync generator below, and the legacy
   *  session of the tests that follow it. */
  const priceBothRungs = async () => {
    await givePrice(); // event_pass -> 'price_test_pass'
    await giveLPrice("price_test_pass_l");
  };

  // STAFF_ALERT_EMAIL is the first thing the staff-alert writer checks, so it
  // must be SET for the alert assertions to mean anything — to this test's own
  // address (CI sets none, and the database is shared) — and restored
  // afterwards, because it is process-wide.
  let staff = "";
  const withAlertAddress = () => {
    staff = `staff-${RUN}-${randomUUID().slice(0, 8)}@x.test`;
    vi.stubEnv("STAFF_ALERT_EMAIL", staff);
  };
  const restoreAlertAddress = () => {
    vi.unstubAllEnvs();
  };

  it("reconcile MINTS when the price paid IS the rung's own price", async () => {
    // The positive discriminator this whole describe rests on: without it, a
    // guard that refused every purchase outright would pass every other test
    // here. It also pins the SILENCE — no console.error, no staff alert, no
    // refusal row — because "did not mint" and "minted quietly" are the two
    // outcomes the negative tests must be told apart from.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    withAlertAddress();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const session = paidSession(orgId, compId, "event_pass", {
        lineItems: [lineItem("price_test_pass")],
      });
      stripeMock.retrieve.mockResolvedValue(session);

      expect(await reconcilePassCheckout(orgId, session.id)).toBe(true);
      expect(await passKeyHeld(compId)).toBe("event_pass");
      expect(await balance(await walletIdFor(orgId))).toBe(GRANT.event_pass);
      expect(await refusalFor(compId)).toBeNull();
      expect(alertMock).not.toHaveBeenCalled();
      expect(await staffRows(KIND, "checkout_session", session.id), "a mint pages nobody").toHaveLength(0);
      expect(errors).not.toHaveBeenCalled();
    } finally {
      errors.mockRestore();
      restoreAlertAddress();
    }
  });

  // ── the grant is read from the catalogue ───────────────────────────────────
  //
  // The credit top-up is one-time and stays in the wallet. Every number below is READ from the declaration (the rung's catalogue row),
  // never typed here, so a repricing moves the test with the declaration instead of leaving it asserting yesterday's figure.
  it("credits the pass its catalogue grant", async () => {
    expect(GRANT.event_pass, "premise: the pass has a grant to credit").toBeGreaterThan(0);
    await priceBothRungs();

    // The DELTA is read against the wallet's own opening balance: asserting a total would pass on a wallet that was already warm.
    const m = await seedMintBuyer();
    const mWallet = await walletIdFor(m.orgId);
    const mBefore = await balance(mWallet);
    const mSession = paidSession(m.orgId, m.compId, "event_pass", {
      lineItems: [lineItem("price_test_pass")],
    });
    stripeMock.retrieve.mockResolvedValue(mSession);
    expect(await reconcilePassCheckout(m.orgId, mSession.id)).toBe(true);
    expect((await balance(mWallet)) - mBefore).toBe(GRANT.event_pass);
  });

  // ── a session opened for the retired larger rung, before the change ────────
  //
  // The larger pass stopped being sold, but a Checkout Session opened for it before the deploy can be paid after it. Its metadata
  // names `event_pass_l` and its price is that rung's own. It is fulfilled as the one pass (which lifts a competition at least as far
  // on every key, swept in pass-sellability.test.ts), because refusing a paid session strands a customer who did nothing wrong.
  // The guard still refuses anything it cannot tie to a price the product sold.
  describe("a session opened for the retired larger rung", () => {
    it("reconcile mints the one pass, quietly, when the session was built on that rung's own price", async () => {
      const { orgId, compId } = await seedMintBuyer();
      await priceBothRungs();
      withAlertAddress();
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const session = paidSession(orgId, compId, "event_pass_l", { lineItems: [lineItem("price_test_pass_l")] });
        stripeMock.retrieve.mockResolvedValue(session);

        expect(await reconcilePassCheckout(orgId, session.id)).toBe(true);
        expect(await passKeyHeld(compId), "filed as the pass that is sold").toBe("event_pass");
        expect(await balance(await walletIdFor(orgId)), "credited that pass's catalogue grant").toBe(GRANT.event_pass);
        expect(await refusalFor(compId)).toBeNull();
        expect(alertMock).not.toHaveBeenCalled();
        expect(errors).not.toHaveBeenCalled();
      } finally {
        errors.mockRestore();
        restoreAlertAddress();
      }
    });

    it("the webhook mints the same session the same way, and a redelivery grants once", async () => {
      const { orgId, compId } = await seedMintBuyer();
      await priceBothRungs();
      const wallet = await walletIdFor(orgId);
      const session = paidSession(orgId, compId, "event_pass_l");
      builtOn("price_test_pass_l");

      await processStripeEvent(passEvent(session));
      expect(await passKeyHeld(compId)).toBe("event_pass");
      expect(await balance(wallet)).toBe(GRANT.event_pass);
      expect(await refusalFor(compId)).toBeNull();
      // Both directions: the same payment again adds nothing, and the sale is still there.
      await processStripeEvent(passEvent(session));
      expect(await balance(wallet)).toBe(GRANT.event_pass);
      expect(await passKeyHeld(compId)).toBe("event_pass");
    });

    it("mints the pass when the old checkout stamped the larger rung on the pass's own price", async () => {
      // The desync the old guard refused: the old route resolved the pass's price while stamping the larger rung. The buyer paid the
      // pass's price and is given the pass, which is exactly what they paid for.
      const { orgId, compId } = await seedMintBuyer();
      await priceBothRungs();
      const session = paidSession(orgId, compId, "event_pass_l", { lineItems: [lineItem("price_test_pass")] });
      stripeMock.retrieve.mockResolvedValue(session);

      expect(await reconcilePassCheckout(orgId, session.id)).toBe(true);
      expect(await passKeyHeld(compId)).toBe("event_pass");
      expect(await refusalFor(compId)).toBeNull();
    });

    it("still refuses it on a price that is neither rung's, and records what it saw", async () => {
      const { orgId, compId } = await seedMintBuyer();
      await priceBothRungs();
      withAlertAddress();
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const session = paidSession(orgId, compId, "event_pass_l", { lineItems: [lineItem("price_from_somewhere_else")] });
        stripeMock.retrieve.mockResolvedValue(session);

        expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
        expect(await passKeyHeld(compId)).toBeNull();
        expect(await balance(await walletIdFor(orgId))).toBe(0);
        expect(await refusalFor(compId)).toMatchObject({
          reason: "price_mismatch",
          expected_price_id: "price_test_pass",
          actual_price_id: "price_from_somewhere_else",
        });
      } finally {
        errors.mockRestore();
        restoreAlertAddress();
      }
    });

    it("accepts the retired RUNG's stored price and no other plan's: a claim that is not the retired rung, on a price some other plan holds, is refused", async () => {
      // The acceptance is keyed on the retired pass key the session NAMES. A looser guard, one that looked up whatever the claim says
      // (or accepted any claim on the retired price), would let a session through that names no rung we ever sold. The claim here is
      // a plan key that is no pass at all, and the price is the one that plan holds in `plans`, so only the claim's kind can refuse it.
      const { orgId, compId } = await seedMintBuyer();
      await priceBothRungs();
      await giveOtherPlanPrice("price_test_other_plan");
      withAlertAddress();
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const session = paidSession(orgId, compId, OTHER_PLAN, { lineItems: [lineItem("price_test_other_plan")] });
        stripeMock.retrieve.mockResolvedValue(session);

        expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
        expect(await passKeyHeld(compId)).toBeNull();
        expect(await balance(await walletIdFor(orgId))).toBe(0);
        expect(await refusalFor(compId)).toMatchObject({
          reason: "price_mismatch",
          expected_price_id: "price_test_pass",
          actual_price_id: "price_test_other_plan",
        });

        // The positive pair, on the same price table: the retired rung's own claim on its own price still mints.
        const legacy = await seedMintBuyer();
        const ok = paidSession(legacy.orgId, legacy.compId, "event_pass_l", { lineItems: [lineItem("price_test_pass_l")] });
        stripeMock.retrieve.mockResolvedValue(ok);
        expect(await reconcilePassCheckout(legacy.orgId, ok.id)).toBe(true);
        expect(await passKeyHeld(legacy.compId)).toBe("event_pass");
      } finally {
        errors.mockRestore();
        restoreAlertAddress();
        await giveOtherPlanPrice(priorOnetimeOther);
      }
    });

    it("refuses it when the retired rung has no price on record to tie the session to", async () => {
      // The empty case of the acceptance: with nothing written on the retired rung's row there is no price to compare, so the
      // claim cannot be verified against anything and the session is refused for a human to resolve rather than guessed at.
      const { orgId, compId } = await seedMintBuyer();
      await priceBothRungs();
      await giveLPrice(null);
      withAlertAddress();
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const session = paidSession(orgId, compId, "event_pass_l", { lineItems: [lineItem("price_test_pass_l")] });
        stripeMock.retrieve.mockResolvedValue(session);

        expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
        expect(await passKeyHeld(compId)).toBeNull();
        expect(await refusalFor(compId)).toMatchObject({ reason: "price_mismatch", actual_price_id: "price_test_pass_l" });
      } finally {
        errors.mockRestore();
        restoreAlertAddress();
        await giveLPrice("price_test_pass_l");
      }
    });
  });

  // Idempotency in BOTH directions. `if (already) return` has shipped here
  // before as a guard that also swallowed a legitimate new arrival, so the
  // absence of a double grant is only half the claim worth making.
  it("replays grant once, while a genuine second purchase grants again", async () => {
    await priceBothRungs();
    const { orgId, compId } = await seedMintBuyer();
    const wallet = await walletIdFor(orgId);

    const first = paidSession(orgId, compId, "event_pass", {
      lineItems: [lineItem("price_test_pass")],
    });
    stripeMock.retrieve.mockResolvedValue(first);
    expect(await reconcilePassCheckout(orgId, first.id)).toBe(true);
    const afterFirst = await balance(wallet);
    expect(afterFirst).toBe(GRANT.event_pass);

    // The same sale, redelivered on both paths: the bookmarkable
    // `?checkout=success&session_id=` URL re-rendering, and the webhook
    // arriving late (Stripe retries at-least-once). Neither may top up again.
    builtOn("price_test_pass");
    expect(await reconcilePassCheckout(orgId, first.id)).toBe(true);
    await processStripeEvent(passEvent(first));
    await processStripeEvent(passEvent(first));
    expect(await balance(wallet)).toBe(afterFirst);

    // ...and a REAL second purchase — same org, a different competition — must
    // still land.
    const [{ id: comp2 }] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug)
      values (${orgId}, ${"Mint Cup 2 " + randomUUID().slice(0, 8)},
              ${"mint-cup-2-" + randomUUID().slice(0, 8)}) returning id`;
    const second = paidSession(orgId, comp2, "event_pass", {
      lineItems: [lineItem("price_test_pass")],
    });
    stripeMock.retrieve.mockResolvedValue(second);
    expect(await reconcilePassCheckout(orgId, second.id)).toBe(true);
    expect(await balance(wallet)).toBe(GRANT.event_pass * 2);
  });

  // The rung guard, stated as a REFUSAL rather than as an absence of a crash:
  // a session whose metadata names the pass while its price is another row's
  // (here the retired rung's) grants NOTHING. (The sibling test below pins the
  // whole refusal — no pass row, a recorded reason, a staff alert; this one
  // pins the money.)
  it("grants nothing at all when the session's rung and its price disagree", async () => {
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    const wallet = await walletIdFor(orgId);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const session = paidSession(orgId, compId, "event_pass", {
        lineItems: [lineItem("price_test_pass_l")], // the retired rung's price, the pass's metadata
      });
      stripeMock.retrieve.mockResolvedValue(session);
      expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
      expect(await balance(wallet)).toBe(0);
      expect(await balance(wallet)).not.toBe(GRANT.event_pass);
    } finally {
      errors.mockRestore();
    }
  });

  it("reconcile reads the EXPANDED line items and never asks Stripe a second time", async () => {
    // The reconcile path re-runs on every render of the bookmarkable
    // `?checkout=success&session_id=` URL, so a second round trip here is paid
    // per VISIT, not per sale. `retrieve` expands line_items; the guard must use
    // them. `listLineItems` is stubbed to a MISMATCH, so if the guard fetched
    // anyway this would refuse — the assertion is not a restatement of the spy.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    builtOn("price_wrong_entirely");
    const session = paidSession(orgId, compId, "event_pass", {
      lineItems: [lineItem("price_test_pass")],
    });
    stripeMock.retrieve.mockResolvedValue(session);

    expect(await reconcilePassCheckout(orgId, session.id)).toBe(true);
    expect(await passKeyHeld(compId)).toBe("event_pass");
    expect(stripeMock.listLineItems).not.toHaveBeenCalled();
    expect(stripeMock.retrieve.mock.calls[0]![1]).toEqual({ expand: ["line_items"] });
  });

  it("reconcile REFUSES, records a row, grants nothing and alerts when the price is another row's", async () => {
    // The state the W5 review reproduced, transposed: the session carries the pass's metadata on a price that is not the pass's
    // (here the retired rung's). Minting would file a charge under a product it was not for.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    withAlertAddress();
    const logged = vi.spyOn(log, "error");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const session = paidSession(orgId, compId, "event_pass", {
        lineItems: [lineItem("price_test_pass_l")], // the retired rung's price, the pass's metadata
      });
      stripeMock.retrieve.mockResolvedValue(session);

      expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
      // No pass at ANY rung — minting one anyway would still be a guess.
      expect(await passKeyHeld(compId)).toBeNull();
      // ...and no credits either: the grant rides recordPassPurchase, which never ran.
      expect(await balance(await walletIdFor(orgId))).toBe(0);
      // Not silently swallowed as a refund, either — the charge stands and a
      // human decides.
      expect(stripeMock.refundCreate).not.toHaveBeenCalled();
      expect(errors).toHaveBeenCalled();

      // THE DURABLE RECORD, keyed on the payment intent. A lost alert must not
      // be the difference between a traceable incident and none — and this row
      // is also the brake the checkout route reads.
      expect(await refusalFor(compId)).toMatchObject({
        stripe_ref: session.payment_intent,
        session_id: session.id,
        pass_key: "event_pass",
        reason: "price_mismatch",
        expected_price_id: "price_test_pass",
        actual_price_id: "price_test_pass_l",
      });

      expect(alertMock).toHaveBeenCalledTimes(1);
      expect(await staffRows(KIND, "checkout_session", session.id)).toMatchObject([{ ref_id: session.id, status: "queued", recipient: staff }]);
      expect(alertMock.mock.calls[0]![0]).toEqual({
        sessionId: session.id,
        orgId,
        competitionId: compId,
        passKey: "event_pass",
        reason: "price_mismatch",
        expectedPriceId: "price_test_pass",
        actualPriceId: "price_test_pass_l",
        paymentIntent: session.payment_intent,
      });
      expect(staffAlertDrops(logged, vi.mocked(captureError)), "the alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });
    } finally {
      logged.mockRestore();
      errors.mockRestore();
      restoreAlertAddress();
    }
  });

  it("a refused buyer CANNOT be charged again, until staff resolve it", async () => {
    // The finding that mattered most in review: the route's repeat guard reads
    // `competition_passes`, a refusal writes no such row, so one desync could
    // charge one customer once per attempt for ever.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    authState.orgId = orgId;
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // Sanity: this competition IS sellable before the refusal, or the 409
      // below would prove nothing about the refusal.
      expect((await passCheckoutPOST(req(compId))).status).toBe(200);
      stripeMock.checkoutCreate.mockClear();

      const session = paidSession(orgId, compId, "event_pass", {
        lineItems: [lineItem("price_test_pass_l")],
      });
      stripeMock.retrieve.mockResolvedValue(session);
      expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);

      const refused = await passCheckoutPOST(req(compId));
      expect(refused.status).toBe(409);
      // 409 and not the "already has a pass" 400: the two have opposite
      // remedies, and passCheckoutErrorKey turns this one into copy that does
      // not tell an already-charged buyer to reload and try again.
      expect(passCheckoutErrorKey(409)).toBe("upgrade.buyError.underReview");
      expect(passCheckoutErrorKey(409)).not.toBe(passCheckoutErrorKey(400));
      // Batch A gate I1: the SAME 409 read by the real client carries no `not_on_sale` code, so the buyer still gets the under-review
      // sentence, never the switched-off-pass one (the pair of the on-sale-doors test).
      const seen = await fetchPassCheckoutClientSecret(compId, "event_pass", (async () => refused) as unknown as typeof fetch);
      expect(seen.ok).toBe(false);
      if (!seen.ok) {
        expect(seen.code).toBeUndefined();
        expect(passCheckoutErrorKey(seen.status, seen.code)).toBe("upgrade.buyError.underReview");
      }
      // Nothing was opened at Stripe — the brake is before the session create.
      expect(stripeMock.checkoutCreate).not.toHaveBeenCalled();

      // ...and it lifts the moment staff resolve it, with no code change.
      await sql`update pass_mint_refusals set resolved_at = now()
                 where competition_id = ${compId}`;
      expect((await passCheckoutPOST(req(compId))).status).toBe(200);
    } finally {
      errors.mockRestore();
    }
  });

  it("refuses and records a session that does not carry exactly one line item", async () => {
    // NOT lumped in with the transient-Stripe-failure fail-open. A session with
    // zero or two lines does not have the shape buildPassCheckoutParams
    // produces, which is the same desync class the guard exists for — and the
    // alert email already had a "(no line item)" rendering with no branch that
    // could reach it.
    for (const [label, items] of [
      ["none", [] as Stripe.LineItem[]],
      ["two", [lineItem("price_test_pass"), lineItem("price_test_pass_extra")]],
    ] as const) {
      const { orgId, compId } = await seedMintBuyer();
      await priceBothRungs();
      withAlertAddress();
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      try {
        const session = paidSession(orgId, compId, "event_pass", { lineItems: [...items] });
        stripeMock.retrieve.mockResolvedValue(session);
        // `line_items` present but empty must still take the expanded path, not
        // fall through to a fetch that would answer something else.
        builtOn("price_test_pass");

        expect(await reconcilePassCheckout(orgId, session.id), label).toBe(false);
        expect(await passKeyHeld(compId), label).toBeNull();
        expect(await refusalFor(compId), label).toMatchObject({
          reason: "line_items",
          expected_price_id: "price_test_pass",
          actual_price_id: null,
        });
        expect(
          alertMock.mock.calls.at(-1)![0],
          label,
        ).toMatchObject({ reason: "line_items", actualPriceId: null });
        expect(await staffRows(KIND, "checkout_session", session.id), label).toMatchObject([{ ref_id: session.id, recipient: staff }]);
      } finally {
        errors.mockRestore();
        restoreAlertAddress();
        alertMock.mockClear();
      }
    }
  });

  it("accepts a price id that MOVED, when its lookup_key still names the rung", async () => {
    // The false positive a routine deploy would otherwise cause: the route
    // resolves the price at session-create time and this runs at mint time, so a
    // `stripe:sync` that re-mints a rung's price in between would refuse every
    // in-flight session — charging those buyers and minting nothing, which is
    // the exact outcome the guard exists to prevent. transfer_lookup_key moves
    // `seazn_event_pass` onto the replacement, so the lookup key is the rung's
    // durable identity.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    withAlertAddress();
    try {
      const session = paidSession(orgId, compId, "event_pass", {
        lineItems: [lineItem("price_REMINTED_by_sync", "seazn_event_pass")],
      });
      stripeMock.retrieve.mockResolvedValue(session);

      expect(await reconcilePassCheckout(orgId, session.id)).toBe(true);
      expect(await passKeyHeld(compId)).toBe("event_pass");
      expect(await refusalFor(compId)).toBeNull();
      expect(alertMock).not.toHaveBeenCalled();
    } finally {
      restoreAlertAddress();
    }
  });

  it("refuses a moved price id carrying the OTHER rung's lookup_key", async () => {
    // The discriminator for the acceptance above: it must key on THIS rung, not
    // on "has a lookup_key". Without this, a session built on the retired rung's replacement
    // price under the pass's metadata would sail through.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    withAlertAddress();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const session = paidSession(orgId, compId, "event_pass", {
        lineItems: [lineItem("price_REMINTED_L", "seazn_event_pass_l")],
      });
      stripeMock.retrieve.mockResolvedValue(session);

      expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
      expect(await refusalFor(compId)).toMatchObject({ reason: "price_mismatch" });
    } finally {
      errors.mockRestore();
      restoreAlertAddress();
    }
  });

  it("keeps passKeyForSession's M fallback where it is TRUE, and refuses where it is not", async () => {
    // The two halves of one policy, which read as contradictory until both are
    // pinned (review finding 3). An unrecognised `pass_key` still falls back to
    // the pass — and that fallback now has to survive the guard. (A key that names the RETIRED larger rung is a third case, covered in
    // its own describe above: its own price is accepted.)
    const good = await seedMintBuyer();
    await priceBothRungs();
    withAlertAddress();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // Built on the pass's price: the robustness net works exactly as documented.
      const ok = paidSession(good.orgId, good.compId, "event_pass_xl", {
        lineItems: [lineItem("price_test_pass")],
      });
      stripeMock.retrieve.mockResolvedValue(ok);
      expect(await reconcilePassCheckout(good.orgId, ok.id)).toBe(true);
      expect(await passKeyHeld(good.compId)).toBe("event_pass");
      expect(await refusalFor(good.compId)).toBeNull();

      // Built on anything else: filing a charge under a rung it did not pay for is not
      // "leaving the buyer entitled", it is mis-filing it silently.
      const bad = await seedMintBuyer();
      const no = paidSession(bad.orgId, bad.compId, "event_pass_xl", {
        lineItems: [lineItem("price_test_pass_l")],
      });
      stripeMock.retrieve.mockResolvedValue(no);
      expect(await reconcilePassCheckout(bad.orgId, no.id)).toBe(false);
      expect(await passKeyHeld(bad.compId)).toBeNull();
      expect(await refusalFor(bad.compId)).toMatchObject({ pass_key: "event_pass" });
    } finally {
      errors.mockRestore();
      restoreAlertAddress();
    }
  });

  it("the WEBHOOK mints on a match and refuses the same desync (one guard, two paths)", async () => {
    // Both mint paths, or the guard is a hole wearing a fix: reconcile-on-return
    // usually lands first, but the webhook is the path that runs when the buyer
    // closes the tab. Its session comes off an EVENT payload with no expansion,
    // so it exercises the fetching fallback rather than `session.line_items`.
    await priceBothRungs();
    withAlertAddress();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const ok = await seedMintBuyer();
      builtOn("price_test_pass");
      await processStripeEvent(passEvent(paidSession(ok.orgId, ok.compId, "event_pass")));
      expect(await passKeyHeld(ok.compId)).toBe("event_pass");
      expect(stripeMock.listLineItems).toHaveBeenCalled();
      expect(alertMock).not.toHaveBeenCalled();

      const bad = await seedMintBuyer();
      builtOn("price_test_pass_l"); // the retired rung's price under the pass's metadata
      // ACKs rather than throwing: nothing here is retryable into a better
      // outcome, and a webhook that threw would retry for ever.
      await expect(
        processStripeEvent(passEvent(paidSession(bad.orgId, bad.compId, "event_pass"))),
      ).resolves.toBeUndefined();
      expect(await passKeyHeld(bad.compId)).toBeNull();
      expect(await balance(await walletIdFor(bad.orgId))).toBe(0);
      expect(await refusalFor(bad.compId)).toMatchObject({ reason: "price_mismatch" });
      expect(alertMock).toHaveBeenCalledTimes(1);
    } finally {
      errors.mockRestore();
      restoreAlertAddress();
    }
  });

  it("MINTS unverified, without calling Stripe, when the rung has no configured price", async () => {
    // The deliberate fail-open. Every environment `stripe:sync` has not been run
    // against — including this test database by default — has a NULL
    // stripe_price_id_onetime, and refusing there would break every pass
    // purchase to close an internal-only desync. Checked BEFORE any Stripe call,
    // so the common unconfigured case costs one indexed read.
    const { orgId, compId } = await seedMintBuyer();
    noPassPrice.hidden = true;
    withAlertAddress();
    try {
      // Stubbed to a price that MISMATCHES on purpose: had the guard compared at
      // all it would have refused, so `toBe(true)` below is a real discriminator
      // rather than a restatement of `not.toHaveBeenCalled()`.
      const session = paidSession(orgId, compId, "event_pass", {
        lineItems: [lineItem("price_that_would_mismatch")],
      });
      stripeMock.retrieve.mockResolvedValue(session);
      builtOn("price_that_would_mismatch");

      expect(await reconcilePassCheckout(orgId, session.id)).toBe(true);
      expect(await passKeyHeld(compId)).toBe("event_pass");
      expect(stripeMock.listLineItems).not.toHaveBeenCalled();
      expect(await refusalFor(compId)).toBeNull();
      expect(alertMock).not.toHaveBeenCalled();
    } finally {
      restoreAlertAddress();
    }
  });

  it("mints unverified when the line-item READ fails, and catches it on the next good read", async () => {
    // The one arm that still fails open silently: a Stripe read that THREW says
    // nothing about the session, and converting a transient outage into a
    // non-purchase is a far bigger harm than the internal desync being guarded.
    //
    // It is not "silent for ever", though, and that is what makes leaving it
    // alone defensible rather than lazy: the guard runs BEFORE recordPassPurchase
    // on BOTH mint paths and is not skipped once a pass exists, so the first
    // successful read afterwards — the buyer revisiting the bookmarkable return
    // URL, or the webhook landing — does the comparison and records it. This
    // test is that whole sequence, because "it self-corrects" is a claim about
    // behaviour and belongs in a test rather than in a comment.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    withAlertAddress();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      // No expanded items, and the fetch fails.
      const session = paidSession(orgId, compId, "event_pass");
      stripeMock.retrieve.mockResolvedValue(session);
      stripeMock.listLineItems.mockRejectedValueOnce(new Error("stripe is down"));

      expect(await reconcilePassCheckout(orgId, session.id)).toBe(true);
      expect(await passKeyHeld(compId)).toBe("event_pass");
      // Logged, but nothing durable and nobody alerted — the deliberate gap.
      expect(errors).toHaveBeenCalled();
      expect(await refusalFor(compId)).toBeNull();
      expect(alertMock).not.toHaveBeenCalled();
      expect(await staffRows(KIND, "checkout_session", session.id)).toHaveLength(0);

      // Stripe comes back. The SAME session is re-read on the next visit to the
      // return URL, the comparison finally happens, and the desync is recorded
      // and alerted even though the pass is already minted.
      builtOn("price_test_pass_l");
      expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
      expect(await refusalFor(compId)).toMatchObject({ reason: "price_mismatch" });
      expect(alertMock).toHaveBeenCalledTimes(1);
      expect(await staffRows(KIND, "checkout_session", session.id)).toMatchObject([{ ref_id: session.id, recipient: staff }]);
      // The pass STAYS — it is already live and the buyer is entitled to
      // whatever was minted; this second pass is a detector, not a revoker.
      expect(await passKeyHeld(compId)).toBe("event_pass");
    } finally {
      errors.mockRestore();
      restoreAlertAddress();
    }
  });

  it("the WEBHOOK self-corrects the same way, which is the half that matters", async () => {
    // The load-bearing half (#326 review round 3). In the scenario the
    // fail-open exists for — a buyer who never returns to the bookmarkable URL —
    // reconcile never runs again, so the webhook is the ONLY path that can ever
    // do the comparison. An "already minted, skip the Stripe call" fast path in
    // front of the guard is exactly the plausible future optimisation that would
    // silently kill it, and it would leave the reconcile-side test green.
    await priceBothRungs();
    withAlertAddress();
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const { orgId, compId } = await seedMintBuyer();
      const session = paidSession(orgId, compId, "event_pass");
      // Delivery 1: Stripe read fails, so the rung cannot be verified.
      stripeMock.listLineItems.mockRejectedValueOnce(new Error("stripe is down"));
      await processStripeEvent(passEvent(session));
      expect(await passKeyHeld(compId)).toBe("event_pass");
      expect(await refusalFor(compId)).toBeNull();
      expect(alertMock).not.toHaveBeenCalled();
      expect(await staffRows(KIND, "checkout_session", session.id)).toHaveLength(0);

      // Delivery 2 (a redelivery, or the next event carrying this session):
      // Stripe answers, the guard finally compares, and the desync is recorded.
      builtOn("price_test_pass_l");
      await expect(processStripeEvent(passEvent(session))).resolves.toBeUndefined();
      expect(await refusalFor(compId)).toMatchObject({ reason: "price_mismatch" });
      expect(alertMock).toHaveBeenCalledTimes(1);
      expect(await staffRows(KIND, "checkout_session", session.id)).toMatchObject([{ ref_id: session.id, recipient: staff }]);
      // Detector, not revoker — same rule as the reconcile path above.
      expect(await passKeyHeld(compId)).toBe("event_pass");
    } finally {
      errors.mockRestore();
      restoreAlertAddress();
    }
  });

  it("does NOT sell when the refusal brake cannot be read at all", async () => {
    // The route's read of `pass_mint_refusals` is deliberately UNWRAPPED, and
    // until now that was prose in a comment: wrapping it `.catch(() => false)`
    // left every suite in the repo green, because only two files reference the
    // function at all. That mutation re-opens the round-1 defect verbatim — a
    // buyer whose refusal row is merely UNREADABLE becomes chargeable again.
    //
    // Pinned BEHAVIOURALLY rather than by scanning the source for `.catch`,
    // because the contract is "an unreadable brake must not sell", not "this
    // expression has no catch". A source scan would red on a future
    // `catch → throw 409`, which is a BETTER implementation of the same
    // contract, and would stay green if someone moved the check after
    // `sessions.create` — passing for the shape while the behaviour was broken.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    authState.orgId = orgId;

    // Baseline first: this competition is genuinely sellable, so the refusal
    // below is what changes the answer — not a fixture that could never buy.
    expect((await passCheckoutPOST(req(compId))).status).toBe(200);
    expect(stripeMock.checkoutCreate).toHaveBeenCalledTimes(1);
    stripeMock.checkoutCreate.mockClear();

    billingState.refusalReadThrows = true;
    const res = await passCheckoutPOST(req(compId));
    // The status is not the point and is not pinned to 500 — a future
    // `catch → 409` would be fine. What must hold is that no charge is opened.
    expect(res.status).not.toBe(200);
    expect(stripeMock.checkoutCreate).not.toHaveBeenCalled();
  });

  it("emails staff ONCE however many times the buyer reloads the return URL", async () => {
    // Measured before the fix: five reconciles produced one row and FIVE emails.
    // The return URL is bookmarkable and re-runs reconcile on every render, and
    // the buyer is looking at a banner that has just told them something is
    // wrong — which is an invitation to refresh. One incident must page staff
    // once, or the channel stops being read.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    withAlertAddress();
    const logged = vi.spyOn(log, "error");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const session = paidSession(orgId, compId, "event_pass", {
        lineItems: [lineItem("price_test_pass_l")],
      });
      stripeMock.retrieve.mockResolvedValue(session);

      for (let i = 0; i < 5; i++) {
        expect(await reconcilePassCheckout(orgId, session.id), `visit ${i}`).toBe(false);
      }
      // The row was always deduped; the alert is what was not.
      const rows = await sql<{ n: string }[]>`
        select count(*)::text as n from pass_mint_refusals where competition_id = ${compId}`;
      expect(rows[0]!.n).toBe("1");
      // The refusal row gates the alert: only the visit that inserted it
      // reached the alert at all, and one row was queued.
      expect(alertMock, "only the inserting visit reached the alert").toHaveBeenCalledTimes(1);
      expect(await staffRows(KIND, "checkout_session", session.id)).toHaveLength(1);
      expect(staffAlertDrops(logged, vi.mocked(captureError)), "the one alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });
      // ...and the refusal itself is unchanged on every visit — the dedupe must
      // quieten the email, not weaken the guard.
      expect(await passKeyHeld(compId)).toBeNull();
    } finally {
      logged.mockRestore();
      errors.mockRestore();
      restoreAlertAddress();
    }
  });

  it("still reaches the alert on every call when the row could not be written, and the session pages once", async () => {
    // The documented "degrades to alert-only" path, and the discriminator for
    // the dedupe above: gating the alert on `inserted` alone would silence the
    // one case where the email is the only record that will ever exist. A
    // non-uuid competition id in the metadata fails the insert's cast — caught,
    // logged, and the incident still has to reach a human. With no refusal
    // row, the outbox's once-key (the session) is the only dedupe left: every
    // call reaches the alert, and one row is queued.
    const { orgId } = await seedMintBuyer();
    await priceBothRungs();
    withAlertAddress();
    const logged = vi.spyOn(log, "error");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const session = paidSession(orgId, "not-a-uuid", "event_pass", {
        lineItems: [lineItem("price_test_pass_l")],
      });
      stripeMock.retrieve.mockResolvedValue(session);

      expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
      expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
      expect(alertMock, "both calls reached the alert").toHaveBeenCalledTimes(2);
      expect(alertMock.mock.calls[0]![0]).toMatchObject({
        competitionId: "not-a-uuid",
      });
      expect(await staffRows(KIND, "checkout_session", session.id)).toEqual([
        { ref_id: session.id, dedupe_key: session.id, status: "queued", recipient: staff, subject: rungSubject(session.id) },
      ]);
      // The second call's null is the once-key, not a drop: a silent drop on it would also leave one row.
      expect(staffAlertDrops(logged, vi.mocked(captureError)), "deduplicated, not dropped").toEqual({ logged: 0, issues: 0 });
    } finally {
      logged.mockRestore();
      errors.mockRestore();
      restoreAlertAddress();
    }
  });

  it("the alert is gated on STAFF_ALERT_EMAIL and can never throw at its caller", async () => {
    // The contract every staff alert carries, tested DIRECTLY rather than
    // through a caller's catch — which would hide a missing wrapper.
    const sessionId = `cs_alert_probe_${randomUUID().slice(0, 8)}`;
    const opts = {
      sessionId,
      orgId: "org-probe",
      competitionId: "comp-probe",
      passKey: "event_pass" as const,
      reason: "price_mismatch" as const,
      expectedPriceId: "price_test_pass",
      actualPriceId: "price_test_pass_l",
      paymentIntent: "pi_probe",
    };
    const logged = vi.spyOn(log, "error");
    try {
      vi.stubEnv("STAFF_ALERT_EMAIL", "");
      await expect(maybeAlertPassRungMismatch(opts)).resolves.toBeNull();
      expect(alertMock).not.toHaveBeenCalled();
      expect(await staffRows(KIND, "checkout_session", sessionId), "unset queues nothing").toHaveLength(0);

      // A render that throws must never be what fails a mint the buyer already
      // paid for — and the drop must be visible (a log line and a Sentry issue).
      withAlertAddress();
      alertMock.mockImplementationOnce(() => {
        throw new Error("the alert builder failed");
      });
      await expect(maybeAlertPassRungMismatch(opts)).resolves.toBeNull();
      expect(staffAlertDrops(logged, vi.mocked(captureError)), "one drop, seen").toEqual({ logged: 1, issues: 1 });
      expect(await staffRows(KIND, "checkout_session", sessionId), "a drop writes nothing").toHaveLength(0);

      // The absences above are only meaningful against a positive: the SAME
      // call, with an address and a working builder, is queued.
      await expect(maybeAlertPassRungMismatch(opts)).resolves.toEqual(expect.any(String));
      expect(await staffRows(KIND, "checkout_session", sessionId)).toEqual([
        { ref_id: sessionId, dedupe_key: sessionId, status: "queued", recipient: staff, subject: rungSubject(sessionId) },
      ]);
    } finally {
      // Restored here: this describe restores no spies between tests, and a
      // later `vi.spyOn(log, "error")` would otherwise inherit this drop.
      logged.mockRestore();
      restoreAlertAddress();
    }
  });

  it("a refused mint queues one alert under the session", async () => {
    // The webhook's refusal (the fetching path): one row, keyed by the Checkout
    // Session, its subject the sender's inline English typed from its source.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    withAlertAddress();
    const logged = vi.spyOn(log, "error");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const session = paidSession(orgId, compId, "event_pass");
      builtOn("price_test_pass_l"); // the retired rung's price under the pass's metadata
      await expect(processStripeEvent(passEvent(session))).resolves.toBeUndefined();

      expect(await passKeyHeld(compId)).toBeNull();
      expect(await staffRows(KIND, "checkout_session", session.id)).toEqual([
        { ref_id: session.id, dedupe_key: session.id, status: "queued", recipient: staff, subject: rungSubject(session.id) },
      ]);
      expect(alertMock, "what the alert says").toHaveBeenCalledWith({
        sessionId: session.id,
        orgId,
        competitionId: compId,
        passKey: "event_pass",
        reason: "price_mismatch",
        expectedPriceId: "price_test_pass",
        actualPriceId: "price_test_pass_l",
        paymentIntent: session.payment_intent,
      });
      expect(staffAlertDrops(logged, vi.mocked(captureError)), "the alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });
    } finally {
      logged.mockRestore();
      errors.mockRestore();
      restoreAlertAddress();
    }
  });

  it("the webhook and the return page for one session page once", async () => {
    // Two floors, each killed alone. The refusal row gates the second path:
    // the return page finds the webhook's row and never reaches the alert. The
    // session's once-key is the other floor, reached on its own by a third call
    // whose refusal row could NOT be written (a malformed competition id), so
    // it alerts regardless — and still queues nothing new.
    const { orgId, compId } = await seedMintBuyer();
    await priceBothRungs();
    withAlertAddress();
    const logged = vi.spyOn(log, "error");
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const session = paidSession(orgId, compId, "event_pass");
      builtOn("price_test_pass_l");
      await processStripeEvent(passEvent(session));
      expect(await staffRows(KIND, "checkout_session", session.id), "the webhook pages").toHaveLength(1);

      // The return page re-reads the same session from Stripe.
      stripeMock.retrieve.mockResolvedValue(session);
      expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
      expect(alertMock, "the return page found the refusal row and stayed quiet").toHaveBeenCalledTimes(1);
      expect(await staffRows(KIND, "checkout_session", session.id), "one page for the session").toHaveLength(1);

      // The key alone: the same session, its refusal row unwritable.
      stripeMock.retrieve.mockResolvedValue({
        ...session,
        metadata: { ...session.metadata, competition_id: "not-a-uuid" },
      } as Stripe.Checkout.Session);
      expect(await reconcilePassCheckout(orgId, session.id)).toBe(false);
      expect(alertMock, "premise: the third call reached the alert").toHaveBeenCalledTimes(2);
      expect(await staffRows(KIND, "checkout_session", session.id), "the key holds on its own").toEqual([
        { ref_id: session.id, dedupe_key: session.id, status: "queued", recipient: staff, subject: rungSubject(session.id) },
      ]);
      expect(staffAlertDrops(logged, vi.mocked(captureError)), "deduplicated, not dropped").toEqual({ logged: 0, issues: 0 });
    } finally {
      logged.mockRestore();
      errors.mockRestore();
      restoreAlertAddress();
    }
  });
});

describe.skipIf(!HAS_DB)("pass-checkout refuses a re-buy truthfully, locked or not", () => {
  // v17 gap #301. The refusal said "This competition already HAS an Event
  // Pass." — present tense, and false the moment the pass locks. A buyer whose
  // competition had finished was told by the checkout that they hold something
  // the upgrade page had just told them had ended, with no way to square the
  // two. The rule itself never changes (decision #248 Q4: one pass per
  // competition, forever), so the sentence is now true in BOTH states rather
  // than branching — and these two cases pin exactly that.
  //
  // The fixture moved to module scope so the #353 suite below shares it.

  it("refuses a re-buy on an ACTIVE pass, without claiming present-tense possession", async () => {
    const { compId, orgId } = await seedCommunityOrgWithComp();
    await givePrice();
    await sql`insert into competition_passes (competition_id, org_id) values (${compId}, ${orgId})`;

    const res = await passCheckoutPOST(req(compId));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/on file/i);
    expect(body.error).toMatch(/one-time/i);
    // The exact sentence this replaced, pinned so a revert is loud.
    expect(body.error).not.toBe("This competition already has an Event Pass.");
  });

  it("refuses a re-buy on an ENDED pass with the very same sentence", async () => {
    // A completed competition: `passLockReason` returns "terminal" and every
    // display surface now says the pass has ended. The checkout must still
    // refuse — and must not start describing the pass differently from the
    // page the buyer just came from.
    const { compId, orgId } = await seedCommunityOrgWithComp();
    await givePrice();
    await sql`update competitions set status = 'completed' where id = ${compId}`;
    await sql`insert into competition_passes (competition_id, org_id) values (${compId}, ${orgId})`;

    const res = await passCheckoutPOST(req(compId));
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toMatch(/on file/i);
    expect(body.error).toMatch(/one-time/i);
  });

  it("gives the two states the identical refusal, not two different stories", async () => {
    const live = await seedCommunityOrgWithComp();
    await givePrice();
    await sql`insert into competition_passes (competition_id, org_id) values (${live.compId}, ${live.orgId})`;
    const liveBody = await (await passCheckoutPOST(req(live.compId))).json();

    const ended = await seedCommunityOrgWithComp();
    await sql`update competitions set status = 'completed' where id = ${ended.compId}`;
    await sql`insert into competition_passes (competition_id, org_id) values (${ended.compId}, ${ended.orgId})`;
    const endedBody = await (await passCheckoutPOST(req(ended.compId))).json();

    expect(endedBody.error).toBe(liveBody.error);
  });
});

// v17 gap #353 — an Event Pass could be SOLD for a competition the lock rule
// had already ended.
//
// The route read `slug, name, org_id` and nothing else, so a FIRST purchase was
// never judged against `status`/`ends_on`. The money landed, the pass minted,
// and every surface in the product said "Event Pass ended" the same second —
// and on the terminal arm the buyer could not even try again, because decision
// #248 Q4 (one pass per competition, forever, enforced by the
// `competition_passes` PK) means there is no second purchase to make. They lost
// the price AND their one chance at it.
//
// Dates are written as explicit UTC CALENDAR strings, derived from the UTC
// getters rather than from a local-midnight `new Date(...)`: the grace boundary
// is a date-only comparison against the UTC day, and a local-midnight date sits
// hours off it — exactly where `<` and `<=` become indistinguishable.
describe.skipIf(!HAS_DB)("pass-checkout refuses a competition that has already ended (#353)", () => {
  /** The UTC calendar date `offsetDays` from today, as 'YYYY-MM-DD'. */
  const utcDay = (offsetDays: number): string => {
    const now = new Date();
    const dayMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
    return new Date(dayMs + offsetDays * 86_400_000).toISOString().slice(0, 10);
  };

  /** Did the route mint anything? A refusal that still wrote the row would be
   *  the same defect with a different status code. */
  const passExists = async (compId: string): Promise<boolean> => {
    const rows = await sql<{ competition_id: string }[]>`
      select competition_id from competition_passes where competition_id = ${compId}`;
    return rows.length > 0;
  };

  it("410s a LIVE competition whose end date is past the grace window", async () => {
    // Still 'live' — the organiser never marked it completed. Only the date has
    // moved, which is the arm a status-only filter misses entirely, and the one
    // that is RECOVERABLE (moving the end date makes the pass buyable again).
    const { compId } = await seedCommunityOrgWithComp();
    await givePrice();
    await sql`update competitions set ends_on = ${utcDay(-(PASS_END_GRACE_DAYS + 1))}
               where id = ${compId}`;

    const res = await passCheckoutPOST(req(compId));
    expect(res.status).toBe(410);
    expect(stripeMock.checkoutCreate).not.toHaveBeenCalled();
    expect(await passExists(compId)).toBe(false);
    // The buyer reads a localised sentence, never the server's English. 410 is
    // its OWN arm and not the generic 4xx "reload and try again", which would be
    // a confident lie: reloading an ended competition changes nothing.
    expect(passCheckoutErrorKey(410)).toBe("upgrade.buyError.ended");
    expect(passCheckoutErrorKey(410)).not.toBe(passCheckoutErrorKey(400));
  });

  it("410s an ARCHIVED competition — the arm the buyer can never recover from", async () => {
    const { compId } = await seedCommunityOrgWithComp();
    await givePrice();
    await sql`update competitions set status = 'archived' where id = ${compId}`;

    const res = await passCheckoutPOST(req(compId));
    expect(res.status).toBe(410);
    expect(stripeMock.checkoutCreate).not.toHaveBeenCalled();
    expect(await passExists(compId)).toBe(false);
  });

  it("still SELLS a competition sitting exactly on the grace boundary", async () => {
    // ends_on + grace landing ON today is still applying (`passLockReason`'s
    // strictly-less `<`). The discriminator for both refusals above: a gate that
    // simply refused anything with an `ends_on` in the past would pass them and
    // would stop selling passes for every competition in its final week.
    const { compId } = await seedCommunityOrgWithComp();
    await givePrice();
    await sql`update competitions set ends_on = ${utcDay(-PASS_END_GRACE_DAYS)}
               where id = ${compId}`;

    expect((await passCheckoutPOST(req(compId))).status).toBe(200);
    expect(stripeMock.checkoutCreate).toHaveBeenCalledTimes(1);
  });
});
