// The merge page's address: what it carries of the list it was opened from, and the way back it names. Sport: not applicable.
import { describe, expect, it } from "vitest";
import { listBehindHref, listBehindOf, listBehindParams, mergeHref } from "../merge-address";
import { scrubScoreUrl } from "../scrub-score-url";

const PAGE = "/o/x/directory/players/duplicates";
/** As Next hands an address to a page. */
const read = (href: string) => Object.fromEntries(new URL(href, "https://test.local").searchParams);

describe("the list behind the merge page", () => {
  it.each([
    ["players", "/o/x/directory/players?q=ann+%26+co&club=c-1&added=30&page=3&per=50"],
    ["officials", "/o/x/directory/officials?q=ruiz&role=judge&invited=open&free=2026-11-07&page=2"],
  ] as const)("%s: its search, filters and page go through a search and a pick here, and come back as they were", (list, address) => {
    const own = read(address);
    const behind = listBehindOf({ ...own, q: "the search here", list_q: own.q, list });
    const href = mergeHref("x", { keep: "p-1", with: "p-2", q: "aisha" }, behind);
    expect(href.startsWith(`${PAGE}?`)).toBe(true);
    expect(read(href)).toMatchObject({ keep: "p-1", with: "p-2", q: "aisha", list_q: own.q });
    expect(listBehindHref("x", listBehindOf(read(href)))).toBe(address);
  });

  it("a list as it opens leaves nothing in the address, and an address without one, or with nonsense, leads to that", () => {
    expect(mergeHref("x", { keep: "p-1" }, { list: "players", state: {} })).toBe(`${PAGE}?keep=p-1`);
    expect(mergeHref("x", {}, { list: "players", state: { q: "ann", page: 2 } })).toBe(`${PAGE}?list_q=ann&page=2`);
    expect(listBehindParams({ list: "officials", state: {} })).toEqual({ list: "officials" });
    for (const sp of [{}, { keep: "p-1", q: "aisha" }, { list: "https://elsewhere.test", page: "-3", per: "7" }]) {
      expect(listBehindHref("x", listBehindOf(sp)), JSON.stringify(sp)).toBe("/o/x/directory/players");
    }
  });

  it("both searches in it are search text to the analytics address filter, plain or inside another address", () => {
    const href = mergeHref("x", { keep: "p-1", q: "aisha" }, { list: "players", state: { q: "okafor", page: 2 } });
    const cleaned = `${PAGE}?keep=p-1&q=[search]&list_q=[search]&page=2`;
    expect(scrubScoreUrl(href)).toBe(cleaned);
    expect(scrubScoreUrl(encodeURIComponent(href))).toBe(encodeURIComponent(cleaned).replaceAll("%5Bsearch%5D", "[search]"));
    const queue = mergeHref("x", {}, { list: "players", state: { q: "okafor" } });
    expect(scrubScoreUrl(queue)).toBe(`${PAGE}?list_q=[search]`);
    expect(scrubScoreUrl(encodeURIComponent(queue))).toBe(`${encodeURIComponent(`${PAGE}?list_q=`)}[search]`);
  });
});
