// Quick match streaming, Task 3 (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md): which step the camera card on the
// quick match page is in, for whom it says so, and what it says after a refusal. Pure: no DOM, no clock of its own.
//
// Expected values are typed from the brief (task-3-brief.md, its steps and its controller additions), never read from the module.
//
// Sport: not applicable (a match is an id here).
import { describe, expect, it } from "vitest";
import type { StreamSessionState } from "@/server/api-v1/schemas";
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { CARD_OPENED, type StreamCardState, type StreamCardStep, foldMark, streamCardFolded, streamCardFolds, streamCardReducer, streamCardView, streamRefusal } from "../quick-match-stream-view";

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
  replays: [], replayComingFixtureId: null,
  ...over,
});
const on = (fixtureId: string, state: StreamSessionState = "live", endsAt: string | null = ENDS): GuestStream["active"] => ({
  fixtureId, sessionId: SESSION, state, endsAt,
});
const READY: GuestStream["phone"] = { standing: "ready", model: "Pixel 8", battery: 84 };
const SILENT: GuestStream["phone"] = { standing: "silent", model: "Pixel 8", battery: null };
const view = (over: Partial<GuestStream>, upNext: string | null = M1, setupOpen = false) => streamCardView({ stream: stream(over), upNext, setupOpen });

describe("the camera card's step", () => {
  it("each step, from the state that leads to it (counted)", () => {
    const rows: [string, ReturnType<typeof view>, ReturnType<typeof view>][] = [
      ["nothing streamed, a match up next", view({}), { step: "idle", fixtureId: M1, first: false, next: M1 }],
      ["set-up open, no phone yet", view({}, M1, true), { step: "setup", fixtureId: M1, first: false, next: M1 }],
      ["set-up open, the phone went silent", view({ phone: SILENT }, M1, true), { step: "setup", fixtureId: M1, first: false, next: M1 }],
      ["set-up open, the phone answers", view({ phone: READY }, M1, true), { step: "ready", fixtureId: M1, first: false, next: M1 }],
      ["on air", view({ left: 2, active: on(M1), videoFixtureId: M1 }), { step: "live", fixtureId: M1, first: true, next: null }],
      ["a stream is over, its recording not there yet", view({ left: 2, replayComingFixtureId: M1 }, M2), { step: "preparing", fixtureId: M1, first: false, next: M2 }],
      ["the same after the last match", view({ left: 2, replayComingFixtureId: M1 }, null), { step: "preparing", fixtureId: M1, first: false, next: null }],
      ["a recording, and a match up next", view({ left: 2, videoFixtureId: M1 }, M2), { step: "replay", fixtureId: M1, first: false, next: M2 }],
      ["a recording, every match played", view({ left: 2, videoFixtureId: M1 }, null), { step: "replay", fixtureId: M1, first: false, next: null }],
      ["none left, nothing to play", view({ left: 0 }), { step: "used", fixtureId: null, first: false, next: null }],
      ["none left, and a recording", view({ left: 0, videoFixtureId: M3 }), { step: "used", fixtureId: M3, first: false, next: null }],
      ["no match up next, nothing to play", view({}, null), { step: "hidden", fixtureId: null, first: false, next: null }],
      ["streaming is off here", view({ available: false }), { step: "hidden", fixtureId: null, first: false, next: null }],
      ["streaming is off here, and a recording stands", view({ available: false, videoFixtureId: M1 }), { step: "replay", fixtureId: M1, first: false, next: null }],
    ];
    for (const [why, got, want] of rows) expect(got, why).toEqual(want);
    expect(rows).toHaveLength(14);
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
    expect(view({ active: on(M1), replayComingFixtureId: M2 }, M2), "an older stream's replay on its way").toEqual(live);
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
    expect(view({ left: 2, replayComingFixtureId: M1 }, M2, true)).toEqual({ step: "setup", fixtureId: M2, first: false, next: M2 });
  });

  it("the wait for a replay outranks the older replay beside it, and the word that the free streams are used", () => {
    expect(view({ left: 1, videoFixtureId: M1, replayComingFixtureId: M2 }, M3)).toMatchObject({ step: "preparing", fixtureId: M2 });
    expect(view({ left: 0, videoFixtureId: M1, replayComingFixtureId: M2 }, M3), "the third one's replay is on its way too").toMatchObject({ step: "preparing", fixtureId: M2, next: null });
  });
});

