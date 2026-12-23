import "server-only";
// Stripe event processing: the billing_events ledger — claim/run, replay, stuck-event sweep, reads (see ./index.ts).
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { getStripe } from "@/lib/stripe";
import { processStripeEvent } from "./dispatch";
import { invoiceSubId } from "./invoices";
import { checkoutGroupId, resolveGroupForStripeSub } from "./group-resolution";
import { alertStuckEventParked } from "./staff-alerts";
import { BillingGroupNotLinkedError } from "./lifecycle-mail";
import { CardFeeNotReadyError } from "@/server/usecases/registrations";
import { HANDOVER_TIDY_ID_PREFIX, STUCK_EVENT_PARKED_ATTEMPTS, handoverTidyFacts, isHandoverTidyId, sweepHandoverTidy } from "@/server/usecases/billing-group-handover";

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

export interface LedgerRow {
  id: string;
  type: string;
  org_id: string | null;
  org_name?: string | null;
  subscription_id?: string | null; // resolved group (#223)
  /** Only on a parked hand-over tidy-up row (`stuckLedgerEvents`): the Stripe customer whose cards are still to be detached. */
  customer_id?: string | null;
  /** Only on a parked hand-over tidy-up row: the departing payer's payment methods (`pm_...`) still to be detached in Stripe. */
  retire?: string[] | null;
  received_at: string;
  processed_at: string | null;
}

export type EventStatus = "processed" | "received" | "missing";

/** Status of a Stripe event against the ledger: no row = never received
 *  (webhook missed), row without processed_at = handler didn't finish. */
export function eventStatus(row: { processed_at: string | Date | null } | undefined): EventStatus {
  if (!row) return "missing";
  return row.processed_at ? "processed" : "received";
}

/**
 * Best-effort billing GROUP for one event, stamped durably at ingest so
 * attribution does not depend on live Stripe object metadata — which
 * invoice.* events do not carry (Stripe never copies subscription metadata
 * onto an invoice). Reuses the existing resolvers; a throw or a miss returns
 * null, which falls back to org-based attribution. (#223)
 */
async function resolveEventGroup(event: Stripe.Event): Promise<string | null> {
  try {
    const obj = event.data.object;
    if (event.type.startsWith("invoice.")) {
      const subId = invoiceSubId(obj as Stripe.Invoice);
      if (!subId) return null;
      const [g] = await sql<{ id: string }[]>`
        select id from subscriptions where stripe_subscription_id = ${subId}`;
      return g?.id ?? null;
    }
    if (event.type.startsWith("customer.subscription.")) {
      const r = await resolveGroupForStripeSub(obj as Stripe.Subscription);
      return r?.subscriptionId ?? null;
    }
    if (event.type === "checkout.session.completed") {
      const session = obj as Stripe.Checkout.Session;
      return await checkoutGroupId(session, session.metadata?.org_id ?? "");
    }
    return null;
  } catch (err) {
    log.error({ eventId: event.id, err }, "billing: resolveEventGroup failed");
    return null;
  }
}

/**
 * Record + process one event exactly once, stamping processed_at only after the
 * handler ran (a throw leaves the row in the "received" state for the console).
 * Shared by the signed webhook and the staff replay.
 *
 * #229 P0-2: the claim is atomic. The webhook used to SELECT then INSERT ON
 * CONFLICT DO NOTHING but process unconditionally, so two concurrent deliveries
 * of the same event both ran the handler (a second dunning email/analytics
 * event) while only one wrote the ledger row. Now a single statement either
 * inserts a fresh row (leased now) or takes over a row that is still unprocessed
 * AND whose lease has expired (a crashed attempt); a row already processed, or
 * being processed under a live lease, matches nothing and returns no id. Only
 * the caller that gets an id back runs the handler. Returns whether it did.
 */
