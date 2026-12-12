// Event Pass programme, Task C4, rule 1 (owner, 2026-12-08): an online sponsor invoice that was SENT before the plan ended can still be PAID.
//
// What the rule says, and what it leaves alone:
//   - the plan (`sponsors.monetize`) is asked when an online deal is made and when its invoice is sent or sent again: that does not move;
//   - it is NOT asked when the sponsor pays an invoice that already went out. The sponsor is a third party mid-payment: the pass ending, or the club
//     leaving Pro, must not turn a promised invoice into "Card payment isn't available";
//   - Stripe Connect still has to take the charge (the one reason the page still gives);
//   - a cancelled or replaced invoice, a draft, and an offline invoice still cannot be paid by card.
//
// Both ways of losing the plan are driven through the REAL producers (createDeal, sendDealInvoice, the pay route, the payment webhook): the pass
// ends (a Community org, a pass on the deal's competition, the 30 days run out) and the club leaves Pro (an org-wide deal, the plan row moves).
//
// Where the expected values come from, never from the code under test:
//   - the platform's cut of a sponsorship is a FIXED 5% on every plan (owner ruling 2026-11-16, `lib/sponsor-deal-policy.ts` says the same): 1250 on
//     the rig's 25_000. The plan's entry-fee rate would be 2.5% on a pass and 3% on Pro, so the same sum is 625 or 750 there: the "before" mints below
//     are the witnesses that the cut does not follow the plan, and the "after" mints must equal them;
//   - the destination is the organisation's own connected account, read from its row, and differs from every other rig organisation's;
//   - the pass's hours are the design's (30 days = 720 h, stop 90 days = 2160 h), typed here; every instant sits a day or more from a boundary.
// Another sport: not applicable (a deal reads no sport).
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { Tx } from "@/lib/db";

const ctx = vi.hoisted(() => ({ locale: "en" as const }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => ctx.locale }));
const stripe = vi.hoisted(() => ({ create: vi.fn(), retrieve: vi.fn(), expire: vi.fn(), refund: vi.fn() }));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    checkout: { sessions: { create: stripe.create, retrieve: stripe.retrieve, expire: stripe.expire } },
    refunds: { create: stripe.refund },
  }),
}));
const deliverMock = vi.hoisted(() => vi.fn());
vi.mock("@/server/email-outbox/transport", () => ({ deliver: deliverMock }));
const minted = vi.hoisted(() => [] as { dealId: string; token: string }[]);
vi.mock("@/server/sponsors/invoice-doc", async (importOriginal) => {
  const orig = await importOriginal<typeof import("@/server/sponsors/invoice-doc")>();
  return {
    ...orig,
    mintInvoiceToken: vi.fn(async (tx: Tx, dealId: string) => {
      const token = await orig.mintInvoiceToken(tx, dealId);
      minted.push({ dealId, token });
      return token;
    }),
  };
});

import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { __setRateLimitCounterForTests } from "@/lib/rate-limit";
import { invoicePath } from "@/lib/sponsor-invoice";
import { POST as postPay } from "@/app/(public)/r/sponsor/invoice/[token]/pay/route";
import { stubOutboxEnv } from "@/server/usecases/__tests__/_invite-mail";
import { createDeal, endDealNow, payInvoice, sendDealInvoice } from "@/server/usecases/sponsor-deals";
import { handleSponsorPaymentSucceeded } from "@/server/usecases/sponsors";
import { assertOnlineAllowed } from "../deal-gates";
import { invoiceDocByToken } from "../invoice-doc";
import { ORIGIN, cleanUp, dealInput, idempotentCreate, rigOrg, rigPackage, rigSponsor, uniq, type RigOrg } from "./_invoice-rig";

const HAS_DB = !!process.env.DATABASE_URL;