// The owner's ask of 2026-12-28: a close button that folds the card to one row.
describe("the card folded away", () => {
  const folded = (kept: string | null, over: Partial<GuestStream>, setupOpen = false) => {
    const now = stream(over);
    return streamCardFolded(streamCardView({ stream: now, upNext: M1, setupOpen }).step, now, kept);
  };
  const nothing = foldMark(stream());

  it("the offer, the wait for a replay, a replay and the used card fold; set-up and a stream never do (counted)", () => {
    const rows: Record<StreamCardStep, boolean> = { idle: true, replay: true, used: true, setup: false, ready: false, live: false, preparing: true, hidden: false };
    for (const [step, want] of Object.entries(rows) as [StreamCardStep, boolean][]) {
      expect(streamCardFolds(step), step).toBe(want);
      const now = step === "preparing" ? stream({ left: 2, replayComingFixtureId: M1 }) : stream();
      expect(streamCardFolded(step, now, foldMark(now)), `${step}, folded before`).toBe(want);
      expect(streamCardFolded(step, now, CARD_OPENED), `${step}, opened`).toBe(false);
    }
    expect(Object.keys(rows)).toHaveLength(8);
  });

  it("before this person has closed or opened it, it is closed when there is nothing to play, and open otherwise (counted)", () => {
    const rows: [why: string, now: Partial<GuestStream>, want: boolean][] = [
      ["the offer", {}, true],
      ["none left and nothing to play", { left: 0 }, true],
      ["a stream", { left: 2, active: on(M1) }, false],
      ["the wait for its replay", { left: 2, replayComingFixtureId: M1 }, false],
      ["a replay", { left: 2, videoFixtureId: M1 }, false],
      ["none left, with a replay", { left: 0, videoFixtureId: M1 }, false],
    ];
    for (const [why, now, want] of rows) expect(folded(null, now), why).toBe(want);
    expect(rows).toHaveLength(6);
  });

  it("a replay that was not there when it was folded opens it; the one that was there does not (counted)", () => {
    const first = foldMark(stream({ left: 2, videoFixtureId: M1 }));
    const rows: [why: string, kept: string, now: Partial<GuestStream>, want: boolean][] = [
      ["folded before any stream, and none since", nothing, {}, true],
      ["a stream came to nothing and gave its place back", nothing, { left: 3 }, true],
      ["the first replay", nothing, { left: 2, videoFixtureId: M1 }, false],
      ["folded with that replay", first, { left: 2, videoFixtureId: M1 }, true],
      ["another match's replay", first, { left: 1, videoFixtureId: M2 }, false],
      ["a second replay of the same match", first, { left: 1, videoFixtureId: M1 }, false],
      ["the last one, on the used card", first, { left: 0, videoFixtureId: M1 }, false],
      ["the replay is gone", first, { left: 2 }, true],
      ["none left and nothing to play", nothing, { left: 0 }, true],
    ];
    for (const [why, kept, now, want] of rows) expect(folded(kept, now), why).toBe(want);
    expect(rows).toHaveLength(9);
  });

  it("a stream and the set-up are open whatever was folded", () => {
    const kept = foldMark(stream({ left: 2, videoFixtureId: M1 }));
    expect(folded(kept, { left: 2, active: on(M1), videoFixtureId: M1 })).toBe(false);
    expect(folded(kept, { left: 2, videoFixtureId: M1 }, true)).toBe(false);
  });
});

describe("the wait for a replay, folded away", () => {
  const folded = (kept: string, over: Partial<GuestStream>) => {
    const now = stream(over);
    return streamCardFolded(streamCardView({ stream: now, upNext: M2, setupOpen: false }).step, now, kept);
  };

  it("stays folded from the Stop until the replay is there, and the replay opens it", () => {
    const stopping: Partial<GuestStream> = { left: 2, active: on(M1, "ending") };
    const kept = foldMark(stream(stopping));
    expect(folded(kept, stopping), "being stopped").toBe(true);
    expect(folded(kept, { left: 2, replayComingFixtureId: M1 }), "stopped").toBe(true);
    expect(folded(kept, { left: 2, videoFixtureId: M1 }), "the replay").toBe(false);
    expect(folded(kept, { left: 1, replayComingFixtureId: M2 }), "the next stream's wait").toBe(false);
  });

  it("is open for who folded only what was there before the stream", () => {
    expect(folded(foldMark(stream()), { left: 2, replayComingFixtureId: M1 }), "the offer").toBe(false);
    expect(folded(foldMark(stream({ left: 2, videoFixtureId: M1 })), { left: 1, videoFixtureId: M1, replayComingFixtureId: M2 }), "an older replay").toBe(false);
  });
});

