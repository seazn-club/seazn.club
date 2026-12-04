import "server-only";
// W7a T6b fix round 1 (m5): the withdrawal cascade's per-entrant lock row, as the two sides that must agree on it read it.
//
// The cascade is many transactions (withdrawal.ts `withCascadeLock`): it holds an `import_locks` row for its whole run, never the
// `division:` advisory lock (a transaction-scoped lock cannot outlive one of its settles, and a session lock breaks under the
// pooler). While an americano's format was locked by the cascade's first expunge, nothing could clear its boards under it. T6b
// opened that lock, so a Format change could now delete the boards a running cascade is settling: its next `scoreEvent` meets a
// deleted fixture and the run dies before it writes her status. Closed from both ends, in the one lock order
// (`division:` -> stage seats -> `fixture:` -> `division-config:`):
//   - the cascade TAKES its row under `division:` (a short transaction holding nothing else, so nothing is waited on out of order):
//     a Format change holding `division:` finishes first, and the cascade then reads the board as that change left it;
//   - the Format change, holding `division:` before it clears, refuses while a live row stands (`withdrawalCascadeRunning`,
//     FORMAT_WITHDRAWAL_RUNNING): it cannot wait for the cascade there - it holds the boards' `fixture:` locks the cascade's
//     settles need - and a row taken after its read cannot exist, because taking one needs the `division:` it holds.
import type { Tx } from "@/lib/db";

/** The `import_locks.import_id` a withdrawal cascade holds for one entrant (any import's id is free text; see withdrawal.ts). */
export const WITHDRAWAL_CASCADE_LOCK_PREFIX = "withdrawal-cascade:";
export const cascadeLockKey = (entrantId: string) => `${WITHDRAWAL_CASCADE_LOCK_PREFIX}${entrantId}`;

/** A withdrawal (or a Reinstate's reverse, which holds the same row) is running in the division: a live, unexpired cascade row. A
 *  crashed run's row stops counting when its TTL passes, as the cascade's own takeover reads it. Asked under `division:`. */
export async function withdrawalCascadeRunning(tx: Tx, divisionId: string): Promise<boolean> {
  const [hit] = await tx`
    select 1 from import_locks
     where division_id = ${divisionId} and starts_with(import_id, ${WITHDRAWAL_CASCADE_LOCK_PREFIX}) and expires_at > now()
     limit 1`;
  return hit !== undefined;
}
