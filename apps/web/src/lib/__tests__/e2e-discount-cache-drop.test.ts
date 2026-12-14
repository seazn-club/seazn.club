// The e2e SQL helpers that write a `discount.*` row behind the app's back (setDiscountSql, clearDiscountsSql, restoreDiscountsSql) must also drop the
// cache entry the product reads the rows from (final review m5): `lib/discount-read.ts` caches them for 300 s in Redis and only `setDiscount` drops
// that entry, so a SQL seed on a Redis-backed target sat unseen for five minutes and the red landed in the NEXT spec.
//
// The helpers are run for real, over a fake `postgres` (tagged-template fake, so no database) and a fake `ioredis` (so no Redis); the events of
// both land in one ordered list, which is how "the entry is dropped AFTER the row is written" is observable. The expected key comes from the
// PRODUCT's own `cacheKey()` (via `__discountsCacheKeyForTests`), never typed here, and under a DB_SCHEMA that is not the default, so a helper
// that hardcoded the default schema's key would miss.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const box = vi.hoisted(() => ({
  events: [] as string[],
  clients: [] as { url: string }[],
  failConnect: false,
}));

vi.mock("postgres", () => ({
  default: () => {
    const run = (strings: TemplateStringsArray): Promise<unknown[] & { count: number }> => {
      box.events.push(`sql:${strings[0]!.replace(/\s+/g, " ").trim().split(" ").slice(0, 2).join(" ")}`);
      return Promise.resolve(Object.assign([] as unknown[], { count: 2 }));
    };
    return Object.assign(run, { json: (v: unknown) => v, end: async () => {} });
  },
}));
vi.mock("ioredis", () => ({
  default: class FakeRedis {
    constructor(url: string) {
      box.clients.push({ url });
    }
    async connect() {
      if (box.failConnect) throw new Error("connect ECONNREFUSED");
      box.events.push("redis:connect");
    }
    async del(key: string) {
      box.events.push(`redis:del ${key}`);
      return 1;
    }
    disconnect() {
      box.events.push("redis:disconnect");
    }
  },
}));
// The product module imports these; neither is exercised here (only its key function is read).
vi.mock("@/lib/db", () => ({ sql: () => Promise.resolve([]) }));
vi.mock("@/lib/cache", () => ({ cacheGet: async () => null, cacheSet: async () => {}, cacheDel: async () => {} }));

import { __discountsCacheKeyForTests } from "@/lib/discount-read";
import { clearDiscountsSql, dropDiscountsCache, restoreDiscountsSql, setDiscountSql } from "../../../e2e/helpers";

const TARGET_REDIS = "redis://target.invalid:6379";

beforeEach(() => {
  box.events = [];
  box.clients = [];
  box.failConnect = false;
  vi.stubEnv("DATABASE_URL", "postgres://u:p@localhost:5432/x");
  vi.stubEnv("DB_SCHEMA", "e2e_probe_schema");
  vi.stubEnv("E2E_TARGET_REDIS_URL", TARGET_REDIS);
});
afterEach(() => {
  vi.unstubAllEnvs();
});

/** The product's key under the DB_SCHEMA this file stubs, and a proof it is not the default schema's. */
function productKey(): string {
  const key = __discountsCacheKeyForTests();
  expect(key, "PREMISE: the probe schema is in the key, so a hardcoded default-schema key would miss").toContain("e2e_probe_schema");
  return key;
}

describe("the e2e discount SQL helpers drop the product's cache entry", () => {
  it("each of the three drops the entry the product reads, AFTER its own SQL write (checked = 3 helpers)", async () => {
    const key = productKey();
    const callers: [string, () => Promise<unknown>][] = [
      ["setDiscountSql", () => setDiscountSql("event_pass", 50, "co_probe")],
      ["clearDiscountsSql", () => clearDiscountsSql()],
      ["restoreDiscountsSql", () => restoreDiscountsSql([{ key: "discount.pro", value: { percent: 50 } }])],
    ];
    let checked = 0;
    for (const [name, run] of callers) {
      box.events = [];
      await run();
      const del = box.events.indexOf(`redis:del ${key}`);
      const lastSql = box.events.map((e) => e.startsWith("sql:")).lastIndexOf(true);
      expect(del, `${name}: the product's key was deleted (events: ${box.events.join(" | ")})`).toBeGreaterThan(-1);
      expect(lastSql, `${name}: it wrote SQL`).toBeGreaterThan(-1);
      expect(del, `${name}: the entry is dropped after the row is written, never before`).toBeGreaterThan(lastSql);
      expect(box.events.at(-1), `${name}: the connection is closed`).toBe("redis:disconnect");
      checked++;
    }
    expect(checked).toBe(callers.length);
  });

  it("the target's Redis URL is the one it connects to (not REDIS_URL, which the runner must not have)", async () => {
    vi.stubEnv("REDIS_URL", "redis://runner-shell.invalid:6379");
    await clearDiscountsSql();
    expect(box.clients.map((c) => c.url)).toEqual([TARGET_REDIS]);
  });

  it("with no target Redis (CI, seazn-env) it does nothing: no client is made and nothing is deleted", async () => {
    vi.stubEnv("E2E_TARGET_REDIS_URL", "");
    expect(await dropDiscountsCache()).toBeNull();
    await clearDiscountsSql();
    expect(box.clients).toEqual([]);
    expect(box.events.some((e) => e.startsWith("redis:"))).toBe(false);
    expect(box.events.some((e) => e.startsWith("sql:")), "PREMISE: the SQL half still ran").toBe(true);
  });

  it("a target Redis it cannot reach is a loud failure, not a silent stale cache", async () => {
    box.failConnect = true;
    await expect(clearDiscountsSql()).rejects.toThrow(/ECONNREFUSED/);
    expect(box.events.at(-1), "the half-open client is still closed").toBe("redis:disconnect");
  });
});
