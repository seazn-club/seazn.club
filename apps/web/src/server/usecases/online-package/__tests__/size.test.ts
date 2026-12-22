// The package half of the division SAVE (spec 2026-11-23-online-chess-credits-design.md §7.1, §7.3, §7.4 item 2, §7.6; P14,
// P17; plan Task 6): the create door, and a size named on a save. REAL doors (`createDivision`,
// `patchDivision`, `payOnlinePackage`) against a REAL database (skipped without DATABASE_URL), each a tenant transaction as
// app_user with the package rows written in its privileged epilogue.
//
// Where the expected numbers come from — never from size.ts, quote.ts or the leaf's helpers:
//   * P14's default is the smallest size of the ladder 16/32/64/128/256 (Global Constraints), since a new division holds nobody: 16;
//   * the rounds each size includes are the Global Constraints' (16 → 6, 32 → 7, …, 256 → 10): 7 Swiss rounds need 32, 11
//     need more than any size;
//   * the plan caps are read from the catalogue as PREMISES only (community's cap is below 128, so 128 is above it; the positive
//     pair is the largest ladder size within it).
//
// single-sport: Online Chess is boardgame only (online-play.ts `supportsOnlinePlay`); the non-chess case is a refusal.
//
// Mutant table (each run once by hand; results in the commit message):
//   Z1 `effective.online_size` not deleted (a column that does not exist)   -> every patch naming a size
//   Z2 the re-send guard dropped (a stored lichess re-sent writes a row)    -> "re-sending onlinePlay lichess …"
//   Z3 the paid-row refusal dropped                                          -> "unpaid size change … a paid row refused"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/posthog-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/posthog-server")>();
  return { ...actual, isServerFeatureEnabled: vi.fn(async () => false) };
});

import { sql } from "@/lib/db";
import { PaymentRequiredError } from "@/lib/errors";
import { ONLINE_PACKAGE_CODES, ONLINE_SIZES, type OnlineSaleSize } from "@/lib/online-chess-package";
import { assertSizeFits } from "..";
import { createDivision, patchDivision } from "@/server/usecases/divisions";
import { forgetOnlineChessFlagCache } from "@/server/usecases/external-play/online-chess-flag";
import {
  buy, catalogue, CLOCK, expectBooks, expectLeafPrices, freeze, gcPrice, liveOf, ocCompetition, ocDivision,
  ocOrg, packagesOf, pay, refusal, seedEntrants, seedSwiss, spendTheMonth, suffix, type Org,
} from "./_oc-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const ALWAYS = process.env.ONLINE_CHESS_ALWAYS;
/** The largest ladder size within community's per-division cap, read from the catalogue in the beforeAll below. */
let COMMUNITY_WITHIN: OnlineSaleSize;

