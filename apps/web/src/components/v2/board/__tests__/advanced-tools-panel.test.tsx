// The Advanced disclosure: closed on load, its body not in the markup at all
// (conditionally rendered, so a hidden-by-class copy cannot leak a control into
// the tab order or an e2e strict-mode count). Closed state: `renderToStaticMarkup`,
// as the other component tests in this folder do (vitest here has no DOM).
// Opening: the shared hook harness, firing the toggle's own `onClick`. The board holds the open state and draws the toggle and the
// body apart (owner, 2026-12-22: on a division's Schedule tab the toggle sits beside the tabs), so this composes them the same way.
import { useId, type ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { AdvancedToolsPanel, AdvancedToolsToggle, useAdvancedToolsOpen } from "../advanced-tools-panel";

const WARNING = "These tools move many matches at once.";

const TOOLS = (
  <button type="button" data-testid="inner-tool">
    Re-flow
  </button>
);

/** The toggle and the body, joined by one open state, as the board draws them. */
function Composed({ children }: { children: ReactNode }) {
  const [open, toggle] = useAdvancedToolsOpen(false);
  const id = useId();
  return (
    <>
      <AdvancedToolsToggle label="Advanced" open={open} controls={id} onToggle={toggle} />
      <AdvancedToolsPanel id={id} open={open} warning={WARNING}>
        {children}
      </AdvancedToolsPanel>
    </>
  );
}

describe("AdvancedToolsPanel", () => {
  it("is closed by default: the toggle says so and the body is not rendered", () => {
    const html = renderToStaticMarkup(<Composed>{TOOLS}</Composed>);
    expect(html).toContain('data-testid="board-advanced-toggle"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toMatch(/aria-controls="[^"]+"/);
    expect(html).not.toContain("board-advanced-panel");
    expect(html).not.toContain("inner-tool");
    expect(html).not.toContain(WARNING);
  });

  it("opens on the toggle's click: warning first, then the tools, and closes again", () => {
    const island = renderIsland(Composed, { children: TOOLS });
    // The harness renders one component deep: the toggle and the body are this composition's children, drawn here by calling them.
    const toggleButton = () => {
      const el = island.tree().find((e) => e.type === AdvancedToolsToggle)!;
      return AdvancedToolsToggle(propsOf(el) as Parameters<typeof AdvancedToolsToggle>[0]);
    };
    const body = () => {
      const el = island.tree().find((e) => e.type === AdvancedToolsPanel)!;
      return AdvancedToolsPanel(propsOf(el) as Parameters<typeof AdvancedToolsPanel>[0]);
    };

    (propsOf(toggleButton()).onClick as () => void)();
    expect(propsOf(toggleButton())["aria-expanded"]).toBe(true);
    const opened = body()!;
    expect(propsOf(opened)["data-testid"]).toBe("board-advanced-panel");
    expect(propsOf(opened).id).toBe(propsOf(toggleButton())["aria-controls"]);
    expect(textOf(propsOf(opened).children as never).startsWith(WARNING)).toBe(true);
    expect(renderToStaticMarkup(opened).match(/data-testid="inner-tool"/g)).toHaveLength(1);

    (propsOf(toggleButton()).onClick as () => void)();
    expect(propsOf(toggleButton())["aria-expanded"]).toBe(false);
    expect(body()).toBeNull();
  });
});
