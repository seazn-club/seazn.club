// The realtime names the server's producers and the overlay's two client transports share (per-sport overlay T2, P2).
// Client-safe on purpose: `lib/realtime.ts` is `server-only`, and both overlay transports (`live/overlay-live-transport.ts`,
// the real one; `live/e2e-bridge-transport.ts`, CI's) are client code, so a name both sides spell lives here and is
// imported by both — never retyped as a literal on either side.

/** The event of a fixture's score or schedule change on `fixture:<id>` (`fixtureMessage`). Every fixture-topic consumer
 *  — the overlay, the scorer pad, the match centre — filters on it. */
export const FIXTURE_CHANGED_EVENT = "state_changed";

/**
 * The event of a sponsor ROSTER change on `fixture:<id>` (R29, `sponsorsMessage`; I5-3): the overlay's sponsor plan is
 * planned per read, and a roster write changes it without a score. Its own event, so only the two overlay transports
 * hear it: the scorer pad and the match centre filter on `FIXTURE_CHANGED_EVENT` and never re-read for a sponsor edit.
 */
export const SPONSORS_CHANGED_EVENT = "sponsors_changed";

/** The overlay channel's keepalive while joined: the socket's own heartbeat is 25 s, longer than the 20 s stale rule
 *  (`STALE_AFTER_MS`), so one is sent on this period. The e2e bridge's liveness frame uses the same period. */
export const KEEPALIVE_MS = 10_000;

/** The e2e bridge's liveness frame: a NAMED server-sent event, never an SSE comment (a line starting with `:` reaches no
 *  script, and the page would go stale on an idle stream). The bridge client maps it to the channel's `heard`. */
export const E2E_BRIDGE_HEARD_EVENT = "heard";

/** The bridge stream's `retry:` and the client's own recreate period after a refused connection: a reconnect's delay is
 *  declared here, never left to the browser's default. */
export const E2E_BRIDGE_RETRY_MS = 1_000;
