// Per-sport overlay group 3 H11 - the "other" design's MATCH SCREENS (chess = `boardgame`, carrom, generic): Starting soon, Result, Stream ended (decided, undecided,
// abandoned) and - on the compositor only - Reconnecting, through each sport's REAL design (`designFor`, never a stand-in) over frames built from REAL ledgers
// (`_scene-rigs.ts`: the module's own schema and the write path's gate, then the loader's own assembly). The card the core NAMES per host is the real core's
// (`OverlayStage`, driven below); here the design draws what it was handed.
//
// Expected values come from the ENGINE (`rig.summary()` lines and detail, the fold's outcome), the catalogue's key, the dictionary's own words and `bugLabelsOf` /
// `sideName` (the one name rule) - never from what the design draws. Every sweep reports its count, and zero checked is a failure. The first-paint render is the
// server's (`renderToStaticMarkup`): the Result ladder's MEASURED rungs are a browser fact (no layout in node) and are proved by the gallery's check 4c and the captures;
// here the markup proves the headline box, its probe and its first rung are drawn.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CHESS_METHOD_KEYS } from "@/lib/overlay-moments";
import { chessFactsOf, carromFactsOf } from "@/lib/overlay-board-facts";
import { overlayStartLabel } from "@/lib/overlay-model";
import { CARD_CLEARANCE_PX, CARD_INSET, cardRegionBeside, cardRegionFor } from "../../../canvas-geometry";
import { momentsFireIn } from "../../../overlay-scenes";
import { designFor } from "../../index";
import { bugLabelsOf, sideName } from "../../shared/names";
import { dictOf } from "../../clock-goal/__tests__/_group1-frames";
import { englishRunsIn, forbiddenIn } from "../../clock-goal/__tests__/_english-runs";
import type { OverlayFrame } from "../../types";
import { resultViewOf } from "../scene-view";
import { AWAY, HOME, LOCALES, carromTossFrame, setFrame, type FrameOpts } from "./_other-frames";
import {
  CATALOGUE, carromDrawn, carromNoQueens, carromThreeGames, carromWon, chessDrawn, chessRig, chessTiebreakWon, chessWithdrawn,
  chessWon, genericScoreDrawn, genericSettled, genericWinLossDrawn, genericWon,
} from "./_scene-rigs";
import type { LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import {
  ABANDONED, AT, DECIDED, DESIGN, ENDED, FINAL, META, PERSONS, RECONNECTING, RESULT, SCHEDULED, SPORTS, STARTING, TEAMS, decidedFrame, frameOfRig, sidesOf, startingFrame, withScene,
} from "./_scene-frames";

const HERE = dirname(fileURLToPath(import.meta.url));
const CSS = readFileSync(join(HERE, "../other.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

const decode = (s: string): string => s.replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(designFor(frame.sportKey).Component, { frame }));
/** The match card's own markup: the design draws it FIRST, then the box (`ot-stack`), so the card is what comes before the box - the box's own text ("W" in a win_loss row, a pawn's path data) is not the card's. */
const cardOf = (html: string): string => {
  const from = html.indexOf('data-testid="ot-sc"');
  const to = html.indexOf('class="ot-stack"');
  if (from < 0 || to < from) throw new Error("premise: the card is drawn before the box");
  return html.slice(from, to);
};
/** The card's visible text: its tags gone. */
const cardText = (html: string): string => decode(cardOf(html).replace(/<[^>]*>/g, " "));
const countOf = (html: string, id: string): number => (html.match(new RegExp(`data-testid="${id}"`, "g")) ?? []).length;
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => decode(m[2]!.replace(/<[^>]*>/g, "")));
const attrOf = (html: string, id: string, attr: string): string[] =>
  [...html.matchAll(new RegExp(`<[^>]*data-testid="${id}"[^>]*>`, "g"))].map((m) => new RegExp(`${attr}="([^"]*)"`).exec(m[0])?.[1] ?? "");

describe("the match tag stands down while a scene's card is up (the card names the same two sides and the stage)", () => {
  const TAG = { text: "HARBOUR CARROM CUP", visible: true } as const;
  it("a visible tag is drawn with no card named and absent under every card the core can name, per sport (counted)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const decided = decidedFrame(sport);
      const none = draw(withScene(decided, { scene: null, card: null }, { matchTag: TAG }));
      expect(countOf(none, "ovl-match-tag"), `${sport}: no card named, the tag is drawn`).toBe(1);
      for (const [name, scene] of [["result", RESULT], ["final", FINAL], ["ended", ENDED]] as const) {
        const html = draw(withScene(decided, scene, { matchTag: TAG }));
        expect(countOf(html, "ovl-match-tag"), `${sport}/${name}: a card is up, the tag stands down`).toBe(0);
        expect(countOf(html, "ot-sc"), `${sport}/${name}: premise, the card is drawn`).toBe(1);
        checked++;
      }
    }
    expect(checked).toBe(SPORTS.length * 3);
  });
});

