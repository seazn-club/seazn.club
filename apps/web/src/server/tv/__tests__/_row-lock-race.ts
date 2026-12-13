// Race calls on ONE tv_links row without a sleep (hall TV): the test holds the row's lock itself, starts the calls one at a time,
// waits until each is parked behind that lock (the database says so, `pg_stat_activity`), then lets go. The first call is queued
// first, so it runs first. A `Promise.all` of the same calls would prove nothing: the pool opens its connections on demand, and
// under load the first transaction can finish before the second has a connection, so a removed `for update` would still pass.
// Real Postgres only (callers skip without DATABASE_URL).
import { sql, type Tx } from "@/lib/db";

/** Wait until `count` backends are parked behind THE HOLDER's row lock: the database's own answer (`pg_blocking_pids`) to "who waits on
 *  this backend", followed down the queue (a second waiter waits on the first's tuple lock, not on the holder), so another suite's
 *  backend waiting on some other `tv_links` row of the shared database is never counted. Throws if they never are (the call did not
 *  take the lock the test is about, or finished without it). */
export async function waitForParked(count: number, holderPid: number): Promise<void> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const [r] = await sql<{ n: number }[]>`
      with recursive queued(pid) as (
        select a.pid from pg_stat_activity a where a.datname = current_database() and ${holderPid} = any(pg_blocking_pids(a.pid))
        union
        select a.pid from pg_stat_activity a join queued q on q.pid = any(pg_blocking_pids(a.pid)) where a.datname = current_database()
      )
      select count(*)::int as n from queued where pid <> pg_backend_pid()`;
    if (r!.n >= count) return;
    if (Date.now() > deadline) throw new Error(`precondition: ${count} call(s) never parked on the held row lock (saw ${r!.n})`);
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
  }
}

/** The backend pid of the connection a holding transaction runs on, to hand to `waitForParked`. */
export async function backendPidOf(tx: Tx): Promise<number> {
  const [r] = await tx<{ pid: number }[]>`select pg_backend_pid() as pid`;
  return r!.pid;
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
  let locked!: (pid: number) => void;
  const hasLock = new Promise<number>((resolve) => {
    locked = resolve;
  });
  const holding = sql.begin(async (tx) => {
    await tx`select id from tv_links where id = ${linkId} for update`;
    locked(await backendPidOf(tx));
    await gate;
    await holder(tx);
  });
  const holderPid = await hasLock;
  const running: Promise<PromiseSettledResult<unknown>>[] = [];
  try {
    for (const call of calls) {
      running.push(call().then((value) => ({ status: "fulfilled", value }) as const, (reason: unknown) => ({ status: "rejected", reason }) as const));
      await waitForParked(running.length, holderPid);
    }
  } finally {
    release();
    await holding;
  }
  return Promise.all(running);
}
