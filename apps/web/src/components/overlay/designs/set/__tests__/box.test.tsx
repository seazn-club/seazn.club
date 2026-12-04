// Groups 1-2 G5a - the set design's SCORE BOX, driven through the REAL chain: a ledger the engine's own schemas parsed and its write
// gate folded, the loader's assembly (`_wire.ts`), the overlay model, then `setDesign(sport).Component`. Every expected value is the
// ENGINE's own summary (`rig.summary()`), the wire's serve, or the dictionary - never the design's reading of them.
//
// Sweeps report what they checked; zero checked is a failure (TEST-STRATEGY). Sports: all four set sports, every case.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AWAY, HOME, SET_SPORTS, SIDES, engineOf, msgOf, point, points, setFrame, setScript, startedLedger, winMatch, winSet } from "./_set-frames";
import { HEAD_LINE_MAX_CHARS, boxOf, evenLines, headLinesOf, type BoxCell } from "../box";
import { valueOf } from "./_set-css";
import { setDesign } from "../set-design";
import type { OverlayFrame } from "../../types";
import type { LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import type { SetSport } from "../box";

const draw = (frame: OverlayFrame, sport: SetSport): string => renderToStaticMarkup(createElement(setDesign(sport).Component, { frame }));
const en = msgOf("en");
const LOCALES = ["en", "es", "fr", "nl"] as const;

/** The engine's `detail.game` ("40–30", "Ad–40", "TB 3–2") as each side's figure, `Ad` in the reader's word. */
function enginePoints(rig: LedgerRig, adWord: string): [string, string] {
  const d = engineOf(rig).detail;
  const open = d.sets.find((s) => !s.closed);
  if (rig.key !== "tennis") return open === undefined ? ["0", "0"] : [String(open.home), String(open.away)];
  if (d.gameKind === "matchTiebreak") return open === undefined ? ["0", "0"] : [String(open.home), String(open.away)];
  const m = /^(?:TB )?(\w+)–(\w+)$/.exec(d.game ?? "0–0");
  if (m === null) throw new Error(`premise: the engine's game line is a pair, got ${d.game}`);
  const word = (v: string): string => (v === "Ad" ? adWord : v);
  return [word(m[1]!), word(m[2]!)];
}

const cellOf = (cells: BoxCell[], kind: BoxCell["kind"]): BoxCell | undefined => cells.find((c) => c.kind === kind);

/** The box against the engine's own summary, for one frame; returns how many facts it checked. */
function expectBoxMatchesEngine(rig: LedgerRig, sport: SetSport, frame: OverlayFrame, why: string): number {
  const view = boxOf(frame, sport);
  const eng = engineOf(rig);
  const adWord = en("matchCentre.level.advantage");
  let checked = 0;
  for (const side of [0, 1] as const) {
    const cells = view.rows[side].cells;
    if (sport === "volleyball") {
      expect(cellOf(cells, "won")?.value, `${why}: ${sport} sets won, side ${side}`).toBe(eng.perSide[side]!.line);
      expect(cells.filter((c) => c.kind === "set"), `${why}: volleyball keeps no per-set columns`).toHaveLength(0);
      checked++;
    } else {
      const closed = eng.detail.sets.filter((s) => s.closed);
      const shown = cells.filter((c) => c.kind === "set");
      expect(shown.map((c) => c.value), `${why}: ${sport} finished columns, side ${side}`).toEqual(closed.map((s) => String(side === 0 ? s.home : s.away)));
      closed.forEach((s, i) => {
        expect(shown[i]!.won, `${why}: column ${i} won flag, side ${side}`).toBe(side === 0 ? s.home > s.away : s.away > s.home);
        checked++;
      });
      checked++;
    }
    if (sport === "tennis") {
      if (eng.detail.gameKind === "matchTiebreak") expect(cellOf(cells, "live"), `${why}: a match tie-break has no games cell`).toBeUndefined();
      else {
        expect(cellOf(cells, "live")?.value, `${why}: tennis games in the set, side ${side}`).toBe(String(side === 0 ? eng.detail.games!.home : eng.detail.games!.away));
      }
      checked++;
    }
    expect(cellOf(cells, "points")?.value, `${why}: ${sport} live points, side ${side}`).toBe(enginePoints(rig, adWord)[side]);
    checked++;
  }
  // The serve: tennis's own `detail.serving`, the set-based sports' wire `serve` - the engine's declarations, side only.
  const served = sport === "tennis" ? eng.detail.serving : frame.live.serve?.side;
  expect(view.rows.map((r) => r.serving), `${why}: serve marker`).toEqual([served === "home", served === "away"]);
  checked++;
  return checked;
}

describe("the score box: every point of a played match equals the engine's own summary", () => {
  it("PREMISE: the sweep has the four set sports", () => {
    expect(SET_SPORTS).toEqual(["tennis", "badminton", "tabletennis", "volleyball"]);
  });

  for (const sport of SET_SPORTS) {
    it(`${sport}: after the empty ledger and after each of the played points, sets, the whole match`, () => {
      const rig = startedLedger(sport);
      let checked = expectBoxMatchesEngine(rig, sport, setFrame(rig), "empty");
      let steps = 1;
      const play = (script: string) => {
        for (const ch of script) {
          point(rig, ch === "H" ? 0 : 1);
          checked += expectBoxMatchesEngine(rig, sport, setFrame(rig), `after ${steps} points`);
          steps++;
        }
      };
      // Mixed points first (deuce-free), a whole set each way, more mixed points, then the match.
      play("HAHHAAH");
      play(setScript(rig, 0));
      play("AAHAH");
      play(setScript(rig, 1));
      const need = Math.ceil((rig.cfg as { bestOf: number }).bestOf / 2);
      let guard = 0;
      while (!engineDecided(rig) && guard++ < need * 2) play(setScript(rig, 0));
      console.log(`${sport}: ${steps} frames, ${checked} facts checked against the engine`);
      expect(steps, `${sport}: points played`).toBeGreaterThan(40);
      expect(checked, `${sport}: facts checked`).toBeGreaterThan(steps * 3);
    });
  }
});

const engineDecided = (rig: LedgerRig): boolean => {
  const eng = engineOf(rig);
  const need = Math.ceil((rig.cfg as { bestOf: number }).bestOf / 2);
  return eng.perSide.some((p) => Number(p.line) >= need);
};

describe("tennis: the game, the tie-break and the match tie-break (pinned values)", () => {
  it("40-0 reads 40 / 0; deuce reads 40 / 40; advantage reads the reader's word on the right side, in every locale", () => {
    const rig = startedLedger("tennis");
    points(rig, "HHH");
    let view = boxOf(setFrame(rig), "tennis");
    expect(view.rows.map((r) => cellOf(r.cells, "points")!.value)).toEqual(["40", "0"]);
    points(rig, "AAA");
    view = boxOf(setFrame(rig), "tennis");
    expect(view.rows.map((r) => cellOf(r.cells, "points")!.value), "deuce").toEqual(["40", "40"]);
    points(rig, "H");
    let checked = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const v = boxOf(setFrame(rig, { msg }), "tennis");
      const word = msg("matchCentre.level.advantage");
      expect(v.rows.map((r) => cellOf(r.cells, "points")!.value), `${locale}: Ad-40`).toEqual([word, "40"]);
      expect(cellOf(v.rows[0].cells, "points")!.advantage, `${locale}: the ad cell is flagged`).toBe(true);
      expect(cellOf(v.rows[1].cells, "points")!.advantage, `${locale}: the 40 cell is not`).toBeUndefined();
      checked++;
    }
    // The word is the locale's own, not English: es and nl write V (a value that differs from "Ad").
    expect(msgOf("es")("matchCentre.level.advantage")).not.toBe(en("matchCentre.level.advantage"));
    expect(checked).toBe(4);
  });

  it("a no-ad format reaches 40-40 and the box never says the advantage word, over a long deuce", () => {
    const rig = startedLedger("tennis", { variant: "doubles-noad-mtb10" });
    const adWords = LOCALES.map((l) => msgOf(l)("matchCentre.level.advantage"));
    points(rig, "HHHAAA");
    let checked = 0;
    for (const ch of "HAAHHAHA") {
      // The engine's own game line must itself never read Ad here (the premise the box relies on), and the box shows exactly its halves.
      const game = engineOf(rig).detail.game ?? "";
      if (!engineOf(rig).detail.sets.some((s) => s.closed)) expect(game, "premise: no Ad in a no-ad game").not.toMatch(/Ad/);
      const view = boxOf(setFrame(rig), "tennis");
      for (const row of view.rows) for (const cell of row.cells) expect(adWords, `no ad word in ${cell.kind}`).not.toContain(cell.value);
      checked++;
      point(rig, ch === "H" ? 0 : 1);
    }
    expect(checked).toBe(8);
  });

  it("at six games all: the games cell reads 6 / 6, the tab shows, the points are the tie-break's own; the tab words are the locale's", () => {
    const rig = startedLedger("tennis");
    for (const s of [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1] as const) points(rig, s === 0 ? "HHHH" : "AAAA");
    expect(engineOf(rig).detail.gameKind, "premise: the engine is in a tie-break").toBe("tiebreak");
    points(rig, "HHAH");
    let checked = 0;
    for (const locale of LOCALES) {
      const msg = msgOf(locale);
      const frame = setFrame(rig, { msg });
      const view = boxOf(frame, "tennis");
      expect(view.tiebreak, `${locale}: tie-break flagged`).toBe(true);
      expect(view.rows.map((r) => cellOf(r.cells, "live")!.value), `${locale}: games 6-6`).toEqual(["6", "6"]);
      expect(view.rows.map((r) => cellOf(r.cells, "points")!.value), `${locale}: tie-break points`).toEqual(["3", "1"]);
      const html = draw(frame, "tennis");
      // The tab: once, on the FIRST row's cell, the locale's words one per line.
      expect(html.match(/data-testid="st-tiebreak"/g), `${locale}: one tab`).toHaveLength(1);
      for (const word of msg("overlay.box.tiebreak").split(" ")) expect(html, `${locale}: tab word ${word}`).toContain(`<span class="st-tab-w">${word}</span>`);
      checked++;
    }
    expect(checked).toBe(4);
    // The words differ by locale (a value that differs from English, so a literal would be caught).
    expect(new Set(LOCALES.map((l) => msgOf(l)("overlay.box.tiebreak"))).size).toBeGreaterThan(2);
  });

  it("a match tie-break has no games cell and still shows the tab; its points fill the live cell", () => {
    const rig = startedLedger("tennis", { variant: "doubles-noad-mtb10" });
    winSet(rig, 0);
    winSet(rig, 1);
    points(rig, "HHAH");
    expect(engineOf(rig).detail.gameKind, "premise").toBe("matchTiebreak");
    const frame = setFrame(rig);
    const view = boxOf(frame, "tennis");
    expect(view.tiebreak).toBe(true);
    expect(view.rows.map((r) => r.cells.map((c) => c.kind))).toEqual([["won", "set", "set", "points"], ["won", "set", "set", "points"]]);
    expect(view.rows.map((r) => cellOf(r.cells, "points")!.value)).toEqual(["3", "1"]);
    expect(draw(frame, "tennis")).toContain('data-testid="st-tiebreak"');
  });

  it("the serve marker follows the engine: home serves the first game, away the second; a won game moves it", () => {
    const rig = startedLedger("tennis");
    const marked = (): number[] => boxOf(setFrame(rig), "tennis").rows.flatMap((r, i) => (r.serving ? [i] : []));
    expect(marked(), "first game: home").toEqual([0]);
    points(rig, "HHHH");
    expect(engineOf(rig).detail.serving, "premise").toBe("away");
    expect(marked(), "second game: away").toEqual([1]);
    const html = draw(setFrame(rig), "tennis");
    // One ball, in the serving row's marker cell only.
    expect(html.match(/<svg/g)?.length, "one marker svg").toBe(1);
    expect(html.indexOf('data-testid="st-sv-1"')).toBeLessThan(html.indexOf("<svg"));
  });
});

