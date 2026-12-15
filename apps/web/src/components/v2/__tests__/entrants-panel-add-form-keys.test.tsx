// G5 T1 (items #61 #62 #63 #64): the add-entrant form of a PAIR division, driven through its real handlers with the hook
// harness, the payload then run through the server's own `CreateEntrant` schema (the consumer) rather than a literal.
//
//   #61 Enter in the Name box adds, exactly as the button does (and adds nothing while the button is off);
//   #62 the Seed box carries a numeric `max` (the field size + 1), so its accessible range is not "min 1 max 0";
//   #63 a pair takes two players as chips (option B; #63's typed boxes are superseded on this branch): a directory chip is
//       that person, a "+ New player" becomes a new person created with the entrant in one request, and the entrant's
//       name is "A & B";
//   #64 "No players yet" is said only once the directory HAS loaded and is empty, never during the load.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { NewEntrantFields } from "@/components/v2/entrants-panel";
import { CreateEntrant } from "@/server/api-v1/schemas";
import type { EffectiveEntrantModel, EntrantKind } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";
import enConsole from "@/dictionaries/en/console.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const EN = en as unknown as Record<string, string>;
const modelOf = (kind: EntrantKind): EffectiveEntrantModel => ({ kinds: [kind], defaultKind: kind, squadNumbers: false, captain: false, maxTeamMembers: null });
const person = (id: string, full_name: string) => ({ id, full_name, dob: null, gender: null });

const FIELD_SIZE = 5;
/** The server's `person_id` is a uuid, so the directory person the form matches carries one. */
const CY_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const flush = () => new Promise((r) => setTimeout(r, 0));
const enter = { key: "Enter", preventDefault: () => undefined, nativeEvent: { isComposing: false, keyCode: 13 } };

function mount(kind: EntrantKind, over: Record<string, unknown> = {}) {
  const sent: Record<string, unknown>[] = [];
  const onPersonsMinted = vi.fn();
  const island = renderIsland(NewEntrantFields, {
    persons: [],
    personsReady: true,
    fieldSize: FIELD_SIZE,
    entrantModel: modelOf(kind),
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
  const input = (testId: string) => byTestId(testId)!;
  const type = (testId: string, value: string) => (propsOf(input(testId)).onChange as (e: unknown) => void)({ target: { value } });
  const nameBox = () => find((el) => el.type === "input" && propsOf(el)["data-testid"] === "entrants-add-name")!;
  const seedBox = () => find((el) => el.type === "input" && propsOf(el).type === "number")!;
  const pressEnter = async (el: ReactElement) => {
    (propsOf(el).onKeyDown as (e: unknown) => void)(enter);
    await flush();
  };
  return { island, sent, onPersonsMinted, byTestId, input, type, nameBox, seedBox, pressEnter };
}

describe("the add-entrant form's keys, seed range, pair names and empty directory (G5 T1)", () => {
  it("a pair is two chips or inline new players and Enter adds; the seed has a max; No players yet waits for the load", async () => {
    // --- Phase 1: nothing typed, Enter adds nothing (the key and the button share one predicate). -------------------
    const empty = mount("pair");
    expect(propsOf(empty.byTestId("entrants-add-submit")!).disabled, "premise: the Add button is off on an empty form").toBe(true);
    await empty.pressEnter(empty.nameBox());
    expect(empty.sent, "Enter on an empty form sends nothing").toEqual([]);

    // --- Phase 2: two NEW players named inline, Enter in the NAME box. -------------------------------------------
    const f = mount("pair");
    const newPlayer = (m: ReturnType<typeof mount>, name: string) => {
      (propsOf(m.byTestId("entrants-add-pair-new-open")!).onClick as () => void)();
      m.type("entrants-add-pair-new-name", name);
      (propsOf(m.byTestId("entrants-add-pair-new-add")!).onClick as () => void)();
    };
    newPlayer(f, "Alice");
    newPlayer(f, "Bob");
    expect(propsOf(f.nameBox()).value, "the entrant's name is derived from the two seats").toBe("Alice & Bob");
    expect(propsOf(f.byTestId("entrants-add-submit")!).disabled, "the button is on, so Enter may add").toBe(false);
    await f.pressEnter(f.nameBox());
    expect(f.sent, "one add, and exactly one").toHaveLength(1);
    const body = f.sent[0]!;
    expect(body).toEqual({
      kind: "pair",
      display_name: "Alice & Bob",
      seed: null,
      members: [
        { new_person: { full_name: "Alice" }, is_captain: false, roles: [] },
        { new_person: { full_name: "Bob" }, is_captain: false, roles: [] },
      ],
    });
    const parsed = CreateEntrant.safeParse(body);
    expect(parsed.success, `the server's CreateEntrant accepts the body: ${parsed.success ? "" : parsed.error.message}`).toBe(true);
    expect(f.onPersonsMinted, "new people were minted, so the panel re-reads the directory").toHaveBeenCalledTimes(1);
    expect(propsOf(f.byTestId("entrants-add-pair-seat-1")!)["data-filled"], "the seats are emptied after an add").toBe("false");
    expect(propsOf(f.byTestId("entrants-add-pair-seat-2")!)["data-filled"]).toBe("false");

    // --- Phase 3: a directory chip is that person (no second one is created); Enter in the SEED box adds. -----------
    const known = mount("pair", { persons: [person(CY_ID, "Cy Dee")] });
    (propsOf(known.island.tree().find((el) => propsOf(el)["data-person"] === CY_ID)!).onClick as () => void)();
    newPlayer(known, "Eve");
    (propsOf(known.seedBox()).onChange as (e: unknown) => void)({ target: { value: "3" } });
    await known.pressEnter(known.seedBox());
    expect(known.sent).toHaveLength(1);
    expect(known.sent[0]!.members).toEqual([
      { person_id: CY_ID, is_captain: false, roles: [] },
      { new_person: { full_name: "Eve" }, is_captain: false, roles: [] },
    ]);
    expect(known.sent[0]!.seed).toBe(3);
    expect(CreateEntrant.safeParse(known.sent[0]).success, "the server accepts the body that names a directory person").toBe(true);

    // --- Phase 4 (#62): the seed box has a numeric max: the field plus the entrant being added. ---------------------
    const max = propsOf(f.seedBox()).max;
    expect(typeof max, "max is a number, never absent").toBe("number");
    expect(max).toBe(FIELD_SIZE + 1);

    // --- Phase 5 (#64): the empty-directory line is said only once the directory has loaded. ------------------------
    const loading = mount("individual", { personsReady: false });
    expect(loading.island.text(), "still loading: nothing is said about an empty directory").not.toContain(EN["entrants.add.noPlayers"]);
    const loaded = mount("individual", { personsReady: true });
    expect(loaded.island.text(), "loaded and empty: the line is said").toContain(EN["entrants.add.noPlayers"]);
    expect(EN["entrants.add.noPlayers"], "and it names the place the menu calls Directory").toContain((enConsole as Record<string, string>)["nav.directory"]!);
  });
});
