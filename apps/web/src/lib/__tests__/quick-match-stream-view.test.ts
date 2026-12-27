// Quick match streaming, Task 3 (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md): which step the camera card on the
// quick match page is in, for whom it says so, and what it says after a refusal. Pure: no DOM, no clock of its own.
//
// Expected values are typed from the brief (task-3-brief.md, its steps and its controller additions), never read from the module.
//
// Sport: not applicable (a match is an id here).
import { describe, expect, it } from "vitest";
import type { StreamSessionState } from "@/server/api-v1/schemas";
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { type StreamCardState, streamCardReducer, streamCardView, streamRefusal } from "../quick-match-stream-view";

const M1 = "00000000-0000-4000-8000-000000000001";
const M2 = "00000000-0000-4000-8000-000000000002";
const M3 = "00000000-0000-4000-8000-000000000003";
const SESSION = "00000000-0000-4000-9000-000000000001";
const ENDS = "2026-12-27T11:00:00.000Z";

/** A quick match nobody has streamed: three streams, no phone, nothing to play. */
const stream = (over: Partial<GuestStream> = {}): GuestStream => ({
  available: true,
  left: 3,
  active: null,
  phone: { standing: "none", model: null, battery: null },
  videoFixtureId: null,
  ...over,
});
const on = (fixtureId: string, state: StreamSessionState = "live", endsAt: string | null = ENDS): GuestStream["active"] => ({
  fixtureId, sessionId: SESSION, state, endsAt,
});
const READY: GuestStream["phone"] = { standing: "ready", model: "Pixel 8", battery: 84 };
const SILENT: GuestStream["phone"] = { standing: "silent", model: "Pixel 8", battery: null };
const view = (over: Partial<GuestStream>, upNext: string | null = M1, setupOpen = false, ended: string | null = null) =>
  streamCardView({ stream: stream(over), upNext, setupOpen, ended });

