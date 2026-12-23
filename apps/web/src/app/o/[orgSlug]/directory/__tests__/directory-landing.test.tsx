// The Directory's own page: what each section holds, what needs somebody, and one search over all of them. The page, the landing and the
// search box are the real ones; only the gate and the reads are stood in for (their numbers: directory-summary.test.ts).
//
// prerender, not renderToStaticMarkup: the page is an async server component. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToReadableStream } from "react-dom/server";
import { prerender } from "react-dom/static";

const m = vi.hoisted(() => ({ requireOrgPage: vi.fn(), counts: vi.fn(), attention: vi.fn(), search: vi.fn(), logged: vi.fn(), locale: "en" }));
vi.mock("@/server/page-auth", () => ({ requireOrgPage: m.requireOrgPage }));
vi.mock("@/server/usecases/directory-summary", () => ({ directoryCounts: m.counts, directoryAttention: m.attention, searchDirectory: m.search }));
vi.mock("@/server/logger", () => ({ log: { error: m.logged } }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => m.locale }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/o/riverside/directory",
  useRouter: () => ({ push: () => {}, replace: () => {} }),
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));

import DirectoryPage from "../page";

const BASE = "/o/riverside/directory";
const AUTH = { orgId: "org-1" };
const NOTHING_WAITS = { duplicates: 0, courtsWithoutHours: 0, invitesPending: 0 };
const COUNTS = { players: 1240, clubs: 38, teams: 1, officials: 46, venues: 2 };

async function open(query: Record<string, string | string[] | undefined> = {}): Promise<string> {
  const page = await DirectoryPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve(query) });
  // React puts comments between two runs of text.
  return (await new Response((await prerender(page)).prelude).text()).replaceAll("<!-- -->", "").replaceAll("&amp;", "&").replaceAll("&quot;", '"');
}
const words = (markup: string | undefined) => (markup ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const links = (markup: string) => [...markup.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, body]) => [words(body), attrs!.match(/href="([^"]*)"/)![1]]);
/** The element with this test id, up to the end of its section. */
const part = (html: string, id: string) => html.match(new RegExp(`<(section|ul|p) [^>]*data-testid="${id}"[^>]*>[\\s\\S]*?</\\1>`))?.[0];

beforeEach(() => {
  m.locale = "en";
  m.requireOrgPage.mockReset().mockResolvedValue({ auth: AUTH, org: { id: "org-1", name: "Riverside CC", slug: "riverside" }, canEdit: true });
  m.counts.mockReset().mockResolvedValue(COUNTS);
  m.attention.mockReset().mockResolvedValue(NOTHING_WAITS);
  m.logged.mockReset();
  m.search.mockReset().mockResolvedValue([]);
});

