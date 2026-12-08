// W7a app PR B Task 2 (engine 12.0.0, X-AM-11; RB7-T2 to T5, R4): when the app lets a scorer call Time, and how every refusal of a Time
// reaches the reader.
//
// Engine 12.0.0 admits `core.time_called` on a timed match of a sport with an americano points entry (badminton, carrom, generic,
// table tennis, tennis). Two separate guards (brief I2):
//  1. `timeCallRefusalReason`: the app's own answer, asked BEFORE the fold (engine-db/append-event.ts) and by the pad (one predicate,
//     app PR B Task 9): a Time is offered on a fixture of an americano/mexicano stage whose cfg the engine reads as timed
//     (`timeCallAdmitted`; the stage layer writes `timed: true` for a timed session, engine-db/fixture-cfg.ts) once the match is in play.
//  2. `timeCalledRefusal`: the engine's own refusals of a Time, and of anything after one, translated to one coded 422 - so the reader
//     never sees the engine's English or a bare INVALID_EVENT.
// Both answer 422 TIME_CALLED_NOT_OFFERED `{ fixtureId, reason }`; `lib/americano-error.ts` says each reason in four locales.
//
// No `server-only`: pure, so the pad and the tests read the same predicate the server asks.
import { EngineError, timeCallAdmitted } from "@seazn/engine/core";
import { HttpError } from "@/lib/errors";
import { timeCallGuardReason } from "@/lib/americano-presence-rules";
import { TIME_CALLED_NOT_OFFERED, type TimeCalledReason } from "@/lib/time-called-reason";

export { TIME_CALLED_NOT_OFFERED, TIME_CALLED_NOT_OFFERED_REASONS, type TimeCalledReason } from "@/lib/time-called-reason";

/** The kernel's Time event (engine `CORE_EVENT_SCHEMAS`). */
export const TIME_CALLED_EVENT = "core.time_called";

/** The server's English (the envelope carries no locale; every surface says the reason from the code). */
const EN: Readonly<Record<TimeCalledReason, string>> = {
  not_americano: "Time can only be called in a timed americano or mexicano round that is in play.",
  game_out: "This session plays each game out, so Time can't be called.",
  not_timed: "Time can only be called in a timed americano or mexicano round that is in play.",
  not_in_play: "Time can only be called while the match is in play.",
  already_decided: "This match is already decided, so Time can't be called on it.",
  time_called: "Time has been called on this match; undo it to keep scoring.",
};

/** The facts the app guard reads, all from rows the append already holds (the stage, the fixture) and the cfg it folds under. */
export interface TimeCallContext {
  readonly stageKind: string | null;
  /** The fixture's sport module (its `americano` points entry is what the engine admits a Time on). */
  readonly module: Parameters<typeof timeCallAdmitted>[0];
  /** The fixture's resolved cfg (`resolveFixtureCfg`: its frozen snapshot once it has an event), the one the fold reads. */
  readonly cfg: unknown;
  readonly fixtureStatus: string;
}

/**
 * The app's reason to refuse a Time on this fixture, or null when it offers one (app PR B Task 9; RB7-T1, T2, T5):
 *  - not an americano/mexicano stage → `not_americano`;
 *  - a session that plays its games out → `game_out`: the engine's own predicate over the fixture's cfg (`timeCallAdmitted`), which
 *    the stage layer flags `timed` only for a timed session - so the server, the pad and the fold can never disagree;
 *  - a match not yet under way (`scheduled`) → `not_in_play`.
 * A match past play (decided, by its target or by an earlier Time; abandoned; forfeited) is the ENGINE's to refuse, in its own named
 * reasons, translated by `timeCalledRefusal` below: `already_decided` (the match reached its target first, RB7-T7), `time_called` (a
 * second Time), `not_in_play` (an abandon). The guard does not pre-empt them with a blanket `not_in_play`.
 */
export function timeCallRefusalReason(ctx: TimeCallContext): TimeCalledReason | null {
  // The rule itself is the import-free presence rules' (ruling "Task 12 N1/N2"), which the matrix model's twin imports too.
  return timeCallGuardReason({ stageKind: ctx.stageKind, admitted: () => timeCallAdmitted(ctx.module, ctx.cfg), fixtureStatus: ctx.fixtureStatus });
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
