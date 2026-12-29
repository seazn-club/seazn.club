// refusal-copy.ts — the pad's own words for a write the server refused.
//
// R6 FIX PASS 3, GAP 1. Until this file existed, both pad lanes resolved a
// refusal through `scoringErrorText(code, message, msg, fallback)`, whose
// documented contract is "engine copy if the code is an engine one, ELSE THE
// RAW SERVER MESSAGE". That was harmless while the pad could only ever see a
// 422 — every `EngineErrorCode` has localized copy, so the raw-message branch
// was unreachable in practice. It stopped being harmless the moment
// `transport.ts` began surfacing the whole permanent 4xx class: a band-1
// penalty then resolved to the server's own
//
//     "Plan upgrade required: scoring.match_timeline"
//
// which is English regardless of the scorer's locale AND names an internal
// feature slug on a screen at the side of a rink.
//
// So this resolver never falls through to server prose. Three steps, in order:
//
//   1. an engine code -> the engine copy that already ships in four locales;
//   2. a wire code this pad has words for -> those words;
//   3. anything else -> the generic fallback, which says the one thing that
//      always matters and can never be wrong.
//
// WHAT THE COPY HAS TO DO. The defect this fixes was not a missing sentence —
// it was a scorer believing two penalties were on the sheet and that their
// side was short. So every string below leads with "Not recorded", then says
// what to do about it. No apology, no system vocabulary, no status number.
// Two lines are not about a lost entry, and say so: a double press (`isDoublePress`), and a goal that somebody else had recorded (`RECORDED_MEANWHILE`).
//
// The codes are `http.ts`'s own `statusCode()` map — the single place a
// non-engine HTTP status becomes a stable machine code — restated here rather
// than imported because `@/server/**` is banned from this bundle by the pad's
// purity gate (`__tests__/server-boundary.test.ts`). `__tests__/refusal-copy
// .test.ts` pins the two lists against each other so a new server code cannot
// arrive without copy.
import { describeEvent } from "@/lib/event-copy";
import type { MessageKey } from "@/lib/messages";
import { engineErrorLabel, type MsgFn, type RefusalSurface } from "@/lib/scoring-vocab";
import { RECORDED_MEANWHILE } from "./pipeline";
import type { LostEntry, RejectionInfo } from "./use-pad-pipeline";
import { NEXT_MATCH_STARTED_CODE, nextMatchLabel } from "@/lib/next-match-started";
import { americanoErrorText } from "@/lib/americano-error";
import { TIME_CALLED_NOT_OFFERED } from "@/lib/time-called-policy";
import { SET_SCORE_UNREACHABLE, setScoreRefusalText } from "@/lib/set-score-refusal";

/**
 * Wire code -> the pad's words. Every entry is a PERMANENT refusal the pad can
 * now be handed (transport.ts's own class); the retryable ones (429/408) and
 * the 5xx never reach a rejection surface at all, so they are deliberately
 * absent rather than mapped to something reassuring.
 *
 * A bare `CONFLICT` is still deliberately ABSENT: a renegotiable 409 goes to
 * the append/replay protocol and never reaches this resolver. The four
 * `UNDO_*` codes DO reach it (W1, 2026-09-21) — they are 409s the server will
 * refuse no matter what seq we send (`transport.ts`'s
 * `TERMINAL_CONFLICT_CODES`), so they are surfaced rather than retried.
 *
 * `QUEUE_STALLED` is the one code here the SERVER never sends: `pipeline.ts`
 * mints it when an event has spent its conflict-pass ceiling, so that a write
 * the pad cannot land is said out loud instead of sitting at the queue head.
 */
