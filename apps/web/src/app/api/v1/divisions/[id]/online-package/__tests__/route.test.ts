// Online Chess credits Task 5 — GET and POST /divisions/{id}/online-package over HTTP: the wire shapes (each response parsed by
// its own zod contract, the one the served OpenAPI is derived from), who may call, the strict body, and that every refusal
// carries its code and writes nothing. The usecase's own behaviour (every money case) is online-package/__tests__/pay.test.ts's.
//
// single-sport: Online Chess is boardgame only (online-play.ts `supportsOnlinePlay`).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const authState = vi.hoisted(() => ({ userId: "" }));
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return {
    ...actual,
    requireUser: async () => ({ id: authState.userId }),
    getCurrentUser: async () => ({ id: authState.userId }),
    getActiveOrgId: async () => null,
  };
});
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
// PostHog answers OFF; ONLINE_CHESS_ALWAYS=1 (beforeAll) is what offers Online Chess here.
vi.mock("@/lib/posthog-server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/posthog-server")>();
  return { ...actual, isServerFeatureEnabled: vi.fn(async () => false) };
});

import { setOrgPlan } from "@/lib/__tests__/_billing-group";
import { sql } from "@/lib/db";
import { invalidateOrgEntitlements } from "@/lib/entitlements";
import { ONLINE_SIZES, ONLINE_SIZES_STORED, packagePrice } from "@/lib/online-chess-package";
import { ONLINE_MAX_OWED, OnlinePackagePayInput, OnlinePackagePayResult, OnlinePackageQuote } from "@/server/api-v1/schemas";
import { createApiKey } from "@/server/usecases/api-keys";
import { forgetOnlineChessFlagCache } from "@/server/usecases/external-play/online-chess-flag";
import { recordPurchase } from "@/server/usecases/stream-credits";
import { liftEntrantLimit, oldRatePackage } from "@/server/usecases/online-package/__tests__/_oc-rig";
import { GET as quoteRoute, POST as payRoute } from "@/app/api/v1/divisions/[id]/online-package/route";

const HAS_DB = !!process.env.DATABASE_URL;
const ALWAYS = process.env.ONLINE_CHESS_ALWAYS;
/** The catalogue's credits per 16 players for the Pro plan the rig's org is on (V577: community 2, pro 2). */
const CATALOGUE_RATE = 2;
/** Global Constraints' table (at one credit per 16: 32 → 2 and 64 → 4 without cameras, 32 → 4 with) times the catalogue's rate. */
const PRICE = { 32: 2 * CATALOGUE_RATE, 64: 4 * CATALOGUE_RATE, cams32: 4 * CATALOGUE_RATE } as const;

