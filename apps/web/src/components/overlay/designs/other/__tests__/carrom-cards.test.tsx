// Per-sport overlay group 3 H9 - the carrom BREAK CARDS (K13 board end, K14 game end): the engine's two declared natural breaks, drawn by the "other" design.
//
// EVERY frame is a REAL carrom ledger (`_carrom-rig.ts`: each payload parsed by the module's own schema and folded under the write path's gate) through the loader's own
// assembly (`_wire.ts`: the fold, `replayDerived`, the recent window, the projection), the card the REAL producer raises for it (`breakCardMoment`, over the loader's own
// `recent`, filtered by the design's own `breakCards`), staged by the core's own `onAirOf` - never a hand-built moment (class 1, the inert seam). Every expected value comes
// from the ENGINE: the module's `naturalBreaks` (the kinds, the sizes, `opensAt` via `replayDerived`'s `breaks`), its `summary().detail` (the boards, the games, the breaker)
// or the dictionary.
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { builtinModules } from "@seazn/engine/sports";
import { breakSizeOf } from "@seazn/engine/sport";
import { BREAK_CARD_HOLD_MS, breakCardMoment } from "@/lib/overlay-break-card";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { sponsorMomentId } from "@/lib/sponsor-moment-id";
import { SPONSOR_STYLE_BY_TIER, type SponsorCard } from "@/lib/sponsor-plan";
import { adjust, bankBoard, carromRig, replayOf, summaryThrough, type CarromSide } from "@/server/overlay/__tests__/_carrom-rig";
import { newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { stagedAll } from "../../../__tests__/_decided";
import { GALLERY_SPONSOR_CARDS } from "../../../gallery-matrix";
import { englishRunsIn, forbiddenIn } from "../../clock-goal/__tests__/_english-runs";
import type { OverlayFrame } from "../../types";
import { OTHER_BREAK_CARDS } from "../break-cards";
import { CarromBreakCard, carromCardOf } from "../carrom/break-card";
import { BREAK_CARD_BOX, TITLE_BANNER_BOX } from "../geometry";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC } from "../other-design";
import { OTHER_BREAK_CAPTION_KEYS, OTHER_MAJOR_BREAKS, isMajorOtherBreak, otherTitleCaptionOf } from "../sponsor";
import { AWAY, HOME, SIDES, allOf, drawOf, msgOf, setFrame, textOf, withMoment, type FrameOpts } from "./_other-frames";

const en = msgOf("en");
const sideOfId = (id: string | null | undefined): 0 | 1 | null => (id === HOME ? 0 : id === AWAY ? 1 : null);
const nameOf = (side: 0 | 1 | null): string => SIDES[side ?? 0].name;

/** The engine's own natural break declaration for carrom (a premise, never a typed table). */
type Natural = Parameters<typeof breakSizeOf>[0];
const NATURAL = ((): Natural & { kinds: readonly { kind: string; size: "minor" | "major" }[] } => {
  const m = builtinModules.find((x) => x.key === "carrom");
  if (m?.naturalBreaks === undefined) throw new Error("premise: the engine's carrom declares natural breaks (>= 11.2.0)");
  return m.naturalBreaks as never;
})();
const DECLARED = NATURAL.kinds.map((k) => k.kind);

type DetailGame = { score: { home: number; away: number }; winner: string | null; boards: { winner: string; points: number }[] };
const detailOf = (rig: LedgerRig, seq: number) => summaryThrough(rig, seq).detail as { games: DetailGame[]; breaker?: string };
const closedGames = (rig: LedgerRig, seq: number): DetailGame[] => detailOf(rig, seq).games.filter((g) => g.winner !== null);

/** Banks boards for `winner` until the ENGINE says one more game is closed (bounded) or the match ends; returns the closing event. */
function closeGame(rig: LedgerRig, winner: CarromSide) {
  const before = closedGames(rig, rig.events.length).length;
  for (let i = 0; i < 12; i++) {
    const ev = bankBoard(rig, winner, 9, { queenTo: winner });
    if (rig.fold().outcome !== null || closedGames(rig, ev.seq).length > before) return ev;
  }
  throw new Error("premise: the engine never closed the game");
}

