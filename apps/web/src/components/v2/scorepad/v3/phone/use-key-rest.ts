"use client";

// The rest of a key that stays where it is and gives the next entry to the other team (`PhoneBoardKey.rests`), on a board that has no rest of its own.
// As the keys of a shoot-out do (`kicks-board.tsx`), it takes nothing for a moment after it has changed, whoever recorded what changed it.
import { useLayoutEffect, useRef, useState } from "react";
import { createPressClock, pressesApart, type Press } from "../../press-clock";
import { KICK_REST_MS, type KickRest } from "./kicks-board";

/** `records`: what a press on the key records now. Null: there is no such key, or it only asks. */
export function useKeyRest(records: string | null): KickRest {
  const [presses] = useState(createPressClock);
  useLayoutEffect(() => presses.watch(), [presses]);
  const [seen, setSeen] = useState(records);
  /** How often it has changed, while it rests. */
  const [resting, setResting] = useState(0);
  if (records !== seen) {
    setSeen(records);
    setResting(records === null || seen === null ? 0 : resting + 1);
  }
  const changed = useRef<Press | null>(null);
  useLayoutEffect(() => {
    if (resting === 0) return;
    const now = performance.now();
    changed.current = { madeAt: now, handledAt: now, clicks: 0 };
    const timer = setTimeout(() => setResting(0), KICK_REST_MS);
    return () => clearTimeout(timer);
  }, [resting]);
  // A busy page gets round to a press when the key is on again.
  return { on: resting > 0, tooSoon: () => changed.current !== null && pressesApart(changed.current, presses.read()) < KICK_REST_MS };
}
