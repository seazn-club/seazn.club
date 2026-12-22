// The top of a venue's page: its edit form and the venue's menu. Sport: not applicable.
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn() }));

import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { VenueHeader } from "../venue-header";
import { VenueMenu } from "../venue-menu";

const venue = { id: "v-1", name: "City Sports Hall", address: "14 Mill Road", archived: false };
const props = (over = {}) => ({ venue: { ...venue, ...over }, orgId: "org-1", orgSlug: "riverside", canEdit: true, facts: [], compact: false });

describe("the edit form", () => {
  it("closes when the venue is archived, and is still closed when the venue is restored", () => {
    const header = renderIsland(VenueHeader, props());
    const html = () => renderToStaticMarkup(<>{header.tree()[0]}</>);
    (propsOf(header.tree().find((e) => e.type === VenueMenu)!).onEdit as () => void)();
    expect(html()).toContain("<form");
    header.rerender(props({ archived: true }));
    expect(html()).not.toContain("<form");
    header.rerender(props());
    expect(html()).not.toContain("<form");
  });
});
