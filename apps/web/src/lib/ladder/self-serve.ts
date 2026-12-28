// What a player may be told when a step on their own ladder challenge is refused, and how long a reported result waits (W7b PR 2, RB7-D7..D11).
// No `server-only`: a screen says the codes in the reader's language. The ladder's own refusals of a challenge are lib/ladder-error.ts's.

/** A reported result nobody has confirmed or disputed counts after this long (RB7-D10). */
export const REPORT_STANDS_AFTER_HOURS = 48;

/** How often a side may change the score it reported, over the whole challenge (owner, 2026-12-28; `ladder_challenges.report_changes`, V608). The first
 *  report is no change. */
export const REPORT_CHANGES_MAX = 3;

/** The most a player may write when they dispute a result (`ladder_challenges.dispute_note`, V608). */
export const DISPUTE_NOTE_MAX = 500;

/** Each refusal's status and the server's own English. 403: not theirs to do. 409: the challenge or the division is not at that step. */
export const SELF_SERVE_REFUSALS = {
  LADDER_NOT_YOURS: { status: 403, en: "Only the player, either player of a pair, or a team's captain may do this." },
  LADDER_NOT_STARTED: { status: 409, en: "This division has not started yet." },
  LADDER_CHALLENGE_CLOSED: { status: 409, en: "This challenge is over." },
  LADDER_MATCH_UNDER_WAY: { status: 409, en: "The organiser is already scoring this match." },
  LADDER_CHALLENGE_ALREADY_ACCEPTED: { status: 409, en: "This challenge has been accepted already." },
  LADDER_CHALLENGE_NOT_ACCEPTED: { status: 409, en: "This challenge has not been accepted yet." },
  LADDER_ALREADY_REPORTED: { status: 409, en: "A result has been reported already and waits to be confirmed." },
  LADDER_REPORT_DISPUTED: { status: 409, en: "This result is disputed: the organiser decides it." },
  LADDER_NO_REPORT: { status: 409, en: "No reported result waits on this challenge." },
  LADDER_REPORT_CHANGED: { status: 409, en: "The reported score has changed since you opened this page." },
  LADDER_REPORT_CHANGE_LIMIT: { status: 409, en: `The score of this match has already been changed ${REPORT_CHANGES_MAX} times, so it cannot be changed again.` },
  LADDER_OWN_REPORT: { status: 403, en: "The other side confirms or disputes a result you reported." },
  LADDER_REPORT_TOO_NEW: { status: 409, en: "The other side still has time to answer this result." },
  LADDER_NOBODY_TO_ANSWER: { status: 409, en: "Nobody on the other side can answer this result: the organiser decides it." },
  LADDER_SCORE_INVALID: { status: 422, en: "This is not a finished score for this match." },
  LADDER_TOSS_DIFFERS: { status: 422, en: "The toss recorded for this match put the other side in to bat first." },
} as const satisfies Record<string, { status: number; en: string }>;

export type SelfServeRefusalCode = keyof typeof SELF_SERVE_REFUSALS;
