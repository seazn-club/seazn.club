// Per-sport overlay group 3 H5 — the moment rules in R30's order: a chess result, a carrom board / game / adjustment, a generic
// scoring press. Each is run through the REAL chain (AGENTS.md class 1): a ledger the engine's own schemas accept (`newLedger`) →
// the loader's own pure body (`wireOf`: fold → `replayDerived` → the window the H2/H3/H4 projectors build) → `momentsFor`. Every
// expected value is the ENGINE's — the methods off `DECISIVE_METHODS` / `DRAWN_METHODS` / `BoardgameMethod`, a board's points and
// a game's tally off the fold's own state, the adjust reasons off the module's `padSpec` — never a table typed here. Empty case
// first; every sweep reports how many rows it ran, and zero is a failure.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BoardgameCfg,
  BoardgameMethod,
  DECISIVE_METHODS,
  DRAWN_METHODS,
  TIEBREAK_RUNGS,
} from "@seazn/engine/sports/boardgame";
import { carrom, CarromBoardSummary } from "@seazn/engine/sports/carrom";
import { sideName } from "@/components/overlay/designs/shared/names";
import { momentIdOf } from "@/components/overlay/moment-queue";
import type { OverlayMsg } from "@/lib/overlay-model";
import { OVERLAY_RECENT_WINDOW, type RecentEvent } from "@/lib/overlay-recent-types";
import { AWAY, HOME, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { adjust, bankBoard, carromRig, detailThrough, stateThrough } from "@/server/overlay/__tests__/_carrom-rig";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import {
  CARROM_BOARD_KEY_STRIDE,
  CARROM_REASON_KEYS,
  CHESS_METHOD_KEYS,
  MOMENT_KEYS,
  MOMENT_RULES,
  carromBoardKey,
  momentsFor,
  type OverlayMoment,
} from "../overlay-moments";
import { CHESS_RUNG_KEYS, CHESS_TIEBREAK_KEY, CHESS_VARIANT_KEYS } from "../overlay-board-facts";
import enDict from "@/dictionaries/en/public.json";
import esDict from "@/dictionaries/es/public.json";
import frDict from "@/dictionaries/fr/public.json";
import nlDict from "@/dictionaries/nl/public.json";

/** Every key the rules ask for is recorded, so a key a rule emits that `MOMENT_KEYS` lacks is a red test (the dict gate's input). */
const emitted = new Set<string>();
const msg: OverlayMsg = (key, vars) => {
  emitted.add(key);
  return vars === undefined ? key : `${key}|${Object.entries(vars).map(([k, v]) => `${k}=${String(v)}`).join(",")}`;
};
const SIDES: readonly [string, string] = ["HOM", "AWY"];
type Label = { name: string; masked?: boolean; kind?: "person" | "pair" | "team" };
const PERSONS: readonly [Label, Label] = [
  { name: "Hana Okafor", masked: false, kind: "person" },
  { name: "Ravi Menon", masked: false, kind: "person" },
];

const momentsOf = (rig: LedgerRig, opts: { since?: number; labels?: readonly [Label, Label]; personOf?: (id: unknown) => undefined } = {}): OverlayMoment[] =>
  momentsFor(rig.key, wireOf(rig, opts.personOf === undefined ? {} : { personOf: opts.personOf }).recent ?? [], opts.since ?? 0, msg, SIDES, opts.labels ?? PERSONS);
const atSeq = (list: readonly OverlayMoment[], seq: number) => list.filter((m) => m.seq === seq);
const ofKind = (list: readonly OverlayMoment[], kind: string) => list.filter((m) => m.kind === kind);

afterEach(() => vi.restoreAllMocks());

// ── fixtures ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────
const chessRig = (cfg: Record<string, unknown> = {}): LedgerRig => {
  const rig = newLedger("boardgame", { cfg: { variant: "classical", ...cfg } });
  rig.add("core.start", {});
  return rig;
};
const genericRig = (): LedgerRig => {
  const rig = newLedger("generic", { variant: "score" });
  rig.add("core.start", {});
  return rig;
};
/** The most a board's winner can leave the opponent — the schema's own bound — so three of them close game 1 under the default cfg. */
const COINS_MAX = CarromBoardSummary.shape.opponentCoinsLeft.maxValue!;
const GAME_TO = 25;
/** Home banks `n` maximum boards (coin points only: no queen). The default cfg's `gameTo` is 25, so three close a game. */
const homeBoards = (rig: LedgerRig, n: number) => Array.from({ length: n }, () => bankBoard(rig, HOME, COINS_MAX));

// ── the empty cases first ────────────────────────────────────────────────────────────────────────────────────────────────────
describe("the empty cases first", () => {
  it("a window with no scoring event raises nothing, on each sport (counted) — and a bare window", () => {
    const rigs: [string, LedgerRig][] = [
      ["boardgame", (() => { const r = chessRig(); r.add("boardgame.pairing", { white: HOME, board: 3 }); return r; })()],
      ["carrom", carromRig()],
      ["generic", genericRig()],
    ];
    for (const [sport, rig] of rigs) {
      expect(momentsOf(rig), `${sport}: started, nothing scored`).toEqual([]);
      expect(momentsFor(sport, [], 0, msg, SIDES), `${sport}: an empty window`).toEqual([]);
    }
    expect(rigs.length).toBe(3);
  });

  it("an event with no rule raises nothing: carrom.toss, boardgame.pairing, boardgame.tiebreak — counted (review m14: rewritten, never deleted)", () => {
    const toss = carromRig({}, AWAY); // a toss was recorded before the start
    const pair = chessRig();
    pair.add("boardgame.pairing", { white: HOME, board: 1 });
    const tie = chessRig({ tiebreak: true });
    tie.add("boardgame.result", { winner: null, method: "agreement" });
    tie.add("boardgame.tiebreak", { rung: "blitz", winner: HOME });
    // the tie-break row's own window holds the result's DRAW slab; the tie-break itself adds none
    const tieSeq = tie.events.at(-1)!.seq;
    const unruled: [string, LedgerRig, number][] = [
      ["carrom.toss", toss, toss.events.find((e) => e.type === "carrom.toss")!.seq],
      ["boardgame.pairing", pair, pair.events.find((e) => e.type === "boardgame.pairing")!.seq],
      ["boardgame.tiebreak", tie, tieSeq],
    ];
    let checked = 0;
    for (const [type, rig, seq] of unruled) {
      expect(atSeq(momentsOf(rig), seq), `${type} raises nothing`).toEqual([]);
      expect(Object.hasOwn(MOMENT_RULES[rig.key]!, type), `${type} carries no rule`).toBe(false);
      checked++;
    }
    // the carrom strike is reserved (no schema, no rule): by construction nothing keys on it
    expect(Object.hasOwn(MOMENT_RULES.carrom!, "carrom.strike")).toBe(false);
    expect(checked).toBe(unruled.length);
  });

  it("every group 3 rule is registered on its OWN sport's event type or derived key, and only there (counted)", () => {
    expect(Object.keys(MOMENT_RULES.boardgame!)).toEqual(["boardgame.result"]);
    expect(Object.keys(MOMENT_RULES.carrom!).sort()).toEqual(["carrom.game.adjust", "derived.carromBoard", "derived.carromGame"]);
    expect(Object.keys(MOMENT_RULES.generic!)).toEqual(["generic.score"]);
    // a rule keyed on the wrong sport's event could never fire: no other sport carries a group 3 key
    let others = 0;
    for (const [sport, rules] of Object.entries(MOMENT_RULES)) {
      if (["boardgame", "carrom", "generic"].includes(sport)) continue;
      for (const key of Object.keys(rules)) {
        expect(/^(boardgame|carrom|generic)\.|^derived\.carrom/.test(key), `${sport}: ${key}`).toBe(false);
        others++;
      }
    }
    expect(others, "anti-vacuity: other sports' rules were swept").toBeGreaterThan(10);
  });
});

// ── chess ────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("chess: boardgame.result (C3)", () => {
  it("every DECISIVE method → its own headline over the winner's name, tone led (counted against the engine's list)", () => {
    let checked = 0;
    for (const method of DECISIVE_METHODS) {
      const rig = chessRig();
      const result = rig.add("boardgame.result", { winner: HOME, method });
      const [slab, ...rest] = atSeq(momentsOf(rig), result.seq);
      expect(rest, `${method}: ONE slab`).toEqual([]);
      expect(slab, `${method}: raised`).toBeDefined();
      expect(slab!.headline, method).toBe(`overlay.chess.method.${method}`);
      expect(slab!.line, `${method}: the winner, initial + surname (R44)`).toBe(sideName(PERSONS[0]));
      expect(slab!.tone).toBe("led");
      expect(slab!.kind).toBe("result");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(DECISIVE_METHODS.length);
    expect(DECISIVE_METHODS.length).toBeGreaterThan(0);
  });

  it("a win names the OTHER side when the other side won (the winner is the event's, not home by default)", () => {
    const rig = chessRig();
    const result = rig.add("boardgame.result", { winner: AWAY, method: "resign" });
    expect(atSeq(momentsOf(rig), result.seq)[0]!.line).toBe(sideName(PERSONS[1]));
  });

  it("every DRAWN method → DRAW over the method's own word, tone caution (counted against the engine's list)", () => {
    let checked = 0;
    for (const method of DRAWN_METHODS) {
      const rig = chessRig();
      const result = rig.add("boardgame.result", { winner: null, method });
      const [slab, ...rest] = atSeq(momentsOf(rig), result.seq);
      expect(rest, `${method}: ONE slab`).toEqual([]);
      expect(slab!.headline, method).toBe("overlay.moment.draw");
      expect(slab!.line, method).toBe(`overlay.chess.method.${method}`);
      expect(slab!.tone).toBe("caution");
      checked++;
    }
    expect(checked, "anti-vacuity").toBe(DRAWN_METHODS.length);
  });

  it("a drawn game with no method → DRAW alone (no line); a win with no method → the engine's own score text, never MATCH WON", () => {
    const drawn = chessRig();
    const d = drawn.add("boardgame.result", { winner: null });
    const [slab] = atSeq(momentsOf(drawn), d.seq);
    expect(slab!.headline).toBe("overlay.moment.draw");
    expect(slab!.line).toBeUndefined();

    const won = chessRig();
    const w = won.add("boardgame.result", { winner: HOME });
    const [win] = atSeq(momentsOf(won), w.seq);
    expect(win!.headline, "the engine's summary().headline after the result").toBe(won.summary().headline);
    expect(win!.headline).not.toBe("overlay.moment.matchWon");
    expect(win!.line).toBe(sideName(PERSONS[0]));
  });

  it("a drawn game sent to the tie-break → ONE DRAW slab; the tie-break itself raises none, and the tie-break winner leaves the window with the one slab (R46)", () => {
    const rig = chessRig({ tiebreak: true });
    const result = rig.add("boardgame.result", { winner: null, method: "agreement" });
    expect(rig.fold().outcome, "premise: the game is NOT decided (it waits for the tie-break)").toBeNull();
    const before = momentsOf(rig);
    expect(atSeq(before, result.seq).map((m) => m.headline)).toEqual(["overlay.moment.draw"]);
    const tie = rig.add("boardgame.tiebreak", { rung: "blitz", winner: HOME });
    const after = momentsOf(rig);
    expect(atSeq(after, tie.seq), "the tie-break raises nothing").toEqual([]);
    expect(after.filter((m) => m.kind === "result"), "still exactly one slab for the whole decided ledger").toHaveLength(1);
  });

  it("forfeit and double forfeit (hand ledgers: the append guard refuses them on write, P21) → none; a result carrying no outcome → none", () => {
    let checked = 0;
    for (const [method, winner] of [["forfeit", HOME], ["double_forfeit", null]] as const) {
      const rig = chessRig();
      const result = rig.add("boardgame.result", { winner, method });
      expect(atSeq(momentsOf(rig), result.seq), method).toEqual([]);
      checked++;
    }
    // A hand-typed event with no outcome (an old row the projector could not classify): nothing, not a guess.
    const noOutcome: RecentEvent = { seq: 5, type: "boardgame.result", at: "2026-12-01T12:00:00.000Z", payload: { method: "checkmate" } };
    expect(momentsFor("boardgame", [noOutcome], 0, msg, SIDES)).toEqual([]);
    checked++;
    expect(checked).toBe(3);
  });

  it("a method the engine grew and this table lacks: the headline falls back to the engine's score text, the line stays empty — never a guessed word", () => {
    const rig = chessRig();
    const result = rig.add("boardgame.result", { winner: HOME, method: "checkmate" });
    // `telepathy` is a name the table lacks; `constructor` and `toString` are names the TABLE OBJECT inherits - a lookup that does not
    // test OWN keys answers a function for them and prints it as the headline (the own-key guard the rule keeps).
    for (const method of ["telepathy", "constructor", "toString", "__proto__"]) {
      const recent = wireOf(rig).recent!.map((e) => (e.seq === result.seq ? { ...e, payload: { ...e.payload, method } } : e));
      const [slab] = atSeq(momentsFor("boardgame", recent, 0, msg, SIDES, PERSONS), result.seq);
      expect(slab!.headline, `method ${method}`).toBe(rig.summary().headline);
    }
  });

  it("the sequence: result voided → nothing; re-recorded → one slab at the new seq; the mount filter hides a result at or below the page's tip", () => {
    const rig = chessRig();
    const first = rig.add("boardgame.result", { winner: HOME, method: "checkmate" });
    expect(momentsOf(rig, { since: first.seq }), "mounted past the result: nothing").toEqual([]);
    rig.voidOf(first);
    expect(momentsOf(rig), "voided: nothing").toEqual([]);
    const redo = rig.add("boardgame.result", { winner: HOME, method: "resign" });
    const slabs = momentsOf(rig);
    expect(slabs.map((m) => m.seq)).toEqual([redo.seq]);
    expect(slabs[0]!.headline).toBe("overlay.chess.method.resign");
  });
});

