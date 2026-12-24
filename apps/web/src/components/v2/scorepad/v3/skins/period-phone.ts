// v3/skins/period-phone.ts — the phone pad's board of a period sport: a clock over two teams, each with its running cards and its keys. One
// builder for all of them. It names no sport: what only one of them has comes in as `PeriodPhoneFacts` (`hockey-phone.ts`), and what it has to
// ask "which sport is this?" for is a fact that is missing. No rule is typed here either: periods, lengths, classes and who is short come from the
// engine, the skin's spec and the match's config. Pure data: nothing here sends an entry.
//
// THE KEYS SAY WHAT THEY OPEN, AND THE SHEETS COME LATER: `goal:<side>`, `card:<side>` and `period-end:<phase>` (Task 10), the questions after an
// entry (10), More's own rows (11), the board of the shoot-out (12). Until all four are here no skin may use this.
import { playingSquad } from "@seazn/engine/core";
import { interpolate } from "@/lib/i18n-runtime";
import { formatClock } from "../clock";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard, PhoneClockFace, PhoneColumn, PhoneKey, PhoneMark, PhonePress, PhoneRow } from "../phone/types";
import { RETIREMENT_TYPE, retireSlotId } from "../retirement-slot";
import { SIDE_WORD_KEY } from "../side-words";
import type { PadHostView } from "../types";
import { breakAfter, nowOf, runningCards, strengthNow, type PeriodModule, type RunningCard } from "./period-live";
import {
  SHOOTOUT_PHASE,
  SIDES,
  SWAP_TYPE,
  asCfg,
  asState,
  bandsOf,
  buildClock,
  classLabel,
  entrantOf,
  eventTypesOf,
  isPlayPhaseToken,
  nextAdvanceOf,
  officialScoreOf,
  phaseAllows,
  phaseLabel,
  readPhase,
  resolvePhase,
  standingOf,
  suspensionSheetKey,
  swapSlotId,
  whistleAt,
  type PeriodSkinSpec,
  type Side,
  type TFn,
} from "./period-shared";
import { faceSeconds, periodLengths } from "./period-time";

// ---------------------------------------------------------------------------
// Task 7 moves this block to ../phone/types.ts, each field onto the type it extends here, and deletes it.
// ---------------------------------------------------------------------------

