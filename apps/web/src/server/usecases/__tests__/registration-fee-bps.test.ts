// Card fee rates in basis points, through the doors (plan 2026-12-06 Task A2a; FP1, FP2, FP16; review I4 a and c).
//
// The two doors a card entry's platform fee passes through:
//  - the MINT (`resumeRegistrationCheckout` -> `mintRegistrationCheckout`), which resolves the rate, charges
//    `application_fee_amount`, stamps the rate on the session's metadata and on the cart;
//  - the COMPLETION (`handleRegistrationCheckoutCompleted`), which locks the competition at the rate the PAID session carried.
// Each test drives the real producer into the real consumer: the session a completion reads is built from the metadata the
// mint actually sent to Stripe (`checkoutCreate`'s own arguments), never a fixture typed on both ends. The one exception is
// test 6, whose session is the OLD app's shape on purpose.
//
// Expected rates are read from `plan_entitlements` (`planFiniteInt`), never typed and never taken from the resolver; the charge
// is the rule the plan states, `round(fee × bps / 10 000)`, worked here from those rows.
//
// Sequence transitions covered: a second call (a replayed completion and a second entrant after the lock), a void (the pass
// deleted the way a refund or a lost dispute does), the empty case (no fee row at all: the refusal; a rate of 0 that locks
// nothing, then a real one that does). Another sport: N/A, the fee has no sport input (the rig's division is `generic`, the
// registration suite's own sport).
//
// Fix round 1: the public body of a refusal (5), the staff band 100..10 000 on BOTH staff doors and the dead percent key (8, 10),
// and the zero / empty / garbage rates (9).
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

// vi.mock is hoisted per module and does not travel through an import (see _registration-fixtures.ts's header).
const stripeMock = vi.hoisted(() => {
  const checkoutCreate = vi.fn();
  const checkoutRetrieve = vi.fn();
  const checkoutExpire = vi.fn();
  return {
    checkoutCreate,
    checkoutRetrieve,
    checkoutExpire,
    stripe: { checkout: { sessions: { create: checkoutCreate, retrieve: checkoutRetrieve, expire: checkoutExpire } } },
  };
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));
// Test 8 drives the REAL staff override route; only its session gate is stood in for. The actor must be a real users row:
// staff_audit_log.actor_id references users(id).
const staffMock = vi.hoisted(() => ({ staffId: "" }));
vi.mock("@/lib/admin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/admin")>()),
  requireSuperadmin: async () => ({ id: staffMock.staffId, staff_role: "superadmin" }),
}));

import { PATCH as patchPlanCell } from "@/app/api/admin/entitlements/route";
import { POST as postOverride } from "@/app/api/admin/orgs/[id]/entitlement-override/route";
import { POST as publicCheckout } from "@/app/api/v1/public/registrations/[id]/checkout/route";
import { cacheDelPattern } from "@/lib/cache";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { planFiniteInt, planInt } from "@/lib/__tests__/_plan-catalogue";
import type { AnyPlanKey } from "@/lib/currency";
import {
  effectiveFeeBpsFor,
  feeBpsFor,
  feeBpsOrNull,
  handleRegistrationCheckoutCompleted,
  planFeeBps,
  putRegistrationSettings,
  resumeRegistrationCheckout,
} from "../registrations";
import { SETTINGS_BASE, asOwner, fakeSession, loadWithGroup, makeUser, rig, seedOrg, seedRegistration } from "./_registration-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;
/** An entry fee whose cut differs at every rate in play: 250 bps -> 50, 300 -> 60, 500 -> 100, the old 2% -> 40. */
const FEE = 1999;
const FEE_KEY = "registration.fee_bps";
/** The legacy key the old app read; since V577 §3 no charge reads it. */
const LEGACY_KEY = "registration.fee_percent";
/** Owner ruling 2026-12-06 (fix round 1, M4): the staff band for a card fee, until batch G drops the percent columns. */
const STAFF_BAND = { min: 100, max: 10_000 };
/** The rule (plan Task A2a): the platform's cut of one charge. Worked here, never imported from the module under test. */
const cut = (fee: number, bps: number) => Math.min(fee, Math.round((fee * bps) / 10_000));

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

beforeEach(async () => {
  if (HAS_DB && !staffMock.staffId) staffMock.staffId = await makeUser("fee-staff");
  stripeMock.checkoutCreate.mockReset().mockImplementation(async () => ({
    id: "cs_test_" + randomUUID().slice(0, 12),
    url: "https://checkout.stripe.test/session",
  }));
  stripeMock.checkoutRetrieve.mockReset();
  stripeMock.checkoutExpire.mockReset();
});

