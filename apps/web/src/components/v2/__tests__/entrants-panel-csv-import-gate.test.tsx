// RS011 review fix 5: the bulk CSV import path (`CsvImport`'s `onImport`)
// used to call plain `run(...)`, not the `runGated(...)` wrapper its 3
// sibling roster-write call sites in this file use (`AddEntrantForm`'s
// onSubmit, a row's onPatch, sync-from-squad). The server gate still fired,
// but a violation surfaced only as a generic red error banner with no path
// to override except falling back to one-at-a-time adds. This proves the
// SAME 422 `ELIGIBILITY_VIOLATION` that opens `EligibilityOverrideDialog`
// for the other 3 paths now opens it for the bulk CSV path too.
//
// G5 T2 (#329): the import no longer creates a player with its own request before the entrants request - each unknown name
// rides INLINE (`new_person`) and the server creates it in the entrants' transaction. The second test below therefore proves
// the retry after a confirmed override is the SAME body (nothing minted by the first try, nothing minted twice by the retry),
// where it used to count the one POST /persons the old shape made.
import { describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { EntrantsPanel, type EntrantsPanelEligibility } from "@/components/v2/entrants-panel";
import { EligibilityOverrideDialog } from "@/components/v2/eligibility-override-dialog";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({
  useConfirm: () => vi.fn(async () => false),
}));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const api = vi.hoisted(() => ({
  calls: [] as { url: string; options?: { method?: string; json?: unknown } }[],
}));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual, // ApiV1Error stays the REAL class.
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
      api.calls.push({ url, options });
      if (url.startsWith("/api/v1/persons?")) return { items: [], nextCursor: null };
      if (url === "/api/v1/clubs") return [];
      if (url === "/api/v1/teams") return [];
      if (url.includes("/roster")) return [];
      if (url === "/api/v1/persons" && options?.method === "POST") {
        const body = options.json as { full_name: string };
        return { id: `p-${api.calls.length}`, full_name: body.full_name };
      }
      if (url.endsWith("/entrants") && options?.method === "POST") {
        // Round-2 review regression: only reject when NO override is
        // present, so a test can drive the confirm-retry to completion and
        // observe what the retried closure actually does (rather than only
        // ever seeing the dialog open, which the original fix-5 test did).
        const body = options.json as Array<{ eligibility_override?: unknown }>;
        if (body.some((e) => e.eligibility_override)) return []; // the route answers the created rows
        throw new actual.ApiV1Error(
          "eligibility violation",
          422,
          "ELIGIBILITY_VIOLATION",
          {
            violations: [
              { code: "AGE_TOO_OLD", message: "Too old for this division.", playerIndex: 1, playerName: "Vet Player" },
            ],
            warnings: [],
          },
        );
      }
      return {};
    }),
  };
});

const NO_ELIGIBILITY: EntrantsPanelEligibility = {
  category: null,
  age_min: null,
  age_max: null,
  eligibility_note: null,
};

const MODEL: EffectiveEntrantModel = {
  kinds: ["individual", "pair", "team"],
  defaultKind: "individual",
  squadNumbers: true,
  captain: true,
  maxTeamMembers: null,
};

function panelProps() {
  return {
    divisionId: "div-1",
    entrants: [],
    canEdit: true,
    positionGroups: [],
    roles: [],
    eligibility: NO_ELIGIBILITY,
    entrantModel: MODEL,
    viewerPlan: "community" as const,
    divisionStatus: "setup",
  };
}

function findDialogElement(tree: ReturnType<ReturnType<typeof renderIsland>["tree"]>) {
  const el = tree.find((e) => e.type === EligibilityOverrideDialog);
  if (!el) throw new Error("EligibilityOverrideDialog element not found in tree");
  return el;
}

// `CsvImport` is passed to `AddEntrantForm` as its `importControls` PROP, not
// as `children` — `walk()` (the hook harness's flattener) only recurses into
// `.children`, so `<CsvImport/>` never shows up as its own entry in the
// walked tree. Reach it via the ONE element carrying an `importControls`
// prop (`AddEntrantForm`, also unexpanded — the harness renders `EntrantsPanel`
// only, one level deep) instead.
/** The import waits for Players (a name is matched against it): the CSV control's `personsReady` says it has. */
async function playersLoaded(island: { tree: () => ReactElement[] }) {
  await vi.waitFor(() => {
    const formEl = island.tree().find((e) => propsOf(e).importControls !== undefined)!;
    expect(propsOf(propsOf(formEl).importControls as ReactElement).personsReady).toBe(true);
  });
}

