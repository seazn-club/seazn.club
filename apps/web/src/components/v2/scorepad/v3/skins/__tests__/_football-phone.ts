// Football on the phone pad, for its tests: a match as a strict fold of the entries beside it, the board over it, and the sheets answered as a scorer
// does. A helper, not a suite.
import { foldMatch, initSquads, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { FidelityBand, ModuleEvent } from "@seazn/engine/sport";
import { football, type FootballCfg, type FootballState } from "@seazn/engine/sports/football";
import { makeEnvelope } from "@seazn/engine/testkit";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect } from "vitest";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { footballCfg, lineupsFor } from "../../__tests__/_football-fold";
import type { GameTimeStamp } from "../../clock";
import { answerStep, initialSheetState } from "../../guided-sheet";
import { ClockBoard } from "../../phone/clock-board";
import { fitClockBoard } from "../../phone/fit-clock-board";
import { boardKeys } from "../../phone/place-keys";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard } from "../../phone/types";
import type { GuidedSheetSpec, PadHostView } from "../../types";
import type { TFn } from "../football";
import { footballPhoneBoard } from "../football-phone";

export const say = (dict: unknown): TFn => (key, vars) => tRuntime(dict as Dict, key as MessageKey, vars);
export const t = say(uiEn);
export const SIDES = ["home", "away"] as const;
export const BANDS: readonly FidelityBand[] = [0, 1, 2, 3];
export const LEAGUE = footballCfg();
export const QUARTERS = footballCfg({ halves: 4, halfMinutes: 15 });
export const KNOCKOUT = footballCfg({ extraTime: { enabled: true, halfMinutes: 15 }, shootout: true });

/** Shirt 8 is `H-p8`, as on a team sheet that counts from 1. */
export const numbered = (pair: LineupPair): LineupPair => {
  const shirts = (team: LineupPair["home"]) => ({ ...team, slots: team.slots.map((slot, i) => ({ ...slot, squadNumber: i + 1 })) });
  return { home: shirts(pair.home), away: shirts(pair.away) };
};
export const NO_LINEUP: LineupPair = { home: { entrantId: "H", slots: [] }, away: { entrantId: "A", slots: [] } };

export type Entry = readonly [type: string, payload?: Record<string, unknown>, voids?: string];
export const at = (period: string, elapsed: number): GameTimeStamp => ({ period, elapsed });
export const clock = (period: string, elapsed: number, running: boolean): Entry => ["football.clock", { at: at(period, elapsed), running }];
export const whistle = (phase: string): Entry => ["football.period", { phase }];
export const goal = (by: "H" | "A", more: Record<string, unknown> = {}): Entry => ["football.goal", { by, ...more }];
export const card = (person: string, color: string): Entry => ["football.card", { by: person.slice(0, 1), color, person }];
export const sub = (off: string, on: string): Entry => ["football.sub", { by: off.slice(0, 1), off, on }];
/** Takes back the nth entry of the list. */
export const undo = (nth: number): Entry => ["core.void", {}, `e-${nth}`];

export type Over = Partial<PadHostView> & { cfg?: FootballCfg; lineups?: LineupPair };
/** The pad after the start and these entries, each of which the engine took as a new one. Null: before the start. */
export function viewOf(entries: readonly Entry[] | null, { cfg = LEAGUE, lineups = numbered(lineupsFor(cfg)), ...over }: Over = {}): PadHostView {
  const all: Entry[] = entries === null ? [] : [["core.start"], ...entries];
  const events: EventEnvelope[] = all.map(([type, payload = {}, voids], seq) => makeEnvelope(seq, { type, payload } as ModuleEvent, voids));
  return {
    cfg,
    state: foldMatch(football, cfg, lineups, events, { strictFromSeq: 0 }),
    summary: {},
    phase: "live",
    band: 3,
    entitlements: {},
    personNames: { "H-p8": "Novak" },
    squads: initSquads(lineups),
    events,
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: { home: "Westbrook FC", away: "Harbour Town" },
    ...over,
  };
}
export const phaseOf = (view: PadHostView) => (view.state as FootballState).phase;
export const specOf = (view: PadHostView, tell: TFn = t): PhoneBoardSpec => {
  const built = footballPhoneBoard(view, tell);
  expect(built, "a board to draw").not.toBeNull();
  return built!;
};
export const boardOf = (view: PadHostView, tell: TFn = t) => specOf(view, tell).board as PhoneClockBoard;
export const column = (view: PadHostView, side: "home" | "away") => boardOf(view).columns[side === "home" ? 0 : 1];
/** What the place under the digits says, whether this period's clock was started, what stands in for the time, and what the key says while it stands. */
export const clockSays = (view: PadHostView) => {
  const { words, started, shown, button } = boardOf(view).clock;
  return [words, started, shown, button?.stopped];
};
/** The board as a phone this high draws it. */
export const drawnAt = (view: PadHostView, height: number, tell: TFn = t): string =>
  renderToStaticMarkup(createElement(ClockBoard, { board: boardOf(view, tell), fit: fitClockBoard(height), clock: null, covered: false, off: ({ press }: PhoneBoardKey) => press === null, onPress: () => {}, result: null, t: tell }));
export const smallIds = (view: PadHostView, side: "home" | "away") => column(view, side).small.map((key) => key?.id ?? null);
export const keyOf = (view: PadHostView, id: string): PhoneBoardKey => {
  const key = boardKeys(specOf(view)).find((one) => one.id === id);
  expect(key, `${id} is on the board`).toBeDefined();
  return key!;
};
/** The sheet a key opens, pressed at this time. */
export const sheetOf = (view: PadHostView, id: string, pressed?: GameTimeStamp): GuidedSheetSpec => {
  const { press } = keyOf(view, id);
  const sheet = press !== null && "sheet" in press ? specOf(view).sheets!(pressed)[press.sheet] : undefined;
  expect(sheet, `${id} opens a sheet the board has`).toBeDefined();
  return sheet!;
};
/** Answers it step by step, as the sheet does, and gives the entry. */
export const answered = (sheet: GuidedSheetSpec, ...answers: string[]): Entry => {
  let state = initialSheetState();
  for (const [i, answer] of answers.entries()) {
    const next = answerStep(sheet, state, answer);
    expect(next.done, `${sheet.event} is answered after ${answers.length}`).toBe(i === answers.length - 1);
    if (next.done) return [next.event.type, next.event.payload as Record<string, unknown>];
    state = next.state;
  }
  throw new Error("no answer was given");
};
