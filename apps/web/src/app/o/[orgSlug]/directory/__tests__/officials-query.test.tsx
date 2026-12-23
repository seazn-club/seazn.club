// The Officials section hands the address to the usecase and its page to the panel. Only the edges are stood in for (auth, the database
// reads, the client panel); the URL parsing in between is the real one. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";

const m = vi.hoisted(() => ({ list: vi.fn(), roles: vi.fn(), upNext: vi.fn(), panel: vi.fn(), canEdit: true }));
vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async () => ({ auth: { orgId: "org-1" }, org: { id: "org-1", name: "Riverside CC", slug: "riverside", timezone: "Asia/Kolkata" }, canEdit: m.canEdit }),
}));
vi.mock("@/lib/entitlements", () => ({ orgPlanKey: async () => "pro", hasFeature: async () => true }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/officials-console", () => ({ listOfficialsPage: m.list, listOfficialRolesInUse: m.roles, officialsUpNext: m.upNext }));
vi.mock("@/components/v2/officials-directory-panel", () => ({ OfficialsDirectoryPanel: (props: unknown) => (m.panel(props), <div />) }));

import { LIST_PER_PAGE } from "@/lib/paged-list";
import OfficialsPage from "../(lists)/officials/page";

const open = async (sp: Record<string, string | string[]>) => {
  await prerender(await OfficialsPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve(sp) }));
  return m.panel.mock.lastCall![0];
};
const NONE = { items: [], total: 0, page: 1, pages: 1 };
const NEXT = { matches: 5, competition: "Winter League" };
const ROW = { id: "o-1", display_name: "Ana", role_keys: ["judge"], entrant_id: null, email: "ana@x.test", max_per_day: 2, claimed: false };
const SHOWN = { ...ROW, blockedOn: "2026-11-07", invitedOn: "2026-10-28", next: NEXT };
const PER = LIST_PER_PAGE[1];

beforeEach(() => {
  m.canEdit = true;
  m.panel.mockReset();
  m.roles.mockReset().mockResolvedValue(["judge"]);
  m.list.mockReset().mockResolvedValue({ items: [{ ...ROW, invite_pending: true, person_id: "p-1", home_pool_id: null, created_at: "2026-01-01" }], total: 60, page: 3, pages: 3 });
  m.upNext.mockReset().mockResolvedValue(new Map([["o-1", { blockedOn: "2026-11-07", invitedOn: "2026-10-28", next: NEXT }]]));
});

describe("Directory, Officials", () => {
  it("asks for the page the address names, and shows the page the usecase gave", async () => {
    const shown = await open({ q: "ana", role: "judge", invited: "no", free: "2027-05-10", page: "99", per: String(PER) });
    expect(m.list).toHaveBeenCalledWith({ orgId: "org-1" }, { q: "ana", role: "judge", invited: "no", freeOn: "2027-05-10", page: 99, per: PER });
    expect(shown.list).toEqual({
      orgSlug: "riverside", orgId: "org-1", total: 60, pages: 3, notInvited: 60, nothingYet: false,
      query: { q: "ana", role: "judge", invited: "no", free: "2027-05-10", page: 3, per: PER },
    });
    expect(shown.rolesInUse).toEqual(["judge"]);
    m.list.mockClear();
    await open({ free: "someday" });
    expect(m.list.mock.calls.map((call) => call[1]), "a bare address, and a day that is none, filter nothing").toContainEqual({
      q: "", role: null, invited: null, freeOn: null, page: 1, per: LIST_PER_PAGE[0],
    });
  });

  it("counts everybody not invited, whatever the list is filtered by", async () => {
    m.list.mockImplementation(async (_auth, asked) => ({ ...NONE, total: asked.q === "" && asked.role === null && asked.freeOn === null && asked.invited === "no" ? 7 : 2 }));
    expect((await open({ q: "ana", role: "judge", free: "2027-05-10" })).list).toMatchObject({ total: 2, notInvited: 7 });
  });

  it("tells the list what day it is where the organisation is, for the days that need their year", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-31T20:00:00Z") });
    expect((await open({})).today).toBe("2027-01-01");
    vi.useRealTimers();
  });

  it("asks once for what is next of the whole page", async () => {
    await open({});
    expect(m.upNext.mock.calls).toEqual([[{ orgId: "org-1" }, ["o-1"]]]);
  });

  it("gives a row what it shows and nothing else, and the email only to an editor", async () => {
    expect((await open({})).officials).toEqual([SHOWN]);
    m.canEdit = false;
    expect((await open({})).officials).toEqual([{ ...SHOWN, email: null }]);
  });

  it("tells an organisation without officials from a search or a filter that found nobody", async () => {
    m.list.mockResolvedValue(NONE);
    const addresses = [{}, { q: "zz" }, { role: "judge" }, { invited: "no" }, { invited: "open" }, { free: "2027-05-10" }];
    const nothing: boolean[] = [];
    for (const sp of addresses) nothing.push((await open(sp as Record<string, string>)).list.nothingYet);
    expect(nothing).toEqual([true, false, false, false, false, false]);
  });
});
