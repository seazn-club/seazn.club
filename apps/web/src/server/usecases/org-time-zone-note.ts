import "server-only";
// The note that asks an organisation for its time zone, AFTER landing (owner, 2026-12-15) - never while creating the organisation.
// One question, one answer: should this viewer see the note, and what does it say about the matches already on the schedule?
//
//  - Only while the organisation has no valid zone (every time is then read in UTC), and only to people who may edit its settings: the
//    same permission as `components/org-timezone.tsx`, whose PATCH /api/orgs/{id} the note saves through.
//  - `example` is ONE real upcoming match, read only when the note is shown, so an organisation that has set its zone pays nothing. The
//    note uses it to say "09:00 becomes 10:00" before anyone confirms. The matches themselves never move: only the clock they are read on.
import { withTenant } from "@/lib/db";
import { isValidIana } from "@/lib/tz";
import type { AuthCtx } from "@/server/api-v1/auth";

export interface TimeZoneNoteData {
  orgId: string;
  /** The moment (ISO) of the organisation's next match that has a time, or null when none has one. */
  example: string | null;
}

/** The next match with a time still ahead, over the organisation's live divisions: one row, by the division index. */
async function nextMatchAt(auth: AuthCtx): Promise<string | null> {
  return withTenant(auth.orgId, async (tx) => {
    const [row] = await tx<{ at: Date }[]>`
      select f.scheduled_at as at
        from fixtures f
        join divisions d on d.id = f.division_id
       where d.org_id = ${auth.orgId}
         and d.archived_at is null
         and f.status = 'scheduled'
         and f.scheduled_at > now()
       order by f.scheduled_at
       limit 1`;
    return row ? new Date(row.at).toISOString() : null;
  });
}

/** What the time zone note shows, or null when it is not shown: the organisation has a zone, or the viewer may not set one. */
export async function timeZoneNoteFor(
  auth: AuthCtx,
  org: { id: string; timezone: string | null },
  canEdit: boolean,
): Promise<TimeZoneNoteData | null> {
  if (!canEdit || isValidIana(org.timezone)) return null;
  return { orgId: org.id, example: await nextMatchAt(auth) };
}
