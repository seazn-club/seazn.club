// The Event Pass checkout's price guard, through the REAL route (`app/api/billing/pass-checkout/route.ts` -> `lib/pass-price-guard.ts`).
//
// `stripe:sync` runs after a deploy, so for the minutes between the new app and the sync a price edited in config/stripe-plans.json is
// quoted by every page while `plans.stripe_price_id_onetime` still names the old one. The checkout retrieves the live price before it
// opens a session and REFUSES (502 `checkout_unavailable`, no Session) when it differs from the table in any currency, and pages staff
// once per price per UTC day. The comparator itself is `pass-price-drift.test.ts`.
//
// Only Stripe (the price retrieve and the session create: a fake shaped like the SDK, so a session that opens is counted) and the
// identity seams are doubled; the route, its DB reads, the comparator, the alert's writer and its outbox row are real. Expected amounts
// come from the table read directly (`_pass-price-fixture.ts`). Every sweep prints what it checked and a count of zero fails.
//
// Real Postgres required; skipped without DATABASE_URL. Sport: not applicable (a Stripe price, no sport).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

const h = vi.hoisted(() => ({
  activeOrgId: null as string | null,
  user: { id: "", email: "guard-buyer@test.local", display_name: "Guard Buyer", avatar_url: null, timezone: null, locale: null } as {
    id: string; email: string; display_name: string; avatar_url: null; timezone: null; locale: null;
  },
  currency: "usd",
  /** What Stripe answers for a price id; an id with no entry answers the rung's in-sync price (set in beforeEach). */
  live: {} as Record<string, unknown>,
  create: vi.fn(),
  retrieve: vi.fn(),
  /** The on-sale registry, as a mutable object (the recipe of billing/__tests__/on-sale-doors.test.ts): `onSale` reads it at call time. */
  registry: {} as Record<string, boolean>,
}));

// Only the refusal-order sweep flips a key, and puts it back in a `finally`; every other test reads the shipped values.
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(h.registry, actual.default);
  return { default: h.registry };
});

vi.mock("@/lib/stripe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stripe")>()),
  getStripe: () => ({ prices: { retrieve: h.retrieve }, checkout: { sessions: { create: h.create } } }),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getActiveOrgId: vi.fn(async () => h.activeOrgId),
  requireOrgRole: vi.fn(async () => ({ user: h.user, role: "owner" as const })),
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => h.currency) }));
vi.mock("@/lib/email-templates/pass-price-drift-alert", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email-templates/pass-price-drift-alert")>();
  return { ...actual, passPriceDriftAlertEmail: vi.fn(actual.passPriceDriftAlertEmail) };
});
vi.mock("@/lib/sentry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sentry")>();
  return { ...actual, captureError: vi.fn(actual.captureError) };
});
vi.mock("@/server/email-outbox/transport", () => ({ deliver: vi.fn() }));

import { sql } from "@/lib/db";
import { PASS_KEYS, SUPPORTED_CURRENCIES, type PassKey } from "@/lib/currency";
import { passPriceDriftAlertEmail } from "@/lib/email-templates/pass-price-drift-alert";
import { captureError } from "@/lib/sentry";
import { log } from "@/server/logger";
import { staffAlertDrops, staffRows } from "@/server/usecases/__tests__/_money-fixtures";
import { POST as passCheckout } from "@/app/api/billing/pass-checkout/route";
import { forgetPassPriceDriftAlertsForTests } from "../pass-price-guard";
import { STUB_PASS_PRICE_IDS, passAmounts, passSeed, retrieveInSyncPassPrice, tablePassPrice } from "./_pass-price-fixture";

const HAS_DB = !!process.env.DATABASE_URL;
const KIND = "staff_stream_pack_price_drift";
const RUN = `ppg-${randomUUID().slice(0, 8)}`;
/** The stub one-time price id each rung's `plans` row carries in these suites (the literals the sibling pass suites share). */
const STUB_ID: Record<PassKey, string> = Object.fromEntries(Object.entries(STUB_PASS_PRICE_IDS).map(([id, key]) => [key, id])) as Record<PassKey, string>;
const driftAlert = vi.mocked(passPriceDriftAlertEmail);
let staff = "";
let errors: ReturnType<typeof vi.spyOn>;
let comp: { orgId: string; compId: string };
let endedCompId = "";
const priorPrices = new Map<PassKey, string | null>();

