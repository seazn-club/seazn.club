// G5 re-review 2, the seat picker's follow-ups, on the ONE picker block the pair, team and individual forms share (`seatedPicker` in
// `NewEntrantFields`). Every case runs for all three kinds, because they are three renderings of one block and a fix to one that
// misses another is the defect:
//   - m3: a pick clears the search (it used to stay, so the list under a successful pick said "No player matches that search" and
//     "+ New player" opened prefilled with the name just seated, which Add then refused as the same name twice);
//   - m4: the chips and the seat's remove button are 44px on a phone (`max-md:` only: desktop is unchanged);
//   - m5: a chip is not a toggle, so it carries no `aria-pressed` (a screen reader said "toggle button, not pressed"); the KIND
//     chips, which are toggles, keep it;
//   - m6: the players seated go with the organiser to another kind, as many as the new kind takes.
// Driven through the real handlers with the hook harness (vitest runs `environment: "node"`: no DOM). What it cannot see, and the
// class-name checks below only stand in for: that the tap area really measures 44px, and that nothing overflows at 320px.
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { NewEntrantFields } from "@/components/v2/entrants-panel";
import { NewPlayerDialog } from "@/components/v2/new-player-dialog";
import { CreateEntrant } from "@/server/api-v1/schemas";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const api = vi.hoisted(() => ({ answers: [] as (() => unknown)[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string }) => {
      if (url === "/api/v1/persons" && options?.method === "POST") {
        const answer = api.answers.shift();
        if (!answer) throw new Error("no POST /persons answer queued");
        return answer();
      }
      throw new Error(`unexpected apiV1 ${options?.method ?? "GET"} ${url}`);
    }),
  };
});

type Kind = "individual" | "pair" | "team";
const KINDS: Kind[] = ["individual", "pair", "team"];
const MODEL = (maxTeamMembers: number | null = null): EffectiveEntrantModel => ({
  kinds: ["individual", "pair", "team"],
  defaultKind: "individual",
  squadNumbers: false,
  captain: false,
  maxTeamMembers,
});
const STAMP = "2026-12-01T10:00:00.000Z";
const person = (id: string, full_name: string) => ({ id, full_name, dob: null, gender: null, created_at: STAMP });
// The server's `person_id` is a uuid.
const CY_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const DEE_ID = "0b9d3d9e-6b36-4b5a-9e1a-3d2f2f3a4b11";
const AL_ID = "1f0f8a52-3c1d-4e0a-8c6e-5a1b2c3d4e5f";
const EVE_ID = "3f2b8c1e-5d6a-4b7c-9e0f-1a2b3c4d5e6f";
const bare = (full_name: string) => ({ full_name, dob: null, gender: null, consent: { public_name: false, public_photo: false } });
const flush = () => new Promise((r) => setTimeout(r, 0));

afterEach(() => vi.unstubAllGlobals());

function mount(kind: Kind, over: Record<string, unknown> = {}) {
  api.answers = [];
  const sent: Record<string, unknown>[] = [];
  const props = {
    persons: [person(CY_ID, "Cy Dee"), person(DEE_ID, "Dee Fox"), person(AL_ID, "Al Ray")],
    personsReady: true,
    entrantModel: MODEL(),
    busy: false,
    onSubmit: async (payload: Record<string, unknown>) => {
      sent.push(payload);
      return { id: "e-new" };
    },
    ...over,
  };
  const island = renderIsland(NewEntrantFields, props as never);
  const find = (match: (el: ReactElement) => boolean) => island.tree().find(match);
  const byTestId = (id: string) => find((el) => propsOf(el)["data-testid"] === id);
  const tap = (el: ReactElement | undefined) => (propsOf(el!).onClick as () => void)();
  const kindChip = (k: Kind) => find((el) => el.type === "button" && propsOf(el)["data-kind"] === k);
  const pickKind = (k: Kind) => tap(kindChip(k));
  const state = { kind };
  if (kind !== "individual") {
    // Every form starts on the model's default kind; the others are reached through the kind chips, as an organiser does.
    pickKind(kind);
  }
  const chips = () => island.tree().filter((el) => el.type === "button" && propsOf(el)["data-person"] !== undefined);
  const chip = (id: string) => chips().find((el) => propsOf(el)["data-person"] === id);
  /** The testid root of the CURRENT kind's picker (`entrants-add-<kind>`). */
  const root = () => `entrants-add-${state.kind}`;
  const search = () => byTestId(`${root()}-search`)!;
  const typeInto = (value: string) => (propsOf(search()).onChange as (e: unknown) => void)({ target: { value } });
  const seatIds = () =>
    island.tree().filter((el) => el.type === "li" && propsOf(el)["data-filled"] === "true").map((el) => propsOf(el)["data-person"] as string);
  const removes = () => island.tree().filter((el) => new RegExp(`^${root()}-remove-\\d+$`).test(String(propsOf(el)["data-testid"])));
  const switchTo = (k: Kind) => {
    pickKind(k);
    state.kind = k;
  };
  const newOpen = () => byTestId(state.kind === "pair" ? "entrants-add-pair-new-open" : "new-player-open");
  const panel = () => find((el) => el.type === NewPlayerDialog);
  const panelProps = () => {
    const el = panel();
    if (!el) throw new Error("the New player panel is not open");
    return propsOf(el) as unknown as Parameters<typeof NewPlayerDialog>[0] & { initialName?: string };
  };
  const nameValue = () => propsOf(byTestId("entrants-add-name")!).value;
  const typeName = (value: string) => (propsOf(byTestId("entrants-add-name")!).onChange as (e: unknown) => void)({ target: { value } });
  const add = () => tap(byTestId("entrants-add-submit"));
  return { island, sent, find, byTestId, tap, kindChip, chips, chip, root, search, typeInto, seatIds, removes, switchTo, newOpen, panel, panelProps, nameValue, typeName, add };
}

