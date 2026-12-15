// Discount switch, Task 6: the Discounts section on /admin/settings (components/admin-discount-settings.tsx).
//
// /admin gets ONE happy-path test (owner, 2026-09-28 and 12-06). The island runs under components/__tests__/_hook-harness.tsx (no
// DOM: a click is the element's own prop called), and its `fetch` is wired to the REAL route (`PUT /api/admin/settings`), so the body
// it sends has to pass the route's own strict zod union and its answer is read from the route's own `{ ok, data }` envelope. Only the
// guard, the staff log, the fee module and the discount WRITER sit behind fakes: `setDiscount` is the seam under the route (its own
// behaviour is Task 1's), and its call list is what "exactly one PUT with that body" is read from.
//
// What neither this harness nor vitest can see (the card's look at 1280) is read by a screenshot, and the fee card's tests in
// e2e/walkthrough/settings-admin.spec.ts must stay green beside it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { DISCOUNT_PRODUCTS, DISCOUNT_PRODUCT_LABEL, type DiscountProduct } from "@/lib/discount-products";

const confirmMock = vi.hoisted(() => vi.fn<(opts: unknown) => Promise<boolean>>(async () => true));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => confirmMock }));
const refreshMock = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: refreshMock, push: () => {} }) }));

// The server side of the PUT: the real route, over a guard that lets a superadmin through and an in-memory writer.
vi.mock("@/lib/admin", () => ({
  requireSuperadmin: async () => ({ id: "staff-1" }),
  logStaffAction: async () => {},
}));
vi.mock("@/lib/platform-settings", () => ({
  platformFeeDefault: async () => 10,
  setPlatformFeeDefault: async () => {},
}));
type Stored = { percent: number; on: boolean; couponId: string; changedAt: string; changedBy: string; months?: number };
const server = vi.hoisted(() => ({
  store: {} as Record<string, Stored | null>,
  calls: [] as { product: string; on: boolean; percent?: number; months?: number; actorId: string }[],
  failNext: null as string | null,
}));
vi.mock("@/lib/discount-settings", async () => {
  const { DISCOUNT_PRODUCTS: products } = await import("@/lib/discount-products");
  const { HttpError: Err } = await import("@/lib/errors");
  return {
    readDiscounts: async () => Object.fromEntries(products.map((p) => [p, server.store[p] ?? null])),
    setDiscount: async (args: { product: string; on: boolean; percent?: number; months?: number; actorId: string }) => {
      if (server.failNext) {
        const message = server.failNext;
        server.failNext = null;
        throw new Err(502, message);
      }
      server.calls.push(args);
      const before = server.store[args.product] ?? null;
      server.store[args.product] = args.on
        ? {
            percent: args.percent as number,
            on: true,
            couponId: `coupon_${server.calls.length}`,
            changedAt: "2026-12-14T10:00:00.000Z",
            changedBy: args.actorId,
            ...(args.months === undefined ? {} : { months: args.months }),
          }
        : { ...(before as Stored), on: false, changedAt: "2026-12-14T11:00:00.000Z", changedBy: args.actorId };
    },
  };
});

import { PUT } from "@/app/api/admin/settings/route";
import { AdminDiscountSettings, type DiscountCards } from "@/components/admin-discount-settings";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

const fetchCalls: { url: string; body: unknown }[] = [];

const neverOn = { on: false, percent: null, months: null, couponMissing: false, changedAt: null, actorEmail: null, history: [] };
const allOff = (): DiscountCards => ({ stream_credit_packs: { ...neverOn }, pro: { ...neverOn }, event_pass: { ...neverOn } });