beforeAll(async () => {
  if (!HAS_DB) return;
  process.env.ONLINE_CHESS_ALWAYS = "1";
  forgetOnlineChessFlagCache();
  expectLeafPrices();
  const communityCap = await catalogue("community", "entrants.per_division.max");
  expect(communityCap, "premise: community has a finite cap").not.toBeNull();
  expect(communityCap!, "premise: community's cap is below 128, so 128 is above it").toBeLessThan(128);
  const within = ONLINE_SIZES.filter((s) => s <= communityCap!).at(-1);
  expect(within, "premise: the ladder has a size within community's cap").toBeDefined();
  COMMUNITY_WITHIN = within!;
  // The default rig org holds every size through a staff lift (`ocOrg`), because Pro's own figure is below the two largest: say so here, so a
  // catalogue that raised it to the ladder's top makes the lift redundant on purpose and not by accident.
  const pro = await catalogue("pro", "entrants.per_division.max");
  expect(pro === null || pro < 128, "premise: Pro's own figure is below the largest size on sale, which is why the rig org's limit is lifted").toBe(true);
});
afterAll(async () => {
  if (ALWAYS === undefined) delete process.env.ONLINE_CHESS_ALWAYS;
  else process.env.ONLINE_CHESS_ALWAYS = ALWAYS;
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

const ON = { variant: "classical", onlinePlay: "lichess", clock: CLOCK };
const reSend = (o: Org, id: string, extra: Record<string, unknown> = {}) => patchDivision(o.auth, id, { config: ON, ...extra });

describe.skipIf(!HAS_DB)("the create door writes the unpaid package (P14)", () => {
  it("create with onlinePlay lichess writes one unpaid row at 16, or at the size named; over the board none", async () => {
    const o = await ocOrg();
    const c = await ocCompetition(o);
    const d = await ocDivision(o, c);
    const rows = await packagesOf(d.id);
    expect(rows, "one row").toHaveLength(1);
    expect(rows[0]).toMatchObject({ size: 16, paid_at: null, frozen_at: null, refunded_at: null, credits_paid: 0, division_name: d.name });

    // A size named at create, and none for a division created off.
    const named = await ocDivision(o, c, { size: 64 });
    expect((await liveOf(named.id)).size).toBe(64);
    const off = await ocDivision(o, c, { online: false });
    expect(await packagesOf(off.id), "an over-the-board division has no package").toEqual([]);
  });

  it("create refuses a size for a division that is not online, and one above the plan — and creates nothing", async () => {
    const o = await ocOrg();
    const c = await ocCompetition(o);
    const name = `Nope ${suffix()}`;
    const err = await refusal(createDivision(o.auth, c, {
      name, sport_key: "boardgame", variant_key: "classical", config: { variant: "classical", clock: CLOCK }, online_size: 32,
    }));
    expect({ status: err.status, code: err.code, extra: err.extra }).toEqual({
      status: 422, code: ONLINE_PACKAGE_CODES.formatNotSupported, extra: { kind: null },
    });
    const community = await ocOrg("community");
    const cc = await ocCompetition(community);
    const e2 = await refusal(createDivision(community.auth, cc, {
      name, sport_key: "boardgame", variant_key: "classical", config: ON, online_size: 128,
    }));
    expect(e2).toBeInstanceOf(PaymentRequiredError);
    expect((e2 as PaymentRequiredError).featureKey).toBe("entrants.per_division.max");
    // The positive pair: the largest size within community's cap is accepted.
    const ok = await ocDivision(community, cc, { size: COMMUNITY_WITHIN });
    expect((await liveOf(ok.id)).size).toBe(COMMUNITY_WITHIN);
    const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from divisions where name = ${name}`;
    expect(n, "neither refused create left a division").toBe(0);
  });
});

describe.skipIf(!HAS_DB)("a save that re-sends the type or names a size", () => {
  it("256 is off sale: a request for it is refused by name and writes nothing", async () => {
    const o = await ocOrg();
    const c = await ocCompetition(o);
    const d = await ocDivision(o, c, { size: 64 });
    // The API schema answers a 400 first; a call that gets past it (an internal caller) is a bug, refused rather than priced.
    expect(() => assertSizeFits(256 as never, { held: 0, rounds: 0, planCap: null } as never), "the size door itself").toThrow(RangeError);
    await expect(patchDivision(o.auth, d.id, { online_size: 256 } as never), "through the save").rejects.toThrow(RangeError);
    expect((await liveOf(d.id)).size, "the row did not move").toBe(64);
  });

  it("re-sending onlinePlay lichess on a later save leaves the row untouched — unpaid and paid", async () => {
    const o = await ocOrg();
    await spendTheMonth(o.orgId);
    await buy(o.orgId, 10);
    const d = await ocDivision(o, await ocCompetition(o));
    const before = await liveOf(d.id);
    await reSend(o, d.id); // the Entrants and format saves re-send the whole config
    await patchDivision(o.auth, d.id, { name: `Renamed ${suffix()}` }); // and a save that names neither
    expect(await packagesOf(d.id), "the same one row, as it was").toEqual([before]);
    await pay(o, d.id, 32);
    const paid = await liveOf(d.id);
    await reSend(o, d.id);
    await reSend(o, d.id, { online_size: 32 }); // a re-send of the paid size: a no-op, never the paid refusal
    expect(await packagesOf(d.id)).toEqual([paid]);
    expect(await expectBooks(paid.id, "after the re-sends")).toBe(2);
  });

  it("unpaid size change: up, down, down below held refused; rounds need a size; a paid row refused by this door; frozen too", async () => {
    const o = await ocOrg();
    await spendTheMonth(o.orgId);
    await buy(o.orgId, 10);
    const d = await ocDivision(o, await ocCompetition(o));
    const id = (await liveOf(d.id)).id;
    await sql`insert into registration_settings (division_id, org_id, enabled, capacity) values (${d.id}, ${o.orgId}, true, 50)`;
    const capacity = async () => (await sql<{ c: number | null }[]>`select capacity as c from registration_settings where division_id = ${d.id}`)[0]!.c;

    await patchDivision(o.auth, d.id, { online_size: 64 });
    expect((await liveOf(d.id))).toMatchObject({ id, size: 64, paid_at: null });
    expect(await capacity(), "50 fits in 64").toBe(50);
    await patchDivision(o.auth, d.id, { online_size: 32 });
    expect((await liveOf(d.id))).toMatchObject({ id, size: 32 });
    expect(await capacity(), "a stored capacity above the size is lowered to it (§7.4 item 2)").toBe(32);

    await seedEntrants(o.orgId, d.id, 20);
    const full = await refusal(patchDivision(o.auth, d.id, { online_size: 16 }));
    expect({ status: full.status, code: full.code, extra: full.extra }).toEqual({
      status: 422, code: ONLINE_PACKAGE_CODES.sizeFull, extra: { size: 16, nextSize: 32 },
    });
    // Back up to 64 (it holds the 20), so the size asked below differs from the row's: a re-send of the stored size is a no-op.
    await patchDivision(o.auth, d.id, { online_size: 64 });
    expect(await capacity(), "a capacity at or below the size is left").toBe(32);
    await seedSwiss(o.orgId, d.id, 7);
    const rounds = await refusal(patchDivision(o.auth, d.id, { online_size: 16 }));
    expect(rounds.code, "below the places held is judged first").toBe(ONLINE_PACKAGE_CODES.sizeFull);
    await seedSwiss(o.orgId, d.id, 1); // 8 rounds: 32 includes 7, 64 includes 8
    const need = await refusal(patchDivision(o.auth, d.id, { online_size: 32 }));
    expect({ status: need.status, code: need.code, extra: need.extra }).toEqual({
      status: 422, code: ONLINE_PACKAGE_CODES.roundsNeedSize, extra: { nextSize: 64 },
    });
    await seedSwiss(o.orgId, d.id, 3); // 11 rounds: more than 128's 9, the most any size on sale includes
    const max = await refusal(patchDivision(o.auth, d.id, { online_size: 128 }));
    expect({ status: max.status, code: max.code }).toEqual({ status: 422, code: ONLINE_PACKAGE_CODES.roundsAboveMax });
    expect((await liveOf(d.id)).size, "no refusal moved the row").toBe(64);
    // A re-send of the stored size is never refused, even with rounds it would not include now.
    await patchDivision(o.auth, d.id, { online_size: 64 });
    await sql`delete from stages where division_id = ${d.id}`;

    await pay(o, d.id, 32);
    const paid = await refusal(patchDivision(o.auth, d.id, { online_size: 64 }));
    expect({ status: paid.status, code: paid.code }).toEqual({ status: 409, code: "online_size_paid" });
    await freeze(id);
    const frozen = await refusal(patchDivision(o.auth, d.id, { online_size: 64 }));
    expect({ status: frozen.status, code: frozen.code }).toEqual({ status: 409, code: "online_size_frozen" });
    expect(await liveOf(d.id)).toMatchObject({ id, size: 32, credits_paid: gcPrice(32) });

    // Not online: a size is refused, and nothing is written.
    const off = await ocDivision(o, await ocCompetition(o), { online: false });
    const e = await refusal(patchDivision(o.auth, off.id, { online_size: 32 }));
    expect({ status: e.status, code: e.code }).toEqual({ status: 422, code: ONLINE_PACKAGE_CODES.formatNotSupported });
    expect(await packagesOf(off.id)).toEqual([]);
  });

  // Review I2: the row a save answers is the tenant callback's, written BEFORE the package epilogue, so what the epilogue did
  // reaches the caller only through `online`.
  it("the save's response carries what it did to the package: a capacity lowered by a size, and nothing otherwise", async () => {
    const NOTHING = { capacityLoweredTo: null };
    const o = await ocOrg();
    const c = await ocCompetition(o);
    const capacity = async (id: string) =>
      (await sql<{ c: number | null }[]>`select capacity as c from registration_settings where division_id = ${id}`)[0]!.c;

    // A size below a stored capacity lowers it and says so; the same size again, or a save naming nothing online, says nothing.
    const d = await ocDivision(o, c, { size: 64 });
    await sql`insert into registration_settings (division_id, org_id, enabled, capacity) values (${d.id}, ${o.orgId}, true, 50)`;
    expect((await patchDivision(o.auth, d.id, { online_size: 32 })).online, "50 > 32").toEqual({ capacityLoweredTo: 32 });
    expect(await capacity(d.id)).toBe(32);
    expect((await patchDivision(o.auth, d.id, { online_size: 32 })).online, "the same size: nothing moved").toEqual(NOTHING);
    expect((await patchDivision(o.auth, d.id, { name: `Renamed ${suffix()}` })).online, "a save naming nothing online").toEqual(NOTHING);
  });
});
