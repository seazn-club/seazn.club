// G5 team add form (owner 2026-12-15, "the same long-list problem the pair form had"): a TEAM picks its players the way a pair
// does, as chips from Players. A search box that says how many players there are, the THREE most recently added players as quick
// picks, a search that reaches everyone (up to five matches), a player another entrant of the division holds greyed with "On
// <team>", and the picked players as removable chips with an "N selected" line. "+ New player" is the same existing panel
// (`NewPlayerDialog`) the individual form uses, with the search text as the name. Unlike a pair a team has MANY members: the only
// limit is the division's squad maximum, when it declares one.
//
// One shape, not a sport sweep: the form is sport-agnostic (it takes an entrant model, never a sport), so the cap cases run on
// a model with and without `maxTeamMembers`, which is the only thing a sport changes here. Driven through the real handlers with
// the hook harness (vitest runs `environment: "node"`: no DOM, so layout is NOT covered here), the create goes through the real
// `createNewPlayer` path with the API mocked at `apiV1`, and the payload is run through the server's own `CreateEntrant` schema.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { NewEntrantFields } from "@/components/v2/entrants-panel";
import { NewPlayerDialog } from "@/components/v2/new-player-dialog";
import { CreateEntrant } from "@/server/api-v1/schemas";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const api = vi.hoisted(() => ({ posts: [] as Record<string, unknown>[], answers: [] as (() => unknown)[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: Record<string, unknown> }) => {
      if (url === "/api/v1/persons" && options?.method === "POST") {
        api.posts.push(options.json!);
        const answer = api.answers.shift();
        if (!answer) throw new Error("no POST /persons answer queued");
        return answer();
      }
      throw new Error(`unexpected apiV1 ${options?.method ?? "GET"} ${url}`);
    }),
  };
});

const EN = en as unknown as Record<string, string>;
const teamModel = (maxTeamMembers: number | null = null): EffectiveEntrantModel => ({
  kinds: ["team"],
  defaultKind: "team",
  squadNumbers: false,
  captain: false,
  maxTeamMembers,
});
const STAMP = "2026-12-01T10:00:00.000Z";
const person = (id: string, full_name: string, created_at = STAMP) => ({ id, full_name, dob: null, gender: null, created_at });
const day = (n: number) => `2026-12-${String(n).padStart(2, "0")}T10:00:00.000Z`;
// Sixteen players whose dates are a permutation of days 1..16 that follows neither the names nor the ids nor the array order:
// "Player 10" is the newest (day 16), then "Player 03" (15), "Player 12" (14), "Player 05" (13), "Player 14" (12)...
const SIXTEEN = Array.from({ length: 16 }, (_, i) => person(`p-${String(i + 1).padStart(2, "0")}`, `Player ${String(i + 1).padStart(2, "0")}`, day(((i * 7) % 16) + 1)));

// The server's `person_id` is a uuid.
const CY_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const DEE_ID = "0b9d3d9e-6b36-4b5a-9e1a-3d2f2f3a4b11";
const AL_ID = "1f0f8a52-3c1d-4e0a-8c6e-5a1b2c3d4e5f";
const EVE_ID = "3f2b8c1e-5d6a-4b7c-9e0f-1a2b3c4d5e6f";
const flush = () => new Promise((r) => setTimeout(r, 0));
const created = (id: string, full_name: string) => () => person(id, full_name);
const bare = (full_name: string) => ({ full_name, dob: null, gender: null, consent: { public_name: false, public_photo: false } });
const heldBy = (id: string, holder: string) => (personId: string) =>
  personId === id ? [{ person_id: id, entrant_id: `e-${holder}`, entrant_name: holder, entrant_kind: "team" }] : [];

afterEach(() => vi.unstubAllGlobals());

