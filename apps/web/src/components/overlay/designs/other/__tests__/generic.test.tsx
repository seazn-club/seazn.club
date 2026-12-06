// Per-sport overlay group 3 H7 - the generic design: its box (one cell, the engine's own line, drawn as given), its header strip (LIVE and the match timer, FINAL), the kit
// bar and the slabs (SCORE, MATCH WON, DRAW).
//
// EVERY frame is a REAL generic ledger (`newLedger`: each payload parsed by the module's own schema and folded under the write path's gate) through the loader's own
// assembly (`wireOf`), then the model and the REAL moment rules (`momentsFor`, `stageIncoming`) - never a hand-built moment (class 1, the inert seam). Every expected value
// is the ENGINE's own `summary().perSide` line of the same ledger, the module's cfg or the dictionary; both of the module's variants (win_loss, score) are driven, counted.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { designFor } from "../../index";
import { OverlayStage, type OverlayStageProps } from "../../../overlay-stage";
import dictEn from "@/dictionaries/en/public.json";
import { NAME_MAX_CHARS } from "../../shared/names";
import { AWAY, HOME, LOCALES, SIDES, allOf, drawOf, msgOf, setFrame, textOf, tipOf, withMoment } from "./_other-frames";
import { OTHER_CARROM, OTHER_GENERIC } from "../other-design";
import { genericRowsOf } from "../generic/rows";
import { genericHeadOf } from "../generic/header";
import { genericSlabOf } from "../generic/moments";
import { moduleOf, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { wireOf } from "@/server/overlay/__tests__/_wire";
import { stagedAll } from "../../../__tests__/_decided";
import { englishRunsIn, forbiddenIn } from "../../clock-goal/__tests__/_english-runs";
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayFrame } from "../../types";

const en = msgOf("en");
/** The module's own variants (win_loss, score): the two ways a generic fixture records a result. */
const VARIANTS = Object.keys(moduleOf("generic").variants as Record<string, unknown>);
const DRAW_WIN_LOSS = { resultMode: "win_loss", allowDraws: true } as const;

/** A started ledger of one of the module's variants, or of an explicit cfg. */
function rigOf(variant: string, cfg?: Record<string, unknown>): LedgerRig {
  const rig = newLedger("generic", cfg === undefined ? { variant } : { cfg });
  rig.add("core.start", {});
  return rig;
}
/** The engine's own line for a side (`summary().perSide`), the figure the box must draw. */
const lineOf = (rig: LedgerRig, side: 0 | 1): string => (rig.summary() as unknown as { perSide: { line: string }[] }).perSide[side]!.line;
const SIDE = { 0: HOME, 1: AWAY } as const;

