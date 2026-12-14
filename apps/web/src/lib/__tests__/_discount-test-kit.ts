// Shared test kit for the sale switch (discount switch, Task 1): a fake Stripe that records what the switch asks of it,
// an in-memory stand-in for the Redis cache primitives, and a cross-file lock on the `discount.*` rows.
//
// Wire the first two with `vi.mock` factories that import this module lazily (vi.mock is hoisted above imports):
//   vi.mock("@/lib/stripe", async () => {
//     const { fakeDiscountStripe } = await import("@/lib/__tests__/_discount-test-kit");
//     return { getStripe: () => fakeDiscountStripe.stripe };
//   });
//   vi.mock("@/lib/cache", async (importOriginal) => {
//     const { fakeDiscountCache } = await import("@/lib/__tests__/_discount-test-kit");
//     return { ...(await importOriginal<typeof import("@/lib/cache")>()), ...fakeDiscountCache.module() };
//   });
import postgres from "postgres";
import { vi } from "vitest";

type Params = Record<string, unknown>;

/** The Stripe product a lookup key belongs to in the fake: Pro's two prices share one product, as in the sandbox. */
export function fakeProductFor(lookupKey: string): string {
  return lookupKey.startsWith("seazn_pro_") ? "prod_pro" : `prod_${lookupKey}`;
}

class FakeDiscountStripe {
  /** lookup key -> product id. A key absent here is a price the account does not have. */
  products = new Map<string, string>();
  /** When set, the next `coupons.create` rejects with it (sticky until cleared). */
  failCreate: Error | null = null;
  /** When set, `prices.list` rejects with it. */
  failList: Error | null = null;
  private seq = 0;

  readonly list = vi.fn(async (params: { lookup_keys?: string[] }) => {
    if (this.failList) throw this.failList;
    return {
      data: (params.lookup_keys ?? [])
        .filter((k) => this.products.has(k))
        .map((k) => ({ id: `price_${k}`, lookup_key: k, product: this.products.get(k)! })),
    };
  });

  readonly create = vi.fn(async (params: Params) => {
    if (this.failCreate) throw this.failCreate;
    // A yield, so two parallel callers genuinely interleave between their create and their write.
    await Promise.resolve();
    this.seq += 1;
    return { id: `co_fake_${this.seq}`, ...params };
  });

  readonly update = vi.fn(async () => ({}));
  readonly del = vi.fn(async () => ({}));

  readonly stripe = {
    prices: { list: this.list },
    coupons: { create: this.create, update: this.update, del: this.del },
  } as never;

  /** Every param object `coupons.create` was called with, in order. */
  createParams(): Params[] {
    return this.create.mock.calls.map((c) => c[0]);
  }

  /** Stock the account with a price for each key (default product per `fakeProductFor`), and clear every record. */
  reset(lookupKeys: readonly string[]): void {
    this.products = new Map(lookupKeys.map((k) => [k, fakeProductFor(k)]));
    this.failCreate = null;
    this.failList = null;
    this.seq = 0;
    for (const fn of [this.list, this.create, this.update, this.del]) fn.mockClear();
  }
}

export const fakeDiscountStripe = new FakeDiscountStripe();

class FakeDiscountCache {
  private entries = new Map<string, string>();
  /** Every command in order, so a test can see that a write invalidated. */
  readonly log: { op: "get" | "set" | "del"; key: string; hit?: boolean }[] = [];

  reset(): void {
    this.entries.clear();
    this.log.length = 0;
  }

  has(key: string): boolean {
    return this.entries.has(key);
  }

  /** Put a raw value in, as another process or an older build would have. */
  seed(key: string, value: unknown): void {
    this.entries.set(key, JSON.stringify(value));
  }

  module() {
    return {
      cacheGet: async <T>(key: string): Promise<T | null> => {
        const raw = this.entries.get(key);
        this.log.push({ op: "get", key, hit: raw !== undefined });
        return raw === undefined ? null : (JSON.parse(raw) as T);
      },
      cacheSet: async (key: string, value: unknown): Promise<void> => {
        this.log.push({ op: "set", key });
        // The JSON round trip is the point: Redis stores a string, so a value that does not survive it is a bug here too.
        this.entries.set(key, JSON.stringify(value));
      },
      cacheDelPattern: async (pattern: string): Promise<void> => {
        this.log.push({ op: "del", key: pattern });
        const re = new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*")}$`);
        for (const k of [...this.entries.keys()]) if (re.test(k)) this.entries.delete(k);
      },
    };
  }
}

export const fakeDiscountCache = new FakeDiscountCache();

/** One constant for every suite that writes a `discount.*` row. */
const DISCOUNT_ROWS_LOCK = 7_302_615;

/**
 * The `discount.*` rows are three GLOBAL rows, and vitest runs files in parallel against one database: two suites that
 * set, clear and read them would see each other's writes. A session-level advisory lock on a dedicated connection,
 * taken in `beforeAll` and released in `afterAll`, runs those files one after another. Returns the release function.
 */
export async function lockDiscountRows(): Promise<() => Promise<void>> {
  const conn = postgres(process.env.DATABASE_URL!, { max: 1 });
  await conn`select pg_advisory_lock(${DISCOUNT_ROWS_LOCK})`;
  return async () => {
    await conn`select pg_advisory_unlock(${DISCOUNT_ROWS_LOCK})`;
    await conn.end();
  };
}
