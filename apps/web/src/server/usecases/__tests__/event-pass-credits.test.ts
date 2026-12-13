// What a pass's credits are worth, and until when (design 2026-12-06 §4): they have a bucket of their own on both ledgers, they are spent in the
// order in which they would be lost, they are nobody's once their pass has ended, and what was bought is never touched.
//
// Amounts come from the `event_pass` rows read in SQL; what a bucket holds is read from the rows themselves (`held`), never through the code
// under test. Purchase, refund, dispute and replay are event-pass-credits-money.test.ts's; an Online Chess package's are
// online-package/__tests__/event-pass-credits.test.ts's.
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, describe, expect, it, vi } from "vitest";
import { sql } from "@/lib/db";
import { PaymentRequiredError } from "@/lib/errors";
import {
  adminAdjust, balance, grantMonthly, lockWallet, mergeWalletOnAttach, packBalance, recordEarnGrant, recordPackPurchase, recordPackRefund, release, reserve, settle,
  walletIdFor,
} from "@/lib/credits";
import { seedPassBuyer } from "@/lib/__tests__/_pass-buyer";
import { rigUser, streamRig } from "@/server/relay/__tests__/_session-rig";
import {
  consumeForSession, creditBalance, creditBreakdown, ensureMonthlyStreamGrant, grantCredits, lockOrg, refundConsumeForSession, refundCredits, revokeCredits,
} from "../stream-credits";
import {
  afterMonthEnd, aiGrant, aiPack, aiRawTotal, aiRows, beforeMonthEnd, buyPass, closeDb, held, hoursAgo, passRowFigure, passStopsAt, seaznPack,
  seaznRawTotal, seaznRows, secondCompetition, uniq,
} from "./_event-pass-credits-rig";

vi.mock("@/lib/stripe", () => ({ getStripe: () => ({}) }));

const HAS_DB = !!process.env.DATABASE_URL;
const pass = (competitionId: string) => `pass:${competitionId}`;

afterAll(async () => {
  if (HAS_DB) await closeDb();
});

/** An organisation with a pass, and its AI wallet. */
async function aiRig() {
  const { orgId, compId } = await seedPassBuyer();
  const intent = await buyPass(orgId, compId);
  return { orgId, compId, intent, wallet: await walletIdFor(orgId), granted: await passRowFigure("ai.credits.monthly") };
}

