import "server-only";
import { randomUUID } from "node:crypto";
import { sql, type Tx } from "@/lib/db";
import { getStripe } from "@/lib/stripe";
import { syncPaymentMethodFlagForSubscription } from "@/lib/billing";
import { log } from "@/server/logger";
import { retireCards } from "@/server/usecases/billing-cards";

/**
 * What follows a billing group's hand-over to a new payer, once the swap has committed: the departing payer's payment methods come off
 * the customer, the invoice contact follows the new payer, and the has-a-card mirror is re-read. (The card that is CHARGED is made the new
 * payer's inside the hand-over itself, in `handOverCard`; this is the tidy-up after it.)
 *
 * It used to run once, in the request, after the commit. A Stripe failure there left the previous payer's methods on file, where Checkout
 * can offer them to the new payer, with nothing to try again. Now the hand-over's own transaction RECORDS the work (`recordHandoverTidy`,
 * committed <=> recorded), the request makes the first attempt, and the retry is the one the ledger already has: the stuck-event sweep
 * (`sweepStuckEvents`, hourly) re-runs every row of the billing-events ledger that never reached `processed_at`, counts its attempts, and
 * parks it with one staff alert after the last. The row is an INTERNAL one: its id is `handover_tidy:<uuid>`, not a Stripe event id, and
 * the sweep asks this module to run it instead of asking Stripe for it.
 *
 * What makes a retry safe:
 *  - it works from the LIST of methods made when the hand-over committed (never "everything on the customer now"), so a card the new payer
 *    saves later is never on it, however late the retry runs;
 *  - detaching a method that is already gone is not an error, so it can run any number of times (`retireCards`);
 *  - the contact written is the group's CURRENT payer's, read when the step runs, so a retry for an older hand-over cannot put a former
 *    payer's name over a newer one's;
 *  - a live subscription never loses the card it is charged on.
 * The three steps are independent: one failing does not stop the others, and the row is stamped done only when every step has.
 */

export const HANDOVER_TIDY_TYPE = "internal.group_handover_tidy";
/** The ledger id prefix of this module's rows (a Stripe event id never starts with it). Exported so the console's list can select on it. */
export const HANDOVER_TIDY_ID_PREFIX = "handover_tidy:";
const ID_PREFIX = HANDOVER_TIDY_ID_PREFIX;
/**
 * The `replay_attempts` value that means the stuck-event sweep GAVE UP on a row (it parks a row there, after three retries, and never selects it again).
 * One number for every reader of "parked": the sweep's filter and its park step (billing-events/ledger.ts), the console's list of parked tidy-ups,
 * and what Mark done requires, so they cannot drift apart.
 */
export const STUCK_EVENT_PARKED_ATTEMPTS = 4;
/** Same lease the ledger gives an event being handled (`runEvent`): shorter than the hourly sweep, so a crashed run is picked up. */
const LEASE = "10 minutes";

/** An id on the billing-events ledger that is this module's, not a Stripe event's. */
export const isHandoverTidyId = (id: string): boolean => id.startsWith(ID_PREFIX);

interface TidyPayload {
  customerId: string;
  /** The departing payer's payment methods, as listed when the hand-over committed. */
  retire: string[];
}

/** Record the work to do, on the hand-over's own transaction: leased to the request that is about to run it. Returns the row's id. */
export async function recordHandoverTidy(tx: Tx, a: { groupId: string; customerId: string; retire: string[] }): Promise<string> {
  const id = `${ID_PREFIX}${randomUUID()}`;
  const payload: TidyPayload = { customerId: a.customerId, retire: a.retire };
  await tx`
    insert into billing_events (id, type, org_id, subscription_id, payload, processing_started_at)
    values (${id}, ${HANDOVER_TIDY_TYPE}, null, ${a.groupId}, ${tx.json(payload as unknown as Parameters<typeof tx.json>[0])}, now())`;
  return id;
}

function readPayload(raw: unknown): TidyPayload {
  const p = raw as Partial<TidyPayload> | null;
  if (!p || typeof p.customerId !== "string" || !Array.isArray(p.retire) || p.retire.some((x) => typeof x !== "string"))
    throw new Error("handover tidy: the recorded work is malformed");
  return { customerId: p.customerId, retire: p.retire };
}

/** A step of the tidy-up that failed, named by step and error type only (never a customer, a card or an address). */
class HandoverTidyError extends Error {
  constructor(readonly steps: string[]) {
    super(`handover tidy: ${steps.join("; ")}`);
    this.name = "HandoverTidyError";
  }
}
const errType = (err: unknown): string => (err instanceof Error ? err.name : typeof err);

/**
 * Run the recorded work. Throws when any step failed (and stamps nothing), so the caller counts an attempt; stamps the row done when
 * every step succeeded. A row that is gone or already done is nothing to do.
 */
