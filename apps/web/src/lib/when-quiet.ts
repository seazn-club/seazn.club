// Run something once the page has been left alone for a while, so a part that has to move never moves under a finger (the quick match's
// camera card, which goes above the match while a stream is live). No React.

/** What a person does to a page. `scroll` is caught wherever it happens, the page's own or a part's. */
const TOUCHES = ["pointerdown", "touchstart", "touchmove", "keydown", "wheel", "scroll"] as const;

/** Calls `run` after `ms` without a touch, a press, a key or a scroll. The returned function calls it off. */
export function whenQuiet(run: () => void, ms: number, page: EventTarget = window): () => void {
  let timer: ReturnType<typeof setTimeout>;
  const stop = () => {
    clearTimeout(timer);
    for (const kind of TOUCHES) page.removeEventListener(kind, wait, { capture: true });
  };
  const wait = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stop();
      run();
    }, ms);
  };
  for (const kind of TOUCHES) page.addEventListener(kind, wait, { capture: true, passive: true });
  wait();
  return stop;
}
