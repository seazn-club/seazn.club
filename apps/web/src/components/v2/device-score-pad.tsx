"use client";

// The stripped courtside pad behind /score/{token} (doc 13 §7, PROMPT-21).
// Reuses the sport pads; capabilities are the device-link subset — append +
// undo OWN events (and what the ledger read marks `screen_entry_voidable`), nothing else. Every call presents the dl_ token as a
// Bearer header; the token stays in this tab (component prop), never storage.
// Offline-tolerant: sends retry with the SAME idempotency key (doc 08 §4).
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiV1, ApiV1Error } from "@/lib/client-v1";
import { ScoringErrorBoundary } from "@/components/v2/scoring-error-boundary";
import { ledgerAtStateTip } from "@/components/v2/ledger-catchup";
// `OPPORTUNISTIC_RESYNC_MS` — the bound on this pad's opportunistic refresh
// (`handlePadEvents`) is the console's, imported rather than copied: one
// authority for one number. Its doc there says why the bound exists, why 10s,
// and why it sits at the call site rather than inside `apiV1`; every word of
// it applies to this twin, whose `padSyncing` greys Start and "Void my last
// entry" the same way. `send()` passes no budget, as the console's does not.
import {
  OPPORTUNISTIC_RESYNC_MS,
  resolvePadSpecForMount,
  shouldMountPad,
  type LiveState,
  type SideInfo,
  type SportInfo,
} from "@/components/v2/fixture-console";
import { useLocaleOrDefault, useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import { scoringErrorText } from "@/lib/scoring-vocab";
import { LOCKED_FIXTURE_REFUSAL_CODE, LOCKED_FIXTURE_STATUSES } from "@/lib/fixture-status";
// S13/#422 W11 — the v2 scoring pad is now the only pad this dispatcher
// renders (S12/#421's flag has been removed entirely, along with the seven
// v1 pad components it used to choose between — this dispatcher never had a
// carrom branch at all, so carrom is scoreable over a device link for the
// first time as of this cutover). `scorePadV2` stays nullable: a server-side
// bootstrap-resolution failure (fidelity.ts's own doc) means "no pad
// renders", never a fallback to a v1 chain that no longer exists.
import { personNamesFrom, ScorePad, type ScorePadBootstrap } from "@/components/v2/scorepad/registry";
import { ledgerLine } from "@/components/v2/scorepad/ledger-line";
import { describeEvent } from "@/lib/event-copy";
import type { MsgFn } from "@/lib/scoring-vocab";
import type { MessageKey } from "@/lib/messages";
import { TimeCallControl } from "@/components/v2/time-call-control";
import { timeCallOffer, type TimeCallOffer } from "@/lib/time-call-offer";
import { TIME_CALLED_EVENT } from "@/lib/time-called-policy";
import { RulesChangedBanner } from "@/components/v2/scorepad/v3/rules-changed-banner";
import { StartTossQuestion, useStartWithToss, type CatchUp } from "@/components/v2/scorepad/v3/start-match-control";
import { isVoidableEntry, type ActivityEvent } from "@/components/v2/scorepad/v3/activity";
import { ownEntriesKey, useRememberedEntries } from "@/components/v2/scorepad/v3/phone/own-entries";
import { PhoneStart } from "@/components/v2/scorepad/v3/phone/phone-start";
import { PhoneViewLink } from "@/components/v2/scorepad/v3/phone/phone-view-link";
import { matchFacts, matchPlace, useRulesLine } from "@/components/v2/scorepad/v3/phone/match-facts";
import { useEnterOnStart, usePadPlace } from "@/components/v2/scorepad/v3/phone/use-pad-place";
import { usePhonePad } from "@/components/v2/scorepad/v3/phone/use-phone-pad";
import { hasPhoneBoard, phoneStartPlates } from "@/components/v2/scorepad/v3/registry";
import { useQuickMatchExit } from "@/components/v2/quick-match-back-link";
import { runTossThenStart } from "@/lib/start-with-toss";
import { FIXTURE_PLAYERS_CHANGED, refusedEntry, rereadMoved } from "@/lib/players-changed";
import { useReportPlayersChanged } from "@/components/v2/players-changed-gate";
import { EntriesStillHere } from "@/components/v2/scorepad/entries-still-here";
import { sendWaitingFirst } from "@/components/v2/scorepad/pad-flush";
import { ACCESS_ENDED_CODES, rulesVersionOf, type FixtureRulesResult } from "@/components/v2/scorepad/transport";
import { resolveModuleClient } from "@/components/v2/scorepad/module-client";
import { entrantDisplayName } from "@/lib/entrant-name";
import { OpenInAppRow } from "@/components/v2/open-in-app";
import { appCanScoreStage, clientOrigin, scoreAppLink } from "@/lib/open-in-app";
import {
  askFreshLinkKey,
  deadLinkKey,
  decidedKey,
  NOT_PLAYED_RECHECK_MS,
  viewOnlyKey,
  type ViewOnlyReason,
} from "@/lib/scan-screen";
import { officialLabelKey } from "@/lib/official-label";
import { useTabReturn } from "@/components/v2/use-tab-return";
import { eventOutToEnvelope } from "@/components/v2/scorepad/wire";
import { scoreStatusLabel } from "@/lib/score-status-label";
import { outcomeText } from "@/lib/outcome-text";
import { headlineRuns } from "@/lib/score-headline";
import type { EventEnvelope } from "@seazn/engine/core";

export type PadSideInfo = SideInfo;

export interface PadEventIn {
  id: string;
  seq: number;
  type: string;
  payload: unknown;
  recorded_at: string;
  voids_event_id: string | null;
  device_link_id: string | null;
  /** Who recorded it — the post-Start seed (`padSeed`) carries it into the
   *  inner pad's envelopes, whose timeline reads `recordedBy`. */
  recorded_by?: string | null;
  /** The ledger read's word that this link may void the entry though it did not record it: a quick match's guest and what a
   *  court screen's scan recorded (server link-void.ts). Never derived here. */
  screen_entry_voidable?: true;
}

/** `/state`'s body as this pad reads it: the console's `LiveState`, plus the key the server adds on a quick match's Not
 *  played match only (FR4 m2, `withQuickMatchFinished`): whether its league has finished, so no Put back can come. Absent
 *  on every other match, an organiser's above all. */
type PadLiveState = LiveState & { quick_match_finished?: boolean };

interface Props {
  token: string;
  deviceLinkId: string;
  /** Org logo URL (Pro branding), resolved server-side. */
  logo?: string | null;
  fixture: {
    id: string;
    round_no: number;
    /** P9 cutover: the caller (app/score/[token]/page.tsx) now derives these
     *  from `venues`/`courts` via `venue_id`/`court_id` — display strings
     *  only, despite the field names still matching the frozen
     *  `fixtures.venue`/`court_label` columns they used to read verbatim. */
    venue: string | null;
    court_label: string | null;
    competition_name: string;
    division_name: string;
    /** Scorer sheets §4.5.1 — the Confirm card's "R1·3" (`matchRef`) and its
     *  start time in the venue's zone, both resolved server-side. */
    match_ref?: string | null;
    scheduled_label?: string | null;
    /** The scorebug's round, as the schedule board names it ("Final",
     *  "Semi-finals"), or "Round n" where the board prints numbers (a league,
     *  Swiss) — resolved server-side by `scanMatchNames`. The page always sends
     *  it; "Round n" below is only for a caller that has no board to ask. */
    round_label?: string | null;
    /** Where the match belongs, in words, a line each (`matchPlaceOf`): what the phone pad calls it. */
    place?: readonly string[];
    /** The public page of the match. Null or absent: it has none (a private competition, a quick match). */
    public_href?: string | null;
  };
  sport: SportInfo;
  home: PadSideInfo | null;
  away: PadSideInfo | null;
  initialState: PadLiveState;
  initialEvents: PadEventIn[];
  /** Everything `<ScorePad/>` needs beyond what this component already has,
   *  resolved server-side (`resolveScorePadBootstrap`,
   *  server/usecases/fidelity.ts). Null only on a resolution failure — the
   *  pad section then renders nothing rather than a fallback, since
   *  S13/#422 removed the v1 pad it used to fall back to. */
  scorePadV2?: ScorePadBootstrap | null;
  /** Scorer sheets §4.5 — open on View-only (a final scoreboard, no controls)
   *  for a reason the scan page already knows at load. `null`/absent opens
   *  live; a refused write can still move a live screen here (`viewOnly`). */
  initialViewOnly?: ViewOnlyReason | null;
  /** W2c Task 15 (X-SR-7, owner P-1 "A") — the match's rules version, read with the pad's cfg (`loadFixturePadCfg`).
   *  This chrome's own writes ("Void my last entry", Start) send it, like the inner pad's taps: after a correction
   *  they are refused, never applied under rules the scorer did not see. Absent: sent as nothing (never checked). */
  rulesVersion?: number;
  /** The match's rules in words, in the viewer's language, read as the page loads: the phone pad says them before the Start and in its
   *  match details. A correction brings a line of its own. Absent, null or "": the server has no words for them, and there is no row. */
  formatLine?: string | null;
  /** Quick match (branch-fix A review Q1/Q2, controller ruling 2026-11-12): a guest's pad, in the system org. Branches
   *  the COPY only (`decidedKey`, `viewOnlyKey`, `askFreshLinkKey`): a guest has no organiser to ask. Absent: an
   *  ordinary pad. */
  quickMatch?: boolean;
  /** Task 10 re-review (owner 2026-12-07): this link was scanned off a court screen (`device_links.tv_link_id`), in any org. It
   *  dies with the result and records no match-ending sanction, so its copy says so (`decidedKey`, `askFreshLinkKey`) and the pad
   *  offers no level that ends the match (`PadHostV3.screenScan`). Absent: no scan. */
  tvScan?: boolean;
  /** W7a app PR B Task 10 (RB7-T6, S1): a timed americano/mexicano round's length (`loadFixturePadCfg`'s `americanoTiming`), shown on
   *  the Call time row only. Never a gate: `timeCallOffer` decides whether the row shows. */
  roundMinutes?: number | null;
  /** The match's stage kind as the page read it (`loadFixturePadCfg`): an americano or mexicano offers no "Open in app" (`appCanScoreStage`).
   *  Read here and not off `scorePadV2`, which is null when the pad cannot be resolved while this button still would be drawn. */
  stageKind?: string | null;
}

/** One scorebug-line separator. Below md, a fixed-width box (w-4) so the
 *  wrapping line can hang every item's separator in a clipped gutter of
 *  exactly that width (the row's `max-md:-ml-4`) — see the scorebug's comment;
 *  change both together. From md up, the natural " · " the line had before. */
const SCOREBUG_SEP = "whitespace-pre max-md:inline-block max-md:w-4 max-md:shrink-0 max-md:text-center";

/** A row of this page's ledger as the pad's own rules read it. */
const rowOf = (e: PadEventIn): ActivityEvent => ({ id: e.id, seq: e.seq, type: e.type, payload: e.payload, voids: e.voids_event_id });

/** The entry an undo takes back, in the ledger's own words (`lib/event-copy`): its name and, where the sentence is a short one,
 *  the sentence. A ball, an innings summary and an interruption write out their raw fields, so their name has to do. An entry the ledger has no sentence for
 *  is what the pad's list says it is (`padLine`). */
function entryWords(event: PadEventIn, home: SideInfo | null, away: SideInfo | null, msg: MsgFn, padLine: (id: string) => string | null): string {
  const names =
    home && away ? { ...personNamesFrom(home, away), [home.id]: entrantDisplayName(home), [away.id]: entrantDisplayName(away) } : {};
  const { label, text, raw } = describeEvent(event.type, event.payload, names, msg);
  if (raw === true) return padLine(event.id) ?? label;
  return text === "" || /\.(ball|innings\.summary|interruption)$/.test(event.type) ? label : `${label} · ${text}`;
}

export function DeviceScorePad({
  token,
  deviceLinkId,
  logo = null,
  fixture,
  sport,
  home,
  away,
  initialState,
  initialEvents,
  scorePadV2 = null,
  initialViewOnly = null,
  rulesVersion: loadedRulesVersion,
  formatLine: loadedFormatLine = null,
  quickMatch = false,
  tvScan = false,
  roundMinutes = null,
  stageKind = null,
}: Props) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  // Design audit 1.5: formatting only (a refusal's list of reasons) — English outside a provider.
  const locale = useLocaleOrDefault();
  const reportPlayersChanged = useReportPlayersChanged();
  const quickMatchExit = useQuickMatchExit();
  // Fix round 4 (item 7): the two entrants this screen shows, by id, so a refreshed page that names the same two changes no callback below.
  const homeId = home?.id ?? null;
  const awayId = away?.id ?? null;
  const [live, setLive] = useState<PadLiveState>(initialState);
  const [events, setEvents] = useState<PadEventIn[]>(initialEvents);
  const [error, setError] = useState<string | null>(null);
  /** The resolver's CODE for a dead link (`LINK_REVOKED`, …), never its
   *  English message: the screen says it through `deadLinkKey` (P12). */
  const [dead, setDead] = useState<string | null>(null);
  /** Scorer sheets §4.5 — the link is alive but this fixture is over for it:
   *  a final scoreboard, no controls. NOT `dead` (the link still resolves, so
   *  `RESULT_CARRIED_FORWARD` is deliberately absent from `ACCESS_ENDED_CODES`). Two
   *  ways in once mounted: this chrome's own `send()` refused, or the inner
   *  pad's pipeline refused (`onTerminalRefusal`, via the registry). */
  const [viewOnly, setViewOnly] = useState<ViewOnlyReason | null>(initialViewOnly);
  // The server's verdict can change under a mounted screen (a re-render of the
  // scan page after an organiser void lifts a carry, #856, or after one lands):
  // a NEWER `initialViewOnly` replaces whatever this screen last knew, both
  // ways. Adjusted during render (React's "adjusting state when a prop
  // changes"), not in an effect, so no frame paints the stale screen. An
  // unchanged prop leaves a live refusal's View-only alone.
  const [seenInitialViewOnly, setSeenInitialViewOnly] = useState(initialViewOnly);
  if (initialViewOnly !== seenInitialViewOnly) {
    setSeenInitialViewOnly(initialViewOnly);
    setViewOnly(initialViewOnly);
  }
  const [busy, setBusy] = useState(false);
  /** W2c Task 15 — the rules version this chrome's writes send: the loaded one, raised when the inner pad reloads the
   *  rules after a correction (`onRulesChanged`) or when this chrome's own write is refused for one (below). */
  const [rulesVersion, setRulesVersion] = useState(loadedRulesVersion);
  /** W2c Task 15 — the rules this chrome reloaded after ITS OWN write was refused: handed to the inner pad as its
   *  cfg and version (the pad then folds under them), and said in the banner until the scorer dismisses it. */
  const [chromeRules, setChromeRules] = useState<{ cfg: unknown; rulesVersion: number; formatLine: string | null } | null>(null);
  const [chromeRulesShown, setChromeRulesShown] = useState(false);
  const { rulesLine, onCorrected } = useRulesLine(loadedFormatLine, loadedRulesVersion);
  /** True while an opportunistic post-pad-event `resync()` is in flight.
   *  Separate from `busy` on purpose: `busy` means "a send of MINE is
   *  running" and its own `finally` clears it, so reusing it here would let a
   *  resync that finishes mid-send clear the send's guard. Both gate the same
   *  controls, because acting on a half-refreshed ledger is what this fix
   *  exists to prevent: without it, Undo stayed clickable during the window
   *  with a stale `expected_seq` and the server answered 409 SEQ_CONFLICT —
   *  bounded (it never voids the wrong event) but an unearned error where a
   *  clean undo was expected. Found in review (S13 follow-ups). */
  const [padSyncing, setPadSyncing] = useState(false);
  /** Something this screen sent is, or may be, in the ledger without having been read back. The next read that lands clears it. */
  const [behind, setBehind] = useState(false);
  const [padCrashed, setPadCrashed] = useState(false);
  /** What the inner pad mounts on. The page's bootstrap when the page itself
   *  rendered the match started; otherwise the ledger of whichever read first
   *  saw it started (`seededStarted`, below the dead-link return). */
  const [padSeed, setPadSeed] = useState<readonly EventEnvelope[]>(scorePadV2?.initialEvents ?? []);
  /** The `started` that `padSeed` was taken for. Starts as the page's own
   *  status, whose ledger IS the bootstrap. */
  const [seededStarted, setSeededStarted] = useState(initialState.status !== "scheduled");
  /** Task 10b: whether the last render showed a result. Its fall is a reopened match (the deciding point voided, here or on
   *  another phone): the pad, unmounted while decided, then mounts on the ledger as it is, never on `padSeed`. */
  const [seenDecided, setSeenDecided] = useState(initialState.outcome !== null);
  /** Quick match plan 4, FR3: whether the last render showed a guest's match marked Not played (`notPlayed`, below). Its
   *  fall to false is a Put back seen by a re-read: the pad then mounts on that read's ledger, never on `padSeed`. */
  const [seenNotPlayed, setSeenNotPlayed] = useState(quickMatch && initialState.status === "cancelled");
  /** FR3: a Not played re-read (the clock's or "Check again") is in flight; the next one waits for it (no pile-up). */
  const recheckInFlight = useRef(false);

  const authed = useCallback(
    <T,>(url: string, options?: Parameters<typeof apiV1>[1]) =>
      apiV1<T>(url, {
        ...options,
        headers: { ...(options?.headers ?? {}), Authorization: `Bearer ${token}` },
      }),
    [token],
  );

  /** Re-read `/state` and the full ledger. `timeoutMs` bounds the pair — see
   *  `OPPORTUNISTIC_RESYNC_MS` for who passes one; `send()` deliberately does
   *  not.
   *
   *  An explicit `AbortController` on the global `setTimeout`, NOT
   *  `AbortSignal.timeout`: that helper runs on a timer node's fake timers do
   *  not drive, so the bound would have no unit coverage at all (`apps/web`
   *  vitest is `environment: "node"`) — the reasoning `fixture-console.tsx`'s
   *  `resync` records. Clearing the timer on settle also leaves none armed. */
  const resync = useCallback(
    async (opts?: { timeoutMs?: number }) => {
      const budget = opts?.timeoutMs;
      const controller = budget === undefined ? null : new AbortController();
      const timer =
        controller === null
          ? null
          : setTimeout(() => controller.abort(new Error(`resync exceeded its ${budget}ms budget`)), budget);
      try {
        const readLedger = () =>
          authed<PadEventIn[]>(`/api/v1/fixtures/${fixture.id}/events?since_seq=0`, {
            signal: controller?.signal,
          });
        const [state, first] = await Promise.all([
          authed<PadLiveState>(`/api/v1/fixtures/${fixture.id}/state`, { signal: controller?.signal }),
          readLedger(),
        ]);
        // The two reads are CONCURRENT (review round 2), so the ledger's can be
        // answered before an event `/state` then sees — a Start landing between
        // them reads as "started" over a ledger without core.start, and the
        // inner pad would mount on it (`seededStarted`). So the ledger must
        // reach `/state`'s tip before either lands; a later re-read is issued
        // after `/state` answered, so it sees what `/state` saw. Bounded by
        // `LEDGER_CATCHUP_READS` (`ledger-catchup.ts`, shared with the console);
        // past it this refresh fails like any other (no message — see
        // `ResyncShapeError` below) and lands nothing.
        const all = await ledgerAtStateTip(first, state, readLedger, controller?.signal);
        // Never write an aborted refresh into state. `apiV1` now rejects on an
        // abort mid-body (review round 1), but before that it RESOLVED with
        // `undefined` there, and `setLive(undefined)` crashed the next render
        // on `live.summary`. Checked here as well so no transport that answers
        // an abort by resolving can reach the setters.
        controller?.signal.throwIfAborted();
        // Nor a 200 whose body never arrived (review round 2). A connection
        // dropped mid-body WITHOUT an abort (undici `TypeError: terminated`)
        // fails `apiV1`'s body parse, which defaults to `{}` — deliberately,
        // the v1 export routes answer non-JSON 200s — so the call RESOLVES
        // `undefined`. `setLive(undefined)` crashed the next render on
        // `live.summary`; a non-array ledger crashes `[...events]`. So the
        // shapes are checked here, before either setter. The error carries no
        // message on purpose: `send()` renders `err.message` verbatim when it
        // has one, and without one it shows the scorer the localized
        // `device.failed` copy instead of a developer string.
        if (state === null || typeof state !== "object" || !Array.isArray(all)) {
          throw Object.assign(new Error(), { name: "ResyncShapeError" });
        }
        // The ledger lands BEFORE the status: the render in which the match
        // first reads as started seeds the inner pad from `events` (see
        // `seededStarted`), so that render must already hold this read's
        // ledger. React batches the pair anyway; this order keeps it true
        // where nothing batches.
        setEvents(all);
        setLive(state);
        // Fix round 4 (item 7): the match has other players than this screen shows. The page loads them.
        if (rereadMoved({ home: homeId, away: awayId }, state)) reportPlayersChanged({ lost: false });
        setBehind(false);
        return { events: all, state };
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
    },
    [authed, fixture.id, homeId, awayId, reportPlayersChanged],
  );

  /** This page's ledger as the inner pad reads it. */
  const padRows = useCallback(
    (rows: readonly PadEventIn[]) => rows.map((e) => eventOutToEnvelope(fixture.id, { ...e, recorded_by: e.recorded_by ?? null })),
    [fixture.id],
  );

  /** Same seam and same reasoning as fixture-console.tsx's own
   *  `handlePadEvents` — see its comment. `<ScorePad/>`'s own pipeline
   *  stamps a client-fabricated id on every event it has not yet seen acked,
   *  and on every event acked WITHOUT an `event_id` (device-void-mine: an ack
   *  that names its row gets the server's id), so the raw event list this
   *  fires with is still deliberately unused; only a real `resync()` (the
   *  same one `send()` already trusts) is guaranteed to give this component
   *  the real id `lastVoidable` needs. A failed opportunistic resync is swallowed — with ONE exception:
   *  a dead link (G1 review round 1, owner-approved). The tab-return listener
   *  below is often the first request after the organiser revoked the link or
   *  it expired, and swallowing that left the scorer on live controls that
   *  could only fail, re-asking a dead link on every return. It lands on the
   *  same dead-link screen `send()` shows, and the listener stops (see there).
   *
   *  BOUNDED (G1): the only clear of `padSyncing` is this `finally`, and the
   *  tab-return listener below now fires this too. See
   *  `OPPORTUNISTIC_RESYNC_MS`. */
  const boundedRead = useCallback(() => {
    setPadSyncing(true);
    return resync({ timeoutMs: OPPORTUNISTIC_RESYNC_MS })
      .catch((err: unknown) => {
        const code = err instanceof ApiV1Error ? err.code : null;
        if (code !== null && ACCESS_ENDED_CODES.has(code)) setDead(code);
        // Fix round 4 (item 7): a mexicano's redraw gave the court a new match, and this link went with it.
        else if (code === FIXTURE_PLAYERS_CHANGED) reportPlayersChanged({ lost: false });
        // Null: the page has moved on to a screen that says it. Reading again would not change that.
        else throw err;
        return null;
      })
      .finally(() => setPadSyncing(false));
  }, [resync, reportPlayersChanged]);
  const refresh = useCallback(() => boundedRead().catch(() => null), [boundedRead]);
  const handlePadEvents = useCallback(() => void refresh(), [refresh]);

  /** Quick match plan 4, FR3 (T5 finding 1): the Not played screen's own re-read — its clock's tick, "Check again" and
   *  (FR4 m4) the tab return. `handlePadEvents`'s refresh (bounded, `padSyncing`, a dead link lands on the dead screen),
   *  ONE at a time: a tick, a tap or a return while a read is still out adds nothing, so a slow network cannot stack
   *  reads on the clock. */
  const recheckNotPlayed = useCallback(() => {
    if (recheckInFlight.current) return;
    recheckInFlight.current = true;
    void refresh().finally(() => {
      recheckInFlight.current = false;
    });
  }, [refresh]);

  /** Scorer sheets §4.5 — entering View-only while this screen is live, from
   *  either way in: this chrome's own `send()` refused, or the inner pad's
   *  (`onTerminalRefusal`, via the registry, for `transport.ts`'s
   *  CHROME_TERMINAL_CODES — whose one member is the carried-forward refusal).
   *
   *  A write was just refused because the result moved the competition on,
   *  and nothing told this chrome the match had even ended — that is how a
   *  write got tapped at all — so its header can still read "Live" over a
   *  stale score. View-only keeps the header as the FINAL scoreboard (§4.5.3),
   *  so it re-reads the server's settled state once, through
   *  `handlePadEvents`: bounded, and a dead link still lands on the dead
   *  screen. Stable for the life of the link, and above the `if (dead)`
   *  return (Rules of Hooks). */
  const enterCarriedForward = useCallback(() => {
    setViewOnly("carried_forward");
    handlePadEvents();
  }, [handlePadEvents]);

  /** W2c Task 15 (X-SR-7): this chrome's write was refused for the rules — read the rules that stand, move this chrome
   *  and the inner pad onto them, and say so. Best-effort: a failed read leaves the refusal line as the only word (the
   *  next write is refused again and asks again). */
  const followCorrection = useCallback(async () => {
    try {
      const read = await authed<FixtureRulesResult>(`/api/v1/fixtures/${fixture.id}/rules`);
      const version = rulesVersionOf(read.rules_version);
      if (version === undefined) return;
      // Through the pinned module's own schema, as the mount's cfg is (`resolveScorePadBootstrap`) and the pad's own reload is
      // (`use-pad-pipeline.ts`): GET /rules answers the raw stored cfg, and the inner pad's engine records read a parsed one. A cfg the
      // schema refuses, or a pin that does not resolve, is a failed read (the catch), BEFORE the version moves, so the next refusal
      // asks again. With no pad (no bootstrap, so no pin) nothing reads the cfg through a record: it is adopted as read.
      const cfg: unknown =
        scorePadV2 === null ? read.cfg : resolveModuleClient(sport.key, scorePadV2.moduleVersion).configSchema.parse(read.cfg);
      const formatLine = typeof read.format_line === "string" && read.format_line.length > 0 ? read.format_line : null;
      setRulesVersion((prev) => (prev === undefined || version > prev ? version : prev));
      setChromeRules({ cfg, rulesVersion: version, formatLine });
      onCorrected(version, formatLine);
      setChromeRulesShown(true);
    } catch {
      // Kept as is: the refusal line already says the entry was not recorded.
    }
  }, [authed, fixture.id, onCorrected, scorePadV2, sport.key]);

  /** W2c Task 15 — the inner pad reloaded the rules after its own tap was refused: this chrome's writes follow it,
   *  and the pad's own banner is the one that speaks (this chrome's would repeat it). */
  const handlePadRulesChanged = useCallback(
    (version: number, formatLine: string | null) => {
      setRulesVersion((prev) => (prev === undefined || version > prev ? version : prev));
      onCorrected(version, formatLine);
      setChromeRulesShown(false);
    },
    [onCorrected],
  );

  // `expectedSeq` (S2-7, TN-TS-1): the toss-then-Start sequence's second write names the seq its first one left, rather
  // than this render's `live.last_seq` (`runTossThenStart`). Every other caller omits it.
  const send = useCallback(
    async (type: string, payload: unknown, expectedSeq?: number): Promise<boolean> => {
      setError(null);
      setBusy(true);
      // One idempotency key per action: flaky venue Wi-Fi retries are safe —
      // the server replays the cached answer instead of double-writing.
      const idempotencyKey = crypto.randomUUID();
      let landed = false;
      try {
        for (let attempt = 0; ; attempt++) {
          try {
            await authed(`/api/v1/fixtures/${fixture.id}/events`, {
              method: "POST",
              json: {
                expected_seq: expectedSeq ?? live.last_seq,
                type,
                payload,
                idempotency_key: idempotencyKey,
                rules_version: rulesVersion,
                ...(homeId !== null && awayId !== null ? { sides: { home: homeId, away: awayId } } : {}),
              },
            });
            break;
          } catch (err) {
            // Network failure (offline) → retry same key with backoff.
            if (!(err instanceof ApiV1Error) && attempt < 3) {
              await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
              continue;
            }
            throw err;
          }
        }
        landed = true;
        // The inner pad did not write this, so it is given what was read. It kept the old score until its next look at the server otherwise, up to
        // 15 s after "Void my last entry". It adds the rows it has not, and drops none. A Start's re-read is what seeds it (`seededStarted`).
        const read = await resync();
        setPadSeed(padRows(read.events));
        return true;
      } catch (err) {
        // Saved but not read back, or sent with no answer: the ledger may be ahead of this screen (`catchUp`, below).
        if (landed || !(err instanceof ApiV1Error)) setBehind(true);
        if (err instanceof ApiV1Error && ACCESS_ENDED_CODES.has(err.code)) {
          setDead(err.code);
        } else if (err instanceof ApiV1Error && err.code === "RESULT_CARRIED_FORWARD") {
          // Scorer sheets §4.5 — the chrome's own write (Start, "Void my last
          // entry") refused because the result moved the competition on.
          enterCarriedForward();
        } else if (err instanceof ApiV1Error && err.code === "FIXTURE_RULES_CHANGED") {
          // W2c Task 15 (X-SR-7): the organiser corrected the format since this screen loaded. Nothing was written;
          // say so in the pad's own words, move onto the corrected rules, and re-read the match.
          setError(msg("scorepad.refusal.rulesChanged"));
          await followCorrection();
          await resync().catch(() => undefined);
        } else if (err instanceof ApiV1Error && err.code === FIXTURE_PLAYERS_CHANGED) {
          // Fix round 4 (item 7): nothing was written. The page loads the new names; what was refused decides what it says (`refusedEntry`).
          setError(msg("scorepad.refusal.playersChanged"));
          reportPlayersChanged(refusedEntry(type));
        } else if (err instanceof ApiV1Error && err.code === "SEQ_CONFLICT") {
          await resync().catch(() => undefined);
          setError(msg("device.seqConflict"));
        } else if (
          err instanceof ApiV1Error &&
          err.code === LOCKED_FIXTURE_REFUSAL_CODE &&
          // Quick match plan 4, T3 (stale screens): the match was decided, finished or marked Not played (the quick match
          // home's skip) since this screen loaded, so a stale Start or void is refused ALREADY_DECIDED. Re-read it: a
          // finished or Not played match then says why on View-only (`viewOnlyKey`), where the refusal's own "already has a
          // result" would be false. Any other status, or a failed re-read, falls through to the refusal's own words.
          LOCKED_FIXTURE_STATUSES.has((await resync().catch(() => null))?.state.status ?? "")
        ) {
          // View-only speaks: the re-read moved `live` onto the locked status, and no refusal line stands beside it.
        } else {
          // #427: an EngineError's message is the engine's own English and the
          // envelope carries it through ApiV1Error — localize by code first.
          setError(scoringErrorText(
            err instanceof ApiV1Error ? err.code : null,
            err instanceof Error ? err.message : null,
            msg,
            "device.failed",
            err instanceof ApiV1Error ? err.extra : null,
            // `locale` formats one refusal only — FORFEIT_REASON_WRONG_PHASE's list of admitted reasons — and that is a
            // refusal of `core.forfeit`, which this pad's TILES never send (design review M-8): it is organiser-only, the
            // pad's tile grid drops any tile dispatching it and no padSpec declares it (`scorepad/v3/__tests__/
            // authority-only-tiles.test.ts` pins all three). The ONE forfeit a scorer's pad does send is the ending of its
            // own side's disqualifying sanction (W2e D13, `ending-prompt.tsx`), and the server admits exactly that one
            // (`isOwnSanctionEnding`); a refusal of it carries no reason list either. Passed so the call reads as the
            // console's does.
            locale,
            // ALREADY_DECIDED names the control that scores again, and this pad's is not the console's (alreadyDecidedText).
            quickMatch ? "quickMatch" : "device",
          ));
        }
        return false;
      } finally {
        setBusy(false);
      }
    },
    [authed, fixture.id, live.last_seq, resync, padRows, enterCarriedForward, msg, locale, rulesVersion, followCorrection, quickMatch, homeId, awayId, reportPlayersChanged],
  );

  // G1 — this pad's own freshness floor (`useTabReturn`, whose doc carries the
  // reasoning: why not an interval, why BOTH events, why the visibility guard,
  // why the DOM guard has two clauses). A return costs two refreshes (four
  // requests here: each is `/state` plus the ledger).
  //
  // `handlePadEvents`, NEVER `resync` directly: it is the only path that raises
  // `padSyncing`, which greys Start and "Void my last entry" while the ledger
  // is half-refreshed. Bypassing it leaves Void live with a stale
  // `expected_seq` — a 409 SEQ_CONFLICT on what should be a clean undo — at the
  // moment the scorer is back at the pad, the most reachable moment there is.
  // It also clears the flag in a `finally` and is bounded
  // (`OPPORTUNISTIC_RESYNC_MS`), so a refresh that fails or never answers
  // cannot strand the scorer on dead controls.
  //
  // `!dead`: a dead link never answers again, so a dead pad stops listening —
  // the hook's cleanup removes both listeners the moment `dead` flips, and
  // nothing re-adds them. Without this, every later return would spend four
  // requests on a link that can only refuse them. Same truthiness as the
  // dead-screen `if (dead)` below, so "listening" and "live screen" agree.
  //
  // Identity: `resync` is keyed on `[authed, fixture.id]`, `authed` on
  // `[token]`, `refresh` on `[resync]`, `handlePadEvents` on `[refresh]` — all
  // stable for the life of the link, so this subscribes once (and once more each
  // time a quick match's Not played screen comes or goes, below).
  //
  // Quick match plan 4, FR3 (T5 finding 1, controller PO rec 2026-11-13): a guest's match marked Not played on the home.
  // Put back is the home's too, on any phone, and nothing tells this one — no event is written, so neither the stream
  // nor a tap can see it. So while this screen shows Not played it reads the match again: on a tab return, on
  // "Check again", and every `NOT_PLAYED_RECHECK_MS` while the tab is visible. The clock is this screen's alone (the live
  // pad's freshness stays the stream's and the tab return's, `useTabReturn`'s "not an interval"): an organiser's fixture,
  // a live screen, a dead link and a hidden tab arm none, and a read that finds the match put back ends it.
  //
  // FR4 m4: on that screen the tab return goes through `recheckNotPlayed` too, so a return while the clock's or Check
  // again's read is out adds no second one. FR4 m2: once `/state` says the league has finished (`notPlayedFinal`), no Put
  // back can come: the clock and the tab return stop, and the line drops its Put back hint. Check again stays, a tap and
  // not a poll: an Add a match on the home un-finishes the league, and the read that sees it brings both back.
  const notPlayed = quickMatch && live.status === "cancelled";
  const notPlayedFinal = notPlayed && live.quick_match_finished === true;
  useTabReturn(notPlayed ? recheckNotPlayed : handlePadEvents, !dead && !notPlayedFinal);
  useEffect(() => {
    if (!notPlayed || notPlayedFinal || dead) return;
    // No DOM, no clock: the same guard as `useTabReturn`'s (an effect never runs on the server; node vitest has none).
    if (typeof document === "undefined") return;
    let timer: ReturnType<typeof setInterval> | null = null;
    const arm = () => {
      if (timer === null && document.visibilityState === "visible") timer = setInterval(recheckNotPlayed, NOT_PLAYED_RECHECK_MS);
    };
    const disarm = () => {
      if (timer !== null) clearInterval(timer);
      timer = null;
    };
    // Hidden: stop. Shown again: re-arm (the tab return has already read it once).
    const onVisibility = () => (document.visibilityState === "visible" ? arm() : disarm());
    arm();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disarm();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [notPlayed, notPlayedFinal, dead, recheckNotPlayed]);

  // Owner ruling 17 (2026-09-06) — the SAME predicate fixture-console.tsx
  // shares (this file already imports plain types from there — `SportInfo`,
  // `LiveState` — so this follows suit rather than a second copy). Computed
  // above the `if (dead)` early return below: a hook cannot follow a
  // conditional return without breaking React's Rules of Hooks.
  const padSpecForMount = useMemo(
    () =>
      resolvePadSpecForMount(sport.key, scorePadV2?.moduleVersion ?? "", chromeRules?.cfg ?? scorePadV2?.resolvedConfig ?? sport.config),
    [scorePadV2, sport.key, sport.config, chromeRules],
  );

  // STABLE IDENTITY, and the whole point of the memo (2026-09-22). This object
  // is forwarded to `usePadPipeline` -> `useFixtureStream`, where `auth` is a
  // DEPENDENCY of the subscribe effect (`use-fixture-stream.ts`). A fresh
  // literal here therefore tore the realtime channel down and re-handshook it
  // on EVERY render of this component — and this component re-renders on every
  // `setBusy`, every resync, every local state change, which is to say
  // constantly while someone is scoring.
  //
  // Measured both ways against a real prod build and a real Supabase project
  // (`device-links.spec.ts`, then titled "reaches its own inner pad faster
  // than the poll" — now "a second writer's event reaches a device link's
  // inner pad, mounted after Start, faster than the poll" since the pad mounts
  // only after Start; E2E_REQUIRE_REALTIME=1). With the memo: the socket joins
  // and the event paints on the inner pad well inside POLL_MS. Revert this one
  // line to a fresh literal and the same test reds with "never moved off
  // \"0\" at all" — the teardown/re-handshake also restarts the polling
  // interval on every render, so while the component is re-rendering NEITHER
  // transport ever delivers. `use-fixture-stream.ts` already
  // reads `sinceSeq`/`onEvents`/`writeInFlight` through refs for exactly this
  // reason, and its comment says so; the identity hazard was re-introduced
  // from the CALLER, which is why nothing in that file could see it.
  //
  // `token` is the only field, so this is stable for the life of the link.
  const padAuth = useMemo(() => ({ kind: "device_link" as const, token }), [token]);
  // Task 10b: the entries the ledger read says this link may void besides its own, for the inner pad's ledger and ribbon.
  const screenEntryIds = useMemo(() => new Set(events.filter((e) => e.screen_entry_voidable).map((e) => e.id)), [events]);
  // The phone pad (spec 2026-12-21): a sport with a phone board has one full-screen layout on a phone, from Start to the result.
  const phoneMode = usePhonePad();
  // A link opens on the pad once its match is under way, as it always has.
  const [opensOnPad] = useState(initialState.status !== "scheduled");
  const pad = usePadPlace(opensOnPad ? "pad" : "start");
  const phoneSport = useMemo(() => scorePadV2 !== null && hasPhoneBoard(sport.key), [scorePadV2, sport.key]);
  const rememberedHere = useRememberedEntries(phoneSport && scorePadV2 !== null ? ownEntriesKey(fixture.id, scorePadV2.identity) : null);
  /** For a Start pressed on the phone frame while this screen is `behind`. */
  const readAgain: CatchUp = {
    read: async () => {
      setError(null);
      const read = await boundedRead();
      return read === null || read.state.status !== "scheduled" ? null : { state: read.state.state, seq: read.state.last_seq };
    },
    failed: () => setError(msg("device.failed")),
  };
  // S2-7 (TN-TS-1): a tennis Start asks "Who serves first?" and sends the toss first (`runTossThenStart`). A quick match's
  // cricket Start asks the toss too (decision log 2026-11-13; skins/cricket-start-toss.ts says why at Start), and a quick
  // match's carrom Start asks who breaks first (whole review m6; skins/carrom-start-toss.ts).
  const start = useStartWithToss({
    sportKey: sport.key,
    state: live.state,
    onStart: (seq) => send("core.start", {}, seq),
    onTossThenStart: (toss) => runTossThenStart(live.last_seq, toss, send),
    // Phone mode asks the toss on any cricket link, where it can be skipped (spec 2026-12-21, section 7).
    cricketToss: phoneSport && phoneMode === "phone",
    catchUp: behind && phoneSport && phoneMode === "phone" ? readAgain : null,
    quickMatchToss: quickMatch,
  });

  useEnterOnStart(live.status !== "scheduled", phoneSport && phoneMode === "phone" && pad.place === "start", pad.toPad);
  // Between the start screen and the pad the button that was tapped is gone, and the focus would start again at the top of the page. The
  // frame keeps it, as the match page's does. What a page that loads comes up with is no step: neither the width nor the address was
  // known on the server.
  const frameRef = useRef<HTMLDivElement>(null);
  const screen = phoneMode !== "phone" ? null : live.status === "scheduled" || pad.place === "start" ? "start" : "pad";
  const lastScreen = useRef(screen);
  useEffect(() => {
    const from = lastScreen.current;
    lastScreen.current = screen;
    const frame = frameRef.current;
    if (from === null || from === screen || frame === null) return;
    if (!frame.contains(frame.ownerDocument.activeElement)) frame.focus({ preventScroll: true });
  }, [screen]);

  // Doc 13 §7: the pad's dead-end when the link dies mid-day.
  if (dead) {
    return (
      <div data-testid="scan-dead-link" className="flex min-h-[60vh] flex-col items-center justify-center text-center">
        <p className="text-4xl">⏱️</p>
        <h1 className="mt-3 text-lg font-semibold text-slate-100">{msg(deadLinkKey(dead))}</h1>
        <p className="mt-2 text-sm text-slate-400">{msg(askFreshLinkKey(quickMatch, tvScan))}</p>
        <EntriesStillHere fixtureId={fixture.id} one={msg("device.dead.waiting.one")} other={msg("device.dead.waiting.other")} />
      </div>
    );
  }

  const summary = live.summary as { headline?: string } | null;
  const decided = live.outcome !== null;
  const started = live.status !== "scheduled";
  // P8, for EVERY way into "started" (Task 6 review I1). The inner pad mounts
  // only once the match is started (Confirm, §4.5.1), and its stream does not
  // read on mount, so it must mount on the ledger of the read that FIRST saw
  // the match started — never the page's pre-start bootstrap, or its first tap
  // goes out at a stale seq for up to POLL_MS. That read may be this phone's
  // own Start, a Start refused SEQ_CONFLICT because another device got there
  // first, a tab return after another device started, or a second tap after a
  // Start whose re-read failed: all of them go through `resync`, which lands
  // `events` with `live`. Adjusted during render ("adjusting state when a prop
  // changes"), so no frame mounts the pad on the old seed.
  if (started !== seededStarted) {
    setSeededStarted(started);
    if (started) {
      setPadSeed(padRows(events));
    }
  }
  if (decided !== seenDecided) {
    setSeenDecided(decided);
    if (!decided) {
      setPadSeed(padRows(events));
    }
  }
  // FR3: a Put back, seen by a re-read. A cancelled match counts as started, so `seededStarted` never moved across the
  // skip and the inner pad would remount on the seed of its FIRST Start (T3 review m5b): put back live, it mounts on this
  // read's ledger instead (the stored score; its first tap at the right seq). And a page that opened on Not played handed
  // `viewOnly` its "cancelled": it is the status's reason, so it goes with the status, or View-only would never lift.
  if (notPlayed !== seenNotPlayed) {
    setSeenNotPlayed(notPlayed);
    if (!notPlayed) {
      if (viewOnly === "cancelled") setViewOnly(null);
      if (started) {
        setPadSeed(padRows(events));
      }
    }
  }
  const scoring = live.status !== "finalized" && live.status !== "cancelled";
  const inPlay = live.status === "in_play";
  // Scorer sheets §4.5.3 — View-only is "final scoreboard, no controls": the
  // header stays, every control and the inner pad go. A match finalised or
  // cancelled while this screen is up (seen by any re-read) lands here too,
  // with its own words — not a screen that silently lost its controls. A
  // terminal status outranks a carried-forward refusal, the same order as the
  // scan page's `scanScreen`.
  const shownViewOnly: ViewOnlyReason | null =
    live.status === "finalized" ? "finalized" : live.status === "cancelled" ? "cancelled" : viewOnly;
  const canAct = shownViewOnly === null;
  const confirming = canAct && live.status === "scheduled" && !!home && !!away;

  // W7a app PR B Task 10 (RB7-S1, T2, T5): the device link scores a timed americano/mexicano court too, so it offers "Call time" by the
  // console's own predicate (`timeCallOffer`) over the cfg the pad folds under. This page has no panel bar, so the row sits under the pad.
  let timeOffer: TimeCallOffer | null = null;
  if (scorePadV2 && canAct && scoring && home && away) {
    let timeModule: ReturnType<typeof resolveModuleClient> | null = null;
    try {
      timeModule = resolveModuleClient(sport.key, scorePadV2.moduleVersion);
    } catch {
      timeModule = null;
    }
    timeOffer = timeCallOffer({
      module: timeModule,
      cfg: chromeRules?.cfg ?? scorePadV2.resolvedConfig,
      stageKind: scorePadV2.stageKind,
      status: live.status,
      decided,
      state: live.state,
    });
  }

  // Undo (doc 13 §7): the newest un-voided entry this link may void: one it recorded, or one the ledger read marks for it
  // (task 10b: a quick match's guest and what a court screen's scan recorded). The server's word, never derived here.
  const newestVoidable = (rows: readonly PadEventIn[]) =>
    [...rows]
      .reverse()
      .find(
        (e) =>
          (e.device_link_id === deviceLinkId || e.screen_entry_voidable === true) &&
          e.type !== "core.void" &&
          !rows.some((v) => v.voids_event_id === e.id),
      );
  const lastVoidable = newestVoidable(events);
  const voidNewest = async () => {
    setError(null);
    setBusy(true);
    const sent = await sendWaitingFirst(() => authed<PadEventIn[]>(`/api/v1/fixtures/${fixture.id}/events?since_seq=${live.last_seq}`)).catch(() => "not sent" as const);
    // On a phone, and once the match is over, a line by the button names the entry. When more has gone it is another one: that is shown before it goes.
    const ready = typeof sent !== "string" && (sent.length === 0 || !(inFrame || decided));
    const target = ready ? newestVoidable([...events, ...sent]) : undefined;
    if (ready && target !== undefined) return void (await send("core.void", { event_id: target.id }, live.last_seq + sent.length));
    await refresh();
    if (!ready) setError(msg(sent === "moved" ? "device.seqConflict" : "device.failed"));
    setBusy(false);
  };
  const voidsScreenEntry = lastVoidable?.screen_entry_voidable === true;
  const padLine = (id: string) =>
    home && away
      ? ledgerLine(events.map(rowOf), id, {
          sportKey: sport.key, home, away, state: live.state, cfg: chromeRules?.cfg ?? scorePadV2?.resolvedConfig ?? sport.config, plural: msgPlural,
          t: (key, vars) => msg(key as MessageKey, vars),
        })
      : null;
  // A finished match mounts no sport pad, so there is no activity list to read the entry off, and the button's `title` cannot be
  // hovered on a phone: say which entry the undo takes back. In play the list below says it.
  const voidWhich = decided && lastVoidable ? msg("device.undoWhich", { seq: lastVoidable.seq, entry: entryWords(lastVoidable, home, away, msg, padLine) }) : null;
  // "Open in app" (task 12): this same link, opened in the Android app. The href is this page's own credential, so it is only ever
  // the row's anchor (`ph-no-capture`, spec 2026-11-25 §5.5). Null on the server; the row draws nothing before hydration either way.
  const origin = clientOrigin();

  // The phone's full-screen frame, from Start to the result. Not for a court screen's scan once the match is decided: that link dies
  // with the result, so there is no Undo to keep a pad for.
  // Nor once the pad has crashed: the frame's bar went with it, so today's page is back, with the way to reload in it.
  const framed = phoneSport && canAct && scoring && home !== null && away !== null && !(tvScan && decided) && !padCrashed;
  const inFrame = framed && phoneMode === "phone";
  const over = decided || live.status === "abandoned";
  const atStart = inFrame && (!started || pad.place === "start");
  // The server cannot know the width, so a phone gets today's page first. It is kept out of sight until the width is known.
  const sizing = framed && phoneMode === "unknown";

  // What both layouts show, each in its own place. Nothing here is on screen twice.
  const rulesBanner = chromeRules !== null && chromeRulesShown && (
    <RulesChangedBanner formatLine={chromeRules.formatLine} onDismiss={() => setChromeRulesShown(false)} />
  );
  // Not once the link can neither score nor correct: view-only, or a screen's scan on a decided match (it dies with the result).
  // `orScan` off: the phone holding this pad is the phone that would scan.
  const openInApp = canAct && !(tvScan && decided) && appCanScoreStage(stageKind) && (
    <OpenInAppRow href={origin === null ? null : scoreAppLink(origin, token)} orScan={false} />
  );
  const timeCall = timeOffer !== null && home && away && (
    <TimeCallControl
      offer={timeOffer}
      homeName={entrantDisplayName(home)}
      awayName={entrantDisplayName(away)}
      roundMinutes={roundMinutes}
      busy={busy || padSyncing}
      onCall={() => send(TIME_CALLED_EVENT, {})}
    />
  );
  // The entry's name alone is in the `title`: analytics is sent the attributes of a button that is pressed, and the rest of it names a player. The line
  // under it has the rest, and `ph-no-capture` keeps that out of a replay.
  const voidLast = (className: string) =>
    lastVoidable && (
      <button
        type="button"
        data-testid="device-void-mine"
        disabled={busy || padSyncing}
        onClick={() => void voidNewest()}
        className={className}
        title={msg("score.voidLastTitle", { type: describeEvent(lastVoidable.type, lastVoidable.payload, {}, msg).label, seq: lastVoidable.seq })}
      >
        <span aria-hidden className="text-base leading-none">⟲</span>
        {msg(voidsScreenEntry ? "device.undoScreen" : "device.undoMine")}
      </button>
    );
  /** On the phone pad, under the place. The code is the one on the printed sheet, which a quick match has none of. */
  const phoneFacts = (day: boolean) =>
    matchFacts(
      [
        ["device.scan.court", fixture.court_label],
        ["device.scan.time", fixture.scheduled_label],
        ["device.scan.match", quickMatch ? null : fixture.match_ref],
      ],
      rulesLine,
      msg,
      day,
    );
  /** On a wide screen, on the card before the Start. */
  const wideFacts = (label: string, ink: string) => (
    <dl className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
      {fixture.court_label && (
        <>
          <dt className={label}>{msg("device.scan.court")}</dt>
          <dd className={`min-w-0 truncate ${ink}`}>{fixture.court_label}</dd>
        </>
      )}
      {fixture.scheduled_label && (
        <>
          <dt className={label}>{msg("device.scan.time")}</dt>
          <dd className={`min-w-0 truncate ${ink}`}>{fixture.scheduled_label}</dd>
        </>
      )}
      <dt className={label}>{msg("device.scan.match")}</dt>
      {/* The board's code ("GF·1") is what the umpire checks against
          the printed sheet, so it never shrinks and the division before
          it truncates. As one truncating line the code was the first
          thing cut at 320 ("Scan Cup … Open Ch…", review round 3).
          `whitespace-pre` keeps the code's leading space, which a flex
          item would otherwise drop. */}
      <dd className={`flex min-w-0 ${ink}`}>
        <span className="min-w-0 truncate">{fixture.division_name}</span>
        {fixture.match_ref ? (
          <span data-testid="scan-confirm-match-code" className="shrink-0 whitespace-pre">
            {` · ${fixture.match_ref}`}
          </span>
        ) : null}
      </dd>
    </dl>
  );

  // The phone frame's own parts. The pad's Undo takes back what this scorer recorded on this phone. It never takes back the Start, and
  // it does not know what the same link recorded on another phone, so those two are offered above its activity, by name.
  const padUndoes = started && lastVoidable !== undefined && isVoidableEntry(rowOf(lastVoidable), events.map(rowOf)) && (voidsScreenEntry || rememberedHere.includes(lastVoidable.id));
  const phoneVoid = (className: string) =>
    lastVoidable &&
    !padUndoes && (
      <div className="flex min-w-0 flex-col gap-1">
        {voidLast(`flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border-2 px-4 text-sm font-semibold transition-colors disabled:opacity-50 ${className}`)}
        <p data-testid="device-void-which" className="ph-no-capture break-words text-sm">
          {msg("device.undoWhich", { seq: lastVoidable.seq, entry: entryWords(lastVoidable, home, away, msg, padLine) })}
        </p>
      </div>
    );
  const phoneNotice =
    error !== null || rulesBanner !== false ? (
      <div className="flex flex-col gap-2">
        {rulesBanner}
        {error !== null && (
          <p role="alert" className="break-words rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            {error}
          </p>
        )}
      </div>
    ) : null;
  const sideNames = home && away ? { [home.id]: entrantDisplayName(home), [away.id]: entrantDisplayName(away) } : {};
  /** Before the match starts, and where the pad's Back leads after that. A scoring link has nothing behind it but a quick match's page. */
  const startScreen = (unsent: string | null) => (
    <PhoneStart
      onBack={quickMatchExit}
      stage={!started ? "before" : over ? "over" : "live"}
      result={over ? (outcomeText(msg, live.outcome, sideNames, stageKind) ?? scoreStatusLabel(msg, live.status)) : null}
      onEnter={pad.toPad}
      unsent={unsent}
      sportKey={sport.key}
      place={fixture.place ?? []}
      card={
        <div className="flex min-w-0 flex-col gap-4">
          {phoneFacts(false)}
          {!started && <p className="pad-ink-80 text-sm">{msg("device.scan.confirmHint")}</p>}
          {!started && phoneVoid("border-amber-500/40 bg-amber-500/10 text-amber-300 active:bg-amber-500/20")}
          {fixture.public_href && (
            // A tab of its own, and no referrer: this page's address holds the link's secret.
            <a href={fixture.public_href} target="_blank" rel="noopener noreferrer" data-role="phone-public-page" className="inline-flex min-h-11 items-center self-start text-base text-phone-ink-2 underline underline-offset-4">
              {msg("news.viewPublic")}
            </a>
          )}
          {openInApp}
        </div>
      }
      notice={phoneNotice}
      home={{ id: home!.id, name: entrantDisplayName(home!) }}
      away={{ id: away!.id, name: entrantDisplayName(away!) }}
      plates={phoneStartPlates(sport.key, { state: live.state, cfg: chromeRules?.cfg ?? scorePadV2?.resolvedConfig ?? sport.config }, msg)}
      start={start}
      busy={busy || padSyncing}
      msg={msg}
    />
  );

  return (
    <div ref={frameRef} {...(inFrame ? { tabIndex: -1 } : {})} className={`space-y-4${sizing ? " max-md:invisible" : ""}${inFrame ? " outline-none" : ""}`}>
      {inFrame && !started && startScreen(null)}
      {/* LED-scoreboard header: the one glowing thing on the dark court.
          Accent keel + org logo carry the club branding (--ps-* chain). */}
      {!inFrame && <header className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900 shadow-[0_0_40px_-12px_rgba(16,185,129,0.25)]">
        <div aria-hidden className="h-0.5 bg-accent" />
        <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-2">
          <p className="flex min-w-0 items-center gap-2 truncate text-[11px] uppercase tracking-widest text-slate-400">
            {logo && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={logo} alt="" className="h-5 w-5 shrink-0 rounded bg-white/10 object-cover" />
            )}
            {/* The round is the part a scorer checks against the sheet, so it
                never shrinks; the division (and court) give way to it. As one
                truncating span, the round was the first thing cut at 320
                ("SCAN CUP … · FI…"). Never shrinking alone then CLIPPED the
                longest board labels at 320 with no ellipsis (fr "Grande
                finale (revanche)" beside a logo, review round 2), so below
                md the line wraps: the round moves down as one unit when it
                does not fit beside the division, and a label longer than a
                whole line wraps inside itself (`max-w-full` caps it at the
                line).

                SEPARATORS never lead a line. CSS cannot tell which item a wrap
                put first, so below md EVERY item — the division included —
                carries its separator in front, `SCOREBUG_SEP`'s fixed w-4; the
                row hangs exactly that far left of the clipping box (`-ml-4`),
                so the first item on EVERY line has its separator in the
                clipped gutter while an item mid-line shows its own. The two
                widths must match (a unit test pins it). The whole trick is
                `max-md:` (review round 3): ≥md the row never wraps, the
                division shows no separator (`md:hidden`) and every other one
                is its natural " · " — a fixed box at every width made each
                one wider — so from 768 up the line is exactly the one before
                the wrap work (AGENTS.md: at 768 and above nothing changes).

                Below md the round is a FLEX item — its separator, then the
                label as its own box. As plain inline text, a label that wraps inside
                itself started its second line at the item's left edge, which
                is in the clipped gutter: fr "Grande finale (revanche)" lost
                the "(r" of its second line. In its own box the label's every
                line starts after the separator.

                Once the label wraps, its WIDEST WORD is its min-content
                width — and beside a wide status at 320 with a logo (es "POR
                INCOMPARECENCIA") that word can be wider than all the room
                the line has: "PERDEDORES" painted "PERDEDOR" (review round
                3). So below md the label may shrink below that word and
                break inside it (`min-w-0`, `wrap-anywhere`) rather than
                clip. */}
            <span data-testid="scan-scorebug-clip" className="min-w-0 max-md:overflow-hidden">
              <span data-testid="scan-scorebug-line" className="flex items-baseline max-md:-ml-4 max-md:flex-wrap">
                <span className="flex min-w-0">
                  <span aria-hidden data-scorebug-sep="" className={`md:hidden ${SCOREBUG_SEP}`}>
                    {" · "}
                  </span>
                  <span data-testid="scan-scorebug-division" className="min-w-0 truncate">
                    {fixture.division_name}
                  </span>
                </span>
                <span
                  data-testid="scan-scorebug-round"
                  className="shrink-0 max-md:flex max-md:max-w-full max-md:items-baseline"
                >
                  <span data-scorebug-sep="" className={SCOREBUG_SEP}>
                    {" · "}
                  </span>
                  <span
                    data-testid="scan-scorebug-round-label"
                    className="whitespace-pre max-md:min-w-0 max-md:whitespace-normal max-md:wrap-anywhere"
                  >
                    {fixture.round_label ?? msg("schedule.round", { n: fixture.round_no })}
                  </span>
                </span>
                {fixture.court_label ? (
                  <span className="min-w-0 truncate">
                    <span data-scorebug-sep="" className={SCOREBUG_SEP}>
                      {" · "}
                    </span>
                    {fixture.court_label}
                  </span>
                ) : null}
              </span>
            </span>
          </p>
          {inPlay ? (
            <span className="flex shrink-0 items-center gap-1.5 text-[11px] font-semibold uppercase tracking-widest text-emerald-400">
              <span className="animate-live-pulse h-1.5 w-1.5 rounded-full bg-emerald-400" />
              {msg("device.live")}
            </span>
          ) : (
            <span data-testid="scan-status" className="shrink-0 text-[11px] uppercase tracking-widest text-slate-400">
              {/* FR3 (T5 finding 2): a guest's cancelled match is the home's Not played, in the home's own word. */}
              {notPlayed ? msg("quickMatch.home.notPlayed") : scoreStatusLabel(msg, live.status)}
            </span>
          )}
        </div>
        <div className="px-3 py-4 text-center sm:px-4 sm:py-5">
          <p className="flex items-baseline justify-center gap-3 text-sm font-medium text-slate-200">
            {/* R7/C5 (D-6) — people for an individual or pair entrant; a
                team keeps its snapshotted name. Same resolution the console
                uses, never a second one (lib/entrant-name.ts). */}
            <span className="max-w-[40%] truncate">
              {home ? entrantDisplayName(home) : msg("schedule.tbd")}
            </span>
            <span className="text-[10px] uppercase tracking-widest text-slate-400">{msg("schedule.vs")}</span>
            <span className="max-w-[40%] truncate">
              {away ? entrantDisplayName(away) : msg("schedule.tbd")}
            </span>
          </p>
          {/* Fluid LED numerals: clamp to the phone's width so set-score
              headlines like "1 — 0 · 21-18 (16-12)" never wrap mid-number —
              a group that fits a 320px line is one unbreakable run, as it
              always was; a longer one (a decided cricket match, "10/0 (1) —
              9/0 (1)", ran off a phone's card: sign-off qmc14a) is one run
              per side (`headlineRuns`), so a line breaks only between groups
              or between that group's two sides. */}
          <p
            data-testid="scan-headline"
            className="mt-2 font-mono text-[clamp(1.5rem,8.5vw,3rem)] font-bold leading-tight tabular-nums tracking-tight text-emerald-300 [text-shadow:0_0_24px_rgba(52,211,153,0.35)]"
          >
            {headlineRuns(summary?.headline ?? "0 — 0").map((runs, i, all) => (
              <span key={i} className="inline-block">
                {runs.map((run, j) => (
                  <Fragment key={j}>
                    {j > 0 ? " " : null}
                    <span className="inline-block whitespace-nowrap">
                      {run}
                      {j === runs.length - 1 && i < all.length - 1 && <span className="mx-2 text-slate-400">·</span>}
                    </span>
                  </Fragment>
                ))}
              </span>
            ))}
          </p>
        </div>
        <p className="border-t border-slate-800 px-4 py-2 text-center text-[10px] uppercase tracking-widest text-slate-400">
          {/* The sport's official in the viewer's language (Task 3's
              `officialLabelKey`), never the engine's English `scorerLabel`. */}
          {msg("device.courtsideFooter", { scorer: msg(officialLabelKey(sport.key)).toLowerCase() })}
        </p>
      </header>}

      {!inFrame && openInApp}

      {/* This same link at its phone pad, in a new tab. The row hides where the link in it does, or its gap would stay. */}
      {framed && !inFrame && (
        <div className="flex justify-end max-md:hidden pointer-coarse:hidden">
          <PhoneViewLink place={started ? "pad" : "start"} onDark />
        </div>
      )}

      {shownViewOnly !== null && (
        <p
          data-testid="scan-view-only"
          role="status"
          className="rounded-md border border-slate-700 bg-slate-900 px-3 py-3 text-center text-sm text-slate-200"
        >
          {/* FR4 m2: a finished league's Not played match says only that: no Put back can come. */}
          {msg(notPlayedFinal && shownViewOnly === "cancelled" ? "device.quickMatch.notPlayedFinal" : viewOnlyKey(shownViewOnly, quickMatch))}
        </p>
      )}

      {/* FR3: the Not played screen's "Check again" — the same read its clock makes, now; greyed while one is out. */}
      {notPlayed && (
        <button
          type="button"
          data-testid="scan-check-again"
          disabled={padSyncing}
          onClick={recheckNotPlayed}
          className="flex h-12 w-full items-center justify-center rounded-full border border-slate-700 bg-slate-900 px-6 text-sm font-semibold text-slate-200 transition hover:border-slate-500 active:scale-[0.98] disabled:opacity-50"
        >
          {msg("device.quickMatch.checkAgain")}
        </button>
      )}

      {!inFrame && error && (
        <p className="rounded-md border border-red-900/50 bg-red-950/60 px-3 py-2 text-sm text-red-300">
          {error}
        </p>
      )}

      {/* Scorer sheets §4.5.1 — Confirm: a scan of a match not yet started
          shows WHICH match before anything can be scored, so an umpire at the
          wrong court finds out before the first tap. Start lives here, and
          the inner pad mounts only once the match is started. */}
      {!inFrame && confirming && (
        <section data-testid="scan-confirm" className="rounded-2xl border border-slate-800 bg-slate-900 p-4">
          <h2 className="text-sm font-semibold text-slate-100">{msg("device.scan.confirmTitle")}</h2>
          {wideFacts("text-slate-400", "text-slate-100")}
          <p className="mt-3 break-words text-base font-semibold text-slate-100">
            {entrantDisplayName(home!)}{" "}
            <span className="text-[10px] uppercase tracking-widest text-slate-400">{msg("schedule.vs")}</span>{" "}
            {entrantDisplayName(away!)}
          </p>
          <p className="mt-2 text-xs text-slate-400">{msg("device.scan.confirmHint")}</p>
          {/* W2c Task 15 fix round 1 (I-1): a correction before kickoff refuses this Start too, and its refusal line
           *  asks the scorer to check the format — which this card does not otherwise show. The same banner as the
           *  started pad's, above the Start it asks them to retake; once the match starts it moves with the pad. */}
          {rulesBanner && <div className="mt-3">{rulesBanner}</div>}
          {/* S2-7 (TN-TS-1): a tennis Start asks "Who serves first?" in place of the button, then sends the toss first. */}
          {start.asking ? (
            <div className="mt-4">
              <StartTossQuestion
                home={{ id: home!.id, name: entrantDisplayName(home!) }}
                away={{ id: away!.id, name: entrantDisplayName(away!) }}
                msg={msg}
                start={start}
              />
            </div>
          ) : (
            <button
              type="button"
              data-testid="score-start-match"
              disabled={busy || padSyncing}
              onClick={start.press}
              className="btn btn-primary mt-4 h-12 w-full text-base"
            >
              {msg("score.startMatch")}
            </button>
          )}
        </section>
      )}

      {/* A screen's scan dies with the result (task 10 re-review): once decided its undo could only meet the dead link. */}
      {!inFrame && canAct && scoring && home && away && lastVoidable && !(tvScan && decided) && (
        <div className="flex flex-wrap gap-2">
          {voidLast("flex h-12 items-center justify-center gap-2 rounded-full border border-amber-500/30 bg-amber-500/10 px-6 text-sm font-semibold text-amber-300 transition hover:border-amber-400/60 hover:bg-amber-500/20 active:scale-[0.98] disabled:opacity-50")}
          {voidWhich !== null && (
            <p data-testid="device-void-which" className="ph-no-capture w-full break-words text-sm text-slate-400">
              {voidWhich}
            </p>
          )}
        </div>
      )}

      {/* Sport pad — S13/#422: the v2 registry, unconditionally (the flag and
          the seven v1 pads it used to choose between are gone). `scorePadV2`
          stays a null-guard, not a flag check: it is null only when
          server-side bootstrap resolution failed, in which case there is no
          v1 chain left to fall back to and the section renders nothing.
          Owner ruling 17 (2026-09-06) — `shouldMountPad(...)` (was the
          narrower `!decided`): a decided fixture keeps the pad mounted iff
          its own `padSpec(cfg)` declares a post-phase panel, the same
          predicate `fixture-console.tsx` shares. */}
      {canAct && started && scorePadV2 && scoring && shouldMountPad({ decided, padSpec: padSpecForMount, keepOnPhone: inFrame }) && home && away && (
        // In the phone frame the section draws nothing of its own. It stays, with the pad at its one place in it, so going from one
        // layout to the other keeps the pad and its queue.
        <section className={inFrame ? "contents" : "card p-4"}>
          {/* W2c Task 15: this chrome's own write was refused for a correction — the same banner the pad shows for its
           *  taps, above the pad. Once the pad reloads on its own, its banner speaks instead. */}
          {!inFrame && rulesBanner && <div className="mb-3">{rulesBanner}</div>}
          <ScoringErrorBoundary onCrash={() => setPadCrashed(true)}>
            <ScorePad
              fixtureId={fixture.id}
              divisionId={scorePadV2.divisionId}
              sportKey={sport.key}
              moduleVersion={scorePadV2.moduleVersion}
              resolvedConfig={chromeRules?.cfg ?? scorePadV2.resolvedConfig}
              home={home}
              away={away}
              initialEvents={padSeed}
              auth={padAuth}
              identity={scorePadV2.identity}
              entitlements={scorePadV2.entitlements}
              stageKind={scorePadV2.stageKind}
              // W2c Task 15: the rules this chrome reloaded, when it did; else what the page loaded the pad with.
              rulesVersion={chromeRules?.rulesVersion ?? scorePadV2.rulesVersion}
              onRulesChanged={handlePadRulesChanged}
              // A device link is never an organiser: settle and abandon are refused to it, and so is a forfeit — except the
              // ending of its OWN side's disqualifying sanction, directly after it (W2e D13), which the pad's ending prompt
              // offers it when the server's own predicate (`scorerMayForfeit`) says it may (X-ST-2, D-O1).
              canOrganise={false}
              // Quick match (decision log 2026-11-13): the guest's pad scores a capped sport (cricket) up to its ceiling.
              quickMatch={quickMatch}
              // Hall TV task 10 re-review: a court screen's scan records no ending and asks no withdrawal preview.
              screenScan={tvScan}
              screenEntryIds={screenEntryIds}
              reportedSpan={live.reported_span}
              onEvents={handlePadEvents}
              onTerminalRefusal={enterCarriedForward}
              phone={
                framed
                  ? {
                      open: !atStart,
                      onBack: pad.toStart,
                      picks: start.picks,
                      closed: atStart ? startScreen : undefined,
                      details: (
                        <div className="flex min-w-0 flex-col gap-3 text-slate-700">
                          {phoneNotice}
                          <div className="flex min-w-0 flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
                            {matchPlace(fixture.place ?? [], true)}
                            {phoneFacts(true)}
                          </div>
                          {timeCall}
                          {openInApp}
                        </div>
                      ),
                      // The notice here too: it is where a refused take-back says so.
                      activityTop: (
                        <div className="flex min-w-0 flex-col gap-3 text-slate-700 empty:hidden">
                          {phoneNotice}
                          {phoneVoid("border-amber-300 bg-amber-50 text-amber-900 active:bg-amber-100")}
                        </div>
                      ),
                    }
                  : undefined
              }
            />
          </ScoringErrorBoundary>
        </section>
      )}

      {!inFrame && timeCall && (
        <section className="card p-4" data-role="device-time-call">
          {timeCall}
        </section>
      )}

      {!inFrame && canAct && decided && scoring && (
        <p className="rounded-md border border-emerald-900/50 bg-emerald-950/60 px-3 py-2 text-sm text-emerald-300">
          {msg(decidedKey(quickMatch, tvScan, voidsScreenEntry))}
        </p>
      )}
    </div>
  );
}
