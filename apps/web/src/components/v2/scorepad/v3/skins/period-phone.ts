// v3/skins/period-phone.ts — the phone pad's board of a period sport: a clock over two teams, each with its running cards and its keys. One
// builder for all of them. It names no sport: what only one of them has comes in as `PeriodPhoneFacts` (`hockey-phone.ts`), and what it has to
// ask "which sport is this?" for is a fact that is missing. No rule is typed here either: periods, lengths, classes and who is short come from the
// engine, the skin's spec and the match's config. Pure data: nothing here sends an entry.
//
// A key with something to ask opens a sheet (`goal:<side>`, `card:<side>`, `period-end:<phase>`; in More `stroke:<side>`, `shot:<side>` and
// `swap:<side>`), and what can wait is asked once the entry is recorded (`followUp`). STILL TO COME: the board of the shoot-out (Task 12). Until it is
// here no skin may use this.
import { playingSquad } from "@seazn/engine/core";
import { padEnumValues } from "@seazn/engine/pad";
import type { AnySportModule } from "@seazn/engine/sport";
import { interpolate } from "@/lib/i18n-runtime";
import { enumLabel } from "@/lib/scoring-vocab";
import { formatClock, type GameTimeStamp } from "../clock";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneAnswer, PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard, PhoneClockFace, PhoneColumn, PhoneFollowUp, PhoneFollowUpRow, PhoneKey, PhoneMark, PhonePress, PhoneRow } from "../phone/types";
import { RETIREMENT_TYPE, retireSlotId } from "../retirement-slot";
import { byShirt, numberedName, shirtNumbersOf } from "../shirt-numbers";
import { SIDE_WORD_KEY } from "../side-words";
import type { CandidateGroup, GuidedSheetSpec, GuidedSheetStep, PadHostView } from "../types";
import { ownGoalPayload } from "./own-goal";
import { awardedMinutes, breakAfter, endRows, nowOf, runningCards, strengthNow, type EndRow, type PeriodModule, type RunningCard } from "./period-live";
import {
  RELEASE_SHEET,
  SET_PIECE_SHEET,
  SHOOTOUT_PHASE,
  SIDES,
  SWAP_TYPE,
  asCfg,
  asState,
  bandsOf,
  benchOf,
  buildClock,
  classLabel,
  entrantOf,
  escalatingOf,
  eventTypesOf,
  isPlayPhaseToken,
  nextAdvanceOf,
  officialScoreOf,
  onFieldOf,
  orderedClassKeys,
  otherSide,
  personName,
  phaseAllows,
  phaseLabel,
  pressStamp,
  readPhase,
  releasableBox,
  resolvePhase,
  standingOf,
  suspensionSheetKey,
  suspensionStamp,
  swapPayload,
  swapSlotId,
  vocabKey,
  whistleAt,
  withStamp,
  type PeriodSkinSpec,
  type Side,
  type TFn,
} from "./period-shared";
import { faceSeconds, periodLengths } from "./period-time";

// ---------------------------------------------------------------------------
// Tasks 7 and 8 put these fields into ../phone/types.ts, each on the type it extends here. The wiring then deletes this block.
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
export interface PeriodFollowUp extends PhoneFollowUp {
  /** A number to change by one, over the answers. The question stays open after it. With no `groups` it is all there is to ask. */
  stepper?: { label: string; value: number; min: number; max: number; usual: string; answer: (value: number) => PhoneAnswer };
}

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

/** Texts the dictionaries do not have yet, by the key they will have. Task 9's wiring moves them to the four dictionaries and deletes this table and
 *  `textsOf`. */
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
  "pad.phone.ownGoalBy": "Own goal, by {team}",
  "pad.phone.startsWith": "Its time starts with the {period}.",
  "pad.phone.minutes.time": "{n} min",
  "pad.phone.minutes.usual": "Usually {n} min",
  "pad.phone.minutes.usualTime": "The usual time",
  "pad.phone.end.match": "End the match?",
  "pad.phone.end.period": "End the {period}?",
  "pad.phone.end.left": "{time} left to play",
  "pad.phone.end.wins": "{team} wins.",
  "pad.phone.end.level": "The match ends level.",
  "pad.phone.end.shootoutNext": "The score is level, so the shoot-out comes next.",
  "pad.phone.note.attemptRecorded": "{what}, {outcome}. It is recorded.",
  "pad.phone.endAgain": "If it stays, end it again",
  "pad.phone.endThen": "Then: {class}",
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

/** A set piece that More asks about: how it ended, which saves it, then who took it. */
export interface SetPieceRow {
  /** Before the team in the id of its rows and the name of its sheets. */
  id: string;
  /** The engine's name for it, as in `SetPieceKey`. */
  kind: string;
  title: (t: TFn) => string;
}