function findCsvOnImport(tree: ReturnType<ReturnType<typeof renderIsland>["tree"]>) {
  const formEl = tree.find((e) => propsOf(e).importControls !== undefined);
  if (!formEl) throw new Error("AddEntrantForm element (importControls prop) not found in tree");
  const csvEl = propsOf(formEl).importControls as ReactElement;
  return propsOf(csvEl).onImport as (rows: { name: string }[]) => Promise<unknown>;
}

describe("EntrantsPanel — bulk CSV import routes an ELIGIBILITY_VIOLATION through the override dialog (RS011 review fix 5)", () => {
  it("a 422 from the bulk create opens EligibilityOverrideDialog, not just the generic error banner", async () => {
    api.calls.length = 0;
    const island = renderIsland(EntrantsPanel, panelProps());
    await playersLoaded(island);

    expect(propsOf(findDialogElement(island.tree())).open).toBe(false);

    const onImport = findCsvOnImport(island.tree());
    // Fire and don't await to completion — runGated's promise stays pending
    // until the dialog is answered, exactly the behaviour under test.
    void onImport([{ name: "Vet Player" }]);

    await vi.waitFor(() => {
      expect(propsOf(findDialogElement(island.tree())).open).toBe(true);
    });
    const dialogProps = propsOf(findDialogElement(island.tree()));
    expect(dialogProps.violations).toEqual([
      expect.objectContaining({ code: "AGE_TOO_OLD", playerName: "Vet Player" }),
    ]);

    // Clean up: cancel the pending gate so the fired-and-forgotten promise
    // above settles instead of leaking into the next test.
    (dialogProps.onCancel as () => void)();
    await vi.waitFor(() => {
      expect(propsOf(findDialogElement(island.tree())).open).toBe(false);
    });
  });

  // Round-2 review regression: `runGated` re-invokes the SAME closure on a confirmed retry. The original fix-5 shape resolved
  // people INSIDE it, against a stale `persons` snapshot, silently minting a second, orphaned person per CSV row on every
  // override confirm. G5 T2 removed the person requests altogether: nothing is created by the client, and the retry is a pure
  // resubmit of the first body with the override added.
  it("confirming the override creates no player and re-sends the same body with the override added", async () => {
    api.calls.length = 0;
    const island = renderIsland(EntrantsPanel, panelProps());
    await playersLoaded(island);

    const onImport = findCsvOnImport(island.tree());
    void onImport([{ name: "Vet Player" }]);

    await vi.waitFor(() => {
      expect(propsOf(findDialogElement(island.tree())).open).toBe(true);
    });
    const personPosts = () => api.calls.filter((c) => c.url === "/api/v1/persons" && c.options?.method === "POST").length;
    expect(personPosts(), "no player is created by its own request").toBe(0);

    const dialogProps = propsOf(findDialogElement(island.tree()));
    (dialogProps.onConfirm as (reason: string) => void)("confirmed by organiser");

    await vi.waitFor(() => {
      expect(propsOf(findDialogElement(island.tree())).open).toBe(false);
    });
    expect(personPosts(), "the confirmed retry creates none either").toBe(0);

    // The retried entrants POST carried the override: a real second network call, not a no-op.
    const entrantsCalls = api.calls.filter((c) => c.url.endsWith("/entrants") && c.options?.method === "POST");
    expect(entrantsCalls).toHaveLength(2); // first (422) + retry (succeeds)
    const firstBody = entrantsCalls[0]!.options!.json as Array<{ eligibility_override?: unknown; members: unknown[] }>;
    const retryBody = entrantsCalls[1]!.options!.json as Array<{ eligibility_override?: { reason: string }; members: unknown[] }>;
    expect(retryBody[0]!.eligibility_override).toEqual({ reason: "confirmed by organiser" });
    expect(firstBody[0]!.members, "the new player rides inline").toEqual([{ new_person: { full_name: "Vet Player" }, is_captain: false, roles: [] }]);
    expect(retryBody[0]!.members, "the retry sends the same player, not a second one").toEqual(firstBody[0]!.members);
  });
});
