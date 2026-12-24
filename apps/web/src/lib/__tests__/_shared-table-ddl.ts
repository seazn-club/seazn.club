// Test helper: a schema change (a trigger a test adds or drops) on a table the other test files are reading at the same time.
//
// WHY NOT A BARE `sql.unsafe("drop trigger ...")`. The DB suites run many files against ONE database, and `drop trigger` needs ACCESS
// EXCLUSIVE on its table (`create trigger`: SHARE ROW EXCLUSIVE). While it waits for that lock, every later statement on the table queues
// BEHIND it, plain reads included. If the transaction it waits for is one a test holds open on a gate, and that gate opens only after more
// work on the same table, nobody can move and Postgres sees no deadlock (the gate is in the test, not in the database). It lasts until a
// test's own time limit. Seen on CI 2026-12-24 (run 51503944831): pay.test.ts dropped a trigger on `divisions` while
// player-stats-refresh.test.ts held a fold open; five tests in three files ran to their 30 s and 60 s limits, each normally under a second.
//
// So the wait is short and repeated: the statement gives up after LOCK_WAIT_MS, which lets the queue behind it run, and tries again.
import { sql } from "@/lib/db";

const LOCK_WAIT_MS = 100;
const RETRY_PAUSE_MS = 100;
/** Per STATEMENT. A test makes two of these calls (create, drop), or four when it adds two triggers (billing-group-charged-attach), so the
 *  worst case is 24 s: inside the suite's 30 s test limit, and a lock that never frees reads as Postgres' own "lock timeout" error, not as
 *  a hang. */
const GIVE_UP_MS = 6_000;
const LOCK_NOT_AVAILABLE = "55P03";

export async function ddlOnSharedTable(statement: string): Promise<void> {
  const deadline = Date.now() + GIVE_UP_MS;
  for (;;) {
    try {
      await sql.begin(async (tx) => {
        await tx.unsafe(`set local lock_timeout = '${LOCK_WAIT_MS}ms'`);
        await tx.unsafe(statement);
      });
      return;
    } catch (e) {
      if ((e as { code?: string }).code !== LOCK_NOT_AVAILABLE || Date.now() >= deadline) throw e;
      await new Promise((resolve) => setTimeout(resolve, RETRY_PAUSE_MS));
    }
  }
}
