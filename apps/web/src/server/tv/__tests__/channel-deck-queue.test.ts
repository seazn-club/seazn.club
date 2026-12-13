// The hall TV channel's build queue (`server/tv/channel/deck-queue.ts`): two builds at a time for the process, one a key, and no
// build that can hold a lane or be piled on. No database and no sport: it queues whatever it is handed.
import { afterEach, describe, expect, it, vi } from "vitest";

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
  it("runs two builds at a time, started in the order they were asked for", async () => {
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
    const keys = ["a", "b", "c", "d", "e"];
    expect(await Promise.all(keys.map((key) => queuedBuild(key, asked, build(key))))).toEqual(keys);
    expect(log).toEqual(keys);
    expect(peak).toBe(2);
  });

  it("shares a build that is waiting, or that started after the asker did", async () => {
    const builds: string[] = [];
    const held = gate();
    const early = deckTicket(); // an asker whose ticket is older than every start
    const hold = (name: string) => async () => {
      builds.push(name);
      await held.promise;
      return name;
    };
    const a = queuedBuild("a", deckTicket(), hold("a1"));
    const b = queuedBuild("b", deckTicket(), hold("b1"));
    const c = queuedBuild("c", deckTicket(), hold("c1"));
    await settle();
    expect(builds, "premise: two run, one waits").toEqual(["a1", "b1"]);
    const joinsRunning = queuedBuild("a", early, hold("a2"));
    const joinsWaiting = queuedBuild("c", deckTicket(), hold("c2"));
    held.open();
    expect(await Promise.all([a, b, c, joinsRunning, joinsWaiting])).toEqual(["a1", "b1", "c1", "a1", "c1"]);
    expect(builds).toEqual(["a1", "b1", "c1"]);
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

  it("a build that throws frees its lane and is forgotten", async () => {
    const asked = deckTicket();
    const bad = queuedBuild("a", asked, async () => {
      throw new Error("standings broke");
    });
    const worse = queuedBuild("b", asked, () => {
      throw new Error("threw at once");
    });
    const next = queuedBuild("c", asked, async () => "c");
    await expect(bad).rejects.toThrow("standings broke");
    await expect(worse).rejects.toThrow("threw at once");
    expect(await next).toBe("c");
    // The same key, by the same asker: a failure is not an answer to share.
    expect(await queuedBuild("a", asked, async () => "mended")).toBe("mended");
  });

  it("a build past its limit gives up its lane, and its key is refused until the old work ends", async () => {
    let built = 0;
    const old = gate();
    const other = gate();
    const stuck = queuedBuild("a", deckTicket(), async () => {
      built++;
      await old.promise;
      return "old";
    }, 30);
    const beside = queuedBuild("b", deckTicket(), async () => {
      await other.promise;
      return "b";
    });
    await settle();
    // Asked while it runs: this one waits for the key, and is told the moment the key is given up on.
    const behind = queuedBuild("a", deckTicket(), async () => ++built);
    const next = queuedBuild("c", deckTicket(), async () => "c");
    await expect(stuck).rejects.toThrow(/30 ms/);
    await expect(behind).rejects.toThrow(/not ended/);
    expect(await next, "its lane went to the next").toBe("c");
    for (let poll = 0; poll < 3; poll++) {
      await expect(queuedBuild("a", deckTicket(), async () => ++built)).rejects.toThrow(/not ended/);
    }
    expect(built, "nothing was started beside the old work").toBe(1);
    old.open();
    await settle();
    expect(await queuedBuild("a", deckTicket(), async () => "again")).toBe("again");
    other.open();
    expect(await beside).toBe("b");
  }, 5_000);

  it("old work that fails in the end releases its key too", async () => {
    const old = gate();
    const stuck = queuedBuild("a", deckTicket(), async () => {
      await old.promise;
      return "old";
    }, 20);
    await expect(stuck).rejects.toThrow(/20 ms/);
    old.fail(new Error("the connection dropped"));
    await settle();
    expect(await queuedBuild("a", deckTicket(), async () => "again")).toBe("again");
  }, 5_000);

  it("one key never runs twice at once, though a lane is free", async () => {
    const held = gate();
    let built = 0;
    const first = queuedBuild("a", deckTicket(), async () => {
      built++;
      await held.promise;
      return 1;
    });
    await settle();
    const second = queuedBuild("a", deckTicket(), async () => ++built);
    await settle();
    expect(built, "the second waits for its key").toBe(1);
    held.open();
    expect([await first, await second]).toEqual([1, 2]);
  });
});

describe("the limit timer of a build that finished in time", () => {
  afterEach(() => vi.useRealTimers());

  it("is cleared, so a later job for the same key is never refused at the old limit", async () => {
    vi.useFakeTimers();
    const LIMIT = 1_000;
    // The first build of key "a" ends at once, far inside its limit.
    expect(await queuedBuild("a", deckTicket(), async () => "a1", LIMIT)).toBe("a1");
    expect(vi.getTimerCount(), "a finished build leaves no timer behind").toBe(0);
    await vi.advanceTimersByTimeAsync(500);

    // Both lanes taken by other keys, so the next job for "a" has to WAIT.
    const holdB = gate();
    const holdC = gate();
    const b = queuedBuild("b", deckTicket(), async () => (await holdB.promise, "b"), 10_000);
    const c = queuedBuild("c", deckTicket(), async () => (await holdC.promise, "c"), 10_000);
    await vi.advanceTimersByTimeAsync(0);
    let started = 0;
    const second = queuedBuild("a", deckTicket(), async () => (++started, "a2"), LIMIT);
    const outcome = second.then(
      (value) => ({ value }),
      (error: Error) => ({ error: error.message }),
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(started, "premise: the lanes are full, so it waits").toBe(0);

    // Past where the first build's limit would have fired: a waiting job of its key must not be refused.
    await vi.advanceTimersByTimeAsync(LIMIT);
    holdB.open();
    expect(await b).toBe("b");
    expect(await outcome, "it ran when a lane freed").toEqual({ value: "a2" });
    expect(started).toBe(1);
    holdC.open();
    expect(await c).toBe("c");
  });
});
