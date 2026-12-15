// G5 individual add form (owner 2026-12-15, "the same long-list problem"): an INDIVIDUAL picks its one player the way a pair and
// a team do, from the shared picker block: a search box that says how many players there are, the THREE most recently added
// players as quick picks, a search that reaches everyone (up to five matches), a player another entrant of the division holds
// greyed with "On <team>", and the picked player as a removable chip. An individual is ONE player, so the picker seats at most one
// (`entrantKindCap("individual") === 1`); "+ New player" is the same existing panel (`NewPlayerDialog`) and keeps its
// `new-player-*` test ids (the e2e specs and the matrix harness drive them). How the entrant is NAMED is unchanged: the Name box
// follows the picked player until the organiser types in it, and a hand edit is never overwritten.
//
// One shape, not a sport sweep: the form is sport-agnostic (it takes an entrant model, never a sport). Driven through the real
// handlers with the hook harness (vitest runs `environment: "node"`: no DOM, so layout is NOT covered here), the create goes
// through the real `createNewPlayer` path with the API mocked at `apiV1`, and the payload is run through the server's own
// `CreateEntrant` schema.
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
const individualModel: EffectiveEntrantModel = {
  kinds: ["individual"],
  defaultKind: "individual",
  squadNumbers: false,
  captain: false,
  maxTeamMembers: null,
};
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
const heldBy = (id: string, holder: string, kind = "team") => (personId: string) =>
  personId === id ? [{ person_id: id, entrant_id: `e-${holder}`, entrant_name: holder, entrant_kind: kind }] : [];

afterEach(() => vi.unstubAllGlobals());

