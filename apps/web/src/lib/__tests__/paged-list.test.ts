// The numbers a list's pager shows. How a list reads and writes its address is tested with each list (players-list, clubs-list).
import { describe, expect, it } from "vitest";
import { pagerItems } from "@/lib/paged-list";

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
