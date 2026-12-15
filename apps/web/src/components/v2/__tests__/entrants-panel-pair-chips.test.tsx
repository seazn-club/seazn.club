// G5 pair add form, "Option B" (a throwaway comparison branch): a pair picks its two players as CHIPS from Players, with a
// "+ New player" inline field, instead of typing two names. Driven through the real handlers with the hook harness (vitest
// runs `environment: "node"`: no DOM, so layout and the browser's own behaviour are NOT covered here), and the payload is
// run through the server's own `CreateEntrant` schema, the consumer, rather than compared with a literal alone.
//
//   - a pair built from a chip and an inline new player is a body `CreateEntrant` accepts, named "A & B";
//   - the entrant's name follows the two players until it is edited by hand, and a hand-edited name is never overwritten;
//   - a player another entrant of the division holds is greyed, says who holds them, and a tap picks nobody;
//   - the list is bounded: eight chips, a search above them, "show more"; two seats at most.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { NewEntrantFields } from "@/components/v2/entrants-panel";
import { CreateEntrant } from "@/server/api-v1/schemas";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const EN = en as unknown as Record<string, string>;
const PAIR_MODEL: EffectiveEntrantModel = { kinds: ["pair"], defaultKind: "pair", squadNumbers: false, captain: false, maxTeamMembers: null };
const person = (id: string, full_name: string) => ({ id, full_name, dob: null, gender: null });
/** The server's `person_id` is a uuid, so the directory people the chips pick carry one. */
const CY_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const DEE_ID = "0b9d3d9e-6b36-4b5a-9e1a-3d2f2f3a4b11";
const AL_ID = "1f0f8a52-3c1d-4e0a-8c6e-5a1b2c3d4e5f";
const flush = () => new Promise((r) => setTimeout(r, 0));

function mount(over: Record<string, unknown> = {}) {
  const sent: Record<string, unknown>[] = [];
  const onPersonsMinted = vi.fn();
  const island = renderIsland(NewEntrantFields, {
    persons: [person(CY_ID, "Cy Dee"), person(DEE_ID, "Dee Fox"), person(AL_ID, "Al Ray")],
    personsReady: true,
    entrantModel: PAIR_MODEL,
    busy: false,
    onSubmit: async (payload: Record<string, unknown>) => {
      sent.push(payload);
      return { id: "e-new" };
    },
    onPersonsMinted,
    ...over,
  } as never);
  const find = (match: (el: ReactElement) => boolean) => island.tree().find(match);
  const byTestId = (id: string) => find((el) => propsOf(el)["data-testid"] === id);
  const chips = () => island.tree().filter((el) => el.type === "button" && propsOf(el)["data-person"] !== undefined);
  const chip = (id: string) => chips().find((el) => propsOf(el)["data-person"] === id);
  const tap = (el: ReactElement | undefined) => (propsOf(el!).onClick as () => void)();
  const typeInto = (testId: string, value: string) => (propsOf(byTestId(testId)!).onChange as (e: unknown) => void)({ target: { value } });
  const seatText = (n: 1 | 2) => textOf([byTestId(`entrants-add-pair-seat-${n}`)!]);
  const nameValue = () => propsOf(byTestId("entrants-add-name")!).value;
  /** "+ New player", the name typed, Add player. */
  const newPlayer = (name: string) => {
    tap(byTestId("entrants-add-pair-new-open"));
    typeInto("entrants-add-pair-new-name", name);
    tap(byTestId("entrants-add-pair-new-add"));
  };
  return { island, sent, onPersonsMinted, byTestId, chips, chip, tap, typeInto, seatText, nameValue, newPlayer };
}

describe("a pair picks its two players as chips (G5 pair form, option B)", () => {
  it("a chip and an inline new player make a body the server's CreateEntrant accepts, named \"A & B\"", async () => {
    const f = mount();
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "premise: nobody picked, Add is off").toBe(true);
    f.tap(f.chip(CY_ID));
    expect(f.seatText(1), "the tapped player sits in seat 1").toContain("Cy Dee");
    f.newPlayer("Eve Stone");
    expect(f.seatText(2), "the new player sits in seat 2").toContain("Eve Stone");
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
        { new_person: { full_name: "Eve Stone" }, is_captain: false, roles: [] },
      ],
    });
    const parsed = CreateEntrant.safeParse(body);
    expect(parsed.success, `CreateEntrant accepts it: ${parsed.success ? "" : parsed.error.message}`).toBe(true);
    expect(f.onPersonsMinted, "a player was created with the entrant, so the panel re-reads Players").toHaveBeenCalledTimes(1);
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
    expect(g.onPersonsMinted, "nobody was created").not.toHaveBeenCalled();
  });

  it("the name follows the picks until it is edited by hand, and a hand-edited name is never overwritten", () => {
    const f = mount();
    f.tap(f.chip(CY_ID));
    expect(f.nameValue(), "one pick names the entrant by that player").toBe("Cy Dee");
    f.tap(f.chip(DEE_ID));
    expect(f.nameValue(), "the name follows the second pick").toBe("Cy Dee & Dee Fox");
    // The organiser types their own name.
    (propsOf(f.byTestId("entrants-add-name")!).onChange as (e: unknown) => void)({ target: { value: "The Dee Team" } });
    // Change the players: take the second one off and pick another.
    f.tap(f.byTestId("entrants-add-pair-remove-2"));
    f.tap(f.chip(AL_ID));
    expect(f.seatText(2), "premise: the pick changed").toContain("Al Ray");
    expect(f.nameValue(), "the hand-edited name stays").toBe("The Dee Team");
  });

  it("a player another entrant holds is greyed, says who holds them, and a tap picks nobody", () => {
    const held = (id: string) => (id === DEE_ID ? [{ person_id: DEE_ID, entrant_id: "e-red", entrant_name: "Red", entrant_kind: "team" }] : []);
    const f = mount({ heldBy: held });
    const dee = f.chip(DEE_ID);
    expect(dee, "the held player is listed, not hidden").toBeDefined();
    expect(propsOf(dee!).disabled, "and greyed").toBe(true);
    expect(textOf([dee!]), "with the reason").toContain(EN["entrants.add.onOtherTeam"]!.replace("{team}", "Red"));
    f.tap(dee);
    expect(f.seatText(1), "a tap picks nobody").not.toContain("Dee Fox");
    expect(f.nameValue(), "and names nothing").toBe("");
    // "+ New player" typing the held player's name is refused by name, picking nobody.
    f.newPlayer("dee FOX");
    expect(textOf([f.byTestId("entrants-add-pair-new-note")!])).toContain(EN["entrants.err.personOnOtherTeam"]!.replace("{name}", "Dee Fox").replace("{team}", "Red"));
    expect(f.seatText(1)).not.toContain("Dee Fox");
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
