// When the scorer's press was made, for the double-press guard (`admitAction`, use-pad-pipeline.ts). A busy page handles a press late, so
// the moment it is handled says nothing of how far apart two presses were: one double press recorded two scores.
//
// Read where the entry is made and not handed down through every tile, dock and sheet: `window.event` is the event the page is handling
// now, whatever control it came from, and it is undefined in a timer, so an entry no press made cannot pick up an old one. React reads it
// for every update it schedules.
//
// All of it is the `performance.now()` clock, the one events are stamped on. Never compare it with `Date.now()`.

/** One press: when it was made, null where its events do not say for certain, when the page got to it, and how many clicks the page has had. */
export interface Press {
  madeAt: number | null;
  handledAt: number;
  clicks: number;
}

/**
 * How far apart two presses are, in ms. By when they were made only if both are known: next to a press whose time is not, the one measure the
 * two share is when each was handled. That is also all the guard compared before it read the press's own time, so an uncertain time costs
 * nothing: a guessed one could turn a right answer into a wrong one.
 */
export function pressesApart(a: Press, b: Press): number {
  return a.madeAt !== null && b.madeAt !== null ? Math.abs(a.madeAt - b.madeAt) : Math.abs(a.handledAt - b.handledAt);
}

/** Whether something else was pressed between the two. */
export function anotherBetween(a: Press, b: Press): boolean {
  return b.clicks - a.clicks > 1;
}

export interface PressClock {
  /** The press being handled. With none, an entry made now. */
  read(): Press;
  /** Follow the page's presses. Returns the undo. */
  watch(): () => void;
}

/** How long a finger waits for its click before it is taken for one that has none: a right click, a drag off a button, a long press. */
const CLICK_LOST_MS = 2_000;
/** The most fingers kept waiting. A click whose finger is gone is judged by when it is handled. */
const MOST_WAITING = 16;

export function createPressClock(): PressClock {
  // The fingers and mouse buttons that came up and whose click has not come yet, oldest first. The latest alone is not enough: Safari on
  // iPhone and iPad hands a busy page every waiting finger, and only then their clicks.
  let waiting: { id: number; at: number; handledAt: number }[] = [];
  // Kept per click, so everything one press records is recorded at one time.
  let last: { click: Event; press: Press } | null = null;
  let clicks = 0;

  // A tap's time is its finger's: that Safari stamps the click itself when the page gets to it.
  function madeAt(click: PointerEvent, now: number): number | null {
    if (click.detail === 0) return onClock(click.timeStamp, now); // a keyboard's, which has no pointer
    // The click names its pointer, except in Safari before 18.2, and a mouse's name is always the same. Where several waiting fingers may be
    // the one, none is. The oldest goes, which can leave this click's own waiting for the next click to be unsure of: `CLICK_LOST_MS` ends that.
    const own = waiting.filter((finger) => click.pointerId === undefined || finger.id === click.pointerId);
    waiting = waiting.filter((finger) => finger !== own[0]);
    return own.length === 1 ? onClock(own[0]!.at, now) : null;
  }

  function pressOf(click: Event): Press {
    const now = performance.now();
    if (last?.click !== click) last = { click, press: { madeAt: madeAt(click as PointerEvent, now), handledAt: now, clicks: ++clicks } };
    return last.press;
  }

  return {
    read() {
      const event = typeof window === "undefined" ? undefined : window.event;
      // Only a click is a press: another event being handled (a message, the store's answer) says nothing of the scorer's finger.
      return event?.type === "click" ? pressOf(event) : { madeAt: null, handledAt: performance.now(), clicks };
    },
    watch() {
      if (typeof window === "undefined") return () => {};
      const raised = (event: PointerEvent): void => {
        const now = performance.now();
        const still = waiting.filter((finger) => now - finger.handledAt < CLICK_LOST_MS);
        waiting = [...still, { id: event.pointerId, at: event.timeStamp, handledAt: now }].slice(-MOST_WAITING);
      };
      // Captured at the window: a sheet drawn outside the pad is covered, and nothing on the page can stop it first. Every click uses up its
      // finger, whether or not it records an entry.
      window.addEventListener("pointerup", raised, true);
      window.addEventListener("click", pressOf, true);
      return () => {
        window.removeEventListener("pointerup", raised, true);
        window.removeEventListener("click", pressOf, true);
      };
    },
  };
}

/** A time from another clock, or none at all, is no time. */
function onClock(at: number, now: number): number | null {
  return at > 0 && at <= now ? at : null;
}
