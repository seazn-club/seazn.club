// The contact page's one writer (owner 2026-11-22). POST /api/contact calls it after the bot check,
// the schema and both rate limits; it never reads the request body itself.
//
//  1. The request is stored FIRST, on the pool, on its own: the row is the record. Nothing after it can undo it.
//  2. Then its two mails are queued in ONE transaction: the message to the contact inbox (English, transactional, Reply-To the
//     sender, so answering is replying) and the acknowledgement to the address the visitor typed (the page's language, not
//     transactional). Both or neither: an inbox mail with no ack, or an ack for a message nobody got, is worse than a clean miss.
//  3. When the mails cannot be queued (a sealing key gone, a refused insert, a lookup that threw) the call does NOT throw: the
//     visitor's message is saved, so the page says it was sent, and staff are told instead:
//     `log.error`, a Sentry issue, and a staff alert naming the row (`staff_contact_request_unqueued`).
//  4. When the inbox mail WAS queued but then ends badly (dead, expired, bounced, ...), its kind hook (contact-outbox-hook.ts)
//     queues the same alert, once per request: a request is never silent, whichever step lost it.
//
// Who sent it (`who`) comes from the SESSION, resolved by the route; the request schema is `.strict()`, so a body can never name an
// account or an organisation. The usecase does not dispatch: the route makes the first attempt after this returns.
import "server-only";
import { sql } from "@/lib/db";
import { CONTACT_EMAIL, type ContactRequest } from "@/lib/contact";
import { contactRequestAckEmail, contactRequestEmail, contactRequestUnqueuedAlertEmail } from "@/lib/email";
import type { ContactSenderAccount } from "@/lib/email-templates";
import { orgPlanKey } from "@/lib/entitlements";
import { DEFAULT_LOCALE } from "@/lib/i18n-constants";
import { captureError } from "@/lib/sentry";
import { enqueueEmail, expiryWithin } from "@/server/email-outbox";
import { log } from "@/server/logger";
import { CONTACT_REF_TYPE } from "./contact-outbox-hook";
import { queueStaffAlert } from "./staff-alert";

/** Where every contact-page message goes (owner 2026-11-22). The only address a visitor is ever pointed at; never hello@. */
export const CONTACT_INBOX = CONTACT_EMAIL;

/** The ref type both mails and the staff alert carry: their ref id is the `contact_requests` row's id. Declared in the inbox mail's
 *  kind hook (a leaf the outbox imports: this file cannot be one). */
export { CONTACT_REF_TYPE };

/** The message of the one log line a request whose mails could not be queued writes. */
export const CONTACT_REQUEST_UNQUEUED = "contact request saved but its mails could not be queued";

/** The signed-in sender, as the route resolved it from the session: the account and the organisation that was active (null when
 *  the account has none). `null` for a signed-out visitor. */
export type ContactWho = { userId: string; orgId: string | null } | null;

export interface ContactSubmitResult {
  /** The `contact_requests` row: always written. */
  id: string;
  /** Whether both mails were queued. `false` = the row is saved and staff were alerted; the caller still answers success. */
  queued: boolean;
  /** The two outbox rows (inbox mail, ack) when queued, for the route's `dispatchNow`; empty when not. */
  outboxIds: string[];
}

/** The account and organisation lines for the inbox mail, read on the pool. A `who` whose account is gone reads as signed out; an
 *  organisation that is gone reads as none. */
async function senderAccount(who: NonNullable<ContactWho>): Promise<ContactSenderAccount | null> {
  const [user] = await sql<{ email: string }[]>`select email from users where id = ${who.userId}`;
  if (!user) return null;
  if (who.orgId === null) return { userId: who.userId, email: user.email, org: null };
  const [org] = await sql<{ name: string }[]>`select name from organizations where id = ${who.orgId}`;
  if (!org) return { userId: who.userId, email: user.email, org: null };
  return { userId: who.userId, email: user.email, org: { id: who.orgId, name: org.name, planKey: await orgPlanKey(who.orgId) } };
}

export async function submitContactRequest(req: ContactRequest, who: ContactWho): Promise<ContactSubmitResult> {
  const orgName = req.orgName ?? null;
  // 1. The record, on its own: written before (and never inside) the mails' transaction, so a refused mail cannot roll it back.
  const [{ id }] = await sql<{ id: string }[]>`
    insert into contact_requests (topic, name, email, org_name, message, user_id, org_id)
    values (${req.topic}, ${req.name}, ${req.email}, ${orgName}, ${req.message}, ${who?.userId ?? null}, ${who?.orgId ?? null})
    returning id`;

  try {
    const account = who === null ? null : await senderAccount(who);
    const inbox = await contactRequestEmail({
      requestId: id,
      topic: req.topic,
      name: req.name,
      email: req.email,
      orgName,
      message: req.message,
      account,
    });
    const ack = await contactRequestAckEmail({ topic: req.topic }, req.locale ?? DEFAULT_LOCALE);
    const expiresAt = expiryWithin(null);
    // 2. Both mails or neither.
    const outboxIds = await sql.begin(async (tx) => {
      const inboxId = await enqueueEmail(tx, {
        kind: "contact_request",
        refType: CONTACT_REF_TYPE,
        refId: id,
        orgId: null,
        to: CONTACT_INBOX,
        replyTo: req.email,
        subject: inbox.subject,
        html: inbox.html,
        text: inbox.text,
        transactional: true,
        expiresAt,
      });
      const ackId = await enqueueEmail(tx, {
        kind: "contact_request_ack",
        refType: CONTACT_REF_TYPE,
        refId: id,
        orgId: null,
        to: req.email,
        subject: ack.subject,
        html: ack.html,
        text: ack.text,
        transactional: false,
        expiresAt,
      });
      return [inboxId, ackId];
    });
    return { id, queued: true, outboxIds };
  } catch (err) {
    // 3. Saved but not mailed: logged and alerted, never thrown (the visitor's message is safe in the row).
    log.error({ err, requestId: id, topic: req.topic }, CONTACT_REQUEST_UNQUEUED);
    // A Sentry ISSUE as well: `log.error` alone reaches Sentry Logs only, and the staff alert below is silent where
    // STAFF_ALERT_EMAIL is unset. By request id; never the address or the message.
    captureError(err, { route: "contact", extra: { requestId: id, topic: req.topic } });
    await alertContactRequestUnqueued({
      requestId: id,
      topic: req.topic,
      email: req.email,
      reason: err instanceof Error ? err.message : String(err),
    });
    return { id, queued: false, outboxIds: [] };
  }
}

/** The staff alert for a request saved without its mails: once per request (its id is the once-key). Never throws
 *  (`queueStaffAlert`); a no-op when `STAFF_ALERT_EMAIL` is unset. */
export async function alertContactRequestUnqueued(a: { requestId: string; topic: string; email: string; reason: string }): Promise<string | null> {
  return queueStaffAlert({
    kind: "staff_contact_request_unqueued",
    refType: CONTACT_REF_TYPE,
    id: a.requestId,
    render: () => contactRequestUnqueuedAlertEmail(a),
  });
}
