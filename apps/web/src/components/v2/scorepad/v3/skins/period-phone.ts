// v3/skins/period-phone.ts — the phone pad's boards of a period sport: a clock over two teams, each with its running cards and its keys, and the
// shoot-out. One builder for all of them. It names no sport: what only one of them has comes in as `PeriodPhoneFacts` (`<sport>-phone.ts`), and what it has to
// ask "which sport is this?" for is a fact that is missing. No rule is typed here either: periods, lengths, classes and who is short come from the
// engine, the skin's spec and the match's config. Pure data: nothing here sends an entry.
//
// A key with something to ask opens a sheet (`goal:<side>`, `card:<side>`, `period-end:<phase>`; in More `stroke:<side>`, `shot:<side>`,
// `swap:<side>` and `injured:<side>`), and what can wait is asked once the entry is recorded (`followUp`).
import { playingSquad } from "@seazn/engine/core";
import { padEnumValues } from "@seazn/engine/pad";
import type { AnySportModule } from "@seazn/engine/sport";
import { knownEvents } from "@/lib/ladder/reported-score";
import { enumLabel } from "@/lib/scoring-vocab";
import { formatClock, type GameTimeStamp } from "../clock";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneAsks, PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard, PhoneClockFace, PhoneColumn, PhoneFollowUp, PhoneFollowUpRow, PhoneKickMark, PhoneKickRow, PhoneKicksBoard, PhoneMark, PhonePress, PhoneQuestion, PhoneRow } from "../phone/types";
import { RETIREMENT_TYPE, retireSlotId } from "../retirement-slot";
import { byShirt, numberedName, shirtNumbersOf } from "../shirt-numbers";
import { SIDE_WORD_KEY } from "../side-words";
import type { CandidateGroup, ContextSlot, GuidedSheetSpec, GuidedSheetStep, PadHostView, TapEvent } from "../types";
import { goalFor, ownGoalPayload } from "./own-goal";
import { awardedMinutes, breakAfter, endRows, nowOf, runningCards, strengthNow, unservedCards, type EndRow, type RunningCard } from "./period-live";
import {
  RELEASE_SHEET,
  SET_PIECE_SHEET,
  SHOOTOUT_PHASE,
  SIDES,
  SWAP_TYPE,
  asCfg,
  asState,
  asSummary,
  attemptSheetKey,
  attemptsTaken,
  bandsOf,
  benchOf,
  buildClock,
  buildRetirementSlots,
  classLabel,
  entrantOf,
  escalatingOf,
  eventTypesOf,
  isPlayPhaseToken,
  nextAdvanceOf,
  nextGoalWins,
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
  takerSlot,
  vocabKey,
  whistleAt,
  withStamp,
  type PeriodSkinSpec,
  type Side,
  type TFn,
} from "./period-shared";
import { faceSeconds, periodLengths } from "./period-time";

/** The board of a match in play, and that of a shoot-out. */
export type PeriodBoardSpec = PhoneBoardSpec & { board: PhoneClockBoard };
export type PeriodKicksSpec = PhoneBoardSpec & { board: PhoneKicksBoard };

const NAMED_PERIODS: readonly string[] = ["Q1", "Q2", "Q3", "Q4", "H1", "H2", "P1", "P2", "P3", "P4"];

/** "2nd quarter". A phase with no name of its own is its scoreboard token, which a scorer reads as it is: OT. `t` is not asked for one that is
 *  not there: it would write a warning on every drawing. */
export const periodName = (phase: string, t: TFn): string => (NAMED_PERIODS.includes(phase) ? t(`pad.phone.period.${phase}`) : phase);
/** "the 2nd quarter", for a sentence: a quarter, a half and a period do not take the same article in every language. */
export const thePeriod = (phase: string, t: TFn): string => (NAMED_PERIODS.includes(phase) ? t(`pad.phone.thePeriod.${phase}`) : phase);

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

export interface AssistFacts {
  /** Kinds of goal without any, beside an own goal. */
  notFor: readonly string[];
  /** One question for each, in order. `none`: the way out of it. `named`: the scorer, then the assists so far. */
  ask: readonly { title: (t: TFn) => string; note: (named: readonly string[], t: TFn) => string; none: (t: TFn) => string }[];
}

export interface AddGoalFacts {
  title: (t: TFn) => string;
  /** That it is not counted yet. `setPiece`: which one it was, null for a shot. */
  note: (setPiece: string | null, t: TFn) => string;
  add: (t: TFn) => string;
  notNow: (t: TFn) => string;
}

export interface PeriodPhoneFacts {
  /** The sport's engine module: `PadHostView` has none. The strength at this second comes from its own `summary`, how a shot or a set piece can end from
   *  its `padSpec`, and who was still off when play ended from a fold of the match up to there. */
  module: AnySportModule;
  /** `clockDirectionOf` of the sport. */
  direction: "up" | "down";
  /** Under Goal, in this order. */
  small: readonly ("card" | SetPieceKey)[];
  /** The rows of More that ask something, in this order, each for both teams. The cards that can be ended come after them. */
  more: readonly (SetPieceRow | "shot" | "swap" | "injured")[];
  /** All of More's rows in the shoot-out, in this order. What is not here is not offered in it. */
  shootoutMore: readonly ("card" | "endEarly" | "swap")[];
  /** How a running card of a class is drawn. `word`: in front of the shirt number, for a sport whose classes are words. `minutes`: the class's own
   *  in this match, null for one that has none. */
  mark: (classKey: string, minutes: number | null, t: TFn) => Pick<PhoneMark, "look" | "shape"> & { word: string | null };
  /** `kindFirst`: Goal asks what kind it was before anything is saved. Otherwise the tap is the goal, and an own goal is told with the scorer.
   *  `switches`: beside *Who scored?*, in this order. `emptyNet` is a field of the entry. Any other is a kind of goal: one of them at most is on, and one
   *  this match does not record is not there. */
  goal: { kindFirst: boolean; switches: readonly string[] };
  /** The kinds a goal has by the strength alone: for the team with more players, and for the one with fewer. The key records it. Null: the scorer says it. */
  strengthKinds: { more: string; fewer: string } | null;
  /** Who set the goal up, asked once its scorer is named, where the match records it. Null: never. */
  assists: AssistFacts | null;
  /** The goal that goes with a scored shot or set piece, offered after it. Null: the scorer taps Goal too (`noGoalAdded`). */
  addGoal: AddGoalFacts | null;
  /** What saves a card: its player, who is asked on the sheet, or its class. Then the player is asked after it. */
  cardSavedAt: "person" | "class";
  /** Classes whose player is not offered again in this match: he scores, takes and serves nothing, and does not come on. */
  sendsOff: readonly string[];
  /** Those whose player can get no further card either. */
  noMoreCards: readonly string[];
  /** Who may take no attempt, or no further one. He stays on the list, with the word for it beside his name. `given`: classes that do it when given in the
   *  shoot-out. `unserved`: so does any card that still had time left when play ended. */
  outOfShootout: { given: "all" | readonly string[]; unserved: boolean };
  /** Classes whose minutes the scorer can change, of those that have any. */
  minutesChange: "all" | readonly string[];
  /** Classes that ask who serves in place of who it was. Read only where `cardSavedAt` is "class", as is the next. */
  servedByOf: readonly string[];
  /** The engine's name for the position of a player who serves nothing, his own card neither: somebody else is asked for. Null: nobody ever is, except
   *  for a class of `servedByOf`. Without a name for the card's player that is asked as well, because it could be his. */
  neverServes: string | null;
  /** Entries of the line-up this sport never offers on the phone, neither as a key nor in More. */
  leftOut: readonly (typeof SWAP_TYPE | typeof RETIREMENT_TYPE)[];
  /** What is large in a break: its word, with what comes next under it, or the digits, with the word under them. */
  breakIs: "word" | "digits";
  strengthColoured: boolean;
  words: {
    /** Under the clock while the phase is played, and at the top of the question that ends it. */
    phaseName: (phase: string, t: TFn) => string;
    /** The break between these two phases. Null: it has no word of its own. */
    breakWord: (after: string, next: string, t: TFn) => string | null;
    /** The phase that comes, under a break's word. Only where `breakIs` is "word". */
    next?: (next: string, t: TFn) => string;
    /** The wide key in a break. */
    startOf: (next: string, t: TFn) => string;
    /** The key that ends this phase. The last period of regulation time never asks: that is full time in every sport. */
    endOf: (phase: string, t: TFn) => string;
    /** The question before this phase ends. `ends`: play is over with it. */
    endAsk: (phase: string, ends: boolean, t: TFn) => string;
    /** Under that question: the time the period still has. */
    timeLeft: (time: string, t: TFn) => string;
    /** Under it as well: a break comes next, and then another period. Absent: only the break itself says it. */
    breakNext?: (t: TFn) => string;
    /** Under it as well: the score is level, and overtime or a shoot-out comes next. */
    levelNext: (view: PadHostView, next: string, t: TFn) => string;
    /** Over the players who are in play now, where a list has the bench too. Absent: only the bench has a heading. */
    playing?: (t: TFn) => string;
    /** Beside a player who has a card already, where the engine says so (`escalatingOf`). Absent in a sport where a second card is no worse than a first. */
    hasCard?: (t: TFn) => string;
    /** The phase in the middle of a sentence. */
    thePeriod: (phase: string, t: TFn) => string;
    /** That a card counts already, over the questions about it. */
    cardRecorded: (t: TFn) => string;
    /** Who serves it. Only a sport that asks has it. */
    whoServes?: (t: TFn) => string;
    /** On the sheet of a shot or a set piece: the engine counts no goal for it, a scored one neither. Absent in a sport that says it another way. */
    noGoalAdded?: (t: TFn) => string;
    /** A row of More that ends a card before its time. `named`: `who` is in it, the player or the class of a card without one. Else the line beside it
     *  has him. */
    endEarly: { named: boolean; label: (who: string, t: TFn) => string };
    /** Over the shoot-out, and after it. In a language of its own each sport has its own word for one. */
    shootoutScore: (score: string, t: TFn) => string;
    /** In the shoot-out, once each team has had the attempts of its first series: in place of the attempt's number. */
    extraAttempts: (t: TFn) => string;
    /** Beside a player who has taken one in this series. */
    hasTaken: (t: TFn) => string;
    /** Beside one of those `outOfShootout` keeps out. */
    outOfShootout?: (t: TFn) => string;
    /** Why the clock cannot be put back past the last entry. `time`: what the face read then. */
    atFloor: (time: string, t: TFn) => string;
    /** How the match was won. Null: the words every sport has for it. */
    result: (view: PadHostView, t: TFn) => { line: string; note?: string } | null;
  };
}

