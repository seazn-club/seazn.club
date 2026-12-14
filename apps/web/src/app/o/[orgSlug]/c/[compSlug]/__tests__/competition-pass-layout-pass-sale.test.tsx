// The competition layout's Event Pass sale (discount switch spec 2026-12-13, Task 3c): the percent the gates' pass "from" price quotes.
//
// The layout reads the `event_pass` switch and hands the provider its percent wherever a pass is for sale here (a competition that holds no
// pass and is not past the line). The seam is driven end to end, never a fixture on both ends: the switch is turned on with the REAL
// `setDiscount` (a fake Stripe mints the coupon), the organisation and competition are real rows the PRODUCTION layout reads, and the
// consumer is the REAL `UpgradeGate`, whose printed button is what a person reads. A layout that stopped passing the prop reads `null` on the
// probe and prints the list price on the gate: both are asserted red-able.
//
// Real Postgres required; skipped without DATABASE_URL. Sport: not applicable. A pass price has no sport input.
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { renderToStaticMarkup } from "react-dom/server";
import { fakeProductFor, lockDiscountRows } from "@/lib/__tests__/_discount-test-kit";

const h = vi.hoisted(() => ({
  member: true as boolean,
  stripe: {} as unknown,
  /** While set, the sale-switch READ throws, as a cache or database fault under `activeDiscounts` would. */
  failRead: false,
  /** How many times the layout read the setting: a layout that has nothing to sell must not read it for the pass. */
  reads: 0,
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
      h.reads++;
      if (h.failRead) throw new Error("the sale setting store is down");
      return actual.activeDiscounts();
    },
  };
});

import { sql } from "@/lib/db";
import { setDiscount } from "@/lib/discount-settings";
import { invalidateSlugCache } from "@/server/slug-resolve";
import { CompetitionPassProvider, usePassDiscountPercent } from "@/components/competition-pass-provider";
import { UpgradeGate } from "@/components/upgrade-gate";
import { PASS_FLOOR_SALE, PASS_FLOOR_SALE_AT_50 } from "@/lib/__tests__/_pass-sale-literals";
import { t } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import uiEn from "@/dictionaries/en/ui.json";
import CompetitionLayout from "../layout";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const EN = uiEn as unknown as Dict;
const LIFTABLE = "divisions.per_competition.max";
const AT_50 = PASS_FLOOR_SALE_AT_50.usd;
const SALE_BUTTON = t(EN, "pass.gate.buy", { price: `${AT_50.pay} (50% off)` });
const LIST_BUTTON = t(EN, "pass.gate.buy", { price: AT_50.list });
let userId = "";
let releaseLock: () => Promise<void>;
const orgs: { orgId: string; subscriptionId: string }[] = [];

function Probe() {
  return <span id="p">{`pass-sale:${usePassDiscountPercent()}`}</span>;
}

/** An org with a real group row on `plan`, one competition with the given status. */
async function seed(opts: { plan?: string; status?: string; held?: boolean } = {}) {
  const s = uniq();
  const orgSlug = `pass-sale-org-${s}`;
  const compSlug = `pass-sale-cup-${s}`;
  const [{ id: orgId }] = await sql<{ id: string }[]>`insert into organizations (name, slug) values (${`Pass Sale ${s}`}, ${orgSlug}) returning id`;
  const [{ id: subscriptionId }] = await sql<{ id: string }[]>`
    with _sub as (
      insert into subscriptions (owner_user_id, plan_key, status, currency)
      values (${userId}, ${opts.plan ?? "community"}, 'active', 'usd') returning id)
    update organizations set subscription_id = (select id from _sub) where id = ${orgId}
    returning subscription_id as id`;
  const [{ id: compId }] = await sql<{ id: string }[]>`
    insert into competitions (org_id, name, slug, visibility, status)
    values (${orgId}, ${`Pass Sale Cup ${s}`}, ${compSlug}, 'unlisted', ${opts.status ?? "draft"}) returning id`;
  if (opts.held) await sql`insert into competition_passes (competition_id, org_id) values (${compId}, ${orgId})`;
  await invalidateSlugCache("org", null, orgSlug);
  await invalidateSlugCache("competition", orgId, compSlug);
  orgs.push({ orgId, subscriptionId });
  return { orgSlug, compSlug, compId };
}

