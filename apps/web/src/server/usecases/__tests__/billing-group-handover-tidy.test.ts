// After a hand-over commits, the departing payer's payment methods come off the customer, and the invoice contact follows the new payer.
// A failure there used to leave the previous payer's cards on file (where Checkout can offer them to the new payer) with nothing to try
// again. Now the hand-over's transaction records what is still to do (an internal row on the billing-events ledger, the same row the
// stuck-event sweep retries), the request makes the first attempt, and the sweep makes the rest.
//
// What these tests hold to (task C6, point 2): the old cards are detached even when the contact update fails; a retry is safe to run
// twice; a retry never reaches a card the new payer has, however it got there and however late the retry runs; the contact is always the
// CURRENT payer's, so a retry for an older hand-over cannot write a former payer's name over a newer one; a concurrent second hand-over
// does not disturb either. Every end state is read from the stateful fake's own rules (`_fake-stripe-cards.ts`), never from the calls.
//
// Real Postgres required; skipped without DATABASE_URL. Sport: not applicable. Billing does not vary by sport.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { fakeStripeCards, type FakePm } from "./_fake-stripe-cards";
import { makeGroupUser, seedCommunityGroup } from "./_money-fixtures";

const h = vi.hoisted(() => ({ client: (): unknown => ({}), events: [] as string[] }));
vi.mock("@/lib/stripe", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/stripe")>()), getStripe: () => h.client() }));
// The outbox's one network seam: captured, never sent (the immediate hand-over queues a notice).
vi.mock("@/server/email-outbox/transport", () => ({ deliver: vi.fn() }));

import { sql } from "@/lib/db";
import { acceptGroupTransfer, offerGroupTransfer } from "@/server/usecases/billing-groups";
import { sweepHandoverTidy } from "../billing-group-handover";
import { stuckLedgerEvents, sweepStuckEvents } from "../billing-events";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const TIDY = "internal.group_handover_tidy";

afterAll(async () => {
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

type World = ReturnType<typeof liveWorld> extends Promise<infer T> ? T : never;

const card = (id: string, extra: Partial<FakePm> = {}): FakePm => ({ id, fingerprint: `fp_${id}`, allow_redisplay: "always", ...extra });

/** What each SetupIntent confirmed (the card the recipient added), by intent id. */
const intents = new Map<string, string>();

/** A live group the previous payer owns, with Checkout's card as the subscription's own default and the customer's; the heir's card was just
 *  confirmed. Stripe is the stateful fake. */
async function liveWorld() {
  const customer = "cus_" + uniq();
  const subscription = "sub_" + uniq();
  const f = fakeStripeCards({
    customerId: customer,
    customer: { name: "Previous Payer", email: "previous@example.com" },
    subscriptionId: subscription,
    pms: [card("pm_previous", { allow_redisplay: "limited" }), card("pm_previous2"), card("pm_previous_sepa", { type: "sepa_debit", fingerprint: null }), card("pm_new")],
    customerDefault: "pm_previous",
    subscriptionDefault: "pm_previous",
  });
  h.client = () => ({
    ...f.stripe,
    setupIntents: { retrieve: async (id: string) => ({ id, status: "succeeded", payment_method: intents.get(id), customer }) },
    events: { retrieve: async (id: string) => (h.events.push(id), Promise.reject(Object.assign(new Error("no such event"), { type: "StripeInvalidRequestError", statusCode: 404 }))) },
  });
  const payer = await makeGroupUser("Previous Payer", { prefix: "tidy" });
  const heir = await makeGroupUser("New Payer", { prefix: "tidy" });
  const [{ id: groupId }] = await sql<{ id: string }[]>`
    insert into subscriptions
      (owner_user_id, plan_key, status, quantity_paid, stripe_subscription_id, stripe_customer_id, current_period_end, status_changed_at)
    values (${payer.id}, 'pro', 'active', 1, ${subscription}, ${customer}, now() + interval '20 days', now())
    returning id`;
  const s = uniq();
  const [{ id: orgId }] = await sql<{ id: string }[]>`
    insert into organizations (name, slug, created_by, subscription_id)
    values (${`Tidy Org ${s}`}, ${`tidy-${s}`}, ${payer.id}, ${groupId}) returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${heir.id}, 'owner')`;
  return { f, customer, subscription, payer, heir, groupId, orgId };
}

/** A standing offer from the group's current payer to `to`, whose SetupIntent confirmed `pmId`. */
async function offer(w: { groupId: string }, from: string, to: string, pmId: string): Promise<string> {
  const setupIntentId = "seti_" + uniq();
  intents.set(setupIntentId, pmId);
  await sql`
    insert into billing_group_transfers (subscription_id, from_user_id, to_user_id, setup_intent_id, status, expires_at)
    values (${w.groupId}, ${from}, ${to}, ${setupIntentId}, 'pending', now() + interval '1 hour')`;
  return setupIntentId;
}

const tidyRows = (groupId: string) =>
  sql<{ id: string; processed_at: Date | null; replay_attempts: number; payload: { customerId: string; retire: string[] } }[]>`
    select id, processed_at, replay_attempts, payload from billing_events where subscription_id = ${groupId} and type = ${TIDY} order by received_at`;
const attached = (f: World["f"]) => [...f.state.pms.values()].filter((p) => p.attached).map((p) => p.id).sort();
/** The sweep's own selection, made reachable: the row is old enough, and its lease has run out. */
const makeDue = (groupId: string) =>
  sql`update billing_events set received_at = now() - interval '11 minutes', processing_started_at = null where subscription_id = ${groupId} and type = ${TIDY} and processed_at is null`;

beforeEach(() => {
  h.client = () => ({});
  h.events.length = 0;
});

describe.skipIf(!HAS_DB)("the tidy-up after a hand-over", () => {
  it("clean run: the old cards and the direct debit are detached, the contact is the new payer's, the new card is charged, and the work is recorded as done", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    await acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si });
    expect(attached(w.f)).toEqual(["pm_new"]);
    expect(w.f.charged()).toBe("pm_new");
    expect(w.f.state.customer.name).toBe("New Payer");
    expect(w.f.state.customer.email).toBe(w.heir.email);
    const rows = await tidyRows(w.groupId);
    expect(rows, "one record for the one hand-over").toHaveLength(1);
    expect(rows[0]!.processed_at, "done").not.toBeNull();
    expect(rows[0]!.payload.retire.sort(), "the list made when the hand-over committed, new card not on it").toEqual(["pm_previous", "pm_previous2", "pm_previous_sepa"]);
  });

  it("the contact update fails: the old cards are detached ANYWAY, the request still succeeds, and the retry finishes the contact", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    // customers.update: call 1 is the card default (the hand-over's step 2), call 2 is the invoice contact.
    w.f.failOnCall("customers.update", 2);
    const res = await acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si });
    expect(res.owner_user_id, "the hand-over committed, so the request says so").toBe(w.heir.id);
    expect(attached(w.f), "the previous payer's methods are gone although the contact update failed").toEqual(["pm_new"]);
    expect(w.f.state.customer.name, "premise: the contact update really failed").toBe("Previous Payer");
    const [row] = await tidyRows(w.groupId);
    expect(row!.processed_at, "not done: the contact is still the previous payer's").toBeNull();

    await makeDue(w.groupId);
    await sweepHandoverTidy(row!.id);
    expect(w.f.state.customer.name).toBe("New Payer");
    expect(w.f.state.customer.email).toBe(w.heir.email);
    expect((await tidyRows(w.groupId))[0]!.processed_at).not.toBeNull();
    expect(w.f.charged()).toBe("pm_new");
  });

  it("one detach fails: the others go, the request succeeds, and the retry detaches the one left; running the retry twice changes nothing more", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    w.f.failOnCall("paymentMethods.detach", 1);
    await acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si });
    expect(attached(w.f)).toEqual(["pm_new", "pm_previous"].sort());
    expect(w.f.state.customer.name, "the contact was repointed regardless").toBe("New Payer");
    const [row] = await tidyRows(w.groupId);
    expect(row!.processed_at).toBeNull();

    await makeDue(w.groupId);
    await sweepHandoverTidy(row!.id);
    expect(attached(w.f)).toEqual(["pm_new"]);
    expect((await tidyRows(w.groupId))[0]!.processed_at).not.toBeNull();

    // Twice: a row that is done is left alone; and a row made due again (a stale lease, an overlapping run) finds everything gone.
    const writes = w.f.writes.length;
    await sweepHandoverTidy(row!.id);
    await sql`update billing_events set processed_at = null, processing_started_at = null where id = ${row!.id}`;
    await sweepHandoverTidy(row!.id);
    expect(attached(w.f)).toEqual(["pm_new"]);
    expect(w.f.charged()).toBe("pm_new");
    expect(w.f.writes.slice(writes).filter((x) => x.startsWith("paymentMethods.detach")), "nothing detached a second time").toEqual([]);
    expect((await tidyRows(w.groupId))[0]!.processed_at).not.toBeNull();
  });

  it("a retry never reaches a card the new payer added after the hand-over", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    w.f.failOnCall("paymentMethods.detach", 1);
    await acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si });
    // The new payer saves a second card while the retry is pending, and makes it the one charged.
    w.f.state.pms.set("pm_new_later", { ...card("pm_new_later"), attached: true, type: "card", created: 9_999, allow_redisplay: "always" });
    w.f.state.customer.defaultPm = "pm_new_later";
    const [row] = await tidyRows(w.groupId);
    await makeDue(w.groupId);
    await sweepHandoverTidy(row!.id);
    expect(attached(w.f)).toEqual(["pm_new", "pm_new_later"]);
    expect(w.f.charged()).toBe("pm_new_later");
  });

  it("a retry refuses to detach the card a live subscription is charged on, and does not report itself done", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    w.f.failOnCall("paymentMethods.detach", 1);
    await acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si });
    // Something put the previous payer's leftover card back as the charged one.
    w.f.state.customer.defaultPm = "pm_previous";
    const [row] = await tidyRows(w.groupId);
    await makeDue(w.groupId);
    await expect(sweepHandoverTidy(row!.id)).rejects.toThrow();
    expect(w.f.state.pms.get("pm_previous")!.attached, "the charged card is never detached").toBe(true);
    expect(w.f.charged()).toBe("pm_previous");
    expect((await tidyRows(w.groupId))[0]!.processed_at, "not done: a person should look").toBeNull();
  });

  it("a second hand-over before the first one's retry: the first retry touches neither the new payer's card nor the contact", async () => {
    const w = await liveWorld();
    const third = await makeGroupUser("Third Payer", { prefix: "tidy" });
    const si1 = await offer(w, w.payer.id, w.heir.id, "pm_new");
    w.f.failOnCall("paymentMethods.detach", 1); // the first hand-over's tidy-up leaves pm_previous behind
    await acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si1 });
    expect(attached(w.f)).toEqual(["pm_new", "pm_previous"].sort());

    // The new payer hands the group on, to a third person who confirmed their own card.
    w.f.state.pms.set("pm_third", { ...card("pm_third"), attached: true, type: "card", created: 5_000, allow_redisplay: "always" });
    const si2 = await offer(w, w.heir.id, third.id, "pm_third");
    await acceptGroupTransfer({ actorUserId: third.id, setupIntentId: si2 });
    expect(w.f.charged()).toBe("pm_third");
    expect(attached(w.f), "the second hand-over's own tidy-up took the second payer's card and the leftover").toEqual(["pm_third"]);
    expect(w.f.state.customer.name).toBe("Third Payer");

    // Now the FIRST hand-over's retry runs, late. Its list names only the first payer's methods.
    const rows = await tidyRows(w.groupId);
    expect(rows, "one record per hand-over").toHaveLength(2);
    const first = rows[0]!;
    expect(first.payload.retire).not.toContain("pm_third");
    expect(first.payload.retire).not.toContain("pm_new");
    await sql`update billing_events set processed_at = null, processing_started_at = null, received_at = now() - interval '11 minutes' where id = ${first.id}`;
    const writes = w.f.writes.length;
    await sweepHandoverTidy(first.id);
    expect(attached(w.f)).toEqual(["pm_third"]);
    expect(w.f.charged()).toBe("pm_third");
    expect(w.f.state.customer.name, "the contact is the CURRENT payer's, not the first hand-over's heir").toBe("Third Payer");
    expect(w.f.state.customer.email).toBe(third.email);
    expect(w.f.writes.slice(writes).filter((x) => x.includes("pm_third")), "the third payer's card is never written to").toEqual([]);
  });

  it("two accepts of the same offer at once: one wins, the other is refused before Stripe is touched, and the winner's card stays", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    const settled = await Promise.allSettled([
      acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si }),
      acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si }),
    ]);
    expect(settled.filter((s) => s.status === "fulfilled"), "exactly one winner").toHaveLength(1);
    expect(settled.filter((s) => s.status === "rejected"), "and one refusal").toHaveLength(1);
    expect(w.f.writes.filter((x) => x.startsWith("paymentMethods.detach:pm_new")), "the new card is never detached").toEqual([]);
    expect(attached(w.f)).toEqual(["pm_new"]);
    expect(w.f.charged()).toBe("pm_new");
    expect(await tidyRows(w.groupId)).toHaveLength(1);
  });

  it("a failure BEFORE the swap (the methods cannot be listed) leaves the group as it was: same payer, same card charged, nothing recorded", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    w.f.failOn.add("customers.listPaymentMethods");
    await expect(acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si })).rejects.toBeTruthy();
    const [g] = await sql<{ owner_user_id: string }[]>`select owner_user_id from subscriptions where id = ${w.groupId}`;
    expect(g!.owner_user_id).toBe(w.payer.id);
    expect(w.f.writes, "no card write was made").toEqual([]);
    expect(w.f.charged()).toBe("pm_previous");
    expect(await tidyRows(w.groupId)).toEqual([]);
  });

  it("the card default fails (step 2): same payer, the previous card still charged, nothing recorded", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    w.f.failOnCall("customers.update", 1);
    await expect(acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si })).rejects.toBeTruthy();
    const [g] = await sql<{ owner_user_id: string }[]>`select owner_user_id from subscriptions where id = ${w.groupId}`;
    expect(g!.owner_user_id).toBe(w.payer.id);
    expect(w.f.charged()).toBe("pm_previous");
    expect(attached(w.f)).toEqual(["pm_new", "pm_previous", "pm_previous2", "pm_previous_sepa"].sort());
    expect(await tidyRows(w.groupId)).toEqual([]);
  });

  it("the immediate hand-over (no live subscription) detaches every method, repoints the contact, and survives a failed contact update with a retry", async () => {
    const customer = "cus_" + uniq();
    const f = fakeStripeCards({
      customerId: customer,
      customer: { name: "Dana Payer", email: "dana@example.com" },
      subscriptionId: null,
      pms: [card("pm_old"), card("pm_old2", { type: "sepa_debit", fingerprint: null })],
      customerDefault: "pm_old",
    });
    h.client = () => ({ ...f.stripe });
    const { payer, heir, groupId } = await seedCommunityGroup({ customer, prefix: "tidy" });
    f.failOnCall("customers.update", 1);
    const res = await offerGroupTransfer({ actorUserId: payer.id, subscriptionId: groupId, newOwnerUserId: heir.id });
    expect(res.status, "committed, so the request says so").toBe("transferred");
    expect(attached({ state: f.state } as unknown as World["f"]), "every method of the departing payer is gone").toEqual([]);
    expect(f.state.customer.name, "premise: the contact update failed").toBe("Dana Payer");
    const [row] = await tidyRows(groupId);
    expect(row!.processed_at).toBeNull();
    await makeDue(groupId);
    await sweepHandoverTidy(row!.id);
    expect(f.state.customer.name).toBe("Rae Heir");
    expect((await tidyRows(groupId))[0]!.processed_at).not.toBeNull();
  });

  it("a group with no Stripe customer records nothing and touches no Stripe", async () => {
    h.client = () => ({});
    const { payer, heir, groupId } = await seedCommunityGroup({ prefix: "tidy" });
    const res = await offerGroupTransfer({ actorUserId: payer.id, subscriptionId: groupId, newOwnerUserId: heir.id });
    expect(res.status).toBe("transferred");
    expect(await tidyRows(groupId)).toEqual([]);
  });
});

