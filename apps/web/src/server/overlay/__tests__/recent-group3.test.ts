// Per-sport overlay group 3 H2 + H3 + H4 (R18) — the chess half (H2), the carrom half (H3) and the generic half (H4, last) of the `recent` projector: what a `boardgame.result` carries on the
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
import { carrom } from "@seazn/engine/sports/carrom";
import { generic } from "@seazn/engine/sports/generic";
import type { RecentPerson } from "@/lib/overlay-recent-types";
import { RECENT_PROJECT, buildOverlayRecent, personIdsIn, recentWindow } from "../recent";
import { AWAY, HOME, newLedger, type LedgerRig } from "./_ledgers";
import { adjust, bankBoard, carromRig, generatorRigs } from "./_carrom-rig";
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

// ---------------------------------------------------------------------------------------------------------------------------
// Group 3 H3 — carrom. A board names its winner's side and the queen coverer; an umpire adjustment names the side whose score
// moved, the signed delta, the reason, the OFFENDER's side and the person it concerns. The breaker is never asked of the consent
// resolver (`personIdsIn` runs these very projectors), so its id never reaches the wire.
// ---------------------------------------------------------------------------------------------------------------------------

/** Every carrom event of the ledger's window as the loader builds it: a wide window, every id named `Player <id>`. */
const carromRecent = (rig: LedgerRig, personOf: (id: unknown) => RecentPerson | undefined = namedPersonOf) =>
  buildOverlayRecent({ active: rig.fold().active, sides: [rig.home, rig.away], personOf, window: 10_000 });
const adjustsOf = (rig: LedgerRig, personOf?: (id: unknown) => RecentPerson | undefined) => carromRecent(rig, personOf).filter((e) => e.type === "carrom.game.adjust");
const boardsOf = (rig: LedgerRig, personOf?: (id: unknown) => RecentPerson | undefined) => carromRecent(rig, personOf).filter((e) => e.type === "carrom.board.summary");
const nobody = (): undefined => undefined;

describe("`carrom.board.summary` projector — the empty cases and the side", () => {
  it("EMPTY CASE: the toss is carried with an empty payload (no projector: its side is the toss moment's, G1's), and no strike is carried at all", () => {
    const rig = carromRig();
    const toss = carromRecent(rig).find((e) => e.type === "carrom.toss")!;
    expect(toss.payload, "the toss rides empty").toEqual({});
    expect(Object.hasOwn(RECENT_PROJECT, "carrom.toss")).toBe(false);
    expect(Object.hasOwn(RECENT_PROJECT, "carrom.strike"), "the reserved strike has no projector either").toBe(false);
    expect(carromRecent(rig).map((e) => e.type), "premise: the window holds the toss alone (core.* is never carried)").toEqual(["carrom.toss"]);
  });

  it("a board names its winner's side (home and away differ) and nothing else when no player is named", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 4);
    bankBoard(rig, AWAY, 2);
    expect(boardsOf(rig).map((e) => e.payload)).toEqual([{ side: 0 }, { side: 1 }]);
  });

  it("the queen coverer is the board's `person`, consent-resolved; the BREAKER is in the ledger and the engine's state but never on the payload", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 4, { queenTo: HOME, breaker: "H-p1", queenBy: "H-p2" });
    const written = rig.events.find((e) => e.type === "carrom.board.summary")!.payload as { breaker?: string; queenBy?: string };
    expect(written, "premise: the ledger names both players").toMatchObject({ breaker: "H-p1", queenBy: "H-p2" });
    const [board] = boardsOf(rig);
    expect(board!.payload).toEqual({ side: 0, person: { name: "Player H-p2", masked: false } });
    expect(JSON.stringify(board), "the breaker's id is nowhere on the event").not.toContain("H-p1");
  });

  it("a queen coverer the consent resolver withholds (or the line-up never named) is ABSENT, not an empty person", () => {
    const rig = carromRig();
    bankBoard(rig, AWAY, 3, { queenTo: AWAY, queenBy: "A-p1" });
    const [board] = boardsOf(rig, nobody);
    expect(board!.payload).toEqual({ side: 1 });
    expect("person" in board!.payload).toBe(false);
  });

  it("a board with no queen coverer asks the resolver for nobody", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 1, { breaker: "H-p1" });
    const asked: string[] = [];
    buildOverlayRecent({ active: rig.fold().active, sides: [rig.home, rig.away], personOf: (id) => (typeof id === "string" ? (asked.push(id), undefined) : undefined) });
    expect(asked, "no queenBy recorded: only an ABSENT id is asked").toEqual([]);
  });
});