export const REFUSAL_KEY: Readonly<Record<string, MessageKey>> = {
  VALIDATION: "scorepad.refusal.invalid",
  UNAUTHENTICATED: "scorepad.refusal.signedOut",
  PAYMENT_REQUIRED: "scorepad.refusal.planLocked",
  FORBIDDEN: "scorepad.refusal.notAllowed",
  NOT_FOUND: "scorepad.refusal.missing",
  UNDO_NOOP: "scorepad.refusal.undoNothing",
  UNDO_TARGET_MISSING: "scorepad.refusal.undoMissing",
  UNDO_ALREADY_VOIDED: "scorepad.refusal.undoAlready",
  UNDO_NOT_UNDOABLE: "scorepad.refusal.undoNotUndoable",
  UNDO_WICKET_NOT_LATEST: "scorepad.refusal.undoWicketNotLatest",
  UNDO_DQ_USE_REINSTATE: "scorepad.refusal.undoDqUseReinstate",
  // The plain sentence, for a refusal that arrived without its ref;
  // `refusalText` names the match whenever the ref is there.
  NEXT_MATCH_STARTED: "scorepad.refusal.nextMatchStarted",
  QUEUE_STALLED: "scorepad.refusal.queueStalled",
  // Scorer sheets §4.5 — a device link's write once the result has moved the
  // competition on (`usecases/carried-forward.ts`). Terminal for the chrome
  // too (`transport.ts`'s CHROME_TERMINAL_CODES), which leaves the pad; this
  // is the pad's own banner for the moment before it does.
  RESULT_CARRIED_FORWARD: "scorepad.refusal.carriedForward",
  // W2c Task 15 (X-SR-7, owner P-1 "A") — a tap made under rules the organiser has since corrected
  // (`engine-db/append-event.ts`). The pad has reloaded the rules by the time this shows; the scorer retakes the tap
  // under them (`v3/rules-changed-banner.tsx` says what they now are).
  FIXTURE_RULES_CHANGED: "scorepad.refusal.rulesChanged",
  // Fix round 4 (item 7): the match has other players than the ones the tap was made for.
  FIXTURE_PLAYERS_CHANGED: "scorepad.refusal.playersChanged",
  // App PR B Task 7 (X-DE-12; fix round 1, M1): a double elimination's owed grand-final reset cannot be abandoned without a result; once the reset has started
  // the first grand final's winner cannot change. Pad copy of their own, so they lead with "Not recorded" like every sibling.
  RESET_OWED_NEEDS_A_RESULT: "scorepad.refusal.resetOwedNeedsAResult",
  GRAND_FINAL_WINNER_LOCKED: "scorepad.refusal.grandFinalWinnerLocked",
  // App PR B Task 8, minor round: the same lock when the reset was settled by a joint ruling - its way back is "Undo joint winners", not a void.
  GRAND_FINAL_WINNER_LOCKED_JOINT: "scorepad.refusal.grandFinalWinnerLockedJoint",
  FINAL_JOINT_WINNERS_DECLARED: "scorepad.refusal.jointWinnersDeclared",
};

/** The pad left out the second half of a double press. The first half is recorded, so this is a notice and not an error: a scorer told the action
 *  "couldn't be recorded" presses again, and after Take back that loses a good entry. */
export function isDoublePress(rejection: RejectionInfo | null): boolean {
  return rejection?.code === "DOUBLE_SUBMIT";
}

/** The one sentence that is true of every refusal, known code or not. */
export const REFUSAL_FALLBACK: MessageKey = "scorepad.rejection.fallback";

/**
 * Localized copy for a refused submission — never null, never the server's
 * own string. `null` in means "nothing was refused", which is the only case
 * that renders nothing at all.
 */
export function refusalText(rejection: RejectionInfo | null, m: MsgFn, surface: RefusalSurface = "console", control?: string): string | null {
  if (!rejection) return null;
  if (rejection.signedOut === true) return `${refusalText({ ...rejection, signedOut: undefined }, m, surface, control)} ${m("scorepad.refusal.signedOut")}`;
  const there = m("scorepad.rejection.goalThere");
  if (rejection.code === RECORDED_MEANWHILE) return there;
  const reason = whyRefused(rejection, m, surface, control);
  const { lost } = rejection;
  // One entry that was the last thing the scorer did needs no name. A change does: without it the words read as if the entry itself were missing.
  const plain = lost === undefined || (lost.length === 1 && rejection.earlier === undefined && lost[0]!.change === undefined);
  const why = plain ? reason : withLost(lost, rejection.earlier, reason, m);
  return rejection.goalThere === true ? `${why} ${there}` : why;
}

const NAMED_AT_MOST = 3;
/** Which entries were lost and which changes to an entry were refused, then the reason, which does not say "Not recorded" once more. The reason is about the
 *  last of them, so its kind stands next to it. A scorer who is told that a recorded goal was not recorded enters it again, and it stands twice. */
