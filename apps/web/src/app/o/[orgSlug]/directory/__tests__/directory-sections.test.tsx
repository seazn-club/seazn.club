// The Directory's four sections, each at an address of its own: the bare address and the old `?tab=` ones go to a section, the four lists
// share one heading and one strip of links, and each page keeps its section and its query through a renamed organisation.
//
// prerender, not renderToStaticMarkup: the pages and the layout are async server components. Sport: not applicable.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToReadableStream } from "react-dom/server";
import { prerender } from "react-dom/static";
import type { ReactNode } from "react";

const m = vi.hoisted(() => ({ requireOrgPage: vi.fn(), getUserOrgs: vi.fn(), orgBySlug: vi.fn(), waiting: vi.fn(), pathname: "" }));
vi.mock("@/server/page-auth", () => ({ requireOrgPage: m.requireOrgPage }));
vi.mock("@/lib/auth", () => ({ getCurrentUser: async () => ({ id: "u-1" }), getUserOrgs: m.getUserOrgs }));
vi.mock("@/server/slug-resolve", () => ({ orgBySlug: m.orgBySlug }));
vi.mock("@/lib/entitlements", () => ({ hasFeature: async () => true, orgPlanKey: async () => "pro" }));
vi.mock("@/lib/resolve-locale", () => ({ resolveLocale: async () => "en" }));
vi.mock("next/navigation", () => ({
  usePathname: () => m.pathname,
  redirect: (to: string) => {
    throw Object.assign(new Error("NEXT_REDIRECT"), { to });
  },
}));
vi.mock("@/server/usecases/persons", () => ({ listPersonsForConsole: async () => ({ items: [], total: 0, page: 1, pages: 1 }) }));
vi.mock("@/server/usecases/person-duplicates", () => ({ waitingDuplicates: m.waiting, inWaitingPairs: async () => [] }));
vi.mock("@/server/usecases/clubs", () => ({ listClubs: async () => [] }));
vi.mock("@/server/usecases/clubs-teams-list", () => ({
  listClubsForConsole: async () => ({ items: [], total: 0, page: 1, pages: 1 }),
  clubsAndTeamsTotals: async () => ({ clubs: 0, teams: 0, unattached: 0 }),
}));
vi.mock("@/server/usecases/officials-console", () => ({
  listOfficialsPage: async () => ({ items: [], total: 0, page: 1, pages: 1 }),
  listOfficialRolesInUse: async () => [],
  officialsUpNext: async () => new Map(),
}));
vi.mock("@/server/usecases/venues", () => ({ listVenues: async () => [] }));
// Client islands → identifiable markers.
vi.mock("@/components/v2/persons-panel", () => ({ PersonsPanel: () => <div data-testid="players-panel" /> }));
vi.mock("@/components/v2/clubs-teams-list", () => ({ ClubsTeamsList: () => <div data-testid="clubs-panel" /> }));
vi.mock("@/components/v2/officials-directory-panel", () => ({ OfficialsDirectoryPanel: () => <div data-testid="officials-panel" /> }));
vi.mock("@/components/v2/venues-panel", () => ({ VenuesPanel: () => <div data-testid="venues-panel" /> }));
vi.mock("@/components/ui/tip", () => ({ Tip: () => null }));

import { DuplicatesBar, DuplicatesLink, PlayerRecord } from "@/components/v2/waiting-duplicates";
import DirectoryPage from "../page";
import ListsLayout from "../(lists)/layout";
import PlayersLayout from "../(lists)/players/layout";
import PlayersPage from "../(lists)/players/page";
import ClubsPage from "../(lists)/clubs/page";
import OfficialsPage from "../(lists)/officials/page";
import VenuesPage from "../(lists)/venues/page";

type Query = Record<string, string | string[]>;
const propsFor = (query: Query) => ({ params: Promise.resolve({ orgSlug: "riverside" }), searchParams: Promise.resolve(query) });
const html = async (node: ReactNode) => new Response((await prerender(node)).prelude).text();

/** The sections in the order the strip shows them: the owner's list, not read back from the code. */
const SECTIONS = [
  ["players", "Players", PlayersPage],
  ["clubs", "Clubs &amp; Teams", ClubsPage],
  ["officials", "Officials", OfficialsPage],
  ["venues", "Venues", VenuesPage],
] as const;

