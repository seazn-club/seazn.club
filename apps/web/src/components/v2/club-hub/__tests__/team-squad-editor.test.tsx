// The squad editor on the team page: finding people through the server's search, and when there is something to save. Driven through the
// real component with only the API stood in for. Sport: not applicable, a squad belongs to no sport.
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import en from "@/dictionaries/en/ui.json";
import { ApiV1Error } from "@/lib/client-v1";
import { scrubScoreUrl } from "@/lib/scrub-score-url";
import { TeamSquadEditor, TeamSquadPanel, type SquadMember } from "../team-squad-editor";

const api = vi.hoisted(() => vi.fn());
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("@/lib/client-v1", async (original) => ({ ...(await original<typeof import("@/lib/client-v1")>()), apiV1: api }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const ORG = "0b8f6a52-0000-4000-8000-000000000001";
const member = (id: string, full_name: string, more: Partial<SquadMember> = {}): SquadMember => ({
  person_id: id, full_name, squad_number: null, default_position_key: null, is_captain: false, roles: [], ...more,
});
const hit = (id: string, full_name: string) => ({ id, full_name });

/** What each search answers, by its text. A promise is waited for; anything not listed finds nobody. */
let answers: Record<string, unknown>;
const searches = () => api.mock.calls.map(([url]) => String(url)).filter((url) => url.includes("/persons/search"));

function drive(initial: SquadMember[]) {
  const island = renderIsland(TeamSquadEditor, { teamId: "t-1", orgId: ORG, initial, viewerPlan: "community" as const });
  const all = () => island.tree().map((el) => ({ el, props: propsOf(el), text: textOf(el).replace(/\s+/g, " ").trim() }));
  const button = (name: RegExp) => all().find(({ el, text }) => el.type === "button" && name.test(text));
  const field = () => all().find(({ el, props }) => el.type === "input" && props.type === "search")!;
  return {
    text: () => island.text().replace(/\s+/g, " "),
    buttons: () => all().filter(({ el }) => el.type === "button").map(({ text }) => text),
    typeOnly: (text: string) => (field().props.onChange as (e: unknown) => void)({ target: { value: text } }),
    async type(text: string) {
      this.typeOnly(text);
      await vi.advanceTimersByTimeAsync(1000);
    },
    /** As a browser does it: a button that is switched off does nothing. */
    press: async (name: RegExp) => {
      const { props } = button(name)!;
      if (props.disabled !== true) await (props.onClick as () => unknown)();
      await vi.advanceTimersByTimeAsync(0);
    },
    searchText: () => field().props.value,
    /** Every control that is switched on, by its words or its type. */
    usable: () => all().filter(({ el, props }) => (el.type === "button" || el.type === "input") && props.disabled !== true).map(({ props, text }) => text || String(props.type)),
    captain: (i: number, on: boolean) =>
      (all().filter(({ props }) => props.type === "checkbox")[i]!.props.onChange as (e: unknown) => void)({ target: { checked: on } }),
    canSave: () => button(/^Save squad$/)!.props.disabled !== true,
    alert: () => all().find(({ props }) => props.role === "alert")?.text,
    paywall: () => all().find(({ props }) => "feature" in props)?.props.feature,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  answers = {};
  router.refresh.mockReset();
  api.mockReset().mockImplementation(async (url: string, options?: { method?: string; json?: { members?: SquadMember[]; full_name?: string } }) => {
    if (options?.method === "PUT") return { members: options.json!.members!.map((m) => ({ ...m, full_name: `saved ${m.person_id}` })), eligibility_warnings: [] };
    if (options?.method === "POST") return { id: "p-new", full_name: options.json!.full_name };
    const found = await answers[new URL(url, "https://test.local").searchParams.get("q")!];
    if (found instanceof Error) throw found;
    return found ?? [];
  });
});
afterEach(() => vi.useRealTimers());

describe("finding a player", () => {
  it("asks the team's organisation once the typing pauses, and reads nobody before that", async () => {
    const squad = drive([]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(api, "nothing is asked for").not.toHaveBeenCalled();
    answers["zoë & co"] = [hit("p-1", "Zoë & Co")];
    for (const text of ["z", "zo", "zoë & co"]) squad.typeOnly(text);
    expect(searches(), "still typing").toEqual([]);
    expect(squad.text()).toContain("Searching…");
    await vi.advanceTimersByTimeAsync(1000);
    expect(searches()).toEqual([`/api/v1/orgs/${ORG}/persons/search?q=zo%C3%AB+%26+co`]);
    expect(squad.buttons()).toEqual(["+ Zoë & Co", "Save squad"]);
  });

  it("writes the text the way the analytics address filter reads it, an apostrophe too", async () => {
    const squad = drive([]);
    await squad.type("Niamh O'Brien");
    expect(searches().map(scrubScoreUrl)).toEqual([`/api/v1/orgs/${ORG}/persons/search?q=[search]`]);
  });

  it("an answer that a newer search overtook is not shown", async () => {
    let late!: (found: unknown) => void;
    answers.sam = new Promise((resolve) => (late = resolve));
    answers.samir = [hit("p-2", "Samir Shah")];
    const squad = drive([]);
    await squad.type("sam");
    await squad.type("samir");
    expect(squad.buttons()).toContain("+ Samir Shah");
    late([hit("p-1", "Sam Reed")]);
    await vi.advanceTimersByTimeAsync(0);
    expect(squad.buttons()).toEqual(["+ Samir Shah", "Save squad"]);
  });

  it("adding someone who was found is something to save, and they are not offered again", async () => {
    answers.sam = [hit("p-1", "Sam Reed"), hit("p-2", "Samir Shah")];
    const squad = drive([]);
    await squad.type("sam");
    expect(squad.canSave()).toBe(false);
    await squad.press(/Sam Reed/);
    expect(squad.buttons()).toEqual(["remove", "+ Samir Shah", "Save squad"]);
    await squad.press(/Save squad/);
    expect(api.mock.lastCall).toEqual(["/api/v1/teams/t-1/squad", {
      method: "PUT",
      json: { members: [{ person_id: "p-1", squad_number: null, default_position_key: null, is_captain: false, roles: [] }] },
    }]);
    expect(router.refresh, "the page counts its players again").toHaveBeenCalledTimes(1);
    expect(squad.canSave()).toBe(false);
  });

  it("nobody of that name: they can be added as a new player, and the search starts clean", async () => {
    const squad = drive([]);
    squad.typeOnly(" Nova Lind ");
    expect(squad.buttons(), "not before the server has said that there is nobody").toEqual(["Save squad"]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(squad.text()).toContain("No player found.");
    await squad.press(/as a new player/);
    expect(api.mock.lastCall).toEqual(["/api/v1/persons", { method: "POST", json: { full_name: "Nova Lind" } }]);
    expect(squad.text()).toContain("Nova Lind");
    expect(squad.buttons()).toEqual(["remove", "Save squad"]);
    expect(router.refresh, "nothing of the team is saved yet").not.toHaveBeenCalled();
    // The same name again asks again: the answer from before does not know the new player.
    answers["Nova Lind"] = [hit("p-new", "Nova Lind")];
    await squad.type("Nova Lind");
    expect(squad.text()).toContain("Everyone found is already in this squad.");
  });

  it("someone already in the squad is said to be, and not offered a second time", async () => {
    answers.jose = [hit("p-1", "José Álvarez")];
    const squad = drive([member("p-1", "José Álvarez")]);
    await squad.type("jose");
    expect(squad.text()).toContain("Everyone found is already in this squad.");
    expect(squad.buttons()).toEqual(["remove", "+ Add ‘jose’ as a new player", "Save squad"]);
  });

  it("twenty found, the most the server names, and all in the squad: there may be more to find, so nobody is offered as new", async () => {
    const lees = Array.from({ length: 20 }, (_, i) => hit(`p-${i}`, `Lee ${i}`));
    answers.lee = lees;
    const squad = drive(lees.map((p) => member(p.id, p.full_name)));
    await squad.type("lee");
    expect(squad.text()).toContain("More players match. Type more of the name.");
    expect(squad.buttons().filter((name) => name !== "remove")).toEqual(["Save squad"]);
    // One fewer, and the server has named everybody.
    answers.leeson = lees.slice(0, 19);
    await squad.type("leeson");
    expect(squad.buttons().filter((name) => name !== "remove")).toEqual(["+ Add ‘leeson’ as a new player", "Save squad"]);
  });

  it("a name typed while a new player is being added stays in the box", async () => {
    let created!: (person: unknown) => void;
    const squad = drive([]);
    await squad.type("Nova Lind");
    api.mockImplementationOnce(() => new Promise((resolve) => (created = resolve)));
    await squad.press(/as a new player/);
    expect(squad.usable(), "not a second time").toEqual(["search"]);
    squad.typeOnly("Zoe");
    created({ id: "p-new", full_name: "Nova Lind" });
    await vi.advanceTimersByTimeAsync(0);
    expect(squad.text()).toContain("Nova Lind");
    expect(squad.searchText()).toBe("Zoe");
    // Left alone, the box is emptied for the next one.
    await squad.type("Omar Said");
    await squad.press(/as a new player/);
    expect(squad.searchText()).toBe("");
  });

  it("shows eight and says that there are more", async () => {
    answers.lee = Array.from({ length: 9 }, (_, i) => hit(`p-${i}`, `Lee ${i}`));
    answers.lees = (answers.lee as unknown[]).slice(0, 8);
    const squad = drive([]);
    await squad.type("lee");
    expect(squad.buttons()).toHaveLength(9);
    expect(squad.text()).toContain("More players match.");
    await squad.type("lees");
    expect(squad.buttons()).toHaveLength(9);
    expect(squad.text()).not.toContain("More players match.");
  });

  it("a search that failed says so, offers nobody as new, and can be tried again", async () => {
    answers.sam = new Error("offline");
    const squad = drive([]);
    await squad.type("sam");
    expect(squad.alert()).toBe("The players could not be searched. Try again");
    expect(squad.buttons()).toEqual(["Try again", "Save squad"]);
    answers.sam = [hit("p-1", "Sam Reed")];
    await squad.press(/Try again/);
    await vi.advanceTimersByTimeAsync(1000);
    expect(squad.buttons()).toEqual(["+ Sam Reed", "Save squad"]);
  });
});

describe("what there is to save", () => {
  it("the captain's box alone, ticked or cleared, is a change; one captain at a time", async () => {
    const squad = drive([member("p-1", "Ann Lee", { is_captain: true }), member("p-2", "Sam Reed")]);
    expect(squad.canSave()).toBe(false);
    squad.captain(1, true);
    expect(squad.canSave()).toBe(true);
    await squad.press(/Save squad/);
    const sent = (api.mock.lastCall![1] as { json: { members: SquadMember[] } }).json.members;
    expect(sent.map((m) => [m.person_id, m.is_captain])).toEqual([["p-1", false], ["p-2", true]]);
    squad.captain(1, false);
    expect(squad.canSave()).toBe(true);
  });

  it("while the squad is being saved only the search can be used, so the answer overwrites nothing", async () => {
    answers.sam = [hit("p-2", "Sam Reed")];
    const squad = drive([member("p-1", "Ann Lee")]);
    await squad.type("sam");
    squad.captain(0, true);
    expect(squad.usable(), "the pair: before it, everything can").toEqual(["number", "checkbox", "remove", "search", "+ Sam Reed", "Save squad"]);
    let saved!: () => void;
    api.mockImplementationOnce((_url: string, { json }: { json: { members: SquadMember[] } }) =>
      new Promise((resolve) => (saved = () => resolve({ members: json.members.map((m) => ({ ...m, full_name: "Ann Lee" })), eligibility_warnings: [] }))));
    await squad.press(/Save squad/);
    expect(squad.usable()).toEqual(["search"]);
    await squad.press(/Sam Reed/);
    expect(squad.buttons(), "not added, and still offered").toEqual(["remove", "+ Sam Reed", "Saving…"]);
    saved();
    await vi.advanceTimersByTimeAsync(0);
    expect(squad.canSave()).toBe(false);
    await squad.press(/Sam Reed/);
    expect([squad.canSave(), squad.buttons()], "added now").toEqual([true, ["remove", "remove", "+ Add ‘sam’ as a new player", "Save squad"]]);
  });

  it("a refused save keeps the squad and says why, beside the button; a plan limit shows the way to a bigger plan", async () => {
    const squad = drive([member("p-1", "Ann Lee")]);
    squad.captain(0, true);
    api.mockRejectedValueOnce(new Error("unknown person(s): p-1"));
    await squad.press(/Save squad/);
    expect(squad.alert()).toBe("unknown person(s): p-1");
    expect(squad.canSave()).toBe(true);
    api.mockRejectedValueOnce(new ApiV1Error("limit", 402, "PAYMENT_REQUIRED", { feature_key: "teams.squad_max" }));
    await squad.press(/Save squad/);
    expect([squad.alert(), squad.paywall()]).toEqual([undefined, "teams.squad_max"]);
    expect(router.refresh).not.toHaveBeenCalled();
  });
});

describe("TeamSquadPanel", () => {
  const render = (canEdit: boolean, squad: SquadMember[]) =>
    renderToStaticMarkup(
      <DictProvider dict={en as never} locale="en">
        <TeamSquadPanel teamId="t-1" orgId={ORG} orgSlug="riverside" squad={squad} canEdit={canEdit} viewerPlan="community" />
      </DictProvider>,
    ).replaceAll("<!-- -->", "");
  const SQUAD = [member("p-1", "Ann Lee", { squad_number: 0, is_captain: true }), member("p-2", "Sam Reed")];
  const words = (html: string) => html.replace(/<[^>]+>/g, "|").replace(/\|+/g, "|");

  it("a viewer reads the squad: names that lead to the players, numbers, the captain, and nothing to change", () => {
    const html = render(false, SQUAD);
    expect(words(html)).toBe("|Squad|Ann Lee|No. 0|Captain|Sam Reed|");
    expect([...html.matchAll(/href="([^"]*)"/g)].map(([, href]) => href)).toEqual(["/o/riverside/directory/players/p-1", "/o/riverside/directory/players/p-2"]);
    expect(html).not.toMatch(/<(input|button|select)/);
    expect(words(render(false, []))).toBe("|Squad|No players in this squad yet.|");
  });

  it("an editor presses nothing under 44px", () => {
    const html = render(true, SQUAD);
    const pressed = [...html.matchAll(/<(input|button|label) ([^>]*)>/g)].filter(([, , attrs]) => !/type="checkbox"|\bfor="/.test(attrs!));
    for (const [tag] of pressed) expect(tag).toMatch(/class="[^"]*\bmin-h-11\b/);
    // Two rows of a number, a captain's box and a way out, then the search and Save.
    expect(pressed).toHaveLength(8);
  });
});
