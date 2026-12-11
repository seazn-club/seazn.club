// Stuck-webhook auto-replay sweep (payments-hardening Task 11, P1-7): events
// that land in billing_events but never get processed (deploy crash / transient
// DB error mid-handler) sit `received` forever. sweepStuckEvents re-pulls each
// stuck row FRESH from Stripe (the trust anchor — never the stored payload) and
// replays it; handlers are replay-idempotent by contract, so this is safe. A
// row is retried up to 3 times, then parked (attempts capped at 4 so the sweep
// never re-selects it; the park moves it from 3 to 4 or not at all, so two
// overlapping passes park it once) and staff are alerted once.
//
// Real Postgres required; skipped without DATABASE_URL. Seeds are run-unique
// (randomUUID) and beforeEach clears the sweep's working set (old unprocessed
// rows) so the returned counts are exact; the 10-minute window means any
// concurrent FRESH row (received now) is left untouched.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

// The parked-event staff alert is queued on the email outbox (phase 3 wave 5,
// kind `staff_stuck_events`, once per event: `<event>:parked`) to this suite's
// own STAFF_ALERT_EMAIL, so the tests read its rows (`staffRows`). Its builder is
// a spy that calls through, so what the alert SAYS is read where it enters the
// mail, and Sentry's issue capture is observed (call-through) so a test can
// assert the writer dropped nothing. The worker never runs here: the transport
// is the one network seam and is stubbed.
vi.mock("@/lib/email", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/email")>();
  return { ...actual, stuckEventsAlertEmail: vi.fn(actual.stuckEventsAlertEmail) };
});
vi.mock("@/lib/sentry", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/sentry")>();
  return { ...actual, captureError: vi.fn(actual.captureError) };
});
vi.mock("@/server/email-outbox/transport", () => ({ deliver: vi.fn() }));

// The sweep re-pulls each event via getStripe().events.retrieve (the trust
// anchor). Stub that seam — @/lib/stripe exports only getStripe.
const stripeMock = vi.hoisted(() => {
  const retrieve = vi.fn();
  return { retrieve, stripe: { events: { retrieve } } };
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));

import { sql } from "@/lib/db";
import { stuckEventsAlertEmail } from "@/lib/email";
import { captureError } from "@/lib/sentry";
import { log } from "@/server/logger";
import { stuckLedgerEvents, sweepStuckEvents } from "../billing-events";
import { recordHandoverTidy } from "../billing-group-handover";
import { seedBillingGroup } from "./_billing-lifecycle-fixtures";
import { fakeStripeCards } from "./_fake-stripe-cards";
import { cleanUpSponsorOrgs, staffAlertDrops, staffRows } from "./_money-fixtures";
import { backendPid, pollWaitersBehind } from "../external-play/__tests__/_lock-waiters";

const HAS_DB = !!process.env.DATABASE_URL;
const evtId = (tag: string) => `evt_sweep_${tag}_${randomUUID().slice(0, 8)}`;
const KIND = "staff_stuck_events";
const RUN = `bes-${randomUUID().slice(0, 8)}`;
const stuckAlert = vi.mocked(stuckEventsAlertEmail);
let staff = "";
let errors: ReturnType<typeof vi.spyOn>;
/** What the writer's never-throws catch left (I2): an alert that was queued or deduplicated left nothing. */
const drops = () => staffAlertDrops(errors, vi.mocked(captureError));
/** One queued parked-event alert to this test's staff address, keyed `<event>:parked`. The subject is the builder's inline English,
 *  typed from its source. */
const parkedRow = (eventId: string) => ({
  ref_id: `${eventId}:parked`,
  dedupe_key: `${eventId}:parked`,
  status: "queued",
  recipient: staff,
  subject: `Stuck webhook event needs review: ${eventId}`,
});

/** A stuck ledger row: received `ageMin` ago, never processed, `attempts` tries. */
async function seedStuck(id: string, attempts = 0, ageMin = 20): Promise<void> {
  await sql`
    insert into billing_events (id, type, org_id, payload, received_at, replay_attempts)
    values (${id}, 'product.created', null, '{}',
            now() - (${ageMin} * interval '1 minute'), ${attempts})`;
}

/** The no-op event the retrieve stub returns: an unhandled type dispatches to a
 *  silent no-op, so runEvent just stamps processed_at. */
const fakeEvent = (id: string) => ({
  id,
  type: "product.created",
  created: 0,
  data: { object: { metadata: {} } },
});