describe("generic rows: the engine's own line, drawn as given", () => {
  it("the empty cases: before any press the engine's line is the dash, and a ledger with no event at all draws a dash too (both variants)", () => {
    let checked = 0;
    for (const variant of VARIANTS) {
      const started = rigOf(variant);
      const rows = genericRowsOf(setFrame(started));
      for (const side of [0, 1] as const) {
        expect(lineOf(started, side), `${variant}: premise - the engine has no tally before a press`).toBe("—");
        expect(rows[side].cells, `${variant}, row ${side}`).toEqual([{ kind: "live", value: lineOf(started, side) }]);
        checked++;
      }
      const bare = newLedger("generic", { variant });
      const empty = genericRowsOf(setFrame(bare, { status: "scheduled" }));
      for (const side of [0, 1] as const) {
        expect(empty[side].cells, `${variant}, no event, row ${side}`).toEqual([{ kind: "live", value: "—" }]);
        expect(empty[side].mark, "no tick on a match nobody has played").toBeNull();
        checked++;
      }
    }
    expect(checked, "rows checked").toBe(VARIANTS.length * 4);
  });

  it("the running tally, press by press: after each press (a second, a correction) the cell is exactly the engine's line, lime, no tick", () => {
    let checked = 0;
    for (const variant of VARIANTS) {
      const rig = rigOf(variant);
      const script: [0 | 1, number][] = [[0, 3], [1, 2], [0, -1], [0, 4], [1, 1]];
      for (const [side, points] of script) {
        rig.add("generic.score", { by: SIDE[side], points });
        const rows = genericRowsOf(setFrame(rig));
        for (const row of [0, 1] as const) {
          expect(rows[row].cells, `${variant} after ${checked}, row ${row}`).toEqual([{ kind: "live", value: lineOf(rig, row) }]);
          expect(rows[row].mark, "a match in play has no tick").toBeNull();
          expect(rows[row].winner).toBe(false);
        }
        checked++;
      }
      // The premise the sequence stands on: the engine's tally is what the presses add up to (3-1+4 = 6, 2+1 = 3), not a constant.
      expect([lineOf(rig, 0), lineOf(rig, 1)], `${variant}: the engine's own tally`).toEqual(["6", "3"]);
    }
    expect(checked, "presses checked").toBe(VARIANTS.length * 5);
  });

  it("the score tick pops the live cell of the side that scored, and only that one", () => {
    const rig = rigOf("score");
    rig.add("generic.score", { by: HOME, points: 2 });
    const rows = genericRowsOf(setFrame(rig, { over: { tick: [true, false] } }));
    expect([rows[0].pop, rows[1].pop], "the pop follows the page's tick").toEqual([true, false]);
    const html = drawOf(OTHER_GENERIC, setFrame(rig, { over: { tick: [true, false] } }));
    const cells = [allOf(html, "ot-cell-0-0")[0]!.tag, allOf(html, "ot-cell-1-0")[0]!.tag];
    expect(cells[0], "row 0 pops").toContain("ot-c--pop");
    expect(cells[1], "row 1 does not").not.toContain("ot-c--pop");
    const quiet = drawOf(OTHER_GENERIC, setFrame(rig));
    expect(allOf(quiet, "ot-cell-0-0")[0]!.tag, "no tick, no pop").not.toContain("ot-c--pop");
  });

  it("the cell is the engine's line WHOLE: a line the model split at its first space (big + sub) is drawn rejoined, never cut to its first word", () => {
    const rig = rigOf("score");
    rig.add("generic.score", { by: HOME, points: 5 });
    const frame = setFrame(rig);
    const [a, b] = frame.model.sides;
    expect(a.sub, "premise: the engine's generic line is one token today (the join is for a line that is not)").toBeUndefined();
    const split: OverlayFrame = { ...frame, model: { ...frame.model, sides: [{ ...a, big: "5", sub: "pts" }, b] } };
    const rows = genericRowsOf(split);
    expect(rows[0].cells, "row 0 rejoined").toEqual([{ kind: "live", value: "5 pts" }]);
    expect(rows[1].cells, "row 1 unchanged").toEqual([{ kind: "live", value: lineOf(rig, 1) }]);
  });

  it("a side the model marks in play (led) while the match is still on gets no tick and is no winner: the tick is the DECIDED winner's", () => {
    const rig = rigOf("score");
    rig.add("generic.score", { by: HOME, points: 3 });
    const frame = setFrame(rig);
    expect(frame.model.decided, "premise: the match is on").toBe(false);
    const [a, b] = frame.model.sides;
    // A sport with a serving or batting side marks it `led` in play; generic's model never does, so the flag is set by hand for the one row the guard is about.
    const led: OverlayFrame = { ...frame, model: { ...frame.model, sides: [{ ...a, led: true }, { ...b, led: false }] } };
    const rows = genericRowsOf(led);
    expect(rows[0].mark, "no tick while the match is on").toBeNull();
    expect(rows[0].winner).toBe(false);
  });

  it("a decided win: the engine's result line on both rows (a letter where the card carries no score, the recorded score where it does), the tick on the winner only, the cell in the result colour", () => {
    let checked = 0;
    const lines = new Set<string>();
    // Three ways to a win, each with the winner on both sides: a win_loss card with no tally (letters), the same card after a press (the settled tally), a score card.
    const ways: [string, (winner: 0 | 1) => LedgerRig][] = [
      ["win_loss, no tally", (winner) => { const r = rigOf("win_loss"); r.add("generic.result", { winnerId: SIDE[winner] }); return r; }],
      ["win_loss, tally pressed", (winner) => { const r = rigOf("win_loss"); r.add("generic.score", { by: SIDE[winner], points: 1 }); r.add("generic.result", { winnerId: SIDE[winner] }); return r; }],
      ["score card", (winner) => { const r = rigOf("score"); r.add("generic.result", { winnerId: SIDE[winner], p1Score: winner === 0 ? 3 : 1, p2Score: winner === 0 ? 1 : 3 }); return r; }],
    ];
    for (const [name, make] of ways) {
      for (const winner of [0, 1] as const) {
        const rig = make(winner);
        const rows = genericRowsOf(setFrame(rig, { status: "finalized" }));
        for (const side of [0, 1] as const) {
          expect(rows[side].cells, `${name}, winner ${winner}, row ${side}`).toEqual([{ kind: "result", value: lineOf(rig, side) }]);
          expect(rows[side].winner, `${name}, winner ${winner}, row ${side}`).toBe(side === winner);
          expect(rows[side].mark, `${name}, winner ${winner}, row ${side}`).toEqual(side === winner ? { kind: "tick" } : null);
          lines.add(lineOf(rig, side));
          checked++;
        }
      }
    }
    expect(checked, "rows checked").toBe(ways.length * 4);
    // The engine's result lines differ by how the result was recorded (a letter, or the settled tally), so the cell is read from the engine and never a constant.
    expect([...lines].sort(), "the engine's lines across the ways").toEqual(["0", "1", "3", "L", "W"]);
  });

  it("an award's walkover mark: the engine's W/O is drawn as the dictionary's own walkover tag in every locale (R62), and a disqualification's mark stays the engine's own letter", () => {
    const walkover = newLedger("generic", { variant: "score" });
    walkover.add("core.forfeit", { by: AWAY, reason: "walkover" });
    expect(lineOf(walkover, 0), "premise: the engine marks the side handed the match W/O").toBe("W/O");
    let differing = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const rows = genericRowsOf(setFrame(walkover, { msg, status: "forfeited" }));
      const word = msg("forfeit.tag.walkover").toUpperCase();
      expect(rows[0].cells, `${locale}: the winner's row`).toEqual([{ kind: "result", value: word }]);
      expect(rows[1].cells[0]!.value, `${locale}: the other row is the engine's own line, untouched`).toBe(lineOf(walkover, 1));
      if (word !== "W/O") differing++;
    }
    expect(differing, "anti-vacuity: some locale words a walkover differently from English").toBeGreaterThan(0);
    const retired = rigOf("score");
    retired.add("core.forfeit", { by: AWAY, reason: "disqualified" });
    expect(lineOf(retired, 0), "premise: the engine marks a disqualification's winner with a letter").toBe("W");
    expect(genericRowsOf(setFrame(retired, { msg: msgOf("fr"), status: "forfeited" }))[0].cells, "a mark that is no dictionary word stays as given").toEqual([{ kind: "result", value: "W" }]);
  });

  it("a drawn match: the engine's draw line on both rows, no tick, nobody is the winner (win_loss with draws on -> D, score -> the level figure)", () => {
    let checked = 0;
    const cases: [string, LedgerRig][] = [];
    const wl = rigOf("win_loss", DRAW_WIN_LOSS);
    wl.add("generic.result", { isDraw: true });
    cases.push(["win_loss+draws", wl]);
    const sc = rigOf("score");
    sc.add("generic.result", { p1Score: 2, p2Score: 2, isDraw: true });
    cases.push(["score", sc]);
    for (const [name, rig] of cases) {
      const rows = genericRowsOf(setFrame(rig, { status: "finalized" }));
      for (const side of [0, 1] as const) {
        expect(rows[side].cells, `${name}, row ${side}`).toEqual([{ kind: "result", value: lineOf(rig, side) }]);
        expect(rows[side].mark, `${name}: no tick on a draw`).toBeNull();
        expect(rows[side].winner, `${name}: no winner on a draw`).toBe(false);
        checked++;
      }
    }
    expect(lineOf(wl, 0), "premise: the engine writes a draw as D").toBe("D");
    expect(checked, "rows checked").toBe(4);
  });

  it("a match that stopped with no verdict keeps the engine's tally, in the result colour, with no tick", () => {
    const rig = rigOf("score");
    rig.add("generic.score", { by: HOME, points: 3 });
    rig.add("generic.score", { by: AWAY, points: 1 });
    rig.add("core.abandon", { reason: "rain" });
    const frame = setFrame(rig, { status: "abandoned" });
    const rows = genericRowsOf(frame);
    for (const side of [0, 1] as const) {
      expect(rows[side].cells, `row ${side}`).toEqual([{ kind: "result", value: lineOf(rig, side) }]);
      expect(rows[side].mark).toBeNull();
    }
    expect([lineOf(rig, 0), lineOf(rig, 1)], "premise: the engine kept the tally").toEqual(["3", "1"]);
  });

  it("the kit bar: each side's club colour when it has one; none where it has none, and the columns stay aligned when only one side has a colour", () => {
    const rig = rigOf("score");
    rig.add("generic.score", { by: HOME, points: 2 });
    const named = (home: string | null, away: string | null) => setFrame(rig, { sides: [{ ...SIDES[0], colour: home }, { ...SIDES[1], colour: away }] });
    const both = drawOf(OTHER_GENERIC, named("#e11d48", "#2563eb"));
    expect(allOf(both, "ot-bar-0")[0]?.tag).toContain("background:#e11d48");
    expect(allOf(both, "ot-bar-1")[0]?.tag).toContain("background:#2563eb");
    const none = drawOf(OTHER_GENERIC, named(null, null));
    expect(allOf(none, "ot-bar-0"), "no colour, no bar").toHaveLength(0);
    expect(allOf(none, "ot-bar-1")).toHaveLength(0);
    expect(none, "no kit column when nobody has a colour").not.toContain("ot-bar-cell");
    const one = drawOf(OTHER_GENERIC, named("#e11d48", null));
    expect(allOf(one, "ot-bar-0")).toHaveLength(1);
    expect(allOf(one, "ot-bar-1"), "the other side has none").toHaveLength(0);
    expect(one.split("ot-bar-cell").length - 1, "but BOTH rows hold the kit cell, so the names stay in one column").toBe(2);
  });

  it("box names (R51, the owner's 12): the whole name up to the boundary, the code one past it - the box does not grow", () => {
    const twelve = "A".repeat(NAME_MAX_CHARS);
    const thirteen = "B".repeat(NAME_MAX_CHARS + 1);
    const rig = rigOf("score");
    rig.add("generic.score", { by: HOME, points: 1 });
    const frame = setFrame(rig, { sides: [{ id: HOME, name: twelve, kind: "team", masked: false }, { id: AWAY, name: thirteen, kind: "team", masked: false }] });
    const rows = genericRowsOf(frame);
    expect(rows[0].label, "twelve characters: whole").toBe(twelve);
    expect(rows[1].label, "thirteen characters: the side's code").toBe(frame.model.sides[1].short.toUpperCase());
    expect(rows[1].label.length, "the code is short").toBeLessThan(thirteen.length);
  });
});

