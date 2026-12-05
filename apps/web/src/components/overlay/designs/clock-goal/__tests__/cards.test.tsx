// Groups 1-2 G4b — the clock-and-goal BREAK CARD (football, hockey, ice hockey): its title, its stat cells, its R37 names, its
// language, and its place among the other break items.
//
// Every frame is a REAL ledger walked through its whistles (`_break-frames.ts`: the loader's own chain, the real producer
// `breakCardMoment`, the core's `onAirOf`). Expected words come from the DICTIONARY through the ruling's keys; expected numbers come
// from the engine's own summary and its `playerStats` predicates, never from the design under test. Counts are reported; zero is a failure.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SIM_CONFIGS } from "@seazn/engine/testkit";
import { BREAK_CARD_KEYS } from "@/lib/overlay-break-card";
import { AWAY, HOME, moduleOf, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { CLOCK_GOAL_BREAK_CARDS } from "../break-cards";
import { clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { TWO_LINE_NAMES_CHARS } from "../break-card";
import { SIDES, group1Frame, msgOf } from "./_group1-frames";
import { SPORTS, breakCardsOf, breakFrame, footballFull, onAirBreakCard, started } from "./_break-frames";
import { englishRunsIn, forbiddenIn } from "./_english-runs";

const en = msgOf("en");
const draw = (sport: ClockGoalSport, frame: ReturnType<typeof group1Frame>): string => renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame }));
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => m[2]!.replace(/<[^>]*>/g, ""));
const cellsOf = (html: string): Record<string, string> =>
  Object.fromEntries([...html.matchAll(/data-cell="([^"]+)" class="cg-bc-cell"><span class="cg-bc-cell-label">([^<]*)<\/span><b class="cg-bc-cell-value">([^<]*)</g)].map((m) => [m[1]!, `${m[2]}|${m[3]}`]));

/** Walks `rig` through every whistle the engine offers (a period kernel's own `nextAdvance`, up to the shoot-out). */
function walkAdvance(rig: LedgerRig, between?: (rig: LedgerRig) => void): void {
  for (let i = 0; i < 12; i++) {
    const d = rig.summary().detail as { phase: string; nextAdvance?: string };
    if (d.phase === "SHOOTOUT" || d.nextAdvance === undefined) return;
    between?.(rig);
    rig.add(`${rig.key}.period.advance`, { to: d.nextAdvance });
  }
}
const walkFootball = (rig: LedgerRig, markers: readonly string[]): void => void markers.forEach((m) => rig.add("football.period", { phase: m }));

/** THE RULING (plan G4b, mock v2 `.bcard`): the break a card marks, `<sport> <closed>><next>`, and the dictionary keys of its two
 *  parts. A new (kind, closed, next) the engine offers that is not in this table is a failing test, by name. */
type Part = [key: string, vars?: Record<string, string | number>];
const ruling = (m: typeof en): Record<string, { title: Part[]; next: string | null }> => ({
  "football:H1>H2": { title: [["overlay.break.half_time"]], next: null },
  "football:H2>ET_H1": { title: [["overlay.break.fullTime"]], next: "overlay.break.next.extraTime" },
  "football:ET_H1>ET_H2": { title: [["overlay.break.half_time"]], next: null },
  "football:ET_H2>SHOOTOUT": { title: [["overlay.break.endOfExtraTime"]], next: "overlay.break.next.penalties" },
  "hockey:Q1>Q2": { title: [["overlay.break.endOfQuarter", { n: 1 }]], next: null },
  "hockey:Q2>Q3": { title: [["overlay.break.half_time"], ["overlay.break.endOfQuarter", { n: 2 }]], next: null },
  "hockey:Q3>Q4": { title: [["overlay.break.endOfQuarter", { n: 3 }]], next: null },
  "hockey:Q4>SHOOTOUT": { title: [["overlay.break.fullTime"]], next: "overlay.break.next.shootout" },
  "icehockey:P1>P2": { title: [["overlay.break.endOfPeriodOrdinal", { ordinal: m("overlay.ordinal.1") }]], next: null },
  "icehockey:P2>P3": { title: [["overlay.break.endOfPeriodOrdinal", { ordinal: m("overlay.ordinal.2") }]], next: null },
  "icehockey:P3>OT": { title: [["overlay.break.endOfPeriodOrdinal", { ordinal: m("overlay.ordinal.3") }]], next: "overlay.break.next.overtime" },
  "icehockey:OT>SHOOTOUT": { title: [["overlay.break.endOfOvertime"]], next: "overlay.break.next.shootout" },
});
const partsText = (parts: Part[], m: typeof en): string => parts.map(([k, v]) => m(k, v)).join(" · ");

/** One ledger per sport walked through ALL its whistles to the shoot-out. */
function fullWalks(): [name: string, rig: LedgerRig][] {
  const fb = footballFull();
  fb.add("football.period", { phase: "HT" });
  walkFootball(fb, ["FT", "ET_HT", "ET_FT"]);
  const hk = started("hockey");
  walkAdvance(hk);
  const ih = started("icehockey");
  walkAdvance(ih);
  return [["football", fb], ["hockey", hk], ["icehockey", ih]];
}

describe("the title is the CARD'S OWN payload — every (sport, closed, next) the engine offers", () => {
  it("each card's caption and 'next' word are the ruling's, from the dictionary (counted)", () => {
    const table = ruling(en);
    const seen = new Set<string>();
    let checked = 0;
    for (const [name, rig] of fullWalks()) {
      const frame = group1Frame(rig);
      const cards = breakCardsOf(frame);
      expect(cards.length, `${name}: the real producer raised cards`).toBeGreaterThan(2);
      cards.forEach((card, i) => {
        const bc = card.breakCard!;
        const id = `${name}:${bc.closedPhase}>${bc.nextPhase}`;
        const want = table[id];
        expect(want, `${id}: the engine offered a break the ruling table does not name`).toBeDefined();
        const html = draw(name as ClockGoalSport, onAirBreakCard(frame, i));
        expect(textsOf(html, "ovl-break-title"), id).toEqual([partsText(want!.title, en)]);
        expect(textsOf(html, "ovl-break-next"), id).toEqual(want!.next === null ? [] : [en(want!.next)]);
        seen.add(id);
        checked++;
      });
    }
    console.log(`break cards titled: ${checked} of ${Object.keys(table).length} ruling rows`);
    expect(seen.size, "every ruling row was reached by a real ledger").toBe(Object.keys(table).length);
    expect(checked).toBeGreaterThanOrEqual(12);
  });

  it("the title does not move when the fold's own state does: no `intermission`, no `periodPlan`, a clock past the whistle", () => {
    let checked = 0;
    for (const [name, rig] of fullWalks()) {
      const frame = group1Frame(rig);
      for (let i = 0; i < breakCardsOf(frame).length; i++) {
        const held = onAirBreakCard(frame, i);
        const moved = { ...held, live: { ...held.live, intermission: null, periodPlan: undefined, clock: undefined, shootout: undefined, footballCards: undefined, penaltyMinutes: undefined } };
        expect(textsOf(draw(name as ClockGoalSport, moved), "ovl-break-title"), `${name} #${i}`).toEqual(textsOf(draw(name as ClockGoalSport, held), "ovl-break-title"));
        checked++;
      }
    }
    expect(checked).toBeGreaterThanOrEqual(10);
  });

  it("a card whose phases the wire did not carry draws the producer's own headline word, never nothing", () => {
    const rig = started("football");
    rig.add("football.period", { phase: "HT" });
    const frame = breakFrame(rig);
    const bare = { ...frame, onAir: { ...frame.onAir!, moment: { ...(frame.onAir as { moment: object }).moment, breakCard: { kind: "half_time", size: "major" } } } } as typeof frame;
    expect(textsOf(draw("football", bare), "ovl-break-title"), "the producer's word for the kind").toEqual([en(BREAK_CARD_KEYS.half_time!)]);
    expect(textsOf(draw("football", bare), "ovl-break-next")).toEqual([]);
  });
});

describe("the stat cells — the engine's own numbers", () => {
  const FOOTBALL_AT = { period: "H1", elapsed: 600 };
  /** The engine's own `playerStats` metric for `key`, applied to the ledger's events for `side` (its declared `when` predicate). */
  const metricCount = (rig: LedgerRig, key: string, side: string): number => {
    const metrics = ((rig.module as unknown as { playerStats: { metrics: { key: string; from: string; when?: (p: Record<string, unknown>) => boolean }[] } }).playerStats).metrics;
    const m = metrics.find((x) => x.key === key)!;
    expect(m, `premise: the engine declares ${key}`).toBeDefined();
    return rig.events.filter((e) => e.type === m.from && (e.payload as { by?: string }).by === side && (m.when?.(e.payload as Record<string, unknown>) ?? true)).length;
  };

  it("football: goals from the engine's summary; yellow and red counted by the engine's OWN predicates — a second yellow is a yellow AND a red", () => {
    const rig = started("football");
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: FOOTBALL_AT });
    rig.add("football.goal", { by: HOME, scorer: "H-p5", at: FOOTBALL_AT });
    rig.add("football.goal", { by: AWAY, scorer: "A-p4", at: FOOTBALL_AT });
    rig.add("football.card", { by: AWAY, person: "A-p2", color: "yellow", at: FOOTBALL_AT });
    rig.add("football.card", { by: AWAY, person: "A-p3", color: "yellow", at: FOOTBALL_AT });
    rig.add("football.card", { by: AWAY, person: "A-p3", color: "second_yellow", at: FOOTBALL_AT });
    rig.add("football.card", { by: HOME, person: "H-p6", color: "red", at: FOOTBALL_AT });
    rig.add("football.period", { phase: "HT" });
    const cells = cellsOf(draw("football", breakFrame(rig)));
    const periods = (rig.summary().detail as { periods: { home: number; away: number }[] }).periods;
    const goals = [periods.reduce((n, p) => n + p.home, 0), periods.reduce((n, p) => n + p.away, 0)];
    expect(goals, "premise: the ledger scored 2-1").toEqual([2, 1]);
    expect(cells.goals).toBe(`${en("overlay.stat.goals")}|${goals[0]} – ${goals[1]}`);
    const yellow = [metricCount(rig, "yellow_cards", HOME), metricCount(rig, "yellow_cards", AWAY)];
    const red = [metricCount(rig, "red_cards", HOME), metricCount(rig, "red_cards", AWAY)];
    expect([yellow, red], "premise: the engine's own counts differ from a colour match (away has 2 yellows + 1 second yellow)").toEqual([[0, 3], [1, 1]]);
    expect(cells.yellowCards).toBe(`${en("overlay.stat.yellowCards")}|${yellow[0]} – ${yellow[1]}`);
    expect(cells.redCards).toBe(`${en("overlay.stat.redCards")}|${red[0]} – ${red[1]}`);
  });

  it("the empty case is 0 – 0, not an absent card; ACCEPTED DEGRADATION: a fold that fell back drops the FOLD-sourced cells (a smaller card, never a false one) and keeps the card's title, size, sides and row-sourced cells", () => {
    // G4b review I-C (owner 2026-12-03, ACCEPTED): the plan's "Card faces" rule says a kept card is drawn only from the moment's payload and
    // the row fields. The football cards, penalty minutes and shoot-out attempts are FOLD-sourced, so on a fallback their cells VANISH. This
    // test states that on purpose (the plan's note names the deviation): the card stays, with everything the payload and the row carry.
    const rig = started("football");
    rig.add("football.period", { phase: "HT" });
    const frame = breakFrame(rig);
    const html = draw("football", frame);
    const cells = cellsOf(html);
    expect(cells.goals).toBe(`${en("overlay.stat.goals")}|0 – 0`);
    expect(cells.yellowCards).toBe(`${en("overlay.stat.yellowCards")}|0 – 0`);
    expect(cells.redCards).toBe(`${en("overlay.stat.redCards")}|0 – 0`);
    const fellBack = { ...frame, live: { ...frame.live, footballCards: undefined } };
    const afterHtml = draw("football", fellBack);
    const after = cellsOf(afterHtml);
    expect(Object.keys(after), "goals stay (a row field); the cards go (a fold field) - never a zero invented").toEqual(["goals"]);
    // What the fallback must NOT take: the card itself - its caption, its size, both sides and both scores.
    const keep = (h: string, id: string) => textsOf(h, id);
    expect(afterHtml, "the card is still on air").toContain('data-testid="ovl-break-card"');
    expect(afterHtml.match(/data-size="[^"]*"/)?.[0], "its size is the payload's").toBe(html.match(/data-size="[^"]*"/)?.[0]);
    for (const id of ["ovl-break-title", "ovl-break-side-0", "ovl-break-side-1", "ovl-break-score-0", "ovl-break-score-1"]) {
      expect(keep(afterHtml, id), `${id} survives the fallback`).toEqual(keep(html, id));
      expect(keep(afterHtml, id).length, `${id} is drawn`).toBeGreaterThan(0);
    }
  });

  it("a voided goal leaves the cell: after the void the card says 0 – 0 (the summary is the engine's, void-resolved)", () => {
    const rig = started("football");
    const goal = rig.add("football.goal", { by: HOME, scorer: "H-p4", at: FOOTBALL_AT });
    rig.voidOf(goal);
    rig.add("football.period", { phase: "HT" });
    expect(cellsOf(draw("football", breakFrame(rig))).goals).toBe(`${en("overlay.stat.goals")}|0 – 0`);
  });

  it("hockey: green / yellow / red cards by the kernel's own discipline classes, per side", () => {
    const rig = started("hockey");
    const at = { period: "Q1", elapsed: 300 };
    rig.add("hockey.suspension.start", { by: HOME, person: "H-p5", class: "green", at });
    rig.add("hockey.suspension.start", { by: AWAY, person: "A-p5", class: "yellow", at });
    rig.add("hockey.suspension.start", { by: AWAY, person: "A-p6", class: "yellow", at });
    rig.add("hockey.suspension.start", { by: HOME, person: "H-p6", class: "red", at });
    walkAdvance(rig);
    const frame = group1Frame(rig);
    const html = draw("hockey", onAirBreakCard(frame, 0));
    const cells = cellsOf(html);
    const log = (rig.summary().detail as { discipline: { side: string; classKey: string }[] }).discipline;
    const per = (classKey: string) => [log.filter((e) => e.classKey === classKey && e.side === "home").length, log.filter((e) => e.classKey === classKey && e.side === "away").length];
    expect([per("green"), per("yellow"), per("red")], "premise: the engine logged 1-0 green, 0-2 yellow, 1-0 red").toEqual([[1, 0], [0, 2], [1, 0]]);
    expect(cells.greenCards).toBe(`${en("overlay.stat.greenCards")}|1 – 0`);
    expect(cells.yellowCards).toBe(`${en("overlay.stat.yellowCards")}|0 – 2`);
    expect(cells.redCards).toBe(`${en("overlay.stat.redCards")}|1 – 0`);
  });

  it("ice hockey: a cell per period the whistle closed (never the one just opened), penalty minutes, and shots only when the scorer tracked them", () => {
    const rig = started("icehockey");
    rig.add("icehockey.goal", { by: HOME, person: "H-p4", at: { period: "P1", elapsed: 300 } });
    rig.add("icehockey.suspension.start", { by: AWAY, person: "A-p5", class: "minor", reason: "tripping", at: { period: "P1", elapsed: 443 } });
    rig.add("icehockey.period.advance", { to: "P2" });
    const noShots = breakFrame(rig);
    const first = cellsOf(draw("icehockey", noShots));
    expect(Object.keys(first), "P1 closed: one period cell, penalty minutes; no shots tracked, so no shots cell").toEqual(["period:P1", "penaltyMinutes"]);
    expect(first["period:P1"]).toBe(`${en("overlay.period.ordinal", { ordinal: en("overlay.ordinal.1") })}|1 – 0`);
    const pim = noShots.live.penaltyMinutes!;
    expect(first.penaltyMinutes, "the fold's own penalty minutes").toBe(`${en("overlay.stat.penaltyMinutes")}|${pim[0]} – ${pim[1]}`);
    expect(pim[0] + pim[1], "premise: a minor is 2 minutes").toBeGreaterThan(0);
    rig.add("icehockey.shot", { by: HOME, person: "H-p4", goalkeeper: "A-p1", outcome: "saved", at: { period: "P2", elapsed: 10 } });
    expect(Object.keys(cellsOf(draw("icehockey", breakFrame(rig)))), "a tracked shot adds the shots cell").toContain("shots");
  });

  it("extra time's own goals at the whistle that ends it; the kicks each at the break before a shoot-out", () => {
    const rig = footballFull();
    rig.add("football.period", { phase: "HT" });
    rig.add("football.period", { phase: "FT" });
    rig.add("football.clock", { running: true, at: { period: "ET_H1", elapsed: 0 } });
    // Level at the end (1-1), or the match is decided and the engine opens no shoot-out break.
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "ET_H1", elapsed: 100 } });
    rig.add("football.goal", { by: AWAY, scorer: "A-p4", at: { period: "ET_H1", elapsed: 200 } });
    rig.add("football.period", { phase: "ET_HT" });
    rig.add("football.clock", { running: true, at: { period: "ET_H2", elapsed: 0 } });
    rig.add("football.period", { phase: "ET_FT" });
    const frame = group1Frame(rig);
    const last = onAirBreakCard(frame, -1);
    expect(last.live.shootout, "premise: the shoot-out is entered").toBeDefined();
    const cells = cellsOf(draw("football", last));
    expect(cells.extraTime).toBe(`${en("overlay.stat.extraTime")}|1 – 1`);
    expect(cells.attempts).toBe(`${en("overlay.stat.kicks")}|${en("overlay.stat.each", { n: last.live.shootout!.attempts })}`);
    // The other break kinds draw neither.
    expect(Object.keys(cellsOf(draw("football", onAirBreakCard(frame, 0)))).sort()).toEqual(["goals", "redCards", "yellowCards"]);
  });
});

