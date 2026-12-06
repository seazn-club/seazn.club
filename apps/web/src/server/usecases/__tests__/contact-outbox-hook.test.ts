// The contact inbox mail's kind hook: a request whose mail to the contact
// inbox ENDS BADLY after it was queued (Resend refused it, the worker expired it, the inbox bounced it) must never be silent. The
// hook queues the staff alert for that request, once, and the worker re-drives an alert that was never written (R9).
//
// Driven through the REAL producer and consumer: `submitContactRequest` writes the request and its two mails, `dispatchNow` and the
// worker's tick end them through the real attempt path and the real transport (only `fetch`, the provider, is stubbed, as in
// dispatch-wire.test.ts), and the kind hook the outbox runs is whatever KIND_HOOKS registers. Nothing of ours is mocked.
//
// Expected values come from the declarations: the statuses from ENDED_BADLY_STATUSES (a complaint means the mail ARRIVED), the subject
// from the alert builder. Sport: not applicable (a contact-page request names no sport).
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { contactRequestUnqueuedAlertEmail } from "@/lib/email";
import { dispatchNow } from "@/server/email-outbox/attempt";
import { ENDED_BADLY_STATUSES, type OutboxStatus } from "@/server/email-outbox/constants";
import { afterEndedBadly, findUnappliedEndings, type EndedRow } from "@/server/email-outbox/hooks";
import { runOutboxTick } from "@/server/email-outbox/worker";
import { CONTACT_INBOX, CONTACT_REF_TYPE, submitContactRequest } from "../contact";

const HAS_DB = !!process.env.DATABASE_URL;
const RUN = `chook-${randomUUID().slice(0, 8)}`;
const KEK = "cd".repeat(32);
const STAFF = `staff-${RUN}@x.test`;

type Call = { to: string[] };

