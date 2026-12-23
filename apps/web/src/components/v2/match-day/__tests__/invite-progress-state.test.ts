// The invites pop-up's state, rule by rule (P1-P5 in invite-progress-state.ts).
import { describe, expect, it } from "vitest";
import type { InviteProgress } from "@/lib/invite-progress";
import { initialInviteProgress, inviteProgressUi, progressPollMs, type InviteProgressAction, type InviteProgressUi } from "../invite-progress-state";

const T0 = 1_000_000;
const progress = (o: Partial<InviteProgress> = {}): InviteProgress => ({
  pressedAt: "2026-12-23T10:00:00.000Z", ageMs: 500, opening: true, total: 4, sent: 0, failed: 0, left: 4, msLeft: null, dailyLimit: false, delayed: false, groups: [], problems: [], ...o,
});
const run = (...actions: InviteProgressAction[]): InviteProgressUi => actions.reduce(inviteProgressUi, initialInviteProgress());
const pressed: InviteProgressAction = { type: "pressed", at: T0 };

describe("inviteProgressUi", () => {
  it("P2: the pop-up stands up as soon as a read shows the press, while the open is still out", () => {
    // An earlier press of this round, ten minutes old, is what the first read finds; the next finds the press itself.
    const old = run(pressed, { type: "read", askedAt: T0 + 100, at: T0 + 200, progress: progress({ ageMs: 600_000, left: 0, sent: 4 }) });
    expect([old.open, old.press !== null], "somebody else's press is not this one").toEqual([false, true]);
    const seen = inviteProgressUi(old, { type: "read", askedAt: T0 + 1_200, at: T0 + 1_300, progress: progress({ ageMs: 900 }) });
    expect(seen).toEqual({ progress: progress({ ageMs: 900 }), press: null, open: true });
  });

  it("P2: at the latest it stands up on the first read asked for after the open answered, whatever its age reads", () => {
    const answered = run(pressed, { type: "settled", at: T0 + 900, emailed: true });
    expect(answered.open).toBe(false);
    const inFlight = inviteProgressUi(answered, { type: "read", askedAt: T0 + 800, at: T0 + 950, progress: progress({ ageMs: 600_000 }) });
    expect(inFlight.open, "a read already out when the answer came may still be the old press").toBe(false);
    expect(inviteProgressUi(inFlight, { type: "read", askedAt: T0 + 950, at: T0 + 1_000, progress: progress({ ageMs: 600_000 }) }).open).toBe(true);
  });

  it("P3: an open that wrote no email stands nothing up, and stops looking", () => {
    const s = run(pressed, { type: "settled", at: T0 + 300, emailed: false }, { type: "read", askedAt: T0 + 100, at: T0 + 400, progress: progress({ ageMs: 600_000, left: 0 }) });
    expect([s.open, s.press, progressPollMs(s)]).toEqual([false, null, null]);
  });

  it("P4: Close hides it, Show progress brings it back, and a new read does not", () => {
    const up = run(pressed, { type: "read", askedAt: T0 + 100, at: T0 + 700, progress: progress() });
    const closed = inviteProgressUi(up, { type: "close" });
    expect(closed).toEqual({ ...up, open: false });
    expect(inviteProgressUi(closed, { type: "read", askedAt: T0 + 9_000, at: T0 + 9_100, progress: progress({ sent: 2, left: 2, ageMs: 9_000 }) }).open).toBe(false);
    expect(inviteProgressUi(closed, { type: "show" }).open).toBe(true);
  });

  it("P5: reads every second for the press, then while the pop-up is up or an email is left, and not after the last one", () => {
    const up = run(pressed, { type: "read", askedAt: T0 + 100, at: T0 + 700, progress: progress() });
    const done = inviteProgressUi(up, { type: "read", askedAt: T0 + 5_000, at: T0 + 5_100, progress: progress({ sent: 4, left: 0 }) });
    const rows: [string, InviteProgressUi, number | null][] = [
      ["nothing has been read", run(), null],
      ["the press is out", run(pressed), 1_000],
      ["the pop-up is up", up, 3_000],
      ["closed, emails left", inviteProgressUi(up, { type: "close" }), 10_000],
      ["every email out, still up", done, 3_000],
      ["every email out, closed", inviteProgressUi(done, { type: "close" }), null],
      ["the read was refused", inviteProgressUi(up, { type: "refused" }), null],
    ];
    for (const [name, s, ms] of rows) expect(progressPollMs(s), name).toBe(ms);
    expect(rows.length).toBe(7);
  });
});
