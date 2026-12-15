// The competition layout's Pro sale (discount switch spec 2026-12-13, Task 4): the percent the paywalls' "Go Pro" line quotes.
//
// The layout hands the provider a Pro sale percent only to a MEMBER of an organisation on an UNPAID plan whose billing group has never had Pro
// (no `trial_used_at`, no Stripe subscription), and only while the `pro` switch is on: the very predicate the checkout route applies to the
// same group row (lib/discount-eligibility.ts). The seam is driven end to end, never a fixture on both ends: the switch is turned on with the
// REAL `setDiscount` (a fake Stripe mints the coupon), the group is a real row the PRODUCTION layout reads, and the consumer is the REAL
// `UpgradeGate`, whose printed line is what a person reads.
//
// Real Postgres required; skipped without DATABASE_URL. Sport: not applicable. A plan price has no sport input.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { fakeProductFor, lockDiscountRows } from "@/lib/__tests__/_discount-test-kit";

const h = vi.hoisted(() => ({
  member: true as boolean,
  stripe: {} as unknown,
  /** While set, the sale-switch READ throws, as a cache or database fault under `activeDiscounts` would. */
  failRead: false,
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => ({ get: () => null }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/o/x/c/y/d/new" }));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getCurrentUser: async () => ({ id: "00000000-0000-4000-8000-000000000001" }),
  getOrgRole: async () => (h.member ? "owner" : null),
}));
vi.mock("@/lib/stripe", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/stripe")>()), getStripe: () => h.stripe }));
vi.mock("@/lib/discount-read", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/discount-read")>();
  return {
    ...actual,
    activeDiscounts: async () => {
      if (h.failRead) throw new Error("the sale setting store is down");
      return actual.activeDiscounts();
    },
  };
});

import { sql } from "@/lib/db";
import { setDiscount } from "@/lib/discount-settings";
import { invalidateSlugCache } from "@/server/slug-resolve";
import { CompetitionPassProvider, useProSale } from "@/components/competition-pass-provider";
import { UpgradeGate } from "@/components/upgrade-gate";
import { PRO_FIRST_PAYMENT_AT_50 } from "@/lib/__tests__/_pro-sale-literals";
import CompetitionLayout from "../layout";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const SALE_LINE = PRO_FIRST_PAYMENT_AT_50.find(([c, i]) => c === "usd" && i === "monthly")![2];
let userId = "";
let releaseLock: () => Promise<void>;
const orgs: { orgId: string; subscriptionId: string }[] = [];

function Probe() {
  return <span id="p">{`sale:${useProSale()?.percent ?? null}`}</span>;
}
function MonthsProbe() {
  return <span id="m">{`months:${useProSale()?.months ?? null}`}</span>;
}

/** An org with a real group row: `trial` and `sub` are the two columns the rule reads; `plan` the group's plan. */
async function seed(opts: { trial?: string | null; sub?: string | null; plan?: string } = {}) {
  const s = uniq();
  const orgSlug = `sale-layout-org-${s}`;
  const compSlug = `sale-layout-cup-${s}`;
  const [{ id: orgId }] = await sql<{ id: string }[]>`insert into organizations (name, slug) values (${`Sale Layout ${s}`}, ${orgSlug}) returning id`;
  const [{ id: subscriptionId }] = await sql<{ id: string }[]>`
    with _sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency, trial_used_at, stripe_subscription_id)
      values (${userId}, ${opts.plan ?? "community"}, 'active', 'usd', ${opts.trial ?? null}, ${opts.sub ?? null}) returning id)
    update organizations set subscription_id = (select id from _sub) where id = ${orgId}
    returning subscription_id as id`;
  await sql`insert into competitions (org_id, name, slug, visibility) values (${orgId}, ${`Sale Cup ${s}`}, ${compSlug}, 'unlisted')`;
  const [{ id: compId }] = await sql<{ id: string }[]>`select id from competitions where org_id = ${orgId} and slug = ${compSlug}`;
  await invalidateSlugCache("org", null, orgSlug);
  await invalidateSlugCache("competition", orgId, compSlug);
  orgs.push({ orgId, subscriptionId });
  return { orgSlug, compSlug, compId };
}

const layoutOf = (rig: { orgSlug: string; compSlug: string }, children: React.ReactNode) =>
  CompetitionLayout({ children, params: Promise.resolve(rig) });
const probe = async (rig: { orgSlug: string; compSlug: string }) =>
  /sale:[^<]*/.exec(renderToStaticMarkup(await layoutOf(rig, <Probe />)))![0];
/** The Go Pro line the gate a person sees prints, or null when the card has none. */
const gateLine = async (rig: { orgSlug: string; compSlug: string }) => {
  const html = renderToStaticMarkup(await layoutOf(rig, <UpgradeGate feature="divisions.per_competition.max" viewerPlan="community" />))
    .replace(/<!-- -->/g, "")
    .replace(/&amp;/g, "&");
  return /Go Pro — ([^<]*)</.exec(html)?.[1] ?? null;
};
const turn = (on: boolean, percent = 50, months?: number) =>
  setDiscount({ product: "pro", on, percent, ...(months === undefined ? {} : { months }), actorId: userId });

beforeAll(async () => {
  if (!HAS_DB) return;
  releaseLock = await lockDiscountRows();
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${`salelayout-${uniq()}@test.local`}, 'Sale Layout', true) returning id`;
  userId = id;
});
afterAll(async () => {
  if (!HAS_DB) return;
  await sql`delete from platform_settings where key like 'discount.%'`;
  for (const o of orgs) {
    await sql`delete from competitions where org_id = ${o.orgId}`;
    await sql`update organizations set subscription_id = null where id = ${o.orgId}`;
    await sql`delete from subscriptions where id = ${o.subscriptionId}`;
    await sql`delete from organizations where id = ${o.orgId}`;
  }
  // The user is not deleted: `setDiscount` stamps it as the staff actor on a staff_audit_log row, an insert-only hash chain.
  await releaseLock();
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const client = g._sql;
  g._sql = undefined;
  await client?.end();
});
beforeEach(async () => {
  h.member = true;
  h.failRead = false;
  h.stripe = {
    prices: {
      list: async (q: { lookup_keys: string[] }) => ({
        data: q.lookup_keys.map((k) => ({ id: `price_${k}`, lookup_key: k, product: fakeProductFor(k) })),
      }),
    },
    coupons: { create: async () => ({ id: `co_pro_${uniq()}` }), update: async () => ({}), del: async () => ({}) },
  };
  // A clean slate: no `discount.*` row (an OFF switch is the absence of one; `setDiscount` refuses to turn off what is already off).
  if (HAS_DB) await sql`delete from platform_settings where key like 'discount.%'`;
});

describe.skipIf(!HAS_DB)("the competition layout's Pro sale", () => {
  it("OFF: nobody gets a sale, and the gate quotes the list price", async () => {
    const rig = await seed();
    expect(await probe(rig)).toBe("sale:null");
    expect(await gateLine(rig)).toBe("$14.99/mo");
  });

  it("ON, a member whose group has never had Pro: the percent arrives and the gate prints the first-month sentence", async () => {
    await turn(true, 50);
    const rig = await seed();
    expect(await probe(rig)).toBe("sale:50");
    expect(await gateLine(rig)).toBe(SALE_LINE);
  });

  // The sale's length rides the same read as its percent (Task 3): a three-month sale reaches the provider and the gate says so.
  it("ON for three months: the months arrive beside the percent and the gate prints the plural sentence; one month is the singular again", async () => {
    await turn(true, 50, 3);
    const rig = await seed();
    expect(await probe(rig)).toBe("sale:50");
    expect(/months:[^<]*/.exec(renderToStaticMarkup(await layoutOf(rig, <MonthsProbe />)))![0]).toBe("months:3");
    expect(await gateLine(rig)).toBe("$7.49 for your first 3 monthly payments, then $14.99/mo");
    await turn(true, 50, 1);
    expect(/months:[^<]*/.exec(renderToStaticMarkup(await layoutOf(rig, <MonthsProbe />)))![0]).toBe("months:1");
    expect(await gateLine(rig)).toBe(SALE_LINE);
  });

  it("the percent is the stored one, end to end (5 and 90 give their own first-month prices)", async () => {
    const rig = await seed();
    await turn(true, 5);
    expect(await probe(rig)).toBe("sale:5");
    expect(await gateLine(rig)).toBe("$14.24 for your first month, then $14.99/mo");
    await turn(true, 90);
    expect(await probe(rig)).toBe("sale:90");
    expect(await gateLine(rig)).toBe("$1.50 for your first month, then $14.99/mo");
  });

  // The rule is "never had Pro". Each way of having had it is its own cell, against the same group with the switch ON, and each is compared
  // with the positive control above, so a layout that read one column only is red on the other row.
  const HAD_PRO: [string, { trial?: string | null; sub?: string | null }][] = [
    ["trialled, never subscribed", { trial: "2026-11-02T10:00:00Z" }],
    ["the lapsed customer: a canceled subscription, no trial stamp", { sub: "sub_old" }],
    ["trialled, subscribed, canceled", { trial: "2026-11-02T10:00:00Z", sub: "sub_old" }],
  ];
  it("a group that has had Pro gets no sale, however the switch reads (each shape, with the control beside it)", async () => {
    await turn(true, 50);
    let checked = 0;
    for (const [name, opts] of HAD_PRO) {
      const rig = await seed(opts);
      expect(await probe(rig), name).toBe("sale:null");
      expect(await gateLine(rig), name).toBe("$14.99/mo");
      checked++;
    }
    expect(await probe(await seed()), "the control: a group that never had Pro, same switch").toBe("sale:50");
    expect(checked).toBe(3);
  });

  it("a viewer who is not a member gets none (no group read is made for them)", async () => {
    await turn(true, 50);
    const rig = await seed();
    h.member = false;
    expect(await probe(rig)).toBe("sale:null");
  });

  it("an organisation on a paid plan gets none: the Pro button is not drawn for it", async () => {
    await turn(true, 50);
    const rig = await seed({ plan: "pro" });
    expect(await probe(rig)).toBe("sale:null");
  });

  it("the sequence: on, off again, on again: the percent follows the switch each time", async () => {
    const rig = await seed();
    await turn(true, 50);
    expect(await probe(rig)).toBe("sale:50");
    await turn(false, 50);
    expect(await probe(rig)).toBe("sale:null");
    await turn(true, 50);
    expect(await probe(rig)).toBe("sale:50");
  });

  it("a read that fails is 'no sale': the layout still renders and the gate prints the list price", async () => {
    await turn(true, 50);
    const rig = await seed();
    h.failRead = true;
    expect(await probe(rig)).toBe("sale:null");
    expect(await gateLine(rig)).toBe("$14.99/mo");
  });

  it("an unresolvable organisation yields no sale and does not throw (the child page owns the 404)", async () => {
    await turn(true, 50);
    const el = await layoutOf({ orgSlug: `nope-${uniq()}`, compSlug: "nope" }, <Probe />);
    expect(renderToStaticMarkup(el)).toContain("sale:null");
  });

  // The layout is kept while a visitor moves between the pages below it, so what it renders is only the FIRST paint: the provider asks the
  // sale-percents route on every navigation, and it can only do so for an organisation it was told about. The effect itself is a client fetch
  // (asserted in the browser); this is the seam that arms it, read off the element the PRODUCTION layout returns.
  it("hands the provider the organisation's slug, which is what arms the per-navigation read", async () => {
    const rig = await seed();
    const el = (await layoutOf(rig, <Probe />)) as React.ReactElement<{ orgSlug?: string }>;
    expect(el.props.orgSlug).toBe(rig.orgSlug);
  });

  it("anti-vacuity: the provider is the one that carries it (a bare provider without the prop reads null on the same page)", () => {
    expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null}><Probe /></CompetitionPassProvider>)).toContain("sale:null");
  });
});
