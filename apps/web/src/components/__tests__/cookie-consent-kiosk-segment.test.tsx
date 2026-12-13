// OWNER RULING (2026-09-16): the /present board renders no consent banner. A
// venue TV has nobody to dismiss it, so it sat over the board all day. A phone
// that opens the same route is shown the same board.
// Nothing is withheld by hiding it: PostHog inits opt_out_capturing_by_default
// and opts in only on an explicit Accept (instrumentation-client.ts), so a
// banner-free page captures nothing.
//
// Driven through `renderIsland` with `next/navigation` mocked, the way
// `cookie-consent-overlay-segment.test.tsx` does it — a source scan could not
// tell a rendered banner from a suppressed one, which is the whole claim. The
// same `window` / bare-global `localStorage` stubs are needed: vitest runs
// `environment: "node"` here, and the component's effect touches both.
import { describe, expect, it, vi } from "vitest";

const pathname = { current: "/" };
vi.mock("next/navigation", () => ({ usePathname: () => pathname.current }));

vi.stubGlobal("localStorage", {
  getItem: () => null,
  setItem: () => {},
});
vi.stubGlobal("window", {
  addEventListener: () => {},
  removeEventListener: () => {},
  location: { pathname: "/" },
});

import { renderIsland } from "@/components/__tests__/_hook-harness";
import { CookieConsent } from "../cookie-consent";

const shown = (path: string) => {
  pathname.current = path;
  // Hydrate mode: the banner's "consent needed" is read from storage after
  // hydration, so the default (server-snapshot) mode would show nothing
  // anywhere and make the "renders nothing" half of this file vacuous.
  return renderIsland(CookieConsent, {}, undefined, { hydrate: true }).tree().length > 0;
};

describe("CookieConsent on the kiosk board", () => {
  it("renders nothing on either /present board, so a venue TV never carries it", () => {
    expect(shown("/live/acme/summer-cup/present"), "competition board").toBe(false);
    expect(shown("/live/acme/summer-cup/div-a/present"), "division board").toBe(false);
  });

  it("still renders on the pages around it — the positive pair", () => {
    // Without these the assertion above passes on a component that renders
    // nothing anywhere. The stub localStorage holds no consent, so this is the
    // visitor's normal first visit.
    expect(shown("/live/acme/summer-cup"), "the competition hub the card links to").toBe(true);
    expect(shown("/live/acme/summer-cup/div-a"), "a division page").toBe(true);
  });

  it("is matched on the path's shape, so a competition actually slugged \"present\" keeps its banner", () => {
    // `/live/<org>/present` is a hub page, not a board: a bare endsWith
    // check would silently strip consent from it.
    expect(shown("/live/acme/present"), "a competition slugged present").toBe(true);
    // And a deeper page that merely ends in the word is not a board either.
    expect(shown("/live/acme/summer-cup/div-a/fixtures/present"), "a fixture slugged present").toBe(true);
    // A path of the same SHAPE outside /live is not a board either. Without
    // this case, dropping the `isPublicHubPath` test kills nothing —
    // every other path here is under /live, so the check is free to be wrong.
    expect(shown("/orgs/acme/summer-cup/present"), "an organiser route of the same shape").toBe(true);
  });
});

// The signed-in slideshow is the same channel on a venue TV (a first visit on the organiser's own browser showed the banner over the
// table: capture review, 2026-12-13).
describe("CookieConsent on the signed-in slideshow", () => {
  it("renders nothing on a division's or a competition's slideshow", () => {
    expect(shown("/slideshow/divisions/0b8f6a52-1c2e-4f57-9d3a-6a1f0c2d7e11"), "a division's slideshow").toBe(false);
    expect(shown("/slideshow/competitions/7c1d9e30-5a44-4b0e-8f21-3e9b6d4a5c02"), "a competition's slideshow").toBe(false);
  });

  it("still renders on the pages around it, and on a path that only resembles one — the positive pair", () => {
    expect(shown("/o/acme/c/summer-cup"), "the console page the slideshow opens from").toBe(true);
    expect(shown("/slideshow"), "/slideshow alone is not a screen").toBe(true);
    expect(shown("/slideshow/divisions"), "a kind with no id").toBe(true);
    expect(shown("/slideshow/divisions/abc/extra"), "a deeper path").toBe(true);
    expect(shown("/slideshow/other/abc"), "a kind that is not one of the two").toBe(true);
    expect(shown("/slideshows/divisions/abc"), "a different first segment").toBe(true);
    expect(shown("/live/acme/slideshow/divisions/abc"), "a hub page with a slideshow segment").toBe(true);
  });
});
