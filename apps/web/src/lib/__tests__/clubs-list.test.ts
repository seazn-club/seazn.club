// The Clubs & Teams list's state lives in its address: which of the three lists, the search, the page. A broken link still opens a list.
import { describe, expect, it } from "vitest";
import { clubsHref, clubsQueryOf } from "@/lib/clubs-list";
import { LIST_PER_PAGE } from "@/lib/paged-list";

const [PER, MORE] = LIST_PER_PAGE;
const DEFAULTS = { show: "clubs", q: "", page: 1, per: PER } as const;
const BASE = "/o/riverside/directory/clubs";

describe("the Clubs & Teams address", () => {
  it("names one of three lists, a search and a page, and is read back as it was written", () => {
    const table = [
      [DEFAULTS, BASE],
      [{ ...DEFAULTS, show: "teams" }, `${BASE}?show=teams`],
      [{ ...DEFAULTS, show: "unattached", q: "50% & co", page: 3, per: MORE }, `${BASE}?q=50%25+%26+co&show=unattached&page=3&per=${MORE}`],
    ] as const;
    for (const [state, address] of table) {
      expect(clubsHref("riverside", state)).toBe(address);
      expect(clubsQueryOf(Object.fromEntries(new URL(address, "http://x").searchParams)), address).toEqual(state);
    }
    expect(table).toHaveLength(3);
  });

  it("gives the default for anything missing or malformed, and never throws", () => {
    const broken = [{}, { show: "players" }, { show: "" }, { show: "toString" }, { q: "\0" }, { page: "0" }, { page: "two" }, { per: "1000" }];
    for (const sp of broken) expect(clubsQueryOf(sp), JSON.stringify(sp)).toEqual(DEFAULTS);
    expect(broken).toHaveLength(8);
    expect(clubsQueryOf({ show: ["teams", "clubs"] }), "a repeated key: the first one").toEqual({ ...DEFAULTS, show: "teams" });
  });
});
