// A team's own page: which address it answers, its club, its squad and what a viewer is shown. The database reads and the sign-in are stood
// in for; the page's own components and Next's not-found are the real ones. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HttpError } from "@/lib/errors";

const m = vi.hoisted(() => ({ canEdit: true, team: vi.fn(), clubs: vi.fn(), gate: vi.fn() }));
vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async (_slug: string, opts: unknown) => {
    m.gate(opts);
    return { auth: { orgId: "org-1" }, org: { id: "org-1", slug: "riverside" }, canEdit: m.canEdit };
  },
}));
vi.mock("@/lib/entitlements", () => ({ orgPlanKey: async () => "pro" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/teams", () => ({ getTeamForPage: m.team }));
vi.mock("@/server/usecases/clubs", () => ({ listClubs: m.clubs }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => async () => true }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import TeamPage from "../teams/[teamId]/page";

const ID = "22222222-2222-4222-8222-222222222222";
const TEAM = {
  id: ID, name: "Riverside Men", short_name: "RM", logo_path: null as string | null,
  club: { id: "c-1", name: "Riverside FC", logo_path: "org-logos/c.png" } as { id: string; name: string; logo_path: string | null } | null,
  members: [
    { person_id: "p-1", full_name: "Aisha Okafor", squad_number: 7, default_position_key: null, is_captain: true, roles: [] },
    { person_id: "p-2", full_name: "Zoe Hall", squad_number: null, default_position_key: null, is_captain: false, roles: [] },
  ],
};
const open = async (teamId = ID, sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await TeamPage({ params: Promise.resolve({ orgSlug: "riverside", teamId }), searchParams: Promise.resolve(sp) })).replaceAll("<!-- -->", "");
const digestOf = (teamId: string) => open(teamId).then(() => "a page", (err: { digest?: string }) => err.digest ?? String(err));
const wordsOf = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");
const linksOf = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, body]) => [body!.replace(/<[^>]+>/g, ""), href]);
const pressable = (html: string) => (html.match(/<(button|input|select|textarea)\b/g) ?? []).length;

beforeEach(() => {
  m.canEdit = true;
  m.gate.mockReset();
  m.team.mockReset().mockResolvedValue(TEAM);
  m.clubs.mockReset().mockResolvedValue([{ id: "c-1", name: "Riverside FC", notes: "private" }, { id: "c-2", name: "Northgate", notes: "private" }]);
});

describe("Directory, a team's page", () => {
  it("names the team, its club and its players, with the club's crest while it has none, and leads back to the teams", async () => {
    const html = await open(ID, { from: "x" });
    expect(html).toContain("Riverside Men");
    expect(linksOf(html)).toEqual([
      ["Clubs &amp; Teams", "/o/riverside/directory/clubs?show=teams"],
      ["Riverside FC", "/o/riverside/directory/clubs/c-1?tab=teams"],
    ]);
    expect(html).toContain("2 players");
    expect(html).toMatch(/src="[^"]*org-logos\/c\.png"/);
    expect(m.gate).toHaveBeenCalledWith({ tail: `/directory/teams/${ID}`, search: "?from=x" });
    expect(m.team).toHaveBeenCalledWith({ orgId: "org-1" }, ID);
    // The squad is in the page as it was sent, not read again by the browser.
    expect(html).toMatch(/aria-label="Squad number for Aisha Okafor"[^>]*value="7"|value="7"[^>]*aria-label="Squad number for Aisha Okafor"/);
  });

  it("a team in no club says so, and can be put in one", async () => {
    m.team.mockResolvedValue({ ...TEAM, club: null, members: [] });
    const html = await open();
    expect(wordsOf(html)).toContain("|standalone|0 players|");
    expect([...html.matchAll(/<option[^>]*>([^<]*)/g)].map(([, name]) => name)).toEqual(["No club", "Riverside FC", "Northgate"]);
    expect(html).not.toContain("private");
    expect(html).toContain("No players in this squad yet.");
  });

  it("a viewer reads the same team and has no control that writes; the clubs it could join are not read", async () => {
    expect(pressable(await open()), "the pair: an editor has them").toBeGreaterThan(5);
    m.clubs.mockClear();
    m.canEdit = false;
    const html = await open();
    expect(pressable(html)).toBe(0);
    expect(wordsOf(html)).toContain("|Aisha Okafor|No. 7|Captain|Zoe Hall|");
    expect(m.clubs).not.toHaveBeenCalled();
  });

  it("no such team, another organisation's, and an address that is no id are not found; anything else is not hidden as that", async () => {
    m.team.mockRejectedValueOnce(new HttpError(404, "team not found"));
    expect(await digestOf(ID)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    m.team.mockClear();
    expect(await digestOf("riverside-men")).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(m.team, "the database is not asked for what is no id").not.toHaveBeenCalled();
    m.team.mockRejectedValueOnce(new Error("database is down"));
    expect(await digestOf(ID)).toBe("Error: database is down");
  });
});