beforeAll(() => {
  process.env.ONLINE_CHESS_ALWAYS = "1";
  forgetOnlineChessFlagCache();
});
beforeEach(() => {
  authState.userId = "";
});
afterAll(async () => {
  if (ALWAYS === undefined) delete process.env.ONLINE_CHESS_ALWAYS;
  else process.env.ONLINE_CHESS_ALWAYS = ALWAYS;
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

const suffix = (): string => randomUUID().replaceAll("-", "").slice(0, 12);
const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
type Envelope = { ok: boolean; data?: unknown; error?: { code?: string; message: string; [k: string]: unknown } };
async function read(res: Response) {
  return { status: res.status, body: (await res.json()) as Envelope };
}
const get = (divisionId: string, query: string, headers: Record<string, string> = {}) =>
  quoteRoute(new Request(`https://test.local/api/v1/divisions/${divisionId}/online-package?${query}`, { headers }), ctx(divisionId));
const post = (divisionId: string, body: unknown, headers: Record<string, string> = {}) =>
  payRoute(
    new Request(`https://test.local/api/v1/divisions/${divisionId}/online-package`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    }),
    ctx(divisionId),
  );

interface Rig { orgId: string; ownerId: string; divisionId: string; packageId: string }

/** A pro org, its owner, one online chess division with its UNPAID package at 32, and `pack` bought credits. */
async function rig(pack = 10): Promise<Rig> {
  const s = suffix();
  const [org] = await sql<{ id: string }[]>`insert into organizations (name, slug) values (${"OC Route " + s}, ${"oc-route-" + s}) returning id`;
  const [user] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified, locale) values (${`owner-${s}@t.local`}, 'Owner', true, 'en') returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${org!.id}, ${user!.id}, 'owner')`;
  await setOrgPlan(org!.id, "pro");
  await liftEntrantLimit(org!.id); // Pro's own limit (64) is below the 128 the short-balance case prices: the plan is not what the route cases are about
  const [c] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, visibility) values (${org!.id}, ${"OC Route " + s}, ${"oc-route-" + s}, 'private') returning id`;
  const name = `Open ${s}`;
  const [d] = await sql<{ id: string }[]>`
    insert into divisions (competition_id, name, slug, sport_key, variant_key, config, module_version)
    values (${c!.id}, ${name}, ${"oc-route-" + s}, 'boardgame', 'classical', ${sql.json({ onlinePlay: "lichess" } as never)}, '1.0.0') returning id`;
  const [p] = await sql<{ id: string }[]>`
    insert into division_online_packages (org_id, division_id, division_name, size) values (${org!.id}, ${d!.id}, ${name}, 32) returning id`;
  if (pack > 0) {
    const cs = `cs_ocroute_${s}`;
    await recordPurchase({
      orgId: org!.id, delta: pack, stripeEventId: cs,
      link: { checkoutSessionId: cs, paymentIntentId: `pi_${cs}`, pack: `seazn_stream_pack_${pack}`, amountMinor: 600, currency: "gbp" },
    });
  }
  return { orgId: org!.id, ownerId: user!.id, divisionId: d!.id, packageId: p!.id };
}