describe("generic header: LIVE and the match timer, FINAL", () => {
  it("live: the dictionary's word and the page's match timer; no timer when the page has none (R25)", () => {
    const rig = rigOf("score");
    rig.add("generic.score", { by: HOME, points: 1 });
    expect(genericHeadOf(setFrame(rig, { matchElapsed: "12:34" }))).toEqual({ label: en("overlay.header.live"), timer: "12:34" });
    expect(genericHeadOf(setFrame(rig))).toEqual({ label: en("overlay.header.live"), timer: null });
    const html = drawOf(OTHER_GENERIC, setFrame(rig, { matchElapsed: "12:34" }));
    expect(textOf(html, "ot-head-label")).toBe(en("overlay.header.live"));
    expect(textOf(html, "ot-head-timer")).toBe("12:34");
    expect(allOf(drawOf(OTHER_GENERIC, setFrame(rig)), "ot-head-timer"), "no timer element when there is no timer").toHaveLength(0);
  });

  it("decided: FINAL and never a timer, even when the page still holds a match timer", () => {
    for (const variant of VARIANTS) {
      const rig = rigOf(variant);
      rig.add("generic.result", variant === "score" ? { winnerId: HOME, p1Score: 2, p2Score: 1 } : { winnerId: HOME });
      expect(genericHeadOf(setFrame(rig, { status: "finalized", matchElapsed: "55:00" })), variant).toEqual({ label: en("overlay.header.final"), timer: null });
    }
  });

  it("not started: the model's own status word (the dictionary's NOT STARTED, in every locale; the start label where the page holds one), no timer; a match that stopped says the model's status word", () => {
    const fresh = newLedger("generic", { variant: "score" });
    expect(genericHeadOf(setFrame(fresh, { status: "scheduled", matchElapsed: "00:10" }))).toEqual({ label: en("overlay.header.notStarted"), timer: null });
    let locales = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      expect(genericHeadOf(setFrame(fresh, { status: "scheduled", msg, matchElapsed: "00:10" })), locale).toEqual({ label: msg("overlay.header.notStarted"), timer: null });
      locales++;
    }
    expect(locales, "every locale checked").toBe(LOCALES.length);
    // The page's start label ("Starts 18:30") replaces the word: the strip says what the model's header says (a hand-set label stands in for the loader's clock read).
    const base = setFrame(fresh, { status: "scheduled" });
    const withStart: OverlayFrame = { ...base, model: { ...base.model, header: { ...base.model.header, context: "Starts 18:30" } } };
    expect(genericHeadOf(withStart)).toEqual({ label: "Starts 18:30", timer: null });
    const rig = rigOf("score");
    rig.add("core.abandon", { reason: "rain" });
    const stopped = setFrame(rig, { status: "abandoned", matchElapsed: "30:00" });
    const head = genericHeadOf(stopped)!;
    expect(head.timer, "no timer on a stopped match").toBeNull();
    expect(head.label, "the model's own status word").toBe(stopped.model.header.context);
    expect(head.label).not.toBe("");
  });

  it("every locale: the header's words are the dictionary's own", () => {
    let differing = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const rig = rigOf("score");
      rig.add("generic.score", { by: HOME, points: 1 });
      expect(genericHeadOf(setFrame(rig, { msg }))!.label, locale).toBe(msg("overlay.header.live"));
      const done = rigOf("score");
      done.add("generic.result", { winnerId: HOME, p1Score: 1, p2Score: 0 });
      expect(genericHeadOf(setFrame(done, { msg, status: "finalized" }))!.label, locale).toBe(msg("overlay.header.final"));
      if (msg("overlay.header.live") !== en("overlay.header.live")) differing++;
    }
    expect(differing, "anti-vacuity: some locale words LIVE differently from English").toBeGreaterThan(0);
  });
});

