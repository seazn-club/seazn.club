// A player's own page: which address it answers, and what a viewer is shown. The two database reads and the sign-in are stood in for; the
// page's own components, the address parsing and Next's redirect and not-found are the real ones. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HttpError } from "@/lib/errors";

const m = vi.hoisted(() => ({ canEdit: true, person: vi.fn(), page: vi.fn(), gate: vi.fn() }));
vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async (_slug: string, opts: unknown) => {
    m.gate(opts);
    return { auth: { orgId: "org-1" }, org: { id: "org-1", slug: "riverside", timezone: "Asia/Tokyo" }, canEdit: m.canEdit };
  },
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/persons", () => ({ getPersonForConsole: m.person }));
vi.mock("@/server/usecases/person-page", () => ({ personPage: m.page }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import PlayerPage from "../players/[personId]/page";

const KEPT = "11111111-1111-4111-8111-111111111111";
const GONE = "22222222-2222-4222-8222-222222222222";
const PERSON = {
  id: KEPT, full_name: "Aisha Okafor", dob: "2001-02-04", gender: "f", consent: { public_name: true }, external_ref: null,
  photo_path: null, user_id: null, created_at: "2026-01-01", lane: "player", claim_pending: false,
};
const open = async (personId: string, sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await PlayerPage({ params: Promise.resolve({ orgSlug: "riverside", personId }), searchParams: Promise.resolve(sp) }));
/** What Next was told instead of being given a page. */
const digestOf = (id: string, sp?: Record<string, string>) => open(id, sp).then(() => "a page", (err: { digest?: string }) => err.digest ?? String(err));
const buttonsOf = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(([, text]) => text);

beforeEach(() => {
  m.canEdit = true;
  m.gate.mockReset();
  m.person.mockReset().mockResolvedValue(PERSON);
  m.page.mockReset().mockResolvedValue({
    teams: [], entries: [], recent: [],
    next: {
      fixtureId: "f-1", fixtureNo: 12, competitionSlug: "open", competitionName: "City Open", divisionSlug: "ladies", divisionName: "Ladies",
      scheduledAt: "2026-11-07T23:30:00.000Z", opponent: "Holly Grant", result: null, score: null, won: null,
    },
  });
});

describe("Directory, a player's page", () => {
  it("shows the player on the organisation's clock, and leads back to the list it was opened from", async () => {
    const html = await open(KEPT, { q: "aisha", page: "2", other: "x" });
    expect(html).toContain(">Aisha Okafor</h1>");
    expect(html).toContain("Sun, 8 Nov 2026, 08:30");
    expect(html).toContain('href="/o/riverside/directory/players?q=aisha&amp;page=2"');
    expect(m.gate, "a renamed organisation's old address keeps the whole of it").toHaveBeenCalledWith({
      tail: `/directory/players/${KEPT}`, search: "?q=aisha&page=2&other=x",
    });
    expect(m.page).toHaveBeenCalledWith({ orgId: "org-1" }, KEPT);
  });

  it("a merged player's address moves to the player who was kept, with the list, and not for good: a merge can be undone", async () => {
    expect(await digestOf(GONE, { q: "aisha" })).toBe(`NEXT_REDIRECT;replace;/o/riverside/directory/players/${KEPT}?q=aisha;307;`);
    expect(m.page).not.toHaveBeenCalled();
  });

  it("nobody of that id, or merged away while the page was read, is not found; anything else is not hidden as that", async () => {
    const absent = new HttpError(404, "person not found");
    m.person.mockRejectedValueOnce(absent);
    expect(await digestOf(GONE)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    m.page.mockRejectedValueOnce(absent);
    expect(await digestOf(KEPT)).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    m.person.mockRejectedValueOnce(new Error("database is down"));
    expect(await digestOf(KEPT)).toBe("Error: database is down");
  });

  it("an editor has three things to do; a viewer reads the same page with none of them", async () => {
    const review = `href="/o/riverside/directory/players/duplicates?keep=${KEPT}"`;
    const editor = await open(KEPT);
    expect(buttonsOf(editor)).toEqual(["Edit details", "Invite to claim…"]);
    expect(editor).toMatch(new RegExp(`<a [^>]*${review.replace("?", "\\?")}[^>]*>Merge with another player</a>`));
    expect(await open(KEPT, { q: "aisha", page: "2" }), "with the list behind this page").toContain(`${review.slice(0, -1)}&amp;list_q=aisha&amp;page=2"`);
    expect(editor, "what the two consents do, now that the list has no switches").toContain("What makes a profile public");
    m.canEdit = false;
    const html = await open(KEPT);
    expect(buttonsOf(html)).toEqual([]);
    expect(html).not.toContain(review);
    expect(html).toContain("4 Feb 2001");
    expect(html).toContain("v Holly Grant");
  });
});
