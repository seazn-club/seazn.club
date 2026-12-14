// The percent the Seazn credit tiles show (discount switch Task 3b): every server page that mounts a credit tile reads the sale through
// `streamPackSalePercent` and hands the number down. It is the buyer surfaces' read, so it fails SOFT: a setting that cannot be read is
// "no sale" (the tile shows the list price, as the pricing page does), never a crash on a page that is mostly about something else, and
// the checkout reads the setting again at the click. No database: the setting read is doubled (its own decode, cache and failure modes are
// proven in discount-settings.test.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";

const read = vi.hoisted(() => ({ active: vi.fn() }));
vi.mock("@/lib/discount-read", () => ({ activeDiscounts: read.active }));
const logged = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@/server/logger", () => ({ log: { error: logged.error, warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));
const sentry = vi.hoisted(() => ({ captureError: vi.fn() }));
vi.mock("@/lib/sentry", () => ({ captureError: sentry.captureError }));

import { streamPackSalePercent } from "@/lib/stream-pack-sale";

type Active = Record<"stream_credit_packs" | "pro" | "event_pass", { percent: number; couponId: string } | null>;
const NONE: Active = { stream_credit_packs: null, pro: null, event_pass: null };
const on = (percent: number) => ({ percent, couponId: "co_fake" });

beforeEach(() => {
  vi.clearAllMocks();
  read.active.mockResolvedValue(NONE);
});

describe("streamPackSalePercent", () => {
  it("is the stored percent while the switch is on, for every percent the switch can hold (the band's ends and the middle)", async () => {
    let checked = 0;
    for (const percent of [5, 30, 50, 90]) {
      read.active.mockResolvedValue({ ...NONE, stream_credit_packs: on(percent) });
      expect(await streamPackSalePercent(), `percent ${percent}`).toBe(percent);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("is null while the switch is off (the empty case)", async () => {
    expect(await streamPackSalePercent()).toBeNull();
  });

  it("answers for the Seazn credit packs ALONE: a sale on Pro or on the Event Pass is not a sale on the packs", async () => {
    read.active.mockResolvedValue({ stream_credit_packs: null, pro: on(30), event_pass: on(20) });
    expect(await streamPackSalePercent()).toBeNull();
    // ...and the packs' own percent is not borrowed from another product's.
    read.active.mockResolvedValue({ stream_credit_packs: on(50), pro: on(30), event_pass: on(20) });
    expect(await streamPackSalePercent()).toBe(50);
  });

  it("follows the setting between calls: on, then off, then a new percent (no answer is remembered here)", async () => {
    read.active.mockResolvedValue({ ...NONE, stream_credit_packs: on(50) });
    expect(await streamPackSalePercent()).toBe(50);
    read.active.mockResolvedValue(NONE);
    expect(await streamPackSalePercent()).toBeNull();
    read.active.mockResolvedValue({ ...NONE, stream_credit_packs: on(25) });
    expect(await streamPackSalePercent()).toBe(25);
  });

  it("a failed read is 'no sale', not a throw: the fault is logged with its cause AND reported (as the checkout's own read reports it)", async () => {
    const cause = new Error("redis and postgres are both down");
    read.active.mockRejectedValue(cause);
    await expect(streamPackSalePercent()).resolves.toBeNull();
    expect(logged.error).toHaveBeenCalledTimes(1);
    expect(logged.error.mock.calls[0]![0]).toMatchObject({ err: cause });
    expect(sentry.captureError).toHaveBeenCalledTimes(1);
    expect(sentry.captureError.mock.calls[0]![0]).toBe(cause);
    expect(sentry.captureError.mock.calls[0]![1]).toMatchObject({ route: "discount/stream-pack-sale.read" });
    // The pair: a read that works logs and reports nothing.
    logged.error.mockClear();
    sentry.captureError.mockClear();
    read.active.mockResolvedValue({ ...NONE, stream_credit_packs: on(50) });
    expect(await streamPackSalePercent()).toBe(50);
    expect(logged.error).not.toHaveBeenCalled();
    expect(sentry.captureError).not.toHaveBeenCalled();
  });
});