const NOBODY_WAITS = { pairs: 0, sameDob: false };
const ORG = { id: "org-1", name: "Riverside CC", slug: "riverside", role: "owner" };
beforeEach(() => {
  m.requireOrgPage.mockReset().mockResolvedValue({ auth: { orgId: "org-1" }, org: ORG, canEdit: true });
  m.getUserOrgs.mockReset().mockResolvedValue([ORG]);
  m.orgBySlug.mockReset().mockResolvedValue({ id: "org-1", name: "Riverside CC", slug: "riverside" });
  m.waiting.mockReset().mockResolvedValue(NOBODY_WAITS);
  m.pathname = "/o/riverside/directory/players";
});

describe("/directory", () => {
  const goesTo = (query: Query) => DirectoryPage(propsFor(query)).then(() => "nowhere", (e: { to: string }) => e.to);

  it("an old tab address opens that section with the rest of its query, and anything else opens Players", async () => {
    const table: [Query, string][] = [
      [{}, "/players"],
      [{ tab: "players", q: "ann", page: "2" }, "/players?q=ann&page=2"],
      [{ tab: "clubs" }, "/clubs"],
      [{ tab: "officials" }, "/officials"],
      [{ tab: "venues", from: "a&b", x: ["1", "2"] }, "/venues?from=a%26b&x=1&x=2"],
      [{ q: "ann" }, "/players?q=ann"],
      [{ tab: "streaming" }, "/players"],
      [{ tab: ["venues", "clubs"] }, "/players"],
    ];
    for (const [query, want] of table) expect(await goesTo(query), JSON.stringify(query)).toBe(`/o/riverside/directory${want}`);
    expect(table).toHaveLength(8);
  });

  it("a renamed organisation keeps the old address whole, so it is read again under the new name", async () => {
    await goesTo({ tab: "venues", x: "1" });
    expect(m.requireOrgPage).toHaveBeenCalledWith("riverside", { tail: "/directory", search: "?tab=venues&x=1" });
  });
});

