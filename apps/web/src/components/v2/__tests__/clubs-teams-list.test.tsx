// The Clubs & Teams list: its heading, its rows, what an empty list says, the pager's links, adding a team and putting one in a club. Rendered through
// the real panel; hrefs are typed out here, not built with the panel's own builder. Sport: not applicable.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { Modal } from "@/components/modal";
import { ClubsTeamsList, type ClubListItem, type TeamListItem } from "@/components/v2/clubs-teams-list";
import { ListHeader, type ListHeaderAction } from "@/components/v2/list-header";
import { ApiV1Error } from "@/lib/client-v1";
import type { ClubsQuery } from "@/lib/clubs-list";
import { LIST_PER_PAGE } from "@/lib/paged-list";
import en from "@/dictionaries/en/ui.json";

const api = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: api }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const BASE = "/o/riverside/directory/clubs";
const [PER, MORE, MOST] = LIST_PER_PAGE;
const RIVERSIDE: ClubListItem = { id: "c-1", name: "Riverside FC", short_name: "RIV", logo_path: null, team_count: 3, member_count: 1041, contact: "Sam Lee" };
const NORTHSIDE: ClubListItem = { id: "c-2", name: "Northside", short_name: null, logo_path: "n.png", team_count: 1, member_count: 0, contact: null };
const U12: TeamListItem = { id: "t-1", name: "Riverside U12", short_name: "U12", club: { id: "c-1", name: "Riverside FC" }, logo_path: null, squad_count: 8 };
const CASUALS: TeamListItem = { id: "t-2", name: "Sunday Casuals", short_name: null, club: null, logo_path: null, squad_count: 0 };

interface Shown {
  clubs?: ClubListItem[]; teams?: TeamListItem[]; canEdit?: boolean; query?: Partial<ClubsQuery>; total?: number; pages?: number; totals?: { clubs: number; teams: number; unattached: number };
}
const NOTHING_YET = { clubs: 0, teams: 0, unattached: 0 };
const propsFor = ({ clubs = [], teams = [], canEdit = true, query, total, pages = 1, totals = { clubs: 38, teams: 1112, unattached: 4 } }: Shown) => ({
  clubs,
  teams,
  joinable: [{ id: "c-1", name: "Riverside FC" }, { id: "c-2", name: "Northside" }],
  storageBase: "https://store.test",
  canEdit,
  viewerPlan: "community" as const,
  list: {
    orgSlug: "riverside",
    query: { q: "", show: "clubs", page: 1, per: PER, ...query } as ClubsQuery,
    total: total ?? clubs.length + teams.length,
    pages,
    totals,
  },
});
const render = (shown: Shown) =>
  renderToStaticMarkup(<DictProvider dict={en as never} locale="en"><ClubsTeamsList {...propsFor(shown)} /></DictProvider>).replaceAll("<!-- -->", "");
/** The table's cells, a row at a time, their text with a bar where an element ends. */
const cellsOf = (html: string) =>
  [...html.matchAll(/<tr[ >][\s\S]*?<\/tr>/g)].map(([row]) =>
    [...row.matchAll(/<t[hd][ >][\s\S]*?<\/t[hd]>/g)].map(([cell]) => cell.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|").replace(/^\||\|$/g, "")));
const linksOf = (html: string) =>
  [...html.matchAll(/<a ([^>]*)>([\s\S]*?)<\/a>/g)].map(([, attrs, body]) => [
    attrs!.match(/aria-label="([^"]*)"/)?.[1] ?? body!.replace(/<[^>]+>/g, ""),
    attrs!.match(/href="([^"]*)"/)![1]!.replaceAll("&amp;", "&"),
  ]);
const textIn = (html: string) => html.replace(/<[^>]+>/g, " ").replaceAll("&quot;", '"').replaceAll("&amp;", "&");