export interface PeriodPhone {
  /** Null before Start match. Its `board.kind` says which of the two it is: the shoot-out has its own from its first moment on, over its end. */
  board: (view: PadHostView, t: TFn) => PeriodBoardSpec | PeriodKicksSpec | null;
  /** What to ask about an entry that counts already. Null: nothing, or nothing more. `view` has the entry as its key made it. What was answered
   *  since is only in `payload`. */
  followUp: (eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn) => PhoneAsks;
  /** As `SkinDefV3.phoneAddsTo`: the team a goal counts for. */
  addsTo: (event: TapEvent, sides: { home: string; away: string }) => string | null;
}

/** The winner of a match or of a shoot-out, with the winner's figure first. */
export function ahead(home: number, away: number): { winner: Side; score: string } {
  return { winner: home > away ? "home" : "away", score: `${Math.max(home, away)}–${Math.min(home, away)}` };
}

export function makePeriodPhone(spec: PeriodSkinSpec, facts: PeriodPhoneFacts): PeriodPhone {
  return {
    board: (view, t) => buildBoard({ spec, facts, view, t }),
    followUp: (eventType, view, payload, t) => followUpOf({ spec, facts, view, t }, eventType, payload),
    addsTo: ({ type, payload }, sides) => {
      const side = SIDES.find((one) => sides[one] === payload.by);
      return type !== eventTypesOf(spec).goal || side === undefined ? null : sides[goalFor(payload, { kind: OWN_GOAL }, side, otherSide(side))];
    },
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

function buildBoard(pad: Pad): PeriodBoardSpec | PeriodKicksSpec | null {
  if (resolvePhase(pad.view) === "pre") return null;
  return (asState(pad.view.state).shootout ?? null) === null ? clockSpec(pad) : kicksSpec(pad);
}

function clockSpec(pad: Pad): PeriodBoardSpec {
  const { facts, view, t } = pad;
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

function clockFace(pad: Pad): PhoneClockFace {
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
  const line = after !== null && facts.breakIs === "word" ? (facts.words.next?.(phase, t) ?? "") : (word ?? facts.words.phaseName(phase, t));
  // None while an entry of a later period stands, after a whistle was taken back. Then no digits either: 0:00 is not the time.
  const noClock = buildClock(view) === null;
  const started = after === null && view.clockAt !== undefined;
  const strength = strengthNow(view, facts.module, nowOf(view));
  return {
    ...shared,
    // In overtime that a goal ends, that is what counts: the key under the teams still names the period.
    ...(noClock && large === null ? { shown: line, words: "" } : { shown: large, words: after === null && nextGoalWins(spec, view) ? t("pad.call.nextGoal") : line }),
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
            says: t("pad.phone.strength", { a: strength.home, b: strength.away }),
          },
        }),
    ...(facts.direction === "down" && length !== undefined ? { countsDownFrom: length } : {}),
  };
}