export interface PeriodPhoneFacts {
  /** The sport's engine module: `PadHostView` has none. The strength at this second comes from its own `summary`, and how a shot or a set piece can
   *  end from its `padSpec`. */
  module: PeriodModule & Pick<AnySportModule, "padSpec">;
  /** `clockDirectionOf` of the sport. */
  direction: "up" | "down";
  /** Under Goal, in this order. */
  small: readonly ("card" | SetPieceKey)[];
  /** The rows of More that ask something, in this order, each for both teams. The cards that can be ended come after them. */
  more: readonly (SetPieceRow | "shot" | "swap")[];
  /** How a running card of a class is drawn. `word`: in front of the shirt number, for a sport whose classes are words. `minutes`: the class's own
   *  in this match, null for one that has none. */
  mark: (classKey: string, minutes: number | null, t: TFn) => Pick<PeriodMark, "look" | "shape"> & { word: string | null };
  /** `kindFirst`: Goal asks what kind it was before anything is saved. Otherwise the tap is the goal. `switches`: beside *Who scored?*. */
  goal: { kindFirst: boolean; switches: readonly "emptyNet"[] };
  /** What saves a card: its player, who is asked on the sheet, or its class. Then the player is asked after it. */
  cardSavedAt: "person" | "class";
  /** Classes whose player is not offered again in this match. */
  sendsOff: readonly string[];
  /** Classes whose minutes the scorer can change, of those that have any. */
  minutesChange: "all" | readonly string[];
  /** Classes that ask who serves in place of who it was. Read only where `cardSavedAt` is "class". */
  servedByOf: readonly string[];
  /** Entries of the line-up this sport never offers on the phone, neither as a key nor in More. */
  leftOut: readonly (typeof SWAP_TYPE | typeof RETIREMENT_TYPE)[];
  /** What is large in a break: its word, with what comes next under it, or the digits, with the word under them. */
  breakIs: "word" | "digits";
  strengthColoured: boolean;
  words: {
    /** The break between these two phases. Null: it has no word of its own. */
    breakWord: (after: string, next: string, t: TFn) => string | null;
    /** The phase that comes: under a break's word, where `breakIs` is "word", and in the question before overtime. */
    next: (next: string, t: TFn) => string;
    /** The wide key in a break. */
    startOf: (next: string, t: TFn) => string;
    /** The key that ends this phase. The last period of regulation time never asks: that is full time in every sport. */
    endOf: (phase: string, t: TFn) => string;
    /** The question before this phase ends. One that ends play has a question every sport shares. */
    endAsk: (phase: string, t: TFn) => string;
    /** Beside a player who has a card already, where the engine says so (`escalatingOf`). */
    hasCard: (t: TFn) => string;
    /** After a card for good. */
    offForRest: (t: TFn) => string;
    /** On the sheet of a shot or a set piece: the engine counts no goal for it, a scored one neither. */
    noGoalAdded: (t: TFn) => string;
    /** A row of More that ends a card before its time. */
    endEarly: (t: TFn) => string;
    /** Why the clock cannot be put back past the last entry. `time`: what the face read then. */
    atFloor: (time: string, t: TFn) => string;
    /** How the match was won. Null: the words every sport has for it. */
    result: (view: PadHostView, t: TFn) => { line: string; note?: string } | null;
  };
}

export interface PeriodPhone {
  /** Null while there is no board of this kind: before Start match, and in the shoot-out. */
  board: (view: PadHostView, t: TFn) => PeriodBoardSpec | null;
  /** What to ask about an entry that counts already. Null: nothing, or nothing more. `view` has the entry as its key made it. What was answered
   *  since is only in `payload`. */
  followUp: (eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn) => PeriodFollowUp | null;
}

