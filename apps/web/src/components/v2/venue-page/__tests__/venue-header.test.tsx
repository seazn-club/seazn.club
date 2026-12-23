// The top of a venue's page: its edit form and the venue's menu. Sport: not applicable.
import { describe, expect, it, vi } from "vitest";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn() }));

import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { VenueHeader } from "../venue-header";
import { VenueMenu } from "../venue-menu";

const venue = { id: "v-1", name: "City Sports Hall", address: "14 Mill Road", archived: false };
const props = (over = {}) => ({ venue: { ...venue, ...over }, orgId: "org-1", orgSlug: "riverside", canEdit: true, facts: [], compact: false });

describe("deleting the venue", () => {
  it("puts the list in this page's place, so that Back does not lead to a page that is gone", () => {
    const header = renderIsland(VenueHeader as (p: Parameters<typeof VenueHeader>[0]) => ReactNode, props());
    (propsOf(header.tree().find((e) => e.type === VenueMenu)!).onDeleted as () => void)();
    expect([router.replace.mock.calls, router.push.mock.calls]).toEqual([[["/o/riverside/directory/venues"]], []]);
  });
});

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
