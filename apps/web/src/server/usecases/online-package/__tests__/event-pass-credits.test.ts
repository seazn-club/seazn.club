// An Online Chess package paid with the credits of an Event Pass (design 2026-12-06 §4): it takes what would be lost first, a return goes back
// to where it came from, and a credit whose pass is over by then comes back and expires at once, so the organiser is told that it does not come
// back. Through the real doors (`onlinePackageQuote`, `payOnlinePackage`, `deleteDivision`) on a real database; skipped without DATABASE_URL.
//
// Prices are the Global Constraints' table (`gcPrice`), buckets are put there by the rig, so every split below is arithmetic from the rule.
//
// single-sport: Online Chess is boardgame only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sql } from "@/lib/db";
import { seedBoardgameSport } from "@/server/usecases/__tests__/_external-play-seed";
import { afterMonthEnd, beforeMonthEnd, buyPass, held, hoursAgo, passRowFigure, passStopsAt, seaznRows } from "@/server/usecases/__tests__/_event-pass-credits-rig";
import { archiveDivision, deleteDivision, divisionPackageRefund } from "@/server/usecases/divisions";
import { forgetOnlineChessFlagCache } from "@/server/usecases/external-play/online-chess-flag";
import { onlinePackageQuote, packageRefundPreview, payOnlinePackage } from "@/server/usecases/online-package";
import { refundForPackage } from "@/server/usecases/online-package/ledger";
import { revokePassForReversedPayment } from "@/lib/billing";
import { buy, expectBooks, gcPriceOld as gcPrice, liveOf, ocCompetition, ocDivision, liftEntrantLimit, ocOrgAtOldRate as ocOrg, packageById, packageLedger, pay, refusal, spendTheMonth } from "./_oc-rig";

const HAS_DB = !!process.env.DATABASE_URL;
const ALWAYS = process.env.ONLINE_CHESS_ALWAYS;
const key = (competitionId: string) => `pass:${competitionId}`;

beforeAll(async () => {
  if (!HAS_DB) return;
  process.env.ONLINE_CHESS_ALWAYS = "1";
  forgetOnlineChessFlagCache();
  await seedBoardgameSport();
});
afterAll(() => {
  if (ALWAYS === undefined) delete process.env.ONLINE_CHESS_ALWAYS;
  else process.env.ONLINE_CHESS_ALWAYS = ALWAYS;
});

/** An organisation with `monthly` of this month's credits left, a live pass that ends `passEnds`, and `pack` bought credits. */
async function rig(a: { monthly: number; pack: number; passEnds: Date | Promise<Date> }) {
  const o = await ocOrg("pro");
  await liftEntrantLimit(o.orgId); // Pro's own 64 and the pass's 128 are below the 128 these cases buy: the plan's limit is not what they are about
  const compId = await ocCompetition(o);
  await spendTheMonth(o.orgId, a.monthly);
  if (a.pack > 0) await buy(o.orgId, a.pack);
  const intent = await buyPass(o.orgId, compId);
  await passStopsAt(compId, await a.passEnds);
  const division = await ocDivision(o, compId);
  const pass = await passRowFigure("streaming.credits.monthly");
  expect(pass, "premise: the figures below are for a pass of 10 credits").toBe(10);
  return { o, orgId: o.orgId, compId, intent, divisionId: division.id, pass };
}

