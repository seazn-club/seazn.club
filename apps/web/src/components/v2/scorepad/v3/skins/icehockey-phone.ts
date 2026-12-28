// v3/skins/icehockey-phone.ts — what is ice hockey's alone on the phone pad. Everything else is `period-phone.ts`, which names no sport.
//
// It never imports `icehockey.tsx`: that file is to import this one, once the penalties and the shoot-out are asked for as this sport needs them. Until
// then only the tests build this board.
import { icehockeyPadRules } from "@seazn/engine/pad";
import { icehockey } from "@seazn/engine/sports/icehockey";
import type { MessageKey } from "@/lib/messages";
import { clockDirectionOf } from "@/lib/sport-clock";
import { periodName, thePeriod, type PeriodPhoneFacts } from "./period-phone";
import type { TFn } from "./period-shared";

/** Penalties that are told by a word and not by their minutes: a substitute comes on for the first two, and the third is for the rest of the match. */
const MARKS: Readonly<Record<string, MessageKey>> = {
  misconduct: "pad.icehockey.phone.mark.misconduct",
  game_misconduct: "pad.icehockey.phone.mark.gameMisconduct",
  match: "pad.icehockey.phone.mark.match",
};

/** The one period of sudden death. An overtime of several periods numbers them, and then each token is its name. */
const OVERTIME = "OT";
const isOvertime = (phase: string): boolean => phase.startsWith(OVERTIME);
const inSentence = (phase: string, t: TFn): string => (phase === OVERTIME ? t("pad.icehockey.phone.theOvertime") : thePeriod(phase, t));

export const icehockeyPhoneFacts: PeriodPhoneFacts = {
  module: icehockey,
  direction: clockDirectionOf(icehockey.key),
  small: ["card"],
  more: [{ id: "penalty-shot", kind: "ps", title: (t) => t("pad.icehockey.sheet.setPiece.outcome.title") }, "shot", "swap", "injured"],
  shootoutMore: ["card", "endEarly"],
  // No class takes its look: the red of a match penalty is too faint for words.
  mark(classKey, minutes, t) {
    const word = MARKS[classKey];
    if (word !== undefined) return { look: "plain", word: t(word) };
    // One an organiser added has its own name.
    return { look: "plain", word: minutes !== null && icehockeyPadRules.suspensionClassKeys.includes(classKey) ? t("pad.phone.minutes.time", { n: minutes }) : null };
  },
  goal: { kindFirst: false, switches: ["pp", "sh", "ps", "emptyNet"] },
  strengthKinds: { more: "pp", fewer: "sh" },
  assists: {
    notFor: ["ps"],
    ask: [
      { title: (t) => t("pad.icehockey.phone.assist.first"), note: ([scorer = ""], t) => t("pad.phone.note.scoredBy", { name: scorer }), none: (t) => t("pad.phone.ask.noAssist") },
      { title: (t) => t("pad.icehockey.phone.assist.second"), note: ([scorer = "", first = ""], t) => t("pad.icehockey.phone.assist.firstWas", { scorer, name: first }), none: (t) => t("pad.icehockey.phone.assist.noSecond") },
    ],
  },
  addGoal: {
    title: (t) => t("pad.icehockey.phone.addGoal.title"),
    note: (setPiece, t) => t(setPiece === null ? "pad.icehockey.phone.addGoal.shot" : "pad.icehockey.phone.addGoal.penaltyShot"),
    add: (t) => t("pad.icehockey.phone.addGoal.add"),
    notNow: (t) => t("pad.icehockey.phone.addGoal.notNow"),
  },
  cardSavedAt: "class",
  sendsOff: ["game_misconduct", "match"],
  noMoreCards: [],
  outOfShootout: [],
  minutesChange: "all",
  servedByOf: ["bench_minor"],
  neverServes: "G",
  leftOut: [],
  breakIs: "digits",
  strengthColoured: true,
  words: {
    phaseName: (phase, t) => (phase === OVERTIME ? t("pad.icehockey.context.overtime") : periodName(phase, t)),
    breakWord: (after, next, t) => t(isOvertime(next) && !isOvertime(after) ? "pad.icehockey.context.overtime" : "pad.icehockey.phone.intermission"),
    next: (_next, t) => t("pad.icehockey.context.overtime"),
    // Both, because a language says it with the article or without.
    startOf: (next, t) => (next === OVERTIME ? t("pad.icehockey.phone.startOvertime") : t("pad.icehockey.phone.start", { period: periodName(next, t), thePeriod: thePeriod(next, t) })),
    endOf: (phase, t) => (phase === OVERTIME ? t("pad.icehockey.phone.endOvertime") : t("pad.phone.periodEnd", { period: phase })),
    endAsk: (phase, t) => t("pad.phone.end.period", { period: inSentence(phase, t) }),
    playing: (t) => t("pad.icehockey.phone.onTheIce"),
    thePeriod: inSentence,
    cardRecorded: (t) => t("pad.icehockey.phone.penaltyRecorded"),
    whoServes: (t) => t("pad.icehockey.phone.serves"),
    endEarly: { named: true, label: (who, t) => t("pad.icehockey.phone.endEarly", { player: who }) },
    extraAttempts: (t) => t("pad.phone.shootout.suddenDeath"),
    hasTaken: (t) => t("pad.phone.shootout.hasTaken"),
    atFloor: (time, t) => t("pad.icehockey.phone.atFloor", { time }),
    result: () => null,
  },
};
