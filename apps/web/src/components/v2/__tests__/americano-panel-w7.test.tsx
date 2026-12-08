// W7a app PR A Task 11 (RB7-L7, L4, B8, L4a, B4, R4; OWNER 330 picks 2, 3, 4): the americano/mexicano table, the session settings and the no-show
// control, rendered class-free (renderToStaticMarkup, and the hook harness for the one control that holds state). Expected sentences come from
// the dictionary the screen reads (`en`), never typed here; the rows are StandingsRow values as `americanoStandings` returns them.
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { propsOf, renderIsland, walk } from "@/components/__tests__/_hook-harness";
import en from "@/dictionaries/en/ui.json";
import { ApiV1Error } from "@/lib/client-v1";
import { TIE_LINE_KEY, type StandingsRow } from "@/lib/americano-standings";

const h = vi.hoisted(() => ({ calls: [] as { url: string; json: unknown }[], throws: null as unknown, refreshes: 0, view: null as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => void (h.refreshes += 1) }) }));
vi.mock("@/lib/client-v1", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-v1")>();
  return {
    ...actual,
    apiV1: async (url: string, options?: { json?: unknown }) => {
      h.calls.push({ url, json: options?.json });
      if (h.throws !== null) throw h.throws;
      if (url.endsWith("/americano")) return h.view;
      if (url.endsWith("/state")) return { status: "scheduled", last_seq: 0 };
      return {};
    },
  };
});

import { AmericanoPanel, MatchRow, NoShowControl, SettingsCard, Standings } from "../americano-panel";

const UI = en as Record<string, string>;
const row = (over: Partial<StandingsRow> & Pick<StandingsRow, "person_id" | "name">): StandingsRow => ({
  place: 1, shared: false, points: 0, credit: 0, total: 0, pointsTenths: 0, creditTenths: 0, split: false, diff: 0, won: 0, drawn: 0, games: 0, byes: 0, credits: 0, ...over,
});
const html = (rows: StandingsRow[]) => renderToStaticMarkup(<Standings rows={rows} />);
const flush = () => new Promise((r) => setTimeout(r, 5));

describe("Standings - the table (owner pick 3: two-line rows)", () => {
  it("RB7-L7 the tie line is printed under the table", () => {
    const out = html([row({ person_id: "a", name: "Ana", total: 12 }), row({ person_id: "b", name: "Bo", place: 2, total: 9 })]);
    expect(UI[TIE_LINE_KEY], "premise: the key the standings module names has a sentence").toBeTruthy();
    expect(out).toContain(UI[TIE_LINE_KEY]!);
    expect(out).toContain('data-testid="americano-tie-line"');
    // Under the table: after the last row.
    expect(out.indexOf('data-testid="americano-tie-line"')).toBeGreaterThan(out.indexOf('data-testid="americano-row-b"'));
    // The line's words name the order the standings rank by (total, difference, won) and the shared place.
    expect(UI[TIE_LINE_KEY]).toMatch(/difference/i);
    expect(UI[TIE_LINE_KEY]).toMatch(/won/i);
    expect(UI[TIE_LINE_KEY]).toContain("2=");
  });

  it('RB7-L4 shared places render as "2=" and a lone place carries no mark', () => {
    const out = html([
      row({ person_id: "a", name: "Ana", place: 1, total: 12 }),
      row({ person_id: "b", name: "Bo", place: 2, shared: true, total: 9 }),
      row({ person_id: "c", name: "Cy", place: 2, shared: true, total: 9 }),
      row({ person_id: "d", name: "Di", place: 4, total: 3 }),
    ]);
    const place = (id: string) => new RegExp(`data-testid="americano-place-${id}"[^>]*>([^<]*)<`).exec(out)?.[1];
    expect(place("a")).toBe("1");
    expect(place("b")).toBe("2=");
    expect(place("c")).toBe("2=");
    expect(place("d")).toBe("4");
  });

  it('RB7-B8 a credited total shows "incl. 10.5 avg"', () => {
    const out = html([row({ person_id: "a", name: "Ana", points: 30, credit: 10.5, total: 40.5, byes: 2, credits: 1 })]);
    expect(out).toContain("incl. 10.5 avg");
    expect(out, "the credit sits beside its own row's total").toMatch(/americano-total-a[^>]*>40\.5</);
  });

  it("RB7-L4a a total with no credit shows no decimal; one with a credit shows .5", () => {
    const plain = html([row({ person_id: "a", name: "Ana", points: 40, total: 40 })]);
    expect(plain).toMatch(/americano-total-a[^>]*>40</);
    expect(plain).not.toContain("40.0");
    expect(plain, "no credit, no credit mark").not.toContain("americano-credit-a");
    const credited = html([row({ person_id: "a", name: "Ana", points: 30, credit: 10.5, total: 40.5 })]);
    expect(credited).toMatch(/americano-total-a[^>]*>40\.5</);
  });

  it("the second line carries Diff, Won, Games and Byes - byes only, never the off-script credits (F13)", () => {
    const out = html([row({ person_id: "a", name: "Ana", total: 5, diff: -3, won: 2, games: 4, byes: 1, credits: 6 })]);
    for (const k of ["americano.diff", "americano.won", "americano.games", "americano.byes"]) expect(out, k).toContain(`>${UI[k]}<`);
    expect(out, "a positive diff is signed, a negative one reads as is").toContain(">-3<");
    const dd = [...out.matchAll(/<dd[^>]*>([^<]*)<\/dd>/g)].map((m) => m[1]);
    expect(dd, "Diff, Won, Games, Byes in that order - and credits (6) shown nowhere").toEqual(["-3", "2", "4", "1"]);
  });

  it("an empty table prints no rows (the panel does not mount it)", () => {
    expect(html([])).not.toContain("<li");
  });
});