describe("the set sports: sets won, the open set's points, the serve", () => {
  it("volleyball shows sets won in its own cell and the open set's points beside it", () => {
    const rig = startedLedger("volleyball");
    winSet(rig, 0);
    winSet(rig, 1);
    winSet(rig, 0);
    points(rig, "HHA");
    const view = boxOf(setFrame(rig), "volleyball");
    expect(view.rows.map((r) => r.cells.map((c) => [c.kind, c.value]))).toEqual([
      [["won", "2"], ["points", "2"]],
      [["won", "1"], ["points", "1"]],
    ]);
  });

  it("badminton and table tennis show each finished game as a column, winner bright and loser dim", () => {
    for (const sport of ["badminton", "tabletennis"] as const) {
      const rig = startedLedger(sport);
      winSet(rig, 0);
      winSet(rig, 1);
      const view = boxOf(setFrame(rig), sport);
      const [h, a] = view.rows.map((r) => r.cells.filter((c) => c.kind === "set"));
      expect(h!.map((c) => c.won), `${sport}: home won the first game only`).toEqual([true, false]);
      expect(a!.map((c) => c.won), `${sport}: away won the second only`).toEqual([false, true]);
    }
  });

  it("the serve marker names the SIDE only: no player's name reaches the box, in a pair or a single", () => {
    let checked = 0;
    let named_ = 0;
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      points(rig, "HAH");
      const frame = setFrame(rig);
      const html = draw(frame, sport);
      expect(html, `${sport}: a serve marker is drawn`).toContain("<svg");
      for (const name of ["Nkechi", "Okonkwo", "Ashdown", "Varga", "Penn"]) expect(html, `${sport}: ${name} stays off the box`).not.toContain(name);
      // The wire's `serve` MAY carry the serving person's name (`serve.name`, R36: never drawn). Hand it one, and the markup must not move
      // by a character: the design reads the side and nothing else. (The default line-ups name nobody; the shape is the producer's own.)
      const side = sport === "tennis" ? engineOf(rig).detail.serving! : frame.live.serve!.side;
      const named = { ...frame, live: { ...frame.live, serve: { side, name: "Nkechi Okonkwo" } } } as OverlayFrame;
      expect(draw(named, sport), `${sport}: a named server draws the SAME box`).toBe(html);
      expect(draw(named, sport)).not.toContain("Okonkwo");
      named_++;
      checked++;
    }
    expect(checked).toBe(4);
    expect(named_, "every sport was handed a named server").toBe(4);
  });
});