describe("the heading", () => {
  const header = (html: string) => html.slice(html.indexOf('data-testid="list-header"'), html.indexOf("<nav"));
  it("totals the clubs and the teams, whichever list is on screen, and gives an editor the import page and both pop-ups", () => {
    for (const show of ["clubs", "teams", "unattached"] as const) {
      const html = header(render({ query: { show, page: 2 }, total: 4 }));
      expect(html, show).toMatch(/<h2[^>]*>Clubs &amp; Teams<\/h2><p role="status"[^>]*>38 clubs with 1,112 teams<\/p>/);
      expect(linksOf(html)).toEqual([["Import", "/import"]]);
      expect([...html.matchAll(/<button[^>]*>([^<]*)</g)].map(([, name]) => name)).toEqual(["New team", "New club"]);
    }
    expect(textIn(header(render({ totals: { clubs: 1, teams: 1, unattached: 0 } })))).toContain("1 club with 1 team");
  });

  it("a search says what it found, which is read out", () => {
    const said = ([["clubs", 1], ["teams", 1240], ["unattached", 0]] as const).map(([show, total]) =>
      header(render({ query: { show, q: "river" }, total })).match(/role="status"[^>]*>([^<]*)</)![1]);
    expect(said).toEqual(["1 club", "1,240 teams", "0 teams"]);
  });
});

describe("the rows", () => {
  it("a club: its page, its teams, its members and its contact, the same for an editor and a viewer", () => {
    const html = render({ clubs: [RIVERSIDE, NORTHSIDE] });
    expect(cellsOf(html)).toEqual([
      ["Club", "Short name", "Teams", "Members", "Contact"],
      // On a phone the first cell is the whole row: the teams and the contact stand under the name.
      ["RF|Riverside FC|3 teams · Sam Lee", "RIV", "3", "1,041", "Sam Lee"],
      ["Northside|1 team", "—", "1", "0", "—"],
    ]);
    expect(linksOf(html)).toEqual(expect.arrayContaining([["Riverside FC", `${BASE}/c-1`], ["Northside", `${BASE}/c-2`]]));
    expect(html).toContain('src="https://store.test/n.png"');
    expect(cellsOf(render({ clubs: [RIVERSIDE, NORTHSIDE], canEdit: false }))).toEqual(cellsOf(html));
  });

  it("a team: its page, its club with the way there, or that it has none and, for an editor, the clubs it can join", () => {
    const html = render({ teams: [U12, CASUALS], query: { show: "teams" } });
    expect(cellsOf(html)).toEqual([
      ["Team", "Club", "Players"],
      ["RU|Riverside U12| (U12)", "Riverside FC", "8|8 players"],
      ["SC|Sunday Casuals", "standalone|Add to club…|Riverside FC|Northside", "0|0 players"],
    ]);
    const teamLinks = [["Riverside U12 (U12)", "/o/riverside/directory/teams/t-1"], ["Sunday Casuals", "/o/riverside/directory/teams/t-2"]];
    expect(linksOf(html)).toEqual(expect.arrayContaining([...teamLinks, ["Riverside FC", `${BASE}/c-1?tab=teams`]]));
    expect(linksOf(render({ teams: [U12, CASUALS], query: { show: "teams" }, canEdit: false })), "a viewer opens them too").toEqual(expect.arrayContaining(teamLinks));
    expect(html.match(/<select/g), "a team in a club is not offered another").toHaveLength(1);
    expect(cellsOf(render({ teams: [CASUALS], query: { show: "unattached" }, canEdit: false }))[1]).toEqual(["SC|Sunday Casuals", "standalone", "0|0 players"]);
  });

  it("a team on a phone: its club, or that it has none, and its players are lines of their own, under its name", () => {
    const html = render({ teams: [U12, CASUALS], query: { show: "teams" } });
    const rows = [...html.matchAll(/<tr[ >][\s\S]*?<\/tr>/g)].slice(1).map(([row]) => [...row.matchAll(/<td class="([^"]*)"/g)].map(([, cls]) => cls!.split(" ")));
    expect(rows).toHaveLength(2);
    for (const [name, club, players] of rows) {
      for (const cell of [name, club, players]) expect(cell).toContain("max-md:block");
      // Past the 32px badge and its 10px gap.
      for (const cell of [club, players]) expect(cell).toContain("max-md:pl-[2.625rem]");
    }
  });

  it("is drawn once, whatever the width, and everything to press is 44px", () => {
    const html = render({ clubs: [RIVERSIDE], teams: [] }) + render({ teams: [U12, CASUALS], query: { show: "teams" } });
    expect(html.match(/Riverside U12/g)).toHaveLength(1);
    const pressed = [...html.matchAll(/<(?:a|button|select|input) [^>]*class="([^"]*)"/g)].map(([tag, cls]) => [tag, cls!.split(/\s+/)] as const);
    for (const [tag, cls] of pressed) expect(cls.some((c) => ["min-h-11", "h-11", "min-h-[44px]"].includes(c)), tag).toBe(true);
    expect(pressed.length).toBeGreaterThan(12);
    // The club's name reaches over the line below it, which is drawn later and would take the press.
    const club = [...html.matchAll(/<a ([^>]*)>/g)].map(([, attrs]) => attrs!).find((attrs) => attrs.includes(`href="${BASE}/c-1"`));
    expect(club).toMatch(/class="[^"]* max-md:relative /);
  });
});

