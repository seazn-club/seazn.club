// #239: the "find your team" box on the hub's Matches tab (`matches-hub/team-search.tsx`) - the same behaviour as the division
// schedule's (`paged-schedule.tsx`): suggestions while typing, Enter or a tap picks, X clears, and typing over a pick lets it go.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { TeamSearch } from "../matches-hub/team-search";

const options = [
  { entrantId: "e1", label: "Blue Blazers" },
  { entrantId: "e2", label: "Queens" },
  { entrantId: "e3", label: "Blue Jays" },
];
const mount = (selected: (typeof options)[number] | null = null) => {
  const onSelect = vi.fn();
  const island = renderIsland(TeamSearch, { options, selected, onSelect, dict: en as Dict });
  return { onSelect, island };
};
const input = (t: ReactElement[]) => propsOf(t.find((el) => propsOf(el)["data-testid"] === "mh-team-search")!);
const type = (t: ReactElement[], value: string) => (input(t).onChange as (e: unknown) => void)({ target: { value } });
const suggestionButtons = (t: ReactElement[]) => {
  const list = t.find((el) => propsOf(el)["data-testid"] === "mh-team-suggestions");
  if (!list) return [];
  return t.slice(t.indexOf(list)).filter((el) => el.type === "button");
};
const label = (el: ReactElement) => {
  const span = (propsOf(el).children as ReactElement);
  return propsOf(span).children as string;
};

describe("TeamSearch (#239)", () => {
  it("opens empty, with the placeholder and a 44px input", () => {
    const h = renderToStaticMarkup(<TeamSearch options={options} selected={null} onSelect={() => {}} dict={en as Dict} />);
    expect(h).toContain(`placeholder="Find your team…"`);
    expect(h).toMatch(/data-testid="mh-team-search"[^>]*value=""/);
    expect(h).toMatch(/data-testid="mh-team-search"[^>]*class="[^"]*min-h-11/);
    expect(h).not.toContain(`data-testid="mh-team-suggestions"`);
    expect(h).not.toContain(`data-testid="mh-team-clear"`);
  });

  // Chrome and Safari draw their own clear "x" in a type="search" box that has text, beside ours. A browser hides it only by
  // this pseudo-element rule; the markup is all a test without a browser can see.
  it("hides the browser's own clear button, so only ours shows", () => {
    const { island } = mount(options[0]!);
    expect(input(island.tree()).type, "premise: still a search box").toBe("search");
    expect(island.tree().some((el) => propsOf(el)["data-testid"] === "mh-team-clear"), "premise: our own clear button is up").toBe(true);
    expect(String(input(island.tree()).className)).toContain("[&::-webkit-search-cancel-button]:appearance-none");
  });

  it("typing suggests the names that contain the text, ignoring case; a tap picks that team", () => {
    const { onSelect, island } = mount();
    type(island.tree(), "bLuE");
    const rows = suggestionButtons(island.tree());
    expect(rows.map(label)).toEqual(["Blue Blazers", "Blue Jays"]);
    (propsOf(rows[1]!).onClick as () => void)();
    expect(onSelect).toHaveBeenLastCalledWith("e3");
  });

  it("Enter picks the first suggestion; with none, Enter picks nothing and the box says so", () => {
    const { onSelect, island } = mount();
    type(island.tree(), "que");
    (input(island.tree()).onKeyDown as (e: unknown) => void)({ key: "Enter", preventDefault: () => {} });
    expect(onSelect).toHaveBeenLastCalledWith("e2");
    onSelect.mockClear();
    type(island.tree(), "zzz");
    (input(island.tree()).onKeyDown as (e: unknown) => void)({ key: "Enter", preventDefault: () => {} });
    expect(onSelect).not.toHaveBeenCalled();
    expect(island.tree().some((el) => propsOf(el)["data-testid"] === "mh-team-none")).toBe(true);
  });

  it("a picked team shows its name and a Clear button that lets it go", () => {
    const { onSelect, island } = mount(options[0]!);
    expect(input(island.tree()).value).toBe("Blue Blazers");
    expect(suggestionButtons(island.tree()), "no list under a pick").toEqual([]);
    const clear = island.tree().find((el) => propsOf(el)["data-testid"] === "mh-team-clear")!;
    expect(propsOf(clear)["aria-label"]).toBe("Clear");
    (propsOf(clear).onClick as () => void)();
    expect(onSelect).toHaveBeenLastCalledWith(null);
  });

  it("typing over a pick lets it go and keeps what was typed", () => {
    const { onSelect, island } = mount(options[0]!);
    type(island.tree(), "Blue Blazer");
    expect(onSelect).toHaveBeenLastCalledWith(null);
    // The parent answers by taking the pick away; the box then holds the typed text.
    island.rerender({ options, selected: null, onSelect, dict: en as Dict } as never);
    expect(input(island.tree()).value).toBe("Blue Blazer");
  });
});

describe("TeamSearch follows the entrant noun (review of Task 17)", () => {
  it("a field of players is searched as players, pairs as pairs, a mix as entrants; teams keep the old words", () => {
    const placeholder = (noun?: "team" | "player" | "pair" | "entrant") =>
      renderToStaticMarkup(<TeamSearch options={options} selected={null} onSelect={() => {}} dict={en as Dict} {...(noun ? { noun } : {})} />).match(/placeholder="([^"]*)"/)![1];
    expect(["team", "player", "pair", "entrant"].map((n) => placeholder(n as never))).toEqual(["Find your team…", "Find a player…", "Find a pair…", "Find an entrant…"]);
    expect(placeholder(), "a caller that does not say is a team field").toBe("Find your team…");
  });
});