async function member(orgId: string, role: "admin" | "viewer"): Promise<string> {
  const [u] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified, locale)
    values (${`${role}-${suffix()}@t.local`}, ${role}, true, 'en') returning id`;
  await sql`insert into org_members (org_id, user_id, role) values (${orgId}, ${u!.id}, ${role})`;
  return u!.id;
}

/** Everything a payment could write: the org's ledger rows and the package row's money columns. */
async function written(r: Rig) {
  const [l] = await sql<{ n: number }[]>`select count(*)::int as n from org_stream_credits where org_id = ${r.orgId}`;
  const [p] = await sql<{ size: number; credits_paid: number; paid_at: Date | null }[]>`
    select size, credits_paid, paid_at from division_online_packages where id = ${r.packageId}`;
  return { ledger: l!.n, row: p! };
}

/** Global Constraints' price table at one credit per 16 (without / with cameras), typed here: the bound's oracle. */
const GC_PRICE: Record<number, readonly [number, number]> = { 16: [1, 2], 32: [2, 4], 64: [4, 8], 128: [8, 16], 256: [16, 32] };
/** The ruling's ceiling for a catalogue rate (a rate above it is unread), typed here. The rates a package can hold are 1 (every row bought
 *  before the rate was stored) through it. */
const RATE_CEILING = 100;
const RATES = [1, CATALOGUE_RATE, RATE_CEILING] as const;

describe("OnlinePackagePayInput: the expectedOwed bound", () => {
  it("is the dearest package's price at the highest rate, and every total a payment can owe — any first payment, any change between two states, at any rate — is inside it", () => {
    expect(ONLINE_MAX_OWED, "256 with cameras at the rate ceiling, the dearest cell").toBe(GC_PRICE[256]![1] * RATE_CEILING);
    // A held package: any size a row may hold (256 included), either camera answer, at the rate it was bought at.
    const held = ONLINE_SIZES_STORED.flatMap((size) => RATES.flatMap((rate) => [false, true].map((cameras) => ({ size, cameras, rate, price: GC_PRICE[size]![cameras ? 1 : 0] * rate }))));
    // A target: a size on sale, at the catalogue's rate when the change is made.
    const targets = ONLINE_SIZES.flatMap((size) => RATES.flatMap((rate) => [false, true].map((cameras) => ({ size, cameras, rate }))));
    let checked = 0;
    for (const to of targets) {
      // A first payment owes the whole price.
      const price = GC_PRICE[to.size]![to.cameras ? 1 : 0] * to.rate;
      expect(OnlinePackagePayInput.safeParse({ size: to.size, expectedOwed: price }).success, `first payment ${to.size}/${to.cameras}@${to.rate}`).toBe(true);
      checked += 1;
      // A paid package holds its own price of value (§7.1); a change owes the difference, cameras never lowered (P19).
      for (const from of held) {
        const target = GC_PRICE[to.size]![from.cameras || to.cameras ? 1 : 0] * to.rate;
        const owed = target - from.price;
        expect(OnlinePackagePayInput.safeParse({ size: to.size, expectedOwed: owed }).success, `${from.size}/${from.cameras}@${from.rate} → ${to.size}/${to.cameras}@${to.rate}: ${owed}`).toBe(true);
        checked += 1;
      }
    }
    expect(checked, "first payments and changes: 24 targets, each with 30 held states").toBe(24 + 24 * 30);
    for (const outside of [ONLINE_MAX_OWED + 1, -ONLINE_MAX_OWED - 1]) {
      expect(OnlinePackagePayInput.safeParse({ size: 128, expectedOwed: outside }).success, `${outside}`).toBe(false);
    }
  });
});

describe.skipIf(!HAS_DB)("GET and POST /divisions/{id}/online-package", () => {
  it("the organiser reads the quote, pays it, and a second press writes nothing: each answer is its contract's shape", async () => {
    const r = await rig();
    authState.userId = r.ownerId;
    const q = await read(await get(r.divisionId, "size=32"));
    expect(q.status).toBe(200);
    const quote = OnlinePackageQuote.parse(q.body.data);
    expect(quote).toMatchObject({ size: 32, cameras: false, price: PRICE[32], creditsPer16: CATALOGUE_RATE, owed: PRICE[32], refusal: null });
    const paid = await read(await post(r.divisionId, { size: 32, expectedOwed: quote.owed }));
    expect(paid.status).toBe(200);
    const result = OnlinePackagePayResult.parse(paid.body.data);
    expect(result).toMatchObject({ applied: true, capacityLoweredTo: null, package: { id: r.packageId, size: 32, creditsPaid: PRICE[32], creditsPer16: CATALOGUE_RATE, paidBy: r.ownerId } });
    expect(result.package.paidAt, "a timestamp on the wire").toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const again = await read(await post(r.divisionId, { size: 32, expectedOwed: quote.owed }));
    expect(again.status).toBe(200);
    expect(OnlinePackagePayResult.parse(again.body.data).applied).toBe(false);
    expect((await written(r)).row.credits_paid, "one debit").toBe(PRICE[32]);
    // The camera answer over the query string (Task 15): Yes prices the camera, No over a package paid without it owes nothing.
    const cams = await read(await get(r.divisionId, "size=32&cameras=true"));
    expect(OnlinePackageQuote.parse(cams.body.data)).toMatchObject({ cameras: true, owed: PRICE.cams32 - PRICE[32] });
    const no = await read(await get(r.divisionId, "size=32&cameras=false"));
    expect(OnlinePackageQuote.parse(no.body.data)).toMatchObject({ cameras: false, owed: 0 });
  });

  // 256 came off sale (2026-12-13) but a package bought while it was on sale keeps it, and the owner's ruling (D4 fix round 1) is that the quote
  // and pay inputs take the STORED sizes: a paid 256 must reach its own size over HTTP (to add the camera), and a NEW 256 is the quote's
  // `not_on_sale` refusal, not a 400. Expected figures are typed from the ruling: 256 is 16 units of 16 players, so 16 credits at the old
  // rate of 1 without cameras, and 16 x 2 x 2 = 64 with them at the catalogue's 2.
  it("256: a NEW one quotes `not_on_sale` and its payment is 409 writing nothing; a package PAID at 256 quotes at its own size and takes the camera at the catalogue's rate", async () => {
    const fresh = await rig();
    authState.userId = fresh.ownerId;
    const before = await written(fresh);
    const asked = OnlinePackageQuote.parse((await read(await get(fresh.divisionId, "size=256"))).body.data);
    expect(asked, "a new 256 is a quote that refuses, not a 400").toMatchObject({ size: 256, refusal: "not_on_sale" });
    const refused = await read(await post(fresh.divisionId, { size: 256, expectedOwed: asked.owed }));
    expect(refused.status).toBe(409);
    expect(refused.body.error?.code).toBe("ONLINE_QUOTE_CHANGED");
    expect(OnlinePackageQuote.parse(refused.body.error?.quote)).toMatchObject({ size: 256, refusal: "not_on_sale" });
    expect(await written(fresh), "nothing debited, nothing written").toEqual(before);

    const r = await rig(100);
    authState.userId = r.ownerId;
    await oldRatePackage({ orgId: r.orgId, auth: { userId: r.ownerId } }, r.divisionId, 256, false); // 16 credits paid, at the rate of 1
    const own = OnlinePackageQuote.parse((await read(await get(r.divisionId, "size=256"))).body.data);
    expect(own, "its own size and camera answer: its own rate, nothing owed, nothing refused").toMatchObject({ size: 256, cameras: false, creditsPer16: 1, price: 16, owed: 0, refusal: null });
    const cams = OnlinePackageQuote.parse((await read(await get(r.divisionId, "size=256&cameras=true"))).body.data);
    expect(cams, "the camera is a change: priced at the catalogue's 2").toMatchObject({ size: 256, cameras: true, creditsPer16: CATALOGUE_RATE, price: 64, owed: 48, refusal: null });
    const paid = await read(await post(r.divisionId, { size: 256, expectedOwed: 48, cameras: true }));
    expect(paid.status, JSON.stringify(paid.body.error)).toBe(200);
    expect(OnlinePackagePayResult.parse(paid.body.data)).toMatchObject({ applied: true, package: { id: r.packageId, size: 256, camerasPaid: true, creditsPaid: 64, creditsPer16: CATALOGUE_RATE } });
  });

  // The paid package's exemption from `not_on_sale` is for its OWN size only: a package paid at 128 asking for 256 is a new 256, refused as one,
  // over the wire, with the row and the ledger as they were. The figures are typed from the ruling at the catalogue's 2: 128 is 8 units of 16
  // players, 16 credits; 256 would be 16 units, 32 credits, so 16 more than paid.
  it("a package PAID at 128 asking for 256 quotes `not_on_sale` and its payment is 409 writing nothing; its own 128 still quotes clean", async () => {
    const r = await rig(100);
    authState.userId = r.ownerId;
    const bought = await read(await post(r.divisionId, { size: 128, expectedOwed: 16 }));
    expect(bought.status, JSON.stringify(bought.body.error)).toBe(200);
    expect(OnlinePackagePayResult.parse(bought.body.data)).toMatchObject({ applied: true, package: { size: 128, creditsPaid: 16, creditsPer16: CATALOGUE_RATE } });
    const before = await written(r);
    expect(before.row, "premise: paid at 128").toMatchObject({ size: 128, credits_paid: 16 });
    expect(before.row.paid_at, "premise: paid").not.toBeNull();
    expect(OnlinePackageQuote.parse((await read(await get(r.divisionId, "size=128"))).body.data), "its own size").toMatchObject({ size: 128, owed: 0, refusal: null });
    const asked = OnlinePackageQuote.parse((await read(await get(r.divisionId, "size=256"))).body.data);
    expect(asked, "a paid 128 asking 256 is refused by name, with the arithmetic still said").toMatchObject({ size: 256, owed: 16, refusal: "not_on_sale", take: null, back: null });
    const refused = await read(await post(r.divisionId, { size: 256, expectedOwed: asked.owed }));
    expect(refused.status).toBe(409);
    expect(refused.body.error?.code).toBe("ONLINE_QUOTE_CHANGED");
    expect(OnlinePackageQuote.parse(refused.body.error?.quote)).toMatchObject({ size: 256, refusal: "not_on_sale" });
    expect(await written(r), "nothing debited, the row still 128").toEqual(before);
  });

  it("a stale total is 409 ONLINE_QUOTE_CHANGED carrying the fresh quote; a short balance is 402 ONLINE_CHESS_NO_CREDITS with owed and balance", async () => {
    const r = await rig();
    authState.userId = r.ownerId;
    const stale = await read(await post(r.divisionId, { size: 64, expectedOwed: 3 }));
    expect(stale.status).toBe(409);
    expect(stale.body.error?.code).toBe("ONLINE_QUOTE_CHANGED");
    expect(OnlinePackageQuote.parse(stale.body.error?.quote)).toMatchObject({ size: 64, owed: PRICE[64] });
    expect((await written(r)).row.paid_at).toBeNull();
    // A pro org with no purchase holds the plan's month of included credits, and nothing else (the quote projects the month without
    // writing it). The package it is short for is DERIVED from the catalogue's month and the price leaf, never typed: the smallest
    // cell the month cannot cover, so a change of either figure moves the case with it.
    const [month] = await sql<{ n: number | null }[]>`
      select int_value as n from plan_entitlements where plan_key = 'pro' and feature_key = 'streaming.credits.monthly'`;
    expect(month?.n, "premise: the Pro catalogue row declares a month of included credits").toBeGreaterThan(0);
    const included = month!.n!;
    const cells = ONLINE_SIZES.flatMap((s) => [[s, false], [s, true]] as const);
    const cell = cells.filter(([s, c]) => packagePrice(s, c, CATALOGUE_RATE) > included).sort(([a, ac], [b, bc]) => packagePrice(a, ac, CATALOGUE_RATE) - packagePrice(b, bc, CATALOGUE_RATE))[0];
    expect(cell, `premise: some package costs more than ${included} included credits`).toBeDefined();
    const [size, cameras] = cell!;
    const poor = await rig(0);
    authState.userId = poor.ownerId;
    const owed = OnlinePackageQuote.parse((await read(await get(poor.divisionId, `size=${size}&cameras=${cameras}`))).body.data);
    expect(owed.owed, "the whole price: nothing is paid yet").toBe(packagePrice(size, cameras, CATALOGUE_RATE));
    expect(owed.balance, "the month alone: no pack was bought").toBe(included);
    const short = await read(await post(poor.divisionId, { size, expectedOwed: owed.owed, cameras }));
    expect(short.status).toBe(402);
    expect(short.body.error?.code).toBe("ONLINE_CHESS_NO_CREDITS");
    expect(short.body.error).toMatchObject({ owed: owed.owed, balance: included });
    expect(await written(poor), "nothing written, not even the month's grant").toMatchObject({ ledger: 0, row: { paid_at: null } });
  });

  it("the body is strict: the retired `addCameras`, an off-ladder size, a negative or fractional figure, a missing total — 400, nothing written", async () => {
    const r = await rig();
    authState.userId = r.ownerId;
    const bodies: [string, unknown][] = [
      ["a body carrying the retired `addCameras`", { size: 32, expectedOwed: PRICE[32], addCameras: true }],
      ["an off-ladder size", { size: 20, expectedOwed: PRICE[32] }],
      ["a size as a string", { size: "32", expectedOwed: PRICE[32] }],
      ["a negative expectedForfeited", { size: 32, expectedOwed: PRICE[32], expectedForfeited: -1 }],
      ["a fractional expectedOwed", { size: 32, expectedOwed: 1.5 }],
      ["no expectedOwed", { size: 32 }],
      ["cameras not a boolean", { size: 32, expectedOwed: PRICE[32], cameras: "yes" }],
      ["an expectedOwed above the dearest package", { size: 128, expectedOwed: ONLINE_MAX_OWED + 1 }],
      ["an expectedOwed below minus the dearest package", { size: 16, expectedOwed: -ONLINE_MAX_OWED - 1 }],
    ];
    for (const [label, body] of bodies) {
      const res = await read(await post(r.divisionId, body));
      expect(res.status, label).toBe(400);
      expect(res.body.error?.code, label).toBe("VALIDATION");
    }
    const queries = ["size=20", "size=512", "", "size=abc", "size=32&cameras=yes"];
    for (const q of queries) expect((await get(r.divisionId, q)).status, `?${q}`).toBe(400);
    expect(await written(r)).toMatchObject({ ledger: 1, row: { credits_paid: 0, paid_at: null } });
    expect(bodies.length + queries.length, "bad requests").toBe(14);
    // The positive pair: the same body with the answer as a boolean pays.
    expect((await post(r.divisionId, { size: 32, expectedOwed: PRICE[32], cameras: false })).status).toBe(200);
  });

  it("organisers only: a viewer and a stranger are refused on both doors and write nothing; an admin pays", async () => {
    const r = await rig();
    const stranger = await rig();
    const callers: [string, string, number][] = [
      ["viewer", await member(r.orgId, "viewer"), 403],
      ["another org's owner", stranger.ownerId, 401],
    ];
    for (const [label, userId, status] of callers) {
      authState.userId = userId;
      expect((await get(r.divisionId, "size=32")).status, `${label}: GET`).toBe(status);
      expect((await post(r.divisionId, { size: 32, expectedOwed: PRICE[32] })).status, `${label}: POST`).toBe(status);
    }
    expect(await written(r)).toMatchObject({ ledger: 1, row: { paid_at: null } });
    authState.userId = await member(r.orgId, "admin");
    expect((await get(r.divisionId, "size=32")).status).toBe(200);
    const paid = await read(await post(r.divisionId, { size: 32, expectedOwed: PRICE[32] }));
    expect(paid.status).toBe(200);
    expect(OnlinePackagePayResult.parse(paid.body.data).package.paidBy, "the admin who paid").toBe(authState.userId);
  });

  it("an admin whose seat is frozen (over the plan's member limit) is 402 members.max on both doors and pays nothing", async () => {
    // The route's WRITE scope is what refuses a frozen seat (doc 10 §2.4: an over-quota admin is read-only); the usecase's own
    // role check passes an admin, so this case is the only witness of the route's scope.
    const r = await rig();
    await sql`
      insert into org_entitlement_overrides (org_id, feature_key, int_value) values (${r.orgId}, 'members.max', 1)
      on conflict (org_id, feature_key) do update set int_value = 1, bool_value = null`;
    await invalidateOrgEntitlements(r.orgId);
    authState.userId = await member(r.orgId, "admin");
    for (const res of [await read(await get(r.divisionId, "size=32")), await read(await post(r.divisionId, { size: 32, expectedOwed: PRICE[32] }))]) {
      expect(res.status).toBe(402);
      expect(res.body.error?.code).toBe("PAYMENT_REQUIRED");
      expect(res.body.error?.feature_key).toBe("members.max");
    }
    expect(await written(r)).toMatchObject({ ledger: 1, row: { paid_at: null } });
    // The positive pair: the owner's seat is never frozen.
    authState.userId = r.ownerId;
    expect((await post(r.divisionId, { size: 32, expectedOwed: PRICE[32] })).status).toBe(200);
  });

  it("an API key with manage scope is refused on both doors (NEVER_KEY_ROUTES), and nothing is written", async () => {
    const r = await rig();
    for (const key of ["api.access", "api.write"]) {
      await sql`insert into org_entitlement_overrides (org_id, feature_key, bool_value, reason)
                values (${r.orgId}, ${key}, true, 'online-package route') on conflict (org_id, feature_key) do update set bool_value = true`;
    }
    await invalidateOrgEntitlements(r.orgId);
    const owner = { orgId: r.orgId, via: "session" as const, userId: r.ownerId, role: "owner" as const, keyId: null };
    const { secret } = await createApiKey(owner, { name: `op-${suffix().slice(0, 6)}`, scopes: ["manage"] });
    const bearer = { authorization: `Bearer ${secret}` };
    for (const res of [await read(await get(r.divisionId, "size=32", bearer)), await read(await post(r.divisionId, { size: 32, expectedOwed: PRICE[32] }, bearer))]) {
      expect(res.status).toBe(403);
      expect(res.body.error?.message).toMatch(/cannot access this endpoint/);
    }
    expect(await written(r)).toMatchObject({ ledger: 1, row: { paid_at: null } });
  });
});
