// The payer gate (`requireBillingOwner`, server/usecases/billing-manage.ts) — the ONE check standing between a signed-in customer and
// someone else's subscription on every payer-gated /api/billing/* route (cancel, interval, promo, tax id, payment methods, retry,
// address, the checkouts and this one). It compares the caller with the billing GROUP's payer (`subscriptions.owner_user_id`), never
// with the organisation's owner: billing belongs to the group, and after an ownership transfer the two are different people by design.
//
// Pinned here, through a real route, because making extra organisation places staff-only removed the only two real witnesses it had (the extra-orgs
// route's IDOR case and its smoke non-payer arm went with the customer's purchase of extra organisation places). Every other test
// that reaches the gate mocks it. POST /api/billing/extra-seats is the natural home: its usecase calls the gate FIRST, before any
// Stripe call (`setExtraSeats`, server/usecases/extra-seats.ts).
//
// These tests assert the money as well as the status: a refusal must leave the other bill's items exactly as they were, and must not
// have reached Stripe at all. The paired admit case proves the same harness DOES reach Stripe for the bill's own payer, so "Stripe was
// never called" is a witness and not a harness that cannot call it.
//
// DB-backed: only `requireUser`, the cookie and the request headers are doubled, so the REAL requireBillingOwner reads REAL
// subscriptions rows. Real Postgres required; skipped without DATABASE_URL.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type { User } from "@/lib/types";

// The entitlement/slug caches would otherwise answer a stale org row between tests in this file.
vi.mock("@/lib/cache", () => ({
  cacheEnabled: () => false,
  cacheGet: async () => null,
  cacheSet: async () => {},
  cacheDel: async () => {},
  cacheDelPattern: async () => {},
  incrWindow: async () => ({ count: 1, ttlMs: 60_000 }),
}));

/** A miniature Stripe: one item list per subscription id, mutated in place, and a count of every call any caller made to it. */
const stripeState = vi.hoisted(() => ({
  subs: new Map<string, { id: string; items: { id: string; quantity: number; metadata: Record<string, string>; price: { lookup_key: string } }[] }>(),
  calls: 0,
}));
vi.mock("@/lib/stripe", () => ({
  getStripe: () => ({
    subscriptions: {
      retrieve: async (id: string) => {
        stripeState.calls += 1;
        const sub = stripeState.subs.get(id);
        if (!sub) throw new Error(`test stripe: no subscription ${id}`);
        return { id: sub.id, items: { data: sub.items.map((i) => ({ ...i })) } };
      },
    },
    subscriptionItems: {
      create: async (params: { subscription: string; quantity: number; metadata: Record<string, string> }) => {
        stripeState.calls += 1;
        const sub = stripeState.subs.get(params.subscription);
        if (!sub) throw new Error(`test stripe: no subscription ${params.subscription}`);
        const item = { id: `si_${randomUUID().slice(0, 8)}`, quantity: params.quantity, metadata: params.metadata, price: { lookup_key: "seazn_seat_monthly" } };
        sub.items.push(item);
        return item;
      },
      update: async (itemId: string, params: { quantity?: number }) => {
        stripeState.calls += 1;
        for (const sub of stripeState.subs.values()) {
          const item = sub.items.find((i) => i.id === itemId);
          if (item && params.quantity !== undefined) item.quantity = params.quantity;
        }
        return { id: itemId };
      },
      del: async (itemId: string) => {
        stripeState.calls += 1;
        for (const sub of stripeState.subs.values()) {
          const at = sub.items.findIndex((i) => i.id === itemId);
          if (at >= 0) sub.items.splice(at, 1);
        }
        return { id: itemId, deleted: true };
      },
    },
    prices: {
      list: async () => {
        stripeState.calls += 1;
        return { data: [{ id: "price_seat_test" }] };
      },
    },
  }),
}));

/** The session: `userId` is the signed-in caller, `cookieOrgId` the `seazn_org` cookie. */
const authState = vi.hoisted(() => ({ userId: "", cookieOrgId: null as string | null }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  const me = async () => ({ id: authState.userId }) as unknown as User;
  return { ...actual, requireUser: me, getCurrentUser: me, getActiveOrgId: async () => authState.cookieOrgId };
});

/** The request's own headers: `orgScope` is the `x-seazn-org` the page the caller is looking at stamps. */
const headerState = vi.hoisted(() => ({ orgScope: null as string | null }));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(headerState.orgScope ? { "x-seazn-org": headerState.orgScope } : {}),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));

import { sql } from "@/lib/db";
import { createOrgForUser } from "@/lib/auth";
import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { POST } from "@/app/api/billing/extra-seats/route";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const PAYER_ONLY = "Only the person who pays for this billing group can manage its subscription.";

