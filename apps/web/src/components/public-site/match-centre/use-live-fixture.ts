"use client";
// Spectator surface W1, Task 10 — the live-fixture transport, lifted verbatim
// from `live-score.tsx` (poll every POLL_MS, Supabase Realtime subscribe when
// entitled, 250 ms debounce on a realtime broadcast) so `MatchCentre` and the
// legacy `LiveScore` scoreboard share ONE transport instead of two copies of
// the same wiring. `LiveScore` now delegates here (see `../live-score.tsx`).
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchLiveFixture, fetchPublicRealtimeToken, type LiveFixtureData } from "../live-score-data";
import { FIXTURE_STATUSES, LOCKED_FIXTURE_STATUSES, SETTLED_FIXTURE_STATUSES } from "@/lib/fixture-status";
import { publishBoardPush } from "./live-board-channel";

export const POLL_MS = 15_000;

/** The safety-net poll once a realtime channel is SUBSCRIBED (slideshow pattern). */
export const SUBSCRIBED_POLL_MS = 60_000;

/** How long a SETTLED fixture (decided, forfeited, abandoned — `SETTLED_FIXTURE_STATUSES`) keeps listening, counted
 *  from when this hook first sees it settled. A settled ledger still takes an undo, and an undo must reach an open page
 *  (owner bug 2026-10-15: the stream overlay's end card stayed on air after the deciding point was undone) — but
 *  `decided` is also where most matches STAY (finalizing is manual), so an unbounded listen would make every result
 *  page opened from a share a poll for as long as its tab is open. The window bounds that to one burst per page. */
export const SETTLED_LISTEN_MS = 15 * 60_000;

/** The SHIPPED poll interval inside the settled window — a quarter of the live rate, since nothing moves a settled
 *  fixture but an undo or a reset. A realtime channel stays on beside it, so a push still arrives at once. The premise
 *  test pins THIS symbol, never the live `SETTLED_POLL_MS`, so an e2e override cannot move what ships. */
export const DEFAULT_SETTLED_POLL_MS = 60_000;

/** The e2e override's name, exported so a test names the same string as the build-time substitution below. */
export const SETTLED_POLL_MS_ENV_VAR = "NEXT_PUBLIC_E2E_SETTLED_POLL_MS";
/** The shortest settled interval an override may ask for. */
export const MIN_SETTLED_POLL_MS = 5_000;

/** Parse an override. Only a plain integer in [MIN_SETTLED_POLL_MS, DEFAULT_SETTLED_POLL_MS] is taken; anything else
 *  — absent, blank, non-numeric, fractional, out of range — falls back to the shipped default. The clamp runs both
 *  ways on purpose: below the floor a settled page would poll FASTER than a live one (the load this window exists to
 *  bound), and above the default an undo would take longer than shipped to reach the page. A typo therefore only slows
 *  an e2e leg down, never changes what a spectator's tab costs. Pure and exported for its own tests: the resolved
 *  constant alone cannot tell a rejected override from an absent one (same shape as `resolveHoldMs`, queue.ts). */
export function resolveSettledPollMs(raw: string | undefined): number {
  if (raw === undefined || !/^[0-9]+$/.test(raw)) return DEFAULT_SETTLED_POLL_MS;
  const ms = Number(raw);
  return ms >= MIN_SETTLED_POLL_MS && ms <= DEFAULT_SETTLED_POLL_MS ? ms : DEFAULT_SETTLED_POLL_MS;
}

/** The settled interval this build uses: `DEFAULT_SETTLED_POLL_MS` in every shipped build, overridable ONLY through
 *  `NEXT_PUBLIC_E2E_SETTLED_POLL_MS`, which e2e.yml sets at JOB level so the production bundle (Next substitutes the
 *  literal member expression at BUILD time — a dynamic `process.env[...]` read would compile to undefined) and the
 *  Playwright runner (which imports this module to derive its step budgets) read one value. CI's e2e runs on the poll
 *  path (stub Supabase), where every undo step otherwise waits out a full 60 s settled tick. No deploy config may set
 *  it (`settled-poll-override.test.ts`). */
