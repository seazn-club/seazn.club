// The Division rules strip's read of a division's Online Chess package (spec 2026-11-23-online-chess-credits-design.md §8.1, §8.6;
// plan Task 11): what the "Players, up to" select, its price line and the format refusal are drawn from, in ONE server read so the
// page and the quote cannot judge different facts. Runs against a REAL migrated database and is skipped without DATABASE_URL.
//
// Where the expected numbers come from - never from view.ts: the sizes and prices are the Global Constraints' table (`gcPrice`,
// checked against the leaf by `expectLeafPrices`), places held and rounds are what the test SEEDED, the plan cap is the catalogue's
// own row, and the balance is what the test BOUGHT less what the real payment door took.
//
// single-sport: Online Chess is boardgame only (online-play.ts).
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/posthog-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/posthog-server")>();
  return { ...actual, isServerFeatureEnabled: vi.fn(async () => false) };
});

import { sql } from "@/lib/db";
import { patchDivision } from "@/server/usecases/divisions";
import { forgetOnlineChessFlagCache } from "@/server/usecases/external-play/online-chess-flag";
import { onlinePackageView } from "../view";
import { onlineSizeOptions, switchOffRefundOf } from "@/lib/online-size-options";
import {
  CATALOGUE_RATE, OLD_RATE, balance, buy, catalogue, expectCatalogueRate, expectLeafPrices, freeze, gcPriceOld as gcPrice, liveOf, ocCompetition, ocDivision,
  ocOrg as ocOrgAtCatalogue, ocOrgAtOldRate as ocOrg, oldRatePackage, pay, seedEntrants, seedStageKind, seedSwiss, spendTheMonth, type Org,
} from "./_oc-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const ALWAYS = process.env.ONLINE_CHESS_ALWAYS;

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

/** An org holding exactly `credits` bought credits (this month's included ones spent), with a competition and an online division. */
async function setup(credits: number, opts: { online?: boolean } = {}): Promise<{ o: Org; competitionId: string; divisionId: string }> {
  const o = await ocOrg();
  await spendTheMonth(o.orgId, 0);
  if (credits > 0) await buy(o.orgId, credits);
  const competitionId = await ocCompetition(o);
  const d = await ocDivision(o, competitionId, { online: opts.online });
  return { o, competitionId, divisionId: d.id };
}
const view = (s: { o: Org; competitionId: string; divisionId: string }) =>
  onlinePackageView({ orgId: s.o.orgId, competitionId: s.competitionId, divisionId: s.divisionId });

