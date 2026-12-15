// G5 T1 (items #61 #62 #63 #64): the add-entrant form of a PAIR division, driven through its real handlers with the hook
// harness, the payload then run through the server's own `CreateEntrant` schema (the consumer) rather than a literal.
//
//   #61 Enter in the Name box adds, exactly as the button does (and adds nothing while the button is off);
//   #62 the Seed box carries a numeric `max` (the field size + 1), so its accessible range is not "min 1 max 0";
//   #63 a pair takes two players as chips (option B; #63's typed boxes are superseded on this branch): a directory chip is
//       that person, a "+ New player" opens the New player panel and the person it creates is seated, and the entrant's
//       name is "A & B";
//   #64 "No players yet" is said only once the directory HAS loaded and is empty, never during the load.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { NewEntrantFields } from "@/components/v2/entrants-panel";
import { NewPlayerDialog } from "@/components/v2/new-player-dialog";
import { CreateEntrant } from "@/server/api-v1/schemas";
import type { EffectiveEntrantModel, EntrantKind } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";
import enConsole from "@/dictionaries/en/console.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));
const api = vi.hoisted(() => ({ posts: [] as Record<string, unknown>[], next: [] as { id: string; full_name: string }[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: Record<string, unknown> }) => {
      if (url === "/api/v1/persons" && options?.method === "POST") {
        api.posts.push(options.json!);
        const made = api.next.shift();
        if (!made) throw new Error("no POST /persons answer queued");
        return { ...made, dob: null, gender: null };
      }
      throw new Error(`unexpected apiV1 ${options?.method ?? "GET"} ${url}`);
    }),
  };
});

const EN = en as unknown as Record<string, string>;
const modelOf = (kind: EntrantKind): EffectiveEntrantModel => ({ kinds: [kind], defaultKind: kind, squadNumbers: false, captain: false, maxTeamMembers: null });
const person = (id: string, full_name: string) => ({ id, full_name, dob: null, gender: null });

const FIELD_SIZE = 5;
/** The server's `person_id` is a uuid, so the directory person the form matches carries one. */
const CY_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const ALICE_ID = "5a1c7d02-9b3e-4f6a-8d21-0c4e6f8a1b22";
const BOB_ID = "6b2d8e13-0c4f-4a7b-9e32-1d5f7a9b2c33";
const EVE_ID = "3f2b8c1e-5d6a-4b7c-9e0f-1a2b3c4d5e6f";
const flush = () => new Promise((r) => setTimeout(r, 0));
const enter = { key: "Enter", preventDefault: () => undefined, nativeEvent: { isComposing: false, keyCode: 13 } };

function mount(kind: EntrantKind, over: Record<string, unknown> = {}) {
  const sent: Record<string, unknown>[] = [];
  api.posts = [];
  api.next = [];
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
    ...over,
  } as never);
  const find = (match: (el: ReactElement) => boolean) => island.tree().find(match);
  const byTestId = (id: string) => find((el) => propsOf(el)["data-testid"] === id);
  const nameBox = () => find((el) => el.type === "input" && propsOf(el)["data-testid"] === "entrants-add-name")!;
  const seedBox = () => find((el) => el.type === "input" && propsOf(el).type === "number")!;
  const pressEnter = async (el: ReactElement) => {
    (propsOf(el).onKeyDown as (e: unknown) => void)(enter);
    await flush();
  };
  return { island, sent, byTestId, nameBox, seedBox, pressEnter };
}

describe("the add-entrant form's keys, seed range, pair names and empty directory (G5 T1)", () => {
  it("a pair is two chips or panel-made players and Enter adds; the seed has a max; No players yet waits for the load", async () => {
    // --- Phase 1: nothing typed, Enter adds nothing (the key and the button share one predicate). -------------------
    const empty = mount("pair");
    expect(propsOf(empty.byTestId("entrants-add-submit")!).disabled, "premise: the Add button is off on an empty form").toBe(true);
    await empty.pressEnter(empty.nameBox());
    expect(empty.sent, "Enter on an empty form sends nothing").toEqual([]);

    // --- Phase 2: two NEW players made in the New player panel, Enter in the NAME box. ----------------------------------
    const f = mount("pair");
    const newPlayer = async (m: ReturnType<typeof mount>, id: string, full_name: string) => {
      (propsOf(m.byTestId("entrants-add-pair-new-open")!).onClick as () => void)();
      const panel = propsOf(m.island.tree().find((el) => el.type === NewPlayerDialog)!) as unknown as Parameters<typeof NewPlayerDialog>[0];
      api.next.push({ id, full_name });
      await panel.onCreate({ full_name, dob: null, gender: null, consent: { public_name: false, public_photo: false } }, null);
    };
    await newPlayer(f, ALICE_ID, "Alice");
    await newPlayer(f, BOB_ID, "Bob");
    expect(api.posts.map((p) => p.full_name), "each was created through the Players page's POST").toEqual(["Alice", "Bob"]);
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
        { person_id: ALICE_ID, is_captain: false, roles: [] },
        { person_id: BOB_ID, is_captain: false, roles: [] },
      ],
    });
    const parsed = CreateEntrant.safeParse(body);
    expect(parsed.success, `the server's CreateEntrant accepts the body: ${parsed.success ? "" : parsed.error.message}`).toBe(true);
    expect(propsOf(f.byTestId("entrants-add-pair-seat-1")!)["data-filled"], "the seats are emptied after an add").toBe("false");
    expect(propsOf(f.byTestId("entrants-add-pair-seat-2")!)["data-filled"]).toBe("false");

    // --- Phase 3: a directory chip is that person (no second one is created); Enter in the SEED box adds. -----------
    const known = mount("pair", { persons: [person(CY_ID, "Cy Dee")] });
    (propsOf(known.island.tree().find((el) => propsOf(el)["data-person"] === CY_ID)!).onClick as () => void)();
    await newPlayer(known, EVE_ID, "Eve");
    (propsOf(known.seedBox()).onChange as (e: unknown) => void)({ target: { value: "3" } });
    await known.pressEnter(known.seedBox());
    expect(known.sent).toHaveLength(1);
    expect(known.sent[0]!.members).toEqual([
      { person_id: CY_ID, is_captain: false, roles: [] },
      { person_id: EVE_ID, is_captain: false, roles: [] },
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