function mount(over: Record<string, unknown> = {}) {
  api.posts = [];
  api.answers = [];
  const sent: Record<string, unknown>[] = [];
  const onPersonCreated = vi.fn();
  const props = {
    persons: [person(CY_ID, "Cy Dee"), person(DEE_ID, "Dee Fox"), person(AL_ID, "Al Ray")],
    personsReady: true,
    entrantModel: teamModel(),
    busy: false,
    onSubmit: async (payload: Record<string, unknown>) => {
      sent.push(payload);
      return { id: "e-new" };
    },
    onPersonCreated,
    ...over,
  };
  const island = renderIsland(NewEntrantFields, props as never);
  const find = (match: (el: ReactElement) => boolean) => island.tree().find(match);
  const byTestId = (id: string) => find((el) => propsOf(el)["data-testid"] === id);
  const chips = () => island.tree().filter((el) => el.type === "button" && propsOf(el)["data-person"] !== undefined);
  const ids = () => chips().map((el) => propsOf(el)["data-person"]);
  const chip = (id: string) => chips().find((el) => propsOf(el)["data-person"] === id);
  const tap = (el: ReactElement | undefined) => (propsOf(el!).onClick as () => void)();
  const typeInto = (testId: string, value: string) => (propsOf(byTestId(testId)!).onChange as (e: unknown) => void)({ target: { value } });
  /** The seats, in order, as the organiser reads them: the picked players' names. */
  const seats = () =>
    island
      .tree()
      .filter((el) => /^entrants-add-team-seat-\d+$/.test(String(propsOf(el)["data-testid"])))
      .map((el) => textOf([el]).replace(/×/g, "").trim());
  const panel = () => find((el) => el.type === NewPlayerDialog);
  const panelProps = () => {
    const el = panel();
    if (!el) throw new Error("the New player panel is not open");
    return propsOf(el) as unknown as Parameters<typeof NewPlayerDialog>[0] & { initialName?: string };
  };
  const open = () => tap(byTestId("new-player-open"));
  const create = (name: string, over: Record<string, unknown> = {}) => {
    if (!panel()) open();
    return panelProps().onCreate({ ...bare(name), ...over }, null);
  };
  const note = () => {
    if (panel()) return panelProps().note;
    const el = byTestId("new-player-note");
    return el && textOf([el]) !== "" ? { tone: propsOf(el)["data-tone"], text: textOf([el]) } : null;
  };
  const nameValue = () => propsOf(byTestId("entrants-add-name")!).value;
  const typeName = (value: string) => (propsOf(byTestId("entrants-add-name")!).onChange as (e: unknown) => void)({ target: { value } });
  const add = () => tap(byTestId("entrants-add-submit"));
  return { island, props, sent, onPersonCreated, byTestId, chips, ids, chip, tap, typeInto, seats, panel, panelProps, open, create, note, nameValue, typeName, add };
}