export function makePeriodPhone(spec: PeriodSkinSpec, facts: PeriodPhoneFacts): PeriodPhone {
  return {
    board: (view, t) => buildBoard({ spec, facts, view, t }),
    followUp: (eventType, view, payload, t) => followUpOf({ spec, facts, view, t }, eventType, payload),
  };
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

export interface Pad {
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
  const more = moreOf(pad);
  return {
    board: { kind: "clock", clock: clockFace(pad), columns: [column(pad, "home"), column(pad, "away")] },
    rows: over ? [] : [{ height: "action", keys: [...(end === null ? [] : [{ board: end }]), { control: "more" }] }],
    undo: "line",
    question: null,
    result: over ? (won?.line ?? outcomeLine(view, asState(view.state), t)) : null,
    ...(won?.note === undefined ? {} : { resultNote: won.note }),
    extraActions: [],
    players: null,
    more: more.rows,
    hidden: hiddenOf(pad),
    sheets: (at) => ({ ...sheetsOf(pad, at), ...more.sheets(at) }),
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
          stopped: after !== null ? facts.words.startOf(phase, t) : started ? t("pad.phone.clock.resume") : t("scorepad.clock.start"),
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

const teamOf = ({ t }: Pad, side: Side): string => t(SIDE_WORD_KEY[side]);
const nameOf = ({ view, t }: Pad, person: string): string => personName(view, person, t);

const hasLineup = ({ view }: Pad, side: Side): boolean => playingSquad(view.squads[side]).length > 0;

function column(pad: Pad, side: Side): PeriodColumn {
  const { spec, facts, view, t } = pad;
  const types = eventTypesOf(spec);
  const team = teamOf(pad, side);
  const by = entrantOf(asState(view.state), side);
  const key = (id: string, label: string, press: PhonePress): PeriodKey => ({
    id: `${id}-${side}`,
    label,
    says: t("pad.phone.forTeam", { what: label, team }),
    press,
  });
  const small = facts.small.flatMap((one): PeriodKey[] => {
    if (one === "card") {
      if (!offers(pad, types.suspStart)) return [];
      return [{ ...key("card", t(`pad.${spec.key}.action.suspensionStart`), { sheet: `card:${side}` }), covers: [suspensionSheetKey(side)] }];
    }
    if (!recordsSetPiece(pad, one.kind)) return [];
    // The host adds the time of the press.
    return [{ ...key(one.id, one.label(t), { event: { type: types.setPiece, payload: { by, kind: one.kind } } }), ...setPieceTile(pad) }];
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
    note: isOver(pad) || hasLineup(pad, side) ? null : t("pad.phone.noLineup"),
  };
}

/** Whether a set piece of this kind can be recorded now. */
const recordsSetPiece = (pad: Pad, kind: string): boolean => offers(pad, eventTypesOf(pad.spec).setPiece) && asCfg(pad.view.cfg).setPieceKinds?.includes(kind) === true;

/** The pad's tile for every kind of set piece. A key or a row stands for it once each kind of this match has one of its own. */
function setPieceTile({ facts, view }: Pad): Pick<PhoneBoardKey, "covers"> {
  const own = [...facts.small, ...facts.more].flatMap((one) => (typeof one === "string" ? [] : [one.kind]));
  return asCfg(view.cfg).setPieceKinds?.every((kind) => own.includes(kind)) === true ? { covers: [SET_PIECE_SHEET] } : {};
}

/** Nobody is off once the match is over, though the engine keeps a card for the rest of the match. */
function running(pad: Pad, side: Side): NonNullable<PeriodColumn["running"]> {
  const { facts, view, t } = pad;
  const cards = isOver(pad) ? [] : runningCards(view, facts.module, nowOf(view)).filter((card) => card.side === side);
  const [first, second] = cards.map((card) => markOf(pad, card));
  return { lines: [first ?? null, second ?? null], rest: cards.length > 2 ? phoneText(t, "pad.phone.more", { n: cards.length - 2 }) : null };
}

function markOf(pad: Pad, { classKey, person, permanent, left }: RunningCard): PeriodMark {
  const { spec, facts, view, t } = pad;
  const { word, ...drawn } = facts.mark(classKey, asCfg(view.cfg).suspensions?.classes?.[classKey]?.minutes ?? null, t);
  const name = classLabel(spec, classKey, t);
  const shirt = person === null ? undefined : shirtNumbersOf(view.squads)[person];
  const who = person === null ? undefined : shirt !== undefined ? `#${shirt}` : nameOf(pad, person);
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

/** What cannot be used for a lasting reason: what the sport leaves out, and what a team has nobody for. The entry itself goes too when neither team
 *  can have it. And the tile that ends a card, while the engine holds only cards whose time is up: there is no row for one (`endRows`). */
function hiddenOf(pad: Pad): readonly string[] {
  const lineup = ([SWAP_TYPE, RETIREMENT_TYPE] as const).flatMap((type) => {
    const without = SIDES.filter((side) => pad.facts.leftOut.includes(type) || !(type === SWAP_TYPE ? canSwap(pad, side) : hasLineup(pad, side)));
    return [...without.map(LINEUP_TILES[type]), ...(without.length === SIDES.length ? [type] : [])];
  });
  return [...lineup, ...(releasableBox(pad.view).length > 0 && cardsToEnd(pad).length === 0 ? [RELEASE_SHEET] : [])];
}

// ---------------------------------------------------------------------------
// The sheets: what a key asks before anything is saved
// ---------------------------------------------------------------------------

/** One for each key that opens one now. A sheet whose key is gone closes, so the end of a period has the period in its name. */
function sheetsOf(pad: Pad, pressedAt: GameTimeStamp | undefined): Readonly<Record<string, GuidedSheetSpec>> {
  const { spec, facts, view } = pad;
  const types = eventTypesOf(spec);
  const sheets: Record<string, GuidedSheetSpec> = {};
  for (const side of SIDES) {
    if (facts.goal.kindFirst && offers(pad, types.goal)) sheets[`goal:${side}`] = goalSheet(pad, side, pressedAt);
    if (offers(pad, types.suspStart)) sheets[`card:${side}`] = cardSheet(pad, side, pressedAt);
  }
  const end = endKey(pad);
  const to = nextAdvanceOf(view);
  if (to !== null && end !== null && end.press !== null) sheets[`period-end:${readPhase(view.state)}`] = endSheet(pad, end.label, to, pressedAt);
  return sheets;
}

const OWN_GOAL = "og";

/** `by` is the team that put it in, so an own goal turns it: the team whose key was tapped has the goal. */
function goalSheet(pad: Pad, side: Side, pressedAt: GameTimeStamp | undefined): GuidedSheetSpec {
  const { spec, view, t } = pad;
  const state = asState(view.state);
  const by = entrantOf(state, side);
  const sides = { home: entrantOf(state, "home"), away: entrantOf(state, "away") };
  const kinds = spec.rules.goalKinds(view.cfg);
  return {
    event: eventTypesOf(spec).goal,
    steps: [
      {
        id: "kind",
        kind: "choice",
        layout: "rows",
        title: `pad.${spec.key}.action.goal`,
        titleText: t(`pad.${spec.key}.dock.goal.kind.title`),
        options: [
          ...kinds.filter((kind) => kind !== OWN_GOAL).map((kind) => ({ id: kind, label: `pad.${spec.key}.kind.${kind}` })),
          ...(kinds.includes(OWN_GOAL) ? [{ id: OWN_GOAL, label: `pad.${spec.key}.dock.ownGoal`, labelText: phoneText(t, "pad.phone.ownGoalBy", { team: teamOf(pad, otherSide(side)) }) }] : []),
        ],
      },
    ],
    buildPayload: ({ kind }) => withStamp(kind === OWN_GOAL ? ownGoalPayload({ by }, sides, { kind }, []) : { by, kind }, pressStamp(view, pressedAt)),
  };
}

/** The minutes of a class in this match. Null: for the rest of it. */
const minutesOf = ({ view }: Pad, classKey: string): number | null => asCfg(view.cfg).suspensions?.classes?.[classKey]?.minutes ?? null;

function cardSheet(pad: Pad, side: Side, pressedAt: GameTimeStamp | undefined): GuidedSheetSpec {
  const { spec, facts, view, t } = pad;
  const types = eventTypesOf(spec);
  const at = suspensionStamp(view, pressedAt);
  // The board can still show the break while the card gets a later time, or none: then its time does not start with the period.
  const waits = breakAfter(view, types, phasesOf(pad)) !== null && at?.elapsed === 0;
  const groups = facts.cardSavedAt === "person" ? peopleOf(pad, side) : [];
  const shirts = shirtNumbersOf(view.squads);
  const carded = escalatingOf(view);
  const steps: GuidedSheetStep[] = [
    {
      id: "class",
      kind: "choice",
      layout: "rows",
      title: `pad.${spec.key}.sheet.suspension.class.title`,
      options: orderedClassKeys(spec, asCfg(view.cfg).suspensions?.classes ?? {}).map((classKey) => {
        const minutes = minutesOf(pad, classKey);
        const name = classLabel(spec, classKey, t);
        const tone = spec.classes[classKey] ?? [];
        const time = minutes === null ? t(`pad.${spec.key}.strip.permanent`) : phoneText(t, "pad.phone.minutes.time", { n: minutes });
        return { id: classKey, label: name, labelText: `${name} · ${time}`, ...(tone.length === 0 ? {} : { tone }) };
      }),
      ...(waits ? { context: () => [{ text: phoneText(t, "pad.phone.startsWith", { period: periodName(readPhase(view.state), t) }) }] } : {}),
    },
  ];
  if (groups.length > 0) {
    steps.push({
      id: "person",
      kind: "person",
      title: `pad.${spec.key}.dock.suspension.title`,
      pool: "all",
      side,
      groups,
      candidateMeta: Object.fromEntries(
        groups.flatMap(({ ids }) => ids).map((id) => [id, { ...(shirts[id] === undefined ? {} : { lead: shirts[id] }), ...(carded.has(id) ? { tag: facts.words.hasCard(t) } : {}) }]),
      ),
      optional: true,
      noneLabel: "pad.phone.ask.dontKnow",
    });
  }
  return {
    event: types.suspStart,
    steps,
    // `person` is "" for *Don't know*.
    buildPayload: ({ class: classKey, person }) => withStamp({ by: entrantOf(asState(view.state), side), class: classKey, ...(person ? { person } : {}) }, at),
  };
}

/** What the whistle on this phase brings. `ends`: play is over. `says`: null where another period follows, which the board says in its break. */
function afterWhistle(pad: Pad, to: string): { ends: boolean; says: string | null } {
  const { facts, view, t } = pad;
  const order = phasesOf(pad);
  if (order.includes(to)) return { ends: false, says: null };
  const { home = 0, away = 0 } = asState(view.state).goals ?? {};
  if (home !== away) return { ends: true, says: phoneText(t, "pad.phone.end.wins", { team: teamOf(pad, home > away ? "home" : "away") }) };
  const next = order[order.indexOf(readPhase(view.state)) + 1];
  if (next === undefined) return { ends: true, says: phoneText(t, "pad.phone.end.level") };
  if (next === SHOOTOUT_PHASE) return { ends: true, says: phoneText(t, "pad.phone.end.shootoutNext") };
  return { ends: false, says: facts.words.next(next, t) };
}

/** One question with one answer, the key's own words: a tap by mistake would end the period. */
function endSheet(pad: Pad, label: string, to: string, pressedAt: GameTimeStamp | undefined): GuidedSheetSpec {
  const { spec, facts, view, t } = pad;
  const phase = readPhase(view.state);
  const length = periodLengths(view.cfg, phasesOf(pad))[phase];
  // Not the entry's own time, which is 0:00 where nobody reads a clock: that would say there is all of the period left.
  const played = pressStamp(view, pressedAt)?.elapsed;
  const time = played === undefined ? [] : [formatClock(faceSeconds(played, length, facts.direction))];
  const left = played === undefined || length === undefined ? 0 : length - played;
  const { ends, says } = afterWhistle(pad, to);
  const lines = [
    [periodName(phase, t), ...time].join(" · "),
    `${officialScoreOf(view, "home")}–${officialScoreOf(view, "away")}`,
    ...(left > 0 ? [phoneText(t, "pad.phone.end.left", { time: formatClock(left) })] : []),
    ...(says === null ? [] : [says]),
  ];
  return {
    event: eventTypesOf(spec).advance,
    steps: [
      {
        id: "end",
        kind: "choice",
        layout: "rows",
        title: `pad.${spec.key}.action.advance`,
        titleText: ends ? phoneText(t, "pad.phone.end.match") : facts.words.endAsk(phase, t),
        options: [{ id: "end", label: `pad.${spec.key}.action.advance`, labelText: label }],
        context: () => lines.map((text) => ({ text })),
      },
    ],
    buildPayload: () => withStamp({ to }, whistleAt(view, pressedAt)),
  };
}

// ---------------------------------------------------------------------------
// More: what does not happen often
// ---------------------------------------------------------------------------

/** A row that opens a sheet. `id` with the team is the row's id and the sheet's name. */
interface Asked {
  readonly id: string;
  readonly side: Side;
  readonly what: string;
  readonly covers?: readonly string[];
  readonly sheet: (pressedAt: GameTimeStamp | undefined) => GuidedSheetSpec;
}

/**
 * More's rows, and the sheets they open. One that could not be used is not among them. The board of the shoot-out has the same (Task 12): there the
 * engine takes a substitution and the end of a card.
 */
export function moreOf(pad: Pad): { rows: readonly PhoneBoardKey[]; sheets: (pressedAt: GameTimeStamp | undefined) => Readonly<Record<string, GuidedSheetSpec>> } {
  const asked = pad.facts.more.flatMap((one) => (one === "swap" ? swapsAsked(pad) : attemptsAsked(pad, one)));
  return {
    rows: [
      ...asked.map(({ id, side, what, covers }): PhoneBoardKey => {
        const team = teamOf(pad, side);
        return { id: `${id}-${side}`, label: what, note: team, says: pad.t("pad.phone.forTeam", { what, team }), press: { sheet: `${id}:${side}` }, ...(covers === undefined ? {} : { covers }) };
      }),
      ...endKeys(pad, cardsToEnd(pad)),
    ],
    sheets: (pressedAt) => Object.fromEntries(asked.map(({ id, side, sheet }) => [`${id}:${side}`, sheet(pressedAt)])),
  };
}

function swapsAsked(pad: Pad): readonly Asked[] {
  const { spec, view, t } = pad;
  if (view.band < spec.rules.swapBand || resolvePhase(view) !== "live") return [];
  return SIDES.filter((side) => canSwap(pad, side)).map((side) => ({
    id: "swap",
    side,
    what: t(`pad.${spec.key}.action.sub`),
    covers: [swapSlotId(side)],
    sheet: (pressedAt) => swapSheet(pad, side, pressedAt),
  }));
}

/** A shot, or a set piece of one kind. */
function attemptsAsked(pad: Pad, one: SetPieceRow | "shot"): readonly Asked[] {
  const { spec, view, t } = pad;
  const types = eventTypesOf(spec);
  if (one === "shot" ? !offers(pad, types.shot) : !recordsSetPiece(pad, one.kind)) return [];
  const { id, type, title, kind, covers } =
    one === "shot"
      ? { id: one, type: types.shot, title: t(`pad.${spec.key}.sheet.setPiece.outcome.title`), kind: {}, covers: { covers: [types.shot] } }
      : { id: one.id, type: types.setPiece, title: one.title(t), kind: { kind: one.kind }, covers: setPieceTile(pad) };
  return SIDES.map((side) => ({
    id,
    side,
    what: attemptName(pad, type, one === "shot" ? undefined : one.kind),
    ...covers,
    sheet: (pressedAt) => outcomeSheet(pad, type, title, { by: entrantOf(asState(view.state), side), ...kind }, pressedAt),
  }));
}

/** "Shot", "Penalty stroke". */
const attemptName = ({ spec, t }: Pad, type: string, kind: unknown): string => t(type === eventTypesOf(spec).shot ? `pad.${spec.key}.action.shot` : `pad.${spec.key}.setPiece.${kind}`);

/** How it ended, which saves it. The engine keeps a scored one and the goal apart, and the sheet says so. */
function outcomeSheet({ spec, facts, view, t }: Pad, type: string, title: string, entry: Record<string, unknown>, pressedAt: GameTimeStamp | undefined): GuidedSheetSpec {
  return {
    event: type,
    steps: [
      {
        id: "outcome",
        kind: "choice",
        layout: "rows",
        title: `pad.${spec.key}.sheet.setPiece.outcome.title`,
        titleText: title,
        options: padEnumValues(facts.module.padSpec!(view.cfg), type, "outcome").map((outcome) => ({ id: outcome, label: vocabKey("outcome", outcome) ?? outcome })),
        context: () => [{ text: facts.words.noGoalAdded(t) }],
      },
    ],
    buildPayload: ({ outcome }) => withStamp({ ...entry, outcome }, pressStamp(view, pressedAt)),
  };
}

/** Somebody can go off and somebody can go on. */
function canSwap(pad: Pad, side: Side): boolean {
  const { playing, bench } = squadOf(pad, side);
  return playing.length > 0 && bench.length > 0;
}

function swapSheet(pad: Pad, side: Side, pressedAt: GameTimeStamp | undefined): GuidedSheetSpec {
  const { spec, view } = pad;
  const { playing, bench } = squadOf(pad, side);
  const shirts = shirtNumbersOf(view.squads);
  const who = (id: "off" | "on", pool: "onfield" | "bench", ids: readonly string[]): GuidedSheetStep => ({
    id,
    kind: "person",
    title: `pad.${spec.key}.swap.${id}`,
    pool,
    side,
    groups: [{ ids }],
    candidateMeta: Object.fromEntries(ids.flatMap((person) => (shirts[person] === undefined ? [] : [[person, { lead: shirts[person] }]]))),
  });
  return {
    event: SWAP_TYPE,
    steps: [who("off", "onfield", playing), who("on", "bench", bench)],
    buildPayload: ({ off, on }) => withStamp(swapPayload(view, side, off!, on!), pressStamp(view, pressedAt)),
  };
}

/** The running cards a scorer may end, of both teams. */
function cardsToEnd(pad: Pad): readonly EndRow[] {
  const { spec, facts, view } = pad;
  if (!offers(pad, eventTypesOf(spec).suspEnd)) return [];
  return SIDES.flatMap((side) => endRows(view, side, facts.module, nowOf(view)));
}

/** R4. A row for each of these cards that can be ended now, sent at its tap. One that has to wait for another has none (O3): the row of that other
 *  one names it, by its class, which is all there is, because only a card without a player can wait. */
export function endKeys(pad: Pad, cards: readonly EndRow[]): readonly PhoneBoardKey[] {
  const { spec, facts, view, t } = pad;
  const type = eventTypesOf(spec).suspEnd;
  const shirts = shirtNumbersOf(view.squads);
  return cards.flatMap(({ card: { id, side, classKey, person }, blockedBy, again }): PhoneBoardKey[] => {
    if (blockedBy !== null) return [];
    const who = person === null ? [] : [numberedName(nameOf(pad, person), person, shirts)];
    const waiting = cards.filter((other) => other.blockedBy?.id === id).map(({ card }) => phoneText(t, "pad.phone.endThen", { class: classLabel(spec, card.classKey, t) }));
    const label = facts.words.endEarly(t);
    const note = [[classLabel(spec, classKey, t), ...who, teamOf(pad, side)].join(", "), ...(again ? [phoneText(t, "pad.phone.endAgain")] : []), ...waiting].join(". ");
    return [
      {
        // Of the player his place in the squad, as in the rows of a question: a row's id gets into the page.
        id: ["end", side, classKey, ...(person === null ? [] : [view.squads[side].members.findIndex(({ personId }) => personId === person)])].join("-"),
        label,
        note,
        says: `${label}, ${note}`,
        press: { event: { type, payload: { by: entrantOf(asState(view.state), side), class: classKey, ...(person === null ? {} : { person }) } } },
        covers: [RELEASE_SHEET],
      },
    ];
  });
}

// ---------------------------------------------------------------------------
// Who can be named
// ---------------------------------------------------------------------------

/** Who was sent off for good and not brought back by a card taken back. The engine leaves them in the team. */
function sentOff({ spec, facts, view }: Pad): ReadonlySet<string> {
  const { suspStart } = eventTypesOf(spec);
  return new Set(
    standingOf(view).flatMap(({ type, payload }) => {
      const { class: classKey, person } = payload as { class?: string; person?: string };
      return type === suspStart && classKey !== undefined && person !== undefined && facts.sendsOff.includes(classKey) ? [person] : [];
    }),
  );
}

/** A team's players in shirt order, those who play and the bench, without whoever was sent off. */
function squadOf(pad: Pad, side: Side): { playing: readonly string[]; bench: readonly string[] } {
  const gone = sentOff(pad);
  const shirts = shirtNumbersOf(pad.view.squads);
  const listed = (ids: readonly string[]) => byShirt(ids.filter((id) => !gone.has(id)), shirts);
  return { playing: listed(onFieldOf(pad.view, side)), bench: listed(benchOf(pad.view, side)) };
}

/** Those who play, then the bench under its heading. None below the level that records players, and none for a team without a line-up. */
function peopleOf(pad: Pad, side: Side): readonly CandidateGroup[] {
  if (pad.view.band < 2) return [];
  const { playing, bench } = squadOf(pad, side);
  const groups: readonly CandidateGroup[] = [{ ids: playing }, { heading: pad.t("pad.phone.bench"), ids: bench }];
  return groups.filter(({ ids }) => ids.length > 0);
}

/** The same, as the answers of a question. A row's id gets into the page, so it is the player's place in the squad and never his own id. */
function peopleRows(pad: Pad, side: Side, field: "person" | "servedBy"): PhoneFollowUp["groups"] {
  const { view } = pad;
  const shirts = shirtNumbersOf(view.squads);
  const place = new Map(view.squads[side].members.map(({ personId }, i) => [personId, i]));
  return peopleOf(pad, side).map(({ heading, ids }) => ({
    ...(heading === undefined ? {} : { heading }),
    rows: ids.map((id): PhoneFollowUpRow => ({
      id: `player-${place.get(id)}`,
      label: nameOf(pad, id),
      ...(shirts[id] === undefined ? {} : { lead: shirts[id] }),
      answer: (given) => ({ ...given, [field]: id }),
    })),
  }));
}

// ---------------------------------------------------------------------------
// The questions after an entry
// ---------------------------------------------------------------------------

function followUpOf(pad: Pad, eventType: string, payload: Record<string, unknown>): PeriodFollowUp | null {
  const types = eventTypesOf(pad.spec);
  const side = SIDES.find((one) => entrantOf(asState(pad.view.state), one) === payload.by);
  if (side === undefined) return null;
  if (eventType === types.goal) return goalQuestion(pad, side, payload);
  if (eventType === types.suspStart) return cardQuestion(pad, side, payload);
  if (eventType === types.setPiece || eventType === types.shot) return takerQuestion(pad, side, eventType, payload);
  return null;
}

/** `side` is the entry's: the one that scored, or the one that put it in. */
function goalQuestion(pad: Pad, side: Side, payload: Record<string, unknown>): PeriodFollowUp | null {
  const { spec, facts, t } = pad;
  // A goal that still needs its kind is for the pad's own panel, which asks for that and nothing else.
  if (payload.person !== undefined || (spec.rules.goalKindRequired && payload.kind === undefined)) return null;
  const groups = peopleRows(pad, side, "person");
  if (groups.length === 0) return null;
  const skip = t("pad.phone.ask.dontKnow");
  if (payload.kind === OWN_GOAL) {
    return { id: "own-goal", title: t("pad.phone.ask.whoPutItIn"), note: t("pad.phone.note.goalFor", { team: teamOf(pad, otherSide(side)) }), switches: [], groups, skip };
  }
  return {
    id: "scorer",
    title: t("pad.phone.ask.whoScored"),
    note: `${teamOf(pad, side)}. ${t("pad.phone.note.goalRecorded")}`,
    switches: facts.goal.switches.map((field) => ({
      id: field,
      label: t(`pad.${spec.key}.action.goal.field.${field}`),
      on: payload[field] === true,
      answer: ({ [field]: on, ...rest }) => (on === true ? rest : { ...rest, [field]: true }),
    })),
    groups,
    skip,
  };
}

/** Nothing about one that is recorded without how it ended, such as a corner. */
function takerQuestion(pad: Pad, side: Side, type: string, { kind, outcome, person }: Record<string, unknown>): PeriodFollowUp | null {
  const { t } = pad;
  if (typeof outcome !== "string" || person !== undefined) return null;
  const groups = peopleRows(pad, side, "person");
  if (groups.length === 0) return null;
  const note = phoneText(t, "pad.phone.note.attemptRecorded", { what: attemptName(pad, type, kind), outcome: enumLabel("outcome", outcome, t).toLowerCase() });
  return { id: "taker", title: t("pad.phone.ask.whoTookIt"), note, switches: [], groups, skip: t("pad.phone.ask.dontKnow") };
}

/** Who it was, where the sheet did not ask, then what for, with the minutes. The minutes alone below the level that records players. */
function cardQuestion(pad: Pad, side: Side, payload: Record<string, unknown>): PeriodFollowUp | null {
  const { spec, facts, view, t } = pad;
  const { class: classKey, person, servedBy, reason } = payload;
  if (typeof classKey !== "string") return null;
  const minutes = minutesOf(pad, classKey);
  const card = t("pad.phone.forTeam", { what: classLabel(spec, classKey, t), team: typeof person === "string" ? nameOf(pad, person) : teamOf(pad, side) });
  const note = [`${card}.`, t("pad.phone.note.cardRecorded"), ...(minutes === null ? [facts.words.offForRest(t)] : [])].join(" ");

  if (facts.cardSavedAt === "class" && person === undefined && servedBy === undefined) {
    const serves = facts.servedByOf.includes(classKey);
    const groups = peopleRows(pad, side, serves ? "servedBy" : "person");
    const title = t(serves ? `pad.${spec.key}.action.suspensionStart.field.servedBy` : `pad.${spec.key}.dock.suspension.title`);
    if (groups.length > 0) return { id: serves ? "servedBy" : "person", title, note, switches: [], groups, skip: t("pad.phone.ask.dontKnow") };
  }

  if (reason !== undefined) return null;
  const canChange = facts.minutesChange === "all" || facts.minutesChange.includes(classKey);
  const stepper = minutes === null || !canChange ? null : minutesStep(pad, classKey, minutes, payload.minutes);
  const shared = { note, switches: [], ...(stepper === null ? {} : { stepper }) };
  if (view.band < 2) return stepper === null ? null : { ...shared, id: "minutes", title: stepper.label, groups: [], skip: t("pad.phone.clock.done") };
  const rows = spec.rules.suspensionReasons.map((one): PhoneFollowUpRow => ({ id: one, label: enumLabel("reason", one, t), answer: (given) => ({ ...given, reason: one }) }));
  return { ...shared, id: "reason", title: t(`pad.${spec.key}.sheet.suspension.reason.title`), groups: [{ rows }], skip: t("pad.phone.ask.noReason") };
}

/** `usual`: the class's own minutes. The entry has a number only while it is another one. */
function minutesStep({ spec, view, t }: Pad, classKey: string, usual: number, given: unknown): NonNullable<PeriodFollowUp["stepper"]> {
  const { min, max } = spec.rules.suspensionMinutes(view.cfg);
  const value = typeof given === "number" ? given : usual;
  return {
    label: t(`pad.${spec.key}.action.suspensionStart.field.minutes`),
    value,
    min,
    max,
    usual: value === usual ? phoneText(t, "pad.phone.minutes.usualTime") : phoneText(t, "pad.phone.minutes.usual", { n: usual }),
    answer: (chosen) => (entry) => ({
      ...Object.fromEntries(Object.entries(entry).filter(([field]) => field !== "minutes")),
      ...awardedMinutes(view.cfg, classKey, chosen),
    }),
  };
}