function mount(over: Record<string, unknown> = {}) {
  api.posts = [];
  api.answers = [];
  const sent: Record<string, unknown>[] = [];
  const onPersonCreated = vi.fn();
  const props = {
    persons: [person(CY_ID, "Cy Dee"), person(DEE_ID, "Dee Fox"), person(AL_ID, "Al Ray")],
    personsReady: true,
    entrantModel: individualModel,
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
  /** The seats, as the organiser reads them: the picked player's name (an individual has one). */
  const seats = () =>
    island
      .tree()
      .filter((el) => /^entrants-add-individual-seat-\d+$/.test(String(propsOf(el)["data-testid"])))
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

describe("an individual picks its one player as a chip (G5 individual form)", () => {
  it("a chip tap seats the player, the Name follows them, and the body is one the server's CreateEntrant accepts", async () => {
    const f = mount();
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "premise: no name, Add is off").toBe(true);
    f.tap(f.chip(CY_ID));
    expect(f.seats()).toEqual(["Cy Dee"]);
    // The seat names its person: the matrix harness and the e2e specs wait on `[data-person="<id>"][data-filled="true"]` for "picked".
    const seat = propsOf(f.byTestId("entrants-add-individual-seat-1")!);
    expect([seat["data-person"], seat["data-filled"]]).toEqual([CY_ID, "true"]);
    expect(f.nameValue(), "the Name follows the picked player").toBe("Cy Dee");
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "Add is on").toBe(false);
    f.add();
    await flush();
    expect(f.sent).toHaveLength(1);
    const body = f.sent[0]!;
    expect(body).toEqual({ kind: "individual", display_name: "Cy Dee", seed: null, members: [{ person_id: CY_ID, is_captain: false, roles: [] }] });
    const parsed = CreateEntrant.safeParse(body);
    expect(parsed.success, `CreateEntrant accepts it: ${parsed.success ? "" : parsed.error.message}`).toBe(true);
    expect(f.seats(), "the form is empty after an add").toEqual([]);
    expect(f.nameValue(), "and so is the name").toBe("");
  });

  it("it seats ONE: the other chips are greyed, a stale tap seats nobody, New player is off; take the player out and the chips are live again", () => {
    const f = mount({ persons: SIXTEEN });
    f.tap(f.chip("p-10"));
    const rest = f.chips();
    expect(rest, "premise: the next three newest remain as chips").toHaveLength(3);
    for (const el of rest) expect(propsOf(el).disabled, "the one seat is full: the others are greyed").toBe(true);
    expect(propsOf(f.byTestId("new-player-open")!).disabled, "New player is off too").toBe(true);
    f.tap(rest[0]);
    expect(f.seats(), "a tap past the one seat seats nobody").toEqual(["Player 10"]);
    // The positive pair: take them off and the chips are live again; the next pick takes the seat.
    const remove = f.byTestId("entrants-add-individual-remove-1")!;
    expect(propsOf(remove)["aria-label"]).toBe(EN["entrants.add.pairRemove"]!.replace("{name}", "Player 10"));
    f.tap(remove);
    expect(f.seats()).toEqual([]);
    expect(f.chips(), "premise: chips are listed").not.toHaveLength(0);
    for (const el of f.chips()) expect(propsOf(el).disabled).toBe(false);
    expect(propsOf(f.byTestId("new-player-open")!).disabled).toBe(false);
    f.tap(f.chip("p-03"));
    expect(f.seats()).toEqual(["Player 03"]);
    expect(f.nameValue(), "the Name follows the NEW pick").toBe("Player 03");
  });

  it("the Name auto-fills from the pick and never overwrites a hand edit", async () => {
    // Untouched: the name follows the player, and goes back to empty when they are taken out.
    const f = mount();
    f.tap(f.chip(CY_ID));
    expect(f.nameValue()).toBe("Cy Dee");
    f.tap(f.byTestId("entrants-add-individual-remove-1"));
    expect(f.nameValue(), "untouched, so empty again").toBe("");
    f.tap(f.chip(DEE_ID));
    expect(f.nameValue()).toBe("Dee Fox");

    // A hand edit wins: typed after the pick, it stays through a swap of players.
    f.typeName("Dee F.");
    f.tap(f.byTestId("entrants-add-individual-remove-1"));
    f.tap(f.chip(AL_ID));
    expect(f.seats()).toEqual(["Al Ray"]);
    expect(f.nameValue(), "the typed name is not overwritten by a later pick").toBe("Dee F.");
    f.add();
    await flush();
    expect(f.sent[0]).toEqual({ kind: "individual", display_name: "Dee F.", seed: null, members: [{ person_id: AL_ID, is_captain: false, roles: [] }] });
    expect(f.nameValue(), "an add resets the form: the next pick auto-fills again").toBe("");
    f.tap(f.chip(CY_ID));
    expect(f.nameValue()).toBe("Cy Dee");

    // A hand edit made BEFORE any pick wins as well.
    const g = mount();
    g.typeName("Board game night");
    g.tap(g.chip(CY_ID));
    expect(g.nameValue()).toBe("Board game night");
  });

  it("a name-only entrant (no player) is still addable: the person pick is optional", async () => {
    const f = mount();
    f.typeName("Walk-in Wendy");
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled).toBe(false);
    f.add();
    await flush();
    expect(f.sent[0]).toEqual({ kind: "individual", display_name: "Walk-in Wendy", seed: null, members: [] });
  });

  it("a player made in the New player panel takes the seat, with the search text as the Full name and the New player ids kept", async () => {
    const f = mount();
    f.typeInto("entrants-add-individual-search", "  Zoe  ");
    f.open();
    expect(f.panelProps().initialName, "trimmed").toBe("Zoe");
    api.answers.push(created(EVE_ID, "Eve Stone"));
    await f.create("  Eve Stone  ");
    expect(api.posts, "created through the Players page's own POST").toEqual([bare("Eve Stone")]);
    expect(f.panel(), "the panel shuts").toBeUndefined();
    expect(f.onPersonCreated, "the panel's Players list learns the player").toHaveBeenCalledWith(person(EVE_ID, "Eve Stone"));
    expect(f.seats()).toEqual(["Eve Stone"]);
    expect(f.nameValue()).toBe("Eve Stone");
    expect(f.note(), "what the panel said when it shut").toEqual({ tone: "done", text: EN["entrants.add.newPlayer.created"]!.replace("{name}", "Eve Stone") });
    expect(f.byTestId("new-player"), "the box keeps its id").toBeDefined();
    expect(f.byTestId("new-player-note"), "and the note its id").toBeDefined();
    f.add();
    await flush();
    expect(f.sent[0]).toEqual({ kind: "individual", display_name: "Eve Stone", seed: null, members: [{ person_id: EVE_ID, is_captain: false, roles: [] }] });
    expect(CreateEntrant.safeParse(f.sent[0]).success).toBe(true);

    const g = mount();
    g.open();
    expect(g.panelProps().initialName, "no search: a blank name").toBe("");
  });

  it("a stale New player submit after the seat filled creates nobody", async () => {
    const f = mount();
    f.open();
    const stale = () => f.panelProps().onCreate(bare("Xia Wu"), null);
    f.tap(f.chip(CY_ID));
    await stale();
    expect(api.posts, "no second player is minted").toEqual([]);
    expect(f.seats()).toEqual(["Cy Dee"]);
  });
});

