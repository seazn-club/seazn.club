// The board's full-screen toggle (owner, option A, 2026-12-21). Markup only (apps/web vitest has no DOM): the button is not shown
// on a phone, where the board already has the whole width, and from md (768) up it says what it will do and whether it is on.
// What it does to the page (the cover, Esc, focus) is e2e/board-fullscreen.spec.ts.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { BoardFullscreenToggle } from "../board-fullscreen";

const button = (on: boolean) => renderToStaticMarkup(<BoardFullscreenToggle on={on} onToggle={() => {}} />);

describe("BoardFullscreenToggle", () => {
  it("is hidden below md and shown from md, as a 44px button", () => {
    const html = button(false);
    const cls = /<button[^>]*class="([^"]*)"/.exec(html)?.[1] ?? "";
    const classes = cls.split(/\s+/);
    expect(classes).toContain("hidden"); // the bare class, not `max-md:hidden`'s tail
    expect(classes).toContain("md:inline-flex");
    expect(classes).toContain("min-h-11");
    expect(classes).toContain("min-w-11");
  });

  it("off: named Full screen and not pressed", () => {
    const html = button(false);
    expect(html).toContain('data-testid="board-fullscreen"');
    expect(html).toContain('aria-label="Full screen"');
    expect(html).toContain('aria-pressed="false"');
  });

  it("on: named Exit full screen and pressed", () => {
    const html = button(true);
    expect(html).toContain('aria-label="Exit full screen"');
    expect(html).toContain('aria-pressed="true"');
  });
});
