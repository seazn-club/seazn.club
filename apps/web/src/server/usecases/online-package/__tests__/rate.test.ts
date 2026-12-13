// The rate an Online Chess package is priced at (plan limits PR 4, task D4; owner ruling 2026-12-13): online chess costs 2 credits per 16
// players, 4 with the Fair-play camera, read from the catalogue (`plan_entitlements` `online_chess.credits_per_16`); a package keeps the
// rate it was bought at (`division_online_packages.credits_per_16`; the rows that existed before read 1); any paid change re-prices at the
// catalogue rate and writes it; size 256 is off sale. REAL doors against a REAL database (skipped without DATABASE_URL): the quote door, the
// pay door, the create door and the plan rows. The packages of the OLD rate are seeded the way the app version before the deploy left them
// (the real ledger writer, then the row), because no door of today can write one.
//
// Where the expected numbers come from - never from the leaf, quote.ts or pay.ts:
//   * the credits per size are the rig's typed tables (`gcPrice`), one per rate, from the owner's ruling ("16→2/4, 32→4/8, 64→8/16, 128→16/32");
//   * the sizes on sale are 16, 32, 64 and 128, typed here; 256 is off sale;
//   * what a change owes is the typed new price less what the package paid (the typed old price); nothing is derived from `packagePrice`.
//
// single-sport: Online Chess is boardgame only (online-play.ts `supportsOnlinePlay`).
//
// Mutant table (each run once by hand):
//   M1 `assertBooks` values a row at the catalogue rate         -> "assertBooks values a package at its OWN rate"
//   M2 the quote prices the package's own size at the catalogue  -> "an untouched package bought at the old rate"
//   M3 the pay door's update does not write the new rate         -> "16 at the old rate resized to 32", "every size on sale x cameras"
//   M4 the unread-rate guard dropped (a rate below 1 prices 0)   -> "an unread catalogue rate"
//   M5 `not_on_sale` dropped from the quote                       -> "size 256 is off sale"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/posthog-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/posthog-server")>();
  return { ...actual, isServerFeatureEnabled: vi.fn(async () => false) };
});

import { sql, type Tx } from "@/lib/db";
import { getLimit, invalidateOrgEntitlements } from "@/lib/entitlements";
import type { OnlineSize } from "@/lib/online-chess-package";
import { forgetOnlineChessFlagCache } from "@/server/usecases/external-play/online-chess-flag";
import {
  assertBooks, assertRoundsFit, livePackage, onlinePackageQuote, payOnlinePackage, type PackageQuote,
} from "@/server/usecases/online-package";
import {
  CATALOGUE_RATE, OLD_RATE, balance, buy, backdateOrgLedger, expectBooks, expectCatalogueRate, expectLeafPrices, freeze, gcPrice, liveOf, ocCompetition, ocDivision,
  ocOrg, oldRatePackage, orgLedgerCount, packageLedger, refusal, seedSwiss, type Org,
} from "./_oc-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const ALWAYS = process.env.ONLINE_CHESS_ALWAYS;
const KEY = "online_chess.credits_per_16";
/** The sizes on sale (owner ruling 2026-12-13): 256 came off sale. Typed here, never read from the leaf. */
const ON_SALE: readonly OnlineSize[] = [16, 32, 64, 128];

