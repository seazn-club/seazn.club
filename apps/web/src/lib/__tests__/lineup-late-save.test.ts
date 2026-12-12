// P0 (staging match #1) — the late-lineup rule: a side with no saved rows may save one while the fixture is in play,
// provided nothing but the start and a toss is on the ledger. Expected values here come from the rule's own statement
// (docs in lib/lineup-late-save.ts) and from the ENGINE's event declarations, never from the list under test.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { FIXTURE_STATUSES } from "@/lib/fixture-status";
import { lineupRowsOf, lineupSaveRefusal, PRE_PLAY_EVENT_TYPES, sameLineupRows } from "@/lib/lineup-late-save";

const facts = (over: Partial<Parameters<typeof lineupSaveRefusal>[0]> = {}) => ({
  status: "in_play",
  sideHasSavedRows: false,
  ledgerEventTypes: ["core.start"],
  ...over,
});

describe("lineupSaveRefusal — the truth table", () => {
  it("a scheduled fixture always takes a lineup (the unchanged rule), with rows or without, whatever its ledger holds", () => {
    expect(lineupSaveRefusal(facts({ status: "scheduled", sideHasSavedRows: false, ledgerEventTypes: [] }))).toBeNull();
    // A saved lineup is REPLACED before the match starts (the editor's Save is a PUT of the whole lineup).
    expect(lineupSaveRefusal(facts({ status: "scheduled", sideHasSavedRows: true, ledgerEventTypes: [] }))).toBeNull();
    // Start taken back: the status follows the void-resolved ledger to scheduled, the events stay on it.
    expect(lineupSaveRefusal(facts({ status: "scheduled", ledgerEventTypes: ["core.start", "core.void"] }))).toBeNull();
  });

  it("in play: a side with NO rows and only the start (and a toss) on the ledger may save", () => {
    expect(lineupSaveRefusal(facts({ ledgerEventTypes: ["core.start"] }))).toBeNull();
    expect(lineupSaveRefusal(facts({ ledgerEventTypes: ["cricket.toss", "core.start"] }))).toBeNull();
    // The empty case, stated: an in-play fixture whose ledger is empty has nothing a lineup could contradict.
    expect(lineupSaveRefusal(facts({ ledgerEventTypes: [] }))).toBeNull();
  });

  it("in play: a side that already HAS rows is locked, whatever the ledger holds (the positive/negative pair)", () => {
    expect(lineupSaveRefusal(facts({ sideHasSavedRows: true }))).toBe("has_saved_rows");
    expect(lineupSaveRefusal(facts({ sideHasSavedRows: false }))).toBeNull();
  });

  it("in play: one scored event on the ledger locks a side with no rows", () => {
    expect(lineupSaveRefusal(facts({ ledgerEventTypes: ["core.start", "cricket.ball"] }))).toBe("play_recorded");
    // A void is an event too: a ledger that has been played on and undone is not one a squad is added to.
    expect(lineupSaveRefusal(facts({ ledgerEventTypes: ["core.start", "cricket.ball", "core.void"] }))).toBe("play_recorded");
    expect(lineupSaveRefusal(facts({ ledgerEventTypes: ["core.start", "core.note"] }))).toBe("play_recorded");
  });

  it("has_saved_rows outranks play_recorded (the reason names the first thing the organiser could not change)", () => {
    expect(lineupSaveRefusal(facts({ sideHasSavedRows: true, ledgerEventTypes: ["core.start", "cricket.ball"] }))).toBe("has_saved_rows");
  });

  it("every other status the fixtures table can hold, and any unknown one, never takes a lineup (a side with no rows, an empty ledger)", () => {
    // From the table's own declaration (lib/fixture-status.ts), so a ninth status is judged here without an edit.
    const others = FIXTURE_STATUSES.filter((s) => s !== "scheduled" && s !== "in_play");
    expect(others.length, "statuses swept").toBeGreaterThanOrEqual(6);
    for (const status of [...others, "paused", ""]) {
      expect(lineupSaveRefusal(facts({ status, ledgerEventTypes: [] })), status).toBe("status");
    }
  });
});