describe.skipIf(!HAS_DB)("paying for a package", () => {
  it("takes the month's credits, then the pass's, then the bought ones, when the pass ends after the month", async () => {
    const r = await rig({ monthly: 1, pack: 6, passEnds: afterMonthEnd() });
    const quote = await onlinePackageQuote(r.o.auth, r.divisionId, 128, true);
    expect(quote).toMatchObject({ owed: gcPrice(128, true), balance: 1 + 10 + 6, take: { monthly: 1, pass: 10, pack: 5 }, shortBy: null });
    await pay(r.o, r.divisionId, 128, true);
    const p = await liveOf(r.divisionId);
    expect(await packageLedger(p.id)).toEqual([
      { reason: "consume", bucket: "monthly", delta: -1 }, { reason: "consume", bucket: "pack", delta: -5 }, { reason: "consume", bucket: "pass", delta: -10 },
    ]);
    expect(await held("seazn", r.orgId)).toEqual({ pack: 1 });
    await expectBooks(p.id, "paid");
  });

  it("takes the pass's credits first when the pass ends before the month", async () => {
    const r = await rig({ monthly: 3, pack: 6, passEnds: beforeMonthEnd() });
    expect((await onlinePackageQuote(r.o.auth, r.divisionId, 64)).take).toEqual({ monthly: 0, pass: 4, pack: 0 });
    await pay(r.o, r.divisionId, 64, false);
    expect(await held("seazn", r.orgId)).toEqual({ monthly: 3, [key(r.compId)]: 6, pack: 6 });
  });

  it("the credits of an ended pass do not pay and are not in the balance, before any row says so", async () => {
    const r = await rig({ monthly: 0, pack: 1, passEnds: hoursAgo(1) });
    const quote = await onlinePackageQuote(r.o.auth, r.divisionId, 64);
    expect(quote).toMatchObject({ balance: 1, take: null, shortBy: 3 });
    expect(await refusal(payOnlinePackage(r.o.auth, r.divisionId, { size: 64, expectedOwed: 4 }))).toMatchObject({ status: 402, extra: { owed: 4, balance: 1 } });
  });
});

describe.skipIf(!HAS_DB)("a smaller size returns the credits that keep longest", () => {
  it("never more than came from a pass, and never as another kind of pass credit", async () => {
    const r = await rig({ monthly: 0, pack: 0, passEnds: afterMonthEnd() });
    await pay(r.o, r.divisionId, 64, false); // 4, all from the live pass
    const p = await liveOf(r.divisionId);
    const before = await seaznRows(r.orgId);
    const giveBack = (pass: number, passEnded: number) =>
      sql.begin((tx) => refundForPackage(tx, { orgId: r.orgId, packageId: p.id, size: 16, pack: 0, monthly: 0, pass, passEnded }));
    for (const [live, ended] of [[5, 0], [0, 1]] as const) {
      await expect(giveBack(live, ended), `${live} live, ${ended} ended`).rejects.toMatchObject({ status: 500, code: "online_package_return_exceeds_debit" });
    }
    expect(await seaznRows(r.orgId), "nothing written").toEqual(before);
    expect(await giveBack(4, 0), "what did come from it goes back").toBe(4);
  });

  it("the bought ones, then the pass's while it ends after the month, then the month's", async () => {
    const r = await rig({ monthly: 1, pack: 6, passEnds: afterMonthEnd() });
    await pay(r.o, r.divisionId, 128, true);
    const shown = await onlinePackageQuote(r.o.auth, r.divisionId, 64, false);
    expect(shown.back).toEqual({ pack: 5, pass: 7, monthly: 0, passEnded: 0, forfeited: 0 });
    await pay(r.o, r.divisionId, 64, false);
    expect(await held("seazn", r.orgId)).toEqual({ [key(r.compId)]: 7, pack: 6 });
    expect((await onlinePackageQuote(r.o.auth, r.divisionId, 16, false)).back).toEqual({ pack: 0, pass: 3, monthly: 0, passEnded: 0, forfeited: 0 });
    await expectBooks((await liveOf(r.divisionId)).id, "moved down");
  });

  it("the bought ones, then the month's while the pass ends before it, then the pass's", async () => {
    const r = await rig({ monthly: 5, pack: 6, passEnds: beforeMonthEnd() });
    await pay(r.o, r.divisionId, 128, true); // 10 pass, 5 monthly, 1 pack
    expect((await onlinePackageQuote(r.o.auth, r.divisionId, 128, false)).back).toEqual({ pack: 1, monthly: 5, pass: 2, passEnded: 0, forfeited: 0 });
    await pay(r.o, r.divisionId, 128, false);
    expect(await held("seazn", r.orgId)).toEqual({ monthly: 5, [key(r.compId)]: 2, pack: 6 });
  });

  it("with two passes, the credits of the one that ends last come back first, each to its own", async () => {
    const r = await rig({ monthly: 0, pack: 0, passEnds: beforeMonthEnd() });
    const later = await ocCompetition(r.o);
    await buyPass(r.orgId, later);
    await passStopsAt(later, await afterMonthEnd());
    await pay(r.o, r.divisionId, 128, true); // 10 of the first pass, 6 of the later
    expect(await held("seazn", r.orgId)).toEqual({ [key(later)]: 4 });
    await pay(r.o, r.divisionId, 128, false); // 8 back: 6 to the later pass, 2 to the first
    expect(await held("seazn", r.orgId)).toEqual({ [key(later)]: 10, [key(r.compId)]: 2 });
  });
});