/** The cards the REAL producer raises for the ledger's event at `seq` (the wire bounded at it), over the design's own `breakCards`. */
function cardsAt(rig: LedgerRig, seq: number, opts: FrameOpts = {}): { frame: OverlayFrame; cards: OverlayMoment[] } {
  const frame = setFrame(rig, { ...opts, lastSeq: seq });
  const cards = breakCardMoment({ recent: frame.live.recent, baselineSeq: seq - 1, breakCards: OTHER_CARROM.breakCards, msg: frame.msg }).filter((m) => m.seq === seq);
  return { frame, cards };
}
/** The card of `kind` at `seq`, on air in `phase`: a thrown premise when the producer raises none. */
function onAirCard(rig: LedgerRig, seq: number, kind: string, opts: FrameOpts = {}, phase: "in" | "hold" | "out" = "hold"): { frame: OverlayFrame; moment: OverlayMoment } {
  const { frame, cards } = cardsAt(rig, seq, opts);
  const moment = cards.find((m) => m.breakCard?.kind === kind);
  if (moment === undefined) throw new Error(`premise: the real producer raises no ${kind} card at seq ${seq} (it raised ${cards.map((c) => c.breakCard?.kind).join(",") || "none"})`);
  return { moment, frame: withMoment(frame, moment, phase) };
}

const unescape = (t: string): string => t.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
interface DrawnCell {
  id: string;
  label: string;
  value: string;
}
/** Every cell the card drew, in DOM order: its id, its label and its value. */
function cellsOf(html: string): DrawnCell[] {
  return html
    .split('data-testid="ovl-break-cell" ')
    .slice(1)
    .map((chunk) => {
      const id = /^data-cell="([^"]+)"/.exec(chunk)![1]!;
      const label = /class="ot-bc-cell-label">([^<]*)</.exec(chunk)![1]!;
      const value = new RegExp(`data-testid="ovl-break-cell-value-${id}"[^>]*>([^<]*)<`).exec(chunk)![1]!;
      return { id, label: unescape(label), value: unescape(value) };
    });
}
const cellOf = (html: string, id: string): DrawnCell | undefined => cellsOf(html).find((c) => c.id === id);
/** The figure each side carries between the names when the card has no open-game points to show: the ENGINE's own per-side line (`summary().perSide`) for the ledger, its first token
 *  (the model's `big`). Paired with `openPoints`, the same game's points the card draws when it CAN read them, so a fallback test proves the two differ and a swap or a blank dies. */
const engineFigures = (rig: LedgerRig): [string, string] => {
  const perSide = summaryThrough(rig, rig.events.length).perSide as { line: string }[];
  expect(perSide, "premise: the engine states a line per side").toHaveLength(2);
  return [perSide[0]!.line.split(" ")[0]!, perSide[1]!.line.split(" ")[0]!];
};
const figures = (html: string): [string | undefined, string | undefined] => [textOf(html, "ovl-break-score-0"), textOf(html, "ovl-break-score-1")];

describe("what the design declares: the engine's two natural breaks, both carded", () => {
  it("OTHER_BREAK_CARDS.carrom is exactly the engine's declared kinds, and the design draws them (counted)", () => {
    expect(DECLARED.length, "premise: the engine declares breaks for carrom").toBeGreaterThan(0);
    expect([...OTHER_BREAK_CARDS.carrom!].sort()).toEqual([...DECLARED].sort());
    expect([...OTHER_CARROM.breakCards].sort()).toEqual([...DECLARED].sort());
    expect(OTHER_CARROM.draws).toEqual(["moment", "toss", "break-card", "sponsor"]);
    // R11: the card is staged BEFORE the sponsor of the same break (the sequencer's order), the design's own `breakOrder`.
    expect(OTHER_CARROM.breakOrder.indexOf("break-card")).toBeLessThan(OTHER_CARROM.breakOrder.indexOf("sponsor"));
    expect(NATURAL.kinds.map((k) => k.size).sort(), "premise: one minor (board end), one major (game end)").toEqual(["major", "minor"]);
  });

  it("the card's band is declared by the design that draws the card, and only by it (the stale marker keeps clear of it)", () => {
    expect(OTHER_CARROM.airBands, "carrom declares where its card airs").toContainEqual(BREAK_CARD_BOX);
    // The title sponsor's banner at carrom's MAJOR break is a band the design paints into too (it is drawn for the kinds `OTHER_MAJOR_BREAKS` lists, the engine's `major` ones).
    expect(NATURAL.kinds.some((k) => k.size === "major"), "premise: carrom has a major break").toBe(true);
    expect(OTHER_CARROM.airBands, "and where its title banner airs").toContainEqual(TITLE_BANNER_BOX);
    for (const design of [OTHER_CHESS, OTHER_GENERIC]) {
      expect(design.draws, `${design.sports[0]}: draws no break card`).not.toContain("break-card");
      expect(design.airBands, `${design.sports[0]}: so no band for one`).not.toContainEqual(BREAK_CARD_BOX);
      expect(design.airBands, `${design.sports[0]}: nor for a title banner (no major break)`).not.toContainEqual(TITLE_BANNER_BOX);
    }
  });
});