describe("the camera card's step", () => {
  it("each step, from the state that leads to it (counted)", () => {
    const rows: [string, ReturnType<typeof view>, ReturnType<typeof view>][] = [
      ["nothing streamed, a match up next", view({}), { step: "idle", fixtureId: M1, first: false, next: M1 }],
      ["set-up open, no phone yet", view({}, M1, true), { step: "setup", fixtureId: M1, first: false, next: M1 }],
      ["set-up open, the phone went silent", view({ phone: SILENT }, M1, true), { step: "setup", fixtureId: M1, first: false, next: M1 }],
      ["set-up open, the phone answers", view({ phone: READY }, M1, true), { step: "ready", fixtureId: M1, first: false, next: M1 }],
      ["on air", view({ left: 2, active: on(M1), videoFixtureId: M1 }), { step: "live", fixtureId: M1, first: true, next: null }],
      ["a stream this page saw end, its recording not there yet", view({ left: 2 }, M2, false, M1), { step: "preparing", fixtureId: M1, first: false, next: M2 }],
      ["a recording, and a match up next", view({ left: 2, videoFixtureId: M1 }, M2), { step: "replay", fixtureId: M1, first: false, next: M2 }],
      ["a recording, every match played", view({ left: 2, videoFixtureId: M1 }, null), { step: "replay", fixtureId: M1, first: false, next: null }],
      ["none left, nothing to play", view({ left: 0 }), { step: "used", fixtureId: null, first: false, next: null }],
      ["none left, and a recording", view({ left: 0, videoFixtureId: M3 }), { step: "used", fixtureId: M3, first: false, next: null }],
      ["no match up next, nothing to play", view({}, null), { step: "hidden", fixtureId: null, first: false, next: null }],
      ["streaming is off here", view({ available: false }), { step: "hidden", fixtureId: null, first: false, next: null }],
      ["streaming is off here, and a recording stands", view({ available: false, videoFixtureId: M1 }), { step: "replay", fixtureId: M1, first: false, next: null }],
    ];
    for (const [why, got, want] of rows) expect(got, why).toEqual(want);
    expect(rows).toHaveLength(13);
    // Every step the brief names was reached by a row above.
    expect([...new Set(rows.map(([, got]) => got.step))].sort()).toEqual(
      ["hidden", "idle", "live", "preparing", "ready", "replay", "setup", "used"],
    );
  });

  it("a running stream wins over everything: a changed next match, an open set-up, the last one used, streaming turned off", () => {
    const live = { step: "live", fixtureId: M1, first: true, next: null };
    expect(view({ left: 2, active: on(M1) }, M2), "the next match changed").toEqual(live);
    expect(view({ left: 2, active: on(M1) }, null), "the last match was scored while it streams").toEqual(live);
    expect(view({ left: 2, active: on(M1), phone: READY }, M2, true), "someone else went live while this person set up").toEqual(live);
    expect(view({ left: 0, active: on(M1) }), "the third of three").toEqual(live);
    expect(view({ available: false, active: on(M1) }), "turned off while it runs").toEqual(live);
    expect(view({ active: on(M1) }, M2, false, M2), "an older stream's end").toEqual(live);
  });

  it("a stream on its way up is the live step already; one being stopped waits for its replay, unless it never went live", () => {
    for (const state of ["requested", "provisioning", "warming"] as const) {
      expect(view({ left: 2, active: on(M1, state, null) }, M2), state).toEqual({ step: "live", fixtureId: M1, first: true, next: null });
    }
    expect(view({ left: 2, active: on(M1, "ending") }, M2), "it was live: a recording follows, and nothing starts until it is over")
      .toEqual({ step: "preparing", fixtureId: M1, first: false, next: null });
    expect(view({ left: 3, active: on(M1, "ending", null) }, M2), "cancelled before the picture: no replay to promise")
      .toEqual({ step: "live", fixtureId: M1, first: true, next: null });
  });

  it("set-up is never offered without a match to film, a stream left and streaming on; it opens over a replay and a wait", () => {
    let checked = 0;
    for (const setupOpen of [false, true]) {
      for (const phone of [stream().phone, READY, SILENT]) {
        for (const [why, got] of [
          ["every match played", view({ phone }, null, setupOpen)],
          ["none left", view({ phone, left: 0 }, M1, setupOpen)],
          ["streaming off", view({ phone, available: false }, M1, setupOpen)],
          ["a stream runs", view({ phone, active: on(M2) }, M1, setupOpen)],
        ] as const) {
          expect(got.next, why).toBeNull();
          expect(["idle", "setup", "ready"], why).not.toContain(got.step);
          checked++;
        }
      }
    }
    expect(checked).toBe(24);
    expect(view({ left: 2, videoFixtureId: M1 }, M2, true)).toEqual({ step: "setup", fixtureId: M2, first: false, next: M2 });
    expect(view({ left: 2 }, M2, true, M1)).toEqual({ step: "setup", fixtureId: M2, first: false, next: M2 });
  });

  it("the wait for a replay ends when that match has something to play, and outranks the older replay beside it", () => {
    expect(view({ left: 1, videoFixtureId: M1 }, M3, false, M2), "M1's replay is not the one just made").toMatchObject({ step: "preparing", fixtureId: M2 });
    expect(view({ left: 1, videoFixtureId: M2 }, M3, false, M2)).toMatchObject({ step: "replay", fixtureId: M2 });
    expect(view({ left: 0, videoFixtureId: M1 }, M3, false, M2), "the third one's replay is on its way too").toMatchObject({ step: "preparing", fixtureId: M2, next: null });
  });
});

