import { headers } from "next/headers";
import { handler } from "@/lib/http";
import { HttpError } from "@/lib/errors";
import { premintExternalPlay } from "@/server/usecases/external-play";
// The answer's type, from its own module: apps/cron-worker/test/drift.test.ts reads the modules this route imports for
// the numeric `failed` and `skipped` the Worker counts (R3), and the barrel above only re-exports.
import type { PremintReport } from "@/server/usecases/external-play/premint";

/** POST /api/cron/external-play-premint - ONE PASS of the pre-mint job (check-in capacity spec 2026-11-05 §11, plan 2
 *  Task 5): makes the video rooms of every board of an UNOPENED round in an online, camera-on division before the round's
 *  check-in window opens, nearest round first, a vendor call a second, so a player's first claim finds its room waiting.
 *  It makes rooms and only rooms (never a participant, never an adoption: the claim's) and is OFF unless
 *  EXTERNAL_PLAY_PREMINT is exactly "1" (premint.ts): with the flag off the pass answers `disabled: 1` and makes no vendor
 *  call. Answers the pass's report (counts, and failures by code - never a message). The cron Worker counts `failed` (a
 *  board's room that could not be made; a vendor that is down is at most PREMINT_FAILURES_BEFORE_BREAK of them a pass,
 *  then the rest is deferred; and an organisation whose freeze could not be read is ONE of them, code `freeze_unreadable`, with
 *  the rest of its rows deferred) and `skipped` (1 when another pass held the lock: a pass that overlaps the next firing ran
 *  for a minute) as failures; `disabled`, `windowsOpen` and `deferred` are not. `deferred` is rows that wait for the next pass
 *  and keep their place: a budget or the platform's bucket ran out, the club is not offered online chess, the competition is
 *  billing-frozen, or an open window. The report is returned as it is: a failed pass is a 200 whose body the Worker reads, never
 *  swallowed here.
 *  Schedule: apps/cron-worker/src/schedule.ts, EVERY firing of the env's fast trigger (every minute on both envs; stg's work gate,
 *  `cron_gate()`, holds the call back while no board this pass could want is waiting (its own candidate rule, repeated in SQL: a started
 *  or paired fixture of an online, camera-on division with a paid or frozen package, its round never opened, a side with no room yet; the
 *  flag, the club's offer, a billing freeze and the open window are not visible to SQL, so with the flag off the key can stay true and
 *  the pass answers `disabled` each minute) and adds a second pass half a minute in, and falls back to
 *  every 5th minute when it cannot answer), never retried (the next firing is the retry; the pass's lock answers an overlap with `skipped`).
 *  Cron-shaped like /api/cron/external-play: x-cron-secret header (CRON_SECRET), 503 when it is unset BEFORE 401 on a
 *  mismatch, so an unset secret can never read as "no auth required". The pass runs with the production defaults ALONE:
 *  every org, the real clock, the real RealtimeKit - never a test seam. */
export async function POST() {
  return handler(async (): Promise<PremintReport> => {
    const secret = process.env.CRON_SECRET;
    if (!secret) throw new HttpError(503, "CRON_SECRET is not configured");
    const given = (await headers()).get("x-cron-secret");
    if (given !== secret) throw new HttpError(401, "Bad cron secret");
    return premintExternalPlay();
  });
}
