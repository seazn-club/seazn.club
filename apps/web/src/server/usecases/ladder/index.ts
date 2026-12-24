import "server-only";
// The ladder's log (W7b, RB7-D3): the ladder's order is replayed from its confirmed events (`ladder_events`, V607), and
// `stages.config.ladder_order` is only a cache of that replay. Nothing outside this folder writes either of them, nor
// `ladder_challenges`.
//
//   log.ts         the one loader (`loadLadder`, which also puts a result the log missed on it), the writers (a match's result, an
//                  organiser's event, the entrants who are missing)
//   challenges.ts  who may be challenged now (RB7-D15, D18), and the row a challenge leaves
//   table.ts       the ladder's standings: its rungs, top first
//
// Who judges what: "has this ladder started" and "who is on it" are questions to the log, never to the cache.

export { LadderWriteRefused, appendLadderEvent, joinMissingEntrants, loadLadder, recordLadderMatch, recordLadderResult } from "./log";
export type { Ladder, LadderResultRecord, LadderWriteRefusal } from "./log";
export { recordChallenge, refuseChallengeTooMany } from "./challenges";
export type { ChallengeAsk } from "./challenges";
export { isLadderTable, ladderTable } from "./table";