/** A card-paying org on `plan`, its competition (with an Event Pass when asked) and a card division at FEE. */
async function cardRig(plan: "community" | "pro", opts: { pass?: boolean } = {}) {
  const { orgId, ownerId } = await seedOrg(plan);
  const owner = asOwner(orgId, ownerId);
  await sql`update organizations
               set stripe_charges_enabled = true, stripe_account_id = ${"acct_" + randomUUID().slice(0, 8)}
             where id = ${orgId}`;
  const { competition, division } = await rig(owner);
  if (opts.pass) {
    await sql`insert into competition_passes (competition_id, org_id, pass_key) values (${competition.id}, ${orgId}, 'event_pass')`;
  }
  await invalidateOrgEntitlements(orgId);
  const settings = await putRegistrationSettings(owner, division.id, {
    ...SETTINGS_BASE,
    payment_method: "stripe",
    fee_cents: FEE,
  });
  return { orgId, owner, competition, division, settings };
}
type CardRig = Awaited<ReturnType<typeof cardRig>>;

/** One entrant through the real mint: the arguments the app sent to Stripe, and the session id it got back. */
async function mintFor(r: CardRig, email: string) {
  const res = await seedRegistration(r.competition.id, r.division.id, r.settings, { contactEmail: email });
  stripeMock.checkoutCreate.mockClear();
  await resumeRegistrationCheckout(res.registration.id, res.access_token, "http://test.local");
  expect(stripeMock.checkoutCreate, "exactly one session was minted").toHaveBeenCalledTimes(1);
  const args = stripeMock.checkoutCreate.mock.calls[0]![0] as Stripe.Checkout.SessionCreateParams;
  const created = (await stripeMock.checkoutCreate.mock.results[0]!.value) as { id: string };
  return { res, args, sessionId: created.id };
}

/** The session Stripe hands back once THAT mint is paid: its own id and the metadata the mint stamped. */
function paidSession(m: Awaited<ReturnType<typeof mintFor>>): Stripe.Checkout.Session {
  return {
    id: m.sessionId,
    payment_intent: "pi_" + randomUUID().slice(0, 12),
    payment_status: "paid",
    amount_total: FEE,
    metadata: m.args.metadata,
  } as unknown as Stripe.Checkout.Session;
}

async function lockOf(competitionId: string) {
  const [c] = await sql<{ fee_bps: number | null; fee_percent: number | null }[]>`
    select fee_bps, fee_percent from competitions where id = ${competitionId}`;
  return c!;
}

