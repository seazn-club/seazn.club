// W7a app PR B Task 2 (engine 12.0.0; RB7-R4, T5, E1, E14): every engine refusal the app meets on the Time and on the americano draws is
// translated to the app's coded answer - never the engine's CONFIG_INVALID / INVALID_EVENT and its English.
//
// Every error below is THROWN BY THE REAL ENGINE (a real fold, a real draw), never built here, so a shape the engine changes is red here
// first. The expected codes and reasons are the brief's tables (lib/americano-engine-refusal.ts, lib/time-called-policy.ts); the cap is
// the engine's declared `AMERICANO_MAX_PLAYERS`.
import { describe, expect, it } from "vitest";
import { EngineError, foldMatchWithStoppage, type LineupPair } from "@seazn/engine/core";
import { AMERICANO_MAX_PLAYERS, drawMexicanoRound, generateAmericano, redrawAmericano, type AmericanoRow } from "@seazn/engine/scheduling";
import { builtinModules } from "@seazn/engine/sports";
import { makeEnvelope } from "@seazn/engine/testkit";
import { HttpError } from "@/lib/errors";
import { americanoEngineRefusal } from "@/lib/americano-engine-refusal";
import { TIME_CALLED_EVENT, TIME_CALLED_NOT_OFFERED, timeCalledRefusal } from "@/lib/time-called-policy";

const L: LineupPair = { home: { entrantId: "H", slots: [] }, away: { entrantId: "A", slots: [] } };
const START = { type: "core.start", payload: {} };
const TIME = { type: TIME_CALLED_EVENT, payload: {} };
const rally = (wonBy: "H" | "A") => ({ type: "badminton.rally", payload: { wonBy } });

const moduleOf = (key: string) => builtinModules.find((m) => m.key === key)!;
const cfgOf = (key: string) => {
  const m = moduleOf(key);
  return m.configSchema.parse(Object.values(m.variants as Record<string, unknown>)[0]) as Record<string, unknown>;
};

/** The engine's own refusal of folding `events` strictly (the write path's fold), or a failure if it folds. */
function refusalOfFold(sport: string, cfg: unknown, events: readonly { type: string; payload: unknown }[]): EngineError {
  try {
    foldMatchWithStoppage(moduleOf(sport) as never, cfg as never, L, events.map((e, i) => makeEnvelope(i + 1, e as never)), { strictFromSeq: 1 });
  } catch (e) {
    if (e instanceof EngineError) return e;
    throw e;
  }
  throw new Error(`premise: ${sport} folded ${events.map((e) => e.type).join(",")} without a refusal`);
}

/** The engine's own refusal of a draw. */
function refusalOf(draw: () => unknown): EngineError {
  try {
    draw();
  } catch (e) {
    if (e instanceof EngineError) return e;
    throw e;
  }
  throw new Error("premise: the engine drew without a refusal");
}

const players = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const row = (playerId: string): AmericanoRow => ({ playerId, pointsWon: 0, pointsConceded: 0, matchesWon: 0, gamesPlayed: 0, byes: 0, rotation: 0 });
const SEED = 7;

describe("RB7-R4 RB7-T5 every engine refusal of core.time_called is translated", () => {
  it("RB7-R4 RB7-T5 every engine refusal of core.time_called is translated", () => {
    // The empty case first: nothing refused is nothing translated.
    expect(timeCalledRefusal(undefined, "fx", TIME_CALLED_EVENT)).toBeNull();
    expect(timeCalledRefusal(new Error("not the engine's"), "fx", TIME_CALLED_EVENT)).toBeNull();

    const badminton = cfgOf("badminton");
    const timed = { ...badminton, timed: true };
    // 15-12 played (the brief's score), then the Time.
    const played: { type: string; payload: unknown }[] = [];
    for (let h = 0, a = 0; h < 15 || a < 12; ) {
      if (h < 15) {
        played.push(rally("H"));
        h++;
      }
      if (a < 12) {
        played.push(rally("A"));
        a++;
      }
    }
    const decided = Array.from({ length: 42 }, () => rally("H")); // two games to 21: the module decides the match
    const cases: readonly { name: string; err: EngineError; candidate: string; reason: string }[] = [
      { name: "a sport with no points unit", err: refusalOfFold("football", cfgOf("football"), [START, TIME]), candidate: TIME_CALLED_EVENT, reason: "not_timed" },
      { name: "a cfg not flagged timed", err: refusalOfFold("badminton", badminton, [START, ...played, TIME]), candidate: TIME_CALLED_EVENT, reason: "not_timed" },
      { name: "before the start", err: refusalOfFold("badminton", timed, [TIME]), candidate: TIME_CALLED_EVENT, reason: "not_in_play" },
      { name: "a match the module decided", err: refusalOfFold("badminton", timed, [START, ...decided, TIME]), candidate: TIME_CALLED_EVENT, reason: "already_decided" },
      { name: "a rally after the Time", err: refusalOfFold("badminton", timed, [START, ...played, TIME, rally("H")]), candidate: "badminton.rally", reason: "time_called" },
    ];
    // Premises: the engine's own shapes, as the brief's table names them.
    expect(cases.map((c) => [c.err.code, (c.err.data as { reason?: unknown }).reason ?? null])).toEqual([
      ["INVALID_EVENT", "time_called_unsupported"],
      ["INVALID_EVENT", "time_called_not_timed"],
      ["WRONG_PHASE", null],
      ["ALREADY_DECIDED", null],
      ["ALREADY_DECIDED", "time_called_final"],
    ]);
    let checked = 0;
    for (const c of cases) {
      const out = timeCalledRefusal(c.err, "fx-1", c.candidate);
      expect(out, c.name).toBeInstanceOf(HttpError);
      expect([out!.status, out!.code, out!.extra], c.name).toEqual([422, TIME_CALLED_NOT_OFFERED, { fixtureId: "fx-1", reason: c.reason }]);
      expect(out!.message, `${c.name}: never the engine's English`).not.toBe(c.err.message);
      checked++;
    }
    expect(checked).toBe(5);
    // WRONG_PHASE and a plain ALREADY_DECIDED belong to the Time only when the Time is the event written: for any other event they
    // stand as that event's own refusal.
    expect(timeCalledRefusal(cases[2]!.err, "fx-1", "badminton.rally"), "a rally's own WRONG_PHASE").toBeNull();
    expect(timeCalledRefusal(cases[3]!.err, "fx-1", "badminton.rally"), "a rally's own ALREADY_DECIDED").toBeNull();
  });
});

