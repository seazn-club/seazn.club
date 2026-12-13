import "server-only";
// What a sign-up gets on a division that has already started (P0, 2026-12-12), read from the database and judged by the one
// predicate in `lib/open-entry-stages` (see ./index.ts).
import { ENTRANT_LIST_LOCKED_STATUSES, lateEntryMode, type EntryStage, type LateEntryMode } from "@/lib/open-entry-stages";
import type { AnySql } from "./types";

export { LATE_ENTRY_CLOSED } from "@/lib/open-entry-stages";

type StageRow = EntryStage & { status: string; division_id: string };

/** The late-entry answer for each division (null before it starts). One stages read, none when nothing has started. */
export async function divisionLateEntries(
  q: AnySql,
  divisions: readonly { id: string; status: string }[],
): Promise<Map<string, LateEntryMode | null>> {
  const started = divisions.filter((d) => ENTRANT_LIST_LOCKED_STATUSES.includes(d.status)).map((d) => d.id);
  const rows =
    started.length === 0
      ? []
      : await q<StageRow[]>`
          select division_id, seq, kind, progression, config, status from stages
          where division_id in ${q(started)} order by seq`;
  return new Map(divisions.map((d) => [d.id, lateEntryMode(d.status, rows.filter((s) => s.division_id === d.id))]));
}
