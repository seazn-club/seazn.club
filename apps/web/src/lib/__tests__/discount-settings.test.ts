// The three `discount.*` sale switches in platform_settings (discount switch, Task 1). Real Postgres for the rows
// (skipped without DATABASE_URL, as platform-settings.test.ts); Stripe and the Redis cache are fakes, so the cache
// invalidation is observable without a Redis and no call reaches Stripe.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { sql } from "@/lib/db";
import { logStaffAction } from "@/lib/admin";
import stripePlans from "@/config/stripe-plans.json";
import { STREAM_CREDIT_PACKS } from "@/lib/stream-credit-packs";
import { DISCOUNT_PRODUCTS, type DiscountProduct } from "@/lib/discount-products";
import { fakeDiscountCache, fakeDiscountStripe, lockDiscountRows } from "@/lib/__tests__/_discount-test-kit";

vi.mock("@/lib/stripe", async () => {
  const { fakeDiscountStripe: fake } = await import("@/lib/__tests__/_discount-test-kit");
  return { getStripe: () => fake.stripe };
});
vi.mock("@/lib/cache", async (importOriginal) => {
  const { fakeDiscountCache: fake } = await import("@/lib/__tests__/_discount-test-kit");
  return { ...(await importOriginal<typeof import("@/lib/cache")>()), ...fake.module() };
});

import {
  __discountsCacheKeyForTests,
  activeDiscounts,
  decodeDiscount,
  readDiscounts,
  recentDiscountChanges,
  setDiscount,
} from "@/lib/discount-settings";

const HAS_DB = !!process.env.DATABASE_URL;

const PRO = stripePlans.plans.find((p) => p.key === "pro")!;
const ALL_KEYS = [
  ...STREAM_CREDIT_PACKS.map((p) => p.lookupKey),
  PRO.prices.monthly.lookup_key,
  PRO.prices.annual.lookup_key,
  stripePlans.passes.find((p) => p.key === "event_pass")!.price.lookup_key,
];

const valid = {
  percent: 50,
  on: true,
  couponId: "co_x",
  changedAt: "2026-12-14T10:00:00.000Z",
  changedBy: "11111111-1111-1111-1111-111111111111",
};

describe("decodeDiscount", () => {
  // Each row is a value postgres.js can hand back from the jsonb column. Anything but a fully valid object must read as
  // null (= OFF), never as a free product, a string percent or a crash.
  const rows: { name: string; value: unknown; ok: boolean }[] = [
    { name: "a valid on row", value: valid, ok: true },
    { name: "a valid off row (the kept percent and coupon)", value: { ...valid, on: false }, ok: true },
    { name: "the lowest percent, 5", value: { ...valid, percent: 5 }, ok: true },
    { name: "the highest percent, 90", value: { ...valid, percent: 90 }, ok: true },
    { name: "a Pro row with months 3", value: { ...valid, months: 3 }, ok: true },
    { name: "months 13 (past the band)", value: { ...valid, months: 13 }, ok: false },
    { name: "a row marked couponMissingAt (the coupon was deleted in Stripe)", value: { ...valid, couponMissingAt: "2026-12-14T11:00:00.000Z" }, ok: true },
    { name: "couponMissingAt that is not a string", value: { ...valid, couponMissingAt: 5 }, ok: false },
    { name: "jsonb null", value: null, ok: false },
    { name: "jsonb false", value: false, ok: false },
    { name: "an empty string", value: "", ok: false },
    { name: 'the string "50"', value: "50", ok: false },
    { name: "an array", value: [], ok: false },
    { name: "an empty object", value: {}, ok: false },
    { name: "percent 0", value: { ...valid, percent: 0 }, ok: false },
    { name: "percent 4", value: { ...valid, percent: 4 }, ok: false },
    { name: "percent 91", value: { ...valid, percent: 91 }, ok: false },
    { name: "percent 100", value: { ...valid, percent: 100 }, ok: false },
    { name: "percent 50.5", value: { ...valid, percent: 50.5 }, ok: false },
    { name: 'percent "50" (a string)', value: { ...valid, percent: "50" }, ok: false },
    { name: "on true with no couponId", value: { ...valid, couponId: undefined }, ok: false },
    { name: "on true with an empty couponId", value: { ...valid, couponId: "" }, ok: false },
    { name: "on as the string \"true\"", value: { ...valid, on: "true" }, ok: false },
    { name: "on missing", value: { ...valid, on: undefined }, ok: false },
    { name: "changedAt missing", value: { ...valid, changedAt: undefined }, ok: false },
    { name: "changedBy missing", value: { ...valid, changedBy: undefined }, ok: false },
  ];

  it("decodes only a fully valid object", () => {
    expect(rows.length).toBeGreaterThanOrEqual(14);
    let checked = 0;
    for (const row of rows) {
      // Through JSON, as the column hands it back: `undefined` members are gone, not null.
      const stored = JSON.parse(JSON.stringify(row.value ?? null)) as unknown;
      const decoded = decodeDiscount(stored);
      if (row.ok) expect(decoded, row.name).toEqual(stored);
      else expect(decoded, row.name).toBeNull();
      checked += 1;
    }
    expect(checked).toBe(rows.length);
    expect(rows.filter((r) => r.ok).length).toBe(6);
  });

  it("returns a copy of the five fields, never the stored object with stray members", () => {
    expect(decodeDiscount({ ...valid, extra: "x" })).toEqual(valid);
  });

  it("a legacy row without months decodes as it is stored, with no months member added", () => {
    const decoded = decodeDiscount(valid);
    expect(decoded).toEqual(valid);
    expect("months" in (decoded as object)).toBe(false);
  });
});

