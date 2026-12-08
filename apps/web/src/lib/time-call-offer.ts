// W7a app PR B Task 10 (RB7-T1, T2, T5, T6, S1; R24 pick 2 "A", owner 332): whether a scorer door offers "Call time", and the score
// its confirm names ("Call time at {home}–{away}?").
//
// ONE predicate for every door (the organiser's console and the device link) and the server: the app guard the append asks before the
// fold (`timeCallRefusalReason`, lib/time-called-policy.ts - an americano/mexicano stage, a cfg the engine reads as timed through
// `timeCallAdmitted(module, cfg)`, the match under way) plus "not decided yet" (a decided match is the engine's to refuse:
// `already_decided`, `time_called`). The round length (`americanoTiming`) only LABELS the control; it never gates it (RB7-T6: no
// product clock, the round length is shown).
//
// The confirm's score is the one the Time will stand at: the engine's own points reader (`module.americano.pointsWon`, the unit the
// kernel's `TimeCall` records) over the state the door shows - the higher side wins, a level score is a draw (X-DR-1).
//
// No `server-only`: pure, read by the console, the device pad and the tests.
import type { timeCallAdmitted } from "@seazn/engine/core";
import { timeCallRefusalReason } from "@/lib/time-called-policy";

type TimeModule = Parameters<typeof timeCallAdmitted>[0] & {
  readonly americano?: { pointsWon(state: never): { home: number; away: number } };
};

export interface TimeCallOfferInput {
  readonly module: TimeModule | null;
  /** The cfg the fixture folds under (the resolved cfg the door renders the pad against). */
  readonly cfg: unknown;
  readonly stageKind: string | null | undefined;
  /** The fixture's live status (`/state`). */
  readonly status: string;
  /** True once the match has an outcome (or is abandoned): nothing is left to call Time on. */
  readonly decided: boolean;
  /** The folded state the door shows (`/state.state`): the Time's score is read off it. */
  readonly state: unknown;
}

/** What the door's "Call time" confirm says: the points each side has now, and who the Time would make the winner (null: a draw). */
export interface TimeCallOffer {
  readonly home: number;
  readonly away: number;
  readonly winner: "home" | "away" | null;
}

/** The offer, or null when the door must not show the control. A state the module cannot read gives no offer rather than a guess. */
export function timeCallOffer(input: TimeCallOfferInput): TimeCallOffer | null {
  // "In play" is the status the fold writes for a started, undecided match: a scheduled match is the guard's `not_in_play`, and an
  // abandoned, forfeited or decided one has nothing left to call Time on.
  if (input.module === null || input.decided || input.status !== "in_play") return null;
  const reason = timeCallRefusalReason({ stageKind: input.stageKind ?? null, module: input.module, cfg: input.cfg, fixtureStatus: input.status });
  if (reason !== null) return null;
  const points = input.module.americano;
  if (points === undefined || input.state === null || input.state === undefined) return null;
  let won: { home: number; away: number };
  try {
    won = points.pointsWon(input.state as never);
  } catch {
    return null;
  }
  if (!Number.isFinite(won.home) || !Number.isFinite(won.away)) return null;
  return { home: won.home, away: won.away, winner: won.home > won.away ? "home" : won.away > won.home ? "away" : null };
}
