// The Advanced disclosure's pure rules (scheduling board redesign, Task 1).
//
// The bulk scheduling tools (Auto-schedule, Re-flow, Improve times, AI schedule,
// whole-day shift) sit behind one closed "Advanced" control, Auto-schedule
// included in every state. The warnings before a bulk change are counted here:
// how many hand-timed matches a solver run could still move, and how many matches
// the whole-day shift will move.
import { dayKey } from "@/lib/schedule-board";
import { boardMovable, type BoardFixture } from "./types";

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
