import "server-only";
// server/usecases/org-stream-defaults.ts — the club's default Score timing (Seazn-hosted video, Phase 4, Task 38; V558
// `org_stream_defaults`). One row per organisation, made by its first save; no row reads as "the club sets nothing".
//
// Per-sport overlay T7 (R26) retired the club's default STYLE with the template choice: the table now holds the timing alone,
// and T7b (R27) removes it with the table.
//
// What a stream does with it is decided where a session is created (stream-sessions/start.ts, one statement), never here:
//   timing: the match's own, else the club's, else the default — except a COURT session, which never takes the club's timing
//           (owner, 2026-11-24). The session copies it at its start, so a change here never moves a running stream.
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { NO_CLUB_STREAM_PREFS_READ, type ClubStreamPrefsRead } from "@/lib/stream-settings";
import type { AuthCtx } from "@/server/api-v1/auth";
import type { PutOrgStreamDefaults } from "@/server/api-v1/schemas";

/** The org's stored defaults, with the row's revision; an org with no row reads `NO_CLUB_STREAM_PREFS_READ`. The caller has already
 *  authorised the org (the route's door, or the Streaming page's own). */
export async function orgStreamDefaultsOf(orgId: string): Promise<ClubStreamPrefsRead> {
  const [row] = await sql<{ overlay_delay_ms: number | null; revision: number }[]>`
    select overlay_delay_ms, revision::float8 as revision from org_stream_defaults where org_id = ${orgId}`;
  return row === undefined ? NO_CLUB_STREAM_PREFS_READ : { overlayDelayMs: row.overlay_delay_ms, revision: row.revision };
}

/** The club's default, written only when the body names it (`null` clears it). Editors only — the route's door asks
 *  `requireOrgAuth(…, "write")` (owner / admin; a paused admin seat is refused there, 402) — and another org's id is the 404.
 *  ONE statement: the row is made by the first save and every save bumps `revision` under the row lock, so a second save with
 *  the same body is the same answer at a higher revision. */
export async function saveOrgStreamDefaults(auth: AuthCtx, orgId: string, body: PutOrgStreamDefaults): Promise<ClubStreamPrefsRead> {
  if (auth.orgId !== orgId) throw new HttpError(404, "organization not found");
  const delayNamed = body.overlayDelayMs !== undefined;
  const [row] = await sql<{ overlay_delay_ms: number | null; revision: number }[]>`
    insert into org_stream_defaults (org_id, overlay_delay_ms, updated_by, updated_at, revision)
    values (${orgId}, ${body.overlayDelayMs ?? null}, ${auth.userId}, now(), 1)
    on conflict (org_id) do update
       set overlay_delay_ms = case when ${delayNamed}::boolean then excluded.overlay_delay_ms else org_stream_defaults.overlay_delay_ms end,
           updated_by = excluded.updated_by, updated_at = now(),
           revision = org_stream_defaults.revision + 1
    returning overlay_delay_ms, revision::float8 as revision`;
  if (!row) throw new Error(`saveOrgStreamDefaults: org ${orgId} wrote no row`);
  return { overlayDelayMs: row.overlay_delay_ms, revision: row.revision };
}
