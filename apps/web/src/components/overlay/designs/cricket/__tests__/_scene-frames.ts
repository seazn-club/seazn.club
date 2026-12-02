// Per-sport overlay T6b (slice 2): the cricket SCENE cards' REAL frames, shared by the scene suite, the strip's pins and
// the R62 locale sweep.
//
// A scene frame is built the way the page builds one: the fixture row's columns go through the loader's own steps
// (`cricketFrame`), the slate's state comes from the real model (`slateStateOf`), the decision from the core's own
// `sceneFor`, the host's feed from `reconnectingFeedFor`, and the whole through the core's own `buildFrame` — so the card
// a frame names is the one the stage would name, and no test types a decision. The outcome on a decided frame is the
// ENGINE's (`ledger.state().outcome`); the highlights are the loader's (`highlightsFromScorecard` through the bundle).
//
// No vitest import: the browser spec (`e2e/overlay-cricket-design.spec.ts`) loads this module through its vite harness,
// where vitest's `expect` has no runner behind it. A premise that fails is a thrown error — a red in either runner.
//
// Leading underscore = helper, not a suite.
import type { ProgrammePhaseWire } from "@/lib/relay-phase";
import { cardRegionFor } from "../../../canvas-geometry";
import { buildFrame } from "../../../core/build-frame";
import type { OverlayHost } from "../../../live/overlay-live-transport";
import { sceneFor } from "../../../overlay-scene";
import { slateStateOf } from "../../../overlay-slate";
import type { OverlayFrame } from "../../types";
import { CRICKET_DESIGN } from "../cricket-design";
import { CricketLedger, T4, cricketFrame, msgOf, uiMsgOf, type CricketFrameOpts } from "./_cricket-frame";

/** What every scene helper takes beyond the frame builder's own: the host the page runs on, and a locale (the public
 *  dictionary for the words, the `ui` one for the decided sentence's templates — both the stage's own sources). */
export type SceneOpts = CricketFrameOpts & { host?: OverlayHost; locale?: string };

/** A premise of a frame's construction: false is a thrown, named error (never a silently different frame). */
function premise(ok: boolean, what: string): asserts ok {
  if (!ok) throw new Error(`premise: ${what}`);
}

// ---------------------------------------------------------------------------------------------------------------------
// Ledgers.

/** Nothing bowled yet. The fixture row (`status: "scheduled"`) is what makes it a match that has not started. */
export const unstarted = (): CricketLedger => new CricketLedger(T4);

/** Mid-chase: the first innings closed on 16 (two SIXES and a FOUR), the second at 1 after one single — the match is live. */
export function inPlay(): CricketLedger {
  const l = new CricketLedger(T4);
  l.ball({ bat: 6, boundary: 6 });
  l.ball({ bat: 6, boundary: 6 });
  l.ball({ bat: 4, boundary: 4 });
  l.closeInnings();
  l.ball({ bat: 1 });
  return l;
}

/** The chase won: the second side passes 16 with three SIXES. The engine states the outcome; the premise checks it does. */
export function chaseWon(): CricketLedger {
  const l = inPlay();
  l.ball({ bat: 6, boundary: 6 });
  l.ball({ bat: 6, boundary: 6 });
  l.ball({ bat: 6, boundary: 6 });
  premise(l.state().outcome !== null, "the chase passed the target, so the engine states an outcome");
  return l;
}

// ---------------------------------------------------------------------------------------------------------------------
// Frames.

/**
 * `l`'s snapshot as the page's frame in `phase` on `host`: the slate's state from the model, the scene from `sceneFor`, the
 * feed from the host. `phase` null is the page with no host phase (`sceneFor`'s first row). The card's region is the
 * design's own (`cardRegionFor` of its declared safe area), so `scene.card` is null exactly when the core would draw none.
 */
