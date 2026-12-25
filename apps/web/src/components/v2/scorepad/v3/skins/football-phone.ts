// Football on the phone pad (`SkinDefV3.phoneBoard`): the clock, a column for each team, and the key that ends the period. Plain data, no React.
// Which periods there are, which whistle is next, who may be booked and whether a substitution is left are the skin's own answers, and through them
// the engine's. This file only words them and puts them in place; it scores nothing.
import { compareGameTime } from "@seazn/engine/core";
import { footballPadRules } from "@seazn/engine/pad";
import { gameTimeOf, type GameTimeStamp } from "../clock";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard, PhoneClockFace, PhoneColumn, PhoneMark } from "../phone/types";
import { numberedName, shirtNumbersOf } from "../shirt-numbers";
import type { CandidateMeta, GuidedSheetSpec, GuidedSheetStep, PadHostView, SwapSlot } from "../types";
import {
  asState,
  buildFootballClock,
  buildSheets,
  buildSwap,
  CARD_TONES,
  cardPool,
  cardSheetKey,
  entrantOf,
  footballCandidateMeta,
  inPlay,
  legalPeriodMarkers,
  nameOf,
  periodEndSheet,
  phaseAllows,
  phaseLabel,
  readPhase,
  resolvePhase,
  SIDE_LABEL,
  SIDES,
  swapSlotId,
  vocabText,
  withinBand,
  type CardColor,
  type FootballStateShape,
  type Side,
  type TFn,
} from "./football";
import { clockPeriodsOf, matchClock, matchMinute } from "./football-match-time";
import { matchTimeCfgOf } from "./football-match-time-cfg";
import { subCapsOf } from "./football-subs";

type Shown = "yellow" | "red";
type Entry = PadHostView["events"][number];

/** What was recorded and not taken back, with what is still held on this pad. */
function standingEntries({ foldedEvents, events }: PadHostView): Entry[] {
  const all = foldedEvents ?? events;
  const takenBack = new Set(all.map(({ voids }) => voids));
  return all.filter(({ id, type }) => type !== "core.void" && !takenBack.has(id));
}

/**
 * The whistle that the match is still in the break of. The engine has no break: a whistle opens the next period at once. So the break lasts until
 * the clock of that period is started or a goal is scored in it, whichever is first, and nothing else ends it.
 *
 * Their own time says which period they are of, wherever they stand. One of the next period can stand before the whistle, when the whistle was taken
 * back and given again. One of the period that ended can stand after it, when another device saved it late. An entry without a time is of the period it
 * was recorded in.
 */
function breakAfter(entries: readonly Entry[], phase: string): string | null {
  const whistle = entries.findLastIndex(({ type }) => type === "football.period");
  if (whistle === -1) return null;
  const playedOn = entries.some(({ type, payload }, i) => {
    const { at, running } = payload as { at?: unknown; running?: unknown };
    return (type === "football.goal" || (type === "football.clock" && running === true)) && (gameTimeOf(at)?.period ?? (i > whistle ? phase : null)) === phase;
  });
  return playedOn ? null : ((entries[whistle]!.payload as { phase?: string }).phase ?? null);
}

/** Where the clock stood when play ended. Without a time in the last period: where that period began, as the clock over it read all along. */
function stoppedAt(state: FootballStateShape, periods: readonly string[]): GameTimeStamp {
  const last = state.periods?.at(-1)?.phase ?? periods[0]!;
  return state.asOf?.period === last ? state.asOf : { period: last, elapsed: 0 };
}

function clockFace(view: PadHostView, state: FootballStateShape, entries: readonly Entry[], t: TFn): PhoneClockFace {
  const phase = readPhase(state);
  const cfg = matchTimeCfgOf(view.cfg);
  const face = (elapsed: number) => matchClock({ period: phase, elapsed }, cfg);
  const atFloor = (elapsed: number) => t("pad.phone.clock.atFloor", { minute: matchMinute({ period: phase, elapsed }, cfg) });
  const period = phaseLabel(phase, view.cfg, t);
  // Over, or in the kicks: nothing is played on the clock.
  if (!inPlay(phase)) return { face, atFloor, shown: matchClock(stoppedAt(state, clockPeriodsOf(cfg)), cfg), words: period, started: false, button: null };

  const marker = breakAfter(entries, phase);
  const started = marker === null && view.clockAt !== undefined;
  // A whistle was taken back and an entry after it was not: the engine takes no time here, and the key under these words is off until it is gone.
  const noClock = buildFootballClock(view) === null;
  // The last whistle before extra time is "end of the match" in three languages: right on its key, and wrong over the Start of what comes next.
  const pause = marker === "FT" ? t("pad.football.phone.normalTimeOver") : vocabText("phase", marker, t);
  return {
    face,
    atFloor,
    shown: marker === null ? null : face(view.clockAt?.elapsed ?? 0),
    words: noClock ? t("pad.phone.clock.noClock") : (pause ?? period),
    started,
    button: { stopped: t(started ? "pad.phone.clock.resume" : "scorepad.clock.start"), running: t("scorepad.clock.pause") },
  };
}

