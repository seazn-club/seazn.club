// How many rows a page has, and the numbers a list's pager shows. How a list reads and writes its address is tested with each list (players-list, clubs-list).
import { describe, expect, it } from "vitest";
import { LIST_PER_PAGE, listSearchOf, pagerItems } from "@/lib/paged-list";

describe("the page size", () => {
  it("is 15, or 50 or 100 for whoever asks, and an old address that says 25 opens at 15", () => {
    expect(LIST_PER_PAGE).toEqual([15, 50, 100]);
    expect(["", "25", "15", "50", "100"].map((per) => listSearchOf({ per }).per)).toEqual([15, 15, 15, 50, 100]);
  });
});

describe("pagerItems", () => {
  it("keeps the first, the last and the pages round this one, in seven places", () => {
    const table: [number, number, (number | "gap")[]][] = [
      [1, 1, [1]],
      [2, 3, [1, 2, 3]],
      [4, 7, [1, 2, 3, 4, 5, 6, 7]],
      [1, 50, [1, 2, 3, 4, 5, "gap", 50]],
      [4, 50, [1, 2, 3, 4, 5, "gap", 50]],
      [5, 50, [1, "gap", 4, 5, 6, "gap", 50]],
      [46, 50, [1, "gap", 45, 46, 47, "gap", 50]],
      [47, 50, [1, "gap", 46, 47, 48, 49, 50]],
      [50, 50, [1, "gap", 46, 47, 48, 49, 50]],
    ];
    let checked = 0;
    for (const [page, pages, expected] of table) {
      expect(pagerItems(page, pages), `${page} of ${pages}`).toEqual(expected);
      checked++;
    }
    expect(checked).toBe(9);
  });
});
