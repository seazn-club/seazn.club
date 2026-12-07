// Hall TV court screens, Task 7: a hall TV screen (`/tv/<code>`) renders no consent banner. Nobody is at the TV to dismiss one, so a
// banner would sit over the board all day, and there is nothing to consent to: PostHog inits opt_out_capturing_by_default and opts in only
// on an explicit Accept (instrumentation-client.ts), which a banner-free page can never collect.
//
// Driven through `renderIsland` with `next/navigation` mocked, as `cookie-consent-score-segment.test.tsx` does, with the same `window` /
// `localStorage` stubs (vitest runs `environment: "node"` here).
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
  // Hydrate mode: "consent needed" is read from storage after hydration, so the default mode would show nothing anywhere and make
  // the "renders nothing" half of this file vacuous.
  return renderIsland(CookieConsent, {}, undefined, { hydrate: true }).tree().length > 0;
};

describe("CookieConsent on a hall TV screen", () => {
  it("renders nothing on /tv/<code>", () => {
    expect(shown("/tv/K7M2QX9P")).toBe(false);
  });

  it("still renders on the pages around it (the positive pair: the same visitor, the same storage)", () => {
    expect(shown("/"), "home").toBe(true);
    expect(shown("/live/acme/summer-cup"), "a hub page").toBe(true);
  });

  it("is matched on the path's shape (`tv`, then exactly one code), so other pages keep their banner", () => {
    expect(shown("/tv"), "/tv alone is not a screen").toBe(true);
    expect(shown("/tv/K7M2QX9P/extra"), "a deeper path is not a screen").toBe(true);
    expect(shown("/live/acme/tv/K7M2QX9P"), "a hub page with a tv segment").toBe(true);
    expect(shown("/o/acme/tv/abc"), "an org route with a tv segment").toBe(true);
    expect(shown("/tvs/K7M2QX9P"), "a different first segment").toBe(true);
    expect(shown("/blog/tv"), "a blog page about tv").toBe(true);
  });
});
