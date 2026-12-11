// Where a pass's credits come from and how they go when its money goes back (design 2026-12-06 §4): the purchase grants once however often it is
// delivered, a refund or a lost dispute ends the pass and its credits in one step, and a payment that was given back never brings a pass again.
//
// Driven through the paths Stripe drives: `processStripeEvent` (the webhook), `reconcilePassCheckout` (the buyer's return page), `replayEvent`
// (a staff replay of a parked event). Amounts come from the `event_pass` rows read in SQL.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const stripeMock = vi.hoisted(() => {
  const retrieve = vi.fn();
  // What Stripe knows: the Checkout Session each payment was made in.
  const sessions = new Map<string, unknown>();
  const list = vi.fn(async (q: { payment_intent: string }) => {
    if (mock.down) throw new Error("Stripe is down");
    return { data: sessions.has(q.payment_intent) ? [sessions.get(q.payment_intent)] : [] };
  });
  const mock = {
    retrieve, sessions, list, down: false,
    stripe: {
      // No line items: the rung guard takes its documented "cannot read them" branch and mints (billing-pass-ai-credits.test.ts says why).
      checkout: { sessions: { retrieve, list, listLineItems: vi.fn(async () => { throw new Error("this suite builds sessions with no line items"); }) } },
      refunds: { create: vi.fn(async () => ({ id: "re_test" })) },
      paymentMethods: { list: vi.fn(async () => ({ data: [] })) },
      paymentIntents: { retrieve: vi.fn(async () => ({ metadata: {} })) },
      charges: { retrieve: vi.fn(async () => ({ customer: null })) },
    },
  };
  return mock;
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));

import { sql } from "@/lib/db";
import { reconcilePassCheckout, recordPassPurchase, revokePassForRefundedCharge } from "@/lib/billing";
import { balance, grantMonthly, mergeWalletOnAttach, reserve, walletIdFor } from "@/lib/credits";
import type { PassKey } from "@/lib/currency";
import { seedPassBuyer } from "@/lib/__tests__/_pass-buyer";
import { log } from "@/server/logger";
import { streamRig } from "@/server/relay/__tests__/_session-rig";
import { processStripeEvent, replayEvent } from "@/server/usecases/billing-events";
import { creditBalance, ensureMonthlyStreamGrant, streamMonthlyRate } from "../stream-credits";
import { seedSponsorOrder } from "./_money-fixtures";
import { aiPack, aiRows, buyPass, closeDb, held, passRowFigure, seaznPack, seaznRows, uniq } from "./_event-pass-credits-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const pass = (competitionId: string) => `pass:${competitionId}`;

function sessionFor(orgId: string, compId: string) {
  const session = {
    id: `cs_money_${uniq()}`, metadata: { org_id: orgId, competition_id: compId, pass_key: "event_pass" },
    payment_status: "paid", payment_intent: `pi_money_${uniq()}`, customer: `cus_money_${uniq()}`, currency: "gbp",
  };
  stripeMock.sessions.set(session.payment_intent, session);
  return session as unknown as Stripe.Checkout.Session;
}
const completed = (session: Stripe.Checkout.Session) =>
  ({ id: `evt_${uniq()}`, type: "checkout.session.completed", data: { object: session } }) as unknown as Stripe.Event;
const charge = (intent: string) => ({ id: `ch_${uniq()}`, refunded: true, amount_refunded: 2900, payment_intent: intent, metadata: {} }) as unknown as Stripe.Charge;
const refunded = (intent: string) => ({ id: `evt_${uniq()}`, type: "charge.refunded", data: { object: charge(intent) } }) as unknown as Stripe.Event;
const disputeClosed = (intent: string, status: Stripe.Dispute["status"]) =>
  ({
    id: `evt_${uniq()}`, type: "charge.dispute.closed",
    data: { object: { id: `dp_${uniq()}`, payment_intent: intent, status, amount: 2900, currency: "gbp" } },
  }) as unknown as Stripe.Event;

const partlyRefunded = (intent: string) =>
  ({ id: `evt_${uniq()}`, type: "charge.refunded", data: { object: { ...charge(intent), refunded: false, amount_refunded: 500 } } }) as unknown as Stripe.Event;

