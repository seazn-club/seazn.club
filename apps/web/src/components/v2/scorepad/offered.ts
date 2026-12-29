// An entry that the pad offers to record after another one, as the goal after a scored shot (`PhoneFollowUp.adds`). Another scorer may have recorded the
// same already. Whether one has is asked twice: for the question on the screen (`v3/pad-host.tsx`), and for the entry in the queue, just before it goes to
// the server (`use-pad-pipeline.ts`). One rule, so the two never answer differently.
import { compareGameTime, gameTimeOf, type EventEnvelope } from "@seazn/engine/core";
import { HOLD_MS } from "./queue";

export interface TapLike {
  type: string;
  payload: unknown;
}

/** What it was offered after, and what stood then. It is kept with the entry in the queue (`PendingEvent.unlessRecorded`), so it is plain data. */
export interface OfferedAfter {
  /** The entry it was offered after, by the id that one had at its tap. A correction gives it another one, and not another place. */
  id: string;
  /** That entry's time in the match. Null: it has none. */
  at: { period: string; elapsed: number } | null;
  /** The time of day of its tap, in ms by the server's clock. */
  tappedAt: number;
  /** Those that record the same and stood on this pad when it was offered, by id. None of them is this one. */
  known: readonly string[];
}

export interface Ledger {
  /** Every entry in the order of the ledger, with those that were taken back and what took them back. */
  events: readonly EventEnvelope[];
  /** Whether this entry has this id, or had it on this pad before the server gave it another one. */
  is: (event: EventEnvelope, id: string) => boolean;
  /** The parts of the match in their order (`SportModule.playPhases`). */
  phases: readonly string[];
}

/** What an entry adds to: for a goal, the team it counts for. Two that add to the same can be one goal recorded twice. Null: an entry of another kind. */
export type AddsTo = (event: TapLike) => string | null;

export const addsTheSame = (addsTo: AddsTo, a: TapLike, b: TapLike): boolean => {
  const to = addsTo(a);
  return to !== null && to === addsTo(b);
};

/** How long an entry can wait on a phone with a connection: its own hold, and one more after an answer. One recorded by somebody else in that time has an
 *  earlier place in the ledger, and is of the same moment. After a longer wait nobody can tell: it may be an older one that was sent late. */
const WAITS_AT_MOST_MS = 2 * HOLD_MS;

/** Those that add to the same as `added`, and stand. */
export function standingLike(added: TapLike, events: readonly EventEnvelope[], addsTo: AddsTo): EventEnvelope[] {
  const takenBack = new Set(events.map(({ voids }) => voids));
  return events.filter((event) => !takenBack.has(event.id) && addsTheSame(addsTo, added, event));
}

/**
 * Whether what `added` would record stands already.
 *
 * One that belongs before `after.id` never counts. Before or after goes by the two times in the match. When they are equal, or one is missing, it goes by
 * the place in the ledger.
 *
 * One that stood when this was offered never counts either. Taken back since, it may have been recorded once more, with its scorer: so for each of those one
 * new entry is taken for it. That can be wrong, and then there are two of the same: seen, and taken back. The other way round one would be lost.
 */
export function recordedSince(after: OfferedAfter, added: TapLike, { events, is, phases }: Ledger, addsTo: AddsTo): boolean {
  const place = events.findIndex((event) => is(event, after.id));
  const isKnown = (event: EventEnvelope) => after.known.some((id) => is(event, id));
  const isLater = (event: EventEnvelope): boolean => {
    const at = gameTimeOf(event.payload);
    if (at !== null && after.at !== null && phases.includes(at.period) && phases.includes(after.at.period)) {
      const order = compareGameTime(at, after.at, phases);
      if (order !== 0) return order > 0;
    }
    const waited = Date.parse(event.recordedAt) - after.tappedAt;
    return (place !== -1 && events.indexOf(event) > place) || (waited >= 0 && waited <= WAITS_AT_MOST_MS);
  };
  const standing = standingLike(added, events, addsTo);
  const since = standing.filter((event) => !isKnown(event) && isLater(event));
  const gone = events.filter((event) => addsTheSame(addsTo, added, event) && isKnown(event) && !standing.includes(event));
  return since.length > gone.length;
}
