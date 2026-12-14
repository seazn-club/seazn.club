// W6 app PR B, Task 10 (X-DE-9; R24 picks 1 and 2): the double-elimination stage card's Grand final control - the stage mount of the ONE component.
// Editable until the first grand final has a result; then read-only and says so in the owner's sentence, in all four locales. A flip sends
// `PATCH /stages/{id} { bracketReset }`; a flip to Single match that releases a slot says which, once, in a notice (there is no Undo of a flip: Task 9
// writes no ledger row, so the notice is the only place the organiser is told). The server's refusals are rendered BY NAME in the reader's language.
//
// Two halves, on purpose. (1) Static markup of the REAL StagesPanel: where the control is mounted at all (a double elimination, not a knockout), what it
// opens at, and the lock. (2) The mount driven on the hook harness (vitest is `environment: "node"`, no DOM): the PATCH it sends, the notice and the
// refusals. The browser's half is e2e/w6-double-elim-app-b.spec.ts and e2e/mobile/organiser-console.spec.ts.
//
// Expected sentences come from the en dictionary, filled here by hand, never from the component; the slot label the notice names is a fixture's own.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland, textOf } from "@/components/__tests__/_hook-harness";
import { DictProvider } from "@/components/i18n/dict-provider";
import { GrandFinalChoice } from "@/components/v2/grand-final-choice";
import { StageGrandFinal } from "@/components/v2/stage-grand-final";
import { StagesPanel } from "@/components/v2/stages-panel";
import { ApiV1Error } from "@/lib/client-v1";
import { DOUBLE_ELIM_REFUSALS } from "@/lib/double-elim-refusals";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import type { Dict, Locale } from "@/lib/i18n-constants";

const { apiV1Mock, refresh } = vi.hoisted(() => ({ apiV1Mock: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn(), replace: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));
vi.mock("@/lib/client-v1", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/client-v1")>()),
  apiV1: apiV1Mock,
}));

const en = uiEn as Record<string, string>;
const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_m, k: string) => String(v[k]));
/** renderToStaticMarkup escapes the apostrophe ("can't", "winners'"). */
const html = (t: string) => t.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");

// ─── 1. the real StagesPanel, static ───────────────────────────────────────────────────────────────────────────────────

