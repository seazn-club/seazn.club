// Plan limits PR 4, D2 fix 1 (M2): the start's admission transaction holds a pooled connection AND, since D2, the organisation's
// lock (`takeOrgLock`), which every start of the organisation queues behind. A statement on the POOL awaited inside it takes a
// second connection while the first is held: the pool-starvation pattern lib/db.ts warns about (prod `max: 5`: five such starts at
// once each hold one connection and wait for a second that never frees). The refused start's storage measurement was one such
// statement. It is written after the rollback now, still on the pool, so it outlives the refusal as ruling 13 asks.
//
// The probe (public-division-loaders-identity.test.ts's proxy): a pooled statement is counted when it is AWAITED, never when it is
// built (an interpolated fragment is no statement), and `sql.begin` marks while a transaction's callback runs. Any pooled statement
// awaited while one runs is the defect. A control proves the probe sees one; a count proves the admission transaction ran.
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): nothing in the admission transaction reads the sport; the rig rides `generic`.
// Real Postgres required; skipped without DATABASE_URL.
import { randomBytes, randomInt } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const probe = vi.hoisted(() => ({ open: 0, runs: 0, pooledInTx: [] as string[] }));
vi.mock("@/lib/db", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/db")>();
  const counted = new Proxy(actual.sql, {
    apply(target, thisArg, args: unknown[]) {
      const query = Reflect.apply(target, thisArg, args) as PromiseLike<unknown>;
      const head = args[0];
      // `sql(ids)` / `sql(obj)` build fragments, not statements.
      if (!(Array.isArray(head) && "raw" in head)) return query;
      const then = query.then.bind(query);
      (query as { then: PromiseLike<unknown>["then"] }).then = (onFulfilled, onRejected) => {
        if (probe.open > 0) probe.pooledInTx.push((head as readonly string[]).join("$").replace(/\s+/g, " ").trim().slice(0, 90));
        return then(onFulfilled, onRejected);
      };
      return query;
    },
    get(target, prop, receiver) {
      if (prop !== "begin") return Reflect.get(target, prop, receiver);
      return (...args: unknown[]) => {
        const fn = args[args.length - 1] as (tx: unknown) => unknown;
        args[args.length - 1] = async (tx: unknown) => {
          probe.open += 1;
          probe.runs += 1;
          try { return await fn(tx); } finally { probe.open -= 1; }
        };
        return (target.begin as (...a: unknown[]) => unknown)(...args);
      };
    },
  });
  return { ...actual, sql: counted };
});

import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { captureRig, phoneId } from "./_capture-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const ROOMY = 100_000_000;

const ENV_KEYS = ["RELAY_KEK", "AUTH_SECRET"] as const;
const saved = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
beforeAll(() => {
  process.env.RELAY_KEK = randomBytes(32).toString("hex");
  process.env.AUTH_SECRET ??= "stream-start-pool-test-secret";
});
afterAll(async () => {
  for (const k of ENV_KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});
beforeEach(() => { probe.pooledInTx.length = 0; });

describe.skipIf(!HAS_DB)("the start's admission transaction takes no second pooled connection (D2 fix 1, M2)", () => {
  it("the probe sees a pooled statement awaited inside a transaction (control), and none outside one", async () => {
    await sql`select 1 as outside`;
    expect(probe.pooledInTx, "outside a transaction: not counted").toEqual([]);
    await sql.begin(async (tx) => {
      await tx`select 1 as on_the_transaction`;
      await sql`select 1 as on_the_pool`;
    });
    expect(probe.pooledInTx, "inside: the pooled one, and only it").toHaveLength(1);
    expect(probe.pooledInTx[0]).toContain("on_the_pool");
  });

  it("a start refused inside the transaction (storage full) awaits no pooled statement there, and its storage measurement is still written; the next start, admitted, awaits none either", async () => {
    const r = await captureRig({ credits: 3 });
    const phone = phoneId("pool");
    // A storage reading this test alone writes, so its measurement is found by its own figures.
    const full = 500_000 + randomInt(400_000);
    r.ingest.storage = { totalStorageMinutes: full, totalStorageMinutesLimit: full, videoCount: 0 };
    const runsBefore = probe.runs;
    const refused = await r.start(phone).then(() => null, (e: unknown) => e);
    expect(refused, "premise: the admission refused for storage").toBeInstanceOf(HttpError);
    expect((refused as HttpError).code).toBe("storage_exhausted");
    const runs = probe.runs - runsBefore;
    console.log(`refused start: transactions run=${runs}, pooled statements awaited inside one=${probe.pooledInTx.length} ${JSON.stringify(probe.pooledInTx)}`);
    expect(runs, "the admission transaction ran (anti-vacuity)").toBeGreaterThan(0);
    expect(probe.pooledInTx).toEqual([]);
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from stream_storage_snapshots
       where source = 'admission' and session_id is null and used_minutes = ${full} and limit_minutes = ${full}`;
    expect(n, "the refusal's measurement outlives the rollback (ruling 13)").toBe(1);

    r.ingest.storage = { totalStorageMinutes: 0, totalStorageMinutesLimit: ROOMY, videoCount: 0 };
    const before = probe.runs;
    const sid = await r.start(phone);
    expect(sid).toMatch(/^[0-9a-f-]{36}$/);
    expect(probe.runs - before, "the admission transaction ran (anti-vacuity)").toBeGreaterThan(0);
    expect(probe.pooledInTx).toEqual([]);
  });
});
