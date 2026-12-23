// The invites pop-up's state, rule by rule (P1-P6 in invite-progress-state.ts). How many reads each end state really costs is counted through the
// round panel (invite-progress.test.tsx).
import { describe, expect, it } from "vitest";
import type { InviteProgress } from "@/lib/invite-progress";
import { initialInviteProgress, inviteProgressUi, isStale, PRESS_GIVE_UP_MS, progressPollMs, type InviteProgressAction, type InviteProgressUi } from "../invite-progress-state";

const T0 = 1_000_000;
/** The server's clock at the press, and the last check-in deadline, ten minutes on. */
const PRESSED = "2026-12-23T10:00:00.000Z";
const TEN_MIN = 600_000;
const group = { fromBoard: 1, toBoard: 2, total: 4, sent: 0, state: "sending", opensAt: PRESSED, closesAt: "2026-12-23T10:10:00.000Z", here: 0, players: 4 } as const;
const progress = (o: Partial<InviteProgress> = {}): InviteProgress => ({
  pressedAt: PRESSED, ageMs: 500, opening: true, total: 4, sent: 0, failed: 0, left: 4, msLeft: null, dailyLimit: false, delayed: false, groups: [group], problems: [], ...o,
});
const run = (...actions: InviteProgressAction[]): InviteProgressUi => actions.reduce(inviteProgressUi, initialInviteProgress());
const pressed: InviteProgressAction = { type: "pressed", at: T0 };