describe("the four lists", () => {
  it("each shows its own panel, and hands its section and its query to the gate", async () => {
    for (const [section, , Page] of SECTIONS) {
      expect(await html(await Page(propsFor({ q: "ann" }))), section).toContain(`data-testid="${section}-panel"`);
      expect(m.requireOrgPage).toHaveBeenLastCalledWith("riverside", { tail: `/directory/${section}`, search: "?q=ann" });
    }
    expect(m.requireOrgPage).toHaveBeenCalledTimes(4);
  });

  it("the gate's refusal is the page's: nothing of the list is rendered", async () => {
    m.requireOrgPage.mockRejectedValue({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    for (const [section, , Page] of SECTIONS) {
      await expect(Page(propsFor({})), section).rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    }
    expect(SECTIONS).toHaveLength(4);
  });
});

describe("the heading they share", () => {
  const layout = async () => html(await ListsLayout({ children: <p>the list</p>, params: Promise.resolve({ orgSlug: "riverside" }) }));

  it("names the organisation and links the four sections in order, the one on screen marked", async () => {
    for (const [open] of SECTIONS) {
      m.pathname = `/o/riverside/directory/${open}`;
      const page = await layout();
      expect(page).toMatch(/data-testid="directory-org"[^>]*>Riverside CC</);
      expect(page).toContain("<p>the list</p>");
      const strip = page.match(/<nav[^>]*aria-label="Directory sections"[^>]*>([\s\S]*?)<\/nav>/)![1]!;
      const links = [...strip.matchAll(/<a ([^>]*)>([^<]*)<\/a>/g)].map(([, attrs, label]) => ({
        label,
        href: attrs!.match(/href="([^"]*)"/)![1],
        current: attrs!.includes('aria-current="page"'),
      }));
      expect(links, open).toEqual(
        SECTIONS.map(([section, label]) => ({ label, href: `/o/riverside/directory/${section}`, current: section === open })),
      );
    }
    expect(SECTIONS).toHaveLength(4);
  });

  it("leaves everyone the page turns away to the page: no redirect of its own, and the organisation is not named", async () => {
    const turnedAway: [string, () => void][] = [
      ["a stranger", () => m.getUserOrgs.mockResolvedValue([{ ...ORG, id: "org-2", name: "Kettering" }])],
      ["a renamed address", () => m.orgBySlug.mockResolvedValue({ renamedTo: "riverside-park" })],
      ["no such organisation", () => m.orgBySlug.mockResolvedValue(null)],
    ];
    for (const [who, arrange] of turnedAway) {
      arrange();
      expect(await layout(), who).toBe("<p>the list</p>");
    }
    expect(turnedAway).toHaveLength(3);
  });
});

describe("the possible duplicates on the Players list", () => {
  /** The list as the panel draws it, with two of its rows. In an element, as on the page: React sends no
   *  document whose first thing is still being waited for. */
  const list = (inPairs: Promise<string[]>) => (
    <div>
      <DuplicatesBar orgSlug="riverside" />
      <p id="p-1"><PlayerRecord inPairs={inPairs} personId="p-1" record="2 Apr 1990 · Male" /></p>
      <p id="p-2"><PlayerRecord inPairs={inPairs} personId="p-2" record="" /></p>
      <DuplicatesLink orgSlug="riverside" />
    </div>
  );
  const QUIET = "Possible duplicates and past merges";
  const layoutNode = (inPairs = Promise.resolve<string[]>([])) => PlayersLayout({ children: list(inPairs), params: Promise.resolve({ orgSlug: "riverside" }) });
  const layout = async (...marked: string[]) => html(await layoutNode(Promise.resolve(marked)));
  const text = (markup: string | undefined) => markup?.replace(/<[^>]+>/g, "").replace(/\s+/g, " ").trim();
  const seen = (page: string) => ({
    bar: text(page.match(/<p class="min-w-0">[\s\S]*?<\/p>/)?.[0]),
    links: [...page.matchAll(/<a [^>]*href="\/o\/riverside\/directory\/players\/duplicates"[^>]*>[\s\S]*?<\/a>/g)].map(([link]) => text(link)),
    rows: ["p-1", "p-2"].map((id) => text(page.match(new RegExp(`<p id="${id}">([\\s\\S]*?)</p>`))![1])),
  });

  it("says how many pairs wait and why, marks the players in them, and leads there", async () => {
    m.waiting.mockResolvedValue({ pairs: 1234, sameDob: true });
    expect(seen(await layout("p-1"))).toEqual({
      bar: "1,234 possible duplicates. Same name and date of birth.",
      links: ["Review"],
      rows: ["2 Apr 1990 · Male · possible duplicate", "—"],
    });
    m.waiting.mockResolvedValue({ pairs: 1, sameDob: false });
    expect(seen(await layout("p-2")), "a pair without the dates does not claim them").toEqual({
      bar: "1 possible duplicate. Same name.",
      links: ["Review"],
      rows: ["2 Apr 1990 · Male", "possible duplicate"],
    });
    expect(m.waiting).toHaveBeenLastCalledWith(expect.objectContaining({ orgId: "org-1" }));
  });

  it("with none waiting, and when the read failed, the list is whole and a quiet link leads there", async () => {
    const plain = { bar: undefined, links: [QUIET], rows: ["2 Apr 1990 · Male", "—"] };
    expect(seen(await layout())).toEqual(plain);
    m.waiting.mockRejectedValue(new Error("statement timeout"));
    expect(seen(await layout())).toEqual(plain);
  });

  it("the list does not wait for them", async () => {
    let answer: (waiting: object) => void = () => {};
    m.waiting.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    let mark: (ids: string[]) => void = () => {};
    const inPairs = new Promise<string[]>((resolve) => (mark = resolve));
    const stream = (await renderToReadableStream(await layoutNode(inPairs))).getReader();
    const first = new TextDecoder().decode((await stream.read()).value);
    expect(seen(first)).toMatchObject({ bar: undefined, links: [QUIET] });
    expect(first).toContain("2 Apr 1990 · Male");
    answer({ pairs: 3, sameDob: true });
    mark(["p-1"]);
    let rest = "";
    for (let part = await stream.read(); !part.done; part = await stream.read()) rest += new TextDecoder().decode(part.value);
    expect(text(rest)).toContain("3 possible duplicates. Same name and date of birth.");
    expect(rest).toContain("possible duplicate</span>");
  });

  it("reads nothing for somebody the page turns away", async () => {
    m.getUserOrgs.mockResolvedValue([{ ...ORG, id: "org-2" }]);
    await layout();
    expect(m.waiting).not.toHaveBeenCalled();
  });
});
