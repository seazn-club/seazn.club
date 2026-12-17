import { describe, expect, it, vi } from "vitest";

const { track } = vi.hoisted(() => ({ track: vi.fn() }));
vi.mock("@/lib/analytics", () => ({
  EVENTS: { ATTRIBUTION_CLICKED: "attribution_clicked" },
  track,
}));

import { AttributionLink } from "../attribution-link";
import { snippetFor } from "../v2/embed-snippet";
import { ALT_HOST, ALT_ORIGIN, stubOrigin } from "@/lib/__tests__/_site-fixtures";

// No jsdom/@testing-library/react in this workspace (vitest.config.ts runs
// environment: "node" — see console-link.test.tsx for the established
// pattern): call the component function directly and inspect the returned
// element's props instead of rendering to a DOM.
describe("AttributionLink", () => {
  it("links to /start with surface UTM and fires the event on click", () => {
    const el = AttributionLink({ surface: "badge", label: "Organiza el tuyo gratis" });
    // The words are the caller's (the page's locale); only the arrow is ours.
    expect(el.props.children).toBe("Organiza el tuyo gratis →");
    expect(el.props.href).toContain("seaznsports.com/start");
    expect(el.props.href).toContain("utm_source=badge");
    el.props.onClick();
    expect(track).toHaveBeenCalledWith("attribution_clicked", { surface: "badge" });
  });
});

// The division page's copy-paste embed code: it runs on somebody else's site, so every address in it is this deployment's.
describe("EmbedSnippet code", () => {
  it("points the frame, its title and the resize selector at the deployment's origin", () => {
    stubOrigin(ALT_ORIGIN);
    const code = snippetFor("div-1", "standings");
    vi.unstubAllEnvs();
    expect(code).toContain(`src="${ALT_ORIGIN}/embed/divisions/div-1/standings"`);
    expect(code).toContain(`title="Live standings — ${ALT_HOST}"`);
    expect(code).toContain(`iframe[src*='${ALT_HOST}/embed']`);
    expect(code).not.toContain("seaznsports.com");
  });
});
