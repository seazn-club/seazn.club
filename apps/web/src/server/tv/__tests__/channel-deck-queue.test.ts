// The hall TV channel's build queue (`server/tv/channel/deck-queue.ts`): one build at a time for the process, one per key, and no
// build that can hold the queue. No database and no sport: it queues whatever it is handed.
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { deckTicket, queuedBuild } from "../channel/deck-queue";

function gate<T = void>() {
  let open!: (value: T) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    open = resolve;
    fail = reject;
  });
  return { promise, open, fail };
}
/** Long enough for everything already resolved to run. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 5));

describe("the deck build queue", () => {
  it("runs one build at a time, in the order they were asked for", async () => {
    const log: string[] = [];
    let running = 0;
    let peak = 0;
    const build = (name: string) => async () => {
      log.push(name);
      peak = Math.max(peak, ++running);
      await settle();
      running--;
      return name;
    };
    const asked = deckTicket();
    const out = await Promise.all(["a", "b", "c"].map((key) => queuedBuild(key, asked, build(key))));
    expect(out).toEqual(["a", "b", "c"]);
    expect(log).toEqual(["a", "b", "c"]);
    expect(peak).toBe(1);
  });

  it("shares a build that is waiting, or that started after the asker's read began", async () => {
    const builds: string[] = [];
    const held = gate();
    const early = deckTicket(); // a second screen whose read began before anything was built
    const first = queuedBuild("a", deckTicket(), async () => {
      builds.push("a");
      await held.promise;
      return "a1";
    });
    const waiting = queuedBuild("b", deckTicket(), async () => {
      builds.push("b");
      return "b1";
    });
    await settle();
    expect(builds, "premise: a runs, b waits").toEqual(["a"]);
    const joinsRunning = queuedBuild("a", early, async () => "a2");
    const joinsWaiting = queuedBuild("b", deckTicket(), async () => "b2");
    held.open();
    expect(await Promise.all([first, waiting, joinsRunning, joinsWaiting])).toEqual(["a1", "b1", "a1", "b1"]);
    expect(builds).toEqual(["a", "b"]);
  });

  it("never shares a build that was already running when the asker's read began", async () => {
    const held = gate();
    let built = 0;
    const build = async () => {
      const mine = ++built;
      if (mine === 1) await held.promise;
      return mine;
    };
    const first = queuedBuild("a", deckTicket(), build);
    await settle();
    expect(built, "premise: it is running").toBe(1);
    const later = queuedBuild("a", deckTicket(), build);
    const alongside = queuedBuild("a", deckTicket(), build);
    held.open();
    expect([await first, await later, await alongside]).toEqual([1, 2, 2]);
    expect(built).toBe(2);
  });

  it("a build that throws frees its turn and is forgotten", async () => {
    const asked = deckTicket();
    const bad = queuedBuild("a", asked, async () => {
      throw new Error("standings broke");
    });
    const next = queuedBuild("b", asked, async () => "b");
    await expect(bad).rejects.toThrow("standings broke");
    expect(await next).toBe("b");
    // The same key, by the same asker: a failure is not an answer to share.
    expect(await queuedBuild("a", asked, async () => "mended")).toBe("mended");
  });

  it("a build that never settles gives up its turn after its limit", async () => {
    const asked = deckTicket();
    const stuck = queuedBuild("a", asked, () => new Promise<string>(() => {}), 30);
    const next = queuedBuild("b", asked, async () => "b");
    await expect(stuck).rejects.toThrow(/30 ms/);
    expect(await next).toBe("b");
    expect(await queuedBuild("a", asked, async () => "again")).toBe("again");
  }, 5_000);
});
