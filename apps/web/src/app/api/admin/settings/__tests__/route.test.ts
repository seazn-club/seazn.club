// /api/admin/settings: the fee arm as before, plus the discount arm (discount switch, Task 1). The real discount
// settings and coupon code run over a real Postgres (skipped without DATABASE_URL); only the guard, the staff log's
// spy, Stripe, the cache and the fee module are replaced, so a PUT drives the whole write the page will drive.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { AuthError, HttpError } from "@/lib/errors";
import { sql } from "@/lib/db";
import stripePlans from "@/config/stripe-plans.json";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { DISCOUNT_PRODUCTS } from "@/lib/discount-products";
import { fakeDiscountCache, fakeDiscountStripe, lockDiscountRows } from "@/lib/__tests__/_discount-test-kit";

const requireSuperadminMock = vi.fn<() => Promise<{ id: string }>>();
/** True only in the database block: the staff log is a real insert there, a spy alone everywhere else. */
let writeRealLog = false;
/** When set, the staff-log write fails: "before" rejects without writing; "after" writes the row and THEN rejects. */
let failLog: false | "before" | "after" = false;
const logStaffActionMock = vi.fn<(...args: unknown[]) => Promise<void>>();
vi.mock("@/lib/admin", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/admin")>();
  return {
    ...actual,
    requireSuperadmin: () => requireSuperadminMock(),
    // The real writer behind a spy where there is a database: the staff_audit_log rows are real, and the test reads
    // them back.
    logStaffAction: (...args: Parameters<typeof actual.logStaffAction>) => {
      logStaffActionMock(...args);
      if (failLog === "before") return Promise.reject(new Error("the staff log is down"));
      if (failLog === "after") {
        return actual.logStaffAction(...args).then(() => Promise.reject(new Error("the staff log failed after its write")));
      }
      return writeRealLog ? actual.logStaffAction(...args) : Promise.resolve();
    },
  };
});
vi.mock("@/lib/stripe", async () => {
  const { fakeDiscountStripe: fake } = await import("@/lib/__tests__/_discount-test-kit");
  return { getStripe: () => fake.stripe };
});
vi.mock("@/lib/cache", async (importOriginal) => {
  const { fakeDiscountCache: fake } = await import("@/lib/__tests__/_discount-test-kit");
  return { ...(await importOriginal<typeof import("@/lib/cache")>()), ...fake.module() };
});
const platformFeeDefaultMock = vi.fn<() => Promise<number>>();
const setPlatformFeeDefaultMock = vi.fn<(pct: number, actor: string) => Promise<void>>();
vi.mock("@/lib/platform-settings", () => ({
  platformFeeDefault: () => platformFeeDefaultMock(),
  setPlatformFeeDefault: (pct: number, actor: string) => setPlatformFeeDefaultMock(pct, actor),
}));

import { GET, PUT } from "../route";
import { activeDiscounts, recentDiscountChanges } from "@/lib/discount-settings";

const HAS_DB = !!process.env.DATABASE_URL;

const PRO = stripePlans.plans.find((p) => p.key === "pro")!;
const ALL_KEYS = [
  ...STREAM_CREDIT_PACKS.map((p) => p.lookupKey),
  PRO.prices.monthly.lookup_key,
  PRO.prices.annual.lookup_key,
  stripePlans.passes.find((p) => p.key === "event_pass")!.price.lookup_key,
];

