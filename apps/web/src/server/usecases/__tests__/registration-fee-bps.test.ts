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
// deleted the way a refund or a lost dispute does), the empty case (no fee row at all: the refusal). Another sport: N/A, the fee
// has no sport input (the rig's division is `generic`, the registration suite's own sport).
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

import { POST as postOverride } from "@/app/api/admin/orgs/[id]/entitlement-override/route";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { planFiniteInt } from "@/lib/__tests__/_plan-catalogue";
import type { AnyPlanKey } from "@/lib/currency";
import { handleRegistrationCheckoutCompleted, putRegistrationSettings, resumeRegistrationCheckout } from "../registrations";
import { SETTINGS_BASE, asOwner, fakeSession, loadWithGroup, makeUser, rig, seedOrg, seedRegistration } from "./_registration-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;
/** An entry fee whose cut differs at every rate in play: 250 bps -> 50, 300 -> 60, 500 -> 100, the old 2% -> 40. */
const FEE = 1999;
const FEE_KEY = "registration.fee_bps";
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

  it("5. a missing, zero, null or out-of-range fee row refuses paid checkout fee_rate_unread and creates no session (I4c)", async () => {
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

    // The empty case: a plan with no fee row at all. The resolver reads a missing int row as 0, which must refuse, never fall
    // through to the admin platform default (FP16).
    const planKey = `tmp_no_fee_${randomUUID().slice(0, 8)}`;
    await sql`insert into plans (key, name) values (${planKey}, ${"Temp " + planKey})`;
    try {
      const [{ rows }] = await sql<{ rows: number }[]>`
        select count(*)::int as rows from plan_entitlements where plan_key = ${planKey} and feature_key = ${FEE_KEY}`;
      expect(rows, "premise: the temporary plan carries no fee row").toBe(0);
      const r = await cardRig("community");
      await setOrgPlan(r.orgId, planKey as AnyPlanKey);
      await invalidateOrgEntitlements(r.orgId);
      await expectRefused(r, "a plan with no fee row");
      checked++;
    } finally {
      await sql`update subscriptions set plan_key = 'community' where plan_key = ${planKey}`;
      await sql`delete from plans where key = ${planKey}`;
    }
    expect(checked, "anti-vacuity: every refusal case ran").toBe(refusals.length + 1);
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

  it("8. the override route refuses fee_bps 0, 10 001 and a valueless write, accepts 250, and checkout then charges 250 (I4d)", async () => {
    const r = await cardRig("community");
    const communityBps = await planFiniteInt(sql, "community", FEE_KEY);
    expect(communityBps, "premise: the plan's rate differs from the staff deal's").not.toBe(250);

    const REFUSED: { name: string; body: Record<string, unknown> }[] = [
      { name: "0 bps", body: { int_value: 0 } },
      { name: "10 001 bps (above the whole fee)", body: { int_value: 10_001 } },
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
    for (const ok of [1, 10_000, 250]) {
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
