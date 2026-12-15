// BUG 6 (P0 walkthrough): the console asks before it adds or renames onto a name already in the division, instead of
// drawing "Gold Stars vs Gold Stars". Driven through the real form handlers and the real panel with the shared hook
// harness (no DOM here).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { EntrantNameField, EntrantsPanel, ExistingTeamFields, NewEntrantFields } from "@/components/v2/entrants-panel";
import { DuplicateNameWarning } from "@/components/v2/duplicate-name-warning";
import type { EffectiveEntrantModel } from "@seazn/engine/sport";
import en from "@/dictionaries/en/ui.json";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/entrant-badge", () => ({ resolveEntrantBadge: () => null }));

const net = vi.hoisted(() => ({ writes: [] as { url: string; method: string; json: unknown }[], answers: [] as (() => Promise<unknown>)[] }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { method?: string; json?: unknown }) => {
      const method = options?.method ?? "GET";
      if (url === "/api/v1/persons" && method === "POST") {
        return { id: `p-${(options!.json as { full_name: string }).full_name}`, full_name: (options!.json as { full_name: string }).full_name };
      }
      if (method !== "GET") {
        net.writes.push({ url, method, json: options?.json });
        return net.answers.shift()!();
      }
      if (url.startsWith("/api/v1/persons?")) return { items: [], nextCursor: null };
      return [];
    }),
  };
});
const { ApiV1Error } = await import("@/lib/client-v1");

const EN = en as unknown as Record<string, string>;
const MODEL: EffectiveEntrantModel = { kinds: ["individual"], defaultKind: "individual", squadNumbers: false, captain: false, maxTeamMembers: null };

const byTestId = (tree: ReactElement[], id: string) => tree.find((n) => propsOf(n)["data-testid"] === id);
const warningIn = (tree: ReactElement[]) => tree.find((n) => n.type === DuplicateNameWarning);
const flush = () => new Promise((r) => setTimeout(r, 0));
const say = (key: string, name: string) => EN[key]!.replace("{name}", name).replace("{names}", name);
const duplicate = (name: string) => () => Promise.reject(new ApiV1Error("taken", 409, "DUPLICATE_ENTRANT_NAME", { name }));

type Submit = (payload: Record<string, unknown>) => Promise<unknown>;

function mountNew(onSubmit: Submit) {
  const island = renderIsland(NewEntrantFields, { persons: [], entrantModel: MODEL, busy: false, onSubmit: onSubmit as never });
  const nameInput = () => island.tree().find((n) => n.type === "input" && propsOf(n).placeholder === EN["entrants.add.namePlaceholder.individual"])!;
  const type = (value: string) => (propsOf(nameInput()).onChange as (e: unknown) => void)({ target: { value } });
  const click = () => (propsOf(byTestId(island.tree(), "entrants-add-submit")!).onClick as () => Promise<void> | void)();
  const warning = () => {
    const el = warningIn(island.tree());
    return el ? (propsOf(el) as unknown as Parameters<typeof DuplicateNameWarning>[0]) : null;
  };
  const added = () => {
    const el = byTestId(island.tree(), "entrants-add-done");
    return el ? textOf([el]) : null;
  };
  return { island, type, click, warning, added, value: () => propsOf(nameInput()).value as string };
}

beforeEach(() => {
  net.writes = [];
  net.answers = [];
});