describe("K13 - the board-end card: the board's result, the game score, who breaks next", () => {
  it("every board that leaves the game open raises ONE board_end card at its own seq; the card names the engine's board, winner, points, game score and next breaker (counted)", () => {
    const rig = carromRig();
    const script: [CarromSide, number, boolean][] = [[HOME, 4, true], [AWAY, 3, false], [HOME, 2, false]];
    let checked = 0;
    const breakers = new Set<number>();
    for (const [winner, coins, queen] of script) {
      const ev = bankBoard(rig, winner, coins, queen ? { queenTo: winner } : {});
      const d = detailOf(rig, ev.seq);
      const open = d.games.find((g) => g.winner === null);
      expect(open, "premise: the board left its game open").toBeDefined();
      const opened = replayOf(rig).breaks.filter((b) => b.seq === ev.seq).map((b) => b.kind);
      expect(opened, `seq ${ev.seq}: the ENGINE opens board_end`).toEqual(["board_end"]);
      const { moment, frame } = onAirCard(rig, ev.seq, "board_end");
      const html = drawOf(OTHER_CARROM, frame);
      const game = d.games.indexOf(open!) + 1;
      const board = open!.boards.at(-1)!;
      expect(moment.breakCard?.size, "the size is the engine's declaration").toBe(breakSizeOf(NATURAL, "board_end"));
      expect(textOf(html, "ovl-break-title"), "END OF BOARD n").toBe(en("overlay.break.endOfBoardN", { n: open!.boards.length }));
      expect(cellOf(html, "board"), "the board's result: the points FIRST, so the ellipsis that cuts a long name in a third of the card never cuts the figure").toEqual({ id: "board", label: en("overlay.moment.board", { n: open!.boards.length }), value: `+${board.points} ${nameOf(sideOfId(board.winner))}` });
      expect(cellOf(html, "live"), "the game score").toEqual({ id: "live", label: en("overlay.header.game", { n: game }), value: `${open!.score.home} – ${open!.score.away}` });
      expect(cellOf(html, "breaker"), "BREAKS NEXT: the engine's breaker").toEqual({ id: "breaker", label: en("overlay.carrom.breaksNext"), value: nameOf(sideOfId(d.breaker)) });
      expect(figures(html), "the figure between the names is the game's points").toEqual([String(open!.score.home), String(open!.score.away)]);
      expect(cellsOf(html).map((c) => c.id), "the three cells, in the mock's order").toEqual(["board", "live", "breaker"]);
      breakers.add(sideOfId(d.breaker)!);
      checked++;
    }
    expect(checked, "board ends checked").toBe(script.length);
    expect(breakers.size, "the break moves between the sides: a constant next-breaker (or an inverted one) would pass a one-board test").toBe(2);
  });

  it("a board that closes its game opens game_end ONLY: the producer raises no board_end beside it", () => {
    const rig = carromRig();
    const closer = closeGame(rig, HOME);
    const opened = replayOf(rig).breaks.filter((b) => b.seq === closer.seq).map((b) => b.kind);
    expect(opened, "premise: the engine opens exactly game_end on the closing board").toEqual(["game_end"]);
    expect(cardsAt(rig, closer.seq).cards.map((m) => m.breakCard?.kind)).toEqual(["game_end"]);
  });
});