/** Named after the period it ends, never after where the match goes next: that is "FT" from overtime as well. */
function endKey(pad: Pad): PhoneBoardKey | null {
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

function column(pad: Pad, side: Side): PhoneColumn {
  const { spec, facts, view, t } = pad;
  const types = eventTypesOf(spec);
  const team = teamOf(pad, side);
  const by = entrantOf(asState(view.state), side);
  const key = (id: string, label: string, press: PhonePress): PhoneBoardKey => ({
    id: `${id}-${side}`,
    label,
    says: t("pad.phone.forTeam", { what: label, team }),
    press,
  });
  const small = facts.small.flatMap((one): PhoneBoardKey[] => {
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
          ...key("goal", t(`pad.${spec.key}.action.goal`), facts.goal.kindFirst ? { sheet: `goal:${side}` } : { event: { type: types.goal, payload: { by, ...strengthKind(pad, side, nowOf(view)) } } }),
          covers: [`goal-${side}`],
        },
    small,
    note: isOver(pad) || hasLineup(pad, side) ? null : t("pad.phone.noLineup"),
  };
}

/**
 * What a goal of this team is by the strength at `now`, before the goal ends anybody's penalty. Nothing between even teams, nor in a match that does not
 * record that kind. Nothing either while the board shows no time left on a card: where nobody reads a clock a penalty never ends by itself, and every goal
 * to the end of the match would be marked. The scorer still has the switches.
 *
 * A penalty of the goal's own second counts when it was entered first: the later tap decides. By the book it was called at that whistle and does not count,
 * but nothing in the match says which of the two came first.
 */
function strengthKind({ spec, facts, view }: Pad, side: Side, now: GameTimeStamp | null): { kind?: string } {
  if (facts.strengthKinds === null || nowOf(view) === null) return {};
  const strength = strengthNow(view, facts.module, now);
  const more = strength === null ? 0 : strength[side] - strength[otherSide(side)];
  const kind = more > 0 ? facts.strengthKinds.more : facts.strengthKinds.fewer;
  return more !== 0 && spec.rules.goalKinds(view.cfg).includes(kind) ? { kind } : {};
}

/** Whether a set piece of this kind can be recorded now. */
const recordsSetPiece = (pad: Pad, kind: string): boolean => offers(pad, eventTypesOf(pad.spec).setPiece) && asCfg(pad.view.cfg).setPieceKinds?.includes(kind) === true;

/** The pad's tile for every kind of set piece. A key or a row stands for it once each kind of this match has one of its own. */
function setPieceTile({ facts, view }: Pad): Pick<PhoneBoardKey, "covers"> {
  const own = [...facts.small, ...facts.more].flatMap((one) => (typeof one === "string" ? [] : [one.kind]));
  return asCfg(view.cfg).setPieceKinds?.every((kind) => own.includes(kind)) === true ? { covers: [SET_PIECE_SHEET] } : {};
}

/** Nobody is off once the match is over, though the engine keeps a card for the rest of the match. */
function running(pad: Pad, side: Side): NonNullable<PhoneColumn["running"]> {
  const { facts, view, t } = pad;
  const cards = isOver(pad) ? [] : runningCards(view, facts.module, nowOf(view)).filter((card) => card.side === side);
  const [first, second] = cards.map((card) => markOf(pad, card));
  return { lines: [first ?? null, second ?? null], rest: cards.length > 2 ? t("pad.phone.more", { n: cards.length - 2 }) : null };
}

function markOf(pad: Pad, { classKey, person, permanent, left }: RunningCard): PhoneMark {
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
    text: join(" ", what, who),
    ...(time === undefined ? {} : { time }),
    says:
      shirt !== undefined && time !== undefined
        ? t("pad.phone.mark.says", { class: name, n: shirt, time })
        : join(", ", name, who, permanent ? t(`pad.${spec.key}.strip.permanent`) : time),
  };
}

/** The tile of each side for these entries. */
const LINEUP_TILES = { [SWAP_TYPE]: swapSlotId, [RETIREMENT_TYPE]: retireSlotId } as const;

/** What cannot be used for a lasting reason: what the sport leaves out, and what a team has nobody for. The entry itself goes too when neither team
 *  can have it. And the tile that ends a card, while the engine holds only cards whose time is up: there is no row for one (`endRows`). */
function hiddenOf(pad: Pad): readonly string[] {
  const lineup = ([SWAP_TYPE, RETIREMENT_TYPE] as const).flatMap((type) => {
    const without = SIDES.filter((side) => pad.facts.leftOut.includes(type) || !hasPlayersFor(pad, side, type));
    return [...without.map(LINEUP_TILES[type]), ...(without.length === SIDES.length ? [type] : [])];
  });
  return [...lineup, ...(releasableBox(pad.view).length > 0 && cardsToEnd(pad).length === 0 ? [RELEASE_SHEET] : [])];
}

// ---------------------------------------------------------------------------
// The shoot-out
// ---------------------------------------------------------------------------

/** The phone's own pick of who goes first (`PadHostView.contextOverrides`): a side, or `""` once it was cleared. It counts until an entry says it. */
const FIRST_TO_GO = "firstKicker";

/** How many attempts each team has in a series. The config's schema takes no shoot-out without it. */
const seriesOf = (view: PadHostView): number => asCfg(view.cfg).shootout!.attempts!;

const attemptsOf = (view: PadHostView, side: Side) => attemptsTaken(view.state).filter((attempt) => attempt.side === side);

/**
 * Who of this team has taken an attempt in the present series. When the series is full nobody has. A retake is none, and one without a name is
 * nobody's. `before`: not counting the team's last attempt.
 */
export function takersGone(view: PadHostView, side: Side, before = false): ReadonlySet<string> {
  const taken = attemptsOf(view, side).slice(0, before ? -1 : undefined);
  const series = seriesOf(view);
  return new Set(taken.slice(Math.floor(taken.length / series) * series).flatMap(({ person }) => person ?? []));
}

interface Taker {
  readonly id: string;
  readonly lead?: string;
  /** He has gone, or has a card that keeps him out of the rest of it. */
  readonly tag?: string;
}

/** Of a team, who may take no attempt: for a card given since the last whistle that stands, or one that was not over at it. Where a card can be served for
 *  its player (`whoServes`) that is whoever serves it too, and one who never serves (`neverServes`) is not off for his own. */
function outOfShootout(pad: Pad, side: Side): ReadonlySet<string> {
  const { spec, facts, view } = pad;
  const { advance, suspStart } = eventTypesOf(spec);
  const { given, unserved } = facts.outOfShootout;
  const standing = standingOf(view);
  const inIt = standing.slice(standing.findLastIndex(({ type }) => type === advance) + 1).flatMap(({ type, payload }) => {
    const { class: classKey, ...who } = payload as { class?: string; person?: string; servedBy?: string };
    return type === suspStart && classKey !== undefined && (given === "all" || given.includes(classKey)) ? [who] : [];
  });
  const cards = [...inIt, ...(unserved ? unservedCards(view, facts.module, advance) : [])];
  const stays = neverServing(pad, side);
  return new Set(cards.flatMap(({ person, servedBy }) => [stays.includes(person) ? undefined : person, facts.words.whoServes === undefined ? undefined : servedBy].filter((one) => one !== undefined)));
}

/** Everybody of this team who may take one, the bench too, in shirt order and those who have gone last. None below the level that records players. */
function takersOf(pad: Pad, side: Side, before = false): readonly Taker[] {
  const { facts, view, t } = pad;
  if (view.band < 2) return [];
  const { playing, bench } = squadOf(pad, side);
  const shirts = shirtNumbersOf(view.squads);
  const gone = takersGone(view, side, before);
  const out = outOfShootout(pad, side);
  const people = byShirt([...playing, ...bench], shirts).map((id): Taker => {
    const tag = out.has(id) ? facts.words.outOfShootout?.(t) : gone.has(id) ? facts.words.hasTaken(t) : undefined;
    return { id, ...(shirts[id] === undefined ? {} : { lead: shirts[id] }), ...(tag === undefined ? {} : { tag }) };
  });
  return [...people.filter(({ id }) => !gone.has(id)), ...people.filter(({ id }) => gone.has(id))];
}

/** Null where there is nobody to ask for. */
function takerSlotOf(pad: Pad, side: Side): ContextSlot | null {
  const people = takersOf(pad, side);
  if (people.length === 0) return null;
  const id = takerSlot(attemptsTaken(pad.view.state).length);
  const picked = pad.view.contextOverrides[id];
  return {
    id,
    label: "pad.phone.shootout.whoTakes",
    // One of the other team was picked before *Other team first*. One of this team can have been sent off since.
    ...(picked !== undefined && people.some((one) => one.id === picked) ? { personId: picked } : {}),
    pool: "all",
    required: false,
    candidates: people.map((one) => one.id),
    candidateMeta: Object.fromEntries(people.map(({ id: person, ...meta }) => [person, meta])),
  };
}

