// The one writer for staff alerts (phase 3 wave 5, spec §10; plan P-W5-1, P-W5-2, P-W5-3 / Q1). Every staff alert site renders its
// mail and queues it here, on the outbox; the worker sends it after the first-attempt window (no `dispatchNow`: webhooks and crons
// have no one waiting).
//
//  - The address is `STAFF_ALERT_EMAIL`. Unset or blank (the normal case outside production) is silent: `null` before the render and
//    before any statement, so a site's expensive work behind the alert is never paid for nothing (the "cheap guards first" pattern).
//  - On the pool, with no org (R2, R3): an alert reports a failure, so it is never written on the transaction whose failure it reports.
//  - Once per incident: the row's ref IS its once-key (P-W5-1). Every staff row has the same recipient and no org, so with a shared
//    ref the replace trigger would let a second incident about one id (a partial refund, then the full refund of the same charge)
//    supersede the first while it waits for the worker.
//  - Never throws (Q1, the D1 exception; owner 2026-10-26). An alert that cannot be queued is logged and sent to Sentry as an
//    issue, by kind and ref type, with no address, no key and no body, and dropped: a page that failed must not turn "a refund
//    failed" into "the webhook fails and retries forever". The Sentry issue is the page for the page that was lost: a `log.error`
//    alone reaches Sentry Logs only (`Sentry.pinoIntegration()` captures no level as an issue by default), so nobody would be told.
//
// The body lives in the leaf staff-alert-writer.ts, so the outbox's kind hooks can bind the same writer without importing this file
// (outbox ruling R1); this file binds it to the outbox's public writer and is the import every usecase uses.
import "server-only";
import { enqueueEmailOnce, expiryWithin, onceKey } from "@/server/email-outbox";
import { bindStaffAlert } from "./staff-alert-writer";

export {
  STAFF_ALERT_QUEUE_FAILED,
  staffAlertsOn,
  type QueueStaffAlert,
  type StaffAlert,
  type StaffKind,
} from "./staff-alert-writer";

/**
 * Queue one staff alert about `id` (a row UUID or a Stripe id) and return its row id; `null` when `STAFF_ALERT_EMAIL` is unset, when
 * this incident is already queued (`<id>` or `<id>:<suffix>` is taken for the kind), or when it could not be queued (logged). `render`
 * runs only once the address and the key exist.
 */
export const queueStaffAlert = bindStaffAlert({
  // Each read at call time, not captured at import: a test that replaces the outbox's writer (`vi.mock("@/server/email-outbox")`)
  // is the one called.
  enqueueEmailOnce: (db, m) => enqueueEmailOnce(db, m),
  onceKey: (kind, refType, id, suffix) => onceKey(kind, refType, id, suffix),
  expiryWithin: (deadline, nowMs) => expiryWithin(deadline, nowMs),
});
