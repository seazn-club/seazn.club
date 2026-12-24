"use client";
// The room's transport: the reducer (room-state.ts) fed by
//   - a poll of GET room — every LIVE_POLL_MS while a game is live and no
//     realtime channel is up, else every IDLE_POLL_MS; every SETTLED_POLL_MS
//     once the result is written (D10b: a void reaches an open tab), and at
//     once when the tab comes back into view; never once polling stopped
//     (online chess off, the room gone);
//   - the private realtime channel `external-play:{fixtureId}` when the
//     snapshot carries a token: `room_state` is a move (applied at once),
//     `lobby_changed` is a check-in or a created game (a debounced re-read);
//   - the player's own seat, act and clock-zero calls;
//   - between two games of a drawn knockout, "I'm ready": the press, which goes out at once whatever else is open, and the word that
//     the time to press is over.
// The token in `?t=` rides every call; with none, the session cookie does.
import { useCallback, useEffect, useReducer, useRef, useState } from "react";
import { claimSeat, fetchRoom, requestCamera, sendAct, sendClockZero, sendReady, type ApiResult, type CameraAnswer, type Fetcher, type RoomActBody, type RoomClaimAnswer } from "./room-api";
import { betweenGames, cameraRetryDue, initialRoomState, parseRoomBroadcast, plyOf, pressDue, readyTimeOver, roomReducer } from "./room-state";
import { recallPress, rememberPress } from "./press-memory";
import { LINE_POLL_MIN_MS, LINE_POLL_MS, type RoomSnapshot } from "./room-snapshot";
import { lineOf } from "./line-view";
import { useSeatWait } from "./seat-wait";

export const LIVE_POLL_MS = 3_000;
export const IDLE_POLL_MS = 15_000;
/** T17B fix 2, D10b (controller ruling): a room that shows a result still reads, this slowly — the organiser's void
 *  or re-arm reaches an open tab without a reload (and at once when the tab comes back into view). */
export const SETTLED_POLL_MS = 30_000;
const LOBBY_DEBOUNCE_MS = 250;
/** The two events the room's channel carries — lib/realtime.ts's
 *  publishRoomBroadcast and publishExternalPlayLobby send exactly these
 *  (pinned against the real publishers, external-play-room-game.test.ts). */
export const ROOM_STATE_EVENT = "room_state";
export const LOBBY_CHANGED_EVENT = "lobby_changed";
export const CLOCK_ZERO_SPACING_MS = 3_000;
/** T17B fix 2, D11 (controller ruling): the longest gap between two reports for one (game, ply). */
export const CLOCK_ZERO_MAX_SPACING_MS = 30_000;

/** D21-fix-3 (owner decision): an optional camera seated with no tile because the call budget was spent asks for its token
 *  again - 2, 4, 8, 16 s, then every 30 s - until it holds one, the game finishes, or the server says stop. A
 *  token is a write, and the write budget refills at three a second (video/budget.ts), so the first asks usually land; the cap keeps a long outage to a call every half minute. */
export const CAMERA_RETRY_BASE_MS = 2_000;
export const CAMERA_RETRY_MAX_MS = 30_000;
/** The wait before the `attempt`-th ask (0-based). */
export function cameraRetryDelayMs(attempt: number): number {
  return Math.min(CAMERA_RETRY_BASE_MS * 2 ** Math.min(Math.max(attempt, 0), 16), CAMERA_RETRY_MAX_MS);
}

/** Knockout extra games. Both players are ready and their game has not come: the page repeats its press this often, which is what
 *  asks the server for the game again. Four a minute, against the seat door's twenty. */
export const READY_REPEAT_MS = 15_000;
/** A press that brought no answer (the network, a 5xx) goes out again by itself after this long: the player has pressed, and the
 *  time limit does not wait for their connection. So does the seat call that brings the camera's token (room-shell). */
export const READY_RETRY_MS = 5_000;
/** A read of the room, and between two games a seat call, with no answer is given up after this long and made again at once: the page cannot
 *  tell a slow answer from a request that never arrived. A read that never arrived hides the "I'm ready" card while its time runs, and a press
 *  that never arrived loses the match. Giving up loses nothing: the server stores a press's arrival before it checks, and finishes the check
 *  without the page. Six a minute, against the seat door's twenty. */
export const CALL_MAX_MS = 10_000;
/** A tap takes the place of a press that has been out for longer than this. Until then the press may well be on its way, and the tap adds
 *  nothing. */
