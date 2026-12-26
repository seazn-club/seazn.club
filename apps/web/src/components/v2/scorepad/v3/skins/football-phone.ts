// Football on the phone pad (`SkinDefV3.phoneBoard`): the clock, a column for each team, and the key that ends the period. Plain data, no React.
// Which periods there are, which whistle is next, who may be booked and whether a substitution is left are the skin's own answers, and through them
// the engine's. This file only words them and puts them in place; it scores nothing.
import { compareGameTime } from "@seazn/engine/core";
import { footballPadRules } from "@seazn/engine/pad";
import { football as footballModule } from "@seazn/engine/sports/football";
import type { MessageKey } from "@/lib/messages";
import { gameTimeOf, type GameTimeStamp } from "../clock";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard, PhoneClockFace, PhoneColumn, PhoneFollowUp, PhoneFollowUpRow, PhoneMark } from "../phone/types";
import { byShirt, numberedName, shirtNumbersOf, type ShirtNumbers } from "../shirt-numbers";
import type { CandidateMeta, GuidedSheetSpec, GuidedSheetStep, PadHostView, SwapSlot } from "../types";
import {
  asState,
  buildFootballClock,
  buildRetirementSlots,
  buildSwap,
  CARD_TONES,
  cardPool,
  cardSheetKey,
  entrantOf,
  footballCandidateMeta,
  inPlay,
  legalPeriodMarkers,
  nameOf,
  penaltySheet,
  periodEndSheet,
  phaseAllows,
  phaseLabel,
  readPhase,
  resolvePhase,
  SIDE_LABEL,
  SIDES,
  squadOf,
  swapSlotId,
  vocabKey,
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
import { ownGoalPayload } from "./own-goal";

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

const teamOf = (view: PadHostView, side: Side, t: TFn): string => view.entrantNames[side] || t(SIDE_LABEL[side]);

/** The answer that leaves the offence out. */
const NO_REASON = "none";
const offenceStep = (when?: (answers: Readonly<Record<string, string>>) => boolean): GuidedSheetStep => ({
  id: "reason",
  when,
  kind: "choice",
  title: "pad.football.sheet.card.reason.title",
  options: [{ id: NO_REASON, label: "pad.phone.ask.noReason" }, ...footballPadRules.cardReasons.map((reason) => ({ id: reason, label: vocabKey("reason", reason) ?? reason }))],
});
const offenceOf = (reason: string | undefined) => (reason === undefined || reason === NO_REASON ? {} : { reason });

/** A sheet as the phone draws it: its people by shirt number, and its entry with the time of the press that opened it. */
const forPhone = ({ buildPayload, steps, ...sheet }: GuidedSheetSpec, at: GameTimeStamp | undefined, shirts: ShirtNumbers): GuidedSheetSpec => ({
  ...sheet,
  steps: steps.map((step) => {
    if (step.kind !== "person") return step;
    const { candidates, groups } = step;
    return { ...step, candidates: candidates && byShirt(candidates, shirts), groups: groups?.map(({ ids, ...group }) => ({ ...group, ids: byShirt(ids, shirts) })) };
  }),
  buildPayload: (answers) => ({ ...buildPayload(answers), ...(at === undefined ? {} : { at }) }),
});

const sheetKey = (side: Side, colour: Shown): string => `card:${side}:${colour}`;

/**
 * Who the card is for, and what it was for where there is no name: the team gave no line-up, or nobody knows. A named card is asked that after it is
 * recorded (`offenceQuestion`). *Don't know* is for a number nobody saw and for a coach, who is not in the list: that entry has no name, and a yellow
 * without one is nobody's second.
 */
function cardSheet(view: PadHostView, state: FootballStateShape, side: Side, colour: Shown, t: TFn): GuidedSheetSpec {
  // A red's people are everybody who is still in the match.
  const { pitch, bench, sinBin, noLineup } = cardPool(state, side, "red");
  const onYellow = cardPool(state, side, "second_yellow");
  const second = new Set(colour === "yellow" ? [...onYellow.pitch, ...onYellow.bench, ...onYellow.sinBin] : []);
  const meta: Record<string, CandidateMeta> = { ...footballCandidateMeta(view.squads, side, t) };
  for (const id of second) meta[id] = { ...meta[id], tag: t("pad.football.phone.secondYellow") };
  const title = "pad.hockey.dock.suspension.title";
  const who: GuidedSheetStep = {
    id: "person",
    kind: "person",
    title,
    pool: "all",
    side,
    groups: [{ ids: pitch }, { heading: t("pad.phone.bench"), ids: bench }, { heading: t("pad.football.panel.sinbin"), ids: sinBin }],
    candidateMeta: meta,
    optional: true,
    noneLabel: "pad.phone.ask.dontKnow",
  };
  // Everybody was sent off. It says so, and there is nothing to tap.
  const nobody: GuidedSheetStep = { id: "nobody", kind: "choice", title, options: [], hintKey: "pad.football.context.card.blocked.nobodyOnPitch" };
  return {
    event: "football.card",
    steps: noLineup ? [offenceStep()] : pitch.length + bench.length + sinBin.length === 0 ? [nobody] : [who, offenceStep(({ person }) => person === "")],
    buildPayload: ({ person, reason }) => ({
      by: entrantOf(state, side),
      color: person !== undefined && second.has(person) ? "second_yellow" : colour,
      ...(person ? { person } : {}),
      ...offenceOf(reason),
    }),
  };
}

/** Whether the engine takes this entry now, at this level of detail. */
const isOffered = (view: PadHostView, phase: string) => (type: string) => phaseAllows(type, phase, view.cfg) && withinBand(type, view.band);

/**
 * More's rows, in the capture app's order, and the sheets they open. A row that could not be used is not among them: no sin bin in a match without one,
 * and nobody to send there or to call injured on an empty pitch. Whoever is in the bin has a way back, whatever the match's rules say.
 */
function moreOf(view: PadHostView, state: FootballStateShape, t: TFn): { rows: PhoneBoardKey[]; sheets: Record<string, GuidedSheetSpec> } {
  const phase = readPhase(state);
  const offered = isOffered(view, phase);
  const cfg = matchTimeCfgOf(view.cfg);
  const shirts = shirtNumbersOf(view.squads);
  const rows: PhoneBoardKey[] = [];
  const sheets: Record<string, GuidedSheetSpec> = {};
  const add = (kind: string, side: Side, what: string, rest: Pick<PhoneBoardKey, "press" | "covers">, who?: string) => {
    const team = teamOf(view, side, t);
    const says = t("pad.phone.forTeam", { what: who === undefined ? what : `${what}, ${who}`, team });
    rows.push({ id: `${kind}-${side}`, label: what, note: who ?? team, says, ...rest });
  };
  const ask = (kind: string, side: Side, what: string, sheet: GuidedSheetSpec, covers: string[]) => {
    sheets[`${kind}:${side}`] = sheet;
    add(kind, side, what, { press: { sheet: `${kind}:${side}` }, covers });
  };
  const fromPitch = (side: Side, title: MessageKey, id: string): GuidedSheetStep => ({
    id,
    kind: "person",
    title,
    pool: "onfield",
    side,
    candidates: squadOf(state, side).onPitch,
    candidateMeta: footballCandidateMeta(view.squads, side, t),
    optional: true,
    noneLabel: "pad.phone.ask.dontKnow",
  });

  if (offered("football.penalty")) {
    for (const side of SIDES) ask("penalty", side, t("pad.football.action.penalty"), penaltySheet(view, t, side), ["penalty", "football.penalty"]);
  }
  if (cfg.sinBinMinutes !== undefined && offered("football.sinbin.start")) {
    for (const side of SIDES) {
      const { noLineup } = cardPool(state, side, "red");
      if (!noLineup && squadOf(state, side).onPitch.length === 0) continue;
      const sheet: GuidedSheetSpec = {
        event: "football.sinbin.start",
        steps: [...(noLineup ? [] : [fromPitch(side, "pad.football.dock.person", "person")]), offenceStep()],
        buildPayload: ({ person, reason }) => ({ by: entrantOf(state, side), ...(person ? { person } : {}), ...offenceOf(reason) }),
      };
      ask("bin", side, t("pad.football.action.sinbinStart"), sheet, ["football.sinbin.start"]);
    }
  }
  if (offered("football.sinbin.end")) {
    for (const side of SIDES) {
      for (const [i, { person }] of (state.squads?.[side]?.sinBin ?? []).entries()) {
        const event = { type: "football.sinbin.end", payload: { by: entrantOf(state, side), ...(person === undefined ? {} : { person }) } };
        const who = person === undefined ? undefined : numberedName(nameOf(view, person, t), person, shirts);
        add(`back-${person ?? i}`, side, t("pad.football.phone.binBack"), { press: { event }, covers: ["football.sinbin.end"] }, who);
      }
    }
  }
  if (offered("football.shot")) {
    const outcomes = footballModule.padSpec!(cfg).panels.flatMap(({ actions }) => actions).filter(({ type }) => type === "football.shot")
      .flatMap(({ fields }) => fields.flatMap((field) => (field.kind === "enum" && field.path === "outcome" ? field.values : [])));
    // A goal has its own key. This is for the few who count it as a shot as well.
    const goalLast = [...outcomes.filter((outcome) => outcome !== "scored"), "scored"];
    for (const side of SIDES) {
      const sheet: GuidedSheetSpec = {
        event: "football.shot",
        steps: [
          ...(squadOf(state, side).onPitch.length === 0 ? [] : [fromPitch(side, "pad.phone.ask.whoTookIt", "taker")]),
          { id: "outcome", kind: "choice", title: "pad.football.sheet.penalty.outcome.title", options: goalLast.map((id) => ({ id, label: vocabKey("outcome", id) ?? id })) },
        ],
        buildPayload: ({ taker, outcome }) => ({ by: entrantOf(state, side), ...(taker ? { taker } : {}), outcome }),
      };
      ask("shot", side, t("pad.football.action.shot"), sheet, ["football.shot"]);
    }
  }
  for (const { id: tile, side } of buildRetirementSlots(view, t)) add("retire", side, t("pad.retirement.action"), { press: { tile } });
  return { rows, sheets };
}

/** Whether a team's substitutions can run out in this match: who was taken off may not come back, or the stops to change players are counted. */
const canRunOut = (cfg: unknown, phase: string): boolean => !footballPadRules.reentryAllowed(cfg) || subCapsOf(cfg, phase).subWindows !== undefined;

function columnOf(view: PadHostView, state: FootballStateShape, side: Side, swaps: readonly SwapSlot[], t: TFn): { column: PhoneColumn; hidden: string[] } {
  const phase = readPhase(state);
  const name = teamOf(view, side, t);
  const says = (what: string) => t("pad.phone.forTeam", { what, team: name });
  const offered = isOffered(view, phase);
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
  const more = moreOf(view, state, t);
  const covered = new Set(more.rows.flatMap(({ covers }) => covers ?? []));
  return {
    ...shared,
    board,
    rows: [{ height: "action", keys: [...end.map((board) => ({ board })), { control: "more" }] }],
    result: null,
    more: more.rows,
    // The engine has its sin-bin entries in every match, also where the rules have none.
    hidden: [...home.hidden, ...away.hidden, ...["football.sinbin.start", "football.sinbin.end"].filter((type) => !covered.has(type))],
    sheets: (at) => {
      const shirts = shirtNumbersOf(view.squads);
      const sheets: Record<string, GuidedSheetSpec> = marker === undefined ? {} : { [`period-end:${marker}`]: periodEndSheet(view, t, marker, at) };
      for (const side of SIDES) {
        for (const colour of ["yellow", "red"] as const) sheets[sheetKey(side, colour)] = forPhone(cardSheet(view, state, side, colour, t), at, shirts);
      }
      for (const [key, sheet] of Object.entries(more.sheets)) sheets[key] = forPhone(sheet, at, shirts);
      return sheets;
    },
  };
}

/** Who scored, then who assisted. An own goal is by the other team, so its own question has their players; it has no assist, and neither has a penalty. */
function goalQuestion(view: PadHostView, state: FootballStateShape, side: Side, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  const { scorer, assist, ownGoal, penalty } = payload;
  const other = side === "home" ? "away" : "home";
  // The engine takes a scorer from the pitch only. Nobody there: nothing to ask.
  const people = byShirt(squadOf(state, side).onPitch, shirtNumbersOf(view.squads)).filter((id) => id !== scorer);
  if (people.length === 0) return null;
  const meta = footballCandidateMeta(view.squads, side, t);
  const rowsFor = (field: "scorer" | "assist") =>
    people.map((id): PhoneFollowUpRow => ({ id, label: nameOf(view, id, t), lead: meta[id]?.lead, answer: (given) => ({ ...given, [field]: id }) }));
  const dontKnow = t("pad.phone.ask.dontKnow");

  if (scorer !== undefined) {
    if (assist !== undefined || ownGoal === true || penalty === true) return null;
    const note = t("pad.phone.note.scoredBy", { name: nameOf(view, String(scorer), t) });
    return { id: "assist", title: t("pad.football.dock.goal.assist.title"), note, switches: [], groups: [{ rows: rowsFor("assist") }], skip: t("pad.phone.ask.noAssist") };
  }
  if (ownGoal === true) {
    const note = t("pad.phone.note.goalFor", { team: teamOf(view, other, t) });
    return { id: "own-goal", title: t("pad.phone.ask.whoPutItIn"), note, switches: [], groups: [{ rows: rowsFor("scorer") }], skip: dontKnow };
  }
  const own: PhoneFollowUpRow = {
    id: "own-goal",
    label: t("pad.football.dock.ownGoal"),
    note: teamOf(view, other, t),
    answer: (given) => ownGoalPayload(given, { home: entrantOf(state, "home"), away: entrantOf(state, "away") }, { ownGoal: true }, ["scorer", "assist", "penalty"]),
  };
  return {
    id: "scorer",
    title: t("pad.phone.ask.whoScored"),
    note: `${teamOf(view, side, t)}. ${t("pad.phone.note.goalRecorded")}`,
    switches: [{ id: "penalty", label: t("pad.football.dock.penalty"), on: penalty === true, answer: ({ penalty: on, ...rest }) => (on === true ? rest : { ...rest, penalty: true }) }],
    groups: [{ rows: [...rowsFor("scorer"), own] }],
    skip: dontKnow,
  };
}

/**
 * What a card was for, once it is recorded. A card without a name was asked that before (`cardSheet`), and has no question here: what it lacks is the
 * name, and the names are behind *Add detail*.
 */
function offenceQuestion(view: PadHostView, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  if (typeof payload.person !== "string" || payload.reason !== undefined) return null;
  const rows = footballPadRules.cardReasons.map((reason): PhoneFollowUpRow => ({ id: reason, label: vocabText("reason", reason, t) ?? reason, answer: (given) => ({ ...given, reason }) }));
  const card = t("pad.phone.forTeam", { what: vocabText("color", payload.color, t) ?? "", team: nameOf(view, payload.person, t) });
  return { id: "offence", title: t("pad.football.sheet.card.reason.title"), note: `${card}. ${t("pad.phone.note.cardRecorded")}`, switches: [], groups: [{ rows }], skip: t("pad.phone.ask.noReason") };
}

/** What the pad asks after an entry that counts already (`SkinDefV3.phoneFollowUp`). Null: nothing, or nothing more. */
export function footballFollowUp(eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  const state = asState(view.state);
  const side = SIDES.find((one) => entrantOf(state, one) === payload.by);
  // Below the level that records players there are no names to ask for.
  if (side === undefined || view.band < 2) return null;
  if (eventType === "football.goal") return goalQuestion(view, state, side, payload, t);
  if (eventType === "football.card") return offenceQuestion(view, payload, t);
  return null;
}