describe("`carrom.game.adjust` projector — side, delta, reason, person, and the offender", () => {
  it("the side is the one whose score moved; delta and reason are as recorded; a deduction's OFFENDER is the docked side", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 5);
    adjust(rig, HOME, -2, { reason: "foul" });
    const [ev] = adjustsOf(rig);
    expect(ev!.payload).toEqual({ side: 0, delta: -2, reason: "foul", offender: 0 });
  });

  it("a CREDIT to a side with no offender named is the OPPONENT's offence — from the fixture's two sides, whichever side it is", () => {
    const rig = carromRig();
    adjust(rig, HOME, 1, { reason: "due_coins" });
    adjust(rig, AWAY, 2, { reason: "foul" });
    expect(adjustsOf(rig).map((e) => [e.payload.side, e.payload.offender])).toEqual([[0, 1], [1, 0]]);
  });

  it("an offender the scorer NAMES wins over the sign rule (branch 1), including the side that moved", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 5);
    bankBoard(rig, AWAY, 5);
    adjust(rig, HOME, 2, { reason: "foul", offendingEntrantId: AWAY });
    adjust(rig, HOME, -1, { reason: "foul", offendingEntrantId: HOME });
    adjust(rig, AWAY, -1, { reason: "foul", offendingEntrantId: HOME });
    expect(adjustsOf(rig).map((e) => [e.payload.side, e.payload.delta, e.payload.offender])).toEqual([[0, 2, 1], [0, -1, 0], [1, -1, 0]]);
  });

  it("an offender that is not either side of the fixture falls back to the sign rule (never a wrong side)", () => {
    // The engine's schema takes any entrant id here; the overlay names only a side it can resolve.
    const events = [{ ...(carromRig().events[0]!), seq: 1, type: "carrom.game.adjust", payload: { entrantId: HOME, delta: 3, reason: "foul", offendingEntrantId: "someone-else" } }];
    const out = buildOverlayRecent({ active: events as never, sides: [HOME, AWAY], personOf: namedPersonOf });
    expect(out[0]!.payload).toEqual({ side: 0, delta: 3, reason: "foul", offender: 1 });
  });

  it("a delta that is zero, not finite or not a number carries NO delta and no offender-by-sign (the engine's schema refuses these; the wire is defensive)", () => {
    const base = { ...(carromRig().events[0]!), seq: 1, type: "carrom.game.adjust" };
    let checked = 0;
    for (const delta of [0, Number.NaN, Number.POSITIVE_INFINITY, "2", null, undefined]) {
      const out = buildOverlayRecent({ active: [{ ...base, payload: { entrantId: HOME, delta, reason: "foul" } }] as never, sides: [HOME, AWAY], personOf: namedPersonOf });
      expect(out[0]!.payload, `delta ${String(delta)}`).toEqual({ side: 0, reason: "foul" });
      checked++;
    }
    expect(checked).toBe(6);
    const named = buildOverlayRecent({ active: [{ ...base, payload: { entrantId: HOME, delta: 0, reason: "foul", offendingEntrantId: AWAY } }] as never, sides: [HOME, AWAY], personOf: namedPersonOf });
    expect(named[0]!.payload, "a NAMED offender still stands without a delta").toEqual({ side: 0, reason: "foul", offender: 1 });
  });

  it("`person` is present iff the recorded person resolves under consent", () => {
    const rig = carromRig();
    adjust(rig, AWAY, 1, { reason: "foul", person: "H-p1", offendingEntrantId: HOME });
    adjust(rig, AWAY, 1, { reason: "foul", offendingEntrantId: HOME });
    const named = adjustsOf(rig).map((e) => e.payload.person);
    expect(named).toEqual([{ name: "Player H-p1", masked: false }, undefined]);
    expect(adjustsOf(rig, nobody).map((e) => "person" in e.payload), "withheld").toEqual([false, false]);
  });

  it("a recorded reason of any text is carried as written (the schema takes any non-empty string; the pad offers three)", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 5);
    for (const reason of ["due_coins", "foul", "other", "striker on the line"]) adjust(rig, HOME, -1, { reason });
    const reasons = adjustsOf(rig).map((e) => e.payload.reason);
    expect(reasons).toEqual(["due_coins", "foul", "other", "striker on the line"]);
  });
});

