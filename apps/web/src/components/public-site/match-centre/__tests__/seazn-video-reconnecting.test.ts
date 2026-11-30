// R64 (owner 2026-11-30, "apply rec"): when a phone stream's network drops, the match page's live player says "Live stream reconnecting…"
// for as long as Cloudflare reports the live input disconnected, and stops saying it when video returns. The answer's `session.input`
// (server/video/seazn-video.ts) carries the server's word; `reconnectingAfterAnswer` is the page's rule over it, one answer at a time.
//
// The EXPECTED states come from Cloudflare's own documented words, typed below from what each word MEANS for a viewer (the vocabulary
// ingest-cf.ts's `INPUT_STATES` comment quotes, plus the R0-measured `disconnected`, and the three live-input notification events
// cf-live-notification.ts documents), never from the code under test. Each word is driven through the REAL producer that turns it into
// the server's word (the Cloudflare adapter's `inputStatus` for the poll, `parseCfLiveNotification` for the webhook), then through the
// server's public mapping (`publicInputWord`), then through the page's rule, from both previous states.
//
// ONE SPORT, on purpose (TEST-STRATEGY rule 6): nothing here reads a sport; the live input is the same for every sport.
import { describe, expect, it } from "vitest";
import { PublicFixtureVideo } from "@/server/api-v1/schemas";
import { parseCfLiveNotification } from "@/server/relay/cf-live-notification";
import { CloudflareIngest } from "@/server/relay/ingest-cf";
import { publicInputWord } from "@/server/video/seazn-video";
import { reconnectingAfterAnswer } from "../seazn-video-reconnecting";

const NOW = Date.parse("2026-11-30T12:00:00.000Z");
const LIVE = { src: "https://playback.fake.invalid/tok-live/manifest/video.m3u8", expiresAt: new Date(NOW + 3_600_000).toISOString() };
/** A live answer whose session carries `input` (absent when undefined), held to the published contract. */
const liveWith = (input?: string | null): PublicFixtureVideo =>
  PublicFixtureVideo.parse({ live: LIVE, replay: [], session: { state: "live", wentLive: true, ...(input === undefined || input === null ? {} : { input }) } });

type Expect = "shown" | "hidden" | "carried";
/** What the line does after an answer, from each previous state. */
const outcome = (video: PublicFixtureVideo): Expect => {
  const fromHidden = reconnectingAfterAnswer(false, video);
  const fromShown = reconnectingAfterAnswer(true, video);
  if (fromHidden && fromShown) return "shown";
  if (!fromHidden && !fromShown) return "hidden";
  if (!fromHidden && fromShown) return "carried";
  throw new Error("the line flips the previous state: no rule says that");
};

