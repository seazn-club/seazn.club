// The heading of a Directory list: its title, how many are listed, and what can be done, the main action last. Sport: not applicable.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { ListHeader, type ListHeaderAction } from "@/components/v2/list-header";

const pressable = (html: string) =>
  [...html.matchAll(/<(a|button)( [^>]*)>([^<]*)</g)].map(([, tag, attrs, text]) => ({ tag, text, classes: attrs!.match(/class="([^"]*)"/)![1]!.split(/\s+/), attrs: attrs! }));

describe("ListHeader", () => {
  it("says the title and the count, and draws the last action as the main one", () => {
    const actions: ListHeaderAction[] = [{ label: "Import", href: "/import" }, { label: "New club", onSelect: () => {} }, { label: "Add player", testId: "player-add", onSelect: () => {} }];
    const html = renderToStaticMarkup(<ListHeader title="Players" count="46 players" actions={actions} />);
    expect(html).toMatch(/<h2[^>]*>Players<\/h2>/);
    expect(html).toMatch(/<p role="status"[^>]*>46 players<\/p>/);
    const pressed = pressable(html);
    expect(pressed.map(({ tag, text }) => [tag, text])).toEqual([["a", "Import"], ["button", "New club"], ["button", "Add player"]]);
    expect(pressed.map(({ classes }) => classes.includes("btn-primary"))).toEqual([false, false, true]);
    expect(pressed.every(({ classes }) => classes.includes("min-h-11"))).toBe(true);
    expect([pressed[0]!.attrs, pressed[2]!.attrs].map((attrs) => attrs.match(/(?:href|data-testid)="[^"]*"/)![0])).toEqual(['href="/import"', 'data-testid="player-add"']);
  });

  it("does what the action says, and has nothing to press for somebody with nothing to do", () => {
    const onSelect = vi.fn();
    const island = renderIsland(ListHeader, { title: "Players", count: "1 player", actions: [{ label: "Add player", onSelect }] });
    const main = island.tree().find((el) => el.type === "button" && textOf(el) === "Add player")!;
    (propsOf(main).onClick as () => void)();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(pressable(renderToStaticMarkup(<ListHeader title="Players" count="1 player" actions={[]} />))).toEqual([]);
  });
});
