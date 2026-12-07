// Per-sport overlay group 3 H6 - the carrom design (K1-K12): its box (rows, the breaker's coin, the finished games as columns, the live cell), its
// header strip (GAME g - BOARD b OF max, EXTRA BOARD, FINAL), the toss card and the slabs (BOARD n, FOUL / COINS DUE, GAME n WON, MATCH WON, DRAW).
//
// EVERY frame is a REAL carrom ledger (`_carrom-rig.ts`: each payload parsed by the module's own schema and folded under the write path's gate)
// through the loader's own assembly, then the model and the REAL moment rules (`momentsFor`, `stageIncoming`) - never a hand-built moment (class 1,
// the inert seam). Every expected value comes from the ENGINE's own `summary().detail` of the same ledger, the module's cfg or the dictionary.
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { carromFactsOf } from "@/lib/overlay-board-facts";
import { NAME_MAX_CHARS, bugLabelsOf } from "../../shared/names";
import { AWAY, HOME, LOCALES, SIDES, allOf, carromTossFrame, drawOf, msgOf, setFrame, textOf, tipOf, withMoment, type FrameOpts } from "./_other-frames";
import { OTHER_CARROM } from "../other-design";
import { carromRowsOf } from "../carrom/rows";
import { carromHeadOf } from "../carrom/header";
import { carromSlabOf } from "../carrom/moments";
import { OtherToss, tossOf } from "../toss";
import { outcomeSlabOf, winnerOf } from "../slab";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { adjust, bankBoard, carromRig, detailThrough, summaryThrough, type CarromSide } from "@/server/overlay/__tests__/_carrom-rig";
import { newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { stagedAll } from "../../../__tests__/_decided";
import { englishRunsIn, forbiddenIn } from "../../clock-goal/__tests__/_english-runs";
import type { OverlayFrame } from "../../types";
import type { OverlayMoment } from "@/lib/overlay-moments";

const en = msgOf("en");
const sideOfId = (id: string | null | undefined): 0 | 1 | null => (id === HOME ? 0 : id === AWAY ? 1 : null);
const last = (rig: LedgerRig): number => rig.events.length;
const detailOf = (rig: LedgerRig) => summaryThrough(rig, last(rig)).detail as { games: { score: { home: number; away: number }; winner: string | null; boards: { points: number; queenScored: boolean }[] }[]; breaker?: string };
const finished = (rig: LedgerRig) => detailOf(rig).games.filter((g) => g.winner !== null);
const decidedOf = (rig: LedgerRig): boolean => rig.fold().outcome !== null;

/** Banks boards for `winner` until the ENGINE says one more game is closed (bounded: a game that never closes is a premise failure) or the match ends. */
function closeGame(rig: LedgerRig, winner: CarromSide): void {
  const before = finished(rig).length;
  for (let i = 0; i < 12; i++) {
    bankBoard(rig, winner, 9, { queenTo: winner });
    if (decidedOf(rig) || finished(rig).length > before) return;
  }
  throw new Error("premise: the engine never closed the game");
}
/** A best-of-three won 2-0 by `winner`: the ENGINE decides when it is over. */
function wonMatch(winner: CarromSide, cfg: Record<string, unknown> = {}): LedgerRig {
  const rig = carromRig(cfg);
  closeGame(rig, winner);
  closeGame(rig, winner);
  if (!decidedOf(rig)) throw new Error("premise: two games decide a best of three");
  return rig;
}
/** The tieBoard-draw house rule, played 4-4 over the two boards the game is played to: the engine closes the game level. */
const DRAW_RULE = { tieBoard: "draw", maxBoards: 2 } as const;
function drawnMatch(): LedgerRig {
  const rig = carromRig({ ...DRAW_RULE, bestOf: 1 });
  bankBoard(rig, HOME, 4);
  bankBoard(rig, AWAY, 4);
  return rig;
}

describe("carrom rows: the breaker's coin, the finished games, the live cell", () => {
  it("mid-game, every board: the open game's points are the live cell, the breaker (the engine's) holds the white coin and the other side the black", () => {
    const rig = carromRig();
    let checked = 0;
    const script: [CarromSide, number][] = [[HOME, 4], [AWAY, 3], [HOME, 2], [AWAY, 5], [HOME, 1]];
    const breakers = new Set<string>();
    for (const [winner, coins] of script) {
      bankBoard(rig, winner, coins);
      const frame = setFrame(rig);
      const d = detailOf(rig);
      const open = d.games.find((g) => g.winner === null);
      expect(open, "premise: the game is still open").toBeDefined();
      const rows = carromRowsOf(frame);
      for (const side of [0, 1] as const) {
        expect(rows[side].cells.at(-1), `board ${checked + 1}, row ${side}: the live cell`).toEqual({ kind: "live", value: String(side === 0 ? open!.score.home : open!.score.away) });
      }
      const breaker = sideOfId(d.breaker);
      expect(breaker, "premise: the engine names who breaks the board in play").not.toBeNull();
      breakers.add(d.breaker!);
      expect(rows[breaker!].mark, `board ${checked + 1}: the breaker's coin`).toEqual({ kind: "coin", colour: "white" });
      expect(rows[breaker === 0 ? 1 : 0].mark, `board ${checked + 1}: the other side's coin`).toEqual({ kind: "coin", colour: "black" });
      checked++;
    }
    expect(checked, "boards drawn").toBe(script.length);
    expect(breakers.size, "the break alternates (the coin MOVES - a row that kept its coin would pass a one-board test)").toBe(2);
  });

  it("finished games are columns in the engine's order, the live cell last; a column is bright for the side that won it and dim for the side that lost", () => {
    const rig = carromRig();
    closeGame(rig, HOME);
    closeGame(rig, AWAY);
    bankBoard(rig, HOME, 4);
    const frame = setFrame(rig);
    const done = finished(rig);
    expect(done.length, "premise: two games finished").toBe(2);
    const rows = carromRowsOf(frame);
    for (const side of [0, 1] as const) {
      expect(rows[side].cells.map((c) => c.kind), `row ${side}`).toEqual(["game", "game", "live"]);
      done.forEach((g, i) => {
        expect(rows[side].cells[i], `row ${side}, game ${i + 1}`).toEqual({
          kind: "game",
          value: String(side === 0 ? g.score.home : g.score.away),
          tone: sideOfId(g.winner) === side ? "won" : "lost",
        });
      });
    }
  });

  it("decided: the tick is on the winner, no live cell, no coin; the winner's row says so; the finished games stay as columns", () => {
    let checked = 0;
    for (const winner of [HOME, AWAY] as const) {
      const rig = wonMatch(winner);
      const frame = setFrame(rig, { status: "finalized" });
      const rows = carromRowsOf(frame);
      const w = sideOfId(winner)!;
      expect((rig.fold().outcome as { winner?: string }).winner, "premise: the engine's winner").toBe(winner);
      expect(rows[w].mark, "the tick").toEqual({ kind: "tick" });
      expect(rows[w === 0 ? 1 : 0].mark, "the loser has none, and no coin is left").toBeNull();
      expect(rows[w].winner).toBe(true);
      expect(rows[w === 0 ? 1 : 0].winner).toBe(false);
      for (const side of [0, 1] as const) {
        expect(rows[side].cells.some((c) => c.kind === "live"), `row ${side}: no live cell once decided`).toBe(false);
        expect(rows[side].cells.length, `row ${side}: a column per finished game`).toBe(finished(rig).length);
      }
      const html = drawOf(OTHER_CARROM, frame);
      expect(html).toContain('data-decided="true"');
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a drawn match: no tick, the level game drawn plain (tone level), no live cell", () => {
    const rig = drawnMatch();
    expect((rig.fold().outcome as { kind?: string }).kind, "premise: the engine decided a draw").toBe("draw");
    const rows = carromRowsOf(setFrame(rig, { status: "finalized" }));
    expect(detailOf(rig).games[0]!.winner, "premise: the engine marks the game level").toBe("draw");
    for (const side of [0, 1] as const) {
      expect(rows[side].mark, `row ${side}`).toBeNull();
      expect(rows[side].winner).toBe(false);
      expect(rows[side].cells).toEqual([{ kind: "game", value: String(side === 0 ? detailOf(rig).games[0]!.score.home : detailOf(rig).games[0]!.score.away), tone: "level" }]);
    }
  });

  it("before the first board (and before the Start): no coin, the live cell reads 0 on both rows; abandoned: the live cell is gone", () => {
    const rig = newLedger("carrom");
    const scheduled = carromRowsOf(setFrame(rig, { status: "scheduled" }));
    for (const side of [0, 1] as const) {
      expect(scheduled[side].cells, `row ${side}`).toEqual([{ kind: "live", value: "0" }]);
      expect(scheduled[side].mark, "no breaker named yet").toBeNull();
    }
    const played = carromRig();
    bankBoard(played, HOME, 4);
    played.add("core.abandon", { reason: "rain" });
    const abandoned = carromRowsOf(setFrame(played, { status: "abandoned" }));
    for (const side of [0, 1] as const) {
      expect(abandoned[side].cells.some((c) => c.kind === "live"), `row ${side}: nothing is in play`).toBe(false);
      expect(abandoned[side].mark, "no coin on a match that stopped").toBeNull();
    }
  });

  it("box names (R51, the owner's 12): plain, masked, a pair, and the boundary pair - the label is the shared rule's, never over NAME_MAX_CHARS, the box never grows", () => {
    const whole = "A".repeat(NAME_MAX_CHARS);
    const over = "B".repeat(NAME_MAX_CHARS + 1);
    const cases: { name: string; sides: NonNullable<FrameOpts>["sides"] }[] = [
      { name: "plain teams", sides: SIDES },
      { name: "a consent-masked singles name", sides: [{ id: HOME, name: "Arun K.", kind: "person", masked: true }, SIDES[1]] },
      { name: "a doubles pair", sides: [{ id: HOME, name: "Nkechi Okonkwo / Tom Ashdown", kind: "pair", masked: false }, { id: AWAY, name: "Ike Varga / Rory Penn", kind: "pair", masked: false }] },
      { name: "the boundary pair: exactly NAME_MAX_CHARS, then one over", sides: [{ id: HOME, name: whole, kind: "team", masked: false }, { id: AWAY, name: over, kind: "team", masked: false }] },
    ];
    const rig = carromRig();
    let checked = 0;
    for (const c of cases) {
      const frame = setFrame(rig, { sides: c.sides });
      const rows = carromRowsOf(frame);
      const want = bugLabelsOf(frame.model.sides);
      expect(rows.map((r) => r.label), c.name).toEqual(want);
      for (const r of rows) {
        expect(Array.from(r.label).length, `${c.name}: ${r.label} fits the name column`).toBeLessThanOrEqual(NAME_MAX_CHARS);
        checked++;
      }
      if (c.name.startsWith("the boundary")) {
        expect(rows[0].label, "exactly NAME_MAX_CHARS shows whole").toBe(whole);
        expect(rows[1].label, "one over shows the code").toBe(frame.model.sides[1].short);
      }
    }
    expect(checked, "rows checked").toBe(cases.length * 2);
  });
});

describe("carrom header: GAME g - BOARD b OF max, EXTRA BOARD, FINAL", () => {
  it("live: the game and the board being played from the engine's detail, the cap from the cfg, then the match timer when the page has one", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 4);
    bankBoard(rig, AWAY, 2);
    bankBoard(rig, HOME, 3);
    const frame = setFrame(rig);
    const games = detailOf(rig).games;
    const open = games.find((g) => g.winner === null)!;
    const game = games.indexOf(open) + 1;
    const board = open.boards.length + 1;
    const max = (rig.cfg as { maxBoards: number }).maxBoards;
    const want = `${en("overlay.header.game", { n: game })} · ${en("overlay.header.board", { n: board, of: max })}`;
    expect(carromHeadOf(frame), "no timer: no Start recorded on the frame").toEqual({ label: want, timer: null });
    expect(carromHeadOf({ ...frame, matchElapsed: "38:12" })).toEqual({ label: want, timer: "38:12" });
    expect(board, "premise: the header moved past board 1").toBeGreaterThan(1);
  });

  it("the header moves with the match: the next board and, once a game closes, the next game at board 1", () => {
    const rig = carromRig();
    const labels: string[] = [];
    for (let i = 0; i < 3; i++) {
      bankBoard(rig, HOME, 1);
      labels.push(carromHeadOf(setFrame(rig))!.label);
    }
    expect(new Set(labels).size, "each board names itself").toBe(3);
    const closing = carromRig();
    closeGame(closing, HOME);
    expect(carromHeadOf(setFrame(closing))!.label).toBe(`${en("overlay.header.game", { n: 2 })} · ${en("overlay.header.board", { n: 1, of: (closing.cfg as { maxBoards: number }).maxBoards })}`);
  });

  it("the extra board (Law 56b): a level game past the cap reads EXTRA BOARD instead of a board number", () => {
    const rig = carromRig({ maxBoards: 2 });
    bankBoard(rig, HOME, 4);
    bankBoard(rig, AWAY, 4);
    const frame = setFrame(rig);
    const facts = carromFactsOf(frame.live.summary, frame.live);
    expect(facts.extraBoard, "premise: the board in play is past the cap").toBe(true);
    expect(carromHeadOf(frame)).toEqual({ label: `${en("overlay.header.game", { n: 1 })} · ${en("overlay.header.extraBoard")}`, timer: null });
  });

  it("decided: FINAL, and never a timer, even when the page still holds a match-elapsed reading", () => {
    const frame = setFrame(wonMatch(HOME), { status: "finalized", matchElapsed: "52:10" });
    expect(carromHeadOf(frame)).toEqual({ label: en("overlay.header.final"), timer: null });
  });

  it("not started: no timer; before any event the page holds no cap, so the strip names the board alone; once the toss is folded it names the cap from the cfg; a stopped match says its status word", () => {
    const empty = setFrame(newLedger("carrom"), { status: "scheduled" });
    expect(carromHeadOf(empty)).toEqual({ label: `${en("overlay.header.game", { n: 1 })} \u00b7 ${en("overlay.moment.board", { n: 1 })}`, timer: null });
    const tossed = newLedger("carrom");
    tossed.add("carrom.toss", { firstBreak: HOME });
    const frame = setFrame(tossed, { status: "scheduled" });
    expect(carromHeadOf(frame)).toEqual({
      label: `${en("overlay.header.game", { n: 1 })} \u00b7 ${en("overlay.header.board", { n: 1, of: (tossed.cfg as { maxBoards: number }).maxBoards })}`,
      timer: null,
    });
    const stopped = carromRig();
    bankBoard(stopped, HOME, 4);
    stopped.add("core.abandon", { reason: "rain" });
    const head = carromHeadOf(setFrame(stopped, { status: "abandoned", matchElapsed: "10:00" }));
    expect(head, "a stopped match still says something").not.toBeNull();
    expect(head!.timer, "no timer on a match that stopped").toBeNull();
    expect(head!.label, "the model's status word, never a board number").not.toContain(en("overlay.header.game", { n: 1 }));
  });

  it("every locale: the header's words are the dictionary's own", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 4);
    const seen = new Set<string>();
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const frame = setFrame(rig, { msg });
      const open = detailOf(rig).games.find((g) => g.winner === null)!;
      expect(carromHeadOf(frame)!.label, locale).toBe(`${msg("overlay.header.game", { n: 1 })} · ${msg("overlay.header.board", { n: open.boards.length + 1, of: (rig.cfg as { maxBoards: number }).maxBoards })}`);
      seen.add(carromHeadOf(frame)!.label);
    }
    expect(seen.size, "four locales, four headers").toBe(4);
  });
});