describe("reconnectingAfterAnswer — the page's rule over the server's word", () => {
  it("EMPTY CASE FIRST: an answer with no live player never shows the line, whatever was on screen (no answer to lay it over; the ended or held states say the rest)", () => {
    const empties = [
      PublicFixtureVideo.parse({ live: null, replay: [] }),
      PublicFixtureVideo.parse({ live: null, replay: [], session: null }),
      PublicFixtureVideo.parse({ live: null, replay: [], session: { state: "ending", wentLive: true } }),
      PublicFixtureVideo.parse({ live: null, replay: [], session: { state: "completed", wentLive: true } }),
      // A word the server would never send beside no live still cannot show it.
      PublicFixtureVideo.parse({ live: null, replay: [], session: { state: "live", wentLive: true, input: "disconnected" } }),
    ];
    let checked = 0;
    for (const video of empties) {
      for (const was of [false, true]) {
        expect(reconnectingAfterAnswer(was, video), JSON.stringify({ was, session: video.session })).toBe(false);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: five empty answers from both states").toBe(10);
  });

  it("a live answer: disconnected → shown; connected → hidden; no word (absent, an older route, a session of no input) → carried", () => {
    expect(outcome(liveWith("disconnected"))).toBe("shown");
    expect(outcome(liveWith("connected"))).toBe("hidden");
    expect(outcome(liveWith(undefined))).toBe("carried");
    expect(outcome(PublicFixtureVideo.parse({ live: LIVE, replay: [] })), "an answer from before `session`").toBe("carried");
  });

  it("GUARD: a live answer whose session says it is no longer live (the server never sends one) hides the line rather than trusting the word", () => {
    const odd = PublicFixtureVideo.parse({ live: LIVE, replay: [], session: { state: "ending", wentLive: true, input: "disconnected" } });
    expect(reconnectingAfterAnswer(true, odd)).toBe(false);
    expect(reconnectingAfterAnswer(false, odd)).toBe(false);
  });

  it("a word this build does not know (a later server's) is carried, never shown and never a dropped answer", () => {
    const later = { ...liveWith(undefined), session: { state: "live" as const, wentLive: true, input: "resuming" as unknown as "connected" } };
    expect(outcome(later)).toBe("carried");
  });
});

describe("Cloudflare's words, through the real producers, to the page", () => {
  // The poll's words: Cloudflare's live-input `status.current.state` (the documented eight plus the R0-measured `disconnected`), each
  // with what it means for a viewer. Typed from Cloudflare's meaning, never read off the adapter's map.
  const POLL_WORDS: [string, Expect][] = [
    ["connected", "hidden"],              // video is arriving
    ["reconnected", "hidden"],            // a returning phone: video is arriving again
    ["reconnecting", "shown"],            // not arriving until it has reconnected
    ["client_disconnect", "shown"],       // the phone went away
    ["ttl_exceeded", "shown"],
    ["failed_to_connect", "shown"],
    ["failed_to_reconnect", "shown"],
    ["disconnected", "shown"],            // R0-measured on an idle input
    ["new_configuration_accepted", "carried"], // says nothing about video (G-a)
  ];

  it("SWEEP (poll): every documented input word, through the REAL Cloudflare adapter and the server's public mapping, lands where Cloudflare's meaning says — none reported as unseen", async () => {
    let word = "connected";
    const reported: unknown[] = [];
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ success: true, result: { uid: "in_r64", status: { current: { ingestProtocol: "srt", state: word, reason: null } } } }), {
        status: 200, headers: { "content-type": "application/json" },
      })) as unknown as typeof fetch;
    const cf = new CloudflareIngest({ fetchImpl, accountId: "acct", token: "tok", reportError: (err) => void reported.push(err) });
    let checked = 0;
    for (const [w, want] of POLL_WORDS) {
      word = w;
      const state = (await cf.inputStatus("in_r64", { sessionId: "sess-r64" })).state;
      expect(outcome(liveWith(publicInputWord(state))), w).toBe(want);
      checked++;
    }
    expect(checked, "anti-vacuity: the documented eight plus the measured disconnected").toBe(9);
    expect(POLL_WORDS.filter(([, e]) => e === "shown").length, "six words mean the video is not arriving").toBe(6);
    expect(reported, "every word in the table is one the adapter knows").toEqual([]);
  });

  // The webhook's words: Cloudflare's live-input notification events (cf-live-notification.ts quotes the contract). `errored` is neither
  // a phone known to be sending nor one known to be gone.
  const EVENTS: [string, Expect][] = [
    ["live_input.connected", "hidden"],
    ["live_input.disconnected", "shown"],
    ["live_input.errored", "carried"],
  ];

  it("SWEEP (webhook): every documented notification event, through the REAL parser and the server's public mapping, lands where its meaning says", () => {
    let checked = 0;
    for (const [event, want] of EVENTS) {
      const parsed = parseCfLiveNotification({ data: { input_id: "in_r64", event_type: event, updated_at: new Date(NOW).toISOString() } });
      expect(parsed.ok, `${event}: premise, the body parses`).toBe(true);
      if (!parsed.ok) continue;
      expect(outcome(liveWith(publicInputWord(parsed.notification.word))), event).toBe(want);
      checked++;
    }
    expect(checked, "anti-vacuity: the three documented events").toBe(3);
  });

  it("the server's mapping: only the two definite words reach the page; `unknown`, a no-evidence null and anything else are absent", () => {
    expect(publicInputWord("connected")).toBe("connected");
    expect(publicInputWord("disconnected")).toBe("disconnected");
    for (const w of ["unknown", null, "", "Connected", "constructor"]) expect(publicInputWord(w), String(w)).toBeUndefined();
  });
});

describe("the sequence: one answer after another", () => {
  const run = (answers: PublicFixtureVideo[]): boolean[] => {
    const shown: boolean[] = [];
    let was = false;
    for (const a of answers) shown.push((was = reconnectingAfterAnswer(was, a)));
    return shown;
  };
  const ENDED = PublicFixtureVideo.parse({ live: null, replay: [], session: { state: "ending", wentLive: true } });

  it("drop → return → drop again: shown, hidden, shown — and a no-word answer between holds whatever was on screen", () => {
    expect(run([liveWith("connected"), liveWith("disconnected"), liveWith(undefined), liveWith("connected"), liveWith(undefined), liveWith("disconnected")]))
      .toEqual([false, true, true, false, false, true]);
  });

  it("drop, then the session ends: the line goes with the live player, and a later live of a new session starts clear", () => {
    expect(run([liveWith("disconnected"), ENDED, liveWith(undefined)])).toEqual([true, false, false]);
  });

  it("a second answer with the same word changes nothing (each read is idempotent)", () => {
    expect(run([liveWith("disconnected"), liveWith("disconnected"), liveWith("connected"), liveWith("connected")])).toEqual([true, true, false, false]);
  });
});