function takerKey(pad: Pad, slot: ContextSlot, team: string): PhoneBoardKey {
  const { view, t } = pad;
  const { id, personId: person } = slot;
  const title = t("pad.phone.shootout.whoTakes");
  // The slot's name has the attempt's number: another scorer's attempt closes the question about this one.
  const press: { question: PhoneQuestion } = { question: { id, title, of: team, slots: [id], preselect: {} } };
  const note = t(person === undefined ? "pad.phone.shootout.optional" : "pad.phone.shootout.change");
  if (person === undefined) return { id: "taker", label: title, note, says: `${title} ${note}`, press };
  const name = nameOf(pad, person);
  const lead = slot.candidateMeta?.[person]?.lead;
  return { id: "taker", label: name, ...(lead === undefined ? {} : { lead }), note, says: `${title} ${numberedName(name, person, shirtNumbersOf(view.squads))}. ${note}`, press };
}

/** A shoot-out that a player reported, or some of it: only the attempts that somebody really entered, by team. Its others were made up to carry the
 *  score, so neither they nor how many there were is drawn. Null: every attempt is known. Football has the same (`kicksKnown`), without a retake. */
function attemptsKnown({ spec, view }: Pad): ((side: Side) => PhoneKickMark[]) | null {
  if (view.reportedSpan === undefined) return null;
  const entered = standingOf(view).filter(({ type }) => type === eventTypesOf(spec).attempt);
  const known = knownEvents(spec.key, view.reportedSpan, entered);
  if (known.length === entered.length) return null;
  return (side) => known
    .map(({ payload }) => payload as { by?: string; scored?: boolean; void?: boolean })
    .filter((attempt) => attempt.by === entrantOf(asState(view.state), side) && attempt.void !== true)
    .map(({ scored }) => (scored === true ? "scored" : "missed"));
}

/** The attempts of the first series, and after them a line with the last two rounds, the same two in both rows. `rounds`: how many were begun. */
function kickMarks(taken: readonly { scored: boolean }[], next: boolean, extra: boolean, series: number, rounds: number): PhoneKickMark[] {
  const drawn = (some: readonly { scored: boolean }[]) => some.map(({ scored }): PhoneKickMark => (scored ? "scored" : "missed"));
  const regular = drawn(taken.slice(0, series));
  if (extra) return [...regular, "gap", ...drawn(taken.slice(Math.max(series, rounds - 2))), ...(next ? (["next"] as const) : [])];
  const open = Array.from({ length: series - regular.length }, (_, i): PhoneKickMark => (next && i === 0 ? "next" : "open"));
  return [...regular, ...open];
}

/** The two rows, whose turn it is, and the keys. Whose turn is the engine's to say, because the sports differ after the first series; before the first
 *  entry it is the pick of this phone. */
function kicksSpec(pad: Pad): PeriodKicksSpec {
  const { facts, view, t } = pad;
  const over = isOver(pad);
  const taken = attemptsTaken(view.state);
  const [series, detail] = [seriesOf(view), asSummary(view.summary).detail];
  const next = over ? null : (SIDES.find((side) => side === detail?.shootoutNext) ?? SIDES.find((side) => side === view.contextOverrides[FIRST_TO_GO]) ?? null);
  const counts = { home: attemptsOf(view, "home").length, away: attemptsOf(view, "away").length };
  const extra = next === null ? Math.max(counts.home, counts.away) > series : counts[next] >= series;
  const known = attemptsKnown(pad);
  const row = (side: Side): PhoneKickRow => {
    const score = detail?.shootout?.[side] ?? 0;
    return {
      side,
      name: teamOf(pad, side),
      marks: known === null ? kickMarks(attemptsOf(view, side), side === next, extra, series, Math.max(counts.home, counts.away)) : [...known(side), ...(side === next ? (["next"] as const) : [])],
      score: String(score),
      says: known === null ? t("pad.phone.shootout.scoredOf", { scored: score, taken: counts[side] }) : String(score),
    };
  };
  const last = lastAttempt(pad);
  const won = over ? facts.words.result(view, t) : null;
  const more = moreOf(pad);
  const slot = next === null ? null : takerSlotOf(pad, next);
  const shared = {
    kind: "kicks",
    title: facts.words.shootoutScore(`${officialScoreOf(view, "home")}–${officialScoreOf(view, "away")}`, t),
    rows: [row("home"), row("away")],
    taken: taken.length,
  } as const;
  const count = known !== null ? null : extra ? facts.words.extraAttempts(t) : t("pad.phone.shootout.attemptOf", { n: (next === null ? 0 : counts[next]) + 1, total: series });
  const board: PeriodKicksSpec["board"] = over
    ? { ...shared, count: null, ask: "", taker: null, keys: null, rest: false }
    : next === null
      ? { ...shared, count, ask: t("pad.phone.shootout.whoFirst"), taker: null, keys: [firstKey(pad, "home"), firstKey(pad, "away")], rest: false }
      : {
          ...shared,
          count,
          ask: t("pad.phone.shootout.next", { team: teamOf(pad, next) }),
          // The teams take turns, so one with two in a row opens the next round. In a reported shoot-out the order was made up.
          ...(known === null && taken.at(-1)?.side === next ? { note: t("pad.phone.shootout.firstNow", { team: teamOf(pad, next) }) } : {}),
          taker: slot === null ? null : takerKey(pad, slot, teamOf(pad, next)),
          keys: [attemptKey(pad, next, slot, "scored"), attemptKey(pad, next, slot, "missed")],
          rest: true,
        };
  // Three places that never move (B25). One whose key does not apply now is empty.
  const other = t("pad.phone.shootout.otherFirst");
  const begun = (asState(view.state).shootout?.kicks ?? []).length > 0;
  const keys: PhoneRow["keys"] = [
    next === null || begun ? { gap: "other-first" } : { board: { id: "other-first", label: other, says: other, press: { select: { slotId: FIRST_TO_GO, value: "" } } } },
    next === null ? { gap: "retake" } : { board: { ...attemptKey(pad, next, slot, "retake"), rests: true } },
    more.rows.length > 0 ? { control: "more" } : { gap: "more" },
  ];
  return {
    board,
    rows: over ? [] : [{ height: "action", keys, stays: true }],
    undo: "line",
    question: null,
    ...(slot === null ? {} : { context: { slots: [slot] } }),
    result: over ? (won?.line ?? outcomeLine(view, asState(view.state), t)) : null,
    ...(won?.note === undefined ? {} : { resultNote: won.note }),
    ...(last === null ? {} : { last }),
    extraActions: [],
    players: null,
    more: more.rows,
    hidden: hiddenOf(pad),
    sheets: more.sheets,
  };
}

/** What the skin's own tiles and the engine's entry for an attempt are here. */
const attemptCovers = (pad: Pad): Pick<PhoneBoardKey, "covers"> => ({ covers: [...SIDES.map(attemptSheetKey), eventTypesOf(pad.spec).attempt] });

function firstKey(pad: Pad, side: Side): PhoneBoardKey {
  const team = teamOf(pad, side);
  return { id: `first-${side}`, label: team, says: team, press: { select: { slotId: FIRST_TO_GO, value: side } }, ...attemptCovers(pad) };
}

type AttemptEnd = "scored" | "missed" | "retake";
const attemptWord = ({ spec, t }: Pad, end: AttemptEnd): string => (end === "retake" ? t(`pad.${spec.key}.dock.retake`) : enumLabel("outcome", end, t));

/** One tap, one entry, without a time: the shoot-out has no clock. */
function attemptKey(pad: Pad, side: Side, slot: ContextSlot | null, end: AttemptEnd): PhoneBoardKey {
  const { spec, view, t } = pad;
  const label = attemptWord(pad, end);
  const person = slot?.personId;
  const payload = { by: entrantOf(asState(view.state), side), scored: end === "scored", ...(end === "retake" ? { void: true } : {}), ...(person === undefined ? {} : { person }) };
  return { id: end, label, says: t("pad.phone.forTeam", { what: label, team: teamOf(pad, side) }), press: { event: { type: eventTypesOf(spec).attempt, payload } }, ...attemptCovers(pad) };
}

