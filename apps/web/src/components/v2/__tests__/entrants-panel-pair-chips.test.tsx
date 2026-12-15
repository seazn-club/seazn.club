// G5 pair add form, "Option B" (a throwaway comparison branch): a pair picks its two players as CHIPS from Players, and its
// "+ New player" opens the app's EXISTING New player panel (`NewPlayerDialog` round the Players page's `PersonForm`), the same
// one the other kinds use, with the search text already in the Full name box. Driven through the real handlers with the hook
// harness (vitest runs `environment: "node"`: no DOM, so layout, the focus trap and the browser's own behaviour are NOT
// covered here), the create goes through the real `createNewPlayer` path with the API mocked at `apiV1`, and the payload is
// run through the server's own `CreateEntrant` schema, the consumer, rather than compared with a literal alone.
//
//   - a pair built from a chip and a panel-created player is a body `CreateEntrant` accepts, named "A & B";
//   - the panel opens with the search text as the name; Cancel seats nobody; no inline name box exists any more;
//   - a refused create (a player another entrant holds, a server error, the same player twice) shows the PANEL's own error
//     and seats nobody; a name Players already holds seats that player instead of creating a twin;
//   - the entrant's name follows the two players until it is edited by hand, and a hand-edited name is never overwritten;
//   - a player another entrant of the division holds is greyed, says who holds them, and a tap picks nobody;
//   - the list is bounded: eight chips, a search above them, "show more"; two seats at most.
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
const { ApiV1Error } = await import("@/lib/client-v1");

const EN = en as unknown as Record<string, string>;
const PAIR_MODEL: EffectiveEntrantModel = { kinds: ["pair"], defaultKind: "pair", squadNumbers: false, captain: false, maxTeamMembers: null };
const person = (id: string, full_name: string) => ({ id, full_name, dob: null, gender: null });
/** The server's `person_id` is a uuid, so the directory people the chips pick, and the one the panel creates, carry one. */
const CY_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const DEE_ID = "0b9d3d9e-6b36-4b5a-9e1a-3d2f2f3a4b11";
const AL_ID = "1f0f8a52-3c1d-4e0a-8c6e-5a1b2c3d4e5f";
const EVE_ID = "3f2b8c1e-5d6a-4b7c-9e0f-1a2b3c4d5e6f";
const flush = () => new Promise((r) => setTimeout(r, 0));
const created = (id: string, full_name: string) => () => person(id, full_name);
/** What the panel's form hands back for a name typed and nothing else touched: the Players form's own defaults. */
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
    entrantModel: PAIR_MODEL,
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
  const chip = (id: string) => chips().find((el) => propsOf(el)["data-person"] === id);
  const tap = (el: ReactElement | undefined) => (propsOf(el!).onClick as () => void)();
  const typeInto = (testId: string, value: string) => (propsOf(byTestId(testId)!).onChange as (e: unknown) => void)({ target: { value } });
  const seatText = (n: 1 | 2) => textOf([byTestId(`entrants-add-pair-seat-${n}`)!]);
  const nameValue = () => propsOf(byTestId("entrants-add-name")!).value;
  const panel = () => find((el) => el.type === NewPlayerDialog);
  const panelProps = () => {
    const el = panel();
    if (!el) throw new Error("the New player panel is not open");
    return propsOf(el) as unknown as Parameters<typeof NewPlayerDialog>[0] & { initialName?: string };
  };
  const open = () => tap(byTestId("entrants-add-pair-new-open"));
  /** "+ New player", then the panel's form submitted with this name (and whatever else the form collected). */
  const create = (name: string, over: Record<string, unknown> = {}, photo: File | null = null) => {
    if (!panel()) open();
    return panelProps().onCreate({ ...bare(name), ...over }, photo);
  };
  /** The one note: inside the panel while it is open, under the button once it is shut. */
  const note = () => {
    if (panel()) return panelProps().note;
    const el = byTestId("entrants-add-pair-new-note");
    return el && textOf([el]) !== "" ? { tone: propsOf(el)["data-tone"], text: textOf([el]) } : null;
  };
  return { island, props, sent, onPersonCreated, byTestId, chips, chip, tap, typeInto, seatText, nameValue, panel, panelProps, open, create, note };
}