/** How many cards of each colour, then who is in the sin bin. A second yellow counts as the red it is; the yellow before it stays one. */
function marksOf(view: PadHostView, state: FootballStateShape, side: Side, t: TFn): PhoneMark[] {
  const cards = (state.cards ?? []).filter((card) => card.side === side);
  const counted = (["yellow", "red"] as const).flatMap((colour): PhoneMark[] => {
    const look = CARD_TONES[colour].at(-1) as "caution" | "dismissal";
    const count = cards.filter(({ color }) => CARD_TONES[color as CardColor].at(-1) === look).length;
    return count === 0 ? [] : [{ look, text: String(count), says: `${vocabText("color", colour, t)}, ${count}` }];
  });

  const shirts = shirtNumbersOf(view.squads);
  const periods = clockPeriodsOf(matchTimeCfgOf(view.cfg));
  const binned = (state.squads?.[side]?.sinBin ?? []).map(({ person, expiresAt }): PhoneMark => {
    const bin = t("pad.football.panel.sinbin");
    const name = person === undefined ? null : nameOf(view, person, t);
    const shirt = person === undefined ? undefined : shirts[person];
    // The engine lets him back at the next entry with a time, so his place stays until then.
    const over = expiresAt !== undefined && view.clockAt !== undefined && compareGameTime(expiresAt, view.clockAt, [...periods, expiresAt.period]) <= 0;
    const served = over ? [t("pad.football.phone.binOver")] : [];
    return {
      look: "plain",
      text: [shirt === undefined ? (name ?? bin) : `#${shirt}`, ...served].join(" · "),
      says: [bin, ...(name === null ? [] : [numberedName(name, person!, shirts)]), ...served].join(", "),
    };
  });
  return [...counted, ...binned];
}

const sheetKey = (side: Side, colour: Shown): string => `card:${side}:${colour}`;

/**
 * Who the card is for, and with nobody to name what it was for. *Don't know* is for a number nobody saw and for a coach, who is not in the list: that
 * entry has no name, and a yellow without one is nobody's second. Null: nobody is left who could get one.
 */
function cardSheet(view: PadHostView, state: FootballStateShape, side: Side, colour: Shown, at: GameTimeStamp | undefined, t: TFn): GuidedSheetSpec | null {
  // A red's people are everybody who is still in the match.
  const { pitch, bench, sinBin, noLineup } = cardPool(state, side, "red");
  if (!noLineup && pitch.length + bench.length + sinBin.length === 0) return null;
  const onYellow = cardPool(state, side, "second_yellow");
  const second = new Set(colour === "yellow" ? [...onYellow.pitch, ...onYellow.bench, ...onYellow.sinBin] : []);
  const meta: Record<string, CandidateMeta> = { ...footballCandidateMeta(view.squads, side, t) };
  for (const id of second) meta[id] = { ...meta[id], tag: vocabText("color", "second_yellow", t) };
  const who: GuidedSheetStep = {
    id: "person",
    kind: "person",
    title: "pad.hockey.dock.suspension.title",
    pool: "all",
    side,
    groups: [{ ids: pitch }, { heading: t("pad.phone.bench"), ids: bench }, { heading: t("pad.football.panel.sinbin"), ids: sinBin }],
    candidateMeta: meta,
    optional: true,
    noneLabel: "pad.phone.ask.dontKnow",
  };
  return {
    event: "football.card",
    steps: noLineup ? buildSheets(view, t)[cardSheetKey(side)]!.steps.filter(({ id }) => id === "reason") : [who],
    buildPayload: ({ person, reason }) => ({
      by: entrantOf(state, side),
      color: person !== undefined && second.has(person) ? "second_yellow" : colour,
      ...(person ? { person } : {}),
      ...(reason ? { reason } : {}),
      ...(at === undefined ? {} : { at }),
    }),
  };
}

