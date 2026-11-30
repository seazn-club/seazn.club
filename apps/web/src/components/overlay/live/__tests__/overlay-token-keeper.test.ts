// The token keeper's mint-retry policy, driven directly on its own clock (Task 4b fix round 2, N1). Real timers: an
// unhandled rejection is only reported by Node after real ticks.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/client";
import { MINT_TRIES, tokenKeeper } from "../overlay-token-keeper";
import { fakeJwt } from "./fake-realtime";

const T0 = 1_700_000_000_000;
const ticks = async () => {
  for (let i = 0; i < 3; i++) await new Promise((r) => setImmediate(r));
};

function keeperWith(apply: (t: string) => Promise<void>) {
  const clock = { t: T0 };
  const sec = Math.floor(T0 / 1000);
  const mint = vi.fn(async () => ({ token: fakeJwt(sec, sec + 1000), channel: "fixture:f1" }));
  const keeper = tokenKeeper({ mint, apply, now: () => clock.t, first: fakeJwt(sec, sec + 1000), isClosed: () => false });
  clock.t = T0 + 900_000; // past the re-mint point (80% of 1000 s), before the expiry
  return { keeper, mint, clock };
}

describe("tokenKeeper", () => {
  const unhandled: unknown[] = [];
  const onUnhandled = (reason: unknown) => unhandled.push(reason);
  afterEach(() => {
    process.off("unhandledRejection", onUnhandled);
    unhandled.length = 0;
  });

  it("an apply that throws counts a miss and leaves no unhandled rejection", async () => {
    process.on("unhandledRejection", onUnhandled);
    const apply = vi.fn(async () => {
      throw new Error("setAuth failed");
    });
    const { keeper, mint } = keeperWith(apply);
    for (let i = 0; i < MINT_TRIES + 2; i++) {
      keeper.ifDue();
      await ticks();
    }
    expect(apply, "every minted token was offered to setAuth").toHaveBeenCalledTimes(MINT_TRIES);
    expect(mint, "each failed apply counted a miss: the cap stopped the asking").toHaveBeenCalledTimes(MINT_TRIES);
    await expect(keeper.readyForReplacement(), "a replacement's ask never rejects").resolves.toBe(true);
    await ticks();
    expect(unhandled, "no unhandled rejection").toEqual([]);
  });

  it("a refusal survives a leave from joined", async () => {
    const { keeper, mint } = keeperWith(async () => {});
    mint.mockRejectedValue(new ApiError("realtime not available for this competition", 403));
    keeper.ifDue();
    await ticks();
    keeper.leftJoined();
    keeper.ifDue();
    await ticks();
    keeper.joined();
    keeper.ifDue();
    await ticks();
    expect(mint, "one refused mint, and never again").toHaveBeenCalledTimes(1);
  });

  it("a leave from joined re-arms the transient tries", async () => {
    const { keeper, mint } = keeperWith(async () => {});
    mint.mockRejectedValue(new Error("503"));
    for (let i = 0; i < MINT_TRIES + 1; i++) {
      keeper.ifDue();
      await ticks();
    }
    expect(mint).toHaveBeenCalledTimes(MINT_TRIES);
    keeper.leftJoined();
    keeper.ifDue();
    await ticks();
    expect(mint, "the leave re-armed the tries").toHaveBeenCalledTimes(MINT_TRIES + 1);
  });
});
