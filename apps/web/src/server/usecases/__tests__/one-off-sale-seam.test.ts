// Affiliate (Revshare) reporting for the one-off products — the Event Pass, the Seazn credit packs and the AI credit packs — driven
// through the REAL producer and consumer (AGENTS.md "inert seam"): the session's `mode` and `metadata` come from the real checkout
// builders (buildPassCheckoutParams / buildRelayCheckoutParams / buildCreditPackCheckoutParams), the event goes through
// runEvent -> dispatch -> handleCheckoutCompleted -> the DB lookup of subscriptions.revshare_ref_code -> reportSale -> fetch. Only
// the network edge (fetch) is stubbed. Every expected figure below is typed from the affiliate rule (amount actually paid, i.e.
// amount_total after the discount, less tax) and the Revshare contract, never read back from the code under test.
//
// The sequence cases are the point: a redelivery, a session that settles later, a repeat buyer, a Pro subscription session that
// must NOT report here, a lookup that fails while the grant limb still has to run, and the ORDER: a payment the handler refuses or
// sends back (a duplicate pass, a payment already refunded, an unknown competition, a pack that cannot be granted) is not a sale, so
// the report follows fulfilment, and the grant has already landed when the POST goes out.
//
// Real Postgres required for the seam half; skipped without DATABASE_URL. The two pure functions are tested without one.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { buildEmbeddedCheckoutParams, buildPassCheckoutParams, recordPassPurchase } from "@/lib/billing";
import { buildCreditPackCheckoutParams, CREDIT_PACKS } from "@/lib/credit-packs";
import { buildRelayCheckoutParams } from "@/lib/relay-checkout";
import { streamPack } from "@/lib/stream-credit-packs";
import { runEvent } from "../billing-events";
import { oneOffSaleAmountCents, oneOffSaleKind, type OneOffSaleKind } from "../billing-events/one-off-sales";

// Linking a Stripe customer onto a billing group re-derives the card flag through a REAL Stripe round trip, which its own try/catch
// swallows (the stub has no `customers`, so it throws a TypeError inside that catch). The one call this suite OBSERVES is the refund of
// a duplicate Event Pass payment, which is how a test knows the duplicate branch was reached. Nothing leaves the process.
const stripeMock = vi.hoisted(() => ({ refundCreate: vi.fn() }));
vi.mock("@/lib/stripe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stripe")>()),
  getStripe: () => ({ refunds: { create: stripeMock.refundCreate } }),
}));

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const REVSHARE_URL = "https://www.revshare.so/api/referral";
const PROGRAM_ID = "6ac5012c6a42960a11fbb86b";
const RETURN_URL = "https://test.local/return";

type Product = OneOffSaleKind;
/** One row per product the owner decided affiliates are paid on. The figures are Stripe's own session fields: `list` is
 *  amount_subtotal, `total` is what the buyer paid (after the discount, tax included), and `reported` is the rule's answer
 *  (total less tax) typed by hand. The pass row carries tax so "never above amount_total, never the list price" is witnessed. */
const MONEY: Record<Product, { label: string; list: number; discount: number; tax: number; total: number; reported: number }> = {
  event_pass: { label: "Event Pass", list: 2998, discount: 1499, tax: 300, total: 1799, reported: 1499 },
  stream_credits: { label: "Seazn pack", list: 179, discount: 90, tax: 0, total: 89, reported: 89 },
  credit_pack: { label: "AI pack", list: 1000, discount: 250, tax: 0, total: 750, reported: 750 },
};
const PRODUCTS = Object.keys(MONEY) as Product[];
const EACH = PRODUCTS.map((p) => [MONEY[p].label, p] as const);

// ---------------------------------------------------------------------------------------------------------------------------------
// The two pure functions (no database)
// ---------------------------------------------------------------------------------------------------------------------------------