describe("a team picks its players as chips (G5 team form)", () => {
  it("three chips and a player made in the New player panel make a body the server's CreateEntrant accepts: no two-seat limit, the name stays the organiser's", async () => {
    const f = mount();
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "premise: no name, Add is off").toBe(true);
    f.tap(f.chip(CY_ID));
    f.tap(f.chip(DEE_ID));
    f.tap(f.chip(AL_ID));
    api.answers.push(created(EVE_ID, "Eve Stone"));
    await f.create("  Eve Stone  ");
    expect(f.seats(), "four players, in the order they were picked").toEqual(["Cy Dee", "Dee Fox", "Al Ray", "Eve Stone"]);
    expect(api.posts, "created through the Players page's own POST").toEqual([bare("Eve Stone")]);
    expect(f.panel(), "the panel shuts").toBeUndefined();
    expect(f.onPersonCreated, "the panel's Players list learns the player").toHaveBeenCalledWith(person(EVE_ID, "Eve Stone"));
    expect(f.nameValue(), "a team is named by the organiser, never from its players").toBe("");
    f.typeName("The Dee Team");
    f.typeInto("entrants-add-team-search", "zz");
    f.add();
    await flush();
    expect(f.sent).toHaveLength(1);
    const body = f.sent[0]!;
    expect(body).toEqual({
      kind: "team",
      display_name: "The Dee Team",
      seed: null,
      members: [CY_ID, DEE_ID, AL_ID, EVE_ID].map((person_id) => ({ person_id, is_captain: false, roles: [] })),
    });
    const parsed = CreateEntrant.safeParse(body);
    expect(parsed.success, `CreateEntrant accepts it: ${parsed.success ? "" : parsed.error.message}`).toBe(true);
    expect(f.seats(), "the form is empty after an add").toEqual([]);
    expect(propsOf(f.byTestId("entrants-add-team-search")!).value, "and so is the search").toBe("");
  });

  it("a picked player is a removable chip: the X takes them out of the entrant and puts them back among the chips", async () => {
    const f = mount();
    f.tap(f.chip(CY_ID));
    f.tap(f.chip(DEE_ID));
    expect(f.ids(), "premise: the two picked are no longer chips").toEqual([AL_ID]);
    const remove = f.byTestId("entrants-add-team-remove-1")!;
    expect(propsOf(remove)["aria-label"]).toBe(EN["entrants.add.pairRemove"]!.replace("{name}", "Cy Dee"));
    f.tap(remove);
    expect(f.seats()).toEqual(["Dee Fox"]);
    expect(f.ids(), "Cy is a chip again").toContain(CY_ID);
    f.typeName("Reds");
    f.add();
    await flush();
    expect(f.sent[0]!.members, "and is not in the entrant").toEqual([{ person_id: DEE_ID, is_captain: false, roles: [] }]);
  });

  it("says how many are selected, as a line under the chips, and says nothing for none", () => {
    const f = mount();
    expect(f.byTestId("entrants-add-team-selected"), "none picked: no line").toBeUndefined();
    f.tap(f.chip(CY_ID));
    expect(textOf([f.byTestId("entrants-add-team-selected")!])).toBe(EN["entrants.add.selected.one"]!.replace("{count}", "1"));
    f.tap(f.chip(DEE_ID));
    expect(textOf([f.byTestId("entrants-add-team-selected")!])).toBe(EN["entrants.add.selected.other"]!.replace("{count}", "2"));
  });

  it("the division's squad maximum is respected: at the cap the other chips are greyed, a tap seats nobody, and New player is off", () => {
    const f = mount({ persons: SIXTEEN, entrantModel: teamModel(2) });
    f.tap(f.chip("p-10"));
    expect(propsOf(f.byTestId("new-player-open")!).disabled, "one seat left").toBe(false);
    f.tap(f.chip("p-03"));
    const rest = f.chips();
    expect(rest, "premise: three chips remain, the next newest").toHaveLength(3);
    for (const el of rest) expect(propsOf(el).disabled, "the squad is full: the others are greyed").toBe(true);
    expect(propsOf(f.byTestId("new-player-open")!).disabled, "New player is off too").toBe(true);
    f.tap(rest[0]);
    expect(f.seats(), "a tap past the cap seats nobody").toEqual(["Player 10", "Player 03"]);
    // The positive pair: take one off and the chips are live again.
    f.tap(f.byTestId("entrants-add-team-remove-2"));
    expect(f.chips(), "premise: chips are listed").not.toHaveLength(0);
    for (const el of f.chips()) expect(propsOf(el).disabled).toBe(false);
    expect(propsOf(f.byTestId("new-player-open")!).disabled).toBe(false);
  });

  it("a stale New player submit after the squad filled creates nobody", async () => {
    const f = mount({ entrantModel: teamModel(2) });
    f.open();
    const stale = () => f.panelProps().onCreate(bare("Xia Wu"), null);
    f.tap(f.chip(CY_ID));
    f.tap(f.chip(DEE_ID));
    await stale();
    expect(api.posts, "no third player is minted").toEqual([]);
    expect(f.seats()).toEqual(["Cy Dee", "Dee Fox"]);
  });

  it("the panel opens with the search text as the Full name", () => {
    const f = mount();
    f.typeInto("entrants-add-team-search", "  Zoe  ");
    f.open();
    expect(f.panelProps().initialName, "trimmed").toBe("Zoe");
    const g = mount();
    g.open();
    expect(g.panelProps().initialName, "no search: a blank name").toBe("");
  });
});

