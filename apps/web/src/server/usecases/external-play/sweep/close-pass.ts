import "server-only";
import { NO_SHOW_CLOSE_AFTER_MS, NO_SHOW_CLOSE_WITHIN_MS } from "@/server/external-play/window";
import { NO_SHOW_CLOSE_BUDGET_MS } from "./pass-limits";
import { lateBy, noShowCandidates, ruleNoShows } from "./no-show";
import { settleStages } from "./stage-settle";
import { startPass, type SweepDeps, type SweepReport } from "./pass";
import { underPassLock } from "./pass-lock";

// ─── The no-show close: the sweep's job 1 on its own, about every 30 seconds ─────────────────────────────────────────
//
// Owner 2026-12-22: a board whose check-in has ended is closed about 30 s later, not at the next 5-minute sweep. The cron Worker calls this
// pass on every firing and again half a minute later, and only while `cron_gate()`'s `external-play-close` key says a board is waiting.
//
// It is the sweep's OWN no-show (`noShowCandidates`, `noShow`), so the ruling, the holds and the races are decided in one place. What differs:
//   - the boards: NO_SHOW_CLOSE_AFTER_MS past their own deadline, and not for longer than NO_SHOW_CLOSE_WITHIN_MS. The gate asks the same, so a board nobody can
//     close wakes the app for that long and no longer; the 5-minute sweep, which has no such bound, keeps it.
//   - the time: no board is STARTED after NO_SHOW_CLOSE_BUDGET_MS. The rest is `deferred` and the next pass goes on with it: a closed board
//     has left the candidates, so nothing is done twice and nothing has to be remembered.
//   - a forfeit the engine refuses is this pass's `failed` and is not counted: only the sweep counts to NO_SHOW_REFUSALS_BEFORE_HOLD, so a
//     refused board reaches the organiser after three sweeps as before, not after a minute and a half.
//   - the lock is its own. The sweep therefore never reports `skipped` (a failure to its monitor) because of this pass, and may run at the same
//     moment: `noShow` looks at each board again before it rules, and the ledger takes one forfeit per board (its idempotency key).
// After its last board it stores each stage's table once (stage-settle.ts), and the gate calls it for a table still owed too, with no board to close.
// No Lichess and no RealtimeKit request is made here: a closed board's room and its strays stay the sweep's.

/** The one-pass-at-a-time lock's name. Not the sweep's. */
const NO_SHOW_CLOSE_LOCK = "external-play-close";

/** The cron Worker reads `data.failed` alone (apps/cron-worker/src/schedule.ts); every count is a number, as the sweep's are. */
export type NoShowCloseReport = {
  /** 1: a pass of this job was still working, so this one looked at nothing. The ordinary shape of a big round, not a failure. */
  skipped: number;
  /** Boards past their deadline this pass found, the `deferred` ones included. */
  scanned: number;
  /** Boards closed: the walkover, or the 0-0 when neither player came. */
  noShows: number;
  /** Boards the ruling gave to the organiser instead. */
  heldForOrganiser: number;
  /** Boards not started because the pass's time ran out. The next pass reaches them. */
  deferred: number;
  /** `failures.length`. */
  failed: number;
  failures: SweepReport["failures"];
};

export type NoShowCloseDeps = Pick<SweepDeps, "now" | "orgIds" | "serialise" | "wallClock">;

export async function closeNoShows(deps: NoShowCloseDeps = {}): Promise<NoShowCloseReport> {
  if (deps.serialise === false) return closePass(deps);
  return (
    (await underPassLock(NO_SHOW_CLOSE_LOCK, () => closePass(deps))) ?? { skipped: 1, scanned: 0, noShows: 0, heldForOrganiser: 0, deferred: 0, failed: 0, failures: [] }
  );
}

async function closePass(deps: NoShowCloseDeps): Promise<NoShowCloseReport> {
  const pass = startPass(deps);
  const due = (await noShowCandidates(pass)).filter((c) => lateBy(pass, c) >= NO_SHOW_CLOSE_AFTER_MS && lateBy(pass, c) <= NO_SHOW_CLOSE_WITHIN_MS);
  await ruleNoShows(pass, due, NO_SHOW_CLOSE_BUDGET_MS, { countRefusals: false });
  await settleStages(pass);
  const { scanned, noShows, heldForOrganiser, deferred, failures } = pass.report;
  return { skipped: 0, scanned, noShows, heldForOrganiser, deferred, failed: failures.length, failures };
}
