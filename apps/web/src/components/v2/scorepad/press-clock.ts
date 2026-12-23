// When the scorer's press was made, for the double-press guard (`admitAction`, use-pad-pipeline.ts). A busy page handles a press late, so
// the moment it is handled says nothing of how far apart two presses were: one double press recorded two scores.
//
// Read where the entry is made and not handed down through every tile, dock and sheet: `window.event` is the event the page is handling
// now, whatever control it came from, and it is undefined in a timer, so an entry no press made cannot pick up an old one. React reads it
// for every update it schedules.
//
// All of it is the `performance.now()` clock, the one events are stamped on. Never compare it with `Date.now()`.

export interface PressClock {
  /** The time of the press being handled, or now when none is. */
  read(): number;
  /** Follow the page's presses. Returns the undo. */
  watch(): () => void;
}

export function createPressClock(): PressClock {
  // When a finger or a mouse button last came up.
  let raisedAt = 0;
  // Kept per event, so everything one press records is recorded at one time.
  let press: { event: Event; at: number } | null = null;
  return {
    read() {
      const now = performance.now();
      const event = typeof window === "undefined" ? undefined : window.event;
      if (event === undefined) return now;
      if (press?.event !== event) {
        // No stamp, or one from another clock, is no time at all.
        let at = event.timeStamp > 0 && event.timeStamp <= now ? event.timeStamp : now;
        // Safari on iPhone and iPad stamps a tap's click when the page gets to it, and only the pointer's own events with the time of the
        // finger. The pointer's is this click's when it is no later than the click and no earlier press has had it. A keyboard's click
        // (`detail` 0) has no pointer.
        const pointed = event.type === "click" && (event as MouseEvent).detail > 0;
        if (pointed && raisedAt <= at && raisedAt > (press?.at ?? 0)) at = raisedAt;
        press = { event, at };
      }
      return press.at;
    },
    watch() {
      if (typeof window === "undefined") return () => {};
      const raised = (event: Event): void => {
        raisedAt = event.timeStamp;
      };
      // Captured at the window: a sheet drawn outside the pad is covered, and nothing on the page can stop it first.
      window.addEventListener("pointerup", raised, true);
      return () => window.removeEventListener("pointerup", raised, true);
    },
  };
}