describe("generic slabs: the moments the real rules raise, drawn", () => {
  const slabOn = (frame: ReturnType<typeof setFrame>, moment: OverlayMoment): string => drawOf(OTHER_GENERIC, withMoment(frame, moment));

  it("SCORE: the lime word, the side that pressed (a team in full), +points as the press recorded it; a second press is a second slab", () => {
    const rig = rigOf("score");
    const first = rig.add("generic.score", { by: HOME, points: 3 });
    const a = tipOf(rig, first.seq);
    const scores = a.moments.filter((m) => m.kind === "score");
    expect(scores, "the real rule raises one SCORE for the press").toHaveLength(1);
    const html = slabOn(a.frame, scores[0]!);
    expect(textOf(html, "overlay-moment-word")).toBe(en("overlay.moment.score"));
    expect(textOf(html, "overlay-moment-side")).toBe(SIDES[0].name);
    expect(textOf(html, "overlay-moment-score")).toBe("+3");
    expect(html).toContain("ot-slab--lime");
    const second = rig.add("generic.score", { by: AWAY, points: 1 });
    const b = tipOf(rig, second.seq);
    const next = b.moments.filter((m) => m.kind === "score");
    expect(next, "the second press, one slab").toHaveLength(1);
    expect(next[0]!.seq, "a different moment").not.toBe(scores[0]!.seq);
    expect(textOf(slabOn(b.frame, next[0]!), "overlay-moment-side")).toBe(SIDES[1].name);
    expect(textOf(slabOn(b.frame, next[0]!), "overlay-moment-score")).toBe("+1");
  });

  it("SCORE with a credited person: initial + surname (R44); a correction (points taken off) raises no slab at all", () => {
    const rig = rigOf("score");
    const press = rig.add("generic.score", { by: HOME, points: 3, person: "H-p1" });
    const a = tipOf(rig, press.seq);
    const score = a.moments.find((m) => m.kind === "score")!;
    expect(textOf(slabOn(a.frame, score), "overlay-moment-side")).toBe("N. Okonkwo");
    const fix = rig.add("generic.score", { by: HOME, points: -2 });
    expect(tipOf(rig, fix.seq).moments.filter((m) => m.kind === "score"), "a correction airs nothing").toEqual([]);
  });

  describe("MATCH WON and DRAW, staged by the core for this design", () => {
    const stage = (rig: LedgerRig) =>
      stagedAll("generic", OTHER_GENERIC, wireOf(rig), rig.events.at(-1)!.seq - 1, { msg: en, sideShorts: ["HAR", "RIV"], sideNames: ["Harbour Hawks", "Riverside Royals"] });
    const END = ["matchWon", "matchDrawn"];

    it("the design lists both outcome producers; a decided win stages EXACTLY ONE end moment (MATCH WON), a draw exactly one (DRAW)", () => {
      expect(OTHER_GENERIC.outcomeMoments).toEqual(["matchWon", "matchDrawn"]);
      let checked = 0;
      for (const variant of VARIANTS) {
        const rig = rigOf(variant);
        rig.add("generic.score", { by: AWAY, points: 1 });
        rig.add("generic.result", variant === "score" ? { winnerId: AWAY, p1Score: 1, p2Score: 3 } : { winnerId: AWAY });
        expect(stage(rig).filter((m) => END.includes(m.kind)).map((m) => m.kind), variant).toEqual(["matchWon"]);
        checked++;
      }
      for (const [name, rig] of [["win_loss+draws", (() => { const r = rigOf("win_loss", DRAW_WIN_LOSS); r.add("generic.result", { isDraw: true }); return r; })()], ["score", (() => { const r = rigOf("score"); r.add("generic.result", { p1Score: 2, p2Score: 2, isDraw: true }); return r; })()]] as const) {
        expect(stage(rig).filter((m) => END.includes(m.kind)).map((m) => m.kind), name).toEqual(["matchDrawn"]);
        checked++;
      }
      expect(checked, "decided ledgers staged").toBe(VARIANTS.length + 2);
    });

    it("MATCH WON on score: the winner (initial + surname), the engine's figures with the winner's first - the face survives the hold", () => {
      const rig = rigOf("score");
      rig.add("generic.score", { by: AWAY, points: 1 });
      rig.add("generic.result", { winnerId: AWAY, p1Score: 1, p2Score: 3 });
      const frame = setFrame(rig, { status: "finalized", sides: [{ id: HOME, name: "Nkechi Okonkwo", kind: "person", masked: false }, { id: AWAY, name: "Ike Varga", kind: "person", masked: false }] });
      const moment = stage(rig).find((m) => m.kind === "matchWon")!;
      const html = slabOn(frame, moment);
      expect(textOf(html, "overlay-moment-word")).toBe(en("overlay.moment.matchWon"));
      expect(textOf(html, "overlay-moment-side")).toBe("I. Varga");
      expect(textOf(html, "overlay-moment-score"), "the engine's lines, the winner's first").toBe(`${lineOf(rig, 1)} – ${lineOf(rig, 0)}`);
      expect(textOf(html, "overlay-moment-score")).toBe("3 – 1");
      expect(html).toContain("ot-slab--big");
      expect(html, "the box's tick is on the winner").toContain('data-mark="tick"');
      expect(genericSlabOf(frame, moment).value).toBe("3 – 1");
    });

    it("MATCH WON on win_loss: the winner and NO figure - the engine's lines are letters, and the design makes none up", () => {
      const rig = rigOf("win_loss");
      rig.add("generic.result", { winnerId: HOME });
      const frame = setFrame(rig, { status: "finalized" });
      const moment = stage(rig).find((m) => m.kind === "matchWon")!;
      const html = slabOn(frame, moment);
      expect(textOf(html, "overlay-moment-side")).toBe(SIDES[0].name);
      expect(allOf(html, "overlay-moment-score"), "no figure on a win_loss result").toHaveLength(0);
      expect([lineOf(rig, 0), lineOf(rig, 1)], "premise: the engine's lines are letters").toEqual(["W", "L"]);
    });

    it("DRAW: orange, NO name (nobody won), the figures home first where the lines are scores, none where they are letters", () => {
      const sc = rigOf("score");
      sc.add("generic.result", { p1Score: 2, p2Score: 2, isDraw: true });
      const scFrame = setFrame(sc, { status: "finalized" });
      const scHtml = slabOn(scFrame, stage(sc).find((m) => m.kind === "matchDrawn")!);
      expect(textOf(scHtml, "overlay-moment-word")).toBe(en("overlay.moment.draw"));
      expect(allOf(scHtml, "overlay-moment-side"), "no name on a draw").toHaveLength(0);
      expect(textOf(scHtml, "overlay-moment-score")).toBe(`${lineOf(sc, 0)} – ${lineOf(sc, 1)}`);
      expect(scHtml).toContain("ot-slab--orange");
      expect(scHtml).not.toContain('data-mark="tick"');
      const wl = rigOf("win_loss", DRAW_WIN_LOSS);
      wl.add("generic.result", { isDraw: true });
      const wlHtml = slabOn(setFrame(wl, { status: "finalized" }), stage(wl).find((m) => m.kind === "matchDrawn")!);
      expect(allOf(wlHtml, "overlay-moment-score"), "the engine's lines are D, D: no figure").toHaveLength(0);
    });

    it("a MATCH WON read before the model says decided names no winner (never the side in play on a guess)", () => {
      const rig = rigOf("score");
      rig.add("generic.result", { winnerId: HOME, p1Score: 2, p2Score: 0 });
      const moment = stage(rig).find((m) => m.kind === "matchWon")!;
      const live = setFrame(rigOf("score"));
      expect(allOf(drawOf(OTHER_GENERIC, withMoment(live, moment)), "overlay-moment-side")).toHaveLength(0);
    });
  });
});