/** A run-unique id for the live price Stripe answers with. The `plans` row keeps the shared stub literal (a sibling suite running beside
 *  this one reads it), so the answer's own id is what makes the alert's once-key this test's alone. */
const liveId = (tag: string) => `price_${RUN}_${tag}_${randomUUID().slice(0, 8)}`;
const utcDay = (d: Date): string => d.toISOString().slice(0, 10);
const drops = () => staffAlertDrops(errors, vi.mocked(captureError));
const json = (body: unknown) =>
  new Request("http://test/api/billing/pass-checkout", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
/** Pin the clock (Date only: the database keeps real time) so a test cannot straddle UTC midnight. */
const pinClock = (at: Date): Date => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(at);
  return at;
};

/** A buyer's pass checkout for `passKey`, in `currency`, against the live price Stripe will answer with. */
async function checkout(passKey: PassKey, currency: string, live?: unknown, competitionId = comp.compId): Promise<{ status: number; body: { ok?: boolean; code?: string; error?: string; data?: { client_secret?: string } } }> {
  h.activeOrgId = comp.orgId;
  h.currency = currency;
  if (live !== undefined) h.live[STUB_ID[passKey]] = live;
  const res = await passCheckout(json({ competition_id: competitionId, pass_key: passKey }));
  return { status: res.status, body: await res.json() };
}