describe("a pair picks its two players as chips (G5 pair form, option B)", () => {
  it("a chip and a player made in the New player panel make a body the server's CreateEntrant accepts, named \"A & B\"", async () => {
    const f = mount();
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "premise: nobody picked, Add is off").toBe(true);
    f.tap(f.chip(CY_ID));
    expect(f.seatText(1), "the tapped player sits in seat 1").toContain("Cy Dee");
    api.answers.push(created(EVE_ID, "Eve Stone"));
    const details = { dob: "2001-02-03", gender: "f", consent: { public_name: true, public_photo: false } };
    await f.create("  Eve Stone  ", details);
    expect(api.posts, "created through the Players page's own POST, with everything the panel collected").toEqual([{ full_name: "Eve Stone", ...details }]);
    expect(f.panel(), "the panel shuts").toBeUndefined();
    expect(f.seatText(2), "the new player sits in the next free seat").toContain("Eve Stone");
    expect(f.onPersonCreated, "the panel's Players list learns the player").toHaveBeenCalledWith(person(EVE_ID, "Eve Stone"));
    expect(f.note(), "and the line under the button says it").toEqual({ tone: "done", text: EN["entrants.add.newPlayer.created"]!.replace("{name}", "Eve Stone") });
    expect(f.nameValue(), "the entrant's name is derived from the two players").toBe("Cy Dee & Eve Stone");
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "two players: Add is on").toBe(false);
    f.tap(f.byTestId("entrants-add-submit"));
    await flush();
    expect(f.sent).toHaveLength(1);
    const body = f.sent[0]!;
    expect(body).toEqual({
      kind: "pair",
      display_name: "Cy Dee & Eve Stone",
      seed: null,
      members: [
        { person_id: CY_ID, is_captain: false, roles: [] },
        { person_id: EVE_ID, is_captain: false, roles: [] },
      ],
    });
    const parsed = CreateEntrant.safeParse(body);
    expect(parsed.success, `CreateEntrant accepts it: ${parsed.success ? "" : parsed.error.message}`).toBe(true);
    expect(f.seatText(1), "seats are emptied after an add").not.toContain("Cy Dee");

    // Two directory players: both are person_ids, nothing is created.
    const g = mount();
    g.tap(g.chip(DEE_ID));
    g.tap(g.chip(AL_ID));
    g.tap(g.byTestId("entrants-add-submit"));
    await flush();
    expect(g.sent[0]!.members).toEqual([
      { person_id: DEE_ID, is_captain: false, roles: [] },
      { person_id: AL_ID, is_captain: false, roles: [] },
    ]);
    expect(CreateEntrant.safeParse(g.sent[0]).success).toBe(true);
    expect(api.posts, "nobody was created").toEqual([]);
  });

  it("a panel-created player lands in seat 1 when the first seat is free, and two of them make the pair", async () => {
    const f = mount({ persons: [] });
    api.answers.push(created(EVE_ID, "Eve Stone"), created(AL_ID, "Al Ray"));
    await f.create("Eve Stone");
    expect(f.seatText(1)).toContain("Eve Stone");
    await f.create("Al Ray");
    expect(f.seatText(2)).toContain("Al Ray");
    expect(f.nameValue()).toBe("Eve Stone & Al Ray");
    f.tap(f.byTestId("entrants-add-submit"));
    await flush();
    expect(f.sent[0]!.members).toEqual([
      { person_id: EVE_ID, is_captain: false, roles: [] },
      { person_id: AL_ID, is_captain: false, roles: [] },
    ]);
    expect(CreateEntrant.safeParse(f.sent[0]).success).toBe(true);
  });

  it("the panel opens with the search text as the Full name, and there is no inline name box or error before anything is done", () => {
    const f = mount();
    expect(f.note(), "no message before the organiser has done anything").toBeNull();
    expect(f.panel(), "premise: shut").toBeUndefined();
    f.typeInto("entrants-add-pair-search", "Test");
    expect(textOf([f.byTestId("entrants-add-pair-no-match")!]), "premise: the search found nobody").toBe(EN["entrants.add.pairNoMatch"]);
    f.open();
    expect(f.panelProps().initialName, "the search text is the name to create").toBe("Test");
    expect(f.panelProps().note, "and the panel opens with no error").toBeNull();
    expect(f.byTestId("entrants-add-pair-new-name"), "no inline name box").toBeUndefined();
    expect(f.byTestId("entrants-add-pair-new-add"), "no inline Add player").toBeUndefined();
    expect(f.island.text(), "the inline field's error line is gone").not.toContain(EN["entrants.add.newPlayer.empty"]);
    // The search text is trimmed; no search opens it blank.
    const g = mount();
    g.typeInto("entrants-add-pair-search", "  Zoe  ");
    g.open();
    expect(g.panelProps().initialName).toBe("Zoe");
    const h = mount();
    h.open();
    expect(h.panelProps().initialName, "no search: a blank name").toBe("");
  });

  it("Cancel / Escape (the panel's onClose) seats nobody, creates nobody and leaves the form as it was", () => {
    const f = mount();
    f.tap(f.chip(CY_ID));
    f.typeInto("entrants-add-pair-search", "Test");
    f.open();
    f.panelProps().onClose();
    expect(f.panel()).toBeUndefined();
    expect(f.seatText(2), "seat 2 stays empty").toBe(EN["entrants.add.pairPlayer2"]);
    expect(f.seatText(1)).toContain("Cy Dee");
    expect(api.posts).toEqual([]);
    expect(f.note()).toBeNull();
    expect(propsOf(f.byTestId("entrants-add-pair-search")!).value, "the search is kept").toBe("Test");
  });

  it("a failed create says so in the panel, seats nobody, and lets the organiser retry", async () => {
    const f = mount();
    api.answers.push(() => {
      throw new ApiV1Error("English from the server", 500, "INTERNAL", undefined);
    });
    await f.create("Eve Stone");
    expect(f.panel(), "stays open, with what was typed").toBeDefined();
    expect(f.note()).toEqual({ tone: "error", text: EN["entrants.add.newPlayer.failed"] });
    expect(f.seatText(1), "nobody is seated").toBe(EN["entrants.add.pairPlayer1"]);
    expect(f.onPersonCreated).not.toHaveBeenCalled();
    api.answers.push(created(EVE_ID, "Eve Stone"));
    await f.create("Eve Stone");
    expect(f.seatText(1)).toContain("Eve Stone");
    expect(f.panel()).toBeUndefined();
  });

  it("a photo that fails to upload still seats the new player, and says so (no second person on a retry)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("{}", { status: 500 })));
    const f = mount();
    api.answers.push(created(EVE_ID, "Eve Stone"));
    await f.create("Eve Stone", {}, new File(["x"], "e.png", { type: "image/png" }));
    expect(f.seatText(1)).toContain("Eve Stone");
    expect(f.panel()).toBeUndefined();
    expect(f.note()).toEqual({ tone: "error", text: EN["entrants.add.newPlayer.photoFailed"]!.replace("{name}", "Eve Stone") });
  });

  it("a name Players already holds seats that player and creates nobody", async () => {
    const f = mount();
    await f.create("  al RAY ");
    expect(api.posts, "no twin is created").toEqual([]);
    expect(f.seatText(1)).toContain("Al Ray");
    expect(f.panel()).toBeUndefined();
    expect(f.note()).toEqual({ tone: "done", text: EN["entrants.add.newPlayer.existing"] });
    expect(f.onPersonCreated).not.toHaveBeenCalled();
    f.tap(f.chip(CY_ID));
    f.tap(f.byTestId("entrants-add-submit"));
    await flush();
    expect(f.sent[0]!.members, "the existing player goes as a person_id").toEqual([
      { person_id: AL_ID, is_captain: false, roles: [] },
      { person_id: CY_ID, is_captain: false, roles: [] },
    ]);
  });

  it("the same player twice is refused in the panel: already in a seat, so nobody is created or seated again", async () => {
    const f = mount();
    f.tap(f.chip(CY_ID));
    await f.create("cy dee");
    expect(f.note(), "the pair's own same-name message, in the panel").toEqual({ tone: "error", text: EN["entrants.add.pairSameName"] });
    expect(f.panel(), "stays open").toBeDefined();
    expect(api.posts).toEqual([]);
    expect(f.seatText(2), "seat 2 stays empty").toBe(EN["entrants.add.pairPlayer2"]);
    // The positive pair: a different name seats.
    api.answers.push(created(EVE_ID, "Eve Stone"));
    await f.create("Eve Stone");
    expect(f.seatText(2)).toContain("Eve Stone");
  });

  it("a person created moments ago is a duplicate too: the same name twice mints ONE player", async () => {
    const f = mount();
    api.answers.push(created(EVE_ID, "Eve Stone"));
    await f.create("Eve Stone");
    await f.create("eve stone");
    expect(api.posts, "one create").toHaveLength(1);
    expect(f.note(), "the second is refused as the same player").toEqual({ tone: "error", text: EN["entrants.add.pairSameName"] });
    expect(f.seatText(2), "no second seat").toBe(EN["entrants.add.pairPlayer2"]);
  });

  it("with both seats taken the button is off, and a stale submit from a panel opened before creates nobody", async () => {
    const f = mount();
    f.open();
    const stale = () => f.panelProps().onCreate(bare("Xia Wu"), null);
    f.tap(f.chip(CY_ID));
    f.tap(f.chip(DEE_ID));
    expect(propsOf(f.byTestId("entrants-add-pair-new-open")!).disabled, "seats full: the button is off").toBe(true);
    await stale();
    expect(api.posts, "no third player is minted").toEqual([]);
    expect(f.seatText(1) + f.seatText(2)).not.toContain("Xia Wu");
  });

  it("before Players has loaded, New player waits: its duplicate check would miss people", async () => {
    const f = mount({ personsReady: false });
    expect(propsOf(f.byTestId("entrants-add-pair-new-open")!).disabled, "off until Players has loaded").toBe(true);
    f.island.rerender({ ...f.props, personsReady: true } as never);
    expect(propsOf(f.byTestId("entrants-add-pair-new-open")!).disabled).toBe(false);
    f.open();
    f.island.rerender({ ...f.props, personsReady: false } as never);
    await f.panelProps().onCreate(bare("Eve Stone"), null);
    expect(api.posts, "a submit that reaches the handler while Players is unknown creates nothing").toEqual([]);
  });

  it("the name follows the picks until it is edited by hand, and a hand-edited name is never overwritten", async () => {
    const f = mount();
    f.tap(f.chip(CY_ID));
    expect(f.nameValue(), "one pick names the entrant by that player").toBe("Cy Dee");
    f.tap(f.chip(DEE_ID));
    expect(f.nameValue(), "the name follows the second pick").toBe("Cy Dee & Dee Fox");
    // The organiser types their own name.
    (propsOf(f.byTestId("entrants-add-name")!).onChange as (e: unknown) => void)({ target: { value: "The Dee Team" } });
    // Change the players: take the second one off and add a new one through the panel.
    f.tap(f.byTestId("entrants-add-pair-remove-2"));
    api.answers.push(created(EVE_ID, "Eve Stone"));
    await f.create("Eve Stone");
    expect(f.seatText(2), "premise: the pick changed").toContain("Eve Stone");
    expect(f.nameValue(), "the hand-edited name stays").toBe("The Dee Team");
  });

  it("the name follows a panel-created player while untouched", async () => {
    const f = mount();
    api.answers.push(created(EVE_ID, "Eve Stone"));
    await f.create("Eve Stone");
    expect(f.nameValue(), "one player names the entrant").toBe("Eve Stone");
  });

  it("a player another entrant holds is greyed, says who holds them, and a tap picks nobody", async () => {
    const f = mount({ heldBy: heldBy(DEE_ID, "Red") });
    const dee = f.chip(DEE_ID);
    expect(dee, "the held player is listed, not hidden").toBeDefined();
    expect(propsOf(dee!).disabled, "and greyed").toBe(true);
    expect(textOf([dee!]), "with the reason").toContain(EN["entrants.add.onOtherTeam"]!.replace("{team}", "Red"));
    f.tap(dee);
    expect(f.seatText(1), "a tap picks nobody").not.toContain("Dee Fox");
    expect(f.nameValue(), "and names nothing").toBe("");
    // New player typing the held player's name is refused by name, in the panel, seating nobody and creating nobody.
    await f.create("dee FOX");
    expect(f.panel(), "the panel stays open").toBeDefined();
    expect(f.note()).toEqual({ tone: "error", text: EN["entrants.err.personOnOtherTeam"]!.replace("{name}", "Dee Fox").replace("{team}", "Red") });
    expect(f.seatText(1)).not.toContain("Dee Fox");
    expect(api.posts).toEqual([]);
    // The positive pair: Cy, held by nobody, picks.
    f.tap(f.chip(CY_ID));
    expect(f.seatText(1)).toContain("Cy Dee");
  });

  it("the list is bounded (eight chips, a search, show more) and a pair takes two players at most", () => {
    const many = Array.from({ length: 20 }, (_, i) => person(`p-${String(i + 1).padStart(2, "0")}`, `Player ${String(i + 1).padStart(2, "0")}`));
    const f = mount({ persons: many });
    expect(f.chips(), "eight chips to start").toHaveLength(8);
    expect(f.byTestId("entrants-add-pair-more"), "and a way to see more").toBeDefined();
    f.tap(f.byTestId("entrants-add-pair-more"));
    expect(f.chips(), "one more page: sixteen").toHaveLength(16);
    f.typeInto("entrants-add-pair-search", "player 1");
    expect(f.chips().map((el) => propsOf(el)["data-person"]), "the search filters as you type (and starts over at eight)").toEqual([
      "p-10", "p-11", "p-12", "p-13", "p-14", "p-15", "p-16", "p-17",
    ]);
    f.typeInto("entrants-add-pair-search", "");
    f.tap(f.chip("p-01"));
    f.tap(f.chip("p-02"));
    expect(propsOf(f.chip("p-03")!).disabled, "two seats are full: the others are greyed").toBe(true);
    f.tap(f.chip("p-03"));
    expect(f.seatText(2)).not.toContain("Player 03");
  });
});
