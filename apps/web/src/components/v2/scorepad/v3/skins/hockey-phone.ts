// v3/skins/hockey-phone.ts — what is field hockey's alone on the phone pad. Everything else is `period-phone.ts`, which names no sport.
//
// It never imports `hockey.tsx`: that file will import this one.
import { hockey } from "@seazn/engine/sports/hockey";
import type { MessageKey } from "@/lib/messages";
import { clockDirectionOf } from "@/lib/sport-clock";
import { RETIREMENT_TYPE } from "../retirement-slot";
import { SIDE_WORD_KEY } from "../side-words";
import { periodName, phoneText, textsOf, type PeriodMark, type PeriodPhoneFacts } from "./period-phone";
import { asState, asSummary, officialScoreOf } from "./period-shared";

/** Field hockey's texts the dictionaries do not have yet. They go the way of `PERIOD_PHONE_TEXT`. */
export const HOCKEY_PHONE_TEXT: Readonly<Record<string, string>> = {
  "pad.hockey.phone.next": "Next: {period}",
  "pad.hockey.phone.start": "Start the {period}",
  "pad.hockey.phone.corner": "Corner",
  "pad.hockey.phone.end.quarter": "End the quarter?",
  "pad.hockey.phone.greenBefore": "Has a green card",
  "pad.hockey.phone.hasYellow": "Has a yellow card",
  "pad.hockey.phone.offForRest": "Off for the rest of the match.",
  "pad.hockey.phone.stroke.title": "How did the stroke end?",
  "pad.hockey.phone.noGoalAdded": "This adds no goal. If it went in, tap Goal too.",
  "pad.hockey.phone.endEarly": "End a card early",
};
const hockeyText = textsOf(HOCKEY_PHONE_TEXT);

/** The three cards as an umpire holds them up. The shape tells them apart, not the colour: the yellow is close to the board's own. */
const CARDS: Readonly<Record<string, Pick<PeriodMark, "look" | "shape">>> = {
  green: { look: "advisory", shape: "triangle" },
  yellow: { look: "caution", shape: "square" },
  red: { look: "dismissal", shape: "circle" },
};

/** By the period that has just ended. A match of three periods has no word for its breaks. */
const BREAKS: Readonly<Record<string, MessageKey>> = { Q1: "matchPhase.QT", Q2: "matchPhase.HT", Q3: "matchPhase.3QT", H1: "matchPhase.HT" };

const isQuarter = (phase: string): boolean => phase.startsWith("Q");

/** The winner's figure first. */
function ahead(home: number, away: number): { winner: "home" | "away"; score: string } {
  return { winner: home > away ? "home" : "away", score: `${Math.max(home, away)}–${Math.min(home, away)}` };
}

export const hockeyPhoneFacts: PeriodPhoneFacts = {
  module: hockey,
  direction: clockDirectionOf(hockey.key),
  small: ["card", { id: "corner", kind: "pc", label: (t) => hockeyText(t, "pad.hockey.phone.corner") }],
  more: [{ id: "stroke", kind: "stroke", title: (t) => hockeyText(t, "pad.hockey.phone.stroke.title") }, "shot", "swap"],
  shootoutMore: ["card", "endEarly", "swap"],
  mark: (classKey) => ({ ...(CARDS[classKey] ?? { look: "plain" }), word: null }),
  // The engine asks for the kind of every goal: level teams are ranked by their field goals.
  goal: { kindFirst: true, switches: ["emptyNet"] },
  cardSavedAt: "person",
  sendsOff: ["red"],
  noMoreCards: ["red"],
  // FIH Outdoor Tournament Regulations, Appendix 12, 16a. A red takes him off every list (`sendsOff`).
  outOfShootout: ["yellow"],
  // A green is always its two minutes; a yellow is five or more.
  minutesChange: ["yellow"],
  servedByOf: [],
  // "Injured, no sub" (H6): the pad from 768 up keeps it.
  leftOut: [RETIREMENT_TYPE],
  breakIs: "word",
  strengthColoured: false,
  words: {
    breakWord(after, _next, t) {
      const word = BREAKS[after];
      return word === undefined ? null : t(word);
    },
    next: (next, t) => hockeyText(t, "pad.hockey.phone.next", { period: periodName(next, t) }),
    startOf: (next, t) => hockeyText(t, "pad.hockey.phone.start", { period: periodName(next, t) }),
    endOf: (phase, t) => phoneText(t, "pad.phone.periodEnd", { period: phase }),
    endAsk: (phase, t) => (isQuarter(phase) ? hockeyText(t, "pad.hockey.phone.end.quarter") : phoneText(t, "pad.phone.end.period", { period: periodName(phase, t) })),
    hasCard: (t) => hockeyText(t, "pad.hockey.phone.greenBefore"),
    offForRest: (t) => hockeyText(t, "pad.hockey.phone.offForRest"),
    noGoalAdded: (t) => hockeyText(t, "pad.hockey.phone.noGoalAdded"),
    endEarly: (t) => hockeyText(t, "pad.hockey.phone.endEarly"),
    extraAttempts: (t) => t("pad.phone.shootout.suddenDeath"),
    hasTaken: (t) => phoneText(t, "pad.phone.shootout.hasTaken"),
    outOfShootout: (t) => hockeyText(t, "pad.hockey.phone.hasYellow"),
    atFloor: (time, t) => t("pad.phone.clock.atFloor", { minute: time }),
    // Won by goals, or by attempts: then the score stays level. Anything else (a forfeit, an abandoned match, a draw) is no "won 3–2".
    result(view, t) {
      const { outcome } = asState(view.state);
      if (outcome?.kind !== "win") return null;
      if (outcome.method === "regulation") {
        const { winner, score } = ahead(Number(officialScoreOf(view, "home")), Number(officialScoreOf(view, "away")));
        return { line: phoneText(t, "pad.phone.won", { team: t(SIDE_WORD_KEY[winner]), score }) };
      }
      const attempts = asSummary(view.summary).detail?.shootout;
      if (outcome.method !== "shootout" || attempts === undefined) return null;
      const { winner, score } = ahead(attempts.home ?? 0, attempts.away ?? 0);
      return { line: t("fixture.decidedBy.shootoutHockey", { winner: t(SIDE_WORD_KEY[winner]), score }) };
    },
  },
};