describe("PRE_PLAY_EVENT_TYPES — against the engine's own declarations of every shipped sport", () => {
  const declared = builtinModules.flatMap((m) =>
    Object.keys((m as { eventSchemas?: Record<string, unknown> }).eventSchemas ?? {}).map((type) => ({ sport: m.key, type })),
  );

  it("sweeps every shipped module and finds its event types (anti-vacuity: zero checked is a failure)", () => {
    expect(builtinModules.length).toBeGreaterThanOrEqual(11);
    expect(declared.length).toBeGreaterThan(50);
    expect(new Set(declared.map((d) => d.sport)).size).toBe(builtinModules.length);
  });

  it("every toss event any sport declares is a pre-play event, and every declared non-toss event type locks a side with no rows", () => {
    let tosses = 0;
    let others = 0;
    for (const { sport, type } of declared) {
      const isToss = /\.toss$/.test(type);
      const verdict = lineupSaveRefusal(facts({ ledgerEventTypes: ["core.start", type] }));
      expect(verdict, `${sport} ${type}`).toBe(isToss ? null : "play_recorded");
      if (isToss) tosses += 1;
      else others += 1;
    }
    // The three tosses the engine ships today (cricket, carrom, tennis); a fourth must be named, not silently locked.
    expect(tosses).toBeGreaterThanOrEqual(3);
    expect(others).toBeGreaterThan(40);
  });

  it("every named pre-play type other than core.start is a real declared event type (no typo can pass unseen)", () => {
    const declaredTypes = new Set(declared.map((d) => d.type));
    const named = PRE_PLAY_EVENT_TYPES.filter((t) => t !== "core.start");
    expect(named.length).toBeGreaterThan(0);
    for (const type of named) expect(declaredTypes.has(type), type).toBe(true);
  });
});

describe("lineupRowsOf / sameLineupRows — a repeat of the save on file", () => {
  it("fills what a slot leaves out as the save writes it: no position, its place in the list, no roles, a player, no pair order", () => {
    expect(lineupRowsOf([{ person_id: "a", slot: "starting" }, { person_id: "b", slot: "bench", order_no: null }])).toEqual([
      { person_id: "a", slot: "starting", position_key: null, order_no: 1, roles: [], role: "player", pair_order: null },
      { person_id: "b", slot: "bench", position_key: null, order_no: 2, roles: [], role: "player", pair_order: null },
    ]);
  });

  const saved = lineupRowsOf([
    { person_id: "a", slot: "starting", order_no: 1, position_key: "gk", roles: ["captain"], role: "player", pair_order: 1 },
    { person_id: "b", slot: "starting", order_no: 2 },
  ]);

  it("the same rows are the same save, in whatever array order; an empty pair of lists too", () => {
    expect(sameLineupRows(saved, [...saved].reverse())).toBe(true);
    expect(sameLineupRows([], [])).toBe(true);
  });

  it("any one column, person or count different is a different save", () => {
    const [a, b] = saved as [(typeof saved)[number], (typeof saved)[number]];
    const different = {
      person_id: [{ ...a, person_id: "c" }, b],
      slot: [{ ...a, slot: "bench" }, b],
      position_key: [{ ...a, position_key: null }, b],
      order_no: [{ ...a, order_no: 3 }, b],
      roles: [{ ...a, roles: [] }, b],
      role: [{ ...a, role: "coach" }, b],
      pair_order: [{ ...a, pair_order: null }, b],
      fewer: [a],
      more: [a, b, { ...b, person_id: "c" }],
      twice: [a, a],
      none: [],
    };
    let checked = 0;
    for (const [what, sent] of Object.entries(different)) {
      expect(sameLineupRows(saved, sent), what).toBe(false);
      checked++;
    }
    expect(checked, "differences checked").toBe(11);
  });
});
