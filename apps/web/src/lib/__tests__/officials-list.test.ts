// The Officials list's state lives in its address: the search, the three filters, the page. A broken link still opens a list.
import { describe, expect, it } from "vitest";
import { officialsHref, officialsQueryOf, type OfficialsQuery } from "@/lib/officials-list";
import { LIST_PER_PAGE } from "@/lib/paged-list";

const DEFAULTS: OfficialsQuery = { q: "", role: "", invited: "", free: "", page: 1, per: LIST_PER_PAGE[0] };
const BASE = "/o/riverside/directory/officials";

describe("the Officials address", () => {
  it("names a search, a role, who has an invite, a day and a page, and is read back as it was written", () => {
    const table: [state: OfficialsQuery, address: string][] = [
      [DEFAULTS, BASE],
      [{ ...DEFAULTS, role: "chair_umpire" }, `${BASE}?role=chair_umpire`],
      [{ ...DEFAULTS, invited: "no" }, `${BASE}?invited=no`],
      [{ ...DEFAULTS, invited: "open" }, `${BASE}?invited=open`],
      [{ ...DEFAULTS, free: "2028-02-29" }, `${BASE}?free=2028-02-29`],
      [
        { q: "50% & co", role: "table lead", invited: "open", free: "2027-01-02", page: 3, per: LIST_PER_PAGE[1] },
        `${BASE}?q=50%25+%26+co&role=table+lead&invited=open&free=2027-01-02&page=3&per=${LIST_PER_PAGE[1]}`,
      ],
    ];
    for (const [state, address] of table) {
      expect(officialsHref("riverside", state)).toBe(address);
      expect(officialsQueryOf(Object.fromEntries(new URL(address, "http://x").searchParams)), address).toEqual(state);
    }
    expect(table).toHaveLength(6);
  });

  it("gives the default for anything missing or malformed, and never throws", () => {
    const broken = [
      {}, { q: "\0" }, { role: "\0" }, { invited: "yes" }, { invited: "" }, { page: "0" }, { per: "1000" },
      // Not a day, not in the calendar, and a year the database does not hold.
      { free: "tomorrow" }, { free: "2027-02-29" }, { free: "2027-13-01" }, { free: "2027-1-2" }, { free: "0000-01-01" }, { free: "2027-01-02T00:00" },
    ];
    for (const sp of broken) expect(officialsQueryOf(sp), JSON.stringify(sp)).toEqual(DEFAULTS);
    expect(broken).toHaveLength(13);
    expect(officialsQueryOf({ role: ["judge", "scorer"] }), "a repeated key: the first one").toEqual({ ...DEFAULTS, role: "judge" });
  });
});
