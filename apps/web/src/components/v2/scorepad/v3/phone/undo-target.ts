// What Undo takes back on the phone pad. Unlike the desktop's Take back (`ribbonUndoTarget`, pad-host.tsx), which looks at the last
// ledger row only, this one looks past voids and what they voided, so it can be tapped again and again.
import { activityRowState, isNewestFoldingEvent, orderedActivity, type ActivityEvent } from "../activity";

/**
 * The id Undo takes back, or `null` when Undo is disabled. A held tap always wins: it was never sent, so it is only dropped.
 *
 * Otherwise it is the newest entry still standing, and only when this scorer recorded it. If somebody else did, the answer is
 * `null` and not the scorer's own older entry, because taking that one back would change the score under the newer one.
 * Ownership is asked here because `activityRowState` answers "mine" for every row when there is no device link.
 * `canVoid` also refuses the types Undo must not touch (`isVoidableEventType`), such as the start of the match.
 */
export function phoneUndoTarget(
  events: readonly ActivityEvent[],
  heldId: string | null,
  ownEventIds: ReadonlySet<string>,
  deviceLinkId: string | null,
): string | null {
  if (heldId !== null) return heldId;
  const newest = orderedActivity(events).find((event) => isNewestFoldingEvent(event, events));
  if (newest === undefined || !ownEventIds.has(newest.id)) return null;
  return activityRowState(newest, events, ownEventIds, deviceLinkId, true).canVoid ? newest.id : null;
}