async function makeUser(): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified)
    values (${`payer-gate-${uniq()}@test.local`}, 'Payer Gate User', true) returning id`;
  return row!.id;
}

/** A live Pro bill of one organisation, owned and paid for by `payerId`, whose Stripe subscription holds `seats` extra seats for it. */
async function makeBill(payerId: string, seats: number): Promise<{ orgId: string; orgSlug: string; stripeSubId: string }> {
  const org = await createOrgForUser(payerId, `Payer Gate ${uniq()}`, { source: "manual" });
  const groupId = await setOrgPlan(org.id, "pro");
  const stripeSubId = `sub_${uniq()}`;
  await sql`
    update subscriptions set stripe_subscription_id = ${stripeSubId}, owner_user_id = ${payerId}, status = 'active'
     where id = ${groupId}`;
  stripeState.subs.set(stripeSubId, {
    id: stripeSubId,
    items: seats > 0 ? [{ id: `si_${uniq()}`, quantity: seats, metadata: { target_org_id: org.id, feature_key: "members.max" }, price: { lookup_key: "seazn_seat_monthly" } }] : [],
  });
  const [row] = await sql<{ slug: string }[]>`select slug from organizations where id = ${org.id}`;
  return { orgId: org.id, orgSlug: row!.slug, stripeSubId };
}

/** The bill's items as Stripe holds them: id and quantity, in order. */
const itemsOf = (stripeSubId: string) => (stripeState.subs.get(stripeSubId)?.items ?? []).map((i) => [i.id, i.quantity]);

async function postSeats(seats: number): Promise<{ status: number; error: unknown }> {
  const res = await POST(
    new Request("http://test.local/api/billing/extra-seats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ seats }),
    }),
  );
  const json = (await res.json()) as { error?: unknown };
  return { status: res.status, error: json.error };
}

describe.skipIf(!HAS_DB)("POST /api/billing/extra-seats — only the bill's payer gets past the gate", () => {
  beforeEach(() => {
    stripeState.subs.clear();
    stripeState.calls = 0;
    authState.userId = "";
    authState.cookieOrgId = null;
    headerState.orgScope = null;
  });

  it("admits the bill's own payer: Stripe is reached and the seats land on their bill (the pair the refusals need)", async () => {
    const payer = await makeUser();
    const mine = await makeBill(payer, 0);
    authState.userId = payer;
    authState.cookieOrgId = mine.orgId;
    headerState.orgScope = mine.orgSlug;

    const res = await postSeats(2);

    expect(res.status).toBe(200);
    expect(stripeState.calls, "the harness does reach Stripe for the payer").toBeGreaterThan(0);
    expect(itemsOf(mine.stripeSubId).map(([, q]) => q)).toEqual([2]);
  });

  it("refuses 403 a payer whose request NAMES another payer's organisation, before any Stripe call; that bill is untouched", async () => {
    const payer = await makeUser();
    const stranger = await makeUser();
    const mine = await makeBill(payer, 0);
    const theirs = await makeBill(stranger, 4);
    const theirsBefore = itemsOf(theirs.stripeSubId);
    // The payer is signed in and their own cookie is fine; the header names the other bill (a forged or stale `x-seazn-org`).
    authState.userId = payer;
    authState.cookieOrgId = mine.orgId;
    headerState.orgScope = theirs.orgSlug;

    const res = await postSeats(9);

    expect(res.status).toBe(403);
    expect(res.error).toBe(PAYER_ONLY);
    expect(stripeState.calls, "refused before any Stripe call").toBe(0);
    expect(itemsOf(theirs.stripeSubId), "the other payer's bill is exactly as it was").toEqual(theirsBefore);
    expect(itemsOf(mine.stripeSubId), "and nothing landed on the caller's own bill either").toEqual([]);
  });

  it("refuses 403 the OWNER of an organisation whose bill someone else pays (cookie only), before any Stripe call", async () => {
    // After an ownership transfer the organisation's owner and the group's payer are different people by design: the owner runs the
    // club, the payer's card pays for it. The owner must not be able to change the payer's subscription.
    const payer = await makeUser();
    const owner = await makeUser();
    const bill = await makeBill(payer, 3);
    await sql`insert into org_members (org_id, user_id, role) values (${bill.orgId}, ${owner}, 'owner')`;
    const before = itemsOf(bill.stripeSubId);
    authState.userId = owner;
    authState.cookieOrgId = bill.orgId;
    headerState.orgScope = null;

    const res = await postSeats(0);

    expect(res.status).toBe(403);
    expect(res.error).toBe(PAYER_ONLY);
    expect(stripeState.calls, "refused before any Stripe call").toBe(0);
    expect(itemsOf(bill.stripeSubId), "the payer's seats are not removed").toEqual(before);
  });

  it("a second refused call is refused the same way (the gate holds on a retry)", async () => {
    const payer = await makeUser();
    const stranger = await makeUser();
    await makeBill(payer, 0);
    const theirs = await makeBill(stranger, 1);
    const before = itemsOf(theirs.stripeSubId);
    authState.userId = payer;
    headerState.orgScope = theirs.orgSlug;

    const statuses = [(await postSeats(5)).status, (await postSeats(5)).status];

    expect(statuses).toEqual([403, 403]);
    expect(stripeState.calls).toBe(0);
    expect(itemsOf(theirs.stripeSubId)).toEqual(before);
  });
});