describe("generic design: what it declares", () => {
  it("one design for generic: no toss, no break cards, the clock inert, the order a permutation, memoised, its own object", () => {
    expect(OTHER_GENERIC.sports).toEqual(["generic"]);
    expect(OTHER_GENERIC.draws, "generic has no toss: the engine declares none").toEqual(["moment", "sponsor"]);
    expect(OTHER_GENERIC.breakCards).toEqual([]);
    expect(OTHER_GENERIC.clock).toBe("up");
    expect([...OTHER_GENERIC.breakOrder].sort()).toEqual(["break-card", "innings-card", "over-card", "sponsor"]);
    expect(OTHER_GENERIC).not.toBe(OTHER_CARROM);
  });

  it("the root names the design and the sport; a toss on air draws no card (generic has none), and the box is the shared one", () => {
    const rig = rigOf("score");
    rig.add("generic.score", { by: HOME, points: 1 });
    const html = drawOf(OTHER_GENERIC, setFrame(rig));
    expect(html).toContain('data-testid="ovl-design-other"');
    expect(html).toContain('data-sport="generic"');
    expect(html).toContain('data-testid="ot-box"');
    expect(html).not.toContain("ovl-toss-card");
  });
});

describe("the fallback (R65): a key the registry lacks draws the generic design, through the real stage", () => {
  const stage = (sportKey: string): string => {
    const props: OverlayStageProps = {
      fixtureId: "f1",
      initial: { status: "in_play", summary: null, outcome: null, lastSeq: 1, venueTz: "Europe/London" },
      realtime: false,
      sportKey,
      sides: [{ id: "home", name: "Rovers" }, { id: "away", name: "Athletic" }],
      startLabel: null,
      dict: dictEn as Record<string, string>,
      decidedTemplates: decidedOutcomeTemplates((k) => k),
      snapshotOnly: true,
    };
    return renderToStaticMarkup(<OverlayStage {...props} />);
  };

  it("an unknown sport key and the registered generic key draw the same design's root and the box from the frame (counted)", () => {
    let checked = 0;
    for (const key of ["no-such-sport", "generic"]) {
      expect(designFor(key), key).toBe(OTHER_GENERIC);
      const html = stage(key);
      expect(html, `${key}: the other design's root`).toContain('data-testid="ovl-design-other"');
      expect(html, `${key}: the box`).toContain('data-testid="ot-box"');
      expect(textOf(html, "ot-label-0"), `${key}: the frame's own home name`).toBe("ROVERS");
      expect(textOf(html, "ot-label-1"), `${key}: the frame's own away name`).toBe("ATHLETIC");
      checked++;
    }
    expect(checked).toBe(2);
  });
});