/** How an attempt ended, from its entry. */
const endOf = (payload: Record<string, unknown>): AttemptEnd => (payload.void === true ? "retake" : payload.scored === true ? "scored" : "missed");

/** The newest entry, when it is of the shoot-out: how it ended, whose it was, and who took it. */
function lastAttempt(pad: Pad): string | null {
  const { spec, view } = pad;
  const entry = view.events.at(-1);
  if (entry?.type !== eventTypesOf(spec).attempt) return null;
  const payload = entry.payload as Record<string, unknown>;
  const side = SIDES.find((one) => entrantOf(asState(view.state), one) === payload.by);
  const { person } = payload;
  return [
    attemptWord(pad, endOf(payload)),
    ...(side === undefined ? [] : [teamOf(pad, side)]),
    ...(typeof person === "string" ? [numberedName(nameOf(pad, person), person, shirtNumbersOf(view.squads))] : []),
  ].join(" · ");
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
          ...(kinds.includes(OWN_GOAL) ? [{ id: OWN_GOAL, label: `pad.${spec.key}.dock.ownGoal`, labelText: t("pad.phone.ownGoalBy", { team: teamOf(pad, otherSide(side)) }) }] : []),
        ],
      },
    ],
    buildPayload: ({ kind }) => withStamp(kind === OWN_GOAL ? ownGoalPayload({ by }, sides, { kind }, []) : { by, kind }, pressStamp(view, pressedAt)),
  };
}

/** The minutes of a class in this match. Null: for the rest of it. */
const minutesOf = ({ view }: Pad, classKey: string): number | null => asCfg(view.cfg).suspensions?.classes?.[classKey]?.minutes ?? null;

const minutesCanChange = (pad: Pad, classKey: string): boolean => {
  const { minutesChange } = pad.facts;
  return minutesOf(pad, classKey) !== null && (minutesChange === "all" || minutesChange.includes(classKey));
};

/** The answer that is none. No reason of the engine's is called this. */
const NO_REASON = "none";

function cardSheet(pad: Pad, side: Side, pressedAt: GameTimeStamp | undefined): GuidedSheetSpec {
  const { spec, facts, view, t } = pad;
  const types = eventTypesOf(spec);
  const at = suspensionStamp(view, pressedAt);
  // The board can still show the break while the card gets a later time, or none: then its time does not start with the period.
  const waits = breakAfter(view, types, phasesOf(pad)) !== null && at?.elapsed === 0;
  const groups = facts.cardSavedAt === "person" ? peopleOf(pad, side, facts.noMoreCards) : [];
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
        const { shape } = facts.mark(classKey, minutes, t);
        const time = minutes === null ? t(`pad.${spec.key}.strip.permanent`) : t("pad.phone.minutes.time", { n: minutes });
        return { id: classKey, label: name, labelText: `${name} · ${time}`, ...(tone.length === 0 ? {} : { tone }), ...(shape === undefined ? {} : { shape }) };
      }),
      ...(waits ? { context: () => [{ text: t("pad.phone.startsWith", { period: facts.words.thePeriod(readPhase(view.state), t) }) }] } : {}),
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
        groups.flatMap(({ ids }) => ids).map((id) => [id, { ...(shirts[id] === undefined ? {} : { lead: shirts[id] }), ...(carded.has(id) && facts.words.hasCard !== undefined ? { tag: facts.words.hasCard(t) } : {}) }]),
      ),
      optional: true,
      noneLabel: "pad.phone.ask.dontKnow",
    });
    // A card without a name has no question after it (`cardQuestion`), so the rest of it is asked here.
    const unnamed = ({ person }: Readonly<Record<string, string>>) => person === "";
    const { min, max } = spec.rules.suspensionMinutes(view.cfg);
    steps.push(
      {
        id: "reason",
        kind: "choice",
        title: `pad.${spec.key}.sheet.suspension.reason.title`,
        options: [{ id: NO_REASON, label: "pad.phone.ask.noReason" }, ...spec.rules.suspensionReasons.map((one) => ({ id: one, label: vocabKey("reason", one) ?? one }))],
        when: unnamed,
      },
      {
        id: "minutes",
        kind: "number",
        title: `pad.${spec.key}.action.suspensionStart.field.minutes`,
        initial: ({ class: classKey = "" }) => minutesOf(pad, classKey) ?? min,
        min,
        max,
        when: (answers) => unnamed(answers) && minutesCanChange(pad, answers.class ?? ""),
      },
    );
  }
  return {
    event: types.suspStart,
    steps,
    // `person` is "" for *Don't know*. The last two are only there with it.
    buildPayload: ({ class: classKey = "", person, reason, minutes }) =>
      withStamp(
        {
          by: entrantOf(asState(view.state), side),
          class: classKey,
          ...(person ? { person } : {}),
          ...(reason === undefined || reason === NO_REASON ? {} : { reason }),
          ...(minutes === undefined ? {} : awardedMinutes(view.cfg, classKey, Number(minutes))),
        },
        at,
      ),
  };
}

/** What the whistle on this phase brings. `ends`: play is over. `says`: null where only the break says it. */
function afterWhistle(pad: Pad, to: string): { ends: boolean; says: string | null } {
  const { facts, view, t } = pad;
  const order = phasesOf(pad);
  if (order.includes(to)) return { ends: false, says: facts.words.breakNext?.(t) ?? null };
  const { home = 0, away = 0 } = asState(view.state).goals ?? {};
  if (home !== away) return { ends: true, says: t("pad.phone.end.wins", { team: teamOf(pad, home > away ? "home" : "away") }) };
  const next = order[order.indexOf(readPhase(view.state)) + 1];
  if (next === undefined) return { ends: true, says: t("pad.phone.end.level") };
  return { ends: next === SHOOTOUT_PHASE, says: facts.words.levelNext(view, next, t) };
}

