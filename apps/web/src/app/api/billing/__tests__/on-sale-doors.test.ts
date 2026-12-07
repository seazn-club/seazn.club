// A3: one on-sale switch per sellable, checked at every sale door. DB-backed; the registry (config/on-sale.json) is replaced by a
// mutable object so the REAL `onSale` / `requireOnSale` run against a flipped switch, and every door below is the production route
// (pass-checkout, relay-checkout, credit-pack-checkout) or usecase (setSeaznOffered). Only the identity seams (who is signed in) and
// Stripe are doubled; Stripe is a fake shaped like the SDK, so a door that opens a session is counted, never guessed at.
//
// Three claims, each swept over the registry (`checked` is printed and compared with SELLABLE_IDS, zero fails):
//   1. a door matrix: with ONE sellable off, its door answers 409 `not_on_sale` having opened no Stripe session and written nothing,
//      and every OTHER door still proceeds (a door that read the wrong id, or any id, is a red);
//   2. I10: a session opened while the sellable is on sale and completed after EVERY switch is off is fulfilled once, and a replay of
//      the webhook (the claim and the writer's own floor, each on its own) writes nothing;
//   3. already bought keeps working with every switch off: an existing pass lifts its competition, bought Seazn credits and bought AI
//      credits still spend.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

const h = vi.hoisted(() => ({
  registry: {} as Record<string, boolean>,
  shipped: {} as Record<string, boolean>,
  activeOrgId: null as string | null,
  billingOrgId: null as string | null,
  user: { id: "", email: "buyer@test.local", display_name: "Buyer", avatar_url: null, timezone: null, locale: null } as {
    id: string; email: string; display_name: string; avatar_url: null; timezone: null; locale: null;
  },
  create: vi.fn(),
  retrieve: vi.fn(),
  pricesList: vi.fn(),
  priceRetrieve: vi.fn(),
  listLineItems: vi.fn(),
}));

// The registry, as a mutable object. `default` is what `import onSaleJson from "@/config/on-sale.json"` reads, and `onSale`'s default
// parameter reads it AT CALL TIME, so flipping a key here is exactly flipping the config.
vi.mock("@/config/on-sale.json", async (importOriginal) => {
  const actual = await importOriginal<{ default: Record<string, boolean> }>();
  Object.assign(h.shipped, actual.default);
  Object.assign(h.registry, actual.default);
  return { default: h.registry };
});