const remembered = async (intent: string) => (await sql`select created_at::text as at from reversed_payments where stripe_payment_intent = ${intent}`).map((r) => r.at as string);
const hasPass = async (compId: string) => (await sql`select 1 from competition_passes where competition_id = ${compId}`).length === 1;
async function buyer() {
  const { orgId, compId } = await seedPassBuyer();
  return { orgId, compId, wallet: await walletIdFor(orgId), ai: await passRowFigure("ai.credits.monthly"), seazn: await passRowFigure("streaming.credits.monthly") };
}

beforeEach(() => {
  stripeMock.retrieve.mockReset();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_not_a_key");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  if (HAS_DB) await closeDb();
});

describe.skipIf(!HAS_DB)("buying a pass", () => {
  it("grants what its two catalogue rows say, and a redelivered event grants nothing more and takes nothing away", async () => {
    const r = await buyer();
    const event = completed(sessionFor(r.orgId, r.compId));
    for (let i = 0; i < 3; i++) await processStripeEvent(event);
    expect(await held("ai", r.wallet)).toEqual({ [pass(r.compId)]: r.ai });
    expect(await held("seazn", r.orgId)).toEqual({ [pass(r.compId)]: r.seazn });
    expect(await aiRows(r.wallet)).toHaveLength(1);
    expect(await seaznRows(r.orgId)).toHaveLength(1);
  });

  for (const at of [
    { ledger: "AI", lock: (r: Awaited<ReturnType<typeof buyer>>) => `ai-credit-wallet:${r.wallet}` },
    { ledger: "Seazn", lock: (r: Awaited<ReturnType<typeof buyer>>) => `stream-credits-org:${r.orgId.toLowerCase()}` },
  ]) it(`the webhook and the buyer's return page at the same moment grant once (they meet at the ${at.ledger} ledger)`, async () => {
    const r = await buyer();
    const session = sessionFor(r.orgId, r.compId);
    stripeMock.retrieve.mockResolvedValue(session);
    // A real race: every fulfilment is held at that ledger's lock until all of them are there, then let go together.
    const want = 4;
    const racers = await sql.begin(async (tx) => {
      await tx`select pg_advisory_xact_lock(hashtext(${at.lock(r)}))`;
      const [{ pid }] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
      const all = Promise.allSettled([
        processStripeEvent(completed(session)), reconcilePassCheckout(r.orgId, session.id),
        processStripeEvent(completed(session)), reconcilePassCheckout(r.orgId, session.id),
      ]);
      for (let i = 0, waiting = 0; waiting < want; i++) {
        if (i > 200) throw new Error(`premise: only ${waiting} of ${want} fulfilments reached the lock`);
        await new Promise((done) => setTimeout(done, 25));
        const [row] = await tx<{ n: number }[]>`
          with recursive behind as (
            select pid from pg_stat_activity where ${pid} = any(pg_blocking_pids(pid))
            union select a.pid from pg_stat_activity a join behind b on b.pid = any(pg_blocking_pids(a.pid)))
          select count(*)::int as n from behind`;
        waiting = row!.n;
      }
      return { all };
    });
    const settled = await racers.all;
    expect(settled.map((s) => s.status)).toEqual(Array(want).fill("fulfilled"));
    expect((await aiRows(r.wallet)).map((x) => [x.source, x.delta])).toEqual([["pass_grant", r.ai]]);
    expect((await seaznRows(r.orgId)).map((x) => [x.reason, x.delta])).toEqual([["grant", r.seazn]]);
  }, 30_000);

  it("a Community organisation holding a pass gets Community's monthly grant, not the pass's figure again", async () => {
    const r = await buyer();
    await processStripeEvent(completed(sessionFor(r.orgId, r.compId)));
    const [plan] = await sql<{ ai: number; seazn: number }[]>`
      select max(int_value) filter (where feature_key = 'ai.credits.monthly') as ai,
             max(int_value) filter (where feature_key = 'streaming.credits.monthly') as seazn
        from plan_entitlements where plan_key = 'community'`;
    expect([plan!.ai, plan!.seazn], "premise: the figures differ from the pass's").not.toEqual([r.ai, r.seazn]);
    expect(await streamMonthlyRate(r.orgId)).toBe(plan!.seazn);
    await grantMonthly(r.wallet, "community", 1);
    await ensureMonthlyStreamGrant(r.orgId);
    expect(await held("ai", r.wallet)).toEqual({ grant: plan!.ai, [pass(r.compId)]: r.ai });
    expect(await held("seazn", r.orgId)).toEqual({ monthly: plan!.seazn, [pass(r.compId)]: r.seazn });
  });
});

