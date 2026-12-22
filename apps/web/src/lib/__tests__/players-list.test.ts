// The Players tab's state lives in its address: what a link says is what the list shows, and a broken link still opens a list.
import { describe, expect, it } from "vitest";
import { pagerItems, playerHref, playersHref, playersQueryOf } from "@/lib/players-list";

const DEFAULTS = { q: "", club: "", added: false, page: 1, per: 25 };

describe("playersQueryOf", () => {
  it("reads every part of the address", () => {
    expect(playersQueryOf({ q: " Ada ", club: "c-1", added: "30", page: "3", per: "50" })).toEqual({
      q: "Ada", club: "c-1", added: true, page: 3, per: 50,
    });
  });

  it("gives the default for anything missing or malformed, and never throws", () => {
    let checked = 0;
    for (const sp of [
      {}, { q: "   " }, { q: "\0" }, { added: "yes" },
      { page: "0" }, { page: "-2" }, { page: "two" }, { page: "" }, { page: "1.5" },
      { per: "0" }, { per: "10" }, { per: "1000" }, { per: "all" }, { per: "" },
    ]) {
      expect(playersQueryOf(sp), JSON.stringify(sp)).toEqual(DEFAULTS);
      checked++;
    }
    expect(checked).toBe(14);
    expect(playersQueryOf({ q: ["Ada", "Bob"], page: ["2", "9"] }), "a repeated key: the first one").toEqual({ ...DEFAULTS, q: "Ada", page: 2 });
    expect(playersQueryOf({ q: "x".repeat(5_000) }).q).toHaveLength(200);
  });
});

describe("playersHref", () => {
  it("writes only what differs from the default, and is read back as it was written", () => {
    expect(playersHref("riverside", {})).toBe("/o/riverside/directory/players");
    expect(playersHref("riverside", DEFAULTS)).toBe("/o/riverside/directory/players");
    const state = { q: "100% O'Neil & co_1", club: "c-1", added: true, page: 4, per: 100 };
    const href = playersHref("riverside", state);
    const sp = Object.fromEntries(new URL(href, "http://x").searchParams);
    expect(sp).toEqual({ q: "100% O'Neil & co_1", club: "c-1", added: "30", page: "4", per: "100" });
    expect(playersQueryOf(sp)).toEqual(state);
  });
});

describe("playerHref", () => {
  it("carries the list it was opened from, so the page can lead back to it", () => {
    expect(playerHref("riverside", "p-1", DEFAULTS)).toBe("/o/riverside/directory/players/p-1");
    const state = { q: "100% O'Neil & co_1", club: "c-1", added: true, page: 4, per: 100 };
    const url = new URL(playerHref("riverside", "p-1", state), "http://x");
    expect(url.pathname).toBe("/o/riverside/directory/players/p-1");
    expect(playersQueryOf(Object.fromEntries(url.searchParams))).toEqual(state);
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
