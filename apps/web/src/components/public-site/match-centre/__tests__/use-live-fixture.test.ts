// Spectator surface W1, Task 10 — `useLiveFixture`'s own transport contract:
// the initial document renders immediately, a poll tick after POLL_MS
// replaces the WHOLE document with the fresh fetch, and a failed fetch keeps
// the last known data (never throws to the UI). This workspace's vitest runs
// `environment: "node"` (no jsdom), so the hook is driven through the shared
// `_hook-harness` (`renderIsland`) with fake timers + a module-mocked
// `fetchLiveFixture` — the same convention `use-fixture-stream.test.ts` uses
// for this exact shape of transport hook.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { LiveFixtureData } from "../../live-score-data";
import type { UseLiveFixtureResult } from "../use-live-fixture";

// The browser Supabase client, faked at its module boundary for the channel-lifetime test at the bottom of this file.
// Only a NON-stub Supabase URL ever reaches it (the hook returns before the import on the stub host every other test
// here configures), so it is inert for them.
const rt = vi.hoisted(() => ({ subscribes: 0, unsubscribes: 0 }));
/** Captured before any test fakes the clock. */
const realSetTimeout = globalThis.setTimeout;
// Realtime push nudges (Task 13): the hook takes the FIXTURE family's client, `realtimeClient("fixture")`.
vi.mock("@/lib/supabase-browser", () => ({
  realtimeClient: () => ({
    realtime: { setAuth: async () => {} },
    channel: () => {
      const ch = {
        on: () => ch,
        subscribe: (cb: (status: string) => void) => {
          rt.subscribes++;
          cb("SUBSCRIBED");
          return ch;
        },
        unsubscribe: () => {
          rt.unsubscribes++;
        },
      };
      return ch;
    },
  }),
}));

vi.mock("../../live-score-data", async () => {
  const actual = await vi.importActual<typeof import("../../live-score-data")>("../../live-score-data");
  return {
    ...actual,
    fetchLiveFixture: vi.fn(),
    fetchPublicRealtimeToken: vi.fn(async () => {
      throw new Error("not entitled");
    }),
  };
});

import { fetchLiveFixture, fetchPublicRealtimeToken } from "../../live-score-data";
import {
  DEFAULT_SETTLED_POLL_MS,
  MIN_SETTLED_POLL_MS,
  POLL_MS,
  SETTLED_LISTEN_MS,
  SETTLED_POLL_MS,
  SUBSCRIBED_POLL_MS,
  resolveSettledPollMs,
  useLiveFixture,
} from "../use-live-fixture";
import { FIXTURE_STATUSES, LOCKED_FIXTURE_STATUSES, SETTLED_FIXTURE_STATUSES } from "@/lib/fixture-status";

function mount(fixtureId: string, initial: LiveFixtureData, realtime: boolean) {
  let latest!: UseLiveFixtureResult;
  function Probe(props: { fixtureId: string; initial: LiveFixtureData; realtime: boolean; onReady: (r: UseLiveFixtureResult) => void }) {
    const result = useLiveFixture(props.fixtureId, props.initial, props.realtime);
    props.onReady(result);
    return null;
  }
  const onReady = (r: UseLiveFixtureResult) => (latest = r);
  const island = renderIsland(Probe, { fixtureId, initial, realtime, onReady });
  return {
    get current() {
      return latest;
    },
    unmount: () => island.unmount(),
  };
}