describe("R37 names and the two-line card", () => {
  it("a team is drawn in full; a pair past the bound takes two lines, one side per line — and the score is the model's big number", () => {
    const rig = started("football");
    rig.add("football.goal", { by: HOME, scorer: "H-p4", at: { period: "H1", elapsed: 60 } });
    rig.add("football.period", { phase: "HT" });
    const short = draw("football", breakFrame(rig));
    expect(textsOf(short, "ovl-break-side-0")).toEqual(["Harbour Hawks"]);
    expect(textsOf(short, "ovl-break-side-1")).toEqual(["Riverside Royals"]);
    expect(short).toContain('data-lines="1"');
    expect(Array.from("Harbour Hawks").length + Array.from("Riverside Royals").length, "premise: under the bound").toBeLessThanOrEqual(TWO_LINE_NAMES_CHARS);
    const longSides: [typeof SIDES[0], typeof SIDES[1]] = [{ ...SIDES[0], name: "Northern Counties Academy Hawks" }, { ...SIDES[1], name: "Riverside Royals Under-18s" }];
    const frame = breakFrame(rig, { sides: longSides });
    const html = draw("football", frame);
    expect(html).toContain('data-lines="2"');
    expect(textsOf(html, "ovl-break-side-0")).toEqual(["Northern Counties Academy Hawks"]);
    expect(textsOf(html, "ovl-break-score-0").concat(textsOf(html, "ovl-break-score-1"))).toEqual(frame.model.sides.map((s) => String(s.big)));
  });

  it("a person is an initial and surname, and a masked one is as the consent layer left it", () => {
    const rig = started("football");
    rig.add("football.period", { phase: "HT" });
    const person = (name: string) => ({ ...SIDES[0], kind: "person" as const, name });
    const html = draw("football", breakFrame(rig, { sides: [person("Ravi Okafor"), { ...SIDES[1], kind: "person" as const, name: "Ike Varga" }] }));
    expect(textsOf(html, "ovl-break-side-0")).toEqual(["R. Okafor"]);
    expect(textsOf(html, "ovl-break-side-1")).toEqual(["I. Varga"]);
  });
});

