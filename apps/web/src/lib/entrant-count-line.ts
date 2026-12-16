// What the organiser's Entrants list says about itself before the rows (G5 T3). Pure and client-safe: the page reads the figures once
// (`planCapNoticesFor`), the panel renders what these return.
import { inTheField } from "@/lib/entrant-field";
import { entrantNameKey } from "@/lib/entrant-name-key";

/** The figures the door's limit is judged on, as the page already reads them for the limit strip (`server/usecases/plan-cap-notice.ts`).
 *  `doorCap` is the cap every door judges a join against (null: none - Pro, an Event Pass, a division that has started); `held` is the
 *  places the division holds, which is live entrants plus sign-ups let in. Nothing here is a second read of a plan's figure. */
export interface EntrantRoomFigures {
  doorCap: number | null;
  held: number;
}

export interface EntrantCountLine {
  /** Who is competing: the registered and confirmed rows, not the withdrawn or disqualified ones the table keeps. */
  live: number;
  /** How many more the door takes, or null when there is nothing to say: no cap, no room left, or the figures were not read. */
  room: number | null;
}

/** "5 entrants · room for 27 more". The room is `doorCap - held` (not `doorCap - live`): a sign-up that was let in holds a place without
 *  being an entrant yet, and the same figure drives the registration hub's meter and the limit strip, so the three cannot disagree. */
export function entrantCountLine(
  entrants: readonly { status: string }[],
  figures: EntrantRoomFigures | null | undefined,
): EntrantCountLine {
  const live = entrants.filter(inTheField).length;
  if (!figures || figures.doorCap === null) return { live, room: null };
  const room = figures.doorCap - figures.held;
  return { live, room: room > 0 ? room : null };
}

/** Where an entrant stands among those of the same name: "2 of 3". */
export interface DuplicateOrdinal {
  n: number;
  total: number;
}

/** Entrant id -> its place among the entrants still in the field that share its name (`entrantNameKey`, the rule the add form asks
 *  about), in list order. Only names held more than once appear: a name held once, a blank name and a departed entrant have no entry.
 *  Departed rows are left out on purpose - a withdrawn namesake is not "one of two" with the entrant still playing. */
export function duplicateOrdinals(
  entrants: readonly { id: string; display_name: string; status: string }[],
): Map<string, DuplicateOrdinal> {
  const byName = new Map<string, string[]>();
  for (const e of entrants) {
    if (!inTheField(e)) continue;
    const key = entrantNameKey(e.display_name);
    if (key === "") continue;
    const ids = byName.get(key);
    if (ids) ids.push(e.id);
    else byName.set(key, [e.id]);
  }
  const out = new Map<string, DuplicateOrdinal>();
  for (const ids of byName.values()) {
    if (ids.length < 2) continue;
    ids.forEach((id, i) => out.set(id, { n: i + 1, total: ids.length }));
  }
  return out;
}
