// The presentation delay (per-sport overlay T2, Step 3), through the real hook on fake timers. Its cases MOVED here from
// `use-live-fixture.test.ts`, where the buffer lived beside the poll: what fed a snapshot in there was a poll tick, and
// here it is an ARRIVAL — a re-render with a new `{ data, receivedAt }`, which is what the live module hands the core on
// each applied read. Every expected instant is a LITERAL, not `ceil(delayMs / DRAIN_MS)`: a formula derived from the
// constant moves with a mutant and proves nothing.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import { DRAIN_MS, usePresentationDelay, type PresentedSnapshot } from "../use-presentation-delay";

type Snap = { headline: string };
type P = { latest: { data: Snap; receivedAt: number }; delayMs: number; onReady: (r: PresentedSnapshot<Snap>) => void };

function Probe(props: P) {
  props.onReady(usePresentationDelay(props.latest, props.delayMs));
  return null;
}

const s = (headline: string): Snap => ({ headline });

/** Mounts at the fake clock's now with `initial` as the first arrival; `arrive` is the next applied read. */
function mount(initial: Snap, delayMs: number) {
  let latest!: PresentedSnapshot<Snap>;
  const onReady = (r: PresentedSnapshot<Snap>) => (latest = r);
  let props: P = { latest: { data: initial, receivedAt: Date.now() }, delayMs, onReady };
  const island = renderIsland<P>(Probe, props);
  return {
    get current() {
      return latest;
    },
    /** A read applied NOW. */
    arrive: (data: Snap) => {
      props = { ...props, latest: { data, receivedAt: Date.now() } };
      island.rerender(props);
    },
    redelay: (next: number) => {
      props = { ...props, delayMs: next };
      island.rerender(props);
    },
    unmount: () => island.unmount(),
  };
}

beforeEach(() => {
  vi.useFakeTimers({ now: 0 });
});
afterEach(() => {
  vi.useRealTimers();
});

