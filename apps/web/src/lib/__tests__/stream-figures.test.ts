// The two streaming figures the marketing pages quote: how long one credit's match may run, and the sizes of the credit packs.
// Both are READ from their one authority (`MAX_DURATION_MINUTES` in server/relay/config.ts, `STREAM_CREDIT_PACKS` in
// lib/stream-credit-packs.ts), never typed into a page. The differential cases mock the source with a figure that is NOT
// today's, so a page that kept a typed "3 hours" or "1 · 5 · 20" fails here instead of agreeing with the constant by luck.
import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ minutes: 180, sizes: [1, 5, 20] as number[] }));

vi.mock("@/server/relay/config", () => ({
  get MAX_DURATION_MINUTES() {
    return h.minutes;
  },
}));
vi.mock("@/lib/stream-credit-packs", () => ({
  get STREAM_CREDIT_PACKS() {
    return h.sizes.map((credits) => ({ size: credits, credits }));
  },
}));

import { streamLengthHours, streamPackLine } from "../stream-figures";

describe("streamLengthHours", () => {
  it.each([
    [180, "en", "3"],
    [240, "en", "4"],
    [60, "en", "1"],
    [150, "en", "2.5"],
    [150, "es", "2,5"],
    [150, "fr", "2,5"],
    [150, "nl", "2,5"],
  ])("%i minutes in %s reads %s", (minutes, locale, want) => {
    h.minutes = minutes;
    expect(streamLengthHours(locale)).toBe(want);
  });

  it("follows the constant: two different durations give two different answers", () => {
    h.minutes = 180;
    const three = streamLengthHours("en");
    h.minutes = 300;
    expect(streamLengthHours("en")).not.toBe(three);
  });

  it("refuses a duration that is not a positive number rather than printing 'NaN hours'", () => {
    for (const bad of [0, -60, Number.NaN, Number.POSITIVE_INFINITY]) {
      h.minutes = bad;
      expect(() => streamLengthHours("en"), String(bad)).toThrow(/stream length/i);
    }
  });
});

describe("streamPackLine", () => {
  it("joins every pack's credit count, in catalogue order", () => {
    h.sizes = [1, 5, 20];
    expect(streamPackLine()).toBe("1 · 5 · 20");
    h.sizes = [2, 10, 50];
    expect(streamPackLine()).toBe("2 · 10 · 50");
  });

  it("prints one pack, and refuses an empty catalogue instead of printing a blank stub", () => {
    h.sizes = [7];
    expect(streamPackLine()).toBe("7");
    h.sizes = [];
    expect(() => streamPackLine()).toThrow(/no stream credit packs/i);
  });
});