describe("the empty ledger, ended and void matches, the sequence", () => {
  it("empty (started, no point): two rows, zero figures, no tab, no tick; tennis's first server is the engine's", () => {
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      const frame = setFrame(rig);
      const html = draw(frame, sport);
      expect(html, `${sport}: both rows`).toContain('data-testid="ovl-side-home"');
      expect(html).toContain('data-testid="ovl-side-away"');
      expect(html.match(/data-testid="st-tiebreak"/g) ?? [], `${sport}: no tab`).toHaveLength(0);
      expect(html.match(/data-testid="st-tick"/g) ?? [], `${sport}: no tick`).toHaveLength(0);
      const view = boxOf(frame, sport);
      for (const row of view.rows) for (const cell of row.cells) if (cell.kind !== "won") expect(cell.value, `${sport}: ${cell.kind} is 0`).toBe("0");
      // R59 b: with no point played the wire says so (`scoringStarted: false`), and the header is NOT STARTED (no start label on an in-play frame) ...
      expect(view.head, `${sport}: before the first point`).toBe(en("overlay.header.notStarted"));
      // ... and the FIRST point turns it into the set or game the match is in (the flag is the wire's, never a guess).
      point(rig, 0);
      const begun = setFrame(rig);
      expect(begun.live.scoringStarted, `${sport}: premise - the wire says play began`).toBe(true);
      expect(boxOf(begun, sport).head, `${sport}: the header says which set or game`).toBe(en(sport === "tabletennis" || sport === "badminton" ? "overlay.header.game" : "overlay.header.set", { n: 1 }));
    }
  });

  it("a decided match: a tick on the winner's row only, no live cells, no serve marker, the result in the header", () => {
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      winMatch(rig, 1);
      const frame = setFrame(rig, { status: "finalized" });
      expect(frame.model.decided, `${sport}: premise, the model reads it decided`).toBe(true);
      const view = boxOf(frame, sport);
      expect(view.rows.map((r) => r.winner), `${sport}: the winner`).toEqual([false, true]);
      expect(view.rows.flatMap((r) => r.cells.filter((c) => c.kind === "points" || c.kind === "live")), `${sport}: no live cells`).toHaveLength(0);
      expect(view.rows.map((r) => r.serving), `${sport}: nobody serves`).toEqual([false, false]);
      expect(view.head, `${sport}: the model's result`).toBe(frame.model.header.period);
      const html = draw(frame, sport);
      expect(html.match(/data-testid="st-tick"/g), `${sport}: one tick`).toHaveLength(1);
    }
  });

  it("a void match (abandoned mid-set): no tick, the open set stays as a column neither side is credited with", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      winSet(rig, 0);
      points(rig, "HAH");
      const frame = setFrame(rig, { status: "cancelled" });
      expect(frame.model.voided, `${sport}: premise, the model reads it void`).toBe(true);
      const view = boxOf(frame, sport);
      expect(view.rows.map((r) => r.winner), `${sport}: no winner`).toEqual([false, false]);
      expect(view.head, `${sport}: the status word, never blank`).toBe(frame.model.header.context);
      expect(view.head).not.toBe("");
      if (sport !== "volleyball") {
        const open = view.rows.map((r) => r.cells.filter((c) => c.kind === "set").at(-1)!);
        expect(open.every((c) => c.open === true), `${sport}: the open set is marked stopped`).toBe(true);
      }
      expect(draw(frame, sport)).not.toContain('data-testid="st-tick"');
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("scheduled (before the start): zeros, no marker, the model's scheduled label or nothing", () => {
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      const frame = setFrame(rig, { status: "scheduled" });
      const view = boxOf(frame, sport);
      expect(view.rows.map((r) => r.serving), `${sport}`).toEqual([false, false]);
      // Before the start the live cells still show, at zero (a box with no cells would read as a broken one).
      for (const row of view.rows) expect(cellOf(row.cells, "points")?.value, `${sport}: points at zero`).toBe("0");
      expect(view.head).toBe(frame.model.header.context === "" ? (frame.model.header.period ?? null) : frame.model.header.context);
    }
  });

  it("the header timer: the match elapsed after the period while in play; no timer, no separator without one; none once decided", () => {
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      points(rig, "HA");
      const withTimer = boxOf(setFrame(rig, { matchElapsed: "24:12" }), sport).head!;
      expect(withTimer, `${sport}`).toMatch(/ · 24:12$/);
      const without = boxOf(setFrame(rig, { matchElapsed: null }), sport).head!;
      expect(without, `${sport}: no dangling separator`).not.toContain("·");
      expect(withTimer.startsWith(without), `${sport}: the period leads`).toBe(true);
      const done = startedLedger(sport);
      winMatch(done, 0);
      const ended = boxOf(setFrame(done, { status: "finalized", matchElapsed: "1:30:00" }), sport).head!;
      expect(ended, `${sport}: decided shows no timer`).not.toContain("1:30:00");
    }
  });

  it("after a void: the box returns to exactly what it showed before the voided point (second call, undo)", () => {
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      points(rig, "HAH");
      const before = JSON.stringify(boxOf(setFrame(rig), sport));
      const last = point(rig, 0);
      expect(JSON.stringify(boxOf(setFrame(rig), sport)), `${sport}: the point moved the box`).not.toBe(before);
      rig.voidOf(last);
      expect(JSON.stringify(boxOf(setFrame(rig), sport)), `${sport}: voided -> as before`).toBe(before);
    }
  });

  it("another sport, same frame shape: a frame is drawn by ITS sport's design (the box keeps the sport's columns)", () => {
    const tennis = startedLedger("tennis");
    const vb = startedLedger("volleyball");
    expect(boxOf(setFrame(tennis), "tennis").rows[0].cells.map((c) => c.kind)).toEqual(["won", "live", "points"]);
    expect(boxOf(setFrame(vb), "volleyball").rows[0].cells.map((c) => c.kind)).toEqual(["won", "points"]);
  });
});