describe.skipIf(!HAS_DB)("the stuck-event sweep runs a pending tidy-up", () => {
  it("picks the internal row up, never asks Stripe for it as an event, and stamps it done", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    w.f.failOnCall("paymentMethods.detach", 1);
    await acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si });
    const [row] = await tidyRows(w.groupId);
    expect(row!.processed_at, "premise: pending").toBeNull();
    await makeDue(w.groupId);
    vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_sweep");
    try {
      const res = await sweepStuckEvents(25);
      expect(res.replayed, "anti-vacuity: the sweep ran something").toBeGreaterThanOrEqual(1);
    } finally {
      vi.unstubAllEnvs();
    }
    expect(h.events, "no Stripe event lookup was made for the internal row").not.toContain(row!.id);
    expect(attached(w.f)).toEqual(["pm_new"]);
    expect((await tidyRows(w.groupId))[0]!.processed_at).not.toBeNull();
  });

  it("a row whose lease is still live is left to the run that holds it: the sweep neither runs it nor fails it", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    w.f.failOnCall("paymentMethods.detach", 1);
    await acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si });
    const [row] = await tidyRows(w.groupId);
    // The request leased it on insert and the lease has not run out: nothing for the sweep to do yet.
    await sql`update billing_events set processing_started_at = now() where id = ${row!.id}`;
    const writes = w.f.writes.length;
    await expect(sweepHandoverTidy(row!.id)).resolves.toBeUndefined();
    expect(w.f.writes.length, "no Stripe write: it did not run").toBe(writes);
    expect(attached(w.f)).toEqual(["pm_new", "pm_previous"].sort());
    expect((await tidyRows(w.groupId))[0]!.processed_at).toBeNull();
  });

  it("the staff console's stuck list shows Stripe events and not the internal row (it has no event at Stripe to process)", async () => {
    const w = await liveWorld();
    const si = await offer(w, w.payer.id, w.heir.id, "pm_new");
    w.f.failOnCall("paymentMethods.detach", 1);
    await acceptGroupTransfer({ actorUserId: w.heir.id, setupIntentId: si });
    const [row] = await tidyRows(w.groupId);
    const evt = `evt_tidy_${uniq()}`;
    await sql`insert into billing_events (id, type, payload) values (${evt}, 'product.created', '{}')`;
    const ids = (await stuckLedgerEvents([])).map((r) => r.id);
    expect(ids, "premise: the Stripe event is listed").toContain(evt);
    expect(ids, "the internal row is not").not.toContain(row!.id);
    await sql`delete from billing_events where id = ${evt}`;
  });
});