export const PRESS_REPLACE_MS = 3_000;
/** Past the limit the page says "time is up" at once and then this often, until the match moves: the server can still be checking
 *  a press that came in time, for up to a minute. */
export const TIME_UP_REPEAT_MS = 10_000;
/** How often the page looks whether the limit is reached. Read off the clock each time, so a phone that slept, or a snapshot that
 *  corrects the skew, is never early or late by more than this. */
const TIME_UP_LOOK_MS = 500;

/** Spec §5.7.9: the wait before a queued claim is repeated. The server's `pollMs`, never under LINE_POLL_MIN_MS; an absent,
 *  zero, negative, non-finite or non-numeric one counts as LINE_POLL_MS, so neither a bug nor a hostile response can make the
 *  room poll faster than the floor. */
export function linePollDelayMs(pollMs: unknown): number {
  if (typeof pollMs !== "number" || !Number.isFinite(pollMs) || pollMs <= 0) return LINE_POLL_MS;
  return Math.max(pollMs, LINE_POLL_MIN_MS);
}

/** Spec §6.1 (1): a board whose check-in batch has not opened re-reads AT its `opensAt`, plus a jitter of up to this much,
 *  so one batch's players do not reach the door in the same instant. */
export const BATCH_REREAD_JITTER_MS = 2_000;

/** How long until the batch-wait re-read: the time to `opensAt` on the SERVER's clock (the client's wall clock plus the
 *  snapshot's skew, so a phone with a wrong clock still waits the right time), never negative, plus the jitter. Not
 *  before `opensAt`: a re-read earlier would find the door shut. */
export function batchRereadDelayMs(opensAtIso: string, serverNowMs: number, jitterMs: number): number {
  const jitter = Math.min(Math.max(jitterMs, 0), BATCH_REREAD_JITTER_MS);
  return Math.max(0, Date.parse(opensAtIso) - serverNowMs) + jitter;
}

/** What the room does with one answer from the camera door (D21-fix-3):
 *  - `done`: a token came, or the server said stop (`retry: false`) - nothing more to ask;
 *  - `final`: the request itself is refused in a way that will answer the same again (not a player, not found, not
 *    signed in) - the null is final, and the room stays quiet;
 *  - `later`: the budget is still spent (`retry: true`), the rate limit (429), the network or a 5xx - ask again on the
 *    back-off. */
export function cameraAskOutcome(r: ApiResult<CameraAnswer>): "done" | "final" | "later" {
  if (r.ok) return r.data.participant !== null || !r.data.retry ? "done" : "later";
  return r.status >= 400 && r.status < 500 && r.status !== 429 ? "final" : "later";
}

export type ClockZeroReport = { key: string; attempts: number; at: number };

/** Whether a clock-zero report may go now, and the record if so: the first
 *  for a (game, ply) at once, the next CLOCK_ZERO_SPACING_MS later, each gap
 *  after that doubled, never more than CLOCK_ZERO_MAX_SPACING_MS — and no
 *  cap (D11: x0JKlePc sat at zero for 7 minutes past the old cap of 5, with
 *  nobody asking again). A new ply starts afresh. */
export function nextClockZeroReport(prev: ClockZeroReport | null, key: string, now: number): ClockZeroReport | null {
  if (prev === null || prev.key !== key) return { key, attempts: 1, at: now };
  const spacing = Math.min(CLOCK_ZERO_SPACING_MS * 2 ** Math.min(prev.attempts - 1, 16), CLOCK_ZERO_MAX_SPACING_MS);
  if (now - prev.at < spacing) return null;
  return { key, attempts: prev.attempts + 1, at: now };
}

/** How long to wait before re-reading after the `streak`-th act in a row
 *  that failed or was refused (review I2): the first at once, then doubling
 *  from 1s, never longer than the idle poll — which re-reads anyway. */
export function reReadDelayMs(streak: number): number {
  if (streak <= 1) return 0;
  return Math.min(IDLE_POLL_MS, 1_000 * 2 ** Math.min(streak - 2, 30));
}

export function pollIntervalMs(a: { gameLive: boolean; subscribed: boolean; settled?: boolean }): number {
  if (a.settled) return SETTLED_POLL_MS;
  return a.gameLive && !a.subscribed ? LIVE_POLL_MS : IDLE_POLL_MS;
}

/** A seat call that is out. `dropped`: the room gave it up, for a newer tap or because its game is past. */
type SeatCall = { gameNo: number; press: boolean; since: number; dropped: boolean; giveUp: AbortController };
function drop(call: SeatCall): void {
  call.dropped = true;
  call.giveUp.abort();
}