const scheduled: LiveFixtureData = {
  status: "scheduled",
  summary: null,
  outcome: null,
} as LiveFixtureData;

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("useLiveFixture", () => {
  it("renders the initial data immediately", () => {
    const hook = mount("fx-1", scheduled, false);
    expect(hook.current.data).toBe(scheduled);
    expect(hook.current.transport).toBe("poll");
  });

  it("undelayed live mount refreshes once immediately, then again on POLL_MS", async () => {
    const next: LiveFixtureData = {
      status: "in_play",
      summary: { headline: "1 – 0" },
      outcome: null,
    } as LiveFixtureData;
    vi.mocked(fetchLiveFixture).mockResolvedValue(next);
    const hook = mount("fx-1", scheduled, false);
    expect(hook.current.data).toBe(scheduled);

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchLiveFixture).toHaveBeenCalledTimes(1);
    expect(hook.current.data).toBe(next);

    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(fetchLiveFixture).toHaveBeenCalledTimes(2);
    expect(fetchLiveFixture).toHaveBeenCalledWith("fx-1");
  });

  it("a failed poll fetch keeps the last known data — never throws to the UI", async () => {
    vi.mocked(fetchLiveFixture).mockRejectedValue(new Error("offline"));
    const hook = mount("fx-1", scheduled, false);

    await expect(vi.advanceTimersByTimeAsync(0)).resolves.not.toThrow();
    await expect(vi.advanceTimersByTimeAsync(POLL_MS)).resolves.not.toThrow();
    expect(hook.current.data).toBe(scheduled); // unchanged, not undefined/null
  });

  // Was "…already DECIDED at mount" — which froze the owner's 2026-10-15 bug as its expected value: a decided fixture
  // is NOT terminal (an undo reopens it). FINALIZED is: the ledger refuses every write, so nothing can move it.
  it("never arms a poll timer when the fixture is already finalized at mount", async () => {
    const finalized: LiveFixtureData = { status: "finalized", summary: null, outcome: null } as LiveFixtureData;
    mount("fx-1", finalized, false);

    await vi.advanceTimersByTimeAsync(POLL_MS * 2);
    expect(fetchLiveFixture).not.toHaveBeenCalled();
  });

  // Review fix round 1 (MINOR 10) — a poll in flight when the component
  // unmounts must not apply its result once it lands.
  it("a poll fetch that resolves AFTER unmount does not update state (no crash, no stale write)", async () => {
    let resolveFetch!: (v: LiveFixtureData) => void;
    vi.mocked(fetchLiveFixture).mockImplementation(
      () =>
        new Promise<LiveFixtureData>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    const hook = mount("fx-1", scheduled, false);
    await vi.advanceTimersByTimeAsync(0); // immediate refresh in flight
    hook.unmount();

    const late: LiveFixtureData = { status: "in_play", summary: null, outcome: null } as LiveFixtureData;
    expect(() => resolveFetch(late)).not.toThrow();
    await vi.advanceTimersByTimeAsync(0); // flush the now-resolved promise's continuation
    expect(hook.current.data).toBe(scheduled); // unchanged — the guarded setState never applied
  });

  // The overlay left this hook in per-sport overlay T2 (its own live module, `components/overlay/live/`), and with it the
  // fetcher, the presentation delay, the declared purpose and the steady poll: one payload, one caller kind.

  it("polls the public fixture URL", async () => {
    vi.mocked(fetchLiveFixture).mockResolvedValue({ ...scheduled, status: "in_play" } as LiveFixtureData);
    const hook = mount("fx-1", scheduled, false);
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchLiveFixture).toHaveBeenCalledWith("fx-1");
    expect(hook.current.data.status).toBe("in_play");
  });

  it("arms ONLY the poll timer", () => {
    mount("fx-1", scheduled, false);
    // One pending timer: the POLL_MS interval.
    expect(vi.getTimerCount()).toBe(1);
  });

  // Mutation finding (task 1, step 5): deleting `refresh`'s try/catch leaves
  // every case in this file GREEN and SILENT — the interval never awaits
  // `refresh()`, so a rejection just escapes and nothing observes it. "Never
  // throws to the UI" was therefore untested. The overlay polls an endpoint
  // that is allowed to die (design §3.1, step 2b), so this pins it: catch a
  // process-level unhandled rejection, which is exactly what escapes.
  it("a rejected fetch is swallowed INSIDE refresh — no unhandled rejection escapes the poll interval", async () => {
    const escaped: unknown[] = [];
    const onUnhandled = (reason: unknown) => escaped.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      vi.mocked(fetchLiveFixture).mockRejectedValue(new Error("the fixture endpoint is dead"));
      const hook = mount("fx-1", scheduled, false);
      await vi.advanceTimersByTimeAsync(0); // immediate
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(fetchLiveFixture).toHaveBeenCalledTimes(2);
      expect(hook.current.data).toBe(scheduled);
      // The rejection is created under fake timers; node only reports an
      // unhandled one on a later REAL turn, so hand the loop one.
      vi.useRealTimers();
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
      expect(escaped, "refresh's own catch is the only thing keeping this empty").toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

});

// The token request, after the overlay left this hook (per-sport overlay T2): `realtime` alone decides, and the request
// carries no purpose and no key. The hook only dials when the Supabase URL is configured, so each case sets one: the CI
// stub host, on which the hook still MINTS but never dials — the token request is the seam under test here.
describe("useLiveFixture — the token request", () => {
  const inPlay = { status: "in_play", summary: null, outcome: null } as LiveFixtureData;
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://stub.supabase.co");
    vi.mocked(fetchLiveFixture).mockResolvedValue(inPlay);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("the negative pair — a hook without `realtime` never asks", async () => {
    mount("fx-1", inPlay, false);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(fetchPublicRealtimeToken).not.toHaveBeenCalled();
  });

  it("an entitled hook asks with the fixture id alone — no purpose, no key", async () => {
    mount("fx-1", inPlay, true);
    await vi.advanceTimersByTimeAsync(0);
    expect(vi.mocked(fetchPublicRealtimeToken).mock.calls).toEqual([["fx-1"]]);
  });
});

// Owner bug, 2026-10-15: the stream overlay's end card stayed on air after the scorer undid the deciding point. The
// server had reopened the fixture; this hook had stopped listening the moment a poll brought `decided`, so the undo
// never reached the page. The fix listens in THREE tiers, and the expected tier of each status comes from the
// declarations the write path itself reads — LOCKED_FIXTURE_STATUSES (append refuses every write) and
// SETTLED_FIXTURE_STATUSES (settled, not locked: `carried-forward.test.ts` derives it from the fixtures CHECK constraint)
// — never from this hook. Every interval and window below is read from the hook's exported constants, so moving one
// moves its test with it.
//  - open (anything else): listen without limit, at POLL_MS.
//  - settled: listen for SETTLED_LISTEN_MS after the hook first sees it settled, at SETTLED_POLL_MS — a settled ledger
//    still takes an undo, but `decided` is where most matches stay forever (finalizing is manual), so the listen is
//    bounded rather than paid for as long as a result page is open.
//  - locked: never.
type Tier = "open" | "settled" | "locked";
const expectedTier = (status: string): Tier =>
  LOCKED_FIXTURE_STATUSES.has(status) ? "locked" : SETTLED_FIXTURE_STATUSES.has(status) ? "settled" : "open";
const doc = (status: string, headline: string | null = null) =>
  ({ status, summary: headline ? { headline } : null, outcome: status === "decided" ? { kind: "win" } : null }) as LiveFixtureData;
const fetches = () => vi.mocked(fetchLiveFixture).mock.calls.length;
/** The fetches the poll makes across a settled window that started with the hook's own immediate refresh at t=0:
 *  that refresh, plus one per SETTLED_POLL_MS tick that falls strictly INSIDE the window — the tick landing on the
 *  window's last instant is not owed (the window timer was armed first, so it fires first). */
const WINDOW_FETCHES = 1 + Math.ceil(SETTLED_LISTEN_MS / SETTLED_POLL_MS) - 1;

describe("useLiveFixture — listens open, settled-for-a-window, or never (owner bug 2026-10-15 + its load fix)", () => {
  beforeEach(() => {
    // The realtime effect only asks for a token when a Supabase URL is configured (the CI stub host: mints, never dials).
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://stub.supabase.co");
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("premises: what SHIPS is a 15-minute window polled every 60 s — pinned on the DEFAULT, never the live value", () => {
    // Pinned on DEFAULT_SETTLED_POLL_MS, NOT SETTLED_POLL_MS (AGENTS.md #20): e2e runs the same bundle with a shorter
    // override, and a pin on the live value would fail in exactly the process where the short value is right.
    expect(SETTLED_LISTEN_MS, "15 minutes").toBe(15 * 60 * 1000);
    expect(DEFAULT_SETTLED_POLL_MS, "60 s").toBe(60 * 1000);
    // What ships polls a settled page SLOWER than a live one (the load bound), so at the default the tests below
    // witness two different rates. Every expectation below derives from the LIVE value, so an override moves them too.
    expect(DEFAULT_SETTLED_POLL_MS).toBeGreaterThan(POLL_MS);
    expect(SETTLED_LISTEN_MS).toBeGreaterThan(2 * SETTLED_POLL_MS);
    for (const s of [...LOCKED_FIXTURE_STATUSES, ...SETTLED_FIXTURE_STATUSES]) {
      expect(FIXTURE_STATUSES, `${s} is a fixtures.status`).toContain(s);
    }
    for (const s of LOCKED_FIXTURE_STATUSES) expect(SETTLED_FIXTURE_STATUSES.has(s), `${s}: one tier only`).toBe(false);
  });

  it("every fixture status at mount: open polls at POLL_MS without end, settled at SETTLED_POLL_MS for SETTLED_LISTEN_MS, locked never", async () => {
    const seen: Record<Tier, number> = { open: 0, settled: 0, locked: 0 };
    for (const status of FIXTURE_STATUSES) {
      vi.mocked(fetchLiveFixture).mockReset();
      vi.mocked(fetchPublicRealtimeToken).mockClear();
      vi.mocked(fetchLiveFixture).mockResolvedValue(doc(status));
      const tier = expectedTier(status);
      const hook = mount("fx-1", doc(status), true);
      await vi.advanceTimersByTimeAsync(0);
      expect(fetches(), `${status} (${tier}): the mount refresh`).toBe(tier === "locked" ? 0 : 1);
      expect(vi.mocked(fetchPublicRealtimeToken).mock.calls.length, `${status} (${tier}): asks for realtime`).toBe(
        tier === "locked" ? 0 : 1,
      );

      // Two checkpoints inside the window: one live period, one settled period. At the shipped default these differ (a
      // settled page has NOT polled after POLL_MS); the counts are the interval arithmetic of the live constants.
      const owed = (t: number) =>
        tier === "locked" ? 0 : tier === "open" ? 1 + Math.floor(t / POLL_MS) : 1 + Math.floor(t / SETTLED_POLL_MS);
      await vi.advanceTimersByTimeAsync(POLL_MS);
      expect(fetches(), `${status} (${tier}): one POLL_MS later`).toBe(owed(POLL_MS));
      await vi.advanceTimersByTimeAsync(Math.max(POLL_MS, SETTLED_POLL_MS) - POLL_MS);
      expect(fetches(), `${status} (${tier}): one SETTLED_POLL_MS after mount`).toBe(owed(Math.max(POLL_MS, SETTLED_POLL_MS)));

      // Past the window, by a margin of several of either interval.
      await vi.advanceTimersByTimeAsync(SETTLED_LISTEN_MS + 2 * Math.max(POLL_MS, SETTLED_POLL_MS));
      const atEnd = fetches();
      await vi.advanceTimersByTimeAsync(10 * SETTLED_LISTEN_MS);
      if (tier === "open") {
        expect(fetches() - atEnd, `${status}: an open fixture is still polled at POLL_MS`).toBe((10 * SETTLED_LISTEN_MS) / POLL_MS);
      } else {
        expect(atEnd, `${status} (${tier}): requests over the whole life of the page`).toBe(tier === "settled" ? WINDOW_FETCHES : 0);
        expect(fetches(), `${status} (${tier}): nothing after the window`).toBe(atEnd);
      }
      hook.unmount();
      seen[tier]++;
    }
    // Anti-vacuity: every status was checked, and every tier occurred.
    expect(seen.open + seen.settled + seen.locked).toBe(FIXTURE_STATUSES.length);
    for (const t of ["open", "settled", "locked"] as const) expect(seen[t], `statuses in tier ${t}`).toBeGreaterThan(0);
  });

  it("the sequence: a poll that brings `decided` keeps listening at SETTLED_POLL_MS, so the undo that reopens it is presented", async () => {
    const inPlay = doc("in_play", "10 — 10");
    const decided = doc("decided", "11 — 10");
    const reopened = doc("in_play", "10 — 10");
    vi.mocked(fetchLiveFixture).mockResolvedValue(decided).mockResolvedValueOnce(inPlay).mockResolvedValueOnce(decided);
    const hook = mount("fx-1", inPlay, false);
    await vi.advanceTimersByTimeAsync(0); // mount refresh: in_play
    await vi.advanceTimersByTimeAsync(POLL_MS); // the deciding point arrives
    expect(hook.current.data.status).toBe("decided");
    // The transition re-arms the poll at the settled rate (and refreshes once on re-arming).
    await vi.advanceTimersByTimeAsync(0);
    const afterDecided = fetches();

    vi.mocked(fetchLiveFixture).mockResolvedValue(reopened); // the scorer undoes the deciding point
    // Quiet for one settled period less a millisecond — at the shipped default that spans a whole live period.
    await vi.advanceTimersByTimeAsync(SETTLED_POLL_MS - 1);
    expect(fetches(), "no poll before the settled tick").toBe(afterDecided);
    expect(hook.current.data.status).toBe("decided");
    await vi.advanceTimersByTimeAsync(1);
    // The settled tick brings the undo; reopening re-arms the poll at POLL_MS, which refreshes once on re-arming.
    expect(fetches(), "the settled poll ran, then the reopened re-arm").toBe(afterDecided + 2);
    expect(hook.current.data).toBe(reopened);
  });

  it("an undo INSIDE the window reopens: the poll returns to POLL_MS, with no window, long past where it would have closed", async () => {
    vi.mocked(fetchLiveFixture).mockResolvedValue(doc("decided"));
    const hook = mount("fx-1", doc("decided"), false);
    await vi.advanceTimersByTimeAsync(0);
    // Most of the window gone, then the undo lands on a settled tick.
    const ticksBeforeUndo = Math.floor(SETTLED_LISTEN_MS / SETTLED_POLL_MS) - 2;
    await vi.advanceTimersByTimeAsync((ticksBeforeUndo - 1) * SETTLED_POLL_MS);
    vi.mocked(fetchLiveFixture).mockResolvedValue(doc("in_play"));
    await vi.advanceTimersByTimeAsync(SETTLED_POLL_MS);
    expect(hook.current.data.status, "the undo reached the page").toBe("in_play");

    // Well past where the settled window would have closed: still polled, at the live rate.
    await vi.advanceTimersByTimeAsync(SETTLED_LISTEN_MS);
    const before = fetches();
    await vi.advanceTimersByTimeAsync(4 * POLL_MS);
    expect(fetches() - before, "reopened: polled at POLL_MS with no window").toBe(4);
  });

  it("re-deciding after an undo starts a NEW window, measured from the re-decision", async () => {
    vi.mocked(fetchLiveFixture).mockResolvedValue(doc("decided"));
    const hook = mount("fx-1", doc("decided"), false);
    await vi.advanceTimersByTimeAsync(0);
    const ticks = Math.floor(SETTLED_LISTEN_MS / SETTLED_POLL_MS);
    // The undo, late in the first window.
    await vi.advanceTimersByTimeAsync((ticks - 3) * SETTLED_POLL_MS - SETTLED_POLL_MS);
    vi.mocked(fetchLiveFixture).mockResolvedValue(doc("in_play"));
    await vi.advanceTimersByTimeAsync(SETTLED_POLL_MS);
    expect(hook.current.data.status).toBe("in_play");
    // The re-decision, on the next live tick.
    vi.mocked(fetchLiveFixture).mockResolvedValue(doc("decided"));
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(hook.current.data.status).toBe("decided");
    await vi.advanceTimersByTimeAsync(0);
    const windowStart = fetches();

    // The FIRST window would have closed by now; the second has not.
    await vi.advanceTimersByTimeAsync(SETTLED_LISTEN_MS - 2 * SETTLED_POLL_MS);
    expect(fetches(), "still listening inside the new window").toBe(windowStart + Math.floor(SETTLED_LISTEN_MS / SETTLED_POLL_MS) - 2);
    // And it closes on its own schedule.
    await vi.advanceTimersByTimeAsync(2 * SETTLED_POLL_MS + 10 * SETTLED_LISTEN_MS);
    const closed = fetches();
    expect(closed - windowStart, "the new window's own polls").toBe(WINDOW_FETCHES - 1);
    await vi.advanceTimersByTimeAsync(10 * SETTLED_LISTEN_MS);
    expect(fetches(), "nothing after the new window").toBe(closed);
  });

  it("the negative pair: a poll that brings `finalized` stops the poll at once — a locked fixture costs nothing", async () => {
    const inPlay = doc("in_play");
    vi.mocked(fetchLiveFixture).mockResolvedValueOnce(doc("finalized")).mockResolvedValue(inPlay);
    const hook = mount("fx-1", inPlay, false);
    await vi.advanceTimersByTimeAsync(0); // mount refresh brings `finalized`
    expect(hook.current.data.status).toBe("finalized");
    await vi.advanceTimersByTimeAsync(SETTLED_LISTEN_MS * 2);
    expect(fetches(), "no poll after `finalized`").toBe(1);
  });

  it("an UNKNOWN status fails open — listened to like an open fixture — and is logged once, not per poll", async () => {
    const odd = "postponed_by_a_newer_server";
    expect(FIXTURE_STATUSES as readonly string[], "premise: really unknown").not.toContain(odd);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      vi.mocked(fetchLiveFixture).mockResolvedValue(doc(odd));
      const hook = mount("fx-1", doc(odd), false);
      await vi.advanceTimersByTimeAsync(0);
      await vi.advanceTimersByTimeAsync(SETTLED_LISTEN_MS * 2);
      expect(fetches(), "polled at POLL_MS, past any settled window").toBe(1 + (SETTLED_LISTEN_MS * 2) / POLL_MS);
      hook.unmount();
      mount("fx-2", doc(odd), false);
      await vi.advanceTimersByTimeAsync(POLL_MS);
      const mentions = warn.mock.calls.filter((c) => String(c[0]).includes(odd));
      expect(mentions.length, "one warning for the status, however many renders and hooks saw it").toBe(1);
    } finally {
      warn.mockRestore();
    }
  });
});

// The e2e override (AGENTS.md #20 shape): CI's e2e runs the poll path, where a 60 s settled tick would add minutes to
// every main push, so e2e.yml shortens it. Only a plain integer in [MIN, DEFAULT] is taken; anything else ships the
// default. Expected values are the DEFAULT and the inputs themselves — never the live constant.
describe("resolveSettledPollMs — the e2e override is clamped, and anything unusable ships the default", () => {
  it("premise: the floor is above zero and below the shipped default, so both sides of the clamp exist", () => {
    expect(MIN_SETTLED_POLL_MS).toBeGreaterThan(0);
    expect(MIN_SETTLED_POLL_MS).toBeLessThan(DEFAULT_SETTLED_POLL_MS);
  });
  it("absent or blank → the default", () => {
    expect(resolveSettledPollMs(undefined)).toBe(DEFAULT_SETTLED_POLL_MS);
    expect(resolveSettledPollMs("")).toBe(DEFAULT_SETTLED_POLL_MS);
    expect(resolveSettledPollMs("   ")).toBe(DEFAULT_SETTLED_POLL_MS);
  });
  it("in range, both bounds inclusive → taken as is", () => {
    expect(resolveSettledPollMs(String(MIN_SETTLED_POLL_MS))).toBe(MIN_SETTLED_POLL_MS);
    expect(resolveSettledPollMs(String(DEFAULT_SETTLED_POLL_MS))).toBe(DEFAULT_SETTLED_POLL_MS);
    // A value distinct from the default, so "taken" cannot be confused with "fell back".
    expect(resolveSettledPollMs("5000")).toBe(5000);
    expect(resolveSettledPollMs("30000")).toBe(30000);
  });
  it("below the floor → the default (a settled page must never poll faster than the floor)", () => {
    for (const raw of [String(MIN_SETTLED_POLL_MS - 1), "1000", "1", "0"]) {
      expect(resolveSettledPollMs(raw), raw).toBe(DEFAULT_SETTLED_POLL_MS);
    }
  });
  it("above the default → the default (an override may only shorten the shipped interval)", () => {
    for (const raw of [String(DEFAULT_SETTLED_POLL_MS + 1), "600000", "999999999999"]) {
      expect(resolveSettledPollMs(raw), raw).toBe(DEFAULT_SETTLED_POLL_MS);
    }
  });
  it("non-numeric, signed, fractional or exponent forms → the default", () => {
    const bad = ["abc", "5000ms", "-5000", "+5000", "5000.5", "5e3", " 5000", "5000 ", "0x1388", "NaN", "Infinity"];
    for (const raw of bad) expect(resolveSettledPollMs(raw), `"${raw}"`).toBe(DEFAULT_SETTLED_POLL_MS);
    expect(bad.length, "anti-vacuity").toBeGreaterThan(0);
  });
});

// The realtime half of the window: a SUBSCRIBED channel is a Realtime connection held against the plan's quota, so it
// must survive the settled transition (an undo must still arrive at once) and close when the window does. The browser
// client is faked at its module boundary; everything above it — the token, the subscribe status, the teardown — is the
// hook's own code.
describe("useLiveFixture — a subscribed channel lives through the settled window and closes with it", () => {
  beforeEach(() => {
    rt.subscribes = 0;
    rt.unsubscribes = 0;
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://project.supabase.co");
    vi.mocked(fetchPublicRealtimeToken).mockResolvedValue({ token: "t", channel: "fixture:fx-1" });
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.mocked(fetchPublicRealtimeToken).mockRejectedValue(new Error("not entitled"));
  });

  it("open → settled keeps ONE channel (no re-mint, no re-subscribe); the window's end unsubscribes and stops the poll", async () => {
    let current = doc("in_play");
    vi.mocked(fetchLiveFixture).mockImplementation(async () => current);
    const hook = mount("fx-1", doc("in_play"), true);
    // The token and the client import resolve on REAL turns (module loading is not on the fake clock).
    for (let i = 0; i < 100 && rt.subscribes === 0; i++) await new Promise((r) => realSetTimeout(r, 1));
    await vi.advanceTimersByTimeAsync(0);
    expect(rt.subscribes, "subscribed at mount").toBe(1);
    expect(hook.current.transport).toBe("realtime");

    current = doc("decided");
    await vi.advanceTimersByTimeAsync(SUBSCRIBED_POLL_MS); // the safety-net poll brings `decided`
    expect(hook.current.data.status).toBe("decided");
    expect(hook.current.transport, "still on realtime while settled").toBe("realtime");
    expect(rt.subscribes, "the settled transition does not re-subscribe").toBe(1);
    expect(rt.unsubscribes).toBe(0);
    expect(vi.mocked(fetchPublicRealtimeToken).mock.calls.length, "no second token mint").toBe(1);

    await vi.advanceTimersByTimeAsync(SETTLED_LISTEN_MS);
    expect(rt.unsubscribes, "the window's end closes the channel").toBe(1);
    expect(hook.current.transport).toBe("poll");
    const closed = fetches();
    await vi.advanceTimersByTimeAsync(10 * SETTLED_LISTEN_MS);
    expect(fetches(), "and nothing polls after it").toBe(closed);
    expect(rt.subscribes, "nor re-subscribes").toBe(1);
  });
});