describe.skipIf(!HAS_DB)("card fee rates in basis points (Task A2a)", () => {
  it("2. a card entry on a passed competition charges round(fee × bps / 10 000), with bps read from the event_pass row", async () => {
    const passBps = await planFiniteInt(sql, "event_pass", FEE_KEY);
    const communityBps = await planFiniteInt(sql, "community", FEE_KEY);
    expect(passBps, "premise: the pass's rate differs from the plan's, so the pass arm is witnessed").not.toBe(communityBps);
    expect(cut(FEE, passBps), "premise: the two rates charge different amounts at FEE").not.toBe(cut(FEE, communityBps));

    const r = await cardRig("community", { pass: true });
    const m = await mintFor(r, "pass-payer@test.local");
    expect(m.args.payment_intent_data?.application_fee_amount).toBe(cut(FEE, passBps));
    // The session carries both: the rate itself, and the percent the old app's reader would lock (rounded down).
    expect(m.args.metadata).toMatchObject({ fee_bps: String(passBps), fee_percent: String(Math.floor(passBps / 100)) });
    // The cart is stamped with the same pair (the completion's fallback for a session without metadata).
    const cart = await loadWithGroup(m.res.registration.id);
    expect({ fee_bps: cart.fee_bps, fee_percent: cart.fee_percent }).toEqual({ fee_bps: passBps, fee_percent: Math.floor(passBps / 100) });
  });

  it("3. a Pro org with a pass resolves 250, not 300: the lower rate wins on the fee, read from both rows", async () => {
    const passBps = await planFiniteInt(sql, "event_pass", FEE_KEY);
    const proBps = await planFiniteInt(sql, "pro", FEE_KEY);
    expect(passBps, "premise: the pass is the lower rate (on a fee, lower is better)").toBeLessThan(proBps);

    const passed = await cardRig("pro", { pass: true });
    const withPass = await mintFor(passed, "pro-pass@test.local");
    expect(withPass.args.payment_intent_data?.application_fee_amount).toBe(cut(FEE, Math.min(passBps, proBps)));
    expect(withPass.args.metadata?.fee_bps).toBe(String(passBps));

    // The pair: the same Pro org shape WITHOUT a pass charges Pro's own rate.
    const plain = await cardRig("pro");
    const withoutPass = await mintFor(plain, "pro-plain@test.local");
    expect(withoutPass.args.payment_intent_data?.application_fee_amount).toBe(cut(FEE, proBps));
  });

  it("4. the first paid entry locks fee_bps and writes fee_percent = floor(bps/100); a later plan change does not move it", async () => {
    const passBps = await planFiniteInt(sql, "event_pass", FEE_KEY);
    const proBps = await planFiniteInt(sql, "pro", FEE_KEY);
    const communityBps = await planFiniteInt(sql, "community", FEE_KEY);
    expect(new Set([passBps, proBps, communityBps]).size, "premise: three different rates, so a moved lock is visible").toBe(3);

    const r = await cardRig("community", { pass: true });
    expect(await lockOf(r.competition.id), "premise: nothing is locked before a paid entry").toEqual({ fee_bps: null, fee_percent: null });

    const first = await mintFor(r, "first@test.local");
    await handleRegistrationCheckoutCompleted(paidSession(first));
    const locked = { fee_bps: passBps, fee_percent: Math.floor(passBps / 100) };
    expect(await lockOf(r.competition.id)).toEqual(locked);

    // Second call: the same webhook again changes nothing.
    await handleRegistrationCheckoutCompleted(paidSession(first));
    expect(await lockOf(r.competition.id)).toEqual(locked);

    // A void: the pass is deleted the way a refund or a lost dispute deletes it (FP14), and the org moves to Pro. Live, this
    // competition would now charge Pro's rate; locked, it keeps the pass's.
    const [{ n }] = await sql<{ n: number }[]>`
      with d as (delete from competition_passes where competition_id = ${r.competition.id} returning 1) select count(*)::int as n from d`;
    expect(n, "premise: the pass row was removed").toBe(1);
    await setOrgPlan(r.orgId, "pro");
    await invalidateOrgEntitlements(r.orgId);

    const second = await mintFor(r, "second@test.local");
    expect(second.args.payment_intent_data?.application_fee_amount).toBe(cut(FEE, passBps));
    expect(second.args.metadata?.fee_bps).toBe(String(passBps));
    await handleRegistrationCheckoutCompleted(paidSession(second));
    expect(await lockOf(r.competition.id)).toEqual(locked);

    // First wins: a third entrant pays a STALE session, minted at Community's rate before the pass was bought (its metadata says
    // so). Their charge is what it was; the competition's lock does not move to it.
    const third = await mintFor(r, "third@test.local");
    const stale = paidSession(third);
    stale.metadata = { ...stale.metadata, fee_bps: String(communityBps), fee_percent: String(Math.floor(communityBps / 100)) };
    await handleRegistrationCheckoutCompleted(stale);
    expect(await lockOf(r.competition.id)).toEqual(locked);

    // The pair: a fresh competition of the same org, never locked, charges the live Pro rate.
    const fresh = await rig(r.owner);
    const freshSettings = await putRegistrationSettings(r.owner, fresh.division.id, { ...SETTINGS_BASE, payment_method: "stripe", fee_cents: FEE });
    const freshMint = await mintFor({ ...r, competition: fresh.competition, division: fresh.division, settings: freshSettings }, "fresh@test.local");
    expect(freshMint.args.payment_intent_data?.application_fee_amount).toBe(cut(FEE, proBps));
  });

  // Batch A gate I3. The registration hub quotes "we keep N% of card entries" from `feeBpsOrNull(() => effectiveFeeBpsFor(competitionId,
  // orgId))` (registration/page.tsx, pinned by the page test); this drives that exact read through the real resolver and the real mint, so
  // the figure on screen is compared with the figure the next entrant is charged, not with a second copy of the rule.
  it("12. a Community org locks 500 on its first paid entry, then buys the pass: the hub quotes 5% and the next entrant pays 5%, though the live rate is 2.5%", async () => {
    const communityBps = await planFiniteInt(sql, "community", FEE_KEY);
    const passBps = await planFiniteInt(sql, "event_pass", FEE_KEY);
    expect(passBps, "premise: the pass is the lower rate, so buying it after the lock is the case that used to mis-quote").toBeLessThan(communityBps);
    expect(cut(FEE, passBps), "premise: the two rates charge different amounts at FEE").not.toBe(cut(FEE, communityBps));

    const r = await cardRig("community");
    const quote = () => feeBpsOrNull(() => effectiveFeeBpsFor(r.competition.id, r.orgId));
    // Before a paid entry nothing is locked: the quote is the live rate, the plan's.
    expect(await quote(), "empty case: no lock yet, so the quote is the live community rate").toBe(communityBps);

    const first = await mintFor(r, "quote-first@test.local");
    expect(first.args.payment_intent_data?.application_fee_amount).toBe(cut(FEE, communityBps));
    await handleRegistrationCheckoutCompleted(paidSession(first));
    expect((await lockOf(r.competition.id)).fee_bps, "premise: the first paid entry locked community's rate").toBe(communityBps);

    // The pass is bought AFTER the lock (what the Pass checkout does to a competition that already took money).
    await sql`insert into competition_passes (competition_id, org_id, pass_key) values (${r.competition.id}, ${r.orgId}, 'event_pass')`;
    await invalidateOrgEntitlements(r.orgId);
    expect(await feeBpsFor(r.orgId, r.competition.id), "premise: the LIVE rate is now the pass's, which is what the page used to quote").toBe(passBps);

    expect(await quote(), "the hub quotes the locked rate").toBe(communityBps);
    const second = await mintFor(r, "quote-second@test.local");
    expect(second.args.payment_intent_data?.application_fee_amount, "and the next entrant is charged exactly that").toBe(cut(FEE, communityBps));
    expect(second.args.metadata?.fee_bps).toBe(String(communityBps));
    expect(await quote(), "a second call: the quote is unchanged by the charge").toBe(communityBps);

    // The pair: a sibling competition of the same org, never locked, with the pass, quotes and charges the pass's rate.
    const fresh = await rig(r.owner);
    await sql`insert into competition_passes (competition_id, org_id, pass_key) values (${fresh.competition.id}, ${r.orgId}, 'event_pass')`;
    await invalidateOrgEntitlements(r.orgId);
    const freshSettings = await putRegistrationSettings(r.owner, fresh.division.id, { ...SETTINGS_BASE, payment_method: "stripe", fee_cents: FEE });
    expect(await feeBpsOrNull(() => effectiveFeeBpsFor(fresh.competition.id, r.orgId)), "an unlocked passed competition quotes the pass's rate").toBe(passBps);
    const freshMint = await mintFor({ ...r, competition: fresh.competition, division: fresh.division, settings: freshSettings }, "quote-fresh@test.local");
    expect(freshMint.args.payment_intent_data?.application_fee_amount).toBe(cut(FEE, passBps));
  });

  it("5. a zero, null or out-of-range fee override refuses paid checkout fee_rate_unread and creates no session; a plan with no fee row refuses its own reader, and an org cannot hold one (I4c)", async () => {
    const communityBps = await planFiniteInt(sql, "community", FEE_KEY);
    const refusals: { name: string; arrange: (orgId: string) => Promise<void> }[] = [
      { name: "an override of 0", arrange: (orgId) => override(orgId, 0) },
      { name: "an override of NULL", arrange: (orgId) => override(orgId, null) },
      { name: "an override above 10 000", arrange: (orgId) => override(orgId, 10_001) },
    ];
    let checked = 0;
    for (const c of refusals) {
      const r = await cardRig("community");
      await c.arrange(r.orgId);
      await expectRefused(r, c.name);
      checked++;
      // The pair: the same org, override removed, mints at the plan's rate. The refusal was the override, nothing else.
      await sql`delete from org_entitlement_overrides where org_id = ${r.orgId} and feature_key = ${FEE_KEY}`;
      await invalidateOrgEntitlements(r.orgId);
      const ok = await mintFor(r, `ok-${checked}@test.local`);
      expect(ok.args.payment_intent_data?.application_fee_amount, `${c.name}: the pair`).toBe(cut(FEE, communityBps));
    }

    // The empty case: a plan with no fee row at all. `planFeeBps` reads the plan's own row, and a missing row is read as 0, which must
    // refuse, never fall through to the admin platform default (FP16).
    const planKey = `tmp_no_fee_${randomUUID().slice(0, 8)}`;
    await sql`insert into plans (key, name) values (${planKey}, ${"Temp " + planKey})`;
    try {
      const [{ rows }] = await sql<{ rows: number }[]>`
        select count(*)::int as rows from plan_entitlements where plan_key = ${planKey} and feature_key = ${FEE_KEY}`;
      expect(rows, "premise: the temporary plan carries no fee row").toBe(0);
      await expect(planFeeBps(planKey as AnyPlanKey), "a plan with no fee row").rejects.toMatchObject({ status: 500, code: "fee_rate_unread" });
      checked++;
      // The pair, and what plan-limits PR 5 changed: an organisation cannot HOLD that plan. A subscription key that is neither
      // Community nor Pro resolves Community (lib/plan-keys.ts `knownPlanKey`), so the checkout of an org whose subscription names
      // it is charged Community's own rate, and the missing row is never read for it. Before PR 5 this checkout refused.
      const held = await cardRig("community");
      await setOrgPlan(held.orgId, planKey as AnyPlanKey);
      await invalidateOrgEntitlements(held.orgId);
      const onUnknown = await mintFor(held, "unknown-plan@test.local");
      expect(onUnknown.args.payment_intent_data?.application_fee_amount, "an org on a plan the product does not know pays Community's rate").toBe(cut(FEE, communityBps));
    } finally {
      await sql`update subscriptions set plan_key = 'community' where plan_key = ${planKey}`;
      await sql`delete from plans where key = ${planKey}`;
    }

    // The PUBLIC caller (the v1 checkout route a registrant's status page posts to) reads the refusal's code and a generic
    // sentence: never the org's or the competition's id, nor the rate that was read. Those go to the server log (M3).
    {
      const r = await cardRig("community");
      await override(r.orgId, 0);
      const res = await seedRegistration(r.competition.id, r.division.id, r.settings, { contactEmail: "public-refusal@test.local" });
      stripeMock.checkoutCreate.mockClear();
      const errorLog = vi.spyOn(log, "error");
      try {
        const reply = await publicCheckout(
          new Request(`http://test.local/api/v1/public/registrations/${res.registration.id}/checkout`, {
            method: "POST",
            headers: { "content-type": "application/json", "fly-client-ip": `10.77.${checked}.${Math.floor(Math.random() * 250) + 1}` },
            body: JSON.stringify({ token: res.access_token }),
          }),
          { params: Promise.resolve({ id: res.registration.id }) },
        );
        const text = await reply.text();
        expect(reply.status, text).toBe(500);
        const body = JSON.parse(text) as { ok: boolean; error: { code: string; message: string } };
        expect(body.error.code).toBe("fee_rate_unread");
        expect(body.error.message.length, "a sentence is still said").toBeGreaterThan(0);
        for (const secret of [r.orgId, r.competition.id, "got 0", "(got"]) {
          expect(text, `the public body carries no "${secret}"`).not.toContain(secret);
        }
        expect(stripeMock.checkoutCreate, "no Stripe session was created").not.toHaveBeenCalled();
        expect(errorLog, "the details reach the server log").toHaveBeenCalledWith(
          expect.objectContaining({ orgId: r.orgId, competitionId: r.competition.id, read: 0 }),
          expect.any(String),
        );
      } finally {
        errorLog.mockRestore();
      }
      checked++;
    }
    expect(checked, "anti-vacuity: every refusal case ran").toBe(refusals.length + 2);
  });

  it("6. a session minted by the old app (metadata fee_percent only) completes under the new app and locks percent × 100 bps (I4a)", async () => {
    // The old app's percent, as its session metadata carried it: the cases are the rate itself, so they are the rulebook
    // (2 = the old Pro rate, 5 = Community's). The cart is stamped at a THIRD rate first, as a later re-mint would leave it,
    // so a reader that ignores the session (or reads its percent as bps) lands on a different number.
    const CASES = [2, 5];
    let checked = 0;
    for (const legacyPercent of CASES) {
      const r = await cardRig("community");
      const res = await seedRegistration(r.competition.id, r.division.id, r.settings, { contactEmail: `legacy-${legacyPercent}@test.local` });
      await sql`update registration_groups set fee_bps = 300, fee_percent = 3 where id = ${res.registration.group_id}`;
      const session = fakeSession(res.registration.id, FEE, legacyPercent);
      expect(session.metadata, "premise: the old app's session carries no fee_bps").not.toHaveProperty("fee_bps");
      await handleRegistrationCheckoutCompleted(session);
      expect(await lockOf(r.competition.id), `fee_percent "${legacyPercent}"`).toEqual({
        fee_bps: legacyPercent * 100,
        fee_percent: legacyPercent,
      });
      checked++;
    }
    expect(checked).toBe(CASES.length);
  });

  it("8. the override route holds fee_bps to 100..10 000 (below, above, NULL and missing refused), accepts 250 which checkout then charges, and refuses the dead percent key (I4d, fix round 1)", async () => {
    const r = await cardRig("community");
    const communityBps = await planFiniteInt(sql, "community", FEE_KEY);
    expect(communityBps, "premise: the plan's rate differs from the staff deal's").not.toBe(250);

    const REFUSED: { name: string; body: Record<string, unknown> }[] = [
      { name: "0 bps", body: { int_value: 0 } },
      { name: "1 bps", body: { int_value: 1 } },
      { name: `${STAFF_BAND.min - 1} bps (below the 1% floor until batch G)`, body: { int_value: STAFF_BAND.min - 1 } },
      { name: `${STAFF_BAND.max + 1} bps (above the whole fee)`, body: { int_value: STAFF_BAND.max + 1 } },
      { name: "a NULL rate", body: { int_value: null } },
      { name: "no rate at all", body: {} },
    ];
    let checked = 0;
    for (const c of REFUSED) {
      const res = await staffWrite(r.orgId, { feature_key: FEE_KEY, ...c.body });
      expect(res.status, c.name).toBe(400);
      expect(await overrideRows(r.orgId), `${c.name}: nothing was written`).toEqual([]);
      checked++;
    }
    expect(checked).toBe(REFUSED.length);

    // The edges of the band are accepted, and 250 is the deal that stays.
    for (const ok of [STAFF_BAND.min, STAFF_BAND.max, 250]) {
      const res = await staffWrite(r.orgId, { feature_key: FEE_KEY, int_value: ok });
      expect(res.status, `${ok} bps`).toBe(200);
      expect(await overrideRows(r.orgId), `${ok} bps written`).toEqual([ok]);
    }
    // The real consumer: the next card entry is charged at the staff deal.
    const m = await mintFor(r, "staff-deal@test.local");
    expect(m.args.payment_intent_data?.application_fee_amount).toBe(cut(FEE, 250));

    // The guard is the fee key's, not every key's: another int override of 0 still writes (a cap of 0 is a real staff answer).
    const other = await staffWrite(r.orgId, { feature_key: "teams.max", int_value: 0 });
    expect(other.status).toBe(200);

    // The dead key: no charge reads `registration.fee_percent` any more, so a staff "1%" there would be charged at the plan's
    // rate. Refused, naming the key that works; nothing is written under the old key.
    for (const value of [1, 3]) {
      const legacy = await staffWrite(r.orgId, { feature_key: LEGACY_KEY, int_value: value });
      expect(legacy.status, `${LEGACY_KEY} ${value}`).toBe(400);
      expect(await legacy.text(), "the refusal names the key that works").toContain(FEE_KEY);
    }
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from org_entitlement_overrides where org_id = ${r.orgId} and feature_key = ${LEGACY_KEY}`;
    expect(n, "nothing was written under the dead key").toBe(0);
  });

  it("9. a rate of 0 never locks and the next real rate does; an empty or garbage metadata rate is no answer (fix round 1, M2)", async () => {
    const communityBps = await planFiniteInt(sql, "community", FEE_KEY);
    const communityLock = { fee_bps: communityBps, fee_percent: Math.floor(communityBps / 100) };
    expect(communityBps, "premise: the cart's rate differs from the legacy 2% case below").not.toBe(200);
    let checked = 0;

    // (a) `fee_bps: ""` is no answer (`Number("")` is a finite 0): the legacy percent beside it is the session's rate.
    {
      const r = await cardRig("community");
      const s = paidSession(await mintFor(r, "empty-bps@test.local"));
      s.metadata = { ...s.metadata, fee_bps: "", fee_percent: "2" };
      await handleRegistrationCheckoutCompleted(s);
      expect(await lockOf(r.competition.id), "(a)").toEqual({ fee_bps: 200, fee_percent: 2 });
      checked++;
    }
    // (b) garbage in `fee_bps` and no percent: no answer from the session, so the cart's own stamped rate locks.
    {
      const r = await cardRig("community");
      const s = paidSession(await mintFor(r, "garbage-bps@test.local"));
      const meta = { ...s.metadata };
      delete meta.fee_percent;
      s.metadata = { ...meta, fee_bps: "2.5x" };
      await handleRegistrationCheckoutCompleted(s);
      expect(await lockOf(r.competition.id), "(b)").toEqual(communityLock);
      checked++;
    }
    // (c) an old-app session that says `fee_percent: "0"`: a rate of 0 locks nothing, and the next real paid session locks its rate.
    {
      const r = await cardRig("community");
      const s = paidSession(await mintFor(r, "zero-percent@test.local"));
      const meta = { ...s.metadata };
      delete meta.fee_bps;
      s.metadata = { ...meta, fee_percent: "0" };
      await handleRegistrationCheckoutCompleted(s);
      expect(await lockOf(r.competition.id), "(c) the 0 locked nothing").toEqual({ fee_bps: null, fee_percent: null });
      await handleRegistrationCheckoutCompleted(paidSession(await mintFor(r, "zero-percent-next@test.local")));
      expect(await lockOf(r.competition.id), "(c) the next real rate locks").toEqual(communityLock);
      checked++;
    }
    // (d) a cart stamped 0 and a session carrying no rate (pre-V312 shape): nothing locks; then a real rate does.
    {
      const r = await cardRig("community");
      const res = await seedRegistration(r.competition.id, r.division.id, r.settings, { contactEmail: "zero-cart@test.local" });
      await sql`update registration_groups set fee_bps = 0, fee_percent = 0 where id = ${res.registration.group_id}`;
      await handleRegistrationCheckoutCompleted(fakeSession(res.registration.id, FEE));
      expect(await lockOf(r.competition.id), "(d) the 0 locked nothing").toEqual({ fee_bps: null, fee_percent: null });
      await handleRegistrationCheckoutCompleted(paidSession(await mintFor(r, "zero-cart-next@test.local")));
      expect(await lockOf(r.competition.id), "(d) the next real rate locks").toEqual(communityLock);
      checked++;
    }
    // (e) a competition already carrying a 0 lock (the old app's 0%-default incident, carried into bps by V577's trigger) is
    // NOT locked to the mint: it charges the live rate, never 0. And (Task A2b) the read and the write agree: the read treats 0
    // as unlocked, so the first paid entry LOCKS the live rate over the 0, instead of leaving a lock that never locks.
    {
      const r = await cardRig("community");
      await sql`update competitions set fee_percent = 0 where id = ${r.competition.id}`;
      expect(await lockOf(r.competition.id), "premise: the old app's 0 lock, carried").toEqual({ fee_bps: 0, fee_percent: 0 });
      const m = await mintFor(r, "zero-lock@test.local");
      expect(m.args.payment_intent_data?.application_fee_amount, "(e)").toBe(cut(FEE, communityBps));
      // A SECOND entrant, minted at a DIFFERENT rate before the first has paid (nothing is locked yet, so a staff deal on the org
      // is the live rate for the next mint). A replay of the first session would prove nothing here: it returns before the lock
      // write. This one reaches it with a rate that is not the locked one, so only first-wins keeps the lock where it is.
      const dealBps = communityBps === 250 ? 300 : 250;
      expect((await staffWrite(r.orgId, { feature_key: FEE_KEY, int_value: dealBps })).status, "the staff deal is written").toBe(200);
      const second = await mintFor(r, "zero-lock-second@test.local");
      expect(second.args.payment_intent_data?.application_fee_amount, "(e) premise: the second cart really carries the other rate").toBe(
        cut(FEE, dealBps),
      );
      expect(dealBps, "(e) premise: the two carts differ").not.toBe(communityBps);
      await handleRegistrationCheckoutCompleted(paidSession(m));
      expect(await lockOf(r.competition.id), "(e) the first paid entry locked the live rate over the 0").toEqual(communityLock);
      await handleRegistrationCheckoutCompleted(paidSession(second));
      expect(await lockOf(r.competition.id), "(e) the second paid entry, at another rate, moved nothing: the first rate stays").toEqual(
        communityLock,
      );
      checked++;
    }
    expect(checked, "anti-vacuity: every case ran").toBe(5);
  });

  it("10. the plan-cell route holds registration.fee_bps to the same band: below, above, NULL and missing refused, a valid rate written (fix round 1, I1)", async () => {
    const plan = "pro";
    const before = await planFiniteInt(sql, plan, FEE_KEY);
    const REFUSED: { name: string; body: Record<string, unknown> }[] = [
      { name: "0 bps", body: { int_value: 0 } },
      { name: `${STAFF_BAND.min - 1} bps (below the floor)`, body: { int_value: STAFF_BAND.min - 1 } },
      { name: `${STAFF_BAND.max + 1} bps (above the whole fee)`, body: { int_value: STAFF_BAND.max + 1 } },
      { name: "a NULL rate (would read as unlimited)", body: { int_value: null } },
      { name: "no rate at all (a blank cell)", body: {} },
    ];
    let checked = 0;
    try {
      for (const c of REFUSED) {
        const res = await planCellWrite({ plan_key: plan, feature_key: FEE_KEY, ...c.body });
        expect(res.status, c.name).toBe(400);
        expect(await planInt(sql, plan, FEE_KEY), `${c.name}: the cell is unchanged`).toBe(before);
        checked++;
      }
      expect(checked).toBe(REFUSED.length);
      // A valid rate is written: the plan's own current value, so the shared catalogue other suites read never moves.
      const ok = await planCellWrite({ plan_key: plan, feature_key: FEE_KEY, int_value: before });
      expect(ok.status, await ok.clone().text()).toBe(200);
      expect(await ok.json()).toMatchObject({ ok: true, data: { plan_key: plan, feature_key: FEE_KEY, int_value: before } });
    } finally {
      // A broken guard WRITES the refused value into a real plan's cell, which every parallel suite reads: put it back whatever
      // happened above, so a red here (or a mutation run) never poisons the catalogue.
      await sql`update plan_entitlements set int_value = ${before} where plan_key = ${plan} and feature_key = ${FEE_KEY}`;
      await cacheDelPattern("ent:*");
    }
  });
  it("11. the plan-cell route refuses a registration.fee_percent edit, naming registration.fee_bps, and the cell stays (Task A2b)", async () => {
    // The percent rows stay in the table for the old app until batch G, but no charge reads them: a staff edit there would look
    // like a fee change and bill nothing, the same trap the org override route already refuses.
    const plan = "pro";
    const before = await planInt(sql, plan, LEGACY_KEY);
    expect(before, "premise: the percent row exists on the plan").not.toBeNull();
    let checked = 0;
    try {
      for (const int_value of [before! + 1, before!, 0, null]) {
        const res = await planCellWrite({ plan_key: plan, feature_key: LEGACY_KEY, int_value });
        expect(res.status, `int_value ${int_value}`).toBe(400);
        const body = JSON.stringify(await res.json());
        expect(body, `int_value ${int_value}: the refusal names the key to write instead`).toContain(FEE_KEY);
        expect(await planInt(sql, plan, LEGACY_KEY), `int_value ${int_value}: the cell is unchanged`).toBe(before);
        checked++;
      }
      expect(checked, "anti-vacuity: every value was tried").toBe(4);
      // The pair: another key on the same plan is still writable through the same route (the guard is the key, not the route).
      const other = await planInt(sql, plan, "divisions.per_competition.max");
      const ok = await planCellWrite({ plan_key: plan, feature_key: "divisions.per_competition.max", int_value: other });
      expect(ok.status, await ok.clone().text()).toBe(200);
    } finally {
      await sql`update plan_entitlements set int_value = ${before} where plan_key = ${plan} and feature_key = ${LEGACY_KEY}`;
      await cacheDelPattern("ent:*");
    }
  });
});

/** A staff fee override written straight to the table: the admin route refuses these values (I4d), which is exactly why the
 *  resolver must refuse them too. */
async function override(orgId: string, bps: number | null): Promise<void> {
  await sql`
    insert into org_entitlement_overrides (org_id, feature_key, bool_value, int_value, reason)
    values (${orgId}, ${FEE_KEY}, null, ${bps}, 'registration-fee-bps test')`;
  await invalidateOrgEntitlements(orgId);
}

async function expectRefused(r: CardRig, name: string): Promise<void> {
  const res = await seedRegistration(r.competition.id, r.division.id, r.settings, { contactEmail: `refused-${randomUUID().slice(0, 6)}@test.local` });
  stripeMock.checkoutCreate.mockClear();
  await expect(
    resumeRegistrationCheckout(res.registration.id, res.access_token, "http://test.local"),
    name,
  ).rejects.toMatchObject({ status: 500, code: "fee_rate_unread" });
  expect(stripeMock.checkoutCreate, `${name}: no Stripe session was created`).not.toHaveBeenCalled();
  const cart = await loadWithGroup(res.registration.id);
  expect({ session: cart.checkout_session_id, fee_bps: cart.fee_bps }, `${name}: the cart was not stamped`).toEqual({ session: null, fee_bps: null });
}

/** The real staff route, as the /admin/orgs/[id] overrides editor calls it. */
async function staffWrite(orgId: string, body: Record<string, unknown>): Promise<Response> {
  return postOverride(
    new Request(`http://test/api/admin/orgs/${orgId}/entitlement-override`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reason: "fee deal", ...body }),
    }),
    { params: Promise.resolve({ id: orgId }) },
  );
}

async function overrideRows(orgId: string): Promise<(number | null)[]> {
  const rows = await sql<{ int_value: number | null }[]>`
    select int_value from org_entitlement_overrides where org_id = ${orgId} and feature_key = ${FEE_KEY}`;
  return rows.map((row) => row.int_value);
}

/** The real staff plan-cell route, as the /admin entitlements matrix calls it. */
async function planCellWrite(body: Record<string, unknown>): Promise<Response> {
  return patchPlanCell(
    new Request("http://test/api/admin/entitlements", {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
  );
}