describe("oneOffSaleKind", () => {
  const base = { mode: "payment", payment_status: "paid" };
  const cases: Array<[string, Record<string, unknown>, OneOffSaleKind | null]> = [
    ["Seazn pack", { ...base, metadata: { kind: "stream_credits" } }, "stream_credits"],
    ["AI pack", { ...base, metadata: { kind: "credit_pack" } }, "credit_pack"],
    ["Event Pass", { ...base, metadata: { pass_key: "event_pass" } }, "event_pass"],
    ["Event Pass, a retired rung (the handler mints it as the one rung)", { ...base, metadata: { pass_key: "event_pass_l" } }, "event_pass"],
    ["unpaid (a delayed method that has not settled)", { ...base, payment_status: "unpaid", metadata: { kind: "credit_pack" } }, null],
    ["no_payment_required (a 100%-off code)", { ...base, payment_status: "no_payment_required", metadata: { pass_key: "event_pass" } }, null],
    ["a Pro subscription session", { mode: "subscription", payment_status: "paid", metadata: { org_id: "o" } }, null],
    ["a subscription session even if it carries a pass_key", { mode: "subscription", payment_status: "paid", metadata: { pass_key: "event_pass" } }, null],
    ["a setup session", { mode: "setup", payment_status: "paid", metadata: { kind: "credit_pack" } }, null],
    ["registration_group", { ...base, metadata: { kind: "registration_group", org_id: "o" } }, null],
    ["size_pack", { ...base, metadata: { kind: "size_pack", org_id: "o" } }, null],
    ["size_pack that somehow also carries a pass_key", { ...base, metadata: { kind: "size_pack", pass_key: "event_pass" } }, null],
    ["a payment session of no known product", { ...base, metadata: { org_id: "o" } }, null],
    ["no metadata at all", { ...base }, null],
  ];
  it.each(cases)("%s", (_name, session, want) => {
    expect(oneOffSaleKind(session as unknown as Stripe.Checkout.Session)).toBe(want);
  });
  it("swept every case (anti-vacuity)", () => {
    expect(cases.length).toBe(14);
    expect(new Set(cases.map(([, , want]) => want))).toEqual(new Set(["stream_credits", "credit_pack", "event_pass", null]));
  });
});