describe("one break item at a time (R11): the card, the break's sponsor and the state stack never share the band", () => {
  it("a break card on air draws no sponsor slot and steps the timers and tracker aside; a sponsor on air draws no card; neither is the empty frame", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const rig = sport === "football" ? footballFull() : started(sport);
      if (sport === "football") rig.add("football.period", { phase: "HT" });
      else walkAdvance(rig);
      const card = onAirBreakCard(group1Frame(rig), 0);
      const html = draw(sport, card);
      expect(html, `${sport}: the card`).toContain('data-testid="ovl-break-card"');
      expect(html, `${sport}: no sponsor on air`).not.toContain("ovl-sponsor-slot");
      expect(html, `${sport}: the state stack steps aside`).not.toContain('class="cg-under"');
      const idle = draw(sport, { ...card, onAir: null });
      expect(idle, `${sport}: no card with nothing on air`).not.toContain("ovl-break-card");
      expect(idle, `${sport}: the stack is back`).toContain('class="cg-under"');
      checked++;
    }
    expect(checked).toBe(SPORTS.length);
  });

  it("the design airs a card for exactly the kinds its table names, each a kind the engine declares (counted)", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const declared = ((moduleOf(sport).naturalBreaks?.kinds ?? []) as readonly { kind: string }[]).map((k) => k.kind);
      const design = clockGoalDesign(sport);
      expect([...design.breakCards], sport).toEqual([...CLOCK_GOAL_BREAK_CARDS[sport]!]);
      for (const kind of design.breakCards) {
        expect(declared, `${sport}/${kind}: declared by the engine`).toContain(kind);
        expect(Object.hasOwn(BREAK_CARD_KEYS, kind), `${sport}/${kind}: a headline word`).toBe(true);
        checked++;
      }
      expect(design.draws, sport).toContain("break-card");
      expect(design.outcomeMoments, sport).toEqual(["matchWon"]);
    }
    expect(checked).toBeGreaterThanOrEqual(8);
    void SIM_CONFIGS;
  });
});

