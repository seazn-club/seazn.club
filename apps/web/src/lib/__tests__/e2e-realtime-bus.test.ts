// The e2e realtime bridge's bus (per-sport overlay T2, r3-m2): in-process, history-free, one delivery per stream.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  cutE2eChannel,
  e2eBusListenerCount,
  e2eRealtimeBusActive,
  publishToE2eBus,
  restoreE2eChannel,
  subscribeE2eBus,
  type BusMessage,
} from "../e2e-realtime-bus";

const CH = "fixture:bus-test-1";
const msg = (event: string, topic = CH): BusMessage => ({ topic, event, payload: {}, private: true });

beforeEach(() => {
  vi.stubEnv("E2E_REALTIME_BRIDGE", "1");
  vi.stubEnv("FLY_APP_NAME", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  restoreE2eChannel(CH);
});

describe("the e2e realtime bus", () => {
  it("active only with the flag and off Fly", () => {
    expect(e2eRealtimeBusActive()).toBe(true);
    vi.stubEnv("FLY_APP_NAME", "seazn-prod");
    expect(e2eRealtimeBusActive()).toBe(false);
    vi.stubEnv("FLY_APP_NAME", "");
    vi.stubEnv("E2E_REALTIME_BRIDGE", "0");
    expect(e2eRealtimeBusActive()).toBe(false);
  });

  it("inactive: a publish reaches nobody", () => {
    const got: string[] = [];
    const off = subscribeE2eBus(CH, (m) => got.push(m.event), () => {});
    vi.stubEnv("E2E_REALTIME_BRIDGE", "");
    publishToE2eBus([msg("state_changed")]);
    expect(got).toEqual([]);
    off();
  });

  it("after unsubscribe the listener count returns to its baseline and a publish writes nothing", () => {
    const base = e2eBusListenerCount(CH);
    const got: string[] = [];
    const off = subscribeE2eBus(CH, (m) => got.push(m.event), () => {});
    expect(e2eBusListenerCount(CH)).toBe(base + 1);
    off();
    expect(e2eBusListenerCount(CH)).toBe(base);
    publishToE2eBus([msg("state_changed")]);
    expect(got).toEqual([]);
  });

  it("a subscriber that joins after a publish receives nothing old", () => {
    publishToE2eBus([msg("state_changed")]);
    const got: string[] = [];
    const off = subscribeE2eBus(CH, (m) => got.push(m.event), () => {});
    expect(got, "no history").toEqual([]);
    publishToE2eBus([msg("sponsors_changed")]);
    expect(got).toEqual(["sponsors_changed"]);
    off();
  });

  it("two streams on one channel (a reloaded page) each receive a message once; another topic reaches neither", () => {
    const a: string[] = [];
    const b: string[] = [];
    const offA = subscribeE2eBus(CH, (m) => a.push(m.event), () => {});
    const offB = subscribeE2eBus(CH, (m) => b.push(m.event), () => {});
    publishToE2eBus([msg("state_changed"), msg("state_changed", "fixture:other")]);
    expect(a).toEqual(["state_changed"]);
    expect(b).toEqual(["state_changed"]);
    offA();
    offB();
  });

  it("a cut ends the channel's streams (answering how many) and leaves another channel's", () => {
    const ended: string[] = [];
    const offA = subscribeE2eBus(CH, () => {}, () => ended.push("a"));
    const offO = subscribeE2eBus("fixture:other", () => {}, () => ended.push("o"));
    expect(cutE2eChannel(CH)).toBe(1);
    expect(ended).toEqual(["a"]);
    expect(e2eBusListenerCount(CH)).toBe(0);
    offA();
    offO();
  });
});
