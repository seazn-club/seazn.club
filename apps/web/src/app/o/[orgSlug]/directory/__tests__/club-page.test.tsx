// A club's own page: which address it answers, its five tabs, and what a viewer is shown. The two database reads and the sign-in are stood
// in for; the page's own components, the address parsing and Next's not-found are the real ones. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HttpError } from "@/lib/errors";

const m = vi.hoisted(() => ({ canEdit: true, club: vi.fn(), members: vi.fn(), count: vi.fn(), gate: vi.fn() }));
vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async (_slug: string, opts: unknown) => {
    m.gate(opts);
    return { auth: { orgId: "org-1" }, org: { id: "org-1", slug: "riverside" }, canEdit: m.canEdit };
  },
}));
vi.mock("@/lib/entitlements", () => ({ orgPlanKey: async () => "pro" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/clubs", () => ({ getClub: m.club, listClubMembers: m.members, countClubMembers: m.count }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => async () => true }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/o/riverside/directory/clubs/x",
}));

import ClubPage from "../clubs/[clubId]/page";

const ID = "11111111-1111-4111-8111-111111111111";
const BASE = `/o/riverside/directory/clubs/${ID}`;
const CLUB = {
  id: ID, name: "Riverside FC", short_name: "RIV", logo_path: "org-logos/c.png", colors: { home_primary: "#112233" }, external_ref: null, slug: "riverside-fc",
  home_ground: "Meadow Lane", website: "https://riverside.test", notes: "Ring the bell", created_at: "2026-01-01",
  teams: [
    { id: "t-1", name: "Riverside Men", short_name: "RM", logo_path: null, entries: [{ division_id: "d-1", entrant_id: "e-1", division_name: "Open", competition_id: "k-1" }] },
    { id: "t-2", name: "Riverside Mixed", short_name: null, logo_path: "org-logos/t.png", entries: [] },
  ],
  contacts: [
    { id: "k-1", club_id: ID, role_key: "secretary", full_name: "Sam Lee", email: "sam@club.test", phone: null, is_primary: true, user_id: null, claimed_at: null, created_at: "2026-01-01" },
    { id: "k-2", club_id: ID, role_key: "manager", full_name: "Jo Pryce", email: null, phone: "0123", is_primary: false, user_id: null, claimed_at: null, created_at: "2026-01-01" },
  ],
};
const MEMBERS = [
  { person_id: "p-1", full_name: "Aisha Okafor", teams: [{ id: "t-1", name: "Riverside Men" }, { id: "t-2", name: "Riverside Mixed" }] },
  { person_id: "p-2", full_name: "Zoe Hall", teams: [{ id: "t-2", name: "Riverside Mixed" }] },
];

const open = async (sp: Record<string, string | string[]> = {}, clubId = ID) =>
  renderToStaticMarkup(await ClubPage({ params: Promise.resolve({ orgSlug: "riverside", clubId }), searchParams: Promise.resolve(sp) })).replaceAll("<!-- -->", "");
const digestOf = (clubId: string) => open({}, clubId).then(() => "a page", (err: { digest?: string }) => err.digest ?? String(err));
const wordsOf = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replaceAll("&#x27;", "'");
/** The page below its tabs. */
const below = (html: string) => html.slice(html.indexOf("</nav>"));
const linksOf = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, body]) => [body!.replace(/<[^>]+>/g, ""), href]);
const pressable = (html: string) => (html.match(/<(button|input|select|textarea)\b/g) ?? []).length;

beforeEach(() => {
  m.canEdit = true;
  m.gate.mockReset();
  m.club.mockReset().mockResolvedValue(CLUB);
  m.members.mockReset().mockResolvedValue(MEMBERS);
  m.count.mockReset().mockResolvedValue(MEMBERS.length);
});

