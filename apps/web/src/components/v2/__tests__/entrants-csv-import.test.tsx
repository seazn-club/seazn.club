// G5 T2 (items #328 #329): the CSV import, driven through the real EntrantsPanel handlers with the hook harness, and the
// body it POSTs then run through the server's own `CreateEntrants` schema (the consumer) rather than a literal.
//
//   #329 a file used to create every unknown player with its own POST /persons BEFORE the entrants request, so any
//        refusal left the players behind. Now the whole file is ONE request carrying each new player inline
//        (`new_person`), which the server creates in the entrants' transaction: a refusal writes nothing, and the same
//        body goes out again unchanged.
//   #328 a name the division already holds (or the file lists twice) is left out and SAID, so the same file twice is no
//        longer one 409 for the whole batch; a file nothing can be added from makes no request at all.
//
// Every count below is a POST count, never "no call seen": a vacuous run reports zero requests of both kinds.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { EntrantsPanel } from "@/components/v2/entrants-panel";
import { CreateEntrants } from "@/server/api-v1/schemas";
import { plural as pluralRuntime, t as tRuntime } from "@/lib/i18n-runtime";
import type { Dict } from "@/lib/i18n-constants";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const api = vi.hoisted(() => ({
  /** The people Players holds. */
  directory: [] as { id: string; full_name: string; dob: null; gender: null }[],
  /** How many times Players was read (the mount, and again after an import that landed). */
  personsLoaded: 0,
  /** Every write the panel made. */
  writes: [] as { url: string; method: string; json: unknown }[],
  /** When set, the next POST to /entrants is refused with this. */
  refuse: null as null | { message: string; status: number; code: string },
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual, // ApiV1Error stays the REAL class.
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
      const method = options?.method ?? "GET";
      if (url.startsWith("/api/v1/persons?")) {
        api.personsLoaded++;
        return { items: api.directory, nextCursor: null };
      }
      if (method !== "GET") {
        api.writes.push({ url, method, json: options?.json });
        if (url.endsWith("/entrants") && api.refuse) {
          const failure = api.refuse;
          api.refuse = null;
          throw new actual.ApiV1Error(failure.message, failure.status, failure.code, {});
        }
        if (url.endsWith("/entrants")) return (options!.json as { display_name: string }[]).map((e, i) => ({ id: `e-${i}`, display_name: e.display_name }));
        // POST /persons answers the person it made, as the real route does.
        if (url === "/api/v1/persons") return { id: `p-${api.writes.length}`, full_name: (options!.json as { full_name: string }).full_name };
        return {};
      }
      return [];
    }),
  };
});

const EN = en as unknown as Dict;
const BEN_ID = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const INDIVIDUAL: EffectiveEntrantModel = { kinds: ["individual"], defaultKind: "individual", squadNumbers: false, captain: false, maxTeamMembers: null };
const flush = () => new Promise((r) => setTimeout(r, 0));

type Row = { name: string; dob?: string; gender?: string; team?: string; seed?: number; squad_number?: number };
const entrant = (id: string, display_name: string, status = "registered") => ({
  id, division_id: "div-1", kind: "individual", team_id: null, display_name, seed: null, status, badge_url: null, members: [],
});

const entrantsPosts = () => api.writes.filter((w) => w.url === "/api/v1/divisions/div-1/entrants" && w.method === "POST");
const personsPosts = () => api.writes.filter((w) => w.url === "/api/v1/persons");

async function mount(entrants: unknown[] = [], model: EffectiveEntrantModel = INDIVIDUAL, { waitForPlayers = true } = {}) {
  api.personsLoaded = 0;
  const island = renderIsland(EntrantsPanel, {
    divisionId: "div-1",
    entrants,
    canEdit: true,
    positionGroups: [],
    roles: [],
    eligibility: { category: null, age_min: null, age_max: null, eligibility_note: null },
    entrantModel: model,
    viewerPlan: "community" as const,
    divisionStatus: "setup",
  } as never);
  if (waitForPlayers) {
    await vi.waitFor(() => expect(api.personsLoaded, "premise: Players was read").toBeGreaterThan(0));
    await flush(); // setPersons has re-rendered, so the handler below closes over the loaded directory
  }
  const byTestId = (id: string) => island.tree().find((el) => propsOf(el)["data-testid"] === id);
  const importFile = async (rows: Row[]) => {
    const form = island.tree().find((el) => propsOf(el).importControls !== undefined)!;
    const csv = propsOf(form).importControls as ReactElement;
    await (propsOf(csv).onImport as (rows: Row[]) => Promise<void>)(rows);
    await flush();
  };
  return { island, byTestId, importFile };
}

beforeEach(() => {
  api.directory = [];
  api.writes = [];
  api.refuse = null;
});