export async function runEvent(event: Stripe.Event): Promise<boolean> {
  const orgId =
    (event.data.object as { metadata?: { org_id?: string } }).metadata?.org_id ?? null;
  const groupId = await resolveEventGroup(event);
  const claimed = await sql<{ id: string }[]>`
    insert into billing_events
      (id, type, org_id, subscription_id, payload, processing_started_at)
    values (${event.id}, ${event.type}, ${orgId}, ${groupId},
            ${JSON.stringify(event.data.object)}, now())
    on conflict (id) do update
      set processing_started_at = now()
      where billing_events.processed_at is null
        -- Lease is shorter than the hourly stuck-event sweep, so a crash
        -- mid-handler is recovered, but long enough to cover a slow handler.
        and (billing_events.processing_started_at is null
             or billing_events.processing_started_at < now() - interval '10 minutes')
    returning id`;
  if (claimed.length === 0) return false;
  try {
    await processStripeEvent(event);
  } catch (err) {
    // A paid invoice that outran customer.subscription.created is refused and answered 500 so Stripe retries it. The retry must RUN:
    // left with its lease, every delivery inside the next 10 minutes was answered 200 without running (prod, 2026-12), and only the
    // hourly sweep was left. It wrote nothing, so a run now is the one it is waiting for. The same for a paid entry whose card fee
    // Stripe has not written yet (registrations/card-fee.ts): its confirmation is finished and replay-safe, and the fee step wrote
    // nothing. Only these two named waits give the lease back. Any other failure keeps its lease, which is what stops a duplicate
    // delivery running a handler that may have half done its work.
    if (err instanceof BillingGroupNotLinkedError || err instanceof CardFeeNotReadyError) {
      await sql`update billing_events set processing_started_at = null where id = ${event.id} and processed_at is null`;
    }
    throw err;
  }
  await sql`
    update billing_events set processed_at = now() where id = ${event.id}`;
  return true;
}

/** Staff replay: skip events the ledger already saw through; heal a stuck one. */
export async function replayEvent(
  event: Stripe.Event,
): Promise<"processed" | "already_processed"> {
  const [existing] = await sql<{ processed_at: string | null }[]>`
    select processed_at from billing_events where id = ${event.id}`;
  if (existing?.processed_at) return "already_processed";
  // runEvent claims atomically; a live delivery may have taken the lease first.
  return (await runEvent(event)) ? "processed" : "already_processed";
}