describe.skipIf(!HAS_DB)("a pass's AI credits", () => {
  it("are granted to the pass's own bucket and not to the bought credits", async () => {
    const r = await aiRig();
    expect(await aiRows(r.wallet)).toEqual([{ source: "pass_grant", bucket: "pass", pass_competition_id: r.compId, delta: r.granted }]);
    expect(await balance(r.wallet)).toBe(r.granted);
    expect(await packBalance(r.wallet)).toBe(0);
  });

  for (const c of [
    { name: "the pass ends before the month: the pass goes first, then the month's, then the bought ones", stops: beforeMonthEnd, order: ["pass", "grant", "pack"] },
    { name: "the month ends before the pass: the month's go first, then the pass's, then the bought ones", stops: afterMonthEnd, order: ["grant", "pass", "pack"] },
  ] as const) {
    it(`are spent in the order in which they would be lost (${c.name})`, async () => {
      const r = await aiRig();
      await aiGrant(r.wallet, 1);
      await aiPack(r.wallet, 3);
      await passStopsAt(r.compId, await c.stops());
      const total = 1 + r.granted + 3;
      expect(await balance(r.wallet)).toBe(total);
      const drawn: string[] = [];
      for (let i = 0; i < total; i++) {
        const hold = await reserve(r.wallet, r.orgId, 1);
        const [row] = await sql<{ bucket: string }[]>`select bucket from ai_credit_ledger where id = ${hold}`;
        drawn.push(row!.bucket);
      }
      const size = { pass: r.granted, grant: 1, pack: 3 };
      expect(drawn).toEqual(c.order.flatMap((b) => Array<string>(size[b]).fill(b)));
      await expect(reserve(r.wallet, r.orgId, 1), "nothing is left").rejects.toBeInstanceOf(PaymentRequiredError);
    });
  }

  it("a tie goes to the month's credits: a pass that ends at the very end of the month waits", async () => {
    const r = await aiRig();
    await aiGrant(r.wallet, 1);
    const [{ at }] = await sql<{ at: Date }[]>`
      select (date_trunc('month', now() at time zone 'UTC') + interval '1 month') at time zone 'UTC' as at`;
    await passStopsAt(r.compId, at);
    await reserve(r.wallet, r.orgId, 1);
    expect(await held("ai", r.wallet)).toEqual({ [pass(r.compId)]: r.granted });
  });

  it("one run can take credits from all three, one row for each, and a run nobody can pay takes none", async () => {
    const r = await aiRig();
    await aiGrant(r.wallet, 2);
    await aiPack(r.wallet, 3);
    await passStopsAt(r.compId, await afterMonthEnd());
    await expect(reserve(r.wallet, r.orgId, 2 + r.granted + 4)).rejects.toBeInstanceOf(PaymentRequiredError);
    expect(await held("ai", r.wallet), "the refused run wrote nothing").toEqual({ grant: 2, [pass(r.compId)]: r.granted, pack: 3 });

    const hold = await reserve(r.wallet, r.orgId, 2 + r.granted + 1);
    expect(hold.split(",")).toHaveLength(3);
    expect(await held("ai", r.wallet)).toEqual({ pack: 2 });
  });

  it("with two passes the one that ends first goes first, and a pass that has not started counts with its latest end", async () => {
    const r = await aiRig();
    const second = await secondCompetition(r.orgId);
    await buyPass(r.orgId, second);
    // The first pass waits and may last until its stop; the second one's clock runs out earlier, although it was bought later.
    await passStopsAt(r.compId, new Date(Date.now() + 80 * 86_400_000));
    await sql`update competition_passes set clock_started_at = now() - interval '10 days' where competition_id = ${second}`;
    await reserve(r.wallet, r.orgId, r.granted + 1);
    expect(await held("ai", r.wallet)).toEqual({ [pass(r.compId)]: r.granted - 1 });
  });

  it("are gone for every reader the moment the pass ends, before anything is written", async () => {
    const r = await aiRig();
    await aiPack(r.wallet, 3);
    await passStopsAt(r.compId, hoursAgo(1));
    expect(await balance(r.wallet)).toBe(3);
    expect(await packBalance(r.wallet)).toBe(3);
    expect(await aiRawTotal(r.wallet), "reading wrote nothing").toBe(r.granted + 3);
  });

  it("the next thing that touches the wallet writes the expiry, once, and the bought credits are untouched", async () => {
    const r = await aiRig();
    await aiPack(r.wallet, 3);
    await reserve(r.wallet, r.orgId, 4);
    await passStopsAt(r.compId, hoursAgo(1));
    await reserve(r.wallet, r.orgId, 1);
    await reserve(r.wallet, r.orgId, 1);
    expect((await aiRows(r.wallet)).filter((x) => x.source === "expiry")).toEqual([
      { source: "expiry", bucket: "pass", pass_competition_id: r.compId, delta: -(r.granted - 4) },
    ]);
    expect(await held("ai", r.wallet)).toEqual({ pack: 1 });
  });

  it("an ended pass cannot pay for a run", async () => {
    const r = await aiRig();
    await passStopsAt(r.compId, hoursAgo(1));
    await expect(reserve(r.wallet, r.orgId, 1)).rejects.toBeInstanceOf(PaymentRequiredError);
  });

  // Every writer of the wallet expires what has ended, not only a spend: the ledger is never added to around credits nobody holds.
  const WRITERS: { name: string; touch: (r: Awaited<ReturnType<typeof aiRig>>) => Promise<unknown> }[] = [
    { name: "a bought pack", touch: (r) => aiPack(r.wallet, 1) },
    { name: "the month's grant", touch: (r) => grantMonthly(r.wallet, "community", 1) },
    { name: "an earned grant", touch: (r) => recordEarnGrant(r.wallet, r.orgId, "onboarding", uniq(), 1) },
    { name: "a staff adjustment", touch: async (r) => adminAdjust(r.wallet, 1, { createdBy: await rigUser(), reason: "promo", idempotencyKey: uniq() }) },
  ];
  it("every writer of the wallet writes the expiry of a pass that has ended", async () => {
    let checked = 0;
    for (const w of WRITERS) {
      const r = await aiRig();
      await passStopsAt(r.compId, hoursAgo(1));
      await w.touch(r);
      expect((await held("ai", r.wallet))[pass(r.compId)], w.name).toBeUndefined();
      expect(await aiRawTotal(r.wallet), w.name).toBe(await balance(r.wallet));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a failed run that took the month's credit writes it too, and gives the credit back", async () => {
    const r = await aiRig();
    await aiGrant(r.wallet, 1);
    await passStopsAt(r.compId, await afterMonthEnd());
    const hold = await reserve(r.wallet, r.orgId, 1);
    await passStopsAt(r.compId, hoursAgo(1));
    expect(await release(hold)).toBe(1);
    expect(await held("ai", r.wallet)).toEqual({ grant: 1 });
    expect(await aiRawTotal(r.wallet)).toBe(1);
  });

  it("a refunded pack takes what is left of the bought credits and nothing of a pass", async () => {
    const r = await aiRig();
    const payment = `pi_${uniq()}`;
    await recordPackPurchase(r.wallet, 5, payment);
    await reserve(r.wallet, r.orgId, r.granted + 3);
    const second = await secondCompetition(r.orgId);
    await buyPass(r.orgId, second);
    expect(await recordPackRefund(payment)).toEqual({ clawedBack: 5 - 3, takenBack: 5 - 3, matched: true });
    expect(await held("ai", r.wallet)).toEqual({ [pass(second)]: r.granted });
  });

  it("a month's grant while the pass is live expires nothing of the pass", async () => {
    const r = await aiRig();
    await aiGrant(r.wallet, 2);
    const [row] = await sql<{ int_value: number }[]>`
      select int_value from plan_entitlements where plan_key = 'community' and feature_key = 'ai.credits.monthly'`;
    await grantMonthly(r.wallet, "community", 1);
    expect(await held("ai", r.wallet)).toEqual({ grant: row!.int_value, [pass(r.compId)]: r.granted });
  });

  it("a failed run gives the credit back to the pass it came from", async () => {
    const r = await aiRig();
    await aiPack(r.wallet, 3);
    const hold = await reserve(r.wallet, r.orgId, 2);
    expect(await release(hold)).toBe(2);
    expect(await release(hold), "a second release gives nothing").toBe(0);
    expect(await held("ai", r.wallet)).toEqual({ [pass(r.compId)]: r.granted, pack: 3 });
  });

  it("a failed run whose pass ended meanwhile: the credit comes back and expires, both on the ledger", async () => {
    const r = await aiRig();
    await aiPack(r.wallet, 3);
    const hold = await reserve(r.wallet, r.orgId, r.granted);
    await passStopsAt(r.compId, hoursAgo(1));
    await release(hold);
    expect((await aiRows(r.wallet)).slice(-2)).toEqual([
      { source: "refund", bucket: "pass", pass_competition_id: r.compId, delta: r.granted },
      { source: "expiry", bucket: "pass", pass_competition_id: r.compId, delta: -r.granted },
    ]);
    expect(await held("ai", r.wallet)).toEqual({ pack: 3 });
  });

  it("a credit of an earlier pass does not come back into the pass that was bought after it", async () => {
    const r = await aiRig();
    const hold = await reserve(r.wallet, r.orgId, 3);
    await sql`delete from competition_passes where competition_id = ${r.compId}`;
    await buyPass(r.orgId, r.compId);
    await release(hold);
    expect(await held("ai", r.wallet)).toEqual({ [pass(r.compId)]: r.granted });
  });

  it("a run that was paid for keeps its credit when its pass ends", async () => {
    const r = await aiRig();
    const hold = await reserve(r.wallet, r.orgId, 3);
    await settle(hold, "run_" + uniq());
    await passStopsAt(r.compId, hoursAgo(1));
    expect(await release(hold)).toBe(0);
    expect(await balance(r.wallet)).toBe(0);
  });

  it("a staff deduction takes credits in the same order, and never more than can be spent", async () => {
    const r = await aiRig();
    const by = await rigUser();
    await aiGrant(r.wallet, 1);
    await aiPack(r.wallet, 3);
    await passStopsAt(r.compId, await afterMonthEnd());
    const key = uniq();
    const deduct = () => adminAdjust(r.wallet, -(1 + r.granted + 1), { createdBy: by, reason: "bug_fix", idempotencyKey: key });
    expect(await deduct()).toEqual({ applied: true, balanceAfter: 2 });
    expect(await deduct(), "a double click writes nothing").toEqual({ applied: false, balanceAfter: 2 });
    expect(await held("ai", r.wallet)).toEqual({ pack: 2 });

    const ended = await aiRig();
    await passStopsAt(ended.compId, hoursAgo(1));
    await expect(adminAdjust(ended.wallet, -1, { createdBy: by, reason: "bug_fix", idempotencyKey: uniq() })).rejects.toThrow(/below zero|exceeds/);
  });

  it("a staff deduction can take from the month's credits and from two passes at once", async () => {
    const r = await aiRig();
    await aiGrant(r.wallet, 1);
    await buyPass(r.orgId, await secondCompetition(r.orgId));
    const deduct = adminAdjust(r.wallet, -(1 + r.granted + 1), { createdBy: await rigUser(), reason: "bug_fix", idempotencyKey: uniq() });
    expect(await deduct).toEqual({ applied: true, balanceAfter: r.granted - 1 });
    expect((await aiRows(r.wallet)).filter((x) => x.source === "admin_adjust").map((x) => x.bucket).sort()).toEqual(["grant", "pass", "pass"]);
    expect(await aiRawTotal(r.wallet)).toBe(r.granted - 1);
  });

  it("move with the wallet: each pass keeps its bucket and its competition, an ended one stays behind as an expiry", async () => {
    const r = await aiRig();
    const second = await secondCompetition(r.orgId);
    await buyPass(r.orgId, second);
    await aiGrant(r.wallet, 1);
    await aiPack(r.wallet, 3);
    await passStopsAt(second, hoursAgo(1));
    const target = `wallet-${uniq()}`;
    await sql.begin((tx) => mergeWalletOnAttach(tx, r.wallet, target));
    expect(await held("ai", r.wallet)).toEqual({});
    expect(await held("ai", target)).toEqual({ grant: 1, [pass(r.compId)]: r.granted, pack: 3 });
    expect(await balance(target)).toBe(1 + r.granted + 3);
    await passStopsAt(r.compId, hoursAgo(1));
    expect(await balance(target), "and expire there with their pass").toBe(1 + 3);
  });
});

// A bucket below zero beside a pass: the app version that runs next to this one while a release goes out does not know the pass's bucket, and
// charges a run the plan cannot cover to `pack`, guarded by the wallet's total. Whatever the cause, the wallet must go on taking writes.
describe.skipIf(!HAS_DB)("a ledger whose bought credits are below zero when the pass ends", () => {
  it("AI: a pack the organiser buys and the monthly grant are both accepted, in either order, and the charge comes off what was bought", async () => {
    const [community] = await sql<{ n: number }[]>`select int_value as n from plan_entitlements where plan_key = 'community' and feature_key = 'ai.credits.monthly'`;
    for (const order of ["pack first", "grant first"]) {
      const r = await aiRig();
      await sql`insert into ai_credit_ledger (wallet_id, delta, source, bucket, spent_by_org_id, balance_after)
                values (${r.wallet}, -3, 'run_spend', 'pack', ${r.orgId}, ${r.granted - 3})`;
      await passStopsAt(r.compId, hoursAgo(1));
      const writes = [() => aiPack(r.wallet, 5), () => grantMonthly(r.wallet, "community", 1)];
      if (order === "grant first") writes.reverse();
      for (const write of writes) await write();
      await reserve(r.wallet, r.orgId, 1);
      expect(await held("ai", r.wallet), order).toEqual({ grant: community!.n - 1, pack: 5 - 3 });
      expect(await balance(r.wallet), order).toBe(community!.n - 1 + 5 - 3);
    }
  });

  it("Seazn: the same", async () => {
    const r = await seaznRig();
    await sql`insert into org_stream_credits (org_id, delta, reason, bucket, balance_after) values (${r.orgId}, -3, 'revoke', 'pack', ${r.granted - 3})`;
    await passStopsAt(r.compId, hoursAgo(1));
    await seaznPack(r.orgId, 5);
    const granted = await ensureMonthlyStreamGrant(r.orgId);
    expect(granted, "premise: the plan grants something").toBeGreaterThan(0);
    await r.goLive();
    expect(await held("seazn", r.orgId)).toEqual({ monthly: granted - 1, pack: 5 - 3 });
    expect(await creditBalance(sql, r.orgId)).toBe(granted - 1 + 5 - 3);
  });

  it("an expiry that has nothing left to take writes no row, on either ledger", async () => {
    const ai = await aiRig();
    await sql`insert into ai_credit_ledger (wallet_id, delta, source, bucket, spent_by_org_id, balance_after)
              values (${ai.wallet}, -3, 'run_spend', 'pack', ${ai.orgId}, ${ai.granted - 3})`;
    await passStopsAt(ai.compId, hoursAgo(1));
    for (let i = 0; i < 2; i++) await sql.begin((tx) => lockWallet(tx, ai.wallet));
    expect((await aiRows(ai.wallet)).filter((x) => x.source === "expiry").map((x) => x.delta)).toEqual([-(ai.granted - 3)]);

    const seazn = await seaznRig();
    await sql`insert into org_stream_credits (org_id, delta, reason, bucket, balance_after) values (${seazn.orgId}, -3, 'revoke', 'pack', ${seazn.granted - 3})`;
    await passStopsAt(seazn.compId, hoursAgo(1));
    for (let i = 0; i < 2; i++) await sql.begin((tx) => lockOrg(tx, seazn.orgId));
    expect((await seaznRows(seazn.orgId)).filter((x) => x.reason === "expire").map((x) => x.delta)).toEqual([-(seazn.granted - 3)]);
  });
});

/** An organisation with started matches, a pass on their competition, and a way to take one live. */
async function seaznRig() {
  const r = await streamRig({ fixtures: 2 });
  const [c] = await sql<{ id: string }[]>`
    select d.competition_id as id from fixtures f join divisions d on d.id = f.division_id where f.id = ${r.fixtureIds[0]!}`;
  const intent = await buyPass(r.orgId, c!.id);
  // `fixtureId: null`: the free restart of one match within a day never waives a credit here.
  const goLive = async () => {
    const sessionId = await r.session(r.fixtureIds[0]!, "warming");
    const res = await sql.begin((tx) => consumeForSession(tx, { orgId: r.orgId, fixtureId: null, sessionId }));
    await sql`update fixture_stream_sessions set state = 'completed', ended_at = now() where id = ${sessionId}`;
    const [row] = await sql<{ bucket: string }[]>`select bucket from org_stream_credits where id = ${res.ledgerId}`;
    return { sessionId, bucket: row!.bucket, balance: res.balance };
  };
  return { ...r, compId: c!.id, intent, goLive, granted: await passRowFigure("streaming.credits.monthly") };
}
const monthly = async (orgId: string, credits: number) => sql`
  insert into org_stream_credits (org_id, delta, reason, bucket, balance_after)
  select ${orgId}, ${credits}::int, 'grant', 'monthly', coalesce(sum(delta), 0) + ${credits}::int from org_stream_credits where org_id = ${orgId}`;

describe.skipIf(!HAS_DB)("a pass's Seazn credits", () => {
  it("are granted to the pass's own bucket and not to the bought credits", async () => {
    const r = await seaznRig();
    expect(await seaznRows(r.orgId)).toEqual([{ reason: "grant", bucket: "pass", pass_competition_id: r.compId, delta: r.granted }]);
    expect(await creditBreakdown(sql, r.orgId)).toEqual({ monthly: 0, pass: r.granted, pack: 0, total: r.granted });
  });

  for (const c of [
    { name: "the pass ends before the month", stops: beforeMonthEnd, order: ["pass", "monthly", "pack"] },
    { name: "the month ends before the pass", stops: afterMonthEnd, order: ["monthly", "pass", "pack"] },
  ] as const) {
    it(`are spent in the order in which they would be lost (${c.name}), one for each stream`, async () => {
      const r = await seaznRig();
      await monthly(r.orgId, 1);
      await seaznPack(r.orgId, 3);
      await passStopsAt(r.compId, await c.stops());
      const size = { pass: r.granted, monthly: 1, pack: 3 };
      const drawn: string[] = [];
      for (let i = 0; i < 1 + r.granted + 3; i++) drawn.push((await r.goLive()).bucket);
      expect(drawn).toEqual(c.order.flatMap((b) => Array<string>(size[b]).fill(b)));
      await expect(r.goLive()).rejects.toMatchObject({ code: "no_credits" });
    });
  }

  it("with two passes the one that ends first goes first", async () => {
    const r = await seaznRig();
    const second = await secondCompetition(r.orgId);
    await buyPass(r.orgId, second);
    await passStopsAt(r.compId, new Date(Date.now() + 80 * 86_400_000));
    await passStopsAt(second, new Date(Date.now() + 20 * 86_400_000));
    await r.goLive();
    expect(await held("seazn", r.orgId)).toEqual({ [pass(r.compId)]: r.granted, [pass(second)]: r.granted - 1 });
  });

  it("are gone for every reader the moment the pass ends, before anything is written, and cannot start a stream", async () => {
    const r = await seaznRig();
    await passStopsAt(r.compId, hoursAgo(1));
    expect(await creditBalance(sql, r.orgId)).toBe(0);
    expect(await creditBreakdown(sql, r.orgId)).toEqual({ monthly: 0, pass: 0, pack: 0, total: 0 });
    expect(await seaznRawTotal(r.orgId), "reading wrote nothing").toBe(r.granted);
    await expect(r.goLive()).rejects.toMatchObject({ code: "no_credits" });
  });

  it("the next thing that touches the ledger writes the expiry, once, and the bought credits are untouched", async () => {
    const r = await seaznRig();
    await seaznPack(r.orgId, 3);
    await r.goLive();
    await passStopsAt(r.compId, hoursAgo(1));
    expect((await r.goLive()).balance).toBe(2);
    expect((await r.goLive()).balance).toBe(1);
    expect((await seaznRows(r.orgId)).filter((x) => x.reason === "expire")).toEqual([
      { reason: "expire", bucket: "pass", pass_competition_id: r.compId, delta: -(r.granted - 1) },
    ]);
    expect(await held("seazn", r.orgId)).toEqual({ pack: 1 });
  });

  it("the month's rollover while the pass is live expires nothing of the pass; once it has ended, all of it", async () => {
    const r = await seaznRig();
    await monthly(r.orgId, 2);
    const rate = await ensureMonthlyStreamGrant(r.orgId);
    expect(rate, "premise: the plan grants something each month").toBeGreaterThan(0);
    expect(await held("seazn", r.orgId)).toEqual({ monthly: rate, [pass(r.compId)]: r.granted });

    const next = new Date((await afterMonthEnd()).getTime());
    await passStopsAt(r.compId, hoursAgo(1));
    await ensureMonthlyStreamGrant(r.orgId, next);
    expect(await held("seazn", r.orgId)).toEqual({ monthly: rate });
  });

  it("every writer of the ledger writes the expiry of a pass that has ended", async () => {
    const staff = async (orgId: string) => ({ orgId, createdBy: await rigUser(), note: "unit", idempotencyKey: uniq() });
    const WRITERS: { name: string; touch: (orgId: string) => Promise<unknown> }[] = [
      { name: "a bought pack", touch: (o) => seaznPack(o, 2) },
      { name: "the month's grant", touch: (o) => ensureMonthlyStreamGrant(o) },
      { name: "a staff grant", touch: async (o) => grantCredits({ ...(await staff(o)), delta: 2 }) },
    ];
    let checked = 0;
    for (const w of WRITERS) {
      const r = await seaznRig();
      await passStopsAt(r.compId, hoursAgo(1));
      await w.touch(r.orgId);
      expect((await held("seazn", r.orgId))[pass(r.compId)], w.name).toBeUndefined();
      expect(await seaznRawTotal(r.orgId), w.name).toBe(await creditBalance(sql, r.orgId));
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a staff revoke takes bought credits only", async () => {
    const r = await seaznRig();
    await seaznPack(r.orgId, 3);
    const args = async (delta: number) => ({ orgId: r.orgId, createdBy: await rigUser(), note: "unit", idempotencyKey: uniq(), delta });
    await expect(revokeCredits(await args(4))).rejects.toMatchObject({ code: "insufficient_credits" });
    expect(await revokeCredits(await args(3))).toMatchObject({ balance: r.granted });
    expect(await held("seazn", r.orgId)).toEqual({ [pass(r.compId)]: r.granted });
  });

  // The two ways a stream's credit comes back: the platform's own (the camera never came) and a staff member's.
  const RETURNS: { name: string; back: (r: Awaited<ReturnType<typeof seaznRig>>, sessionId: string) => Promise<{ balance: number }> }[] = [
    {
      name: "the camera never came",
      back: (r, sessionId) => sql.begin((tx) => refundConsumeForSession(tx, { orgId: r.orgId, sessionId, fixtureId: null, note: "unit" }, new Date())) as Promise<{ balance: number }>,
    },
    {
      name: "a staff refund",
      back: async (r, sessionId) => refundCredits({ orgId: r.orgId, createdBy: await rigUser(), note: "unit", idempotencyKey: uniq(), delta: 1, sessionId }),
    },
  ];
  for (const ret of RETURNS) {
    it(`${ret.name}: the credit returns to its pass`, async () => {
      const r = await seaznRig();
      await seaznPack(r.orgId, 3);
      const { sessionId } = await r.goLive();
      expect((await ret.back(r, sessionId)).balance).toBe(r.granted + 3);
      expect(await held("seazn", r.orgId)).toEqual({ [pass(r.compId)]: r.granted, pack: 3 });
    });

    it(`${ret.name}, and the pass has ended meanwhile: the credit comes back and expires, both on the ledger`, async () => {
      const r = await seaznRig();
      await seaznPack(r.orgId, 3);
      const { sessionId } = await r.goLive();
      await passStopsAt(r.compId, hoursAgo(1));
      expect((await ret.back(r, sessionId)).balance).toBe(3);
      const all = await seaznRows(r.orgId);
      expect(all.slice(-1)).toEqual([{ reason: "expire", bucket: "pass", pass_competition_id: r.compId, delta: -1 }]);
      expect(all.filter((x) => x.reason === "refund")).toEqual([{ reason: "refund", bucket: "pass", pass_competition_id: r.compId, delta: 1 }]);
      expect(await held("seazn", r.orgId)).toEqual({ pack: 3 });
    });
  }

  it("a credit of an earlier pass does not come back into the pass that was bought after it", async () => {
    const r = await seaznRig();
    const { sessionId } = await r.goLive();
    await sql`delete from competition_passes where competition_id = ${r.compId}`;
    await buyPass(r.orgId, r.compId);
    await RETURNS[0]!.back(r, sessionId);
    expect(await held("seazn", r.orgId)).toEqual({ [pass(r.compId)]: r.granted });
  });
});

describe.skipIf(!HAS_DB)("a pass that is over without a date", () => {
  it("a pass row deleted out of band reads as ended for every reader, and the next write expires both sides", async () => {
    const r = await seaznRig();
    const wallet = await walletIdFor(r.orgId);
    await aiPack(wallet, 2);
    await seaznPack(r.orgId, 3);
    await sql`delete from competition_passes where competition_id = ${r.compId}`;
    expect(await balance(wallet)).toBe(2);
    expect(await creditBalance(sql, r.orgId)).toBe(3);
    await reserve(wallet, r.orgId, 1);
    await r.goLive();
    expect(await held("ai", wallet)).toEqual({ pack: 1 });
    expect(await held("seazn", r.orgId)).toEqual({ pack: 2 });
  });

  it("credits granted before passes had their own bucket sit with the bought ones and stay there", async () => {
    const { orgId, compId } = await seedPassBuyer();
    const wallet = await walletIdFor(orgId);
    const intent = `pi_old_${uniq()}`;
    await sql`insert into competition_passes (competition_id, org_id, stripe_payment_intent, safety_stop_at) values (${compId}, ${orgId}, ${intent}, ${hoursAgo(1)})`;
    await sql`insert into ai_credit_ledger (wallet_id, delta, source, bucket, ref, balance_after, idempotency_key) values (${wallet}, 5, 'pass_grant', 'pack', ${intent}, 5, ${`pass_grant:${intent}`})`;
    await sql`insert into org_stream_credits (org_id, delta, reason, bucket, balance_after, idempotency_key) values (${orgId}, 5, 'grant', 'pack', 5, ${`stream-pass:${intent}`})`;
    await aiPack(wallet, 1);
    await seaznPack(orgId, 1);
    expect(await balance(wallet)).toBe(6);
    expect(await creditBalance(sql, orgId)).toBe(6);
    expect(await held("ai", wallet)).toEqual({ pack: 6 });
    expect(await held("seazn", orgId)).toEqual({ pack: 6 });
  });

  it("the database refuses a pass row without its competition, and a competition on any other row", async () => {
    const { orgId, compId } = await seedPassBuyer();
    const wallet = await walletIdFor(orgId);
    const ai = (bucket: string, comp: string | null) =>
      sql`insert into ai_credit_ledger (wallet_id, delta, source, bucket, pass_competition_id, balance_after) values (${wallet}, 1, 'pass_grant', ${bucket}, ${comp}, 1)`;
    const seazn = (bucket: string, comp: string | null) =>
      sql`insert into org_stream_credits (org_id, delta, reason, bucket, pass_competition_id, balance_after) values (${orgId}, 1, 'grant', ${bucket}, ${comp}, 1)`;
    await expect(ai("pass", null)).rejects.toMatchObject({ constraint_name: "ai_credit_ledger_pass_row_check" });
    await expect(ai("pack", compId)).rejects.toMatchObject({ constraint_name: "ai_credit_ledger_pass_row_check" });
    await expect(seazn("pass", null)).rejects.toMatchObject({ constraint_name: "org_stream_credits_pass_row_check" });
    await expect(seazn("pack", compId)).rejects.toMatchObject({ constraint_name: "org_stream_credits_pass_row_check" });
    await ai("pass", compId);
    await seazn("pass", compId);
  });

  it("the list of passes whose money went back is closed to the tenant role", async () => {
    const [t] = await sql<{ enabled: boolean; forced: boolean; policies: number; granted: string[] }[]>`
      select c.relrowsecurity as enabled, c.relforcerowsecurity as forced,
             (select count(*)::int from pg_policy where polrelid = c.oid) as policies,
             array(select p from unnest(array['select', 'insert', 'update', 'delete', 'truncate']) p where has_table_privilege('app_user', c.oid, p)) as granted
        from pg_class c where c.oid = (current_schema() || '.reversed_payments')::regclass`;
    expect(t).toEqual({ enabled: true, forced: true, policies: 0, granted: [] });
  });
});
