import "server-only";
// Quick match: `quick_match_streamed` (owner 2026-12-28), one event each time a quick match's stream goes live, so the trial has a count.
// It says { quick_match_id, sport_key, stream_number } and nothing else: never the match's name, a person, a link or anything of the
// video. A stream whose picture never arrived sends nothing, as it uses none of the free streams.
import { EVENTS } from "@/lib/analytics-events";
import { sql } from "@/lib/db";
import { deferred } from "@/lib/deferred";
import { captureServer } from "@/lib/posthog-server";
import { QUICK_MATCH_SYSTEM_ORG_ID, QUICK_MATCH_SYSTEM_USER_ID } from "@/lib/quick-match-constants";

/** Send `quick_match_streamed` for the session that just went live. Never throws, never delays the caller (deferred). `stream_number`
 *  counts the quick match's streams that went live up to this one: 1 is its first. */
export function announceQuickMatchStreamed(sessionId: string): void {
  deferred(async () => {
    const [m] = await sql<{ id: string; sport_key: string | null; stream_number: number }[]>`
      select q.id,
             (select d.sport_key from divisions d where d.competition_id = q.competition_id order by d.id limit 1) as sport_key,
             (select count(*)::int from fixture_stream_sessions x
               where x.competition_id = q.competition_id and x.started_at <= s.started_at) as stream_number
        from fixture_stream_sessions s join quick_matches q on q.competition_id = s.competition_id
       where s.id = ${sessionId}`;
    if (!m) return;
    await captureServer({
      event: EVENTS.QUICK_MATCH_STREAMED,
      distinctId: QUICK_MATCH_SYSTEM_USER_ID,
      orgId: QUICK_MATCH_SYSTEM_ORG_ID,
      properties: { quick_match_id: m.id, sport_key: m.sport_key, stream_number: m.stream_number },
    });
  });
}