describe("usePresentationDelay", () => {
  it("no delay: nothing awaits, every arrival is presented at once, and no drain timer is armed", () => {
    const hook = mount(s("2 — 1"), 0);
    expect(hook.current.awaitingDelay, "nothing to wait for").toBe(false);
    expect(hook.current.data?.headline).toBe("2 — 1");
    expect(hook.current.presentationNowOffsetMs).toBe(0);
    expect(vi.getTimerCount(), "no drain without a delay — the positive pair for every case below").toBe(0);
    hook.arrive(s("3 — 1"));
    expect(hook.current.data?.headline).toBe("3 — 1");
  });

  it("the INITIAL snapshot is held too — nothing is presented at t=0, one drain timer is armed, the offset is the delay", () => {
    const hook = mount(s("2 — 1"), 3000);
    expect(hook.current.awaitingDelay, "a snapshot taken now is not evidence about 3 s ago").toBe(true);
    expect(hook.current.data, "nothing presented while awaiting").toBeNull();
    expect(hook.current.presentationNowOffsetMs).toBe(3000);
    expect(vi.getTimerCount(), "the drain — seeding the buffer adds no second timer").toBe(1);
  });

  it("arrivals presented delayMs later: t=0 and 4 000 with delayMs 10 000 → the first in [10 000, 11 000), the second in [14 000, 15 000)", async () => {
    const hook = mount(s("seed"), 10_000);
    await vi.advanceTimersByTimeAsync(4_000);
    hook.arrive(s("second")); // received at 4 000
    await vi.advanceTimersByTimeAsync(10_000 - 4_000 - 1); // t = 9 999
    expect(hook.current.awaitingDelay, "the seed is not due before 10 000").toBe(true);
    await vi.advanceTimersByTimeAsync(1_000); // t = 10 999
    expect(hook.current.data?.headline, "the seed is presented inside [10 000, 11 000)").toBe("seed");
    await vi.advanceTimersByTimeAsync(14_000 - 10_999 - 1); // t = 13 999
    expect(hook.current.data?.headline, "the second is not due before 14 000").toBe("seed");
    await vi.advanceTimersByTimeAsync(1_000); // t = 14 999
    expect(hook.current.data?.headline, "the second is presented inside [14 000, 15 000)").toBe("second");
  });

  it("the hold ends at exactly delayMs, and what it presents is INITIAL's score, not a later arrival's", async () => {
    const hook = mount(s("2 — 1"), 3000);
    await vi.advanceTimersByTimeAsync(500);
    hook.arrive(s("3 — 1")); // received at 500, due at 3 500
    await vi.advanceTimersByTimeAsync(2499); // t = 2 999: drains at 1 000 and 2 000 — neither is due
    expect(hook.current.awaitingDelay, "2.999 s < 3 s").toBe(true);
    await vi.advanceTimersByTimeAsync(1); // t = 3 000: the seed's own due instant
    expect(hook.current.awaitingDelay).toBe(false);
    // The right answer differs from the wrong one's: one that presented eagerly would already be showing 3 — 1.
    expect(hook.current.data?.headline).toBe("2 — 1");
    await vi.advanceTimersByTimeAsync(1000); // t = 4 000: the arrival at 500 is due
    expect(hook.current.data?.headline, "arrivals still mature on their own receipt").toBe("3 — 1");
    expect(hook.current.awaitingDelay, "once presenting, never awaiting again").toBe(false);
  });

  it("awaitingDelay stays true for the whole hold even with arrivals landing (no early release)", async () => {
    const hook = mount(s("2 — 1"), 60_000);
    for (let i = 1; i <= 3; i++) {
      await vi.advanceTimersByTimeAsync(15_000);
      hook.arrive(s(`a${i}`));
    }
    expect(hook.current.awaitingDelay, "45 s < 60 s — an arrival is not a snapshot maturing").toBe(true);
    await vi.advanceTimersByTimeAsync(15_000); // t = 60 000
    expect(hook.current.awaitingDelay).toBe(false);
    expect(hook.current.data?.headline, "the seed matures first, in receipt order").toBe("2 — 1");
  });

  it("two snapshots BOTH due at one drain tick — the newest wins and the older is never painted", async () => {
    const hook = mount(s("seed"), 2000);
    await vi.advanceTimersByTimeAsync(3_000); // the seed is presented at 2 000
    expect(hook.current.data?.headline).toBe("seed");
    await vi.advanceTimersByTimeAsync(500); // t = 3 500
    hook.arrive(s("s1")); // due at 5 500
    await vi.advanceTimersByTimeAsync(500); // t = 4 000
    hook.arrive(s("s2")); // due at 6 000
    await vi.advanceTimersByTimeAsync(1000); // t = 5 000, due = 3 000: neither yet
    expect(hook.current.data?.headline, "s1 is not due until 5 500").toBe("seed");
    await vi.advanceTimersByTimeAsync(1000); // t = 6 000, due = 4 000: BOTH due
    expect(hook.current.data?.headline, "the newest DUE snapshot, never s1").toBe("s2");
  });

  it("seeding happens ONCE — a later delayMs does not re-queue the mount-time document", async () => {
    const hook = mount(s("2 — 1"), 3000);
    await vi.advanceTimersByTimeAsync(15_000);
    hook.arrive(s("3 — 1")); // received 15 000 → presented 18 000
    await vi.advanceTimersByTimeAsync(3_000);
    expect(hook.current.data?.headline).toBe("3 — 1");
    hook.redelay(10_000); // re-arms the drain
    await vi.advanceTimersByTimeAsync(10_000); // when a re-seed would land
    expect(hook.current.data?.headline, "never winds back to the load-time score").toBe("3 — 1");
  });

  it("delayMs 0 → N: the undelayed pass counts as seeded — no wind-back to the mount-time score", async () => {
    const hook = mount(s("2 — 1"), 0);
    hook.arrive(s("3 — 1"));
    expect(hook.current.data?.headline, "undelayed: the arrival paints at once").toBe("3 — 1");
    hook.redelay(10_000); // arms the drain for the first time
    await vi.advanceTimersByTimeAsync(10_000); // when a seed would mature
    expect(hook.current.data?.headline, "the mount-time document was presented earlier and must not come back").toBe("3 — 1");
    expect(hook.current.awaitingDelay, "a page already presenting never starts awaiting").toBe(false);
  });

  // Review MINOR 2: the cold start is NOT "exactly delayMs" — the first tick at or after it.
  it.each([
    [250, 1000, "a sub-second delay waits out a whole drain tick — 4x what was asked"],
    [1000, 1000, "one whole tick: due and drained at the same instant"],
    [1500, 2000, "rounded UP to the next tick, never down"],
    [3000, 3000, "a multiple of the tick is the only case that IS exactly delayMs"],
  ])("delayMs %i is presented at %i ms — %s", async (delayMs, presentedAt) => {
    const hook = mount(s("2 — 1"), delayMs);
    await vi.advanceTimersByTimeAsync(presentedAt - 1);
    expect(hook.current.awaitingDelay, `nothing is presented before ${presentedAt}`).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(hook.current.awaitingDelay, `presented at ${presentedAt}`).toBe(false);
    expect(hook.current.data?.headline).toBe("2 — 1");
  });

  it("the drain interval is 1 000 ms — the number the bounds above are stated in", () => {
    expect(DRAIN_MS).toBe(1000);
  });

  it("an unmounted hook stops its drain", async () => {
    const hook = mount(s("seed"), 3000);
    expect(vi.getTimerCount()).toBe(1);
    hook.unmount();
    expect(vi.getTimerCount(), "the drain is cleared with the island").toBe(0);
  });
});
