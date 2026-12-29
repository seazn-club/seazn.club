"use client";
// The camera card on the quick match page (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md, layout option B): one
// card from the first look at streaming to the replay. A guest sees their match with the score on it, scans one code with the phone that
// films, goes live, and everyone with the link watches here.
//
// WHICH STEP is `streamCardView`'s (lib/quick-match-stream-view.ts); the doors and the read loop are `quick-match-stream-client.ts`'s; the
// player is the public match page's own (`SeaznVideoIsland`), reading this quick match's route on its own schedule. This file asks, draws
// and moves the focus.
//
//   - WHO ASKS HOW OFTEN. `control` is true once this person opened the set-up or tapped Go live or Stop, and on any page of the tab that
//     started the stream on air: they ask at the organiser panel's rate. A page that only watches asks a third as often. A page with nothing to wait for asks nothing.
//   - ONE REQUEST NEVER HOLDS BACK ANOTHER'S BUTTON. Go live and Stop each send one at a time, however fast the taps, and are free again when
//     that one is answered or given up (15 s). The read after it holds nothing.
//   - THE CARD MOVES above the match while a stream is live (`first`). On this person's own tap it moves at once; for anyone else, and when
//     the time runs out, it waits until the page has been left alone (`whenQuiet`). It is one node placed by `order` (home.tsx lays out the
//     column), so the player is never rebuilt by a move.
//   - THE FOCUS goes to the step's heading on a step change, for the person in control and only from inside the card or from nowhere: it is
//     never taken from the Score button. Wherever it stays, the status line says the new step instead.
//   - FOLDED AWAY, the card is one row and nothing else: no player runs, nothing is asked for it. The choice is this device's, for this quick
//     match. A card with nothing to play starts folded; one with a replay starts open. The choice is read after the first paint, which is the
//     server's, so a card whose choice is the other one changes a moment later. Only what is under it moves then: on a phone the match and Score are above the card in every step that folds, on a computer they are beside it.
//
// Two credentials pass through and neither is painted: `base` holds the home token (the quick match's scoring credential, O3) and goes to
// `fetch` and the player only; the QR's text is a live camera credential, on screen as the code itself and in the app link, both
// `ph-no-capture` (scrub-secret-painters.test.ts). So is what holds the watch link, which people pass on to those they choose: "Share video"
// and "Report this video".
import { ChevronDown, X } from "lucide-react";
import { useCallback, useEffect, useId, useMemo, useReducer, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import type { SeaznVideoLabels } from "@/components/public-site/match-centre/seazn-video-labels";
import { useMsg, useMsgPlural } from "@/components/i18n/dict-provider";
import Link from "@/components/ui/console-link";
import { useOpenInAppGate } from "@/components/v2/open-in-app";
import { PHONE_HANDOVER_QR_MAX_PX, SeaznQrImage, SeaznQrPlaceholder } from "@/components/v2/seazn-qr-image";
import { clientOrigin, streamAppLink } from "@/lib/open-in-app";
import { QUICK_MATCH_STREAM_MAX } from "@/lib/quick-match-constants";
import { StreamDoorError, keepFold, keepStartedStream, keptFold, startStreamPoll, startedHere, streamDoors } from "@/lib/quick-match-stream-client";
import { CARD_OPENED, UNANSWERED_START_MS, WATCH_POLL_MS, foldMark, replayChoices, streamCardFolded, streamCardFolds, streamCardReducer, streamCardView, streamRefusal, type StreamCardStep, type StreamRefusal } from "@/lib/quick-match-stream-view";
import type { SeaznQr } from "@/lib/seazn-qr";
import { STREAM_POLL_MS } from "@/lib/stream-pair";
import { whenQuiet } from "@/lib/when-quiet";
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { FOCUS, GHOST } from "./ghost-button";
import { quickMatchHeroButton } from "./score-form";
import { replayPicker } from "./replay-picker";
import { streamFrame } from "./stream-frame";
import { streamPlayer, useReplayWait } from "./stream-player";
import { QuickMatchStreamShare } from "./stream-share";

/** A match as the card names it, in the viewer's language. */
export interface StreamMatchWords {
  /** "Match 2", or its round in a knockout. */
  label: string;
  home: string;
  away: string;
  /** "Ravi v Sam". */
  sides: string;
}

/** Strings and ids only: nothing of the page's read crosses to the browser. */
export interface QuickMatchStreamCardProps {
  /** `routes.quickMatchStream(token)`. */
  base: `/q/${string}`;
  /** What this device remembers of the card is kept by it. */
  quickMatchId: string;
  /** The state as the page read it. */
  initial: GuestStream;
  /** The match the page offers to score, or null. */
  upNext: string | null;
  /** The words for the matches the card may name. */
  matches: Readonly<Record<string, StreamMatchWords>>;
  /** How long one stream may last, in the viewer's words ("1 hour"). */
  duration: string;
  /** The Seazn credits a Community club is given each month, or null when they could not be read. */
  credits: number | null;
  /** The /start wizard. */
  createHref: string;
  /** `routes.quickMatchWatch(code)`: the page that plays the video and nothing else, for "Share video". */
  watchPath: string;
  /** "Report this video": a mail link that carries that page's address, so a person who sends it gives nobody the page that scores. */
  reportHref: string;
  videoLabels: SeaznVideoLabels;
}

/** How long the page must be left alone before the card moves by itself. */
const QUIET_MS = 3_000;
const STEPS = 2;

const noSubscribe = () => () => {};
/** `read`, asked at its first call and never again. */
function once<T>(read: () => T): () => T {
  let had: { value: T } | null = null;
  return () => (had ??= { value: read() }).value;
}
// The QR encoder is code a page that never streams should not load.
const encodeQr = async (text: string): Promise<SeaznQr> => (await import("@/lib/seazn-qr")).renderSeaznQr(text);

/** The QR code of one match's camera, or that it did not load. Not here yet: null. */
type Code = { fixtureId: string; loaded: { text: string; qr: SeaznQr } | null };

const ENDING: ReadonlySet<string> = new Set(["ending", "completed", "failed"]);

export function QuickMatchStreamCard({ base, quickMatchId, initial, upNext, matches, duration, credits, createHref, watchPath, reportHref, videoLabels }: QuickMatchStreamCardProps) {
  const msg = useMsg();
  const msgPlural = useMsgPlural();
  const canOpenApp = useOpenInAppGate();
  const titleId = useId();
  const partId = `${titleId}-part`;

  const [state, dispatch] = useReducer(streamCardReducer, { stream: initial, setupOpen: false, unanswered: null, found: null });
  const { stream, setupOpen, unanswered, found } = state;
  const { active, phone } = stream;
  const view = streamCardView({ stream, upNext, setupOpen });
  const { step } = view;
  const waitUntil = useReplayWait(view.fixtureId, step === "preparing");

  const [touched, setTouched] = useState(false);
  // Read after the first paint, which is the server's: it knows nothing of this tab.
  const theirs = useSyncExternalStore(noSubscribe, () => startedHere(active), () => false);
  const control = touched || theirs;
  const [busy, setBusy] = useState({ start: false, stop: false });
  const [code, setCode] = useState<Code | null>(null);
  const [codeTry, setCodeTry] = useState(0);
  const [notice, setNotice] = useState<{ refusal: StreamRefusal; step: StreamCardStep } | null>(null);
  /** The stream whose Stop is being asked about, or did not work. */
  const [stopping, setStopping] = useState<{ sessionId: string; failed: boolean } | null>(null);
  const [first, setFirst] = useState(view.first);
  // Read once: a fold made in another tab does not close the replay somebody is watching in this one.
  const [readFold] = useState(() => once(() => keptFold(quickMatchId)));
  const foldBefore = useSyncExternalStore(noSubscribe, readFold, () => null);
  /** What this person did on this page: the mark of a fold, or that they opened the card. Null before either. */
  const [foldHere, setFoldHere] = useState<string | null>(null);
  const folded = streamCardFolded(step, stream, foldHere ?? foldBefore);

  /** The match whose replay this person chose, and the match the card was about then. It holds for as long as the card is about that one,
   *  so also when the replay on its way arrives. A new stream or a close ends it: the newest plays again. */
  const [picked, setPicked] = useState<{ id: string; about: string | null } | null>(null);

  const root = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const question = useRef<HTMLHeadingElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const row = useRef<HTMLButtonElement>(null);
  const folding = useRef(false);
  /** This person closed the card here: when it opens again by itself, the focus its row held goes on to the card. */
  const closedHere = useRef(false);
  const ownTap = useRef(false);
  /** What is being sent right now: `busy`, for a second tap that comes before the page is drawn again. */
  const sending = useRef({ start: false, stop: false });
  const reads = useRef<{ asked: number; shown: number; /** The last stream a read showed. */ stream: GuestStream["active"] }>({ asked: 0, shown: 0, stream: null });
  const doors = useMemo(() => streamDoors(base), [base]);

  /** Read the state and show it, unless a read asked later has already been shown. `move`: the card goes to its place at once. */
  const read = useCallback(async (fixtureId: string | null, { signal, move = false }: { signal?: AbortSignal; move?: boolean } = {}) => {
    const mine = ++reads.current.asked;
    const askedAt = Date.now();
    const next = await doors.state(fixtureId, signal).catch((err: unknown) => {
      if (err instanceof StreamDoorError && err.status === 404) dispatch({ type: "gone" });
      throw err;
    });
    if (mine > reads.current.shown) {
      reads.current.shown = mine;
      reads.current.stream = next.active ?? reads.current.stream;
      dispatch({ type: "read", stream: next, askedAt });
      if (next.active !== null) setPicked(null);
      if (move) setFirst(streamCardView({ stream: next, upNext: null, setupOpen: false }).first);
    }
    return next;
  }, [doors]);

  // ── the read loop ──
  const settingUp = step === "setup" || step === "ready" ? view.fixtureId : null;
  const waiting = active !== null || stream.replayComingFixtureId !== null;
  const starting = unanswered !== null && !unanswered.over;   // asked about after Cancel too: that start can still go through
  const everyMs = settingUp !== null || starting || (control && active !== null) ? STREAM_POLL_MS : waiting ? WATCH_POLL_MS : null;
  useEffect(() => {
    if (everyMs === null) return;
    return startStreamPoll({ everyMs, read: async (signal) => void (await read(settingUp, { signal })), notBefore: doors.notBefore });
  }, [everyMs, settingUp, read, doors]);

  useEffect(() => {
    if (found !== null) keepStartedStream(found);
  }, [found]);
  // It may have been kept by its match until now: from here on, by its id.
  const known = theirs && active !== null ? active.sessionId : null;
  useEffect(() => {
    if (known !== null) keepStartedStream(known);
  }, [known]);

  // ── the code to scan ──
  // Asked for where it is drawn, and once: a code asked for spends one of the taps that Go live needs.
  const codeFor = step === "setup" && !(code?.fixtureId === view.fixtureId && code?.loaded) ? view.fixtureId : null;
  useEffect(() => {
    if (codeFor === null) return;
    let gone = false;
    const show = (loaded: Code["loaded"]) => {
      if (!gone) setCode({ fixtureId: codeFor, loaded });
    };
    doors.code(codeFor).then(async (text) => show({ text, qr: await encodeQr(text) })).catch(() => show(null));
    return () => {
      gone = true;
    };
  }, [doors, codeFor, codeTry]);

  // ── where the card is ──
  useEffect(() => {
    if (first === view.first) return;
    return whenQuiet(() => setFirst(view.first), QUIET_MS);
  }, [first, view.first]);

  // ── where the focus is ──
  const asking = stopping !== null && !stopping.failed && stopping.sessionId === active?.sessionId;
  const focusOn = `${step} ${asking}`;
  const focusedOn = useRef(focusOn);
  /** The step the status line says, because the focus could not go to it. */
  const [toSay, setToSay] = useState<string | null>(null);
  useEffect(() => {
    if (focusedOn.current === focusOn) return;
    focusedOn.current = focusOn;
    const own = ownTap.current;
    ownTap.current = false;
    // Folded away again by itself, the card has no heading: its row takes the focus.
    const to = asking ? question.current : (title.current ?? row.current);
    const at = document.activeElement;
    const mayMove = control || closedHere.current;
    if (title.current !== null) closedHere.current = false;
    const move = mayMove && to !== null && (at === null || at === document.body || root.current?.contains(at) === true);
    setToSay(move ? null : focusOn);
    // Their own tap brings the new step into view; a step that came by itself does not scroll the page.
    if (move) to.focus({ preventScroll: !own });
  }, [focusOn, asking, control]);

  // The button that was tapped is gone: its other half takes the focus.
  useEffect(() => {
    if (!folding.current) return;
    folding.current = false;
    (folded ? row : closeButton).current?.focus();
  }, [folded]);

  if (step === "hidden") return null;

  // ── what a tap does ──
  const tapped = () => {
    ownTap.current = true;
    setTouched(true);
    setNotice(null);
  };
  /** Send one Go live, or one Stop, at a time. `then` has its answer; a refusal and no answer at all are both a `StreamDoorError`. */
  const send = async <T,>(kind: "start" | "stop", door: () => Promise<T>, then: (answer: T | StreamDoorError) => Promise<void>) => {
    if (sending.current[kind]) return;
    const set = (on: boolean) => {
      sending.current[kind] = on;
      setBusy({ ...sending.current });
    };
    tapped();
    set(true);
    const answer = await door().catch((err: unknown) => (err instanceof StreamDoorError ? err : new StreamDoorError(0)));
    set(false);
    await then(answer);
  };
  /** The state after an action, or null when that read failed: the card then waits for the loop's next one. */
  const readAfter = (fixtureId: string | null) => read(fixtureId, { move: true }).catch(() => null);
  const refuse = (refusal: StreamRefusal | null, after: GuestStream | null) => {
    if (refusal !== null) setNotice({ refusal, step: after === null ? step : streamCardView({ stream: after, upNext, setupOpen: true }).step });
  };

  const openSetup = async () => {
    const fixtureId = view.next;
    if (fixtureId === null) return;
    tapped();
    setCode(null);
    dispatch({ type: "setup", open: true });
    const after = await readAfter(fixtureId);
    // Another match went live since this page was drawn: the card turns to it, and says why it did.
    if (after?.active) refuse(streamRefusal(null, after, fixtureId), after);
  };
  const cancelSetup = () => {
    if (sending.current.start) return;   // the stream is being asked for: it cannot be taken back here, only stopped
    ownTap.current = true;
    setNotice(null);
    dispatch({ type: "setup", open: false });
  };
  const goLive = () => {
    const fixtureId = view.fixtureId!;
    const before = reads.current.stream;
    if (!sending.current.start) dispatch({ type: "setup", open: true });   // a new try: what was said about the last one goes
    return send("start", () => doors.start(fixtureId), async (answer) => {
      if (typeof answer === "string") {
        keepStartedStream(answer);
        // A slow yes can come after the loop has shown this stream, or even its end: the card then knows more than the answer.
        if (answer !== reads.current.stream?.sessionId) {
          reads.current.shown = reads.current.asked;   // what was asked before this answer knew nothing of the stream
          dispatch({ type: "started", fixtureId, sessionId: answer });
          setFirst(true);
        }
        await readAfter(fixtureId);
        return;
      }
      // No answer, but the loop may have seen the stream since the tap, or even its end.
      const seen = reads.current.stream;
      if (answer.unanswered && seen !== null && seen.fixtureId === fixtureId && seen.sessionId !== before?.sessionId) keepStartedStream(seen.sessionId);
      else if (answer.unanswered) {
        const until = Date.now() + UNANSWERED_START_MS;
        dispatch({ type: "unanswered", fixtureId, until, left: stream.left });
        keepStartedStream(fixtureId, until);   // by its match, until a read finds its id
      }
      const after = await readAfter(fixtureId);
      if (!answer.unanswered || after?.active) refuse(streamRefusal(answer.code, after, fixtureId), after);
    });
  };
  const askToStop = (ask: boolean) => {
    if (sending.current.stop) return;
    ownTap.current = true;
    setTouched(true);
    setStopping(ask && active !== null ? { sessionId: active.sessionId, failed: false } : null);
  };
  const stop = () => {
    if (active === null) return;
    const { fixtureId, sessionId } = active;
    return send("stop", () => doors.stop(fixtureId, sessionId), async (answer) => {
      const failed = answer instanceof StreamDoorError;
      if (failed) setStopping({ sessionId, failed });
      await readAfter(null);
      if (!failed) setStopping(null);   // the question goes with what the read shows
    });
  };

  const fold = (away: boolean) => {
    const mark = away ? foldMark(stream) : CARD_OPENED;
    folding.current = true;
    closedHere.current = away;
    if (away) setPicked(null);
    setFoldHere(mark);
    keepFold(quickMatchId, mark);
  };

  // ── what it says ──
  const choices = replayChoices(step, view.fixtureId, stream.replays);
  const shownId = picked !== null && picked.about === view.fixtureId && choices.includes(picked.id) ? picked.id : view.fixtureId;
  const other = shownId !== view.fixtureId;
  const about = shownId === null ? undefined : matches[shownId];
  const onAir = active !== null && active.endsAt !== null;
  const playing = (step === "live" && onAir) || step === "preparing" || step === "replay" || (step === "used" && view.fixtureId !== null);
  const refusal = notice !== null && notice.step === step ? notice.refusal : step === "ready" && unanswered?.over ? "generic" : null;
  const phoneSilent = phone.standing === "silent" && (step === "setup" || (step === "live" && control));
  const shownCode = code !== null && code.fixtureId === settingUp ? code : null;
  const appHref = shownCode?.loaded && canOpenApp ? streamAppLink(clientOrigin() ?? "", shownCode.loaded.text) : null;
  const left = stream.available && stream.left > 0 ? msgPlural("quickMatch.stream.left", stream.left) : null;
  const notKnownYet = step === "ready" && starting && refusal === null;
  const readyTitle = msg(notKnownYet ? "quickMatch.stream.live.starting" : "quickMatch.stream.ready.title");
  const usedTitle = msgPlural("quickMatch.stream.used.title", QUICK_MATCH_STREAM_MAX);
  const stepOf = (n: number) => msg("quickMatch.stream.step", { n, total: STEPS });
  const replayAside = view.next === null ? null : left;
  const replayTitle = about === undefined ? msg("quickMatch.stream.replay.untitled") : msg("quickMatch.stream.replay.title", { match: about.label });

  // With the close button, the row runs 6px into the padding beside it, so that the X ends nearer the card's edge. The row and not the button:
  // a button past its row is content cut off. So a heading stands right inside the padded box, never in a box of its own.
  const heading = (text: string, aside: string | null) => (
    <div className={`flex min-w-0 items-start gap-x-1 ${streamCardFolds(step) ? "-mr-1.5" : ""}`}>
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h2 ref={title} id={titleId} tabIndex={-1} data-testid="qm-stream-title" className={`min-w-0 text-base font-semibold leading-snug text-cream [overflow-wrap:anywhere] ${FOCUS}`}>
          {text}
        </h2>
        {aside === null ? null : <p className="text-[13px] font-medium text-[color:var(--mk-lime)]">{aside}</p>}
      </div>
      {/* In the title's line, above the video and never over it. The margins centre its 44px on that line without making it taller;
          `relative` keeps all of it above the text that starts under it. */}
      {streamCardFolds(step) ? (
        <button
          ref={closeButton}
          type="button"
          data-testid="qm-stream-collapse"
          aria-label={msg("quickMatch.stream.fold")}
          aria-expanded
          aria-controls={partId}
          onClick={() => fold(true)}
          className={`relative -my-[11px] grid min-h-11 w-11 flex-none place-items-center rounded-lg text-[#b7aede] hover:text-cream ${FOCUS}`}
        >
          <X aria-hidden="true" className="h-5 w-5" strokeWidth={2} />
        </button>
      ) : null}
    </div>
  );
  const body = (text: string) => <p className="mt-1 text-[13px] leading-relaxed text-[#b7aede] [overflow-wrap:anywhere]">{text}</p>;
  const beta = (place: string) => (
    <span className={`${place} rounded-full bg-[color:var(--mk-lime)] px-2 py-1 font-sans text-xs font-bold normal-case leading-none tracking-normal text-night`}>
      {msg("quickMatch.stream.beta")}
    </span>
  );
  const openButton = view.next === null ? null : (
    <button type="button" data-testid="qm-stream-open" onClick={() => void openSetup()} className={`${GHOST} relative mt-5 w-full`}>
      {msg("quickMatch.stream.button")}
      {beta("absolute -top-2.5 right-2.5")}
    </button>
  );
  const report = (className: string) => (
    <a data-testid="qm-stream-report" href={reportHref} className={`ph-no-capture ${className}`}>
      {msg("quickMatch.stream.report")}
    </a>
  );
  const quietReport = report(`mt-1 inline-flex min-h-11 items-center text-[13px] text-[#b7aede] underline decoration-[#4a3885] underline-offset-4 hover:text-cream ${FOCUS}`);
  const shareVideo = <QuickMatchStreamShare path={watchPath} />;
  const footage = (
    <p data-testid="qm-stream-notice" className="mt-4 border-l-[3px] border-[color:var(--mk-lime)] pl-2.5 text-[13px] leading-relaxed text-[#d9d2f2]">
      {msg("quickMatch.stream.notice")}
    </p>
  );
  const cancel = (
    <button type="button" data-testid="qm-stream-cancel" aria-disabled={busy.start || undefined} onClick={cancelSetup} className={`${GHOST} ${WORKING} mt-3 w-full`}>
      {msg("quickMatch.stream.cancel")}
    </button>
  );

  /** The line for a tap that did not do what it says, once, whether the server or the phone's own state says it. */
  const alertText = refusal !== null ? msg(`quickMatch.stream.refused.${refusal}`)
    : phoneSilent ? msg("quickMatch.stream.refused.phoneSilent")
    : step === "live" && stopping?.failed && stopping.sessionId === active?.sessionId ? msg("quickMatch.stream.stopFailed")
    : null;

  // Plain functions, not components, as home.tsx's parts are: the card's own tree holds what it draws.
  // `heading` is drawn above the picture. `aside` is what a step that folds says at the right of its title, for the row.
  const steps: Record<Exclude<StreamCardStep, "hidden">, () => { title: string; aside?: string | null; heading: ReactNode; picture: ReactNode; body: ReactNode }> = {
    idle: () => ({
      title: msg("quickMatch.stream.idle.title"),
      aside: left,
      heading: heading(msg("quickMatch.stream.idle.title"), left),
      picture: streamFrame(about, msg("quickMatch.stream.preview.title"), msg("quickMatch.stream.preview.body")),
      body: (
        <>
          {body(msg("quickMatch.stream.idle.body", { duration }))}
          {openButton}
        </>
      ),
    }),
    setup: () => ({
      title: msg("quickMatch.stream.setup.title"),
      heading: heading(msg("quickMatch.stream.setup.title"), stepOf(1)),
      picture: streamFrame(about, msg("quickMatch.stream.setup.waiting"), msg("quickMatch.stream.setup.waitingHint")),
      body: (
        <>
          <div className="mt-3 grid min-w-0 gap-x-5 gap-y-3 @md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] @md:items-center">
            <div className="mx-auto w-full max-w-[24rem] rounded-xl bg-white p-3">
              {shownCode?.loaded ? (
                <SeaznQrImage qr={shownCode.loaded.qr} alt={msg("stream.phone.qr.alt")} testId="qm-stream-qr" sensitive maxSize={PHONE_HANDOVER_QR_MAX_PX} />
              ) : shownCode === null ? (
                <SeaznQrPlaceholder maxSize={PHONE_HANDOVER_QR_MAX_PX} modules={null} />
              ) : (
                <div role="alert" className="grid justify-items-center gap-3 px-2 py-8 text-center text-sm text-slate-700">
                  <p>{msg("quickMatch.stream.setup.codeFailed")}</p>
                  <button
                    type="button"
                    data-testid="qm-stream-code-retry"
                    onClick={() => {
                      setCode(null);
                      setCodeTry((n) => n + 1);
                    }}
                    className="min-h-11 rounded-lg border border-slate-300 px-4 py-2 font-semibold text-slate-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-500"
                  >
                    {msg("quickMatch.stream.retry")}
                  </button>
                </div>
              )}
            </div>
            <div className="min-w-0 text-center @md:text-left">
              <p className="text-base font-semibold leading-snug text-cream">{msg("quickMatch.stream.setup.scan")}</p>
              <p className="mt-1 text-sm leading-relaxed text-[#d9d2f2] @md:hidden">{msg("quickMatch.stream.setup.hint")}</p>
              <ol className="mt-2 hidden list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[#d9d2f2] @md:block">
                <li>{msg("quickMatch.stream.setup.steps.open")}</li>
                <li>{msg("quickMatch.stream.setup.steps.tap")}</li>
                <li>{msg("quickMatch.stream.setup.steps.place")}</li>
              </ol>
              {appHref === null ? null : (
                // The code itself, for the phone that is already in the hand: a live credential, so never recorded.
                <a
                  data-testid="qm-stream-open-app"
                  href={appHref}
                  rel="noreferrer"
                  className={`ph-no-capture mt-1 inline-flex min-h-11 items-center text-sm text-[color:var(--mk-lime)] underline underline-offset-4 hover:text-cream ${FOCUS}`}
                >
                  {msg("quickMatch.stream.setup.openApp")}
                </a>
              )}
            </div>
          </div>
          {footage}
          {cancel}
        </>
      ),
    }),
    ready: () => ({
      title: readyTitle,
      heading: heading(readyTitle, stepOf(2)),
      picture: streamFrame(about, msg("quickMatch.stream.ready.phone"),
        phone.model === null ? null : phone.battery === null ? phone.model : msg("quickMatch.stream.ready.battery", { model: phone.model, battery: phone.battery })),
      body: (
        <>
          {body(msgPlural("quickMatch.stream.uses", QUICK_MATCH_STREAM_MAX, { n: 1, duration }))}
          <button type="button" data-testid="qm-stream-go" aria-disabled={busy.start || undefined} onClick={() => void goLive()} className={`${quickMatchHeroButton("lime")} mt-3`}>
            {msg("quickMatch.stream.goLive")}
          </button>
          {shareVideo}
          {footage}
          {cancel}
        </>
      ),
    }),
    live: () => {
      const now = msg(onAir ? "quickMatch.stream.live.title" : ENDING.has(active?.state ?? "") ? "quickMatch.stream.live.stopping" : "quickMatch.stream.live.starting");
      return {
        title: now,
        heading: heading(now, left),
        picture: streamFrame(about, videoLabels.startingLive),
        body: (
          <>
            {/* The match above may have moved on to the next one: say whose this is. */}
            {about !== undefined && view.fixtureId !== upNext ? body(about.sides) : null}
            {asking ? (
              <div data-testid="qm-stream-stop-confirm" role="group" aria-labelledby={`${titleId}-stop`} className="mt-3 rounded-xl border border-[#4a3885] p-3">
                <h3 ref={question} id={`${titleId}-stop`} tabIndex={-1} className={`text-[15px] font-semibold text-cream ${FOCUS}`}>{msg("stream.phone.stop.title")}</h3>
                <p className="mt-1 text-[13px] leading-relaxed text-[#d9d2f2]">{msg("stream.phone.stop.body")}</p>
                <div className="mt-3 grid gap-2 @sm:grid-cols-2">
                  <button type="button" data-testid="qm-stream-stop-yes" aria-disabled={busy.stop || undefined} onClick={() => void stop()} className={`${GHOST} ${STOP} ${WORKING} w-full`}>
                    {msg("quickMatch.stream.stop")}
                  </button>
                  <button type="button" data-testid="qm-stream-stop-keep" aria-disabled={busy.stop || undefined} onClick={() => askToStop(false)} className={`${GHOST} ${WORKING} w-full`}>
                    {msg("stream.phone.stop.keep")}
                  </button>
                </div>
              </div>
            ) : (
              <>
                {shareVideo}
                <div className="mt-3 grid auto-cols-fr grid-flow-col gap-2">
                  <button type="button" data-testid="qm-stream-stop" onClick={() => askToStop(true)} className={`${GHOST} ${STOP}`}>
                    {msg("quickMatch.stream.stop")}
                  </button>
                  {onAir ? report(GHOST) : null}
                </div>
              </>
            )}
          </>
        ),
      };
    },
    preparing: () => ({
      title: msg("quickMatch.stream.preparing.title"),
      aside: replayAside,
      heading: heading(msg("quickMatch.stream.preparing.title"), replayAside),
      picture: null,
      body: (
        <>
          {body(msg(stream.videoFixtureId === view.fixtureId ? "quickMatch.stream.preparing.again" : "quickMatch.stream.preparing.body"))}
          {shareVideo}
          {openButton}
        </>
      ),
    }),
    replay: () => ({
      title: replayTitle,
      aside: replayAside,
      heading: heading(replayTitle, replayAside),
      picture: null,
      body: (
        <>
          {body(msg("quickMatch.stream.replay.kept"))}
          {shareVideo}
          {quietReport}
          {openButton}
        </>
      ),
    }),
    used: () => {
      const over = (
        <>
          <p className="mt-1 text-sm leading-relaxed text-[#d9d2f2]">
            {credits === null || credits < 1 ? msg("quickMatch.stream.used.bodyPlain") : msgPlural("quickMatch.stream.used.body", credits)}
          </p>
          <Link href={createHref} data-testid="qm-stream-create" className={`${quickMatchHeroButton("lime")} mt-3`}>
            {msg("quickMatch.stream.used.create")}
          </Link>
        </>
      );
      if (view.fixtureId === null) return { title: usedTitle, heading: heading(usedTitle, null), picture: null, body: <div data-testid="qm-stream-used">{over}</div> };
      return {
        title: replayTitle,
        heading: heading(replayTitle, null),
        picture: null,
        body: (
          <>
            {body(msg("quickMatch.stream.replay.kept"))}
            {shareVideo}
            {quietReport}
            <div data-testid="qm-stream-used" className="mt-3 rounded-xl border border-[color:var(--mk-lime)] p-4">
              <h3 className="text-base font-semibold leading-snug text-cream">{usedTitle}</h3>
              {over}
            </div>
          </>
        ),
      };
    },
  };
  // Another match's replay, chosen while one is on its way, is a replay like any.
  const drawn = steps[other && step === "preparing" ? "replay" : step]();
  const player = playing && shownId !== null
    ? streamPlayer({ fixtureId: shownId, endpoint: base, labels: videoLabels, live: step === "live", waitUntil: other ? null : waitUntil })
    : null;
  const part = (
    <>
      {/* First, so the X is the card's own top right corner, where the folded row has its arrow, and never on the video. The X hangs 11px below its line:
          less room than that under it, and the picture takes the taps on its last pixels. */}
      <div className="min-w-0 px-1.5 pb-3 pt-1.5">{drawn.heading}</div>
      {replayPicker({
        choices: choices.map((id) => ({ fixtureId: id, label: matches[id]?.label ?? msg("quickMatch.stream.replay.untitled") })),
        shown: shownId, label: msg("quickMatch.stream.replay.untitled"), onPick: (id) => setPicked({ id, about: view.fixtureId }), className: "px-1.5 pb-3 pt-0.5",
      })}
      {player ?? drawn.picture}
      <div className={`min-w-0 px-1.5 ${playing || drawn.picture !== null ? "pt-2" : ""}`}>
        {drawn.body}
        {alertText === null ? null : (
          <p role="alert" data-testid="qm-stream-alert" className="mt-3 rounded-xl border border-[rgb(239_68_68/0.55)] bg-[rgb(239_68_68/0.14)] px-3 py-2.5 text-sm leading-snug text-cream [overflow-wrap:anywhere]">
            {alertText}
          </p>
        )}
      </div>
    </>
  );

  return (
    <section
      ref={root}
      data-testid="qm-stream"
      data-step={step}
      data-first={first}
      aria-labelledby={titleId}
      className={`@container relative min-w-0 rounded-2xl border border-[#3b2a6e] bg-night-2 ${folded ? "" : "p-2.5 pb-4"} ${first ? "order-2" : "order-4"}`}
    >
      <p role="status" className="sr-only">{toSay === focusOn || notKnownYet ? drawn.title : ""}</p>
      {folded ? (
        <h2 className="min-w-0">
          <button
            ref={row}
            type="button"
            data-testid="qm-stream-expand"
            aria-expanded={false}
            aria-controls={partId}
            onClick={() => fold(false)}
            className={`flex min-h-12 w-full min-w-0 items-center gap-x-2 rounded-2xl px-3.5 py-2 text-left leading-snug @xs:gap-x-3 @xs:px-4 ${FOCUS}`}
          >
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
              <span id={titleId} className="min-w-0 text-[15px] font-semibold text-cream [overflow-wrap:anywhere] @xs:text-base">{drawn.title}</span>
              {step === "idle" && view.next !== null ? beta("") : null}
            </span>
            {drawn.aside ? <span className="max-w-[44%] flex-none text-right text-xs font-medium text-[color:var(--mk-lime)] @xs:text-[13px]">{drawn.aside}</span> : null}
            <ChevronDown aria-hidden="true" className="h-5 w-5 flex-none text-[#b7aede]" strokeWidth={2} />
          </button>
        </h2>
      ) : null}
      <div id={partId} hidden={folded}>{folded ? null : part}</div>
    </section>
  );
}

/** How a button looks while its tap is being sent. */
const WORKING = "aria-disabled:opacity-70";
const STOP = "border-[#f87171] text-[#fecaca] hover:border-[#fecaca]";