describe("the orange cell (no header strip): its lines are the model's words laid over the two rows", () => {
  /** The cell's markup: the testid and class of every cell that carries a line, with its text. */
  const headCells = (html: string): { id: string; cls: string; text: string }[] =>
    [...html.matchAll(/<span data-testid="(st-head(?:-2)?)" class="([^"]*)"[^>]*>([^<]*)<\/span>/g)].map((m) => ({ id: m[1]!, cls: m[2]!, text: m[3]! }));

  it("in play: the unit on the first row, the timer on the second; no timer, the unit alone, centred over both rows", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      points(rig, "HA");
      const timed = setFrame(rig, { matchElapsed: "24:12" });
      const unit = timed.model.header.period!;
      expect(headLinesOf(timed), `${sport}`).toEqual([unit, "24:12"]);
      expect(headCells(draw(timed, sport)), `${sport}: two cells, the second row's marked`).toEqual([
        { id: "st-head", cls: "st-head", text: unit },
        { id: "st-head-2", cls: "st-head st-head--second", text: "24:12" },
      ]);
      const alone = setFrame(rig, { matchElapsed: null });
      expect(headLinesOf(alone), `${sport}: no timer`).toEqual([unit, null]);
      expect(headCells(draw(alone, sport)), `${sport}: one cell over both rows`).toEqual([{ id: "st-head", cls: "st-head st-head--tall", text: unit }]);
      checked++;
    }
    expect(checked).toBe(SET_SPORTS.length);
  });

  it("before the start: the scheduled time over NOT STARTED, or NOT STARTED alone when the page has no label", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      const frame = setFrame(rig);
      expect(frame.live.scoringStarted, "premise: no point played").toBe(false);
      expect(headLinesOf(frame), `${sport}: no start label on an in-play frame`).toEqual([en("overlay.header.notStarted"), null]);
      checked++;
    }
    expect(checked).toBe(SET_SPORTS.length);
  });

  it("decided: the result sentence, whole - one row when it is short, both rows halved (no word lost, none cut) when it is long", () => {
    let checked = 0;
    let split = 0;
    let single = 0;
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      winMatch(rig, 0);
      for (const outcome of [
        { kind: "win", winner: HOME },
        { kind: "award", winner: HOME, loser: AWAY, reason: "walkover" },
      ]) {
        const frame = setFrame(rig, { status: "finalized", outcome });
        const sentence = frame.model.header.period!;
        const lines = headLinesOf(frame)!;
        expect(lines.filter((l): l is string => l !== null).join(" "), `${sport}: every word kept`).toBe(sentence.replace(/\s+/g, " "));
        const cells = headCells(draw(frame, sport));
        if (Array.from(sentence).length > HEAD_LINE_MAX_CHARS) {
          expect(lines[1], `${sport}: "${sentence}" is split`).not.toBeNull();
          expect(cells.map((c) => c.id), `${sport}`).toEqual(["st-head", "st-head-2"]);
          split++;
        } else {
          expect(lines[1], `${sport}: "${sentence}" is one row`).toBeNull();
          expect(cells.map((c) => c.cls), `${sport}`).toEqual(["st-head st-head--tall"]);
          single++;
        }
        checked++;
      }
    }
    expect(checked, "anti-vacuity").toBe(SET_SPORTS.length * 2);
    expect(split, "anti-vacuity: a sentence long enough to split was drawn").toBeGreaterThan(0);
    expect(single, "anti-vacuity: a sentence short enough for one row was drawn").toBeGreaterThan(0);
  });

  it("evenLines: at the boundary (14 stays one row, 15 splits), a sentence with no space is never cut, the halves are the whole text and most nearly even", () => {
    const fourteen = "abcdefg hijklm"; // 14 code points
    expect(Array.from(fourteen).length, "premise").toBe(HEAD_LINE_MAX_CHARS);
    expect(evenLines(fourteen), "at the cap").toEqual([fourteen, null]);
    expect(evenLines("abcdefg hijklmn"), "one past the cap").toEqual(["abcdefg", "hijklmn"]);
    expect(evenLines("a".repeat(30)), "no space to split at: kept whole").toEqual(["a".repeat(30), null]);
    // The split is the space that leaves the halves nearest even in width (capitals and digits read wider, a dash wider still): the first space for 5 / 8 / 2, the second for 2 / 6 / 6.
    expect(evenLines("abcde fghijklm no"), "first space").toEqual(["abcde", "fghijklm no"]);
    expect(evenLines("ab cdefgh ijklmn"), "second space").toEqual(["ab cdefgh", "ijklmn"]);
    // Code points, not UTF-16 units: 7 astral characters are 7, not 14, so this stays on one row.
    expect(evenLines("\u{1d4d0}".repeat(7)), "astral code points count once").toEqual(["\u{1d4d0}".repeat(7), null]);
    let checked = 0;
    for (const text of ["no se present\u00f3 \u2014 victoria por incomparecencia", "ne s'est pas pr\u00e9sent\u00e9 \u2014 victoire par forfait", "wins by walkover after a disqualification"]) {
      const [a, b] = evenLines(text);
      expect(b, `"${text}" is split`).not.toBeNull();
      expect(`${a} ${b}`, `"${text}": the halves are the whole sentence`).toBe(text);
      checked++;
    }
    expect(checked).toBe(3);
  });
});