// ── carrom ───────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("carrom: a board, a game, an umpire adjustment (C4, C5, C13)", () => {
  it("a board that leaves its game open → BOARD n, the winner by C7, +points EQUAL TO THE ENGINE'S record, tone led", () => {
    const rig = carromRig();
    const board = bankBoard(rig, HOME, 5);
    const [slab, ...rest] = atSeq(momentsOf(rig), carromBoardKey(1, 1)!);
    expect(rest).toEqual([]);
    const record = detailThrough(rig, board.seq)[0]!.boards[0]!;
    expect(slab!.headline).toBe("overlay.moment.board|n=1");
    expect(slab!.line).toBe(sideName(PERSONS[0]));
    expect(slab!.value, "the engine's own points for the board").toBe(`+${record.points}`);
    expect(slab!.queen, "no queen scored").toBeUndefined();
    expect(slab!.tone).toBe("led");
    expect(slab!.kind).toBe("board");
  });

  it("a board that scored the queen carries the flag the design marks (K6); one that covered it for the LOSER does not", () => {
    const covered = carromRig();
    const a = bankBoard(covered, HOME, 2, { queenTo: HOME });
    const [withQueen] = ofKind(momentsOf(covered), "board");
    expect(detailThrough(covered, a.seq)[0]!.boards[0]!.queenScored, "premise: the engine credited the queen").toBe(true);
    expect(withQueen!.queen).toBe(true);
    expect(withQueen!.value).toBe(`+${detailThrough(covered, a.seq)[0]!.boards[0]!.points}`);

    const lost = carromRig();
    const b = bankBoard(lost, HOME, 2, { queenTo: AWAY });
    const [noQueen] = ofKind(momentsOf(lost), "board");
    expect(detailThrough(lost, b.seq)[0]!.boards[0]!.queenScored, "premise: the engine did NOT credit it").toBe(false);
    expect(noQueen!.queen).toBeUndefined();
  });

  it("a board that closes game 1 with the match open → GAME 1 WON ONLY (no BOARD slab, C4), the tally read from the fold", () => {
    const rig = carromRig();
    const boards = homeBoards(rig, 3);
    const closer = boards[2]!;
    const onCloser = atSeq(momentsOf(rig), closer.seq);
    expect(stateThrough(rig, closer.seq).gamesWon, "premise: game 1 is won, the match is not").toEqual({ home: 1, away: 0 });
    expect(rig.fold().outcome, "premise: the match is open").toBeNull();
    expect(onCloser.map((m) => m.kind), "the game slab and nothing beside it").toEqual(["gameWon"]);
    expect(onCloser[0]!.headline).toBe("overlay.carrom.gameWon|n=1");
    expect(onCloser[0]!.line).toBe(sideName(PERSONS[0]));
    expect(onCloser[0]!.value, "the games tally, never the game's points").toBe("1 – 0");
    // the two earlier boards each aired their own BOARD slab, at their own keys
    expect(ofKind(momentsOf(rig), "board").map((m) => m.seq)).toEqual([carromBoardKey(1, 1), carromBoardKey(1, 2)]);
  });

  it("the match-deciding board → NO rule slab (the outcome producer's end, C4); a game won by the other side reads that side", () => {
    const rig = carromRig();
    homeBoards(rig, 6); // games 1 and 2 to home: bestOf 3 → decided
    expect(rig.fold().outcome, "premise: the match is decided").not.toBeNull();
    const decider = rig.events.at(-1)!;
    expect(atSeq(momentsOf(rig), decider.seq), "the deciding board raises no rule slab").toEqual([]);
    expect(ofKind(momentsOf(rig), "gameWon").map((m) => m.headline), "game 1's slab still stands").toEqual(["overlay.carrom.gameWon|n=1"]);

    const away = carromRig();
    for (let i = 0; i < 3; i++) bankBoard(away, AWAY, COINS_MAX);
    expect(ofKind(momentsOf(away), "gameWon")[0]!.line).toBe(sideName(PERSONS[1]));
  });

  it("a drawn game (tieBoard: draw) → GAME n over DRAW, the games tally unchanged (C13)", () => {
    const rig = carromRig({ tieBoard: "draw", maxBoards: 2 });
    bankBoard(rig, HOME, 5);
    const last = bankBoard(rig, AWAY, 5);
    expect(stateThrough(rig, last.seq).games[0]!.winner, "premise: the game is drawn").toBe("draw");
    const [slab] = ofKind(momentsOf(rig), "gameWon");
    expect(slab!.headline).toBe("overlay.moment.gameWon|n=1");
    expect(slab!.line).toBe("overlay.moment.draw");
    expect(slab!.value).toBe("0 – 0");
    expect(slab!.tone, "a level result is a caution, as DRAW is").toBe("caution");
  });

  it("a foul → FOUL over the offender and the signed delta; the offender is the NAMED side, and a credit's offender is the other side", () => {
    const rig = carromRig();
    // A credit to HOME with the offender named (the scorer's `offendingEntrantId`)
    const named = adjust(rig, HOME, 2, { reason: "foul", offendingEntrantId: AWAY });
    // A credit with none named: the offender is the other side of the fixture
    const unnamed = adjust(rig, AWAY, 1, { reason: "foul" });
    const slabs = momentsOf(rig);
    const [a] = atSeq(slabs, named.seq);
    const [b] = atSeq(slabs, unnamed.seq);
    expect(a!.headline).toBe("overlay.carrom.reason.foul");
    expect(a!.line, "the offender is away").toBe(sideName(PERSONS[1]));
    expect(a!.value).toBe("+2");
    expect(a!.tone).toBe("caution");
    expect(b!.line, "away was credited, so home offended").toBe(sideName(PERSONS[0]));
    expect(b!.value).toBe("+1");
    // a deduction: the docked side offended; the sign is the record's
    const docked = adjust(rig, HOME, -1, { reason: "foul" });
    const [c] = atSeq(momentsOf(rig), docked.seq);
    expect(c!.line).toBe(sideName(PERSONS[0]));
    expect(c!.value).toBe("-1");
  });

  it("COINS DUE → its own word; a recorded person is named (initial + surname) before the side; `other` raises none (R45)", () => {
    const rig = carromRig();
    const due = adjust(rig, HOME, 1, { reason: "due_coins", person: "H-p1" });
    const other = adjust(rig, HOME, 1, { reason: "other" });
    const slabs = momentsOf(rig);
    const [d] = atSeq(slabs, due.seq);
    expect(d!.headline).toBe("overlay.carrom.reason.due_coins");
    expect(d!.line, "the consent stand-in names the person `Player H-p1`: initial + surname").toBe("P. H-p1");
    expect(atSeq(slabs, other.seq), "a scorer's correction airs nothing").toEqual([]);
    // the same event with the person WITHHELD names the offending side instead
    const withheld = momentsOf(rig, { personOf: () => undefined });
    expect(atSeq(withheld, due.seq)[0]!.line).toBe(sideName(PERSONS[1]));
  });

  describe("the I4 gate: an adjustment that closes a game airs GAME n WON alone (rule 3's `carromGame` gate)", () => {
    /** Home banks two maximum boards (18), so the next 7 points close game 1 (18 + 7 = 25 = gameTo). */
    const toTwoBoards = (): LedgerRig => {
      const rig = carromRig();
      homeBoards(rig, 2);
      expect(stateThrough(rig, rig.events.length).games[0]!.score.home, "premise: 18 points, game open").toBe(2 * COINS_MAX);
      return rig;
    };
    const need = GAME_TO - 2 * COINS_MAX;

    it.each(["foul", "due_coins"] as const)("a %s whose credit closes game 1 → GAME 1 WON only, no adjustment slab beside it", (reason) => {
      const rig = toTwoBoards();
      const closer = adjust(rig, HOME, need, { reason, offendingEntrantId: AWAY });
      expect(stateThrough(rig, closer.seq).gamesWon.home, "premise: the adjustment closed the game").toBe(1);
      expect(atSeq(momentsOf(rig), closer.seq).map((m) => m.kind)).toEqual(["gameWon"]);
    });

    it("pair: the same foul ONE POINT SHORT of closing → FOUL, and no game slab", () => {
      const rig = toTwoBoards();
      const short = adjust(rig, HOME, need - 1, { reason: "foul", offendingEntrantId: AWAY });
      expect(stateThrough(rig, short.seq).gamesWon.home, "premise: the game is still open").toBe(0);
      expect(atSeq(momentsOf(rig), short.seq).map((m) => m.kind)).toEqual(["adjust"]);
    });

    it("a foul whose credit closes the MATCH → no rule slab at all (the outcome producer's, proven in H8u)", () => {
      const rig = carromRig();
      homeBoards(rig, 3); // game 1 to home
      homeBoards(rig, 2); // game 2: 18 points
      const closer = adjust(rig, HOME, need, { reason: "foul", offendingEntrantId: AWAY });
      expect(rig.fold().outcome, "premise: the match is decided").not.toBeNull();
      expect(atSeq(momentsOf(rig), closer.seq)).toEqual([]);
    });
  });

  it("names (C7/R44): a singles side initial + surname, a PAIR each partner so, a team in full, a masked name whole — expected from G4a's shared helper (counted)", () => {
    const cases: [string, readonly [Label, Label]][] = [
      ["person", PERSONS],
      ["pair", [{ name: "Ana Ruiz & Bo Lee", masked: false, kind: "pair" }, { name: "Cy Dunn / Di Fox", masked: false, kind: "pair" }]],
      ["team", [{ name: "Royal Winchester University Athletic Club II", masked: false, kind: "team" }, { name: "Harbour XI", masked: false, kind: "team" }]],
      ["masked", [{ name: "Kit M.", masked: true, kind: "person" }, { name: "Arun K.", masked: true, kind: "person" }]],
    ];
    let checked = 0;
    for (const [kind, labels] of cases) {
      const rig = carromRig();
      bankBoard(rig, HOME, 4);
      const [slab] = ofKind(momentsOf(rig, { labels }), "board");
      expect(slab!.line, kind).toBe(sideName(labels[0]));
      checked++;
    }
    expect(checked).toBe(cases.length);
    // the four really differ: the sweep would pass vacuously if the helper answered every kind alike
    expect(new Set(cases.map(([, l]) => sideName(l[0]))).size).toBe(cases.length);
    // no labels at all (an old caller): the producer's short code, never a throw
    const rig = carromRig();
    bankBoard(rig, HOME, 4);
    expect(ofKind(momentsFor("carrom", wireOf(rig).recent ?? [], 0, msg, SIDES), "board")[0]!.line).toBe(SIDES[0]);
  });
});

