// The per-connection type query, through the app's REAL `sql` client.
//
// postgres.js runs `select b.oid, b.typarray from pg_catalog.pg_type a left join … where a.typcategory = 'A'`
// (577 rows) on every connection it dials. On stg's pg_stat_statements that was 25,660 calls and 14.8 million rows
// returned. The array parsers and serialisers it registers are written to the client's ONE shared options object, so
// the second and later connections of a client repeat the work for nothing; lib/db.ts therefore fetches until the
// client has the array types, and not after (see `fetchTypesUntilKnown`).
//
// The expected counts are the pool's own: a client with `max` connections that all open dials `max` times, so the
// count a fetch-per-connection client would show is the number of DISTINCT backends the batch ran on (read from
// the server), never a number typed into this file.
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql, statementTexts } from "@/lib/db";

const HAS_DB = !!process.env.DATABASE_URL;

type Ender = { end(): Promise<void> };
const globalForDb = globalThis as { _sql?: Ender };

/** Statements that are postgres.js's array-type introspection. */
function typeFetches(): number {
  return statementTexts().filter((t) => /pg_catalog\.pg_type/.test(t) && /typarray/.test(t)).length;
}

/** Drop the process's client, so the next `sql` access builds a new one (and its first connection is a fresh dial). */
async function dropClient(): Promise<void> {
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
}

/** One query that holds its connection for `holdSeconds`, so `n` of them at once need `n` connections. Each also reads an
 *  array back and passes one in: the two things the type query exists for. */
function onNConnections(n: number, holdSeconds: number) {
  return Promise.all(
    Array.from({ length: n }, () =>
      sql<{ pid: number; tags: string[]; hit: string }[]>`
        select pg_backend_pid() as pid,
               array['indoor','show court']::text[] as tags,
               (select string_agg(v, ',') from unnest(array['a','b','c']::text[]) v where v = any(${["a", "z"]})) as hit,
               pg_sleep(${holdSeconds})`,
    ),
  );
}

beforeAll(dropClient);
afterAll(dropClient);

describe.skipIf(!HAS_DB)("the array-type query runs once per client, not once per connection", () => {
  it("a pool that dials five connections fetches the types once", async () => {
    const before = typeFetches();
    await sql`select 1`; // the client's first connection: this one must fetch
    expect(typeFetches() - before, "premise: the first connection of a new client fetches").toBe(1);

    const batch = await onNConnections(5, 0.4);
    const backends = new Set(batch.map(([row]) => row.pid));
    expect(backends.size, "premise: the batch really ran on five separate connections").toBe(5);

    // The first connection's fetch is the only one: four more dials, no more queries.
    expect(typeFetches() - before).toBe(1);

    // …and arrays still parse and serialise on EVERY one of those connections, the ones that skipped the query included.
    for (const [row] of batch) {
      expect(row.tags).toEqual(["indoor", "show court"]);
      expect(row.hit).toBe("a");
    }
  });

  it("a NEW client fetches again: the once-only rule is the client's, not the process's", async () => {
    await dropClient();
    const before = typeFetches();
    const batch = await onNConnections(3, 0.3);
    expect(new Set(batch.map(([row]) => row.pid)).size, "premise: three connections").toBe(3);
    // All three dialled together, before any fetch had finished, so each fetched (bounded by the pool, as before this
    // rule): at least one did, and never more than one per connection.
    const fetched = typeFetches() - before;
    expect(fetched).toBeGreaterThanOrEqual(1);
    expect(fetched).toBeLessThanOrEqual(3);
    // The only thing that matters to the app: arrays work on the new client, which it could not if it had skipped.
    for (const [row] of batch) {
      expect(row.tags).toEqual(["indoor", "show court"]);
      expect(row.hit).toBe("a");
    }
    // …and a connection dialled after that is the case the rule exists for.
    const settled = typeFetches();
    const later = await onNConnections(5, 0.3);
    expect(new Set(later.map(([row]) => row.pid)).size, "premise: five connections").toBeGreaterThanOrEqual(4);
    expect(typeFetches()).toBe(settled);
  });

  // postgres.js 3.4.9 answers a reserve() that DIALS its connection from the type fetch's round trip: skip the fetch on
  // that connection and the reserve never comes back (lock-waiters.test.ts hung on it in CI). The staged-race suites
  // reserve connections on this client, so this is the rule's other half.
  it("sql.reserve() still comes back when it has to dial a connection AFTER the client knows the types, and arrays parse on it", async () => {
    await dropClient();
    const before = typeFetches();
    await sql`select 1`; // one open connection, and the client now has the array types
    expect(typeFetches() - before, "premise: the first connection fetched").toBe(1);
    type Reserved = Awaited<ReturnType<typeof sql.reserve>>;
    const held: Reserved[] = [];
    const within = <T,>(p: Promise<T>, what: string) =>
      Promise.race([p, new Promise<never>((_, reject) => setTimeout(() => reject(new Error(`${what} never came back`)), 5_000))]);
    try {
      // The first takes the idle connection; the second has nothing idle to take, so it dials one.
      held.push(await within(sql.reserve(), "the first reserve"));
      held.push(await within(sql.reserve(), "the reserve that dials a connection"));
      const rows = await Promise.all(
        held.map(async (c) => (await c<{ pid: number; tags: string[] }[]>`select pg_backend_pid() as pid, array['indoor','show court']::text[] as tags`)[0]!),
      );
      expect(new Set(rows.map((r) => r.pid)).size, "premise: two separate connections").toBe(2);
      for (const r of rows) expect(r.tags).toEqual(["indoor", "show court"]);
    } finally {
      for (const c of held) c.release();
    }
  });
});
