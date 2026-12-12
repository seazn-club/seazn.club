// P0 (staging match #1): the editor builds a DRAFT from the roster when nothing is saved, and said "11/11 starting" over
// it exactly as it does over a saved lineup. An organiser read the count as "done", pressed Start match, and the pad (saved
// rows only) had nobody to name. The cue: while the draft is not what is on file, the count is followed by "Not saved yet".
// Interaction tests on purpose (`renderIsland`): whether a cue clears after Save, or comes back after an edit, is state a
// static render can never show.
import { describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { LineupEditor } from "@/components/v2/lineup-editor";
import type { SideInfo } from "@/components/v2/fixture-console";

const api = vi.hoisted(() => ({ calls: [] as { url: string; json?: unknown }[], fail: false }));

vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: vi.fn(async (url: string, options?: { json?: unknown }) => {
      api.calls.push({ url, json: options?.json });
      if (api.fail) throw new actual.ApiV1Error("lineup is locked: scoring has already started", 422, "LINEUP_LOCKED", { reason: "play_recorded" });
      return {};
    }),
  };
});

function member(i: number): SideInfo["members"][number] {
  return { person_id: `p${i}`, full_name: `Player ${i}`, squad_number: i, default_position_key: null, is_captain: false, roles: [] };
}

const savedRow = (i: number): SideInfo["lineup"][number] => ({
  person_id: `p${i}`,
  full_name: `Player ${i}`,
  slot: "starting",
  position_key: null,
  order_no: i,
  roles: [],
  role: "player",
  pair_order: null,
});

function props(over: { lineup?: SideInfo["lineup"]; canEdit?: boolean; inPlay?: boolean } = {}) {
  const side: SideInfo = { id: "ent-h", name: "Home", members: [member(1), member(2)], lineup: over.lineup ?? [] };
  return { fixtureId: "f1", side, positionGroups: [], roles: [], lineupSize: 1, canEdit: over.canEdit ?? true, onSaved: vi.fn(), ...(over.inPlay === undefined ? {} : { inPlay: over.inPlay }) };
}

type Island = ReturnType<typeof renderIsland<ReturnType<typeof props>>>;
const cueOf = (island: Island) => island.tree().find((el) => propsOf(el)["data-testid"] === "lineup-unsaved");
const noteOf = (island: Island) => island.tree().find((el) => propsOf(el)["data-testid"] === "lineup-late-note");
const button = (island: Island, label: string) => island.tree().find((el) => el.type === "button" && textOf(el) === label);

describe("LineupEditor — 'Not saved yet' beside the starting count while the draft is not what is on file", () => {
  it("nothing saved, the roster auto-filled into a draft: '1/1 starting' is followed by the cue", () => {
    const island = renderIsland(LineupEditor, props());
    expect(island.text()).toContain("1/1 starting"); // premise: the count that read as done
    const cue = cueOf(island);
    expect(cue, "the cue is on screen").toBeDefined();
    expect(textOf(cue!)).toBe("Not saved yet");
  });

  it("a lineup that IS saved, untouched: no cue (the negative of the pair)", () => {
    const island = renderIsland(LineupEditor, props({ lineup: [savedRow(1)] }));
    expect(island.text()).toContain("1/1 starting");
    expect(cueOf(island)).toBeUndefined();
  });

  it("a saved lineup, then an edit: the cue comes on; Save clears it", async () => {
    const island = renderIsland(LineupEditor, props({ lineup: [savedRow(1)] }));
    expect(cueOf(island)).toBeUndefined();
    (propsOf(button(island, "start")!).onClick as () => void)(); // "start" beside Player 2, the editor's own add control
    expect(cueOf(island), "an edit makes it unsaved").toBeDefined();
    api.calls.length = 0;
    (propsOf(button(island, "Save lineup")!).onClick as () => void)();
    await vi.waitFor(() => expect(cueOf(island)).toBeUndefined());
    expect(api.calls).toHaveLength(1);
  });

  it("nothing saved, then Save succeeds: the cue clears at once (the page refresh that brings the saved rows follows)", async () => {
    const island = renderIsland(LineupEditor, props());
    expect(cueOf(island)).toBeDefined();
    (propsOf(button(island, "Save lineup")!).onClick as () => void)();
    await vi.waitFor(() => expect(cueOf(island)).toBeUndefined());
  });

  it("a Save the server refuses leaves the cue standing (the draft is still not on file)", async () => {
    api.fail = true;
    try {
      const island = renderIsland(LineupEditor, props());
      (propsOf(button(island, "Save lineup")!).onClick as () => void)();
      await vi.waitFor(() => expect(island.text()).toContain("lineup is locked"));
      expect(cueOf(island), "still unsaved").toBeDefined();
    } finally {
      api.fail = false;
    }
  });

  it("a read-only editor (no draft is built) draws no cue", () => {
    expect(cueOf(renderIsland(LineupEditor, props({ canEdit: false })))).toBeUndefined();
  });
});

describe("LineupEditor — the in-play note: one chance, said before the organiser takes it", () => {
  it("in play (the editor is open late): the note says the lineup cannot be changed once saved", () => {
    const island = renderIsland(LineupEditor, props({ inPlay: true }));
    const note = noteOf(island);
    expect(note, "the note is on screen").toBeDefined();
    expect(textOf(note!)).toContain("can't be changed");
  });

  it("before the match (the unchanged editor): no note", () => {
    expect(noteOf(renderIsland(LineupEditor, props()))).toBeUndefined();
    expect(noteOf(renderIsland(LineupEditor, props({ inPlay: false })))).toBeUndefined();
  });

  it("in play but read-only (this side's lineup is on file): no note, there is nothing left to save", () => {
    expect(noteOf(renderIsland(LineupEditor, props({ inPlay: true, canEdit: false, lineup: [savedRow(1)] })))).toBeUndefined();
  });
});