// ── carrom identity (R52, C14) ──────────────────────────────────────────────────────────────────────────────────────────────
describe("carrom identity: BOARD n is position-keyed by its game and its number in that game (R52, C14)", () => {
  /** Game 1: boards 1-2 (game open) then a closing third; game 2: a first board and a second. Returns the ledger. */
  const twoGames = (): LedgerRig => {
    const rig = carromRig();
    homeBoards(rig, 3);
    bankBoard(rig, AWAY, 5);
    bankBoard(rig, AWAY, 4);
    return rig;
  };

  it("the id is `${carromBoardKey(game, board)}:board` with retractBy carromBoard and source window — the pair read from the ENGINE's fold; game 2's BOARD 1 is 2001, not game 1's 1001", () => {
    const rig = twoGames();
    const boards = ofKind(momentsOf(rig), "board");
    const folded = detailThrough(rig, rig.events.length);
    const expected = folded.flatMap((game, g) => game.boards.map((_, b) => ({ game: g + 1, board: b + 1 })));
    // game 1's closing board stages GAME 1 WON instead, so its (game 1, board 3) key is never seen (C4)
    const staged = expected.filter(({ game, board }) => !(game === 1 && board === 3));
    expect(boards.map(momentIdOf)).toEqual(staged.map(({ game, board }) => `${carromBoardKey(game, board)}:board`));
    expect(boards.map(momentIdOf)).toContain("2001:board");
    expect(boards.map(momentIdOf).filter((id) => id === "1001:board")).toHaveLength(1);
    for (const m of boards) {
      expect(m.retractBy, momentIdOf(m)).toBe("carromBoard");
      expect(m.source, momentIdOf(m)).toBe("window");
    }
    expect(boards.length, "anti-vacuity").toBeGreaterThan(2);
  });

  it("the BOARD id does not move across a Correct of the board: the window after the original voided and the re-append folded raises the SAME id (R52); a Correct of a mid-game board lands on its OWN key too", () => {
    // Correct the newest board (what the pad's Correct is: the dock opens on the last scoring event) - game 1 holds board 1 only.
    const rig = carromRig();
    const original = bankBoard(rig, HOME, 3);
    const before = ofKind(momentsOf(rig), "board");
    expect(before.map(momentIdOf), "premise: BOARD 1 of game 1").toEqual(["1001:board"]);
    rig.voidOf(original);
    const replacement = rig.add("carrom.board.summary", { winner: HOME, opponentCoinsLeft: 4, queenTo: HOME }, { replaces: original.id });
    const win = wireOf(rig).recent!;
    expect(win.find((e) => e.seq === replacement.seq)?.rootSeq, "premise: the window names the replacement's root").toBe(original.seq);
    const after = ofKind(momentsFor("carrom", win, 0, msg, SIDES, PERSONS), "board");
    expect(after.map(momentIdOf), "the SAME id, though the replacement sits at a later ledger seq").toEqual(before.map(momentIdOf));
    expect(replacement.seq, "the replacement really is a later seq").toBeGreaterThan(original.seq);
    expect(after[0]!.value, "...carrying the corrected board's own points").toBe(`+${detailThrough(rig, replacement.seq)[0]!.boards[0]!.points}`);
    expect(after[0]!.queen).toBe(true);
    // The mount filter reads the ROOT: a page mounted past the original airs nothing for its Correct.
    expect(ofKind(momentsFor("carrom", win, original.seq, msg, SIDES, PERSONS), "board")).toEqual([]);
  });

  it("every other group 3 moment carries NO retractBy (a ledger id): counted over chess, a foul, a game slab and a press", () => {
    const chess = chessRig();
    chess.add("boardgame.result", { winner: HOME, method: "checkmate" });
    const carromGame = carromRig();
    homeBoards(carromGame, 3);
    adjust(carromGame, AWAY, 2, { reason: "foul" });
    const generic = genericRig();
    generic.add("generic.score", { by: HOME, points: 3 });
    let checked = 0;
    for (const rig of [chess, carromGame, generic]) {
      for (const m of momentsOf(rig).filter((x) => x.kind !== "board")) {
        expect(m.retractBy, `${rig.key}:${m.kind}`).toBeUndefined();
        expect(m.source, `${rig.key}:${m.kind}`).toBeUndefined();
        checked++;
      }
    }
    expect(checked, "chess result + game slab + foul + press").toBeGreaterThanOrEqual(4);
  });

  it("the stride guard (C14): a board at the stride stages nothing and logs the miss by name; stride - 1 is a key (one-line reason: a 1,000-board ledger is no fixture, so the row feeds a synthetic derived)", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(carromBoardKey(1, CARROM_BOARD_KEY_STRIDE), "the stride itself").toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]![0]), "named").toContain("carromBoardKey");
    expect(carromBoardKey(1, CARROM_BOARD_KEY_STRIDE - 1), "the pair: one below").toBe(CARROM_BOARD_KEY_STRIDE + CARROM_BOARD_KEY_STRIDE - 1);
    expect(warn).toHaveBeenCalledTimes(1);
    // through the real momentsFor: a synthetic derived (carrom's own cap is only a lower bound, `positive()`)
    const at = (board: number): RecentEvent => ({
      seq: 9,
      type: "carrom.board.summary",
      at: "2026-12-01T12:00:00.000Z",
      payload: { side: 0 },
      derived: { carromBoard: { game: 1, board, side: 0, points: 3, queenScored: false } },
    });
    expect(momentsFor("carrom", [at(CARROM_BOARD_KEY_STRIDE)], 0, msg, SIDES), "no id for an unkeyable board").toEqual([]);
    // `momentsFor` runs on EVERY poll for every recent event: the same stuck board must not log on every one of them (one line per
    // (game, board) per page load), and a DIFFERENT unkeyable board is a new finding that logs once.
    for (let poll = 0; poll < 5; poll++) expect(momentsFor("carrom", [at(CARROM_BOARD_KEY_STRIDE)], 0, msg, SIDES)).toEqual([]);
    expect(warn, "the same stuck board polled six times logged once in all (the stride miss above)").toHaveBeenCalledTimes(1);
    expect(carromBoardKey(2, CARROM_BOARD_KEY_STRIDE + 7), "a different unkeyable pair").toBeNull();
    expect(warn, "a new (game, board) pair logs once").toHaveBeenCalledTimes(2);
    expect(carromBoardKey(2, CARROM_BOARD_KEY_STRIDE + 7)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(carromBoardKey(2, CARROM_BOARD_KEY_STRIDE + 8), "the SAME game, another board: also a new pair").toBeNull();
    expect(warn).toHaveBeenCalledTimes(3);
    expect(momentsFor("carrom", [at(CARROM_BOARD_KEY_STRIDE - 1)], 0, msg, SIDES).map(momentIdOf), "stride - 1 airs").toEqual([
      `${CARROM_BOARD_KEY_STRIDE + CARROM_BOARD_KEY_STRIDE - 1}:board`,
    ]);
    // non-positive and fractional inputs are no key either (a guard, not a comment)
    for (const [g, b] of [[0, 1], [1, 0], [1.5, 1], [1, 2.5], [-1, 1]]) expect(carromBoardKey(g!, b!), `${g},${b}`).toBeNull();
  });

  it("the mount filter reads the EVENT's root, not the key: a page mounted at the board's seq airs nothing for it, one mounted before airs it once", () => {
    const rig = carromRig();
    const board = bankBoard(rig, HOME, 3);
    expect(ofKind(momentsOf(rig, { since: board.seq }), "board"), "mounted on the board").toEqual([]);
    expect(ofKind(momentsOf(rig, { since: board.seq - 1 }), "board")).toHaveLength(1);
  });
});