describe("`carrom.game.adjust` offender — against the ENGINE's own `discipline.extractCards`, wherever the engine can resolve it", () => {
  /** Mirror of the engine's private `entrantIdsIn` (not exported): the entrant ids a void-resolved ledger names, by the same four
   *  payload fields. Used ONLY to pick which ledgers the equality applies to; the premises below check it against the engine's
   *  own cards (a ledger it calls "both named" is one where the engine resolved a credit's opponent). */
  function namedEntrants(rig: LedgerRig): Set<string> {
    const named = new Set<string>();
    const add = (v: unknown) => {
      if (typeof v === "string" && v.length > 0) named.add(v);
    };
    for (const e of rig.fold().active) {
      const p = (e.payload ?? {}) as Record<string, unknown>;
      const fields: unknown[] =
        e.type === "carrom.toss" ? [p.firstBreak]
        : e.type === "carrom.board.summary" ? [p.winner, p.queenTo]
        : e.type === "carrom.game.adjust" ? [p.entrantId, p.offendingEntrantId]
        : e.type === "core.forfeit" ? [p.by]
        : [];
      for (const field of fields) add(field);
    }
    return named;
  }
  const branchOf = (p: { delta: number; offendingEntrantId?: string }) => (p.offendingEntrantId !== undefined ? 1 : p.delta < 0 ? 2 : 3);

  it("on generator ledgers that name both entrants, `offender` equals the engine's `entrantSide` for the same event — all three branches reached and counted", () => {
    const rigs = [...generatorRigs(40), ...generatorRigs(24, { tieBoard: "draw", maxBoards: 3 })];
    const reached = { 1: 0, 2: 0, 3: 0 };
    let ledgers = 0;
    for (const rig of rigs) {
      if (namedEntrants(rig).size < 2) continue;
      ledgers++;
      const cards = carrom.discipline!.extractCards(rig.events as never);
      const projected = adjustsOf(rig);
      const writes = rig.fold().active.filter((e) => e.type === "carrom.game.adjust");
      expect(projected.length, "one projection per adjustment").toBe(writes.length);
      for (const [i, write] of writes.entries()) {
        const card = cards.find((c) => c.eventId === write.id)!;
        const side = card.entrantSide === rig.home ? 0 : 1;
        expect(projected[i]!.payload.offender, `seq ${write.seq}`).toBe(side);
        reached[branchOf(write.payload as { delta: number; offendingEntrantId?: string })]++;
      }
    }
    expect(ledgers, "anti-vacuity: ledgers that name both entrants").toBeGreaterThan(0);
    expect(reached[1], "branch 1 (the named offender) reached").toBeGreaterThan(0);
    expect(reached[2], "branch 2 (the docked side) reached").toBeGreaterThan(0);
    expect(reached[3], "branch 3 (the credit's opponent) reached").toBeGreaterThan(0);
  });

  it("a ledger that names ONE entrant is EXCLUDED from the equality (counted): the engine reports the side that moved; the overlay reports the other fixture side", () => {
    // Hand ledger: a lone credit, no offender named. The engine's step 4 reports `entrantId` (the side that moved) and drops the
    // person; the overlay knows both sides of its fixture and must not copy that.
    const rig = carromRig({}, null);
    adjust(rig, HOME, 2, { reason: "foul", person: "A-p1" });
    expect(namedEntrants(rig).size, "premise: the ledger names one entrant").toBe(1);
    const card = carrom.discipline!.extractCards(rig.events as never)[0]!;
    expect(card.entrantSide, "premise: the engine's step 4 reports the side that moved").toBe(HOME);
    expect(adjustsOf(rig)[0]!.payload.offender, "the overlay's own rule: the side that is not entrantId").toBe(1);
    expect(adjustsOf(rig)[0]!.payload.offender).not.toBe(card.entrantSide === rig.home ? 0 : 1);
    // The same fixture once the ledger names both: the engine now agrees (the exclusion was about its information, not a rule clash).
    bankBoard(rig, AWAY, 2);
    expect(namedEntrants(rig).size).toBe(2);
    const resolved = carrom.discipline!.extractCards(rig.events as never)[0]!;
    expect(resolved.entrantSide, "with both named, the engine resolves the credit's opponent").toBe(AWAY);
    expect(adjustsOf(rig)[0]!.payload.offender).toBe(1);
  });
});