describe("the team picker lists the three most recently added players, and a search for everyone else", () => {
  it("with sixteen players it lists three, the newest first, whatever the names, ids and array order say", () => {
    const f = mount({ persons: SIXTEEN });
    expect(SIXTEEN, "premise: sixteen players").toHaveLength(16);
    expect(f.ids()).toEqual(["p-10", "p-03", "p-12"]);
    const flipped = SIXTEEN.map((p, i) => ({ ...p, created_at: day(17 - (((i * 7) % 16) + 1)) }));
    expect(mount({ persons: flipped }).ids(), "the same people, their dates reversed").toEqual(["p-01", "p-08", "p-15"]);
  });

  it("a name typed finds players beyond the three: up to five matches from ALL of them, newest first; clearing returns the three", () => {
    const f = mount({ persons: SIXTEEN });
    f.typeInto("entrants-add-team-search", "player 05");
    expect(f.ids(), "Player 05 is not one of the three recent, yet the search reaches it").toEqual(["p-05"]);
    f.typeInto("entrants-add-team-search", "PLAYER 1");
    expect(f.ids(), "seven match: the five newest").toEqual(["p-10", "p-12", "p-14", "p-16", "p-11"]);
    f.typeInto("entrants-add-team-search", "");
    expect(f.ids()).toEqual(["p-10", "p-03", "p-12"]);
    f.typeInto("entrants-add-team-search", "zzz");
    expect(f.ids()).toEqual([]);
    expect(textOf([f.byTestId("entrants-add-team-no-match")!]), "nobody matches: said").toBe(EN["entrants.add.pairNoMatch"]);
  });

  it("a seated player leaves the list and the next newest takes the chip", () => {
    const f = mount({ persons: SIXTEEN });
    f.tap(f.chip("p-10"));
    expect(f.ids()).toEqual(["p-03", "p-12", "p-05"]);
    f.tap(f.chip("p-03"));
    expect(f.ids()).toEqual(["p-12", "p-05", "p-14"]);
    expect(f.seats()).toEqual(["Player 10", "Player 03"]);
  });

  it("the search box says how many players there are, and its accessible name stays the plain label", async () => {
    const f = mount({ persons: SIXTEEN });
    const search = propsOf(f.byTestId("entrants-add-team-search")!);
    expect(search.placeholder).toBe("Search 16 players…");
    expect(search["aria-label"]).toBe(EN["entrants.add.searchPlayers"]);
    expect(propsOf(mount({ persons: [person(CY_ID, "Cy Dee")] }).byTestId("entrants-add-team-search")!).placeholder).toBe("Search 1 player…");
    expect(propsOf(mount({ persons: [] }).byTestId("entrants-add-team-search")!).placeholder, "nobody: never 'Search 0 players…'").toBe(EN["entrants.add.searchPlayers"]);
    const g = mount({ persons: SIXTEEN });
    api.answers.push(created(EVE_ID, "Eve Stone"));
    await g.create("Eve Stone");
    expect(propsOf(g.byTestId("entrants-add-team-search")!).placeholder, "a player made in the panel is one more").toBe("Search 17 players…");
  });

  it("a player made in the New player panel is a player like any other: take them out of the squad and they are the newest chip", async () => {
    const f = mount({ persons: SIXTEEN });
    api.answers.push(() => person(EVE_ID, "Eve Stone", day(20)));
    await f.create("Eve Stone");
    expect(f.seats(), "premise: picked by the create").toEqual(["Eve Stone"]);
    expect(f.ids(), "picked, so not a chip").toEqual(["p-10", "p-03", "p-12"]);
    f.tap(f.byTestId("entrants-add-team-remove-1"));
    expect(f.ids(), "taken out: the newest of all").toEqual([EVE_ID, "p-10", "p-03"]);
    f.typeInto("entrants-add-team-search", "eve");
    expect(f.ids(), "and the search finds them").toEqual([EVE_ID]);
  });
});

