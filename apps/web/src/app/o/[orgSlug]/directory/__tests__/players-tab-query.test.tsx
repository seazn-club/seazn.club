// The Players tab hands the address to the usecase and the usecase's page to the panel. Only the edges are stood in for (auth, the
// database reads, the client panel); the URL parsing in between is the real one. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";

const m = vi.hoisted(() => ({ list: vi.fn(), panel: vi.fn(), clubs: vi.fn(), duplicates: vi.fn() }));
vi.mock("@/lib/entitlements", () => ({ hasFeature: async () => true, orgPlanKey: async () => "pro" }));
vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async () => ({ auth: { orgId: "org-1" }, org: { id: "org-1", name: "Riverside CC", slug: "riverside" }, canEdit: true }),
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/persons", () => ({ listPersonsForConsole: m.list }));
vi.mock("@/server/usecases/person-duplicates", () => ({ listDuplicateCandidates: m.duplicates }));
vi.mock("@/server/usecases/clubs", () => ({ listClubs: m.clubs, listClubsWithMeta: async () => [] }));
vi.mock("@/server/usecases/teams", () => ({ listTeams: async () => [] }));
vi.mock("@/server/usecases/officials", () => ({ listOfficialsForConsole: async () => [] }));
vi.mock("@/server/usecases/venues", () => ({ listVenues: async () => [] }));
vi.mock("@/components/v2/persons-panel", () => ({ PersonsPanel: (props: unknown) => (m.panel(props), <div />) }));
vi.mock("@/components/v2/duplicates-panel", () => ({ DuplicatesPanel: () => <div /> }));
vi.mock("@/components/ui/tip", () => ({ Tip: () => null }));
vi.mock("@/components/ui/scroll-active-tab-into-view", () => ({ ScrollActiveTabIntoView: ({ children }: { children: React.ReactNode }) => <>{children}</> }));

import DirectoryPage from "../page";

const open = async (sp: Record<string, string | string[]>) => {
  await prerender(await DirectoryPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve(sp) }));
};

beforeEach(() => {
  m.panel.mockReset();
  m.duplicates.mockReset().mockResolvedValue({ items: [] });
  m.clubs.mockReset().mockResolvedValue([{ id: "c-1", name: "Northgate", notes: "private" }]);
  m.list.mockReset().mockResolvedValue({ items: [], total: 230, page: 5, pages: 5 });
});

describe("Directory, Players tab", () => {
  it("asks for the page the address names, and shows the page the usecase gave", async () => {
    await open({ tab: "players", q: "ada", club: "c-1", added: "30", page: "99", per: "50" });
    expect(m.list).toHaveBeenCalledWith({ orgId: "org-1" }, { q: "ada", clubId: "c-1", addedRecently: true, page: 99, per: 50 });
    expect(m.panel.mock.calls[0]![0]).toMatchObject({
      list: {
        orgSlug: "riverside",
        query: { q: "ada", club: "c-1", added: true, page: 5, per: 50 },
        total: 230,
        pages: 5,
      },
    });
    expect(m.panel.mock.calls[0]![0].list.clubs, "a club's id and name, and nothing else of it").toEqual([{ id: "c-1", name: "Northgate" }]);
  });

  it("a bare address is the first 25 of everyone, and a club this org does not have is no filter", async () => {
    await open({});
    await open({ club: "not-a-club" });
    expect(m.list.mock.calls.map((c) => c[1])).toEqual([
      { q: "", clubId: null, addedRecently: false, page: 1, per: 25 },
      { q: "", clubId: null, addedRecently: false, page: 1, per: 25 },
    ]);
    expect(m.panel.mock.calls[1]![0].list.query.club).toBe("");
  });

  it("waits for the clubs only when the address names one", async () => {
    let answer!: (clubs: unknown[]) => void;
    const slowly = () => m.clubs.mockReset().mockReturnValue(new Promise((done) => (answer = done)));
    slowly();
    const everyone = open({ q: "ada" });
    await vi.waitFor(() => expect(m.duplicates).toHaveBeenCalledTimes(1));
    expect(m.list, "beside the clubs, not after them").toHaveBeenCalledTimes(1);
    answer([]);
    await everyone;

    slowly();
    const oneClub = open({ club: "c-1" });
    await vi.waitFor(() => expect(m.duplicates).toHaveBeenCalledTimes(2));
    expect(m.list, "is c-1 a club of this org? not known yet").toHaveBeenCalledTimes(1);
    answer([{ id: "c-1", name: "Northgate" }]);
    await oneClub;
    expect(m.list.mock.calls[1]![1].clubId).toBe("c-1");
  });
});