/** One question with one answer, the key's own words: a tap by mistake would end the period. */
function endSheet(pad: Pad, label: string, to: string, pressedAt: GameTimeStamp | undefined): GuidedSheetSpec {
  const { spec, facts, view, t } = pad;
  const phase = readPhase(view.state);
  const length = periodLengths(view.cfg, phasesOf(pad))[phase];
  // Not the entry's own time, which is 0:00 where nobody reads a clock: that would say there is all of the period left.
  const played = pressStamp(view, pressedAt)?.elapsed;
  const time = played === undefined ? [] : [formatClock(faceSeconds(played, length, facts.direction))];
  // In a break of a match with a clock the board knows that nothing of it is played yet. Then all of it is said to be left: a second tap out of habit
  // would end the period that has just begun.
  const since = played ?? nowOf(view)?.elapsed;
  const left = since === undefined || length === undefined ? 0 : length - since;
  const { ends, says } = afterWhistle(pad, to);
  const lines = [
    [facts.words.phaseName(phase, t), ...time].join(" · "),
    `${officialScoreOf(view, "home")}–${officialScoreOf(view, "away")}`,
    ...(left > 0 ? [facts.words.timeLeft(formatClock(left), t)] : []),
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
        titleText: facts.words.endAsk(phase, ends, t),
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

const inShootout = ({ view }: Pad): boolean => readPhase(view.state) === SHOOTOUT_PHASE;

/** More's rows, and the sheets they open. One that could not be used is not among them. The shoot-out has rows of its own. */
function moreOf(pad: Pad): { rows: readonly PhoneBoardKey[]; sheets: (pressedAt: GameTimeStamp | undefined) => Readonly<Record<string, GuidedSheetSpec>> } {
  const parts = (inShootout(pad) ? pad.facts.shootoutMore : [...pad.facts.more, "endEarly" as const]).map((one): { asked: readonly Asked[]; ends: readonly PhoneBoardKey[] } =>
    one === "endEarly"
      ? { asked: [], ends: endKeys(pad, cardsToEnd(pad)) }
      : { asked: one === "swap" ? swapsAsked(pad) : one === "injured" ? injuredAsked(pad) : one === "card" ? cardsAsked(pad) : attemptsAsked(pad, one), ends: [] },
  );
  const row = ({ id, side, what, covers }: Asked): PhoneBoardKey => {
    const team = teamOf(pad, side);
    return { id: `${id}-${side}`, label: what, note: team, says: pad.t("pad.phone.forTeam", { what, team }), press: { sheet: `${id}:${side}` }, ...(covers === undefined ? {} : { covers }) };
  };
  return {
    rows: parts.flatMap(({ asked, ends }) => [...asked.map(row), ...ends]),
    sheets: (pressedAt) => Object.fromEntries(parts.flatMap(({ asked }) => asked).map(({ id, side, sheet }) => [`${id}:${side}`, sheet(pressedAt)])),
  };
}

/** In the shoot-out only: in play a card has a key in its team's column. */
function cardsAsked(pad: Pad): readonly Asked[] {
  const { spec, t } = pad;
  if (!offers(pad, eventTypesOf(spec).suspStart)) return [];
  return SIDES.map((side) => ({
    id: "card",
    side,
    what: t(`pad.${spec.key}.action.suspensionStart`),
    covers: [suspensionSheetKey(side)],
    sheet: (pressedAt) => cardSheet(pad, side, pressedAt),
  }));
}

function swapsAsked(pad: Pad): readonly Asked[] {
  const { spec, view, t } = pad;
  if (view.band < spec.rules.swapBand || resolvePhase(view) !== "live") return [];
  return SIDES.filter((side) => hasPlayersFor(pad, side, SWAP_TYPE)).map((side) => ({
    id: "swap",
    side,
    what: t(`pad.${spec.key}.action.sub`),
    covers: [swapSlotId(side)],
    sheet: (pressedAt) => swapSheet(pad, side, pressedAt),
  }));
}

/** Off, and nobody comes on. The entry is the wide pad's own. */
function injuredAsked(pad: Pad): readonly Asked[] {
  const { spec, view, t } = pad;
  return buildRetirementSlots(spec, view).flatMap(({ id: slot, side, eventType, buildEvent }) => {
    const { playing } = squadOf(pad, side);
    if (playing.length === 0) return [];
    return {
      id: "injured",
      side,
      what: t("pad.retirement.action"),
      covers: [slot],
      sheet: (pressedAt) => ({
        event: eventType,
        steps: [playerStep(pad, side, "off", "pad.retirement.off", "onfield", playing)],
        buildPayload: ({ off }) => withStamp(buildEvent(off!, "").payload as Record<string, unknown>, pressStamp(view, pressedAt)),
      }),
    };
  });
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
  const text = facts.words.noGoalAdded?.(t);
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
        ...(text === undefined ? {} : { context: () => [{ text }] }),
      },
    ],
    buildPayload: ({ outcome }) => withStamp({ ...entry, outcome }, pressStamp(view, pressedAt)),
  };
}

/** Whether a team has the players for this entry: somebody to go off, and for a change somebody to go on. */
function hasPlayersFor(pad: Pad, side: Side, type: typeof SWAP_TYPE | typeof RETIREMENT_TYPE): boolean {
  const { playing, bench } = squadOf(pad, side);
  return playing.length > 0 && (type === RETIREMENT_TYPE || bench.length > 0);
}

/** One of these players, in this order. */
function playerStep({ view }: Pad, side: Side, id: string, title: GuidedSheetStep["title"], pool: "onfield" | "bench", ids: readonly string[]): GuidedSheetStep {
  const shirts = shirtNumbersOf(view.squads);
  return {
    id,
    kind: "person",
    title,
    pool,
    side,
    groups: [{ ids }],
    candidateMeta: Object.fromEntries(ids.flatMap((person) => (shirts[person] === undefined ? [] : [[person, { lead: shirts[person] }]]))),
  };
}