describe("privacy (R37 / R22 / R49 / R51): the box draws the side's DISPLAYED name when it is at most 12 characters, else its code - never the stored full name", () => {
  const NAMED = "Nkechi Okonkwo";
  it("a person (initial + surname), a masked youth (as the policy made it), a pair too long to stand whole (its code), a long-named person (its code) and a number-only name", () => {
    const cases: { what: string; sides: typeof SIDES; label: string; absent: string[] }[] = [
      { what: "person", sides: [{ id: HOME, name: NAMED, kind: "person", masked: false, short: "OKONKWO" }, SIDES[1]], label: "N. OKONKWO", absent: ["Nkechi", "NKECHI"] },
      { what: "masked youth", sides: [{ id: HOME, name: "Arun K.", kind: "person", masked: true, short: "ARUN K." }, SIDES[1]], label: "ARUN K.", absent: [] },
      { what: "pair", sides: [{ id: HOME, name: `${NAMED} / Tom Ashdown`, kind: "pair", masked: false, short: "O/A" }, SIDES[1]], label: "O/A", absent: ["Nkechi", "NKECHI", "Tom", "TOM", "OKONKWO", "ASHDOWN"] },
      { what: "long person", sides: [{ id: HOME, name: "Alexandra Kowalczyk-Fitzgerald", kind: "person", masked: false, short: "KOWA" }, SIDES[1]], label: "KOWA", absent: ["Alexandra", "ALEXANDRA", "KOWALCZYK"] },
      { what: "number-only", sides: [{ id: HOME, name: "1234", kind: "person", masked: false }, SIDES[1]], label: "1234", absent: [] },
    ];
    let checked = 0;
    for (const c of cases) {
      for (const sport of SET_SPORTS) {
        const rig = startedLedger(sport);
        points(rig, "HA");
        const frame = setFrame(rig, { sides: c.sides });
        const html = draw(frame, sport);
        const label = boxOf(frame, sport).rows[0].label;
        expect(label, `${c.what}/${sport}: the label (expected from the owner's 12-character rule, R22 and R49)`).toBe(c.label);
        expect(Array.from(label).length, `${c.what}/${sport}: at most 12 characters`).toBeLessThanOrEqual(12);
        expect(html, `${c.what}/${sport}: the label is what the row's cell reads`).toContain(`>${c.label}</span>`);
        for (const part of c.absent) expect(html, `${c.what}/${sport}: ${part} stays off`).not.toContain(part);
        checked++;
      }
    }
    expect(checked).toBe(5 * SET_SPORTS.length);
  });

  it("a team reads its whole name up to 12 characters and its code from the 13th, on every sport; two equal names both read their codes (C16)", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      points(rig, "HA");
      const label = (home: string, away: string, homeShort: string, awayShort: string): [string, string] => {
        const frame = setFrame(rig, { sides: [{ id: HOME, name: home, kind: "team", masked: false, short: homeShort }, { id: AWAY, name: away, kind: "team", masked: false, short: awayShort }] });
        const view = boxOf(frame, sport);
        return [view.rows[0].label, view.rows[1].label];
      };
      expect(label("Riverside FC", "Harbour Hawks", "RIV", "HAR"), `${sport}: 12 whole, 13 the code`).toEqual(["RIVERSIDE FC", "HAR"]);
      expect(label("Eagles", "EAGLES", "EA1", "EA2"), `${sport}: C16`).toEqual(["EA1", "EA2"]);
      checked++;
    }
    expect(checked).toBe(SET_SPORTS.length);
  });
});