vi.mock("@/lib/stripe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stripe")>()),
  getStripe: () => ({
    checkout: { sessions: { create: h.create, listLineItems: h.listLineItems, retrieve: h.retrieve } },
    // `retrieve` is the pass checkout's drift guard (lib/pass-price-guard.ts): the live price it is about to charge.
    prices: { list: h.pricesList, retrieve: h.priceRetrieve },
    paymentMethods: { list: vi.fn().mockResolvedValue({ data: [] }) },
    refunds: { create: vi.fn().mockResolvedValue({ id: "re_test" }) },
  }),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: vi.fn(async () => h.user),
  getActiveOrgId: vi.fn(async () => h.activeOrgId),
  requireOrgRole: vi.fn(async () => ({ user: h.user, role: "owner" as const })),
}));
vi.mock("@/server/usecases/billing-manage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/server/usecases/billing-manage")>()),
  requireBillingOwner: vi.fn(async () => ({ orgId: h.billingOrgId, subscriptionId: randomUUID() })),
}));
vi.mock("@/lib/currency-server", () => ({ preferredCurrency: vi.fn(async () => "usd") }));
vi.mock("@/lib/sentry", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/sentry")>()), captureError: vi.fn() }));

import { sql } from "@/lib/db";
import { CREDIT_PACKS } from "@/lib/credit-packs";
import { balance, packBalance, reserve, walletIdFor } from "@/lib/credits";
import { invalidateOrgEntitlements, getLimit } from "@/lib/entitlements";
import { recordPassPurchase, reconcilePassCheckout } from "@/lib/billing";
import { SELLABLE_IDS, type SellableId } from "@/lib/on-sale";
import { fetchPassCheckoutClientSecret } from "@/lib/billing-checkout-client";
import { passCheckoutErrorKey } from "@/lib/pass-ladder";
import { STREAM_CREDIT_PACKS, streamPack, streamPackPriceAmounts } from "@/lib/stream-credit-packs";
import { runEvent, processStripeEvent } from "@/server/usecases/billing-events";
import { seedOrg } from "@/server/usecases/__tests__/_rig";
import { consumeForSession, creditBalance, creditBreakdown } from "@/server/usecases/stream-credits";
import { reconcileStreamCreditsCheckout } from "@/server/usecases/stream-credits-checkout";
import { setSeaznOffered, seaznOfferOf } from "@/server/usecases/stream-targets";
import { streamRig } from "@/server/relay/__tests__/_session-rig";
import { retrieveInSyncPassPrice } from "@/lib/__tests__/_pass-price-fixture";
import { POST as passCheckout } from "../pass-checkout/route";
import { POST as relayCheckout } from "../relay-checkout/route";
import { POST as creditPackCheckout } from "../credit-pack-checkout/route";

const HAS_DB = !!process.env.DATABASE_URL;
const ids = [...SELLABLE_IDS];
const AI_IDS = ids.filter((id) => Object.hasOwn(CREDIT_PACKS, id));
const STREAM_IDS = ids.filter((id) => id.startsWith("stream_pack_"));
const PASS_IDS = ids.filter((id) => id === "event_pass");
const STRIPE_IDS = [...PASS_IDS, ...STREAM_IDS, ...AI_IDS];

const setAll = (on: boolean) => {
  for (const id of ids) h.registry[id] = on;
};
const setOnly = (id: SellableId, on: boolean) => {
  setAll(true);
  h.registry[id] = on;
};

// ---- fixtures ---------------------------------------------------------------------------------------------------

let passOrg: { orgId: string; compId: string };
let relayRig: Awaited<ReturnType<typeof streamRig>>;
let relayOrgId: string;
let aiOrgId: string;
let seaznAuth: Awaited<ReturnType<typeof seedOrg>>["auth"];
let priorOnetime: string | null = null;

async function communityOrgWithComp(): Promise<{ orgId: string; compId: string }> {
  const suffix = randomUUID().slice(0, 8);
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug) values (${"Sale Org " + suffix}, ${"sale-org-" + suffix}) returning id`;
  const [{ id: compId }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug) values (${orgId}, ${"Sale Cup " + suffix}, ${"sale-cup-" + suffix}) returning id`;
  await sql`with _seed_sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency)
      values (${h.user.id}, 'community', 'active', 'usd') returning id)
    update organizations set subscription_id = (select id from _seed_sub) where id = ${orgId}`;
  return { orgId, compId };
}

beforeAll(async () => {
  if (!HAS_DB) return;
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`on-sale-${randomUUID().slice(0, 8)}@test.local`}, 'On Sale Buyer', true) returning id`;
  h.user.id = id;
  passOrg = await communityOrgWithComp();
  relayRig = await streamRig();
  relayOrgId = relayRig.orgId;
  aiOrgId = (await seedOrg()).auth.orgId;
  seaznAuth = (await seedOrg()).auth;
  // `plans` is global and the pass door 503s without a one-time price id: capture and restore it, with the literal the sibling pass suites use.
  const [prior] = await sql<{ id: string | null }[]>`select stripe_price_id_onetime as id from plans where key = 'event_pass'`;
  priorOnetime = prior?.id ?? null;
  await sql`update plans set stripe_price_id_onetime = 'price_test_pass' where key = 'event_pass'`;
});
afterAll(async () => {
  if (!HAS_DB) return;
  await sql`update plans set stripe_price_id_onetime = ${priorOnetime} where key = 'event_pass'`;
});

beforeEach(async () => {
  // One pass per competition, forever: a test that fulfilled one leaves the pass door refusing, so each test starts without it.
  if (HAS_DB && passOrg) await sql`delete from competition_passes where competition_id = ${passOrg.compId}`;
  setAll(true);
  h.create.mockReset().mockImplementation(async (params: Stripe.Checkout.SessionCreateParams) => ({
    id: `cs_${randomUUID().slice(0, 12)}`, client_secret: "cs_secret", metadata: params.metadata,
  }));
  // The live price for a lookup key: the table's own amounts for a Seazn pack (the drift guard compares them), an id for the rest.
  h.pricesList.mockReset().mockImplementation(async (q: { lookup_keys: string[] }) => {
    const key = q.lookup_keys[0]!;
    const pack = STREAM_CREDIT_PACKS.find((p) => p.lookupKey === key);
    if (pack) {
      const want = streamPackPriceAmounts(pack);
      return { data: [{ id: `price_${key}`, currency: want.currency, unit_amount: want.unit_amount, currency_options: want.currency_options }] };
    }
    return { data: [{ id: `price_${key}` }] };
  });
  h.priceRetrieve.mockReset().mockImplementation(retrieveInSyncPassPrice);
  h.listLineItems.mockReset().mockResolvedValue({ data: [{ price: { id: "price_test_pass" } }] });
  h.retrieve.mockReset();
});

// ---- the doors ----------------------------------------------------------------------------------------------------

type Outcome = { status: number; code?: string; opened: number };

async function readOutcome(res: Response, opened: number): Promise<Outcome> {
  const body = (await res.json()) as { code?: string };
  return { status: res.status, code: body.code, opened };
}
const json = (url: string, body: unknown) =>
  new Request(`http://test${url}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** One door per sellable: what a buyer's call looks like, and what it answers. */
