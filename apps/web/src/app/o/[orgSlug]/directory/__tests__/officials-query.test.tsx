// The Officials section hands the address to the usecase and its page to the panel. Only the edges are stood in for (auth, the database
// reads, the client panel); the URL parsing in between is the real one. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { prerender } from "react-dom/static";

const m = vi.hoisted(() => ({ list: vi.fn(), roles: vi.fn(), panel: vi.fn(), canEdit: true }));
vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async () => ({ auth: { orgId: "org-1" }, org: { id: "org-1", name: "Riverside CC", slug: "riverside" }, canEdit: m.canEdit }),
}));
vi.mock("@/lib/entitlements", () => ({ orgPlanKey: async () => "pro", hasFeature: async () => true }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/officials-console", () => ({ listOfficialsPage: m.list, listOfficialRolesInUse: m.roles }));
vi.mock("@/components/v2/officials-directory-panel", () => ({ OfficialsDirectoryPanel: (props: unknown) => (m.panel(props), <div />) }));

import OfficialsPage from "../(lists)/officials/page";

const open = async (sp: Record<string, string | string[]>) => {
  await prerender(await OfficialsPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve(sp) }));
  return m.panel.mock.lastCall![0];
};
const NONE = { items: [], total: 0, page: 1, pages: 1 };
const SHOWN = { id: "o-1", display_name: "Ana", role_keys: ["judge"], entrant_id: null, email: "ana@x.test", max_per_day: 2, claimed: false, invite_pending: true };

beforeEach(() => {
  m.canEdit = true;
  m.panel.mockReset();
  m.roles.mockReset().mockResolvedValue(["judge"]);
  m.list.mockReset().mockResolvedValue({ items: [{ ...SHOWN, person_id: "p-1", home_pool_id: null, created_at: "2026-01-01" }], total: 60, page: 3, pages: 3 });
});

describe("Directory, Officials", () => {
  it("asks for the page the address names, and shows the page the usecase gave", async () => {
    const shown = await open({ q: "ana", role: "judge", invited: "no", free: "2027-05-10", page: "99", per: "50" });
    expect(m.list).toHaveBeenCalledWith({ orgId: "org-1" }, { q: "ana", role: "judge", notInvited: true, freeOn: "2027-05-10", page: 99, per: 50 });
    expect(shown.list).toEqual({
      orgSlug: "riverside", orgId: "org-1", total: 60, pages: 3, nothingYet: false,
      query: { q: "ana", role: "judge", notInvited: true, free: "2027-05-10", page: 3, per: 50 },
    });
    expect(shown.rolesInUse).toEqual(["judge"]);
    await open({ free: "someday" });
    expect(m.list.mock.lastCall![1], "a bare address, and a day that is none, filter nothing").toEqual({
      q: "", role: null, notInvited: false, freeOn: null, page: 1, per: 25,
    });
  });

  it("gives a row what it shows and nothing else, and the email only to an editor", async () => {
    expect((await open({})).officials).toEqual([SHOWN]);
    m.canEdit = false;
    expect((await open({})).officials).toEqual([{ ...SHOWN, email: null }]);
  });

  it("tells an organisation without officials from a search or a filter that found nobody", async () => {
    m.list.mockResolvedValue(NONE);
    const addresses = [{}, { q: "zz" }, { role: "judge" }, { invited: "no" }, { free: "2027-05-10" }];
    const nothing: boolean[] = [];
    for (const sp of addresses) nothing.push((await open(sp as Record<string, string>)).list.nothingYet);
    expect(nothing).toEqual([true, false, false, false, false]);
  });
});
