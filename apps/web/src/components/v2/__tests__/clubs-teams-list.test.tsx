// The Clubs & Teams list: its rows, what an empty list says, the pager's links, adding a team and putting one in a club. Rendered through
// the real panel; hrefs are typed out here, not built with the panel's own builder. Sport: not applicable.
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { ReactElement, ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf, walk } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { TeamSquadEditor, TeamSquadPanel } from "@/components/v2/club-hub/team-squad-editor";
import { ClubsTeamsList, type ClubListItem, type TeamListItem } from "@/components/v2/clubs-teams-list";
import { ApiV1Error } from "@/lib/client-v1";
import type { ClubsQuery } from "@/lib/clubs-list";
import en from "@/dictionaries/en/ui.json";

const api = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: api }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const BASE = "/o/riverside/directory/clubs";
const RIVERSIDE: ClubListItem = { id: "c-1", name: "Riverside FC", short_name: "RIV", logo_path: null, team_count: 3, primary_contact: "Sam Lee" };
const NORTHSIDE: ClubListItem = { id: "c-2", name: "Northside", short_name: null, logo_path: "n.png", team_count: 1, primary_contact: null };
const U12: TeamListItem = { id: "t-1", name: "Riverside U12", short_name: "U12", club: { id: "c-1", name: "Riverside FC" }, logo_path: null, squad_count: 8 };
const CASUALS: TeamListItem = { id: "t-2", name: "Sunday Casuals", short_name: null, club: null, logo_path: null, squad_count: 0 };

