import "server-only";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";

/**
 * One pass at a time: `run` inside the transaction that holds the advisory lock `name`, or `null`, at once, when another pass holds it.
 *
 * NON-BLOCKING and TRANSACTION-scoped: the lock is released however the pass ends - commit, a throw, a dropped connection - and a
 * transaction-mode pooler cannot strand it on a backend the way a session lock can (the reason event-import retired its session lock).
 * The transaction only holds the lock: every job's own statements run on their own connections, so it sits idle, holding no snapshot.
 */
export async function underPassLock<T>(name: string, run: () => Promise<T>): Promise<T | null> {
  let done: { value: T } | null = null;
  try {
    await sql.begin(async (tx) => {
      const [lock] = await tx<{ got: boolean }[]>`select pg_try_advisory_xact_lock(hashtext(${name})) as got`;
      if (!lock?.got) return;
      done = { value: await run() };
    });
  } catch (err) {
    // The pass itself threw: the caller hears it. A pass that FINISHED and whose lock transaction then failed to end cleanly
    // still ran - its report stands; the lock went with the transaction either way.
    if (done === null) throw err;
    log.warn({ lock: name, message: err instanceof Error ? err.message : String(err) }, "external-play: the pass lock's transaction ended badly");
  }
  return done === null ? null : (done as { value: T }).value;
}