beforeAll(async () => {
  if (!HAS_DB) return;
  const suffix = randomUUID().slice(0, 8);
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`price-guard-${suffix}@test.local`}, 'Price Guard Buyer', true) returning id`;
  h.user.id = id;
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Guard Org " + suffix}, ${"guard-org-" + suffix}) returning id`;
  const [{ id: compId }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${orgId}, ${"Guard Cup " + suffix}, ${"guard-cup-" + suffix}) returning id`;
  const [{ id: ended }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, status) values (${orgId}, ${"Ended Cup " + suffix}, ${"ended-cup-" + suffix}, 'archived') returning id`;
  await sql`with _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency)
      values (${h.user.id}, 'community', 'active', 'usd') returning id)
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
  comp = { orgId, compId };
  endedCompId = ended;
  // `plans` is global and the pass door 503s without a one-time price id: capture and restore it, with the literals the sibling pass suites use.
  for (const key of PASS_KEYS) {
    const [prior] = await sql<{ id: string | null }[]>`select stripe_price_id_onetime as id from plans where key = ${key}`;
    priorPrices.set(key, prior?.id ?? null);
    await sql`update plans set stripe_price_id_onetime = ${STUB_ID[key]} where key = ${key}`;
  }
});
afterAll(async () => {
  if (!HAS_DB) return;
  for (const key of PASS_KEYS) await sql`update plans set stripe_price_id_onetime = ${priorPrices.get(key) ?? null} where key = ${key}`;
  await sql`delete from email_outbox where kind = ${KIND} and lower(recipient) like ${`staff-${RUN}-%`}`;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});
beforeEach(() => {
  h.live = {};
  h.create.mockReset().mockImplementation(async (params: Stripe.Checkout.SessionCreateParams) => ({
    id: `cs_${randomUUID().slice(0, 12)}`, client_secret: "cs_secret", metadata: params.metadata,
  }));
  h.retrieve.mockReset().mockImplementation(async (id: string) => h.live[id] ?? retrieveInSyncPassPrice(id));
  driftAlert.mockClear();
  vi.mocked(captureError).mockClear();
  errors = vi.spyOn(log, "error");
  // This test's own staff address: CI sets none, and the database is shared.
  staff = `staff-${RUN}-${randomUUID().slice(0, 8)}@x.test`;
  vi.stubEnv("STAFF_ALERT_EMAIL", staff);
});
afterEach(() => {
  vi.useRealTimers();
  errors.mockRestore();
  vi.unstubAllEnvs();
});

describe.skipIf(!HAS_DB)("pass checkout price guard", () => {
  it("premise: every rung is on sale, has a stub price id in plans, and the table has an amount for every supported currency", async () => {
    expect(PASS_KEYS.length).toBeGreaterThan(0);
    for (const key of PASS_KEYS) {
      const [row] = await sql<{ id: string | null }[]>`select stripe_price_id_onetime as id from plans where key = ${key}`;
      expect([key, row?.id]).toEqual([key, STUB_ID[key]]);
      expect(Object.keys(passAmounts(key)).sort(), key).toEqual([...SUPPORTED_CURRENCIES].sort());
    }
  });

  it("pass checkout refuses 502 checkout_unavailable and creates no session when the live amount in any currency differs from passPrice", async () => {
    let checked = 0;
    for (const passKey of PASS_KEYS) {
      for (const drifted of SUPPORTED_CURRENCIES) {
        for (const buyer of SUPPORTED_CURRENCIES) {
          const amount = passAmounts(passKey)[drifted]!;
          const out = await checkout(passKey, buyer, tablePassPrice(passKey, liveId("sweep"), { [drifted]: amount + 1 }));
          expect(
            [passKey, drifted, buyer, out.status, out.body.ok, out.body.code],
            `${passKey}: ${drifted} off by 1, buyer pays in ${buyer}`,
          ).toEqual([passKey, drifted, buyer, 502, false, "checkout_unavailable"]);
          checked++;
        }
      }
    }
    console.info(`pass price guard: ${checked} refused checkouts (${PASS_KEYS.length} rungs x ${SUPPORTED_CURRENCIES.length} drifted x ${SUPPORTED_CURRENCIES.length} buyer currencies)`);
    expect(checked).toBe(PASS_KEYS.length * SUPPORTED_CURRENCIES.length * SUPPORTED_CURRENCIES.length);
    expect(checked).toBeGreaterThan(0);
    expect(h.create, "a drifted price is never charged: no Session was created").not.toHaveBeenCalled();
    expect(drops(), "every alert was queued or deduplicated, none dropped").toEqual({ logged: 0, issues: 0 });
  });

  it("a price that is short of the table is refused as well as one that is long, and a missing option is a refusal", async () => {
    const key = PASS_KEYS[0]!;
    const short = await checkout(key, "usd", tablePassPrice(key, liveId("short"), { eur: passAmounts(key).eur! - 1 }));
    expect([short.status, short.body.code]).toEqual([502, "checkout_unavailable"]);
    const noOption = tablePassPrice(key, liveId("noopt"));
    delete noOption.currency_options.inr;
    const missing = await checkout(key, "inr", noOption);
    expect([missing.status, missing.body.code]).toEqual([502, "checkout_unavailable"]);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("an equal price proceeds: one session, on the price the plans row names, in the buyer's currency", async () => {
    let checked = 0;
    for (const passKey of PASS_KEYS) {
      for (const buyer of SUPPORTED_CURRENCIES) {
        h.create.mockClear();
        h.retrieve.mockClear();
        const out = await checkout(passKey, buyer, tablePassPrice(passKey, liveId("equal")));
        expect([passKey, buyer, out.status, out.body.ok, out.body.data?.client_secret], `${passKey} in ${buyer}`).toEqual([passKey, buyer, 200, true, "cs_secret"]);
        expect(h.create, `${passKey} in ${buyer}: one session`).toHaveBeenCalledTimes(1);
        const params = h.create.mock.calls[0]![0] as Stripe.Checkout.SessionCreateParams;
        expect(params.line_items, "the session charges the price the plans row names").toEqual([{ price: STUB_ID[passKey], quantity: 1 }]);
        expect(params.currency).toBe(buyer);
        // The guard asked for the options expanded (unexpanded reads as every option missing), about the id the session is built on.
        expect(h.retrieve).toHaveBeenCalledTimes(1);
        expect(h.retrieve).toHaveBeenCalledWith(STUB_ID[passKey], { expand: ["currency_options"] });
        checked++;
      }
    }
    console.info(`pass price guard: ${checked} equal-price checkouts proceeded`);
    expect(checked).toBe(PASS_KEYS.length * SUPPORTED_CURRENCIES.length);
    expect(checked).toBeGreaterThan(0);
    expect(vi.mocked(captureError), "an equal price reports nothing").not.toHaveBeenCalled();
    expect(driftAlert, "an equal price pages nothing").not.toHaveBeenCalled();
  });

  it("a refusal that comes first wins: an ended competition is 410 with a drifted price, and Stripe is never asked", async () => {
    const key = PASS_KEYS[0]!;
    const price = liveId("ended");
    const out = await checkout(key, "usd", tablePassPrice(key, price, { usd: 1 }), endedCompId);
    expect(out.status).toBe(410);
    expect(h.retrieve, "the guard sits after every other refusal, just before the session").not.toHaveBeenCalled();
    expect(h.create).not.toHaveBeenCalled();
    expect(await staffRows(KIND, "stripe_price", price), "no page for a price nobody tried to pay").toEqual([]);
  });

  // Batch A gate M5. The test above pins one refusal (the 410). The guard's own contract is wider: it is the LAST gate before the session,
  // so a sale refused for ANY other reason never reaches Stripe: no price read, no drift alert, no session. Every refusal that precedes
  // it in the route is swept here, each against a live price that is WRONG (so a guard that ran first would have answered 502 and paged),
  // and a clean checkout is the positive pair that proves the spy would have seen a read.
  it("every refusal that comes before the guard answers without asking Stripe for the price", async () => {
    const wrong = (key: PassKey) => tablePassPrice(key, liveId("order"), { usd: 1 });
    const mkOrg = async (plan: "community" | "enterprise") => {
      const suffix = randomUUID().slice(0, 8);
      const [{ id: orgId }] = await sql<{ id: string }[]>`
        insert into organizations (name, slug) values (${"Order Org " + suffix}, ${"order-org-" + suffix}) returning id`;
      await sql`with _seed_sub as (
          insert into subscriptions (owner_user_id, plan_key, status, currency)
          values (${h.user.id}, ${plan}, 'active', 'usd') returning id)
        update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
      return orgId;
    };
    const mkComp = async (orgId: string, status = "draft") => {
      const suffix = randomUUID().slice(0, 8);
      const [{ id }] = await sql<{ id: string }[]>`
        insert into competitions (org_id, name, slug, status) values (${orgId}, ${"Order Cup " + suffix}, ${"order-cup-" + suffix}, ${status}) returning id`;
      return id;
    };
    const key = PASS_KEYS[0]!;
    const cleanups: Array<() => Promise<void>> = [];
    type Scenario = { name: string; passKey: PassKey; expect: { status: number; code?: string }; prepare: () => Promise<{ orgId: string; body: unknown }> };
    const scenarios: Scenario[] = [
      {
        name: "the pass is switched off (409 not_on_sale)", passKey: key, expect: { status: 409, code: "not_on_sale" },
        prepare: async () => {
          h.registry.event_pass = false;
          cleanups.push(async () => { h.registry.event_pass = true; });
          return { orgId: comp.orgId, body: { competition_id: comp.compId, pass_key: key } };
        },
      },
      {
        name: "the body is not a pass checkout (400)", passKey: key, expect: { status: 400 },
        prepare: async () => ({ orgId: comp.orgId, body: { competition_id: comp.compId, pass_key: "event_pass_xl" } }),
      },
      {
        name: "the competition does not exist (404)", passKey: key, expect: { status: 404 },
        prepare: async () => ({ orgId: comp.orgId, body: { competition_id: randomUUID(), pass_key: key } }),
      },
      {
        name: "the competition is another organisation's (404)", passKey: key, expect: { status: 404 },
        prepare: async () => ({ orgId: comp.orgId, body: { competition_id: await mkComp(await mkOrg("community")), pass_key: key } }),
      },
      {
        // The L rung on an Enterprise org adds nothing, which is the gate's own premise (pass-checkout-plan-gate.test.ts).
        name: "the plan already includes everything the pass adds (400)", passKey: "event_pass_l", expect: { status: 400 },
        prepare: async () => {
          const orgId = await mkOrg("enterprise");
          return { orgId, body: { competition_id: await mkComp(orgId), pass_key: "event_pass_l" } };
        },
      },
      {
        name: "the competition already holds a pass (400)", passKey: key, expect: { status: 400 },
        prepare: async () => {
          const compId = await mkComp(comp.orgId);
          await sql`insert into competition_passes (competition_id, org_id, pass_key) values (${compId}, ${comp.orgId}, ${key})`;
          return { orgId: comp.orgId, body: { competition_id: compId, pass_key: key } };
        },
      },
      {
        name: "a payment for the competition was refused and not yet resolved (409)", passKey: key, expect: { status: 409 },
        prepare: async () => {
          const compId = await mkComp(comp.orgId);
          const ref = `pi_order_${randomUUID().slice(0, 10)}`;
          await sql`insert into pass_mint_refusals (stripe_ref, session_id, org_id, competition_id, pass_key, reason, expected_price_id, actual_price_id)
                    values (${ref}, ${"cs_" + ref}, ${comp.orgId}, ${compId}, ${key}, 'price_mismatch', ${STUB_ID[key]}, 'price_other')`;
          cleanups.push(async () => { await sql`delete from pass_mint_refusals where stripe_ref = ${ref}`; });
          return { orgId: comp.orgId, body: { competition_id: compId, pass_key: key } };
        },
      },
      {
        name: "the competition is over (410)", passKey: key, expect: { status: 410 },
        prepare: async () => ({ orgId: comp.orgId, body: { competition_id: endedCompId, pass_key: key } }),
      },
      {
        // `plans` is global, so the null is as short as the call and goes back in a `finally`. L is the rung nothing else in the shipped
        // flow sells, which keeps the window off the rung the sibling pass suites buy.
        name: "the rung has no synced price (503)", passKey: "event_pass_l", expect: { status: 503 },
        prepare: async () => {
          await sql`update plans set stripe_price_id_onetime = null where key = 'event_pass_l'`;
          cleanups.push(async () => { await sql`update plans set stripe_price_id_onetime = ${STUB_ID.event_pass_l} where key = 'event_pass_l'`; });
          return { orgId: comp.orgId, body: { competition_id: comp.compId, pass_key: "event_pass_l" } };
        },
      },
    ];

    let checked = 0;
    for (const sc of scenarios) {
      try {
        const { orgId, body } = await sc.prepare();
        h.activeOrgId = orgId;
        h.retrieve.mockClear();
        h.create.mockClear();
        h.live[STUB_ID[sc.passKey]] = wrong(sc.passKey);
        const res = await passCheckout(json(body));
        const out = (await res.json()) as { code?: string };
        expect([sc.name, res.status, out.code], sc.name).toEqual([sc.name, sc.expect.status, sc.expect.code]);
        expect(h.retrieve, `${sc.name}: Stripe was never asked for the price`).not.toHaveBeenCalled();
        expect(h.create, `${sc.name}: no session`).not.toHaveBeenCalled();
        checked++;
      } finally {
        for (const undo of cleanups.splice(0)) await undo();
        delete h.live[STUB_ID[sc.passKey]];
      }
    }
    console.info(`pass price guard order: ${checked} earlier refusals never asked Stripe for the price`);
    expect(checked).toBe(scenarios.length);
    expect(checked).toBeGreaterThanOrEqual(9);
    expect(drops(), "and nothing was paged").toEqual({ logged: 0, issues: 0 });
    expect(driftAlert, "no drift alert").not.toHaveBeenCalled();

    // The positive pair: the same harness, nothing refusing, and the guard DOES read the price (once) and answers the 502 the wrong price earns.
    h.activeOrgId = comp.orgId;
    h.retrieve.mockClear();
    h.live[STUB_ID[key]] = wrong(key);
    const control = await passCheckout(json({ competition_id: comp.compId, pass_key: key }));
    expect([control.status, (await control.json()).code], "control: with no earlier refusal the guard runs and refuses the wrong price").toEqual([502, "checkout_unavailable"]);
    expect(h.retrieve, "control: it asked Stripe exactly once").toHaveBeenCalledTimes(1);
  });

  it("a price Stripe cannot return opens no session either (it fails closed, as a server error)", async () => {
    h.activeOrgId = comp.orgId;
    h.retrieve.mockRejectedValueOnce(new Error("stripe is down"));
    const out = await checkout(PASS_KEYS[0]!, "usd");
    expect(out.status).toBe(500);
    expect(h.create).not.toHaveBeenCalled();
  });

  it("a refusal is logged with the price and what differs", async () => {
    const key = PASS_KEYS[0]!;
    const price = liveId("logged");
    await checkout(key, "usd", tablePassPrice(key, price, { eur: 1 }));
    const logged = errors.mock.calls.find((c: unknown[]) => (c[0] as { priceId?: string } | undefined)?.priceId === price);
    expect(logged, "a log.error line naming the drifted price").toBeDefined();
    expect(logged![0]).toMatchObject({ passKey: key, lookupKey: passSeed(key).lookup_key, drift: `eur: live 1, table ${passAmounts(key).eur}` });
    // Reported ONCE, by the guard: the route answers the 502 itself instead of re-throwing it to `handler`, which would capture and log
    // every HttpError >= 500 again on every tap.
    expect(
      errors.mock.calls.filter((c: unknown[]) => c[1] === "handler: HttpError reached 500"),
      "handler did not report the same refusal a second time",
    ).toEqual([]);
  });
});