describe("Directory, a club's page", () => {
  it("has five tabs with what is in them, one way back, and keeps its address through a rename of the organisation", async () => {
    const html = await open({ tab: "members", other: "x" });
    expect(html).toContain(">Riverside FC</h1>");
    expect(linksOf(html.slice(0, html.indexOf("</nav>")))).toEqual([
      ["Clubs &amp; Teams", "/o/riverside/directory/clubs"],
      ["Overview", BASE],
      ["Teams2", `${BASE}?tab=teams`],
      ["Members2", `${BASE}?tab=members`],
      ["Entries1", `${BASE}?tab=entries`],
      ["Contacts2", `${BASE}?tab=contacts`],
    ]);
    expect(html.match(/aria-current="page"[^>]*>([^<]*)/)![1]).toBe("Members");
    expect(m.gate).toHaveBeenCalledWith({ tail: `/directory/clubs/${ID}`, search: "?tab=members&other=x" });
    expect(m.club).toHaveBeenCalledWith({ orgId: "org-1" }, ID);
  });

  it("Teams leads to each team, and does not edit a squad", async () => {
    const html = below(await open({ tab: "teams" }));
    expect(linksOf(html)).toEqual([["Riverside Men", "/o/riverside/directory/teams/t-1"], ["Riverside Mixed", "/o/riverside/directory/teams/t-2"]]);
    // The first wears the club's crest and the second its own.
    expect(wordsOf(html)).toContain("|Riverside Men|club crest|Open|Riverside Mixed|");
    expect([...html.matchAll(/src="([^"]*)"/g)].map(([, src]) => src!.split("/").at(-1))).toEqual(["c.png", "t.png"]);
    // Adding a team: its name, its short name, the button.
    expect(pressable(html)).toBe(3);
  });

  it("Members is each player once, with their teams, and nothing to change", async () => {
    const html = below(await open({ tab: "members" }));
    expect(linksOf(html)).toEqual([
      ["Aisha Okafor", "/o/riverside/directory/players/p-1"],
      ["Riverside Men", "/o/riverside/directory/teams/t-1"],
      ["Riverside Mixed", "/o/riverside/directory/teams/t-2"],
      ["Zoe Hall", "/o/riverside/directory/players/p-2"],
      ["Riverside Mixed", "/o/riverside/directory/teams/t-2"],
    ]);
    expect(pressable(html)).toBe(0);
  });

  it("every tab says how many members there are, and only Members reads them", async () => {
    for (const tab of ["overview", "teams", "entries", "contacts"]) expect(wordsOf(await open({ tab })), tab).toContain("|Members|2|");
    expect(m.members).not.toHaveBeenCalled();
    expect(m.count).toHaveBeenCalledWith({ orgId: "org-1" }, ID);
    m.count.mockClear();
    expect(wordsOf(await open({ tab: "members" }))).toContain("|Members|2|");
    expect(m.members).toHaveBeenCalledTimes(1);
    expect(m.count, "the list says it").not.toHaveBeenCalled();
  });

  it("Contacts and Entries show the club's own, and an address with no tab, or one there is not, is Overview", async () => {
    expect(wordsOf(below(await open({ tab: "contacts" })))).toContain("|Secretary|Sam Lee|Primary|sam@club.test|");
    expect(wordsOf(below(await open({ tab: "entries" })))).toContain("|Riverside Men|Open|");
    for (const sp of [{}, { tab: "money" }, { tab: ["contacts", "teams"] }] as Record<string, string | string[]>[]) {
      const html = await open(sp);
      const wanted = Array.isArray(sp.tab) ? "Contacts" : "Overview";
      expect(html.match(/aria-current="page"[^>]*>([^<]*)/)![1], JSON.stringify(sp)).toBe(wanted);
    }
  });

  it("a viewer reads every tab and has no control that writes", async () => {
    const tabs = ["overview", "teams", "members", "entries", "contacts"];
    let written = 0;
    for (const tab of tabs) written += pressable(await open({ tab }));
    expect(written, "the pair: an editor has them").toBeGreaterThan(10);
    m.canEdit = false;
    for (const tab of tabs) expect(pressable(await open({ tab })), tab).toBe(0);
    const facts = wordsOf(below(await open()));
    for (const fact of ["RIV", "Meadow Lane", "https://riverside.test", "Ring the bell", "riverside-fc"]) expect(facts).toContain(`|${fact}|`);
    expect(facts).not.toContain("Danger zone");
    expect(wordsOf(below(await open({ tab: "contacts" })))).toContain("|Manager|Jo Pryce|0123|");
  });

  it("a club with nothing yet says so on each tab, and asks a viewer for nothing", async () => {
    m.club.mockResolvedValue({ ...CLUB, short_name: null, logo_path: null, colors: null, home_ground: null, website: null, notes: null, teams: [], contacts: [] });
    m.members.mockResolvedValue([]);
    m.count.mockResolvedValue(0);
    const said = async () => {
      const out: string[] = [];
      for (const tab of ["teams", "members", "entries", "contacts"]) out.push(wordsOf(below(await open({ tab }))).match(/\|(No(?:ne)? [^|]*)\|/)?.[1] ?? "");
      return out;
    };
    const editor = await said();
    expect(editor[0]).toMatch(/^No teams in this club yet — add your first team above/);
    expect(editor[1]).toMatch(/^No members yet\./);
    expect(editor[2]).toMatch(/^None of this club's teams/);
    expect(editor[3]).toMatch(/^No contacts yet\. Add the club secretary/);
    m.canEdit = false;
    const viewer = await said();
    expect([viewer[0], viewer[3]]).toEqual(["No teams yet.", "No contacts yet."]);
  });

  it("no such club, another organisation's, and an address that is no id are not found; anything else is not hidden as that", async () => {
    m.club.mockRejectedValueOnce(new HttpError(404, "club not found"));
    expect(await digestOf(ID)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    m.club.mockClear();
    expect(await digestOf("riverside-fc")).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(m.club, "the database is not asked for what is no id").not.toHaveBeenCalled();
    m.club.mockRejectedValueOnce(new Error("database is down"));
    expect(await digestOf(ID)).toBe("Error: database is down");
  });

  it("everything to press is 44px", async () => {
    let checked = 0;
    for (const tab of ["overview", "teams", "members", "entries", "contacts"]) {
      for (const [tag] of (await open({ tab })).matchAll(/<(?:a|button|select|textarea|input) [^>]*>/g)) {
        if (/type="file"/.test(tag) || /aria-label="(?:Upload|Replace) crest"/.test(tag)) continue; // hidden, and the 64px crest
        expect(tag, tab).toMatch(/class="[^"]*\b(?:min-h-11|h-11|min-h-\[44px\])/);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(40);
  });
});