export interface PeriodMark extends Omit<PhoneMark, "look"> {
  look: PhoneMark["look"] | "advisory";
  /** Absent: the little card. */
  shape?: "triangle" | "square" | "circle";
}
export interface PeriodKey extends PhoneBoardKey {
  /** The end of the period, once its time is played. */
  lit?: true;
}
export interface PeriodClockFace extends PhoneClockFace {
  /** After the words, once: "11 v 10". `coloured`: each number in its team's colour. */
  beside?: { home: string; away: string; coloured: boolean; says: string };
  /** The period's length: the face goes down from it, and so do the steps of Correct the clock. */
  countsDownFrom?: number;
}
export interface PeriodColumn extends PhoneColumn {
  /** Two lines of fixed height between the name and the main key, drawn also when empty. `rest`: at the end of the second. `marks` is [] then. */
  running?: { lines: readonly [PeriodMark | null, PeriodMark | null]; rest: string | null };
}
export type PeriodRow = Omit<PhoneRow, "keys"> & { keys: readonly (Exclude<PhoneKey, { board: PhoneBoardKey }> | { board: PeriodKey })[] };
export interface PeriodClockBoard extends PhoneClockBoard {
  clock: PeriodClockFace;
  columns: readonly [PeriodColumn, PeriodColumn];
}
export interface PeriodBoardSpec extends PhoneBoardSpec {
  board: PeriodClockBoard;
  rows: readonly PeriodRow[];
  /** A second line under the result. */
  resultNote?: string;
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** Texts the dictionaries do not have yet, by the key they will have. Task 9's wiring moves them to the four dictionaries and deletes this table and
 *  `textsOf`. The last four are football's: they come with football's own tasks and are only deleted here. */
export const PERIOD_PHONE_TEXT: Readonly<Record<string, string>> = {
  "pad.phone.period.Q1": "1st quarter",
  "pad.phone.period.Q2": "2nd quarter",
  "pad.phone.period.Q3": "3rd quarter",
  "pad.phone.period.Q4": "4th quarter",
  "pad.phone.period.H1": "1st half",
  "pad.phone.period.H2": "2nd half",
  "pad.phone.period.P1": "1st period",
  "pad.phone.period.P2": "2nd period",
  "pad.phone.period.P3": "3rd period",
  "pad.phone.period.P4": "4th period",
  "pad.phone.periodEnd": "End {period}",
  "pad.phone.strength": "{a} v {b}",
  "pad.phone.more": "+{n}",
  "pad.phone.mark.says": "{class}, number {n}, {time} left",
  "pad.phone.won": "{team} won {score}",
  "pad.phone.forTeam": "{what}, {team}",
  "pad.phone.noLineup": "No lineup submitted.",
  "pad.phone.clock.resume": "Resume",
  "pad.phone.clock.atFloor": "Can't go before the last event ({minute}). Undo it first, or the organiser can fix it.",
};

/** `t`, and `table`'s text for a key it has none for: `t` gives the key back then. */
export const textsOf =
  (table: Readonly<Record<string, string>>) =>
  (t: TFn, key: string, vars?: Record<string, string | number>): string => {
    const said = t(key, vars);
    const text = table[key];
    return said === key && text !== undefined ? interpolate(text, vars) : said;
  };
export const phoneText = textsOf(PERIOD_PHONE_TEXT);

const NAMED_PERIODS: readonly string[] = ["Q1", "Q2", "Q3", "Q4", "H1", "H2", "P1", "P2", "P3", "P4"];

/** "2nd quarter". A phase with no name of its own is its scoreboard token, which a scorer reads as it is: OT. `t` is not asked for one that is
 *  not there: it would write a warning on every drawing. */
export const periodName = (phase: string, t: TFn): string => (NAMED_PERIODS.includes(phase) ? phoneText(t, `pad.phone.period.${phase}`) : phase);

// ---------------------------------------------------------------------------
// What a sport brings
// ---------------------------------------------------------------------------

/** A key that records a set piece with one tap. */
export interface SetPieceKey {
  id: string;
  /** The engine's name for it, in the config's `setPieceKinds`. */
  kind: string;
  label: (t: TFn) => string;
}

export interface PeriodPhoneFacts {
  /** The sport's engine module: `PadHostView` has none, and the strength at this second comes from its own `summary`. */
  module: PeriodModule;
  /** `clockDirectionOf` of the sport. */
  direction: "up" | "down";
  /** Under Goal, in this order. */
  small: readonly ("card" | SetPieceKey)[];
  /** How a running card of a class is drawn. `word`: in front of the shirt number, for a sport whose classes are words. `minutes`: the class's own
   *  in this match, null for one that has none. */
  mark: (classKey: string, minutes: number | null, t: TFn) => Pick<PeriodMark, "look" | "shape"> & { word: string | null };
  /** `kindFirst`: Goal asks what kind it was before anything is saved. Otherwise the tap is the goal. */
  goal: { kindFirst: boolean };
  /** Entries of the line-up this sport never offers on the phone, neither as a key nor in More. */
  leftOut: readonly (typeof SWAP_TYPE | typeof RETIREMENT_TYPE)[];
  /** What is large in a break: its word, with what comes next under it, or the digits, with the word under them. */
  breakIs: "word" | "digits";
  strengthColoured: boolean;
  words: {
    /** The break between these two phases. Null: it has no word of its own. */
    breakWord: (after: string, next: string, t: TFn) => string | null;
    /** Under a break's word: the phase that comes. Read only where `breakIs` is "word". */
    next: (next: string, t: TFn) => string;
    /** The wide key in a break. */
    startOf: (next: string, t: TFn) => string;
    /** The key that ends this phase. The last period of regulation time never asks: that is full time in every sport. */
    endOf: (phase: string, t: TFn) => string;
    /** Why the clock cannot be put back past the last entry. `time`: what the face read then. */
    atFloor: (time: string, t: TFn) => string;
    /** How the match was won. Null: the words every sport has for it. */
    result: (view: PadHostView, t: TFn) => { line: string; note?: string } | null;
  };
}

export interface PeriodPhone {
  /** Null while there is no board of this kind: before Start match, and in the shoot-out. */
  board: (view: PadHostView, t: TFn) => PeriodBoardSpec | null;
}

export function makePeriodPhone(spec: PeriodSkinSpec, facts: PeriodPhoneFacts): PeriodPhone {
  return { board: (view, t) => buildBoard({ spec, facts, view, t }) };
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

interface Pad {
  readonly spec: PeriodSkinSpec;
  readonly facts: PeriodPhoneFacts;
  readonly view: PadHostView;
  readonly t: TFn;
}

const isOver = ({ view }: Pad): boolean => resolvePhase(view) === "post";
const phasesOf = ({ facts, view }: Pad): readonly string[] => facts.module.playPhases?.(view.cfg) ?? [];

/** Whether this entry can be recorded now, at the recording level of this pad. The host applies the level to tiles only, never to a key here. */
function offers({ spec, view }: Pad, eventType: string): boolean {
  return phaseAllows(spec, eventType, view) && (bandsOf(spec)[eventType] ?? 0) <= view.band;
}

function buildBoard(pad: Pad): PeriodBoardSpec | null {
  const { facts, view, t } = pad;
  if (resolvePhase(view) === "pre" || readPhase(view.state) === SHOOTOUT_PHASE) return null;
  const over = isOver(pad);
  const won = over ? facts.words.result(view, t) : null;
  const end = endKey(pad);
  return {
    board: { kind: "clock", clock: clockFace(pad), columns: [column(pad, "home"), column(pad, "away")] },
    rows: over ? [] : [{ height: "action", keys: [...(end === null ? [] : [{ board: end }]), { control: "more" }] }],
    undo: "line",
    question: null,
    result: over ? (won?.line ?? outcomeLine(view, asState(view.state), t)) : null,
    ...(won?.note === undefined ? {} : { resultNote: won.note }),
    extraActions: [],
    players: null,
    hidden: hiddenOf(pad),
  };
}

function clockFace(pad: Pad): PeriodClockFace {
  const { spec, facts, view, t } = pad;
  const phase = readPhase(view.state);
  const order = phasesOf(pad);
  const length = periodLengths(view.cfg, order)[phase];
  const face = (secondsPlayed: number) => formatClock(faceSeconds(secondsPlayed, length, facts.direction));
  const shared = { face, atFloor: (secondsPlayed: number) => facts.words.atFloor(face(secondsPlayed), t) };
  if (isOver(pad)) return { ...shared, shown: phaseLabel(spec, phase, t), words: "", started: false, button: null };

  const after = breakAfter(view, eventTypesOf(spec), order);
  const word = after === null ? null : facts.words.breakWord(after, phase, t);
  const large = facts.breakIs === "word" ? word : null;
  const line = after !== null && facts.breakIs === "word" ? facts.words.next(phase, t) : (word ?? periodName(phase, t));
  // None while an entry of a later period stands, after a whistle was taken back. Then no digits either: 0:00 is not the time.
  const noClock = buildClock(view) === null;
  const started = after === null && view.clockAt !== undefined;
  const strength = strengthNow(view, facts.module, nowOf(view));
  return {
    ...shared,
    ...(noClock && large === null ? { shown: line, words: "" } : { shown: large, words: line }),
    started,
    button: noClock
      ? null
      : {
          stopped: after !== null ? facts.words.startOf(phase, t) : started ? phoneText(t, "pad.phone.clock.resume") : t("scorepad.clock.start"),
          running: t("scorepad.clock.pause"),
        },
    ...(strength === null
      ? {}
      : {
          beside: {
            home: String(strength.home),
            away: String(strength.away),
            coloured: facts.strengthColoured,
            says: phoneText(t, "pad.phone.strength", { a: strength.home, b: strength.away }),
          },
        }),
    ...(facts.direction === "down" && length !== undefined ? { countsDownFrom: length } : {}),
  };
}

/** Named after the period it ends, never after where the match goes next: that is "FT" from overtime as well. */
function endKey(pad: Pad): PeriodKey | null {
  const { spec, facts, view, t } = pad;
  const next = nextAdvanceOf(view);
  if (next === null || !offers(pad, eventTypesOf(spec).advance)) return null;
  const phase = readPhase(view.state);
  const order = phasesOf(pad);
  const last = order.filter(isPlayPhaseToken)[(asCfg(view.cfg).periods?.count ?? 0) - 1];
  const label = phase === last ? phaseLabel(spec, next, t) : facts.words.endOf(phase, t);
  // Off until something follows Start match: a second tap on that key would end the first period. What was entered before it does not count.
  const standing = standingOf(view);
  const begun = standing.findIndex(({ type }) => type === "core.start") < standing.length - 1;
  const length = periodLengths(view.cfg, order)[phase];
  // The time a whistle blown now would get: the clock's, or a newer entry's.
  const played = whistleAt(view)?.elapsed ?? 0;
  return {
    id: "period-end",
    label,
    says: label,
    press: begun ? { sheet: `period-end:${phase}` } : null,
    covers: ["advance"],
    ...(length !== undefined && played >= length ? { lit: true } : {}),
  };
}

const hasLineup = ({ view }: Pad, side: Side): boolean => playingSquad(view.squads[side]).length > 0;

function column(pad: Pad, side: Side): PeriodColumn {
  const { spec, facts, view, t } = pad;
  const types = eventTypesOf(spec);
  const team = t(SIDE_WORD_KEY[side]);
  const by = entrantOf(asState(view.state), side);
  const key = (id: string, label: string, press: PhonePress): PeriodKey => ({
    id: `${id}-${side}`,
    label,
    says: phoneText(t, "pad.phone.forTeam", { what: label, team }),
    press,
  });
  const small = facts.small.flatMap((one): PeriodKey[] => {
    if (one === "card") {
      if (!offers(pad, types.suspStart)) return [];
      return [{ ...key("card", t(`pad.${spec.key}.action.suspensionStart`), { sheet: `card:${side}` }), covers: [suspensionSheetKey(side)] }];
    }
    if (!offers(pad, types.setPiece) || asCfg(view.cfg).setPieceKinds?.includes(one.kind) !== true) return [];
    // The host adds the time of the press. The set piece tile stays in More: it holds the other kinds.
    return [key(one.id, one.label(t), { event: { type: types.setPiece, payload: { by, kind: one.kind } } })];
  });
  return {
    side,
    name: team,
    score: officialScoreOf(view, side),
    marks: [],
    running: running(pad, side),
    main: !offers(pad, types.goal)
      ? null
      : {
          ...key("goal", t(`pad.${spec.key}.action.goal`), facts.goal.kindFirst ? { sheet: `goal:${side}` } : { event: { type: types.goal, payload: { by } } }),
          covers: [`goal-${side}`],
        },
    small,
    note: isOver(pad) || hasLineup(pad, side) ? null : phoneText(t, "pad.phone.noLineup"),
  };
}

/** Nobody is off once the match is over, though the engine keeps a card for the rest of the match. */
function running(pad: Pad, side: Side): NonNullable<PeriodColumn["running"]> {
  const { facts, view, t } = pad;
  const cards = isOver(pad) ? [] : runningCards(view, facts.module, nowOf(view)).filter((card) => card.side === side);
  const [first, second] = cards.map((card) => markOf(pad, card));
  return { lines: [first ?? null, second ?? null], rest: cards.length > 2 ? phoneText(t, "pad.phone.more", { n: cards.length - 2 }) : null };
}

function markOf({ spec, facts, view, t }: Pad, { side, classKey, person, permanent, left }: RunningCard): PeriodMark {
  const { word, ...drawn } = facts.mark(classKey, asCfg(view.cfg).suspensions?.classes?.[classKey]?.minutes ?? null, t);
  const name = classLabel(spec, classKey, t);
  // Football's `shirtNumbersOf` (its Task 6) says the same once it is here.
  const shirt = person === null ? undefined : view.squads[side].members.find(({ personId }) => personId === person)?.squadNumber;
  const who = person === null ? undefined : shirt !== undefined ? `#${shirt}` : (view.personNames[person] ?? t("eventCopy.unknownPerson"));
  const time = left === null ? undefined : formatClock(left);
  // A class that is neither a shape nor a word of the sport's is one an organiser added.
  const what = word ?? (drawn.look === "plain" ? name : undefined);
  const join = (separator: string, ...parts: (string | undefined)[]) => parts.filter((part) => part !== undefined).join(separator);
  return {
    ...drawn,
    text: join(" ", what, who, time),
    says:
      shirt !== undefined && time !== undefined
        ? phoneText(t, "pad.phone.mark.says", { class: name, n: shirt, time })
        : join(", ", name, who, permanent ? t(`pad.${spec.key}.strip.permanent`) : time),
  };
}

/** The tile of each side for these entries. */
const LINEUP_TILES = { [SWAP_TYPE]: swapSlotId, [RETIREMENT_TYPE]: retireSlotId } as const;

/** What cannot be used for a lasting reason: what the sport leaves out, and for a team without a line-up what needs one. The entry itself goes too
 *  when neither team can have it. */
function hiddenOf(pad: Pad): readonly string[] {
  return ([SWAP_TYPE, RETIREMENT_TYPE] as const).flatMap((type) => {
    const without = SIDES.filter((side) => pad.facts.leftOut.includes(type) || !hasLineup(pad, side));
    return [...without.map(LINEUP_TILES[type]), ...(without.length === SIDES.length ? [type] : [])];
  });
}
