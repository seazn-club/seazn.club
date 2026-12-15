// The Advanced disclosure's pure rules (scheduling board redesign, Task 1).
//
// The bulk scheduling tools (Auto-schedule, Re-flow, Improve times, AI schedule,
// whole-day shift) sit behind one closed "Advanced" control. Two questions are
// answered here so the toolbar only has to ask them: what stays in the open, and
// how many times an organiser set by hand a bulk run could still move.
import type { BoardFixture } from "./types";

/**
 * Which tools the toolbar shows outside the disclosure and inside it.
 *
 * - `standaloneAuto`: while the active stage has NOTHING scheduled, a lone
 *   Auto-schedule button stays visible. There is nothing to disturb yet, and it
 *   is the first-time organiser's way in; they must not have to find a closed
 *   control to schedule a new stage.
 * - `bulkDayTools`: the whole-day shift lives in the disclosure on the division
 *   board only (`single`); the competition board has no whole-day row.
 */
export function advancedToolsLayout(i: { single: boolean; scheduledInStage: number }): {
  standaloneAuto: boolean;
  bulkDayTools: boolean;
} {
  return { standaloneAuto: i.scheduledInStage === 0, bulkDayTools: i.single };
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
