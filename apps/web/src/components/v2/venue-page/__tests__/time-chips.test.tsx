// Opening times as chips: picking an hour and a quarter, several ranges a day, and what cannot be saved. Sport: not applicable.
import { describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { dayProblem, nextRange, RangePicker, TimeChips } from "../time-chips";

const MORNING = { open_min: 540, close_min: 720 };

describe("RangePicker", () => {
  const picker = (range: { open_min: number; close_min: number }) => {
    const onChange = vi.fn();
    const island = renderIsland(RangePicker, { range, onChange, of: "Monday" });
    const press = (label: string) => {
      const button = island.tree().find((e) => e.type === "button" && textOf(propsOf(e).children as never).trim() === label);
      if (!button) throw new Error(`no button ${label}`);
      (propsOf(button).onClick as () => void)();
    };
    return { island, onChange, press };
  };

  it("sets the opening time, then the closing time, in quarters of an hour", () => {
    const { onChange, press } = picker(MORNING);
    press("08");
    press(":45");
    press("Closes 12:00");
    press("21");
    press(":15");
    press("24");
    expect(onChange.mock.calls.flat()).toEqual([
      { open_min: 480, close_min: 720 },
      { open_min: 585, close_min: 720 },
      { open_min: 540, close_min: 1260 },
      { open_min: 540, close_min: 735 },
      { open_min: 540, close_min: 1440 },
    ]);
  });

  it("offers 24 only for closing, and a time off the quarters stays on offer", () => {
    const { island, press } = picker({ open_min: 550, close_min: 1440 });
    const labels = () => island.tree().filter((e) => e.type === "button").map((e) => textOf(propsOf(e).children as never).trim());
    expect(labels()).not.toContain("24");
    expect(labels().filter((l) => l.startsWith(":"))).toEqual([":00", ":10", ":15", ":30", ":45"]);
    press("Closes 24:00");
    expect(labels()).toContain("24");
    const minutes = island.tree().filter((e) => e.type === "button" && textOf(propsOf(e).children as never).trim().startsWith(":"));
    expect(minutes.map((e) => propsOf(e).disabled), "nothing after midnight").toEqual([true, true, true, true]);
  });
});

describe("TimeChips", () => {
  it("adds a range after the last one, opens it, and removes one", () => {
    const onChange = vi.fn();
    const onOpen = vi.fn();
    const chips = renderIsland(TimeChips, { ranges: [MORNING], onChange, open: null, onOpen, of: "Monday" });
    const named = (label: string) => propsOf(chips.tree().find((e) => propsOf(e)["aria-label"] === label)!).onClick as () => void;
    named("Monday: add times")();
    expect(onChange).toHaveBeenLastCalledWith([MORNING, { open_min: 780, close_min: 960 }]);
    expect(onOpen).toHaveBeenLastCalledWith(1);
    named("Monday: change 09:00–12:00")();
    expect(onOpen).toHaveBeenLastCalledWith(0);
    named("Monday: remove 09:00–12:00")();
    expect(onChange).toHaveBeenLastCalledWith([]);
    expect(onOpen).toHaveBeenLastCalledWith(null);
  });
});

describe("nextRange", () => {
  it("is a new day's nine to five, or what is left after the last range", () => {
    const table: [{ open_min: number; close_min: number }[], object][] = [
      [[], { open_min: 540, close_min: 1020 }],
      [[MORNING], { open_min: 780, close_min: 960 }],
      [[{ open_min: 540, close_min: 1320 }], { open_min: 1380, close_min: 1440 }],
      [[{ open_min: 840, close_min: 960 }, MORNING], { open_min: 1020, close_min: 1200 }],
      // Nothing left in the evening: before the first one.
      [[{ open_min: 600, close_min: 1440 }], { open_min: 360, close_min: 540 }],
    ];
    for (const [ranges, want] of table) expect(nextRange(ranges), JSON.stringify(ranges)).toEqual(want);
    expect(table).toHaveLength(5);
  });
});

describe("dayProblem", () => {
  it("names what the server would refuse", () => {
    const table: [{ open_min: number; close_min: number }[], string | null][] = [
      [[], null],
      [[MORNING, { open_min: 720, close_min: 900 }], null],
      [[{ open_min: 840, close_min: 960 }, MORNING], null],
      [[MORNING, { open_min: 700, close_min: 900 }], "overlap"],
      [[{ open_min: 700, close_min: 900 }, MORNING], "overlap"],
      [[{ open_min: 600, close_min: 600 }], "order"],
      [[{ open_min: 1020, close_min: 540 }], "order"],
    ];
    for (const [ranges, want] of table) expect(dayProblem(ranges), JSON.stringify(ranges)).toBe(want);
    expect(table).toHaveLength(7);
  });
});