/** The platform's cut of a sponsorship, on the rig package's price: 5% of 25_000 (owner ruling 2026-11-16). */
const PRICE = 25_000;
/** What the Stripe stand-in's Checkout links look like (`_invoice-rig` `session`): a refusal answers 303 too, back to the invoice page, so the status alone proves nothing. */
const CHECKOUT = /^https:\/\/checkout\.stripe\.test\//;
const FIXED_CUT = 1_250;

beforeEach(() => {
  minted.length = 0;
  stubOutboxEnv();
  deliverMock.mockReset().mockImplementation(async () => ({ ok: true, providerId: `re_${uniq()}` }));
  stripe.create.mockReset().mockImplementation(idempotentCreate());
  stripe.retrieve.mockReset().mockImplementation(async (id: string) => ({ id, status: "open" }));
  stripe.expire.mockReset().mockImplementation(async (id: string) => ({ id, status: "expired" }));
  stripe.refund.mockReset();
  __setRateLimitCounterForTests(async () => ({ count: 1, ttlMs: 30_000 }));
});
afterAll(async () => {
  __setRateLimitCounterForTests(null);
  if (HAS_DB) await cleanUp();
});

const tokenOf = (dealId: string) => {
  const mine = minted.filter((m) => m.dealId === dealId);
  expect(mine.length, `premise: a token minted for ${dealId}`).toBeGreaterThan(0);
  return mine.at(-1)!.token;
};
const stripeCalls = () => stripe.create.mock.calls.length + stripe.retrieve.mock.calls.length + stripe.expire.mock.calls.length;
const clearStripe = () => {
  stripe.create.mockClear();
  stripe.retrieve.mockClear();
  stripe.expire.mockClear();
};
const pay = (token: string) =>
  postPay(new Request(`${ORIGIN}/r/sponsor/invoice/${token}/pay`, { method: "POST", headers: { "x-forwarded-for": "198.51.100.7" } }), {
    params: Promise.resolve({ token }),
  });
const refusal = async (f: () => Promise<unknown>): Promise<{ status?: number; code?: string; featureKey?: string }> =>
  f().then(
    () => ({}),
    (e) => e as { status?: number; code?: string; featureKey?: string },
  );
const dealCount = async (orgId: string) => (await sql<{ n: number }[]>`select count(*)::int as n from sponsor_orders where org_id = ${orgId}`)[0]!.n;
const lastInvoiceNumber = async (orgId: string) =>
  (await sql<{ last_number: number }[]>`select last_number from sponsor_invoice_counters where org_id = ${orgId}`)[0]?.last_number ?? 0;
/** The deal's stored session is about to lapse, so the next pay retires it and mints a fresh one. */
const makeStale = (dealId: string) => sql`update sponsor_orders set checkout_expires_at = now() + interval '1 minute' where id = ${dealId}`;
/** The params the last Checkout session was minted with. */
const lastMint = () => stripe.create.mock.calls.at(-1)![0] as {
  metadata: Record<string, string>;
  payment_intent_data: { application_fee_amount: number; transfer_data: { destination: string }; metadata: Record<string, string> };
};
async function connectedAccount(orgId: string): Promise<string> {
  const [row] = await sql<{ stripe_account_id: string }[]>`select stripe_account_id from organizations where id = ${orgId}`;
  return row!.stripe_account_id;
}

interface Arm {
  label: string;
  /** An org, a deal on its scope and the means to take the plan away. */
  build: () => Promise<{ o: RigOrg; competitionId: string | null; end: () => Promise<void> }>;
}

