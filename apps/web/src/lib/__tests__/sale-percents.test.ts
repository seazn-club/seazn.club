// The sale terms one organisation is shown (billing redesign PR 6, Task 5): the competition layout renders them first, and
// `GET /api/billing/sale-percents` answers the same question per request, so both read ONE function.
//
// Pro only for a MEMBER on an UNPAID plan whose billing group the checkout's own predicate accepts (`lib/discount-eligibility.ts`:
// no `trial_used_at` and no Stripe subscription); the Event Pass percent is the pass switch alone, with no group rule. A read that
// fails is "no sale" and is logged. No database here: the setting read and the group row are doubled (the layout's DB-backed tests
// drive the same function through the production layout, over real rows).
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  active: vi.fn(),
  group: vi.fn(),
  groupReads: 0,
  warn: vi.fn(),
}));
vi.mock("@/lib/discount-read", () => ({ activeDiscounts: h.active }));
vi.mock("@/lib/db", () => ({
  sql: async () => {
    h.groupReads++;
    return [h.group()];
  },
}));
vi.mock("@/server/logger", () => ({ log: { error: vi.fn(), warn: h.warn, info: vi.fn(), debug: vi.fn() } }));
vi.mock("@/lib/sentry", () => ({ captureError: vi.fn() }));

import { proSaleFor, saleTermsForOrg } from "@/lib/sale-percents";

const ORG = "00000000-0000-4000-8000-0000000000a1";
const MEMBER_ON_COMMUNITY = { member: true, paid: false };
const NEVER_HAD_PRO = { trial_used_at: null, stripe_subscription_id: null };

/** The two switches as `activeDiscounts` reads them: Pro at 35% for 3 months, the pass at 20%. */
const bothOn = () =>
  h.active.mockResolvedValue({
    pro: { percent: 35, couponId: "co_pro", months: 3 },
    stream_credit_packs: null,
    event_pass: { percent: 20, couponId: "co_pass" },
  });

beforeEach(() => {
  vi.clearAllMocks();
  h.groupReads = 0;
  h.group.mockReturnValue(NEVER_HAD_PRO);
  bothOn();
});

describe("saleTermsForOrg", () => {
  it("a member on Community whose group never had Pro gets the Pro percent AND its months, and the pass percent", async () => {
    expect(await saleTermsForOrg(ORG, MEMBER_ON_COMMUNITY)).toEqual({ pro: { percent: 35, months: 3 }, pass: 20 });
    expect(h.groupReads, "the group row was read: the checkout's own predicate judged it").toBe(1);
  });

  it("a group that has had Pro gets no Pro sale, whichever of the two columns says so; the pass sale is not a group matter", async () => {
    let checked = 0;
    for (const had of [{ trial_used_at: "2026-11-02T10:00:00Z", stripe_subscription_id: null }, { trial_used_at: null, stripe_subscription_id: "sub_old" }]) {
      h.group.mockReturnValue(had);
      expect(await saleTermsForOrg(ORG, MEMBER_ON_COMMUNITY), JSON.stringify(had)).toEqual({ pro: null, pass: 20 });
      checked++;
    }
    expect(checked, "anti-vacuity: both columns were checked").toBe(2);
  });

  it("an organisation on a paid plan, and a viewer who is not a member, get no Pro sale and no group is read for them; the pass percent is public", async () => {
    expect(await saleTermsForOrg(ORG, { member: true, paid: true })).toEqual({ pro: null, pass: 20 });
    expect(await saleTermsForOrg(ORG, { member: false, paid: false })).toEqual({ pro: null, pass: 20 });
    expect(h.groupReads).toBe(0);
  });

  it("both switches off: no sale at all (the empty case)", async () => {
    h.active.mockResolvedValue({ pro: null, stream_credit_packs: null, event_pass: null });
    expect(await saleTermsForOrg(ORG, MEMBER_ON_COMMUNITY)).toEqual({ pro: null, pass: null });
  });

  it("each product's percent is its own: Pro on and the pass off gives no pass percent, and the reverse", async () => {
    h.active.mockResolvedValue({ pro: { percent: 35, couponId: "co_pro", months: 1 }, stream_credit_packs: null, event_pass: null });
    expect(await saleTermsForOrg(ORG, MEMBER_ON_COMMUNITY)).toEqual({ pro: { percent: 35, months: 1 }, pass: null });
    h.active.mockResolvedValue({ pro: null, stream_credit_packs: null, event_pass: { percent: 20, couponId: "co_pass" } });
    expect(await saleTermsForOrg(ORG, MEMBER_ON_COMMUNITY)).toEqual({ pro: null, pass: 20 });
  });

  it("a Pro read that fails is 'no sale', logged with its organisation, and the pass read is unaffected by it", async () => {
    const cause = new Error("the group row could not be read");
    h.group.mockImplementation(() => {
      throw cause;
    });
    expect(await saleTermsForOrg(ORG, MEMBER_ON_COMMUNITY)).toEqual({ pro: null, pass: 20 });
    expect(h.warn).toHaveBeenCalledTimes(1);
    expect(h.warn.mock.calls[0]![0]).toMatchObject({ err: cause, orgId: ORG });
  });
});

describe("proSaleFor", () => {
  it("is the layout's Pro line alone: the same terms, and null for a viewer who gets no Go Pro button", async () => {
    expect(await proSaleFor(ORG, MEMBER_ON_COMMUNITY)).toEqual({ percent: 35, months: 3 });
    expect(await proSaleFor(ORG, { member: false, paid: false })).toBeNull();
  });
});
