import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// At 390px the schedule tab strip needed 447px inside a 358px box, and an
// ancestor sets `overflow-x: clip` — so it did not scroll, it truncated. The
// last tab (History) was simply unreachable on a phone.
//
// The division page already had the right treatment; the schedule and
// directory pages never got it. Asserted as source text because these are
// server components whose nav is plain markup — there is no jsdom here to
// measure with, and the failure mode is a missing class rather than a
// computed width.
const ROOT = join(process.cwd(), "src/app");
const FILES_WITH_TAB_STRIPS = [
  "../components/v2/directory-sections.tsx",
  "o/[orgSlug]/directory/clubs/[clubId]/page.tsx",
  "../components/v2/venue-page/venue-frame.tsx",
];

describe("console tab strips survive a narrow viewport", () => {
  for (const rel of FILES_WITH_TAB_STRIPS) {
    it(`${rel} scrolls its tabs rather than clipping them`, () => {
      const src = readFileSync(join(ROOT, rel), "utf8");
      // The scroller inside the <nav>: it fades an edge only while more lies behind it, and it is the tab stop with a name that a scrolling
      // region owes (scroll-hint-x.test.tsx).
      const strip = src.match(/<ScrollHintX[^>]*className="([^"]*)"/)?.[1];
      expect(strip, "no scrolling tab strip found — did it move?").toBeDefined();
      // scroll-x is the repo's overflow-x-auto helper; without it the strip
      // inherits the page's overflow-x: clip and loses its last tab.
      expect(strip).toContain("scroll-x");
      // Tabs must not wrap into a second row instead of scrolling.
      expect(strip).toContain("whitespace-nowrap");
    });
  }

  // The division's own strip (entrants, fixtures, schedule, standings, ...) is drawn by `divisionChrome`, which BOTH the division page and its
  // schedule tab call; it wraps its links in the strip that scrolls, and fades the edge to show there is more.
  it("the division's tab strip scrolls its tabs rather than clipping them, and fades its edge", () => {
    const src = readFileSync(join(ROOT, "../components/v2/division-chrome.tsx"), "utf8");
    const strip = src.match(/<ScrollActiveTabIntoView[^>]*className="([^"]*)"/)?.[1];
    expect(strip, "no scrolling tab strip found — did it move?").toBeDefined();
    expect(strip).toContain("scroll-x");
    expect(strip).toContain("whitespace-nowrap");
    // The fade is on the box around the scroller: inside a scrolled box its overlay rides along with the content.
    expect(src.match(/<nav className="([^"]*)"/)?.[1]).toContain("scroll-x-fade");
  });

  // The schedule's own switch lives in `ScheduleTabs`, under that strip, when its last four tabs folded into a "More" menu (#96). The
  // menu sits OUTSIDE the scrolling strip (a drop-down inside an overflow box is clipped to it), so the strip is the scroller now.
  it("the division schedule page's tab strip scrolls its tabs rather than clipping them", () => {
    const src = readFileSync(join(ROOT, "../components/v2/board/schedule-tabs.tsx"), "utf8");
    const strip = src.match(/<ScrollActiveTabIntoView className="([^"]*)"/)?.[1];
    expect(strip, "no scrolling tab strip found — did it move?").toBeDefined();
    expect(strip).toContain("scroll-x");
    expect(strip).toContain("whitespace-nowrap");
  });
});