describe.skipIf(!HAS_DB)("a pass whose Seazn-credit row cannot be read", () => {
  const FEATURE = "streaming.credits.monthly";
  for (const c of [
    { name: "no row at all", cell: "none" }, { name: "a NULL row", cell: null }, { name: "a row of 0", cell: 0 }, { name: "a negative row", cell: -4 },
  ] as const) {
    it(`${c.name}: the purchase fails by name, the pass is live, the AI credits are there, and a retry after the fix grants the Seazn credits once`, async () => {
      const key = `tmp_pass_${uniq()}`;
      const set = (v: number | null) => sql`
        insert into plan_entitlements (plan_key, feature_key, int_value) values (${key}, ${FEATURE}, ${v})
        on conflict (plan_key, feature_key) do update set int_value = excluded.int_value`;
      await sql`insert into plans (key, name) values (${key}, ${"Temp " + key})`;
      await sql`insert into plan_entitlements (plan_key, feature_key, int_value) values (${key}, 'ai.credits.monthly', 7)`;
      try {
        if (c.cell !== "none") await set(c.cell);
        const { orgId, compId } = await seedPassBuyer();
        const wallet = await walletIdFor(orgId);
        const paymentIntent = `pi_unread_${uniq()}`;
        const buy = () => recordPassPurchase({ orgId, competitionId: compId, passKey: key as PassKey, paymentIntent });
        const errorLog = vi.spyOn(log, "error");
        await expect(buy()).rejects.toMatchObject({ code: "pass_seazn_credits_unread", status: 500, message: expect.stringContaining(FEATURE) });
        expect(errorLog).toHaveBeenCalledWith(
          expect.objectContaining({ passKey: key, featureKey: FEATURE, read: c.cell === "none" ? null : c.cell, orgId, competitionId: compId }),
          expect.stringContaining("pass_seazn_credits_unread"),
        );
        errorLog.mockRestore();
        expect(await hasPass(compId), "the buyer keeps the pass").toBe(true);
        expect(await held("ai", wallet)).toEqual({ [pass(compId)]: 7 });
        expect(await held("seazn", orgId)).toEqual({});

        await set(6);
        await buy();
        await set(null);
        await buy(); // already granted: what the row says now is nobody's question
        expect(await held("ai", wallet)).toEqual({ [pass(compId)]: 7 });
        expect(await held("seazn", orgId)).toEqual({ [pass(compId)]: 6 });
      } finally {
        await sql`delete from competition_passes where pass_key = ${key}`;
        await sql`delete from plan_entitlements where plan_key = ${key}`;
        await sql`delete from plans where key = ${key}`;
      }
    });
  }
});

const ARMS: { name: string; event: (intent: string) => Stripe.Event }[] = [
  { name: "a refund", event: refunded },
  { name: "a lost dispute", event: (intent) => disputeClosed(intent, "lost") },
];