/** Whether a team's substitutions can run out in this match: who was taken off may not come back, or the stops to change players are counted. */
const canRunOut = (cfg: unknown, phase: string): boolean => !footballPadRules.reentryAllowed(cfg) || subCapsOf(cfg, phase).subWindows !== undefined;

function columnOf(view: PadHostView, state: FootballStateShape, side: Side, swaps: readonly SwapSlot[], t: TFn): { column: PhoneColumn; hidden: string[] } {
  const phase = readPhase(state);
  const name = view.entrantNames[side] || t(SIDE_LABEL[side]);
  const says = (what: string) => t("pad.phone.forTeam", { what, team: name });
  const offered = (type: string) => phaseAllows(type, phase, view.cfg) && withinBand(type, view.band);
  const goal = t("pad.football.action.goal");
  const column = {
    side,
    name,
    score: String(state.goals?.[side] ?? 0),
    marks: marksOf(view, state, side, t),
    main: offered("football.goal") ? { id: `goal-${side}`, label: goal, says: says(goal), press: { tile: `goal-${side}` } } : null,
  };

  const cards = (offered("football.card") ? (["yellow", "red"] as const) : []).map((colour): PhoneBoardKey => {
    const label = vocabText("color", colour, t)!;
    return {
      id: `${colour}-${side}`,
      label,
      says: says(label),
      press: { sheet: sheetKey(side, colour) },
      mark: CARD_TONES[colour].at(-1) as "caution" | "dismissal",
      covers: [cardSheetKey(side), "football.card"],
    };
  });
  if (!offered("football.sub")) return { column: { ...column, small: cards, note: null }, hidden: [] };

  const tile = swapSlotId(side);
  const swap = swaps.find(({ id }) => id === tile);
  const canChange = swap?.policyOk === true && (swap.candidates ?? []).some((id) => swap.blocked?.[id] === undefined);
  if (canChange) {
    const key: PhoneBoardKey = { id: tile, label: t("pad.football.phone.sub"), says: says(t("pad.football.action.sub")), press: { tile }, glyph: "swap" };
    // The note's row is there before there is anything to say in it, so no key moves when there is.
    return { column: { ...column, small: [...cards, key], note: canRunOut(view.cfg, phase) ? "" : null }, hidden: [] };
  }
  // Nobody to name will not change, so the cards take the room. Substitutions used up can come back, with an Undo or in extra time: the place stays.
  const { noLineup } = cardPool(state, side, "red");
  return {
    column: { ...column, small: noLineup ? cards : [...cards, null], note: t(noLineup ? "pad.phone.noLineup" : "pad.football.phone.noSubs") },
    hidden: [tile, "football.sub"],
  };
}

export function footballPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  const padPhase = resolvePhase(view);
  if (padPhase === "pre") return null;
  const state = asState(view.state);
  const entries = standingEntries(view);
  const swaps = buildSwap(view, t);
  const [home, away] = [columnOf(view, state, "home", swaps, t), columnOf(view, state, "away", swaps, t)];
  const shared = { undo: "line", question: null, extraActions: [], players: null } as const;
  const clock = clockFace(view, state, entries, t);
  const board: PhoneClockBoard = { kind: "clock", clock, columns: [home.column, away.column] };
  if (padPhase === "post") return { ...shared, board, rows: [], result: outcomeLine(view, state, t) };

  const [marker] = legalPeriodMarkers(readPhase(state), view.cfg);
  const markerName = vocabText("phase", marker, t) ?? "";
  const end: PhoneBoardKey[] = marker === undefined ? [] : [
    {
      id: "period-end",
      label: markerName,
      says: markerName,
      // Right after the start there is nothing to end, and a second tap of the one that started the match would land on it.
      press: entries.at(-1)?.type === "core.start" ? null : { sheet: `period-end:${marker}` },
      covers: ["period", "football.period"],
    },
  ];
  return {
    ...shared,
    board,
    rows: [{ height: "action", keys: [...end.map((board) => ({ board })), { control: "more" }] }],
    result: null,
    hidden: [...home.hidden, ...away.hidden],
    sheets: (at) => {
      const sheets: Record<string, GuidedSheetSpec> = marker === undefined ? {} : { [`period-end:${marker}`]: periodEndSheet(view, t, marker, at) };
      for (const side of SIDES) {
        for (const colour of ["yellow", "red"] as const) {
          const sheet = cardSheet(view, state, side, colour, at, t);
          if (sheet !== null) sheets[sheetKey(side, colour)] = sheet;
        }
      }
      return sheets;
    },
  };
}