/** Hours of a forged pass: the design's window (30 days) and stop (90 days), a day or more from every boundary. */
async function forgedPass(o: RigOrg, state: "live" | "ended"): Promise<{ competitionId: string; end: () => Promise<void> }> {
  const [comp] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, status) values (${o.orgId}, ${`Cup ${uniq()}`}, ${`cup-${uniq()}`}, 'live') returning id`;
  const set = (boughtHoursAgo: number, firstMatchHoursAgo: number) =>
    sql`
      insert into competition_passes (competition_id, org_id, purchased_at, clock_started_at, safety_stop_at)
      values (${comp!.id}, ${o.orgId}, now() - make_interval(hours => ${boughtHoursAgo}), now() - make_interval(hours => ${firstMatchHoursAgo}),
              now() - make_interval(hours => ${boughtHoursAgo}) + make_interval(hours => 2160))
      on conflict (competition_id) do update set purchased_at = excluded.purchased_at, clock_started_at = excluded.clock_started_at,
                                                safety_stop_at = excluded.safety_stop_at`;
  // Bought 10 days ago, first match 9 days ago: 21 days of the 30 are left. Then ended: first match 31 days ago.
  await set(240, 216);
  if (state === "ended") await set(1000, 744);
  await invalidateOrgEntitlements(o.orgId);
  return {
    competitionId: comp!.id,
    end: async () => {
      await set(1000, 744);
      await invalidateOrgEntitlements(o.orgId);
    },
  };
}

const ARMS: Arm[] = [
  {
    label: "the pass ends",
    build: async () => {
      const o = await rigOrg({ plan: "community" });
      const pass = await forgedPass(o, "live");
      return { o, competitionId: pass.competitionId, end: pass.end };
    },
  },
  {
    label: "the club leaves Pro",
    build: async () => {
      const o = await rigOrg({ plan: "pro" });
      return {
        o,
        competitionId: null,
        end: async () => {
          await setOrgPlan(o.orgId, "community");
          await invalidateOrgEntitlements(o.orgId);
        },
      };
    },
  },
];

/** An online deal made by the real createDeal on the arm's scope, its invoice sent. */
async function sentDeal(arm: Arm) {
  const built = await arm.build();
  const p = await rigPackage(built.o, { price: PRICE });
  const s = await rigSponsor(built.o);
  const out = await createDeal(built.o.auth, s.id, dealInput(p.id, { payment_method: "online", competition_id: built.competitionId }), ORIGIN);
  return { ...built, packageId: p.id, sponsorId: s.id, id: out.deal.id, token: tokenOf(out.deal.id) };
}

describe.skipIf(!HAS_DB)("a sent online invoice is paid after the plan ends (C4 rule 1)", () => {
  it.each(ARMS)("$label: the page offers the card, pay reaches Stripe at the fixed cut to the club's own account, and the webhook pays the deal", async (arm) => {
    const d = await sentDeal(arm);
    // Premises: the invoice is payable while the plan applies, the first session was minted at the FIXED cut (the plan's own rate would differ:
    // 2.5% on a pass, 3% on Pro), and after `end()` the plan really is gone (the gate that makes and sends an invoice refuses).
    expect(await invoiceDocByToken(d.token), "premise: payable while the plan applies").toMatchObject({ state: "unpaid", payable: true, cardUnavailable: false });
    expect(lastMint().payment_intent_data.application_fee_amount, "premise: the first session's cut").toBe(FIXED_CUT);
    await d.end();
    expect(await refusal(() => assertOnlineAllowed(d.o.orgId, d.competitionId)), "premise: the plan is gone").toMatchObject({ status: 402 });

    // The page: the card is offered, the club-cannot-take-cards sentence is not.
    expect(await invoiceDocByToken(d.token)).toMatchObject({ state: "unpaid", payable: true, cardUnavailable: false });

    // Pay with the stored session still open: the sponsor is sent to it, nothing minted.
    clearStripe();
    const reused = await pay(d.token);
    const [{ checkout_url }] = await sql<{ checkout_url: string }[]>`select checkout_url from sponsor_orders where id = ${d.id}`;
    expect(reused.headers.get("location")).toBe(checkout_url);
    expect(stripe.create).not.toHaveBeenCalled();

    // Pay when a new session is needed: minted now, after the plan ended, at the fixed cut, to this organisation's connected account.
    await makeStale(d.id);
    clearStripe();
    const fresh = await pay(d.token);
    expect(fresh.headers.get("location")).toMatch(CHECKOUT);
    expect(fresh.headers.get("location")).not.toBe(checkout_url);
    expect(stripe.create).toHaveBeenCalledTimes(1);
    const mint = lastMint();
    const account = await connectedAccount(d.o.orgId);
    expect(mint.payment_intent_data.application_fee_amount).toBe(FIXED_CUT);
    expect(mint.payment_intent_data.transfer_data.destination).toBe(account);
    const [stranger] = await sql<{ stripe_account_id: string }[]>`
      select stripe_account_id from organizations where stripe_account_id is not null and id <> ${d.o.orgId} limit 1`;
    expect(stranger?.stripe_account_id ?? "none", "premise: another organisation has another account").not.toBe(account);
    expect(mint.metadata).toMatchObject({ kind: "sponsor", order_id: d.id, org_id: d.o.orgId });
    expect(mint.payment_intent_data.metadata).toMatchObject({ kind: "sponsor", order_id: d.id, org_id: d.o.orgId });

    // The money arrives: the webhook takes no plan gate, so the deal is paid and the page reads Paid.
    await handleSponsorPaymentSucceeded({ id: `pi_${uniq()}`, metadata: { kind: "sponsor", order_id: d.id, org_id: d.o.orgId } } as never);
    const [row] = await sql<{ status: string }[]>`select status from sponsor_orders where id = ${d.id}`;
    expect(row!.status).toBe("paid");
    expect(await invoiceDocByToken(d.token)).toMatchObject({ state: "paid", payable: false });
  });

  it.each(ARMS)("$label: what the plan still gates stays refused - a resend, and a new online deal (402 sponsors.monetize), nothing minted", async (arm) => {
    const d = await sentDeal(arm);
    await d.end();
    clearStripe();
    await makeStale(d.id);
    // A resend would rotate the token and mint a session: the plan is asked, as it was.
    expect(await refusal(() => sendDealInvoice(d.o.auth, d.id, ORIGIN))).toMatchObject({ status: 402, featureKey: "sponsors.monetize" });
    // A new online deal. An ORG-WIDE one reaches createDeal's own plan gate in BOTH arms (the placement gate passes a partner on the whole org),
    // so the refusal is `sponsors.monetize` itself - and it is refused BEFORE anything is written: no deal row, no invoice number used. Without
    // the gate in createDeal the send at the end of the same call would still refuse (the same 402), but only after a draft row and a number
    // were spent, so the featureKey alone could not tell the two apart; the row count and the number can.
    const other = await rigSponsor(d.o);
    const dealsBefore = await dealCount(d.o.orgId);
    const numberBefore = await lastInvoiceNumber(d.o.orgId);
    expect(dealsBefore, "premise: the org holds the sent deal").toBeGreaterThan(0);
    expect(numberBefore, "premise: a number was used by the sent deal").toBeGreaterThan(0);
    const again = await refusal(() => createDeal(d.o.auth, other.id, dealInput(d.packageId, { payment_method: "online", competition_id: null }), ORIGIN));
    expect(again, "an org-wide online deal after the plan ended").toMatchObject({ status: 402, featureKey: "sponsors.monetize" });
    expect(await dealCount(d.o.orgId), "the refused deal wrote no row").toBe(dealsBefore);
    expect(await lastInvoiceNumber(d.o.orgId), "...and used no invoice number").toBe(numberBefore);
    // On the pass's own competition the placement gate (sponsors.tiers) answers first: still a 402 and still nothing written. Only the pass arm
    // has a competition scope to try.
    if (d.competitionId !== null) {
      const scoped = await refusal(() => createDeal(d.o.auth, other.id, dealInput(d.packageId, { payment_method: "online", competition_id: d.competitionId }), ORIGIN));
      expect(scoped, "an online deal scoped to the competition whose pass ended").toMatchObject({ status: 402, featureKey: "sponsors.tiers" });
      expect(await dealCount(d.o.orgId)).toBe(dealsBefore);
      expect(await lastInvoiceNumber(d.o.orgId)).toBe(numberBefore);
    }
    expect(stripe.create, "no session for a refused send or a refused deal").not.toHaveBeenCalled();
    // The old link still opens the invoice: the refusal rotated nothing.
    expect(await invoiceDocByToken(d.token)).toMatchObject({ state: "unpaid", payable: true });
  });

  it.each(ARMS)("$label: Connect that no longer takes charges is still the one thing that stops a payment (409 connect_required), and the page says so", async (arm) => {
    const d = await sentDeal(arm);
    await d.end();
    await sql`update organizations set stripe_charges_enabled = false where id = ${d.o.orgId}`;
    expect(await invoiceDocByToken(d.token)).toMatchObject({ state: "unpaid", payable: false, cardUnavailable: true });
    clearStripe();
    expect(await refusal(() => payInvoice(d.token, ORIGIN))).toMatchObject({ status: 409, code: "connect_required" });
    expect(stripeCalls()).toBe(0);
    // The positive pair: Connect back, the same invoice pays.
    await sql`update organizations set stripe_charges_enabled = true where id = ${d.o.orgId}`;
    expect(await invoiceDocByToken(d.token)).toMatchObject({ payable: true, cardUnavailable: false });
    expect((await pay(d.token)).headers.get("location"), "to Stripe's Checkout, not back to the page").toMatch(CHECKOUT);
  });

  it.each(ARMS)("$label: a CANCELLED invoice is not paid (End now), a REPLACED one is not (its old link opens nothing), and the new link pays", async (arm) => {
    // Replaced: the club sends the invoice again while it still may. The old link opens nothing, the new one is the invoice.
    const d = await sentDeal(arm);
    const oldToken = d.token;
    await sendDealInvoice(d.o.auth, d.id, ORIGIN);
    const newToken = tokenOf(d.id);
    expect(newToken, "premise: the resend rotated the link").not.toBe(oldToken);
    await d.end();
    clearStripe();
    expect((await pay(oldToken)).status, "the replaced link").toBe(404);
    expect(await invoiceDocByToken(oldToken)).toBeNull();
    expect(stripeCalls()).toBe(0);
    expect((await pay(newToken)).headers.get("location"), "the new link goes to Stripe's Checkout").toMatch(CHECKOUT);

    // Cancelled: the club ends the deal. The invoice reads void and a card payment is refused, back to the page.
    const c = await sentDeal(arm);
    await c.end();
    await endDealNow(c.o.auth, c.id);
    expect(await invoiceDocByToken(c.token)).toMatchObject({ state: "void", payable: false });
    clearStripe();
    const res = await pay(c.token);
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe(invoicePath(c.token));
    expect(stripeCalls(), "nothing at Stripe for a cancelled invoice").toBe(0);
  });

  it.each(ARMS)("$label: an invoice that was never sent (a draft) is not payable either - the rule is for what already went out", async (arm) => {
    const built = await arm.build();
    const p = await rigPackage(built.o, { price: PRICE });
    const s = await rigSponsor(built.o);
    stripe.create.mockRejectedValueOnce(new Error("stripe down"));
    await expect(createDeal(built.o.auth, s.id, dealInput(p.id, { payment_method: "online", competition_id: built.competitionId }), ORIGIN)).rejects.toMatchObject({ status: 502 });
    const [row] = await sql<{ id: string }[]>`select id from sponsor_orders where org_id = ${built.o.orgId} and package_id = ${p.id}`;
    const token = tokenOf(row!.id);
    await built.end();
    clearStripe();
    expect(await invoiceDocByToken(token)).toMatchObject({ payable: false });
    expect(await refusal(() => payInvoice(token, ORIGIN))).toMatchObject({ status: 409, code: "deal_not_payable" });
    expect(stripeCalls()).toBe(0);
  });

  it("the arms are counted: both ways of losing the plan ran", () => {
    expect(ARMS.map((a) => a.label)).toEqual(["the pass ends", "the club leaves Pro"]);
  });
});
