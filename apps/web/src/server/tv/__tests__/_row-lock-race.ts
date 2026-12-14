// Race calls on ONE tv_links row without a sleep (hall TV): the test holds the row's lock itself, starts the calls one at a time,
// waits until each is parked behind that lock (the database says so, `pg_stat_activity`), then lets go. The first call is queued
// first, so it runs first. A `Promise.all` of the same calls would prove nothing: the pool opens its connections on demand, and
// under load the first transaction can finish before the second has a connection, so a removed `for update` would still pass.
// Real Postgres only (callers skip without DATABASE_URL).
//
// The queue's order is only the run order while the holder merely LOCKS the row. If the holder WRITES it (a third writer's change), the
// row has a new version when it commits, and the waiters wake together and race for that version: the first one to the lock runs first,
// and that is not always the first one queued (measured: 7 of 1030 races on a writing holder, 0 of 730 on a locking one). Postgres
// serialises them either way, so no write is lost, but a test that needs ONE order after a write uses `raceAfterRowUpdate`.
import { sql, type Tx } from "@/lib/db";

/** Wait until `count` backends are parked behind THE HOLDER's row lock: the database's own answer (`pg_blocking_pids`) to "who waits on
 *  this backend", followed down the queue (a second waiter waits on the first's tuple lock, not on the holder), so another suite's
 *  backend waiting on some other `tv_links` row of the shared database is never counted. Answers the parked backends' pids. Throws if
 *  they never are (the call did not take the lock the test is about, or finished without it). */
export async function waitForParked(count: number, holderPid: number): Promise<number[]> {
  const deadline = Date.now() + 15_000;
  for (;;) {
    const [r] = await sql<{ n: number; pids: number[] }[]>`
      with recursive queued(pid) as (
        select a.pid from pg_stat_activity a where a.datname = current_database() and ${holderPid} = any(pg_blocking_pids(a.pid))
        union
        select a.pid from pg_stat_activity a join queued q on q.pid = any(pg_blocking_pids(a.pid)) where a.datname = current_database()
      )
      select count(*)::int as n, coalesce(array_agg(pid), '{}') as pids from queued where pid <> pg_backend_pid()`;
    if (r!.n >= count) return r!.pids;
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
 *  write a third party makes while the others wait (default: nothing). Returns each call's outcome in the order given, which is the
 *  order they RUN in only while `holder` writes nothing (see the header): a holder that writes leaves the order to Postgres. */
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

/**
 * Race `first` and `second` for one link's row when a THIRD writer changes the row, in an order the database does not leave to chance:
 * `first` runs first. The holder locks the row; `first` starts and parks behind it (the database says so); the holder `write`s and
 * commits, so `first` takes the row's NEW version; the caller holds `first` there, with the row in hand (`held.reached` resolves when
 * it is, `held.letGo` lets it finish); only then does `second` start, and the database says it is parked behind `first`, not behind the
 * holder. Starting both behind the holder (`raceOnLockedRow`) is not this: once the holder has written, the two wake together and
 * race for the new version, so either may run first. Returns the two outcomes, `first`'s then `second`'s.
 */
export async function raceAfterRowUpdate(
  linkId: string,
  first: () => Promise<unknown>,
  second: () => Promise<unknown>,
  write: (tx: Tx) => Promise<void>,
  held: { reached: Promise<void>; letGo: () => void },
): Promise<PromiseSettledResult<unknown>[]> {
  const settled = (call: () => Promise<unknown>): Promise<PromiseSettledResult<unknown>> =>
    call().then((value) => ({ status: "fulfilled", value }) as const, (reason: unknown) => ({ status: "rejected", reason }) as const);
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
    await write(tx);
  });
  const holderPid = await hasLock;
  const running: Promise<PromiseSettledResult<unknown>>[] = [];
  try {
    running.push(settled(first));
    const parked = await waitForParked(1, holderPid);
    // The next step parks `second` behind `first`'s pid, so it must be the ONE backend behind the holder, not whichever came first.
    if (parked.length !== 1) throw new Error(`precondition: exactly one call should be parked behind the holder, saw ${parked.length} (pids ${parked.join(", ")})`);
    const firstPid = parked[0]!;
    release();
    await holding;
    // `first` has the writer's version and is held with the row locked; if it settled instead, it never got there, and if it
    // is simply stuck, the wait ends at the same 15 s as `waitForParked` rather than at the test timeout with connections held.
    let stuck!: ReturnType<typeof setTimeout>;
    try {
      await Promise.race([
        held.reached,
        running[0]!.then(() => {
          throw new Error("precondition: the first call finished before it was held with the row");
        }),
        new Promise<never>((_, reject) => {
          stuck = setTimeout(() => reject(new Error("precondition: the first call was not held with the row within 15 s")), 15_000);
        }),
      ]);
    } finally {
      clearTimeout(stuck);
    }
    running.push(settled(second));
    await waitForParked(1, firstPid);
  } finally {
    held.letGo();
    release();
    await holding;
  }
  return Promise.all(running);
}
