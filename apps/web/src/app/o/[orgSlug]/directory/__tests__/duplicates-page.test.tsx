// The duplicates page: which address opens the queue, the search for the other record, or the comparison, and what each one reads. The
// database reads and the sign-in are stood in for; the panel, the address parsing and Next's not-found are the real ones. What the panel
// does with an answer is `duplicates-panel.test.tsx`. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { HttpError } from "@/lib/errors";

const m = vi.hoisted(() => ({
  canEdit: true, gate: vi.fn(), person: vi.fn(), search: vi.fn(), pairs: vi.fn(), count: vi.fn(), apart: vi.fn(), apartAt: vi.fn(), merges: vi.fn(), pages: vi.fn(),
}));
vi.mock("@/server/page-auth", () => ({
  requireOrgPage: async (_slug: string, opts: unknown) => {
    m.gate(opts);
    return { auth: { orgId: "org-1" }, org: { id: "org-1", slug: "riverside", timezone: "Asia/Tokyo" }, canEdit: m.canEdit };
  },
}));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("@/server/usecases/persons", () => ({ getPersonForConsole: m.person, listPersonsForConsole: m.search, officialsBehind: m.pages }));
vi.mock("@/server/usecases/person-duplicates", () => ({ listDuplicateCandidates: m.pairs, countDuplicateCandidates: m.count }));
vi.mock("@/server/usecases/person-distinct", () => ({ listDistinctPairs: m.apart, toldApartAt: m.apartAt }));
vi.mock("@/server/usecases/person-merge", () => ({ listMerges: m.merges }));
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

import DuplicatesPage from "../players/duplicates/page";

const person = (id: string, full_name: string, over: object = {}) => ({
  id, full_name, dob: "2001-02-04", gender: "f", consent: null, external_ref: null, photo_path: null, user_id: null, lane: "player",
  created_at: "2026-01-01", claim_pending: false, clubs: [], ...over,
});
const AISHA = person("p1", "Aisha Okafor");
const TWIN = person("p2", "Aisha Okafor", { external_ref: "REF-2" });
const REFEREE = person("p8", "Ana Ruiz", { lane: "official" });
const PEOPLE = new Map([AISHA, TWIN, person("p3", "A. Okafor"), REFEREE].map((p) => [p.id, p]));

const open = async (sp: Record<string, string> = {}) =>
  renderToStaticMarkup(await DuplicatesPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve(sp) }));
