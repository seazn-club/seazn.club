// The renewal true-up reads the PLAN line, never `lines.data[0]`.
//
// `quantity_paid` is the mirror of what the PLAN ITEM was billed for, and on a
// renewal the invoice line is the only record of that (the item may have moved
// on by the time a replayed event is handled). A group with an
// extra-organisation rider carries two subscription lines, and Stripe does not
// promise which comes first: reading line 0 recorded the RIDER's quantity as the
// plan's paid seats whenever the rider came first.
//
// Pure: the database, the sync and the side mails are mocked, so this runs in
// CI's no-database unit job. The DB half of the seam (a real webhook event
// through processStripeEvent to quantity_paid) is in billing-group-move.test.ts.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

const h = vi.hoisted(() => ({
  sync: vi.fn(async () => ({ quantity: 0, charged: false, synced: false })),
  warn: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  // Every statement in the paid-invoice path finds the one group.
  sql: vi.fn(async () => [{ id: "grp_1" }]),
}));
vi.mock("@/server/usecases/billing-groups", () => ({ syncGroupQuantity: h.sync }));
vi.mock("@/server/logger", () => ({
  log: { warn: h.warn, error: vi.fn(), info: vi.fn(), debug: vi.fn() },
}));
vi.mock("@/lib/entitlements", () => ({ invalidateGroupEntitlements: vi.fn() }));
vi.mock("@/lib/posthog-server", () => ({ captureServer: vi.fn() }));
vi.mock("@/lib/revshare", () => ({ reportSale: vi.fn() }));
vi.mock("@/server/usecases/billing-events/group-resolution", () => ({
  ownerDistinctId: vi.fn(),
  primaryOrgForGroup: vi.fn(),
}));
vi.mock("@/server/usecases/billing-events/lifecycle-mail", () => ({
  queuePaidInvoiceMail: vi.fn(),
  queueRenewalActionRequiredMail: vi.fn(),
  queueRenewalFailedMail: vi.fn(),
  queueRenewalUpcomingMail: vi.fn(),
}));

import {
  handleInvoicePaymentSucceeded,
  invoicedSeats,
} from "@/server/usecases/billing-events/invoices";
import { ORG_ADDONS } from "@/lib/org-addons";
import captured from "./fixtures/stripe-billing-lifecycle-events.json";

const riderKey = ORG_ADDONS.find((e) => e.planKey === "pro")!.lookupKey;

/** A subscription-item line as the captured webhook payloads carry it. */
const line = (quantity: number | null, lookupKey: string | null, proration = false) => ({
  object: "line_item",
  quantity,
  ...(lookupKey === null ? {} : { price: { id: `price_${lookupKey}`, lookup_key: lookupKey } }),
  parent: {
    type: "subscription_item_details",
    subscription_item_details: { proration, subscription_item: "si_x" },
  },
});

const invoice = (lines: unknown[], billingReason = "subscription_cycle") =>
  ({
    id: "in_test",
    billing_reason: billingReason,
    parent: { subscription_details: { subscription: "sub_test" } },
    lines: { data: lines },
  }) as unknown as Stripe.Invoice;

describe("invoicedSeats", () => {
  it("reads the plan line when the rider is line 0", () => {
    expect(invoicedSeats(invoice([line(2, riderKey), line(5, "seazn_pro_monthly")]))).toBe(5);
  });

  it("reads the plan line when it is line 0 too (order does not matter)", () => {
    expect(invoicedSeats(invoice([line(5, "seazn_pro_monthly"), line(2, riderKey)]))).toBe(5);
  });

  it("skips last period's proration lines a renewal carries", () => {
    // create_prorations books an attach onto the NEXT invoice, which is this
    // renewal: its proration lines carry the quantity of the change, not the
    // seats this period is billed for.
    const lines = [line(4, "seazn_pro_monthly", true), line(5, "seazn_pro_monthly")];
    expect(invoicedSeats(invoice(lines))).toBe(5);
  });

  it("returns null when the invoice has no plan line (rider only), never 0", () => {
    expect(invoicedSeats(invoice([line(2, riderKey)]))).toBeNull();
  });

  it("returns null on an invoice with no lines", () => {
    expect(invoicedSeats(invoice([]))).toBeNull();
  });

  it("returns null rather than guess when two lines could each be the plan", () => {
    // No price object on either line (a payload shape that omits it): picking
    // the first could pick the rider, which is the defect this exists to stop.
    expect(invoicedSeats(invoice([line(2, null), line(5, null)]))).toBeNull();
  });

  it("returns null when the plan line carries no usable quantity", () => {
    expect(invoicedSeats(invoice([line(null, "seazn_pro_monthly")]))).toBeNull();
    expect(invoicedSeats(invoice([line(0, "seazn_pro_monthly")]))).toBeNull();
  });

  it("reads every captured paid invoice's own line quantity (real Stripe payloads)", () => {
    let checked = 0;
    for (const ev of Object.values(captured.events) as {
      type: string;
      data: { object: { lines?: { data: { quantity?: number }[] } } };
    }[]) {
      if (ev.type !== "invoice.payment_succeeded") continue;
      const lines = ev.data.object.lines?.data ?? [];
      expect(lines.length).toBe(1);
      expect(invoicedSeats(ev.data.object as unknown as Stripe.Invoice)).toBe(lines[0].quantity);
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(5);
  });
});

describe("the renewal true-up passes the plan line to the sync", () => {
  beforeEach(() => {
    h.sync.mockClear();
    h.warn.mockClear();
  });

  it("hands syncGroupQuantity the PLAN line's seats when the rider is line 0", async () => {
    await handleInvoicePaymentSucceeded(invoice([line(2, riderKey), line(5, "seazn_pro_monthly")]));
    expect(h.sync).toHaveBeenCalledTimes(1);
    expect(h.sync).toHaveBeenCalledWith("grp_1", { renewal: true, invoicedQuantity: 5 });
    expect(h.warn).not.toHaveBeenCalled();
  });

  it("with no plan line it warns and lets the sync keep the item's own quantity (undefined, never 0)", async () => {
    await handleInvoicePaymentSucceeded(invoice([line(2, riderKey)]));
    expect(h.sync).toHaveBeenCalledTimes(1);
    expect(h.sync).toHaveBeenCalledWith("grp_1", { renewal: true, invoicedQuantity: undefined });
    expect(h.warn).toHaveBeenCalledTimes(1);
  });

  it("does not true up on a mid-period proration invoice at all", async () => {
    await handleInvoicePaymentSucceeded(
      invoice([line(2, riderKey), line(5, "seazn_pro_monthly")], "subscription_update"),
    );
    expect(h.sync).not.toHaveBeenCalled();
  });
});
