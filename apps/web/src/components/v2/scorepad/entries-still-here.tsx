"use client";
// On the screen of a link that has ended (the pad's own, and the page's after a reload). What waited to be sent stays in this browser and goes out when the
// match is opened here again to score it. Whoever enters it by hand meanwhile would have it twice, so the screen says so.
import { useEffect, useState, type ReactNode } from "react";
import { depth } from "./queue";
import { indexedDbQueueStore, padQueueName } from "./queue-store";

/** Not at once: the pad that has just left may still be taking a refused entry out, which is not saved. And again: another tab may send what waits. */
const READ_EVERY_MS = 1_000;

export interface EntriesStillHereProps {
  fixtureId: string;
  /** The sentence for one entry, and the one for more, with `{count}` in it. In words already: the page's own screen has no dictionary around it. */
  one: string;
  other: string;
}

export function EntriesStillHere({ fixtureId, one, other }: EntriesStillHereProps): ReactNode {
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    const store = indexedDbQueueStore(padQueueName(fixtureId));
    let shown = true;
    const timer = setInterval(() => void depth(store).then((count) => shown && setWaiting(count), () => undefined), READ_EVERY_MS);
    return () => ((shown = false), clearInterval(timer));
  }, [fixtureId]);
  if (waiting === 0) return null;
  return <p role="status" data-testid="entries-still-here" className="mt-3 max-w-sm text-sm font-medium text-slate-100">{waiting === 1 ? one : other.replace("{count}", String(waiting))}</p>;
}