describe("SettingsCard - the session settings (owner pick 2)", () => {
  const card = (over: Partial<Parameters<typeof SettingsCard>[0]> = {}) =>
    renderToStaticMarkup(
      <SettingsCard sportKey="badminton" stageId="s1" settings={{ byeCredit: "average", matchLength: "game_out", roundMinutes: null }} locked={false} canEdit onSaved={async () => {}} {...over} />,
    );
  const input = (out: string, value: string) => new RegExp(`<input[^>]*value="${value}"[^>]*>`).exec(out)?.[0] ?? "";

  it("RB7-B4 the settings show own average and play the game out on a new stage, and are read-only once started", () => {
    const open = card();
    expect(input(open, "average")).toContain('checked=""');
    expect(input(open, "game_out")).toContain('checked=""');
    expect(input(open, "none")).not.toContain('checked=""');
    // Editable: the choices are not disabled - timed included since app PR B Task 10 brought its minutes (R24 pick 3).
    expect(input(open, "average")).not.toContain('disabled=""');
    expect(input(open, "none")).not.toContain('disabled=""');
    expect(input(open, "timed")).not.toContain('disabled=""');
    expect(open).toContain('data-testid="americano-settings-save"');
    expect(open).not.toContain('data-testid="americano-settings-locked"');

    // Class 19: pin the VALUES it opens at on a stage stored the other way round, not just that the control is there.
    const other = card({ settings: { byeCredit: "none", matchLength: "game_out", roundMinutes: null } });
    expect(input(other, "none")).toContain('checked=""');
    expect(input(other, "average")).not.toContain('checked=""');

    // Once round 1 has started: read-only, with the reason, and no Save.
    const locked = card({ locked: true });
    expect(locked).toContain('data-locked=""');
    expect(locked).toContain(UI["americano.settings.locked"]!);
    for (const v of ["average", "none", "game_out", "timed"]) expect(input(locked, v), v).toContain('disabled=""');
    expect(locked).not.toContain('data-testid="americano-settings-save"');
    // A viewer who cannot edit sees the same read-only card, without the lock sentence it does not owe.
    const viewer = card({ canEdit: false });
    expect(input(viewer, "none")).toContain('disabled=""');
    expect(viewer).not.toContain('data-testid="americano-settings-save"');
  });
});