describe("K14 - the game-end card: each finished game's score, TO PLAY GAME n", () => {
  it("a game closed with the match open: the title, the games tally and a cell per finished game then TO PLAY the next (counted, best of 5)", () => {
    const rig = carromRig({ bestOf: 5 });
    let checked = 0;
    for (const winner of [HOME, AWAY, HOME] as const) {
      const closer = closeGame(rig, winner);
      expect(rig.fold().outcome, "premise: the match is still open").toBeNull();
      const done = closedGames(rig, closer.seq);
      const { moment, frame } = onAirCard(rig, closer.seq, "game_end");
      const html = drawOf(OTHER_CARROM, frame);
      expect(moment.breakCard?.size, "the size is the engine's declaration").toBe(breakSizeOf(NATURAL, "game_end"));
      expect(textOf(html, "ovl-break-title")).toBe(en("overlay.break.endOfGameN", { n: done.length }));
      const cells = cellsOf(html);
      done.forEach((g, i) => {
        expect(cells.find((c) => c.id === `game:${i + 1}`), `game ${i + 1}`).toEqual({ id: `game:${i + 1}`, label: en("overlay.header.game", { n: i + 1 }), value: `${g.score.home} – ${g.score.away}` });
      });
      expect(cells.find((c) => c.id === "toPlay"), "TO PLAY GAME n").toEqual({ id: "toPlay", label: en("overlay.box.toPlay"), value: en("overlay.header.game", { n: done.length + 1 }) });
      expect(cells.length, "a cell per finished game and the one to play").toBe(done.length + 1);
      const won: [number, number] = [done.filter((g) => g.winner === HOME).length, done.filter((g) => g.winner === AWAY).length];
      expect(figures(html), "the games won").toEqual([String(won[0]), String(won[1])]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a game closed by an UMPIRE adjustment is a game end too (the engine's rule: any close, board or adjustment)", () => {
    const rig = carromRig({ gameTo: 9, queenCapAt: 9 });
    bankBoard(rig, HOME, 8);
    const ev = adjust(rig, HOME, 5, { reason: "foul", offendingEntrantId: AWAY });
    const opened = replayOf(rig).breaks.filter((b) => b.seq === ev.seq).map((b) => b.kind);
    expect(opened, "premise: the engine opens game_end on the adjustment").toEqual(["game_end"]);
    const { frame } = onAirCard(rig, ev.seq, "game_end");
    expect(textOf(drawOf(OTHER_CARROM, frame), "ovl-break-title")).toBe(en("overlay.break.endOfGameN", { n: 1 }));
  });

  it("the match-ending game opens NO break: the producer raises no card for it, and a hand-fed moment that claims one draws the break's word, never TO PLAY a game that is not played", () => {
    const rig = carromRig();
    const first = closeGame(rig, HOME);
    const real = onAirCard(rig, first.seq, "game_end").moment;
    const last = closeGame(rig, HOME);
    expect(rig.fold().outcome, "premise: two games decide a best of three").not.toBeNull();
    expect(replayOf(rig).breaks.filter((b) => b.seq === last.seq), "the engine opens nothing on the match-ending event").toEqual([]);
    expect(cardsAt(rig, last.seq).cards).toEqual([]);
    // The guard behind the producer's silence: the reader never states a next game for a deciding close.
    const frame = setFrame(rig, { lastSeq: last.seq, status: "finalized" });
    const fed: OverlayMoment = { ...real, seq: last.seq };
    expect(carromCardOf(frame, { kind: "game_end" }, fed), "the deciding close has no card view").toBeNull();
    const html = drawOf(OTHER_CARROM, withMoment(frame, fed));
    expect(textOf(html, "ovl-break-title")).toBe(fed.headline);
    expect(cellsOf(html), "no cells at all, so no TO PLAY").toEqual([]);
  });
});

describe("a long name takes two lines (R37, R23)", () => {
  it("both sides' names past the card's one-line budget -> data-lines=2, one side per line, each its figure; the short pair stays one line", () => {
    const LONG: NonNullable<FrameOpts["sides"]> = [
      { id: HOME, name: "ROYAL WINCHESTER UNIVERSITY ATHLETIC CLUB II", kind: "team", masked: false },
      { id: AWAY, name: "PAPADOPOULOS-VASSILIADIS-OKONKWO", kind: "team", masked: false },
    ];
    const rig = carromRig();
    const ev = bankBoard(rig, HOME, 4);
    const long = drawOf(OTHER_CARROM, onAirCard(rig, ev.seq, "board_end", { sides: LONG }).frame);
    expect(long).toContain('data-lines="2"');
    expect(allOf(long, "ovl-break-side-0")).toHaveLength(1);
    expect(allOf(long, "ovl-break-side-1")).toHaveLength(1);
    expect(textOf(long, "ovl-break-side-0")).toBe("ROYAL WINCHESTER UNIVERSITY ATHLETIC CLUB II");
    expect(textOf(long, "ovl-break-side-1")).toBe("PAPADOPOULOS-VASSILIADIS-OKONKWO");
    expect(figures(long), "each side its own figure").toEqual([String(detailOf(rig, ev.seq).games[0]!.score.home), String(detailOf(rig, ev.seq).games[0]!.score.away)]);
    const short = drawOf(OTHER_CARROM, onAirCard(rig, ev.seq, "board_end").frame);
    expect(short).toContain('data-lines="1"');
  });
});

describe("R11 - a card and its break's sponsor are never both in the DOM; the match tag stays with the card; reduced motion is one class", () => {
  const card: SponsorCard = { ...GALLERY_SPONSOR_CARDS[0]!, id: "c-gold", sponsorId: "s-gold", tier: "gold" };
  it("every kind x phase: the card draws no sponsor slot; the sponsor on air draws no card (counted)", () => {
    const rig = carromRig({ bestOf: 5 });
    const board = bankBoard(rig, HOME, 4);
    const game = closeGame(rig, AWAY);
    let checked = 0;
    for (const [seq, kind] of [[board.seq, "board_end"], [game.seq, "game_end"]] as const) {
      for (const phase of ["in", "hold", "out"] as const) {
        const html = drawOf(OTHER_CARROM, onAirCard(rig, seq, kind, {}, phase).frame);
        expect(html, `${kind}/${phase}: the card is drawn`).toContain('data-testid="ovl-break-card"');
        expect(html, `${kind}/${phase}: in its phase`).toContain(`data-phase="${phase}"`);
        expect(html, `${kind}/${phase}: no sponsor slot beside it`).not.toContain("ovl-sponsor-slot");
        checked++;
      }
      const base = setFrame(rig, { lastSeq: seq });
      const sponsorOn: OverlayFrame = {
        ...base,
        onAir: { kind: "sponsor", momentId: sponsorMomentId(seq, kind), card, style: SPONSOR_STYLE_BY_TIER[card.tier] },
        faces: { ...base.faces, plan: { cards: [card], airings: [] } },
        phase: "hold",
      };
      const html = drawOf(OTHER_CARROM, sponsorOn);
      expect(html, `${kind}: the sponsor is drawn`).toContain("ovl-sponsor-slot");
      expect(html, `${kind}: and no card with it`).not.toContain("ovl-break-card");
      checked++;
    }
    expect(checked).toBe(2 * 4);
  });

  it("the match tag is the core's one rule: drawn while the card is up", () => {
    const rig = carromRig();
    const ev = bankBoard(rig, HOME, 4);
    const html = drawOf(OTHER_CARROM, onAirCard(rig, ev.seq, "board_end", { over: { matchTag: { text: "HARBOUR CARROM CUP", visible: true } } }).frame);
    expect(html).toContain('data-testid="ovl-break-card"');
    expect(html).toContain('data-testid="ovl-match-tag"');
  });

  it("reduced motion is the design root's one class and the same card DOM inside it", () => {
    const rig = carromRig();
    const ev = bankBoard(rig, HOME, 4);
    const calm = drawOf(OTHER_CARROM, onAirCard(rig, ev.seq, "board_end").frame);
    const frozen = drawOf(OTHER_CARROM, onAirCard(rig, ev.seq, "board_end", { over: { reducedMotion: true } }).frame);
    expect(calm).not.toContain("ot-frozen");
    expect(frozen).toContain("ot-frozen");
    const cardOf = (html: string): string => html.slice(html.indexOf('data-testid="ovl-break-card"'));
    expect(cardOf(frozen)).toBe(cardOf(calm));
  });

  it("the card draws only while the core hands the design a break card: any other item on air draws none", () => {
    const rig = carromRig();
    const ev = bankBoard(rig, HOME, 4);
    const { frame } = onAirCard(rig, ev.seq, "board_end");
    expect(renderToStaticMarkup(createElement(CarromBreakCard, { frame }))).toContain("ovl-break-card");
    expect(renderToStaticMarkup(createElement(CarromBreakCard, { frame: { ...frame, onAir: null } }))).toBe("");
  });
});

describe("the seam has a consumer: the real stage stages the cards the design draws", () => {
  it("over the real wire the stage raises exactly the carded breaks the ENGINE opened, in ledger order, each drawn by the design (counted)", () => {
    const rig = carromRig();
    bankBoard(rig, HOME, 4);
    bankBoard(rig, AWAY, 3);
    const closer = closeGame(rig, HOME);
    const expected = replayOf(rig).breaks.filter((b) => DECLARED.includes(b.kind)).map((b) => `${b.seq}:${b.kind}`);
    expect(expected.length, "premise: the ledger opened board ends and a game end").toBeGreaterThanOrEqual(3);
    const staged = stagedAll("carrom", OTHER_CARROM, wireOf(rig), 0).filter((m) => m.graphic === "breakCard");
    expect(staged.map((m) => `${m.seq}:${m.breakCard?.kind}`)).toEqual(expected);
    expect(staged.at(-1)?.seq, "the game end is keyed on its closing board").toBe(closer.seq);
    expect(staged.map((m) => m.holdMs), "every card holds the break card's hold (G3's constant), one hold per card").toEqual(staged.map(() => BREAK_CARD_HOLD_MS));
    const idle = drawOf(OTHER_CARROM, setFrame(rig));
    let drawn = 0;
    for (const m of staged) {
      const html = drawOf(OTHER_CARROM, withMoment(setFrame(rig), m));
      expect(html, `${m.seq}:${m.breakCard?.kind}`).not.toBe(idle);
      expect(html).toContain(`data-kind="${m.breakCard?.kind}"`);
      drawn++;
    }
    expect(drawn).toBe(expected.length);
  });
});

describe("assumptions as guards: a card whose facts the wire does not hold draws the break's word, never an invented number", () => {
  it("the opener left the window -> the headline word and the model's figures, no cells", () => {
    const rig = carromRig();
    const ev = bankBoard(rig, HOME, 4);
    const { frame, moment } = onAirCard(rig, ev.seq, "board_end");
    const gone: OverlayFrame = { ...frame, live: { ...frame.live, recent: [] } };
    expect(carromCardOf(gone, { kind: "board_end" }, moment)).toBeNull();
    const html = drawOf(OTHER_CARROM, gone);
    expect(textOf(html, "ovl-break-title")).toBe(moment.headline);
    expect(cellsOf(html)).toEqual([]);
  });

  it("no summary on the wire (a fold fallback): a board end keeps the board's own result and omits the game score and the next breaker", () => {
    // A game already closed (home 1-0 up) so the engine's per-side figure ("1" / "0") is neither the open game's points nor a zero a blank-ish mutant could reach by luck.
    const rig = carromRig({ bestOf: 5 });
    closeGame(rig, HOME);
    const ev = bankBoard(rig, AWAY, 4);
    const { frame } = onAirCard(rig, ev.seq, "board_end");
    const noFold: OverlayFrame = { ...frame, live: { ...frame.live, summary: null } };
    expect(cellsOf(drawOf(OTHER_CARROM, noFold)).map((c) => c.id)).toEqual(["board"]);
    // Review M4: with no open game to read, the figure between the names is the model's per-side line (the engine's), never the game's points, blank or swapped.
    const withFold = figures(drawOf(OTHER_CARROM, frame));
    const fallback = figures(drawOf(OTHER_CARROM, noFold));
    expect(fallback, "the fallback figure is the engine's per-side line").toEqual(engineFigures(rig));
    expect(fallback, "premise: it is a different figure from the open game's points the card draws when it can read them").not.toEqual(withFold);
  });

  it("no summary on the wire: a game end of a LATER game has no table to list the finished games from, so it draws the headline word (no half list)", () => {
    const rig = carromRig({ bestOf: 5 });
    closeGame(rig, HOME);
    const second = closeGame(rig, AWAY);
    const { frame, moment } = onAirCard(rig, second.seq, "game_end");
    const noFold: OverlayFrame = { ...frame, live: { ...frame.live, summary: null } };
    expect(carromCardOf(noFold, { kind: "game_end" }, moment)).toBeNull();
    const html = drawOf(OTHER_CARROM, noFold);
    expect(textOf(html, "ovl-break-title")).toBe(moment.headline);
    expect(cellsOf(html)).toEqual([]);
  });

  it("the open game moved on while the card holds: the board end omits the game score and the next breaker (they belong to a later game now)", () => {
    const rig = carromRig({ bestOf: 5 });
    closeGame(rig, HOME);
    const board = bankBoard(rig, AWAY, 4);
    const { frame, moment } = onAirCard(rig, board.seq, "board_end");
    // The window still holds the opener (the card keeps its facts) while the summary the page reads now is a LATER game's: the engine's own summary after game 2 closed and game 3 opened.
    const later = carromRig({ bestOf: 5 });
    closeGame(later, HOME);
    closeGame(later, AWAY);
    bankBoard(later, HOME, 2);
    const moved: OverlayFrame = { ...frame, live: { ...frame.live, summary: setFrame(later).live.summary } };
    const cells = cellsOf(drawOf(OTHER_CARROM, withMoment(moved, moment)));
    expect(cells.map((c) => c.id), "the board's own result only").toEqual(["board"]);
    // Review M4: the open game is a later game's now, so the figure falls back to the model's per-side line (the engine's), not the later game's points.
    expect(figures(drawOf(OTHER_CARROM, withMoment(moved, moment))), "the fallback figure").toEqual(engineFigures(rig));
    expect(figures(drawOf(OTHER_CARROM, withMoment(frame, moment))), "premise: the in-sync card draws the game's points instead").not.toEqual(engineFigures(rig));
  });

  it("another kind, or a moment without the card payload, draws nothing it was not told: the reader answers null", () => {
    const rig = carromRig();
    const ev = bankBoard(rig, HOME, 4);
    const { frame, moment } = onAirCard(rig, ev.seq, "board_end");
    expect(carromCardOf(frame, { kind: "changeover" }, moment)).toBeNull();
    expect(carromCardOf(frame, { kind: "board_end" })).toBeNull();
  });
});


/** `rig`'s frame with a sponsor of `tier` on air for the break `momentKind` (its moment id), the card held by the plan unless `held: false`. */
const sponsorOn = (rig: LedgerRig, tier: SponsorCard["tier"], momentKind: string, opts: { held?: boolean; msg?: ReturnType<typeof msgOf> } = {}): OverlayFrame => {
  const card: SponsorCard = { ...GALLERY_SPONSOR_CARDS[0]!, id: `c-${tier}`, sponsorId: `s-${tier}`, tier };
  const base = setFrame(rig, opts.msg === undefined ? {} : { msg: opts.msg });
  return {
    ...base,
    onAir: { kind: "sponsor", momentId: sponsorMomentId(7, momentKind), card, style: SPONSOR_STYLE_BY_TIER[tier] },
    faces: { ...base.faces, plan: { cards: opts.held === false ? [] : [card], airings: [] } },
    phase: "hold",
  };
};


describe("the sponsor look at carrom's breaks: the title banner at the MAJOR break, T4's card in the break slot otherwise (H9, R11, R21)", () => {
  it("OTHER_MAJOR_BREAKS is the engine's own declaration: exactly the kinds carrom's module declares `major`, each with a caption word (counted)", () => {
    const major = NATURAL.kinds.filter((k) => k.size === "major").map((k) => k.kind);
    expect(major.length, "premise: the engine declares a major break for carrom").toBeGreaterThan(0);
    expect([...OTHER_MAJOR_BREAKS.carrom!].sort()).toEqual([...major].sort());
    let checked = 0;
    for (const k of NATURAL.kinds) {
      expect(isMajorOtherBreak("carrom", `7:sponsor.${k.kind}`), `carrom/${k.kind}`).toBe(k.size === "major");
      checked++;
    }
    for (const kind of major) expect(Object.hasOwn(OTHER_BREAK_CAPTION_KEYS, kind), `${kind}: a caption word`).toBe(true);
    expect(checked, "anti-vacuity: both declared kinds read").toBe(NATURAL.kinds.length);
    expect(checked).toBe(2);
    // Chess and generic declare no natural break at all: no major kind either, whatever a moment id names.
    for (const sport of ["boardgame", "generic"]) expect(isMajorOtherBreak(sport, "7:sponsor.game_end"), `${sport}: no major`).toBe(false);
  });

  it("a title sponsor at the MAJOR break draws the banner with the tier + break caption; at the minor break, and a gold card at either, the core card in `.ot-bslot` (counted)", () => {
    const rig = carromRig({ bestOf: 5 });
    let banner = 0;
    let slot = 0;
    for (const k of NATURAL.kinds) {
      const title = drawOf(OTHER_CARROM, sponsorOn(rig, "title", k.kind));
      if (k.size === "major") {
        expect(title, `${k.kind}: the banner`).toContain('data-look="title"');
        expect(title).toMatch(/class="ot-tb ot-tb--hold"/);
        expect(textOf(title, "ovl-sponsor-caption"), `${k.kind}: the caption`).toBe(`TITLE SPONSOR \u00b7 ${en("overlay.breakCaption.game_end")}`);
        expect(title, "the banner is the whole sponsor draw").not.toContain("ot-bslot");
        banner++;
      } else {
        expect(title, `${k.kind}: a minor break`).not.toContain('data-look="title"');
        expect(title).toContain('class="ovl-sponsor-slot ot-bslot"');
        slot++;
      }
      const gold = drawOf(OTHER_CARROM, sponsorOn(rig, "gold", k.kind));
      expect(gold, `${k.kind}: gold`).toContain('class="ovl-sponsor-slot ot-bslot"');
      expect(gold).not.toContain('data-look="title"');
      slot++;
    }
    expect(banner, "title banners drawn").toBe(1);
    expect(slot).toBe(3);
  });

  it("the banner airs only for the title tier of a MAJOR break of THIS sport: chess and generic (no natural break) keep the slot for a title card, and a plan that does not hold the card draws nothing", () => {
    const rig = carromRig();
    for (const [design, sport] of [[OTHER_CHESS, "boardgame"], [OTHER_GENERIC, "generic"]] as const) {
      const other = newLedger(sport);
      other.add("core.start", {});
      const html = drawOf(design, sponsorOn(other, "title", "game_end"));
      expect(html, `${sport}: no title banner`).not.toContain('data-look="title"');
      expect(html).toContain('class="ovl-sponsor-slot ot-bslot"');
    }
    expect(drawOf(OTHER_CARROM, sponsorOn(rig, "title", "game_end", { held: false })), "not in the plan: nothing").not.toContain("ovl-sponsor-slot");
    expect(otherTitleCaptionOf("board_end", en), "no caption word for a minor kind: null, never a blank sentence").toBeNull();
    expect(otherTitleCaptionOf("game_end", en)).toBe(`TITLE SPONSOR \u00b7 ${en("overlay.breakCaption.game_end")}`);
  });
});

describe("R62: every word the carrom break cards draw is the dictionary's, in the org's language", () => {
  it("es / fr / nl x {K13, K14}: the title, the labels and the figures' words are the locale's, no English run (counted)", () => {
    let scanned = 0;
    let rendered = 0;
    const rig = carromRig({ bestOf: 5 });
    const board = bankBoard(rig, HOME, 4);
    const game = closeGame(rig, AWAY);
    for (const locale of ["es", "fr", "nl"] as const) {
      const msg = msgOf(locale);
      const forbidden = forbiddenIn(locale);
      const texts: string[] = [];
      for (const [seq, kind] of [[board.seq, "board_end"], [game.seq, "game_end"]] as const) {
        const html = drawOf(OTHER_CARROM, onAirCard(rig, seq, kind, { msg }).frame);
        const title = textOf(html, "ovl-break-title")!;
        expect(title, `${locale}/${kind}: the title key`).toBe(kind === "board_end" ? msg("overlay.break.endOfBoardN", { n: 1 }) : msg("overlay.break.endOfGameN", { n: 1 }));
        texts.push(title);
        for (const c of cellsOf(html)) {
          texts.push(c.label);
          if (c.id === "toPlay") texts.push(c.value);
        }
        if (kind === "board_end") expect(cellOf(html, "breaker")!.label, `${locale}: BREAKS NEXT is the locale's own key`).toBe(msg("overlay.carrom.breaksNext"));
        rendered++;
      }
      // The title banner's caption at the major break (H9): the tier and the break, one dictionary phrase.
      const bannerHtml = drawOf(OTHER_CARROM, sponsorOn(carromRig(), "title", "game_end", { msg }));
      const caption = textOf(bannerHtml, "ovl-sponsor-caption")!;
      expect(caption, `${locale}: the caption is the locale's own phrase`).toBe(msg("overlay.sponsor.atBreak", { tier: msg("overlay.sponsor.titleSponsor"), break: msg("overlay.breakCaption.game_end") }));
      texts.push(caption);
      const found = englishRunsIn(texts, forbidden, [SIDES[0].name, SIDES[1].name]);
      expect(found.hits, `${locale}: English runs`).toEqual([]);
      scanned += found.scanned;
    }
    expect(rendered, "locales x kinds").toBe(6);
    expect(scanned, "texts scanned").toBeGreaterThan(10);
  });
});
