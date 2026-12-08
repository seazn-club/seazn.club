// Pad gate review I-1: one queue, one drain. A page that loads a match's new players puts a NEW pad on the match (`players-changed-gate.tsx`'s key)
// while the old one may still be sending. What the two share is held here per queue store - the same instance for both (`indexedDbQueueStore`) - and
// nowhere else: which drain is running, which pads are on the page, and what the last ones sent. Rules, all kept by `use-pad-pipeline.ts`:
//
// - A pad that has left hands the queue to one that is there: its drain stops after the entry it has on the wire, and anything that would start it again
//   (a hold ending, a retry) starts the new pad's instead. With no pad there it goes on to the end. A scorer who
//   leaves while one pad takes over from another can stop both: what is not sent yet then waits in the queue until the match is opened again.
// - The pad that takes over waits for that entry, then reads the queue as it stands and shows that (`takeOverQueue`, queue.ts).
// - It learns the fate of what the old pad sent from here: the ledger row of what landed, and the refusal of what did not.
import type { EventEnvelope } from "@seazn/engine/core";
import type { QueueStore } from "./queue-store";
import type { RejectionInfo } from "./use-pad-pipeline";

export interface QueueShare {
  /** The drain at work on this queue, whichever pad's it is. Resolves true when it stopped on an empty queue. */
  running: Promise<boolean> | null;
  /** The pads on the page, each with its own drain. */
  pads: Map<object, () => Promise<void>>;
  /** What this page's pads sent and the server took: the tap's queue key and the ledger row it became. */
  landed: { key: string; row: EventEnvelope }[];
  /** The last refusal answered to a pad that had already left. */
  refused: RejectionInfo | null;
}

const shares = new WeakMap<QueueStore, QueueShare>();

export function queueShareOf(store: QueueStore): QueueShare {
  let share = shares.get(store);
  if (share === undefined) {
    share = { running: null, pads: new Map(), landed: [], refused: null };
    shares.set(store, share);
  }
  return share;
}

/** The drain of the pad that took over from `pad`: null while `pad` is on the page itself, and when nobody is. */
export function successorOf(share: QueueShare, pad: object): (() => Promise<void>) | null {
  if (share.pads.has(pad)) return null;
  return [...share.pads.values()].at(-1) ?? null;
}
