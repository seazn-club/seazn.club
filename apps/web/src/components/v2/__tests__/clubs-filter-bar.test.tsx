// The three lists and the search box above Clubs & Teams. The race handling between typing, links and slow answers is the Players bar's own
// (use-list-filters, tested through players-filter-bar.test.tsx); here is what this bar asks for. Sport: not applicable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { ClubsFilterBar } from "@/components/v2/clubs-filter-bar";
import type { ClubsQuery } from "@/lib/clubs-list";
import { LIST_PER_PAGE } from "@/lib/paged-list";

const BASE = "/o/riverside/directory/clubs";
const PAUSE = 1_000; // longer than the bar waits
const [PER, MORE] = LIST_PER_PAGE;

function mount(over: Partial<ClubsQuery> = {}) {
  const query: ClubsQuery = { q: "", show: "clubs", page: 1, per: PER, ...over };
  const island = renderIsland(ClubsFilterBar, { orgSlug: "riverside", query, totals: { clubs: 38, teams: 1112, unattached: 4 } });
  const tabs = () =>
    island.tree().filter((el) => typeof propsOf(el).href === "string").map((el) => ({ ...propsOf(el), name: textOf(el).replace(/\s+/g, " ") }) as Record<string, unknown>);
  return {
    tabs,
    /** A plain click on a list's link. Answers whether the link was left to go there itself. */
    choose: (name: string) => {
      const held = vi.fn();
      (tabs().find((t) => t.name === name)!.onNavigate as ((e: unknown) => void) | undefined)?.({ preventDefault: held });
      return held.mock.calls.length === 0;
    },
    type: (value: string) => (propsOf(island.tree().find((el) => propsOf(el).type === "search")!).onChange as (e: unknown) => void)({ target: { value } }),
  };
}
const went = () => [...router.push.mock.calls, ...router.replace.mock.calls].map((call) => call[0]);

beforeEach(() => {
  vi.useFakeTimers();
  router.push.mockReset();
  router.replace.mockReset();
  vi.stubGlobal("window", { location: { origin: "https://seazn.test", pathname: BASE, search: "" }, addEventListener: () => {}, removeEventListener: () => {} });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("ClubsFilterBar", () => {
  it("links the three lists, each at page 1 with the search and the page size kept, and marks the one on screen", () => {
    const bar = mount({ show: "teams", q: "river", page: 3, per: MORE });
    expect(bar.tabs().map((t) => [t.name, t.href, t["aria-current"]])).toEqual([
      ["Clubs 38", `${BASE}?q=river&per=${MORE}`, undefined],
      ["Teams 1,112", `${BASE}?q=river&show=teams&per=${MORE}`, "page"],
      ["Teams without a club 4", `${BASE}?q=river&show=unattached&per=${MORE}`, undefined],
    ]);
    for (const tab of bar.tabs()) expect((tab.className as string).split(/\s+/), "44px to press").toContain("min-h-11");
  });

  it("another list takes what was just typed along, before the pause is over, and is asked for once", () => {
    const bar = mount({ page: 2 });
    bar.type("river");
    expect(bar.choose("Teams 1,112")).toBe(false);
    vi.advanceTimersByTime(PAUSE);
    expect(went()).toEqual([`${BASE}?q=river&show=teams`]);
  });

  it("the list on screen is an ordinary link: from page 3 it goes to page 1", () => {
    expect(mount({ page: 3 }).choose("Clubs 38")).toBe(true);
    expect(went()).toEqual([]);
  });

  it("a search stays in its list and starts at page 1", () => {
    const bar = mount({ show: "unattached", page: 3 });
    bar.type("river");
    vi.advanceTimersByTime(PAUSE);
    expect(went()).toEqual([`${BASE}?q=river&show=unattached`]);
  });

  it("each list says how many it has in all, whatever is searched for", () => {
    expect(mount({ q: "river", show: "unattached" }).tabs().map((t) => t.name)).toEqual(["Clubs 38", "Teams 1,112", "Teams without a club 4"]);
  });
});