beforeEach(async () => {
  stuckAlert.mockClear();
  vi.mocked(captureError).mockClear();
  errors = vi.spyOn(log, "error");
  stripeMock.retrieve.mockReset();
  vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_sweep");
  // This test's own staff address: CI sets none, and the database is shared.
  staff = `staff-${RUN}-${randomUUID().slice(0, 8)}@x.test`;
  vi.stubEnv("STAFF_ALERT_EMAIL", staff);
  if (!HAS_DB) return;
  await sql`delete from billing_events
    where processed_at is null and received_at < now() - interval '10 minutes'`;
});
afterEach(() => {
  errors.mockRestore();
  vi.unstubAllEnvs();
});

const made = { orgIds: [] as string[], userIds: [] as string[], groupIds: [] as string[] };

afterAll(async () => {
  if (!HAS_DB) return;
  // The tidy-up rows this file recorded (their ledger rows outlive the groups' own cleanup).
  if (made.groupIds.length) await sql`delete from billing_events where subscription_id = any(${made.groupIds})`;
  await cleanUpSponsorOrgs(made.orgIds, made.userIds);
  await sql`delete from email_outbox where kind = ${KIND} and lower(recipient) like ${`staff-${RUN}-%`}`;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("sweepStuckEvents (P1-7)", () => {
  it("replays a stuck received row: stamps processed_at, counts it replayed", async () => {
    const id = evtId("ok");
    await seedStuck(id, 0);
    stripeMock.retrieve.mockImplementation((eid: string) => Promise.resolve(fakeEvent(eid)));

    const res = await sweepStuckEvents();

    expect(res).toEqual({ replayed: 1, failed: 0, alerted: 0 });
    expect(stripeMock.retrieve).toHaveBeenCalledWith(id);
    const [row] = await sql<{ processed_at: Date | null; replay_attempts: number }[]>`
      select processed_at, replay_attempts from billing_events where id = ${id}`;
    expect(row.processed_at).not.toBeNull();
    expect(row.replay_attempts).toBe(0); // a clean replay never bumps the counter
  });

  it("a retrieve failure increments replay_attempts and leaves the row stuck", async () => {
    const id = evtId("fail");
    await seedStuck(id, 0);
    stripeMock.retrieve.mockRejectedValue(new Error("stripe unavailable"));

    const res = await sweepStuckEvents();

    expect(res).toEqual({ replayed: 0, failed: 1, alerted: 0 });
    const [row] = await sql<{ processed_at: Date | null; replay_attempts: number }[]>`
      select processed_at, replay_attempts from billing_events where id = ${id}`;
    expect(row.replay_attempts).toBe(1);
    expect(row.processed_at).toBeNull();
  });

  it("a third-attempt row is parked and pages once", async () => {
    const id = evtId("cap");
    await seedStuck(id, 3);
    stripeMock.retrieve.mockRejectedValue(new Error("must not be called on a capped row"));

    const res = await sweepStuckEvents();

    expect(res).toEqual({ replayed: 0, failed: 0, alerted: 1 });
    expect(stripeMock.retrieve).not.toHaveBeenCalled(); // capped row is never re-pulled
    const [row] = await sql<{ replay_attempts: number }[]>`
      select replay_attempts from billing_events where id = ${id}`;
    expect(row.replay_attempts).toBe(4); // 4 → filtered out of every future sweep
    expect(await staffRows(KIND, "stripe_event", id)).toEqual([parkedRow(id)]);
    expect(stuckAlert, "what the alert says").toHaveBeenCalledWith({ eventId: id, eventType: "product.created", attempts: 4 });
    expect(drops(), "the alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });

    // Second pass: the parked row is out of the working set, so it is never parked or paged again.
    stuckAlert.mockClear();
    const res2 = await sweepStuckEvents();
    expect(res2.alerted).toBe(0);
    expect(stuckAlert).not.toHaveBeenCalled();
    expect(await staffRows(KIND, "stripe_event", id)).toEqual([parkedRow(id)]);
  });

  it("two overlapping sweeps park and page once", async () => {
    // Staged, never raced at t=0 (an unstaged Promise.all let one pass's park land before the other's select, and passed with the
    // park unconditional): a holder takes the row lock, both passes select the row on its third attempt (a plain select does not
    // wait) and queue their parks behind the holder, then it lets go. Only the park that moves the row from 3 to 4 may count and
    // page. The once-key alone would still hold the row count at one, so the `alerted` sum is what witnesses the conditional park.
    const id = evtId("race");
    await seedStuck(id, 3);
    stripeMock.retrieve.mockRejectedValue(new Error("must not be called on a capped row"));

    const holder = await sql.reserve();
    let a: Awaited<ReturnType<typeof sweepStuckEvents>>;
    let b: Awaited<ReturnType<typeof sweepStuckEvents>>;
    try {
      await holder`begin`;
      await holder`select 1 from billing_events where id = ${id} for update`;
      const holderPid = await backendPid(holder);
      let done = 0;
      const both = Promise.all([sweepStuckEvents(), sweepStuckEvents()].map((p) => p.finally(() => (done += 1))));
      expect(
        await pollWaitersBehind(holderPid, { atLeast: 2, queryLike: "%update billing_events set replay_attempts%", finished: () => done > 0 }),
        "premise: both passes selected the row and wait to park it",
      ).toBe(2);
      await holder`rollback`;
      [a, b] = await both;
    } finally {
      holder.release();
    }

    expect(a.alerted + b.alerted, "one park, one page").toBe(1);
    expect(stuckAlert, "only the pass that parked it rendered the alert").toHaveBeenCalledTimes(1);
    expect(stripeMock.retrieve).not.toHaveBeenCalled();
    const [row] = await sql<{ replay_attempts: number }[]>`
      select replay_attempts from billing_events where id = ${id}`;
    expect(row.replay_attempts).toBe(4);
    expect(await staffRows(KIND, "stripe_event", id)).toEqual([parkedRow(id)]);
    expect(drops(), "the alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });
  });

  it("honours the limit param (only that many rows per pass)", async () => {
    const ids = [evtId("lim"), evtId("lim"), evtId("lim")];
    for (const id of ids) await seedStuck(id, 0);
    stripeMock.retrieve.mockImplementation((eid: string) => Promise.resolve(fakeEvent(eid)));

    const res = await sweepStuckEvents(2);

    expect(res.replayed).toBe(2);
    const done = await sql<{ id: string }[]>`
      select id from billing_events where id = any(${ids}) and processed_at is not null`;
    expect(done.length).toBe(2); // the third is left for the next pass
  });

  // The retry of a billing group's hand-over tidy-up (billing-group-handover.ts) rides this sweep as an INTERNAL row: it has no event at
  // Stripe, so the sweep must run the recorded work instead of fetching an event by that id. Driven here, not beside the hand-over's own
  // tests, because the sweep works on the ledger's whole working set and this suite is the one that owns it (see beforeEach).
  /** The parked-alert rows about a tidy-up row. `staffRows` splits `ref_id` on `:` to find the id, and a tidy-up's ledger id
   *  (`handover_tidy:<uuid>`) has one, so the once-key (`<id>:parked`) is read whole. */
  const tidyAlertRows = (id: string) =>
    sql<{ subject: string; recipient: string; status: string }[]>`
      select subject, recipient, status from email_outbox
       where kind = ${KIND} and ref_type = 'stripe_event' and ref_id = ${`${id}:parked`}`;

  /** A billing group that kept its Stripe customer, a stateful fake Stripe holding the departing payer's card (`pm_old`) beside the one
   *  to keep, and the tidy-up row the hand-over would have recorded, made due for the sweep (old enough, its lease run out). */
  async function dueTidy(retire = ["pm_old"]) {
    const g = await seedBillingGroup({ status: "active", prefix: "bes" });
    made.orgIds.push(g.orgId);
    made.userIds.push(g.ownerId);
    made.groupIds.push(g.groupId);
    const customerId = `cus_bes_${randomUUID().slice(0, 8)}`;
    const fake = fakeStripeCards({
      customerId,
      subscriptionId: g.stripeSubId,
      pms: [
        { id: "pm_keep", fingerprint: "fp_keep" },
        { id: "pm_old", fingerprint: "fp_old" },
      ],
      customerDefault: "pm_keep",
      subscriptionDefault: null,
    });
    await sql`update subscriptions set stripe_customer_id = ${customerId} where id = ${g.groupId}`;
    const id = await sql.begin((tx) => recordHandoverTidy(tx, { groupId: g.groupId, customerId, retire }));
    const makeDue = () =>
      sql`update billing_events set received_at = now() - interval '20 minutes', processing_started_at = null where id = ${id}`;
    await makeDue();
    return { g, customerId, fake, id, makeDue };
  }

  /** One sweep pass with the stateful fake standing in for the Stripe client's customer, subscription and payment-method resources. */
  async function sweepWith(fake: ReturnType<typeof fakeStripeCards>) {
    const keys = ["customers", "subscriptions", "paymentMethods"] as const;
    Object.assign(stripeMock.stripe, Object.fromEntries(keys.map((k) => [k, (fake.stripe as unknown as Record<string, unknown>)[k]])));
    try {
      return await sweepStuckEvents();
    } finally {
      for (const k of keys) delete (stripeMock.stripe as Record<string, unknown>)[k];
    }
  }

  // The retry of a billing group's hand-over tidy-up (billing-group-handover.ts) rides this sweep as an INTERNAL row: it has no event at
  // Stripe, so the sweep must run the recorded work instead of fetching an event by that id. Driven here, not beside the hand-over's own
  // tests, because the sweep works on the ledger's whole working set and this suite is the one that owns it (see beforeEach).
  it("runs a recorded hand-over tidy-up as work, never fetching it from Stripe as an event, and stamps it done", async () => {
    const { fake, id } = await dueTidy();
    // A second, ordinary stuck row beside it: the sweep still replays an event from Stripe (the positive pair for the branch).
    const evt = evtId("tidy-pair");
    await seedStuck(evt, 0);
    stripeMock.retrieve.mockImplementation((eid: string) => Promise.resolve(fakeEvent(eid)));

    const res = await sweepWith(fake);

    expect(res, "both rows ran").toEqual({ replayed: 2, failed: 0, alerted: 0 });
    expect(stripeMock.retrieve, "the Stripe event was fetched").toHaveBeenCalledWith(evt);
    expect(stripeMock.retrieve, "the internal row was not").not.toHaveBeenCalledWith(id);
    const [row] = await sql<{ processed_at: Date | null }[]>`select processed_at from billing_events where id = ${id}`;
    expect(row!.processed_at, "stamped done").not.toBeNull();
    const left = [...fake.state.pms.values()].filter((p) => p.attached).map((p) => p.id);
    expect(left, "the recorded card was detached and the kept card was not").toEqual(["pm_keep"]);
  });

  it("a tidy-up that keeps failing is retried, then parked: listed read-only on the staff console, and its alert names the group, the customer and what to do", async () => {
    const { g, customerId, fake, id, makeDue } = await dueTidy(["pm_old"]);
    fake.failOn.add("paymentMethods.detach");
    const onConsole = async () => (await stuckLedgerEvents([])).find((r) => r.id === id);

    // Three failing passes: each counts an attempt, none alerts, and the row is still being retried so it is NOT on the console's list.
    for (let attempt = 1; attempt <= 3; attempt++) {
      const res = await sweepWith(fake);
      expect(res, `pass ${attempt}: the run failed and was counted`).toEqual({ replayed: 0, failed: 1, alerted: 0 });
      expect(await onConsole(), `pass ${attempt}: still retried, so not listed`).toBeUndefined();
      expect(stuckAlert).not.toHaveBeenCalled();
      await makeDue();
    }
    expect([...fake.state.pms.values()].find((p) => p.id === "pm_old")!.attached, "premise: the card is still on the customer").toBe(true);

    // The fourth pass finds the cap reached: it parks the row and pages once.
    const res = await sweepWith(fake);
    expect(res).toEqual({ replayed: 0, failed: 0, alerted: 1 });
    const [row] = await sql<{ replay_attempts: number; processed_at: Date | null }[]>`
      select replay_attempts, processed_at from billing_events where id = ${id}`;
    expect(row).toMatchObject({ replay_attempts: 4, processed_at: null });

    // Listed now, with the two ids staff act on and no Stripe event behind it.
    const listed = await onConsole();
    expect(listed, "the parked row is on the console's list").toBeDefined();
    expect(listed).toMatchObject({ subscription_id: g.groupId, customer_id: customerId });

    // The alert is its own text: group, customer, the card to detach, the place to look. It does not send staff to replay a "Stripe event".
    const rows = await tidyAlertRows(id);
    expect(rows, "one alert, queued once").toHaveLength(1);
    expect(rows[0]!.subject).toBe(`Hand-over tidy-up needs review: billing group ${g.groupId}`);
    expect(stuckAlert).toHaveBeenCalledTimes(1);
    expect(stuckAlert.mock.calls[0]![0]).toMatchObject({ eventId: id, attempts: 4, handover: { groupId: g.groupId, customerId, retire: ["pm_old"] } });
    const mail = stuckAlert.mock.results[0]!.value as { text: string; html: string };
    for (const part of [g.groupId, customerId, "pm_old", id, "/admin/billing-events"]) {
      expect(mail.text, `the text carries ${part}`).toContain(part);
      expect(mail.html, `the html carries ${part}`).toContain(part);
    }
    // The sentence staff read first (the text's first paragraph) says which customer and which cards, not only the structured lines below it.
    const sentence = mail.text.split("\n\n")[0]!;
    for (const part of [g.groupId, customerId, "pm_old"]) expect(sentence, `the opening sentence carries ${part}`).toContain(part);
    expect(mail.text, "it does not tell staff to replay an event").not.toMatch(/replay it/i);
    expect(drops(), "the alert was queued, not dropped").toEqual({ logged: 0, issues: 0 });

    // A later pass leaves it alone: parked is parked, and nothing is paged twice.
    stuckAlert.mockClear();
    expect(await sweepWith(fake)).toEqual({ replayed: 0, failed: 0, alerted: 0 });
    expect(stuckAlert).not.toHaveBeenCalled();
    expect(await tidyAlertRows(id)).toHaveLength(1);
  });
});