describe("what the page remembers between two reads", () => {
  const T0 = Date.parse("2026-12-27T10:00:00.000Z");
  const MIN = 60_000;
  const start = (over: Partial<GuestStream> = {}): StreamCardState => ({ stream: stream(over), ended: null, setupOpen: false });
  const read = (was: StreamCardState, over: Partial<GuestStream>, nowMs = T0) => streamCardReducer(was, { type: "read", stream: stream(over), nowMs });

  it("a stream that was live and is gone is one whose replay is on its way, until that replay plays", () => {
    const gone = read(start({ left: 2, active: on(M1) }), { left: 2 });
    expect(gone.ended?.fixtureId).toBe(M1);
    expect(read(gone, { left: 2 }, T0 + 5 * MIN).ended?.fixtureId, "still waiting").toBe(M1);
    expect(read(gone, { left: 2, videoFixtureId: M2 }, T0 + 5 * MIN).ended?.fixtureId, "another match's replay is not it").toBe(M1);
    expect(read(gone, { left: 2, videoFixtureId: M1 }, T0 + 5 * MIN).ended).toBeNull();
  });

  it("the wait is not for ever: a recording that never comes stops being promised", () => {
    const gone = read(start({ left: 2, active: on(M1) }), { left: 2 });
    // A recording is locked within minutes of the end (server/relay/config.ts: at most the slowest tick and the finalisation grace).
    expect(read(gone, { left: 2 }, T0 + 60 * MIN).ended).toBeNull();
  });

  it("no replay is promised for a stream that never went live, one that ends as its replay plays, or a page that saw none", () => {
    expect(read(start({ active: on(M1, "warming", null) }), {}).ended, "never went live").toBeNull();
    expect(read(start({ left: 2, active: on(M1) }), { left: 2, videoFixtureId: M1 }).ended, "the replay is there").toBeNull();
    expect(read(start(), { left: 2 }).ended, "the empty case: nothing was running").toBeNull();
    const gone = read(start({ left: 2, active: on(M1) }), { left: 2 });
    expect(read(gone, { left: 1, active: on(M2, "warming", null) }).ended, "the next stream has begun").toBeNull();
  });

  it("set-up opens and closes, and a running stream closes it: its end does not reopen it", () => {
    const open = streamCardReducer(start(), { type: "setup", open: true });
    expect(open.setupOpen).toBe(true);
    expect(read(open, { phone: READY }).setupOpen, "a poll keeps it open").toBe(true);
    expect(streamCardReducer(open, { type: "setup", open: false }).setupOpen).toBe(false);
    const running = read(open, { left: 2, active: on(M1) });
    expect(running.setupOpen).toBe(false);
    expect(read(running, { left: 2 }).setupOpen).toBe(false);
  });
});

describe("a refusal, in the words that are true for the person who tapped", () => {
  const say = (code: string | null, over: Partial<GuestStream> | null) => streamRefusal(code, over === null ? null : stream(over), M1);

  it("each code, once the page has read the state again (counted)", () => {
    const rows: [string, ReturnType<typeof say>, ReturnType<typeof say>][] = [
      ["the site is full", say("courts_at_once", {}), "full"],
      ["no room for recordings", say("storage_exhausted", {}), "full"],
      ["the phone does not answer", say("phone_not_responding", { phone: SILENT }), "phoneSilent"],
      ["no phone", say("phone_not_paired", {}), "generic"],
      ["not available", say("stream_unavailable", {}), "generic"],
      ["a code this page does not know", say("constructor", {}), "generic"],
      ["too many taps", say(null, {}), "generic"],
      ["the other match's stream has just ended", say("trial_busy", {}), "generic"],
      ["another match is on air", say("trial_busy", { left: 1, active: on(M2) }), "otherMatch"],
      ["this very match is on air: that is what was asked for", say("active_session", { left: 2, active: on(M1) }), null],
      ["none left: the card itself says so", say("trial_used", { left: 0 }), null],
    ];
    for (const [why, got, want] of rows) expect(got, why).toBe(want);
    expect(rows).toHaveLength(11);
  });

  it("a full site is answered first by the server: what applies to THIS quick match is said instead", () => {
    expect(say("courts_at_once", { left: 0 }), "none left").toBeNull();
    expect(say("courts_at_once", { left: 1, active: on(M2) }), "another match of it is on air").toBe("otherMatch");
    expect(say("courts_at_once", { left: 1 }), "nothing of its own in the way").toBe("full");
  });

  it("with no state to read, the code alone answers", () => {
    expect(say("trial_busy", null)).toBe("otherMatch");
    expect(say("courts_at_once", null)).toBe("full");
    expect(say("trial_used", null)).toBe("generic");
    expect(say(null, null), "the request never arrived").toBe("generic");
  });
});
