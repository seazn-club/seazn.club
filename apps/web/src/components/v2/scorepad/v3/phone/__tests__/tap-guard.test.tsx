// The second tap of a quick double on a screen that has just come up. The glass over it (`TapGuard`) is tested where it is used; this is the other half,
// which asks each press when it was made, on both screens that have it: the phone's sheet, and a panel in the page of every wider pad. The whole pad,
// with real entries, is in ../../../__tests__/double-press.test.tsx.
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import { ChoiceDock } from "../../detail-dock";
import { StartTossQuestion, type StartWithToss } from "../../start-match-control";
import { PhoneSheet } from "../phone-sheet";
import { FreshPanel, TapGuard, pressedTooSoon } from "../tap-guard";

describe("pressedTooSoon", () => {
  it.each([
    ["200 ms after the screen came up", 1200, true],
    ["299 ms after", 1299, true],
    ["300 ms after", 1300, false],
    ["before it came up, on the screen that was there", 900, true],
    ["no saying when", null, false],
  ])("a press made %s", (_name, madeAt, soon) => {
    expect(pressedTooSoon(madeAt, 1000)).toBe(soon);
  });
});

const SCREENS = [
  ["the phone's sheet", (shown: string): ReactElement => <PhoneSheet title="Sub" shown={shown} onDismiss={() => {}}>{null}</PhoneSheet>],
  ["a panel in a wider pad", (shown: string): ReactElement => <FreshPanel shown={shown}>{null}</FreshPanel>],
] as const;

describe.each(SCREENS)("%s", (_name, screen) => {
  let page: EventTarget & { event?: Event };
  let mounted: ReturnType<typeof renderIsland<object>>;
  beforeEach(() => {
    vi.useFakeTimers();
    page = new EventTarget();
    vi.stubGlobal("window", page);
    vi.stubGlobal("document", Object.assign(new EventTarget(), { activeElement: null }));
    vi.advanceTimersByTime(60_000); // a page that has been open for a while
    const { type, props } = screen("who comes off");
    mounted = renderIsland(type as (props: object) => ReactNode, props as object);
  });
  afterEach(() => {
    mounted.unmount();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const show = (shown: string) => mounted.rerender(screen(shown).props as object);
  /** A finger's press made at `madeAt` and handled now; without a time, a click that has no finger. True: it reaches the screen's buttons. */
  const press = (madeAt: number | null): boolean => {
    const send = (type: string, stamp: number) => {
      const event = Object.defineProperties(new Event(type), { timeStamp: { value: stamp }, detail: { value: 1 }, pointerId: { value: 7 } });
      page.event = event;
      page.dispatchEvent(event);
    };
    if (madeAt !== null) send("pointerup", madeAt);
    send("click", performance.now());
    const stops: string[] = [];
    (propsOf(mounted.tree()[0]!).onClickCapture as (e: object) => void)({ preventDefault: () => stops.push("default"), stopPropagation: () => stops.push("handlers") });
    page.event = undefined;
    expect([0, 2], "stopped whole or not at all").toContain(stops.length);
    return stops.length === 0;
  };

  it("a press made too soon goes no further, handled at once or late; it does not make the next one wait", () => {
    const up = performance.now();
    vi.advanceTimersByTime(200);
    expect(press(performance.now()), "at once").toBe(false);
    vi.advanceTimersByTime(100);
    expect(press(performance.now()), "300 ms after the screen came up, 100 after the last").toBe(true);
    vi.advanceTimersByTime(600);
    expect(press(up + 200), "handled 900 ms after").toBe(false);
  });

  it("the wait starts again for each new question, and not when the same one is drawn again", () => {
    vi.advanceTimersByTime(400);
    show("who comes off");
    expect(press(performance.now()), "drawn again").toBe(true);
    for (const next of ["who comes on", "who comes off"]) {
      show(next);
      vi.advanceTimersByTime(80);
      expect(press(performance.now()), next).toBe(false);
      vi.advanceTimersByTime(400);
      expect(press(performance.now()), next).toBe(true);
    }
  });

  it("a press that does not say when it was made is let through: the glass is over the screen while it could be a double", () => {
    vi.advanceTimersByTime(80);
    expect(press(null)).toBe(true);
  });

  // A phone that slept can stamp its events a minute behind. Every press then looks made before the screen came up, whatever screen it is.
  it("a time far behind the page's own is no time: the press counts as soon as the glass is gone", () => {
    for (const next of ["who comes on", "who comes off"]) {
      show(next);
      vi.advanceTimersByTime(300);
      expect(press(performance.now() - 50_000), next).toBe(true);
    }
  });

  it("never leaves a scorer with a screen that takes nothing: 2 s after it came up every press counts", () => {
    vi.advanceTimersByTime(1_000);
    expect(press(performance.now() - 1_500), "rig: a time a little behind is taken for one").toBe(false);
    vi.advanceTimersByTime(1_000);
    for (const behind of [0, 1_500, 1_699, 1_700, 1_999, 2_000, 5_000, 50_000]) expect(press(performance.now() - behind), `${behind} ms behind`).toBe(true);
  });
});

describe("a panel in the page", () => {
  it("has the glass over it, a new one for each question", () => {
    const panel = renderIsland(FreshPanel, { shown: "goal-1", children: <p /> });
    const glass = () => panel.tree().find((e) => e.type === TapGuard)!.key;
    const first = glass();
    panel.rerender({ shown: "goal-1", children: <p /> });
    expect(glass()).toBe(first);
    panel.rerender({ shown: "goal-2", children: <p /> });
    expect(glass()).not.toBe(first);
    expect(propsOf(panel.tree()[0]!).className, "the glass covers the panel and nothing else").toBe("relative");
  });

  // The question takes the place of the Start button, or of the question before it.
  it("the toss asked at Start on a wider screen is one, and each of its questions is new", () => {
    const side = (id: string) => ({ id, name: id });
    const start = (kind: StartWithToss["kind"], wonBy: string | null = null): StartWithToss => ({ asking: true, sending: false, kind, wonBy, press() {}, choose() {}, cancel() {}, skip: null });
    const shown = [start("cricket"), start("cricket", "H"), start("carrom"), start("tennis")].map((asked) => {
      const tree = walk(StartTossQuestion({ home: side("H"), away: side("A"), msg: (key) => key, start: asked }));
      const panel = tree.find((e) => e.type === FreshPanel)!;
      expect(walk(panel).some((e) => e.type === ChoiceDock), "over the question").toBe(true);
      return propsOf(panel).shown;
    });
    expect(new Set(shown).size).toBe(4);
  });
});
