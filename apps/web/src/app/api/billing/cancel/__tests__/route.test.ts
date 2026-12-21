// POST /api/billing/cancel's `reason` goes to analytics as written, so the route takes only what the dialog offers.
// The billing usecase is the one stand-in: the route's schema and error mapping are real.
import { beforeEach, describe, expect, it, vi } from "vitest";

const usecase = vi.hoisted(() => ({
  requireBillingOwner: vi.fn(async () => ({ orgId: "org-1" })),
  setCancelAtPeriodEnd: vi.fn(async () => ({ cancel_at_period_end: true })),
}));
vi.mock("@/server/usecases/billing-manage", () => usecase);

import { CANCEL_REASONS } from "@/lib/billing-cancel-reasons";
import { POST } from "../route";

const post = (body: unknown) => POST(new Request("http://localhost/api/billing/cancel", { method: "POST", body: JSON.stringify(body) }));

beforeEach(() => {
  usecase.setCancelAtPeriodEnd.mockClear();
});

describe("POST /api/billing/cancel: reason", () => {
  it("passes on every reason the dialog offers, and a blank one", async () => {
    let checked = 0;
    for (const reason of [...CANCEL_REASONS, undefined]) {
      expect((await post({ reason })).status, String(reason)).toBeLessThan(300);
      expect(usecase.setCancelAtPeriodEnd).toHaveBeenLastCalledWith("org-1", true, reason);
      checked++;
    }
    expect(checked).toBe(CANCEL_REASONS.length + 1);
    expect(checked).toBeGreaterThan(1);
  });

  it("refuses free text before anything is cancelled", async () => {
    expect((await post({ reason: "my address is 1 High Street" })).status).toBe(400);
    expect(usecase.setCancelAtPeriodEnd).not.toHaveBeenCalled();
  });
});
