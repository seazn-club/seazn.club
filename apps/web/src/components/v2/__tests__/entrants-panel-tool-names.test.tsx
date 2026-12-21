// The free tool's names on an empty entrants tab (PR #1428 review): the server says which names THIS division's event
// carried (GET /api/funnel/names); the banner lists them — the first five and how many more — before anything is added,
// and adding or dismissing forgets them on the server. A division with entrants asks for nothing.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { EntrantsPanel, type EntrantsPanelEligibility } from "@/components/v2/entrants-panel";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => false),
}));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const net = vi.hoisted(() => ({
  offered: [] as string[],
  funnel: [] as { url: string; method: string }[],
  posted: [] as unknown[],
}));
vi.mock("@/lib/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client")>()),
  api: vi.fn(async (url: string, options?: { method?: string }) => {
    net.funnel.push({ url, method: options?.method ?? "GET" });
    return options?.method === "DELETE" ? { ok: true } : { names: net.offered };
  }),
}));
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-v1")>()),
  apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
    if (url.startsWith("/api/v1/persons?")) return { items: [], nextCursor: null };
    if (url.endsWith("/entrants") && options?.method === "POST") {
      net.posted.push(options.json);
      return [];
    }
    return [];
  }),
}));

const NO_ELIGIBILITY: EntrantsPanelEligibility = { category: null, age_min: null, age_max: null, eligibility_note: null };
const MODEL: EffectiveEntrantModel = {
  kinds: ["individual"],
  defaultKind: "individual",
  squadNumbers: false,
  captain: false,
  maxTeamMembers: null,
};
const props = (entrants: never[] = []) => ({
  divisionId: "div-1",
  entrants,
  canEdit: true,
  positionGroups: [],
  roles: [],
  eligibility: NO_ELIGIBILITY,
  entrantModel: MODEL,
  viewerPlan: "community" as const,
  divisionStatus: "setup",
});

const NAMES = ["Ann", "Ben", "Cat", "Dev", "Eve", "Fay", "Gus"];
type Island = { tree: () => ReactElement[] };
const byTestId = (island: Island, id: string) => island.tree().find((e) => propsOf(e)["data-testid"] === id);
const banner = async (island: Island) => {
  await vi.waitFor(() => expect(byTestId(island, "entrants-tool-handoff")).toBeTruthy());
  return byTestId(island, "entrants-tool-handoff")!;
};

beforeEach(() => {
  net.offered = NAMES;
  net.funnel = [];
  net.posted = [];
});

describe("EntrantsPanel — names carried from a free tool", () => {
  it("lists what it would add, adds exactly those, then forgets them", async () => {
    const island = renderIsland(EntrantsPanel, props());
    const words = textOf(await banner(island)).replace(/\s+/g, " ");
    expect(words).toContain("Ann, Ben, Cat, Dev, Eve");
    expect(words).toContain("and 2 more");
    expect(words, "past the preview the list is counted, not printed").not.toContain("Fay");
    expect(net.funnel).toEqual([{ url: "/api/funnel/names?division=div-1", method: "GET" }]);

    await vi.waitFor(() => expect(propsOf(byTestId(island, "entrants-tool-handoff-apply")!).disabled).toBe(false));
    await (propsOf(byTestId(island, "entrants-tool-handoff-apply")!).onClick as () => Promise<void>)();
    expect(net.posted).toHaveLength(1);
    const added = net.posted[0] as { members: { new_person: { full_name: string } }[] }[];
    expect(added.map((e) => e.members[0]!.new_person.full_name)).toEqual(NAMES);
    expect(net.funnel.at(-1)).toEqual({ url: "/api/funnel/names?division=div-1", method: "DELETE" });
    expect(byTestId(island, "entrants-tool-handoff"), "the offer is spent").toBeUndefined();
  });

  it("Dismiss forgets them without adding anyone", async () => {
    const island = renderIsland(EntrantsPanel, props());
    await banner(island);
    (propsOf(byTestId(island, "entrants-tool-handoff-dismiss")!).onClick as () => void)();
    expect(net.funnel.at(-1)).toEqual({ url: "/api/funnel/names?division=div-1", method: "DELETE" });
    expect(net.posted).toEqual([]);
    expect(byTestId(island, "entrants-tool-handoff")).toBeUndefined();
  });

  it("asks for nothing on a division that already has entrants, or for a viewer", async () => {
    const row = { id: "e1", display_name: "Zed", kind: "individual", status: "active", seed: null, members: [] };
    renderIsland(EntrantsPanel, props([row as never]));
    renderIsland(EntrantsPanel, { ...props(), canEdit: false });
    await new Promise((r) => setTimeout(r, 20));
    expect(net.funnel).toEqual([]);
  });
});
