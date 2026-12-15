// The Advanced disclosure's pure rules (scheduling board redesign, Task 1).
//
// The bulk scheduling tools (Auto-schedule, Re-flow, Improve times, AI schedule,
// whole-day shift) sit behind one closed "Advanced" control. Two questions are
// answered here so the toolbar only has to ask them: what stays in the open, and
// how many times an organiser set by hand a bulk run could still move.
import { dayKey } from "@/lib/schedule-board";
import { roundBarrierFor } from "@/lib/round-barrier";
import { boardMovable, type BoardFixture } from "./types";

/**
 * Which tools the toolbar shows outside the disclosure and inside it.
 *
 * - `standaloneAuto`: while the active stage has NOTHING scheduled, a lone
 *   Auto-schedule button stays visible. There is nothing to disturb yet, and it
 *   is the first-time organiser's way in; they must not have to find a closed
 *   control to schedule a new stage. A stage paired round by round keeps it in
 *   view as well while its newest round waits to be scheduled
 *   ({@link latestRoundWaiting}).
 * - `bulkDayTools`: the whole-day shift lives in the disclosure on the division
 *   board only (`single`); the competition board has no whole-day row.
 */
export function advancedToolsLayout(i: {
  single: boolean;
  scheduledInStage: number;
  latestRoundWaiting: boolean;
}): {
  standaloneAuto: boolean;
  bulkDayTools: boolean;
} {
  return { standaloneAuto: i.scheduledInStage === 0 || i.latestRoundWaiting, bulkDayTools: i.single };
}

/**
 * Whether a stage paired round by round (Swiss, americano, mexicano: the kinds
 * the scheduler gives an end barrier between rounds, `roundBarrierFor`) has a
 * newest round with matches and none of them on the board yet. Each new round
 * is such a moment, so Auto-schedule stays in the open for it; once any match
 * of the round is scheduled it goes back inside Advanced. A league, a group or
 * a knockout has all its rounds up front and never answers yes. A bye line
 * takes no time, so it neither makes a round "waiting" nor holds one open.
 */
export function latestRoundWaiting(
  fixtures: readonly Pick<BoardFixture, "stage_id" | "round_no" | "scheduled_at" | "bye_line">[],
  stage: { id: string; kind: string },
): boolean {
  if (roundBarrierFor(stage.kind) === undefined) return false;
  const matches = fixtures.filter((f) => f.stage_id === stage.id && f.bye_line !== true);
  if (matches.length === 0) return false;
  const latest = Math.max(...matches.map((f) => f.round_no));
  return matches.filter((f) => f.round_no === latest).every((f) => f.scheduled_at === null);
}

/** The `schedule_source` a hand move writes (`usecases/schedule/move.ts`). */
const HAND_TIMED = "manual";

/**
 * How many matches of `stageId` an organiser timed by hand, that are on the
 * board, and that are NOT locked — the ones a bulk tool is free to move.
 */
export function handTimedAtRisk(
  fixtures: readonly Pick<
    BoardFixture,
    "stage_id" | "scheduled_at" | "schedule_source" | "schedule_locked"
  >[],
  stageId: string,
): number {
  return fixtures.filter(
    (f) =>
      f.stage_id === stageId &&
      f.scheduled_at !== null &&
      f.schedule_source === HAND_TIMED &&
      !f.schedule_locked,
  ).length;
}

/**
 * How many matches the whole-day shift will actually move on `day` (a `dayKey`):
 * exactly the ones `bulkMove` (`use-board-actions.ts`) sends a request for. It
 * skips a card with no start, one on another day, and every card the board may
 * not move (`boardMovable`: not `scheduled`, a held result, a bye line), so the
 * number the organiser confirms is the number that moves.
 */
export function dayMoveCount(
  fixtures: readonly Pick<BoardFixture, "scheduled_at" | "status" | "held" | "bye_line">[],
  day: string,
): number {
  return fixtures.filter(
    (f) => f.scheduled_at !== null && dayKey(f.scheduled_at) === day && boardMovable(f),
  ).length;
}