describe("a player another entrant holds, in a team form", () => {
  it("is greyed and listed after the free ones, says who holds them, and a tap picks nobody", async () => {
    const held = new Set(["p-10", "p-03"]);
    const f = mount({ persons: SIXTEEN, heldBy: (id: string) => (held.has(id) ? [{ person_id: id, entrant_id: `e-${id}`, entrant_name: "Red", entrant_kind: "team" }] : []) });
    expect(f.ids(), "the two newest are held: the three newest FREE players are listed").toEqual(["p-12", "p-05", "p-14"]);
    for (const el of f.chips()) expect(propsOf(el).disabled, "free players are pickable").toBe(false);
    f.typeInto("entrants-add-team-search", "player 10");
    const held10 = f.chip("p-10")!;
    expect(propsOf(held10).disabled, "a held player the search finds is greyed").toBe(true);
    expect(textOf([held10]), "with the reason").toContain(EN["entrants.add.onOtherTeam"]!.replace("{team}", "Red"));
    f.tap(held10);
    expect(f.seats(), "a tap picks nobody").toEqual([]);

    const g = mount({ heldBy: heldBy(DEE_ID, "Red"), persons: [person(CY_ID, "Cy Dee", day(1)), person(DEE_ID, "Dee Fox", day(3)), person(AL_ID, "Al Ray", day(2))] });
    expect(g.ids(), "Dee is the newest but held: last").toEqual([AL_ID, CY_ID, DEE_ID]);
    // New player typing the held player's name is refused by name, in the panel.
    await g.create("dee FOX");
    expect(g.panel(), "the panel stays open").toBeDefined();
    expect(g.note()).toEqual({ tone: "error", text: EN["entrants.err.personOnOtherTeam"]!.replace("{name}", "Dee Fox").replace("{team}", "Red") });
    expect(g.seats()).toEqual([]);
    expect(api.posts).toEqual([]);
  });

  it("a player seated before the roster changed keeps Add off, by name, until they are taken out", () => {
    const f = mount();
    f.tap(f.chip(CY_ID));
    f.typeName("Reds");
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "premise: nobody holds Cy, Add is on").toBe(false);
    expect(f.byTestId("entrants-add-team-held"), "premise: nothing to say yet").toBeUndefined();
    f.island.rerender({ ...f.props, heldBy: heldBy(CY_ID, "Blue") } as never);
    expect(textOf([f.byTestId("entrants-add-team-held")!])).toBe(EN["entrants.err.personOnOtherTeam"]!.replace("{name}", "Cy Dee").replace("{team}", "Blue"));
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "Add waits").toBe(true);
    f.tap(f.byTestId("entrants-add-team-remove-1"));
    expect(f.byTestId("entrants-add-team-held")).toBeUndefined();
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "Cy is out: Add is on again").toBe(false);
  });
});

describe("the team form while Players loads, fails, or is empty", () => {
  it("New player waits for Players; a failed load says so with a Retry; an empty Players says there is nobody", () => {
    const loading = mount({ personsReady: false });
    expect(propsOf(loading.byTestId("new-player-open")!).disabled, "off until Players has loaded").toBe(true);
    loading.island.rerender({ ...loading.props, personsReady: true } as never);
    expect(propsOf(loading.byTestId("new-player-open")!).disabled).toBe(false);

    const onRetryPersons = vi.fn();
    const failed = mount({ personsReady: false, personsFailed: true, onRetryPersons, persons: [] });
    expect(textOf([failed.byTestId("new-player-load-failed")!])).toContain(EN["entrants.add.pairLoadFailed"]);
    expect(failed.island.text(), "never claims Players is empty").not.toContain(EN["entrants.add.noPlayers"]);
    failed.tap(failed.byTestId("new-player-retry"));
    expect(onRetryPersons).toHaveBeenCalledTimes(1);
    expect(mount().byTestId("new-player-load-failed"), "the positive pair: loaded, no failure line").toBeUndefined();

    const empty = mount({ persons: [] });
    expect(empty.island.text(), "loaded and empty: said").toContain(EN["entrants.add.noPlayers"]);
    expect(empty.ids()).toEqual([]);
  });
});