/** The class tokens of an element, so a variant is matched whole (`max-md:min-h-11` never matches inside `xmax-md:min-h-11`). */
const classTokens = (el: ReactElement | undefined): string[] => String(propsOf(el!).className ?? "").split(/\s+/).filter(Boolean);

describe.each(KINDS)("the %s picker (the one seat block, three kinds)", (kind) => {
  it("m3: a pick clears the search, so no 'no match' line follows it and + New player opens blank", () => {
    const f = mount(kind);
    f.typeInto("Fox");
    expect(f.chips().map((el) => propsOf(el)["data-person"]), "premise: the search lists just her").toEqual([DEE_ID]);
    f.tap(f.chip(DEE_ID));
    expect(f.seatIds(), "premise: she is seated").toEqual([DEE_ID]);
    expect(propsOf(f.search()).value, "the search is empty").toBe("");
    expect(f.byTestId(`${f.root()}-no-match`), "no 'No player matches' line under a successful pick").toBeUndefined();
    expect(f.chips().length, "the list is back: the players not yet seated").toBeGreaterThanOrEqual(2);
    (propsOf(f.newOpen()!).onClick as () => void)();
    expect(f.panelProps().initialName, "the panel opens blank, not with the name just seated").toBe("");
  });

  it("m3: a player made in the New player panel clears the search as well", async () => {
    const f = mount(kind);
    f.typeInto("Eve");
    (propsOf(f.newOpen()!).onClick as () => void)();
    expect(f.panelProps().initialName, "premise: the panel opened with the search").toBe("Eve");
    api.answers.push(() => person(EVE_ID, "Eve Stone"));
    await f.panelProps().onCreate(bare("Eve Stone"), null);
    await flush();
    expect(f.seatIds(), "premise: the new player took the seat").toEqual([EVE_ID]);
    expect(propsOf(f.search()).value).toBe("");
  });

  it("m3: a tap that seats nobody (a held player) leaves the search alone", () => {
    const f = mount(kind, { heldBy: (id: string) => (id === DEE_ID ? [{ person_id: id, entrant_id: "e-1", entrant_name: "Red", entrant_kind: "team" }] : []) });
    f.typeInto("Fox");
    expect(propsOf(f.chip(DEE_ID)!).disabled, "premise: she is held, so her chip is off").toBe(true);
    // A stale handler reaching `seatPlayer` for a held player seats nobody, so it has no reason to wipe what was typed.
    f.tap(f.chip(DEE_ID));
    expect(f.seatIds()).toEqual([]);
    expect(propsOf(f.search()).value).toBe("Fox");
  });

  it("m4: the chips and the seat's remove button are 44px tall on a phone, and only there", () => {
    const f = mount(kind);
    expect(f.chips().length, "anti-vacuity: there are chips to size").toBeGreaterThanOrEqual(3);
    for (const chip of f.chips()) expect(classTokens(chip), "a chip").toContain("max-md:min-h-11");
    f.tap(f.chip(CY_ID));
    expect(f.removes().length, "anti-vacuity: there is a remove button to size").toBe(1);
    const tokens = classTokens(f.removes()[0]);
    expect(tokens).toEqual(expect.arrayContaining(["max-md:h-11", "max-md:w-11"]));
    // Desktop keeps the compact size it had: the phone size is a `max-md:` variant on top of it, not a replacement.
    expect(tokens).toEqual(expect.arrayContaining(["h-9", "w-9"]));
  });

  it("m5: a chip is not a toggle, so it carries no aria-pressed", () => {
    const f = mount(kind);
    expect(f.chips().length, "anti-vacuity: the walk reached the chips").toBeGreaterThanOrEqual(3);
    for (const chip of f.chips()) expect(Object.keys(propsOf(chip)), `chip ${String(propsOf(chip)["data-person"])}`).not.toContain("aria-pressed");
  });
});