describe.skipIf(!HAS_DB)("the contact inbox mail ends badly: the staff alert is queued (real attempt path, real worker)", () => {
  const requests: string[] = [];
  let respond: (call: Call) => Response;
  const accept = (): Response => new Response(JSON.stringify({ id: `re_${randomUUID()}` }), { status: 200 });
  const refuse = (): Response =>
    new Response(JSON.stringify({ statusCode: 422, name: "validation_error", message: "refused" }), { status: 422 });
  /** Resend refuses the mail to the contact inbox and takes every other one (the acknowledgement). */
  const refuseInbox = (call: Call): Response => (call.to.includes(CONTACT_INBOX) ? refuse() : accept());

  async function submit(): Promise<{ requestId: string; inboxId: string; ackId: string }> {
    const r = await submitContactRequest(
      { topic: "billing", name: "Hook Test", email: `${RUN}-${randomUUID().slice(0, 6)}@x.test`, orgName: undefined, message: "Hello", locale: "en" },
      null,
    );
    requests.push(r.id);
    expect(r.queued, "premise: both mails were queued").toBe(true);
    const [inboxId, ackId] = r.outboxIds;
    return { requestId: r.id, inboxId: inboxId!, ackId: ackId! };
  }
  const alertsFor = (requestId: string) =>
    sql<{ id: string; recipient: string; subject: string; status: string }[]>`
      select id, recipient, subject, status from email_outbox
       where kind = 'staff_contact_request_unqueued' and ref_type = ${CONTACT_REF_TYPE} and ref_id = ${requestId}`;
  const statusOf = async (id: string): Promise<string | undefined> =>
    (await sql<{ status: string }[]>`select status from email_outbox where id = ${id}`)[0]?.status;
  const endedRow = (id: string, requestId: string, status: OutboxStatus): EndedRow => ({
    id,
    kind: "contact_request",
    refType: CONTACT_REF_TYPE,
    refId: requestId,
    status,
    meta: {},
  });
  const unappliedFor = async (requestId: string) => (await findUnappliedEndings(500)).filter((r) => r.refId === requestId);
  const subjectOf = (requestId: string) => contactRequestUnqueuedAlertEmail({ requestId, topic: "billing", email: "x@x.test", inboxStatus: "dead" }).subject;

  beforeAll(async () => {
    await sql`select 1`; // the pool is built before any env is stubbed
  });
  afterAll(async () => {
    if (requests.length > 0) {
      await sql`delete from email_outbox where ref_type = ${CONTACT_REF_TYPE} and ref_id = any(${requests}::text[])`;
      await sql`delete from contact_requests where id = any(${requests}::uuid[])`;
    }
    await sql.end({ timeout: 2 }).catch(() => undefined);
  });
  beforeEach(() => {
    vi.stubEnv("EMAIL_OUTBOX_KEK", KEK);
    vi.stubEnv("RESEND_API_KEY", "re_contact_hook_test");
    vi.stubEnv("STAFF_ALERT_EMAIL", STAFF);
    respond = accept;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        const body = JSON.parse(String(init.body)) as { to: string[] };
        return respond({ to: body.to });
      }),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("Resend refuses the inbox mail: the attempt ends it dead and the staff alert for that request is queued; a second run adds none", async () => {
    const { requestId, inboxId } = await submit();
    respond = refuseInbox;
    expect((await dispatchNow([inboxId])).get(inboxId), "premise: the real attempt ended the inbox mail").toBe("dead");
    expect(await statusOf(inboxId)).toBe("dead");

    const alerts = await alertsFor(requestId);
    expect(alerts, "one staff alert for this request").toHaveLength(1);
    expect(alerts[0]).toMatchObject({ recipient: STAFF, subject: subjectOf(requestId), status: "queued" });

    // The sequence: the hook runs again for the same row (a worker that re-drives it, a request that raced one), twice over. Still one.
    await afterEndedBadly([endedRow(inboxId, requestId, "dead")]);
    await afterEndedBadly([endedRow(inboxId, requestId, "dead")]);
    expect(await alertsFor(requestId), "the hook ran three times; one alert").toHaveLength(1);
    // Applied: the finder no longer reports it, so it cannot fill the re-drive's limit on every tick.
    expect(await unappliedFor(requestId)).toEqual([]);
  });

  it("the worker expires an inbox mail nobody sent: its tick ends it expired and queues the staff alert", async () => {
    const { requestId, inboxId } = await submit();
    await sql`update email_outbox set expires_at = now() - interval '1 minute' where id = ${inboxId}`;
    await runOutboxTick({ onlyIds: [inboxId] });
    expect(await statusOf(inboxId), "premise: the worker's expiry step ended it").toBe("expired");
    const alerts = await alertsFor(requestId);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ recipient: STAFF, subject: subjectOf(requestId) });
  });

  it("R9: an alert that was never written (no address at the time) is re-driven by the worker once the address exists, and only once", async () => {
    vi.stubEnv("STAFF_ALERT_EMAIL", "");
    const { requestId, inboxId } = await submit();
    respond = refuseInbox;
    expect((await dispatchNow([inboxId])).get(inboxId)).toBe("dead");
    expect(await alertsFor(requestId), "no address: nothing is written").toHaveLength(0);
    // With no address an alert can never be written, so the finder must not report the row: it would fill every tick's limit for ever.
    expect(await unappliedFor(requestId), "no address: the finder reports nothing").toEqual([]);

    vi.stubEnv("STAFF_ALERT_EMAIL", STAFF);
    const found = await unappliedFor(requestId);
    expect(found.map((r) => [r.id, r.kind, r.status])).toEqual([[inboxId, "contact_request", "dead"]]);

    await runOutboxTick({ onlyIds: [inboxId] }); // claims nothing (the row is dead); step 6 re-drives what the finder reports
    expect(await alertsFor(requestId), "the worker's re-drive wrote it").toHaveLength(1);
    expect(await unappliedFor(requestId), "applied: no longer reported").toEqual([]);
    await runOutboxTick({ onlyIds: [inboxId] });
    expect(await alertsFor(requestId), "a second tick adds none").toHaveLength(1);
  });

  it("every badly-ended status of the inbox mail alerts, except a complaint (the mail arrived); checked: every status", async () => {
    let checked = 0;
    for (const status of ENDED_BADLY_STATUSES) {
      const { requestId, inboxId } = await submit();
      respond = accept;
      expect((await dispatchNow([inboxId])).get(inboxId), "premise: the inbox mail went out").toBe("sent");
      await sql`update email_outbox set status = ${status} where id = ${inboxId}`;
      await afterEndedBadly([endedRow(inboxId, requestId, status)]);
      const expected = status === "complained" ? 0 : 1;
      expect(await alertsFor(requestId), status).toHaveLength(expected);
      expect((await unappliedFor(requestId)).length, `${status}: nothing left to apply`).toBe(0);
      checked++;
    }
    expect(checked).toBe(ENDED_BADLY_STATUSES.length);
    expect(checked).toBeGreaterThanOrEqual(6);
  });

  it("the hook recomputes from the row: a hook told 'dead' for a mail that was SENT alerts nothing, nor does a dead acknowledgement", async () => {
    const { requestId, inboxId, ackId } = await submit();
    respond = (call) => (call.to.includes(CONTACT_INBOX) ? accept() : refuse());
    expect((await dispatchNow([inboxId, ackId])).get(ackId), "premise: the acknowledgement died").toBe("dead");
    expect(await statusOf(inboxId), "premise: the inbox mail went out").toBe("sent");
    await afterEndedBadly([endedRow(inboxId, requestId, "dead")]);
    expect(await alertsFor(requestId), "the inbox got it: nobody needs telling").toHaveLength(0);
    expect(await unappliedFor(requestId)).toEqual([]);
  });
});

describe("the alert says which step lost the request", () => {
  it("a queued inbox mail that ended badly names its status; a request whose mails were never queued names its reason", () => {
    const ended = contactRequestUnqueuedAlertEmail({ requestId: "r1", topic: "billing", email: "a@x.test", inboxStatus: "expired" });
    expect(ended.text).toContain("ended expired and never reached the inbox");
    expect(ended.text).not.toContain("could not be queued");
    expect(ended.html).toContain("inbox mail: expired");
    const unqueued = contactRequestUnqueuedAlertEmail({ requestId: "r1", topic: "billing", email: "a@x.test", reason: "sealing key gone" });
    expect(unqueued.text).toContain("could not be queued: sealing key gone");
    expect(unqueued.text).not.toContain("never reached the inbox");
    expect(unqueued.html).toContain("reason: sealing key gone");
    expect(ended.subject, "one subject: the sweep and the inbox filter key on it").toBe(unqueued.subject);
  });
});
