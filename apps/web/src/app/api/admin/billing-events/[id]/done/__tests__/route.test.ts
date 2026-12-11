// POST /api/admin/billing-events/[id]/done - staff finished a PARKED hand-over tidy-up by hand in Stripe and mark it done (plan limits
// C7, point 8). DB-backed; only `requireUser` is doubled (the stream-credits route test's idiom), so the REAL requireStaff reads a REAL
// users row and the REAL usecase writes the REAL ledger and audit rows. Skipped without DATABASE_URL.
//
// The ONE happy-path test this staff-only page owes (/admin: no sweeps, desktop only). It also holds the usecase's one guard, because a
// "mark done" that took a Stripe event, or a tidy-up still being retried, would hide work nobody has done: it may only finish a
// hand-over tidy-up the sweep has PARKED. Sport: not applicable (billing does not vary by sport).
import { afterAll, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";

const { requireUserMock } = vi.hoisted(() => ({ requireUserMock: vi.fn<() => Promise<{ id: string }>>() }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: () => requireUserMock(),
}));

import { HANDOVER_TIDY_TYPE, markHandoverTidyDone } from "@/server/usecases/billing-group-handover";
import { stuckLedgerEvents } from "@/server/usecases/billing-events";
import { POST } from "../route";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const madeRows: string[] = [];
const madeUsers: string[] = [];

const post = (id: string) =>
  POST(new Request(`http://test/api/admin/billing-events/${encodeURIComponent(id)}/done`, { method: "POST" }), {
    params: Promise.resolve({ id: encodeURIComponent(id) }),
  });

/** Received NOW, on purpose: the sweep suite clears every unprocessed row older than ten minutes from the shared ledger, and a row of this
 *  file's seeded in the past would be deleted from under it when the two run side by side. Nothing here is due for a sweep either way
 *  (`replay_attempts` below 4 is the sweep's, and a retried tidy-up here is under ten minutes old). */
async function seedRow(id: string, type: string, replayAttempts: number, payload: unknown = { customerId: `cus_c7_${uniq()}`, retire: ["pm_c7_a", "pm_c7_b"] }) {
  madeRows.push(id);
  await sql`
    insert into billing_events (id, type, subscription_id, payload, replay_attempts)
    values (${id}, ${type}, ${randomUUID()}, ${sql.json(payload as never)}, ${replayAttempts})`;
}
const row = async (id: string) =>
  (await sql<{ processed_at: Date | null }[]>`select processed_at from billing_events where id = ${id}`)[0]!;
const onList = async (id: string) => (await stuckLedgerEvents([], 500)).some((r) => r.id === id);

afterAll(async () => {
  if (!HAS_DB) return;
  if (madeRows.length) await sql`delete from billing_events where id = any(${madeRows})`;
  // Revoke, not delete: the audit row this file wrote keeps its actor.
  if (madeUsers.length) await sql`update users set is_staff = false, staff_role = null where id = any(${madeUsers})`;
});

describe.skipIf(!HAS_DB)("POST /api/admin/billing-events/[id]/done", () => {
  it("a parked tidy-up is stamped done and leaves the list, with who did it on the audit log; a retried one, a Stripe event and a done one are refused", async () => {
    const [{ id: staffId }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified, is_staff, staff_role)
      values (${`tidy-done-${uniq()}@test.local`}, 'Tidy Staff', true, true, 'support') returning id`;
    madeUsers.push(staffId);
    requireUserMock.mockReset().mockResolvedValue({ id: staffId });

    const parked = `handover_tidy:${randomUUID()}`;
    const retried = `handover_tidy:${randomUUID()}`;
    const stripeEvent = `evt_c7_${uniq()}`;
    await seedRow(parked, HANDOVER_TIDY_TYPE, 4);
    await seedRow(retried, HANDOVER_TIDY_TYPE, 2);
    await seedRow(stripeEvent, "invoice.paid", 4);
    expect(await onList(parked), "premise: the parked row is on the list").toBe(true);
    expect(await onList(stripeEvent), "premise: so is the stuck Stripe event beside it").toBe(true);
    // The seam the page reads: the list query itself carries the cards to detach (the page test stubs this query, so only here is it real).
    expect((await stuckLedgerEvents([], 500)).find((r) => r.id === parked)?.retire, "the list names the cards to detach").toEqual(["pm_c7_a", "pm_c7_b"]);

    // The guard first: neither of these may be marked done.
    expect((await post(retried)).status, "still being retried").toBe(404);
    expect((await row(retried)).processed_at).toBeNull();
    expect((await post(stripeEvent)).status, "not a tidy-up id").toBe(400);
    expect((await row(stripeEvent)).processed_at, "the Stripe event is untouched").toBeNull();
    expect(await onList(stripeEvent), "and still listed").toBe(true);
    // The usecase refuses on its own, not only behind the route's id check (two guards, each held alone).
    expect(await markHandoverTidyDone(stripeEvent, staffId), "the usecase alone: not a tidy-up").toBe(false);
    expect(await markHandoverTidyDone(retried, staffId), "the usecase alone: still being retried").toBe(false);
    expect((await row(stripeEvent)).processed_at).toBeNull();

    // The parked row: done, off the list, with who and when on the audit log.
    const res = await post(parked);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, data: { id: parked } });
    expect((await row(parked)).processed_at, "stamped").not.toBeNull();
    expect(await onList(parked), "no longer listed").toBe(false);
    const audits = await sql<{ actor_id: string; action: string; created_at: Date; detail: { customerId: string } }[]>`
      select actor_id, action, created_at, detail from staff_audit_log where target_id = ${parked}`;
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actor_id: staffId, action: "billing_handover_tidy_done" });
    expect(audits[0]!.detail.customerId, "the audit row names the customer it was done for").toMatch(/^cus_c7_/);
    expect(audits[0]!.created_at, "and when").toBeInstanceOf(Date);

    // Pressed twice: the second is a refusal, not a second audit row.
    expect((await post(parked)).status).toBe(404);
    expect(await sql`select 1 from staff_audit_log where target_id = ${parked}`).toHaveLength(1);
  });

  it("a signed-in user who is not staff is refused and nothing is stamped", async () => {
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified) values (${`tidy-nostaff-${uniq()}@test.local`}, 'Plain User', true) returning id`;
    requireUserMock.mockReset().mockResolvedValue({ id });
    const parked = `handover_tidy:${randomUUID()}`;
    await seedRow(parked, HANDOVER_TIDY_TYPE, 4);
    expect((await post(parked)).status).toBe(401);
    expect((await row(parked)).processed_at).toBeNull();
  });
});
