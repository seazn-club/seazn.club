// Shared by the hall TV live-transport tests (Task 6a): a ledger of every interval the code under test makes and lets go.
import { vi } from "vitest";

/** Counts every interval the code under test makes and every one it lets go, so "none while push is up" and "never two at once" are
 *  MEASURED, not inferred from the timer count (a timeout is not an interval and a leaked one is not a stacked one). */
export function intervalLedger() {
  const made: number[] = [];
  const live = new Set<unknown>();
  let peak = 0;
  const realSet = globalThis.setInterval;
  const realClear = globalThis.clearInterval;
  vi.spyOn(globalThis, "setInterval").mockImplementation(((fn: () => void, ms?: number) => {
    const id = realSet(fn, ms);
    made.push(ms ?? 0);
    live.add(id);
    peak = Math.max(peak, live.size);
    return id;
  }) as typeof setInterval);
  vi.spyOn(globalThis, "clearInterval").mockImplementation(((id: unknown) => {
    live.delete(id);
    return realClear(id as never);
  }) as typeof clearInterval);
  return { made, live, peak: () => peak };
}
