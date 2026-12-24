// The app locale "en" is written day-month on staff screens too (owner ruling 2026-09-16): the officials table's kick-off
// and the AI console's last-run line, neither of which has a suite of its own that reads its date.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import type { ComponentProps, ReactNode } from "react";
import { DictProvider } from "@/components/i18n/dict-provider";
import { AiLastRun } from "@/components/v2/board/ai-preflight";
import { OfficialsPanel } from "@/components/v2/officials-panel";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/org/c/comp/d/open/schedule",
}));

const render = (node: ReactNode) =>
  renderToStaticMarkup(
    <DictProvider dict={uiEn as unknown as Dict} locale="en">
      {node}
    </DictProvider>,
  );

describe("English staff screens write day-month, never the US order", () => {
  it("the officials table's kick-off", () => {
    const html = render(
      <OfficialsPanel
        divisionId="d1"
        officials={[]}
        fixtures={[{ id: "f1", label: "Alpha vs Bravo", scheduled_at: "2026-08-14T13:30:00Z", status: "scheduled", officials: [] }]}
        stages={[]}
        hideNames={false}
        canEdit={false}
        viewerPlan="pro"
      />,
    );
    expect(html).toContain(">Fri 14 Aug, 13:30<");
  });

  it("the AI console's last run", () => {
    // Midday UTC: the same calendar day wherever the suite runs.
    const last = { at: "2026-08-14T12:00:00Z", instruction: "Finals last" } as ComponentProps<typeof AiLastRun>["last"];
    expect(render(<AiLastRun last={last} onReuse={() => undefined} />)).toContain("14 Aug 2026");
  });
});