/** Ledger rows for a set of live Stripe event ids (the diff read). */
export async function ledgerByIds(ids: string[]): Promise<Map<string, LedgerRow>> {
  if (ids.length === 0) return new Map();
  const rows = await sql<LedgerRow[]>`
    select b.id, b.type, b.org_id, o.name as org_name, b.subscription_id, b.received_at, b.processed_at
    from billing_events b
    left join organizations o on o.id = b.org_id
    where b.id in ${sql(ids)}`;
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * Auto-heal stuck events (spec P1-7): rows that landed in the ledger but never
 * reached processed_at (deploy crash / transient DB error mid-handler) sit
 * `received` forever, and /admin/billing-events (#87) only exposes MANUAL
 * replay. This cron sweep re-pulls each stuck row FRESH from Stripe (the trust
 * anchor — never the stored payload) and replays it; handlers are
 * replay-idempotent by contract, so replaying a `received` row is always safe.
 *
 * A row is retried up to 3 times; on the 3rd-attempt row it is PARKED
 * (replay_attempts set to STUCK_EVENT_PARKED_ATTEMPTS, 4, which the `<` filter excludes from every future
 * sweep) and staff are alerted ONCE, so the sweep stays quiet instead of
 * hammering a permanently-broken event. The park is the transition (R6): it
 * moves the row from 3 to 4 or matches nothing, so of two overlapping passes
 * (the cron is `retry: true`) only the one that parked it counts `alerted` and
 * pages; the alert's once-key (`<event>:parked`) backs that up. Stripe calls
 * stay OUTSIDE any sql.begin.
 */
export async function sweepStuckEvents(limit = 25): Promise<{
  replayed: number;
  failed: number;
  alerted: number;
}> {
  if (!process.env.STRIPE_SECRET_KEY) return { replayed: 0, failed: 0, alerted: 0 };
  // `replay_attempts < 4` is a LITERAL on purpose, never `${STUCK_EVENT_PARKED_ATTEMPTS}`: a bound parameter is `< $1` to the planner, which cannot
  // prove it implies the partial index `billing_events_unprocessed_idx`'s predicate (V537: "the sweep states `replay_attempts < 4` literally"), so a
  // generic plan seq-scans the table. resolvers-plpgsql.test.ts pins that this literal equals STUCK_EVENT_PARKED_ATTEMPTS.
  const rows = await sql<{ id: string; type: string; replay_attempts: number }[]>`
    select id, type, replay_attempts from billing_events
    where processed_at is null
      and received_at < now() - interval '10 minutes'
      and replay_attempts < 4
    order by received_at
    limit ${limit}`;
  let replayed = 0,
    failed = 0,
    alerted = 0;
  for (const row of rows) {
    // Cap reached: park it (3 → 4, never selected again) and alert once. A pass
    // whose park matches nothing lost the row to an overlapping pass, which
    // counts and pages it.
    if (row.replay_attempts >= STUCK_EVENT_PARKED_ATTEMPTS - 1) {
      const parked = await sql`
        update billing_events set replay_attempts = ${STUCK_EVENT_PARKED_ATTEMPTS}
         where id = ${row.id} and replay_attempts = ${STUCK_EVENT_PARKED_ATTEMPTS - 1}
        returning id`;
      if (parked.length > 0) {
        alerted++;
        // A parked hand-over tidy-up is not an event staff can replay: its alert names the group and the customer and says what to do.
        const handover = isHandoverTidyId(row.id) ? await handoverTidyFacts(row.id) : null;
        await alertStuckEventParked({
          eventId: row.id,
          eventType: row.type,
          attempts: row.replay_attempts + 1,
          ...(handover ? { handover } : {}),
        });
      }
      continue;
    }
    try {
      if (isHandoverTidyId(row.id)) {
        // An internal row, not a Stripe event: the tidy-up after a billing group's hand-over (billing-group-handover.ts) is recorded on
        // this ledger so that THIS sweep is its retry. There is nothing at Stripe to fetch; it runs the recorded work, and throws if
        // that did not finish, which counts the attempt like any other.
        await sweepHandoverTidy(row.id);
      } else {
        const event = await getStripe().events.retrieve(row.id);
        await replayEvent(event);
      }
      replayed++;
    } catch {
      // A retrieve/handler failure leaves the row `received`; bump the counter
      // so the next pass advances it toward the cap rather than looping forever.
      await sql`update billing_events set replay_attempts = replay_attempts + 1 where id = ${row.id}`;
      failed++;
    }
  }
  return { replayed, failed, alerted };
}

/** Stuck rows outside the live window: received, never processed. */
export async function stuckLedgerEvents(
  excludeIds: string[],
  limit = 50,
): Promise<LedgerRow[]> {
  return sql<LedgerRow[]>`
    select b.id, b.type, b.org_id, o.name as org_name, b.subscription_id, b.received_at, b.processed_at,
           case when starts_with(b.id, ${HANDOVER_TIDY_ID_PREFIX}) then b.payload->>'customerId' end as customer_id,
           case when starts_with(b.id, ${HANDOVER_TIDY_ID_PREFIX}) and jsonb_typeof(b.payload->'retire') = 'array' then b.payload->'retire' end as retire
    from billing_events b
    left join organizations o on o.id = b.org_id
    where b.processed_at is null
      -- Stripe events, and PARKED hand-over tidy-ups. The console's "Process now" re-fetches an event from Stripe by id, so a tidy-up
      -- (an internal row, retried by the sweep) is listed read-only, and only once the sweep has given up on it (replay_attempts 4):
      -- while it is still being retried it needs nobody.
      and (
        b.id like 'evt\_%'
        or (starts_with(b.id, ${HANDOVER_TIDY_ID_PREFIX}) and b.replay_attempts >= ${STUCK_EVENT_PARKED_ATTEMPTS})
      )
      ${excludeIds.length ? sql`and b.id not in ${sql(excludeIds)}` : sql``}
    order by b.received_at desc
    limit ${limit}`;
}