describe("volleyball's kit-colour bar: the side's own colour, side by side (the pad's kit colours carry to air)", () => {
  /** The inline `style` of the element carrying `id`, or null for none (an absent attribute: the stylesheet's lime stands). */
  const styleOf = (html: string, id: string): string | null => new RegExp(`data-testid="${id}"[^>]*?\\sstyle="([^"]*)"|style="([^"]*)"[^>]*data-testid="${id}"`).exec(html)?.slice(1).find((m) => m !== undefined) ?? null;
  const RED = "#d7263d";
  const TEAL = "#1b998b";

  it("each side's bar carries ITS colour (the model's `sides[].colour`), distinct per side so a swap or a shared colour reds", () => {
    const rig = startedLedger("volleyball");
    points(rig, "HA");
    const frame = setFrame(rig, { sides: [{ ...SIDES[0], colour: RED }, { ...SIDES[1], colour: TEAL }] });
    expect([frame.model.sides[0].colour, frame.model.sides[1].colour], "premise: the model carries the kit colours, home then away").toEqual([RED, TEAL]);
    expect(boxOf(frame, "volleyball").rows.map((r) => r.colour)).toEqual([RED, TEAL]);
    const html = draw(frame, "volleyball");
    expect(styleOf(html, "st-bar-0")).toBe(`background:${RED}`);
    expect(styleOf(html, "st-bar-1")).toBe(`background:${TEAL}`);
  });

  it("a side with no colour draws NO inline style (the sheet's house lime stands), and the other keeps its own", () => {
    const rig = startedLedger("volleyball");
    points(rig, "HA");
    const home = setFrame(rig, { sides: [{ ...SIDES[0], colour: RED }, SIDES[1]] });
    expect(home.model.sides[1].colour, "premise: the model carries none for away").toBeUndefined();
    const html = draw(home, "volleyball");
    expect(styleOf(html, "st-bar-0")).toBe(`background:${RED}`);
    expect(styleOf(html, "st-bar-1"), "no colour -> no style attribute").toBeNull();
    const away = draw(setFrame(rig, { sides: [SIDES[0], { ...SIDES[1], colour: TEAL }] }), "volleyball");
    expect(styleOf(away, "st-bar-0")).toBeNull();
    expect(styleOf(away, "st-bar-1")).toBe(`background:${TEAL}`);
    // The fallback is the sheet's, not a missing colour: the bar's own rule paints the house lime.
    expect(valueOf(".st-bar", "background"), "the stylesheet's fallback").toBe("#9ae600");
  });

  it("only volleyball draws a bar: the other set sports carry no kit-colour element even when their sides have colours", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const rig = startedLedger(sport);
      points(rig, "HA");
      const html = draw(setFrame(rig, { sides: [{ ...SIDES[0], colour: RED }, { ...SIDES[1], colour: TEAL }] }), sport);
      expect(html.includes('data-testid="st-bar-0"'), `${sport}: bar`).toBe(sport === "volleyball");
      expect(html.includes(RED), `${sport}: the colour is drawn only as volleyball's bar`).toBe(sport === "volleyball");
      checked++;
    }
    expect(checked).toBe(4);
  });
});
