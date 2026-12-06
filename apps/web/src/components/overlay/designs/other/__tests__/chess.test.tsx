// Per-sport overlay group 3 H8 - the chess design (engine key `boardgame`): its box (the colour tile, the surname, ONE cell: the engine's own line), its header strip
// (the board and the time control as a static LABEL, FINAL, the TIE-BREAK chip - never a clock, R41, and no match timer, R59e) and its slabs (the method slab, DRAW with
// the method, the no-method win).
//
// EVERY frame is a REAL boardgame ledger (`newLedger`: each payload parsed by the module's own schema and folded under the write path's gate) through the loader's own
// assembly (`wireOf`), then the model and the REAL moment rules (`momentsFor`, `stageIncoming`) - never a hand-built moment (class 1, the inert seam). Every expected value
// is the ENGINE's own `summary()` (its lines, its detail), the module's own lists (`DECISIVE_METHODS`, `DRAWN_METHODS`, `TIEBREAK_RUNGS`, `variants`), the time-control
// catalogue's keys or the dictionary - never a table typed into a test. Anti-vacuity: every sweep counts, and zero is a failure. Empty case first.
import { describe, expect, it } from "vitest";
import { DECISIVE_METHODS, DRAWN_METHODS, TIEBREAK_RUNGS, boardgame } from "@seazn/engine/sports/boardgame";
import { SHIP1_TIME_CONTROLS } from "@/server/external-play/time-controls";
import { CHESS_METHOD_KEYS, type OverlayMoment } from "@/lib/overlay-moments";
import { CHESS_RUNG_KEYS, CHESS_TIEBREAK_KEY, CHESS_VARIANT_KEYS } from "@/lib/overlay-board-facts";
import { moduleOf, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { stagedAll } from "../../../__tests__/_decided";
import { englishRunsIn, forbiddenIn } from "../../clock-goal/__tests__/_english-runs";
import { NAME_MAX_CHARS } from "../../shared/names";
import type { OverlayFrame } from "../../types";
import { OTHER_CHESS } from "../other-design";
import { chessHeadOf } from "../chess/header";
import { chessSlabOf } from "../chess/moments";
import { chessRowsOf } from "../chess/rows";
import { AWAY, HOME, LOCALES, allOf, drawOf, msgOf, setFrame, textOf, tipOf, withMoment, type FrameOpts } from "./_other-frames";

const en = msgOf("en");
/** The two players: chess is singles, so each side is a PERSON (R44: initial + surname). */
const PLAYERS: NonNullable<FrameOpts["sides"]> = [
  { id: HOME, name: "Mirela Dostal", kind: "person", masked: false },
  { id: AWAY, name: "Anselm Rooke", kind: "person", masked: false },
];
const DASH = "–";

/** A started chess ledger under an explicit cfg (the module's own schema parses it). */
function rigOf(cfg: Record<string, unknown> = { variant: "classical" }): LedgerRig {
  const rig = newLedger("boardgame", { cfg });
  rig.add("core.start", {});
  return rig;
}
const SIDE = { 0: HOME, 1: AWAY } as const;
/** The engine's own line for a side (`summary().perSide`), the figure the box must draw. */
const lineOf = (rig: LedgerRig, side: 0 | 1): string => (rig.summary() as unknown as { perSide: { line: string }[] }).perSide[side]!.line;
/** The engine's own colour of the home side (`summary().detail.colorOfHome`). */
const colourOfHome = (rig: LedgerRig): "W" | "B" | null => ((rig.summary() as unknown as { detail: { colorOfHome?: "W" | "B" } }).detail.colorOfHome ?? null);
const framed = (rig: LedgerRig, opts: FrameOpts = {}): OverlayFrame => setFrame(rig, { sides: PLAYERS, ...opts });
const rowsOf = (rig: LedgerRig, opts: FrameOpts = {}) => chessRowsOf(framed(rig, opts));

describe("chess rows: the colour tile, the name, the engine's own line", () => {
  it("the empty cases: before a result the engine's line is empty and the cell is the dash, dim; a ledger with no event draws the same; nobody is the winner or the loser", () => {
    let checked = 0;
    const started = rigOf();
    const bare = newLedger("boardgame", { cfg: { variant: "classical" } });
    for (const [name, rig, status] of [["started", started, "in_play"], ["no event", bare, "scheduled"]] as const) {
      const rows = rowsOf(rig, { status });
      for (const side of [0, 1] as const) {
        expect(lineOf(rig, side), `${name}: premise - the engine states no figure before a result`).toBe("");
        expect(rows[side].cells, `${name}, row ${side}`).toEqual([{ kind: "line", value: DASH, tone: "lost" }]);
        expect(rows[side].winner, name).toBe(false);
        expect(rows[side].loser ?? false, name).toBe(false);
        expect(rows[side].mark, `${name}: a tile, never a tick`).not.toEqual({ kind: "tick" });
        checked++;
      }
    }
    expect(checked, "rows checked").toBe(4);
  });

  it("the colour tile follows the DATA, not the row: White home and Black home, then the pairing card moves it (counted)", () => {
    let checked = 0;
    const rig = rigOf();
    const seen = new Set<string>();
    for (const white of [HOME, AWAY, HOME]) {
      rig.add("boardgame.pairing", { white, board: 2 });
      const home = colourOfHome(rig);
      expect(home, `premise: the engine says ${white === HOME ? "home" : "away"} has White`).toBe(white === HOME ? "W" : "B");
      const rows = rowsOf(rig);
      expect(rows[0].mark, `white=${white}, home`).toEqual({ kind: "tile", colour: home === "W" ? "white" : "black" });
      expect(rows[1].mark, `white=${white}, away`).toEqual({ kind: "tile", colour: home === "W" ? "black" : "white" });
      expect(rows[0].mark).not.toEqual(rows[1].mark);
      seen.add(`${home}`);
      checked++;
    }
    expect(seen, "both colours were driven for the home side").toEqual(new Set(["W", "B"]));
    expect(checked).toBe(3);
  });

  it("no pairing card: the engine's default colour (White home) is drawn; colours switched off in the cfg: no tile at all", () => {
    const plain = rigOf();
    expect(colourOfHome(plain), "premise: the engine's default").toBe("W");
    expect(rowsOf(plain).map((r) => r.mark)).toEqual([{ kind: "tile", colour: "white" }, { kind: "tile", colour: "black" }]);
    const off = rigOf({ variant: "classical", colors: false });
    expect(colourOfHome(off), "premise: colours off, the engine names none").toBeNull();
    const rows = rowsOf(off);
    expect(rows.map((r) => r.mark)).toEqual([null, null]);
    // The shell draws no tile for a side with none: the mark column stays (the two rows keep one grid).
    const html = drawOf(OTHER_CHESS, framed(off));
    expect(html).not.toContain("ot-tile");
    expect(allOf(html, "ot-mark-0")).toHaveLength(1);
  });

  it("the tile is drawn as the colour it names, in the mark column", () => {
    const html = drawOf(OTHER_CHESS, framed(rigOf()));
    expect(allOf(html, "ot-mark-0")[0]!.tag).toContain('data-mark="white"');
    expect(allOf(html, "ot-mark-1")[0]!.tag).toContain('data-mark="black"');
    expect(html).toContain("ot-tile ot-tile--white");
    expect(html).toContain("ot-tile ot-tile--black");
  });

  it("a decisive result, each way: the engine's lines on both rows, the winner's cell in lime (result) and the loser's plain, the winner's name lime and the loser's dim, the tiles stay", () => {
    let checked = 0;
    const lines = new Set<string>();
    for (const winner of [0, 1] as const) {
      const rig = rigOf();
      rig.add("boardgame.result", { winner: SIDE[winner], method: "checkmate" });
      const rows = rowsOf(rig, { status: "finalized" });
      for (const side of [0, 1] as const) {
        const line = lineOf(rig, side);
        lines.add(line);
        expect(rows[side].cells, `winner ${winner}, row ${side}`).toEqual(side === winner ? [{ kind: "result", value: line }] : [{ kind: "line", value: line, tone: "level" }]);
        expect(rows[side].winner, `winner ${winner}, row ${side}`).toBe(side === winner);
        expect(rows[side].loser ?? false, `winner ${winner}, row ${side}`).toBe(side !== winner);
        expect(rows[side].mark?.kind, "the tile stays after the result").toBe("tile");
        checked++;
      }
    }
    expect(lines, "the engine's lines differ between winner and loser (1 and 0)").toEqual(new Set(["1", "0"]));
    expect(checked).toBe(4);
    const html = drawOf(OTHER_CHESS, framed(rigOf(), { status: "finalized" }));
    expect(allOf(html, "ot-label-0")[0]!.tag, "no winner on a match still undecided").not.toContain("ot-nm--win");
  });

  it("a drawn result (no tie-break): the engine's ½ on both rows, plain, nobody the winner and nobody the loser, no tick", () => {
    let checked = 0;
    for (const method of DRAWN_METHODS) {
      const rig = rigOf();
      rig.add("boardgame.result", { winner: null, method });
      const rows = rowsOf(rig, { status: "finalized" });
      for (const side of [0, 1] as const) {
        expect(lineOf(rig, side), `${method}: premise - the engine's draw line`).toBe("½");
        expect(rows[side].cells, `${method}, row ${side}`).toEqual([{ kind: "line", value: "½", tone: "level" }]);
        expect(rows[side].winner, method).toBe(false);
        expect(rows[side].loser ?? false, method).toBe(false);
        expect(rows[side].mark?.kind, method).toBe("tile");
        checked++;
      }
    }
    expect(checked, "drawn methods x 2 rows").toBe(DRAWN_METHODS.length * 2);
    expect(checked).toBeGreaterThan(0);
  });

  it("a drawn game sent to a tie-break: ½ on both rows while it is pending, nobody the winner; once a tie-break decides it the board stays ½-½ and the tie-break's winner is marked", () => {
    const rig = rigOf({ variant: "rapid", tiebreak: true });
    rig.add("boardgame.result", { winner: null, method: "agreement" });
    const pending = rowsOf(rig);
    expect(pending.map((r) => r.cells[0]), "pending").toEqual([{ kind: "line", value: "½", tone: "level" }, { kind: "line", value: "½", tone: "level" }]);
    expect(pending.map((r) => r.winner)).toEqual([false, false]);
    let checked = 0;
    for (const winner of [0, 1] as const) {
      const done = rigOf({ variant: "rapid", tiebreak: true });
      done.add("boardgame.result", { winner: null, method: "agreement" });
      done.add("boardgame.tiebreak", { rung: "rapid", winner: SIDE[winner] });
      const rows = rowsOf(done, { status: "finalized" });
      for (const side of [0, 1] as const) {
        expect(lineOf(done, side), "premise: the board game stays level").toBe("½");
        expect(rows[side].winner, `tie-break winner ${winner}, row ${side}`).toBe(side === winner);
        expect(rows[side].cells[0]!.kind, `row ${side}`).toBe(side === winner ? "result" : "line");
        expect(rows[side].cells[0]!.value).toBe("½");
        expect(rows[side].loser ?? false, `row ${side}`).toBe(side !== winner);
        checked++;
      }
    }
    expect(checked).toBe(4);
  });

  it("a withdrawal over the game (an award): the rows read the engine's own lines and the model's winner; a take back of the result returns the dash", () => {
    const rig = rigOf();
    rig.add("core.forfeit", { by: AWAY, reason: "withdrew" });
    const rows = rowsOf(rig, { status: "finalized" });
    const frame = framed(rig, { status: "finalized" });
    let checked = 0;
    for (const side of [0, 1] as const) {
      const line = lineOf(rig, side);
      expect(rows[side].winner, `row ${side}`).toBe(frame.model.decided && frame.model.sides[side].led);
      expect(rows[side].cells[0]!.value, `row ${side}: the engine's line, or the dash where it states none`).toBe(line === "" ? DASH : line);
      checked++;
    }
    expect(rows.some((r) => r.winner), "premise: an award has a winner").toBe(true);
    expect(checked).toBe(2);
    // A result, then the take back of it: every cell is back to the dash (the state effect of R40, in the rows).
    const taken = rigOf();
    const result = taken.add("boardgame.result", { winner: HOME, method: "checkmate" });
    expect(rowsOf(taken, { status: "finalized" })[0]!.cells[0]!.value, "premise: the result drew a figure").toBe("1");
    taken.voidOf(result);
    const back = rowsOf(taken);
    expect(back.map((r) => r.cells[0]), "after the take back").toEqual([{ kind: "line", value: DASH, tone: "lost" }, { kind: "line", value: DASH, tone: "lost" }]);
    expect(back.map((r) => r.winner)).toEqual([false, false]);
  });

  it("the score tick pops the cell of the side whose line changed, and only that one", () => {
    const rig = rigOf();
    rig.add("boardgame.result", { winner: HOME, method: "checkmate" });
    const popped = framed(rig, { status: "finalized", over: { tick: [true, false] } });
    const rows = chessRowsOf(popped);
    expect([rows[0].pop, rows[1].pop], "the pop follows the page's tick").toEqual([true, false]);
    const html = drawOf(OTHER_CHESS, popped);
    expect(allOf(html, "ot-cell-0-0")[0]!.tag).toContain("ot-c--pop");
    expect(allOf(html, "ot-cell-1-0")[0]!.tag).not.toContain("ot-c--pop");
    expect(allOf(drawOf(OTHER_CHESS, framed(rig, { status: "finalized" })), "ot-cell-0-0")[0]!.tag, "no tick, no pop").not.toContain("ot-c--pop");
  });

  it("the cell is the engine's line WHOLE: a line the model split at its first space is drawn rejoined", () => {
    const rig = rigOf();
    rig.add("boardgame.result", { winner: HOME, method: "checkmate" });
    const frame = framed(rig, { status: "finalized" });
    const [a, b] = frame.model.sides;
    expect(a.sub, "premise: the engine's chess line is one token today").toBeUndefined();
    const split: OverlayFrame = { ...frame, model: { ...frame.model, sides: [{ ...a, big: "1", sub: "pt" }, b] } };
    expect(chessRowsOf(split)[0].cells[0]!.value).toBe("1 pt");
    expect(chessRowsOf(split)[1].cells[0]!.value, "unchanged").toBe(lineOf(rig, 1));
  });

  it("box names (R51, the owner's 12): the whole name up to the boundary, the code one past it. Chess is singles only, so no pair row exists (the reason recorded: the module takes one person a side)", () => {
    const twelve = "A".repeat(NAME_MAX_CHARS);
    const thirteen = "B".repeat(NAME_MAX_CHARS + 1);
    const rig = rigOf();
    rig.add("boardgame.pairing", { white: HOME });
    const frame = setFrame(rig, { sides: [{ id: HOME, name: twelve, kind: "team", masked: false }, { id: AWAY, name: thirteen, kind: "team", masked: false }] });
    const rows = chessRowsOf(frame);
    expect(rows[0].label, "twelve characters: whole").toBe(twelve);
    expect(rows[1].label, "thirteen characters: the side's code").toBe(frame.model.sides[1].short.toUpperCase());
    // The stress names of the mocks (MC15): both over the boundary, so both rows draw codes and the box does not grow.
    const stress = setFrame(rig, { sides: [{ id: HOME, name: "Maximiliano Bartholomew Kowalczyk-Delacroix", kind: "person", masked: false }, { id: AWAY, name: "Marguerite Delacroix-Whittington-Ashcroft", kind: "person", masked: false }] });
    for (const row of chessRowsOf(stress)) expect(row.label.length, row.label).toBeLessThanOrEqual(NAME_MAX_CHARS);
  });
});

describe("chess header: the board and the time control as a LABEL - no clock, no timer (R41, R59e)", () => {
  /** The catalogue's own entry for a stored clock (never typed): the key the label reads. */
  const catalogue = SHIP1_TIME_CONTROLS[0]!;
  const rapid = { variant: "rapid", clock: { base: catalogue.limitSeconds, increment: catalogue.incrementSeconds } };
  const variantWord = (v: string, msg = en): string => msg(CHESS_VARIANT_KEYS[v]!);

  it("in play: BOARD {n} · {VARIANT} {control}, the control's catalogue key; never a timer, even with the page's match timer set", () => {
    const rig = rigOf(rapid);
    rig.add("boardgame.pairing", { white: HOME, board: 3 });
    const head = chessHeadOf(framed(rig, { matchElapsed: "41:01" }))!;
    expect(head).toEqual({ label: `${en("overlay.moment.board", { n: 3 })} · ${variantWord("rapid")} ${catalogue.key}`, timer: null, chip: null });
    const html = drawOf(OTHER_CHESS, framed(rig, { matchElapsed: "41:01" }));
    expect(textOf(html, "ot-head-label")).toBe(head.label);
    expect(allOf(html, "ot-head-timer"), "no timer element").toHaveLength(0);
    expect(html, "the match timer is on no chess frame").not.toContain("41:01");
  });

  it("every variant the module declares reads as its own word, with no control when the division configured none (counted)", () => {
    const variants = Object.keys(boardgame.variants as object);
    let checked = 0;
    for (const variant of variants) {
      const rig = rigOf({ variant });
      expect(chessHeadOf(framed(rig))!.label, variant).toBe(variantWord(variant));
      checked++;
    }
    expect(checked, "anti-vacuity: the module declares variants").toBe(variants.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("no board number: the board is omitted; no time control: the control is omitted; a delay clock reads through its own key", () => {
    const noBoard = rigOf(rapid);
    expect(chessHeadOf(framed(noBoard))!.label, "no pairing board").toBe(`${variantWord("rapid")} ${catalogue.key}`);
    const noControl = rigOf({ variant: "rapid" });
    noControl.add("boardgame.pairing", { white: HOME, board: 4 });
    expect(chessHeadOf(framed(noControl))!.label).toBe(`${en("overlay.moment.board", { n: 4 })} · ${variantWord("rapid")}`);
    const delay = rigOf({ variant: "classical", clock: { base: 5400, delay: 30 } });
    const label = chessHeadOf(framed(delay))!.label;
    expect(label, "a delay clock: the dictionary's own phrase with the control").toBe(`${variantWord("classical")} ${en("overlay.chess.delay", { control: "90", delay: 30 })}`);
    expect(label).not.toMatch(/\d+:\d{2}/);
  });

  it("decided: BOARD {n} · FINAL (the dictionary's word), no control, no chip, no timer; with no board, FINAL alone", () => {
    const rig = rigOf(rapid);
    rig.add("boardgame.pairing", { white: HOME, board: 3 });
    rig.add("boardgame.result", { winner: HOME, method: "checkmate" });
    expect(chessHeadOf(framed(rig, { status: "finalized", matchElapsed: "55:00" }))).toEqual({ label: `${en("overlay.moment.board", { n: 3 })} · ${en("overlay.header.final")}`, timer: null, chip: null });
    const bare = rigOf(rapid);
    bare.add("boardgame.result", { winner: AWAY, method: "resign" });
    expect(chessHeadOf(framed(bare, { status: "finalized" }))).toEqual({ label: en("overlay.header.final"), timer: null, chip: null });
  });

  it("not started: the board and the control (the strip names the game before it begins); the page's start label is not the strip's, and there is no timer", () => {
    const rig = newLedger("boardgame", { cfg: rapid });
    rig.add("boardgame.pairing", { white: HOME, board: 3 });
    expect(chessHeadOf(framed(rig, { status: "scheduled", matchElapsed: "00:10" }))).toEqual({ label: `${en("overlay.moment.board", { n: 3 })} · ${variantWord("rapid")} ${catalogue.key}`, timer: null, chip: null });
  });

  it("a match that stopped (abandoned) says the model's own status word, no timer", () => {
    const rig = rigOf(rapid);
    rig.add("core.abandon", { reason: "rain" });
    const stopped = framed(rig, { status: "abandoned", matchElapsed: "30:00" });
    const head = chessHeadOf(stopped)!;
    expect(head.timer).toBeNull();
    expect(head.label, "the model's own status word").toBe(stopped.model.header.context !== "" ? stopped.model.header.context : stopped.model.header.period);
    expect(head.label).not.toBe("");
  });

  it("the TIE-BREAK chip: pending while the drawn game waits, with the rung once one is recorded (each rung the engine declares, counted), never on a plain or a decided game", () => {
    const drawn = rigOf({ ...rapid, tiebreak: true });
    drawn.add("boardgame.result", { winner: null, method: "agreement" });
    const pending = chessHeadOf(framed(drawn))!;
    expect(pending.chip, "pending").toBe(en(CHESS_TIEBREAK_KEY));
    expect(pending.timer).toBeNull();
    let checked = 0;
    for (const rung of TIEBREAK_RUNGS) {
      const rig = rigOf({ ...rapid, tiebreak: true });
      rig.add("boardgame.result", { winner: null, method: "agreement" });
      rig.add("boardgame.tiebreak", rung === "armageddon" ? { rung, black: AWAY, result: "white" } : { rung, winner: HOME });
      // The window between the tie-break event and the row's status flip: the strip still reads the live form.
      const head = chessHeadOf(framed(rig, { status: "in_play" }))!;
      expect(head.chip, `${rung}: the chip names the rung`).toBe(`${en(CHESS_TIEBREAK_KEY)} · ${en(CHESS_RUNG_KEYS[rung]!)}`);
      expect(chessHeadOf(framed(rig, { status: "finalized" }))!.chip, `${rung}: decided, FINAL and no chip (MC7)`).toBeNull();
      expect(chessHeadOf(framed(rig, { status: "finalized" }))!.label, `${rung}`).toBe(en("overlay.header.final"));
      checked++;
    }
    expect(checked, "every rung the engine declares").toBe(TIEBREAK_RUNGS.length);
    // A plain game and a drawn game with no tie-break draw no chip.
    expect(chessHeadOf(framed(rigOf(rapid)))!.chip, "a plain game").toBeNull();
    const plainDraw = rigOf(rapid);
    plainDraw.add("boardgame.result", { winner: null, method: "agreement" });
    expect(chessHeadOf(framed(plainDraw, { status: "finalized" }))!.chip, "a drawn game with no tie-break").toBeNull();
    const html = drawOf(OTHER_CHESS, framed(drawn));
    expect(textOf(html, "ot-head-chip")).toBe(en(CHESS_TIEBREAK_KEY));
  });

  it("every locale: the header's words are the dictionary's own (FINAL, the variant, the chip, the rung)", () => {
    let differing = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const live = rigOf({ ...rapid, tiebreak: true });
      live.add("boardgame.pairing", { white: HOME, board: 3 });
      live.add("boardgame.result", { winner: null, method: "agreement" });
      live.add("boardgame.tiebreak", { rung: "blitz", winner: HOME });
      const head = chessHeadOf(framed(live, { msg, status: "in_play" }))!;
      expect(head.label, locale).toBe(`${msg("overlay.moment.board", { n: 3 })} · ${msg(CHESS_VARIANT_KEYS.rapid!)} ${catalogue.key}`);
      expect(head.chip, locale).toBe(`${msg(CHESS_TIEBREAK_KEY)} · ${msg(CHESS_RUNG_KEYS.blitz!)}`);
      const done = rigOf(rapid);
      done.add("boardgame.result", { winner: HOME, method: "checkmate" });
      expect(chessHeadOf(framed(done, { msg, status: "finalized" }))!.label, locale).toBe(msg("overlay.header.final"));
      if (msg("overlay.header.final") !== en("overlay.header.final")) differing++;
    }
    expect(differing, "anti-vacuity: some locale words FINAL differently from English").toBeGreaterThan(0);
  });
});

describe("chess slabs: the moments the real rules raise, drawn", () => {
  const slabOn = (frame: OverlayFrame, moment: OverlayMoment): string => drawOf(OTHER_CHESS, withMoment(frame, moment));
  const resultOf = (rig: LedgerRig, opts: FrameOpts = {}) => {
    const seq = rig.events.at(-1)!.seq;
    const tip = tipOf(rig, seq, { sides: PLAYERS, ...opts });
    const results = tip.moments.filter((m) => m.kind === "result");
    return { ...tip, results };
  };

  it("EMPTY CASE: a game with no result raises no slab at all, and a ledger of only a pairing card none", () => {
    const rig = rigOf();
    const pairing = rig.add("boardgame.pairing", { white: HOME, board: 1 });
    expect(tipOf(rig, pairing.seq, { sides: PLAYERS }).moments).toEqual([]);
  });

  it("every decisive method the engine lists: the method's word, the winner as initial + surname (R44), the engine's figures home first, lime (counted; both winners)", () => {
    let checked = 0;
    for (const method of DECISIVE_METHODS) {
      for (const winner of [0, 1] as const) {
        const rig = rigOf();
        rig.add("boardgame.result", { winner: SIDE[winner], method });
        const { results, frame } = resultOf(rig, { status: "finalized" });
        expect(results, `${method}: the rule raises ONE result slab`).toHaveLength(1);
        const html = slabOn(frame, results[0]!);
        expect(textOf(html, "overlay-moment-word"), method).toBe(en(CHESS_METHOD_KEYS[method]!));
        expect(textOf(html, "overlay-moment-side"), `${method}: the winner by initial + surname`).toBe(winner === 0 ? "M. Dostal" : "A. Rooke");
        expect(textOf(html, "overlay-moment-score"), `${method}: the engine's lines, home first`).toBe(`${lineOf(rig, 0)} – ${lineOf(rig, 1)}`);
        expect(html, method).toContain("ot-slab--lime");
        expect(html, "never the outcome producer's big slab").not.toContain("ot-slab--big");
        checked++;
      }
    }
    expect(checked, "decisive methods x both winners").toBe(DECISIVE_METHODS.length * 2);
    expect(checked).toBeGreaterThan(0);
  });

  it("every drawn method the engine lists: DRAW in the caution tone (orange), the method's word beneath, ½ – ½, NO name (nobody won) and no MATCH WON (counted)", () => {
    let checked = 0;
    for (const method of DRAWN_METHODS) {
      const rig = rigOf();
      rig.add("boardgame.result", { winner: null, method });
      const { results, frame } = resultOf(rig, { status: "finalized" });
      expect(results, method).toHaveLength(1);
      const html = slabOn(frame, results[0]!);
      expect(textOf(html, "overlay-moment-word"), method).toBe(en("overlay.moment.draw"));
      expect(textOf(html, "overlay-moment-side"), method).toBe(en(CHESS_METHOD_KEYS[method]!));
      expect(textOf(html, "overlay-moment-score"), method).toBe("½ – ½");
      expect(html, method).toContain("ot-slab--orange");
      expect(html, method).not.toContain("ot-slab--big");
      checked++;
    }
    expect(checked).toBe(DRAWN_METHODS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("a draw sent to the tie-break is still ONE DRAW slab with the method (R46); the tie-break's decision raises no slab", () => {
    const rig = rigOf({ variant: "rapid", tiebreak: true });
    rig.add("boardgame.result", { winner: null, method: "stalemate" });
    const { results, frame } = resultOf(rig);
    expect(results).toHaveLength(1);
    const html = slabOn(frame, results[0]!);
    expect(textOf(html, "overlay-moment-word")).toBe(en("overlay.moment.draw"));
    expect(textOf(html, "overlay-moment-side")).toBe(en(CHESS_METHOD_KEYS.stalemate!));
    const tb = rig.add("boardgame.tiebreak", { rung: "rapid", winner: HOME });
    expect(tipOf(rig, tb.seq, { sides: PLAYERS, status: "finalized" }).moments, "no second slab for the tie-break").toEqual([]);
  });

  it("a decisive result with no method: the headline is the ENGINE's own score text after the event, the winner beside it, and the figures are not repeated", () => {
    const rig = rigOf();
    rig.add("boardgame.result", { winner: HOME });
    const { results, frame } = resultOf(rig, { status: "finalized" });
    expect(results).toHaveLength(1);
    const html = slabOn(frame, results[0]!);
    const engineHeadline = (rig.summary() as unknown as { headline: string }).headline;
    expect(engineHeadline, "premise: the engine's score text").toBe("1 — 0");
    expect(textOf(html, "overlay-moment-word")).toBe(engineHeadline);
    expect(textOf(html, "overlay-moment-side")).toBe("M. Dostal");
    expect(allOf(html, "overlay-moment-score"), "the headline already is the figures").toHaveLength(0);
  });

  it("the stage stages EXACTLY ONE end moment for a decided chess ledger on this design - the method slab - and never MATCH WON or the producer's DRAW; the tie-break's own decision stages none (H1/H5: the switch is a no-op for this row)", () => {
    // Read at the deciding event's own tip: the page mounted just before it, so only what IT raises is above the baseline.
    const stage = (rig: LedgerRig) => stagedAll("boardgame", OTHER_CHESS, wireOf(rig), rig.events.at(-1)!.seq - 1, { msg: en, sideShorts: ["DOS", "ROO"], sideNames: ["Mirela Dostal", "Anselm Rooke"] });
    const kindsOf = (rig: LedgerRig) => stage(rig).filter((m) => ["result", "matchWon", "matchDrawn"].includes(m.kind)).map((m) => m.kind);
    let checked = 0;
    const rows: [string, () => LedgerRig, string[]][] = [
      ["win", () => { const r = rigOf(); r.add("boardgame.result", { winner: HOME, method: "checkmate" }); return r; }, ["result"]],
      ["draw", () => { const r = rigOf(); r.add("boardgame.result", { winner: null, method: "agreement" }); return r; }, ["result"]],
      ["draw to a tie-break", () => { const r = rigOf({ variant: "rapid", tiebreak: true }); r.add("boardgame.result", { winner: null, method: "agreement" }); return r; }, ["result"]],
      ["tie-break decided", () => { const r = rigOf({ variant: "rapid", tiebreak: true }); r.add("boardgame.result", { winner: null, method: "agreement" }); r.add("boardgame.tiebreak", { rung: "rapid", winner: AWAY }); return r; }, []],
    ];
    for (const [name, make, expected] of rows) {
      expect(kindsOf(make()), name).toEqual(expected);
      checked++;
    }
    expect(checked).toBe(rows.length);
    expect(rows.filter(([, , e]) => e.length > 0).length, "anti-vacuity: some rows stage the slab").toBeGreaterThan(0);
  });

  it("a forfeit and a double forfeit raise no slab (named: a legacy ledger; the append guard refuses both on write)", () => {
    let checked = 0;
    for (const [method, winner] of [["forfeit", AWAY], ["double_forfeit", null]] as const) {
      const rig = rigOf();
      const ev = rig.add("boardgame.result", { winner, method });
      expect(tipOf(rig, ev.seq, { sides: PLAYERS, status: "finalized" }).moments, method).toEqual([]);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a slab read before the model says the match is decided names the rule's own winner and figures from the rows only (a face never taken from a fold or window field)", () => {
    const rig = rigOf();
    rig.add("boardgame.result", { winner: HOME, method: "checkmate" });
    const { results, frame } = resultOf(rig, { status: "finalized" });
    const slab = chessSlabOf(frame, results[0]!);
    expect(slab).toEqual({ word: en("overlay.chess.method.checkmate"), colour: "lime", text: "M. Dostal", value: "1 – 0", queen: false, big: false });
  });

  it("a decisive method whose headline is the figures (no method) and a draw whose method the dictionary lacks: the slab never draws an empty word", () => {
    const rig = rigOf();
    rig.add("boardgame.result", { winner: AWAY });
    const { results, frame } = resultOf(rig, { status: "finalized" });
    const slab = chessSlabOf(frame, results[0]!);
    expect(slab.word, "the engine's own score text, never a blank").not.toBe("");
    expect(slab.value, "figures already in the headline").toBeNull();
  });
});

describe("chess design: what it declares", () => {
  it("one design for chess: no toss, no break cards, no outcome producers (it ends on its own rule, R41/C2), the clock inert, memoised, its own object", () => {
    expect(OTHER_CHESS.sports).toEqual(["boardgame"]);
    expect(OTHER_CHESS.draws, "chess has no toss: the engine declares none").toEqual(["moment", "sponsor"]);
    expect(OTHER_CHESS.breakCards).toEqual([]);
    expect(OTHER_CHESS.clock, "inert: chess has no clock").toBe("up");
    expect(OTHER_CHESS.outcomeMoments, "MATCH WON never airs on chess (P18)").toEqual([]);
    expect([...OTHER_CHESS.breakOrder].sort()).toEqual(["break-card", "innings-card", "over-card", "sponsor"]);
    expect(moduleOf("boardgame").naturalBreaks, "premise: the engine declares no natural break for chess").toBeUndefined();
  });

  it("the root names the design and the sport, the box is the shared one with a tile column, and a toss on air draws no card", () => {
    const html = drawOf(OTHER_CHESS, framed(rigOf()));
    expect(html).toContain('data-testid="ovl-design-other"');
    expect(html).toContain('data-sport="boardgame"');
    expect(html).toContain('data-testid="ot-box"');
    expect(html).not.toContain("ovl-toss-card");
  });
});

describe("R62: every word the chess design draws is the dictionary's, in the org's language", () => {
  it("es / fr / nl: the header (variant, control words, FINAL, TIE-BREAK and its rungs), every method slab and DRAW say no English word (the sweep's own tokenizer; counted)", () => {
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const msg = msgOf(locale);
      const forbidden = forbiddenIn(locale);
      const texts: string[] = [];
      const kinds = new Set<string>();
      const read = (html: string, ids: string[]): void => {
        for (const id of ids) for (const el of allOf(html, id)) texts.push(el.text);
      };
      const SLAB_IDS = ["overlay-moment-word", "overlay-moment-score", "overlay-moment-side"];
      for (const variant of Object.keys(boardgame.variants as object)) {
        const rig = rigOf({ variant, clock: { base: 5400, delay: 30 }, tiebreak: true });
        rig.add("boardgame.pairing", { white: HOME, board: 3 });
        read(drawOf(OTHER_CHESS, framed(rig, { msg })), ["ot-head-label"]);
        kinds.add("header");
      }
      for (const rung of TIEBREAK_RUNGS) {
        const rig = rigOf({ variant: "rapid", tiebreak: true });
        const drawn = rig.add("boardgame.result", { winner: null, method: "agreement" });
        read(drawOf(OTHER_CHESS, framed(rig, { msg })), ["ot-head-label", "ot-head-chip"]);
        rig.add("boardgame.tiebreak", rung === "armageddon" ? { rung, black: AWAY, result: "white" } : { rung, winner: HOME });
        read(drawOf(OTHER_CHESS, framed(rig, { msg, status: "in_play" })), ["ot-head-label", "ot-head-chip"]);
        const tip = tipOf(rig, drawn.seq, { sides: PLAYERS, msg });
        for (const m of tip.moments) {
          read(drawOf(OTHER_CHESS, withMoment(tip.frame, m)), SLAB_IDS);
          kinds.add(`${m.kind}:draw`);
        }
        kinds.add("chip");
      }
      for (const method of DECISIVE_METHODS) {
        const rig = rigOf();
        rig.add("boardgame.result", { winner: AWAY, method });
        const tip = tipOf(rig, rig.events.at(-1)!.seq, { sides: PLAYERS, msg, status: "finalized" });
        read(drawOf(OTHER_CHESS, tip.frame), ["ot-head-label"]);
        for (const m of tip.moments) read(drawOf(OTHER_CHESS, withMoment(tip.frame, m)), SLAB_IDS);
        kinds.add(`method:${method}`);
      }
      for (const method of DRAWN_METHODS) {
        const rig = rigOf();
        rig.add("boardgame.result", { winner: null, method });
        const tip = tipOf(rig, rig.events.at(-1)!.seq, { sides: PLAYERS, msg, status: "finalized" });
        for (const m of tip.moments) read(drawOf(OTHER_CHESS, withMoment(tip.frame, m)), SLAB_IDS);
        kinds.add(`drawn:${method}`);
      }
      for (const k of ["header", "chip", ...DECISIVE_METHODS.map((m) => `method:${m}`), ...DRAWN_METHODS.map((m) => `drawn:${m}`)]) expect(kinds, `${locale}: ${k} was rendered`).toContain(k);
      const found = englishRunsIn(texts, forbidden, ["Mirela Dostal", "Anselm Rooke", "M. Dostal", "A. Rooke", "DOSTAL", "ROOKE"]);
      expect(found.hits, `${locale}: English runs`).toEqual([]);
      scanned += found.scanned;
    }
    expect(scanned, "texts scanned").toBeGreaterThan(50);
  });
});
