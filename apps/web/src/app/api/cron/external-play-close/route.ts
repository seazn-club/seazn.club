import { headers } from "next/headers";
import { handler } from "@/lib/http";
import { HttpError } from "@/lib/errors";
import { closeNoShows } from "@/server/usecases/external-play";
// The answer's type, from its own module: apps/cron-worker/test/drift.test.ts reads the modules this route imports for the numeric
// `failed` the Worker counts (R3), and the barrel above only re-exports.
import type { NoShowCloseReport } from "@/server/usecases/external-play/sweep";

/** POST /api/cron/external-play-close - ONE PASS of the no-show close (owner 2026-12-22: a board closes about 30 s after its check-in ends): the
 *  external-play sweep's no-show and the time limit of an extra game of a drawn knockout, and nothing else, so it answers in seconds and waits for
 *  neither Lichess nor RealtimeKit (usecases/external-play/sweep/close-pass.ts). The 5-minute sweep (/api/cron/external-play) still closes no-shows with the rest of its jobs.
 *
 *  Answers the pass's report (counts, and failures by code, never a message). The cron Worker counts `failed`; `skipped` (a pass was still
 *  working) and `deferred` (its time ran out with boards left) are not failures. Schedule: apps/cron-worker/src/schedule.ts, every firing of the
 *  env's fast trigger and again 30 s later, and only while the work gate, `cron_gate()`, says a board is past its check-in, or an extra game past its limit, and not closed. Never
 *  retried (the next pass is the retry).
 *
 *  Cron-shaped like /api/cron/external-play: x-cron-secret header (CRON_SECRET), 503 when it is unset BEFORE 401 on a mismatch. */
export async function POST() {
  return handler(async (): Promise<NoShowCloseReport> => {
    const secret = process.env.CRON_SECRET;
    if (!secret) throw new HttpError(503, "CRON_SECRET is not configured");
    const given = (await headers()).get("x-cron-secret");
    if (given !== secret) throw new HttpError(401, "Bad cron secret");
    return closeNoShows();
  });
}
