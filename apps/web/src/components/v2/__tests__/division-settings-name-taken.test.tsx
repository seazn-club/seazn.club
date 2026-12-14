// P1 group 2: a division cannot be renamed onto another live division's name. The refusal is said under the name field,
// in the reader's language, with a link to the division that holds the name; typing clears it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import uiEn from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => false),
}));
const net = vi.hoisted(() => ({ refuse: null as Error | null, patched: [] as unknown[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: async (url: string, opts?: { json?: unknown }) => {
      if (opts?.json !== undefined) net.patched.push(opts.json); // the tab's own reads carry no body
      if (net.refuse && url === "/api/v1/divisions/d1") throw net.refuse;
      return {};
    },
  };
});

import { ApiV1Error } from "@/lib/client-v1";
import { DivisionSettings } from "@/components/v2/division-settings";

const UI = uiEn as Record<string, string>;
const PROPS = {
  division: {
    id: "d1",
    name: "Juniors",
    sport_key: "badminton",
    variant_key: "standard",
    config: {},
    logo_url: null,
    logo_storage_path: null,
    camera_policy: null,
    inherited_camera_policy: "off" as const,
  },
  orgId: "org1",
  canEdit: true,
  divisionPathPrefix: "/o/org/c/comp/d/",
  fixturesHref: "/o/org/c/comp/d/juniors?tab=fixtures",
  embed: null,
  danger: null,
  autoPosts: false,
  canAutoPost: true,
  showSeeds: true,
  viewerPlan: "community" as const,
  onlineChessOffered: true,
};

beforeEach(() => {
  net.refuse = null;
  net.patched = [];
});

describe("rename onto a taken name says so under the name field", () => {
  it("shows the translated sentence with a link to that division, and typing clears it", async () => {
    net.refuse = new ApiV1Error("taken (server English)", 409, "DIVISION_NAME_TAKEN", { divisionId: "d0", slug: "open", name: "Open" });
    const island = renderIsland(DivisionSettings, PROPS);
    const input = () => island.tree().find((n) => n.type === "input" && (propsOf(n).value === "Juniors" || propsOf(n).value === "Open" || propsOf(n).value === "Ope"))!;
    const byTestId = (id: string) => island.tree().find((n) => propsOf(n)["data-testid"] === id);
    (propsOf(input()).onChange as (e: unknown) => void)({ target: { value: "Open" } });
    const save = island.tree().find((n) => n.type === "button" && textOf(n) === UI["divset.saveName"])!;
    (propsOf(save).onClick as () => void)();

    await vi.waitFor(() => expect(byTestId("division-settings-name-taken")).toBeDefined());
    expect(net.patched[0]).toEqual({ name: "Open" });
    expect(textOf(byTestId("division-settings-name-taken")!)).toContain(UI["division.name.taken"]!.replace("{name}", "Open"));
    expect(propsOf(byTestId("division-settings-name-taken-link")!).href).toBe("/o/org/c/comp/d/open?tab=fixtures");
    expect(island.text(), "the server's sentence is never shown").not.toContain("server English");

    (propsOf(input()).onChange as (e: unknown) => void)({ target: { value: "Ope" } });
    expect(byTestId("division-settings-name-taken"), "typing clears it").toBeUndefined();
  });
});
