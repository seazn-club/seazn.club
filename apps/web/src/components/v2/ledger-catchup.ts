/**
 * A resync reads `/state` and the full ledger CONCURRENTLY, so the ledger's
 * read can be answered before an event `/state` then counts: the pair is torn.
 * Both pad chromes (`device-score-pad.tsx`, `fixture-console.tsx`) re-read the
 * ledger here until it reaches `/state`'s tip, before either lands.
 *
 * The console met it as a CI flake (#1336, `scorepad-v3-ending-sanction.spec.ts`
 * run 46483220503): the sanction's resync read `/state` after the ending
 * committed (forfeited, last_seq 3) and the ledger before it (2 rows). The
 * decided `/state` took the pad off the page, so the ending's own ack never
 * fired the next resync, and the activity panel held the sanction as its
 * newest row for good.
 */

/** How many times a resync re-reads a ledger that is behind the `/state` it
 *  was read beside, before it gives up. One sequential re-read is enough in
 *  principle — it is issued after `/state` answered, so every event up to that
 *  tip is committed — and events are append-only (no path deletes a
 *  `score_events` row; every `match_states.last_seq` writer takes it from the
 *  ledger), so a lag cannot be permanent. The second is slack, and the bound is
 *  what stops a server that ever broke that invariant from spinning a client. */
export const LEDGER_CATCHUP_READS = 2;

/** The ledger's tip: the seq of its last row (`listEvents` orders by seq,
 *  voids included), 0 for an empty ledger — the same 0 `/state` reports for a
 *  match with no events. */
export const ledgerTip = (events: readonly { seq: number }[]): number => events[events.length - 1]?.seq ?? 0;

/** `first`, or a later read of the ledger, that has reached `state.last_seq`.
 *  A body of the wrong shape is returned untouched — the caller's own shape
 *  check refuses it. Past `LEDGER_CATCHUP_READS` re-reads it throws a
 *  message-less `ResyncLagError`, so the refresh fails like any other and lands
 *  nothing; `signal` is checked before each re-read. */
export async function ledgerAtStateTip<L>(
  first: L,
  state: unknown,
  readLedger: () => Promise<L>,
  signal?: AbortSignal,
): Promise<L> {
  let all = first;
  for (
    let reread = 0;
    Array.isArray(all) &&
    state !== null &&
    typeof state === "object" &&
    ledgerTip(all as readonly { seq: number }[]) < (state as { last_seq?: number }).last_seq!;
    reread++
  ) {
    if (reread === LEDGER_CATCHUP_READS) throw Object.assign(new Error(), { name: "ResyncLagError" });
    signal?.throwIfAborted();
    all = await readLedger();
  }
  return all;
}