describe("the individual picker lists the three most recently added players, and a search for everyone else", () => {
  it("with sixteen players it lists three, the newest first, whatever the names, ids and array order say", () => {
    const f = mount({ persons: SIXTEEN });
    expect(SIXTEEN, "premise: sixteen players").toHaveLength(16);
    expect(f.ids(), "not the first eight in array order, as the old list was").toEqual(["p-10", "p-03", "p-12"]);
    const flipped = SIXTEEN.map((p, i) => ({ ...p, created_at: day(17 - (((i * 7) % 16) + 1)) }));
    expect(mount({ persons: flipped }).ids(), "the same people, their dates reversed").toEqual(["p-01", "p-08", "p-15"]);
  });

  it("a name typed finds players beyond the three: up to five matches from ALL of them, newest first; clearing returns the three", () => {
    const f = mount({ persons: SIXTEEN });
    f.typeInto("entrants-add-individual-search", "player 05");
    expect(f.ids(), "Player 05 is not one of the three recent, yet the search reaches it").toEqual(["p-05"]);
    f.typeInto("entrants-add-individual-search", "PLAYER 1");
    expect(f.ids(), "seven match: the five newest").toEqual(["p-10", "p-12", "p-14", "p-16", "p-11"]);
    f.typeInto("entrants-add-individual-search", "");
    expect(f.ids()).toEqual(["p-10", "p-03", "p-12"]);
    f.typeInto("entrants-add-individual-search", "zzz");
    expect(f.ids()).toEqual([]);
    expect(textOf([f.byTestId("entrants-add-individual-no-match")!]), "nobody matches: said").toBe(EN["entrants.add.pairNoMatch"]);
  });

  it("the search box says how many players there are, and its accessible name stays the plain label", async () => {
    const f = mount({ persons: SIXTEEN });
    const search = propsOf(f.byTestId("entrants-add-individual-search")!);
    expect(search.placeholder).toBe("Search 16 players…");
    expect(search["aria-label"]).toBe(EN["entrants.add.searchPlayers"]);
    expect(propsOf(mount({ persons: [person(CY_ID, "Cy Dee")] }).byTestId("entrants-add-individual-search")!).placeholder).toBe("Search 1 player…");
    expect(propsOf(mount({ persons: [] }).byTestId("entrants-add-individual-search")!).placeholder, "nobody: never 'Search 0 players…'").toBe(EN["entrants.add.searchPlayers"]);
    const g = mount({ persons: SIXTEEN });
    api.answers.push(created(EVE_ID, "Eve Stone"));
    await g.create("Eve Stone");
    expect(propsOf(g.byTestId("entrants-add-individual-search")!).placeholder, "a player made in the panel is one more").toBe("Search 17 players…");
  });
});

describe("a player another entrant holds, in an individual form", () => {
  it("is greyed and listed after the free ones, says who holds them (or that they are already entered), and a tap picks nobody", async () => {
    const held = new Set(["p-10", "p-03"]);
    const f = mount({ persons: SIXTEEN, heldBy: (id: string) => (held.has(id) ? [{ person_id: id, entrant_id: `e-${id}`, entrant_name: "Red", entrant_kind: "team" }] : []) });
    expect(f.ids(), "the two newest are held: the three newest FREE players are listed").toEqual(["p-12", "p-05", "p-14"]);
    for (const el of f.chips()) expect(propsOf(el).disabled, "free players are pickable").toBe(false);
    f.typeInto("entrants-add-individual-search", "player 10");
    const held10 = f.chip("p-10")!;
    expect(propsOf(held10).disabled, "a held player the search finds is greyed").toBe(true);
    expect(textOf([held10]), "with the reason").toContain(EN["entrants.add.onOtherTeam"]!.replace("{team}", "Red"));
    f.tap(held10);
    expect(f.seats(), "a tap picks nobody").toEqual([]);

    const g = mount({ heldBy: heldBy(DEE_ID, "Dee Fox", "individual"), persons: [person(CY_ID, "Cy Dee", day(1)), person(DEE_ID, "Dee Fox", day(3)), person(AL_ID, "Al Ray", day(2))] });
    expect(g.ids(), "Dee is the newest but held: last").toEqual([AL_ID, CY_ID, DEE_ID]);
    expect(textOf([g.chip(DEE_ID)!]), "an individual entry of their own reads 'Already entered'").toContain(EN["entrants.add.alreadyEntered"]);
    // New player typing the held player's name is refused by name, in the panel.
    await g.create("dee FOX");
    expect(g.panel(), "the panel stays open").toBeDefined();
    expect(g.note()).toEqual({ tone: "error", text: EN["entrants.err.personAlreadyEntered"]!.replace("{name}", "Dee Fox") });
    expect(g.seats()).toEqual([]);
    expect(api.posts).toEqual([]);
  });

  it("a player seated before the roster changed keeps Add off, by name, until they are taken out", () => {
    const f = mount();
    f.tap(f.chip(CY_ID));
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "premise: nobody holds Cy, Add is on").toBe(false);
    expect(f.byTestId("entrants-add-individual-held"), "premise: nothing to say yet").toBeUndefined();
    f.island.rerender({ ...f.props, heldBy: heldBy(CY_ID, "Blue") } as never);
    expect(textOf([f.byTestId("entrants-add-individual-held")!])).toBe(EN["entrants.err.personOnOtherTeam"]!.replace("{name}", "Cy Dee").replace("{team}", "Blue"));
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "Add waits").toBe(true);
    f.tap(f.byTestId("entrants-add-individual-remove-1"));
    expect(f.byTestId("entrants-add-individual-held")).toBeUndefined();
    f.typeName("Cy Dee");
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "Cy is out: Add is on again").toBe(false);
  });
});

describe("the individual form while Players loads, fails, or is empty", () => {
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
    expect(empty.island.text(), "an empty Players says there is nobody").toContain(EN["entrants.add.noPlayers"]);
    expect(empty.chips()).toEqual([]);
  });
});
