// The Officials tab of a division's schedule before the organisation has an official: officials are added in the Directory, and the way there is
// right below. Sport: not applicable, nobody is assigned to anything yet.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import { OfficialsPanel } from "@/components/v2/officials-panel";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/o/riverside/c/open/d/singles/schedule" }));

describe("OfficialsPanel without an official", () => {
  it("says to add them in the Directory, with the link to it", () => {
    const html = renderToStaticMarkup(
      <DictProvider dict={en as never} locale="en">
        <OfficialsPanel divisionId="d-1" officials={[]} fixtures={[]} stages={[]} hideNames={false} canEdit viewerPlan="community" />
      </DictProvider>,
    );
    expect(html).toContain("No officials yet. Add them in the Directory, then assign them to fixtures here.");
    expect(html).toMatch(/<a [^>]*href="\/o\/riverside\/directory\/officials"/);
  });
});