describe("what the page remembers between two reads", () => {
  const start = (over: Partial<GuestStream> = {}): StreamCardState => ({ stream: stream(over), setupOpen: false, unanswered: null, found: null });
  const read = (was: StreamCardState, over: Partial<GuestStream>, askedAt = 0) => streamCardReducer(was, { type: "read", stream: stream(over), askedAt });

  it("a stream this person has just started is on at once, before any read: on its way up, its place taken, set-up closed", () => {
    const ready = streamCardReducer(start({ phone: READY, videoFixtureId: M3 }), { type: "setup", open: true });
    const started = streamCardReducer(ready, { type: "started", fixtureId: M1, sessionId: SESSION });
    expect(started).toEqual({
      stream: stream({ left: 2, active: on(M1, "requested", null), phone: READY, videoFixtureId: M3 }), setupOpen: false, unanswered: null, found: null,
    });
    expect(streamCardView({ ...started, upNext: M1 })).toEqual({ step: "live", fixtureId: M1, first: true, next: null });
    expect(streamCardReducer(start({ left: 0 }), { type: "started", fixtureId: M1, sessionId: SESSION }).stream.left, "never below none").toBe(0);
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

  // Fix round 2, N1: a Go live with no answer is neither a yes nor a no until a read says which.
  describe("a Go live that got no answer", () => {
    const setup = streamCardReducer(start({ phone: READY }), { type: "setup", open: true });
    const asked = streamCardReducer(setup, { type: "unanswered", fixtureId: M1, until: 1_000, left: 3 });
    const waiting = { fixtureId: M1, until: 1_000, left: 3, over: false };

    it("stays unknown while reads show nothing, through Cancel too, until one asked at its time or later", () => {
      expect(asked).toEqual({ ...setup, unanswered: waiting });
      expect(read(asked, { phone: READY }, 999).unanswered).toEqual(waiting);
      const cancelled = streamCardReducer(asked, { type: "setup", open: false });
      expect(cancelled).toMatchObject({ setupOpen: false, unanswered: waiting });
      expect(read(cancelled, {}, 999).unanswered).toEqual(waiting);
      expect(streamCardReducer(cancelled, { type: "setup", open: true }).unanswered, "set up again").toEqual(waiting);
      expect(read(asked, { phone: READY }, 1_000).unanswered, "it did not start, and the set-up says so").toEqual({ ...waiting, over: true });
      expect(read(cancelled, {}, 1_000).unanswered, "cancelled: nobody is waiting for the word").toBeNull();
    });

    it("the stream a read finds on that match is theirs, also after the set-up said it did not start; another match's is not", () => {
      const over = read(asked, { phone: READY }, 1_000);
      const froms = [asked, streamCardReducer(asked, { type: "setup", open: false }), over];
      for (const was of froms) {
        expect(read(was, { left: 2, active: on(M1, "warming", null) }, 2_000)).toMatchObject({ unanswered: null, found: SESSION, setupOpen: false });
        expect(read(was, { left: 2, active: on(M2) }, 2_000)).toMatchObject({ unanswered: null, found: null });
      }
      expect(froms).toHaveLength(3);
      expect(read(setup, { left: 2, active: on(M1) }).found, "nobody here asked for this one").toBeNull();
    });

    it("the word goes with the set-up, and an answered start settles it", () => {
      const over = read(asked, { phone: READY }, 1_000);
      for (const open of [false, true]) expect(streamCardReducer(over, { type: "setup", open }).unanswered).toBeNull();
      expect(streamCardReducer(asked, { type: "started", fixtureId: M1, sessionId: SESSION }).unanswered).toBeNull();
    });

    // N6: the page was away while the stream ran.
    it("a stream that came and went meanwhile ends the wait with no word, and closes the set-up; an older replay, or another match's, does not (counted)", () => {
      const over = read(asked, { phone: READY }, 1_000);
      const rows: [why: string, now: Partial<GuestStream>, ran: boolean][] = [
        ["its replay is on its way", { left: 2, replayComingFixtureId: M1 }, true],
        ["its replay is here already", { left: 2, videoFixtureId: M1 }, true],
        ["an earlier stream of this match still waits for its replay: no place was taken since", { replayComingFixtureId: M1 }, false],
        ["an earlier replay of this match", { videoFixtureId: M1 }, false],
        ["another match's stream ran", { left: 2, replayComingFixtureId: M2, videoFixtureId: M2 }, false],
        ["a place is taken, and nothing says by which match", { left: 2 }, false],
      ];
      for (const [why, now, ran] of rows) {
        expect(read(asked, now, 500), why).toMatchObject(ran ? { unanswered: null, setupOpen: false, found: null } : { unanswered: waiting, setupOpen: true });
        expect(read(over, now, 2_000), `${why}, after the word`).toMatchObject(ran ? { unanswered: null, setupOpen: false } : { unanswered: { over: true }, setupOpen: true });
      }
      expect(rows).toHaveLength(6);
    });

    // N7.
    it("a match or a quick match that is gone is an answer: it did not start; with the set-up closed, or nothing asked, nothing changes", () => {
      const gone = (was: StreamCardState) => streamCardReducer(was, { type: "gone" });
      expect(gone(asked)).toEqual({ ...asked, unanswered: { ...waiting, over: true } });
      expect(gone(streamCardReducer(asked, { type: "setup", open: false })).unanswered, "nobody is waiting for the word").toBeNull();
      expect(gone(setup)).toEqual(setup);
    });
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
