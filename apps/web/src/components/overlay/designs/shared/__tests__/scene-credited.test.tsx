// Groups 1-2 G6 review I-1 / M1 - a result CREDITED after play (a retirement, a withdrawal, a disqualification written onto a ledger that already
// holds play) is drawn as who won and why, and NOTHING else: no credited figure, no played periods, scorers, set table or side rows. A played
// score beside a credited win contradicts itself (football "Harbour Hawks win 3 - 0" over "1ST HALF 0 - 1" and a scorer; a tennis retirement
// where the retirer led, "win 0 - 2"). A walkover with no events has nothing played to contradict and keeps its card.
//
// Frames are REAL ledgers through each design's own chain (`_group1-frames.ts` / `_set-frames.ts`), drawn by the sport's REAL design
// (`designFor`). Expected words are the locale dictionaries' own templates filled with the script's names (never read back from the card); the
// premise "the retirer LED" is the ENGINE's own summary lines before the forfeit is written.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { forfeitTag, NO_LEDGER } from "@/lib/forfeit-tag";
import { AWAY, HOME, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { designFor } from "../../index";
import type { OverlayFrame } from "../../types";
import { SPORTS, VARIANT, started } from "../../clock-goal/__tests__/_break-frames";
import { SIDES, dictOf, group1Frame, msgOf } from "../../clock-goal/__tests__/_group1-frames";
import type { ClockGoalSport } from "../../clock-goal/clock-goal-design";
import { SET_SPORTS, setFrame, startedLedger, uiMsgOf, winSet } from "../../set/__tests__/_set-frames";

const LOCALES = ["en", "es", "fr", "nl"] as const;
const ALL = [...SPORTS, ...SET_SPORTS] as const;
type Sport = (typeof ALL)[number];
const REASONS = [
  { reason: "withdrew", sentence: "forfeit.sentence.withdrew" },
  { reason: "retired", sentence: "forfeit.sentence.retired" },
  { reason: "disqualified", sentence: "forfeit.sentence.disqualified" },
] as const;

const decode = (s: string): string => s.replaceAll("&#x27;", "'").replaceAll("&quot;", '"').replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
const draw = (frame: OverlayFrame): string => renderToStaticMarkup(createElement(designFor(frame.sportKey).Component, { frame }));
const countOf = (html: string, id: string): number => (html.match(new RegExp(`data-testid="${id}"`, "g")) ?? []).length;
const textsOf = (html: string, id: string): string[] =>
  [...html.matchAll(new RegExp(`<(\\w+)[^>]*data-testid="${id}"[^>]*>([\\s\\S]*?)</\\1>`, "g"))].map((m) => decode(m[2]!.replace(/<[^>]*>/g, "")));
const fill = (template: string, vars: Record<string, string | number>): string => Object.entries(vars).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, String(v)), template);
const isSet = (s: string): boolean => (SET_SPORTS as readonly string[]).includes(s);
/** The plate's own text (the pill included), tags stripped. */
const plateText = (html: string): string => decode(html.slice(html.indexOf('data-testid="gs-scene-card"')).replace(/<[^>]*>/g, " ").replace(/\s+/g, " "));
const CARDS = { result: { scene: null, card: "result" }, final: { scene: "final", card: "result" } } as const;

const GOAL = {
  football: (rig: LedgerRig, by: string) => rig.add("football.goal", { by, scorer: by === HOME ? "H-p4" : "A-p4", at: { period: "H1", elapsed: 8 * 60 } }),
  hockey: (rig: LedgerRig, by: string) => rig.add("hockey.goal", { by, person: by === HOME ? "H-p4" : "A-p4", kind: "stroke", at: { period: "Q1", elapsed: 300 } }),
  icehockey: (rig: LedgerRig, by: string) => rig.add("icehockey.goal", { by, person: by === HOME ? "H-p4" : "A-p4", at: { period: "P1", elapsed: 300 } }),
} as const;

/** A ledger with play on it in which HOME leads (a goal, or a whole set), as the engine's own summary says. */
function playedWithHomeAhead(sport: Sport): LedgerRig {
  if (isSet(sport)) {
    const rig = startedLedger(sport as (typeof SET_SPORTS)[number]);
    winSet(rig, 0);
    return rig;
  }
  const rig = started(sport as ClockGoalSport);
  GOAL[sport as ClockGoalSport](rig, HOME);
  return rig;
}
const linesOf = (rig: LedgerRig): [number, number] => {
  const [a, b] = rig.summary().perSide.map((p) => Number(p.line));
  return [a!, b!];
};

/** `HOME` retires / withdraws / is disqualified after leading: the credited winner is AWAY. */
function creditedFrame(sport: Sport, reason: (typeof REASONS)[number]["reason"], locale: (typeof LOCALES)[number]): { frame: OverlayFrame; before: [number, number] } {
  const rig = playedWithHomeAhead(sport);
  const before = linesOf(rig);
  // One literal per reason: the closed-vocabulary scan (`forfeit-vocabulary-scan.test.ts`) reads every payload a test writes.
  switch (reason) {
    case "withdrew":
      rig.add("core.forfeit", { by: HOME, reason: "withdrew" });
      break;
    case "retired":
      rig.add("core.forfeit", { by: HOME, reason: "retired" });
      break;
    case "disqualified":
      rig.add("core.forfeit", { by: HOME, reason: "disqualified" });
      break;
  }
  const msg = msgOf(locale);
  const frame = isSet(sport) ? setFrame(rig, { status: "forfeited", msg, ui: uiMsgOf(locale) }) : group1Frame(rig, { status: "forfeited", msg });
  return { frame, before };
}