describe.skipIf(!HAS_DB)("the pass price drift alert, queued on the outbox", () => {
  /** The queued row a refused checkout for `priceId` leaves: the once-key is `<price>:<lookup key>:<day>`. */
  const row = (key: PassKey, priceId: string, day: string) => ({
    ref_id: `${priceId}:${passSeed(key).lookup_key}:${day}`,
    dedupe_key: `${priceId}:${passSeed(key).lookup_key}:${day}`,
    status: "queued",
    recipient: staff,
    subject: `Event Pass price differs from the table: ${passSeed(key).lookup_key}`,
  });
  const refused = async (key: PassKey, priceId: string) => {
    const out = await checkout(key, "usd", tablePassPrice(key, priceId, { eur: 1 }));
    expect([out.status, out.body.code], "premise: the checkout was refused").toEqual([502, "checkout_unavailable"]);
  };

  it("a drifted price refuses the checkout and pages once, saying what differs", async () => {
    const key = PASS_KEYS[0]!;
    const day = utcDay(pinClock(new Date()));
    const price = liveId("once");

    await refused(key, price);

    expect(await staffRows(KIND, "stripe_price", price)).toEqual([row(key, price, day)]);
    expect(driftAlert, "what the alert says").toHaveBeenCalledWith({
      lookupKey: passSeed(key).lookup_key,
      priceId: price,
      drift: `eur: live 1, table ${passAmounts(key).eur}`,
    });
    expect(vi.mocked(captureError), "reported to Sentry once, by route").toHaveBeenCalledWith(
      expect.objectContaining({ code: "checkout_unavailable" }),
      expect.objectContaining({ route: "billing/pass-checkout.price_drift" }),
    );
    expect(drops(), "the alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });
  });

  it("a second drifted checkout the same day alerts once", async () => {
    const key = PASS_KEYS[0]!;
    const day = utcDay(pinClock(new Date()));
    const price = liveId("sameday");

    await refused(key, price);
    // The in-process Set would stop the second refusal before the alert; forgetting it (a deploy, a second instance) leaves the
    // once-key alone to hold the page to one.
    forgetPassPriceDriftAlertsForTests();
    await refused(key, price);

    expect(driftAlert, "premise: both refusals reached the alert").toHaveBeenCalledTimes(2);
    expect(await staffRows(KIND, "stripe_price", price)).toEqual([row(key, price, day)]);
    expect(drops(), "deduplicated, not dropped").toEqual({ logged: 0, issues: 0 });
  });

  it("the same process reports a drifted price to Sentry once a day, however many buyers tap", async () => {
    const key = PASS_KEYS[0]!;
    pinClock(new Date());
    const price = liveId("tap");
    for (let n = 0; n < 3; n++) await refused(key, price);
    const reported = vi.mocked(captureError).mock.calls.filter((c) => (c[1] as { route?: string }).route === "billing/pass-checkout.price_drift");
    expect(reported, "three refusals, one report").toHaveLength(1);
    expect(driftAlert).toHaveBeenCalledTimes(1);
  });

  it("the next UTC day's refused checkout pages again, with the same process still running", async () => {
    const key = PASS_KEYS[0]!;
    const today = pinClock(new Date());
    const price = liveId("nextday");

    await refused(key, price);
    const tomorrow = new Date(today.getTime() + 24 * 60 * 60 * 1000);
    vi.setSystemTime(tomorrow);
    await refused(key, price);

    expect(utcDay(tomorrow), "premise: the second refusal is on another UTC day").not.toBe(utcDay(today));
    expect(await staffRows(KIND, "stripe_price", price)).toEqual([row(key, price, utcDay(today)), row(key, price, utcDay(tomorrow))]);
    expect(drops(), "both queued, nothing dropped").toEqual({ logged: 0, issues: 0 });
  });

  it("a price that was re-minted (a new id) pages again, the same day", async () => {
    const key = PASS_KEYS[0]!;
    const day = utcDay(pinClock(new Date()));
    const first = liveId("mint1");
    const second = liveId("mint2");
    await refused(key, first);
    await refused(key, second);
    expect(await staffRows(KIND, "stripe_price", first)).toEqual([row(key, first, day)]);
    expect(await staffRows(KIND, "stripe_price", second)).toEqual([row(key, second, day)]);
  });
});
