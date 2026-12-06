// W7a app PR B Task 2 (engine 12.0.0, X-AM-11; RB7-T2 to T5, R4): when the app lets a scorer call Time, and how every refusal of a Time
// reaches the reader.
//
// Engine 12.0.0 admits `core.time_called` on a timed match of a sport with an americano points entry (badminton, carrom, generic,
// table tennis, tennis). The app does not offer timed rounds yet (PR A refuses `matchLength: "timed"`, AMERICANO_TIMED_NOT_YET), so
// a Time on any fixture is a power the engine has and the app does not police - until this module. Two separate guards (brief I2):
//  1. `timeCallRefusalReason`: the app's own answer, asked BEFORE the fold (engine-db/append-event.ts). In this commit it refuses every
//     fixture (`TIMED_ROUNDS_OPEN` is false); app PR B Task 9 opens it for an in-play fixture of a timed americano/mexicano stage.
//  2. `timeCalledRefusal`: the engine's own refusals of a Time, and of anything after one, translated to one coded 422 - so the reader
//     never sees the engine's English or a bare INVALID_EVENT.
// Both answer 422 TIME_CALLED_NOT_OFFERED `{ fixtureId, reason }`; `lib/americano-error.ts` says each reason in four locales.
//
// No `server-only`: pure, so the pad and the tests read the same predicate the server asks.
import { EngineError } from "@seazn/engine/core";
import { americanoSettingsOf } from "@/lib/americano-settings";
import { HttpError } from "@/lib/errors";

/** The kernel's Time event (engine `CORE_EVENT_SCHEMAS`). */
export const TIME_CALLED_EVENT = "core.time_called";
export const TIME_CALLED_NOT_OFFERED = "TIME_CALLED_NOT_OFFERED";

/** Every reason TIME_CALLED_NOT_OFFERED carries: the app guard's three, then the engine translation's (`not_in_play` is both). */
export const TIME_CALLED_NOT_OFFERED_REASONS = [
  "not_americano",
  "game_out",
  "not_timed",
  "not_in_play",
  "already_decided",
  "time_called",
] as const;
export type TimeCalledReason = (typeof TIME_CALLED_NOT_OFFERED_REASONS)[number];

/** The server's English (the envelope carries no locale; every surface says the reason from the code). */
const EN: Readonly<Record<TimeCalledReason, string>> = {
  not_americano: "Time can only be called in a timed americano or mexicano round that is in play.",
  game_out: "This session plays each game out, so Time can't be called.",
  not_timed: "Time can only be called in a timed americano or mexicano round that is in play.",
  not_in_play: "Time can only be called while the match is in play.",
  already_decided: "This match is already decided, so Time can't be called on it.",
  time_called: "Time has been called on this match; undo it to keep scoring.",
};

/** App PR B Task 9 flips this when timed rounds open (with the settings door's AMERICANO_TIMED_NOT_YET). Until then no stage plays
 *  timed rounds, so every americano/mexicano stage reads as playing its games out - and no fixture is offered a Time. */
export const TIMED_ROUNDS_OPEN = false;

/** The facts the app guard reads, all from rows the append already holds (the stage and the fixture). */
export interface TimeCallContext {
  readonly stageKind: string | null;
  readonly stageConfig: Readonly<Record<string, unknown>> | null;
  readonly fixtureStatus: string;
}

/**
 * The app's reason to refuse a Time on this fixture, or null when it offers one (the engine then judges the sport and the cfg):
 * not an americano/mexicano stage → `not_americano`; a session that plays its games out (every one while `TIMED_ROUNDS_OPEN` is false)
 * → `game_out`; a fixture that is not in play → `not_in_play`.
 */
export function timeCallRefusalReason(ctx: TimeCallContext): TimeCalledReason | null {
  if (ctx.stageKind !== "americano") return "not_americano";
  if (!TIMED_ROUNDS_OPEN || americanoSettingsOf(ctx.stageConfig).matchLength !== "timed") return "game_out";
  if (ctx.fixtureStatus !== "in_play") return "not_in_play";
  return null;
}

/** The one refusal both guards answer. */
export function timeCalledNotOffered(fixtureId: string, reason: TimeCalledReason): HttpError {
  return new HttpError(422, EN[reason], TIME_CALLED_NOT_OFFERED, { fixtureId, reason });
}

const reasonOf = (err: EngineError): unknown => (err.data as { reason?: unknown } | undefined)?.reason;

/**
 * The engine's refusal of a write, translated when it is a refusal OF a Time or of an event AFTER one; null otherwise (the caller
 * rethrows the engine's error). `candidateType` is the event being written: WRONG_PHASE and a plain ALREADY_DECIDED are the Time's
 * only when the Time is the candidate - for any other event they are that event's own refusal.
 *
 * | engine refusal                                                     | reason            |
 * |--------------------------------------------------------------------|-------------------|
 * | INVALID_EVENT `time_called_unsupported` / `time_called_not_timed`  | `not_timed`       |
 * | WRONG_PHASE (candidate is the Time)                                | `not_in_play`     |
 * | ALREADY_DECIDED, no reason (candidate is the Time)                 | `already_decided` |
 * | ALREADY_DECIDED `time_called_final` (any candidate)                | `time_called`     |
 */
export function timeCalledRefusal(err: unknown, fixtureId: string, candidateType: string): HttpError | null {
  if (!(err instanceof EngineError)) return null;
  const reason = reasonOf(err);
  if (err.code === "ALREADY_DECIDED" && reason === "time_called_final") return timeCalledNotOffered(fixtureId, "time_called");
  if (err.code === "INVALID_EVENT" && (reason === "time_called_unsupported" || reason === "time_called_not_timed")) {
    return timeCalledNotOffered(fixtureId, "not_timed");
  }
  if (candidateType !== TIME_CALLED_EVENT) return null;
  if (err.code === "WRONG_PHASE") return timeCalledNotOffered(fixtureId, "not_in_play");
  if (err.code === "ALREADY_DECIDED") return timeCalledNotOffered(fixtureId, "already_decided");
  return null;
}