function swapSheet(pad: Pad, side: Side, pressedAt: GameTimeStamp | undefined): GuidedSheetSpec {
  const { spec, view } = pad;
  const { playing, bench } = squadOf(pad, side);
  return {
    event: SWAP_TYPE,
    steps: [playerStep(pad, side, "off", `pad.${spec.key}.swap.off`, "onfield", playing), playerStep(pad, side, "on", `pad.${spec.key}.swap.on`, "bench", bench)],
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
function endKeys(pad: Pad, cards: readonly EndRow[]): readonly PhoneBoardKey[] {
  const { spec, facts, view, t } = pad;
  const type = eventTypesOf(spec).suspEnd;
  const shirts = shirtNumbersOf(view.squads);
  return cards.flatMap(({ card: { id, side, classKey, person }, blockedBy, again }): PhoneBoardKey[] => {
    if (blockedBy !== null) return [];
    const who = person === null ? [] : [numberedName(nameOf(pad, person), person, shirts)];
    const waiting = cards.filter((other) => other.blockedBy?.id === id).map(({ card }) => t("pad.phone.endThen", { class: classLabel(spec, card.classKey, t) }));
    const name = classLabel(spec, classKey, t);
    const { named, label: words } = facts.words.endEarly;
    const label = words(who[0] ?? name, t);
    const beside = named ? who.map(() => name) : [name, ...who];
    const note = [[...beside, teamOf(pad, side)].join(", "), ...(again ? [t("pad.phone.endAgain")] : []), ...waiting].join(". ");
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

/** Who has a card of these classes, less those taken back. The engine leaves them in the team. */
function whoHas({ spec, view }: Pad, classes: readonly string[]): ReadonlySet<string> {
  const { suspStart } = eventTypesOf(spec);
  return new Set(
    standingOf(view).flatMap(({ type, payload }) => {
      const { class: classKey, person } = payload as { class?: string; person?: string };
      return type === suspStart && classKey !== undefined && person !== undefined && classes.includes(classKey) ? [person] : [];
    }),
  );
}

/** A team's players in shirt order, those who play and the bench, without whoever was sent off. `without`: the classes that do it. */
function squadOf(pad: Pad, side: Side, without: readonly string[] = pad.facts.sendsOff): { playing: readonly string[]; bench: readonly string[] } {
  const gone = whoHas(pad, without);
  const shirts = shirtNumbersOf(pad.view.squads);
  const listed = (ids: readonly string[]) => byShirt(ids.filter((id) => !gone.has(id)), shirts);
  return { playing: listed(onFieldOf(pad.view, side)), bench: listed(benchOf(pad.view, side)) };
}

/** Those who play, then the bench, under their headings. None below the level that records players, and none for a team without a line-up. */
function peopleOf(pad: Pad, side: Side, without?: readonly string[]): readonly CandidateGroup[] {
  if (pad.view.band < 2) return [];
  const { playing, bench } = squadOf(pad, side, without);
  const heading = pad.facts.words.playing?.(pad.t);
  const groups: readonly CandidateGroup[] = [{ ...(heading === undefined ? {} : { heading }), ids: playing }, { heading: pad.t("pad.phone.bench"), ids: bench }];
  return groups.filter(({ ids }) => ids.length > 0);
}

/** Each player's place in the squad. The id of a row gets into the page, so it is made of this and never of his own id. */
const placesOf = (view: PadHostView, side: Side): ReadonlyMap<string, number> => new Map(view.squads[side].members.map(({ personId }, i) => [personId, i]));

/** The same, as the answers of a question. `except`: who is in the entry already. */
function peopleRows(pad: Pad, side: Side, field: "person" | "servedBy" | "assists", { without, except = [] }: { without?: readonly string[]; except?: readonly unknown[] } = {}): PhoneFollowUp["groups"] {
  const { view } = pad;
  const shirts = shirtNumbersOf(view.squads);
  const place = placesOf(view, side);
  const groups = peopleOf(pad, side, without).map(({ heading, ids }) => ({
    ...(heading === undefined ? {} : { heading }),
    rows: ids
      .filter((id) => !except.includes(id))
      .map((id): PhoneFollowUpRow => ({
        id: `player-${place.get(id)}`,
        label: nameOf(pad, id),
        ...(shirts[id] === undefined ? {} : { lead: shirts[id] }),
        answer: (given) => ({ ...given, [field]: field === "assists" ? [...assistsOf(given), id] : id }),
      })),
  }));
  return groups.filter(({ rows }) => rows.length > 0);
}

// ---------------------------------------------------------------------------
// The questions after an entry
// ---------------------------------------------------------------------------

function followUpOf(pad: Pad, eventType: string, payload: Record<string, unknown>): PhoneAsks {
  const types = eventTypesOf(pad.spec);
  const side = SIDES.find((one) => entrantOf(asState(pad.view.state), one) === payload.by);
  if (side === undefined) return null;
  if (eventType === types.goal) return goalQuestion(pad, side, payload);
  if (eventType === types.suspStart) return cardQuestion(pad, side, payload);
  if (eventType === types.setPiece || eventType === types.shot) return takerQuestion(pad, side, eventType, payload);
  if (eventType === types.attempt) return attemptQuestion(pad, side, payload);
  return null;
}

/** `side` is the entry's: the one that scored, or the one that put it in. */
function goalQuestion(pad: Pad, side: Side, payload: Record<string, unknown>): PhoneAsks {
  const { spec, facts, view, t } = pad;
  const { kindFirst } = facts.goal;
  if (payload.person !== undefined) return assistQuestion(pad, side, payload);
  // A goal that still needs its kind is for the pad's own panel, which asks for that and nothing else.
  if (spec.rules.goalKindRequired && payload.kind === undefined) return null;
  const people = peopleRows(pad, side, "person");
  const skip = t("pad.phone.ask.dontKnow");
  if (payload.kind === OWN_GOAL) {
    if (people.length === 0) return kindFirst ? null : "nothing";
    return { id: "own-goal", title: t("pad.phone.ask.whoPutItIn"), note: t("pad.phone.note.goalFor", { team: teamOf(pad, otherSide(side)) }), switches: [], groups: people, skip };
  }
  if (kindFirst && people.length === 0) return null;
  const kinds = spec.rules.goalKinds(view.cfg);
  const own = kindFirst || !kinds.includes(OWN_GOAL) ? [] : [{ rows: [ownGoalRow(pad, side)] }];
  const shared = {
    note: `${teamOf(pad, side)}. ${t("pad.phone.note.goalRecorded")}`,
    switches: facts.goal.switches.filter((one) => one === EMPTY_NET || kinds.includes(one)).map((one) => goalSwitch(pad, one, payload)),
    groups: [...people, ...own],
  };
  // Nobody to name: what is left to say about it is not worth a question by itself.
  if (people.length === 0) return { ...shared, id: "goal", title: t(`pad.${spec.key}.action.goal`), skip: t("pad.phone.clock.done"), onRequest: true };
  return { ...shared, id: "scorer", title: t("pad.phone.ask.whoScored"), skip };
}

const EMPTY_NET = "emptyNet";

function goalSwitch({ spec, t }: Pad, one: string, payload: Record<string, unknown>): PhoneFollowUp["switches"][number] {
  const [label, field, value] = one === EMPTY_NET ? [`pad.${spec.key}.action.goal.field.${one}`, one, true] : [`pad.${spec.key}.kind.${one}`, "kind", one];
  return { id: one, label: t(label), on: payload[field] === value, answer: ({ [field]: on, ...rest }) => (on === value ? rest : { ...rest, [field]: value }) };
}

/** The last of the names, for a goal that was saved as one of the team whose key was tapped. */
function ownGoalRow(pad: Pad, side: Side): PhoneFollowUpRow {
  const state = asState(pad.view.state);
  const sides = { home: entrantOf(state, "home"), away: entrantOf(state, "away") };
  return {
    id: "own-goal",
    label: pad.t("pad.phone.ownGoalBy", { team: teamOf(pad, otherSide(side)) }),
    answer: (given) => ownGoalPayload(given, sides, { kind: OWN_GOAL }, ["person", "assists", EMPTY_NET]),
  };
}

const assistsOf = ({ assists }: Record<string, unknown>): readonly string[] => (Array.isArray(assists) ? assists : []);

/** The next assist of a goal whose scorer is named. */
function assistQuestion(pad: Pad, side: Side, payload: Record<string, unknown>): PhoneAsks {
  const { spec, facts, view, t } = pad;
  if (facts.assists === null) return null;
  const given = assistsOf(payload);
  const ask = given.length < spec.rules.assistsMax ? facts.assists.ask[given.length] : undefined;
  if (ask === undefined || asCfg(view.cfg).assists !== true || [OWN_GOAL, ...facts.assists.notFor].some((kind) => kind === payload.kind)) return "nothing";
  const named = [String(payload.person), ...given];
  const groups = peopleRows(pad, side, "assists", { except: named });
  if (groups.length === 0) return "nothing";
  return { id: `assist-${given.length + 1}`, title: ask.title(t), note: ask.note(named.map((id) => nameOf(pad, id)), t), switches: [], groups, skip: ask.none(t) };
}

/** Nothing about one that is recorded without how it ended, such as a corner. The pad's own panel has the other team's goalkeepers, whom this pad never
 *  asks for, so it does not take the place of a question about nobody. */
function takerQuestion(pad: Pad, side: Side, type: string, payload: Record<string, unknown>): PhoneAsks {
  const { t } = pad;
  const { kind, outcome, person } = payload;
  if (typeof outcome !== "string") return "nothing";
  const goal = addGoalQuestion(pad, side, type, payload);
  const groups = person === undefined ? peopleRows(pad, side, "person") : [];
  if (groups.length === 0) return goal ?? "nothing";
  const note = t("pad.phone.note.attemptRecorded", { what: attemptName(pad, type, kind), outcome: enumLabel("outcome", outcome, t).toLowerCase() });
  return {
    id: "taker",
    title: t("pad.phone.ask.whoTookIt"),
    note,
    switches: [],
    groups,
    skip: t("pad.phone.ask.dontKnow"),
    ...(goal === null ? {} : { afterSkip: (given, view) => addGoalQuestion({ ...pad, view }, side, type, given) }),
  };
}

/** The goal of a scored one, with its player and its time. Its kind is the set piece's own, or goes by the strength at that time as on the Goal key. */
function addGoalQuestion(pad: Pad, side: Side, type: string, payload: Record<string, unknown>): PhoneFollowUp | null {
  const { spec, facts, view, t } = pad;
  const { by, kind, outcome, person, at: shotAt } = payload;
  const { goal, shot } = eventTypesOf(spec);
  if (facts.addGoal === null || outcome !== SCORED || !offers(pad, goal)) return null;
  const at = pressStamp(view, shotAt as GameTimeStamp | undefined);
  const own = typeof kind === "string" && spec.rules.goalKinds(view.cfg).includes(kind) ? { kind } : strengthKind(pad, side, at ?? nowOf(view));
  return {
    id: "add-goal",
    title: facts.addGoal.title(t),
    note: facts.addGoal.note(type === shot ? null : String(kind), t),
    switches: [],
    groups: [],
    adds: { label: facts.addGoal.add(t), event: { type: goal, payload: withStamp({ by, ...own, ...(person === undefined ? {} : { person }) }, at) }, asks: person === undefined },
    skip: facts.addGoal.notNow(t),
  };
}

/** The engine's name for the end of a shot or a set piece that went in. */
const SCORED = "scored";

/**
 * Who took an attempt of the shoot-out, once it is recorded without him: the list there was before it. It does not open by itself, because the next
 * attempt is at hand and whoever wanted to name him had the key for it. The deciding attempt has it too, over the result.
 */
function attemptQuestion(pad: Pad, side: Side, payload: Record<string, unknown>): PhoneAsks {
  const { view, t } = pad;
  if (payload.person !== undefined) return "nothing";
  const place = placesOf(view, side);
  const rows = takersOf(pad, side, payload.void !== true).map(({ id, lead, tag }): PhoneFollowUpRow => ({
    id: `player-${place.get(id)}`,
    label: nameOf(pad, id),
    ...(lead === undefined ? {} : { lead }),
    ...(tag === undefined ? {} : { note: tag }),
    answer: (given) => ({ ...given, person: id }),
  }));
  // A team with nobody to name: the pad's own panel would offer Retake and the other team's players.
  if (rows.length === 0) return "nothing";
  const note = t("pad.phone.forTeam", { what: attemptWord(pad, endOf(payload)), team: teamOf(pad, side) });
  return { id: "taker", title: t("pad.phone.ask.whoTookIt"), note, switches: [], groups: [{ rows }], skip: t("pad.phone.ask.dontKnow"), onRequest: true };
}

/** What there is to ask about a card once it is recorded, in this order: who it was, where the sheet did not ask, who serves it, what for. Opened again it
 *  asks for whatever is still open. */
function cardQuestion(pad: Pad, side: Side, payload: Record<string, unknown>): PhoneAsks {
  const { spec, facts, t } = pad;
  const { class: classKey, person } = payload;
  if (typeof classKey !== "string") return null;
  if (facts.cardSavedAt === "class") {
    const serves = facts.servedByOf.includes(classKey);
    const groups = serves || person !== undefined ? [] : peopleRows(pad, side, "person", { without: facts.noMoreCards, except: [payload.servedBy] });
    if (groups.length > 0) {
      const title = t(`pad.${spec.key}.dock.suspension.title`);
      const afterSkip = (given: Record<string, unknown>, view: PadHostView) => serveQuestion({ ...pad, view }, side, given) ?? reasonAfter({ ...pad, view }, side, given);
      return { id: "person", title, note: cardNote(pad, side, payload), switches: [], groups, skip: t("pad.phone.ask.dontKnow"), afterSkip };
    }
    const serve = serves || neverServing(pad, side).includes(person) ? serveQuestion(pad, side, payload) : null;
    if (serve !== null) return serve;
  }
  // A card without a name was asked for the rest on its sheet, and has no question here: what it lacks is the name, and the names are in the pad's own panel.
  if (facts.cardSavedAt === "person" && person === undefined && peopleOf(pad, side, facts.noMoreCards).length > 0) return null;
  return reasonQuestion(pad, side, payload);
}

/** What is recorded, over each question about it. */
function cardNote(pad: Pad, side: Side, payload: Record<string, unknown>): string {
  const { spec, facts, t } = pad;
  const { class: classKey, person } = payload;
  const key = String(classKey);
  const card = t("pad.phone.forTeam", { what: classLabel(spec, key, t), team: typeof person === "string" ? nameOf(pad, person) : teamOf(pad, side) });
  const forGood = minutesOf(pad, key) === null || facts.sendsOff.includes(key);
  return [`${card}.`, facts.words.cardRecorded(t), ...(forGood ? [t("pad.phone.note.offForRest")] : [])].join(" ");
}

/** Who of this team serves nothing. The squad has no position for a player on the bench, so it is the line-up that says it. */
function neverServing({ facts, view }: Pad, side: Side): readonly unknown[] {
  if (facts.neverServes === null) return [];
  return (view.lineups?.[side].slots ?? []).filter(({ positionKey }) => positionKey === facts.neverServes).map(({ personId }) => personId);
}

/** Who serves it, for its player. Null: nobody has to be asked for. A card for good has no time to serve. */
function serveQuestion(pad: Pad, side: Side, payload: Record<string, unknown>): PhoneFollowUp | null {
  const { facts, t } = pad;
  const { class: classKey, person, servedBy } = payload;
  const title = facts.words.whoServes?.(t);
  if (title === undefined || servedBy !== undefined || minutesOf(pad, String(classKey)) === null) return null;
  const groups = peopleRows(pad, side, "servedBy", { except: [person, ...neverServing(pad, side)] });
  if (groups.length === 0) return null;
  return { id: "servedBy", title, note: cardNote(pad, side, payload), switches: [], groups, skip: t("pad.phone.ask.dontKnow"), afterSkip: (given, view) => reasonAfter({ ...pad, view }, side, given) };
}

/** After *Don't know*: that question again until it is answered, and nothing before it. */
function reasonAfter(pad: Pad, side: Side, payload: Record<string, unknown>): PhoneFollowUp | null {
  const asked = reasonQuestion(pad, side, payload);
  return asked === "nothing" ? null : asked;
}

/** What for, with the minutes. The minutes alone below the level that records players. */
function reasonQuestion(pad: Pad, side: Side, payload: Record<string, unknown>): PhoneFollowUp | "nothing" {
  const { spec, view, t } = pad;
  if (payload.reason !== undefined) return "nothing";
  const classKey = String(payload.class);
  const minutes = minutesOf(pad, classKey);
  const stepper = minutes === null || !minutesCanChange(pad, classKey) ? null : minutesStep(pad, classKey, minutes, payload.minutes);
  const shared = { note: cardNote(pad, side, payload), switches: [], ...(stepper === null ? {} : { stepper }) };
  if (view.band < 2) return stepper === null ? "nothing" : { ...shared, id: "minutes", title: stepper.label, groups: [], skip: t("pad.phone.clock.done") };
  const rows = spec.rules.suspensionReasons.map((one): PhoneFollowUpRow => ({ id: one, label: enumLabel("reason", one, t), answer: (given) => ({ ...given, reason: one }) }));
  return { ...shared, id: "reason", title: t(`pad.${spec.key}.sheet.suspension.reason.title`), groups: [{ rows }], skip: t("pad.phone.ask.noReason") };
}

/** `usual`: the class's own minutes. The entry has a number only while it is another one. */
function minutesStep({ spec, view, t }: Pad, classKey: string, usual: number, given: unknown): NonNullable<PhoneFollowUp["stepper"]> {
  const { min, max } = spec.rules.suspensionMinutes(view.cfg);
  const value = typeof given === "number" ? given : usual;
  const inMinutes = (n: string) => t("pad.phone.minutes.time", { n });
  return {
    label: t(`pad.${spec.key}.action.suspensionStart.field.minutes`),
    value,
    min,
    max,
    words: { less: inMinutes("−1"), value: inMinutes(String(value)), more: inMinutes("+1") },
    usual: value === usual ? t("pad.phone.minutes.usualTime") : t("pad.phone.minutes.usual", { n: usual }),
    answer: (chosen) => (entry) => ({
      ...Object.fromEntries(Object.entries(entry).filter(([field]) => field !== "minutes")),
      ...awardedMinutes(view.cfg, classKey, chosen),
    }),
  };
}