describe("RB7-R4 RB7-E1 RB7-E14 every engine refusal of an americano or mexicano draw is translated", () => {
  it("RB7-R4 RB7-E1 RB7-E14 every engine refusal of an americano or mexicano draw is translated", () => {
    // The empty case first.
    expect(americanoEngineRefusal(undefined)).toBeNull();
    expect(americanoEngineRefusal(new Error("not the engine's"))).toBeNull();

    const over = AMERICANO_MAX_PLAYERS + 1;
    const cases: readonly { name: string; err: EngineError; status: number; code: string; extra: Record<string, unknown> | undefined }[] = [
      {
        name: "americano under four",
        err: refusalOf(() => generateAmericano(players(3), { courtCount: 1, rounds: 3, drawSeed: SEED })),
        status: 422, code: "STAGE_NOT_READY", extra: { reason: "americano_too_few_players", players: 3 },
      },
      {
        name: "mexicano under four",
        err: refusalOf(() => drawMexicanoRound({ roundNo: 1, courtCount: 1, rows: players(2).map(row), credit: "average", partnerHistory: [], drawSeed: SEED })),
        status: 422, code: "STAGE_NOT_READY", extra: { reason: "americano_too_few_players", players: 2 },
      },
      {
        name: "past the field cap",
        err: refusalOf(() => generateAmericano(players(over), { courtCount: 8, rounds: 3, drawSeed: SEED })),
        status: 422, code: "AMERICANO_FIELD_CAP", extra: { players: over, max: AMERICANO_MAX_PLAYERS },
      },
      {
        name: "no court",
        err: refusalOf(() => generateAmericano(players(8), { courtCount: 0, rounds: 3, drawSeed: SEED })),
        status: 422, code: "AMERICANO_NEEDS_COURT", extra: undefined,
      },
      {
        name: "no round",
        err: refusalOf(() => generateAmericano(players(8), { courtCount: 2, rounds: 0, drawSeed: SEED })),
        status: 422, code: "AMERICANO_ROUNDS_INVALID", extra: { min: 1, max: 60 },
      },
      {
        // The app builds the player list from the roster: a player twice is the app's defect, never the organiser's.
        name: "a player listed twice",
        err: refusalOf(() => generateAmericano(["p1", "p1", "p2", "p3", "p4"], { courtCount: 1, rounds: 3, drawSeed: SEED })),
        status: 500, code: "INTERNAL", extra: { reason: "duplicate_player" },
      },
      // App PR B Task 7 (controller ruling, Task 2 m-2): the inputs below are the app's own too - the sit-out map (presence rows), the
      // stored draw seed (`americanoDrawSeed`) and the table's rows (`americanoRowsOf`) - so the engine's English never reaches an organiser.
      {
        name: "a sit-out count the app built wrong",
        err: refusalOf(() =>
          redrawAmericano({ players: players(8), courtCount: 2, fromRound: 1, toRound: 3, history: [], sitOuts: new Map([["p1", -1]]), drawSeed: SEED }),
        ),
        status: 500, code: "INTERNAL", extra: { reason: "sit_outs_invalid" },
      },
      {
        name: "a draw seed that is not an integer",
        err: refusalOf(() => generateAmericano(players(8), { courtCount: 2, rounds: 3, drawSeed: 1.5 })),
        status: 500, code: "INTERNAL", extra: { reason: "draw_seed_invalid" },
      },
      {
        name: "a table row with a negative count",
        err: refusalOf(() =>
          drawMexicanoRound({ roundNo: 2, courtCount: 1, rows: players(4).map((p, i) => (i === 0 ? { ...row(p), pointsWon: -1 } : row(p))), credit: "average", partnerHistory: [], drawSeed: SEED }),
        ),
        status: 500, code: "INTERNAL", extra: { reason: "row_invalid" },
      },
    ];
    expect(cases.map((c) => (c.err.data as { reason?: unknown }).reason), "premise: the engine's reasons").toEqual([
      "americano_needs_four",
      "mexicano_needs_four",
      "americano_field_cap",
      "americano_needs_court",
      "round_range_invalid",
      "duplicate_player",
      "sit_outs_invalid",
      "draw_seed_invalid",
      "row_invalid",
    ]);
    let checked = 0;
    for (const c of cases) {
      const out = americanoEngineRefusal(c.err);
      expect(out, c.name).toBeInstanceOf(HttpError);
      expect([out!.status, out!.code, out!.extra], c.name).toEqual([c.status, c.code, c.extra]);
      expect(out!.message, `${c.name}: never the engine's English`).not.toBe(c.err.message);
      checked++;
    }
    expect(checked).toBe(9);

    // An unrelated CONFIG_INVALID is not this module's: null, and the caller's error stands.
    expect(americanoEngineRefusal(new EngineError("CONFIG_INVALID", "another reason", { reason: "not_a_draw_reason" }))).toBeNull();
    expect(americanoEngineRefusal(new EngineError("CONFIG_INVALID", "no reason at all"))).toBeNull();
  });
});
