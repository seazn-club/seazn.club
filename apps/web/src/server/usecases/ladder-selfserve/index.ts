import "server-only";
// What the players of a ladder do themselves (W7b PR 2, RB7-D7..D13; plan 2026-12-27-w7b-ladder-pr2-selfserve.md): signed in, on their own
// challenges, in clubs they hold no role in. The organiser's half of the same steps is here too. Outside ladder/ on purpose: confirming a result
// scores a match, and scoring imports ladder/.
//
//   acting.ts         who may act for an entrant: the player, either of a pair, a team's captain
//   challenge-row.ts  one challenge under its locks, and the one reading of what the clock may do: a report waits, counts by itself, a late reply loses
//   challenge.ts      send a challenge, accept one (the player, or the organiser for them)
//   result.ts         report, confirm (by the other side, the organiser, or the clock), dispute, and the walkover of a challenge nobody answered
//   deadline-sweep.ts the hourly pass over the dates: what counts by itself now, and who is reminded
//   mine.ts           a player's ladders, in one call
//   queue.ts          what waits on the organiser
//
// The emails these owe are queued in ladder/notices.ts, inside each write's transaction.

export { ladderActorsOf, ladderSeatsOf } from "./acting";
export { acceptChallenge, acceptChallengeAsOrganiser, challengeAsPlayer } from "./challenge";
export { confirmResult, confirmResultAsOrganiser, confirmUnansweredResult, disputeResult, reportResult } from "./result";
export { myLadders } from "./mine";
export type { MyLadder, MyLadderBlock, MyLadderChallenge, MyLadders, ShownReport } from "./mine";
export { sweepLadderDeadlines } from "./deadline-sweep";
export type { LadderDeadlinesReport } from "./deadline-sweep";
export { ladderQueue } from "./queue";
export type { LadderQueueItem } from "./queue";