describe("R62 — every card text in es / fr / nl is translated (English runs are refused by name)", () => {
  it("each locale's card (every whistle of every sport) carries no English run", () => {
    let scanned = 0;
    for (const locale of ["es", "fr", "nl"] as const) {
      const forbidden = forbiddenIn(locale);
      expect(forbidden.size, `${locale}: premise — the forbidden set is not empty`).toBeGreaterThan(100);
      const msg = msgOf(locale);
      const texts: string[] = [];
      for (const [name, rig] of fullWalks()) {
        const frame = group1Frame(rig, { msg });
        for (let i = 0; i < breakCardsOf(frame).length; i++) {
          const html = draw(name as ClockGoalSport, onAirBreakCard(frame, i));
          for (const id of ["ovl-break-title", "ovl-break-next"]) texts.push(...textsOf(html, id));
          texts.push(...[...html.matchAll(/class="cg-bc-cell-label">([^<]*)</g)].map((m) => m[1]!));
        }
      }
      const { hits, scanned: n } = englishRunsIn(texts, forbidden, ["Harbour Hawks", "Riverside Royals"]);
      expect(hits, `${locale}: English words on a card`).toEqual([]);
      scanned += n;
    }
    console.log(`card texts scanned across es/fr/nl: ${scanned}`);
    expect(scanned, "anti-vacuity").toBeGreaterThan(100);
  });
});
