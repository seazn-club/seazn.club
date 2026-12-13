// Test helper: hold a division's advisory lock (`division:<id>`, the one every format writer and every entrant door takes) from ANOTHER
// connection while a door runs, and report whether the door WAITED on that very lock. A door that never takes the lock finishes
// straight away. `whileWaiting` lets the world change while the door is queued (a place is taken by someone else), so a door that
// counted BEFORE it waited is told apart from one that counts after it has the lock.
import { expect } from "vitest";
import { sql } from "@/lib/db";

export async function holdingDivisionLock<T>(
  divisionId: string,
  door: () => Promise<T>,
  whileWaiting?: () => Promise<void>,
): Promise<{ waited: boolean; outcome: PromiseSettledResult<T> }> {
  return holdingAdvisoryLock("division:" + divisionId, door, whileWaiting);
}

/** The same, for any advisory-lock key (`fixture:<id>`, the one every ledger append takes, is the second user). */
export async function holdingAdvisoryLock<T>(
  lockKey: string,
  door: () => Promise<T>,
  whileWaiting?: () => Promise<void>,
): Promise<{ waited: boolean; outcome: PromiseSettledResult<T> }> {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let held!: () => void;
  const holding = new Promise<void>((r) => (held = r));
  let key: { classid: string; objid: string } | undefined;
  const holder = sql.begin(async (tx) => {
    await tx`select pg_advisory_xact_lock(hashtext(${lockKey}))`;
    const [k] = await tx<{ classid: string; objid: string }[]>`
      select classid::bigint::text as classid, objid::bigint::text as objid from pg_locks
      where locktype = 'advisory' and pid = pg_backend_pid() and granted limit 1`;
    key = k;
    held();
    await released;
  });
  await holding;
  expect(key, "premise: the holder's own advisory lock was read back").toBeDefined();
  let settled = false;
  const run = door().then(
    (value): PromiseSettledResult<T> => ((settled = true), { status: "fulfilled", value }),
    (reason): PromiseSettledResult<T> => ((settled = true), { status: "rejected", reason }),
  );
  let waited = false;
  for (let i = 0; i < 400 && !waited && !settled; i++) {
    const [w] = await sql<{ x: number }[]>`
      select 1 as x from pg_locks
      where locktype = 'advisory' and not granted and classid::bigint = ${key!.classid}::bigint and objid::bigint = ${key!.objid}::bigint limit 1`;
    waited = w !== undefined;
    if (!waited) await new Promise((r) => setTimeout(r, 50));
  }
  const finishedWhileHeld = settled;
  if (waited && !settled && whileWaiting) await whileWaiting();
  release();
  await holder;
  return { waited: waited && !finishedWhileHeld, outcome: await run };
}
