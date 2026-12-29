// Tells the pad that it is being left, while it can still write something down: another app or tab, the page closed or put away, the pad gone from it.
import { useLayoutEffect, useRef } from "react";

/**
 * `onLeave(stays)`: `stays`, the page goes on, and what is written now can be sent as ever. Without it nothing may wait: a page that is closed gets no
 * answer from its storage any more, so what is on hold by the end of the call is what the queue asks for itself (`pageGoing` and the unmount in
 * use-pad-pipeline.ts). A page can say more than once that it goes.
 *
 * The queue hears of a closing page through the same event, and has to hear of it after the pad. So this listens from a layout effect, which runs before
 * the queue's effects, and only once, because a listener that is added again goes to the end.
 */
export function useLeaving(onLeave: (stays: boolean) => void): void {
  const now = useRef(onLeave);
  useLayoutEffect(() => {
    now.current = onLeave;
  });
  useLayoutEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return;
    const closing = () => now.current(false);
    const hidden = () => {
      if (document.visibilityState === "hidden") now.current(true);
    };
    window.addEventListener("pagehide", closing);
    document.addEventListener("freeze", closing);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pagehide", closing);
      document.removeEventListener("freeze", closing);
      document.removeEventListener("visibilitychange", hidden);
      now.current(false);
    };
  }, []);
}