type Island = ReturnType<typeof renderIsland<{ initial: DiscountCards; canWrite: boolean }>>;
const byLabel = (h: Island, label: string): ReactElement => {
  const hits = h.tree().filter((el) => propsOf(el)["aria-label"] === label);
  expect(hits, `exactly one control named "${label}"`).toHaveLength(1);
  return hits[0];
};
const percentBox = (h: Island, p: DiscountProduct) => byLabel(h, `Discount percent: ${DISCOUNT_PRODUCT_LABEL[p]}`);
const toggle = (h: Island, p: DiscountProduct) => byLabel(h, `Discount on: ${DISCOUNT_PRODUCT_LABEL[p]}`);
const monthsLabel = (p: DiscountProduct) => `Discount months: ${DISCOUNT_PRODUCT_LABEL[p]}`;
const monthsBoxes = (h: Island, p: DiscountProduct) => h.tree().filter((el) => propsOf(el)["aria-label"] === monthsLabel(p));
const typeMonths = (h: Island, p: DiscountProduct, value: string) =>
  (propsOf(byLabel(h, monthsLabel(p))).onChange as (e: { target: { value: string } }) => void)({ target: { value } });
const applyButtons = (h: Island) => h.tree().filter((el) => el.type === "button" && textOf(propsOf(el).children as never).trim() === "Apply");
const type = (h: Island, p: DiscountProduct, value: string) =>
  (propsOf(percentBox(h, p)).onChange as (e: { target: { value: string } }) => void)({ target: { value } });
const click = (el: ReactElement) => (propsOf(el).onClick as () => Promise<void>)();
// The staff line for the monthly-to-yearly switch inside a Pro sale (owner ruling 2026-12-15, option A: allowed by design, said to staff, not to buyers).
const SWITCH_LINE = " A monthly subscriber who switches to yearly while the sale is running gets the sale discount on the whole yearly payment.";
const sentence = (p: DiscountProduct, percent: number) => `Every new checkout for ${DISCOUNT_PRODUCT_LABEL[p]} gets ${percent}% off until you switch it off.`;

beforeEach(() => {
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    fetchCalls.push({ url, body: JSON.parse(String(init.body)) });
    return PUT(new Request(`http://test${url}`, init));
  });
  server.store = {};
  server.calls = [];
  server.failNext = null;
  fetchCalls.length = 0;
  confirmMock.mockReset();
  confirmMock.mockResolvedValue(true);
  refreshMock.mockReset();
});