export const SETTLED_POLL_MS = resolveSettledPollMs(process.env.NEXT_PUBLIC_E2E_SETTLED_POLL_MS);

/** What this transport does for a status: `open` listens without limit, `settled` listens for `SETTLED_LISTEN_MS`,
 *  `locked` never listens. */
export type ListenTier = "open" | "settled" | "locked";

const KNOWN_STATUSES: ReadonlySet<string> = new Set(FIXTURE_STATUSES);
const warnedUnknown = new Set<string>();

export function listenTierOf(status: string): ListenTier {
  if (LOCKED_FIXTURE_STATUSES.has(status)) return "locked";
  if (SETTLED_FIXTURE_STATUSES.has(status)) return "settled";
  // FAIL-OPEN on a status this build does not know (a newer server, a migration ahead of the client): treated as
  // open, so the page keeps listening rather than freezing on a fixture that may still move. Wrong in the cheap
  // direction — it costs polls, never a stale card. Logged once per status so the drift is visible.
  if (!KNOWN_STATUSES.has(status) && !warnedUnknown.has(status)) {
    warnedUnknown.add(status);
    console.warn(`useLiveFixture: unknown fixture status ${JSON.stringify(status)} — listening as if open`);
  }
  return "open";
}

/** The spectator transport's result. The stream overlay has its own live module since per-sport overlay T2
 *  (`components/overlay/live/`), and with it went this hook's fetcher, presentation delay, declared purpose and steady
 *  poll: one payload, one caller kind. */
export interface UseLiveFixtureResult {
  data: LiveFixtureData;
  transport: "realtime" | "poll";
}

