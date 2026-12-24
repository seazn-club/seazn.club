// The external-play sweep (chess in-page board design §3.5, §3.6, §4; Task 13), split from sweep.ts into a folder. This
// barrel re-exports exactly the names sweep.ts exported; a helper one module needs from another is exported from its own
// module and is NOT re-exported here. The jobs import from ./pass only; ./run imports the jobs and ./pass.
//
//   pass.ts             the shared shape: SweepJob / SweepReport / SweepDeps, the budgets, the pass state, `each`,
//                       playableWindow, the "game may be on file" predicate, anchorIfClosedNow, ParkedRoom
//   pass-limits.ts      the pass's two budgets (SWEEP_PASS_BUDGET_MS, SWEEP_RTK_CALLS_PER_PASS), import-free for the load harness;
//                       pass.ts re-exports both; and the no-show ones (NO_SHOW_CLOSE_BUDGET_MS, SWEEP_NO_SHOW_BUDGET_MS)
//   pass-lock.ts        underPassLock: one pass of a job at a time (the sweep's lock and the close's, by name)
//   no-show.ts          job 0 (a fixture no longer playable closes its bridge) and job 1 (the deadline no-show)
//   extra-game-time.ts  the time limit of an extra game of a drawn knockout: a board that waits for its players, or for its game
//   mint-retry.ts       job 2: the mint retry (a 429-throttled create, a stranded board with both players in, an extra game not made)
//   teardown.ts         job 3 (meeting teardown) and job 3b (parked rooms, V460)
//   reconcile.ts        job 4: the reconcile sweep (back-off, the no-truth hold, expectedEndAt)
//   camera-evidence.ts  job 5: the camera evidence after the match
//   arbiter-revoke.ts   job 6: the arbiter watches the server removes - split (check-in capacity R5) into `arbiter_revocation`,
//                       the pass's FIRST job (the safeguarding arms), and `arbiter_revoke` (the TTL and ended-room arms)
//   close-strays.ts     job 7: what a closed board's (withdrawn, voided) create may have left open at Lichess, while it could
//                       still be ours (the recovery's window) - the last network job; its give-up bound
//   run.ts             the pass: the one-pass-at-a-time lock, runPass, sweepExternalPlay
//   close-pass.ts       the no-show close: job 1 and the extra games' time limit, about every 30 s (its own cron route, lock and budget), closeNoShows
//   stage-settle.ts     after job 1, in both passes: the table of each stage whose boards it closed, stored and announced once
export {
  SWEEP_JOBS,
  SWEEP_PASS_BUDGET_MS,
  SWEEP_RTK_CALLS_PER_PASS,
  SWEEP_SETTLING_READS_PER_PASS,
  SWEEP_RECONCILE_BUDGET_MS,
  playableWindow,
} from "./pass";
export type { SweepJob, SweepReport, SweepDeps, ParkedRoom } from "./pass";
export { NO_SHOW_REFUSALS_BEFORE_HOLD } from "./no-show";
export { STRANDED_CREATE_AFTER_MS, __retryCandidates, throttledRetryAt } from "./mint-retry";
export { SWEEP_CADENCE_MS, SWEEP_BACKOFF_CAP_MS, SWEEP_NO_TRUTH_HOLD_AFTER, SWEEP_MOVE_BUDGET, expectedEndAt } from "./reconcile";
export { CAMERA_EVIDENCE_AFTER_MS, CAMERA_EVIDENCE_GIVE_UP_MS } from "./camera-evidence";
export { ARBITER_PARTICIPANT_TTL_MS } from "./arbiter-revoke";
export { sweepExternalPlay } from "./run";
export { closeNoShows } from "./close-pass";
export type { NoShowCloseReport, NoShowCloseDeps } from "./close-pass";
export { NO_SHOW_CLOSE_BUDGET_MS, SWEEP_NO_SHOW_BUDGET_MS } from "./pass-limits";
