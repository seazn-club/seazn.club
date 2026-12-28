import "server-only";
// The ladder's log (W7b, RB7-D3): the ladder's order is replayed from its confirmed events (`ladder_events`, V607), and
// `stages.config.ladder_order` is only a cache of that replay. Nothing outside this folder writes either of them, nor
// `ladder_challenges`.
//
//   log.ts         the one loader (`loadLadder`, which also puts a result the log missed on it), the writers (a match's result, an
//                  organiser's event, the entrants who are missing)
//   book.ts        everything the rules read, loaded once, and the rules: who may be challenged now, who may be placed on a rung
//   challenges.ts  the row a challenge leaves, and how one ends with no result
//   deadlines.ts   the dates a challenge is held to: the end of a day on the club's clock
//   notices.ts     the emails a challenge owes, queued inside the write that owes them
//   players.ts     a player leaves, is Away, is put on a rung; and what a replaced stage hands on of that
//   table.ts       the ladder's standings: its rungs, top first
//   view.ts        what the organiser's screen draws, in one call
//   public-view.ts what the public page draws, in one call, and the last result every ladder screen shows. Imported by its path, never from here: it reads through public-site/, and
//                  re-exported it would close an import cycle through every writer that imports this folder
//
// What a player does on their own ladder is ladder-selfserve/, which reads scoring.ts and so stays outside this folder.
//
// Who judges what: "has this ladder started" and "who is on it" are questions to the log, never to the cache. A writer holds the division's
// `division:` lock, save the result hook, which holds its match's `fixture:`.

export { LadderWriteRefused, appendLadderEvent, joinMissingEntrants, ladderInUse, loadLadder, recordLadderMatch, recordLadderResult } from "./log";
export type { Ladder, LadderResultRecord, LadderWriteRefusal } from "./log";
export { FINISHED, challengeRefusal, openLadderBook, readLadderBook, refused } from "./book";
export type { LadderBook, LadderRefusal } from "./book";
export { cancelChallenge, recordChallenge } from "./challenges";
export { dueInDays } from "./deadlines";
export { noticeLadder } from "./notices";
export { leaveLadder, placeOnRung, refoldStoredTable, restoreStanding, setAway, standingOf } from "./players";
export type { LadderStanding } from "./players";
export { isLadderTable, ladderTable } from "./table";
export { blockOf, organiserLadder } from "./view";
export type { LadderBlock, LadderPlayer, OrganiserLadder, OrganiserLadderRung } from "./view";