export function useLiveFixture(fixtureId: string, initial: LiveFixtureData, realtime: boolean): UseLiveFixtureResult {
  const [data, setData] = useState<LiveFixtureData>(initial);

  // NO `updatedAt` state here. The freshness line ("Updated 5s ago") derives
  // from `header.updatedAt` — the DOCUMENT's own timestamp, ticked every
  // second by `useNow()` in `court-card.tsx` — never from when this hook last
  // succeeded. A hook-side clock would have said "Updated 0s ago" after a poll
  // that returned an unchanged document, i.e. reported the FETCH as freshness
  // rather than the DATA.

  // Review fix round 1 (MINOR 10) — a poll/debounced refresh in flight when
  // the component unmounts must not call `setState` on its way back; the
  // fetch itself is not cancelled (no AbortController plumbed through
  // `fetchLiveFixture`), only its EFFECT on state.
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchLiveFixture(fixtureId);
      if (!mountedRef.current) return;
      setData(next);
    } catch {
      // transient — keep the last known data (never throw to the UI)
    }
  }, [fixtureId]);

  // `live` = this hook keeps its realtime channel and its poll. Three tiers
  // (`listenTierOf`), all read from `lib/fixture-status.ts` so they cannot
  // drift from the write path's own lock:
  //  - open (scheduled, in_play, the held needs_decision): listen, no limit.
  //  - settled (decided, forfeited, abandoned): the ledger still takes an undo
  //    that reopens it (owner bug 2026-10-15: this used to stop at `decided`,
  //    so the stream overlay's end card stayed on air after the scorer undid
  //    the deciding point) — listen for SETTLED_LISTEN_MS from the moment this
  //    hook first sees it settled, polling at SETTLED_POLL_MS, then stop.
  //  - locked (finalized, cancelled): the ledger refuses every write; never.
  // Back to open (an undo) clears the window; settling again starts a new one.
  const tier = listenTierOf(data.status);
  // Render-phase adjust, not an effect: a tier change resets the window's
  // expiry in the same render that observes it, so a stale `true` from the
  // previous settled spell can never tear down a fresh one.
  const [prevTier, setPrevTier] = useState(tier);
  const [settledExpired, setSettledExpired] = useState(false);
  if (tier !== prevTier) {
    setPrevTier(tier);
    setSettledExpired(false);
  }
  useEffect(() => {
    if (tier !== "settled") return;
    const id = setTimeout(() => {
      if (mountedRef.current) setSettledExpired(true);
    }, SETTLED_LISTEN_MS);
    return () => clearTimeout(id);
  }, [tier]);
  const live = tier === "open" || (tier === "settled" && !settledExpired);

  // Realtime push (entitled orgs). Any failure — no entitlement (403), env missing,
  // websocket refused — leaves `subscribed` false and polling takes over.
  //
  // Private channel + setAuth (scorepad shape). Mint is ES256 via
  // SUPABASE_JWT_PRIVATE_KEY; Realtime Authorization SELECT on
  // realtime.messages binds topic to JWT fixture_id claim (proved 2026-09-13).
  // Polling stays as safety net; publishFixtureUpdate sends the private message only.
  const [subscribed, setSubscribed] = useState(false);
  useEffect(() => {
    if (!realtime || !live) return;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    if (!supabaseUrl) return;
    // CI's stub host has no Realtime websocket. Still mint (the e2e asserts
    // ES256 on that response) but do not dial — setAuth/subscribe hangs on
    // stub.supabase.co and never flips transport (run 34834966169).
    const stubHost = /stub\.supabase\.co/i.test(supabaseUrl);
    let cancelled = false;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let channel: any = null;

    (async () => {
      let token: { token: string; channel: string };
      try {
        token = await fetchPublicRealtimeToken(fixtureId);
      } catch {
        return; // not entitled or server error → polling
      }
      if (cancelled || stubHost) return;
      try {
        // The FIXTURE family's own client: `setAuth` is socket-wide, and a page that also holds a division or
        // lobby token must not have one overwrite the other (realtime push nudges, spec §4.2).
        const { realtimeClient } = await import("@/lib/supabase-browser");
        const sb = realtimeClient("fixture");
        await sb.realtime.setAuth(token.token);
        if (cancelled) return;
        channel = sb
          .channel(token.channel, { config: { private: true } })
          .on("broadcast", { event: "state_changed" }, () => {
            if (debounce) clearTimeout(debounce);
            debounce = setTimeout(refresh, 250);
          })
          // T16 — an online chess board's move, pushed to spectators
          // (lib/realtime publishRoomBroadcast): relayed to the watch island,
          // which cannot open this channel a second time.
          .on("broadcast", { event: "board_state" }, (msg: { payload?: unknown }) => {
            publishBoardPush(fixtureId, msg.payload);
          })
          .subscribe((status: string) => {
            if (!cancelled) setSubscribed(status === "SUBSCRIBED");
          });
      } catch {
        // Missing anon key, websocket refused — stay on poll.
      }
    })();

    return () => {
      cancelled = true;
      if (debounce) clearTimeout(debounce);
      channel?.unsubscribe();
      setSubscribed(false);
    };
  }, [fixtureId, realtime, live, refresh]);

  // 15 s polling — primary on Community / when push is not connected; slower
  // safety net once SUBSCRIBED (slideshow pattern), and SETTLED_POLL_MS inside
  // a settled window. NEVER stop polling entirely while live: a SUBSCRIBED
  // private channel that receives no broadcasts (e.g. public HTTP publish vs
  // private subscribe mismatch, fixed 2026-09-12) would otherwise freeze the
  // page on first paint.
  //
  // A NUMBER in the deps, so a settled transition on a subscribed channel
  // (60 s either way) does not re-arm the interval or re-fetch.
  const pollMs = tier === "settled" ? SETTLED_POLL_MS : subscribed ? SUBSCRIBED_POLL_MS : POLL_MS;
  useEffect(() => {
    if (!live) return;
    // The immediate read as a microtask, not a call in the effect body (react-hooks/set-state-in-effect).
    void Promise.resolve().then(refresh);
    const id = setInterval(refresh, pollMs);
    return () => clearInterval(id);
  }, [live, pollMs, refresh]);

  return { data, transport: subscribed ? "realtime" : "poll" };
}