describe.skipIf(!HAS_DB)("a package whose pass has ended since", () => {
  it("a smaller size: the receipt says what does not come back, and the ledger shows those credits returned and expired", async () => {
    const r = await rig({ monthly: 0, pack: 0, passEnds: afterMonthEnd() });
    await pay(r.o, r.divisionId, 128, false);
    const p = await liveOf(r.divisionId);
    await passStopsAt(r.compId, hoursAgo(1));
    const shown = await onlinePackageQuote(r.o.auth, r.divisionId, 64, false);
    expect(shown).toMatchObject({ owed: -4, back: { pack: 0, pass: 0, monthly: 0, passEnded: 4, forfeited: 4 } });
    expect(await refusal(payOnlinePackage(r.o.auth, r.divisionId, { size: 64, expectedOwed: -4, expectedForfeited: 0 })), "a receipt that promised them back is stale")
      .toMatchObject({ status: 409 });
    await pay(r.o, r.divisionId, 64, false);
    const rows = await sql<{ reason: string; delta: number; named: boolean; pass_competition_id: string }[]>`
      select reason, delta, online_package_id is not null as named, pass_competition_id from org_stream_credits
       where org_id = ${r.orgId} and reason in ('refund', 'expire') order by created_at, delta desc`;
    expect(rows.filter((x) => x.reason === "refund")).toEqual([{ reason: "refund", delta: 4, named: true, pass_competition_id: r.compId }]);
    // What was left of the pass (2) when the lock was taken, and the 4 that came back too late.
    expect(rows.filter((x) => x.reason === "expire").map((x) => [x.delta, x.named]).sort()).toEqual([[-2, false], [-4, false]]);
    expect(rows.at(-1), "the expiry of a returned credit is the last word").toMatchObject({ reason: "expire", delta: -4 });
    expect(await held("seazn", r.orgId)).toEqual({});
    expect(await packageById(p.id)).toMatchObject({ credits_paid: 8, credits_refunded: 4, credits_forfeited: 0 });
    await expectBooks(p.id, "moved down after the pass ended");
  });

  it("deleting the division: the danger zone and the delete agree that only the bought credits come back", async () => {
    const r = await rig({ monthly: 0, pack: 6, passEnds: afterMonthEnd() });
    await pay(r.o, r.divisionId, 128, true);
    const p = await liveOf(r.divisionId);
    await passStopsAt(r.compId, hoursAgo(1));
    expect(await packageRefundPreview(r.orgId, r.divisionId)).toEqual({ back: 6, forfeited: 10 });
    await deleteDivision(r.o.auth, r.divisionId);
    expect(await held("seazn", r.orgId)).toEqual({ pack: 6 });
    const after = (await packageById(p.id))!;
    expect(after.refunded_at).not.toBeNull();
    expect([after.credits_paid, after.credits_refunded, after.credits_forfeited]).toEqual([16, 16, 0]);
    await expectBooks(p.id, "refunded");
  });

  it("deleting the division while the pass is live gives everything back to where it came from", async () => {
    const r = await rig({ monthly: 1, pack: 6, passEnds: afterMonthEnd() });
    await pay(r.o, r.divisionId, 128, true);
    expect(await packageRefundPreview(r.orgId, r.divisionId)).toEqual({ back: 16, forfeited: 0 });
    await deleteDivision(r.o.auth, r.divisionId);
    expect(await held("seazn", r.orgId)).toEqual({ monthly: 1, [key(r.compId)]: 10, pack: 6 });
  });

  it("a started division, which can only be deleted 30 days after it is archived: the pass's credits are promised only while the pass lasts that long", async () => {
    const days = (n: number) => hoursAgo(-24 * n);
    const r = await rig({ monthly: 0, pack: 6, passEnds: days(60) });
    await pay(r.o, r.divisionId, 128, true); // 10 of the pass, 6 bought
    const p = await liveOf(r.divisionId);
    const inStatus = (status: string) => sql`update divisions set status = ${status} where id = ${r.divisionId}`;
    expect(await divisionPackageRefund(r.o.auth, r.divisionId), "in setup, the pass ends in 60 days").toEqual({ back: 16, forfeited: 0, onDelete: true, expiring: 0 });
    await inStatus("active");
    expect(await divisionPackageRefund(r.o.auth, r.divisionId), "the pass ends in 60 days").toEqual({ back: 16, forfeited: 0, onDelete: false });
    await passStopsAt(r.compId, days(10));
    expect(await packageRefundPreview(r.orgId, r.divisionId), "premise: today the pass still takes its credits back").toEqual({ back: 16, forfeited: 0 });
    await inStatus("setup");
    expect(await divisionPackageRefund(r.o.auth, r.divisionId), "in setup, the pass ends in 10 days: archiving first would lose its credits")
      .toEqual({ back: 16, forfeited: 0, onDelete: true, expiring: 10 });
    await inStatus("active");
    const shown = { back: 6, forfeited: 10, onDelete: false };
    expect(await divisionPackageRefund(r.o.auth, r.divisionId), "the pass ends in 10 days").toEqual(shown);
    // Archived already: the wait is what is left of ITS 30 days, and the pass outlasts 5 of them.
    await archiveDivision(r.o.auth, r.divisionId);
    await sql`update divisions set archived_at = now() - interval '25 days' where id = ${r.divisionId}`;
    expect(await divisionPackageRefund(r.o.auth, r.divisionId), "archived 25 days ago").toEqual({ back: 16, forfeited: 0, onDelete: false });

    // Archived today instead, and the 30 days pass: the pass has ended.
    await passStopsAt(r.compId, hoursAgo(1));
    await sql`update divisions set archived_at = now() - interval '31 days' where id = ${r.divisionId}`;
    await deleteDivision(r.o.auth, r.divisionId);
    expect(await held("seazn", r.orgId), "the figure shown for the pass that ends first").toEqual({ pack: shown.back });
    await expectBooks(p.id, "refunded");
  });

  it("a credit of a refunded pass does not go into the pass that was bought after it", async () => {
    const r = await rig({ monthly: 0, pack: 0, passEnds: afterMonthEnd() });
    await pay(r.o, r.divisionId, 64, false);
    await revokePassForReversedPayment(r.intent);
    await buyPass(r.orgId, r.compId);
    expect((await onlinePackageQuote(r.o.auth, r.divisionId, 16, false)).back).toMatchObject({ pass: 0, passEnded: 3, forfeited: 3 });
    await pay(r.o, r.divisionId, 16, false);
    expect(await held("seazn", r.orgId), "the new pass keeps exactly its own").toEqual({ [key(r.compId)]: 10 });
  });

  it("credits a move down gave up once are not given up again", async () => {
    const r = await rig({ monthly: 0, pack: 6, passEnds: afterMonthEnd() });
    await pay(r.o, r.divisionId, 128, true); // 10 pass, 6 pack
    await passStopsAt(r.compId, hoursAgo(1));
    await pay(r.o, r.divisionId, 64, false); // 12 back: 6 pack, 6 of the pass that do not come back
    expect(await packageRefundPreview(r.orgId, r.divisionId)).toEqual({ back: 0, forfeited: 4 });
    await pay(r.o, r.divisionId, 16, false);
    expect((await seaznRows(r.orgId)).filter((x) => x.reason === "expire").reduce((n, x) => n + x.delta, 0), "6, then 3").toBe(-9);
    expect(await held("seazn", r.orgId)).toEqual({ pack: 6 });
    await expectBooks((await liveOf(r.divisionId)).id, "twice");
  });
});
