// Per-sport overlay group 3 H2 (R18) — the chess half of the `recent` projector: what a `boardgame.result` carries on the
// overlay wire (`side`, `method`, `outcome`), and the privacy floor (`winnerPerson` is never read, so its id never asks the
// consent resolver and never reaches the payload).
//
// The `outcome` token is read off the ENGINE's folded state after the event — `outcome.kind` "win" -> "win"; a draw or a game
// held for the tie-break -> "draw"; anything else (a double walkover) -> none — never derived from the method lists. The
// forfeit rows fold HAND ledgers through the module: the app's append guard refuses `boardgame.result{forfeit | double_forfeit}`
// on write since W2b (P21), so a live chess forfeit is `core.forfeit` (an award) which no projector sees.
//
// Anti-vacuity: every sweep counts the items it checked; zero is a failure. Empty case first.
import { describe, expect, it } from "vitest";
import { foldMatch } from "@seazn/engine/core";
import { BoardgameMethod, DECISIVE_METHODS, DRAWN_METHODS, type BoardgameState } from "@seazn/engine/sports/boardgame";
import { buildOverlayRecent, personIdsIn, recentWindow } from "../recent";
import { AWAY, HOME, newLedger, type LedgerRig } from "./_ledgers";
import { namedPersonOf } from "./_wire";

const stateOf = (rig: LedgerRig): BoardgameState =>
  foldMatch(rig.module as never, rig.cfg as never, rig.lineups, rig.events) as unknown as BoardgameState;

/** The `recent` window as the loader builds it (`buildOverlayRecent`), every id named `Player <id>`. */
const recentOf = (rig: LedgerRig) =>
  buildOverlayRecent({ active: rig.fold().active, sides: [HOME, AWAY], personOf: namedPersonOf });

/** The wire token the ENGINE's state after the event implies: a decided win, a draw, or a game held in the tie-break. */
function tokenFromEngine(state: BoardgameState): "win" | "draw" | undefined {
  if (state.outcome?.kind === "win") return "win";
  if (state.outcome?.kind === "draw" || state.phase === "tiebreak") return "draw";
  return undefined;
}

const started = (cfg: Record<string, unknown> = {}): LedgerRig => {
  const rig = newLedger("boardgame", { cfg });
  rig.add("core.start", {});
  return rig;
};

describe("`boardgame.result` projector — the empty case and the other chess events", () => {
  it("EMPTY CASE: a chess ledger with no result carries `{}` for the pairing card and the tie-break, and nothing for the start", () => {
    const rig = started({ tiebreak: true });
    rig.add("boardgame.pairing", { white: HOME, homePerson: "H-p1", awayPerson: "A-p1", board: 3 });
    expect(recentOf(rig).map((e) => [e.type, e.payload]), "the pairing card is carried, unprojected").toEqual([["boardgame.pairing", {}]]);
    rig.add("boardgame.result", { winner: null, method: "agreement" });
    rig.add("boardgame.tiebreak", { rung: "rapid", winner: HOME });
    const tie = recentOf(rig).find((e) => e.type === "boardgame.tiebreak");
    expect(tie?.payload, "the tie-break event is carried with an empty payload (H5 reads the fold, not a projector)").toEqual({});
  });
});