describe("a result credited AFTER PLAY says who won and why - and no figure (G6 review I-1, M1)", () => {
  it("every sport x reason x locale x card: the winner's sentence has NO figure, the reason names the side that left; nothing played is drawn beside it", () => {
    let checked = 0;
    for (const sport of ALL) {
      for (const row of REASONS) {
        for (const locale of LOCALES) {
          const { frame, before } = creditedFrame(sport, row.reason, locale);
          // Premises, each a guard: play is on the wire, the engine recorded an award over HOME, and HOME - the side that left - LED.
          expect(frame.live.scoringStarted, `${sport}/${row.reason}: play is on the ledger`).toBe(true);
          expect(frame.live.outcome, `${sport}/${row.reason}: the engine credited AWAY`).toMatchObject({ kind: "award", loser: HOME });
          expect(forfeitTag(frame.live.outcome, NO_LEDGER)?.kind, `${sport}/${row.reason}: a credited result`).toBeDefined();
          expect(before[0], `${sport}/${row.reason}: the side that left was AHEAD (the engine's lines ${before.join(" - ")})`).toBeGreaterThan(before[1]);
          const dict = dictOf(locale);
          const winTemplate = dict["overlay.result.win"]!;
          expect(winTemplate.endsWith("{score}"), `${locale}: the win template ends in {score}, so an empty score leaves the bare sentence`).toBe(true);
          const winner = fill(winTemplate, { winner: SIDES[1].name, score: "" }).trim();
          const reason = fill(dict[row.sentence]!, { loser: SIDES[0].name });
          for (const [name, scene] of Object.entries(CARDS)) {
            const html = draw({ ...frame, scene: scene as never });
            const at = `${sport}/${row.reason}/${locale}/${name}`;
            expect(textsOf(html, "gs-scene-sentence"), `${at}: the winner, no figure`).toEqual([winner]);
            expect(textsOf(html, "gs-scene-reason"), `${at}: the reason, naming the side that left`).toEqual([reason]);
            for (const played of ["gs-scene-figure", "gs-scene-side", "gs-scene-cells", "gs-scene-cell", "gs-scene-scorers", "gs-scene-table", "gs-scene-set", "gs-scene-total", "gs-scene-unit", "gs-scene-tally"]) {
              expect(countOf(html, played), `${at}: no ${played} beside a credited win`).toBe(0);
            }
            expect(plateText(html), `${at}: no score of any kind on the plate`).not.toMatch(/\d\s*[–-]\s*\d/);
            checked++;
          }
        }
      }
    }
    expect(checked, "anti-vacuity: sports x reasons x locales x cards").toBe(ALL.length * REASONS.length * LOCALES.length * Object.keys(CARDS).length);
  });

  it("the winner is the side the award credits whichever side left (the other direction): AWAY leaving credits HOME, the sentence still without a figure", () => {
    let checked = 0;
    for (const sport of ALL) {
      const rig = playedWithHomeAhead(sport);
      rig.add("core.forfeit", { by: AWAY, reason: "retired" });
      const frame = isSet(sport) ? setFrame(rig, { status: "forfeited" }) : group1Frame(rig, { status: "forfeited" });
      const html = draw({ ...frame, scene: CARDS.result as never });
      expect(textsOf(html, "gs-scene-sentence"), sport).toEqual([fill(dictOf("en")["overlay.result.win"]!, { winner: SIDES[0].name, score: "" }).trim()]);
      expect(textsOf(html, "gs-scene-reason"), sport).toEqual([fill(dictOf("en")["forfeit.sentence.retired"]!, { loser: SIDES[1].name })]);
      checked++;
    }
    expect(checked).toBe(ALL.length);
  });

  it("a person who wins takes the singular verb and the side that left is named by R22 (initial + surname), never the raw full name", () => {
    const { frame } = creditedFrame("tennis", "retired", "en");
    const people = {
      ...frame,
      scene: CARDS.result as never,
      model: {
        ...frame.model,
        sides: [
          { ...frame.model.sides[0], kind: "person" as const, name: "Nkechi Okonkwo", masked: false },
          { ...frame.model.sides[1], kind: "person" as const, name: "Ike Varga", masked: false },
        ] as typeof frame.model.sides,
      },
    };
    const html = draw(people);
    expect(textsOf(html, "gs-scene-sentence")).toEqual([fill(dictOf("en")["overlay.result.wins"]!, { winner: "I. Varga", score: "" }).trim()]);
    expect(textsOf(html, "gs-scene-reason")).toEqual([fill(dictOf("en")["forfeit.sentence.retired"]!, { loser: "N. Okonkwo" })]);
    expect(html).not.toContain("Nkechi");
  });

  it("the other direction: a walkover recorded BEFORE any play (no events) keeps today's card - the figure-bearing sentence and the sides' rows - and so does a match won by play", () => {
    let checked = 0;
    for (const sport of ALL) {
      // A walkover is refused mid-play, so it goes on a ledger that never started.
      const rig = isSet(sport) ? newLedger(sport, {}) : newLedger(sport, { variant: VARIANT[sport as ClockGoalSport] });
      rig.add("core.forfeit", { by: AWAY, reason: "walkover" });
      const frame = isSet(sport) ? setFrame(rig, { status: "forfeited" }) : group1Frame(rig, { status: "forfeited" });
      expect(frame.live.scoringStarted, `${sport}: premise - nothing was played`).toBe(false);
      const html = draw({ ...frame, scene: CARDS.result as never });
      expect(countOf(html, "gs-scene-reason"), `${sport}: the reason line is for results credited AFTER play`).toBe(0);
      expect(textsOf(html, "gs-scene-sentence")[0], `${sport}: a walkover still carries its credited figure`).toMatch(/\d\s*–\s*\d/);
      checked++;
    }
    expect(checked).toBe(ALL.length);
  });
});
