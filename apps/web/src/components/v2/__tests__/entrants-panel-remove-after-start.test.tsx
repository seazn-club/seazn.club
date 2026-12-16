// G5 #59 (owner D1): after Start a mistaken entrant could only be withdrawn or disqualified. The page now hands the panel WHO the server would still
// delete (`removableIds`, the delete's own read), and each such row's opened card offers "Remove (added by mistake)". This is the inert-seam proof
// (AGENTS.md class 1): the panel's real row prop, the real row's button, the real confirm, and the DELETE it sends - plus the refusal coming back
// through the panel's own error line in the organiser's language. The rule itself (which entrants, which formats) is proved against a real database by
// server/usecases/__tests__/entrant-remove-after-start.test.ts; the page's hand-off by the wiring test in the division page's __tests__.
// Driven with `_hook-harness.tsx`'s `renderIsland` in two levels (the panel, then the row element it renders), as entrants-panel-disqualify.test.tsx does.
// single-sport: none - the Entrants panel reads no sport.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { EntrantsPanel, EntrantTableRow, type EntrantsPanelEligibility } from "@/components/v2/entrants-panel";
import { ApiV1Error } from "@/lib/client-v1";
import { ROUND_ROBIN_REFUSALS } from "@/lib/roundrobin-refusals";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
const confirmMock = vi.hoisted(() => vi.fn<(opts: unknown) => Promise<boolean>>(async () => false));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => confirmMock }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

type Call = { url: string; options?: { method?: string; json?: unknown } };
const wire = vi.hoisted(() => ({ calls: [] as unknown[], reject: null as null | Error }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
      wire.calls.push({ url, options });
      if (wire.reject && options?.method === "DELETE") throw wire.reject;
      if (url.startsWith("/api/v1/entrants/") && options?.method === undefined) return { members: [] };
      return { items: [], nextCursor: null };
    }),
  };
});
const writes = () => (wire.calls as Call[]).filter((c) => c.options?.method !== undefined && c.options.method !== "GET");

const NO_ELIGIBILITY: EntrantsPanelEligibility = { category: null, age_min: null, age_max: null, eligibility_note: null };
const MODEL: EffectiveEntrantModel = { kinds: ["individual", "pair", "team"], defaultKind: "individual", squadNumbers: true, captain: true, maxTeamMembers: null };
const entrant = (id: string, display_name: string) => ({
  id,
  division_id: "div-1",
  kind: "individual",
  team_id: null,
  display_name,
  seed: null,
  status: "registered",
  badge_url: null,
  members: [],
});

const REMOVE = "entrant-row-remove";
const byTestid = (tree: ReactElement[], testid: string) => tree.filter((e) => propsOf(e)["data-testid"] === testid);

/** The panel, and its row for `id` rendered as its own island and OPENED the way an organiser opens it (the disclosure). */
function mount(over: Record<string, unknown> = {}) {
  const panel = renderIsland(EntrantsPanel, {
    divisionId: "div-1",
    entrants: [entrant("e1", "Rohan Nair"), entrant("e2", "Asha Rao")],
    canEdit: true,
    positionGroups: [],
    roles: [],
    eligibility: NO_ELIGIBILITY,
    entrantModel: MODEL,
    viewerPlan: "community" as const,
    divisionStatus: "active",
    ...over,
  } as never);
  const rowElement = (id: string) => {
    const el = panel.tree().find((e) => e.type === EntrantTableRow && (propsOf(e).entrant as { id?: string } | undefined)?.id === id);
    if (el === undefined) throw new Error(`no entrants row element for ${id}`);
    return el;
  };
  const openRow = (id: string) => {
    const row = renderIsland(EntrantTableRow as never, propsOf(rowElement(id)) as never);
    const toggle = byTestid(row.tree(), "entrant-row-disclosure");
    expect(toggle, `row ${id}: one disclosure to press`).toHaveLength(1);
    void (propsOf(toggle[0]!).onClick as () => Promise<void>)();
    return row;
  };
  return { panel, rowElement, openRow };
}