function doorFor(id: SellableId): () => Promise<Outcome> {
  if (id === "event_pass") {
    return async () => {
      h.activeOrgId = passOrg.orgId;
      const before = h.create.mock.calls.length;
      const res = await passCheckout(json("/api/billing/pass-checkout", { competition_id: passOrg.compId, pass_key: "event_pass" }));
      return readOutcome(res, h.create.mock.calls.length - before);
    };
  }
  if (id.startsWith("stream_pack_")) {
    const size = Number(id.slice("stream_pack_".length));
    return async () => {
      h.billingOrgId = relayOrgId;
      const before = h.create.mock.calls.length;
      const res = await relayCheckout(json("/api/billing/relay-checkout", { orgId: relayOrgId, pack: size, returnTo: "settings" }));
      return readOutcome(res, h.create.mock.calls.length - before);
    };
  }
  if (Object.hasOwn(CREDIT_PACKS, id)) {
    return async () => {
      h.billingOrgId = aiOrgId;
      const before = h.create.mock.calls.length;
      const res = await creditPackCheckout(json("/api/billing/credit-pack-checkout", { pack_key: id }));
      return readOutcome(res, h.create.mock.calls.length - before);
    };
  }
  if (id === "seazn_hosted") {
    return async () => {
      // Start each call from "off", so a door that proceeds is visible as a state change and a refusal as none.
      await sql`update org_stream_targets set offered = false where org_id = ${seaznAuth.orgId} and kind = 'seazn'`;
      try {
        await setSeaznOffered(seaznAuth, seaznAuth.orgId, true);
        return { status: 200, opened: 0 };
      } catch (e) {
        const err = e as { status?: number; code?: string };
        return { status: err.status ?? 500, code: err.code, opened: 0 };
      }
    };
  }
  throw new Error(`no door is wired for the sellable "${id}" — add it here, and a door in the code`);
}