beforeAll(async () => {
  if (!HAS_DB) return;
  process.env.ONLINE_CHESS_ALWAYS = "1";
  forgetOnlineChessFlagCache();
  expectLeafPrices();
  await expectCatalogueRate();
});
afterAll(async () => {
  if (ALWAYS === undefined) delete process.env.ONLINE_CHESS_ALWAYS;
  else process.env.ONLINE_CHESS_ALWAYS = ALWAYS;
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

const inTx = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => sql.begin(fn) as unknown as Promise<T>;

/** An org holding a bought pack of 200 credits, an online division through the create door; its package is unpaid at the door's default. */
async function rig() {
  const o = await ocOrg();
  await buy(o.orgId, 200);
  const comp = await ocCompetition(o);
  const d = await ocDivision(o, comp);
  return { o, comp, d };
}

const quoteOf = (o: Org, divisionId: string, size: OnlineSize, cameras?: boolean): Promise<PackageQuote> =>
  onlinePackageQuote(o.auth, divisionId, size, cameras);

/** The organiser confirms the total the receipt showed (the route's usecase). */
async function payAt(o: Org, divisionId: string, size: OnlineSize, cameras?: boolean) {
  const shown = await quoteOf(o, divisionId, size, cameras);
  return { shown, result: await payOnlinePackage(o.auth, divisionId, { size, expectedOwed: shown.owed, ...(cameras !== undefined ? { cameras } : {}) }) };
}

/** Make the catalogue rate of one org unreadable: an override with this value (null = no figure, which `getLimit` reads as unlimited). */
/** What the package's own ledger took, as a positive number: the debit may split across buckets (the month's included credits first, then
 *  bought ones), so the buckets are not the claim here - the sum and the reason are. */
async function debitedFor(packageId: string): Promise<number> {
  const rows = await packageLedger(packageId);
  expect(rows.every((r) => r.reason === "consume"), "every row of the package's first payment is a consume").toBe(true);
  expect(rows.length, "anti-vacuity: the payment wrote a ledger row").toBeGreaterThan(0);
  return -rows.reduce((n, r) => n + r.delta, 0);
}

async function overrideRate(orgId: string, value: number | null): Promise<void> {
  await sql`
    insert into org_entitlement_overrides (org_id, feature_key, int_value, reason)
    values (${orgId}, ${KEY}, ${value}, 'test - the rate cannot be read')`;
  await invalidateOrgEntitlements(orgId);
}

describe.skipIf(!HAS_DB)("the catalogue rate", () => {
  it("is 2 for community and pro, and a competition with a live Event Pass reads 2, not 0 (the pass has no row of its own and falls through to the plan)", async () => {
    let checked = 0;
    for (const plan of ["pro", "community"] as const) {
      const o = await ocOrg(plan);
      const comp = await ocCompetition(o);
      expect(await getLimit(o.orgId, KEY, comp), `${plan}, no pass`).toBe(CATALOGUE_RATE);
      checked += 1;
      await sql`insert into competition_passes (competition_id, org_id) values (${comp}, ${o.orgId})`;
      await invalidateOrgEntitlements(o.orgId);
      expect(await getLimit(o.orgId, KEY, comp), `${plan}, with a live Event Pass`).toBe(CATALOGUE_RATE);
      checked += 1;
    }
    console.log(`online-package rate: catalogue reads checked=${checked}`);
    expect(checked, "anti-vacuity: both plans read with and without a pass").toBe(4);
  });

  it("a fresh package on a pass competition is quoted at the rate, not at 0 credits", async () => {
    const o = await ocOrg();
    await buy(o.orgId, 20);
    const comp = await ocCompetition(o);
    await sql`insert into competition_passes (competition_id, org_id) values (${comp}, ${o.orgId})`;
    await invalidateOrgEntitlements(o.orgId);
    const d = await ocDivision(o, comp);
    expect(await quoteOf(o, d.id, 16), "16 on a pass competition").toMatchObject({ price: gcPrice(16), owed: gcPrice(16), refusal: null });
    expect(gcPrice(16), "premise: the figure is the ruling's 2 credits per 16 players").toBe(2);
  });
});

describe.skipIf(!HAS_DB)("a package bought today", () => {
  it("every size on sale x cameras is bought at the catalogue rate: the quote says the typed price, the debit takes it, the row stores the rate (checked=8)", async () => {
    let checked = 0;
    for (const size of ON_SALE) {
      for (const cameras of [false, true]) {
        const { o, d } = await rig();
        const want = gcPrice(size, cameras);
        const shown = await quoteOf(o, d.id, size, cameras);
        expect(shown, `${size} cameras ${cameras}: the quote`).toMatchObject({ size, cameras, price: want, owed: want, refusal: null });
        const { result } = await payAt(o, d.id, size, cameras);
        expect(result.applied, `${size} cameras ${cameras}`).toBe(true);
        // The package's own ledger: the debit may split across buckets (this month's included credits go first), so its SUM is the price.
        expect(await debitedFor(result.package.id), `${size} cameras ${cameras}: debited exactly the price`).toBe(want);
        const row = await liveOf(d.id);
        expect(row, `${size} cameras ${cameras}: the row`).toMatchObject({
          size, cameras_paid: cameras, credits_paid: want, credits_refunded: 0, credits_forfeited: 0, credits_per_16: CATALOGUE_RATE,
        });
        expect(await expectBooks(row.id, `${size} cameras ${cameras}`)).toBe(2);
        checked += 1;
      }
    }
    console.log(`online-package rate: size x cameras checked=${checked}`);
    expect(checked, "anti-vacuity: 4 sizes on sale x 2 camera answers").toBe(8);
  });

  it("a fresh 16 with cameras costs 4 credits: twice the catalogue rate of 2", async () => {
    const { o, d } = await rig();
    const { result } = await payAt(o, d.id, 16, true);
    expect(result.quote).toMatchObject({ price: 4, owed: 4 });
    expect(await debitedFor(result.package.id), "the ledger took 4").toBe(4);
  });
});

describe.skipIf(!HAS_DB)("a package bought at the old rate", () => {
  it("an untouched package is valued at what it paid: its own size and camera answer quote that price, owe nothing and cover the division", async () => {
    let checked = 0;
    for (const [size, cameras] of [[16, false], [32, false], [64, true], [128, false]] as const) {
      const { o, d } = await rig();
      await oldRatePackage(o, d.id, size, cameras);
      const paid = gcPrice(size, cameras, OLD_RATE);
      expect(paid, "premise: the old price is not today's").not.toBe(gcPrice(size, cameras));
      // no camera answer: the division's setting (off) at the paid size ...
      const q = await quoteOf(o, d.id, size, cameras ? true : undefined);
      expect(q, `${size} cameras ${cameras}`).toMatchObject({ size, cameras, price: paid, owed: 0, refusal: null, covers: true });
      // ... and the same package asked with the answer it holds
      expect(await quoteOf(o, d.id, size, cameras), `${size} cameras ${cameras}, answered`).toMatchObject({ price: paid, owed: 0 });
      checked += 1;
    }
    console.log(`online-package rate: untouched old-rate packages checked=${checked}`);
    expect(checked).toBe(4);
  });

  it("paying the same size and camera answer again moves nothing and leaves the package at the old rate", async () => {
    const { o, d } = await rig();
    const id = await oldRatePackage(o, d.id, 32, false);
    const rows = await orgLedgerCount(o.orgId);
    const { result } = await payAt(o, d.id, 32, false);
    expect(result.applied).toBe(false);
    expect(await orgLedgerCount(o.orgId), "no ledger row").toBe(rows);
    expect(await liveOf(d.id)).toMatchObject({ id, size: 32, credits_paid: 2, credits_per_16: OLD_RATE });
    expect(await expectBooks(id, "untouched")).toBe(2);
  });

  it("assertBooks values a package at its OWN rate: an old-rate row of 2 credits at 32 passes, and the same credits at the catalogue rate do not", async () => {
    const { o, d } = await rig();
    const id = await oldRatePackage(o, d.id, 32, false);
    const row = (await inTx((tx) => livePackage(tx, d.id)))!;
    expect(row.creditsPer16).toBe(OLD_RATE);
    await expect(inTx((tx) => assertBooks(tx, row)), "the old-rate row passes").resolves.toBeUndefined();
    // the same row claiming today's rate holds 2 credits of value where 32 costs 4: the guard names it
    const err = await refusal(inTx((tx) => assertBooks(tx, { ...row, creditsPer16: CATALOGUE_RATE })));
    expect({ status: err.status, code: err.code }).toEqual({ status: 500, code: "online_package_value_mismatch" });
    expect(id).toBe(row.id);
  });

  it("16 at the old rate resized to 32 owes the new 32 price at the catalogue rate less the 1 credit it paid, and is re-priced", async () => {
    const { o, d } = await rig();
    const id = await oldRatePackage(o, d.id, 16, false);
    const before = (await balance(o.orgId)).total;
    const shown = await quoteOf(o, d.id, 32);
    expect(shown, "typed: 32 costs 4 at the catalogue rate, 1 was paid").toMatchObject({ price: 4, owed: 3 });
    const { result } = await payAt(o, d.id, 32);
    expect(result.applied).toBe(true);
    expect((await balance(o.orgId)).total, "debited the 3 owed").toBe(before - 3);
    expect(await liveOf(d.id)).toMatchObject({ id, size: 32, credits_paid: 4, credits_refunded: 0, credits_per_16: CATALOGUE_RATE });
    expect(await expectBooks(id, "after the resize")).toBe(2);
  });

  it("32 at the old rate moved down to 16 refunds nothing: 16 now costs the 2 it paid, and the package is re-priced", async () => {
    const { o, d } = await rig();
    const id = await oldRatePackage(o, d.id, 32, false);
    const before = (await balance(o.orgId)).total;
    const shown = await quoteOf(o, d.id, 16);
    expect(shown, "typed: 16 costs 2 at the catalogue rate, 2 was paid").toMatchObject({ price: 2, owed: 0, back: null, take: null, shortBy: null });
    const { result } = await payAt(o, d.id, 16);
    expect(result.applied).toBe(true);
    expect((await balance(o.orgId)).total, "nothing debited or returned").toBe(before);
    expect((await packageLedger(id)).filter((r) => r.reason === "refund"), "no refund row").toEqual([]);
    expect(await liveOf(d.id)).toMatchObject({ id, size: 16, credits_paid: 2, credits_refunded: 0, credits_per_16: CATALOGUE_RATE });
    expect(await expectBooks(id, "after the move down")).toBe(2);
  });

  it("64 at the old rate moved down to 16 refunds the 2 it paid beyond the new price of 2 (4 paid), and is re-priced", async () => {
    const { o, d } = await rig();
    const id = await oldRatePackage(o, d.id, 64, false);
    const before = (await balance(o.orgId)).total;
    const shown = await quoteOf(o, d.id, 16);
    expect(shown, "typed: 16 costs 2, 4 was paid").toMatchObject({ price: 2, owed: -2 });
    const { result } = await payAt(o, d.id, 16);
    expect(result.applied).toBe(true);
    expect((await balance(o.orgId)).total, "2 came back").toBe(before + 2);
    expect(await liveOf(d.id)).toMatchObject({ id, size: 16, credits_paid: 4, credits_refunded: 2, credits_per_16: CATALOGUE_RATE });
    expect(await expectBooks(id, "after the refund")).toBe(2);
  });

  it("adding the camera to a 16 at the old rate re-prices the whole package: 4 at the catalogue rate less the 1 paid", async () => {
    const { o, d } = await rig();
    const id = await oldRatePackage(o, d.id, 16, false);
    const shown = await quoteOf(o, d.id, 16, true);
    expect(shown, "typed: 16 with cameras costs 4 now, 1 was paid").toMatchObject({ price: 4, owed: 3, cameras: true });
    await payAt(o, d.id, 16, true);
    expect(await liveOf(d.id)).toMatchObject({ id, size: 16, cameras_paid: true, credits_paid: 4, credits_per_16: CATALOGUE_RATE });
    expect(await expectBooks(id, "after the camera")).toBe(2);
  });
});

describe.skipIf(!HAS_DB)("size 256 is off sale", () => {
  it("is refused for a new purchase: the quote refuses it by name and the pay door debits nothing", async () => {
    const { o, d } = await rig();
    const q = await quoteOf(o, d.id, 256);
    expect(q, "the quote").toMatchObject({ size: 256, refusal: "not_on_sale", take: null, back: null });
    const rows = await orgLedgerCount(o.orgId);
    const err = await refusal(payOnlinePackage(o.auth, d.id, { size: 256, expectedOwed: q.owed }));
    expect({ status: err.status, code: err.code }).toEqual({ status: 409, code: "ONLINE_QUOTE_CHANGED" });
    expect(await orgLedgerCount(o.orgId), "nothing written").toBe(rows);
    expect((await liveOf(d.id)).paid_at, "still unpaid").toBeNull();
  });

  it("an existing package of 256 still reads at what it paid, and moves down at the new rate", async () => {
    // 256 at the old rate: 16 credits without cameras, 32 with.
    const a = await rig();
    const idA = await oldRatePackage(a.o, a.d.id, 256, false);
    expect(await quoteOf(a.o, a.d.id, 256), "its own size").toMatchObject({ size: 256, price: 16, owed: 0, refusal: null, covers: true });
    expect(await expectBooks(idA, "the 256 package")).toBe(2);
    // down to 128: typed 16 at the catalogue rate, 16 paid -> owes nothing
    expect(await quoteOf(a.o, a.d.id, 128), "256 down to 128").toMatchObject({ price: 16, owed: 0 });
    await payAt(a.o, a.d.id, 128);
    expect(await liveOf(a.d.id)).toMatchObject({ size: 128, credits_paid: 16, credits_refunded: 0, credits_per_16: CATALOGUE_RATE });
    expect(await expectBooks(idA, "256 moved to 128")).toBe(2);

    // 256 with cameras paid 32 -> down to 64 without: typed 8, so 24 come back
    const b = await rig();
    const idB = await oldRatePackage(b.o, b.d.id, 256, true);
    const before = (await balance(b.o.orgId)).total;
    expect(await quoteOf(b.o, b.d.id, 64, false), "256 with cameras down to 64 without").toMatchObject({ price: 8, owed: -24 });
    await payAt(b.o, b.d.id, 64, false);
    expect((await balance(b.o.orgId)).total, "24 came back").toBe(before + 24);
    expect(await liveOf(b.d.id)).toMatchObject({ size: 64, cameras_paid: false, credits_paid: 32, credits_refunded: 24, credits_per_16: CATALOGUE_RATE });
    expect(await expectBooks(idB, "256 with cameras moved to 64")).toBe(2);
  });

  // The gate against a NEW 256 is `not_on_sale` in the quote, and the quote is the only judge the pay door asks. A package that is already PAID
  // reads at its own size, but that exemption is for its own size alone: a paid package at a size on sale asking for 256 is a new 256 (a
  // purchase of a size nobody sells), whatever it paid and whichever camera answer it asks. Every size on sale x both camera states it may be
  // paid at x both camera answers asked, each over the real doors, with the stored row and the org's ledger read back after the refusal.
  it("a package PAID at any size on sale cannot move UP to 256: the quote refuses it by name and the pay door is 409 writing nothing; its own size is not refused", async () => {
    let checked = 0;
    for (const size of ON_SALE) {
      for (const paidCameras of [false, true]) {
        const { o, d } = await rig();
        await payAt(o, d.id, size, paidCameras);
        const held = await liveOf(d.id);
        expect(held, `premise: paid at ${size} ${paidCameras ? "with" : "without"} cameras, at the catalogue rate`).toMatchObject({ size, cameras_paid: paidCameras, credits_per_16: CATALOGUE_RATE });
        expect(held.paid_at, "premise: it is paid").not.toBeNull();
        expect(await quoteOf(o, d.id, size, paidCameras), `its own size and camera answer is no refusal (${size})`).toMatchObject({ size, refusal: null, owed: 0 });
        for (const asked of [false, true]) {
          const label = `paid ${size} cameras ${paidCameras} asks 256 cameras ${asked}`;
          const q = await quoteOf(o, d.id, 256, asked);
          expect(q, label).toMatchObject({ size: 256, cameras: asked, refusal: "not_on_sale", take: null, back: null });
          const rows = await orgLedgerCount(o.orgId);
          const err = await refusal(payOnlinePackage(o.auth, d.id, { size: 256, cameras: asked, expectedOwed: q.owed }));
          expect({ status: err.status, code: err.code }, label).toEqual({ status: 409, code: "ONLINE_QUOTE_CHANGED" });
          expect(await orgLedgerCount(o.orgId), `${label}: nothing debited`).toBe(rows);
          expect(await liveOf(d.id), `${label}: the row is as it was`).toEqual(held);
          checked += 1;
        }
      }
    }
    expect(checked, "refusals judged: 4 sizes x 2 paid camera states x 2 asked").toBe(ON_SALE.length * 2 * 2);
  });
});

// The sequence the money rules meet in one life: bought at the old rate out of this month's included credits, the month turns (those credits
// expire), the organiser moves DOWN at the catalogue's rate (an earlier month's included credits are forfeited, never returned), then back UP.
// Expected values are the rulebook's: held = paid - refunded - forfeited, and what a package holds is the price of its size at the rate it
// was last priced at (16 players = 1 unit: at 2 per unit, 16 -> 2 and 32 -> 4; at the old rate 1, 64 -> 4).
describe.skipIf(!HAS_DB)("a package bought at the old rate, through a month turn and two re-prices", () => {
  it("move down forfeits the expired credits and re-prices at 2; moving back up credits what it still holds toward the new price", async () => {
    const { o, d } = await rig();
    const id = await oldRatePackage(o, d.id, 64, false); // 4 credits paid at the rate of 1, out of this month's included credits
    expect(await expectBooks(id, "bought at the old rate"), "both books invariants checked, at the row's rate of 1").toBe(2);
    await backdateOrgLedger(o.orgId); // the month turns: the included credits the package was paid with have expired
    const ledgerBefore = await orgLedgerCount(o.orgId);

    // Down to 16 at the catalogue's 2: 2 credits. It was paid 4, so 2 are due back, and every one of them is an EXPIRED included credit:
    // forfeited (counted, never written), nothing returned.
    const down = await quoteOf(o, d.id, 16);
    expect(down, "16 at the catalogue rate, against 4 paid at the old one").toMatchObject({
      price: 2, creditsPer16: CATALOGUE_RATE, owed: -2, back: { pack: 0, pass: 0, monthly: 0, forfeited: 2, passEnded: 0 }, refusal: null,
    });
    const moved = await payOnlinePackage(o.auth, d.id, { size: 16, expectedOwed: -2, expectedForfeited: 2 });
    expect(moved.applied).toBe(true);
    expect(await liveOf(d.id)).toMatchObject({ size: 16, credits_paid: 4, credits_refunded: 0, credits_forfeited: 2, credits_per_16: CATALOGUE_RATE });
    const lowered = await liveOf(d.id);
    expect(lowered.credits_paid - lowered.credits_refunded - lowered.credits_forfeited, "held = 4 - 0 - 2 = the price of 16 at 2").toBe(2);
    expect(await expectBooks(id, "moved down with a forfeit"), "both books invariants checked, at the new rate").toBe(2);
    expect(await orgLedgerCount(o.orgId), "a forfeit writes no ledger row").toBe(ledgerBefore);

    // Back up to 32 at 2: 4 credits, less the 2 the package holds: 2 are charged (the forfeited ones are not credited again).
    const up = await quoteOf(o, d.id, 32);
    expect(up, "32 at the catalogue rate, against what the 16 holds").toMatchObject({ price: 4, creditsPer16: CATALOGUE_RATE, owed: 2, refusal: null });
    const raised = await payOnlinePackage(o.auth, d.id, { size: 32, expectedOwed: 2 });
    expect(raised.applied).toBe(true);
    expect(await liveOf(d.id)).toMatchObject({ size: 32, credits_paid: 6, credits_refunded: 0, credits_forfeited: 2, credits_per_16: CATALOGUE_RATE });
    const raisedRow = await liveOf(d.id);
    expect(raisedRow.credits_paid - raisedRow.credits_refunded - raisedRow.credits_forfeited, "held = 6 - 0 - 2 = the price of 32 at 2").toBe(4);
    expect(await expectBooks(id, "moved back up"), "both books invariants checked").toBe(2);
  });
});

describe.skipIf(!HAS_DB)("a package of 256 holds the rounds it was bought with", () => {
  it("10 Swiss rounds are still covered and accepted on a stored 256 (its own size includes them); 11 are above any size, and 10 on a 128 is too", async () => {
    const a = await rig();
    await oldRatePackage(a.o, a.d.id, 256, false);
    await seedSwiss(a.o.orgId, a.d.id, 10);
    // The read the receipt and the open-round gate make: judged at the row's own size, so 10 rounds are not "above the most any size sells".
    expect(await quoteOf(a.o, a.d.id, 256), "a 256 row with 10 rounds").toMatchObject({ size: 256, rounds: 10, refusal: null, covers: true });
    const row = (await livePackage(sql, a.d.id))!;
    expect(() => assertRoundsFit(10, row), "the stage door accepts what the row includes").not.toThrow();
    expect(() => assertRoundsFit(11, row), "11 is above every size").toThrowError(expect.objectContaining({ code: "ONLINE_ROUNDS_ABOVE_MAX" }));
    // A 128 row (the largest on sale) includes 9: 10 is above the most any size on sale includes.
    const b = await rig();
    await oldRatePackage(b.o, b.d.id, 128, false);
    await seedSwiss(b.o.orgId, b.d.id, 10);
    expect(await quoteOf(b.o, b.d.id, 128), "a 128 row with 10 rounds").toMatchObject({ rounds: 10, refusal: "rounds_above_max", covers: false });
    const rowB = (await livePackage(sql, b.d.id))!;
    expect(() => assertRoundsFit(10, rowB)).toThrowError(expect.objectContaining({ code: "ONLINE_ROUNDS_ABOVE_MAX" }));
  });
});

describe.skipIf(!HAS_DB)("an unread catalogue rate", () => {
  it("refuses a purchase by name and debits nothing: a rate of 0, no figure (unlimited), a figure above the ceiling of 100", async () => {
    let checked = 0;
    for (const value of [0, null, 101] as const) {
      const { o, d } = await rig();
      await overrideRate(o.orgId, value);
      const rows = await orgLedgerCount(o.orgId);
      const total = (await balance(o.orgId)).total;
      const q = await refusal(onlinePackageQuote(o.auth, d.id, 16));
      expect({ value, status: q.status, code: q.code }, "the quote door").toEqual({ value, status: 500, code: "online_price_unread" });
      const p = await refusal(payOnlinePackage(o.auth, d.id, { size: 16, expectedOwed: 2 }));
      expect({ value, status: p.status, code: p.code }, "the pay door").toEqual({ value, status: 500, code: "online_price_unread" });
      expect(await orgLedgerCount(o.orgId), `${value}: no ledger row`).toBe(rows);
      expect((await balance(o.orgId)).total, `${value}: the balance is whole`).toBe(total);
      expect((await liveOf(d.id)).paid_at, `${value}: still unpaid`).toBeNull();
      checked += 1;
    }
    console.log(`online-package rate: unread rates checked=${checked}`);
    expect(checked, "anti-vacuity: all three unreadable figures were driven").toBe(3);
  });

  it("refuses only what must be priced at it: an untouched old-rate package still quotes its own size and a same-size press still moves nothing", async () => {
    const { o, d } = await rig();
    const id = await oldRatePackage(o, d.id, 32, false);
    await overrideRate(o.orgId, 0);
    expect(await quoteOf(o, d.id, 32), "its own size at what it paid").toMatchObject({ price: 2, owed: 0, covers: true });
    const { result } = await payAt(o, d.id, 32);
    expect(result.applied).toBe(false);
    // ... while a change that needs the catalogue price is refused by name, nothing moved
    const rows = await orgLedgerCount(o.orgId);
    const err = await refusal(onlinePackageQuote(o.auth, d.id, 64));
    expect({ status: err.status, code: err.code }).toEqual({ status: 500, code: "online_price_unread" });
    expect(await orgLedgerCount(o.orgId)).toBe(rows);
    expect(await liveOf(d.id)).toMatchObject({ id, size: 32, credits_paid: 2, credits_per_16: OLD_RATE });
  });

  it("a FROZEN package answers `frozen`, never a 500, while a move down on an unfrozen one is still refused by name", async () => {
    const frozen = await rig();
    const frozenId = await oldRatePackage(frozen.o, frozen.d.id, 32, false);
    await freeze(frozenId);
    await overrideRate(frozen.o.orgId, 0);
    let checked = 0;
    for (const [size, cameras] of [[32, undefined], [64, undefined], [16, undefined], [32, true]] as const) {
      const q = await quoteOf(frozen.o, frozen.d.id, size, cameras);
      expect(q, `frozen, asked ${size}${cameras ? " with cameras" : ""}`).toMatchObject({ refusal: "frozen", take: null, shortBy: null, back: null, creditsPer16: OLD_RATE });
      checked += 1;
    }
    expect(checked, "anti-vacuity: every kind of ask was made").toBe(4);
    const { result } = await payAt(frozen.o, frozen.d.id, 32);
    expect(result.applied, "a same-size press on a frozen row still moves nothing").toBe(false);
    // The pair: the same unread rate, the same ask, an UNFROZEN package: the move down is a re-price at the catalogue's rate, so it is refused.
    const open = await rig();
    await oldRatePackage(open.o, open.d.id, 32, false);
    await overrideRate(open.o.orgId, 0);
    const rows = await orgLedgerCount(open.o.orgId);
    const err = await refusal(onlinePackageQuote(open.o.auth, open.d.id, 16));
    expect({ status: err.status, code: err.code }).toEqual({ status: 500, code: "online_price_unread" });
    expect(await orgLedgerCount(open.o.orgId), "nothing moved").toBe(rows);
  });
});
