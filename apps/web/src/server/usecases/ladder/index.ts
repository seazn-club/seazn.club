import "server-only";
// The ladder's log (W7b, RB7-D3): the ladder's order is replayed from its confirmed events (`ladder_events`, V607), and
// `stages.config.ladder_order` is only a cache of that replay. Nothing outside this folder writes either of them, nor
// `ladder_challenges`.
//
//   log.ts         the one loader (`loadLadder`, which also puts a result the log missed on it), the writers (a match's result, an
//                  organiser's event, the entrants who are missing)
//   book.ts        everything the rules read, loaded once, and the rules: who may be challenged now, who may be placed on a rung
//   challenges.ts  the row a challenge leaves, and how one ends with no result
//   players.ts     a player leaves, is Away, is put on a rung; and what a replaced stage hands on of that
//   table.ts       the ladder's standings: its rungs, top first
//   view.ts        what a screen draws: the organiser's ladder and the public page's, each in one call
//
// Who judges what: "has this ladder started" and "who is on it" are questions to the log, never to the cache. A writer holds the division's
// `division:` lock, save the result hook, which holds its match's `fixture:`.

export { LadderWriteRefused, appendLadderEvent, joinMissingEntrants, ladderInUse, loadLadder, recordLadderMatch, recordLadderResult } from "./log";
export type { Ladder, LadderResultRecord, LadderWriteRefusal } from "./log";
export { FINISHED, challengeRefusal, openLadderBook, refused } from "./book";
export type { LadderBook, LadderRefusal } from "./book";
export { cancelChallenge, recordChallenge } from "./challenges";
export { leaveLadder, placeOnRung, refoldStoredTable, restoreStanding, setAway, standingOf } from "./players";
export type { LadderStanding } from "./players";
export { isLadderTable, ladderTable } from "./table";
export { organiserLadder, publicLadder } from "./view";
export type { LadderBlock, LadderPlayer, OrganiserLadder, OrganiserLadderRung, PublicLadder } from "./view";
