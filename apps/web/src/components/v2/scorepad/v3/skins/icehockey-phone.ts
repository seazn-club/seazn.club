// v3/skins/icehockey-phone.ts — what is ice hockey's alone on the phone pad. Everything else is `period-phone.ts`, which names no sport.
//
// It never imports `icehockey.tsx`: that file imports this one.
import { icehockeyPadRules } from "@seazn/engine/pad";
import { icehockey } from "@seazn/engine/sports/icehockey";
import type { MessageKey } from "@/lib/messages";
import { clockDirectionOf } from "@/lib/sport-clock";
import { SIDE_WORD_KEY } from "../side-words";
import type { PadHostView } from "../types";
import { ahead, periodName, thePeriod, type PeriodPhoneFacts } from "./period-phone";
import { SHOOTOUT_PHASE, asCfg, asState, asSummary, officialScoreOf, readPhase, type TFn } from "./period-shared";

/** Penalties that are told by a word and not by their minutes: a substitute comes on for the first two, and the third is for the rest of the match. */
const MARKS: Readonly<Record<string, MessageKey>> = {
  misconduct: "pad.icehockey.phone.mark.misconduct",
  game_misconduct: "pad.icehockey.phone.mark.gameMisconduct",
  match: "pad.icehockey.phone.mark.match",
};

/** An overtime of one period. One of several numbers them, and then each token is its name. */
const OVERTIME = "OT";
const isOvertime = (phase: string): boolean => phase.startsWith(OVERTIME);
const inSentence = (phase: string, t: TFn): string => (phase === OVERTIME ? t("pad.icehockey.phone.theOvertime") : thePeriod(phase, t));

/** Whether a level score after overtime means that nobody scored in it. One that is played to its end can have a goal for each team. */
const isSuddenDeath = (view: PadHostView): boolean => isOvertime(readPhase(view.state)) && asCfg(view.cfg).overtime?.kind === "sudden_death";
const scoreOf = (view: PadHostView): readonly [home: number, away: number] => [Number(officialScoreOf(view, "home")), Number(officialScoreOf(view, "away"))];

/** By the way the match was won. Any other (a forfeit, an abandoned match) is no "won 3–2". */
const WON: Readonly<Record<string, MessageKey>> = { regulation: "pad.phone.won", extra_time: "pad.icehockey.phone.won.overtime", shootout: "pad.icehockey.phone.won.shootout" };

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
  // IIHF Official Rule Book, 84.4 (III): neither a skater "whose penalty had not been completed when the Overtime period ended" nor one who serves a penalty
  // given in the shoot-out.
  outOfShootout: { given: "all", unserved: true },
  minutesChange: "all",
  servedByOf: ["bench_minor"],
  neverServes: "G",
  leftOut: [],
  breakIs: "digits",
  strengthColoured: true,
  words: {
    phaseName: (phase, t) => (phase === OVERTIME ? t("pad.icehockey.context.overtime") : periodName(phase, t)),
    breakWord: (after, next, t) => t(isOvertime(next) && !isOvertime(after) ? "pad.icehockey.context.overtime" : "pad.icehockey.phone.intermission"),
    // Both, because a language says it with the article or without.
    startOf: (next, t) => (next === OVERTIME ? t("pad.icehockey.phone.startOvertime") : t("pad.icehockey.phone.start", { period: periodName(next, t), thePeriod: thePeriod(next, t) })),
    endOf: (phase, t) => (phase === OVERTIME ? t("pad.icehockey.phone.endOvertime") : t("pad.phone.periodEnd", { period: phase })),
    // After overtime the match can go on to the shoot-out, and its key says "End overtime", not "Full time".
    endAsk: (phase, ends, t) => (ends && !isOvertime(phase) ? t("pad.phone.end.match") : t("pad.phone.end.period", { period: inSentence(phase, t) })),
    timeLeft: (time, t) => t("pad.icehockey.phone.end.left", { time }),
    breakNext: (t) => t("pad.icehockey.phone.end.intermission"),
    levelNext(view, next, t) {
      if (next !== SHOOTOUT_PHASE) return t("pad.icehockey.phone.end.overtime", { score: scoreOf(view).join("–") });
      return t(isSuddenDeath(view) ? "pad.icehockey.phone.end.noGoal" : "pad.icehockey.phone.end.shootoutNext");
    },
    playing: (t) => t("pad.icehockey.phone.onTheIce"),
    thePeriod: inSentence,
    cardRecorded: (t) => t("pad.icehockey.phone.penaltyRecorded"),
    whoServes: (t) => t("pad.icehockey.phone.serves"),
    endEarly: { named: true, label: (who, t) => t("pad.icehockey.phone.endEarly", { player: who }) },
    shootoutScore: (score, t) => t("pad.icehockey.phone.shootout.matchScore", { score }),
    extraAttempts: (t) => t("pad.icehockey.phone.shootout.extra"),
    hasTaken: (t) => t("pad.icehockey.phone.shootout.hasShot"),
    outOfShootout: (t) => t("pad.icehockey.phone.shootout.mayNotShoot"),
    atFloor: (time, t) => t("pad.icehockey.phone.atFloor", { time }),
    // The winner of a shoot-out has one goal more than was scored: the official score has it, the goals of the state do not.
    result(view, t) {
      const { outcome } = asState(view.state);
      const won = outcome?.kind === "win" ? WON[outcome.method ?? ""] : undefined;
      if (won === undefined) return null;
      const { winner, score } = ahead(...scoreOf(view));
      const line = t(won, { team: t(SIDE_WORD_KEY[winner]), score });
      const attempts = asSummary(view.summary).detail?.shootout;
      if (outcome?.method !== "shootout" || attempts === undefined) return { line };
      return { line, note: t("pad.icehockey.phone.shootout.score", { score: ahead(attempts.home ?? 0, attempts.away ?? 0).score }) };
    },
  },
};