// ── generic ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────
describe("generic: generic.score", () => {
  it("+3 named → SCORE / +3 / the person, initial + surname; withheld → the side by C7; −2 → none; the sequence after a void", () => {
    const rig = genericRig();
    const named = rig.add("generic.score", { by: HOME, points: 3, person: "H-p1" });
    const [slab] = atSeq(momentsOf(rig), named.seq);
    expect(slab!.headline).toBe("overlay.moment.score");
    expect(slab!.value).toBe("+3");
    expect(slab!.line).toBe("P. H-p1");
    expect(slab!.tone).toBe("led");
    expect(slab!.kind).toBe("score");

    const [byside] = atSeq(momentsOf(rig, { personOf: () => undefined }), named.seq);
    expect(byside!.line, "the credited person is withheld: the side, never a stray id").toBe(sideName(PERSONS[0]));

    const negative = rig.add("generic.score", { by: HOME, points: -2 });
    expect(atSeq(momentsOf(rig), negative.seq), "a negative press draws no slab").toEqual([]);
    // the pair: a positive press right after still airs
    const again = rig.add("generic.score", { by: AWAY, points: 1 });
    expect(atSeq(momentsOf(rig), again.seq).map((m) => m.value)).toEqual(["+1"]);
    // after a void the voided press raises nothing, and the surviving one still does
    rig.voidOf(again);
    expect(atSeq(momentsOf(rig), again.seq)).toEqual([]);
    expect(atSeq(momentsOf(rig), named.seq)).toHaveLength(1);
  });
});

