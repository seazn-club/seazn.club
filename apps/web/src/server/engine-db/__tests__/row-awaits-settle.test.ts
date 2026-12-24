// W2c P-7 / X-AB-5 (fix round 1, I1). `rowAwaitsSettle` is the stored-row reading of "owed the organiser's settle" that the
// desk, the division page and the phase share. It must agree with the engine's `settleOffered` (the predicate the server's
// settle guard and the console's block read) for every stage kind - a row the console demands a decision on must not be
// struck as a void on the run sheet. Pure (no DB): the stored row is the input, the expected values come from the rule
// (a bracket holds an abandon with no outcome or a level one; a table holds only one with no outcome; an expunge holds
// nothing) and from the engine's own kind sets, never from the function under test.
import { describe, expect, it } from "vitest";
import { BRACKET_KINDS, DRAW_KINDS, StageKind, settleOffered } from "@seazn/engine/core";
import { PAIR_MINTING_STAGE_KINDS } from "@/lib/chess-individual-only-rule";
import { engineFixtureStatus } from "@/lib/fixture-engine-status";
import { completionEngineStatus, rowAwaitsSettle } from "../recorded-abandon";
import { fixtureAwaitsSettle } from "@/server/usecases/competition-desk";

type Row = { status: string; outcome: unknown; has_active_abandon: boolean; expunged?: boolean; no_result: boolean };
const DRAW = { kind: "draw" };
const NO_RESULT = { kind: "no_result" };
const WIN = { kind: "win", winner: "a", loser: "b", method: "normal" };
// W7a Task 9 (G1, RB7-O3): a pair-round stage (americano/mexicano: the kinds that mint pairs) is owed NO settle - its abandon is terminal
// with a credit for each of the four - so it holds no row at all, whatever the engine's table arm offers.
const PAIR_ROUND: ReadonlySet<string> = new Set(PAIR_MINTING_STAGE_KINDS);
// RB7-D31 (W7b): a level match stands on a ladder, so there it reads as in a table stage.
const HOLDS_LEVEL: ReadonlySet<string> = new Set([...BRACKET_KINDS].filter((k) => k !== "ladder"));
const wantOf = (kind: string, inBracket: boolean | null, inTable: boolean) =>
  PAIR_ROUND.has(kind) ? false : HOLDS_LEVEL.has(kind) ? inBracket : inTable;

// [name, row, held in a bracket, held in a table]. `null`: unreachable and so not asserted - a bracket's withdrawal
// WALKS OVER (withdrawal.ts), it never expunges, so the kernel's own settle precondition is the only authority there.
const ROWS: [string, Row, boolean | null, boolean][] = [
  ["abandoned, nobody decided", { status: "abandoned", outcome: null, has_active_abandon: true, no_result: false }, true, true],
  ["abandoned at a level no_result", { status: "abandoned", outcome: NO_RESULT, has_active_abandon: true, no_result: false }, true, false],
  ["abandoned at a level draw", { status: "abandoned", outcome: DRAW, has_active_abandon: true, no_result: false }, true, false],
  ["abandoned with a winner", { status: "abandoned", outcome: WIN, has_active_abandon: true, no_result: false }, false, false],
  ["the generator's void (abandoned, no ledger)", { status: "abandoned", outcome: null, has_active_abandon: false, no_result: false }, false, false],
  ["a withdrawal's expunge", { status: "abandoned", outcome: null, has_active_abandon: true, expunged: true, no_result: false }, null, false],
  // Rebase ruling D3: the organiser's online No result IS the settle in a table. A knockout keeps the kernel's own
  // precondition (No result is refused there before anything is written, KNOCKOUT_NEEDS_WINNER) - unchanged.
  ["the organiser's online No result", { status: "abandoned", outcome: null, has_active_abandon: true, no_result: true }, true, false],
  ["a scheduled row", { status: "scheduled", outcome: null, has_active_abandon: false, no_result: false }, false, false],
  ["an in-play row with a stale abandon flag", { status: "in_play", outcome: null, has_active_abandon: true, no_result: false }, false, false],
  ["a decided row", { status: "decided", outcome: WIN, has_active_abandon: false, no_result: false }, false, false],
];