describe("`boardgame.result` projector — side, method and outcome", () => {
  it("a decisive result names the winner's side, the method and `outcome: win` — the home and the away winner differ", () => {
    const sides = new Set<number | undefined>();
    for (const winner of [HOME, AWAY]) {
      const rig = started();
      rig.add("boardgame.result", { winner, method: "checkmate" });
      const result = recentOf(rig).find((e) => e.type === "boardgame.result")!;
      expect(stateOf(rig).outcome?.kind, "premise: the engine decided a win").toBe("win");
      expect(result.payload).toStrictEqual({ side: winner === HOME ? 0 : 1, method: "checkmate", outcome: tokenFromEngine(stateOf(rig)) });
      expect(result.payload.outcome).toBe("win");
      sides.add(result.payload.side);
    }
    expect(sides, "both sides were driven").toEqual(new Set([0, 1]));
  });

  it("every method the engine accepts, with and without a winner: `method` as recorded and `outcome` read off the folded state (counted)", () => {
    let accepted = 0;
    const seenToken = new Set<string | undefined>();
    for (const method of BoardgameMethod.options) {
      let acceptedThisMethod = 0;
      for (const winner of [HOME, null]) {
        const rig = started();
        try {
          rig.add("boardgame.result", { winner, method });
        } catch {
          continue; // the engine refuses this pairing of method and winner (checkmate with no winner, a forfeit with none)
        }
        const result = recentOf(rig).find((e) => e.type === "boardgame.result")!;
        const token = tokenFromEngine(stateOf(rig));
        expect(result.payload.method, `${method}/${winner}`).toBe(method);
        expect(result.payload.outcome, `${method}/${winner}`).toBe(token);
        expect(result.payload.side, `${method}/${winner}`).toBe(winner === HOME ? 0 : undefined);
        seenToken.add(token);
        accepted++;
        acceptedThisMethod++;
      }
      expect(acceptedThisMethod, `the engine accepts ${method} with at least one winner shape`).toBeGreaterThan(0);
    }
    expect(accepted, "anti-vacuity: result shapes driven").toBeGreaterThanOrEqual(BoardgameMethod.options.length);
    // The sweep reaches a win, a draw AND a result the token excludes (the double walkover): three different answers.
    expect(seenToken, "win, draw and none were all reached").toEqual(new Set(["win", "draw", undefined]));
    // The engine's own lists agree the sweep covered the decisive and the drawn methods.
    for (const method of [...DECISIVE_METHODS, ...DRAWN_METHODS]) expect(BoardgameMethod.options).toContain(method);
  });

  it("each drawn method reads `outcome: draw`, with no side", () => {
    let checked = 0;
    for (const method of DRAWN_METHODS) {
      const rig = started();
      rig.add("boardgame.result", { winner: null, method });
      const result = recentOf(rig).find((e) => e.type === "boardgame.result")!;
      expect(stateOf(rig).outcome?.kind, `premise: ${method} is a draw`).toBe("draw");
      expect(result.payload, method).toStrictEqual({ method, outcome: "draw" });
      checked++;
    }
    expect(checked).toBe(DRAWN_METHODS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("a drawn game sent to the tie-break reads `outcome: draw` (the engine holds it in phase `tiebreak` with no outcome yet)", () => {
    const rig = started({ tiebreak: true });
    rig.add("boardgame.result", { winner: null, method: "agreement" });
    expect(stateOf(rig).phase, "premise").toBe("tiebreak");
    expect(stateOf(rig).outcome, "premise: no outcome yet").toBeNull();
    const result = recentOf(rig).find((e) => e.type === "boardgame.result")!;
    expect(result.payload).toStrictEqual({ method: "agreement", outcome: "draw" });
  });

  it("a legacy forfeit names its winner and reads `outcome: win`; a legacy DOUBLE forfeit reads NO outcome (a double walkover is no draw)", () => {
    // Hand ledgers: the append guard refuses both on write (P21), so no DB rig can write them — but old streams hold them.
    const forfeit = started();
    forfeit.add("boardgame.result", { winner: AWAY, method: "forfeit" });
    expect(stateOf(forfeit).outcome?.kind, "premise: the engine decides a win for the winner it names").toBe("win");
    expect(recentOf(forfeit).find((e) => e.type === "boardgame.result")!.payload).toStrictEqual({ side: 1, method: "forfeit", outcome: "win" });

    const double = started();
    double.add("boardgame.result", { winner: null, method: "double_forfeit" });
    expect(stateOf(double).outcome?.kind, "premise: a double walkover, no winner and no draw").toBe("double_walkover");
    const payload = recentOf(double).find((e) => e.type === "boardgame.result")!.payload;
    expect(payload, "no `outcome` key at all").toStrictEqual({ method: "double_forfeit" });
    expect("outcome" in payload).toBe(false);
  });

  it("a result that names no method (the pad's tap commits the result and the dock enriches it) carries no `method`", () => {
    const rig = started();
    rig.add("boardgame.result", { winner: HOME });
    const result = recentOf(rig).find((e) => e.type === "boardgame.result")!;
    expect(stateOf(rig).method, "premise: no method recorded").toBeNull();
    expect(result.payload).toStrictEqual({ side: 0, outcome: "win" });
  });
});

describe("`boardgame.result` — the privacy floor: `winnerPerson` is never read", () => {
  it("the winner's person is in the payload the scorer wrote and in the engine's state, but never in the wire payload and never asked of the consent resolver", () => {
    const rig = started();
    rig.add("boardgame.pairing", { white: HOME, homePerson: "H-p1", awayPerson: "A-p1", board: 1 });
    rig.add("boardgame.result", { winner: HOME, method: "checkmate", moves: 31, winnerPerson: "H-p1" });
    // Premises: the id IS on the recorded event and in the engine's state, so its absence below is not vacuous.
    const written = rig.events.find((e) => e.type === "boardgame.result")!;
    expect(JSON.stringify(written.payload)).toContain("H-p1");
    expect(stateOf(rig).winnerPerson).toBe("H-p1");
    const window = recentWindow(rig.fold().active);
    expect(window.length, "premise: the window holds the result").toBeGreaterThan(0);
    // The REAL projectors, run with a resolver that records what it is asked for (`personIdsIn`).
    expect(personIdsIn(window, [HOME, AWAY])).toEqual([]);
    for (const e of recentOf(rig)) expect(JSON.stringify(e), `${e.type} carries no person id`).not.toMatch(/H-p1|A-p1/);
  });
});
