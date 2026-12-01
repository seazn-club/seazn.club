// W6 app PR B, Task 10 (X-DE-9; R24 pick 2, option A; owner ruling 305(a)): the double elimination stage card's Grand final control, MOUNTED by the panel - the
// third-place mount's twin (stages-panel-third-place.test.tsx). The control itself is grand-final-choice.test.tsx, the card's PATCH is stage-grand-final.test.tsx;
// this file proves the PANEL feeds it: which stages get one, which value it opens at, what locks it, and what words it keeps for the slot a flip releases.
// Static markup for what is drawn; the hook harness for what the panel hands the mount (a prop nothing reads is the inert seam).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { StagesPanel } from "@/components/v2/stages-panel";
import { StageGrandFinal } from "@/components/v2/stage-grand-final";
import { StageThirdPlace } from "@/components/v2/stage-third-place";
import uiEn from "@/dictionaries/en/ui.json";
import { whenLabel } from "@/lib/division-status-line";
import { RESET_EXT_KEY } from "@/lib/reset-row";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }));
vi.mock("@/components/ui/confirm-provider", () => ({ useConfirm: () => vi.fn(async () => false) }));

const en = uiEn as Record<string, string>;
const stage = (id: string, seq: number, kind: string, config: Record<string, unknown> = {}) => ({ id, seq, kind, name: `Stage ${seq}`, config, progression: null, status: "active" });
const fixture = (stageId: string, no: number, over: Record<string, unknown> = {}) => ({
  id: `f${no}`, stage_id: stageId, pool_id: null, round_no: 1, seq_in_round: no, fixture_no: no, ext_key: null,
  home_entrant_id: "e1", away_entrant_id: "e2", scheduled_at: null, venue: null, court_label: null,
  court_id: null, court_name: null, status: "scheduled", outcome: null, ...over,
});
const PROPS = {
  divisionId: "d1", competitionId: "c1", orgSlug: "org", compSlug: "comp", divSlug: "div",
  entrantNames: { e1: "Alpha", e2: "Bravo" }, canEdit: true, tz: "UTC", orgTz: "UTC", canExport: false,
  viewerPlan: "community" as const, sportKey: "badminton",
};
const CONTROL = 'data-testid="stage-grand-final-choice"';
const de = (id: string, seq: number, config: Record<string, unknown> = { bracketReset: true }) => stage(id, seq, "double_elim", config);
const render = (over: Record<string, unknown> = {}) =>
  renderToStaticMarkup(<StagesPanel {...PROPS} stages={[de("s1", 1)]} fixtures={[fixture("s1", 1)]} activeEntrantIds={["e1", "e2"]} {...over} />);
const island = (over: Record<string, unknown> = {}) =>
  renderIsland(StagesPanel, { ...PROPS, stages: [de("s1", 1)], fixtures: [fixture("s1", 1)], activeEntrantIds: ["e1", "e2"], ...over } as never);
