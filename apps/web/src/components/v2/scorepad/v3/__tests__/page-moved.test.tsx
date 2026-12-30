// The question after a point is under the keys, and a wide page scrolls itself to it. The mouse is over another key then, and the second click of a scorer
// who has not looked yet gave the game away, or was a Time-out. For a moment that click does nothing. Through the REAL host of the wide pad: the scroll is
// played here (a page without a DOM has none), and the one in a browser is `e2e/scorepad-v3-tennis.spec.ts`.
// Volleyball stands for every pad with a question after a point: the rule is the host's and asks no sport.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { volleyball } from "@seazn/engine/sports/setbased";
import enUi from "@/dictionaries/en/ui.json";
import { propsOf } from "@/components/__tests__/_hook-harness";
import type { QueueStore } from "../../queue-store";
import { mountHost, pass, takeDown } from "../phone/__tests__/_pad-rig";
import { resolvePad } from "../registry";
import { say } from "../skins/__tests__/_football-phone";
import { TileGrid } from "../tile-grid";
import type { TileSpec } from "../types";

vi.mock("../phone/use-phone-pad", () => ({ usePhonePad: () => null }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("../../queue-store", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../queue-store")>();
  const stores = new Map<string, QueueStore>();
  return { ...actual, indexedDbQueueStore: (name: string) => stores.get(name) ?? (stores.set(name, actual.memoryQueueStore()), stores.get(name)!) };
});
vi.mock("@/lib/supabase-browser", () => ({
  realtimeClient: () => ({
    realtime: { setAuth: async () => {} },
    channel: () => {
      const channel = { on: () => channel, subscribe: (status: (s: string) => void) => (status("SUBSCRIBED"), channel), unsubscribe: () => {} };
      return channel;
    },
  }),
}));
// The real fold, answered with the same object for the same events (pad-host-open-sheet.test.tsx says why).
vi.mock("../../module-client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../module-client")>();
  const seen = new Map<string, ReturnType<typeof actual.foldClientFacts>>();
  return {
    ...actual,
    foldClientFacts: (...args: Parameters<typeof actual.foldClientFacts>) => {
      const key = JSON.stringify([(args[0] as { key?: string }).key, args[1], args[2], args[3]]);
      if (!seen.has(key)) seen.set(key, actual.foldClientFacts(...args));
      return seen.get(key)!;
    },
  };
});

