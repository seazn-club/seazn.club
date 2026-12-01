// The overlay's fake realtime double routes broadcasts by EVENT (per-sport overlay T2, m6-2). Tested first, so nothing
// that runs on it is run on a fake that cannot tell two listeners apart.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXTURE_CHANGED_EVENT, SPONSORS_CHANGED_EVENT } from "@/lib/realtime-events";
import { fakeJwt, fakeRealtime } from "./fake-realtime";

beforeEach(() => {
  vi.useFakeTimers({ now: 1_700_000_000_000 });
});
afterEach(() => {
  vi.useRealTimers();
});

const joinTurns = () => vi.advanceTimersByTimeAsync(10);

async function joinedWith(events: string[]) {
  const rt = fakeRealtime();
  const now = Math.floor(Date.now() / 1000);
  await rt.client.realtime.setAuth(fakeJwt(now, now + 3600));
  const calls = new Map<string, number>(events.map((e) => [e, 0]));
  let ch = rt.client.channel("fixture:f1", { config: { private: true } });
  for (const e of events) ch = ch.on("broadcast", { event: e }, () => calls.set(e, (calls.get(e) ?? 0) + 1));
  ch.subscribe(() => {});
  await joinTurns();
  expect(rt.channelStatus(), "the fake's channel joined, or every row below is vacuous").toBe("joined");
  return { rt, calls };
}

describe("fakeRealtime routes broadcasts by event", () => {
  it("two filters on one channel: publish(FIXTURE_CHANGED_EVENT) calls only the first, publish(SPONSORS_CHANGED_EVENT) only the second", async () => {
    const { rt, calls } = await joinedWith([FIXTURE_CHANGED_EVENT, SPONSORS_CHANGED_EVENT]);
    expect(rt.filtersOn(), "both filters kept, neither overwrote the other").toBe(2);
    rt.publish(FIXTURE_CHANGED_EVENT);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.get(FIXTURE_CHANGED_EVENT)).toBe(1);
    expect(calls.get(SPONSORS_CHANGED_EVENT)).toBe(0);
    rt.publish(SPONSORS_CHANGED_EVENT);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.get(FIXTURE_CHANGED_EVENT)).toBe(1);
    expect(calls.get(SPONSORS_CHANGED_EVENT)).toBe(1);
    rt.stop();
  });

  it("one filter: a publish of another event calls nothing", async () => {
    const { rt, calls } = await joinedWith([FIXTURE_CHANGED_EVENT]);
    rt.publish(SPONSORS_CHANGED_EVENT);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.get(FIXTURE_CHANGED_EVENT), "the negative beside the positive above").toBe(0);
    rt.stop();
  });

  it("publish() with no event is FIXTURE_CHANGED_EVENT — the default that keeps 4b's cases meaning what they meant", async () => {
    const { rt, calls } = await joinedWith([FIXTURE_CHANGED_EVENT, SPONSORS_CHANGED_EVENT]);
    rt.publish();
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.get(FIXTURE_CHANGED_EVENT)).toBe(1);
    expect(calls.get(SPONSORS_CHANGED_EVENT)).toBe(0);
    rt.stop();
  });
});