describe.skipIf(!HAS_DB)("every sale door reads its own switch", () => {
  it("premise: the shipped registry sells everything, and every sellable has a door in this suite", async () => {
    expect(Object.keys(h.shipped).sort()).toEqual([...ids].sort());
    expect(ids.length).toBe(STRIPE_IDS.length + 1);
    for (const id of ids) expect(typeof doorFor(id)).toBe("function");
  });

  it("with ONE sellable off its door is 409 not_on_sale and opens no session; every other door still proceeds past its switch", async () => {
    let checked = 0;
    for (const off of ids) {
      setOnly(off, false);
      for (const id of ids) {
        const out = await doorFor(id)();
        if (id === off) {
          expect([id, out.status, out.code, out.opened], `${id} off`).toEqual([id, 409, "not_on_sale", 0]);
        } else {
          // Proceeds: the door's own next check ran. A Stripe door opened exactly one session; the Seazn door turned the switch on.
          expect(out.code, `${id} with only ${off} off`).not.toBe("not_on_sale");
          expect([id, out.status], `${id} with only ${off} off`).toEqual([id, 200]);
          expect(out.opened, `${id} with only ${off} off`).toBe(id === "seazn_hosted" ? 0 : 1);
        }
        checked++;
      }
    }
    console.info(`on-sale doors: ${checked} door calls (${ids.length} switches x ${ids.length} doors)`);
    expect(checked).toBe(ids.length * ids.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("the pass door's real refusal reaches the buyer as the not-on-sale sentence, not the under-review one (route -> client -> map)", async () => {
    // Batch A gate I1. Both pass-door 409s share a status; the CODE is the only thing that tells them apart, so the proof is the real
    // route's real Response read by the real client and mapped by the real key function, with no hand-built body anywhere.
    setOnly("event_pass", false);
    h.activeOrgId = passOrg.orgId;
    const res = await passCheckout(json("/api/billing/pass-checkout", { competition_id: passOrg.compId, pass_key: "event_pass" }));
    const r = await fetchPassCheckoutClientSecret(passOrg.compId, "event_pass", (async () => res) as unknown as typeof fetch);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(409);
    expect(r.code).toBe("not_on_sale");
    expect(passCheckoutErrorKey(r.status, r.code)).toBe("upgrade.buyError.notOnSale");
    expect(h.create, "and no session was opened").not.toHaveBeenCalled();
  });

  it("an off switch writes nothing: no Stripe session, no price lookup, no credits, no pass row, no Seazn change", async () => {
    setAll(false);
    const walletId = await walletIdFor(aiOrgId);
    const before = {
      ai: await balance(walletId),
      stream: await creditBalance(sql, relayOrgId),
      passes: (await sql<{ n: number }[]>`select count(*)::int as n from competition_passes where org_id = ${passOrg.orgId}`)[0]!.n,
    };
    let checked = 0;
    for (const id of ids) {
      const out = await doorFor(id)();
      expect([id, out.status, out.code], id).toEqual([id, 409, "not_on_sale"]);
      checked++;
    }
    expect(checked).toBe(ids.length);
    expect(h.create, "no Stripe session").not.toHaveBeenCalled();
    expect(h.pricesList, "refused before the price lookup").not.toHaveBeenCalled();
    expect(h.priceRetrieve, "the pass door never asked Stripe for its live price").not.toHaveBeenCalled();
    expect(await balance(walletId)).toBe(before.ai);
    expect(await creditBalance(sql, relayOrgId)).toBe(before.stream);
    expect((await sql<{ n: number }[]>`select count(*)::int as n from competition_passes where org_id = ${passOrg.orgId}`)[0]!.n).toBe(before.passes);
    expect((await seaznOfferOf(seaznAuth.orgId)).offered, "the Seazn switch stayed off").toBe(false);
  });

  it("turning Seazn-hosted OFF is never refused, whatever the sale switch says", async () => {
    setAll(false);
    await sql`update org_stream_targets set offered = true where org_id = ${seaznAuth.orgId} and kind = 'seazn'`;
    expect(await setSeaznOffered(seaznAuth, seaznAuth.orgId, false)).toEqual({ offered: false });
    // And a second off is the same answer (idempotent), still not a refusal.
    expect(await setSeaznOffered(seaznAuth, seaznAuth.orgId, false)).toEqual({ offered: false });
  });
});

// ---- I10: fulfilment after the switch goes off -----------------------------------------------------------------------

/** The `checkout.session.completed` event a session the door opened would deliver: its metadata and its amounts, the way Stripe echoes them. */
function completedEvent(params: Stripe.Checkout.SessionCreateParams, id: string, extra: Partial<Stripe.Checkout.Session> = {}): Stripe.Event {
  const sessionId = `cs_done_${randomUUID().slice(0, 10)}`;
  return {
    id: `evt_${randomUUID().slice(0, 10)}`,
    type: "checkout.session.completed",
    data: {
      object: {
        id: sessionId,
        object: "checkout.session",
        status: "complete",
        payment_status: "paid",
        payment_intent: `pi_${id}_${randomUUID().slice(0, 8)}`,
        customer: null,
        currency: "usd",
        amount_total: 1000,
        metadata: params.metadata,
        // The mint guard compares the session's price with the rung's; supplying the line items is what Stripe's expanded event carries.
        line_items: { data: [{ price: { id: "price_test_pass" } }] },
        ...extra,
      },
    },
  } as unknown as Stripe.Event;
}
const lastParams = () => h.create.mock.calls.at(-1)![0] as Stripe.Checkout.SessionCreateParams;

describe.skipIf(!HAS_DB)("I10: a session opened while on sale is fulfilled once after the switch turns off", () => {
  it("covers the pass, every Seazn-credit pack and every AI pack: opened on, completed with EVERY switch off, one grant, a replay writes nothing", async () => {
    let checked = 0;
    for (const id of STRIPE_IDS) {
      setAll(true);
      const out = await doorFor(id)();
      expect([id, out.status, out.opened], `${id}: opened while on sale`).toEqual([id, 200, 1]);
      const params = lastParams();
      // The switch (and every other) turns off before the buyer finishes paying.
      setAll(false);
      const ev = completedEvent(params, id);
      const sessionId = (ev.data.object as Stripe.Checkout.Session).id;
      const intent = (ev.data.object as Stripe.Checkout.Session).payment_intent as string;

      if (id === "event_pass") {
        const { orgId, compId } = passOrg;
        const walletId = await walletIdFor(orgId);
        const aiBefore = await balance(walletId);
        expect(await runEvent(ev), "first delivery claims and fulfils").toBe(true);
        const rows = await sql<{ pass_key: string; stripe_payment_intent: string | null }[]>`
          select pass_key, stripe_payment_intent from competition_passes where competition_id = ${compId}`;
        expect(rows, "one pass row, the rung that was sold, bought with this payment").toEqual([{ pass_key: id, stripe_payment_intent: intent }]);
        const ai = await balance(walletId);
        const stream = await creditBalance(sql, orgId);
        // The pass's credit grant is read off the plan rows the pass sells (the one-rung pass), never typed here.
        const [grant] = await sql<{ int_value: number | null }[]>`select int_value from plan_entitlements where plan_key = 'event_pass' and feature_key = 'ai.credits.monthly'`;
        expect(grant?.int_value ?? 0, "premise: the pass sells AI credits, so a fulfilment must have granted them").toBeGreaterThan(0);
        expect(ai - aiBefore, "the pass's AI credits were granted, exactly the catalogue row").toBe(grant!.int_value);
        expect(await runEvent(ev), "a redelivery claims nothing").toBe(false);
        await processStripeEvent(ev); // past the claim: the writers' own floors
        h.retrieve.mockResolvedValue(ev.data.object);
        expect(await reconcilePassCheckout(orgId, sessionId), "the buyer's return page, switches still off: the pass is recorded").toBe(true);
        expect((await sql`select 1 from competition_passes where competition_id = ${compId}`).length, "still one pass row").toBe(1);
        expect(await balance(walletId), "no second AI grant").toBe(ai);
        expect(await creditBalance(sql, orgId), "no second Seazn-credit grant").toBe(stream);
        expect(sessionId).toBeTruthy();
      } else if (id.startsWith("stream_pack_")) {
        const size = Number(id.slice("stream_pack_".length));
        const credits = streamPack(size)!.credits;
        const before = await creditBalance(sql, relayOrgId);
        expect(await runEvent(ev), "first delivery claims and fulfils").toBe(true);
        expect((await creditBalance(sql, relayOrgId)) - before, `${id} grants the pack's declared credits`).toBe(credits);
        const rowsFor = () => sql<{ n: number }[]>`select count(*)::int as n from org_stream_credits where org_id = ${relayOrgId} and stripe_checkout_session_id = ${sessionId}`;
        expect((await rowsFor())[0]!.n).toBe(1);
        expect(await runEvent(ev), "a redelivery claims nothing").toBe(false);
        await processStripeEvent(ev);
        h.retrieve.mockResolvedValue(ev.data.object);
        expect(await reconcileStreamCreditsCheckout(relayOrgId, sessionId), "the buyer's return page, switches still off: the purchase is in the ledger").toBe(true);
        expect((await rowsFor())[0]!.n, "still one purchase row").toBe(1);
        expect((await creditBalance(sql, relayOrgId)) - before, "no second grant").toBe(credits);
      } else {
        const credits = CREDIT_PACKS[id]!.credits;
        const walletId = await walletIdFor(aiOrgId);
        const before = await packBalance(walletId);
        expect(await runEvent(ev), "first delivery claims and fulfils").toBe(true);
        expect((await packBalance(walletId)) - before, `${id} grants the pack's declared credits`).toBe(credits);
        expect(await runEvent(ev), "a redelivery claims nothing").toBe(false);
        await processStripeEvent(ev);
        expect((await packBalance(walletId)) - before, "no second grant").toBe(credits);
        expect((await sql`select 1 from ai_credit_ledger where wallet_id = ${walletId} and source = 'pack_purchase' and ref = ${intent}`).length, "one ledger row").toBe(1);
      }
      checked++;
    }
    console.info(`on-sale I10: ${checked} sellables fulfilled after the switch went off`);
    expect(checked).toBe(STRIPE_IDS.length);
    expect(checked).toBeGreaterThan(0);
  });
});

describe.skipIf(!HAS_DB)("I10: the buyer's return page is the first to fulfil, with every switch already off", () => {
  it("the pass and a Seazn pack: reconcile-on-return grants once, and the webhook after it writes nothing", async () => {
    let checked = 0;
    for (const id of [...PASS_IDS, STREAM_IDS[0]!]) {
      setAll(true);
      expect((await doorFor(id)()).opened, `${id}: opened while on sale`).toBe(1);
      const ev = completedEvent(lastParams(), id);
      const session = ev.data.object as Stripe.Checkout.Session;
      setAll(false);
      h.retrieve.mockResolvedValue(session);
      if (id === "event_pass") {
        const { orgId, compId } = passOrg;
        const walletId = await walletIdFor(orgId);
        const before = await balance(walletId);
        expect(await reconcilePassCheckout(orgId, session.id), "the return page fulfils it").toBe(true);
        const after = await balance(walletId);
        expect(after, "the pass's AI credits were granted by the return page").toBeGreaterThan(before);
        expect(await runEvent(ev), "the webhook still claims its event").toBe(true);
        expect((await sql`select 1 from competition_passes where competition_id = ${compId}`).length).toBe(1);
        expect(await balance(walletId), "and writes no second grant").toBe(after);
      } else {
        const credits = streamPack(Number(id.slice("stream_pack_".length)))!.credits;
        const before = await creditBalance(sql, relayOrgId);
        expect(await reconcileStreamCreditsCheckout(relayOrgId, session.id), "the return page fulfils it").toBe(true);
        expect((await creditBalance(sql, relayOrgId)) - before).toBe(credits);
        expect(await runEvent(ev)).toBe(true);
        expect((await creditBalance(sql, relayOrgId)) - before, "the webhook writes no second grant").toBe(credits);
      }
      checked++;
    }
    expect(checked).toBe(PASS_IDS.length + 1);
    expect(PASS_IDS.length).toBeGreaterThan(0);
  });
});

// ---- already bought keeps working ---------------------------------------------------------------------------------------

describe.skipIf(!HAS_DB)("already bought keeps working with every switch off", () => {
  it("an existing pass still lifts its competition: the pass row's own cap, above the Community cap", async () => {
    const { orgId, compId } = await communityOrgWithComp();
    await recordPassPurchase({ orgId, competitionId: compId, passKey: "event_pass", paymentIntent: `pi_kept_${randomUUID().slice(0, 8)}` });
    await invalidateOrgEntitlements(orgId);
    setAll(false);
    const rows = await sql<{ plan_key: string; int_value: number }[]>`
      select plan_key, int_value from plan_entitlements
       where feature_key = 'divisions.per_competition.max' and plan_key in ('community', 'event_pass') and int_value is not null`;
    const cap = (plan: string) => rows.find((r) => r.plan_key === plan)?.int_value;
    expect(cap("event_pass")!, "premise: the pass lifts this cap above Community's").toBeGreaterThan(cap("community")!);
    expect(await getLimit(orgId, "divisions.per_competition.max", compId)).toBe(cap("event_pass"));
  });

  it("bought Seazn credits still spend (from the bought bucket), with every switch off", async () => {
    const id = STREAM_IDS[STREAM_IDS.length - 1]!;
    setAll(true);
    expect((await doorFor(id)()).opened, "premise: the pack was bought through its door").toBe(1);
    await processStripeEvent(completedEvent(lastParams(), id));
    setAll(false);
    const before = await creditBreakdown(sql, relayOrgId);
    expect(before.pack, "premise: bought credits sit in the pack bucket").toBeGreaterThanOrEqual(1);
    // A real session row: the consume's ledger row points at it.
    const sessionId = await relayRig.session(relayRig.fixtureIds[0]!);
    const spent = await sql.begin((tx) => consumeForSession(tx, { orgId: relayOrgId, fixtureId: relayRig.fixtureIds[0]!, sessionId }));
    expect(spent.consumed).toBe(true);
    const after = await creditBreakdown(sql, relayOrgId);
    expect(before.monthly, "premise: no free monthly credit, so the spend can only come from the bought bucket").toBe(0);
    expect(after.pack).toBe(before.pack - 1);
  });

  it("bought AI credits still spend, with every switch off", async () => {
    const id = AI_IDS[0]!;
    setAll(true);
    expect((await doorFor(id)()).opened, "premise: the pack was bought through its door").toBe(1);
    await processStripeEvent(completedEvent(lastParams(), id));
    setAll(false);
    const walletId = await walletIdFor(aiOrgId);
    const before = await packBalance(walletId);
    expect(before, "premise: bought credits sit in the pack bucket").toBeGreaterThanOrEqual(CREDIT_PACKS[id]!.credits);
    await reserve(walletId, aiOrgId, 1);
    expect(await packBalance(walletId)).toBe(before - 1);
  });
});

