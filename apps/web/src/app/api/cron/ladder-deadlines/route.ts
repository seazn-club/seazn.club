import { headers } from "next/headers";
import { handler } from "@/lib/http";
import { HttpError } from "@/lib/errors";
import { sweepLadderDeadlines, type LadderDeadlinesReport } from "@/server/usecases/ladder-selfserve";

/** POST /api/cron/ladder-deadlines: one pass over the dates of every ladder's open challenges (W7b PR 2 Task 3): a reported result nobody answered
 *  counts, a challenge nobody accepted is a walkover, and a date that is near is reminded of once. Answers the pass's counts, never an id. The cron
 *  Worker counts `failed` as a failure; `skipped` and `deferred` are not.
 *  Schedule: apps/cron-worker/src/schedule.ts, the hourly trigger. 503 when CRON_SECRET is unset, BEFORE 401 on a mismatch, so an unset secret never
 *  reads as "no auth required". */
export async function POST() {
  return handler(async (): Promise<LadderDeadlinesReport> => {
    const secret = process.env.CRON_SECRET;
    if (!secret) throw new HttpError(503, "CRON_SECRET is not configured");
    if ((await headers()).get("x-cron-secret") !== secret) throw new HttpError(401, "Bad cron secret");
    return sweepLadderDeadlines();
  });
}