describe.skipIf(!HAS_DB)("a pass whose money went back", () => {
  for (const arm of ARMS) {
    it(`${arm.name}: the pass and what is left of its credits go in one step, the bought credits stay, and a replay writes nothing`, async () => {
      const r = await buyer();
      const session = sessionFor(r.orgId, r.compId);
      const intent = session.payment_intent as string;
      await processStripeEvent(completed(session));
      await aiPack(r.wallet, 40);
      await seaznPack(r.orgId, 5);
      await reserve(r.wallet, r.orgId, 3);

      stripeMock.list.mockClear();
      await processStripeEvent(arm.event(intent));
      expect(await hasPass(r.compId)).toBe(false);
      expect((await aiRows(r.wallet)).filter((x) => x.delta < 0 && x.source !== "run_spend")).toEqual([
        { source: "expiry", bucket: "pass", pass_competition_id: r.compId, delta: -(r.ai - 3) },
      ]);
      expect((await seaznRows(r.orgId)).filter((x) => x.delta < 0)).toEqual([
        { reason: "expire", bucket: "pass", pass_competition_id: r.compId, delta: -r.seazn },
      ]);
      const rows = [await aiRows(r.wallet), await seaznRows(r.orgId)];
      await processStripeEvent(arm.event(intent));
      expect([await aiRows(r.wallet), await seaznRows(r.orgId)], "a second event writes nothing").toEqual(rows);
      expect(stripeMock.list, "Stripe is not asked about a payment that is known here").not.toHaveBeenCalled();
      expect(await balance(r.wallet)).toBe(40);
      expect(await creditBalance(sql, r.orgId)).toBe(5);
    });

    it(`${arm.name} of a pass whose credits were never granted takes the pass`, async () => {
      const r = await buyer();
      const intent = `pi_bare_${uniq()}`;
      await sql`insert into competition_passes (competition_id, org_id, stripe_payment_intent) values (${r.compId}, ${r.orgId}, ${intent})`;
      await processStripeEvent(arm.event(intent));
      expect(await hasPass(r.compId)).toBe(false);
      expect(await remembered(intent)).toHaveLength(1);
    });

    it(`${arm.name} that arrives before the purchase event: the purchase then brings nothing`, async () => {
      const r = await buyer();
      const session = sessionFor(r.orgId, r.compId);
      const intent = session.payment_intent as string;
      await processStripeEvent(arm.event(intent));
      const first = await remembered(intent);
      expect(first).toHaveLength(1);
      await processStripeEvent(arm.event(intent));
      expect(await remembered(intent), "a second delivery changes nothing").toEqual(first);
      await processStripeEvent(completed(session));
      expect(await hasPass(r.compId)).toBe(false);
      expect(await aiRows(r.wallet)).toEqual([]);
      expect(await seaznRows(r.orgId)).toEqual([]);
      const [org] = await sql<{ stripe_customer_id: string | null }[]>`
        select s.stripe_customer_id from organizations o left join subscriptions s on s.id = o.subscription_id where o.id = ${r.orgId}`;
      expect(org!.stripe_customer_id ?? null, "nothing was bought, so nothing is traced").toBeNull();
    });

    it(`${arm.name} of any other payment is not remembered`, async () => {
      const other = `pi_other_${uniq()}`;
      stripeMock.sessions.set(other, { id: `cs_${uniq()}`, metadata: { org_id: "x", kind: "credit_pack", pack_key: "small" } });
      const unknown = `pi_unknown_${uniq()}`;
      for (const intent of [other, unknown]) await processStripeEvent(arm.event(intent));
      expect(stripeMock.list.mock.calls.map(([q]) => q.payment_intent), "premise: Stripe was asked about both").toEqual(expect.arrayContaining([other, unknown]));
      expect([...(await remembered(other)), ...(await remembered(unknown))]).toEqual([]);
    });

    it(`${arm.name} while Stripe cannot say what the payment was for: the event fails, so that Stripe sends it again`, async () => {
      const r = await buyer();
      const session = sessionFor(r.orgId, r.compId);
      const intent = session.payment_intent as string;
      stripeMock.down = true;
      await expect(processStripeEvent(arm.event(intent))).rejects.toThrow("Stripe is down").finally(() => (stripeMock.down = false));
      expect(await remembered(intent)).toEqual([]);
      await processStripeEvent(arm.event(intent));
      expect(await remembered(intent)).toHaveLength(1);
    });

    it(`${arm.name}: a purchase event replayed by staff brings neither the pass nor the credits back, and no more does the return page`, async () => {
      const r = await buyer();
      const session = sessionFor(r.orgId, r.compId);
      const intent = session.payment_intent as string;
      const parked = completed(session);
      // The purchase was never recorded: its event failed until it was parked, and the money went back meanwhile.
      await sql`insert into billing_events (id, type, org_id, payload, replay_attempts) values (${parked.id}, ${parked.type}, ${r.orgId}, '{}', 4)`;
      await processStripeEvent(arm.event(intent));
      expect(await replayEvent(parked), "the replay is done with the event, not stuck on it").toBe("processed");
      stripeMock.retrieve.mockResolvedValue(session);
      expect(await reconcilePassCheckout(r.orgId, session.id)).toBe(false);
      expect(await hasPass(r.compId)).toBe(false);
      expect(await aiRows(r.wallet)).toEqual([]);
      expect(await seaznRows(r.orgId)).toEqual([]);
    });

    it(`${arm.name} of a pass that was recorded: its purchase event again changes nothing, and a new purchase for the same competition grants again`, async () => {
      const r = await buyer();
      const session = sessionFor(r.orgId, r.compId);
      await processStripeEvent(completed(session));
      await processStripeEvent(arm.event(session.payment_intent as string));
      await processStripeEvent(completed(session));
      expect(await hasPass(r.compId)).toBe(false);
      expect(await held("ai", r.wallet)).toEqual({});

      await processStripeEvent(completed(sessionFor(r.orgId, r.compId)));
      expect(await hasPass(r.compId)).toBe(true);
      expect(await held("ai", r.wallet)).toEqual({ [pass(r.compId)]: r.ai });
      expect(await held("seazn", r.orgId)).toEqual({ [pass(r.compId)]: r.seazn });
      // The first payment's events may still arrive; the pass is the second payment's.
      await processStripeEvent(arm.event(session.payment_intent as string));
      expect(await hasPass(r.compId)).toBe(true);
      expect(await balance(r.wallet)).toBe(r.ai);
    });
  }

  it("a dispute that was won, and a refund of part of the price, take nothing and block nothing", async () => {
    const r = await buyer();
    const session = sessionFor(r.orgId, r.compId);
    const intent = session.payment_intent as string;
    await processStripeEvent(completed(session));
    await processStripeEvent(disputeClosed(intent, "won"));
    await processStripeEvent(partlyRefunded(intent));
    expect(await remembered(intent)).toEqual([]);
    await processStripeEvent(completed(session));
    expect(await hasPass(r.compId)).toBe(true);
    expect(await held("ai", r.wallet)).toEqual({ [pass(r.compId)]: r.ai });
    expect(await held("seazn", r.orgId)).toEqual({ [pass(r.compId)]: r.seazn });
  });

  it("the same two before the purchase event: the purchase still brings the pass and its credits", async () => {
    for (const early of [(i: string) => disputeClosed(i, "won"), partlyRefunded]) {
      const r = await buyer();
      const session = sessionFor(r.orgId, r.compId);
      await processStripeEvent(early(session.payment_intent as string));
      await processStripeEvent(completed(session));
      expect(await hasPass(r.compId)).toBe(true);
      expect(await held("ai", r.wallet)).toEqual({ [pass(r.compId)]: r.ai });
    }
  });

  it("a pass with no payment behind it is granted and kept, whatever goes back elsewhere", async () => {
    const r = await buyer();
    await recordPassPurchase({ orgId: r.orgId, competitionId: r.compId, passKey: "event_pass", paymentIntent: null });
    const paid = await buyer();
    await processStripeEvent(refunded(await buyPass(paid.orgId, paid.compId)));
    expect(await hasPass(r.compId)).toBe(true);
    expect(await held("ai", r.wallet)).toEqual({ [pass(r.compId)]: r.ai });
    expect(await held("seazn", r.orgId)).toEqual({ [pass(r.compId)]: r.seazn });
  });

  it("a purchase and its refund at the same moment leave no pass, whichever is first", async () => {
    for (const first of ["purchase", "refund"] as const) {
      const r = await buyer();
      const session = sessionFor(r.orgId, r.compId);
      const intent = session.payment_intent as string;
      // Both are held at the payment until both are there, then let go in this order (a lock queue is first come, first served).
      const all = await sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${"pass-payment:" + intent}))`;
        const waiting = async (n: number) => {
          for (let i = 0; ; i++) {
            const [row] = await tx<{ n: number }[]>`select count(*)::int as n from pg_stat_activity where pg_backend_pid() = any(pg_blocking_pids(pid))`;
            if (row!.n >= n) return;
            if (i > 200) throw new Error(`premise: ${row!.n} of ${n} reached the payment`);
            await new Promise((done) => setTimeout(done, 25));
          }
        };
        const steps = { purchase: () => processStripeEvent(completed(session)), refund: () => processStripeEvent(refunded(intent)) };
        const a = steps[first]();
        await waiting(1);
        const b = steps[first === "purchase" ? "refund" : "purchase"]();
        await waiting(2);
        return { done: Promise.allSettled([a, b]) };
      });
      expect((await all.done).map((s) => s.status), first).toEqual(["fulfilled", "fulfilled"]);
      expect(await hasPass(r.compId), first).toBe(false);
      expect(await balance(r.wallet), first).toBe(0);
      expect(await creditBalance(sql, r.orgId), first).toBe(0);
    }
  }, 30_000);

  it("the pass and its credits go together or not at all", async () => {
    const r = await buyer();
    const intent = await buyPass(r.orgId, r.compId);
    await expect(revokePassForRefundedCharge(charge(intent), { inRevoke: async () => { throw new Error("the notice could not be written"); } })).rejects.toThrow("the notice");
    expect(await hasPass(r.compId)).toBe(true);
    expect(await held("ai", r.wallet)).toEqual({ [pass(r.compId)]: r.ai });
    expect(await held("seazn", r.orgId)).toEqual({ [pass(r.compId)]: r.seazn });
    expect(await revokePassForRefundedCharge(charge(intent)), "the next delivery does all of it").toBe(true);
    expect(await held("ai", r.wallet)).toEqual({});
  });

  it("finds the credits in the wallet they moved to", async () => {
    const r = await buyer();
    const intent = await buyPass(r.orgId, r.compId);
    const target = `wallet-${uniq()}`;
    await sql.begin((tx) => mergeWalletOnAttach(tx, r.wallet, target));
    await aiPack(target, 2);
    await processStripeEvent(refunded(intent));
    expect(await held("ai", target)).toEqual({ pack: 2 });
  });

  it("another pass of the same organisation keeps its credits", async () => {
    const r = await buyer();
    const intent = await buyPass(r.orgId, r.compId);
    const [other] = await sql<{ id: string }[]>`
      insert into competitions (org_id, name, slug) values (${r.orgId}, 'Other', ${"other-" + uniq()}) returning id`;
    await buyPass(r.orgId, other!.id);
    await processStripeEvent(refunded(intent));
    expect(await held("ai", r.wallet)).toEqual({ [pass(other!.id)]: r.ai });
    expect(await held("seazn", r.orgId)).toEqual({ [pass(other!.id)]: r.seazn });
  });
});

// The two events fire for every charge on the platform. Only a payment nothing here knows is asked about at Stripe, and only after every product
// has done its own work, so nobody else's refund depends on that call.
describe.skipIf(!HAS_DB)("the money of something else goes back while Stripe cannot say what a payment was for", () => {
  const cart = async (intent: string | null, entryIntent: string | null) => {
    const r = await streamRig();
    const [d] = await sql<{ id: string; competition_id: string }[]>`
      select d.id, d.competition_id from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureIds[0]!}`;
    const [g] = await sql<{ id: string }[]>`
      insert into registration_groups (org_id, competition_id, contact_name, contact_email, access_token_hash, currency, payment_intent_id)
      values (${r.orgId}, ${d!.competition_id}, 'A', ${`a-${uniq()}@test.local`}, ${uniq()}, 'gbp', ${intent}) returning id`;
    await sql`insert into registrations (org_id, division_id, group_id, display_name, amount_cents, payment_intent_id)
              values (${r.orgId}, ${d!.id}, ${g!.id}, 'A', 2900, ${entryIntent})`;
    return async () => sql`select g.refunded_cents as cart, r.refunded_cents as entry from registration_groups g join registrations r on r.group_id = g.id where g.id = ${g!.id}`;
  };
  // `state`: what the product's own handler writes; `after`: what it must say after the first delivery, and still after the second.
  const PRODUCTS: { name: string; seed: () => Promise<{ intent: string; state: () => Promise<unknown>; after: unknown }>; extra?: object; charge?: object; arms: ("refund" | "lost")[] }[] = [
    { name: "an AI credit pack", arms: ["refund"], seed: async () => {
      const w = await walletIdFor((await seedPassBuyer()).orgId);
      return { intent: await aiPack(w, 7), state: async () => (await aiRows(w)).map((x) => x.delta), after: [7, -7] };
    } },
    { name: "an AI credit pack in a dispute", arms: ["lost"], seed: async () => {
      const w = await walletIdFor((await seedPassBuyer()).orgId);
      return { intent: await aiPack(w, 7), state: async () => (await aiRows(w)).map((x) => x.delta), after: [7] }; // no handler takes it back today
    } },
    { name: "a Seazn credit pack", arms: ["refund", "lost"], seed: async () => {
      const { orgId } = await seedPassBuyer();
      return { intent: await seaznPack(orgId, 6), state: async () => (await seaznRows(orgId)).map((x) => x.delta), after: [6, -6] };
    } },
    { name: "a sponsor's payment", arms: ["refund"], seed: async () => {
      const o = await seedSponsorOrder({ status: "paid", prefix: "evpsp" });
      return { intent: o.intent, state: async () => sql`select status from sponsor_orders where id = ${o.orderId}`, after: [{ status: "refunded" }] };
    } },
    { name: "an entry fee", arms: ["refund"], seed: async () => {
      const intent = `pi_cart_${uniq()}`;
      return { intent, state: await cart(intent, intent), after: [{ cart: 2900, entry: 2900 }] };
    } },
    { name: "an entry fee that only its cart names", arms: ["refund"], seed: async () => {
      const intent = `pi_whole_${uniq()}`;
      return { intent, state: await cart(intent, null), after: [{ cart: 2900, entry: 0 }] };
    } },
    { name: "an entry fee that only its own entry names", arms: ["refund"], seed: async () => {
      const intent = `pi_entry_${uniq()}`;
      return { intent, state: await cart(`pi_later_${uniq()}`, intent), after: [{ cart: 0, entry: 2900 }] };
    } },
    { name: "a subscription", arms: ["refund"], charge: { description: "Subscription update" }, seed: async () => ({ intent: `pi_sub_${uniq()}`, state: async () => null, after: null }) },
    { name: "a charge with no payment intent", arms: ["refund", "lost"], charge: { payment_intent: null }, seed: async () => ({ intent: `pi_none_${uniq()}`, state: async () => null, after: null }) },
    { name: "a connected account's own charge", arms: ["refund", "lost"], extra: { account: "acct_club" }, seed: async () => ({ intent: `pi_conn_${uniq()}`, state: async () => null, after: null }) },
  ];
  for (const p of PRODUCTS) {
    for (const arm of p.arms) {
      it(`${p.name} (${arm}): its own handler does its work once, and Stripe is not asked`, async () => {
        const { intent, state, after } = await p.seed();
        stripeMock.list.mockClear();
        const base = arm === "refund" ? refunded(intent) : disputeClosed(intent, "lost");
        const event = { ...base, ...p.extra, data: { object: { ...base.data.object, ...p.charge } } } as Stripe.Event;
        stripeMock.down = true;
        try {
          for (let i = 0; i < 2; i++) {
            await processStripeEvent(event);
            expect(JSON.parse(JSON.stringify(await state())), `delivery ${i + 1}`).toEqual(after);
          }
        } finally {
          stripeMock.down = false;
        }
        expect(stripeMock.list).not.toHaveBeenCalled();
        expect(await remembered(intent)).toEqual([]);
      });
    }
  }

  it("a subscription (lost): it is known by its customer and by what Stripe wrote on its charge, and Stripe is not asked", async () => {
    const { orgId } = await seedPassBuyer();
    const customer = `cus_${uniq()}`;
    await sql`update subscriptions set stripe_customer_id = ${customer} where id = (select subscription_id from organizations where id = ${orgId})`;
    const base = disputeClosed(`pi_sub_${uniq()}`, "lost");
    stripeMock.list.mockClear();
    await processStripeEvent({ ...base, data: { object: { ...base.data.object, charge: { id: `ch_${uniq()}`, customer, description: "Subscription update" } } } } as unknown as Stripe.Event);
    expect(stripeMock.list).not.toHaveBeenCalled();
  });

  it("an installation with no Stripe key has nobody to ask: the event is done", async () => {
    vi.stubEnv("STRIPE_SECRET_KEY", "");
    stripeMock.list.mockClear();
    for (const a of ARMS) await processStripeEvent(a.event(`pi_keyless_${uniq()}`));
    expect(stripeMock.list).not.toHaveBeenCalled();
  });
});

// A pass bought before this bucket existed has its AI credits in `pack`, beside what the organiser paid for separately. What goes back is at
// most what that grant still explains: the credits spent since are taken to have been the pass's own.
describe.skipIf(!HAS_DB)("the money of a pass that was granted into the bought credits goes back", () => {
  const CASES = [
    { name: "nothing was spent: all of the grant, none of the pack", spend: 0, release: 0, taken: 10 },
    { name: "part of it was spent: the rest", spend: 4, release: 0, taken: 6 },
    { name: "as much was spent as it gave: nothing, the pack is the buyer's", spend: 10, release: 0, taken: 0 },
    { name: "more was spent than it gave: nothing", spend: 12, release: 0, taken: 0 },
    { name: "a failed run does not count as spent", spend: 4, release: 3, taken: 9 },
  ];
  for (const c of CASES) {
    it(c.name, async () => {
      const { orgId, compId } = await seedPassBuyer();
      const wallet = await walletIdFor(orgId);
      const intent = `pi_before_${uniq()}`;
      const spend = (n: number, sinceMinutes: number) => sql<{ id: string }[]>`
        insert into ai_credit_ledger (wallet_id, delta, source, bucket, balance_after, created_at)
        values (${wallet}, ${-n}, 'run_spend', 'pack', 0, now() - make_interval(mins => ${sinceMinutes})) returning id`;
      await sql`insert into ai_credit_ledger (wallet_id, delta, source, bucket, ref, balance_after, created_at) values (${wallet}, 40, 'pack_purchase', 'pack', ${"pi_p_" + uniq()}, 40, now() - interval '3 hours')`;
      await spend(5, 170); // before the pass: not its credits
      await sql`insert into competition_passes (competition_id, org_id, stripe_payment_intent) values (${compId}, ${orgId}, ${intent})`;
      await sql`insert into ai_credit_ledger (wallet_id, delta, source, bucket, ref, balance_after, idempotency_key, created_at) values (${wallet}, 10, 'pass_grant', 'pack', ${intent}, 45, ${`pass_grant:${intent}`}, now() - interval '2 hours')`;
      if (c.spend - c.release > 0) await spend(c.spend - c.release, 60);
      if (c.release > 0) {
        const [hold] = await spend(c.release, 50);
        await sql`insert into ai_credit_ledger (wallet_id, delta, source, bucket, ref, balance_after) values (${wallet}, ${c.release}, 'refund', 'pack', ${hold!.id}, 0)`;
      }
      const before = await balance(wallet);
      for (let i = 0; i < 2; i++) await processStripeEvent(refunded(intent));
      expect(before - (await balance(wallet))).toBe(c.taken);
    });
  }

  it("the competition was deleted before the refund: the grant goes back all the same", async () => {
    const { orgId, compId } = await seedPassBuyer();
    const wallet = await walletIdFor(orgId);
    const intent = `pi_before_${uniq()}`;
    await sql`insert into competition_passes (competition_id, org_id, stripe_payment_intent) values (${compId}, ${orgId}, ${intent})`;
    await sql`insert into ai_credit_ledger (wallet_id, delta, source, bucket, ref, balance_after, idempotency_key) values (${wallet}, 10, 'pass_grant', 'pack', ${intent}, 10, ${`pass_grant:${intent}`})`;
    await sql`delete from competitions where id = ${compId}`;
    expect(await hasPass(compId), "premise: the pass went with its competition").toBe(false);
    expect(await balance(wallet)).toBe(10);
    await processStripeEvent(refunded(intent));
    expect(await balance(wallet)).toBe(0);
  });

  it("never more than the bought credits that are left", async () => {
    const { orgId, compId } = await seedPassBuyer();
    const wallet = await walletIdFor(orgId);
    const intent = `pi_before_${uniq()}`;
    await sql`insert into competition_passes (competition_id, org_id, stripe_payment_intent) values (${compId}, ${orgId}, ${intent})`;
    await sql`insert into ai_credit_ledger (wallet_id, delta, source, bucket, ref, balance_after, idempotency_key) values (${wallet}, 10, 'pass_grant', 'pack', ${intent}, 10, ${`pass_grant:${intent}`})`;
    await sql`insert into ai_credit_ledger (wallet_id, delta, source, bucket, balance_after) values (${wallet}, -8, 'admin_adjust', 'pack', 2)`;
    await processStripeEvent(refunded(intent));
    expect(await balance(wallet)).toBe(0);
  });
});