describe("R62: every word the generic design draws is the dictionary's, in the org's language", () => {
  it("es / fr / nl: the header, SCORE, MATCH WON and DRAW say no English word (the sweep's own tokenizer and forbidden runs; counted)", () => {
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
      for (const variant of VARIANTS) {
        const rig = rigOf(variant);
        const press = rig.add("generic.score", { by: HOME, points: 3, person: "H-p1" });
        // The header, in play, with a timer; and the SCORE slab.
        read(drawOf(OTHER_GENERIC, setFrame(rig, { msg, matchElapsed: "12:34" })), ["ot-head-label"]);
        kinds.add("header");
        const tip = tipOf(rig, press.seq, { msg });
        for (const m of tip.moments) {
          read(drawOf(OTHER_GENERIC, withMoment(tip.frame, m)), SLAB_IDS);
          kinds.add(m.kind);
        }
        // Decided: FINAL, MATCH WON.
        const done = rigOf(variant);
        done.add("generic.result", variant === "score" ? { winnerId: AWAY, p1Score: 1, p2Score: 3 } : { winnerId: AWAY });
        const frame = setFrame(done, { msg, status: "finalized" });
        read(drawOf(OTHER_GENERIC, frame), ["ot-head-label"]);
        const won = stagedAll("generic", OTHER_GENERIC, wireOf(done), done.events.at(-1)!.seq - 1, { msg, sideShorts: ["HAR", "RIV"], sideNames: ["Harbour Hawks", "Riverside Royals"] }).find((m) => m.kind === "matchWon");
        expect(won, `${locale}/${variant}: matchWon staged`).toBeDefined();
        read(drawOf(OTHER_GENERIC, withMoment(frame, won!)), SLAB_IDS);
        kinds.add("matchWon");
      }
      // A drawn match: DRAW.
      const drawn = rigOf("score");
      drawn.add("generic.result", { p1Score: 2, p2Score: 2, isDraw: true });
      const dFrame = setFrame(drawn, { msg, status: "finalized" });
      const draw = stagedAll("generic", OTHER_GENERIC, wireOf(drawn), drawn.events.at(-1)!.seq - 1, { msg, sideShorts: ["HAR", "RIV"], sideNames: ["Harbour Hawks", "Riverside Royals"] }).find((m) => m.kind === "matchDrawn");
      expect(draw, `${locale}: matchDrawn staged`).toBeDefined();
      read(drawOf(OTHER_GENERIC, withMoment(dFrame, draw!)), SLAB_IDS);
      kinds.add("matchDrawn");
      // The not-started header.
      read(drawOf(OTHER_GENERIC, setFrame(newLedger("generic", { variant: "score" }), { msg, status: "scheduled" })), ["ot-head-label"]);
      for (const k of ["header", "score", "matchWon", "matchDrawn"]) expect(kinds, `${locale}: ${k} was rendered`).toContain(k);
      const found = englishRunsIn(texts, forbidden, ["Harbour Hawks", "Riverside Royals", "N. Okonkwo", "H-p1"]);
      expect(found.hits, `${locale}: English runs`).toEqual([]);
      scanned += found.scanned;
    }
    expect(scanned, "texts scanned").toBeGreaterThan(20);
  });
});
