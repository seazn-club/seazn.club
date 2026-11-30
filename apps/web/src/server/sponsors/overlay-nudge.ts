// The sponsor roster nudge (per-sport overlay T2 Step 5a; ruling R29, 2026-11-30). The overlay plans its sponsors per
// READ (`server/overlay/load.ts`), and no page polls any more: a roster write — a sponsor created, edited, ticked onto
// the stream, archived, a deal ended or promoted, the rotation switched — reaches an open overlay only if something
// tells it to read. This tells every fixture of the org an overlay could be showing: one `in_play`, or one with a stream
// session in `ACTIVE_STATES`. Each gets one `sponsorsMessage` — its own event, so the scorer pad and the match centre
// (which filter on `state_changed`) never re-read for it.
//
// NOT gated on `realtimePublishEnabled()` (m6-4), unlike its nearest analogues (`schedule/after-write.ts` and
// `match-day-nudges.ts`, which skip their read when publishing is off, as `lib/realtime.ts` recommends): publishing is
// off in CI e2e and locally, and the e2e bridge's bus tap sits inside `broadcast()` BEFORE `publishTarget()`, so a
// gated nudge would never reach the bridge. This always reads and always calls `broadcast()`; `broadcast()` decides
// whether anything leaves the process.
//
// Tail work: every call site is `deferred(() => nudgeSponsorOverlays(orgId))`, after its write commits. Never rejects
// — the write has committed, so a failed read is captured and resolves 0; the page catches up on its next join or score.
import "server-only";
import { sql } from "@/lib/db";
import { broadcast, sponsorsMessage } from "@/lib/realtime";
import { captureError } from "@/lib/sentry";
import { ACTIVE_STATES } from "@/server/relay/domain/session";

/** Nudge every overlay the org could have open. Resolves the number of fixtures nudged; never rejects. */
export async function nudgeSponsorOverlays(orgId: string): Promise<number> {
  let ids: string[];
  try {
    const rows = await sql<{ id: string }[]>`
      select f.id
        from fixtures f
        join divisions d on d.id = f.division_id
       where d.org_id = ${orgId}
         and (f.status = 'in_play'
              or exists (select 1 from fixture_stream_sessions s
                          where s.fixture_id = f.id and s.org_id = ${orgId} and s.state in ${sql([...ACTIVE_STATES])}))`;
    ids = rows.map((r) => r.id);
  } catch (err) {
    captureError(err, { orgId, extra: { op: "nudgeSponsorOverlays" } });
    return 0;
  }
  if (ids.length === 0) return 0;
  await broadcast(ids.map(sponsorsMessage), "sponsor roster nudge");
  return ids.length;
}
