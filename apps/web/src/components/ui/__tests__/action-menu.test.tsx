// The ⋯ menu for a row's actions. Its keyboard and outside-press behaviour is driven in the browser (e2e/directory-venue-page.spec.ts).
// Sport: not applicable.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { ActionMenu, type ActionMenuItem } from "../action-menu";

const items = (over: Partial<ActionMenuItem> = {}): ActionMenuItem[] => [
  { id: "a", label: "Alpha", onSelect: () => {}, ...over },
  { id: "b", label: "Beta", tone: "danger", onSelect: () => {}, disabled: true },
];

describe("ActionMenu", () => {
  it("is in the markup but hidden until opened, with a labelled, 44px, collapsed trigger", () => {
    const html = renderToStaticMarkup(<ActionMenu label="Actions for X" testId="t" items={items()} />);
    expect(html).toMatch(/role="menu"[^>]*\shidden/);
    expect((html.match(/role="menuitem"/g) ?? []).length).toBe(2);
    expect(html).toContain("text-red-700");
    expect(html).toMatch(/<button[^>]*disabled[^>]*role="menuitem"|<button[^>]*role="menuitem"[^>]*disabled/);
    const trigger = html.match(/<button[^>]*aria-haspopup="menu"[^>]*>/)![0];
    expect(trigger).toContain('aria-expanded="false"');
    expect(trigger).toContain('aria-label="Actions for X"');
    expect(trigger).toContain("min-h-11");
  });

  it("renders nothing when it has no items (a trigger over an empty menu is a dead control)", () => {
    expect(renderToStaticMarkup(<ActionMenu label="x" testId="t" items={[]} />)).toBe("");
  });

  it("an item with a hint has a second line; disabled, it stays in the tab order and does not run; an item without one is its bare label", () => {
    const onSelect = vi.fn();
    const hinted = items({ hint: "Why not", disabled: true, onSelect });
    const html = renderToStaticMarkup(<ActionMenu label="Actions for X" testId="t" items={hinted} />);
    expect(html).toMatch(/data-testid="t-item-a"[^>]*aria-disabled="true"[^>]*><span>Alpha<\/span><span[^>]*>Why not<\/span><\/button>/);
    expect(html.match(/<button[^>]*data-testid="t-item-a"[^>]*>/)![0]).not.toContain('disabled=""');
    expect(html).toMatch(/data-testid="t-item-b"[^>]*disabled=""[^>]*>Beta<\/button>/);
    const menu = renderIsland(ActionMenu, { label: "Actions for X", testId: "t", items: hinted });
    (propsOf(menu.tree().find((e) => propsOf(e)["data-testid"] === "t-item-a")!).onClick as () => void)();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("opens, and choosing an item closes it and runs the item once", () => {
    const onSelect = vi.fn();
    vi.stubGlobal("document", { addEventListener: () => {}, removeEventListener: () => {} });
    const menu = renderIsland(ActionMenu, { label: "Actions for X", testId: "t", items: items({ onSelect }) });
    const part = (id: string) => propsOf(menu.tree().find((e) => propsOf(e)["data-testid"] === id)!);
    (part("t-toggle").onClick as () => void)();
    expect(part("t-panel").hidden).toBe(false);
    (part("t-item-a").onClick as () => void)();
    expect(part("t-panel").hidden).toBe(true);
    expect(onSelect).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
