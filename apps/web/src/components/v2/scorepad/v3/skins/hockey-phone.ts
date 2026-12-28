// v3/skins/hockey-phone.ts — what is field hockey's alone on the phone pad. Everything else is `period-phone.ts`, which names no sport.
//
// It never imports `hockey.tsx`: that file imports this one.
import { hockey } from "@seazn/engine/sports/hockey";
import type { MessageKey } from "@/lib/messages";
import { clockDirectionOf } from "@/lib/sport-clock";
import type { PhoneMark } from "../phone/types";
import { RETIREMENT_TYPE } from "../retirement-slot";
import { SIDE_WORD_KEY } from "../side-words";
import { periodName, thePeriod, type PeriodPhoneFacts } from "./period-phone";
import { asState, asSummary, officialScoreOf } from "./period-shared";

/** The three cards as an umpire holds them up. The shape tells them apart, not the colour: the yellow is close to the board's own. */
const CARDS: Readonly<Record<string, Pick<PhoneMark, "look" | "shape">>> = {
  green: { look: "advisory", shape: "triangle" },
  yellow: { look: "caution", shape: "square" },
  red: { look: "dismissal", shape: "circle" },
};

/** By the period that has just ended. A match of three periods has no word for its breaks. The words are the pad's own: they stand where the digits do,
 *  so a long one is small. */
const BREAKS: Readonly<Record<string, MessageKey>> = { Q1: "pad.hockey.phone.break.QT", Q2: "pad.hockey.phone.break.HT", Q3: "pad.hockey.phone.break.3QT", H1: "pad.hockey.phone.break.HT" };

const isQuarter = (phase: string): boolean => phase.startsWith("Q");

/** The winner's figure first. */
function ahead(home: number, away: number): { winner: "home" | "away"; score: string } {
  return { winner: home > away ? "home" : "away", score: `${Math.max(home, away)}–${Math.min(home, away)}` };
}

export const hockeyPhoneFacts: PeriodPhoneFacts = {
  module: hockey,
  direction: clockDirectionOf(hockey.key),
  small: ["card", { id: "corner", kind: "pc", label: (t) => t("pad.hockey.phone.corner") }],
  more: [{ id: "stroke", kind: "stroke", title: (t) => t("pad.hockey.phone.stroke.title") }, "shot", "swap"],
  shootoutMore: ["card", "endEarly", "swap"],
  mark: (classKey) => ({ ...(CARDS[classKey] ?? { look: "plain" }), word: null }),
  // The engine asks for the kind of every goal: level teams are ranked by their field goals.
  goal: { kindFirst: true, switches: ["emptyNet"] },
  strengthKinds: null,
  assists: null,
  addGoal: null,
  cardSavedAt: "person",
  sendsOff: ["red"],
  noMoreCards: ["red"],
  // FIH Outdoor Tournament Regulations, Appendix 12, 16a. A red takes him off every list (`sendsOff`).
  outOfShootout: ["yellow"],
  // A green is always its two minutes; a yellow is five or more.
  minutesChange: ["yellow"],
  servedByOf: [],
  neverServes: null,
  // "Injured, no sub" (H6): the pad from 768 up keeps it.
  leftOut: [RETIREMENT_TYPE],
  breakIs: "word",
  strengthColoured: false,
  words: {
    phaseName: periodName,
    breakWord(after, _next, t) {
      const word = BREAKS[after];
      return word === undefined ? null : t(word);
    },
    next: (next, t) => t("pad.hockey.phone.next", { period: periodName(next, t) }),
    startOf: (next, t) => t("pad.hockey.phone.start", { period: thePeriod(next, t) }),
    endOf: (phase, t) => t("pad.phone.periodEnd", { period: phase }),
    endAsk: (phase, t) => (isQuarter(phase) ? t("pad.hockey.phone.end.quarter") : t("pad.phone.end.period", { period: thePeriod(phase, t) })),
    hasCard: (t) => t("pad.hockey.phone.greenBefore"),
    thePeriod,
    cardRecorded: (t) => t("pad.phone.note.cardRecorded"),
    noGoalAdded: (t) => t("pad.hockey.phone.noGoalAdded"),
    endEarly: { named: false, label: (_who, t) => t("pad.hockey.phone.endEarly") },
    extraAttempts: (t) => t("pad.phone.shootout.suddenDeath"),
    hasTaken: (t) => t("pad.phone.shootout.hasTaken"),
    outOfShootout: (t) => t("pad.hockey.phone.hasYellow"),
    atFloor: (time, t) => t("pad.phone.clock.atFloor", { minute: time }),
    // Won by goals, or by attempts: then the score stays level. Anything else (a forfeit, an abandoned match, a draw) is no "won 3–2".
    result(view, t) {
      const { outcome } = asState(view.state);
      if (outcome?.kind !== "win") return null;
      if (outcome.method === "regulation") {
        const { winner, score } = ahead(Number(officialScoreOf(view, "home")), Number(officialScoreOf(view, "away")));
        return { line: t("pad.phone.won", { team: t(SIDE_WORD_KEY[winner]), score }) };
      }
      const attempts = asSummary(view.summary).detail?.shootout;
      if (outcome.method !== "shootout" || attempts === undefined) return null;
      const { winner, score } = ahead(attempts.home ?? 0, attempts.away ?? 0);
      return { line: t("fixture.decidedBy.shootoutHockey", { winner: t(SIDE_WORD_KEY[winner]), score }) };
    },
  },
};
