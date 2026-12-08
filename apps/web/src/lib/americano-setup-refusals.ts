// W7a app PR B Task 7 (RB7-E3, E8): an americano's or mexicano's setup refused by name - no court, or no round. Import-free, so the stage
// schema (`server/api-v1/schemas/stages.ts`, loaded bare by the OpenAPI generator under strip-types) refuses with these sentences, `http.ts`
// reads the sentence back as the code, and the engine's own refusal of the same input at a draw (`lib/americano-engine-refusal.ts`) says
// the same thing under the same code. The organiser reads it in their language off the code (`lib/americano-error.ts`).

export const AMERICANO_NEEDS_COURT = "AMERICANO_NEEDS_COURT";

/** App PR B Task 10 fix round 1 (I-3): the most courts a session can fill - ⌊AMERICANO_MAX_PLAYERS ÷ 4⌋ = ⌊32 ÷ 4⌋, four players a court.
 *  Typed here (this file is import-free, read bare by the OpenAPI generator); americano-panel-w7b.test.tsx pins it to the engine's cap. */
export const AMERICANO_MAX_COURTS = 8;
/** T15 F9 (RB7-E8; ruling F9): an americano's round count, inclusive, at every door that takes it. The engine declares no limit, so the top
 *  is the app's: 60 rounds, a 12-hour night at 12 minutes a round. A stage stored past it keeps its rounds (asked of a body, never at a draw). */
export const AMERICANO_ROUNDS = { min: 1, max: 60 } as const;
export const AMERICANO_ROUNDS_INVALID = "AMERICANO_ROUNDS_INVALID";
/** App PR B Task 10 fix round 2 (N2): more courts than a session can fill, refused by name at every door that takes `courtCount`. */
export const AMERICANO_COURTS_INVALID = "AMERICANO_COURTS_INVALID";
/** Fix round 2 (m5, ruling "Task 10 m5"): once the night has started, an add the session cannot seat - not exactly one person (a name
 *  typed with no person picked, a pair, a team) - is refused by name instead of sitting out the whole night with no message. */
export const AMERICANO_LATE_ENTRY_NEEDS_PERSON = "AMERICANO_LATE_ENTRY_NEEDS_PERSON";

/** T15 fix round 2 (the O-1 sweep): an edit that would make a started session's entry another player. The points already played belong to the
 *  one it holds, so the entry keeps them: withdraw them, then add the other. */
export const AMERICANO_ROSTER_LOCKED = "AMERICANO_ROSTER_LOCKED";

/** T15 fix round 3 (D-1): the roster, status, Withdraw or Delete of a pair the draw itself made to seat two players. */
export const AMERICANO_SESSION_PAIR = "AMERICANO_SESSION_PAIR";
export const AMERICANO_SESSION_PAIR_EN = "The draw made this pair to seat two players. Change or withdraw the player's own entry instead.";

/** The server's English for each (the envelope carries no locale). */
export const AMERICANO_NEEDS_COURT_EN = "Choose at least one court.";
export const AMERICANO_ROUNDS_INVALID_EN = `Choose between ${AMERICANO_ROUNDS.min} and ${AMERICANO_ROUNDS.max} rounds.`;
export const AMERICANO_COURTS_INVALID_EN = `Choose at most ${AMERICANO_MAX_COURTS} courts: ${AMERICANO_MAX_COURTS * 4} players fill ${AMERICANO_MAX_COURTS}.`;
export const AMERICANO_LATE_ENTRY_NEEDS_PERSON_EN =
  "The session has started, so a late arrival joins it as one player: pick one person from Players for them.";

export const AMERICANO_ROSTER_LOCKED_EN =
  "The session has started, so this entry keeps its player. Withdraw them, then add the other player as a new entry.";

/** The most courts `players` can fill - four a court, at least one, at most AMERICANO_MAX_COURTS. The settings card's Courts stepper's top. */
export function americanoCourtsMax(players: number): number {
  return Math.max(1, Math.min(Math.floor(players / 4), AMERICANO_MAX_COURTS));
}

/** The courts a NEW session is drawn on (fix round 1, I-3; closes T7's C1): the venue courts the organiser picked in the builder, never
 *  more than the players fill (`americanoCourtsMax`). The builder's drafts carry it as `config.courtCount`, so the estimate, Generate and
 *  the settings card read one number. */
export function americanoCourtsFor(players: number, picked: number): number {
  return Math.max(1, Math.min(Math.floor(picked), americanoCourtsMax(players)));
}
