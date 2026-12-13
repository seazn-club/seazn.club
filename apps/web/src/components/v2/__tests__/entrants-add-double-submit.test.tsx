// BUG 7 (P0 walkthrough): the Add button's `busy` disable lands a render late, and while the eligibility override
// dialog waits on the organiser the panel is not busy at all - so a second tap sent a second entrant. Driven through
// the real form handlers with the shared hook harness (no DOM here); the override path goes through the real panel.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { EntrantsPanel, ExistingTeamFields, NewEntrantFields } from "@/components/v2/entrants-panel";
import { EligibilityOverrideDialog } from "@/components/v2/eligibility-override-dialog";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const net = vi.hoisted(() => ({ posts: [] as unknown[], answers: [] as (() => Promise<unknown>)[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
      if (url.endsWith("/entrants") && options?.method === "POST") {
        net.posts.push(options.json);
        return net.answers.shift()!();
      }
      if (url.startsWith("/api/v1/persons?")) return { items: [], nextCursor: null };
      return [];
    }),
  };
});
const { ApiV1Error } = await import("@/lib/client-v1");

const EN = en as unknown as Record<string, string>;
const MODEL: EffectiveEntrantModel = {
  kinds: ["individual"],
  defaultKind: "individual",
  squadNumbers: false,
  captain: false,
  maxTeamMembers: null,
};

const byTestId = (tree: ReactElement[], id: string) => tree.find((n) => propsOf(n)["data-testid"] === id);
const flush = () => new Promise((r) => setTimeout(r, 0));

/** A promise the test settles by hand. */
function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type Submit = (payload: Record<string, unknown>) => Promise<unknown>;

function mountNew(onSubmit: Submit) {
  const island = renderIsland(NewEntrantFields, { persons: [], entrantModel: MODEL, busy: false, onSubmit });
  const nameInput = () => island.tree().find((n) => n.type === "input" && propsOf(n).placeholder === EN["entrants.add.namePlaceholder.individual"])!;
  const type = (value: string) => (propsOf(nameInput()).onChange as (e: unknown) => void)({ target: { value } });
  const click = () => (propsOf(byTestId(island.tree(), "entrants-add-submit")!).onClick as () => Promise<void> | void)();
  const added = () => {
    const el = byTestId(island.tree(), "entrants-add-done");
    return el ? textOf([el]) : null;
  };
  return { island, type, click, added, value: () => propsOf(nameInput()).value as string };
}

beforeEach(() => {
  net.posts = [];
  net.answers = [];
});

describe("New entrant: one submit at a time", () => {
  it("two taps in one tick send one add", async () => {
    const gate = deferred<unknown>();
    const onSubmit = vi.fn<Submit>(() => gate.promise);
    const f = mountNew(onSubmit);
    f.type("Gold Stars");
    const first = f.click();
    const second = f.click();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    gate.resolve([{ id: "e1" }]);
    await Promise.all([first, second]);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("the guard is released once the add settles, so the next name can be added", async () => {
    const onSubmit = vi.fn<Submit>(async () => [{ id: "e1" }]);
    const f = mountNew(onSubmit);
    f.type("Gold Stars");
    await f.click();
    f.type("Blue Jays");
    await f.click();
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect((onSubmit.mock.calls[1]![0] as { display_name: string }).display_name).toBe("Blue Jays");
  });

  it("an add that throws releases the guard too", async () => {
    const onSubmit = vi.fn<Submit>(async () => [{ id: "e1" }]);
    onSubmit.mockRejectedValueOnce(new Error("offline"));
    const f = mountNew(onSubmit);
    f.type("Gold Stars");
    await expect(f.click()).rejects.toThrow("offline");
    await f.click();
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });
});

describe("New entrant: says what was added", () => {
  it("names the entrant after a successful add, and drops the line on the next typing", async () => {
    const f = mountNew(async () => [{ id: "e1" }]);
    expect(f.added()).toBeNull();
    f.type("Gold Stars");
    await f.click();
    expect(f.added()).toBe(EN["entrants.add.added"]!.replace("{name}", "Gold Stars"));
    f.type("B");
    expect(f.added()).toBeNull();
  });

  it("says nothing when the add did not land", async () => {
    const f = mountNew(async () => undefined);
    f.type("Gold Stars");
    await f.click();
    expect(f.added()).toBeNull();
  });
});

describe("Existing team: one submit at a time", () => {
  it("two taps in one tick send one add", async () => {
    const gate = deferred<unknown>();
    const onSubmit = vi.fn<Submit>(() => gate.promise);
    const island = renderIsland(ExistingTeamFields, {
      teams: [{ id: "t1", name: "Gold Stars", short_name: null, club_name: null, club_short_name: null, logo_path: null, latest_entrant_id: null, squad_count: 0 }],
      enteredTeamIds: new Set<string>(),
      busy: false,
      onSubmit: onSubmit as never,
    });
    const teamChip = island.tree().find((n) => n.type === "button" && textOf([n]).includes("Gold Stars"))!;
    (propsOf(teamChip).onClick as () => void)();
    const click = () => (propsOf(byTestId(island.tree(), "entrants-add-team-submit")!).onClick as () => Promise<void> | void)();
    const first = click();
    const second = click();
    expect(onSubmit).toHaveBeenCalledTimes(1);
    gate.resolve([{ id: "e1" }]);
    await Promise.all([first, second]);
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

describe("the eligibility override path: a tap while the dialog waits sends nothing", () => {
  const mountPanel = () => {
    const island = renderIsland(EntrantsPanel, {
      divisionId: "div-1",
      entrants: [],
      canEdit: true,
      positionGroups: [],
      roles: [],
      eligibility: { category: null, age_min: null, age_max: null, eligibility_note: null },
      entrantModel: MODEL,
      viewerPlan: "community" as const,
      divisionStatus: "active",
      swissLateEntry: { openOnlineRounds: [] },
    } as never);
    const onSubmit = () =>
      propsOf(island.tree().find((el) => propsOf(el).importControls !== undefined)!).onSubmit as Submit;
    const dialog = () => propsOf(island.tree().find((el) => el.type === EligibilityOverrideDialog)!);
    return { island, onSubmit, dialog };
  };
  const violation = () =>
    Promise.reject(new ApiV1Error("not eligible", 422, "ELIGIBILITY_VIOLATION", { violations: [] }));

  it("one refused POST while waiting, one retry on confirm, never a third", async () => {
    const panel = mountPanel();
    net.answers = [violation, async () => [{ id: "e1" }]];
    const f = mountNew((payload) => panel.onSubmit()(payload));
    f.type("Gold Stars");
    const first = f.click();
    await flush();
    expect(panel.dialog().open).toBe(true);
    const second = f.click(); // the panel is not busy while the dialog is up
    await flush();
    expect(net.posts).toHaveLength(1);
    (panel.dialog().onConfirm as (reason: string) => void)("played up a year");
    await Promise.all([first, second]);
    expect(net.posts).toHaveLength(2);
    expect((net.posts[1] as { eligibility_override?: unknown }).eligibility_override).toEqual({ reason: "played up a year" });
  });

  it("cancelling the dialog releases the guard", async () => {
    const panel = mountPanel();
    net.answers = [violation, violation];
    const f = mountNew((payload) => panel.onSubmit()(payload));
    f.type("Gold Stars");
    const first = f.click();
    await flush();
    (panel.dialog().onCancel as () => void)();
    await first;
    f.type("Gold Stars");
    const second = f.click();
    await flush();
    expect(net.posts).toHaveLength(2);
    (panel.dialog().onCancel as () => void)();
    await second;
  });
});
