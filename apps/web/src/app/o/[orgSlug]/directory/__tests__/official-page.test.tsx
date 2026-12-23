// An official's own page: what it shows an editor and a viewer, and its ways in and out. The database read and the sign-in are stood in for;
// the page's own components, the address parsing and Next's not-found are the real ones. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { DictProvider } from "@/components/i18n/dict-provider";
import en from "@/dictionaries/en/ui.json";
import { HttpError } from "@/lib/errors";
import type { OfficialAssignment, OfficialPage } from "@/server/usecases/officials-console";

const m = vi.hoisted(() => ({ canEdit: true, page: vi.fn(), gate: vi.fn() }));
vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async (_slug: string, opts: unknown) => {
    m.gate(opts);
    return { auth: { orgId: "org-1" }, org: { id: "org-1", slug: "riverside", timezone: "Asia/Tokyo" }, canEdit: m.canEdit };
  },
}));
vi.mock("@/lib/entitlements", () => ({ orgPlanKey: async () => "pro", hasFeature: async () => true }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/officials-console", () => ({ officialPage: m.page }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn() }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import OfficialPageView from "../officials/[officialId]/page";

const ID = "11111111-1111-4111-8111-111111111111";
const PERSON = {
  id: "p-1", full_name: "Ana Maria Ruiz", dob: "2001-02-04", gender: "f", consent: { public_name: true }, external_ref: "R-7",
  photo_path: null, user_id: null, created_at: "2026-01-01", lane: "official", claim_pending: true,
};
const match = (n: number, over: Partial<OfficialAssignment> = {}): OfficialAssignment => ({
  fixtureId: `f-${n}`, title: `Home ${n} vs Away ${n}`, roles: [{ key: "referee", accepted: true }], scheduledAt: "2026-11-07T00:30:00.000Z", day: "2026-11-07",
  competitionSlug: "winter-league", competitionName: "Winter League", divisionSlug: "open", divisionName: "Open", onBlockedDate: false, ...over,
});
const shown = (over: Partial<OfficialPage> = {}): OfficialPage => ({
  official: {
    id: ID, person_id: "p-1", entrant_id: null, display_name: "Ana Ruiz", email: "ana@x.test", role_keys: ["referee", "chair_umpire"], home_pool_id: null,
    max_per_day: 2, created_at: "2026-01-01", claimed: false, invite_pending: true,
  },
  person: PERSON, today: "2026-11-01", blackouts: [{ date: "2026-11-07", note: "Holiday" }],
  assignments: [
    match(1, { onBlockedDate: true, roles: [{ key: "judge", accepted: false }, { key: "referee", accepted: true }] }),
    // 23:30 UTC is the next morning in Tokyo.
    match(2, { scheduledAt: "2026-11-08T23:30:00.000Z", day: "2026-11-09", competitionSlug: "city-open", competitionName: "City Open", divisionSlug: "women", divisionName: "Women" }),
    match(3, { scheduledAt: null, day: null }),
  ],
  invite: { on: "2026-10-28", notDelivered: false }, ...over,
});
const open = async (sp: Record<string, string> = {}) =>
  renderToStaticMarkup(
    <DictProvider dict={en as never} locale="en">
      {await OfficialPageView({ params: Promise.resolve({ orgSlug: "riverside", officialId: ID }), searchParams: Promise.resolve(sp) })}
    </DictProvider>,
  ).replaceAll("<!-- -->", "");
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&#x27;", "'").replace(/\s+/g, " ").trim();
const buttonsOf = (html: string) => [...html.matchAll(/<button[^>]*>([\s\S]*?)<\/button>/g)].map(([, text]) => words(text!));
const linksOf = (html: string) => [...html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/g)].map(([, href, text]) => [words(text!), href!.replaceAll("&amp;", "&")]);
/** What one part of the page says. */
const part = (html: string, id: string) => words(html.match(new RegExp(`<section[^>]*data-testid="${id}"[\\s\\S]*?</section>`))?.[0] ?? "");

beforeEach(() => {
  m.canEdit = true;
  m.gate.mockReset();
  m.page.mockReset().mockResolvedValue(shown());
});

describe("Directory, an official's page", () => {
  it("lists every match by day on the organisation's clock, each opening the schedule of its own division", async () => {
    const html = await open();
    expect(linksOf(html).filter(([, href]) => href!.endsWith("/schedule"))).toEqual([
      ["09:30 Home 1 vs Away 1 Open, Winter League judge (not answered yet) referee", "/o/riverside/c/winter-league/d/open/schedule"],
      ["08:30 Home 2 vs Away 2 Women, City Open referee", "/o/riverside/c/city-open/d/women/schedule"],
      ["Home 3 vs Away 3 Open, Winter League referee", "/o/riverside/c/winter-league/d/open/schedule"],
    ]);
    const said = part(html, "official-matches-section");
    const [first, second, last] = ["Sat 7 Nov Unavailable that day", "Mon 9 Nov", "No time yet"].map((day) => said.indexOf(day));
    expect([first! > 0, second! > first!, last! > second!], said).toEqual([true, true, true]);
    expect(words(html.match(/<ul[^>]*data-testid="official-facts"[\s\S]*?<\/ul>/)![0])).toBe("3 matches to come Up to 2 a day");
  });

  it("warns of a match on a blocked day above everything else, and says nothing without one", async () => {
    const html = await open();
    expect(part(html, "official-clash")).toContain("1 match is on a day they cannot come Sat 7 Nov 1 match");
    expect(html.indexOf('data-testid="official-clash"')).toBeLessThan(html.indexOf('data-testid="official-matches-section"'));
    expect(part(html, "official-days-section")).toContain("Sat 7 Nov 1 match Holiday");
    m.page.mockResolvedValue(shown({ assignments: [match(1)], blackouts: [] }));
    expect(part(await open(), "official-clash")).toBe("");
  });

  it("nothing to do, nothing blocked, no limit and no record says so in each place", async () => {
    m.page.mockResolvedValue(shown({ official: { ...shown().official, max_per_day: null, person_id: null, invite_pending: false }, person: null, assignments: [], blackouts: [], invite: null }));
    const html = await open();
    const said = words(html);
    for (const line of ["0 matches to come", "No daily limit", "No matches to come.", "No dates blocked", "Not invited"]) expect(said).toContain(line);
    expect(said).not.toContain("Personal details");
    // Their name is corrected with the other actions, until an invite makes the record that Edit details changes.
    expect(buttonsOf(html).slice(0, 4)).toEqual(["Edit roles", "Rename", "Daily limit", "Delete"]);
  });

  it("says whether they have a login: linked, invited on a day, or that the invite did not arrive", async () => {
    const login = async (over: Partial<OfficialPage>) => {
      m.page.mockResolvedValue(shown(over));
      const html = await open();
      return [part(html, "official-login-section"), buttonsOf(html.match(/<section[^>]*data-testid="official-login-section"[\s\S]*?<\/section>/)![0])];
    };
    expect(await login({})).toEqual([expect.stringContaining("Invited 28 Oct"), ["Invite again", "Withdraw invite"]]);
    expect(await login({ invite: { on: "2026-10-28", notDelivered: true } })).toEqual([expect.stringContaining("The invite did not arrive."), ["Invite again", "Withdraw invite"]]);
    expect(await login({ official: { ...shown().official, claimed: true }, invite: null })).toEqual([expect.stringContaining("Linked"), ["Unlink"]]);
    expect(await login({ invite: null })).toEqual([expect.stringContaining("Not invited"), ["Invite"]]);
  });

  it("an editor has everything to do here; a viewer reads the same facts without the email, a day's note, the marks or a control", async () => {
    const editor = await open();
    expect(buttonsOf(editor)).toEqual(["Edit roles", "Daily limit", "Delete", "Remove", "Block day", "Invite again", "Withdraw invite", "Edit details"]);
    expect(linksOf(editor)).toContainEqual(["Merge with another record", "/o/riverside/directory/players/duplicates?keep=p-1&list=officials"]);
    expect(linksOf(await open({ q: "ana", role: "judge" })), "with the list behind this page").toContainEqual([
      "Merge with another record", "/o/riverside/directory/players/duplicates?keep=p-1&list=officials&list_q=ana&role=judge",
    ]);
    expect([words(editor).includes("ana@x.test"), editor.includes('data-testid="official-marks-section"')]).toEqual([true, true]);
    m.canEdit = false;
    const viewer = await open();
    expect(buttonsOf(viewer)).toEqual([]);
    expect([viewer.includes("ana@x.test"), viewer.includes('data-testid="official-marks-section"'), viewer.includes("<form"), viewer.includes("duplicates")]).toEqual([false, false, false, false]);
    for (const fact of ["Ana Ruiz", "chair umpire", "Up to 2 a day", "Home 2 vs Away 2", "Invited 28 Oct", "Ana Maria Ruiz"]) expect(words(viewer), fact).toContain(fact);
    expect([part(editor, "official-days-section"), part(viewer, "official-days-section")]).toEqual([
      expect.stringContaining("Sat 7 Nov 1 match Holiday"), expect.stringMatching(/Sat 7 Nov 1 match$/),
    ]);
  });

  it("leads back to the list it was opened from; a renamed organisation's old address keeps the whole of it", async () => {
    const back = linksOf(await open({ q: "ana", role: "judge", page: "2", other: "x" }))[0]!;
    expect(back).toEqual([expect.stringContaining("Officials"), "/o/riverside/directory/officials?q=ana&role=judge&page=2"]);
    expect(m.gate).toHaveBeenCalledWith({ tail: `/directory/officials/${ID}`, search: "?q=ana&role=judge&page=2&other=x" });
    expect(m.page).toHaveBeenCalledWith({ orgId: "org-1" }, ID, "en");
  });

  it("an official who is not there is not found; anything else is not hidden as that", async () => {
    const digest = () => open().then(() => "a page", (err: { digest?: string }) => err.digest ?? String(err));
    m.page.mockRejectedValueOnce(new HttpError(404, "official not found"));
    expect(await digest()).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    m.page.mockRejectedValueOnce(new Error("database is down"));
    expect(await digest()).toBe("Error: database is down");
  });

  it("everything to press is 44px high on a phone", async () => {
    const pressed = [...(await open()).matchAll(/<(a|button|input)( [^>]*)>/g)];
    for (const [, tag, attrs] of pressed) expect(attrs!.match(/class="([^"]*)"/)![1]!.split(/\s+/).some((c) => ["min-h-11", "h-11", "max-md:min-h-11"].includes(c)), `${tag} ${attrs}`).toBe(true);
    expect(pressed.length).toBeGreaterThan(12);
  });
});
