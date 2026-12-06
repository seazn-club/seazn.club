// The body of the one staff-alert writer, `queueStaffAlert` (staff-alert.ts: read its header for the rules), with the outbox's
// once-writer passed in rather than imported.
//
// Why a parameter: the outbox's kind hooks queue a staff alert too (the contact inbox mail that ended badly), and a hook module is a LEAF (outbox ruling R1, email-outbox/__tests__/no-import-cycle.test.ts): nothing it
// reaches may import the outbox core back, and staff-alert.ts imports the outbox. This file imports only TYPES from the outbox (erased:
// no runtime edge), so it is a leaf, and both callers bind the same body: staff-alert.ts to the outbox's public writer, hooks.ts to
// enqueue.ts. One body, so a hook's alert and a usecase's alert are the same row under the same once-key.
import "server-only";
import { sql } from "@/lib/db";
import type { EmailContent } from "@/lib/email";
import { captureError } from "@/lib/sentry";
import type { OutboxKind } from "@/server/email-outbox/constants";
import type { enqueueEmailOnce, expiryWithin, onceKey } from "@/server/email-outbox/enqueue";
import { log } from "@/server/logger";

/** The seventeen staff alert kinds: every kind named `staff_…`, which the spec's facts address to `STAFF_ALERT_EMAIL`. */
export type StaffKind = Extract<OutboxKind, `staff_${string}`>;

/** The message of the one log line a dropped staff alert writes. Exported so a site's test can assert its alert was never dropped:
 *  `queueStaffAlert` answers `null` for unset, for a replay and for a drop alike, and only this line tells the last one apart. */
export const STAFF_ALERT_QUEUE_FAILED = "staff alert could not be queued";

/** `STAFF_ALERT_EMAIL`, trimmed; null when it is unset or blank. The one read of the variable. */
function staffAlertAddress(): string | null {
  return process.env.STAFF_ALERT_EMAIL?.trim() || null;
}

/** Whether a staff alert would be queued at all (the address is set). For a site whose DECISION to alert costs a query (a trailing
 *  median, a plan's cap): it asks first, so the normal unset case pays for nothing. `queueStaffAlert` asks the same question. */
export function staffAlertsOn(): boolean {
  return staffAlertAddress() !== null;
}

/** One staff alert: about `id` (a row UUID or a Stripe id), `render` run only once the address and the key exist. */
export type StaffAlert = {
  kind: StaffKind;
  refType: string;
  id: string | null | undefined;
  suffix?: string;
  render: () => EmailContent | Promise<EmailContent>;
};

/** `queueStaffAlert`'s shape: the new row's id, or `null` (unset, already queued, or dropped and logged). Never throws. */
export type QueueStaffAlert = (a: StaffAlert) => Promise<string | null>;

/** The three outbox functions the writer needs, as the outbox exports them. */
export type StaffAlertWriter = {
  enqueueEmailOnce: typeof enqueueEmailOnce;
  onceKey: typeof onceKey;
  expiryWithin: typeof expiryWithin;
};

/** `queueStaffAlert`, bound to an outbox writer. */
export function bindStaffAlert(w: StaffAlertWriter): QueueStaffAlert {
  return async (a) => {
    const to = staffAlertAddress();
    if (!to) return null;
    try {
      const key = w.onceKey(a.kind, a.refType, a.id, a.suffix);
      const content = await a.render();
      // `return await`, not `return`: a rejected enqueue must land in this catch, not escape it as a rejected promise.
      return await w.enqueueEmailOnce(sql, {
        kind: a.kind,
        refType: a.refType,
        refId: key,
        dedupeKey: key,
        orgId: null,
        to,
        transactional: true,
        expiresAt: w.expiryWithin(null),
        subject: content.subject,
        html: content.html,
        text: content.text,
      });
    } catch (err) {
      log.error({ err, kind: a.kind, refType: a.refType }, STAFF_ALERT_QUEUE_FAILED);
      captureError(err, { route: "staff-alert", extra: { kind: a.kind, refType: a.refType } });
      return null;
    }
  };
}