describe("carrom person ids — `personIdsIn` asks for the queen coverer and the adjusted person, never the breaker", () => {
  it("over a window holding boards and adjustments: every `queenBy` and adjust `person` is asked; no `breaker` id is", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 4, { queenTo: HOME, breaker: "H-p1", queenBy: "H-p2" });
    bankBoard(rig, AWAY, 2, { queenTo: AWAY, breaker: "A-p1", queenBy: "A-p2" });
    bankBoard(rig, HOME, 1, { breaker: "H-p3" });
    adjust(rig, HOME, 1, { reason: "foul", person: "A-p3", offendingEntrantId: AWAY });
    const window = recentWindow(rig.fold().active);
    const asked = personIdsIn(window, [rig.home, rig.away]);
    expect([...asked].sort()).toEqual(["A-p2", "A-p3", "H-p2"]);
    for (const breaker of ["H-p1", "A-p1", "H-p3"]) expect(asked, `breaker ${breaker}`).not.toContain(breaker);
  });

  it("EMPTY CASE: a window of boards that name no player asks for nobody", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 4);
    adjust(rig, AWAY, 1, { reason: "foul" });
    expect(personIdsIn(recentWindow(rig.fold().active), [rig.home, rig.away])).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------------------------------------------
// H4 (R18) — generic's one scoring action, `generic.score {by, points != 0, person?}`: the SIZE of the press, the side that pressed
// it and the person it credits. The decided `generic.result` card is carried with an empty payload (its outcome rides H1's
// producers, so no projector is owed). `points` is SIGNED as recorded: a correction of -2 is -2 (H5 airs nothing for it), never
// its magnitude. `person` is generic's FREE STRING (the engine checks no lineup), so only a person the consent resolver names is
// carried: a withheld person, or a string that is no seeded lineup person, leaves the key out.
// ---------------------------------------------------------------------------------------------------------------------------------
const genericRig = (variant = "score"): LedgerRig => {
  const rig = newLedger("generic", { variant });
  rig.add("core.start", {});
  return rig;
};
const pressesOf = (rig: LedgerRig, personOf?: (id: unknown) => RecentPerson | undefined) =>
  buildOverlayRecent({ active: rig.fold().active, sides: [HOME, AWAY], personOf: personOf ?? namedPersonOf }).filter((e) => e.type === "generic.score");
/** The consent stand-in over a real line-up: only the seeded ids resolve, any other free string is nobody. */
const lineupOnly = (seeded: readonly string[]) => (id: unknown): RecentPerson | undefined =>
  typeof id === "string" && seeded.includes(id) ? { name: `Player ${id}`, masked: false } : undefined;

describe("`generic.score` projector — the empty cases first", () => {
  it("EMPTY CASE: a ledger with no press carries no `generic.score`; the result card is carried with an empty payload; nobody is asked for", () => {
    const rig = genericRig();
    expect(pressesOf(rig), "no press, no entry").toEqual([]);
    expect(personIdsIn(recentWindow(rig.fold().active), [rig.home, rig.away])).toEqual([]);
    rig.add("generic.result", { winnerId: HOME, p1Score: 3, p2Score: 1 });
    const card = buildOverlayRecent({ active: rig.fold().active, sides: [HOME, AWAY], personOf: namedPersonOf }).find((e) => e.type === "generic.result");
    expect(card?.payload, "the result card is carried, unprojected (its outcome is H1's producers')").toEqual({});
  });

  it("the projector is registered and total on a junk payload (a press with nothing readable carries nothing, never a throw)", () => {
    expect(typeof RECENT_PROJECT["generic.score"], "premise: registered").toBe("function");
    let checked = 0;
    for (const junk of [{}, { by: 7, points: "x", person: 5 }, { by: "nobody", points: Number.NaN }, { points: 0 }]) {
      expect(RECENT_PROJECT["generic.score"]!(junk, { sideOf: () => undefined, personOf: () => undefined }), JSON.stringify(junk)).toEqual({});
      checked++;
    }
    expect(checked).toBe(4);
  });
});

