// Race calls on ONE tv_links row without a sleep (hall TV): the test holds the row's lock itself, starts the calls one at a time,
// waits until each is parked behind that lock (the database says so, `pg_stat_activity`), then lets go. The first call is queued
// first, so it runs first. A `Promise.all` of the same calls would prove nothing: the pool opens its connections on demand, and
// under load the first transaction can finish before the second has a connection, so a removed `for update` would still pass.
// Real Postgres only (callers skip without DATABASE_URL).
import { sql, type Tx } from "@/lib/db";

/** Wait until `count` backends of this database are parked on a row lock over `tv_links`; throws if they never are (the call did
 *  not take the lock the test is about, or finished without it). */
export async function waitForParked(count: number): Promise<void> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const [r] = await sql<{ n: number }[]>`
      select count(*)::int as n from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock' and pid <> pg_backend_pid() and query ilike '%tv_links%'`;
    if (r!.n >= count) return;
    if (Date.now() > deadline) throw new Error(`precondition: ${count} call(s) never parked on the tv_links row lock (saw ${r!.n})`);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
}

/** Race `calls` for one link's row. `holder` runs inside the holding transaction once every call is parked, before it lets go: the
 *  write a third party makes while the others wait (default: nothing). Returns each call's outcome in the order given. */
export async function raceOnLockedRow(
  linkId: string,
  calls: readonly (() => Promise<unknown>)[],
  holder: (tx: Tx) => Promise<void> = async () => undefined,
): Promise<PromiseSettledResult<unknown>[]> {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let locked!: () => void;
  const hasLock = new Promise<void>((resolve) => {
    locked = resolve;
  });
  const holding = sql.begin(async (tx) => {
    await tx`select id from tv_links where id = ${linkId} for update`;
    locked();
    await gate;
    await holder(tx);
  });
  await hasLock;
  const running: Promise<PromiseSettledResult<unknown>>[] = [];
  try {
    for (const call of calls) {
      running.push(call().then((value) => ({ status: "fulfilled", value }) as const, (reason: unknown) => ({ status: "rejected", reason }) as const));
      await waitForParked(running.length);
    }
  } finally {
    release();
    await holding;
  }
  return Promise.all(running);
}
