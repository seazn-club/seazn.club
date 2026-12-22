// The Clubs & Teams section hands the address to the usecases and their page to the panel. Only the edges are stood in for (auth, the
// database reads, the client panel); the URL parsing in between is the real one. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";

const m = vi.hoisted(() => ({ clubs: vi.fn(), teams: vi.fn(), any: vi.fn(), all: vi.fn(), panel: vi.fn(), canEdit: true }));
vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async () => ({ auth: { orgId: "org-1" }, org: { id: "org-1", name: "Riverside CC", slug: "riverside" }, canEdit: m.canEdit }),
}));
vi.mock("@/lib/entitlements", () => ({ orgPlanKey: async () => "pro" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/clubs-teams-list", () => ({ listClubsForConsole: m.clubs, listTeamsForConsole: m.teams, hasClubsOrTeams: m.any }));
vi.mock("@/server/usecases/clubs", () => ({ listClubs: m.all }));
vi.mock("@/components/v2/clubs-teams-list", () => ({ ClubsTeamsList: (props: unknown) => (m.panel(props), <div />) }));

import { LIST_PER_PAGE } from "@/lib/paged-list";
import ClubsPage from "../(lists)/clubs/page";

const open = async (sp: Record<string, string | string[]>) => {
  await prerender(await ClubsPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve(sp) }));
  return m.panel.mock.lastCall![0];
};
const [PER, MORE] = LIST_PER_PAGE;
const NONE = { items: [], total: 0, page: 1, pages: 1 };
const TEAM = { short_name: null, club_short_name: null, logo_path: null, latest_entrant_id: "e-1", squad_count: 8 };
const ONE = { ...TEAM, id: "t-1", name: "One", club_id: "c-1", club_name: "Northgate" };
const TWO = { ...TEAM, id: "t-2", name: "Two", club_id: null, club_name: null };

beforeEach(() => {
  m.canEdit = true;
  m.panel.mockReset();
  m.any.mockReset().mockResolvedValue(true);
  m.all.mockReset().mockResolvedValue([{ id: "c-1", name: "Northgate", notes: "private" }]);
  m.clubs.mockReset().mockResolvedValue({ items: [], total: 60, page: 3, pages: 3 });
  m.teams.mockReset().mockResolvedValue({ items: [ONE, TWO], total: 60, page: 3, pages: 3 });
});

describe("Directory, Clubs & Teams", () => {
  it("asks for the page the address names, and shows the page the usecase gave", async () => {
    const shown = await open({ show: "unattached", q: "river", page: "99", per: String(MORE) });
    expect(m.teams).toHaveBeenCalledWith({ orgId: "org-1" }, { q: "river", page: 99, per: MORE, unattached: true });
    expect(shown.list).toEqual({
      orgSlug: "riverside",
      query: { show: "unattached", q: "river", page: 3, per: MORE },
      total: 60,
      pages: 3,
      nothingYet: false,
    });
    expect(shown.joinable, "a club's id and name, and nothing else of it").toEqual([{ id: "c-1", name: "Northgate" }]);
    await open({ show: "teams" });
    expect(m.teams.mock.lastCall![1]).toEqual({ q: "", page: 1, per: PER, unattached: false });
    expect(m.clubs, "one list is read, not the others").not.toHaveBeenCalled();
  });

  it("a bare address is the first page of clubs, and reads no teams", async () => {
    await open({});
    expect(m.clubs).toHaveBeenCalledWith({ orgId: "org-1" }, { q: "", page: 1, per: PER });
    expect(m.teams).not.toHaveBeenCalled();
    expect(m.all, "no team on it to put in a club").not.toHaveBeenCalled();
  });

  it("gives a row what it shows, and nothing private it does not", async () => {
    m.clubs.mockResolvedValue({
      ...NONE, total: 1,
      items: [{ id: "c-1", name: "Northgate", short_name: "NBC", logo_path: null, team_count: 2, primary_contact: "Jo", notes: "private", slug: "n", created_at: "2026-01-01" }],
    });
    expect((await open({})).clubs).toEqual([{ id: "c-1", name: "Northgate", short_name: "NBC", logo_path: null, team_count: 2, primary_contact: "Jo" }]);
    expect((await open({ show: "teams" })).teams).toEqual([
      { id: "t-1", name: "One", short_name: null, club: { id: "c-1", name: "Northgate" }, logo_path: null, squad_count: 8 },
      { id: "t-2", name: "Two", short_name: null, club: null, logo_path: null, squad_count: 8 },
    ]);
  });

  it("reads the clubs a team could join only for an editor, and only when a team on the page is in none", async () => {
    m.teams.mockResolvedValue({ ...NONE, items: [ONE], total: 1 });
    expect((await open({ show: "teams" })).joinable).toEqual([]);
    m.canEdit = false;
    m.teams.mockResolvedValue({ ...NONE, items: [ONE, TWO], total: 2 });
    expect((await open({ show: "teams" })).joinable).toEqual([]);
    expect(m.all).not.toHaveBeenCalled();
    m.canEdit = true;
    expect((await open({ show: "teams" })).joinable).toHaveLength(1);
  });

  it("tells an organisation with nothing yet from an empty list, and asks only when it could be one", async () => {
    m.clubs.mockResolvedValue(NONE);
    m.any.mockResolvedValue(false);
    expect((await open({})).list.nothingYet).toBe(true);
    m.any.mockResolvedValue(true);
    expect((await open({})).list.nothingYet).toBe(false);
    m.any.mockReset();
    expect((await open({ q: "zz" })).list.nothingYet).toBe(false);
    await open({ show: "teams" });
    expect(m.any, "a search that found nobody, or a list with rows").not.toHaveBeenCalled();
  });
});