interface Shown {
  clubs?: ClubListItem[]; teams?: TeamListItem[]; canEdit?: boolean; query?: Partial<ClubsQuery>; total?: number; pages?: number; nothingYet?: boolean;
}
const propsFor = ({ clubs = [], teams = [], canEdit = true, query, total, pages = 1, nothingYet = false }: Shown) => ({
  clubs,
  teams,
  joinable: [{ id: "c-1", name: "Riverside FC" }, { id: "c-2", name: "Northside" }],
  storageBase: "https://store.test",
  canEdit,
  viewerPlan: "community" as const,
  list: {
    orgSlug: "riverside",
    query: { q: "", show: "clubs", page: 1, per: 25, ...query } as ClubsQuery,
    total: total ?? clubs.length + teams.length,
    pages,
    nothingYet,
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

describe("the rows", () => {
  it("a club: its page, its teams and its contact, the same for an editor and a viewer", () => {
    const html = render({ clubs: [RIVERSIDE, NORTHSIDE] });
    expect(cellsOf(html)).toEqual([
      ["Club", "Teams", "Contact"],
      ["R|Riverside FC| (RIV)", "3|3 teams", "Sam Lee"],
      ["Northside", "1|1 team", "—"],
    ]);
    expect(linksOf(html)).toEqual(expect.arrayContaining([["RRiverside FC (RIV)", "/clubs/c-1"], ["Northside", "/clubs/c-2"]]));
    expect(html).toContain('src="https://store.test/n.png"');
    expect(cellsOf(render({ clubs: [RIVERSIDE, NORTHSIDE], canEdit: false }))).toEqual(cellsOf(html));
  });

  it("a team: its club with the way there, or that it has none and, for an editor, the clubs it can join", () => {
    const html = render({ teams: [U12, CASUALS], query: { show: "teams" } });
    expect(cellsOf(html)).toEqual([
      ["Team", "Club", "Players"],
      ["R|Riverside U12| (U12)", "Riverside FC", "8|8 players"],
      ["S|Sunday Casuals", "standalone|Add to club…|Riverside FC|Northside", "0|0 players"],
    ]);
    expect(linksOf(html)).toContainEqual(["Riverside FC", "/clubs/c-1?tab=teams"]);
    expect(html.match(/<select/g), "a team in a club is not offered another").toHaveLength(1);
    expect(cellsOf(render({ teams: [CASUALS], query: { show: "unattached" }, canEdit: false }))[1]).toEqual(["S|Sunday Casuals", "standalone", "0|0 players"]);
  });

  it("is drawn once, whatever the width, and everything to press is 44px", () => {
    const html = render({ clubs: [RIVERSIDE], teams: [] }) + render({ teams: [U12, CASUALS], query: { show: "teams" } });
    expect(html.match(/Riverside U12/g)).toHaveLength(1);
    const pressed = [...html.matchAll(/<(?:a|button|select|input) [^>]*class="([^"]*)"/g)].map(([tag, cls]) => [tag, cls!.split(/\s+/)] as const);
    for (const [tag, cls] of pressed) expect(cls.some((c) => ["min-h-11", "h-11", "min-h-[44px]"].includes(c)), tag).toBe(true);
    expect(pressed.length).toBeGreaterThan(12);
  });
});

describe("an empty list says which one is empty", () => {
  it("nothing at all yet: the invitation, and nothing to search", () => {
    const html = render({ nothingYet: true });
    expect(textIn(html)).toContain(en["clubs.list.invite"]);
    expect(html).not.toContain('role="search"');
    expect(render({ clubs: [RIVERSIDE] }), "the pair: one club brings the search").toContain('role="search"');
  });

  it("no clubs, no teams, none without a club: its own words, with the other lists still there", () => {
    const said = (["clubs", "teams", "unattached"] as const).map((show) => {
      const html = render({ query: { show } });
      expect(linksOf(html).filter(([name]) => /^(Clubs|Teams|Teams without a club)$/.test(name!)), show).toHaveLength(3);
      expect(html).not.toContain(en["clubs.list.invite"]);
      return textIn(html).match(/No [^.]*\./)?.[0];
    });
    expect(said).toEqual(["No clubs yet, but there are teams.", "No teams yet.", "No teams without a club."]);
  });

  it("teams but no club: the first view says so and leads to them, at the page size in force", () => {
    const pointer = ["Show the teams", `${BASE}?show=teams&per=50`];
    expect(linksOf(render({ query: { per: 50 } }))).toContainEqual(pointer);
    for (const other of [{ query: { per: 50, q: "zz" } }, { query: { per: 50, show: "unattached" } }, { query: { per: 50 }, nothingYet: true }] as Shown[])
      expect(linksOf(render(other)).map(([name]) => name), JSON.stringify(other)).not.toContain("Show the teams");
  });

  it("no match: names the search and the list, and clears it in the same list", () => {
    const said = (["clubs", "teams", "unattached"] as const).map((show) => {
      const html = render({ query: { show, q: "zz", page: 1, per: 50 } });
      expect(linksOf(html)).toContainEqual(["Clear search", `${BASE}?${show === "clubs" ? "" : `show=${show}&`}per=50`]);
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
    expect(textIn(pager)).toContain("26–50 of 60");
    const kept = `${BASE}?q=river&show=teams`;
    expect(linksOf(pager)).toEqual([
      ["Previous page", kept],
      ["Page 1", kept],
      ["Page 2", `${kept}&page=2`],
      ["Page 3", `${kept}&page=3`],
      ["Next page", `${kept}&page=3`],
      ["25 per page", kept],
      ["50 per page", `${kept}&per=50`],
      ["100 per page", `${kept}&per=100`],
    ]);
    expect(render({ clubs: [RIVERSIDE], total: 60, pages: 3 })).toContain('aria-label="Pages of clubs"');
  });
});

/** The panel with its state, driven without a DOM. */
function drive(shown: Shown) {
  const island = renderIsland(ClubsTeamsList, propsFor(shown));
  const all = () => island.tree().map((el) => ({ el, props: propsOf(el), text: textOf(el) }));
  const button = (name: string) => all().find(({ el, text }) => el.type === "button" && text.trim() === name);
  return {
    island,
    button,
    press: (name: string) => (button(name)!.props.onClick as () => void)(),
    create: async (name: string) => {
      (all().find(({ props }) => props.autoFocus)!.props.onChange as (e: unknown) => void)({ target: { value: name } });
      await (all().find(({ props }) => props.onSubmit)!.props.onSubmit as (e: unknown) => Promise<void>)({ preventDefault: () => {} });
    },
    form: () => all().find(({ props }) => props.onSubmit),
    join: (clubId: string) => (all().find(({ el }) => el.type === "select")!.props.onChange as (e: unknown) => void)({ target: { value: clubId } }),
    toggle: (name: string) => (all().find(({ el, text, props }) => el.type === "button" && "aria-expanded" in props && text.includes(name))!.props.onClick as () => void)(),
    squads: () => all().filter(({ el }) => el.type === TeamSquadPanel).map(({ props }) => props.teamId),
    added: () => {
      const line = island.tree().find((el) => propsOf(el)["data-testid"] === "team-added");
      return line && [textOf(line), propsOf(walk(line).find((el) => "href" in propsOf(el))!).href];
    },
    paywall: () => all().find(({ props }) => "feature" in props)?.props.feature,
  };
}

describe("adding a club or a team, and putting a team in a club", () => {
  beforeEach(() => {
    router.refresh.mockReset();
    router.push.mockReset();
    api.mockReset().mockResolvedValue({ id: "new-1" });
  });

  it("a new club opens its page", async () => {
    const panel = drive({ clubs: [RIVERSIDE] });
    panel.press("New club");
    await panel.create(" Harbour ");
    expect(api.mock.calls).toEqual([["/api/v1/clubs", { method: "POST", json: { name: "Harbour" } }]]);
    expect(router.push.mock.calls).toEqual([["/clubs/new-1"]]);
  });

  it("a new team is not in a list of clubs, so a line says it was added and leads to it", async () => {
    const panel = drive({ clubs: [RIVERSIDE] });
    panel.press("New team");
    await panel.create("Harbour & Co");
    expect(api.mock.calls).toEqual([["/api/v1/teams", { method: "POST", json: { name: "Harbour & Co" } }]]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
    expect(panel.form(), "the form is closed").toBeUndefined();
    const [text, href] = panel.added()!;
    expect(text).toContain("Harbour & Co was added to Teams without a club.");
    expect(href, "a list the team is in with or without a club").toBe(`${BASE}?q=Harbour+%26+Co&show=teams`);
    panel.press("New team");
    expect(panel.added(), "the next one starts clean").toBeUndefined();
  });

  it("over the plan's limit: the upgrade message for that limit, and nothing is said to be added", async () => {
    api.mockRejectedValueOnce(new ApiV1Error("limit", 402, "PAYMENT_REQUIRED", { feature_key: "teams.max" }));
    const panel = drive({ teams: [CASUALS], query: { show: "teams" } });
    panel.press("New team");
    await panel.create("One Too Many");
    expect(panel.paywall()).toBe("teams.max");
    expect(panel.added()).toBeUndefined();
    expect(router.refresh).not.toHaveBeenCalled();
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

  it("a saved squad brings the row's number up to date", async () => {
    const saved = [{ person_id: "p-1", full_name: "Aisha Okafor", squad_number: null, default_position_key: null, is_captain: false, roles: [] }];
    api.mockImplementation(async (url: string, options?: { method?: string }) =>
      url.startsWith("/api/v1/persons") ? { items: [{ id: "p-1", full_name: "Aisha Okafor" }], nextCursor: null }
      : options?.method === "PUT" ? { members: saved, eligibility_warnings: [] } : { members: [] });
    const list = drive({ teams: [CASUALS], query: { show: "teams" } });
    list.toggle("Sunday Casuals");
    // The real squad panel and its real editor, with the props each is given.
    const inside = <P,>(tree: ReactElement[], type: (props: P) => ReactNode) => renderIsland(type, propsOf(tree.find((el) => el.type === type)!) as P);
    const squad = inside(list.island.tree(), TeamSquadPanel);
    await vi.waitFor(() => expect(propsOf(squad.tree().find((el) => el.type === TeamSquadEditor)!).persons).toHaveLength(1));
    const editor = inside(squad.tree(), TeamSquadEditor);
    const press = (name: string) => (propsOf(editor.tree().find((el) => el.type === "button" && textOf(el).includes(name))!).onClick as () => unknown)();
    press("Aisha Okafor");
    expect(router.refresh, "nothing is saved yet").not.toHaveBeenCalled();
    await press("Save squad");
    expect(api.mock.lastCall).toEqual(["/api/v1/teams/t-2/squad", { method: "PUT", json: { members: [expect.objectContaining({ person_id: "p-1" })] } }]);
    expect(router.refresh).toHaveBeenCalledTimes(1);
  });

  it("a team's name opens its squad in place, one squad at a time", () => {
    const panel = drive({ teams: [U12, CASUALS], query: { show: "teams" } });
    expect(panel.squads()).toEqual([]);
    panel.toggle("Riverside U12");
    expect(panel.squads()).toEqual(["t-1"]);
    panel.toggle("Sunday Casuals");
    expect(panel.squads()).toEqual(["t-2"]);
    panel.toggle("Sunday Casuals");
    expect(panel.squads()).toEqual([]);
  });

  it("a viewer has nothing to add", () => {
    const names = (canEdit: boolean) => ["New club", "New team"].filter((name) => drive({ clubs: [RIVERSIDE], canEdit }).button(name));
    expect([names(true), names(false)]).toEqual([["New club", "New team"], []]);
    expect(linksOf(render({ clubs: [RIVERSIDE], canEdit: false })).some(([, href]) => href === "/import")).toBe(false);
  });
});

// The create flow is an in-app inline form, never a native window.prompt/alert (precedent: fixture-console-no-native-prompt.test.ts).
describe("clubs-teams-list: no native browser dialogs", () => {
  it("never calls window.prompt/confirm or bare alert", () => {
    const source = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "../clubs-teams-list.tsx"), "utf8");
    expect(source).toContain("onSubmit={submitCreate}");
    expect(source).not.toMatch(/window\.(prompt|confirm|alert)\(/);
    expect(source).not.toMatch(/(?<![.\w])(prompt|alert)\(/);
  });
});