function withLost(lost: readonly LostEntry[], earlier: true | undefined, reason: string, m: MsgFn): string {
  const lead = m("scorepad.rejection.lead");
  const rest = reason.startsWith(lead) ? reason.slice(lead.length).trimStart() : reason;
  const why = rest.charAt(0).toUpperCase() + rest.slice(1);
  const changes = lost.filter((entry) => entry.change);
  const entries = lost.filter((entry) => !entry.change);
  const ofChanges = (then: string) => named(changes, "scorepad.rejection.change", "scorepad.rejection.changeMany", then, m);
  if (lost.at(-1)!.change) return named(entries, "scorepad.rejection.earlier", "scorepad.rejection.earlierMany", ofChanges(why), m);
  return ofChanges(named(entries, earlier ? "scorepad.rejection.earlier" : "scorepad.rejection.one", earlier ? "scorepad.rejection.earlierMany" : "scorepad.rejection.many", why, m));
}
/** One sentence about these, and what comes after it. Many are named by the first kinds of them. */
function named(lost: readonly LostEntry[], one: MessageKey, many: MessageKey, why: string, m: MsgFn): string {
  if (lost.length === 0) return why;
  if (lost.length === 1) return m(one, { entry: entryName(lost[0]!, m), why });
  const times = new Map<string, number>();
  for (const name of lost.map((entry) => entryName(entry, m))) times.set(name, (times.get(name) ?? 0) + 1);
  const names = [...times].map(([name, n]) => (n === 1 ? name : `${name} ×${n}`));
  const entries = [...names.slice(0, NAMED_AT_MOST), ...(names.length > NAMED_AT_MOST ? ["…"] : [])].join(", ");
  return m(many, { count: lost.length, entries, why });
}

/** The entries that the pad calls otherwise than the match's list does, by their type and by what was picked for them. */
const PAD_NAME: Readonly<Record<string, MessageKey>> = {
  "football.sinbin.end": "pad.football.action.sinbinEnd",
  "hockey.suspension.start": "pad.hockey.action.suspensionStart",
  "hockey.suspension.start green": "pad.hockey.class.green",
  "hockey.suspension.start yellow": "pad.hockey.class.yellow",
  "hockey.suspension.start red": "pad.hockey.class.red",
  "hockey.suspension.end": "pad.hockey.ribbon.suspension.end",
  "hockey.set_piece stroke": "pad.hockey.setPiece.stroke",
  "icehockey.suspension.start": "pad.icehockey.action.suspensionStart",
  "icehockey.suspension.end": "pad.icehockey.ribbon.suspension.end",
  "icehockey.set_piece ps": "pad.icehockey.setPiece.ps",
  "tennis.set_summary": "pad.tennis.action.setScore",
};
/** "Own goal", "Red card", "Penalty stroke". */
function entryName({ type, payload }: LostEntry, m: MsgFn): string {
  const picked = (payload ?? {}) as { class?: unknown; kind?: unknown };
  const key = PAD_NAME[`${type} ${picked.class ?? picked.kind}`] ?? PAD_NAME[type];
  return key === undefined ? describeEvent(type, payload, {}, m).label : m(key);
}

function whyRefused(rejection: RejectionInfo, m: MsgFn, surface: RefusalSurface, control: string | undefined): string {
  if (isDoublePress(rejection)) return m("scorepad.rejection.doublePress");
  // G9 #201: a game score no game can end on says the rule it broke ("Play to 15, win by 2, up to 21"), not the code's generic copy.
  if (rejection.code === "INVALID_EVENT" && rejection.reason === SET_SCORE_UNREACHABLE && rejection.setRule) {
    return setScoreRefusalText(rejection.setRule, m);
  }
  const engine = engineErrorLabel(rejection.code, m, rejection.reason, surface, control);
  if (engine !== null) return engine;
  // App PR B Task 2 (RB7-T5, R4): a Time this fixture does not offer, said by its reason - never the server's English.
  if (rejection.code === TIME_CALLED_NOT_OFFERED) {
    const said = americanoErrorText({ code: rejection.code, extra: rejection.reason === undefined ? {} : { reason: rejection.reason } }, m);
    if (said !== null) return said;
  }
  // Owner ruling 2026-09-23: the refusal NAMES the match to void first — by
  // the label the schedule board shows it by (fix round 2 ruling): "F·1" for a
  // knockout final, "R2·1" where the board prints no code
  // (`lib/next-match-started.ts`'s `nextMatchLabel`).
  if (rejection.code === NEXT_MATCH_STARTED_CODE && rejection.nextMatch) {
    return m("scorepad.refusal.nextMatchStartedRef", { ref: nextMatchLabel(rejection.nextMatch, m) });
  }
  const own = REFUSAL_KEY[rejection.code];
  return m(own ?? REFUSAL_FALLBACK);
}
