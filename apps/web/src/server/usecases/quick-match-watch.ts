import "server-only";
// Quick match streaming, the watch link (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12): what somebody
// holding `/watch/<code>` may do, which is watch.
//
// ONE CODE PER QUICK MATCH, made by the database with the row (V611) and kept as it is, so the camera card shows the same link every time.
// It says nothing about the home token, which is the one that scores, and is not made from it. The two are never accepted for each other:
// each door looks in its own column, for its own shape.
//
// WHAT IT OPENS IS TWO IDS, never the row: the row holds the creator's address and the sealed home token, and nothing here may carry
// either towards a page that anybody can be sent. The quick match's id does not leave either.
//
// The state is the camera card's own (`readGuestStream`), so its rules hold here unasked: the read of a running stream is its tick, asked of
// the provider at most once a window however many people watch, and every inside reason stays in the log.
import { sql, withTenant } from "@/lib/db";
import { QUICK_MATCH_SYSTEM_ORG_ID } from "@/lib/quick-match-constants";
import { isWatchCode, watchedStep, type WatchedMatch, type WatchedStream } from "@/lib/quick-match-watch";
import type { QuickMatchRef } from "./quick-match-row";
import { readGuestStream, storedGuestStream, type GuestStream } from "./quick-match-stream";
import type { SessionDeps } from "./stream-sessions";

/** The quick match this code watches, or null: for a code no row holds (never made, or its match deleted), for one that is no code, and
 *  for a match past its time, exactly when its home link dies (`resolveQuickMatchToken`; a saved match has no end). Reading spends nothing. */
export async function resolveWatchCode(code: string): Promise<QuickMatchRef | null> {
  if (!isWatchCode(code)) return null;
  const [row] = await withTenant(QUICK_MATCH_SYSTEM_ORG_ID, (tx) => tx<{ id: string; competition_id: string }[]>`
    select id, competition_id from quick_matches
     where watch_code = ${code} and (expires_at is null or expires_at > now())`);
  return row ? { id: row.id, competitionId: row.competition_id } : null;
}

/** What the page shows now, as the open page asks for it. */
export const readWatchedStream = async (qm: QuickMatchRef, deps: () => SessionDeps): Promise<WatchedStream> =>
  watched(await readGuestStream(qm, null, deps));

/** The same as it is stored, for drawing the page: the video provider is not asked. */
export const storedWatchedStream = async (qm: QuickMatchRef, now: Date): Promise<WatchedStream> =>
  watched(await storedGuestStream(qm, null, now));

async function watched(stream: GuestStream): Promise<WatchedStream> {
  const { step, fixtureId, earlier } = watchedStep(stream);
  const [match, replays] = await Promise.all([fixtureId === null ? null : matchOf(fixtureId), Promise.all(stream.replays.map(matchOf))]);
  return { step, match, earlier, replays };
}

/** `fixtureId` is one of the quick match's own: its stream state names no other. */
async function matchOf(fixtureId: string): Promise<WatchedMatch> {
  const [names] = await sql<{ home: string | null; away: string | null }[]>`
    select h.display_name as home, a.display_name as away
      from fixtures f
      left join entrants h on h.id = f.home_entrant_id
      left join entrants a on a.id = f.away_entrant_id
     where f.id = ${fixtureId}`;
  return { fixtureId, home: names?.home ?? null, away: names?.away ?? null };
}