describe("`generic.score` projector — side, signed points, consented person", () => {
  it("a +3 press by home carries the side, the points and the consented person; the same press by away differs in the side only", () => {
    const rig = genericRig();
    rig.add("generic.score", { by: HOME, points: 3, person: "H-p1" });
    rig.add("generic.score", { by: AWAY, points: 3, person: "A-p1" });
    const [home, away] = pressesOf(rig);
    expect(home!.payload).toEqual({ side: 0, points: 3, person: { name: "Player H-p1", masked: false } });
    expect(away!.payload).toEqual({ side: 1, points: 3, person: { name: "Player A-p1", masked: false } });
  });

  it("a -2 correction is -2 as recorded (never its magnitude), by the side that was corrected", () => {
    const rig = genericRig();
    rig.add("generic.score", { by: HOME, points: 3 });
    rig.add("generic.score", { by: HOME, points: -2 });
    rig.add("generic.score", { by: AWAY, points: 1 });
    rig.add("generic.score", { by: AWAY, points: -1 });
    expect(pressesOf(rig).map((e) => [e.payload.side, e.payload.points])).toEqual([[0, 3], [0, -2], [1, 1], [1, -1]]);
  });

  it("a press naming no person carries no `person` key; a press with a person withheld by consent carries none either, its points and side stay", () => {
    const rig = genericRig();
    rig.add("generic.score", { by: HOME, points: 2 });
    rig.add("generic.score", { by: HOME, points: 2, person: "H-p1" });
    const none = pressesOf(rig).map((e) => e.payload);
    expect(none[0], "no person recorded").toEqual({ side: 0, points: 2 });
    expect("person" in none[0]!).toBe(false);
    const withheld = pressesOf(rig, () => undefined).map((e) => e.payload);
    expect(withheld[1], "consent withheld the recorded person").toEqual({ side: 0, points: 2 });
    expect("person" in withheld[1]!).toBe(false);
  });

  it("a `person` string that is no seeded line-up person is absent (generic's person is a free string); a seeded one stays", () => {
    const rig = genericRig();
    rig.add("generic.score", { by: HOME, points: 1, person: "not-in-the-lineup" });
    rig.add("generic.score", { by: HOME, points: 1, person: "H-p1" });
    const [stranger, seeded] = pressesOf(rig, lineupOnly(["H-p1", "A-p1"]));
    expect(stranger!.payload).toEqual({ side: 0, points: 1 });
    expect("person" in stranger!.payload).toBe(false);
    expect(seeded!.payload.person).toEqual({ name: "Player H-p1", masked: false });
  });

  it("a struck press is gone from the window; a press after it is still there (the voided point never airs)", () => {
    const rig = genericRig();
    const first = rig.add("generic.score", { by: HOME, points: 3, person: "H-p1" });
    rig.add("generic.score", { by: AWAY, points: 2 });
    rig.voidOf(first);
    expect(pressesOf(rig).map((e) => [e.payload.side, e.payload.points])).toEqual([[1, 2]]);
  });

  it("over EVERY variant the module declares (win_loss and score, counted): the same press carries the same payload", () => {
    const variants = Object.keys(generic.variants as Record<string, unknown>);
    expect(variants.length, "premise: the module declares more than one variant").toBeGreaterThan(1);
    let checked = 0;
    for (const variant of variants) {
      const rig = genericRig(variant);
      rig.add("generic.score", { by: AWAY, points: 5, person: "A-p1" });
      rig.add("generic.score", { by: AWAY, points: -3 });
      expect(pressesOf(rig).map((e) => e.payload), variant).toEqual([{ side: 1, points: 5, person: { name: "Player A-p1", masked: false } }, { side: 1, points: -3 }]);
      checked++;
    }
    expect(checked).toBe(variants.length);
  });
});

describe("generic person ids — `personIdsIn` asks for the credited person and nobody else", () => {
  it("over a window of presses: exactly the credited ids are asked, once each; a press naming nobody asks for nobody", () => {
    const rig = genericRig();
    rig.add("generic.score", { by: HOME, points: 3, person: "H-p1" });
    rig.add("generic.score", { by: AWAY, points: 2 });
    rig.add("generic.score", { by: AWAY, points: 2, person: "A-p2" });
    rig.add("generic.score", { by: HOME, points: -1, person: "H-p1" });
    expect([...personIdsIn(recentWindow(rig.fold().active), [rig.home, rig.away])].sort()).toEqual(["A-p2", "H-p1"]);
  });
});
