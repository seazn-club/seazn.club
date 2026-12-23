// The two rules of the invite progress that are pure: the state of a group's line, and the time left. Expected values are worked out by hand
// from the pace the case states, never read back from the module.
import { describe, expect, it } from "vitest";
import { inviteGroupState, sendingTimeLeftMs } from "@/lib/invite-progress";

describe("inviteGroupState", () => {
  it("waiting, sending, sent and the two problems: ended short, and stopped", () => {
    const rows: [string, Parameters<typeof inviteGroupState>[0], string][] = [
      ["nothing has gone", { total: 40, sent: 0, left: 40, started: false, stopped: false }, "waiting"],
      ["the first is on its way", { total: 40, sent: 0, left: 40, started: true, stopped: false }, "sending"],
      ["part of them", { total: 40, sent: 17, left: 23, started: true, stopped: false }, "sending"],
      ["all of them", { total: 40, sent: 40, left: 0, started: true, stopped: false }, "sent"],
      ["one did not arrive", { total: 40, sent: 39, left: 0, started: true, stopped: false }, "problem"],
      ["the day's limit, none gone", { total: 40, sent: 0, left: 40, started: false, stopped: true }, "problem"],
      ["the day's limit, all of these gone before it", { total: 40, sent: 40, left: 0, started: true, stopped: true }, "sent"],
    ];
    for (const [name, g, want] of rows) expect(inviteGroupState(g), name).toBe(want);
    expect(rows.length).toBe(7);
  });
});

describe("sendingTimeLeftMs", () => {
  it("is the emails left at the average pace since the press", () => {
    // 60 in 90 s is 40 a minute; 80 left is two minutes.
    expect(sendingTimeLeftMs({ ageMs: 90_000, accepted: 60, left: 80, sinceLastMs: 2_000 })).toBe(120_000);
  });

  it("has no answer without a pace: too fresh, nothing sent, nothing moved for a minute, nothing left", () => {
    const going = { ageMs: 90_000, accepted: 60, left: 80, sinceLastMs: 2_000 };
    const none: [string, Partial<typeof going>][] = [
      // The request's own first seconds: 17 emails in them would promise 128 in about two minutes, and the worker behind it takes three.
      ["just short of 30 s after the press", { ageMs: 29_999 }],
      ["nothing accepted", { accepted: 0 }],
      ["the last went a minute ago", { sinceLastMs: 60_000 }],
      ["nothing left", { left: 0 }],
    ];
    for (const [name, over] of none) expect(sendingTimeLeftMs({ ...going, ...over }), name).toBeNull();
    expect(sendingTimeLeftMs({ ...going, sinceLastMs: 59_999 }), "just inside the minute").not.toBeNull();
    expect(sendingTimeLeftMs({ ...going, ageMs: 30_000 }), "a pace to read").not.toBeNull();
    expect(none.length).toBe(4);
  });
});
