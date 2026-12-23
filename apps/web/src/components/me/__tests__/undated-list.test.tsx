// "Waiting for a date": on a phone the first three rows show and a button opens the rest (spec 2026-12-22 player home, Part 1);
// from `md` every row shows and the button is gone. Which width folds is CSS (`max-md:hidden`, `md:hidden`); what is proven here
// is which rows carry it, and that the button opens and closes them and says so.
import { describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { UndatedList } from "../undated-list";

const mount = (n: number) => {
  const rows = Array.from({ length: n }, (_, i) => ({ key: `m${i + 1}`, row: `row ${i + 1}` }));
  const island = renderIsland(UndatedList, { rows, moreLabel: "Show more", lessLabel: "Show less" });
  const els = (type: string) => island.tree().filter((el) => el.type === type);
  const classes = (el: ReactElement) => String(propsOf(el).className ?? "").split(/\s+/);
  return {
    folded: () => els("li").filter((li) => classes(li).includes("max-md:hidden")).map(textOf),
    count: () => els("li").length,
    list: () => propsOf(els("ul")[0]!).id,
    button: () => els("button")[0],
    classes,
  };
};

describe("UndatedList", () => {
  it("five rows: a phone folds the last two behind a button that opens them, and closes them again", () => {
    const l = mount(5);
    expect(l.count(), "every row is there for a wider screen").toBe(5);
    const states: unknown[] = [];
    for (let press = 0; press < 3; press++) {
      const b = l.button()!;
      states.push([textOf(b), propsOf(b)["aria-expanded"], l.folded()]);
      (propsOf(b).onClick as () => void)();
    }
    expect(states).toEqual([
      ["Show more", false, ["row 4", "row 5"]],
      ["Show less", true, []],
      ["Show more", false, ["row 4", "row 5"]],
    ]);
    expect(propsOf(l.button()!)["aria-controls"]).toBe(l.list());
    expect(l.classes(l.button()!), "phones only").toContain("md:hidden");
  });

  it("three rows: all of them, and no button", () => {
    const l = mount(3);
    expect([l.count(), l.folded(), l.button()]).toEqual([3, [], undefined]);
  });
});
