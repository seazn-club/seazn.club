// The entry a late answer corrects. A question can stay open after the entry it is about has been sent; the answer then goes out as a correction,
// and a correction goes to the end of the match, so it is made only while that entry is still the newest one that counts.
import { isNewestFoldingEvent, type ActivityEvent } from "../activity";

/**
 * The id to correct, or `null`: something stands after the entry, or it was voided.
 *
 * An entry's id changes once, when the server answers: `entry.id` first, else this scorer's newest entry of that type. Voided or not: an
 * older one that still stands is not the one the question was about.
 *
 * `events` cannot tell a changed id from two other things, so the caller closes the question when they happen: the entry is dropped on hold, or
 * this scorer records another of its type.
 */
export function lateAnswerTarget(
  entry: { id: string; type: string },
  events: readonly ActivityEvent[],
  ownEventIds: ReadonlySet<string>,
): string | null {
  const asked =
    events.find((event) => event.id === entry.id) ??
    events.findLast((event) => event.type === entry.type && ownEventIds.has(event.id));
  return asked !== undefined && isNewestFoldingEvent(asked, events) ? asked.id : null;
}