export function sceneFrame(
  l: CricketLedger,
  phase: ProgrammePhaseWire | null,
  opts: SceneOpts = {},
): OverlayFrame {
  const { host = "phone", locale = "en", ...rest } = opts;
  const base = cricketFrame(l, { msg: msgOf(locale), templatesMsg: uiMsgOf(locale), ...rest });
  const decision = sceneFor(phase, slateStateOf(base.model));
  return buildFrame({
    sportKey: "cricket",
    host,
    live: base.live,
    model: base.model,
    tick: [false, false],
    decision,
    showMatchCard: decision.card !== null && cardRegionFor(CRICKET_DESIGN.sceneCardSafeArea) !== null,
    moment: null,
    phase: "hold",
    faces: base.faces,
    slateMeta: rest.slateMeta ?? null,
    sinceMountMs: 0,
    matchElapsed: null,
    clock: { label: null, reading: null },
    reducedMotion: false,
    msg: base.msg,
  });
}

/** The ENGINE's outcome of a ledger, in the row's shape (a premise: the match is over). */
export function outcomeOf(l: CricketLedger): unknown {
  const outcome = l.state().outcome;
  premise(outcome !== null, "the ledger's match is over");
  return outcome;
}

/** A fixture that has not started: the scheduled row, a start (or none), the formatted label the page passes. */
export function startingFrame(
  scheduledAtMs: number | null,
  opts: SceneOpts = {},
): OverlayFrame {
  const frame = sceneFrame(unstarted(), "waiting", {
    // The toss only: `foldFrom` folds a ledger with at least one event (a fixture with none has no fold at all in the loader).
    upTo: 1,
    ...opts,
    row: { status: "scheduled", scheduledAt: scheduledAtMs === null ? null : new Date(scheduledAtMs).toISOString() },
    startLabel: scheduledAtMs === null ? null : opts.startLabel === undefined ? "Sun 19:30" : opts.startLabel,
  });
  premise(frame.scene.card === "upcoming", "a scheduled fixture on the waiting phase draws the Upcoming card");
  return frame;
}

/** A decided fixture on the Result card: the chase won, the loader's highlights on the wire. */
export function resultFrame(opts: SceneOpts & { phase?: ProgrammePhaseWire | null } = {}): OverlayFrame {
  const { phase = "final", ...rest } = opts;
  const l = chaseWon();
  const frame = sceneFrame(l, phase, {
    ...rest,
    row: { status: "decided", outcome: outcomeOf(l) },
    highlights: true,
  });
  premise(frame.model.decided, "the model reads the engine's outcome as a verdict");
  premise(frame.scene.card === "result", "a decided fixture draws the Result card");
  return frame;
}

/** An ended fixture with no verdict: `status` abandoned / cancelled / needs_decision, `outcome` as given (default none).
 *  `forfeited` is the third void status the model reads; it carries a verdict in real data, so only a test of what the card
 *  does NOT call a no-result passes it without one. */
export function voidFrame(
  status: "abandoned" | "cancelled" | "needs_decision" | "forfeited",
  outcome: unknown = null,
  opts: SceneOpts = {},
): OverlayFrame {
  const frame = sceneFrame(inPlay(), "final", { ...opts, row: { status, outcome } });
  premise(frame.model.voided, "an ended fixture with no verdict is void");
  premise(frame.scene.card === "result", "a void fixture draws the Result card");
  return frame;
}

/** A live fixture whose stream has ended undecided: the Final scene's Stream ended card (compositor, dormant path). */
export function endedFrame(opts: SceneOpts = {}): OverlayFrame {
  const frame = sceneFrame(inPlay(), "final", { ...opts, row: { status: "in_play" } });
  premise(frame.scene.card === "ended", "an undecided live fixture on the final phase draws the Stream ended card");
  return frame;
}

/** A live fixture whose feed dropped: the Reconnecting card, naming the host's feed. */
export function reconnectingFrame(host: OverlayHost, opts: SceneOpts = {}): OverlayFrame {
  const frame = sceneFrame(inPlay(), "reconnecting", { ...opts, host, row: { status: "in_play" } });
  premise(frame.scene.card === "reconnecting", "a live fixture on the reconnecting phase draws the Reconnecting card");
  return frame;
}
