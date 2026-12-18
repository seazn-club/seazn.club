// Task 22 (#278), review fix 2: the Entrants tab's line under the search box. The header count (`5 entrants`) leaves out whoever withdrew
// or was disqualified, but the table keeps their rows, so "Showing 20 of 22" over a header of "21 entrants" read as a miscount. Only when
// somebody has left does the line say so: "Showing 20 of 22, including 1 who left" - and the words are said in the number's own form.
// Driven through the real EntrantsPanel with the hook harness (the same mount as `entrants-panel-list-chrome.test.tsx`).
import { describe, expect, it, vi } from "vitest";
import { renderIsland, propsOf, textOf } from "@/components/__tests__/_hook-harness";
import { EntrantsPanel } from "@/components/v2/entrants-panel";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));
const api = vi.hoisted(() => ({ personsLoaded: 0 }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string) => {
      if (url.startsWith("/api/v1/persons?")) {
        api.personsLoaded++;
        return { items: [], nextCursor: null };
      }
      return [];
    }),
  };
});

const INDIVIDUAL: EffectiveEntrantModel = { kinds: ["individual"], defaultKind: "individual", squadNumbers: false, captain: false, maxTeamMembers: null };
const flush = () => new Promise((r) => setTimeout(r, 0));
const entrant = (i: number, status: string) => ({
  id: `e${i}`, kind: "individual", team_id: null, display_name: `Invented Player ${i}`, seed: null, status, badge_url: null,
});

const propsFor = (statuses: string[]) =>
  ({
    divisionId: "div-1",
    entrants: statuses.map((s, i) => entrant(i + 1, s)),
    canEdit: true,
    positionGroups: [],
    roles: [],
    eligibility: { category: null, age_min: null, age_max: null, eligibility_note: null },
    entrantModel: INDIVIDUAL,
    viewerPlan: "community" as const,
    divisionStatus: "setup",
  }) as never;

async function mount(statuses: string[]) {
  api.personsLoaded = 0;
  const island = renderIsland(EntrantsPanel, propsFor(statuses));
  await vi.waitFor(() => expect(api.personsLoaded, "premise: Players was read").toBeGreaterThan(0));
  await flush();
  const byTestId = (id: string) => island.tree().find((el) => propsOf(el)["data-testid"] === id);
  return { island, byTestId };
}

async function line(statuses: string[]) {
  const { byTestId } = await mount(statuses);
  return { count: textOf([byTestId("entrants-count")!]), shown: textOf([byTestId("entrants-search-count")!]) };
}

describe("the line under the Entrants search box", () => {
  it("says who left only when somebody has: one, several, and nobody", async () => {
    const field = Array.from({ length: 21 }, () => "registered");
    const one = await line([...field, "withdrawn"]);
    expect(one.count, "premise: the header leaves the withdrawn one out").toBe("21 entrants");
    expect(one.shown).toBe("Showing 20 of 22, including 1 who left");

    const several = await line([...field, "withdrawn", "disqualified", "withdrawn"]);
    expect(several.count).toBe("21 entrants");
    expect(several.shown).toBe("Showing 20 of 24, including 3 who left");

    const nobody = await line(field);
    expect(nobody.shown, "nobody left: the line is as it was").toBe("Showing 20 of 21");
  });
});

describe("adding an entrant while a search is typed", () => {
  it("clears the search, so the new row is on screen", async () => {
    const field = Array.from({ length: 22 }, () => "registered");
    const { island, byTestId } = await mount(field);
    const typed = (onChange: unknown, value: string) => (onChange as (e: { target: { value: string } }) => void)({ target: { value } });
    typed(propsOf(byTestId("entrants-search")!).onChange, "Invented Player 7");
    expect(textOf([byTestId("entrants-search-count")!]), "premise: the search is on and found one").toBe("Matches: 1");
    expect(propsOf(byTestId("entrants-search")!).value).toBe("Invented Player 7");

    // Somebody is added (the page re-sends the list with one more).
    island.rerender(propsFor([...field, "registered"]));
    expect(propsOf(byTestId("entrants-search")!).value, "the typed search is cleared").toBe("");
    expect(textOf([byTestId("entrants-search-count")!]), "and the whole list, the new row among it, is on screen").toBe("Showing 23 of 23");
  });
});