export function useRoom(initial: RoomSnapshot, token: string | null, grantRefused = false) {
  const fixtureId = initial.fixtureId;
  // P10: the page load's answer from Lichess, kept for the page (room-state `grantRefused`).
  const [state, dispatch] = useReducer(roomReducer, initial, (s) => initialRoomState(s, Date.now(), grantRefused));
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  });

  const pageGone = useRef(false);
  useEffect(() => {
    pageGone.current = false;
    return () => {
      pageGone.current = true;
    };
  }, []);

  const inFlight = useRef(false);
  /** One read of the room at a time, made again for as long as it only hangs. */
  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    try {
      for (let hung = true; hung && !pageGone.current; ) {
        const giveUp = new AbortController();
        const timer = setTimeout(() => giveUp.abort(), CALL_MAX_MS);
        const r = await fetchRoom(fixtureId, token, (url, init) => fetch(url, { ...init, signal: giveUp.signal }));
        clearTimeout(timer);
        if (r.ok) return dispatch({ type: "snapshot", snap: r.data, receivedAt: Date.now() });
        dispatch({ type: "fetch_failed", status: r.status, code: r.code });
        hung = giveUp.signal.aborted && stateRef.current.polling;
      }
    } finally {
      inFlight.current = false;
    }
  }, [fixtureId, token]);

  // ── poll ───────────────────────────────────────────────────────────────
  const [subscribed, setSubscribed] = useState(false);
  const game = state.snap.game;
  // Between two games every second of the five minutes counts (the other player's press, the game itself): read as in a game.
  const gameLive = (game !== null && !game.over) || betweenGames(state.snap);
  const settled = state.snap.result !== null;
  const every = pollIntervalMs({ gameLive, subscribed, settled });
  useEffect(() => {
    if (!state.polling) return;
    const id = setInterval(() => void refresh(), every);
    return () => clearInterval(id);
  }, [state.polling, every, refresh]);
  // Spec §6.1 (1): the batch wait re-reads once, AT the board's opening - not on a poll, and it starts no poll of its own.
  // Keyed on the snapshot's own clock too, so a read that found the door still shut (a skew that was off by a hair)
  // schedules the next one rather than leaving the card up for ever.
  const waitingFor = state.snap.phase === "before" ? state.snap.opensAt : null;
  const waitSnapAt = state.snap.serverNow;
  useEffect(() => {
    if (waitingFor === null || !state.polling) return;
    const delay = batchRereadDelayMs(waitingFor, Date.now() + stateRef.current.skewMs, Math.random() * BATCH_REREAD_JITTER_MS);
    const id = setTimeout(() => void refresh(), delay);
    return () => clearTimeout(id);
  }, [waitingFor, waitSnapAt, state.polling, refresh]);
  // D10b: a tab coming back into view reads at once (a phone woken after the organiser's void or re-arm).
  useEffect(() => {
    if (!state.polling || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [state.polling, refresh]);

  // ── realtime ───────────────────────────────────────────────────────────
  const topic = state.snap.realtime?.topic ?? null;
  const rtToken = state.snap.realtime?.token ?? null;
  const rtTokenRef = useRef(rtToken);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const clientRef = useRef<any>(null);
  useEffect(() => {
    rtTokenRef.current = rtToken;
    // A fresh read mints a fresh token: hand it to the live socket rather
    // than tearing the channel down (an inline token dependency would
    // resubscribe on every poll).
    if (rtToken && clientRef.current) void clientRef.current.realtime.setAuth(rtToken).catch(() => undefined);
  }, [rtToken]);
  const canSubscribe = topic !== null && state.polling && !settled;
  useEffect(() => {
    if (!canSubscribe || topic === null) return;
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
    // CI's stub host has no Realtime websocket (use-live-fixture.ts, run 34834966169).
    if (!supabaseUrl || /stub\.supabase\.co/i.test(supabaseUrl)) return;
    let cancelled = false;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let channel: any = null;
    (async () => {
      try {
        // The LOBBY family's own client: the watch island on this page holds a fixture token, and `setAuth` is
        // socket-wide (realtime push nudges, spec §4.2).
        const { realtimeClient } = await import("@/lib/supabase-browser");
        const sb = realtimeClient("lobby");
        const tok = rtTokenRef.current;
        if (!tok) return;
        await sb.realtime.setAuth(tok);
        if (cancelled) return;
        clientRef.current = sb;
        channel = sb
          .channel(topic, { config: { private: true } })
          .on("broadcast", { event: ROOM_STATE_EVENT }, (msg: { payload?: unknown }) => {
            const b = parseRoomBroadcast(msg.payload);
            if (b !== null) dispatch({ type: "broadcast", b, receivedAt: Date.now() });
          })
          .on("broadcast", { event: LOBBY_CHANGED_EVENT }, () => {
            if (debounce) clearTimeout(debounce);
            debounce = setTimeout(() => void refresh(), LOBBY_DEBOUNCE_MS);
          })
          .subscribe((status: string) => {
            if (!cancelled) setSubscribed(status === "SUBSCRIBED");
          });
      } catch {
        // No anon key, websocket refused — the poll carries the room.
      }
    })();
    return () => {
      cancelled = true;
      if (debounce) clearTimeout(debounce);
      channel?.unsubscribe();
      clientRef.current = null;
      setSubscribed(false);
    };
  }, [canSubscribe, topic, refresh]);

  // ── seat ───────────────────────────────────────────────────────────────
  // Spec §6.1 (3): a 429 from the seat door starts a wait (a countdown on the monotonic clock) during which the room sends NO seat
  // request of its own - `claim` is the one place every caller passes. Never while the card shows the line (§5.7.9): a queued
  // player's claim loop must not pause, or the place is lost in silence.
  // ONE call goes out past both guards, the open call and the wait: the player's own tap on "I'm ready" (`ready`). The server counts
  // it from the moment it ARRIVES, before the seat's check and before the ask limit (room-ready.ts), so a tap the page held back
  // could lose the match.
  const seatWait = useSeatWait();
  const { start: startSeatWait, blocked: seatWaitBlocked } = seatWait;
  const serverMs = useCallback(() => Date.now() + stateRef.current.skewMs, []);
  /** The seat calls that are out, and the numbers of the last one sent and the newest one answered. */
  const seatCalls = useRef({ open: new Set<SeatCall>(), sent: 0, answered: 0 });
  /** One seat call, as the press for game `asked` or (null) as a plain one, made again for as long as it only hangs. */
  const askSeat = useCallback(async (asked: number | null): Promise<RoomClaimAnswer | null> => {
    const seats = seatCalls.current;
    for (let press = asked; ; press = pressDue(stateRef.current)) {
      const { snap, seat } = stateRef.current;
      const no = (seats.sent += 1);
      const call: SeatCall = { gameNo: snap.gameNo, press: press !== null, since: performance.now(), dropped: false, giveUp: new AbortController() };
      seats.open.add(call);
      dispatch({ type: "seat_sent", press: call.press });
      const cut: Fetcher = (url, init) => fetch(url, { ...init, signal: call.giveUp.signal });
      // A plain timer: the check-in of the main game is left to the browser, as ever.
      const timer = betweenGames(snap) ? setTimeout(() => call.giveUp.abort(), CALL_MAX_MS) : undefined;
      // The participant whose token this browser holds, if any (D21-fix-3, F1): the room keeps it across a
      // `camera_starting` or `queued` answer (roomReducer), so the server need not hand it over again.
      const held = seat?.participant?.participantId ?? null;
      const r =
        press === null
          ? await claimSeat(fixtureId, token, held, cut)
          : await sendReady(fixtureId, token, { game_no: press, kind: "ready", heldParticipantId: held ?? undefined }, cut);
      clearTimeout(timer);
      seats.open.delete(call);
      if (pageGone.current) return null;
      const more = seats.open.size > 0;
      if (r.ok) {
        const late = call.dropped || no < seats.answered;
        if (!late) seats.answered = no;
        dispatch({ type: "seat_answered", answer: r.data, receivedAt: Date.now(), press: call.press, more, late });
        return r.data;
      }
      if (call.dropped) {
        dispatch({ type: "seat_dropped", more });
        return null;
      }
      if (r.status === 429 && lineOf(stateRef.current.seat) === null) startSeatWait(r.retryAfter);
      dispatch({ type: "seat_failed", status: r.status, code: r.code, press: call.press, more });
      // Given up by the timer: again at once, unless another call is out (that one carries on), or nothing is left to ask for. While the
      // game is being made the repeat every 15 seconds does it.
      const now = stateRef.current;
      const again = call.giveUp.signal.aborted && !more && now.polling && now.snap.extra?.state === "waiting";
      if (!again || readyTimeOver(now.snap, serverMs()) || (call.press && pressDue(now) === null)) return null;
    }
  }, [fixtureId, token, startSeatWait, serverMs]);
  // A call for the game before is not this game's: it is given up, and the next game's tap does not wait for it.
  const currentGame = state.snap.gameNo;
  useEffect(() => {
    for (const call of seatCalls.current.open) if (call.gameNo !== currentGame) drop(call);
  }, [currentGame]);
  const claim = useCallback(async (): Promise<RoomClaimAnswer | null> => {
    if (stateRef.current.pending !== null || seatCalls.current.open.size > 0) return null;
    if (seatWaitBlocked() || readyTimeOver(stateRef.current.snap, serverMs())) return null;
    // While a press is due, every seat call the room makes IS the press (room-state `pressDue`): the server takes the seat the
    // same way and then stamps the player ready, so the camera's retries carry it and nobody has to press twice.
    return askSeat(pressDue(stateRef.current));
  }, [askSeat, seatWaitBlocked, serverMs]);

  // ── "I'm ready" for the next extra game ──────────────────────────────────
  const ready = useCallback(() => {
    const { snap } = stateRef.current;
    const { extra, gameNo, you } = snap;
    const at = serverMs();
    if (extra?.state !== "waiting" || extra.youReady || readyTimeOver(snap, at)) return;
    // This very press is out already: a second tap adds nothing, unless the first has been out for so long that it may never arrive.
    const out = [...seatCalls.current.open].find((call) => call.press && !call.dropped);
    if (out !== undefined) {
      if (performance.now() - out.since <= PRESS_REPLACE_MS) return;
      drop(out);
    }
    // A tap past the limit (the card's last frame before it) is still sent, since the server's clock decides; but it is not the
    // press that came in time, which the page goes on repeating.
    if (at < Date.parse(extra.readyBy)) {
      rememberPress(fixtureId, { gameNo, you: you.colour, at });
      dispatch({ type: "ready_pressed" });
    }
    void askSeat(gameNo);
  }, [askSeat, fixtureId, serverMs]);
  // The page was reloaded after a press in time that the server has not taken yet: it goes out again at once.
  const recalled = useRef(false);
  useEffect(() => {
    if (recalled.current) return;
    recalled.current = true;
    const { snap } = stateRef.current;
    const { extra, gameNo, you } = snap;
    if (extra?.state !== "waiting" || extra.youReady || readyTimeOver(snap, serverMs())) return;
    const was = recallPress(fixtureId);
    if (was === null || was.gameNo !== gameNo || was.you !== you.colour || was.at >= Date.parse(extra.readyBy)) return;
    dispatch({ type: "ready_pressed" });
    void askSeat(gameNo);
  }, [askSeat, fixtureId, serverMs]);
  // A press that brought no answer goes out again: after a "too many asks" the moment its wait is over, else after a pause. An ANSWER,
  // a refusal included, is not repeated from here: what cures it (the camera) asks again itself. In the check-in line the line's own
  // loop asks.
  const seatWaitS = seatWait.remainingS;
  const waitingOut = seatWaitS !== null;
  const lost = pressDue(state) === null ? null : state.press?.state;
  const resendIn = lost === "limited" && lineOf(state.seat) === null ? 0 : lost === "limited" || lost === "failed" ? READY_RETRY_MS : null;
  useEffect(() => {
    if (resendIn === null || !state.polling || state.pending !== null) return;
    const id = setTimeout(() => void claim(), resendIn);
    return () => clearTimeout(id);
    // `waitingOut`: the wait's end runs this again. While it lasts, `claim` itself sends nothing.
  }, [resendIn, waitingOut, state.polling, state.pending, claim]);
  const between = betweenGames(state.snap) ? state.snap.extra : null;
  const creating = between?.state === "creating";
  useEffect(() => {
    if (!creating || !state.polling) return;
    const id = setInterval(() => void claim(), READY_REPEAT_MS);
    return () => clearInterval(id);
  }, [creating, state.polling, claim]);
  const readyBy = between?.state === "waiting" ? between.readyBy : null;
  const gameNo = state.snap.gameNo;
  const timeUpSaid = useRef<{ gameNo: number; at: number } | null>(null);
  useEffect(() => {
    if (readyBy === null || !state.polling) return;
    const look = () => {
      const now = Date.now();
      if (now + stateRef.current.skewMs < Date.parse(readyBy)) return;
      const said = timeUpSaid.current;
      if (said !== null && said.gameNo === gameNo && now - said.at < TIME_UP_REPEAT_MS) return;
      timeUpSaid.current = { gameNo, at: now };
      void sendReady(fixtureId, token, { game_no: gameNo, kind: "time_up" }).then((r) => {
        // It asks for no seat, so its answer is a read like any other.
        if (r.ok) dispatch({ type: "snapshot", snap: r.data.snapshot, receivedAt: Date.now() });
      });
    };
    const id = setInterval(look, TIME_UP_LOOK_MS);
    return () => clearInterval(id);
  }, [readyBy, gameNo, state.polling, fixtureId, token]);

  // ── the check-in line's claim loop (spec §5.7.9) ────────────────────────
  // While the seat answer is `queued` the room claims again after the server's `pollMs` (clamped to the floor), with NO upper
  // bound - CAMERA_EVIDENCE_MAX_POLLS bounds `camera_starting` and does not apply - until the answer changes; and at once when
  // the tab comes back into view. A 429 or a failed call leaves the answer as it was and the loop re-arms at its normal cadence
  // (`pending` returning to null re-runs this effect).
  const line = lineOf(state.seat);
  useEffect(() => {
    if (line === null || !state.polling || state.pending !== null) return;
    const id = setTimeout(() => void claim(), linePollDelayMs(line.pollMs));
    return () => clearTimeout(id);
  }, [line, state.polling, state.pending, claim]);
  const inLine = line !== null;
  useEffect(() => {
    if (!inLine || !state.polling || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void claim();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [inLine, state.polling, claim]);

  // ── camera token, asked again (D21-fix-3) ───────────────────────────────
  // The seat said, explicitly, that an optional camera has no token YET (the platform's call budget was spent): ask for
  // just the token, on a bounded back-off, until it comes or the server says stop. No seat call is repeated.
  const retrying = cameraRetryDue(state);
  useEffect(() => {
    if (!retrying) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let attempt = 0;
    const ask = async () => {
      const r = await requestCamera(fixtureId, token);
      if (cancelled) return;
      if (r.ok) dispatch({ type: "camera_answered", answer: r.data });
      // A token, or a final null, ends `retrying` and with it this effect; anything else - a refusal by the budget, a
      // network error - asks again later.
      const outcome = cameraAskOutcome(r);
      if (outcome === "done") return;
      if (outcome === "final") {
        dispatch({ type: "camera_answered", answer: { participant: null, retry: false } });
        return;
      }
      attempt += 1;
      timer = setTimeout(() => void ask(), cameraRetryDelayMs(attempt));
    };
    timer = setTimeout(() => void ask(), cameraRetryDelayMs(0));
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [retrying, fixtureId, token]);

  // ── act ────────────────────────────────────────────────────────────────
  // Every answer re-reads: the read says what the board now is. A failed or
  // refused act never stops the room (review I2); repeats back off.
  const failStreak = useRef(0);
  const act = useCallback(
    async (action: RoomActBody) => {
      if (stateRef.current.pending !== null) return;
      // D24: the instant rides with the event (the reducer is pure): a move's own increment shows from this moment.
      dispatch({ type: "act_sent", action, at: Date.now() });
      const r = await sendAct(fixtureId, token, action);
      if (r.ok) dispatch({ type: "act_answered", answer: r.data });
      else dispatch({ type: "act_failed", status: r.status });
      failStreak.current = r.ok && r.data.ok ? 0 : failStreak.current + 1;
      const wait = reReadDelayMs(failStreak.current);
      if (wait > 0) await new Promise((done) => setTimeout(done, wait));
      await refresh();
    },
    [fixtureId, token, refresh],
  );

  // ── clock zero ───────────────────────────────────────────────────────────
  // The clocks call this on every tick at zero; it reports on the backoff of
  // nextClockZeroReport, for as long as the (game, ply) sits at zero. A report
  // can rightly find nothing yet: the server allows itself a margin, and
  // Lichess flags only on an open stream's check (reconcile.ts, D11) — so a
  // later report for the same ply is how a late flag is finally read; past a
  // minute the server holds the board for the organiser instead.
  const zero = useRef<ClockZeroReport | null>(null);
  const clockZero = useCallback(async () => {
    const g = stateRef.current.snap.game;
    if (g === null || g.over || !g.clockRunning) return;
    const next = nextClockZeroReport(zero.current, `${g.gameId}:${plyOf(g)}`, Date.now());
    if (next === null) return;
    zero.current = next;
    const r = await sendClockZero(fixtureId, token);
    if (r.ok && r.data.reconciled) await refresh();
  }, [fixtureId, token, refresh]);

  return { state, refresh, claim, ready, act, clockZero, subscribed, seatWaitS };
}
