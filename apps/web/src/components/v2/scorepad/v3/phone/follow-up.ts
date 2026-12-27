// The entry a late answer corrects. A question can stay open after the entry it is about has been sent; the answer then goes out as a correction,
// and a correction goes to the end of the match, so it is made only while that entry is still the newest one that counts.
import { isNewestFoldingEvent, type ActivityEvent } from "../activity";

/**
 * The id to correct, or `null`: something stands after the entry, it was voided, or it is gone, taken back or refused by the server.
 *
 * `id` is the one it had on hold. It changes once, when the server answers, and `serverIds` (the pipeline's) says to what. Never "this scorer's
 * newest of the same kind": with the entry gone, that is an older one nobody asked about.
 */
export function lateAnswerTarget(id: string, events: readonly ActivityEvent[], serverIds: ReadonlyMap<string, string>): string | null {
  const asked = rowOf(id, events, serverIds);
  return asked !== undefined && isNewestFoldingEvent(asked, events) ? asked.id : null;
}

/** The entry still counts, whatever came after it. */
export function stillCounts(id: string, events: readonly ActivityEvent[], serverIds: ReadonlyMap<string, string>): boolean {
  const asked = rowOf(id, events, serverIds);
  return asked !== undefined && !events.some((event) => event.voids === asked.id);
}

// The last: for a moment both are there, the server's row and the one it is about to replace.
const rowOf = (id: string, events: readonly ActivityEvent[], serverIds: ReadonlyMap<string, string>): ActivityEvent | undefined =>
  events.findLast((event) => event.id === id || event.id === serverIds.get(id));