describe("cache key", () => {
  it("is namespaced by DB_SCHEMA, read at call time", () => {
    const prev = process.env.DB_SCHEMA;
    try {
      delete process.env.DB_SCHEMA;
      expect(__discountsCacheKeyForTests()).toBe("platform:discounts:v1:seazn_club");
      process.env.DB_SCHEMA = "seazn_other";
      expect(__discountsCacheKeyForTests()).toBe("platform:discounts:v1:seazn_other");
    } finally {
      if (prev === undefined) delete process.env.DB_SCHEMA;
      else process.env.DB_SCHEMA = prev;
    }
  });
});

describe.skipIf(!HAS_DB)("discount settings (database)", () => {
  let releaseLock: () => Promise<void>;
  let actor: string;

  beforeAll(async () => {
    releaseLock = await lockDiscountRows();
  });

  beforeEach(async () => {
    await sql`delete from platform_settings where key like 'discount.%'`;
    fakeDiscountCache.reset();
    fakeDiscountStripe.reset(ALL_KEYS);
    // A fresh staff user for every test. The staff log is a hash chain (V111): deleting rows from it, by target OR by actor, breaks the
    // chain on a database that keeps them, so this suite deletes none and never deletes the user the rows point at. Isolation comes from
    // the actor instead: a test judges only the log rows its own actor wrote.
    const [{ id }] = await sql<{ id: string }[]>`
      insert into users (email, display_name, email_verified)
      values (${`discount-admin-${randomUUID()}@test.local`}, 'Discount Admin', true)
      returning id`;
    actor = id;
  });

  afterEach(async () => {
    await sql`delete from platform_settings where key like 'discount.%'`;
  });

  afterAll(async () => {
    await sql`delete from platform_settings where key like 'discount.%'`;
    await releaseLock();
    const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
    const client = globalForDb._sql;
    globalForDb._sql = undefined;
    await client?.end();
  });

  const rawRow = async (product: DiscountProduct) => {
    const rows = await sql<{ value: unknown; updated_at: Date; updated_by: string | null }[]>`
      select value, updated_at, updated_by from platform_settings where key = ${`discount.${product}`}`;
    return JSON.stringify(rows);
  };

  it("with no rows, every product is off", async () => {
    // The empty case first: nothing stored answers "off" for all three, and reports all three.
    const all = await readDiscounts();
    expect(Object.keys(all).sort()).toEqual([...DISCOUNT_PRODUCTS].sort());
    expect(Object.values(all).every((v) => v === null)).toBe(true);
    expect(await activeDiscounts()).toEqual({ stream_credit_packs: null, pro: null, event_pass: null });
  });

  it("on at 50 stores the coupon; a new percent mints a different coupon and leaves the old one; off mints none", async () => {
    const first = await setDiscount({ product: "event_pass", on: true, percent: 50, actorId: actor });
    expect(first.before).toBeNull();
    expect(first.after).toMatchObject({ percent: 50, on: true, couponId: "co_fake_1", changedBy: actor });
    expect(new Date(first.after.changedAt).toISOString()).toBe(first.after.changedAt);
    expect((await activeDiscounts()).event_pass).toEqual({ percent: 50, couponId: "co_fake_1" });
    expect(fakeDiscountStripe.createParams()[0]).toMatchObject({ percent_off: 50, duration: "once" });

    // A different product, to prove the next two writes leave it alone.
    await setDiscount({ product: "pro", on: true, percent: 30, actorId: actor });
    const proBefore = await rawRow("pro");
    expect(fakeDiscountStripe.create).toHaveBeenCalledTimes(2);

    const second = await setDiscount({ product: "event_pass", on: true, percent: 40, actorId: actor });
    expect(second.before).toMatchObject({ percent: 50, couponId: "co_fake_1", on: true });
    expect(second.after.couponId).toBe("co_fake_3");
    expect(second.after.couponId).not.toBe(first.after.couponId);
    expect((await activeDiscounts()).event_pass).toEqual({ percent: 40, couponId: "co_fake_3" });
    expect(fakeDiscountStripe.create).toHaveBeenCalledTimes(3);
    expect(fakeDiscountStripe.update).not.toHaveBeenCalled();
    expect(fakeDiscountStripe.del).not.toHaveBeenCalled();

    const off = await setDiscount({ product: "event_pass", on: false, actorId: actor });
    expect(off.before).toMatchObject({ on: true, percent: 40 });
    // Off keeps the last percent and coupon, and flips the one flag.
    expect(off.after).toMatchObject({ on: false, percent: 40, couponId: "co_fake_3" });
    expect((await activeDiscounts()).event_pass).toBeNull();
    expect(fakeDiscountStripe.create, "off creates no coupon").toHaveBeenCalledTimes(3);
    expect(fakeDiscountStripe.del).not.toHaveBeenCalled();
    expect(await rawRow("pro"), "the other products are untouched").toBe(proBefore);
    expect((await activeDiscounts()).pro).toEqual({ percent: 30, couponId: "co_fake_2", months: 1 });
    expect((await activeDiscounts()).stream_credit_packs).toBeNull();
  });

  it("on again after off mints a fresh coupon; off ignores a percent it is handed", async () => {
    await setDiscount({ product: "stream_credit_packs", on: true, percent: 20, actorId: actor });
    const off = await setDiscount({ product: "stream_credit_packs", on: false, percent: 4, actorId: actor });
    expect(off.after.percent, "a bad percent on an off is ignored, not stored").toBe(20);
    const again = await setDiscount({ product: "stream_credit_packs", on: true, percent: 20, actorId: actor });
    expect(again.after.couponId).toBe("co_fake_2");
    expect((await activeDiscounts()).stream_credit_packs).toEqual({ percent: 20, couponId: "co_fake_2" });
  });

  it("off on an already-off product changes nothing; off with nothing stored is refused", async () => {
    await expect(setDiscount({ product: "pro", on: false, actorId: actor })).rejects.toMatchObject({ status: 409 });
    expect(await rawRow("pro"), "a refused off writes no row").toBe("[]");

    await setDiscount({ product: "pro", on: true, percent: 30, actorId: actor });
    await setDiscount({ product: "pro", on: false, actorId: actor });
    const afterFirstOff = await rawRow("pro");
    const second = await setDiscount({ product: "pro", on: false, actorId: actor });
    expect(second.after.on).toBe(false);
    expect(await rawRow("pro"), "the second off rewrites nothing").toBe(afterFirstOff);
    expect(fakeDiscountStripe.create).toHaveBeenCalledTimes(1);
  });

  it("a Stripe failure leaves the stored row byte-equal, and never leaves an on row without a coupon", async () => {
    // From an existing row.
    await setDiscount({ product: "event_pass", on: true, percent: 50, actorId: actor });
    const before = await rawRow("event_pass");
    fakeDiscountStripe.failCreate = new Error("stripe said no");
    await expect(setDiscount({ product: "event_pass", on: true, percent: 40, actorId: actor })).rejects.toMatchObject({ status: 502 });
    expect(await rawRow("event_pass")).toBe(before);
    expect((await readDiscounts()).event_pass).toMatchObject({ percent: 50, couponId: "co_fake_1", on: true });

    // From no row at all: nothing is written, so nothing can be "on" with a missing coupon.
    await expect(setDiscount({ product: "pro", on: true, percent: 40, actorId: actor })).rejects.toMatchObject({ status: 502 });
    expect(await rawRow("pro")).toBe("[]");
    expect((await activeDiscounts()).pro).toBeNull();

    // A price missing from the account is the same refusal, before the create.
    fakeDiscountStripe.reset(ALL_KEYS);
    fakeDiscountStripe.products.delete(STREAM_CREDIT_PACKS[1].lookupKey);
    await expect(setDiscount({ product: "stream_credit_packs", on: true, percent: 40, actorId: actor })).rejects.toMatchObject({ status: 502 });
    expect(await rawRow("stream_credit_packs")).toBe("[]");
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
  });

  it("refuses a percent outside the band with a 422 and no Stripe call", async () => {
    for (const percent of [4, 91, 0, 100, 50.5]) {
      await expect(setDiscount({ product: "event_pass", on: true, percent, actorId: actor }), `percent ${percent}`).rejects.toMatchObject({ status: 422 });
    }
    await expect(setDiscount({ product: "event_pass", on: true, actorId: actor }), "no percent at all").rejects.toMatchObject({ status: 422 });
    expect(fakeDiscountStripe.list).not.toHaveBeenCalled();
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
    expect(await rawRow("event_pass")).toBe("[]");
  });

  it("a legacy Pro row (stored before months existed) is on for one month", async () => {
    // Review Focus 5: the row the live database already holds has no `months`; it must keep selling a one-month sale.
    await sql`insert into platform_settings (key, value) values ('discount.pro', ${sql.json({ ...valid, couponId: "co_legacy" })})`;
    expect((await readDiscounts()).pro).toEqual({ ...valid, couponId: "co_legacy" });
    expect((await activeDiscounts()).pro).toEqual({ percent: 50, couponId: "co_legacy", months: 1 });
  });

  it("switching a sale whose coupon was deleted ON again writes a fresh row without the marker, and it is quoted again under the new coupon", async () => {
    await sql`insert into platform_settings (key, value) values ('discount.event_pass', ${sql.json({ ...valid, couponId: "co_deleted", couponMissingAt: "2026-12-14T11:00:00.000Z" })})`;
    expect((await activeDiscounts()).event_pass, "PREMISE: the marked sale reads as off").toBeNull();
    const again = await setDiscount({ product: "event_pass", on: true, percent: 50, actorId: actor });
    expect("couponMissingAt" in again.after).toBe(false);
    expect(await rawRow("event_pass")).not.toContain("couponMissingAt");
    expect((await activeDiscounts()).event_pass).toEqual({ percent: 50, couponId: "co_fake_1" });
  });

  it("Pro on for 3 months stores months and mints a repeating 3-month coupon; a new length is a new coupon; off keeps the months", async () => {
    const first = await setDiscount({ product: "pro", on: true, percent: 35, months: 3, actorId: actor });
    expect(first.after).toMatchObject({ percent: 35, on: true, months: 3, couponId: "co_fake_1" });
    expect(fakeDiscountStripe.createParams()[0]).toMatchObject({ percent_off: 35, duration: "repeating", duration_in_months: 3 });
    expect((await activeDiscounts()).pro).toEqual({ percent: 35, couponId: "co_fake_1", months: 3 });

    // The same percent at a different length: Stripe coupons are immutable, so this is a second coupon.
    const second = await setDiscount({ product: "pro", on: true, percent: 35, months: 4, actorId: actor });
    expect(second.before).toMatchObject({ months: 3, couponId: "co_fake_1" });
    expect(second.after).toMatchObject({ months: 4, couponId: "co_fake_2" });
    expect(fakeDiscountStripe.create).toHaveBeenCalledTimes(2);
    expect(fakeDiscountStripe.createParams()[1]).toMatchObject({ duration: "repeating", duration_in_months: 4 });

    const off = await setDiscount({ product: "pro", on: false, actorId: actor });
    expect(off.after).toMatchObject({ on: false, percent: 35, months: 4, couponId: "co_fake_2" });
    expect(fakeDiscountStripe.create, "off mints nothing").toHaveBeenCalledTimes(2);
    expect((await readDiscounts()).pro).toMatchObject({ on: false, months: 4 });
  });

  it("Pro on with no months stores the default, one month", async () => {
    const res = await setDiscount({ product: "pro", on: true, percent: 30, actorId: actor });
    expect(res.after.months).toBe(1);
    expect(fakeDiscountStripe.createParams()[0]).toMatchObject({ duration: "repeating", duration_in_months: 1 });
  });

  it("months on another product is a 422 before any Stripe call, and writes nothing", async () => {
    await expect(setDiscount({ product: "event_pass", on: true, percent: 50, months: 3, actorId: actor })).rejects.toMatchObject({ status: 422 });
    expect(fakeDiscountStripe.list).not.toHaveBeenCalled();
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
    expect(await rawRow("event_pass")).toBe("[]");
  });

  it("the staff log carries a Pro change's old and new months", async () => {
    const [{ email }] = await sql<{ email: string }[]>`select email from users where id = ${actor}`;
    await setDiscount({ product: "pro", on: true, percent: 35, months: 3, actorId: actor });
    await setDiscount({ product: "pro", on: true, percent: 35, months: 4, actorId: actor });
    const mine = (await recentDiscountChanges("pro", 50)).filter((r) => r.actorEmail === email).map((r) => r.detail);
    expect(mine).toEqual([
      { product: "pro", on: true, oldPercent: 35, newPercent: 35, oldOn: true, couponId: "co_fake_2", oldMonths: 3, newMonths: 4 },
      { product: "pro", on: true, oldPercent: null, newPercent: 35, oldOn: false, couponId: "co_fake_1", oldMonths: null, newMonths: 3 },
    ]);
  });

  it("refuses a product outside the list, so no stray platform_settings key can be written", async () => {
    await expect(setDiscount({ product: "credits_10" as never, on: true, percent: 50, actorId: actor })).rejects.toMatchObject({ status: 422 });
    expect(fakeDiscountStripe.create).not.toHaveBeenCalled();
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from platform_settings where key like 'discount.%'`;
    expect(n).toBe(0);
  });

  it("serves a warm read from the cache and a write invalidates it", async () => {
    const key = __discountsCacheKeyForTests();
    expect((await readDiscounts()).event_pass).toBeNull();
    expect(fakeDiscountCache.has(key), "the read warmed the cache").toBe(true);

    // A row written behind the cache's back is NOT seen: proof the warm entry is what is being served.
    await sql`insert into platform_settings (key, value) values ('discount.event_pass', ${sql.json({ ...valid, couponId: "co_behind" })})`;
    expect((await readDiscounts()).event_pass, "served from the warm cache").toBeNull();

    // A write through setDiscount deletes the key, so the next read is fresh.
    await setDiscount({ product: "event_pass", on: true, percent: 40, actorId: actor });
    expect(fakeDiscountCache.log.some((e) => e.op === "del" && e.key === key)).toBe(true);
    expect((await readDiscounts()).event_pass).toMatchObject({ percent: 40, on: true, couponId: "co_fake_1" });
  });

  it("reads a hand-written corrupt row as OFF, from the database and from the cache", async () => {
    await sql`insert into platform_settings (key, value) values
      ('discount.event_pass', ${sql.json({ percent: 100, on: true, couponId: "co_x" } as never)}),
      ('discount.pro', 'false'::jsonb),
      ('discount.stream_credit_packs', ${sql.json({ ...valid, couponId: "" })})`;
    const all = await readDiscounts();
    expect(Object.values(all).every((v) => v === null)).toBe(true);
    expect(await activeDiscounts()).toEqual({ stream_credit_packs: null, pro: null, event_pass: null });

    // A poisoned cache entry (an older build, another process) is decoded again on the way out.
    fakeDiscountCache.seed(__discountsCacheKeyForTests(), {
      stream_credit_packs: null,
      pro: { ...valid, percent: 100 },
      event_pass: { ...valid, couponId: "" },
    });
    expect(await activeDiscounts()).toEqual({ stream_credit_packs: null, pro: null, event_pass: null });
  });

  it("two parallel writes on one product both resolve and both coupons exist", async () => {
    const [a, b] = await Promise.all([
      setDiscount({ product: "event_pass", on: true, percent: 50, actorId: actor }),
      setDiscount({ product: "event_pass", on: true, percent: 40, actorId: actor }),
    ]);
    const created = new Set([a.after.couponId, b.after.couponId]);
    expect(created.size).toBe(2);
    // Serialised on the product's lock, so exactly one writer found nothing and the other found that writer's row.
    const [first, second] = a.before === null ? [a, b] : [b, a];
    expect(first.before).toBeNull();
    expect(second.before).toEqual(first.after);
    expect(fakeDiscountStripe.create).toHaveBeenCalledTimes(2);
    const stored = (await readDiscounts()).event_pass;
    expect(stored?.on).toBe(true);
    expect(created.has(stored!.couponId), "the row holds one of the two coupon ids").toBe(true);
    expect(stored!.percent).toBe(stored!.couponId === a.after.couponId ? 50 : 40);
  });

  it("holds the product's lock while it reads and writes: a write waits for a holder and then completes", async () => {
    // Two first-ever writers both read null under `select ... for update` (no row, nothing to lock), and a Promise.all race
    // cannot show a lock exists (the pool may simply run them one by one). So hold the lock from a second transaction,
    // start the write, and look for it waiting in pg_locks. A write that never asks for the lock finishes instead.
    for (const product of DISCOUNT_PRODUCTS) {
      fakeDiscountStripe.reset(ALL_KEYS);
      let release!: () => void;
      const released = new Promise<void>((r) => (release = r));
      let taken!: () => void;
      const isTaken = new Promise<void>((r) => (taken = r));
      const holder = sql.begin(async (tx) => {
        await tx`select pg_advisory_xact_lock(hashtext(${"discount:" + product}))`;
        taken();
        await released;
      });
      await isTaken;

      let done = false;
      const running = setDiscount({ product, on: true, percent: 50, actorId: actor }).finally(() => (done = true));
      let waiting = false;
      for (let i = 0; i < 400 && !done && !waiting; i++) {
        const [{ n }] = await sql<{ n: number }[]>`
          select count(*)::int as n from pg_locks
          where locktype = 'advisory' and not granted and objid = hashtext(${"discount:" + product})::oid`;
        waiting = n > 0;
        if (!waiting) await new Promise((r) => setTimeout(r, 25));
      }
      const finishedWhileHeld = done;
      release();
      await holder;
      const written = await running;
      expect(waiting, `${product}: the write must be seen waiting for the product's lock`).toBe(true);
      expect(finishedWhileHeld, `${product}: the write must not finish while the lock is held`).toBe(false);
      expect(written.after).toMatchObject({ on: true, percent: 50 });
      await sql`delete from platform_settings where key = ${"discount." + product}`;
    }
  });

  it("writes one discount_set log row per change, in the same write, and none for a change that wrote nothing", async () => {
    const mine = async () =>
      (await recentDiscountChanges("event_pass", 50)).filter((r) => r.actorEmail === email).map((r) => r.detail);
    const [{ email }] = await sql<{ email: string }[]>`select email from users where id = ${actor}`;
    expect(await mine()).toEqual([]);

    await setDiscount({ product: "event_pass", on: true, percent: 50, actorId: actor });
    await setDiscount({ product: "event_pass", on: true, percent: 40, actorId: actor });
    await setDiscount({ product: "event_pass", on: false, actorId: actor });
    const afterThree = await mine();
    expect(afterThree).toEqual([
      { product: "event_pass", on: false, oldPercent: 40, newPercent: 40, oldOn: true, couponId: "co_fake_2" },
      { product: "event_pass", on: true, oldPercent: 50, newPercent: 40, oldOn: true, couponId: "co_fake_2" },
      { product: "event_pass", on: true, oldPercent: null, newPercent: 50, oldOn: false, couponId: "co_fake_1" },
    ]);

    // The no-op off, and the refused off, write no row.
    await setDiscount({ product: "event_pass", on: false, actorId: actor });
    await expect(setDiscount({ product: "pro", on: false, actorId: actor })).rejects.toMatchObject({ status: 409 });
    expect(await mine()).toEqual(afterThree);
    // Judged by this test's own actor, like `mine`: the log keeps every earlier test's and run's rows for these targets.
    expect((await recentDiscountChanges("pro", 50)).filter((r) => r.actorEmail === email)).toEqual([]);
  });

  it("lists the last changes for one product newest first, from the staff log", async () => {
    const [{ email }] = await sql<{ email: string }[]>`select email from users where id = ${actor}`;
    // Only this suite's own rows are judged: a log that has accumulated other runs' rows for these targets must not move
    // an assertion. (Anything newer than the rows written below could only be from a concurrent writer, and the suite
    // holds the discount lock.)
    const mine = async (product: DiscountProduct, limit?: number) =>
      (await recentDiscountChanges(product, limit)).filter((r) => r.actorEmail === email);
    const ns = (rows: { detail: unknown }[]) => rows.map((r) => (r.detail as { n: number }).n);

    // Empty case first.
    expect(await mine("event_pass", 50)).toEqual([]);

    for (const n of [1, 2, 3, 4]) {
      await logStaffAction(actor, "discount_set", "platform", "discount.event_pass", { product: "event_pass", n });
    }
    await logStaffAction(actor, "discount_set", "platform", "discount.pro", { product: "pro", n: 99 });
    await logStaffAction(actor, "platform_fee_default_set", "platform", "discount.event_pass", { n: 100 });

    const three = await recentDiscountChanges("event_pass");
    expect(ns(three)).toEqual([4, 3, 2]);
    expect(three[0].actorEmail).toBe(email);
    expect(new Date(three[0].at).toISOString()).toBe(three[0].at);
    expect(three[0].at >= three[1].at).toBe(true);

    expect(ns(await recentDiscountChanges("event_pass", 10)).slice(0, 4)).toEqual([4, 3, 2, 1]);
    expect(ns(await mine("pro", 50))).toEqual([99]);
    expect(await mine("stream_credit_packs", 50)).toEqual([]);
  });

  it("clamps the limit to 1-50, truncates it, and falls back to 3 when it is not a number", async () => {
    // 52 rows in one statement (one created_at: the order inside it is the chain sequence).
    await sql`
      insert into staff_audit_log (actor_id, action, target_type, target_id, detail)
      select ${actor}, 'discount_set', 'platform', 'discount.stream_credit_packs', jsonb_build_object('n', g)
      from generate_series(1, 52) g`;
    const ns = (rows: { detail: unknown }[]) => rows.map((r) => (r.detail as { n: number }).n);
    const cases: { limit: number; want: number; why: string }[] = [
      { limit: 3, want: 3, why: "as asked" },
      { limit: 0, want: 1, why: "0 clamps up to 1" },
      { limit: -5, want: 1, why: "negative clamps up to 1" },
      { limit: 2.9, want: 2, why: "a fraction truncates" },
      { limit: 1000, want: 50, why: "a large limit clamps down to 50" },
      { limit: 51, want: 50, why: "51 clamps down to 50" },
      { limit: Number.NaN, want: 3, why: "NaN falls back to 3" },
      { limit: Number.POSITIVE_INFINITY, want: 3, why: "Infinity falls back to 3" },
    ];
    let checked = 0;
    for (const c of cases) {
      const rows = await recentDiscountChanges("stream_credit_packs", c.limit);
      expect(rows.length, `limit ${c.limit}: ${c.why}`).toBe(c.want);
      // Newest first throughout: 52 down.
      expect(ns(rows), `limit ${c.limit}`).toEqual(Array.from({ length: c.want }, (_, i) => 52 - i));
      checked += 1;
    }
    expect(checked).toBe(8);
  });
});
