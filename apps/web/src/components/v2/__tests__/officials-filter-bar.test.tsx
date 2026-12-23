// The search box and the three filters above the Officials list. The race handling between typing, links and slow answers is the shared hook's
// (use-list-filters, tested through players-filter-bar.test.tsx); here is what this bar asks for. Sport: not applicable.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

import { OfficialsFilterBar } from "@/components/v2/officials-filter-bar";
import type { OfficialsQuery } from "@/lib/officials-list";
import { LIST_PER_PAGE } from "@/lib/paged-list";

const BASE = "/o/riverside/directory/officials";
/** A page size that is not the default, so that it is written. */
const PER = LIST_PER_PAGE[1];
const [NONE, OPEN] = ["officials-not-invited", "officials-invite-open"];
const PAUSE = 1_000; // longer than the bar waits

function mount(over: Partial<OfficialsQuery> = {}, { notInvited = 7, roles = ["judge", "table_lead"] } = {}) {
  const query: OfficialsQuery = { q: "", role: "", invited: "", free: "", page: 1, per: LIST_PER_PAGE[0], ...over };
  const island = renderIsland(OfficialsFilterBar, { orgSlug: "riverside", query, notInvited, roles });
  const find = (type: string, inputType?: string) => island.tree().find((el) => el.type === type && (!inputType || propsOf(el).type === inputType));
  const change = (type: string, inputType?: string) => (value: string) =>
    (propsOf(find(type, inputType)!).onChange as (e: unknown) => void)({ target: { value } });
  return {
    island,
    search: change("input", "search"),
    role: change("select"),
    day: change("input", "date"),
    dayShown: () => propsOf(find("input", "date")!).value,
    options: () => island.tree().filter((el) => el.type === "option").map((el) => [propsOf(el).value, textOf(el)]),
    /** The button with this test id: what it says, whether it is pressed, and pressing it. Nothing when it is not there. */
    button: (id: string) => {
      const el = island.tree().find((node) => propsOf(node)["data-testid"] === id);
      return el && { says: textOf(el), pressed: propsOf(el)["aria-pressed"], press: propsOf(el).onClick as () => void };
    },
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

describe("OfficialsFilterBar", () => {
  it("each filter keeps the others and the page size, and goes back to page 1", () => {
    const on = { q: "ana", role: "judge", free: "2027-05-10", invited: "no" as const, page: 3, per: PER };
    const asked: [string, (bar: ReturnType<typeof mount>) => void, string][] = [
      ["role", (bar) => bar.role("table_lead"), `${BASE}?q=ana&role=table_lead&invited=no&free=2027-05-10&per=${PER}`],
      ["day", (bar) => bar.day("2027-06-01"), `${BASE}?q=ana&role=judge&invited=no&free=2027-06-01&per=${PER}`],
      ["not invited", (bar) => bar.button(NONE)!.press(), `${BASE}?q=ana&role=judge&free=2027-05-10&per=${PER}`],
      ["search", (bar) => (bar.search("ben"), vi.advanceTimersByTime(PAUSE)), `${BASE}?q=ben&role=judge&invited=no&free=2027-05-10&per=${PER}`],
    ];
    for (const [name, act, address] of asked) {
      router.push.mockReset();
      act(mount(on));
      expect(went(), name).toEqual([address]);
    }
    expect(asked).toHaveLength(4);
  });

  it("a year half typed is not asked for, stays in the box, and clearing the day drops the filter", () => {
    const bar = mount({ free: "2027-05-10" });
    bar.day("0002-05-10");
    expect([went(), bar.dayShown()]).toEqual([[], "0002-05-10"]);
    bar.day("2028-05-10");
    expect([went(), bar.dayShown()]).toEqual([[`${BASE}?free=2028-05-10`], "2028-05-10"]);
    bar.day("");
    expect(went()).toEqual([`${BASE}?free=2028-05-10`, BASE]);
  });

  it("offers the roles somebody has, by their names, and the one in the address even when nobody has it any more", () => {
    expect(mount().options()).toEqual([["", "All roles"], ["judge", "Judge"], ["table_lead", "Table Lead"]]);
    expect(mount({ role: "scorer" }).options()).toContainEqual(["scorer", "Scorer"]);
  });

  it("says how many officials are not invited, and nothing when everybody is", () => {
    expect([1240, 0].map((notInvited) => mount({}, { notInvited }).button(NONE)!.says)).toEqual(["Not invited 1,240", "Not invited"]);
  });

  it("shows the filter for open invites only while it is on: pressed it goes, and Not invited takes its place", () => {
    for (const invited of ["", "no"] as const) expect(mount({ invited }).button(OPEN), invited).toBeUndefined();
    const on = { q: "ana", role: "judge", invited: "open" as const, page: 2, per: PER };
    const bar = mount(on);
    expect([bar.button(OPEN), bar.button(NONE)]).toMatchObject([{ says: "Invited, not accepted", pressed: true }, { pressed: false }]);
    bar.button(OPEN)!.press();
    expect([went(), bar.button(OPEN)]).toEqual([[`${BASE}?q=ana&role=judge&per=${PER}`], undefined]);
    router.push.mockReset();
    mount(on).button(NONE)!.press();
    expect(went()).toEqual([`${BASE}?q=ana&role=judge&invited=no&per=${PER}`]);
  });
});
