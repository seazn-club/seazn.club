// Quick match streaming, Task 3: "not while someone is tapping". No DOM: the page is this test's own event target, the clock is fake.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { whenQuiet } from "../when-quiet";

describe("whenQuiet", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("runs once, after the page has been left alone for the whole time", () => {
    const run = vi.fn();
    whenQuiet(run, 2_000, new EventTarget());
    vi.advanceTimersByTime(1_999);
    expect(run).toHaveBeenCalledTimes(0);
    vi.advanceTimersByTime(1);
    expect(run).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("each touch, press, key and scroll starts the wait again (counted)", () => {
    const kinds = ["pointerdown", "touchstart", "touchmove", "keydown", "wheel", "scroll"];
    for (const kind of kinds) {
      const page = new EventTarget();
      const run = vi.fn();
      whenQuiet(run, 2_000, page);
      for (let i = 0; i < 5; i++) {
        vi.advanceTimersByTime(1_500);
        page.dispatchEvent(new Event(kind));
      }
      expect(run, `${kind}: 7.5 s of it`).toHaveBeenCalledTimes(0);
      vi.advanceTimersByTime(2_000);
      expect(run, kind).toHaveBeenCalledTimes(1);
    }
    expect(kinds).toHaveLength(6);
  });

  it("called off, it never runs and listens to nothing more", () => {
    const page = new EventTarget();
    const gone = vi.spyOn(page, "removeEventListener");
    const run = vi.fn();
    const cancel = whenQuiet(run, 2_000, page);
    cancel();
    page.dispatchEvent(new Event("scroll"));
    vi.advanceTimersByTime(60_000);
    expect(run).toHaveBeenCalledTimes(0);
    expect(gone.mock.calls.length).toBe(6);
  });
});