describe("New entrant: a name already in the division is asked about", () => {
  const refusedOnce = () => {
    const onSubmit = vi.fn<Submit>(async (p) => (p.allow_duplicate ? [{ id: "e2" }] : { duplicateName: "Gold Stars" }));
    return { onSubmit, f: mountNew(onSubmit) };
  };

  it("keeps what was typed, asks, and says nothing was added", async () => {
    const { onSubmit, f } = refusedOnce();
    expect(f.warning()).toBeNull();
    f.type("Gold Stars");
    await f.click();
    expect(f.warning()!.question).toBe(say("entrants.duplicate.addQuestion", "Gold Stars"));
    expect(f.warning()!.confirmLabel).toBe(EN["entrants.duplicate.addConfirm"]);
    expect(f.value()).toBe("Gold Stars");
    expect(f.added()).toBeNull();
    expect((onSubmit.mock.calls[0]![0] as { allow_duplicate?: unknown }).allow_duplicate).toBeUndefined();
  });

  it("Add anyway sends the same entrant with allow_duplicate, then clears and says it was added", async () => {
    const { onSubmit, f } = refusedOnce();
    f.type("Gold Stars");
    await f.click();
    await f.warning()!.onConfirm();
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(onSubmit.mock.calls[1]![0]).toEqual({ ...onSubmit.mock.calls[0]![0], allow_duplicate: true });
    expect(f.warning()).toBeNull();
    expect(f.value()).toBe("");
    expect(f.added()).toBe(say("entrants.add.added", "Gold Stars"));
  });

  it("two confirms in one tick send one add", async () => {
    const { onSubmit, f } = refusedOnce();
    f.type("Gold Stars");
    await f.click();
    const confirm = f.warning()!.onConfirm;
    await Promise.all([confirm(), confirm()]);
    expect(onSubmit).toHaveBeenCalledTimes(2);
  });

  it("Cancel puts the question away and adds nothing", async () => {
    const { onSubmit, f } = refusedOnce();
    f.type("Gold Stars");
    await f.click();
    f.warning()!.onCancel();
    expect(f.warning()).toBeNull();
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("typing a different name drops the question about the old one", async () => {
    const { f } = refusedOnce();
    f.type("Gold Stars");
    await f.click();
    f.type("Gold Stars B");
    expect(f.warning()).toBeNull();
    f.type("Gold Stars");
    expect(f.warning()).not.toBeNull();
  });
});

describe("Existing team: a team named like an entrant already there is asked about", () => {
  it("asks, and Add anyway sends the team with allow_duplicate", async () => {
    const onSubmit = vi.fn<Submit>(async (p) => (p.allow_duplicate ? [{ id: "e2" }] : { duplicateName: "Gold Stars" }));
    const island = renderIsland(ExistingTeamFields, {
      teams: [{ id: "t1", name: "Gold Stars", short_name: null, club_name: null, club_short_name: null, logo_path: null, latest_entrant_id: null, squad_count: 0 }],
      enteredTeamIds: new Set<string>(),
      busy: false,
      onSubmit: onSubmit as never,
    });
    const chip = island.tree().find((n) => n.type === "button" && textOf([n]).includes("Gold Stars"))!;
    (propsOf(chip).onClick as () => void)();
    await (propsOf(byTestId(island.tree(), "entrants-add-team-submit")!).onClick as () => Promise<void>)();
    const asked = propsOf(warningIn(island.tree())!) as unknown as Parameters<typeof DuplicateNameWarning>[0];
    expect(asked.question).toBe(say("entrants.duplicate.addQuestion", "Gold Stars"));
    await asked.onConfirm();
    expect(onSubmit.mock.calls[1]![0]).toEqual({ kind: "team", team_id: "t1", allow_duplicate: true });
    expect(warningIn(island.tree())).toBeUndefined();
  });
});

describe("the entrant's Name field asks before renaming onto a taken name", () => {
  const mount = (onRename: (next: string, allow?: boolean) => Promise<unknown>) => {
    const island = renderIsland(EntrantNameField, { name: "Blue Jays", canEdit: true, onRename: onRename as never });
    const input = () => island.tree().find((n) => n.type === "input")!;
    const blur = (value: string) =>
      (propsOf(input()).onBlur as (e: unknown) => Promise<void>)({ currentTarget: { value } });
    const warning = () => {
      const el = warningIn(island.tree());
      return el ? (propsOf(el) as unknown as Parameters<typeof DuplicateNameWarning>[0]) : null;
    };
    return { island, input, blur, warning };
  };
  const refuses = () => vi.fn(async (_next: string, allow?: boolean) => (allow ? undefined : { duplicateName: "Gold Stars" }));

  it("asks on a refused save, and Rename anyway saves it with the flag", async () => {
    const onRename = refuses();
    const f = mount(onRename);
    await f.blur("Gold Stars");
    expect(f.warning()!.question).toBe(say("entrants.duplicate.renameQuestion", "Gold Stars"));
    expect(f.warning()!.confirmLabel).toBe(EN["entrants.duplicate.renameConfirm"]);
    await f.warning()!.onConfirm();
    expect(onRename.mock.calls).toEqual([["Gold Stars"], ["Gold Stars", true]]);
    expect(f.warning()).toBeNull();
  });

  it("Cancel puts the old name back in the field", async () => {
    const f = mount(refuses());
    await f.blur("Gold Stars");
    const box = { value: "Gold Stars" };
    (propsOf(f.input()).ref as { current: unknown }).current = box;
    f.warning()!.onCancel();
    expect(box.value).toBe("Blue Jays");
    expect(f.warning()).toBeNull();
  });

  it("blurring again on the same refused name does not send it twice", async () => {
    const onRename = refuses();
    const f = mount(onRename);
    await f.blur("Gold Stars");
    await f.blur("Gold Stars");
    expect(onRename).toHaveBeenCalledTimes(1);
  });

  it("an accepted rename asks nothing", async () => {
    const f = mount(vi.fn(async () => undefined));
    await f.blur("Red Kites");
    expect(f.warning()).toBeNull();
  });
});

describe("the panel turns the server's refusal into the question", () => {
  const mountPanel = (entrants: unknown[] = []) => {
    const island = renderIsland(EntrantsPanel, {
      divisionId: "div-1",
      entrants,
      canEdit: true,
      positionGroups: [],
      roles: [],
      eligibility: { category: null, age_min: null, age_max: null, eligibility_note: null },
      entrantModel: MODEL,
      viewerPlan: "community" as const,
      divisionStatus: "setup",
      swissLateEntry: { openOnlineRounds: [] },
    } as never);
    const form = () => propsOf(island.tree().find((el) => propsOf(el).importControls !== undefined)!);
    const errorLine = () => byTestId(island.tree(), "entrants-error");
    return { island, form, errorLine };
  };

  it("a refused add answers with the name and prints no error line; any other refusal still does", async () => {
    const panel = mountPanel();
    net.answers = [duplicate("Gold Stars"), () => Promise.reject(new ApiV1Error("this team is already entered in this division", 409, "CONFLICT", {}))];
    const submit = () => (panel.form().onSubmit as Submit)({ kind: "individual", display_name: "Gold Stars" });
    expect(await submit()).toEqual({ duplicateName: "Gold Stars" });
    expect(panel.errorLine()).toBeUndefined();
    expect(await submit()).toBeUndefined();
    expect(textOf([panel.errorLine()!])).toContain("already entered");
  });

  it("a rename goes out bare, comes back as the question, and carries allow_duplicate once confirmed", async () => {
    const panel = mountPanel([
      { id: "e1", division_id: "div-1", kind: "individual", team_id: null, display_name: "Blue Jays", seed: null, status: "registered", members: [] },
    ]);
    const row = () => propsOf(panel.island.tree().find((el) => propsOf(el).onRename !== undefined)!);
    const rename = (allow?: boolean) => (row().onRename as (n: string, a?: boolean) => Promise<unknown>)("Gold Stars", allow);
    net.answers = [duplicate("Gold Stars"), async () => ({ id: "e1" })];
    expect(await rename()).toEqual({ duplicateName: "Gold Stars" });
    expect(panel.errorLine()).toBeUndefined();
    await rename(true);
    expect(net.writes.map((w) => w.json)).toEqual([{ display_name: "Gold Stars" }, { display_name: "Gold Stars", allow_duplicate: true }]);
  });

  /** The import waits for Players (a name is matched against it): the CSV control's `personsReady` says it has. */
  const playersLoaded = (panel: ReturnType<typeof mountPanel>) =>
    vi.waitFor(() => expect(propsOf(panel.form().importControls as ReactElement).personsReady).toBe(true));

  it("the CSV box adds every row and then names the ones the division now holds twice", async () => {
    const panel = mountPanel();
    await playersLoaded(panel);
    net.answers = [async () => [{ id: "e1", display_name: "Gold Stars", duplicate_name: true }, { id: "e2", display_name: "Blue Jays" }]];
    const controls = panel.form().importControls as ReactElement;
    await (propsOf(controls).onImport as (rows: unknown[]) => Promise<void>)([{ name: "Gold Stars" }, { name: "Blue Jays" }]);
    await flush();
    const sent = net.writes[0]!.json as { allow_duplicate?: boolean }[];
    expect(sent).toHaveLength(2);
    expect(sent.every((e) => e.allow_duplicate === true)).toBe(true);
    expect(textOf([byTestId(panel.island.tree(), "entrants-duplicate-note")!])).toBe(say("entrants.duplicate.csvNote", "Gold Stars"));
  });

  it("a CSV batch of fresh names says nothing", async () => {
    const panel = mountPanel();
    await playersLoaded(panel);
    net.answers = [async () => [{ id: "e1", display_name: "Gold Stars" }]];
    const controls = panel.form().importControls as ReactElement;
    await (propsOf(controls).onImport as (rows: unknown[]) => Promise<void>)([{ name: "Gold Stars" }]);
    expect(byTestId(panel.island.tree(), "entrants-duplicate-note")).toBeUndefined();
  });
});

describe("DuplicateNameWarning markup", () => {
  it("is announced, names both choices, and both are real buttons", () => {
    const html = renderToStaticMarkup(
      <DuplicateNameWarning question="Q?" confirmLabel="Yes" cancelLabel="No" onConfirm={() => {}} onCancel={() => {}} />,
    );
    expect(html).toContain('role="alert"');
    expect(html).toContain('data-testid="duplicate-name-warning"');
    expect(html.match(/<button type="button"/g)).toHaveLength(2);
    expect(html).toContain('data-testid="duplicate-name-confirm"');
    expect(html).toContain('data-testid="duplicate-name-cancel"');
  });
});
