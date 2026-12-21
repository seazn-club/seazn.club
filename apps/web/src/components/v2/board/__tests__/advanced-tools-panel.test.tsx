// The Advanced disclosure: closed on load, its body not in the markup at all
// (conditionally rendered, so a hidden-by-class copy cannot leak a control into
// the tab order or an e2e strict-mode count). Closed state: `renderToStaticMarkup`,
// as the other component tests in this folder do (vitest here has no DOM).
// Opening: the shared hook harness, firing the toggle's own `onClick`.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { AdvancedToolsPanel } from "../advanced-tools-panel";

const WARNING = "These tools move many matches at once.";

const panel = () => (
  <AdvancedToolsPanel label="Advanced" warning={WARNING}>
    <button type="button" data-testid="inner-tool">
      Re-flow
    </button>
  </AdvancedToolsPanel>
);

describe("AdvancedToolsPanel", () => {
  it("is closed by default: the toggle says so and the body is not rendered", () => {
    const html = renderToStaticMarkup(panel());
    expect(html).toContain('data-testid="board-advanced-toggle"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toMatch(/aria-controls="[^"]+"/);
    expect(html).not.toContain("board-advanced-panel");
    expect(html).not.toContain("inner-tool");
    expect(html).not.toContain(WARNING);
  });

  it("opens on the toggle's click: warning first, then the tools, and closes again", () => {
    const island = renderIsland(AdvancedToolsPanel, {
      label: "Advanced",
      warning: WARNING,
      children: panel().props.children,
    });
    const byTestId = (id: string) => island.tree().find((el) => propsOf(el)["data-testid"] === id);

    (propsOf(byTestId("board-advanced-toggle")!).onClick as () => void)();
    const opened = island.tree();
    expect(propsOf(byTestId("board-advanced-toggle")!)["aria-expanded"]).toBe(true);
    const body = byTestId("board-advanced-panel")!;
    expect(propsOf(body).id).toBe(propsOf(byTestId("board-advanced-toggle")!)["aria-controls"]);
    expect(textOf(propsOf(body).children as never).startsWith(WARNING)).toBe(true);
    expect(opened.filter((el) => propsOf(el)["data-testid"] === "inner-tool")).toHaveLength(1);

    (propsOf(byTestId("board-advanced-toggle")!).onClick as () => void)();
    expect(byTestId("board-advanced-panel")).toBeUndefined();
  });
});