async function run(id: string): Promise<void> {
  const [row] = await sql<{ subscription_id: string | null; payload: unknown }[]>`
    select subscription_id, payload from billing_events where id = ${id} and processed_at is null`;
  if (!row) return;
  const { customerId, retire } = readPayload(row.payload);
  const groupId = row.subscription_id;
  const stripe = getStripe();
  const failed: string[] = [];

  const [group] = groupId
    ? await sql<{ stripe_subscription_id: string | null; display_name: string | null; email: string | null }[]>`
        select s.stripe_subscription_id, u.display_name, u.email
          from subscriptions s
          left join users u on u.id = s.owner_user_id and u.deleted_at is null
         where s.id = ${groupId}`
    : [];

  // 1. The safety property first: the previous payer's methods come off.
  try {
    const res = await retireCards(stripe, { customerId, subscriptionId: group?.stripe_subscription_id ?? null, paymentMethodIds: retire });
    if (res.failed.length > 0) failed.push(`${res.failed.length} method(s) could not be detached (${[...new Set(res.failed.map((f) => errType(f.err)))].join(",")})`);
    if (res.kept.length > 0) {
      log.warn({ handoverTidy: id, kept: res.kept.length }, "billing: a hand-over's retired method is the card the subscription is charged on; it was kept");
      failed.push(`${res.kept.length} method(s) kept because the subscription is charged on them`);
    }
  } catch (err) {
    failed.push(`methods not retired (${errType(err)})`);
  }

  // 2. Invoices, receipts and dunning email must reach whoever pays NOW.
  try {
    if (group?.display_name && group.email) await stripe.customers.update(customerId, { name: group.display_name, email: group.email });
  } catch (err) {
    failed.push(`contact not updated (${errType(err)})`);
  }

  // 3. The has-a-card mirror, re-derived from Stripe rather than assumed. It leaves the mirror alone when Stripe cannot answer.
  try {
    if (groupId) await syncPaymentMethodFlagForSubscription(groupId);
  } catch (err) {
    failed.push(`card mirror not synced (${errType(err)})`);
  }

  if (failed.length > 0) throw new HandoverTidyError(failed);
  await sql`update billing_events set processed_at = now() where id = ${id} and processed_at is null`;
}

/**
 * The request's own attempt, right after the hand-over committed. Never throws: the hand-over HAPPENED, and telling the new payer it
 * failed would be false (and would burn another offer). A failure is logged and the row stays for the sweep.
 */
export async function finishHandover(id: string | null): Promise<void> {
  if (!id) return;
  try {
    await run(id);
  } catch (err) {
    log.error({ err, handoverTidy: id }, "billing: the tidy-up after a hand-over did not finish; the stuck-event sweep will retry it");
  }
}

/** What a staff alert for a PARKED tidy-up needs to be actionable: the billing group, the Stripe customer, and the departing payer's
 *  methods still to detach. Null when the row is gone or its recorded work is unreadable (the alert then names only the ledger id). */
export async function handoverTidyFacts(id: string): Promise<{ groupId: string; customerId: string; retire: string[] } | null> {
  try {
    const [row] = await sql<{ subscription_id: string | null; payload: unknown }[]>`
      select subscription_id, payload from billing_events where id = ${id}`;
    if (!row?.subscription_id) return null;
    const { customerId, retire } = readPayload(row.payload);
    return { groupId: row.subscription_id, customerId, retire };
  } catch {
    return null;
  }
}

/**
 * Staff finished a PARKED tidy-up by hand in Stripe (the alert says how) and say so: the row is stamped done, so it leaves the console's
 * list and the sweep never meets it again, and the staff user and the moment go on the audit log in the same transaction (a row that
 * left the list with nobody on record is the thing this is written to avoid). Only a hand-over tidy-up the sweep has PARKED
 * (`replay_attempts` at `STUCK_EVENT_PARKED_ATTEMPTS`, never done) qualifies: a Stripe event, a tidy-up still being retried, and one already done are all left alone and
 * answer false, so no click can hide work nobody has done. Returns whether this call finished it.
 */
export async function markHandoverTidyDone(id: string, staffId: string): Promise<boolean> {
  return sql.begin(async (tx) => {
    const [row] = await tx<{ subscription_id: string | null; payload: unknown }[]>`
      update billing_events set processed_at = now()
       where id = ${id} and starts_with(id, ${ID_PREFIX}) and processed_at is null and replay_attempts >= ${STUCK_EVENT_PARKED_ATTEMPTS}
      returning subscription_id, payload`;
    if (!row) return false;
    const customerId = (row.payload as { customerId?: unknown } | null)?.customerId;
    // Mirror logStaffAction's columns (lib/admin.ts) on THIS tx. It takes a tx as its last argument (`db`), so passing the tx as `db` logs
    // inside it; this hand-written insert predates that and is left as it was.
    await tx`
      insert into staff_audit_log (actor_id, action, target_type, target_id, detail)
      values (${staffId}, 'billing_handover_tidy_done', 'platform', ${id}, ${tx.json({
        groupId: row.subscription_id,
        customerId: typeof customerId === "string" ? customerId : null,
      } as never)})`;
    return true;
  });
}

/**
 * The sweep's attempt: takes the row's lease first (a live lease means another run holds it, which is not an error), then runs. Throws
 * when the work did not finish, so the sweep counts the attempt.
 */
export async function sweepHandoverTidy(id: string): Promise<void> {
  const claimed = await sql<{ id: string }[]>`
    update billing_events set processing_started_at = now()
     where id = ${id} and processed_at is null
       and (processing_started_at is null or processing_started_at < now() - ${LEASE}::interval)
    returning id`;
  if (claimed.length === 0) return;
  await run(id);
}