const mounts = (over: Record<string, unknown> = {}) => island(over).tree().filter((e) => e.type === StageGrandFinal);
/** renderToStaticMarkup escapes the apostrophe. */
const html = (t: string) => t.replace(/&/g, "&amp;").replace(/'/g, "&#x27;");
const count = (h: string, needle: string) => h.split(needle).length - 1;
/** Just the control's own fieldset. */
const controlOf = (h: string) => {
  const at = h.indexOf(CONTROL);
  expect(at, "the control is on the page").toBeGreaterThan(-1);
  return h.slice(at, h.indexOf("</fieldset>", at));
};

describe("the double elimination stage card's Grand final control: where it is mounted", () => {
  it("the empty case first: a viewer gets no control, and no other kind gets one - while a double elimination for an editor does (positive pair)", () => {
    expect(render({ canEdit: false })).not.toContain(CONTROL);
    let other = 0;
    for (const kind of ["knockout", "swiss", "league", "group", "americano"]) {
      expect(render({ stages: [stage("s1", 1, kind)] }), kind).not.toContain(CONTROL);
      other++;
    }
    expect(other, "kinds checked").toBe(5);
    expect(render()).toContain(CONTROL);
  });

  it("a double elimination is offered Grand final and NOT Third place; a knockout the other way round (X-TP-8's two mounts stay as PR A pinned them)", () => {
    const e = render();
    expect(e).toContain(CONTROL);
    expect(e).not.toContain("stage-third-place-choice");
    const k = render({ stages: [stage("s1", 1, "knockout", { thirdPlace: true })] });
    expect(k).toContain("stage-third-place-choice");
    expect(k).not.toContain(CONTROL);
    expect(mounts({ stages: [stage("s1", 1, "knockout")] }).length).toBe(0);
    expect(island({ stages: [stage("s1", 1, "knockout")] }).tree().filter((x) => x.type === StageThirdPlace).length, "positive pair: the knockout mounts Third place").toBe(1);
  });

  it("one control per double-elimination stage, counted over a division holding two and a knockout", () => {
    const h = render({ stages: [de("s1", 1), de("s2", 2, { bracketReset: false }), stage("s3", 3, "knockout")], fixtures: [fixture("s1", 1), fixture("s2", 2), fixture("s3", 3)] });
    expect(count(h, CONTROL)).toBe(2);
    expect(mounts({ stages: [de("s1", 1), de("s2", 2), stage("s3", 3, "knockout")], fixtures: [fixture("s1", 1), fixture("s2", 2), fixture("s3", 3)] }).length).toBe(2);
  });
});

describe("the double elimination stage card's Grand final control: the value it opens at", () => {
  it("a stored reset opens at Reset if needed; a stored Single match and a stage with NO key open at Single match (the default is applied at create, never on read)", () => {
    let checked = 0;
    for (const [config, want] of [[{ bracketReset: true }, "reset"], [{ bracketReset: false }, "single"], [{}, "single"]] as const) {
      expect(render({ stages: [de("s1", 1, config)] }), JSON.stringify(config)).toContain(`data-grand-final="${want}"`);
      checked++;
    }
    expect(checked).toBe(3);
  });
});

describe("the double elimination stage card's Grand final control: what locks it", () => {
  it("the empty case first: with no lock list the control is editable, and the fixtures on the page are NOT read as a lock (a vacant title and a joint ruling carry no result)", () => {
    const open = render();
    expect(open).not.toContain("data-read-only");
    expect(open).not.toContain(html(en["grandFinal.locked"]!));
    // a decided line on the page, no server list: still editable - the panel never guesses the lock from the lines it holds
    const guessed = render({ fixtures: [fixture("s1", 1, { status: "decided", ext_key: "gf", outcome: { winner: "e1", loser: "e2" } })] });
    expect(guessed, "the server's list is the only lock").not.toContain("data-read-only");
  });

  it("the server's list locks exactly the stage it names, with the owner's sentence, and the segments stay on screen", () => {
    const two = { stages: [de("s1", 1), de("s2", 2, { bracketReset: false })], fixtures: [fixture("s1", 1), fixture("s2", 2)] };
    const h = render({ ...two, resetLockedStageIds: ["s2"] });
    expect(count(h, "data-read-only"), "one control is read-only").toBe(1);
    expect(h).toContain(html(en["grandFinal.locked"]!));
    expect(en["grandFinal.locked"]).toBe("The grand final has been played. This cannot change now.");
    const locked = h.slice(h.indexOf("data-read-only") - 200, h.indexOf("data-read-only") + 200);
    expect(locked, "it is the second stage's control").toContain('data-grand-final="single"');
    expect(count(h, 'data-grand-final-option="'), "both segments of both controls remain").toBe(4);
    expect(render({ ...two, resetLockedStageIds: ["elsewhere"] }), "another stage's lock is not this one's").not.toContain("data-read-only");
    const props = mounts({ ...two, resetLockedStageIds: ["s1"] }).map((m) => [propsOf(m).stageId, propsOf(m).locked]);
    expect(props, "the lock reaches the mount per stage").toEqual([["s1", true], ["s2", false]]);
  });
});

describe("the double elimination stage card's Grand final control: the slot a flip would release", () => {
  const RESET_AT = "2030-06-01T10:00:00.000Z";
  const stageLines = (over: Record<string, unknown>) => [fixture("s1", 1, { ext_key: "gf" }), fixture("s1", 2, { id: "reset-row", ext_key: RESET_EXT_KEY, home_entrant_id: null, away_entrant_id: null, ...over })];

  it("the mount is handed the reset row's id and the words for its time and court, read off this stage's own lines", () => {
    const [m] = mounts({ fixtures: stageLines({ scheduled_at: RESET_AT, court_name: "Court 1" }) });
    expect(m).toBeDefined();
    expect(propsOf(m!).resetSlot).toEqual({ fixtureId: "reset-row", label: `${whenLabel(RESET_AT, "en", "UTC")}, Court 1` });
  });

  it("the time is told in the page's own timezone (a pair: two zones give two words)", () => {
    const at = (tz: string) => (propsOf(mounts({ tz, fixtures: stageLines({ scheduled_at: RESET_AT, court_name: "Court 1" }) })[0]!).resetSlot as { label: string }).label;
    expect(at("UTC")).not.toBe(at("Pacific/Auckland"));
    expect(at("Pacific/Auckland")).toBe(`${whenLabel(RESET_AT, "en", "Pacific/Auckland")}, Court 1`);
  });

  it("the empty cases: a reset that holds no slot says nothing of one, and a stage with no reset row has none", () => {
    expect(propsOf(mounts({ fixtures: stageLines({}) })[0]!).resetSlot, "an 'if needed' row with no time and no court").toEqual({ fixtureId: "reset-row", label: null });
    expect(propsOf(mounts({ fixtures: [fixture("s1", 1, { ext_key: "gf" })] })[0]!).resetSlot, "a Single match stage has no reset row").toBeNull();
    // another stage's reset row is not this stage's slot
    const other = [fixture("s1", 1, { ext_key: "gf" }), fixture("s2", 2, { id: "theirs", ext_key: RESET_EXT_KEY, scheduled_at: RESET_AT, court_name: "Court 9" })];
    expect(propsOf(mounts({ stages: [de("s1", 1), de("s2", 2)], fixtures: other })[0]!).resetSlot).toBeNull();
  });
});

describe("the division page feeds the panel the server's lock list", () => {
  // The page is a server component (no DOM, no DB here): this reads it as text, the weakest proof the seam has, so it is paired with the panel's own tests above
  // (they prove the prop is read) and the DB test of `listResetLockedStageIds` (it proves the list is the PATCH's predicate). The e2e locked case drives the whole line.
  const page = readFileSync(fileURLToPath(new URL("../../../app/o/[orgSlug]/c/[compSlug]/d/[divSlug]/page.tsx", import.meta.url)), "utf8");

  it("the page reads the list with the server's own function and hands it to the panel, once each", () => {
    const reads = page.match(/await listResetLockedStageIds\(auth, id\)/g) ?? [];
    const hands = page.match(/resetLockedStageIds=\{resetLockedStageIds\}/g) ?? [];
    expect([reads.length, hands.length], "one read, one hand-over (anti-vacuity: both exist)").toEqual([1, 1]);
    expect(page, "the read is for an organiser on the fixtures tab, where a double elimination exists").toMatch(/tab === "fixtures" && editable && stages\.some\(\(s\) => s\.kind === "double_elim"\)/);
  });
});