const digestOf = (sp: Record<string, string>) => open(sp).then(() => "a page", (err: { digest?: string }) => err.digest ?? String(err));
/** The link above the title: its words and its address. */
const backOf = (html: string) => {
  const [, href, words] = html.match(/<a [^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/)!;
  return [words!.replace(/<[^>]*>|←/g, "").trim(), href!.replaceAll("&amp;", "&")];
};
const heading = (html: string) => html.match(/<h1[^>]*>([^<]*)/)?.[1];

beforeEach(() => {
  m.canEdit = true;
  for (const fn of [m.gate, m.person, m.search, m.pairs, m.count, m.apart, m.apartAt, m.merges, m.pages]) fn.mockReset();
  m.pages.mockResolvedValue(new Map());
  m.person.mockImplementation(async (_auth: unknown, id: string) => {
    // `gone` was merged into p1, and the read follows a merge.
    const found = PEOPLE.get(id === "gone" ? "p1" : id);
    if (!found) throw new HttpError(404, "person not found");
    return found;
  });
  m.search.mockResolvedValue({ items: [TWIN], total: 1, page: 1, pages: 1 });
  m.pairs.mockResolvedValue({ items: [{ a: AISHA, b: TWIN, score: 0.9, evidence: [{ kind: "name", detail: "aisha okafor" }] }] });
  m.count.mockResolvedValue(1);
  m.apart.mockResolvedValue([{ a: person("p4", "Bo Lim"), b: person("p5", "Bo Lim"), created_at: "2026-11-07T23:30:00.000Z" }]);
  m.apartAt.mockResolvedValue(null);
  m.merges.mockResolvedValue({
    items: [{ merge_id: "m-1", survivor_id: "p6", absorbed_id: "p7", survivor_name: "Cy Wu", absorbed_name: "C. Wu", created_at: "2026-11-05T01:00:00.000Z", reversed_at: null }],
  });
});

describe("Directory, the duplicates page", () => {
  it("holds the pairs to review, the ones told apart and the merges, dated on the organisation's clock, and leads back to the list", async () => {
    const html = await open();
    expect(heading(html)).toBe("Possible duplicates");
    expect(html).toContain('href="/o/riverside/directory/players"');
    for (const seen of ['data-candidate="p1:p2"', 'data-told-apart="p4:p5"', "8 Nov 2026", 'data-merge-entry="m-1"', "5 Nov 2026"]) expect(html, seen).toContain(seen);
    expect(m.gate).toHaveBeenCalledWith({ tail: "/directory/players/duplicates", search: "" });
    expect(m.search, "nobody is being looked for").not.toHaveBeenCalled();
  });

  it("?keep holds one player and searches everybody they could be merged with, starting from their first name", async () => {
    const html = await open({ keep: "p1" });
    expect(heading(html)).toBe("Merge with another player");
    expect(m.search).toHaveBeenLastCalledWith({ orgId: "org-1" }, expect.objectContaining({ q: "Aisha", clubId: null, addedRecently: false, page: 1, mergesWith: { id: "p1", lane: "player" } }));
    expect(html).toContain('data-merge-with="p2"');
    expect(html, "the queue waits").not.toContain("data-candidate");
    expect(html, "nothing is compared yet").not.toContain("data-merge-confirm");

    await open({ keep: "p1", q: " okafor " });
    expect(m.search.mock.lastCall![1]).toMatchObject({ q: "okafor" });
    await open({ keep: "p1", q: "" });
    expect(m.search.mock.lastCall![1], "a search emptied by hand lists everybody").toMatchObject({ q: "" });
    expect(m.gate).toHaveBeenLastCalledWith({ tail: "/directory/players/duplicates", search: "?keep=p1&q=" });
  });

  it("an official with a page of their own is held as one: the title, the way back and their name lead to that page", async () => {
    m.search.mockResolvedValue({ items: [person("p9", "Ana R.", { lane: "official" })], total: 1, page: 1, pages: 1 });
    m.pages.mockResolvedValue(new Map([["p8", { id: "o-8", display_name: "Ana (referee)" }]]));
    const html = await open({ keep: "p8" });
    const theirs = '/o/riverside/directory/officials/o-8';
    expect(heading(html)).toBe("Merge with another official");
    expect(html).toMatch(new RegExp(`<a[^>]*href="${theirs}"[^>]*>(?:(?!</a>).)*Ana \\(referee\\)</a>`));
    expect(html.match(/<a[^>]*data-testid="merge-kept"[^>]*>/)![0]).toContain(`href="${theirs}"`);
    expect(html).not.toContain('href="/o/riverside/directory/players"');
    expect(m.pages).toHaveBeenCalledWith({ orgId: "org-1" }, ["p8", "p9"]);
    // One whose official was deleted has no such page, and is an official's record all the same.
    m.pages.mockResolvedValue(new Map());
    const left = await open({ keep: "p8" });
    expect([heading(left), backOf(left)]).toEqual(["Merge with another official", ["Ana Ruiz", "/o/riverside/directory/players/p8"]]);
    expect(left).toContain('aria-label="Merge with another official"');
  });

  it("goes back one step at a time to the list it was opened from, at the same search and page", async () => {
    const list = { club: "c-1", page: "3" };
    const at = "?q=oka&club=c-1&page=3";
    expect(backOf(await open({ list_q: "oka", ...list })), "the queue, to the list").toEqual(["Players", `/o/riverside/directory/players${at}`]);
    const pick = await open({ keep: "p1", q: "aisha", list_q: "oka", ...list });
    expect(backOf(pick), "the search for the other one, to the player").toEqual(["Aisha Okafor", `/o/riverside/directory/players/p1${at}`]);
    expect(pick.match(/<a[^>]*data-testid="merge-kept"[^>]*>/)![0].replaceAll("&amp;", "&")).toContain(`href="/o/riverside/directory/players/p1${at}"`);
    expect(m.search.mock.lastCall![1], "the list's search is not the one here").toMatchObject({ q: "aisha", clubId: null, page: 1 });
    expect(pick).toContain("/directory/players/duplicates?keep=p1&amp;with=p2&amp;q=aisha&amp;list_q=oka&amp;club=c-1&amp;page=3");
    // Without scripts the search is a plain form: what is not typed in it goes along in hidden fields.
    expect(Object.fromEntries([...pick.matchAll(/<input type="hidden" name="([^"]*)" value="([^"]*)"/g)].map(([, name, value]) => [name, value]))).toEqual({ keep: "p1", list_q: "oka", ...list });

    // A player who also officiates has two pages: Back leads to the one they came from.
    m.pages.mockResolvedValue(new Map([["p1", { id: "o-1", display_name: "Aisha O." }]]));
    expect(backOf(await open({ keep: "p1", list_q: "oka" }))).toEqual(["Aisha Okafor", "/o/riverside/directory/players/p1?q=oka"]);
    const officials = { list: "officials", list_q: "ai", role: "judge" };
    expect(backOf(await open({ keep: "p1", ...officials }))).toEqual(["Aisha O.", "/o/riverside/directory/officials/o-1?q=ai&role=judge"]);
    expect(backOf(await open(officials)), "after a merge, the queue").toEqual(["Officials", "/o/riverside/directory/officials?q=ai&role=judge"]);
  });

  it("&with opens the comparison; a merged record's address compares with nobody twice", async () => {
    expect(await open({ keep: "p1", with: "p3" })).toContain("data-merge-confirm");
    expect(await open({ keep: "p1", with: "gone" }), "both are the same player now").not.toContain("data-merge-confirm");
  });

  it("a comparison of two people told apart before says so, with the day it was", async () => {
    const said = "This pair was marked &quot;Not the same person&quot; on 8 Nov 2026.";
    expect(await open({ keep: "p1", with: "p3" })).not.toContain("Not the same person");
    m.apartAt.mockResolvedValue("2026-11-07T23:30:00.000Z");
    expect(await open({ keep: "p1", with: "p3" })).toContain(said);
    expect(m.apartAt).toHaveBeenLastCalledWith({ orgId: "org-1" }, "p1", "p3");
    m.apartAt.mockClear();
    await open({ keep: "p1" });
    expect(m.apartAt, "there is no pair to ask about yet").not.toHaveBeenCalled();
  });

  it("somebody who is not here is not found, whichever half they are", async () => {
    expect(await digestOf({ keep: "elsewhere" })).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    expect(await digestOf({ keep: "p1", with: "elsewhere" })).toBe("NEXT_HTTP_ERROR_FALLBACK;404");
    m.person.mockRejectedValueOnce(new Error("database is down"));
    expect(await digestOf({ keep: "p1" })).toBe("Error: database is down");
  });

  it("a viewer reads the page without its buttons, and an address that picks a player opens the same page", async () => {
    m.canEdit = false;
    const html = await open();
    expect(html).toContain('data-candidate="p1:p2"');
    expect(html).not.toContain("<button");
    expect(await open({ keep: "p1", with: "p2" })).toBe(html);
    expect(m.person).not.toHaveBeenCalled();
  });
});
