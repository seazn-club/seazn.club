import "server-only";
// The after-commit work of a result a server writer put on one match's ledger in its own transaction (`appendEventInTx`), rather than through
// `scoreEvent`: an americano no-show (americano-off-script.ts) and a ladder player's confirmed result (ladder-selfserve/). One copy, so such a
// result behaves as a scorer's does.
import { EVENTS } from "@/lib/analytics-events";
import { captureServer } from "@/lib/posthog-server";
import { divisionMessages, fixtureMessage, publishFixtureUpdate } from "@/lib/realtime";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { AppendResult, FirstResult } from "@/server/engine-db/append-event";
import { log } from "@/server/logger";
import { broadcastWithMatchDay } from "./match-day-nudges";
import { schedulePlayerStatsRefresh } from "./player-stats-refresh";

/** One append, as `appendEvent` would see it after its commit (its logs and its RESULT_ENTERED capture). */
interface Appended {
  appended: AppendResult;
  firstResult: FirstResult | null;
}

export interface WrittenResult {
  divisionId: string;
  /** The appends, in ledger order; empty when the ledger was left alone. */
  appends: Appended[];
  /** The fixtures whose seat the appends emptied (`AppendResult.released`). */
  released: string[];
}

/** What `scoreEvent` runs after a decision (scoring.ts), once for the whole write: the player-stats refresh, the decision's hooks (`onDecided`:
 *  the table, the ladder, the bracket, the stage's auto-advance), the discipline fold and the news draft, then the public caches and the
 *  pushes. A write that left the ledger alone moves no decision, so it only drops the caches and pushes. The write already stands: a hook that
 *  fails is logged by name, except `onDecided`'s own fill, which stays loud as it is for a score; the caches always go last (`finally`).
 *  `what` names the write in those logs. */
export async function afterResultWritten(auth: AuthCtx, fixtureId: string, written: WrittenResult, what: string): Promise<void> {
  // At the call, never at module load: see americano-off-script.ts.
  const { invalidatePublicCache, onDecided, refreshDiscipline, refreshNews } = await import("./scoring");
  for (const a of written.appends) await afterAppend(auth.orgId, fixtureId, a);
  const ledgerMoved = written.appends.length > 0;
  let advanced: readonly string[] = written.released;
  try {
    if (ledgerMoved) {
      schedulePlayerStatsRefresh(auth.orgId, { fixtureId });
      const filled = await onDecided(auth, fixtureId, { autoAdvance: true, standingsCause: "result" });
      advanced = [...written.released, ...filled.filter((id) => !written.released.includes(id))];
      try {
        await refreshDiscipline(auth, fixtureId);
      } catch (err) {
        log.error({ err, event: "discipline_refresh_failed", fixtureId }, `${what}: the discipline fold did not run (the ${what} stands)`);
      }
      await refreshNews(auth, fixtureId);
    }
  } finally {
    await invalidatePublicCache(
      auth.orgId,
      fixtureId,
      ledgerMoved,
      (scope) => {
        broadcastWithMatchDay(
          scope?.matchDay,
          [fixtureMessage(fixtureId, "event"), ...(scope ? divisionMessages(scope.divisionId, "score") : []), ...advanced.map((id) => fixtureMessage(id, "schedule"))],
          "score",
        );
      },
      advanced,
    ).catch((err: unknown) => {
      log.error({ err, fixtureId, divisionId: written.divisionId }, `${what}: public cache invalidation failed (the ${what} stands)`);
      void publishFixtureUpdate(fixtureId, "event");
    });
  }
}

/** `appendEvent`'s after-commit half for one append this writer made in its own transaction (append-event.ts, after its `withTenant`):
 *  the "scoring event appended" log, the "fixture decided" log, and the activation funnel's RESULT_ENTERED capture when the append is
 *  the fixture's first result - so a match decided here is counted exactly as one a scorer decides. Kept line for line with append-event.ts,
 *  whose own copy also serves quick matches; neither writer here can reach one. */
async function afterAppend(orgId: string, fixtureId: string, { appended, firstResult }: Appended): Promise<void> {
  log.info(
    {
      fixtureId,
      sportKey: appended.sportKey,
      eventType: appended.event.type,
      seq: appended.seq,
      phase: (appended.state as { phase?: unknown }).phase ?? null,
      status: appended.status,
    },
    "scoring event appended",
  );
  if (firstResult !== null) {
    log.info(
      {
        fixtureId,
        sportKey: firstResult.sportKey,
        kind: (appended.outcome as { kind?: unknown }).kind ?? null,
        method: (appended.outcome as { method?: unknown }).method ?? null,
      },
      "fixture decided",
    );
    await captureServer({
      event: EVENTS.RESULT_ENTERED,
      distinctId: firstResult.distinctId,
      orgId,
      properties: {
        sport_key: firstResult.sportKey,
        status: firstResult.status,
        fixture_id: fixtureId,
        source: firstResult.source,
      },
    });
  }
}