describe("NoShowControl - the court row's checklist (owner pick 4)", () => {
  const match = {
    fixture_id: "f1", fixture_no: 3, href: "/o/o/c/c/d/d/f/3", expunged: false, court: 2, status: "scheduled",
    team1: { entrant_id: "e1", label: "Ana / Bo", score: null, players: [{ person_id: "pa", name: "Ana" }, { person_id: "pb", name: "Bo" }] },
    team2: { entrant_id: "e2", label: "Cy / Di", score: null, players: [{ person_id: "pc", name: "Cy" }, { person_id: "pd", name: "Di" }] },
  };
  beforeEach(() => {
    h.calls.length = 0;
    h.throws = null;
  });
  const open = () => {
    const island = renderIsland(NoShowControl, { match, onRecorded: async () => {} });
    const find = (id: string) => island.tree().find((e) => propsOf(e)["data-testid"] === id);
    (propsOf(find("americano-no-show-f1")!).onClick as () => void)();
    return { island, find };
  };

  it("opens a checklist of the court's four players; recording sends the ticked persons", async () => {
    const { island, find } = open();
    const boxes = island.tree().filter((e) => e.type === "input" && propsOf(e).type === "checkbox");
    expect(boxes, "all four seated players are listed").toHaveLength(4);
    (propsOf(find("americano-no-show-player-pc")!).onChange as (e: unknown) => void)({ target: { checked: true } });
    (propsOf(find("americano-no-show-record-f1")!).onClick as () => void)();
    await flush();
    expect(h.calls).toEqual([{ url: "/api/v1/fixtures/f1/no-show", json: { absent: ["pc"] } }]);
  });

  it("recording with nobody ticked sends nothing and says so", async () => {
    const { island, find } = open();
    (propsOf(find("americano-no-show-record-f1")!).onClick as () => void)();
    await flush();
    expect(h.calls).toEqual([]);
    expect(island.text()).toContain(UI["americano.noShow.pickOne"]!);
  });

  it("RB7-R4 a refused no-show shows the localised sentence, not the server's English", async () => {
    const serverEnglish = "This match is already settled, so a no-show cannot be recorded on it.";
    h.throws = new ApiV1Error(serverEnglish, 409, "NO_SHOW_ALREADY_SETTLED", {});
    const { island, find } = open();
    (propsOf(find("americano-no-show-player-pa")!).onChange as (e: unknown) => void)({ target: { checked: true } });
    (propsOf(find("americano-no-show-record-f1")!).onClick as () => void)();
    await flush();
    const shown = island.text();
    expect(shown).toContain(UI["americano.err.NO_SHOW_ALREADY_SETTLED"]!);
    expect(shown, "the server's own English is never the sentence").not.toContain(serverEnglish);
    expect(UI["americano.err.NO_SHOW_ALREADY_SETTLED"], "premise: the two differ, so the assertion can tell them apart").not.toBe(serverEnglish);
    // And a failure with no code of its own says the fallback, in the reader's language.
    h.throws = new Error("socket hang up");
    (propsOf(find("americano-no-show-record-f1")!).onClick as () => void)();
    await flush();
    expect(island.text()).toContain(UI["americano.noShow.failed"]!);
    expect(island.text()).not.toContain("socket hang up");
  });

  it("a court with no seated players offers no control (nothing to tick)", () => {
    const island = renderIsland(NoShowControl, { match: { ...match, team1: { ...match.team1, players: [] }, team2: { ...match.team2, players: undefined } }, onRecorded: async () => {} });
    expect(walk(island.tree()).filter((e) => propsOf(e)["data-testid"] === "americano-no-show-f1")).toHaveLength(0);
  });
});

