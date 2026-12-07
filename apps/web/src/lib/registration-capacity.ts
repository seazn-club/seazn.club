// The refusal of a registration capacity the plan does not allow. Dependency-light, so the server's save, the organiser's panel and the
// tests read ONE code and ONE producer, never a second hand-kept copy.
import { HttpError } from "@/lib/errors";

/** 422: a NEW registration capacity is above the plan's per-division entrant limit. The error body carries `limit`. A capacity the division
 *  already holds above the limit is not new: it saves unchanged or lowered, and is refused only when raised. */
export const CAPACITY_OVER_PLAN_CODE = "CAPACITY_OVER_PLAN";

/** 422 CAPACITY_OVER_PLAN carrying `limit`: the sentence says what the limit counts and when it applies; the organiser's screen says it in
 *  their own language from the code and the limit (`reg.hub.config.capacityOverPlan`, plural on the limit). */
export function capacityOverPlanError(limit: number): HttpError {
  return new HttpError(
    422,
    `A registration capacity cannot be raised above the plan's per-division entrant limit (${limit}).`,
    CAPACITY_OVER_PLAN_CODE,
    { limit },
  );
}