describe("every sport draws ONE card, alone on its own plate (R20, R53)", () => {
  it("each scene card x sport: exactly one region, one plate carrying data-cover=card and the sport's own key, none of the legacy slate's markup; no card named, nothing drawn", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const decided = decidedFrame(sport);
      const starting = startingFrame(sport);
      const cases: [string, OverlayFrame, string][] = [
        ["upcoming", withScene(starting, STARTING), "upcoming"],
        ["result", withScene(decided, RESULT), "result"],
        ["final", withScene(decided, FINAL), "result"],
        ["ended", withScene(frameOfRig(sport, ABANDONED[sport](), "in_play"), ENDED), "ended"],
        ["reconnecting", withScene(frameOfRig(sport, SCHEDULED[sport](), "in_play"), RECONNECTING), "reconnecting"],
      ];
      for (const [name, frame, card] of cases) {
        const html = draw(frame);
        expect(countOf(html, "ot-sc"), `${sport}/${name}: one region`).toBe(1);
        expect(countOf(html, "ot-sc-card"), `${sport}/${name}: one plate`).toBe(1);
        expect(attrOf(html, "ot-sc-card", "data-cover"), `${sport}/${name}: the plate is the cover`).toEqual(["card"]);
        expect(attrOf(html, "ot-sc", "data-scene-card"), `${sport}/${name}: its card`).toEqual([card]);
        expect(attrOf(html, "ot-sc", "data-sport"), `${sport}/${name}: its sport`).toEqual([sport]);
        expect(html, `${sport}/${name}: the legacy slate is gone`).not.toContain("ovl-slate");
        checked++;
      }
      const none = draw(withScene(decided, { scene: null, card: null }));
      expect(countOf(none, "ot-sc"), `${sport}: no card named, no card drawn`).toBe(0);
      expect(none, `${sport}: the box is still drawn`).toContain('data-testid="ot-box"');
      checked++;
    }
    expect(checked, "cards drawn").toBe(SPORTS.length * 6);
  });
});