describe("oneOffSaleAmountCents", () => {
  // [amount_total, amount_tax, expected]: the amount paid, less tax, never above what was paid, never below zero.
  const cases: Array<[number | null, number | null | undefined, number]> = [
    [1799, 300, 1499], // the pass, 20% VAT
    [89, 0, 89], // a Seazn pack, no tax
    [750, undefined, 750], // Stripe gave no tax figure
    [750, null, 750],
    [100, 150, 0], // tax larger than the total: clamped to zero, never negative
    [0, 0, 0],
    [null, 0, 0], // no total at all
    [1000, -5, 1000], // a negative tax figure must not lift the amount above what was paid
    [-5, 0, 0], // a negative total (cannot happen) never reports a negative amount
  ];
  it.each(cases)("amount_total %s, amount_tax %s -> %s", (total, tax, want) => {
    const session = { amount_total: total, total_details: tax === undefined ? undefined : { amount_tax: tax } } as unknown as Stripe.Checkout.Session;
    expect(oneOffSaleAmountCents(session)).toBe(want);
  });
  it("a session with no total_details at all reports the whole amount", () => {
    expect(oneOffSaleAmountCents({ amount_total: 500 } as unknown as Stripe.Checkout.Session)).toBe(500);
  });
  it("swept every case (anti-vacuity)", () => {
    expect(cases.length).toBe(9);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// The seam: the real handler, the real lookup, the captured fetch
// ---------------------------------------------------------------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("one-off sales reach Revshare through handleCheckoutCompleted", () => {
  const s = uniq();
  const fetchMock = vi.fn();
  const revshareCalls = () => fetchMock.mock.calls.filter(([url]) => url === REVSHARE_URL);
  const bodyOf = (i: number) => JSON.parse(revshareCalls()[i][1].body as string);

  beforeEach(() => {
    stripeMock.refundCreate.mockReset();
    stripeMock.refundCreate.mockResolvedValue({ id: "re_test" });
    fetchMock.mockReset();
    fetchMock.mockResolvedValue({ ok: true, status: 200 });
    vi.stubGlobal("fetch", fetchMock);
    vi.stubEnv("REVSHARE_API_KEY", "rs_seam_key");
    vi.stubEnv("NEXT_PUBLIC_REVSHARE_ENABLED", "1");
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  afterAll(async () => {
    await sql.end({ timeout: 5 });
  });

  interface Buyer { orgId: string; compId: string; groupId: string | null; refCode: string | null }

  /** A paying group with (or without) an affiliate code and a stored Stripe customer, one org in it, one competition in the org. */
  async function seedBuyer(o: { refCode?: string | null; storedCustomer?: string | null; billingGroup?: boolean; plan?: string; stripeSub?: string } = {}): Promise<Buyer> {
    const t = uniq();
    const refCode = o.refCode === undefined ? `aff_os_${s}_${t}` : o.refCode;
    const [{ id: userId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified) values (${`os-${s}-${t}@test.local`}, 'Os Payer', true) returning id`;
    let groupId: string | null = null;
    if (o.billingGroup !== false) {
      [{ id: groupId }] = await sql<{ id: string }[]>`
        insert into subscriptions (owner_user_id, plan_key, status, stripe_customer_id, revshare_ref_code, stripe_subscription_id)
        values (${userId}, ${o.plan ?? "community"}, 'active', ${o.storedCustomer ?? null}, ${refCode}, ${o.stripeSub ?? null}) returning id`;
    }
    const [{ id: orgId }] = await sql<{ id: string }[]>`
      insert into organizations (name, slug, created_by, subscription_id)
      values (${`Os Org ${t}`}, ${`os-org-${s}-${t}`}, ${userId}, ${groupId}) returning id`;
    const [{ id: compId }] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug) values (${orgId}, ${`Os Cup ${t}`}, ${`os-cup-${s}-${t}`}) returning id`;
    return { orgId, compId, groupId, refCode };
  }

  /** Metadata and mode as the REAL builders write them, so a change to a builder moves this suite with it. */
  function builtParams(product: Product, b: Pick<Buyer, "orgId" | "compId">): { mode: string; metadata: Record<string, string> } {
    const params =
      product === "event_pass"
        ? buildPassCheckoutParams({ priceId: "price_os", orgId: b.orgId, competitionId: b.compId, passKey: "event_pass", competitionName: "Os Cup", returnUrl: RETURN_URL })
        : product === "stream_credits"
          ? buildRelayCheckoutParams({ priceId: "price_os", orgId: b.orgId, pack: streamPack(1)!, returnUrl: RETURN_URL })
          : buildCreditPackCheckoutParams({ priceId: "price_os", orgId: b.orgId, packKey: "credits_10", credits: CREDIT_PACKS.credits_10.credits, returnUrl: RETURN_URL });
    return { mode: params.mode as string, metadata: params.metadata as Record<string, string> };
  }

  interface SessionOver {
    id?: string;
    status?: string;
    customer?: string | null;
    currency?: string;
    total?: number | null;
    tax?: number;
    discount?: number;
    list?: number;
    mode?: string;
    metadata?: Record<string, string | undefined>;
  }
  function sessionFor(product: Product, b: Pick<Buyer, "orgId" | "compId">, over: SessionOver = {}): Stripe.Checkout.Session {
    const m = MONEY[product];
    const built = builtParams(product, b);
    const id = over.id ?? `cs_os_${uniq()}`;
    const total = over.total === undefined ? m.total : over.total;
    return {
      id,
      object: "checkout.session",
      mode: over.mode ?? built.mode,
      payment_status: over.status ?? "paid",
      currency: over.currency ?? "gbp",
      customer: over.customer === undefined ? null : over.customer,
      payment_intent: `pi_${id}`,
      amount_total: total,
      amount_subtotal: over.list ?? m.list,
      total_details: { amount_discount: over.discount ?? m.discount, amount_tax: over.tax ?? m.tax, amount_shipping: 0 },
      metadata: { ...built.metadata, ...(over.metadata ?? {}) },
    } as unknown as Stripe.Checkout.Session;
  }
  const evt = (type: string, session: Stripe.Checkout.Session): Stripe.Event =>
    ({ id: `evt_os_${uniq()}`, type, data: { object: session } }) as unknown as Stripe.Event;
  const completed = (session: Stripe.Checkout.Session) => evt("checkout.session.completed", session);

  /** Did the product's own grant limb run for this session? (Each reads a different table; the report must never take it away.) */
  async function granted(product: Product, b: Pick<Buyer, "compId">, session: Stripe.Checkout.Session): Promise<boolean> {
    const rows =
      product === "event_pass"
        ? await sql`select 1 from competition_passes where competition_id = ${b.compId}`
        : product === "stream_credits"
          ? await sql`select 1 from org_stream_credits where stripe_event_id = ${session.id}`
          : await sql`select 1 from ai_credit_ledger where ref = ${session.payment_intent as string}`;
    return rows.length === 1;
  }

  /** The positive control for every "reports nothing" case: the SAME buyer, an ordinary paid session, exactly one POST. It proves the
   *  absence just asserted was the case under test and not a dead attribution, a dead stub or a switched-off integration. */
  async function expectLiveControl(product: Product, buyer?: Buyer): Promise<void> {
    const b = buyer ?? (await seedBuyer());
    // Its own competition: a second pass for a competition that already holds one is a duplicate the handler sends back.
    const [{ id: compId }] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug) values (${b.orgId}, ${`Os Control ${uniq()}`}, ${`os-control-${s}-${uniq()}`}) returning id`;
    fetchMock.mockClear();
    const control = sessionFor(product, { orgId: b.orgId, compId });
    await runEvent(completed(control));
    expect(revshareCalls()).toHaveLength(1);
    expect(bodyOf(0).ref_code).toBe(b.refCode);
  }

  /** Every error line a revshare module logged (the module's own catch, or reportSale's): an up-front refusal logs none. */
  const revshareErrors = (spy: { mock: { calls: unknown[][] } }) =>
    spy.mock.calls.filter(([, msg]) => typeof msg === "string" && msg.startsWith("revshare:"));

  it("covers all three products the owner decided affiliates are paid on (anti-vacuity)", () => {
    expect(PRODUCTS).toEqual(["event_pass", "stream_credits", "credit_pack"]);
  });

  // --- the headline -----------------------------------------------------------------------------------------------------------

  it.each(EACH)("%s: reports once, at the amount paid (after the discount, less tax), under the paying group's code", async (_label, product) => {
    const buyerCustomer = `cus_buyer_${s}_${uniq()}`; // a Stripe customer is stored on one group only (unique), so each case has its own
    const b = await seedBuyer({ storedCustomer: `cus_stored_${s}_${uniq()}` });
    const session = sessionFor(product, b, { customer: buyerCustomer });
    await runEvent(completed(session));
    expect(revshareCalls()).toHaveLength(1);
    const [, init] = revshareCalls()[0];
    expect(init.headers["x-api-key"]).toBe("rs_seam_key");
    expect(bodyOf(0)).toEqual({
      ref_code: b.refCode,
      program_id: PROGRAM_ID,
      spent_amount: MONEY[product].reported,
      currency: "GBP",
      transaction_id: session.id,
      customer_id: buyerCustomer,
    });
    // The amount is what was PAID, not the list price and not the paid amount with tax.
    expect(bodyOf(0).spent_amount).not.toBe(MONEY[product].list);
    expect(await granted(product, b, session)).toBe(true);
  });

  it("the pass reports 1499 from amount_total 1799 and amount_tax 300 (the brief's own figures)", async () => {
    const b = await seedBuyer();
    await runEvent(completed(sessionFor("event_pass", b, { total: 1799, tax: 300 })));
    expect(bodyOf(0).spent_amount).toBe(1499);
  });

  it("the Seazn pack reports 89 from amount_total 89 and no tax", async () => {
    const b = await seedBuyer();
    await runEvent(completed(sessionFor("stream_credits", b, { total: 89, tax: 0 })));
    expect(bodyOf(0).spent_amount).toBe(89);
  });

  it.each(EACH)("%s: the transaction currency is the SESSION's, upper-cased (usd stays usd)", async (_label, product) => {
    const b = await seedBuyer();
    await runEvent(completed(sessionFor(product, b, { currency: "usd" })));
    expect(bodyOf(0).currency).toBe("USD");
  });

  // --- redelivery and sequences -----------------------------------------------------------------------------------------------

  it.each(EACH)("%s: the same event delivered twice reports once (the ledger claim)", async (_label, product) => {
    const b = await seedBuyer();
    const event = completed(sessionFor(product, b));
    expect(await runEvent(event)).toBe(true);
    expect(await runEvent(event)).toBe(false);
    expect(revshareCalls()).toHaveLength(1);
  });

  it.each(EACH)("%s: a repeat buyer's SECOND purchase reports again, under a NEW transaction id and the same customer", async (_label, product) => {
    const b = await seedBuyer({ storedCustomer: `cus_repeat_${s}_${uniq()}` });
    // A second pass for the SAME competition is a duplicate the handler sends straight back, so the pass case buys for another competition.
    const [{ id: otherComp }] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug) values (${b.orgId}, ${`Os Cup 2 ${uniq()}`}, ${`os-cup-2-${s}-${uniq()}`}) returning id`;
    const first = sessionFor(product, b);
    const second = sessionFor(product, { orgId: b.orgId, compId: otherComp });
    await runEvent(completed(first));
    await runEvent(completed(second));
    expect(revshareCalls()).toHaveLength(2);
    expect(bodyOf(0).transaction_id).toBe(first.id);
    expect(bodyOf(1).transaction_id).toBe(second.id);
    expect(bodyOf(0).transaction_id).not.toBe(bodyOf(1).transaction_id);
    expect(bodyOf(0).customer_id).toBe(bodyOf(1).customer_id);
  });

  it("a Seazn pack that settles LATER (delayed method): the unpaid completion reports nothing, the async success reports once", async () => {
    const b = await seedBuyer();
    const unpaid = sessionFor("stream_credits", b, { status: "unpaid" });
    await runEvent(completed(unpaid));
    expect(revshareCalls()).toHaveLength(0);
    expect(await granted("stream_credits", b, unpaid)).toBe(false);
    const paid = { ...unpaid, payment_status: "paid" } as Stripe.Checkout.Session;
    await runEvent(evt("checkout.session.async_payment_succeeded", paid));
    expect(revshareCalls()).toHaveLength(1);
    expect(bodyOf(0).transaction_id).toBe(unpaid.id);
    expect(bodyOf(0).spent_amount).toBe(MONEY.stream_credits.reported);
    expect(await granted("stream_credits", b, paid)).toBe(true);
  });

  it("two DIFFERENT events for one session carry the SAME transaction id, so Revshare keeps one sale", async () => {
    const b = await seedBuyer();
    const session = sessionFor("stream_credits", b);
    await runEvent(completed(session));
    await runEvent(evt("checkout.session.async_payment_succeeded", session));
    expect(revshareCalls().length).toBeGreaterThanOrEqual(1);
    expect(new Set(revshareCalls().map((_c, i) => bodyOf(i).transaction_id))).toEqual(new Set([session.id]));
  });

  // --- what is NOT reported ---------------------------------------------------------------------------------------------------

  const NOT_PAID = [
    ["unpaid", "unpaid"],
    ["no_payment_required", "no_payment_required"],
  ] as const;
  for (const [statusLabel, status] of NOT_PAID) {
    it.each(EACH)(`%s: a ${statusLabel} session reports nothing (and a paid one from the same buyer still does)`, async (_label, product) => {
      const b = await seedBuyer();
      await runEvent(completed(sessionFor(product, b, { status })));
      expect(revshareCalls()).toHaveLength(0);
      await expectLiveControl(product, b);
    });
  }

  it.each(EACH)("%s: a 100%%-off session (no_payment_required, nothing collected) reports nothing but the grant still runs", async (_label, product) => {
    const b = await seedBuyer();
    const m = MONEY[product];
    const session = sessionFor(product, b, { status: "no_payment_required", total: 0, tax: 0, discount: m.list });
    await runEvent(completed(session));
    expect(revshareCalls()).toHaveLength(0);
    expect(await granted(product, b, session)).toBe(true);
    await expectLiveControl(product, b);
  });

  it.each(EACH)("%s: a paid session whose total is 0 reports nothing", async (_label, product) => {
    const b = await seedBuyer();
    await runEvent(completed(sessionFor(product, b, { total: 0, tax: 0, discount: MONEY[product].list })));
    expect(revshareCalls()).toHaveLength(0);
    await expectLiveControl(product, b);
  });

  it.each(EACH)("%s: tax larger than the total clamps to 0 and reports nothing (the guard is reached)", async (_label, product) => {
    const b = await seedBuyer();
    await runEvent(completed(sessionFor(product, b, { total: 100, tax: 150 })));
    expect(revshareCalls()).toHaveLength(0);
    await expectLiveControl(product, b);
  });

  it.each(EACH)("%s: a group with no affiliate code reports nothing", async (_label, product) => {
    const b = await seedBuyer({ refCode: null });
    await runEvent(completed(sessionFor(product, b)));
    expect(revshareCalls()).toHaveLength(0);
    const attributed = await seedBuyer();
    fetchMock.mockClear();
    await runEvent(completed(sessionFor(product, attributed)));
    expect(revshareCalls()).toHaveLength(1);
  });

  it.each(EACH)("%s: an org with no billing group reports nothing and does not throw", async (_label, product) => {
    const b = await seedBuyer({ billingGroup: false });
    expect(b.groupId).toBeNull();
    const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
    await expect(runEvent(completed(sessionFor(product, b)))).resolves.toBe(true);
    expect(revshareCalls()).toHaveLength(0);
    expect(revshareErrors(errorLog)).toEqual([]); // a null group id matches no row: nothing to catch
    await expectLiveControl(product);
  });

  it.each(EACH)("%s: a session with no org_id reports nothing and does not throw", async (_label, product) => {
    const b = await seedBuyer();
    const session = sessionFor(product, b, { metadata: { org_id: undefined } });
    delete (session.metadata as Record<string, string | undefined>).org_id;
    const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
    await expect(runEvent(completed(session))).resolves.toBe(true);
    expect(revshareCalls()).toHaveLength(0);
    expect(revshareErrors(errorLog)).toEqual([]); // refused up front, not by the catch
    await expectLiveControl(product, b);
  });

  it.each(EACH)("%s: a session with no currency reports nothing and does not throw", async (_label, product) => {
    const b = await seedBuyer();
    const session = sessionFor(product, b);
    (session as { currency: string | null }).currency = null;
    const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
    await expect(runEvent(completed(session))).resolves.toBe(true);
    expect(revshareCalls()).toHaveLength(0);
    expect(revshareErrors(errorLog)).toEqual([]); // refused up front, not by reportSale's own catch
    await expectLiveControl(product, b);
  });

  it("a registration_group session is untouched: not reported, and the same shape as an AI pack IS", async () => {
    const b = await seedBuyer();
    const entry = sessionFor("credit_pack", b, { metadata: { kind: "registration_group" } });
    delete (entry.metadata as Record<string, string | undefined>).pack_key;
    delete (entry.metadata as Record<string, string | undefined>).credits;
    await expect(runEvent(completed(entry))).resolves.toBe(true);
    expect(revshareCalls()).toHaveLength(0);
    await expectLiveControl("credit_pack", b);
  });

  it("a size_pack session is not reported", async () => {
    const b = await seedBuyer();
    const sized = sessionFor("credit_pack", b, { metadata: { kind: "size_pack" } });
    await expect(runEvent(completed(sized))).resolves.toBe(true);
    expect(revshareCalls()).toHaveLength(0);
    await expectLiveControl("credit_pack", b);
  });

  // --- a payment the handler refuses or sends back is not a sale -----------------------------------------------------------------

  it("a DUPLICATE Event Pass payment (sent straight back) is not reported; the first payment for that competition is", async () => {
    const b = await seedBuyer();
    const first = sessionFor("event_pass", b);
    await runEvent(completed(first));
    expect(revshareCalls()).toHaveLength(1);
    expect(bodyOf(0).transaction_id).toBe(first.id);
    stripeMock.refundCreate.mockClear();
    fetchMock.mockClear();
    const duplicate = sessionFor("event_pass", b); // a second owner / second tab pays for the already-passed competition
    await runEvent(completed(duplicate));
    expect(stripeMock.refundCreate).toHaveBeenCalledTimes(1); // the duplicate branch WAS reached
    expect(stripeMock.refundCreate.mock.calls[0][0]).toEqual({ payment_intent: duplicate.payment_intent });
    expect(revshareCalls()).toHaveLength(0);
    const [row] = await sql<{ stripe_payment_intent: string }[]>`select stripe_payment_intent from competition_passes where competition_id = ${b.compId}`;
    expect(row.stripe_payment_intent).toBe(first.payment_intent); // the original pass is untouched
    await expectLiveControl("event_pass", b);
  });

  it("a payment that was already refunded before the purchase was recorded is not reported", async () => {
    const b = await seedBuyer();
    const session = sessionFor("event_pass", b);
    await sql`insert into reversed_payments (stripe_payment_intent) values (${session.payment_intent as string})`;
    await expect(runEvent(completed(session))).resolves.toBe(true);
    expect(await granted("event_pass", b, session)).toBe(false); // nothing was bought
    expect(revshareCalls()).toHaveLength(0);
    await expectLiveControl("event_pass", b);
  });

  it("a pass paid for a competition this database does not have is not reported", async () => {
    const b = await seedBuyer();
    const session = sessionFor("event_pass", { orgId: b.orgId, compId: randomUUID() });
    const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
    await expect(runEvent(completed(session))).resolves.toBe(true);
    expect(errorLog.mock.calls.some(([, msg]) => typeof msg === "string" && msg.includes("the competition does not exist in this database"))).toBe(true);
    expect(revshareCalls()).toHaveLength(0);
    await expectLiveControl("event_pass", b);
  });

  it("a pass session with no competition_id is not reported", async () => {
    const b = await seedBuyer();
    const session = sessionFor("event_pass", b);
    delete (session.metadata as Record<string, string | undefined>).competition_id;
    await expect(runEvent(completed(session))).resolves.toBe(true);
    expect(revshareCalls()).toHaveLength(0);
    await expectLiveControl("event_pass", b);
  });

  it("a pass the reconcile-on-return page recorded first IS reported by the webhook (a same-intent replay is the sale, not a duplicate)", async () => {
    const b = await seedBuyer();
    const session = sessionFor("event_pass", b);
    await recordPassPurchase({ orgId: b.orgId, competitionId: b.compId, passKey: "event_pass", paymentIntent: session.payment_intent as string });
    await runEvent(completed(session));
    expect(stripeMock.refundCreate).not.toHaveBeenCalled();
    expect(revshareCalls()).toHaveLength(1);
    expect(bodyOf(0).transaction_id).toBe(session.id);
  });

  it("a paid AI pack the handler could not grant (no credits snapshot, unknown pack) is not reported", async () => {
    const b = await seedBuyer();
    const session = sessionFor("credit_pack", b, { metadata: { pack_key: "credits_nope" } });
    delete (session.metadata as Record<string, string | undefined>).credits;
    const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
    await expect(runEvent(completed(session))).resolves.toBe(true);
    expect(errorLog.mock.calls.some(([, msg]) => typeof msg === "string" && msg.includes("paid but ungranted"))).toBe(true);
    expect(await granted("credit_pack", b, session)).toBe(false);
    expect(revshareCalls()).toHaveLength(0);
    await expectLiveControl("credit_pack", b);
  });

  it("a paid Seazn pack the handler could not grant (no credits snapshot, unknown pack) is not reported", async () => {
    const b = await seedBuyer();
    const session = sessionFor("stream_credits", b, { metadata: { pack: "99" } });
    delete (session.metadata as Record<string, string | undefined>).credits;
    const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
    await expect(runEvent(completed(session))).resolves.toBe(true);
    expect(errorLog.mock.calls.some(([, msg]) => typeof msg === "string" && msg.includes("paid but ungranted"))).toBe(true);
    expect(await granted("stream_credits", b, session)).toBe(false);
    expect(revshareCalls()).toHaveLength(0);
    await expectLiveControl("stream_credits", b);
  });

  it.each(EACH)("%s: the grant has already landed when the POST goes out (the report follows fulfilment, never delays it)", async (_label, product) => {
    const b = await seedBuyer();
    const session = sessionFor(product, b);
    const grantedAtPost: boolean[] = [];
    fetchMock.mockImplementation(async () => {
      grantedAtPost.push(await granted(product, b, session));
      return { ok: true, status: 200 };
    });
    await runEvent(completed(session));
    expect(grantedAtPost).toEqual([true]);
  });

  it.each(EACH)("%s: the customer link and the currency pin are written before the POST goes out (a slow Revshare delays neither)", async (_label, product) => {
    const b = await seedBuyer({ storedCustomer: null });
    const customer = `cus_link_${s}_${uniq()}`;
    const session = sessionFor(product, b, { customer, currency: "eur" });
    const written = async () =>
      (await sql<{ stripe_customer_id: string | null; currency: string | null }[]>`select stripe_customer_id, currency from subscriptions where id = ${b.groupId}`)[0];
    expect(await written()).toEqual({ stripe_customer_id: null, currency: null }); // the pre-state: neither write has happened yet
    const writtenAtPost: Array<Awaited<ReturnType<typeof written>>> = [];
    fetchMock.mockImplementation(async () => {
      writtenAtPost.push(await written());
      return { ok: true, status: 200 };
    });
    await runEvent(completed(session));
    expect(writtenAtPost).toEqual([{ stripe_customer_id: customer, currency: "eur" }]);
  });

  // --- Pro has its own path ---------------------------------------------------------------------------------------------------

  const proInvoice = (subId: string, customer: string, invoiceId: string, amount: number): Stripe.Event =>
    ({
      id: `evt_os_inv_${uniq()}`,
      type: "invoice.payment_succeeded",
      data: {
        object: {
          object: "invoice",
          id: invoiceId,
          customer,
          amount_paid: amount,
          total_excluding_tax: amount,
          currency: "gbp",
          billing_reason: "subscription_create",
          metadata: {},
          lines: { data: [] },
          parent: { subscription_details: { subscription: subId } },
        } as unknown as Stripe.Invoice,
      },
    }) as unknown as Stripe.Event;

  it.each(["checkout first", "invoice first"] as const)(
    "a Pro subscription is reported once, by its invoice, never by its checkout session (%s)",
    async (order) => {
      const subId = `sub_os_${s}_${uniq()}`;
      const cus = `cus_pro_${s}_${uniq()}`;
      const b = await seedBuyer({ plan: "pro", stripeSub: subId, storedCustomer: cus });
      const proParams = buildEmbeddedCheckoutParams({ priceId: "price_pro", orgId: b.orgId, returnUrl: RETURN_URL, trialDays: 0, subscriptionId: b.groupId! });
      expect(proParams.mode).toBe("subscription");
      const session = {
        id: `cs_pro_${uniq()}`,
        object: "checkout.session",
        mode: proParams.mode,
        payment_status: "paid",
        currency: "gbp",
        customer: cus,
        subscription: subId,
        amount_total: 1499,
        amount_subtotal: 1499,
        total_details: { amount_discount: 0, amount_tax: 0, amount_shipping: 0 },
        metadata: proParams.metadata,
      } as unknown as Stripe.Checkout.Session;
      const invoiceId = `in_os_${uniq()}`;
      const steps = order === "checkout first" ? [completed(session), proInvoice(subId, cus, invoiceId, 1499)] : [proInvoice(subId, cus, invoiceId, 1499), completed(session)];
      for (const step of steps) await runEvent(step);
      expect(revshareCalls()).toHaveLength(1);
      expect(bodyOf(0).transaction_id).toBe(invoiceId);
      expect(bodyOf(0).transaction_id).not.toBe(session.id);
      expect(bodyOf(0).spent_amount).toBe(1499);
      expect(bodyOf(0).ref_code).toBe(b.refCode);
    },
  );

  // --- failure isolation ------------------------------------------------------------------------------------------------------

  it.each(EACH)("%s: a database error in the group lookup is logged and swallowed, and the grant limb still runs", async (_label, product) => {
    const b = await seedBuyer();
    // A malformed group stamp makes the REAL lookup (checkoutGroupId) raise a database error (invalid uuid), on a stamp no builder writes.
    const session = sessionFor(product, b, { metadata: { subscription_id: "not-a-uuid" } });
    const errorLog = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const event = completed(session);
    await expect(runEvent(event)).resolves.toBe(true);
    expect(revshareCalls()).toHaveLength(0);
    expect(await granted(product, b, session)).toBe(true);
    const reported = errorLog.mock.calls.filter(([, msg]) => typeof msg === "string" && msg.startsWith("revshare: one-off sale report failed"));
    expect(reported).toHaveLength(1);
    expect((reported[0][0] as { sessionId: string }).sessionId).toBe(session.id);
    const [row] = await sql<{ processed_at: Date | null }[]>`select processed_at from billing_events where id = ${event.id}`;
    expect(row.processed_at).not.toBeNull();
  });

  it.each(EACH)("%s: a Revshare outage never fails the webhook and the grant still lands", async (_label, product) => {
    const b = await seedBuyer();
    fetchMock.mockRejectedValue(new Error("revshare down"));
    const session = sessionFor(product, b);
    await expect(runEvent(completed(session))).resolves.toBe(true);
    expect(revshareCalls()).toHaveLength(1);
    expect(await granted(product, b, session)).toBe(true);
  });

  it("master switch off (stg: dummy key + 0): nothing is reported, the grant lands, the event is processed", async () => {
    vi.stubEnv("NEXT_PUBLIC_REVSHARE_ENABLED", "0");
    const b = await seedBuyer();
    const session = sessionFor("event_pass", b);
    const event = completed(session);
    await runEvent(event);
    expect(revshareCalls()).toHaveLength(0);
    expect(await granted("event_pass", b, session)).toBe(true);
    const [row] = await sql<{ processed_at: Date | null }[]>`select processed_at from billing_events where id = ${event.id}`;
    expect(row.processed_at).not.toBeNull();
    // Switched back on, the same buyer reports: the silence above was the switch, not a dead attribution.
    vi.stubEnv("NEXT_PUBLIC_REVSHARE_ENABLED", "1");
    await expectLiveControl("event_pass", b);
  });

  // --- the customer id ---------------------------------------------------------------------------------------------------------

  it.each(EACH)("%s: customer id is the session's customer when it has one (even when the group stores another)", async (_label, product) => {
    const sessionCustomer = `cus_session_${s}_${uniq()}`;
    const stored = `cus_stored_${s}_${uniq()}`;
    const b = await seedBuyer({ storedCustomer: stored });
    await runEvent(completed(sessionFor(product, b, { customer: sessionCustomer })));
    expect(bodyOf(0).customer_id).toBe(sessionCustomer);
    expect(bodyOf(0).customer_id).not.toBe(stored);
  });

  it.each(EACH)("%s: with no session customer, the group's stored Stripe customer", async (_label, product) => {
    const stored = `cus_stored_${s}_${uniq()}`;
    const b = await seedBuyer({ storedCustomer: stored });
    await runEvent(completed(sessionFor(product, b, { customer: null })));
    expect(bodyOf(0).customer_id).toBe(stored);
  });

  it.each(EACH)("%s: with neither, the billing group's id", async (_label, product) => {
    const b = await seedBuyer({ storedCustomer: null });
    await runEvent(completed(sessionFor(product, b, { customer: null })));
    expect(b.groupId).not.toBeNull();
    expect(bodyOf(0).customer_id).toBe(b.groupId);
  });
});
