// The Players section hands the address to the usecase and the usecase's page to the panel. Only the edges are stood in for (auth, the
// database reads, the client panel); the URL parsing in between is the real one. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";

const m = vi.hoisted(() => ({ list: vi.fn(), panel: vi.fn(), clubs: vi.fn(), inPairs: vi.fn() }));
vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async () => ({ auth: { orgId: "org-1" }, org: { id: "org-1", name: "Riverside CC", slug: "riverside" }, canEdit: true }),
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/persons", () => ({ listPersonsForConsole: m.list }));
vi.mock("@/server/usecases/person-duplicates", () => ({ inWaitingPairs: m.inPairs }));
vi.mock("@/server/usecases/clubs", () => ({ listClubs: m.clubs }));
vi.mock("@/components/v2/persons-panel", () => ({ PersonsPanel: (props: unknown) => (m.panel(props), <div />) }));

import { LIST_PER_PAGE } from "@/lib/paged-list";
import PlayersPage from "../(lists)/players/page";

const [PER, MORE] = LIST_PER_PAGE;
const open = async (sp: Record<string, string | string[]>) => {
  await prerender(await PlayersPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve(sp) }));
};

beforeEach(() => {
  m.panel.mockReset();
  m.clubs.mockReset().mockResolvedValue([{ id: "c-1", name: "Northgate", notes: "private" }]);
  m.list.mockReset().mockResolvedValue({ items: [], total: 230, page: 5, pages: 5 });
  m.inPairs.mockReset().mockResolvedValue([]);
});

describe("Directory, Players", () => {
  it("asks for the page the address names, and shows the page the usecase gave", async () => {
    await open({ q: "ada", club: "c-1", added: "30", page: "99", per: String(MORE) });
    expect(m.list).toHaveBeenCalledWith({ orgId: "org-1" }, { q: "ada", clubId: "c-1", addedRecently: true, page: 99, per: MORE });
    expect(m.panel.mock.calls[0]![0]).toMatchObject({
      list: {
        orgSlug: "riverside",
        query: { q: "ada", club: "c-1", added: true, page: 5, per: MORE },
        total: 230,
        pages: 5,
      },
    });
    expect(m.panel.mock.calls[0]![0].list.clubs, "a club's id and name, and nothing else of it").toEqual([{ id: "c-1", name: "Northgate" }]);
  });

  it("gives a row the player, their clubs and teams and their account, and nothing private the row does not show", async () => {
    const stored = {
      id: "p-1", full_name: "Ada", dob: null, gender: "f", photo_path: null, user_id: null, claim_pending: true, clubs: ["Northgate"], teams: ["Northgate 1"],
    };
    m.list.mockResolvedValue({ items: [{ ...stored, external_ref: "REF-1", consent: { public_name: true }, lane: "player", created_at: "2026-01-01" }], total: 1, page: 1, pages: 1 });
    await open({});
    expect(m.panel.mock.calls[0]![0].persons).toEqual([stored]);
  });

  it("a bare address is the first page of everyone, and a club this org does not have is no filter", async () => {
    await open({});
    await open({ club: "not-a-club" });
    expect(m.list.mock.calls.map((c) => c[1])).toEqual([
      { q: "", clubId: null, addedRecently: false, page: 1, per: PER },
      { q: "", clubId: null, addedRecently: false, page: 1, per: PER },
    ]);
    expect(m.panel.mock.calls[1]![0].list.query.club).toBe("");
  });

  it("waits for the clubs only when the address names one", async () => {
    let answer!: (clubs: unknown[]) => void;
    const slowly = () => m.clubs.mockReset().mockReturnValue(new Promise((done) => (answer = done)));
    slowly();
    const everyone = open({ q: "ada" });
    await vi.waitFor(() => expect(m.list, "beside the clubs, not after them").toHaveBeenCalledTimes(1));
    answer([]);
    await everyone;

    slowly();
    const oneClub = open({ club: "c-1" });
    await vi.waitFor(() => expect(m.clubs).toHaveBeenCalledTimes(1));
    await new Promise((later) => setTimeout(later, 0));
    expect(m.list, "is c-1 a club of this org? not known yet").toHaveBeenCalledTimes(1);
    answer([{ id: "c-1", name: "Northgate" }]);
    await oneClub;
    expect(m.list.mock.calls[1]![1].clubId).toBe("c-1");
  });

  it("asks who of the rows on this page may be there twice, and shows the page without waiting for it", async () => {
    let answer!: (ids: string[]) => void;
    m.inPairs.mockReturnValue(new Promise((done) => (answer = done)));
    m.list.mockResolvedValue({ items: [{ id: "p-1" }, { id: "p-2" }], total: 2, page: 1, pages: 1 });
    await open({});
    expect(m.inPairs.mock.calls).toEqual([[{ orgId: "org-1" }, ["p-1", "p-2"]]]);
    const { inPairs } = m.panel.mock.calls[0]![0];
    answer(["p-2"]);
    expect(await inPairs).toEqual(["p-2"]);

    m.inPairs.mockRejectedValue(new Error("statement timeout"));
    await open({});
    expect(await m.panel.mock.calls[1]![0].inPairs, "a read that failed marks nobody").toEqual([]);
  });
});