beforeEach(() => {
  wire.calls.length = 0;
  wire.reject = null;
  confirmMock.mockReset();
  confirmMock.mockImplementation(async () => false);
});

describe("Entrants panel: Remove (added by mistake) after Start", () => {
  it("offers it in the opened card of exactly the entrants the page said the server would accept, and the action cell stays Withdraw + Disqualify", () => {
    const { rowElement, openRow } = mount({ removableIds: ["e1"] });
    expect(propsOf(rowElement("e1")).removable, "e1 was named").toBe(true);
    expect(propsOf(rowElement("e2")).removable, "e2 was not").toBe(false);

    const open1 = openRow("e1").tree();
    const btn = byTestid(open1, REMOVE);
    expect(btn, "exactly one Remove on the named entrant's card").toHaveLength(1);
    expect(textOf(btn[0]!)).toBe(en["entrants.row.remove"]);
    expect(propsOf(btn[0]!).title).toBe(en["entrants.row.removeHint"]);
    expect(byTestid(open1, "entrant-row-disqualify"), "Disqualify is still there beside Withdraw (the action cell is not widened)").toHaveLength(1);
    expect(byTestid(open1, "entrant-row-delete"), "the setup Delete is not what a started division offers").toHaveLength(0);

    expect(byTestid(openRow("e2").tree(), REMOVE), "an entrant the server did not name is offered nothing").toHaveLength(0);
  });

  it("is offered to nobody when the page named nobody (a ladder, a knockout, a played entrant) or sent no list at all", () => {
    for (const over of [{ removableIds: [] }, {}]) {
      const { openRow } = mount(over);
      let opened = 0;
      for (const id of ["e1", "e2"]) {
        expect(byTestid(openRow(id).tree(), REMOVE), JSON.stringify(over)).toHaveLength(0);
        opened++;
      }
      expect(opened).toBe(2);
    }
  });

  it("asks first (signed words, danger tone); a cancelled confirm sends nothing, a confirmed one sends exactly one DELETE for that entrant", async () => {
    const { openRow } = mount({ removableIds: ["e1"] });
    const btn = byTestid(openRow("e1").tree(), REMOVE)[0]!;

    await (propsOf(btn).onClick as () => Promise<void>)();
    expect(confirmMock, "one confirm").toHaveBeenCalledTimes(1);
    const opts = confirmMock.mock.calls[0]![0] as { title: string; body: string; confirmLabel: string; tone: string };
    expect(opts).toEqual({ title: "Remove Rohan Nair?", body: en["confirm.removeEntrant.body"], confirmLabel: "Remove entrant", tone: "danger" });
    expect(writes(), "cancelled: nothing was sent").toHaveLength(0);

    confirmMock.mockImplementation(async () => true);
    await (propsOf(btn).onClick as () => Promise<void>)();
    expect(writes(), "confirmed: one DELETE for e1 and nothing else").toEqual([{ url: "/api/v1/entrants/e1", options: { method: "DELETE" } }]);
  });

  it("a refusal (a first score landed since the page was read) is said by its code, in the organiser's language, on the panel's error line", async () => {
    const { panel, openRow } = mount({ removableIds: ["e1"] });
    const sentence = ROUND_ROBIN_REFUSALS.ENTRANT_HAS_PLAYED;
    wire.reject = new ApiV1Error(sentence.en, 409, "ENTRANT_HAS_PLAYED", { withdraw: true });
    confirmMock.mockImplementation(async () => true);
    await (propsOf(byTestid(openRow("e1").tree(), REMOVE)[0]!).onClick as () => Promise<void>)();
    const line = byTestid(panel.tree(), "entrants-error");
    expect(line, "the refusal is on screen").toHaveLength(1);
    expect(textOf(line[0]!).trim()).toBe(en[sentence.key]);
  });
});