describe("carrom toss card: {side} BREAKS FIRST, the coin on the breaker", () => {
  it("names the side the ENGINE recorded as breaking first, both ways, in the sentence the dictionary words", () => {
    let checked = 0;
    for (const side of [0, 1] as const) {
      const { frame, rig } = carromTossFrame(side);
      expect(summaryThrough(rig, last(rig)).detail).toMatchObject({ firstBreak: side === 0 ? HOME : AWAY });
      const toss = tossOf(frame);
      expect(toss, "the card").not.toBeNull();
      const html = drawOf(OTHER_CARROM, frame);
      const name = side === 0 ? "Harbour Hawks" : "Riverside Royals";
      expect(textOf(html, "ot-toss-text"), `side ${side}`).toBe(en("overlay.toss.breaksFirst", { team: name }));
      expect(textOf(html, "ot-toss-coin"), "the coin carries the breaker's initial").toBe(name[0]);
      expect(textOf(html, "ot-toss-kicker")).toBe(en("overlay.toss.kicker"));
      expect(html).toContain('data-testid="ovl-toss-card"');
      expect(html).toContain(`data-side="${side}"`);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a design that declares no toss draws none even with a toss on air (the card's own `drawsToss` guard, not only the core's filter); the same frame with it on draws the card", () => {
    let checked = 0;
    for (const side of [0, 1] as const) {
      const { frame } = carromTossFrame(side);
      expect(frame.onAir?.kind, "premise: a toss is on air").toBe("toss");
      expect(tossOf(frame), "premise: the frame holds a drawable toss").not.toBeNull();
      const off = renderToStaticMarkup(createElement(OtherToss, { frame, drawsToss: false }));
      expect(off, `side ${side}: drawsToss=false draws nothing`).toBe("");
      const on = renderToStaticMarkup(createElement(OtherToss, { frame, drawsToss: true }));
      expect(on, `side ${side}: the pair draws the card`).toContain('data-testid="ovl-toss-card"');
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("R37: a person is initial + surname, a masked youth whole, a pair each partner - never the full name the headline carries; every locale words the sentence", () => {
    const cases = [
      { sides: [{ id: HOME, name: "Nkechi Okonkwo", kind: "person" as const, masked: false }, SIDES[1]] as FrameOpts["sides"], want: "N. Okonkwo" },
      { sides: [{ id: HOME, name: "Arun K.", kind: "person" as const, masked: true }, SIDES[1]] as FrameOpts["sides"], want: "Arun K." },
      { sides: [{ id: HOME, name: "Nkechi Okonkwo / Tom Ashdown", kind: "pair" as const, masked: false }, SIDES[1]] as FrameOpts["sides"], want: "N. Okonkwo / T. Ashdown" },
    ];
    let checked = 0;
    for (const c of cases) {
      for (const locale of LOCALES) {
        const msg = msgOf(locale);
        const { frame } = carromTossFrame(0, { sides: c.sides, msg });
        const html = drawOf(OTHER_CARROM, frame);
        expect(textOf(html, "ot-toss-text"), `${c.want} ${locale}`).toBe(msg("overlay.toss.breaksFirst", { team: c.want }));
        checked++;
      }
    }
    expect(checked, "cases x locales").toBe(cases.length * LOCALES.length);
  });

  it("a toss moment that names no side, or a card the design is not on air for, draws nothing", () => {
    const { frame } = carromTossFrame(0);
    const onAir = frame.onAir as Extract<OverlayFrame["onAir"], { kind: "toss" }>;
    const blank: OverlayFrame = { ...frame, onAir: { ...onAir, moment: { ...onAir.moment, tossSide: undefined } } };
    expect(tossOf(blank)).toBeNull();
    expect(drawOf(OTHER_CARROM, blank)).not.toContain("ovl-toss-card");
    expect(drawOf(OTHER_CARROM, { ...frame, onAir: null })).not.toContain("ovl-toss-card");
  });
});

describe("carrom slabs: the moments the real rules raise, drawn", () => {
  const slabOn = (frame: OverlayFrame, moment: OverlayMoment, phase: OverlayFrame["phase"] = "hold"): string => drawOf(OTHER_CARROM, withMoment(frame, moment, phase));

  it("BOARD n: the board's number, the winner (R44), the points the engine banked - and the queen mark only when the queen counted, naming the coverer by initial + surname", () => {
    const rig = carromRig();
    const plain = bankBoard(rig, HOME, 4);
    const queen = bankBoard(rig, AWAY, 3, { queenTo: AWAY, queenBy: "A-p1" });
    let checked = 0;
    for (const [env, withQueen] of [[plain, false], [queen, true]] as const) {
      const { frame, moments } = tipOf(rig, env.seq, { names: { "A-p1": "Ike Varga" } });
      const board = moments.find((m) => m.kind === "board");
      expect(board, `seq ${env.seq}: the rule raised a BOARD`).toBeDefined();
      const boards = detailThrough(rig, env.seq)[0]!.boards;
      const banked = boards[boards.length - 1]!;
      const html = slabOn(frame, board!);
      expect(textOf(html, "overlay-moment-word")).toBe(en("overlay.moment.board", { n: boards.length }));
      expect(textOf(html, "overlay-moment-score"), "the engine's points, signed as the rule composed them").toBe(`+${banked.points}`);
      expect(allOf(html, "overlay-moment-queen").length, `queen mark ${withQueen ? "on" : "off"}`).toBe(withQueen ? 1 : 0);
      expect(html).toContain('data-tone="led"');
      expect(html).toContain('data-kind="board"');
      const slab = carromSlabOf(frame, board!);
      expect(slab.queen, "the slab's own reading").toBe(withQueen);
      expect(textOf(html, "overlay-moment-side"), "the winner, initial + surname for a singles side").toBe(withQueen ? "I. Varga" : "Harbour Hawks");
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("FOUL and COINS DUE: orange (caution), the offender, the signed delta - and a foul that closes a game airs GAME n WON alone, never beside it", () => {
    const rig = carromRig();
    bankBoard(rig, AWAY, 4);
    bankBoard(rig, HOME, 2);
    let checked = 0;
    for (const reason of ["foul", "due_coins"] as const) {
      const env = adjust(rig, AWAY, -1, { reason, offendingEntrantId: AWAY });
      const { frame, moments } = tipOf(rig, env.seq);
      const slab = moments.find((m) => m.kind === "adjust");
      expect(slab, `${reason}: raised`).toBeDefined();
      const html = slabOn(frame, slab!);
      expect(textOf(html, "overlay-moment-word")).toBe(en(reason === "foul" ? "overlay.carrom.reason.foul" : "overlay.carrom.reason.due_coins"));
      expect(textOf(html, "overlay-moment-score")).toBe("-1");
      expect(textOf(html, "overlay-moment-side"), "the offender").toBe("Riverside Royals");
      expect(html).toContain('data-tone="caution"');
      expect(html).toContain("ot-slab--orange");
      checked++;
    }
    expect(checked).toBe(2);
    // The closing adjustment: the engine closes the game on the credit, so the rules raise the game slab only.
    const closing = carromRig();
    bankBoard(closing, HOME, 9, { queenTo: HOME });
    bankBoard(closing, HOME, 9, { queenTo: HOME });
    const env = adjust(closing, HOME, 5, { reason: "foul", offendingEntrantId: AWAY });
    const { moments } = tipOf(closing, env.seq);
    expect(finished(closing).length, "premise: the credit closed the game").toBe(1);
    expect(moments.map((m) => m.kind), "GAME n WON alone: no FOUL slab beside it").toEqual(["gameWon"]);
  });

  it("GAME n WON: the game's number, the winner, the games tally after it (the engine's own count) - and a drawn game reads GAME n over DRAW", () => {
    const rig = carromRig();
    closeGame(rig, HOME);
    closeGame(rig, AWAY);
    const closer = rig.events.at(-1)!;
    const { frame, moments } = tipOf(rig, closer.seq);
    const won = moments.find((m) => m.kind === "gameWon");
    expect(won, "raised").toBeDefined();
    expect(moments.some((m) => m.kind === "board"), "the closing board airs GAME n WON alone").toBe(false);
    const games = finished(rig);
    const tally = [games.filter((g) => g.winner === HOME).length, games.filter((g) => g.winner === AWAY).length];
    const html = slabOn(frame, won!);
    expect(textOf(html, "overlay-moment-word")).toBe(en("overlay.carrom.gameWon", { n: games.length }));
    expect(textOf(html, "overlay-moment-score"), "the games tally").toBe(`${tally[0]} – ${tally[1]}`);
    expect(textOf(html, "overlay-moment-side"), "the game winner").toBe("Riverside Royals");
    expect(html).toContain("ot-slab--lime");

    const level = carromRig({ ...DRAW_RULE, bestOf: 3 });
    bankBoard(level, HOME, 4);
    const second = bankBoard(level, AWAY, 4);
    const tip = tipOf(level, second.seq);
    const drawn = tip.moments.find((m) => m.kind === "gameWon");
    expect(drawn, "a drawn game is a game slab").toBeDefined();
    const drawnHtml = slabOn(tip.frame, drawn!);
    expect(textOf(drawnHtml, "overlay-moment-word")).toBe(en("overlay.moment.gameWon", { n: 1 }));
    expect(textOf(drawnHtml, "overlay-moment-side")).toBe(en("overlay.moment.draw"));
    expect(drawnHtml).toContain("ot-slab--orange");
    expect((level.fold().outcome as unknown), "premise: the match goes on").toBeNull();
  });

  it("a slab for a kind this design has no layout for draws its headline alone; a moment that is off air draws no slab; the phase classes follow the frame", () => {
    const rig = carromRig();
    const env = bankBoard(rig, HOME, 4);
    const { frame } = tipOf(rig, env.seq);
    const odd: OverlayMoment = { seq: 9, kind: "football.goal", headline: "GOAL", tone: "led", line: "A free-text line the layout never validated" };
    const html = slabOn(frame, odd);
    expect(textOf(html, "overlay-moment-word")).toBe("GOAL");
    expect(html, "a rule's free text is never drawn on a layout that has not validated it").not.toContain("free-text");
    expect(drawOf(OTHER_CARROM, { ...frame, onAir: null })).not.toContain("overlay-moment-word");
    for (const phase of ["in", "hold", "out"] as const) expect(slabOn(frame, odd, phase)).toContain(`ot-slab--${phase}`);
  });
});

describe("carrom outcome slabs: MATCH WON and DRAW, staged by the core for this design", () => {
  // The page's own words: the stage is handed the English dictionary (`stagedAll` defaults to keys), the sides' real names.
  const stage = (rig: LedgerRig) => stagedAll("carrom", OTHER_CARROM, wireOf(rig), rig.events.at(-1)!.seq - 1, { msg: en, sideShorts: ["HAR", "RIV"], sideNames: ["Harbour Hawks", "Riverside Royals"] });

  it("the design lists both outcome producers; a won match stages MATCH WON once, a drawn one DRAW once", () => {
    expect(OTHER_CARROM.outcomeMoments).toEqual(["matchWon", "matchDrawn"]);
    const won = stage(wonMatch(HOME)).filter((m) => m.kind === "matchWon");
    expect(won).toHaveLength(1);
    const drawn = stage(drawnMatch()).filter((m) => m.kind === "matchDrawn");
    expect(drawn).toHaveLength(1);
  });

  it("MATCH WON: the winner by initial + surname (R44), the games tally with the winner's figure first, columns final - the face survives the hold", () => {
    const rig = wonMatch(AWAY);
    const frame = setFrame(rig, { status: "finalized", sides: [{ id: HOME, name: "Nkechi Okonkwo", kind: "person", masked: false }, { id: AWAY, name: "Ike Varga", kind: "person", masked: false }] });
    const moment = stage(rig).find((m) => m.kind === "matchWon")!;
    const html = drawOf(OTHER_CARROM, withMoment(frame, moment));
    expect(textOf(html, "overlay-moment-word")).toBe(en("overlay.moment.matchWon"));
    expect(textOf(html, "overlay-moment-side")).toBe("I. Varga");
    const games = finished(rig);
    const won = games.filter((g) => g.winner === AWAY).length;
    const lost = games.filter((g) => g.winner === HOME).length;
    expect(textOf(html, "overlay-moment-score")).toBe(`${won} – ${lost}`);
    expect(html).toContain("ot-slab--big");
    expect(html, "the box's tick is on the winner").toContain('data-mark="tick"');
    for (const [cls] of [["ot-slab--in"], ["ot-slab--out"]]) expect(drawOf(OTHER_CARROM, withMoment(frame, moment, cls!.endsWith("in") ? "in" : "out"))).toContain(cls!);
  });

  it("DRAW: orange, the games tally home first, NO name (nobody won) and no tick - the level game drawn plain", () => {
    const rig = drawnMatch();
    const frame = setFrame(rig, { status: "finalized" });
    const moment = stage(rig).find((m) => m.kind === "matchDrawn")!;
    const html = drawOf(OTHER_CARROM, withMoment(frame, moment));
    expect(textOf(html, "overlay-moment-word")).toBe(en("overlay.moment.draw"));
    expect(allOf(html, "overlay-moment-side"), "no name on a draw").toHaveLength(0);
    const games = finished(rig);
    expect(textOf(html, "overlay-moment-score")).toBe(`${games.filter((g) => g.winner === HOME).length} – ${games.filter((g) => g.winner === AWAY).length}`);
    expect(html).toContain("ot-slab--orange");
    expect(html).not.toContain('data-mark="tick"');
  });

  it("a MATCH WON read before the model says decided names no winner (never the side in play on a guess)", () => {
    const rig = wonMatch(HOME);
    const moment = stage(rig).find((m) => m.kind === "matchWon")!;
    const live = setFrame(carromRig());
    expect(allOf(drawOf(OTHER_CARROM, withMoment(live, moment)), "overlay-moment-side")).toHaveLength(0);
  });

  it("a side the model marks `led` while the match is undecided is never named; the same frame decided names it (both sides, counted)", () => {
    const rig = wonMatch(HOME);
    const moment = stage(rig).find((m) => m.kind === "matchWon")!;
    let checked = 0;
    for (const led of [0, 1] as const) {
      const base = setFrame(carromRig());
      const withLed = (decided: boolean): OverlayFrame => ({
        ...base,
        model: { ...base.model, decided, sides: [{ ...base.model.sides[0], led: led === 0 }, { ...base.model.sides[1], led: led === 1 }] },
      });
      expect(base.model.decided, "premise: the base frame is a live match").toBe(false);
      expect(winnerOf(withLed(false)), `led ${led}, undecided: a serving side is not a winner`).toBeNull();
      expect(outcomeSlabOf(withLed(false), moment, () => null)?.text, `led ${led}, undecided: the slab names nobody`).toBeNull();
      expect(winnerOf(withLed(true)), `led ${led}, decided: the led side`).toBe(led);
      expect(outcomeSlabOf(withLed(true), moment, () => null)?.text, `led ${led}, decided: the slab names it`).not.toBeNull();
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe("carrom design: what it declares", () => {
  it("one design for carrom: a toss, a card for each of the engine's two natural breaks (H9: `carrom-cards.test.tsx` draws them), the clock inert, the order a permutation, memoised", () => {
    expect(OTHER_CARROM.sports).toEqual(["carrom"]);
    expect(OTHER_CARROM.draws).toEqual(["moment", "toss", "break-card", "sponsor"]);
    const declared = ((builtinModules.find((m) => m.key === "carrom")?.naturalBreaks as { kinds: { kind: string }[] } | undefined)?.kinds ?? []).map((k) => k.kind);
    expect(declared.length, "premise: the engine declares carrom's breaks").toBeGreaterThan(0);
    expect([...OTHER_CARROM.breakCards].sort(), "the engine's own declaration").toEqual([...declared].sort());
    expect(OTHER_CARROM.clock).toBe("up");
    expect([...OTHER_CARROM.breakOrder].sort()).toEqual(["break-card", "innings-card", "over-card", "sponsor"]);
    const html = drawOf(OTHER_CARROM, setFrame(carromRig()));
    expect(html).toContain('data-testid="ovl-design-other"');
    expect(html).toContain('data-sport="carrom"');
  });

  it("the seam has a consumer: the real stage read stages the BOARD slab this design draws, and drawn on its frame it differs from the idle one", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 4, { queenTo: HOME });
    const staged = stagedAll("carrom", OTHER_CARROM, wireOf(rig), 0);
    const board = staged.find((m) => m.kind === "board");
    expect(board, "the stage staged the BOARD slab").toBeDefined();
    const frame = setFrame(rig);
    expect(drawOf(OTHER_CARROM, withMoment(frame, board!))).not.toBe(drawOf(OTHER_CARROM, frame));
  });
});

describe("R62: every word the carrom design draws is the dictionary's, in the org's language", () => {
  it("es / fr / nl: the header, the toss card and every slab say no English word (the sweep's own tokenizer and forbidden runs; counted)", () => {
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const msg = msgOf(locale);
      const forbidden = forbiddenIn(locale);
      const texts: string[] = [];
      const kinds = new Set<string>();
      const read = (html: string, ids: string[]): void => {
        for (const id of ids) for (const el of allOf(html, id)) texts.push(el.text);
      };
      // The header: a board, the extra board, FINAL.
      const rig = carromRig();
      bankBoard(rig, HOME, 4, { queenTo: HOME });
      texts.push(carromHeadOf(setFrame(rig, { msg }))!.label);
      const level = carromRig({ maxBoards: 2 });
      bankBoard(level, HOME, 4);
      bankBoard(level, AWAY, 4);
      texts.push(carromHeadOf(setFrame(level, { msg }))!.label);
      texts.push(carromHeadOf(setFrame(wonMatch(HOME), { msg, status: "finalized" }))!.label);
      // The toss card.
      read(drawOf(OTHER_CARROM, carromTossFrame(1, { msg }).frame), ["ot-toss-kicker", "ot-toss-text"]);
      kinds.add("toss");
      // Every slab the carrom rules raise: BOARD (with the queen), FOUL, COINS DUE, GAME n WON, a drawn game.
      const slabs = carromRig();
      const board = bankBoard(slabs, AWAY, 3, { queenTo: AWAY, queenBy: "A-p1" });
      const foul = adjust(slabs, AWAY, -1, { reason: "foul", offendingEntrantId: AWAY });
      const coins = adjust(slabs, AWAY, -1, { reason: "due_coins", offendingEntrantId: AWAY });
      for (const env of [board, foul, coins]) {
        const { frame, moments } = tipOf(slabs, env.seq, { msg });
        for (const m of moments) {
          read(drawOf(OTHER_CARROM, withMoment(frame, m)), ["overlay-moment-word", "overlay-moment-score", "overlay-moment-side"]);
          kinds.add(m.kind);
        }
      }
      const closing = carromRig();
      closeGame(closing, HOME);
      closeGame(closing, AWAY);
      const closed = tipOf(closing, closing.events.at(-1)!.seq, { msg });
      for (const m of closed.moments) {
        read(drawOf(OTHER_CARROM, withMoment(closed.frame, m)), ["overlay-moment-word", "overlay-moment-score", "overlay-moment-side"]);
        kinds.add(m.kind);
      }
      const lvl = carromRig({ ...DRAW_RULE, bestOf: 3 });
      bankBoard(lvl, HOME, 4);
      const second = bankBoard(lvl, AWAY, 4);
      const tip = tipOf(lvl, second.seq, { msg });
      for (const m of tip.moments) {
        read(drawOf(OTHER_CARROM, withMoment(tip.frame, m)), ["overlay-moment-word", "overlay-moment-score", "overlay-moment-side"]);
        kinds.add(m.kind);
      }
      // The two outcome slabs.
      for (const [match, kind] of [[wonMatch(AWAY), "matchWon"], [drawnMatch(), "matchDrawn"]] as const) {
        const frame = setFrame(match, { msg, status: "finalized" });
        const moment = stagedAll("carrom", OTHER_CARROM, wireOf(match), match.events.at(-1)!.seq - 1, { msg, sideShorts: ["HAR", "RIV"], sideNames: ["Harbour Hawks", "Riverside Royals"] }).find((m) => m.kind === kind);
        expect(moment, `${locale}: ${kind} staged`).toBeDefined();
        read(drawOf(OTHER_CARROM, withMoment(frame, moment!)), ["overlay-moment-word", "overlay-moment-score", "overlay-moment-side"]);
        kinds.add(kind);
      }
      for (const k of ["toss", "board", "adjust", "gameWon", "matchWon", "matchDrawn"]) expect(kinds, `${locale}: ${k} was rendered`).toContain(k);
      const found = englishRunsIn(texts, forbidden, ["Harbour Hawks", "Riverside Royals", "Ike Varga", "I. Varga", "H-p1", "A-p1"]);
      expect(found.hits, `${locale}: English runs`).toEqual([]);
      scanned += found.scanned;
    }
    expect(scanned, "texts scanned").toBeGreaterThan(40);
  });
});