describe("Discounts section on /admin/settings", () => {
  it("a superadmin switches a product on (confirmed), changes its percent while on (confirmed again), switches it off (no confirm); a refused confirm and a server error change nothing; a support user gets read-only cards", async () => {
    const pass: DiscountProduct = "event_pass";
    const h = renderIsland(AdminDiscountSettings, { initial: allOff(), canWrite: true });

    // One card per product, each with a percent box and a switch: the sweep reports what it checked (zero is a failure).
    let checked = 0;
    for (const p of DISCOUNT_PRODUCTS) {
      expect(propsOf(percentBox(h, p)).min, `${p} floor`).toBe(5);
      expect(propsOf(percentBox(h, p)).max, `${p} ceiling`).toBe(90);
      expect(propsOf(toggle(h, p)).role, `${p} switch`).toBe("switch");
      expect(propsOf(toggle(h, p))["aria-checked"], `${p} opens off`).toBe(false);
      checked++;
    }
    expect(checked, "premise: three products on the page").toBe(3);
    expect(applyButtons(h), "nothing is on, so nothing to apply").toHaveLength(0);

    // On at 50: an empty box cannot switch anything on; 50 can; the confirm is asked once, in the brief's words; one PUT.
    expect(propsOf(toggle(h, pass)).disabled, "an empty percent cannot switch a product on").toBe(true);
    type(h, pass, "50");
    expect(propsOf(toggle(h, pass)).disabled).toBe(false);
    await click(toggle(h, pass));
    expect(confirmMock).toHaveBeenCalledTimes(1);
    expect((confirmMock.mock.calls[0][0] as { body: string }).body).toBe(sentence(pass, 50));
    expect(fetchCalls).toEqual([{ url: "/api/admin/settings", body: { discount: { product: pass, on: true, percent: 50 } } }]);
    expect(server.calls, "the real route handed the writer exactly this").toEqual([{ product: pass, on: true, percent: 50, actorId: "staff-1" }]);
    expect(propsOf(toggle(h, pass))["aria-checked"], "the card shows what the server stored").toBe(true);
    expect(h.text()).toContain("On: 50% off");
    expect(refreshMock, "the page is refreshed so the recent changes follow").toHaveBeenCalledTimes(1);
    for (const p of DISCOUNT_PRODUCTS.filter((x) => x !== pass)) {
      expect(propsOf(toggle(h, p))["aria-checked"], `${p} is untouched`).toBe(false);
    }

    // Change to 40 while on: Apply is dead at the stored 50, live at 40, asks again, and sends a second PUT.
    expect(applyButtons(h)).toHaveLength(1);
    expect(propsOf(applyButtons(h)[0]).disabled, "the stored percent is not a change").toBe(true);
    type(h, pass, "40");
    expect(propsOf(applyButtons(h)[0]).disabled).toBe(false);
    await click(applyButtons(h)[0]);
    expect(confirmMock).toHaveBeenCalledTimes(2);
    expect((confirmMock.mock.calls[1][0] as { body: string }).body).toBe(sentence(pass, 40));
    expect(server.calls.map((c) => [c.on, c.percent])).toEqual([[true, 50], [true, 40]]);
    expect(h.text()).toContain("On: 40% off");

    // Off: one PUT with no percent, and no confirm.
    await click(toggle(h, pass));
    expect(confirmMock, "switching off never asks").toHaveBeenCalledTimes(2);
    expect(fetchCalls[2].body).toEqual({ discount: { product: pass, on: false } });
    expect(server.calls[2]).toEqual({ product: pass, on: false, percent: undefined, actorId: "staff-1" });
    expect(propsOf(toggle(h, pass))["aria-checked"]).toBe(false);
    expect(h.text()).not.toContain("On: ");
    expect(applyButtons(h), "off again, so nothing to apply").toHaveLength(0);

    // A refused confirm sends nothing, on another product, and leaves it off.
    const packs: DiscountProduct = "stream_credit_packs";
    confirmMock.mockResolvedValueOnce(false);
    type(h, packs, "30");
    await click(toggle(h, packs));
    expect(confirmMock).toHaveBeenCalledTimes(3);
    expect(fetchCalls, "no PUT after a refused confirm").toHaveLength(3);
    expect(propsOf(toggle(h, packs))["aria-checked"]).toBe(false);

    // A server error (the real route's 502 from the writer) is shown inline and the card stays as it was.
    server.failNext = "Stripe is down";
    await click(toggle(h, packs));
    expect(h.text()).toContain("Stripe is down");
    expect(propsOf(toggle(h, packs))["aria-checked"], "a failed write leaves the switch where it was").toBe(false);
    expect(h.text()).not.toContain("On: ");
    expect(server.store[packs] ?? null, "and nothing was stored").toBeNull();
    expect(refreshMock, "a failed write still re-reads the server's rows (three writes refreshed, the refused confirm did not)").toHaveBeenCalledTimes(4);

    // Pro alone has a Months box (1-12, opening at 1); the confirm and the card's state name the months; the PUT carries them.
    const pro: DiscountProduct = "pro";
    let monthsChecked = 0;
    for (const p of DISCOUNT_PRODUCTS) {
      expect(monthsBoxes(h, p), `${p}: a Months box only on Pro`).toHaveLength(p === pro ? 1 : 0);
      monthsChecked++;
    }
    expect(monthsChecked, "premise: three products on the page").toBe(3);
    expect([propsOf(byLabel(h, monthsLabel(pro))).min, propsOf(byLabel(h, monthsLabel(pro))).max]).toEqual([1, 12]);
    expect(propsOf(byLabel(h, monthsLabel(pro))).value, "opens at one month").toBe("1");
    type(h, pro, "35");
    typeMonths(h, pro, "3");
    await click(toggle(h, pro));
    const proConfirm = (confirmMock.mock.calls.at(-1)?.[0] as { body: string }).body;
    expect(proConfirm).toBe(
      "New Pro subscribers (groups that never had Pro) get 35% off for the first 3 months (annual buyers get their whole first year at the sale price), until you switch it off." +
        SWITCH_LINE,
    );
    expect(fetchCalls.at(-1)?.body).toEqual({ discount: { product: pro, on: true, percent: 35, months: 3 } });
    expect(server.calls.at(-1)).toEqual({ product: pro, on: true, percent: 35, months: 3, actorId: "staff-1" });
    expect(h.text(), "the card's state names the months").toContain("On: 35% off for the first 3 months");
    expect(h.text(), "and says what a yearly buyer gets").toContain("annual: the whole first year");

    // Only the months change on the sale that is on (35% stays 35%): the Apply dialog names the months, not the percent it did not touch.
    typeMonths(h, pro, "5");
    expect(applyButtons(h), "only the Pro sale is on").toHaveLength(1);
    await click(applyButtons(h)[0]);
    const monthsOnly = confirmMock.mock.calls.at(-1)?.[0] as { title: string; body: string };
    expect(monthsOnly.title).toBe("Change the Pro subscription sale to 5 months?");
    expect(monthsOnly.body).toContain("for the first 5 months");
    // One month is the first payment and has no yearly-first-year note; the monthly-to-yearly switch line (owner ruling 2026-12-15, option A) is on every Pro sale.
    typeMonths(h, pro, "1");
    await click(applyButtons(h)[0]);
    expect((confirmMock.mock.calls.at(-1)?.[0] as { body: string }).body).toBe(
      "New Pro subscribers (groups that never had Pro) get 35% off their first payment, until you switch it off." + SWITCH_LINE,
    );
    expect(confirmMock.mock.calls.at(-1)?.[0] as { title: string }).toMatchObject({ title: "Change the Pro subscription sale to 1 month?" });

    // A support user: every control disabled, no Apply, and the page says why.
    const initial = allOff();
    initial.pro = { on: true, percent: 25, months: 2, couponMissing: false, changedAt: "2026-12-14T09:00:00.000Z", actorEmail: "boss@example.com", history: [] };
    const ro = renderIsland(AdminDiscountSettings, { initial, canWrite: false });
    for (const p of DISCOUNT_PRODUCTS) {
      expect(propsOf(percentBox(ro, p)).disabled, `${p} percent box`).toBe(true);
      expect(propsOf(toggle(ro, p)).disabled, `${p} switch`).toBe(true);
    }
    expect(applyButtons(ro), "no Apply for a user who cannot write").toHaveLength(0);
    expect(propsOf(byLabel(ro, monthsLabel(pro))).disabled, "pro months box").toBe(true);
    expect(ro.text()).toContain("On: 25% off for the first 2 months");
    expect(ro.text()).toContain("by boss@example.com");
    expect(ro.text()).toContain("Read-only");
  });

  it("a sale whose Stripe coupon was deleted shows the red 'Coupon missing' line once, on its own card; a healthy sale and a card that is off show none", () => {
    const MISSING = "Coupon missing in Stripe: switch the sale off and on to mint a new one";
    const stamp = { months: null, changedAt: "2026-12-14T09:00:00.000Z", actorEmail: "boss@example.com", history: [] };
    const initial = allOff();
    initial.pro = { ...stamp, on: true, percent: 35, months: 1, couponMissing: true };
    initial.event_pass = { ...stamp, on: true, percent: 20, couponMissing: false };
    const h = renderIsland(AdminDiscountSettings, { initial, canWrite: true });
    expect(h.text().split(MISSING).length - 1, "the line appears once on the page: only the Pro sale is missing its coupon").toBe(1);
    const line = h.tree().filter((el) => textOf(propsOf(el).children as never).trim() === MISSING);
    expect(line, "one element carries it").toHaveLength(1);
    expect(String(propsOf(line[0]).className), "in red").toContain("text-red-400");

    const healthy = allOff();
    healthy.event_pass = { ...stamp, on: true, percent: 20, couponMissing: false };
    expect(renderIsland(AdminDiscountSettings, { initial: healthy, canWrite: true }).text()).not.toContain(MISSING);
    expect(renderIsland(AdminDiscountSettings, { initial: allOff(), canWrite: true }).text()).not.toContain(MISSING);
  });
});