describe.skipIf(!HAS_DB)("onlinePackageView: the strip's facts about a division's package", () => {
  it("an online division with an unpaid package: its size, the places held, the rounds, the stage kinds and the balance", async () => {
    const s = await setup(7);
    await seedEntrants(s.o.orgId, s.divisionId, 3);
    await seedSwiss(s.o.orgId, s.divisionId, 5);
    const v = await view(s);
    expect(v.stored).toEqual({ size: 16, paid: null, frozen: false }); // P14: the default is the smallest size, 16, for 3 places held
    expect(v.held).toBe(3);
    expect(v.rounds).toBe(5);
    expect(v.stageKinds).toEqual(["swiss"]);
    expect(v.cameras).toBe(false);
    expect(v.balance).toBe(7);
    expect(v.planCap, "the rig org's places limit is lifted by staff: no plan limit").toBeNull();
  });

  it("the plan's own figure is what the strip reads when nobody lifted it: a Pro organisation reads Pro's, a Community one Community's", async () => {
    let checked = 0;
    for (const plan of ["pro", "community"] as const) {
      const o = await ocOrg(plan);
      const competitionId = await ocCompetition(o);
      const d = await ocDivision(o, competitionId);
      const figure = await catalogue(plan, "entrants.per_division.max");
      expect(figure, `premise: ${plan} holds a figure`).not.toBeNull();
      expect((await view({ o, competitionId, divisionId: d.id })).planCap, plan).toBe(figure);
      checked++;
    }
    expect(checked, "anti-vacuity: both plans were read").toBe(2);
  });

  it("the empty case: a division with no stage and no entrant reads zero places, zero rounds and no stage kind", async () => {
    const s = await setup(0);
    const v = await view(s);
    expect({ held: v.held, rounds: v.rounds, kinds: v.stageKinds, balance: v.balance }).toEqual({ held: 0, rounds: 0, kinds: [], balance: 0 });
    expect(v.stored).toEqual({ size: 16, paid: null, frozen: false });
  });

  it("a division that does not play online has no stored package", async () => {
    const s = await setup(5, { online: false });
    const v = await view(s);
    expect(v.stored).toBeNull();
    expect(v.balance).toBe(5);
  });

  it("stage kinds come back in stage order, every kind the division holds (the format refusal reads them)", async () => {
    const s = await setup(0);
    await seedSwiss(s.o.orgId, s.divisionId, 4);
    await seedStageKind(s.o.orgId, s.divisionId, "knockout");
    await seedStageKind(s.o.orgId, s.divisionId, "league");
    expect((await view(s)).stageKinds).toEqual(["swiss", "knockout", "league"]);
  });

  it("a PAID package: the size paid for, whether its cameras were, and the balance after the payment", async () => {
    const s = await setup(9);
    await pay(s.o, s.divisionId, 32);
    const v = await view(s);
    // `creditsPer16`: the rate the org is pinned to, which the payment stored on the row (a package keeps the rate it was bought at).
    expect(v.stored).toEqual({ size: 32, paid: { size: 32, camerasPaid: false, creditsPer16: 1 }, frozen: false });
    expect(v.creditsPer16, "the catalogue's rate, for what a change is priced at").toBe(1);
    expect(v.balance).toBe(9 - gcPrice(32));
    expect((await balance(s.o.orgId)).total).toBe(9 - gcPrice(32)); // premise: the real ledger agrees
  });

  // The row-rate seam: `stored.paid.creditsPer16` is the ROW's rate and `creditsPer16` the catalogue's. Every other case here runs on an org
  // pinned to rate 1, where the two are the same number, so a read that handed the page the catalogue's rate for the row's would pass them all.
  // This one is an org at the catalogue's 2 holding a package bought at 1 (what V587 left every existing row), and reads what the page draws from it.
  it("a package bought at the old rate beside the catalogue's: the page reads the ROW's rate for the package and the catalogue's for a change", async () => {
    const o = await ocOrgAtCatalogue();
    await spendTheMonth(o.orgId, 0);
    await buy(o.orgId, 40);
    const competitionId = await ocCompetition(o);
    const d = await ocDivision(o, competitionId);
    await oldRatePackage(o, d.id, 32, false); // 2 credits paid, at rate 1
    const v = await onlinePackageView({ orgId: o.orgId, competitionId, divisionId: d.id });
    expect(CATALOGUE_RATE, "premise: the catalogue's rate is not the row's").not.toBe(OLD_RATE);
    expect(v.creditsPer16, "the catalogue's rate, for what a change is priced at").toBe(CATALOGUE_RATE);
    expect(v.stored, "the row's own rate, for what the package is valued at").toEqual({ size: 32, paid: { size: 32, camerasPaid: false, creditsPer16: OLD_RATE }, frozen: false });
    // What the page draws from it. Switching Online play off refunds what was PAID: 2 credits (32 at rate 1), not 4 (32 at the catalogue's 2).
    expect(switchOffRefundOf({ storedOnline: true, onlinePlay: "off", stored: v.stored })).toEqual({ size: 32, price: 2 });
    // The select's differences: a move to 64 costs 8 at the catalogue's rate, less the 2 paid; to 128 it is 16 - 2; the rate-1 figures (4 and 8) would say 2 and 6.
    const options = onlineSizeOptions({ planCap: v.planCap, held: v.held, rounds: v.rounds, cameras: v.cameras, paid: v.stored!.paid, creditsPer16: v.creditsPer16 });
    expect(options.map((x) => [x.size, x.diff])).toEqual([[16, 0], [32, 0], [64, 6], [128, 14]]);
  });

  it("a FROZEN package reads frozen, its paid state kept", async () => {
    const s = await setup(9);
    await pay(s.o, s.divisionId, 16);
    await freeze((await liveOf(s.divisionId)).id);
    expect((await view(s)).stored).toEqual({ size: 16, paid: { size: 16, camerasPaid: false, creditsPer16: 1 }, frozen: true });
  });

  it("cameras follow the division's effective camera policy (P9), never the paid state", async () => {
    const s = await setup(0);
    expect((await view(s)).cameras).toBe(false);
    await patchDivision(s.o.auth, s.divisionId, { camera_policy: "optional" });
    expect((await view(s)).cameras).toBe(true);
    await patchDivision(s.o.auth, s.divisionId, { camera_policy: "off" });
    expect((await view(s)).cameras).toBe(false);
  });

  it("the plan cap is the plan's: a community org reads its own row, not the pro org's", async () => {
    const o = await ocOrg("community");
    const competitionId = await ocCompetition(o);
    const d = await ocDivision(o, competitionId);
    const v = await onlinePackageView({ orgId: o.orgId, competitionId, divisionId: d.id });
    const communityRow = await catalogue("community", "entrants.per_division.max");
    expect(v.planCap).toBe(communityRow);
    // The discriminator: the two plans' rows differ, so reading the wrong org's plan cannot pass (community is finite, pro is not).
    expect(communityRow, "premise: community's cap is not pro's").not.toBe(await catalogue("pro", "entrants.per_division.max"));
  });

  it("a division of another org is not found, and nothing about it is read", async () => {
    const mine = await setup(0);
    const other = await setup(0);
    await expect(onlinePackageView({ orgId: other.o.orgId, competitionId: other.competitionId, divisionId: mine.divisionId })).rejects.toMatchObject({ status: 404 });
  });
});