describe("m5: the kind chips ARE toggles and keep aria-pressed", () => {
  it("the active kind reads pressed, the others not", () => {
    const f = mount("individual");
    const pressed = () => KINDS.map((k) => propsOf(f.kindChip(k)!)["aria-pressed"]);
    expect(pressed()).toEqual([true, false, false]);
    f.tap(f.kindChip("team"));
    expect(pressed()).toEqual([false, false, true]);
  });
});

describe("m6: the players seated go with the organiser to another kind", () => {
  it("an individual's pick becomes a pair's first player, and the pair is a body the server's CreateEntrant accepts", async () => {
    const f = mount("individual");
    f.tap(f.chip(CY_ID));
    expect(f.seatIds()).toEqual([CY_ID]);
    f.switchTo("pair");
    expect(f.seatIds(), "Cy Dee is still seated, now as Player 1").toEqual([CY_ID]);
    f.tap(f.chip(DEE_ID));
    expect(f.nameValue(), "the pair's name follows its two players").toBe("Cy Dee & Dee Fox");
    f.add();
    await flush();
    expect(f.sent).toHaveLength(1);
    expect(f.sent[0]).toEqual({
      kind: "pair",
      display_name: "Cy Dee & Dee Fox",
      seed: null,
      members: [CY_ID, DEE_ID].map((person_id) => ({ person_id, is_captain: false, roles: [] })),
    });
    expect(CreateEntrant.safeParse(f.sent[0]).success).toBe(true);
  });

  it("a team's squad keeps its first two players as a pair, and nobody left out comes back later", () => {
    const f = mount("team");
    for (const id of [CY_ID, DEE_ID, AL_ID]) f.tap(f.chip(id));
    expect(f.seatIds(), "premise: a squad of three, in the order picked").toEqual([CY_ID, DEE_ID, AL_ID]);
    f.switchTo("pair");
    expect(f.seatIds(), "the first two are the pair").toEqual([CY_ID, DEE_ID]);
    expect(f.chips().map((el) => propsOf(el)["data-person"]), "the third is back among the chips").toEqual([AL_ID]);
    f.switchTo("team");
    expect(f.seatIds(), "back on team: the pair's two - the third was not kept on a hidden shelf").toEqual([CY_ID, DEE_ID]);
  });

  it("a pair becomes the start of a squad, which can take more players", () => {
    const f = mount("pair");
    f.tap(f.chip(CY_ID));
    f.tap(f.chip(DEE_ID));
    f.switchTo("team");
    expect(f.seatIds()).toEqual([CY_ID, DEE_ID]);
    f.tap(f.chip(AL_ID));
    expect(f.seatIds(), "a third player: a team has no two-seat limit").toEqual([CY_ID, DEE_ID, AL_ID]);
  });

  it("a squad becomes an individual with its first player, and a pair with the first of its two", () => {
    const f = mount("team");
    for (const id of [CY_ID, DEE_ID, AL_ID]) f.tap(f.chip(id));
    f.switchTo("individual");
    expect(f.seatIds()).toEqual([CY_ID]);
    const g = mount("pair");
    g.tap(g.chip(DEE_ID));
    g.tap(g.chip(AL_ID));
    g.switchTo("individual");
    expect(g.seatIds()).toEqual([DEE_ID]);
  });

  it("a team capped below the number carried keeps only what the cap allows", () => {
    const f = mount("pair", { entrantModel: MODEL(1) });
    f.tap(f.chip(CY_ID));
    f.tap(f.chip(DEE_ID));
    f.switchTo("team");
    expect(f.seatIds(), "a squad maximum of one").toEqual([CY_ID]);
  });

  it("with nobody seated a switch seats nobody, and the typed name is the organiser's", () => {
    const f = mount("individual");
    f.typeName("Walk-in");
    f.switchTo("team");
    expect(f.seatIds()).toEqual([]);
    expect(f.nameValue()).toBe("Walk-in");
    f.switchTo("pair");
    expect(f.seatIds()).toEqual([]);
  });
});
