// P1 group 2 (#36) put the division page behind a Suspense skeleton, so a link's `#…` target is not on the page when the
// browser (a document load) or Next's router (a client navigation - its scroll handler drops a missing target for good) looks
// for it. CI run 49410381723: `?tab=fixtures#table-waiting` landed at the top of the page. No DOM here (node): `useEffect` is
// run at once over a stubbed document, so this pins what the component does when it mounts.
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("react", async (original) => ({
  ...(await original<typeof import("react")>()),
  useEffect: (effect: () => void) => effect(),
}));

import { ScrollToHash } from "../scroll-to-hash";

function mount(hash: string, ids: readonly string[]) {
  const scrolled: string[] = [];
  vi.stubGlobal("window", { location: { hash } });
  vi.stubGlobal("document", {
    getElementById: (id: string) => (ids.includes(id) ? { scrollIntoView: () => scrolled.push(id) } : null),
  });
  return { rendered: ScrollToHash(), scrolled };
}

describe("ScrollToHash", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("brings the element the address names into view, and draws nothing", () => {
    const { rendered, scrolled } = mount("#table-waiting", ["add-entrant", "table-waiting"]);
    expect(scrolled).toEqual(["table-waiting"]);
    expect(rendered).toBeNull();
  });

  it("moves nothing with no fragment, or a fragment that names nothing on this page", () => {
    expect(mount("", ["table-waiting"]).scrolled).toEqual([]);
    expect(mount("#", ["table-waiting"]).scrolled).toEqual([]);
    expect(mount("#gone", ["table-waiting"]).scrolled).toEqual([]);
  });
});