afterEach(async () => {
  await takeDown();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const six = (entrantId: string): LineupPair["home"] => ({ entrantId, slots: ["S", "OH", "MB", "OPP", "OH", "MB"].map((positionKey, i) => ({ personId: `${entrantId}${i + 1}`, slot: "starting", orderNo: i + 1, squadNumber: i + 1, positionKey })) });
const POINT = { type: "volleyball.rally", payload: { wonBy: "H", serving: "H" } };
/** Where the scorer clicks a half, and the keys that can be there. */
const HERE = { clientX: 400, clientY: 500 };
const IN_THE_QUESTION = ["goal type", "name"];
const button = (name: string) => ({ name, closest: (what: string) => (what === "button" || (what === '[data-role="v3-dock"]' && IN_THE_QUESTION.includes(name)) ? button.all[name] : null) }) as unknown as Element;
button.all = {} as Record<string, Element>;
for (const name of ["half", "time-out", "take back", ...IN_THE_QUESTION]) button.all[name] = button(name);

/** The pad with a point just recorded by a click on the half. `scrolls`: how far the page then moves to the question. */
const afterAPoint = async ({ scrolls, wide = true }: { scrolls: number; wide?: boolean }) => {
  const { host } = await mountHost({
    sport: "volleyball",
    skin: resolvePad("volleyball", say(enUi))!,
    cfg: volleyball.configSchema.parse({}),
    lineups: { home: six("H"), away: six("A") },
    names: { home: "Falcons", away: "Harbour Sharks" },
  });
  Object.assign(window, { matchMedia: () => ({ matches: wide }) });
  await pass(400);
  // The pad's own place on the screen: read once before the question scrolls the page to itself, and after it from then on.
  let reads = 0;
  const root = { getBoundingClientRect: () => ({ top: reads++ === 0 ? 100 : 100 - scrolls }) };
  /** A click at a place, on whatever key is there now. True: it reaches the key. */
  const click = (on: string, at: { clientX: number; clientY: number; detail?: number } = HERE) => {
    const stops: string[] = [];
    const capture = propsOf(host.tree().find((e) => propsOf(e)["data-role"] === "pad-v3")!).onClickCapture as ((event: object) => void) | undefined;
    capture?.({ detail: 1, ...at, target: button.all[on], currentTarget: root, preventDefault: () => stops.push("default"), stopPropagation: () => stops.push("handlers") });
    expect([0, 2], "stopped whole or not at all").toContain(stops.length);
    return stops.length === 0;
  };
  expect(click("half"), "rig: the point").toBe(true);
  (propsOf(host.tree().find((e) => e.type === TileGrid)!).onAction as (action: TileSpec["action"]) => void)({ event: POINT });
  await pass(0);
  expect(host.tree().some((e) => propsOf(e)["data-role"] === "v3-dock"), "rig: the pad asks about it").toBe(true);
  return { click, reads: () => reads };
};

describe("the page has just scrolled itself to a question", () => {
  it("a second click at the same place does nothing for a second, and then it counts", async () => {
    const pad = await afterAPoint({ scrolls: 300 });
    for (const wait of [40, 360, 500]) {
      await pass(wait);
      expect(pad.click("time-out"), `${wait} ms on`).toBe(false);
    }
    await pass(100);
    expect(pad.click("time-out"), "1 s after it moved: the ones before did not start the wait again").toBe(true);
  });

  it("Take back, and every key the scorer goes to, counts at once", async () => {
    const pad = await afterAPoint({ scrolls: 300 });
    expect(pad.click("take back", { clientX: 1100, clientY: 260 })).toBe(true);
  });

  it("a busy page gets round to a click late: it is judged by when it was made", async () => {
    const pad = await afterAPoint({ scrolls: 300 });
    const made = performance.now() + 800;
    await pass(1_200);
    const event = (type: string, timeStamp: number) => Object.defineProperties(new Event(type), { timeStamp: { value: timeStamp }, detail: { value: 1 }, pointerId: { value: 7 } });
    window.dispatchEvent(event("pointerup", made));
    const late = event("click", performance.now());
    Object.assign(window, { event: late });
    window.dispatchEvent(late);
    expect(pad.click("time-out"), "made 800 ms after the page moved, handled after 1.2 s").toBe(false);
    Object.assign(window, { event: undefined });
    expect(pad.click("time-out"), "rig: one made now counts").toBe(true);
  });

  it("the half is still under the mouse: the click is the next point", async () => {
    const pad = await afterAPoint({ scrolls: 30 });
    expect(pad.click("half")).toBe(true);
  });

  // Field hockey: the kind of goal, and the scorer's name comes up right where that was.
  it("an answer, and the next one in its place: he is in the question, so both count", async () => {
    const pad = await afterAPoint({ scrolls: 300 });
    const there = { clientX: 300, clientY: 700 };
    expect([pad.click("goal type", there), pad.click("name", there)]).toEqual([true, true]);
  });

  it("a key pressed on the keyboard counts, for that has no place", async () => {
    const pad = await afterAPoint({ scrolls: 300 });
    expect(pad.click("time-out", { ...HERE, detail: 0 })).toBe(true);
  });

  it.each([
    ["the question was on the screen already, and the page did not move", { scrolls: 0 }],
    ["a phone, on its side too", { scrolls: 300, wide: false }],
  ])("%s: nothing is held back", async (_name, page) => {
    const pad = await afterAPoint(page);
    expect(pad.click("time-out")).toBe(true);
    expect(pad.reads(), "rig: the pad looked where it is").toBeGreaterThan(0);
  });
});