describe("CSV import: one request, validated before anything is written", () => {
  it("a fresh file is ONE entrants request with each new player inline; no player is created on its own", async () => {
    api.directory = [{ id: BEN_ID, full_name: "Ben Okafor", dob: null, gender: null }];
    const panel = await mount();
    const readsBefore = api.personsLoaded;
    const file: Row[] = [{ name: "Asha Rao", dob: "1990-04-02", gender: "f" }, { name: "ben okafor" }, { name: "Chloe Martin" }];
    expect(file, "premise: three names in the file").toHaveLength(3);

    await panel.importFile(file);

    expect(personsPosts(), "no player is created by its own request").toHaveLength(0);
    expect(entrantsPosts(), "the whole file is one request").toHaveLength(1);
    const body = entrantsPosts()[0]!.json;
    const parsed = CreateEntrants.safeParse(body);
    expect(parsed.success, JSON.stringify(parsed.success ? null : parsed.error.issues)).toBe(true);
    const sent = body as { display_name: string; members: Record<string, unknown>[] }[];
    expect(sent.map((e) => e.display_name)).toEqual(["Asha Rao", "ben okafor", "Chloe Martin"]);
    // A name Players holds is that person (any case, spacing at the ends); every other name is created WITH the entrant.
    expect(sent[0]!.members).toEqual([{ new_person: { full_name: "Asha Rao", dob: "1990-04-02", gender: "f" }, is_captain: false, roles: [] }]);
    expect(sent[1]!.members).toEqual([{ person_id: BEN_ID, is_captain: false, roles: [] }]);
    expect(sent[2]!.members).toEqual([{ new_person: { full_name: "Chloe Martin" }, is_captain: false, roles: [] }]);

    // What landed is said, and Players is read again so the next import knows the people it just made.
    expect(textOf([panel.byTestId("entrants-import-done")!])).toBe(pluralRuntime(EN, "entrants.import.done", 3, "en"));
    expect(textOf([panel.byTestId("entrants-import-done")!])).toContain("3");
    expect(panel.byTestId("entrants-import-skipped")).toBeUndefined();
    expect(api.personsLoaded, "Players is re-read after the import").toBeGreaterThan(readsBefore);
  });

  it("a refused file leaves no player behind and the same body goes out again, unchanged", async () => {
    const panel = await mount();
    const file: Row[] = [{ name: "Asha Rao" }, { name: "Ben Okafor" }];
    api.refuse = { message: "Online play takes individual entrants only", status: 422, code: "ENTRANT_KIND_NOT_ALLOWED" };

    await panel.importFile(file);

    expect(entrantsPosts(), "the one request was made and refused").toHaveLength(1);
    expect(personsPosts(), "a refusal creates no player").toHaveLength(0);
    expect(textOf([panel.byTestId("entrants-error")!])).toBe("Online play takes individual entrants only");
    expect(panel.byTestId("entrants-import-done"), "nothing is claimed as added").toBeUndefined();

    await panel.importFile(file);

    expect(entrantsPosts()).toHaveLength(2);
    expect(entrantsPosts()[1]!.json, "the retry is the same body, so nothing was minted by the first try").toEqual(entrantsPosts()[0]!.json);
    expect(panel.byTestId("entrants-error"), "an accepted import clears the refusal").toBeUndefined();
    expect(panel.byTestId("entrants-import-done")).toBeDefined();
  });

  it("a name the division holds, or the file lists twice, is left out and said; a withdrawn namesake does not count", async () => {
    const panel = await mount([entrant("e1", "Asha Rao"), entrant("e2", "Ben Okafor", "withdrawn")]);
    const file: Row[] = [{ name: "Asha Rao" }, { name: "Ben Okafor" }, { name: "Chloe Martin" }, { name: "  chloe   MARTIN " }];

    await panel.importFile(file);

    expect(entrantsPosts()).toHaveLength(1);
    const sent = entrantsPosts()[0]!.json as { display_name: string }[];
    expect(sent.map((e) => e.display_name), "Asha is live (left out), Ben left the field (added), the second Chloe repeats the first").toEqual(["Ben Okafor", "Chloe Martin"]);
    const skipped = textOf([panel.byTestId("entrants-import-skipped")!]);
    expect(skipped).toContain("Asha Rao");
    expect(skipped).toContain("chloe   MARTIN");
    expect(skipped).toBe(pluralRuntime(EN, "entrants.import.alreadyIn", 2, "en", { names: "Asha Rao, chloe   MARTIN" }));
    expect(textOf([panel.byTestId("entrants-import-done")!])).toBe(pluralRuntime(EN, "entrants.import.done", 2, "en"));

    // The same file again once all three are in: no request at all, every name said.
    const again = await mount([entrant("e1", "Asha Rao"), entrant("e2", "Ben Okafor"), entrant("e3", "Chloe Martin")]);
    const before = api.writes.length;
    await again.importFile([{ name: "Asha Rao" }, { name: "Ben Okafor" }, { name: "Chloe Martin" }]);
    expect(api.writes.length - before, "nothing can be added, so nothing is sent").toBe(0);
    const all = textOf([again.byTestId("entrants-import-skipped")!]);
    expect(all).toBe(pluralRuntime(EN, "entrants.import.alreadyIn", 3, "en", { names: "Asha Rao, Ben Okafor, Chloe Martin" }));
    expect(all).toContain("3");
    expect(again.byTestId("entrants-import-done")).toBeUndefined();
  });

  it("a file the division cannot hold stops before any write, said in words; before Players has loaded it does nothing", async () => {
    const panel = await mount();
    await panel.importFile([{ name: "Asha Rao", team: "Gold Stars" }, { name: "Ben Okafor", team: "Gold Stars" }]);

    expect(api.writes, "a team file on an individual-only division makes no request of any kind").toHaveLength(0);
    expect(textOf([panel.byTestId("entrants-error")!])).toBe(tRuntime(EN, "entrants.import.noKind", { wanted: "team", allowed: "individual" }));

    // The sequence: the next, valid, file goes through and the refusal is gone.
    await panel.importFile([{ name: "Asha Rao" }]);
    expect(entrantsPosts()).toHaveLength(1);
    expect(panel.byTestId("entrants-error")).toBeUndefined();

    // A directory that has not loaded would make every name look new: the import waits for it (the button is off, and
    // the handler refuses too).
    api.writes = [];
    const early = await mount([], INDIVIDUAL, { waitForPlayers: false });
    await early.importFile([{ name: "Dev Patel" }]);
    expect(api.writes, "Players has not loaded yet").toHaveLength(0);
  });
});