const put = (body: unknown) =>
  PUT(
    new Request("http://test/api/admin/settings", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );

type Envelope = { ok: boolean; data?: Record<string, unknown>; error?: string };
const json = async (res: Response) => (await res.json()) as Envelope;

let actor = "";

beforeEach(() => {
  requireSuperadminMock.mockReset().mockImplementation(async () => ({ id: actor }));
  logStaffActionMock.mockReset();
  failLog = false;
  platformFeeDefaultMock.mockReset().mockResolvedValue(5);
  setPlatformFeeDefaultMock.mockReset().mockResolvedValue(undefined);
  fakeDiscountCache.reset();
  fakeDiscountStripe.reset(ALL_KEYS);
});

describe("PUT /api/admin/settings: who may write", () => {
  it("a caller who is not a superadmin is refused before anything is read, charged or written", async () => {
    requireSuperadminMock.mockRejectedValueOnce(new HttpError(403, "Superadmin access required"));
    const res = await put({ discount: { product: "event_pass", on: true, percent: 50 } });
    expect(res.status).toBe(403);
    expect(fakeDiscountStripe.list).not.toHaveBeenCalled();
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
    expect(logStaffActionMock).not.toHaveBeenCalled();
  });

  it("the real guard's refusal (AuthError) is a 401 on both arms", async () => {
    for (const body of [{ platform_fee_percent: 7 }, { discount: { product: "pro", on: true, percent: 50 } }]) {
      requireSuperadminMock.mockRejectedValueOnce(new AuthError("Superadmin access required"));
      expect((await put(body)).status).toBe(401);
    }
    expect(setPlatformFeeDefaultMock).not.toHaveBeenCalled();
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
    expect(logStaffActionMock).not.toHaveBeenCalled();
    requireSuperadminMock.mockRejectedValueOnce(new HttpError(403, "no"));
    expect((await GET()).status).toBe(403);
  });
});

describe("PUT /api/admin/settings: the fee arm", () => {
  it("behaves as before: writes the fee, logs platform_fee_default_set, answers the fee", async () => {
    actor = randomUUID();
    platformFeeDefaultMock.mockResolvedValue(7);
    const res = await put({ platform_fee_percent: 7 });
    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ ok: true, data: { platform_fee_percent: 7 } });
    expect(setPlatformFeeDefaultMock).toHaveBeenCalledWith(7, actor);
    expect(logStaffActionMock).toHaveBeenCalledTimes(1);
    expect(logStaffActionMock).toHaveBeenCalledWith(actor, "platform_fee_default_set", "platform", "platform_fee_percent", {
      platform_fee_percent: 7,
    });
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
  });

  it("an out-of-range or malformed fee body is still a 400 and writes nothing", async () => {
    for (const body of [{ platform_fee_percent: 101 }, { platform_fee_percent: "7" }, { nope: 1 }, {}]) {
      expect((await put(body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(setPlatformFeeDefaultMock).not.toHaveBeenCalled();
    expect(logStaffActionMock).not.toHaveBeenCalled();
  });
});

describe("PUT /api/admin/settings: the discount arm, bodies that are refused", () => {
  // Refused before the database: none of these needs a row, a coupon or a log line.
  const bad: { name: string; body: unknown }[] = [
    { name: "percent 4", body: { discount: { product: "event_pass", on: true, percent: 4 } } },
    { name: "percent 91", body: { discount: { product: "event_pass", on: true, percent: 91 } } },
    { name: "percent 100", body: { discount: { product: "pro", on: true, percent: 100 } } },
    { name: "percent as a string", body: { discount: { product: "pro", on: true, percent: "50" } } },
    { name: "no percent on an on", body: { discount: { product: "pro", on: true } } },
    { name: "an unknown product", body: { discount: { product: "credits_10", on: true, percent: 50 } } },
    { name: "an AI pack key", body: { discount: { product: "credits_100", on: false } } },
    { name: "a coupon id smuggled in", body: { discount: { product: "pro", on: true, percent: 50, couponId: "co_free" } } },
    { name: "both arms at once", body: { platform_fee_percent: 7, discount: { product: "pro", on: true, percent: 50 } } },
    { name: "an extra top-level key", body: { discount: { product: "pro", on: false }, x: 1 } },
    { name: "on missing", body: { discount: { product: "pro", percent: 50 } } },
  ];

  it("answers 422 for each, with no Stripe call, no fee write and no log row", async () => {
    expect(bad.length).toBeGreaterThanOrEqual(10);
    let checked = 0;
    for (const { name, body } of bad) {
      const res = await put(body);
      expect(res.status, name).toBe(422);
      checked += 1;
    }
    expect(checked).toBe(bad.length);
    expect(fakeDiscountStripe.list).not.toHaveBeenCalled();
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
    expect(setPlatformFeeDefaultMock).not.toHaveBeenCalled();
    expect(logStaffActionMock).not.toHaveBeenCalled();
  });
});

describe.skipIf(!HAS_DB)("/api/admin/settings with the database", () => {
  let releaseLock: () => Promise<void>;

  beforeAll(async () => {
    releaseLock = await lockDiscountRows();
    writeRealLog = true;
  });

  beforeEach(async () => {
    await sql`delete from platform_settings where key like 'discount.%'`;
    // A fresh staff user for every test. The staff log is a hash chain (V111): deleting rows from it, by target OR by actor, breaks the
    // chain on a database that keeps them, so this suite deletes none and never deletes the user the rows point at. Isolation comes from
    // the actor instead: a test judges only the log rows its own actor wrote (`myChanges`).
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`settings-route-${randomUUID()}@test.local`}, 'Settings Route', true)
      returning id`;
    actor = id;
  });

  afterEach(async () => {
    await sql`delete from platform_settings where key like 'discount.%'`;
  });

  afterAll(async () => {
    writeRealLog = false;
    await sql`delete from platform_settings where key like 'discount.%'`;
    await releaseLock();
    const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
    const client = globalForDb._sql;
    globalForDb._sql = undefined;
    await client?.end();
  });

  /** This suite's own log rows for a product, newest first (a log that holds other runs' rows must not move an assertion). */
  const myChanges = async (product: (typeof DISCOUNT_PRODUCTS)[number]) => {
    const [{ email }] = await sql<{ email: string }[]>`select email from users where id = ${actor}`;
    return (await recentDiscountChanges(product, 50)).filter((r) => r.actorEmail === email);
  };

  it("GET answers the fee and exactly the three products, all null before any switch is set", async () => {
    platformFeeDefaultMock.mockResolvedValue(5);
    const res = await GET();
    expect(res.status).toBe(200);
    const { data } = await json(res);
    expect(data?.platform_fee_percent).toBe(5);
    const discounts = data?.discounts as Record<string, unknown>;
    expect(Object.keys(discounts).sort()).toEqual([...DISCOUNT_PRODUCTS].sort());
    expect(Object.values(discounts).every((v) => v === null)).toBe(true);
  });

  it("on at 50, then 40, then off: three PUTs, three log rows, two coupons", async () => {
    const detail = (res: Envelope) => (res.data?.discounts as Record<string, Record<string, unknown> | null>).event_pass;

    const a = await put({ discount: { product: "event_pass", on: true, percent: 50 } });
    expect(a.status).toBe(200);
    expect(detail(await json(a))).toMatchObject({ on: true, percent: 50, couponId: "co_fake_1", changedBy: actor });

    const b = await put({ discount: { product: "event_pass", on: true, percent: 40 } });
    expect(b.status).toBe(200);
    expect(detail(await json(b))).toMatchObject({ on: true, percent: 40, couponId: "co_fake_2" });

    const c = await put({ discount: { product: "event_pass", on: false } });
    expect(c.status).toBe(200);
    expect(detail(await json(c))).toMatchObject({ on: false, percent: 40, couponId: "co_fake_2" });

    expect(fakeDiscountStripe.create, "off mints no coupon").toHaveBeenCalledTimes(2);
    expect((await activeDiscounts()).event_pass).toBeNull();

    // The log calls made while the change was written (the trailing argument is the transaction they ride on)...
    expect(logStaffActionMock.mock.calls.map((c) => c.slice(0, 5))).toEqual([
      [actor, "discount_set", "platform", "discount.event_pass", { product: "event_pass", on: true, oldPercent: null, newPercent: 50, oldOn: false, couponId: "co_fake_1" }],
      [actor, "discount_set", "platform", "discount.event_pass", { product: "event_pass", on: true, oldPercent: 50, newPercent: 40, oldOn: true, couponId: "co_fake_2" }],
      [actor, "discount_set", "platform", "discount.event_pass", { product: "event_pass", on: false, oldPercent: 40, newPercent: 40, oldOn: true, couponId: "co_fake_2" }],
    ]);
    // ...and the rows they left, read back through the same reader the admin page will use, newest first.
    const rows = await myChanges("event_pass");
    expect(rows.map((r) => (r.detail as { newPercent: number; on: boolean }).on)).toEqual([false, true, true]);
    expect(rows.map((r) => (r.detail as { newPercent: number }).newPercent)).toEqual([40, 40, 50]);
  });

  it("Pro on with months 3: the PUT carries months through to the stored row, the coupon and the staff log", async () => {
    const res = await put({ discount: { product: "pro", on: true, percent: 35, months: 3 } });
    expect(res.status).toBe(200);
    const stored = ((await json(res)).data?.discounts as Record<string, Record<string, unknown> | null>).pro;
    expect(stored).toMatchObject({ on: true, percent: 35, months: 3, couponId: "co_fake_1" });
    expect(fakeDiscountStripe.createParams()[0]).toMatchObject({ duration: "repeating", duration_in_months: 3 });
    expect((await activeDiscounts()).pro).toEqual({ percent: 35, couponId: "co_fake_1", months: 3 });
    expect(logStaffActionMock.mock.calls.map((c) => c.slice(0, 5))).toEqual([
      [actor, "discount_set", "platform", "discount.pro", { product: "pro", on: true, oldPercent: null, newPercent: 35, oldOn: false, couponId: "co_fake_1", oldMonths: null, newMonths: 3 }],
    ]);
  });

  it("a Stripe failure is a 502, leaves the setting as it was, and logs nothing", async () => {
    await put({ discount: { product: "pro", on: true, percent: 30 } });
    logStaffActionMock.mockClear();
    fakeDiscountStripe.failCreate = new Error("stripe is down");

    const res = await put({ discount: { product: "pro", on: true, percent: 20 } });
    expect(res.status).toBe(502);
    expect((await json(res)).ok).toBe(false);
    expect(logStaffActionMock).not.toHaveBeenCalled();
    expect((await activeDiscounts()).pro).toEqual({ percent: 30, couponId: "co_fake_1", months: 1 });
    expect(await myChanges("pro")).toHaveLength(1);
  });

  it("a failed log write rolls the change back: the setting is as it was and no row is left", async () => {
    // From nothing: a live sale must never exist without its log row.
    failLog = "before";
    const fromNothing = await put({ discount: { product: "pro", on: true, percent: 30 } });
    expect(fromNothing.status).toBe(500);
    expect(logStaffActionMock, "the log write was attempted").toHaveBeenCalledTimes(1);
    expect((await activeDiscounts()).pro).toBeNull();
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from platform_settings where key = 'discount.pro'`;
    expect(n).toBe(0);

    // From a live sale: switching it off does not go through either.
    failLog = false;
    await put({ discount: { product: "pro", on: true, percent: 30 } });
    failLog = "before";
    const off = await put({ discount: { product: "pro", on: false } });
    expect(off.status).toBe(500);
    expect((await activeDiscounts()).pro).toEqual({ percent: 30, couponId: "co_fake_2", months: 1 });
    expect(await myChanges("pro")).toHaveLength(1);
  });

  it("a failure after the log row was written rolls that row back too: it rides the change's own transaction", async () => {
    failLog = "after";
    const res = await put({ discount: { product: "pro", on: true, percent: 30 } });
    expect(res.status).toBe(500);
    expect(logStaffActionMock, "the log row WAS written before the failure").toHaveBeenCalledTimes(1);
    expect((await activeDiscounts()).pro).toBeNull();
    expect(await myChanges("pro"), "a change that did not happen leaves no log row").toHaveLength(0);
  });

  it("an off on an already-off product is a 200 that logs nothing; an off with nothing stored is a 409 that logs nothing", async () => {
    await put({ discount: { product: "event_pass", on: true, percent: 50 } });
    await put({ discount: { product: "event_pass", on: false } });
    expect(logStaffActionMock).toHaveBeenCalledTimes(2);

    const again = await put({ discount: { product: "event_pass", on: false } });
    expect(again.status).toBe(200);
    const nothing = await put({ discount: { product: "pro", on: false } });
    expect(nothing.status).toBe(409);
    expect(logStaffActionMock, "neither writes a log row").toHaveBeenCalledTimes(2);
    expect(await myChanges("event_pass")).toHaveLength(2);
    expect(await myChanges("pro")).toHaveLength(0);
  });

  it("the fee arm and the discount arm do not disturb each other", async () => {
    await put({ discount: { product: "stream_credit_packs", on: true, percent: 25 } });
    platformFeeDefaultMock.mockResolvedValue(9);
    const res = await put({ platform_fee_percent: 9 });
    expect(await json(res)).toEqual({ ok: true, data: { platform_fee_percent: 9 } });
    expect((await activeDiscounts()).stream_credit_packs).toMatchObject({ percent: 25 });
    expect(fakeDiscountStripe.create).toHaveBeenCalledTimes(1);
  });
});
