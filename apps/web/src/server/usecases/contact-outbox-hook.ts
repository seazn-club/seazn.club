// The contact inbox mail's reaction to ending badly. A request is saved first
// and its mail to the contact inbox queued after (usecases/contact.ts); the visitor is told it was sent. When that mail then ENDS
// BADLY (Resend refused it, the worker expired it, the inbox bounced it, the address was suppressed) nobody would ever hear of the
// request, so staff are told instead: the same `staff_contact_request_unqueued` alert a request whose mails could not be queued gets,
// once per request (the request id is the once-key, so the two can never both fire). Registered in KIND_HOOKS.contact_request
// (email-outbox/hooks.ts).
//
// A LEAF (outbox ruling R1): it imports the outbox's pure vocabularies (constants.ts) and only TYPES from the rest of it, the db
// client, the logger, the alert builder and the staff-alert writer's leaf body; the writer itself is passed in by hooks.ts.
// email-outbox/__tests__/no-import-cycle.test.ts walks the real graph and fails if that changes.
//
// Statuses, from the row's state and never from the row the hook was handed: every badly-ended one alerts but `complained` (the mail
// ARRIVED in the inbox and was marked spam: somebody saw it). A request whose row is gone has nothing to point staff at: no alert.
import "server-only";
import { sql } from "@/lib/db";
import { contactRequestUnqueuedAlertEmail } from "@/lib/email";
import { ENDED_BADLY_STATUSES, type OutboxStatus } from "@/server/email-outbox/constants";
import type { EndedRow } from "@/server/email-outbox/hooks";
import { log } from "@/server/logger";
import { staffAlertsOn, type QueueStaffAlert } from "./staff-alert-writer";

/** The ref type the request's two mails and its staff alert carry: their ref id is the `contact_requests` row's id. */
export const CONTACT_REF_TYPE = "contact_request";

/** The badly-ended statuses in which the inbox mail never reached the inbox: all of them but a complaint (it arrived). */
export const CONTACT_INBOX_LOST_STATUSES: readonly OutboxStatus[] = ENDED_BADLY_STATUSES.filter((s) => s !== "complained");

type LostInbox = { ref_id: string; status: OutboxStatus; topic: string; email: string };

/**
 * Queue the staff alert for the request whose inbox mail this row is, if (and only if) the row, as the database has it now, ended in
 * a lost status and its request still exists. Idempotent: the alert's once-key is the request id, so a second run (the worker's
 * re-drive, a request that raced it) writes nothing. Never throws past `queue` (which never throws) but for the read itself, which the
 * outbox's `afterEndedBadly` logs.
 */
export async function contactInboxEndedBadly(row: EndedRow, queue: QueueStaffAlert): Promise<void> {
  if (row.kind !== "contact_request" || row.refType !== CONTACT_REF_TYPE) {
    log.error({ outboxId: row.id, kind: row.kind, refType: row.refType }, "contact inbox hook: the row is not a contact inbox mail; no alert");
    return;
  }
  const [lost] = await sql<LostInbox[]>`
    select o.ref_id, o.status, c.topic, c.email
      from email_outbox o
      join contact_requests c on c.id::text = o.ref_id
     where o.id = ${row.id} and o.kind = 'contact_request' and o.ref_type = ${CONTACT_REF_TYPE}
       and o.status = any(${CONTACT_INBOX_LOST_STATUSES as OutboxStatus[]}::text[])`;
  if (!lost) return; // it arrived, it can still arrive, or its request is gone: nobody to tell about what
  await queue({
    kind: "staff_contact_request_unqueued",
    refType: CONTACT_REF_TYPE,
    id: lost.ref_id,
    render: () =>
      contactRequestUnqueuedAlertEmail({ requestId: lost.ref_id, topic: lost.topic, email: lost.email, inboxStatus: lost.status }),
  });
}

type UnappliedRecord = { id: string; ref_type: string; ref_id: string; status: OutboxStatus; meta: Record<string, string> };

/**
 * R9: the lost inbox mails whose staff alert was never written (a process that died between the terminal write and the hook, a hook
 * that threw), at most `limit`, oldest first. Applied ones are excluded IN the query, before the limit: a row whose alert exists (any
 * row of the alert's kind under the request's once-key) or whose request is gone is not unapplied.
 *
 * Nothing at all while `STAFF_ALERT_EMAIL` is unset: the alert can never be written then, so every lost row would be "unapplied" on
 * every tick for ever and fill the re-drive's limit.
 */
export async function findUnappliedContactEndings(limit: number): Promise<EndedRow[]> {
  if (!staffAlertsOn()) return [];
  const rows = await sql<UnappliedRecord[]>`
    select o.id, o.ref_type, o.ref_id, o.status, o.meta
      from email_outbox o
     where o.kind = 'contact_request' and o.ref_type = ${CONTACT_REF_TYPE}
       and o.status = any(${CONTACT_INBOX_LOST_STATUSES as OutboxStatus[]}::text[])
       and exists (select 1 from contact_requests c where c.id::text = o.ref_id)
       and not exists (
         select 1 from email_outbox s where s.kind = 'staff_contact_request_unqueued' and s.dedupe_key = o.ref_id)
     order by o.created_at, o.id
     limit ${limit}`;
  return rows.map((r) => ({ id: r.id, kind: "contact_request", refType: r.ref_type, refId: r.ref_id, status: r.status, meta: r.meta }));
}