describe("Starting soon", () => {
  it("the stage pill, the fact beside it, the two sides as their box labels over their names, the countdown from the page's start (and the page's own start label)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const frame = withScene(startingFrame(sport), STARTING);
      const html = draw(frame);
      const labels = bugLabelsOf(frame.model.sides);
      expect(textsOf(html, "ot-sc-pill"), sport).toEqual([`${META.competition} · ${META.stage}`]);
      expect(textsOf(html, "ot-sc-code"), `${sport}: the box labels, never retyped (R49 / R51)`).toEqual(labels);
      expect(textsOf(html, "ot-sc-name"), `${sport}: the names, R37`).toEqual(frame.model.sides.map((s) => sideName(s)));
      expect(countOf(html, "cricket-scene-countdown"), `${sport}: the countdown`).toBe(1);
      expect(textsOf(html, "ot-sc-vs"), sport).toEqual([frame.msg("overlay.vs")]);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("the fact beside the pill is the sport's own: chess BOARD {n} · {control}, carrom BEST OF {n} · FIRST TO {m}; generic has none", () => {
    const chess = withScene(startingFrame("boardgame"), STARTING);
    const facts = chessFactsOf(chess.live.summary, chess.live.outcome);
    expect(facts.board, "premise: the pairing card names a board").toBe(3);
    expect(textsOf(draw(chess), "ot-sc-fact"), "chess").toEqual([`${chess.msg("overlay.moment.board", { n: 3 })} · ${chess.msg("overlay.chess.variant.rapid")} ${CATALOGUE.key}`]);
    const carrom = withScene(startingFrame("carrom"), STARTING);
    expect(carrom.live.carrom, "premise: the wire carries the module's cfg").toBeTruthy();
    expect(textsOf(draw(carrom), "ot-sc-fact"), "carrom").toEqual([carrom.msg("overlay.carrom.format", { bestOf: carrom.live.carrom!.bestOf, gameTo: carrom.live.carrom!.gameTo })]);
    expect(countOf(draw(withScene(startingFrame("generic"), STARTING)), "ot-sc-fact"), "generic").toBe(0);
  });

  it("no start time on the page: STARTING SOON, no countdown; a cancelled match says so; the page's own start label is drawn when it has one", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const base = frameOfRig(sport, SCHEDULED[sport](), "scheduled");
      const soon = draw(withScene(base, STARTING));
      expect(textsOf(soon, "ot-sc-headline"), `${sport}: no start time`).toEqual([base.msg("overlay.scene.startingSoon")]);
      expect(countOf(soon, "cricket-scene-countdown"), `${sport}: nothing to count down to`).toBe(0);
      const cancelled = draw(withScene({ ...base, live: { ...base.live, status: "cancelled" } }, STARTING));
      expect(textsOf(cancelled, "ot-sc-headline"), `${sport}: cancelled`).toEqual([base.msg("overlay.status.cancelled")]);
      const label = overlayStartLabel(new Date(AT).toISOString(), "en", "UTC");
      if (label === null) throw new Error("premise: the page names a start label for a real instant");
      const labelled = draw(withScene({ ...startingFrame(sport), model: { ...startingFrame(sport).model, header: { context: label } } }, STARTING));
      expect(textsOf(labelled, "ot-sc-sched"), `${sport}: the page's own label`).toEqual([base.msg("overlay.scene.scheduled", { time: label })]);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("the countdown is never negative: a start that has passed reads STARTING SHORTLY (the one countdown, cricket's), never a minus", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const base = startingFrame(sport);
      const past = withScene({ ...base, live: { ...base.live, scheduledAtMs: Date.now() - 3_600_000 } }, STARTING);
      const html = draw(past);
      // The server's first paint holds the reels, unseen; the browser's layout effect turns a passed start into the word.
      expect(cardText(html), sport).not.toMatch(/-\d/);
      expect(countOf(html, "cricket-scene-countdown"), sport).toBe(1);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});

describe("Result: the scoreline is the ENGINE's own line, the facts are the engine's", () => {
  it("chess decided each way: the title names both sides with the engine's lines, METHOD / WHITE / CONTROL below, the pill says RESULT", () => {
    let checked = 0;
    for (const winner of [HOME, AWAY] as const) {
      const rig = chessWon(winner, "resign");
      const frame = withScene(frameOfRig("boardgame", rig, "finalized"), RESULT);
      const lines = (rig.summary() as unknown as { perSide: { line: string }[] }).perSide.map((p) => p.line);
      const html = draw(frame);
      const labels = frame.model.sides.map((s) => sideName(s));
      expect(textsOf(html, "ot-sc-title"), `winner ${winner}`).toEqual([`${labels[0]} ${lines[0]} – ${lines[1]} ${labels[1]}`]);
      expect(textsOf(html, "ot-sc-pill"), `winner ${winner}: RESULT leads the pill`).toEqual([`${frame.msg("overlay.slate.pillResult")} · ${META.competition} · ${META.stage}`]);
      const method = (rig.summary() as unknown as { detail: { method: string } }).detail.method;
      const cells = Object.fromEntries(attrOf(html, "ot-sc-cell", "data-cell").map((id, i) => [id, textsOf(html, "ot-sc-cell-value")[i]!]));
      expect(cells.method, `winner ${winner}: METHOD is the engine's method in the dictionary's word`).toBe(frame.msg(CHESS_METHOD_KEYS[method]!));
      expect(cells.white, `winner ${winner}: WHITE`).toBe(sideName(frame.model.sides[0]));
      expect(cells.control, `winner ${winner}: CONTROL is a label, the catalogue's key`).toBe(`${frame.msg("overlay.chess.variant.rapid")} ${CATALOGUE.key}`);
      expect(textsOf(html, "ot-sc-cell-label"), `winner ${winner}: the labels are the dictionary's`).toEqual([
        frame.msg("overlay.result.method"), frame.msg("overlay.result.white"), frame.msg("overlay.result.control"),
      ]);
      expect(countOf(html, "ot-sc-flag"), "a decisive game has no draw flag").toBe(0);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("chess: a drawn game draws the DRAW flag and the engine's level lines; a tie-break's winner is the sentence line (the model's own, in the org's language) and no draw flag", () => {
    const drawn = withScene(frameOfRig("boardgame", chessDrawn(), "finalized"), RESULT);
    const htmlDrawn = draw(drawn);
    expect(textsOf(htmlDrawn, "ot-sc-flag"), "the flag is the dictionary's DRAW").toEqual([drawn.msg("overlay.moment.draw")]);
    const [a, b] = drawn.model.sides;
    expect(textsOf(htmlDrawn, "ot-sc-title")[0], "the engine's own level lines").toBe(`${sideName(a)} ${a.big} – ${b.big} ${sideName(b)}`);
    expect(a.big, "premise: the engine's line for a draw is not a win").not.toBe("1");
    let checked = 0;
    for (const rung of ["rapid", "blitz"] as const) {
      const tie = withScene(frameOfRig("boardgame", chessTiebreakWon(rung), "finalized"), RESULT);
      expect(chessFactsOf(tie.live.summary, tie.live.outcome).tiebreakDecided, `${rung}: premise - a tie-break decided it`).toBe(true);
      const html = draw(tie);
      expect(tie.model.result, `${rung}: premise - the model carries the sentence`).toBeTruthy();
      expect(textsOf(html, "ot-sc-sentence"), `${rung}: the model's sentence, never retyped`).toEqual([tie.model.result!]);
      expect(countOf(html, "ot-sc-flag"), `${rung}: a decided game is not a draw`).toBe(0);
      checked++;
    }
    expect(checked).toBe(2);
    expect(countOf(draw(withScene(frameOfRig("boardgame", chessWon(), "finalized"), RESULT)), "ot-sc-sentence"), "a plain win adds no sentence line").toBe(0);
  });

  it("a level game the ORGANISER settled: the engine's lines are level, so the model's own sentence is the line that names the winner (a Result never shows 5 - 5 and no one won); a plain win adds none", () => {
    const frame = withScene(frameOfRig("generic", genericSettled(), "finalized"), RESULT);
    const [a, b] = frame.model.sides;
    expect([a.big, b.big], "premise: the engine's recorded score is level").toEqual(["5", "5"]);
    expect(frame.live.outcome?.kind, "premise: it is a win, not a draw").toBe("win");
    expect(frame.model.result, "premise: the model names who won and how").toBeTruthy();
    const html = draw(frame);
    expect(textsOf(html, "ot-sc-sentence"), "the model's sentence, never retyped").toEqual([frame.model.result!]);
    expect(countOf(html, "ot-sc-flag"), "not a draw").toBe(0);
    expect(textsOf(html, "ot-sc-title")[0], "the scoreline is the engine's own level one").toBe(`${sideName(a)} 5 – 5 ${sideName(b)}`);
    expect(countOf(draw(withScene(frameOfRig("generic", genericWon("score"), "finalized"), RESULT)), "ot-sc-sentence"), "a win the figures show adds no sentence line").toBe(0);
  });

  it("chess: a credited result (a withdrawal's award) names who won and why and NO figure, no facts", () => {
    const frame = withScene(frameOfRig("boardgame", chessWithdrawn(), "finalized"), RESULT);
    expect(frame.model.decided, "premise").toBe(true);
    const html = draw(frame);
    expect(textsOf(html, "ot-sc-title"), "the model's own sentence").toEqual([frame.model.result!]);
    expect(countOf(html, "ot-sc-cells"), "an award is no game played: no facts").toBe(0);
    expect(countOf(html, "ot-sc-flag")).toBe(0);
  });

  it("carrom: the games each side WON as the scoreline, one cell per finished game in the engine's order, QUEENS from carromFactsOf only when one counted", () => {
    let checked = 0;
    for (const [name, rig] of [["2-0", carromWon()], ["2-1", carromThreeGames()]] as const) {
      const frame = withScene(frameOfRig("carrom", rig, "finalized"), RESULT);
      const html = draw(frame);
      const [a, b] = frame.model.sides;
      expect(textsOf(html, "ot-sc-title"), name).toEqual([`${sideName(a)} ${a.big} – ${b.big} ${sideName(b)}`]);
      const facts = carromFactsOf(frame.live.summary, frame.live);
      expect(facts.games.length, `${name}: premise - games finished`).toBeGreaterThan(1);
      const ids = attrOf(html, "ot-sc-cell", "data-cell");
      const values = textsOf(html, "ot-sc-cell-value");
      facts.games.forEach((g, i) => {
        expect(ids[i], `${name}: game ${i + 1}`).toBe(`game:${i + 1}`);
        expect(values[i], `${name}: game ${i + 1}`).toBe(`${g.home} – ${g.away}`);
      });
      expect(textsOf(html, "ot-sc-cell-label").slice(0, facts.games.length), name).toEqual(facts.games.map((_, i) => frame.msg("overlay.header.game", { n: i + 1 })));
      expect(facts.queens[0] + facts.queens[1], `${name}: premise - a queen counted`).toBeGreaterThan(0);
      expect(ids.at(-1), `${name}: QUEENS last`).toBe("queens");
      expect(values.at(-1), `${name}: QUEENS from the facts`).toBe(`${facts.queens[0]} – ${facts.queens[1]}`);
      expect(textsOf(html, "ot-sc-cell-label").at(-1), name).toBe(frame.msg("overlay.result.queens"));
      checked++;
    }
    const none = withScene(frameOfRig("carrom", carromNoQueens(), "finalized"), RESULT);
    const facts = carromFactsOf(none.live.summary, none.live);
    expect(facts.queens, "premise: no queen counted").toEqual([0, 0]);
    expect(attrOf(draw(none), "ot-sc-cell", "data-cell"), "QUEENS draws nothing it has nothing to say about").toEqual(facts.games.map((_, i) => `game:${i + 1}`));
    checked++;
    expect(checked).toBe(3);
  });

  it("carrom: a drawn match flags DRAW beside its scoreline", () => {
    const frame = withScene(frameOfRig("carrom", carromDrawn(), "finalized"), RESULT);
    expect(frame.live.outcome?.kind, "premise: the engine drew it").toBe("draw");
    expect(textsOf(draw(frame), "ot-sc-flag")).toEqual([frame.msg("overlay.moment.draw")]);
  });

  it("generic: a score fixture draws the recorded score (12 - 9) and, drawn, the DRAW flag; a win_loss fixture's line is a letter, so the sentence ALONE (no figures, no empty cells)", () => {
    const score = withScene(frameOfRig("generic", genericWon("score"), "finalized"), RESULT);
    const [a, b] = score.model.sides;
    expect([a.big, b.big], "premise: the engine's recorded score").toEqual(["12", "9"]);
    expect(textsOf(draw(score), "ot-sc-title")).toEqual([`${sideName(a)} 12 – 9 ${sideName(b)}`]);
    expect(countOf(draw(score), "ot-sc-cells"), "generic has no facts to tabulate").toBe(0);
    const level = withScene(frameOfRig("generic", genericScoreDrawn(), "finalized"), RESULT);
    expect(textsOf(draw(level), "ot-sc-flag")).toEqual([level.msg("overlay.moment.draw")]);
    const wl = withScene(frameOfRig("generic", genericWon("win_loss"), "finalized"), RESULT);
    expect(wl.model.sides[0].big, "premise: a letter, not a figure").toBe("W");
    const html = draw(wl);
    expect(textsOf(html, "ot-sc-title"), "the sentence alone").toEqual([wl.model.result!]);
    expect(cardText(draw(wl)), "the card never prints the letter W").not.toMatch(/\bW\b/);
    expect(countOf(html, "ot-sc-cells")).toBe(0);
    expect(countOf(html, "ot-sc-flag")).toBe(0);
    // A win_loss draw: no figures either, and the word is the dictionary's, never a score.
    const wlDraw = withScene(frameOfRig("generic", genericWinLossDrawn(), "finalized"), RESULT);
    expect(wlDraw.live.outcome?.kind, "premise").toBe("draw");
    expect(textsOf(draw(wlDraw), "ot-sc-title")).toEqual([wlDraw.msg("overlay.moment.draw")]);
    expect(countOf(draw(wlDraw), "ot-sc-flag"), "the word is the title already: no second one").toBe(0);
  });

  it("the ladder's two rungs name each side as everywhere else: rung 1 the names (R22 / R37), rung 2 the box labels (R49 / R51: the whole name up to 12 characters, else its code) - the labels, not the bare codes", () => {
    let checked = 0;
    let labelNotCode = 0;
    for (const sport of SPORTS) {
      const frame = withScene(decidedFrame(sport), RESULT);
      const view = resultViewOf(frame);
      expect(view.headline.kind, `${sport}: premise - a scoreline`).toBe("score");
      if (view.headline.kind !== "score") continue;
      const [first, second] = view.headline.rungs;
      const [a, b] = frame.model.sides;
      expect([first.left, first.right], `${sport}: rung 1`).toEqual([sideName(a), sideName(b)]);
      expect([second.left, second.right], `${sport}: rung 2 is what the box draws`).toEqual(bugLabelsOf(frame.model.sides));
      if (bugLabelsOf(frame.model.sides).some((l, i) => l !== frame.model.sides[i]!.short)) labelNotCode++;
      checked++;
    }
    expect(checked, "every sport").toBe(SPORTS.length);
    expect(labelNotCode, "anti-vacuity: at least one sport whose label is NOT its bare code, so the rung can tell the two apart").toBeGreaterThan(0);
  });

  it("the headline box is the measured ladder's: first rung drawn, the probe inside it, the codes rung is what a long name falls to", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const frame = withScene(decidedFrame(sport), RESULT);
      const html = draw(frame);
      expect(attrOf(html, "ot-sc-headline", "data-result-rung"), `${sport}: rung 1 first`).toEqual(["1"]);
      expect(countOf(html, "ot-sc-probe"), `${sport}: the probe`).toBe(1);
      expect(attrOf(html, "ot-sc-headline", "data-result-ladder-settled"), `${sport}: a server render is never settled`).toEqual([""]);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});

describe("Stream ended: decided, undecided, abandoned", () => {
  it("decided: the Result's content under the Stream-ended scene - no RESULT in the pill, the same title and the same facts (chess, carrom, generic)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const decided = decidedFrame(sport);
      const result = draw(withScene(decided, RESULT));
      const final = draw(withScene(decided, FINAL));
      expect(textsOf(final, "ot-sc-pill"), `${sport}: no RESULT word`).toEqual([`${META.competition} · ${META.stage}`]);
      expect(textsOf(final, "ot-sc-title"), sport).toEqual(textsOf(result, "ot-sc-title"));
      expect(textsOf(final, "ot-sc-cell-value"), sport).toEqual(textsOf(result, "ot-sc-cell-value"));
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("undecided: the kicker, both sides with the engine's figures, MATCH NOT FINISHED - and no winner, no tick", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const frame = withScene(frameOfRig(sport, SCHEDULED[sport](), "in_play"), ENDED);
      expect(frame.model.decided, `${sport}: premise`).toBe(false);
      const html = draw(frame);
      expect(textsOf(html, "ot-sc-kicker"), sport).toEqual([frame.msg("overlay.scene.ended.title")]);
      expect(textsOf(html, "ot-sc-headline"), sport).toEqual([frame.msg("overlay.scene.matchNotFinished")]);
      expect(textsOf(html, "ot-sc-side-name"), `${sport}: R37 names`).toEqual(frame.model.sides.map((s) => sideName(s)));
      // The engine's own line, the sub beside it; the engine stating no figure ("" or the model's em dash) reads as the en dash the box's rows use.
      const figureOf = (s: (typeof frame.model.sides)[number]): string => {
        const line = s.sub === undefined ? s.big : `${s.big} ${s.sub}`;
        return line === "" || line === "—" ? "–" : line;
      };
      expect(textsOf(html, "ot-sc-figure"), `${sport}: the engine's own figure`).toEqual(frame.model.sides.map(figureOf));
      expect(attrOf(html, "ot-sc-side", "data-led"), `${sport}: nobody has won`).toEqual(["false", "false"]);
      expect(countOf(html, "ot-sc-flag"), sport).toBe(0);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("abandoned: the model's status word as the kicker, NO RESULT as the headline, both sides' figures; nothing declares a winner", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const frame = withScene(frameOfRig(sport, ABANDONED[sport](), "abandoned"), FINAL);
      expect(frame.model.decided, `${sport}: premise - an abandon names no verdict`).toBe(false);
      const html = draw(frame);
      const word = frame.model.header.context;
      expect(word, `${sport}: premise - the model has a status word`).not.toBe("");
      expect(textsOf(html, "ot-sc-kicker"), sport).toEqual([word]);
      expect(textsOf(html, "ot-sc-headline"), sport).toEqual([frame.msg("matchCentre.result.no_result")]);
      expect(countOf(html, "ot-sc-side"), sport).toBe(2);
      expect(attrOf(html, "ot-sc-side", "data-led"), sport).toEqual(["false", "false"]);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});

describe("Reconnecting (the compositor's card)", () => {
  it("who is playing, the lamp, and the one line naming what dropped - no score", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const frame = withScene(frameOfRig(sport, SCHEDULED[sport](), "in_play"), RECONNECTING);
      const html = draw(frame);
      const [a, b] = frame.model.sides;
      expect(textsOf(html, "ot-sc-pairing"), sport).toEqual([`${sideName(a).toUpperCase()} ${frame.msg("overlay.vs")} ${sideName(b).toUpperCase()}`]);
      expect(textsOf(html, "ot-sc-line"), sport).toEqual([frame.msg("overlay.scene.reconnecting.line")]);
      expect(countOf(html, "ot-sc-lamp"), sport).toBe(1);
      expect(countOf(html, "ot-sc-figure"), `${sport}: no score on a lost stream`).toBe(0);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});

describe("the carrom toss and the card never share the screen's one slot", () => {
  it("a toss moment on a frame with no card draws the toss and no card; the core stages no moment while a card is up (the scene table)", () => {
    const { frame } = carromTossFrame(0);
    const html = draw(frame);
    expect(countOf(html, "ot-sc"), "no card named: no card").toBe(0);
    expect(html).toContain('data-testid="ovl-toss-card"');
    expect(momentsFireIn("final"), "Final fires no moments: a card alone").toBe(false);
  });
});

describe("R59 riders (f) centred and top-aligned, (g) no title banner after Result and no next fixture, (h) names and codes as drawn", () => {
  const rule = (selector: string): string => {
    const m = new RegExp(`(?:^|\\})\\s*${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{([^}]*)\\}`).exec(CSS);
    if (m === null) throw new Error(`premise: no rule for ${selector}`);
    return m[1]!;
  };
  const declared = (body: string, prop: string): string | undefined => new RegExp(`(?:^|;|\\s)${prop}\\s*:\\s*([^;]+);`).exec(body)?.[1]?.trim();

  it("(f) every card stands in the core's card region, centred, at the region's top: the region's horizontal centre IS the canvas centre, the same top on every screen", () => {
    let checked = 0;
    const tops = new Set<number>();
    const centres = new Set<number>();
    for (const sport of SPORTS) {
      const design = DESIGN[sport];
      const region = cardRegionFor(design.sceneCardSafeArea)!;
      expect(region, `${sport}: a region exists`).not.toBeNull();
      // Starting soon / Reconnecting share the picture with the scene carousel's banner: the narrowed region, where it exists.
      const beside = cardRegionBeside(region, design.sponsorSlots.banner);
      for (const [name, box] of [["result / final / ended", region], ["starting / reconnecting (the carousel's banner beside it)", beside]] as const) {
        if (box === null) continue;
        tops.add(box.y);
        centres.add(box.x + box.width / 2);
        expect(box.x + box.width / 2, `${sport}/${name}: centred on the canvas`).toBe(960);
        expect(box.y, `${sport}/${name}: at the one card position`).toBe(CARD_INSET.top);
        checked++;
      }
      void CARD_CLEARANCE_PX;
    }
    expect(tops, "one top for every screen").toEqual(new Set([CARD_INSET.top]));
    expect(centres, "one centre for every screen").toEqual(new Set([960]));
    // The CSS stands the plate where the region says: horizontally centred, hung from the region's TOP (never vertically centred, which moves with the card's height).
    const region = rule(".ot-sc");
    expect(declared(region, "justify-content"), "horizontally centred").toBe("center");
    expect(declared(region, "align-items"), "top-aligned").toBe("flex-start");
    expect(declared(region, "left"), "the core's region").toBe("var(--ovl-card-x)");
    expect(declared(region, "top")).toBe("var(--ovl-card-y)");
    expect(declared(region, "width")).toBe("var(--ovl-card-w)");
    expect(declared(region, "height")).toBe("var(--ovl-card-h)");
    expect(checked, "region boxes checked").toBeGreaterThanOrEqual(SPORTS.length * 2);
  });

  it("R20: no scene card is a full-frame layer - the region and the plate are never `inset: 0`, the plate is the ONLY painted box and it is content-sized inside the region (<= its width)", () => {
    const cardRules = [...CSS.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => /\.ot-sc/.test(m[1]!));
    expect(cardRules.length, "premise: the card rules are in the sheet").toBeGreaterThan(5);
    for (const [, selector, body] of cardRules) expect(body, `${selector!.trim()}: no card rule fills the frame`).not.toMatch(/inset\s*:\s*0/);
    expect(rule(".ot-sc"), "the region paints nothing").not.toMatch(/background/);
    expect(declared(rule(".ot-sc-card"), "width"), "the plate is content-sized, bounded by the region").toMatch(/^min\(\d+px, 100%\)$/);
    expect(declared(rule(".ot-sc-card"), "background"), "the plate paints").toBeTruthy();
  });

  it("the card stands UNDER the box and the slabs (z-order): a slab or the toss may air over Starting soon", () => {
    const z = (selector: string): number => Number(declared(rule(selector), "z-index"));
    expect(z(".ot-sc")).toBeLessThan(z(".ot-stack"));
    expect(z(".ot-sc")).toBeLessThan(z(".ot-moment-slot"));
    expect(z(".ot-sc")).toBeLessThan(z(".ot-toss"));
  });

  it("(g) after Result no banner airs and no next fixture is drawn: from Result through Stream ended, on a frame whose plan names a title sponsor, the design draws no sponsor slot and nothing named next", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      for (const scene of [RESULT, FINAL] as const) {
        const html = draw(withScene(decidedFrame(sport), scene));
        expect(html, `${sport}/${scene.scene}: no sponsor banner slot`).not.toContain('data-testid="ovl-sponsor-slot"');
        expect(html, `${sport}/${scene.scene}: no title banner`).not.toContain('data-style="title"');
        expect(html.toLowerCase(), `${sport}/${scene.scene}: no next fixture`).not.toMatch(/data-testid="[^"]*next/);
        checked++;
      }
    }
    expect(momentsFireIn("final"), "the scene table stages nothing in Final").toBe(false);
    expect(checked).toBe(SPORTS.length * 2);
  });

  it("(h) names and codes as drawn: Starting soon's tiles are the box labels (whole name up to 12 characters, else the code), the names R37's; a long name falls to its code on the tile and stays whole beneath", () => {
    const long = "Haruto Fujimoto and Kenji Watanabe-Yamamoto";
    let checked = 0;
    for (const sport of SPORTS) {
      const sides: NonNullable<FrameOpts["sides"]> = [{ ...sidesOf(sport)[0], name: long }, sidesOf(sport)[1]];
      const rig = SCHEDULED[sport]();
      const base = setFrame(rig, { status: "scheduled", sides });
      const frame = withScene({ ...base, live: { ...base.live, scheduledAtMs: AT } }, STARTING);
      const html = draw(frame);
      const labels = bugLabelsOf(frame.model.sides);
      expect(textsOf(html, "ot-sc-code"), `${sport}: expected from the one name rule over the folded entrants`).toEqual(labels);
      expect(labels[0], `${sport}: a 43-character name reads its code (R51)`).toBe(frame.model.sides[0].short);
      expect(textsOf(html, "ot-sc-name")[0], `${sport}: the whole name stays beneath`).toBe(sideName(frame.model.sides[0]));
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});

describe("no scene draws a chess clock (R41, R59e)", () => {
  it("every chess screen's text holds no clock-shaped time other than the start label the page itself names", () => {
    const shape = /\d+:\d{2}/g;
    const label = overlayStartLabel(new Date(AT).toISOString(), "en", "UTC");
    if (label === null) throw new Error("premise: the page names a start label for a real instant");
    const allowed = new Set(label.match(shape) ?? []);
    let checked = 0;
    const frames: OverlayFrame[] = [
      withScene({ ...startingFrame("boardgame"), model: { ...startingFrame("boardgame").model, header: { context: label } }, matchElapsed: "41:01" }, STARTING),
      withScene({ ...decidedFrame("boardgame"), matchElapsed: "41:01" }, RESULT),
      withScene({ ...decidedFrame("boardgame"), matchElapsed: "41:01" }, FINAL),
      withScene({ ...frameOfRig("boardgame", chessRig(), "in_play"), matchElapsed: "41:01" }, ENDED),
      withScene({ ...frameOfRig("boardgame", chessRig(), "in_play"), matchElapsed: "41:01" }, RECONNECTING),
    ];
    for (const f of frames) {
      const text = decode(draw(f).replace(/<[^>]*>/g, " "));
      const found = (text.match(shape) ?? []).filter((t) => !allowed.has(t));
      expect(found, `${f.scene.card}`).toEqual([]);
      checked++;
    }
    expect(checked).toBe(5);
  });
});

describe("R62 - every word in es / fr / nl, none in English", () => {
  it("every card x sport x locale: the English-run check finds nothing outside the made-up names", () => {
    const names = [...PERSONS.map((s) => s.name), ...TEAMS.map((s) => s.name), "Harbour", "Hawks", "Riverside", "Royals", "Mirela", "Dostal", "Anselm", "Rooke", META.competition, META.stage];
    let scanned = 0;
    let cards = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const forbidden = forbiddenIn(locale);
      expect(forbidden.size, `${locale}: premise - the forbidden set is not empty`).toBeGreaterThan(0);
      for (const sport of SPORTS) {
        const rigs: [LedgerRig, string][] = [[DECIDED[sport](), "finalized"]];
        if (sport === "boardgame") rigs.push([chessDrawn(), "finalized"], [chessTiebreakWon(), "finalized"]);
        if (sport === "carrom") rigs.push([carromThreeGames(), "finalized"], [carromDrawn(), "finalized"]);
        if (sport === "generic") rigs.push([genericWon("win_loss"), "finalized"], [genericScoreDrawn(), "finalized"]);
        const frames: OverlayFrame[] = [];
        for (const [rig, status] of rigs) frames.push(withScene(frameOfRig(sport, rig, status, locale), RESULT), withScene(frameOfRig(sport, rig, status, locale), FINAL));
        frames.push(
          withScene(startingFrame(sport, locale), STARTING),
          withScene(frameOfRig(sport, SCHEDULED[sport](), "scheduled", locale), STARTING),
          withScene(frameOfRig(sport, SCHEDULED[sport](), "in_play", locale), ENDED),
          withScene(frameOfRig(sport, ABANDONED[sport](), "abandoned", locale), FINAL),
          withScene(frameOfRig(sport, SCHEDULED[sport](), "in_play", locale), RECONNECTING),
        );
        for (const f of frames) {
          const html = draw(f);
          const texts = [...html.matchAll(/>([^<>]+)</g)].map((m) => decode(m[1]!)).filter((t) => t.trim() !== "");
          const { hits, scanned: n } = englishRunsIn(texts, forbidden, names);
          expect(hits, `${locale}/${sport}/${f.scene.card}`).toEqual([]);
          scanned += n;
          cards++;
        }
      }
    }
    expect(cards, "cards drawn").toBeGreaterThan(0);
    expect(scanned, "anti-vacuity: texts scanned").toBeGreaterThan(300);
  });

  it("the new words exist in all four locales, with a placeholder where the template names one, and each non-English one differs from English", () => {
    const keys: [string, string[]][] = [
      ["overlay.result.method", []], ["overlay.result.white", []], ["overlay.result.control", []], ["overlay.result.queens", []], ["overlay.carrom.format", ["{bestOf}", "{gameTo}"]],
    ];
    let checked = 0;
    const en = dictOf("en");
    for (const locale of LOCALES) {
      const d = dictOf(locale);
      for (const [key, placeholders] of keys) {
        expect(d[key], `${locale}: ${key}`).toBeTruthy();
        for (const p of placeholders) expect(d[key], `${locale}: ${key} keeps ${p}`).toContain(p);
        if (locale !== "en") expect(d[key], `${locale}: ${key} is translated`).not.toBe(en[key]);
        checked++;
      }
    }
    expect(checked).toBe(keys.length * LOCALES.length);
  });
});

describe("the sequence: a second call, a late page, another sport", () => {
  it("the same frame drawn twice gives the same markup; the page's match timer changes nothing on a card; a card is the same on every sport's design for the same facts", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const f = withScene(decidedFrame(sport), RESULT);
      expect(draw(f), sport).toBe(draw(f));
      expect(draw({ ...f, matchElapsed: "1:30:00" }), `${sport}: the timer is not a card's`).toBe(draw(f));
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("a match no longer decided (a deciding event taken back) names no winner whatever card was held: no flag, no lime", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const rig = DECIDED[sport]();
      const decided = frameOfRig(sport, rig, "finalized");
      expect(decided.model.decided, `${sport}: premise`).toBe(true);
      rig.voidOf(rig.events[rig.events.length - 1]!);
      const undone = frameOfRig(sport, rig, "in_play");
      expect(undone.model.decided, `${sport}: premise - the take-back reopens the match`).toBe(false);
      const html = draw(withScene(undone, RESULT));
      expect(attrOf(html, "ot-sc-side", "data-led"), sport).not.toContain("true");
      expect(countOf(html, "ot-sc-flag"), sport).toBe(0);
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });
});