// The rail's door reads the PAGE's fixtures (server props), so a court changed in the panel must refresh the page - or Draw next round
// stays shut after the last score (found driving the product, e2e W7a T11).
describe("AmericanoPanel - a change on a court refreshes the page", () => {
  const side = (id: string, label: string, players: { person_id: string; name: string }[]) => ({ entrant_id: id, label, score: null, players });
  beforeEach(() => {
    h.calls.length = 0;
    h.throws = null;
    h.refreshes = 0;
    h.view = {
      stage_id: "s1", mode: "mexicano", settings: { byeCredit: "average", matchLength: "game_out", roundMinutes: null }, leaderboard: [],
      rounds: [{ round_no: 1, matches: [{ fixture_id: "f1", fixture_no: 1, href: "/o/o/c/c/d/d/f/1", expunged: false, court: 1, status: "scheduled", team1: side("e1", "Ana / Bo", [{ person_id: "pa", name: "Ana" }, { person_id: "pb", name: "Bo" }]), team2: side("e2", "Cy / Di", [{ person_id: "pc", name: "Cy" }, { person_id: "pd", name: "Di" }]) }] }],
    };
  });

  const court = () => {
    const island = renderIsland(AmericanoPanel, { stageId: "s1", sportKey: "badminton", canEdit: true, revision: "f1:scheduled" });
    // MatchRow is a nested component the harness does not expand: take the element the panel mounts for the court, and call what it was handed.
    const row = () => island.tree().find((e) => typeof propsOf(e).onRecorded === "function" && propsOf(e).match !== undefined)!;
    return { island, row };
  };

  it("a change on a court refreshes the page once and does NOT fetch the view itself - the page's revision moving does (one /americano per change)", async () => {
    const { island, row } = court();
    await flush();
    expect(h.refreshes, "mounting refreshes nothing").toBe(0);
    expect(row(), "the panel mounts the court row with its change callback").toBeDefined();
    const before = h.calls.filter((c) => c.url.endsWith("/americano")).length;
    expect(before, "mount reads the view once").toBe(1);
    await (propsOf(row()).onRecorded as () => Promise<void>)();
    expect(h.refreshes, "the page is refreshed after a change").toBe(1);
    expect(h.calls.filter((c) => c.url.endsWith("/americano")).length, "no second read from the change itself").toBe(before);
    island.unmount?.();
  });

  it("with no revision to wait for, the change reloads the view itself (still one read)", async () => {
    const island = renderIsland(AmericanoPanel, { stageId: "s1", sportKey: "badminton", canEdit: true });
    await flush();
    const row = island.tree().find((e) => typeof propsOf(e).onRecorded === "function" && propsOf(e).match !== undefined)!;
    await (propsOf(row).onRecorded as () => Promise<void>)();
    expect(h.refreshes).toBe(1);
    expect(h.calls.filter((c) => c.url.endsWith("/americano")).length, "mount + the change's own reload").toBe(2);
  });

  it("RB7-R4 (panel) a coded refusal on the view's read shows the localised sentence, not the server's English", async () => {
    const serverEnglish = "This match is already settled, so a no-show cannot be recorded on it.";
    const { island } = court();
    await flush();
    h.throws = new ApiV1Error(serverEnglish, 409, "NO_SHOW_ALREADY_SETTLED", {});
    island.rerender?.({ stageId: "s1", sportKey: "badminton", canEdit: true, revision: "f1:in_play" });
    await flush();
    const shown = island.text();
    expect(shown).toContain(UI["americano.err.NO_SHOW_ALREADY_SETTLED"]!);
    expect(shown, "the server's English is not the sentence").not.toContain(serverEnglish);
    expect(UI["americano.err.NO_SHOW_ALREADY_SETTLED"]).not.toBe(serverEnglish);
  });

  it("a good read after a failure clears the alert", async () => {
    const { island } = court();
    await flush();
    h.throws = new ApiV1Error("boom", 409, "NO_SHOW_ALREADY_SETTLED", {});
    island.rerender?.({ stageId: "s1", sportKey: "badminton", canEdit: true, revision: "f1:in_play" });
    await flush();
    expect(island.text()).toContain(UI["americano.err.NO_SHOW_ALREADY_SETTLED"]!);
    h.throws = null;
    // The page's revision moves: the panel reads again and the stale alert goes.
    island.rerender?.({ stageId: "s1", sportKey: "badminton", canEdit: true, revision: "f1:decided" });
    await flush();
    expect(island.text(), "the alert is gone after a good read").not.toContain(UI["americano.err.NO_SHOW_ALREADY_SETTLED"]!);
  });
});

describe("MatchRow - who is offered a no-show (RB7-O13: not yet played out, and an editor)", () => {
  const p = (id: string) => ({ person_id: id, name: id });
  const base = {
    fixture_id: "fx", fixture_no: 7, href: "/o/o/c/c/d/d/f/7", expunged: false, court: 1, status: "scheduled",
    team1: { entrant_id: "e1", label: "A / B", score: null, players: [p("a"), p("b")] },
    team2: { entrant_id: "e2", label: "C / D", score: null, players: [p("c"), p("d")] },
  };
  const hasControl = (status: string, canEdit: boolean) =>
    renderIsland(MatchRow, { sportKey: "badminton", match: { ...base, status }, canEdit, onRecorded: async () => {} })
      .tree().some((e) => e.type === NoShowControl);

  it("offered for scheduled, in_play and forfeited, and only to an editor; never for a settled court (counted)", () => {
    let checked = 0;
    for (const [status, offered] of [["scheduled", true], ["in_play", true], ["forfeited", true], ["decided", false], ["finalized", false], ["abandoned", false], ["cancelled", false]] as const) {
      expect(hasControl(status, true), `${status} as an editor`).toBe(offered);
      expect(hasControl(status, false), `${status} as a viewer`).toBe(false);
      checked += 2;
    }
    expect(checked).toBe(14);
  });
});