type Rig = { orgSlug: string; compSlug: string };
const layoutOf = (rig: Rig, children: React.ReactNode) => CompetitionLayout({ children, params: Promise.resolve(rig) });
const probe = async (rig: Rig) => /pass-sale:[^<]*/.exec(renderToStaticMarkup(await layoutOf(rig, <Probe />)))![0];
const norm = (html: string) => html.replace(/&amp;/g, "&").replace(/<!-- -->/g, "");
/** What the REAL gate prints for a Community reader of a pass-lifted limit (the offer card) under this layout. */
const gateHtml = async (rig: Rig, viewerPlan: "community" | "pro" = "community", feature = LIFTABLE) =>
  norm(renderToStaticMarkup(await layoutOf(rig, <UpgradeGate feature={feature} viewerPlan={viewerPlan} />)));
const turn = (product: "event_pass" | "pro" | "stream_credit_packs", on: boolean, percent = 50) => setDiscount({ product, on, percent, actorId: userId });

beforeAll(async () => {
  if (!HAS_DB) return;
  releaseLock = await lockDiscountRows();
  const [{ id }] = await sql<{ id: string }[]>`
    insert into users (email, display_name, email_verified) values (${`passsale-${uniq()}@test.local`}, 'Pass Sale', true) returning id`;
  userId = id;
});
afterAll(async () => {
  if (!HAS_DB) return;
  await sql`delete from platform_settings where key like 'discount.%'`;
  for (const o of orgs) {
    await sql`delete from competition_passes where org_id = ${o.orgId}`;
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
  h.reads = 0;
  h.stripe = {
    prices: {
      list: async (q: { lookup_keys: string[] }) => ({
        data: q.lookup_keys.map((k) => ({ id: `price_${k}`, lookup_key: k, product: fakeProductFor(k) })),
      }),
    },
    coupons: { create: async () => ({ id: `co_pass_${uniq()}` }), update: async () => ({}), del: async () => ({}) },
  };
  // A clean slate: no `discount.*` row (an OFF switch is the absence of one; `setDiscount` refuses to turn off what is already off).
  if (HAS_DB) await sql`delete from platform_settings where key like 'discount.%'`;
});

describe.skipIf(!HAS_DB)("the competition layout's Event Pass sale", () => {
  it("OFF: nobody gets a sale, and the gate quotes the list price", async () => {
    const rig = await seed();
    expect(await probe(rig)).toBe("pass-sale:null");
    const html = await gateHtml(rig);
    expect(html, "premise: the gate offers the pass").toContain("data-pass-cta");
    expect(html).toContain(LIST_BUTTON);
    expect(html).not.toContain("% off");
  });

  it("ON: the percent arrives through the real layout and the real gate prints the buyer's price with its chip words, not the list price", async () => {
    await turn("event_pass", true, 50);
    const rig = await seed();
    expect(await probe(rig)).toBe("pass-sale:50");
    const html = await gateHtml(rig);
    expect(html).toContain(SALE_BUTTON);
    expect(html, "the list price is gone from the pass button").not.toContain(LIST_BUTTON);
  });

  it("the percent is the stored one, end to end (every worked row: 5, 33, 50 and 90 each give their own price)", async () => {
    const rig = await seed();
    let checked = 0;
    for (const row of PASS_FLOOR_SALE.filter((r) => r.currency === "usd")) {
      await turn("event_pass", true, row.percent);
      expect(await probe(rig), `${row.percent}%`).toBe(`pass-sale:${row.percent}`);
      expect(await gateHtml(rig), `${row.percent}%: ${row.why}`).toContain(t(EN, "pass.gate.buy", { price: `${row.pay} (${row.percent}% off)` }));
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("a Pro organisation the pass beats is offered the pass at the sale price too (it is sold to every buyer, with no group rule)", async () => {
    await turn("event_pass", true, 50);
    const rig = await seed({ plan: "pro" });
    expect(await probe(rig)).toBe("pass-sale:50");
    const html = await gateHtml(rig, "pro", "entrants.per_division.max");
    expect(html, "premise: a Pro viewer is offered the pass here").toContain("data-pass-cta");
    expect(html).toContain(SALE_BUTTON);
  });

  it("a viewer who is not a member is not special-cased: the price of the pass is not private, and the sale is the same", async () => {
    await turn("event_pass", true, 50);
    const rig = await seed();
    h.member = false;
    expect(await probe(rig)).toBe("pass-sale:50");
  });

  it("the sale is the Event Pass's ALONE: the Pro and Seazn pack switches do not put the pass on sale, and the pass switch does not put Pro on sale", async () => {
    await turn("pro", true, 30);
    await turn("stream_credit_packs", true, 40);
    const rig = await seed();
    expect(await probe(rig), "Pro and packs on, pass off").toBe("pass-sale:null");
    expect(await gateHtml(rig)).toContain(LIST_BUTTON);
    await turn("event_pass", true, 50);
    const html = await gateHtml(rig);
    expect(html).toContain(SALE_BUTTON);
    expect(html, "the Pro line carries the PRO percent (30), not the pass's").toContain("Go Pro — $10.49 for your first month, then $14.99/mo");
  });

  it("no pass is for sale here, so no pass price is quoted and the setting is not read for it: a held pass, and a competition past the line", async () => {
    await turn("event_pass", true, 50);
    // Non-member: the Pro sale makes its own read for a member on an unpaid plan, which would hide whether the PASS read was made.
    h.member = false;
    const held = await seed({ held: true });
    h.reads = 0;
    expect(await probe(held), "a pass already held").toBe("pass-sale:null");
    expect(h.reads, "no read for a pass that is not for sale").toBe(0);
    const closed = await seed({ status: "completed" });
    h.reads = 0;
    expect(await probe(closed), "a finished competition that never held a pass").toBe("pass-sale:null");
    expect(h.reads).toBe(0);
    // The positive pair: the same non-member on a competition where the pass IS for sale does read it, and gets the percent.
    const open = await seed();
    h.reads = 0;
    expect(await probe(open)).toBe("pass-sale:50");
    expect(h.reads).toBeGreaterThan(0);
  });

  it("the sequence: on, off again, on again: the percent follows the switch each time", async () => {
    const rig = await seed();
    await turn("event_pass", true, 50);
    expect(await probe(rig)).toBe("pass-sale:50");
    await turn("event_pass", false, 50);
    expect(await probe(rig)).toBe("pass-sale:null");
    expect(await gateHtml(rig)).toContain(LIST_BUTTON);
    await turn("event_pass", true, 50);
    expect(await probe(rig)).toBe("pass-sale:50");
    expect(await gateHtml(rig)).toContain(SALE_BUTTON);
  });

  it("a read that fails is 'no sale': the layout still renders and the gate prints the list price", async () => {
    await turn("event_pass", true, 50);
    const rig = await seed();
    h.failRead = true;
    expect(await probe(rig)).toBe("pass-sale:null");
    expect(await gateHtml(rig)).toContain(LIST_BUTTON);
  });

  it("an unresolvable organisation yields no sale and does not throw (the child page owns the 404)", async () => {
    await turn("event_pass", true, 50);
    const el = await layoutOf({ orgSlug: `nope-${uniq()}`, compSlug: "nope" }, <Probe />);
    expect(renderToStaticMarkup(el)).toContain("pass-sale:null");
  });

  it("anti-vacuity: the provider is the one that carries it (a bare provider without the prop reads null on the same page)", () => {
    expect(renderToStaticMarkup(<CompetitionPassProvider passKey={null}><Probe /></CompetitionPassProvider>)).toContain("pass-sale:null");
  });
});