describe("an empty list says which one is empty", () => {
  it("nothing at all yet: the invitation, and nothing to search", () => {
    const html = render({ totals: NOTHING_YET });
    expect(textIn(html)).toContain(en["clubs.list.invite"]);
    expect(html).not.toContain('role="search"');
    expect(render({ clubs: [RIVERSIDE] }), "the pair: one club brings the search").toContain('role="search"');
  });

  it("no clubs, no teams, none without a club: its own words, with the other lists still there", () => {
    const said = (["clubs", "teams", "unattached"] as const).map((show) => {
      const html = render({ query: { show } });
      expect(linksOf(html).filter(([name]) => /^(Clubs 38|Teams 1,112|Teams without a club 4)$/.test(name!)), show).toHaveLength(3);
      expect(html).not.toContain(en["clubs.list.invite"]);
      return textIn(html).match(/No [^.]*\./)?.[0];
    });
    expect(said).toEqual(["No clubs yet, but there are teams.", "No teams yet.", "No teams without a club."]);
  });

  it("teams but no club: the first view says so and leads to them, at the page size in force", () => {
    const pointer = ["Show the teams", `${BASE}?show=teams&per=${MORE}`];
    expect(linksOf(render({ query: { per: MORE } }))).toContainEqual(pointer);
    for (const other of [{ query: { per: MORE, q: "zz" } }, { query: { per: MORE, show: "unattached" } }, { query: { per: MORE }, totals: NOTHING_YET }] as Shown[])
      expect(linksOf(render(other)).map(([name]) => name), JSON.stringify(other)).not.toContain("Show the teams");
  });

  it("no match: names the search and the list, and clears it in the same list", () => {
    const said = (["clubs", "teams", "unattached"] as const).map((show) => {
      const html = render({ query: { show, q: "zz", page: 1, per: MORE } });
      expect(linksOf(html)).toContainEqual(["Clear search", `${BASE}?${show === "clubs" ? "" : `show=${show}&`}per=${MORE}`]);
      return textIn(html).match(/No [^"]*"zz"/)?.[0];
    });
    expect(said).toEqual(['No clubs match "zz"', 'No teams match "zz"', 'No teams without a club match "zz"']);
  });
});

describe("the pager", () => {
  it("keeps the list and the search, and names what it pages", () => {
    const html = render({ teams: [U12], query: { show: "teams", q: "river", page: 2 }, total: 60, pages: 3 });
    const pager = html.match(/<nav[^>]*data-testid="list-pager"[\s\S]*?<\/nav>/)![0];
    expect(pager).toContain('aria-label="Pages of teams"');
    expect(textIn(pager)).toContain(`${PER + 1}–${2 * PER} of 60`);
    const kept = `${BASE}?q=river&show=teams`;
    expect(linksOf(pager)).toEqual([
      ["Previous page", kept],
      ["Page 1", kept],
      ["Page 2", `${kept}&page=2`],
      ["Page 3", `${kept}&page=3`],
      ["Next page", `${kept}&page=3`],
      [`${PER} per page`, kept],
      [`${MORE} per page`, `${kept}&per=${MORE}`],
      [`${MOST} per page`, `${kept}&per=${MOST}`],
    ]);
    expect(render({ clubs: [RIVERSIDE], total: 60, pages: 3 })).toContain('aria-label="Pages of clubs"');
  });
});

/** The panel with its state, driven without a DOM. */
function drive(shown: Shown) {
  /** For every pop-up that closed: were New team and New club off in the render that took it away? A dialog gives the focus back right then. */
  const closedOver: boolean[] = [];
  let open = false;
  const island = renderIsland((props: Parameters<typeof ClubsTeamsList>[0]) => {
    const drawn = ClubsTeamsList(props);
    const els = walk(drawn);
    const isOpen = els.some((el) => el.type === Modal);
    const offered = propsOf(els.find((el) => el.type === ListHeader)!).actions as ListHeaderAction[];
    if (open && !isOpen) closedOver.push(offered.some((action) => "onSelect" in action && !!action.disabled));
    open = isOpen;
    return drawn;
  }, propsFor(shown));
  const all = () => island.tree().map((el) => ({ el, props: propsOf(el), text: textOf(el) }));
  const actions = () => propsOf(island.tree().find((el) => el.type === ListHeader)!).actions as ListHeaderAction[];
  const dialog = () => island.tree().find((el) => el.type === Modal);
  const inside = () => walk(dialog()!).map((el) => ({ el, props: propsOf(el), text: textOf(el) }));
  return {
    actions,
    closedOver,
    press: (name: string) => (actions().find((action) => action.label === name) as { onSelect: () => void }).onSelect(),
    dialog: () => {
      const el = dialog();
      return el && { title: propsOf(el).title, text: inside().map(({ text }) => text).join("\n"), typed: inside().find(({ props }) => props.autoFocus)!.props.value };
    },
    close: () => (propsOf(dialog()!).onClose as () => void)(),
    create: async (name: string) => {
      (inside().find(({ props }) => props.autoFocus)!.props.onChange as (e: unknown) => void)({ target: { value: name } });
      await (inside().find(({ props }) => props.onSubmit)!.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault: () => {} });
    },
    join: (clubId: string) => (all().find(({ el }) => el.type === "select")!.props.onChange as (e: unknown) => void)({ target: { value: clubId } }),
    added: () => {
      const line = island.tree().find((el) => propsOf(el)["data-testid"] === "team-added");
      return line && [textOf(line), propsOf(walk(line).find((el) => "href" in propsOf(el))!).href];
    },
    /** What a bigger plan would allow: in the pop-up, and anywhere. */
    paywall: () => [dialog() ? inside() : [], all()].map((found) => found.filter(({ props }) => "feature" in props).map(({ props }) => props.feature)),
  };
}

describe("adding a club or a team, and putting a team in a club", () => {
  beforeEach(() => {
    router.refresh.mockReset();
    router.push.mockReset();
    api.mockReset().mockResolvedValue({ id: "new-1" });
  });

  it("a new club opens its page; the pop-up says what a club is for", async () => {
    const panel = drive({ clubs: [RIVERSIDE] });
    expect(panel.dialog(), "closed until it is asked for").toBeUndefined();
    panel.press("New club");
    expect(panel.dialog()!.title).toBe("New club");
    expect(panel.dialog()!.text).toContain(en["directory.clubs.desc"]);
    await panel.create(" Harbour ");
    expect(api.mock.calls).toEqual([["/api/v1/clubs", { method: "POST", json: { name: "Harbour" } }]]);
    expect(router.push.mock.calls).toEqual([[`${BASE}/new-1`]]);
    expect(panel.dialog()).toBeUndefined();
  });

  it("a new team is not in a list of clubs, so a line says it was added and leads to it", async () => {
    const panel = drive({ clubs: [RIVERSIDE] });
    panel.press("New team");
    await panel.create("Harbour & Co");
    expect(api.mock.calls).toEqual([["/api/v1/teams", { method: "POST", json: { name: "Harbour & Co" } }]]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(panel.dialog()).toBeUndefined();
    const [text, href] = panel.added()!;
    expect(text).toContain("Harbour & Co was added to Teams without a club.");
    expect(href, "a list the team is in with or without a club").toBe(`${BASE}?q=Harbour+%26+Co&show=teams`);
    panel.press("New team");
    expect(panel.added(), "the next one starts clean").toBeUndefined();
  });

  it("a refusal stays in the pop-up with what was typed, and goes with it", async () => {
    api.mockRejectedValueOnce(new ApiV1Error("A club has that name", 409, "CONFLICT", {}));
    const panel = drive({ clubs: [RIVERSIDE] });
    panel.press("New club");
    await panel.create("Riverside FC");
    expect(panel.dialog()).toMatchObject({ typed: "Riverside FC", text: expect.stringContaining("A club has that name") });
    expect(router.push).not.toHaveBeenCalled();
    panel.close();
    expect(panel.dialog()).toBeUndefined();
    panel.press("New team");
    expect(panel.dialog()).toMatchObject({ title: "New team", typed: "", text: expect.not.stringContaining("A club has that name") });
  });

  it("over the plan's limit: the upgrade message for that limit, and nothing is said to be added", async () => {
    api.mockRejectedValueOnce(new ApiV1Error("limit", 402, "PAYMENT_REQUIRED", { feature_key: "teams.max" }));
    const panel = drive({ teams: [CASUALS], query: { show: "teams" } });
    panel.press("New team");
    await panel.create("One Too Many");
    expect(panel.paywall(), "in the pop-up, and not behind it as well").toEqual([["teams.max"], ["teams.max"]]);
    expect(panel.added()).toBeUndefined();
    expect(router.refresh).not.toHaveBeenCalled();
    panel.close();
    expect(panel.paywall(), "a limit on teams says nothing about the list").toEqual([[], []]);
  });

  it("a team without a club joins one from its row", async () => {
    const panel = drive({ teams: [CASUALS], query: { show: "unattached" } });
    panel.join("c-2");
    await vi.waitFor(() => expect(router.refresh).toHaveBeenCalledTimes(1));
    expect(api.mock.calls).toEqual([["/api/v1/teams/t-2", { method: "PATCH", json: { club_id: "c-2" } }]]);
  });

  it("the line about a new team goes when that team is put in a club, and stays when another one is", async () => {
    for (const [id, stays] of [["t-2", false], ["t-9", true]] as const) {
      router.refresh.mockReset();
      api.mockReset().mockResolvedValueOnce({ id }).mockResolvedValue({});
      const panel = drive({ teams: [CASUALS], query: { show: "teams" } });
      panel.press("New team");
      await panel.create("Sunday Casuals");
      expect(panel.added()).toBeDefined();
      panel.join("c-1");
      await vi.waitFor(() => expect(router.refresh, "after the team, and after the club").toHaveBeenCalledTimes(2));
      expect(panel.added() !== undefined, id).toBe(stays);
    }
  });

  it("while something is on its way, neither pop-up opens; once it is there, both do", async () => {
    let arrive!: (team: object) => void;
    api.mockReset().mockReturnValue(new Promise((done) => (arrive = done)));
    const panel = drive({ teams: [CASUALS], query: { show: "unattached" } });
    const off = () => panel.actions().map((action) => "onSelect" in action && !!action.disabled);
    expect(off()).toEqual([false, false, false]);
    panel.join("c-2");
    expect(off(), "Import is a link").toEqual([false, true, true]);
    arrive({});
    await vi.waitFor(() => expect(off()).toEqual([false, false, false]));
  });

  it("the pop-up closes onto a button that can take the focus back", async () => {
    const panel = drive({ clubs: [RIVERSIDE] });
    for (const name of ["New club", "New team"]) {
      panel.press(name);
      await panel.create("Harbour");
    }
    expect(panel.closedOver).toEqual([false, false]);
  });

  it("a viewer has nothing to add", () => {
    const names = (canEdit: boolean) => drive({ clubs: [RIVERSIDE], canEdit }).actions().map((action) => action.label);
    expect([names(true), names(false)]).toEqual([["Import", "New team", "New club"], []]);
  });
});

// The create flow is an in-app pop-up, never a native window.prompt/alert (precedent: fixture-console-no-native-prompt.test.ts).
describe("clubs-teams-list: no native browser dialogs", () => {
  it("never calls window.prompt/confirm or bare alert", () => {
    const source = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../clubs-teams-list.tsx"), "utf8");
    expect(source).toContain("onSubmit={submitCreate}");
    expect(source).not.toMatch(/window\.(prompt|confirm|alert)\(/);
    expect(source).not.toMatch(/(?<![.\w])(prompt|alert)\(/);
  });
});