describe("rowAwaitsSettle: the stored-row reading agrees with the engine's settle offer in every stage kind", () => {
  it("empty case first: a plain scheduled row is held by no stage kind, and the two kind sets cover every kind", () => {
    const scheduled: Row = { status: "scheduled", outcome: null, has_active_abandon: false, no_result: false };
    let checked = 0;
    for (const kind of StageKind.options) {
      expect(rowAwaitsSettle(kind, scheduled), kind).toBe(false);
      checked++;
    }
    expect(checked).toBe(BRACKET_KINDS.size + DRAW_KINDS.size);
    expect(checked).toBeGreaterThan(0);
  });

  it("every kind x every row: a bracket and a table hold exactly the rows the rule says (counted, both answers reached)", () => {
    let checked = 0;
    let held = 0;
    for (const kind of StageKind.options)
      for (const [why, row, inBracket, inTable] of ROWS) {
        const want = wantOf(kind, inBracket, inTable);
        if (want === null) continue;
        expect(rowAwaitsSettle(kind, row), `${kind}: ${why}`).toBe(want);
        expect(fixtureAwaitsSettle(kind, row), `${kind}: ${why} (the desk's entry)`).toBe(want);
        checked++;
        if (want) held++;
      }
    expect(checked).toBe(StageKind.options.length * ROWS.length - HOLDS_LEVEL.size);
    expect(held, "some rows are held").toBeGreaterThan(0);
    expect(checked - held, "some rows are not").toBeGreaterThan(0);
  });

  it("a fixture outside any stage reads as a table (the same default the console and the server guard use)", () => {
    const abandoned: Row = { status: "abandoned", outcome: null, has_active_abandon: true, no_result: false };
    expect(rowAwaitsSettle(null, abandoned)).toBe(true);
    expect(rowAwaitsSettle(undefined, abandoned)).toBe(true);
    expect(rowAwaitsSettle(undefined, { ...abandoned, outcome: DRAW })).toBe(false);
  });

  it("it IS the engine's settleOffered, fed the stored row, outside a pair round: the two cannot drift (every kind x every row)", () => {
    let checked = 0;
    for (const kind of StageKind.options)
      for (const [why, row] of ROWS) {
        const offered =
          !PAIR_ROUND.has(kind) &&
          row.status === "abandoned" &&
          row.has_active_abandon &&
          settleOffered({}, kind === "ladder" ? "league" : kind, { outcome: row.outcome as never, abandoned: true, expunged: row.expunged === true, noResult: row.no_result, state: null });
        expect(rowAwaitsSettle(kind, row), `${kind}: ${why}`).toBe(offered);
        checked++;
      }
    expect(checked).toBe(StageKind.options.length * ROWS.length);
  });

  it("completionEngineStatus (what every stage-COMPLETION read gives a fixture): a held row is in play, every other row keeps the plain engine status - bracket AND table (N2)", () => {
    let checked = 0;
    let held = 0;
    for (const kind of StageKind.options)
      for (const [why, row, inBracket, inTable] of ROWS) {
        const want = wantOf(kind, inBracket, inTable);
        if (want === null) continue; // an expunge in a bracket is unreachable (above)
        const got = completionEngineStatus(kind, row);
        // The expected value is the rule (held => in play) and the repo's own plain mapping, never the function under test.
        expect(got, `${kind}: ${why}`).toBe(want ? "in_play" : engineFixtureStatus(row.status));
        if (want) held++;
        checked++;
      }
    expect(checked).toBe(StageKind.options.length * ROWS.length - HOLDS_LEVEL.size);
    expect(held, "some rows are held").toBeGreaterThan(0);
    // The two rows a table stage must read DIFFERENTLY though they are stored alike (abandoned, no outcome): a scorer's
    // abandon is held (in play), a withdrawal's expunge is a void (settled) - this is the completion hole of N2.
    for (const kind of [...DRAW_KINDS].filter((k) => !PAIR_ROUND.has(k))) {
      const plain = { status: "abandoned", outcome: null, has_active_abandon: true, no_result: false } satisfies Row;
      expect(completionEngineStatus(kind, plain), `${kind}: a plain abandon is in play`).toBe("in_play");
      expect(completionEngineStatus(kind, { ...plain, expunged: true }), `${kind}: an expunge is void`).toBe("void");
      expect(completionEngineStatus(kind, { ...plain, no_result: true }), `${kind}: the organiser's No result is void (D3)`).toBe("void");
      expect(completionEngineStatus(kind, { ...plain, has_active_abandon: false, no_result: false }), `${kind}: the generator's void is void`).toBe("void");
    }
  });

  it("RB7-O3 a pair round's abandon is terminal (G1): never held, a void for completion - though the engine's table arm offers a settle", () => {
    const plain = { status: "abandoned", outcome: null, has_active_abandon: true, no_result: false } satisfies Row;
    let checked = 0;
    for (const kind of PAIR_MINTING_STAGE_KINDS) {
      // differential: the engine's own offer (what rowAwaitsSettle read before Task 9) holds it.
      expect(settleOffered({}, kind, { outcome: null, abandoned: true, expunged: false, noResult: false, state: null }), `${kind}: premise`).toBe(true);
      expect(rowAwaitsSettle(kind, plain), kind).toBe(false);
      expect(fixtureAwaitsSettle(kind, plain), `${kind} (the desk)`).toBe(false);
      expect(completionEngineStatus(kind, plain), kind).toBe("void");
      checked++;
    }
    expect(checked).toBeGreaterThan(0);
  });

  it("a fixture outside any stage reads as a table here too", () => {
    expect(completionEngineStatus(null, { status: "abandoned", outcome: null, has_active_abandon: true, no_result: false })).toBe("in_play");
    expect(completionEngineStatus(undefined, { status: "abandoned", outcome: null, has_active_abandon: false, no_result: false })).toBe("void");
  });
});