const stage = (id: string, seq: number, kind: string, config: Record<string, unknown> = {}) => ({ id, seq, kind, name: `Stage ${seq}`, config, progression: null, status: "active" });
const fixture = (stageId: string, no: number, over: Record<string, unknown> = {}) => ({
  id: `f${no}`, stage_id: stageId, pool_id: null, round_no: 1, seq_in_round: no, fixture_no: no,
  home_entrant_id: "e1", away_entrant_id: "e2", scheduled_at: null, venue: null, court_label: null,
  court_id: null, court_name: null, status: "scheduled", outcome: null, ...over,
});
const PROPS = {
  divisionId: "d1", competitionId: "c1", orgSlug: "org", compSlug: "comp", divSlug: "div",
  entrantNames: { e1: "Alpha", e2: "Bravo" }, canEdit: true, tz: "UTC", orgTz: "UTC", canExport: false,
  viewerPlan: "community" as const, sportKey: "badminton",
};
const GF = 'data-testid="stage-grand-final-choice"';
const TP = 'data-testid="stage-third-place-choice"';
const panel = (kind: string, config: Record<string, unknown>, over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(<StagesPanel {...PROPS} stages={[stage("s1", 1, kind, config)]} fixtures={[fixture("s1", 1)]} activeEntrantIds={["e1", "e2", "e3", "e4"]} {...over} />);
const count = (h: string, needle: string) => h.split(needle).length - 1;
const controlOf = (h: string) => {
  const at = h.indexOf(GF);
  expect(at, "the control is on the page").toBeGreaterThan(-1);
  return h.slice(at, h.indexOf("</fieldset>", at));
};

describe("X-DE-9 the stage card mounts the control on a double elimination, and only there", () => {
  it("the empty case first: a viewer sees no control, and an editor sees exactly one on a double elimination", () => {
    expect(panel("double_elim", { bracketReset: true }, { canEdit: false })).not.toContain(GF);
    expect(count(panel("double_elim", { bracketReset: true }), GF)).toBe(1);
  });

  it("the control is not offered on a knockout, and Third place is not offered on a double elimination (each a pair with its own mount)", () => {
    const de = panel("double_elim", { bracketReset: true });
    expect(de).toContain(GF);
    expect(de).not.toContain(TP);
    // #170: Third place is inside the knockout's Match rules panel.
    const ko = panel("knockout", { thirdPlace: true }, { initialOpenPanels: ["format"] });
    expect(ko).toContain(TP);
    expect(ko).not.toContain(GF);
    let others = 0;
    for (const kind of ["league", "swiss", "group", "stepladder"]) {
      const h = panel(kind, {});
      expect(h, `${kind} has no grand final`).not.toContain(GF);
      others++;
    }
    expect(others, "other kinds checked").toBe(4);
  });

  it("opens at Reset if needed for a stage stored with the reset, and at Single match for one stored without (the pair that sees a default on read)", () => {
    const on = panel("double_elim", { bracketReset: true });
    expect(controlOf(on)).toMatch(/data-grand-final="reset"/);
    const off = panel("double_elim", { bracketReset: false });
    expect(controlOf(off)).toMatch(/data-grand-final="single"/);
    const none = panel("double_elim", {});
    expect(controlOf(none), "a stage stored before the default has no key and is a Single match").toMatch(/data-grand-final="single"/);
  });

  it("before play both segments are live and no lock sentence is shown", () => {
    const h = controlOf(panel("double_elim", { bracketReset: true }));
    expect(h).not.toContain("data-read-only");
    expect(h).not.toContain(html(en["grandFinal.locked"]!));
    expect(count(h, 'aria-disabled="true"')).toBe(0);
  });

  it("once the server says the first grand final has a result, the control is read-only, says the owner's sentence, and stays on screen", () => {
    const h = controlOf(panel("double_elim", { bracketReset: true }, { resetLockedStageIds: ["s1"] }));
    expect(h).toContain("data-read-only");
    expect(h).toContain("The grand final has been played. This cannot change now.");
    expect(count(h, 'aria-disabled="true"'), "both segments inert").toBe(2);
    expect(h, "never hidden: what was chosen is still shown").toMatch(/data-grand-final="reset"/);
    expect(panel("double_elim", { bracketReset: true }, { resetLockedStageIds: ["another-stage"] }), "another stage's lock is not this one's").not.toContain("data-read-only");
  });
});

// ─── 2. the lock sentence, in four locales ─────────────────────────────────────────────────────────────────────────────

describe("X-DE-9 the locked sentence reads in all four locales", () => {
  const LOCALES: [Locale, Dict][] = [
    ["en", uiEn as Dict],
    ["es", uiEs as Dict],
    ["fr", uiFr as Dict],
    ["nl", uiNl as Dict],
  ];
  it("each locale renders its own locked sentence; the three that are not English differ from English (count = 4)", () => {
    let checked = 0;
    for (const [locale, dict] of LOCALES) {
      const own = dict as Record<string, string>;
      const h = renderToStaticMarkup(
        <DictProvider dict={dict} locale={locale}>
          <StageGrandFinal stageId="s1" config={{ bracketReset: true }} locked resetSlot={null} canEdit />
        </DictProvider>,
      );
      expect(own["grandFinal.locked"], `${locale}: the key exists`).toBeTruthy();
      expect(h, `${locale} locked sentence`).toContain(html(own["grandFinal.locked"]!));
      expect(h).toContain("data-read-only");
      if (locale !== "en") expect(own["grandFinal.locked"], `${locale} is translated`).not.toBe(en["grandFinal.locked"]);
      checked++;
    }
    expect(checked).toBe(4);
  });
});

// ─── 3. the mount, driven ──────────────────────────────────────────────────────────────────────────────────────────────

const mount = (over: Partial<Parameters<typeof StageGrandFinal>[0]> = {}) =>
  renderIsland(StageGrandFinal, { stageId: "s1", config: { bracketReset: true }, locked: false, resetSlot: null, canEdit: true, ...over });
type H = ReturnType<typeof mount>;
const choice = (h: H) => {
  const el = h.tree().find((e) => e.type === GrandFinalChoice);
  if (!el) throw new Error("no Grand final control on screen");
  return propsOf(el) as { value: boolean; onChange: (v: boolean) => void; readOnlyReason?: string | null; busy?: boolean };
};
const pick = async (h: H, value: boolean) => {
  choice(h).onChange(value);
  for (let i = 0; i < 6; i++) await new Promise((resolve) => setTimeout(resolve, 0));
};
const byId = (h: H, id: string) => h.tree().find((e) => propsOf(e)["data-testid"] === id);
const calls = () => apiV1Mock.mock.calls.map(([url, init]) => ({ url: String(url), method: (init as { method?: string }).method, json: (init as { json?: unknown }).json }));
const answer = (over: Record<string, unknown> = {}) => ({ stage: {}, changed: true, reset_fixture_id: null, released_slot: null, ...over });

beforeEach(() => {
  apiV1Mock.mockReset();
  refresh.mockReset();
});

describe("X-DE-9 the stage mount: a pick sends the PATCH, and a same-value pick sends nothing", () => {
  it("Single match sends { bracketReset: false } to the stage and reads the page again; Reset if needed sends true", async () => {
    apiV1Mock.mockResolvedValue(answer());
    const off = mount({ config: { bracketReset: true } });
    await pick(off, false);
    const on = mount({ config: { bracketReset: false } });
    await pick(on, true);
    expect(calls()).toEqual([
      { url: "/api/v1/stages/s1", method: "PATCH", json: { bracketReset: false } },
      { url: "/api/v1/stages/s1", method: "PATCH", json: { bracketReset: true } },
    ]);
    expect(refresh, "the page is read again after each").toHaveBeenCalledTimes(2);
  });

  it("the empty case: picking the value already stored sends nothing", async () => {
    const h = mount({ config: { bracketReset: true } });
    await pick(h, true);
    const none = mount({ config: {} });
    await pick(none, false);
    expect(apiV1Mock).not.toHaveBeenCalled();
  });

  it("a stored value with no key shows Single match to the control (the default is never applied on read)", () => {
    expect(choice(mount({ config: {} })).value).toBe(false);
    expect(choice(mount({ config: null })).value).toBe(false);
    expect(choice(mount({ config: { bracketReset: true } })).value).toBe(true);
  });

  it("read-only: the control is handed the lock's own sentence; editable: it is handed none", () => {
    expect(choice(mount({ locked: true })).readOnlyReason).toBe(en["grandFinal.locked"]);
    expect(choice(mount({ locked: false })).readOnlyReason ?? null).toBeNull();
  });
});

describe("X-DE-9 the released-slot notice", () => {
  const SLOT = { fixtureId: "r1", label: "Sat 5 Dec, 17:45, Court 1" };

  it("an on -> off answer carrying released_slot names the slot, and says the reset must be placed again if the setting is turned back on", async () => {
    apiV1Mock.mockResolvedValue(answer({ released_slot: { fixture_id: "r1" } }));
    const h = mount({ resetSlot: SLOT });
    expect(byId(h, "stage-grand-final-notice"), "no notice before a flip").toBeUndefined();
    await pick(h, false);
    const notice = byId(h, "stage-grand-final-notice");
    expect(notice, "the notice is on screen").toBeTruthy();
    expect(textOf(notice!)).toBe(fill(en["grandFinal.released"]!, { slot: SLOT.label }));
    expect(textOf(notice!), "names the slot").toContain("Sat 5 Dec, 17:45, Court 1");
    expect(textOf(notice!), "says it is placed again if turned back on").toMatch(/turn the reset back on/);
    expect(propsOf(notice!).role, "announced to a screen reader").toBe("status");
  });

  it("a release the card cannot name (no label, or another row) still says a slot is free, without inventing one", async () => {
    apiV1Mock.mockResolvedValue(answer({ released_slot: { fixture_id: "r1" } }));
    for (const resetSlot of [{ fixtureId: "r1", label: null }, { fixtureId: "someone-else", label: "Not this slot" }, null]) {
      const h = mount({ resetSlot });
      await pick(h, false);
      const text = textOf(byId(h, "stage-grand-final-notice")!);
      expect(text, JSON.stringify(resetSlot)).toBe(en["grandFinal.releasedNoSlot"]);
      expect(text).not.toContain("Not this slot");
    }
  });

  it("no slot released (the reset held none, or nothing was drawn yet) shows no notice; a flip ON shows none either, and clears an earlier one", async () => {
    apiV1Mock.mockResolvedValueOnce(answer({ released_slot: null }));
    const quiet = mount({ resetSlot: SLOT });
    await pick(quiet, false);
    expect(byId(quiet, "stage-grand-final-notice"), "released_slot null: nothing to say").toBeUndefined();

    apiV1Mock.mockResolvedValueOnce(answer({ released_slot: { fixture_id: "r1" } })).mockResolvedValueOnce(answer({ reset_fixture_id: "new" }));
    const h = mount({ config: { bracketReset: true }, resetSlot: SLOT });
    await pick(h, false);
    expect(byId(h, "stage-grand-final-notice"), "premise: the notice is up").toBeTruthy();
    // the page re-reads and hands the card its new stored value (the reset row is gone); the organiser turns the reset back on
    h.rerender({ stageId: "s1", config: { bracketReset: false }, locked: false, resetSlot: null, canEdit: true });
    expect(byId(h, "stage-grand-final-notice"), "the notice outlives the page's re-read").toBeTruthy();
    await pick(h, true);
    expect(calls().at(-1)).toEqual({ url: "/api/v1/stages/s1", method: "PATCH", json: { bracketReset: true } });
    expect(byId(h, "stage-grand-final-notice"), "a flip ON says nothing about a slot, and the old notice is gone").toBeUndefined();
  });
});

describe("X-DE-9 the server's refusals are rendered by name, in the reader's language", () => {
  const REFUSALS = [
    { code: "RESET_SETTING_LOCKED", text: DOUBLE_ELIM_REFUSALS.RESET_SETTING_LOCKED.en },
    { code: "STAGE_NOT_DOUBLE_ELIM", text: DOUBLE_ELIM_REFUSALS.STAGE_NOT_DOUBLE_ELIM.en },
    { code: "SCHEDULE_LOCKED", text: en["stage.error.scheduleFrozen"]! },
  ] as const;

  it("each refusal shows its own sentence from the dictionary (3 refusals), and the page is read again so the lock arrives", async () => {
    let checked = 0;
    for (const r of REFUSALS) {
      refresh.mockReset();
      apiV1Mock.mockRejectedValueOnce(new ApiV1Error("English from the server", 422, r.code, {}));
      const h = mount();
      await pick(h, false);
      const error = byId(h, "stage-grand-final-error");
      expect(error, r.code).toBeTruthy();
      expect(textOf(error!), r.code).toBe(r.text);
      expect(refresh, `${r.code}: the stale read is replaced`).toHaveBeenCalledTimes(1);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("the dictionary's sentence is what shows, not the server's English (a different message on the wire does not leak)", async () => {
    apiV1Mock.mockRejectedValueOnce(new ApiV1Error("SERVER ENGLISH", 422, "RESET_SETTING_LOCKED", {}));
    const h = mount();
    await pick(h, false);
    expect(textOf(byId(h, "stage-grand-final-error")!)).not.toContain("SERVER ENGLISH");
  });

  it("an unnamed failure falls back to its message; a plain error too; and the error clears on the next pick", async () => {
    apiV1Mock.mockRejectedValueOnce(new Error("network down"));
    const h = mount();
    await pick(h, false);
    expect(textOf(byId(h, "stage-grand-final-error")!)).toBe("network down");
    apiV1Mock.mockResolvedValueOnce(answer());
    await pick(h, false);
    expect(byId(h, "stage-grand-final-error"), "the next pick clears it").toBeUndefined();
  });
});

describe("X-DE-9 fix round 1 (M1): a saved flip holds the control busy until the page is read again", () => {
  // The page's re-read hands the card a freshly deserialised `config` object; `rerender` with a new object is that arrival. Before the fix `busy` cleared when
  // the PATCH ended, the control showed the OLD stored value enabled, and `reset === stored` swallowed a tap that put it back.
  const props = (config: Record<string, unknown>) => ({ stageId: "s1", config, locked: false, resetSlot: null, canEdit: true });

  it("the empty case first: before any flip the control is not busy", () => {
    expect(choice(mount()).busy ?? false).toBe(false);
  });

  it("after a saved flip the control stays busy while the config is the one it had, and a second tap sends nothing", async () => {
    apiV1Mock.mockResolvedValue(answer());
    const held = { bracketReset: true };
    const h = mount({ config: held });
    await pick(h, false);
    expect(calls(), "premise: the flip was sent").toHaveLength(1);
    expect(refresh, "premise: the page is being read again").toHaveBeenCalledTimes(1);
    expect(choice(h).busy, "busy: the read has not landed").toBe(true);
    expect(choice(h).value, "it still shows the stored value, not a guess").toBe(true);
    await pick(h, false);
    await pick(h, true);
    expect(calls(), "no second request while the page is stale").toHaveLength(1);
    // the same object handed back again (a re-render of the parent, not a read) does not release it
    h.rerender(props(held));
    expect(choice(h).busy).toBe(true);
  });

  it("when the re-read lands (a new config) the control is live again and the revert tap is NOT swallowed", async () => {
    apiV1Mock.mockResolvedValue(answer());
    const h = mount({ config: { bracketReset: true } });
    await pick(h, false);
    h.rerender(props({ bracketReset: false }));
    expect(choice(h).busy ?? false, "released by the new config").toBe(false);
    expect(choice(h).value).toBe(false);
    await pick(h, true);
    expect(calls().map((c) => c.json), "the revert reached the server").toEqual([{ bracketReset: false }, { bracketReset: true }]);
    expect(choice(h).busy, "and holds again for its own re-read").toBe(true);
  });

  // Task 16 fix wave A2 (T69): a PATCH that answers `changed: false` (the server already held that value - a second tab, a retried request) writes nothing, but the page is
  // still read again, and that read hands back a config of the SAME CONTENT in a NEW object. The release is by reference, so it must let go; compared by content it would
  // hold the control busy forever (the content never differs), which no other test can see, because every other re-read here changes the stored value.
  it("an answer of changed:false, then a same-content re-read in a new object, releases the control; the same object again does not", async () => {
    apiV1Mock.mockResolvedValue(answer({ changed: false }));
    const held = { bracketReset: true };
    const h = mount({ config: held });
    await pick(h, false);
    expect(calls(), "premise: the PATCH was sent").toHaveLength(1);
    expect(choice(h).busy, "premise: held busy until the page is read again").toBe(true);
    h.rerender(props(held));
    expect(choice(h).busy, "the very same object is a re-render, not a read: still busy").toBe(true);
    const reread = { bracketReset: true };
    expect(reread, "premise: same content").toEqual(held);
    expect(reread, "premise: a different object").not.toBe(held);
    h.rerender(props(reread));
    expect(choice(h).busy ?? false, "a new object with the same content is the page read again: released").toBe(false);
    expect(choice(h).value, "and the stored value is unchanged").toBe(true);
    await pick(h, false);
    expect(calls(), "and the control is live: the next pick reaches the server").toHaveLength(2);
  });

  it("a refusal and a plain failure release at once: nothing was written, so there is no re-read to wait for", async () => {
    apiV1Mock.mockRejectedValueOnce(new ApiV1Error("x", 422, "RESET_SETTING_LOCKED", {}));
    const refused = mount();
    await pick(refused, false);
    expect(choice(refused).busy ?? false, "refused").toBe(false);
    apiV1Mock.mockRejectedValueOnce(new Error("network down"));
    const failed = mount();
    await pick(failed, false);
    expect(choice(failed).busy ?? false, "failed").toBe(false);
    apiV1Mock.mockResolvedValueOnce(answer());
    await pick(failed, false);
    expect(calls().at(-1)!.json, "and the next tap goes out").toEqual({ bracketReset: false });
  });
});

describe("X-DE-9 the stage mount's own guards", () => {
  it("a viewer is handed nothing, and an editor is handed the control (the pair)", () => {
    const viewer = mount({ canEdit: false });
    expect(viewer.tree()).toEqual([]);
    expect(viewer.text()).toBe("");
    expect(mount().tree().find((e) => e.type === GrandFinalChoice)).toBeTruthy();
  });
});