describe("the Directory's landing page", () => {
  it("names the organisation and leads to each section with how many it holds", async () => {
    const html = await open();
    expect(html).toMatch(/data-testid="directory-org"[^>]*>Riverside CC</);
    expect(links(part(html, "directory-counts")!)).toEqual([
      ["Players 1,240", `${BASE}/players`],
      ["Clubs & Teams 38 clubs 1 team", `${BASE}/clubs`],
      ["Officials 46", `${BASE}/officials`],
      ["Venues 2", `${BASE}/venues`],
    ]);
    expect([m.counts.mock.calls, m.attention.mock.calls]).toEqual([[[AUTH]], [[AUTH]]]);
    expect(m.search).not.toHaveBeenCalled();
    expect(part(html, "directory-attention"), "nothing waits").toBeUndefined();
  });

  it("what needs somebody has a line for each kind that has any, with the way to put it right", async () => {
    const line = (html: string) => {
      const card = part(html, "directory-attention")!;
      return [[...card.matchAll(/<li[\s\S]*?<\/li>/g)].map(([li]) => words(li.replace(/<a [\s\S]*?<\/a>/g, ""))), links(card)];
    };
    m.attention.mockResolvedValue({ duplicates: 1234, courtsWithoutHours: 1, invitesPending: 2 });
    expect(line(await open())).toEqual([
      [
        "1,234 possible duplicates Records that may be the same person.",
        "1 court has no hours set A court with no hours counts as open all day.",
        "2 officials have not accepted their invite They see their matches in their own account once they accept.",
      ],
      [["Review", `${BASE}/players/duplicates`], ["Set hours", `${BASE}/venues`], ["See officials", `${BASE}/officials?invited=open`]],
    ]);
    m.attention.mockResolvedValue({ ...NOTHING_WAITS, invitesPending: 1 });
    expect(line(await open())).toEqual([
      ["1 official has not accepted their invite They see their matches in their own account once they accept."],
      [["See officials", `${BASE}/officials?invited=open`]],
    ]);
  });

  it("a viewer reads the same lines and is led to what they may open, and not to what only an editor can do", async () => {
    m.attention.mockResolvedValue({ duplicates: 3, courtsWithoutHours: 1, invitesPending: 2 });
    const imports = (html: string) => links(html).filter(([, href]) => href === "/import");
    expect(imports(await open())).toEqual([["Import", "/import"]]);
    m.requireOrgPage.mockResolvedValue({ auth: AUTH, org: { id: "org-1", name: "Riverside CC", slug: "riverside" }, canEdit: false });
    const html = await open();
    expect(words(part(html, "directory-attention"))).toMatch(/3 possible duplicates.*1 court has no hours set.*2 officials have not accepted/);
    expect(links(part(html, "directory-attention")!)).toEqual([["Review", `${BASE}/players/duplicates`], ["See officials", `${BASE}/officials?invited=open`]]);
    expect(imports(html)).toEqual([]);
    expect(links(part(html, "directory-counts")!)).toHaveLength(4);
  });

  it("the four sections do not wait for what needs somebody, and stand without it when it cannot be read", async () => {
    let arrive: (waiting: typeof NOTHING_WAITS) => void = () => {};
    m.attention.mockReturnValue(new Promise((done) => (arrive = done)));
    const page = await DirectoryPage({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve({}) });
    const reader = (await renderToReadableStream(page)).pipeThrough(new TextDecoderStream()).getReader();
    let html = "";
    const readOn = async () => {
      const { done, value = "" } = await reader.read();
      html += value;
      return !done;
    };
    while (!part(html, "directory-counts")) expect(await readOn(), "the four sections came").toBe(true);
    expect(links(part(html, "directory-counts")!)).toHaveLength(4);
    expect(html).not.toContain("possible duplicate");
    arrive({ ...NOTHING_WAITS, duplicates: 1 });
    while (await readOn());
    expect(html).toContain("1 possible duplicate");

    const err = new Error("timed out");
    m.attention.mockRejectedValue(err);
    html = await open();
    expect(links(part(html, "directory-counts")!)).toHaveLength(4);
    expect(part(html, "directory-attention")).toBeUndefined();
    expect(m.logged.mock.calls).toEqual([[{ err, orgId: "org-1" }, expect.stringContaining("Directory")]]);
  });

  it("a search shows what was found by section, each thing's own page and the list of the same words", async () => {
    m.search.mockResolvedValue([
      { section: "players", items: [1, 2, 3, 4, 5].map((n) => ({ id: `p-${n}`, name: `Harbour ${n}` })), total: 1207 },
      { section: "clubs", items: [{ id: "c-1", name: "Harbour Club" }], total: 1 },
      { section: "teams", items: [{ id: "t-1", name: "Harbour <A>" }], total: 1 },
      { section: "officials", items: [{ id: "o-1", name: "Una Harbour" }], total: 1 },
      { section: "venues", items: [{ id: "v-1", name: "Harbour Hall" }], total: 1 },
    ]);
    const html = await open({ q: " harbour & co " });
    expect(m.search).toHaveBeenCalledWith(AUTH, "harbour & co");
    expect([m.counts.mock.calls, m.attention.mock.calls], "neither the counts nor what waits is asked for").toEqual([[], []]);
    expect(html).toMatch(/<input[^>]*type="search"[^>]*value="harbour & co"/);
    expect(words(part(html, "directory-found"))).toBe('1,211 results for "harbour & co"');
    const q = "q=harbour+%26+co";
    const groups = [...html.matchAll(/<section [^>]*data-testid="directory-group-([a-z]+)"[^>]*>([\s\S]*?)<\/section>/g)].map(([, section, body]) => [section, links(body!)]);
    expect(groups).toEqual([
      ["players", [
        ["Players 1,207", `${BASE}/players?${q}`],
        ...[1, 2, 3, 4, 5].map((n) => [`Harbour ${n}`, `${BASE}/players/p-${n}`]),
        ["See all 1,207 players", `${BASE}/players?${q}`],
      ]],
      ["clubs", [["Clubs 1", `${BASE}/clubs?${q}`], ["Harbour Club", `${BASE}/clubs/c-1`]]],
      ["teams", [["Teams 1", `${BASE}/clubs?${q}&show=teams`], ["Harbour &lt;A&gt;", `${BASE}/teams/t-1`]]],
      ["officials", [["Officials 1", `${BASE}/officials?${q}`], ["Una Harbour", `${BASE}/officials/o-1`]]],
      ["venues", [["Venues 1", `${BASE}/venues?${q}`], ["Harbour Hall", `${BASE}/venues/v-1`]]],
    ]);
  });

  it("a section with nothing found is left out, and a search that finds nothing says so and can be cleared", async () => {
    const none = (section: string) => ({ section, items: [], total: 0 });
    m.search.mockResolvedValue([none("players"), { section: "clubs", items: [{ id: "c-1", name: "Harbour" }], total: 1 }, none("teams"), none("officials"), none("venues")]);
    const one = await open({ q: "harbour" });
    expect([...one.matchAll(/data-testid="directory-group-([a-z]+)"/g)].map(([, section]) => section)).toEqual(["clubs"]);
    expect(words(part(one, "directory-found"))).toBe('1 result for "harbour"');
    m.search.mockResolvedValue(["players", "clubs", "teams", "officials", "venues"].map(none));
    const html = await open({ q: "zzz" });
    expect(words(part(html, "directory-found"))).toBe('Nothing in the directory matches "zzz"');
    expect(links(html).filter(([name]) => name === "Clear search")).toEqual([["Clear search", BASE]]);
  });

  it("a query it has no use for is the landing page all the same", async () => {
    for (const query of [{ tab: "streaming" }, { tab: ["venues", "clubs"] }, { q: "   " }]) {
      expect(links(part(await open(query), "directory-counts")!), JSON.stringify(query)).toHaveLength(4);
    }
    expect(m.search).not.toHaveBeenCalled();
  });

  it("speaks the reader's language", async () => {
    m.locale = "fr";
    m.attention.mockResolvedValue({ ...NOTHING_WAITS, courtsWithoutHours: 2 });
    const html = await open();
    expect(links(part(html, "directory-counts")!)[1]![0]).toMatch(/^Clubs et équipes 38 clubs 1 équipe$/);
    expect(words(part(html, "directory-attention"))).toContain("2 terrains sans horaires");
  });
});