// ── key sweeps (counted) ─────────────────────────────────────────────────────────────────────────────────────────────────────
describe("key sweeps against the engine's own declarations (counted)", () => {
  it("overlay.chess.method.* is exactly BoardgameMethod.options; variant.* the cfg enum's; rung.* TIEBREAK_RUNGS", () => {
    const variants = BoardgameCfg.shape.variant.unwrap().options as readonly string[];
    expect(Object.keys(CHESS_METHOD_KEYS).sort()).toEqual([...BoardgameMethod.options].sort());
    expect(Object.keys(CHESS_VARIANT_KEYS).sort()).toEqual([...variants].sort());
    expect(Object.keys(CHESS_RUNG_KEYS).sort()).toEqual([...TIEBREAK_RUNGS].sort());
    for (const [m, key] of Object.entries(CHESS_METHOD_KEYS)) expect(key).toBe(`overlay.chess.method.${m}`);
    for (const [v, key] of Object.entries(CHESS_VARIANT_KEYS)) expect(key).toBe(`overlay.chess.variant.${v}`);
    for (const [r, key] of Object.entries(CHESS_RUNG_KEYS)) expect(key).toBe(`overlay.chess.rung.${r}`);
    expect(CHESS_TIEBREAK_KEY).toBe("overlay.chess.tiebreak");
    expect(BoardgameMethod.options.length + variants.length + TIEBREAK_RUNGS.length, "anti-vacuity").toBeGreaterThan(15);
  });

  it("carrom's reasons with a slab ⊆ the adjust reasons the module's padSpec offers, `other` named as the excluded one", () => {
    expect(carrom.padSpec, "premise: carrom declares a pad spec").toBeDefined();
    const spec = carrom.padSpec!(carrom.configSchema.parse({}));
    const offered = new Set<string>();
    for (const panel of spec.panels) {
      for (const action of panel.actions) {
        if (action.type !== "carrom.game.adjust") continue;
        for (const field of action.fields) if (field.kind === "enum" && field.path === "reason") for (const v of field.values) offered.add(v);
      }
    }
    expect(offered.size, "anti-vacuity: the pad offers reasons").toBeGreaterThan(0);
    expect(Object.keys(CARROM_REASON_KEYS).every((r) => offered.has(r)), "every slab reason is one the pad offers").toBe(true);
    const unslabbed = [...offered].filter((r) => !Object.hasOwn(CARROM_REASON_KEYS, r));
    expect(unslabbed, "the one reason with no slab is the scorer's correction").toEqual(["other"]);
  });

  it("every key a group 3 rule emits is in MOMENT_KEYS, and is authored in all four locales (counted)", () => {
    // drive every rule once so `emitted` is non-empty for the group 3 rules
    const chess = chessRig();
    chess.add("boardgame.result", { winner: HOME, method: "checkmate" });
    const draw = chessRig();
    draw.add("boardgame.result", { winner: null, method: "agreement" });
    const car = carromRig({ tieBoard: "draw", maxBoards: 2 });
    homeBoards(car, 1);
    adjust(car, AWAY, 1, { reason: "foul" });
    adjust(car, AWAY, 1, { reason: "due_coins" });
    bankBoard(car, AWAY, 5);
    const gen = genericRig();
    gen.add("generic.score", { by: HOME, points: 2 });
    emitted.clear();
    for (const rig of [chess, draw, car, gen]) momentsOf(rig);
    expect(emitted.size, "anti-vacuity: the rules asked for keys").toBeGreaterThan(5);
    for (const key of emitted) expect(MOMENT_KEYS, `${key} is a rule key`).toContain(key);
    const dicts = { en: enDict, es: esDict, fr: frDict, nl: nlDict } as Record<string, Record<string, string>>;
    let checked = 0;
    for (const key of [...MOMENT_KEYS, ...Object.values(CHESS_VARIANT_KEYS), ...Object.values(CHESS_RUNG_KEYS), CHESS_TIEBREAK_KEY]) {
      for (const [locale, dict] of Object.entries(dicts)) {
        expect(typeof dict[key], `${locale}: ${key}`).toBe("string");
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(4 * 40);
  });
});

// ── boardgame is skipped in T3's P17 (a) sweep BY NAME, with a refusal that proves why ─────────────────────────────────────────
describe("boardgame's P17 (a) skip is an asserted refusal, not a comment (review-2 m3)", () => {
  /** Appends every module event type boardgame declares, repeatedly, until the engine refuses; the count accepted AFTER the result. */
  function acceptedAfter(rig: LedgerRig): number {
    const types = Object.keys(rig.module.eventSchemas ?? {});
    let accepted = 0;
    for (let round = 0; round < 3 * OVERLAY_RECENT_WINDOW; round++) {
      let progressed = false;
      for (const type of types) {
        const payload = EVENT_FOR[type]?.(rig);
        if (payload === undefined) continue;
        try {
          rig.add(type, payload);
          accepted++;
          progressed = true;
        } catch {
          // The engine refused this one in this state. `newLedger`'s `add` pushes the envelope BEFORE its strict fold, so a refused
          // event stays in `rig.events` and would make every later append refuse too (a poisoned rig): take it back out.
          rig.events.pop();
        }
      }
      if (!progressed) return accepted;
    }
    throw new Error("premise: the engine never refused");
  }
  /** One payload per declared type that the module would ever take AFTER a result (a pairing is only offered pre/live). */
  const EVENT_FOR: Record<string, (rig: LedgerRig) => unknown> = {
    "boardgame.pairing": () => ({ white: HOME, board: 1 }),
    "boardgame.result": () => ({ winner: HOME, method: "checkmate" }),
    "boardgame.tiebreak": () => ({ rung: "blitz", winner: HOME }),
  };

  it("after a decisive result, a drawn result and a drawn result sent to the tie-break, at most OVERLAY_RECENT_WINDOW − 1 module events can follow (each case counted)", () => {
    const decisive = chessRig();
    decisive.add("boardgame.result", { winner: HOME, method: "checkmate" });
    const drawn = chessRig();
    drawn.add("boardgame.result", { winner: null, method: "agreement" });
    const tied = chessRig({ tiebreak: true });
    tied.add("boardgame.result", { winner: null, method: "agreement" });
    const cases: [string, LedgerRig][] = [["decisive", decisive], ["drawn", drawn], ["drawn to the tie-break", tied]];
    let checked = 0;
    for (const [name, rig] of cases) {
      const accepted = acceptedAfter(rig);
      expect(accepted, `${name}: no more than a window's worth can follow`).toBeLessThanOrEqual(OVERLAY_RECENT_WINDOW - 1);
      checked++;
    }
    expect(checked).toBe(3);
    // the engine still accepts ONE tie-break after a drawn-to-the-tie-break result (boardgame.ts's own phase), so the bound is not vacuous
    const probe = chessRig({ tiebreak: true });
    probe.add("boardgame.result", { winner: null, method: "agreement" });
    const afterTie = acceptedAfter(probe);
    expect(afterTie, "the tie-break phase accepts something after the result").toBeGreaterThan(0);
  });
});

// ── R58 / H5 rule 2: the twin stamp on a CORRECTED event (real chain: ledger → wireOf → momentsFor) ───────────────────────────────
describe("a corrected carrom board stamps the id of its other-kind twin (R58, H5 rule 2)", () => {
  const FOUR: [string, number][] = [[HOME, COINS_MAX], [AWAY, COINS_MAX], [HOME, COINS_MAX], [AWAY, 4]];
  /** Four boards, then board 5 recorded as `fifth` (the queen is the knob: 18 + 4 + 3 = gameTo, so with it board 5 closes game 1). */
  function withFifth(queenTo: string | null): { rig: LedgerRig; fifth: ReturnType<typeof bankBoard> } {
    const rig = carromRig();
    for (const [side, coins] of FOUR) bankBoard(rig, side as typeof HOME, coins);
    return { rig, fifth: bankBoard(rig, HOME, 4, { queenTo: queenTo as typeof HOME | null }) };
  }
  const correct = (rig: LedgerRig, old: ReturnType<typeof bankBoard>, queenTo: string | null) => {
    rig.voidOf(old);
    return rig.add(old.type, { ...(old.payload as Record<string, unknown>), queenTo }, { replaces: old.id });
  };
  const closes = (m: readonly OverlayMoment[]) => ofKind(m, "gameWon").length === 1;

  it("a PLAIN event (nobody's correction) carries no twin, whichever kind it raised: board, game and adjustment alike", () => {
    let checked = 0;
    for (const queenTo of [null, HOME]) {
      const moments = momentsOf(withFifth(queenTo).rig);
      const raised = moments.filter((m) => m.kind === "board" || m.kind === "gameWon");
      expect(raised.length, `queenTo ${queenTo}: the board and (with the queen) the game raised`).toBeGreaterThan(0);
      for (const m of raised) {
        expect(m.twin, `${m.kind} ${momentIdOf(m)}`).toBeUndefined();
        checked++;
      }
    }
    const adj = carromRig();
    adjust(adj, HOME, 2, { reason: "foul", offendingEntrantId: AWAY });
    for (const m of momentsOf(adj)) {
      expect(m.twin, "an adjustment").toBeUndefined();
      checked++;
    }
    expect(checked).toBeGreaterThanOrEqual(6);
  });

  it("a closer corrected into a non-closer: the BOARD names the GAME id the ORIGINAL held (read off the pre-Correct wire, not rebuilt)", () => {
    const { rig, fifth } = withFifth(HOME);
    const before = momentsOf(rig);
    expect(closes(before), "premise: with the queen board 5 closes game 1").toBe(true);
    const originalGameId = momentIdOf(ofKind(before, "gameWon")[0]!);
    const repl = correct(rig, fifth, null);
    const after = momentsOf(rig);
    expect(closes(after), "premise: the replacement no longer closes it").toBe(false);
    const board = ofKind(after, "board").find((m) => m.seq === carromBoardKey(1, 5))!;
    expect(board, "board 5 is now raised").toBeDefined();
    expect(board.twin, "the twin is the id the original GAME slab had").toBe(originalGameId);
    expect(repl.seq, "the original's seq is the root (not the replacement's)").not.toBe(fifth.seq);
    expect(originalGameId).toBe(`${fifth.seq}:gameWon`);
    // the twin is on THIS board only: boards 1-4 are plain
    expect(ofKind(after, "board").filter((m) => m.twin !== undefined).map(momentIdOf)).toEqual([`${carromBoardKey(1, 5)}:board`]);
  });

  it("a non-closer corrected into a closer: the GAME names the BOARD id the ORIGINAL held; a drawn game carries it too", () => {
    const { rig, fifth } = withFifth(null);
    const before = momentsOf(rig);
    expect(closes(before), "premise: without the queen board 5 leaves the game open").toBe(false);
    const originalBoardId = momentIdOf(ofKind(before, "board").find((m) => m.seq === carromBoardKey(1, 5))!);
    correct(rig, fifth, HOME);
    const after = momentsOf(rig);
    const game = ofKind(after, "gameWon")[0]!;
    expect(game, "premise: the replacement closes the game").toBeDefined();
    expect(game.twin, "the twin is the id the original BOARD slab had").toBe(originalBoardId);
    expect(game.seq, "its id stays the ROOT's seq").toBe(fifth.seq);

    // a DRAWN game (tieBoard draw, two boards a game) closed by a corrected board: the draw card names its board twin as well
    const draw = carromRig({ tieBoard: "draw", maxBoards: 2, bestOf: 3 });
    bankBoard(draw, HOME, 4);
    const second = bankBoard(draw, AWAY, 4);
    const drawBefore = momentsOf(draw);
    expect(ofKind(drawBefore, "gameWon")[0]?.line, "premise: the second board draws game 1").toContain("overlay.moment.draw");
    const drawnBoardId = `${carromBoardKey(1, 2)}:board`;
    draw.voidOf(second);
    draw.add(second.type, second.payload, { replaces: second.id });
    const drawAfter = ofKind(momentsOf(draw), "gameWon")[0]!;
    expect(drawAfter.twin, "a drawn game's card names the board that drew it").toBe(drawnBoardId);
  });

  it("an umpire adjustment that closes a game banks no board: its GAME card has no twin even when corrected", () => {
    const rig = carromRig();
    homeBoards(rig, 2);
    const adj = adjust(rig, HOME, GAME_TO - 2 * COINS_MAX, { reason: "due_coins", offendingEntrantId: AWAY });
    const closedByAdjust = ofKind(momentsOf(rig), "gameWon");
    expect(closedByAdjust.length, "premise: the adjustment closes game 1 (the game card is the adjustment's)").toBe(1);
    rig.voidOf(adj);
    rig.add(adj.type, adj.payload, { replaces: adj.id });
    const after = ofKind(momentsOf(rig), "gameWon");
    expect(after.length, "premise: still a game card after the Correct").toBe(1);
    expect(after[0]!.twin, "no board to be the twin of").toBeUndefined();
  });
});