describe("inviteProgressUi", () => {
  it("P2: the pop-up stands up as soon as a read shows the press, while the open is still out", () => {
    // An earlier press of this round, ten minutes old, is what the first read finds; the next finds the press itself.
    const old = run(pressed, { type: "read", askedAt: T0 + 100, at: T0 + 200, progress: progress({ pressedAt: "2026-12-23T09:50:00.000Z", ageMs: 600_000, left: 0, sent: 4 }) });
    expect([old.open, old.press !== null], "somebody else's press is not this one").toEqual([false, true]);
    const seen = inviteProgressUi(old, { type: "read", askedAt: T0 + 1_200, at: T0 + 1_300, progress: progress({ ageMs: 900 }) });
    expect(seen).toMatchObject({ progress: progress({ ageMs: 900 }), press: null, open: true });
  });

  it("P2: the first read asked for after the open answered ends the search, and an older press it finds is not shown as this one", () => {
    const answered = run(pressed, { type: "settled", at: T0 + 900, emailed: true });
    const older = progress({ ageMs: 60_000 });
    const inFlight = inviteProgressUi(answered, { type: "read", askedAt: T0 + 800, at: T0 + 950, progress: older });
    expect([inFlight.open, inFlight.press !== null], "a read already out when the answer came may have been too early").toEqual([false, true]);
    const ended = inviteProgressUi(inFlight, { type: "read", askedAt: T0 + 950, at: T0 + 1_000, progress: older });
    expect([ended.open, ended.press, ended.progress]).toEqual([false, null, older]);
  });

  it("P2: the press read before this one is never this one, however young it is", () => {
    // Another organiser's press half a second before ours: its age alone would pass for ours.
    const before = progress({ ageMs: 400 });
    const s = run({ type: "read", askedAt: T0 - 200, at: T0 - 100, progress: before }, pressed);
    expect(inviteProgressUi(s, { type: "read", askedAt: T0 + 100, at: T0 + 200, progress: progress({ ageMs: 700 }) }).open).toBe(false);
    expect(inviteProgressUi(s, { type: "read", askedAt: T0 + 100, at: T0 + 200, progress: progress({ pressedAt: "2026-12-23T10:00:00.500Z", ageMs: 150 }) }).open).toBe(true);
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

  it("P5: reads every second for the press, then while an email is left or the pop-up is up over an open check-in, and not after", () => {
    const up = run(pressed, { type: "read", askedAt: T0 + 100, at: T0 + 700, progress: progress() });
    const then = (p: Partial<InviteProgress>) => inviteProgressUi(up, { type: "read", askedAt: T0 + 5_000, at: T0 + 5_100, progress: progress({ sent: 4, left: 0, ...p }) });
    const rows: [string, InviteProgressUi, number | null][] = [
      ["nothing has been read", run(), null],
      ["the press is out", run(pressed), 1_000],
      ["the pop-up is up", up, 3_000],
      ["closed, emails left", inviteProgressUi(up, { type: "close" }), 10_000],
      ["every email out, still up", then({}), 10_000],
      ["and the last check-in a moment from closing", then({ ageMs: TEN_MIN - 1 }), 10_000],
      ["and the last check-in closed", then({ ageMs: TEN_MIN }), null],
      ["every email out, closed", inviteProgressUi(then({}), { type: "close" }), null],
      ["the read was refused", inviteProgressUi(up, { type: "refused" }), null],
    ];
    for (const [name, s, ms] of rows) expect(progressPollMs(s), name).toBe(ms);
    expect(rows.length).toBe(9);
  });

  it("P5: a press that is no longer on file takes its pop-up with it", () => {
    const up = run(pressed, { type: "read", askedAt: T0 + 100, at: T0 + 700, progress: progress() });
    const gone = inviteProgressUi(up, { type: "read", askedAt: T0 + 3_000, at: T0 + 3_100, progress: progress({ pressedAt: null, ageMs: 0, total: 0, left: 0, groups: [] }) });
    expect([gone.open, progressPollMs(gone)]).toEqual([false, null]);
  });

  it("P6: after three failures in a row the numbers are called out of date and asked for less often; one answer makes them live again", () => {
    const up = run(pressed, { type: "read", askedAt: T0 + 100, at: T0 + 700, progress: progress() });
    const fail = (s: InviteProgressUi, n: number) => Array.from({ length: n }).reduce<InviteProgressUi>((x) => inviteProgressUi(x, { type: "failed", at: T0 + 1_000 }), s);
    expect([isStale(fail(up, 2)), progressPollMs(fail(up, 2))]).toEqual([false, 3_000]);
    expect([isStale(fail(up, 3)), progressPollMs(fail(up, 3))]).toEqual([true, 30_000]);
    const back = inviteProgressUi(fail(up, 3), { type: "read", askedAt: T0 + 40_000, at: T0 + 40_100, progress: progress({ ageMs: 40_000 }) });
    expect([isStale(back), progressPollMs(back), back.open]).toEqual([false, 3_000, true]);
  });

  /** `n` failures in a row, each back at `at`. */
  const failing = (s: InviteProgressUi, n: number, at: number) => Array.from({ length: n }).reduce<InviteProgressUi>((x) => inviteProgressUi(x, { type: "failed", at }), s);

  it("P6: failing reads are given up at the last deadline, by the server's clock, and only once the numbers are called out of date", () => {
    // The read came back at T0 + 700 with the press 500 ms old, so the deadline is 599.5 s after that on this screen's clock.
    const up = run(pressed, { type: "read", askedAt: T0 + 100, at: T0 + 700, progress: progress() });
    const deadline = T0 + 700 + TEN_MIN - 500;
    const after = (n: number, at: number) => { const s = failing(up, n, at); return [isStale(s), progressPollMs(s)]; };
    // A laptop opened after the deadline: its first reads fail before the network is back.
    expect(after(1, deadline), "one late failure: still asking").toEqual([false, 3_000]);
    expect(after(2, deadline)).toEqual([false, 3_000]);
    expect(after(3, deadline), "the third stops, and says so").toEqual([true, null]);
    expect(after(3, deadline - 1), "before the deadline they go on").toEqual([true, 30_000]);
  });

  it("P6: a press never seen is given up ten minutes after it", () => {
    const looking = run(pressed, { type: "settled", at: T0 + 900, emailed: true });
    expect(progressPollMs(failing(looking, 3, T0 + PRESS_GIVE_UP_MS - 1))).toBe(30_000);
    const given = failing(looking, 3, T0 + PRESS_GIVE_UP_MS);
    expect([given.press, progressPollMs(given)]).toEqual([null, null]);
    expect(PRESS_GIVE_UP_MS).toBe(TEN_MIN);
    expect(progressPollMs(inviteProgressUi(given, { type: "pressed", at: T0 + 2 * TEN_MIN })), "a new press is looked for again").toBe(1_000);
  });
});
