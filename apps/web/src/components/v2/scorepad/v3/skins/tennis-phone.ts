// Tennis on the phone pad (`SkinDefV3.phoneBoard`, `phoneFollowUp`): what its two halves say, before and after the end, which keys stand under them, the
// sheets those open, the question about a point and the line of the last entry. Plain data, no React. Names, points and the tap are the desktop
// scorebug's own halves; the rest comes from the skin's own helpers and the engine. It scores nothing.
import { foldMatch } from "@seazn/engine/core";
import { tennisPadRules } from "@seazn/engine/pad";
import { tennis as tennisModule } from "@seazn/engine/sports/tennis";
import type { MessageKey } from "@/lib/messages";
import { outcomeTagWords } from "@/lib/outcome-text";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneFollowUp, PhoneHalf, PhoneHalvesBoard, PhoneRow } from "../phone/types";
import { SIDE_WORD_KEY } from "../side-words";
import type { GuidedSheetSpec, GuidedSheetStep, PadHostView, SheetChoiceOption, SheetChoiceStep, SheetPersonStep, StepPredicate } from "../types";
import { SANCTION_LEVEL_STEP_ID, sideNameOf } from "./sanction-ending";
import {
  asState,
  buildDock,
  buildScorebug,
  buildTiles,
  entrantOf,
  GAME_AWARD_TYPE,
  gameAwardTileId,
  INTERRUPTION_TYPE,
  onFieldPlayers,
  POINT_TYPE,
  resolvePhase,
  SANCTION_TYPE,
  sanctionSheetKey,
  servingInfo,
  SET_SUMMARY_TYPE,
  setInProgressOf,
  setScoreSheet,
  sideOfEntrant,
  SIDES,
  vocabKey,
  vocabText,
  withinBand,
  type Side,
  type TFn,
} from "./tennis";
import { deuceKind, pointCalls, serveCourt } from "./tennis-point-call";

type State = ReturnType<typeof asState>;
type ClosedSet = NonNullable<State["sets"]>[number];
type Final = NonNullable<PhoneHalf["final"]>;
type Payload = Readonly<Record<string, unknown>>;

/** The names of the engine's that mean something of their own here, which it does not say in another way. A test holds them to its lists. */
export const ENGINE_NAMES = {
  /** The two a side wins or loses by its own serve, so there is nobody to ask for. */
  kinds: { ace: "ace", doubleFault: "double_fault" },
  /** The one that is a player's, also in a pair, and the one without a name of its own. */
  breaks: { medical: "medical", other: "other" },
  /** The two that ask for an entry of their own: the scorer gives the point, or the game. */
  levels: { point: "point_penalty", game: "game_penalty" },
} as const;

const other = (side: Side): Side => (side === "home" ? "away" : "home");
const joined = (...parts: (string | null | undefined)[]) => parts.filter((part) => part !== null && part !== undefined).join(" · ");
/** Who an entry is about: the player it names, or the whole side, which always has a name. */
const whoOf = (view: PadHostView, side: Side, person: unknown, t: TFn) => (typeof person === "string" ? view.personNames[person] : undefined) ?? sideNameOf(view.entrantNames, side, t);

/** The colour of a violation, on the half and in its sheet. Everything over the first step costs a point, a game or the match. */
const toneOf = (level: string) => (level === tennisPadRules.sanctionLevels[0] ? "caution" : "dismissal");

/** Each side's heaviest violation in this set. The state keeps them without their set, so the entries are gone through again, once there is one. */
function cardsOf(view: PadHostView, state: State, ended: boolean, t: TFn): Record<Side, PhoneHalf["card"]> {
  const recorded: { by: string; level: string; set: number }[] = [];
  if ((state.sanctions ?? []).length > 0 && view.lineups !== undefined) {
    foldMatch(tennisModule, view.cfg as Parameters<typeof tennisModule.init>[0], view.lineups, view.foldedEvents ?? view.events, {
      onFolded: ({ sanctions = [], sets }) => recorded.push(...sanctions.slice(recorded.length).map(({ by, level }) => ({ by, level, set: sets.length }))),
    });
  }
  // At the end no set is under way: played out, or stopped between two sets. Then it is the last one, unless a violation came after it.
  const next = (state.sets ?? []).length;
  const set = ended && !setInProgressOf(state) && !recorded.some((one) => one.set === next) ? next - 1 : next;
  const ladder: readonly string[] = tennisPadRules.sanctionLevels;
  const card = (side: Side): PhoneHalf["card"] => {
    const level = ladder[Math.max(...recorded.filter((one) => one.by === side && one.set === set).map(({ level }) => ladder.indexOf(level)))];
    return level === undefined ? null : { tone: toneOf(level), label: vocabText("level", level, t) ?? level };
  };
  return { home: card("home"), away: card("away") };
}

function middleOf(state: State, cfg: unknown, t: TFn): string | null {
  if (state.points?.kind === "matchTiebreak") return t("pad.tennis.phone.matchTiebreak");
  if (state.points?.kind === "tiebreak") return t("pad.tennis.context.tiebreak");
  const kind = deuceKind(state, cfg);
  return kind === null ? null : t(`pad.tennis.phone.${kind}`);
}

/** The loser's points in its tie-break, as a set is written: 7–6(5). */
const tiebreakNote = ({ tb }: ClosedSet) => (tb === undefined ? undefined : String(Math.min(tb.home ?? 0, tb.away ?? 0)));

/** The top side's games first, whoever won it. */
function setText(set: ClosedSet): string {
  const [games, note] = [`${set.home ?? 0}–${set.away ?? 0}`, tiebreakNote(set)];
  if (set.mtb === true) return `[${games}]`;
  return note === undefined ? games : `${games}(${note})`;
}

/** A box for every set, also for the one the end came in, which nobody won. */
function finalOf(state: State, side: Side, winner: Side | null, t: TFn): Final {
  const boxes = (state.sets ?? []).map((set, index): Final["boxes"][number] => {
    const won = (set[side] ?? 0) > (set[other(side)] ?? 0);
    const note = won ? undefined : tiebreakNote(set);
    const label = set.mtb === true ? t("pad.tennis.phone.matchTiebreakShort") : t("pad.tennis.phone.setName", { n: index + 1 });
    return { label, value: String(set[side] ?? 0), ...(note === undefined ? {} : { note }), won };
  });
  if (setInProgressOf(state)) {
    const inMatchTiebreak = state.points?.kind === "matchTiebreak";
    const label = inMatchTiebreak ? t("pad.tennis.phone.matchTiebreakShort") : t("pad.tennis.phone.setName", { n: boxes.length + 1 });
    boxes.push({ label, value: String((inMatchTiebreak ? state.points : state.games)?.[side] ?? 0), won: false });
  }
  return { boxes, total: { label: t("pad.tennis.scorebug.strip.sets"), value: String(state.setsWon?.[side] ?? 0), won: winner === side } };
}

/** Why it ended early, and whose doing it was: "Retired · Ines Carvalho". */
function endingOf(view: PadHostView, state: State, t: TFn): string | null {
  const ending = outcomeTagWords((key: MessageKey, vars) => t(key, vars), state.outcome)?.full;
  if (ending === undefined) return null;
  const loser = sideOfEntrant(state, state.outcome?.loser);
  const name = loser === null ? undefined : view.entrantNames[loser];
  return [ending.charAt(0).toUpperCase() + ending.slice(1), name].filter((part) => part !== undefined).join(" · ");
}

/** One row of equal keys. A key stands for the skin's tiles, of both sides where there are two, and is there while they are: Set score is gone from the
 *  first point of a set to its last. The row keeps its height: the halves would grow under the scorer's thumb. */
function rowOf(view: PadHostView, state: State, t: TFn): PhoneRow {
  const offered = new Set(buildTiles(view).map(({ id }) => id));
  const own = (id: string, type: string, tiles: readonly string[], label: string, sheet = id): { board: PhoneBoardKey }[] =>
    tiles.some((tile) => offered.has(tile)) ? [{ board: { id, label: t(label), says: t(`pad.tennis.action.${id}`), press: { sheet }, covers: [...tiles, type] } }] : [];
  return {
    height: "action",
    keys: [
      ...own("sanction", SANCTION_TYPE, SIDES.map(sanctionSheetKey), "pad.tennis.phone.key.sanction"),
      ...own("interruption", INTERRUPTION_TYPE, ["interruption"], "pad.tennis.action.interruption"),
      ...own("gameAward", GAME_AWARD_TYPE, SIDES.map(gameAwardTileId), "pad.tennis.phone.key.gameAward"),
      // Not the name of the skin's sheet, which is always there: this one closes when another scorer's point starts the set.
      ...own("setScore", SET_SUMMARY_TYPE, ["setScore"], "pad.tennis.action.setScore", "setGames"),
    ],
    ...(setInProgressOf(state) ? { stays: true } : {}),
  };
}

/** The wide pad's set score, whose four numbers come one after the other, on two steps: both sides' games, and their tie-break points when the games are
 *  a tie-break set's. What may be typed, when the tie-break is asked for and what is recorded are the wide pad's own. */
function setScoreOf(view: PadHostView, state: State, t: TFn): GuidedSheetSpec {
  const wide = setScoreSheet(view);
  const fields = wide.steps.filter((step) => step.kind === "number");
  const tiebreak = fields.filter(({ when }) => when !== undefined);
  return {
    ...wide,
    steps: [
      { id: "games", kind: "numbers", title: "pad.tennis.phone.setName", titleText: t("pad.tennis.phone.setName", { n: (state.sets ?? []).length + 1 }), fields: fields.filter(({ when }) => when === undefined) },
      { id: "tiebreak", kind: "numbers", title: "pad.tennis.context.tiebreak", fields: tiebreak, when: tiebreak[0]!.when },
    ],
  };
}

/** What the keys of the row open. The first three ask for the side first, where the wide pad has a tile for each. Only of the keys that are there: the
 *  pad closes the sheet of a key that goes, as Award game does when another scorer's point starts a tie-break. */
function sheetsOf(view: PadHostView, state: State, t: TFn): Record<string, GuidedSheetSpec> {
  const nameOf = (side: Side) => sideNameOf(view.entrantNames, side, t);
  const sides: SheetChoiceOption[] = SIDES.map((side) => ({ id: side, label: SIDE_WORD_KEY[side], labelText: nameOf(side) }));
  const sideIn = (answers: Payload): Side | null => SIDES.find((side) => side === answers.side) ?? null;
  const rows = (id: string, title: MessageKey, options: SheetChoiceOption[]): SheetChoiceStep => ({ id, kind: "choice", title, options, layout: "rows" });
  const playersOf = (side: Side) => onFieldPlayers(view.squads, side).map(({ personId }) => personId);
  /** Which of a pair. Nobody to choose from, or the one of singles: it is not asked. */
  const who = (side: Side, when: StepPredicate = () => true): SheetPersonStep[] =>
    playersOf(side).length < 2 ? [] : [{ id: `person-${side}`, kind: "person", title: "pad.tennis.sheet.sanction.person.title", pool: "onfield", side, candidates: playersOf(side), when: (answers) => sideIn(answers) === side && when(answers) }];
  const personIn = (answers: Payload): unknown => {
    const side = sideIn(answers);
    if (side === null) return undefined;
    const players = playersOf(side);
    return players.length === 1 ? players[0] : answers[`person-${side}`];
  };
  const levelIn = (answers: Payload): unknown => answers[`${SANCTION_LEVEL_STEP_ID}-${sideIn(answers)}`];
  const by = (answers: Payload) => entrantOf(state, sideIn(answers)!);
  const named = (answers: Payload) => (personIn(answers) === undefined ? {} : { person: personIn(answers) });
  /** What will be recorded, and the one button that does it. Not a `confirm` step: the pad tells there what a disqualification would change for the
   *  side, which is not what a warning does, and its button has one word for every sport. */
  const check = (title: MessageKey, button: MessageKey, read: (answers: Payload) => string): GuidedSheetStep => ({ ...rows("check", title, [{ id: "record", label: button }]), context: (answers) => [{ text: read(answers) }] });

  const ending: readonly string[] = tennisModule.sanctionEnding?.endLevels ?? [];
  const levels = tennisPadRules.sanctionLevels.filter((level) => !ending.includes(level)).map((level): SheetChoiceOption => ({ id: level, label: vocabKey("level", level) ?? level, tone: [toneOf(level)] }));
  return {
    sanction: {
      event: SANCTION_TYPE,
      steps: [
        rows("side", "pad.tennis.sheet.interruption.side.title", sides),
        // The sheet has the name of the violation over it already, so the step says whose it is.
        ...SIDES.map((side) => ({ ...rows(`${SANCTION_LEVEL_STEP_ID}-${side}`, "pad.tennis.sheet.sanction.level.title", levels), titleText: nameOf(side), when: (answers: Payload) => sideIn(answers) === side })),
        ...SIDES.flatMap((side) => who(side)),
        check("pad.tennis.phone.sheet.sanction.check", "pad.tennis.phone.sheet.sanction.record", (answers) => joined(vocabText("level", levelIn(answers), t), whoOf(view, sideIn(answers)!, personIn(answers), t))),
      ],
      buildPayload: (answers) => ({ by: by(answers), level: levelIn(answers), ...named(answers) }),
    },
    interruption: {
      event: INTERRUPTION_TYPE,
      steps: [
        rows("kind", "pad.tennis.sheet.interruption.kind.title", tennisPadRules.interruptionKinds.map((kind) => ({ id: kind, label: vocabKey("kind", kind) ?? kind }))),
        rows("side", "pad.tennis.sheet.interruption.side.title", [...sides, { id: "none", label: "pad.tennis.sheet.interruption.side.none" }]),
        ...SIDES.flatMap((side) => who(side, ({ kind }) => kind === ENGINE_NAMES.breaks.medical)),
        {
          id: "minutes",
          kind: "number",
          title: "pad.tennis.phone.sheet.interruption.minutes",
          hintText: t("pad.tennis.phone.sheet.interruption.untimed"),
          initial: 0,
          min: 0,
          max: Math.floor(tennisPadRules.interruptionMaxSeconds / 60),
        },
      ],
      buildPayload: (answers) => {
        const duration = Number(answers.minutes) * 60;
        return { kind: answers.kind, ...(sideIn(answers) === null ? {} : { by: by(answers), ...named(answers) }), ...(duration > 0 ? { duration } : {}) };
      },
    },
    gameAward: {
      event: GAME_AWARD_TYPE,
      steps: [
        rows("side", "pad.tennis.phone.sheet.gameAward.title", sides),
        check("pad.tennis.phone.sheet.gameAward.check", "pad.tennis.action.gameAward", (answers) => t("pad.tennis.phone.sheet.gameAward.to", { side: nameOf(sideIn(answers)!) })),
      ],
      buildPayload: (answers) => ({ winner: by(answers) }),
    },
    setGames: setScoreOf(view, state, t),
  };
}

const kindOf = ({ meta }: Payload): unknown => (meta as Payload | undefined)?.kind;

/** The question about a point, when the scorer wants to say more: how it was won, and in a pair by whom. The wide pad's panel knows what may be asked;
 *  only after an ace or a double fault it asks for a person all the same. */
export function tennisFollowUp(eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  const { ace, doubleFault } = ENGINE_NAMES.kinds;
  const kind = kindOf(payload);
  const dock = kind === ace || kind === doubleFault ? null : buildDock(eventType, view, t, payload);
  // One chip is the answer it has already.
  if (dock === null || dock.chips.length < 2) return null;
  return {
    id: kind === undefined ? "how" : "who",
    title: dock.title,
    note: null,
    switches: [],
    groups: [
      {
        rows: dock.chips.map(({ id, label, labelText, mutate }) => ({
          id,
          label: labelText ?? t(label),
          // An ace is its server's point, when he is known.
          answer: (given) => ({ ...mutate(given), ...(id === ace && typeof given.server === "string" ? { scorer: given.server } : {}) }),
        })),
      },
    ],
    skip: t("pad.phone.ask.dontKnow"),
    onRequest: true,
  };
}

/** How a point was won and by whom, or what it ended and for whom. A double fault is told of the one who served it, who lost the point. */
function pointSays(view: PadHostView, state: State, side: Side, payload: Payload, t: TFn): [what: string, who: string] {
  const kind = kindOf(payload);
  if (kind !== undefined) {
    const fault = kind === ENGINE_NAMES.kinds.doubleFault;
    return [vocabText("kind", kind, t) ?? t("pad.tennis.action.point"), whoOf(view, fault ? other(side) : side, fault ? payload.server : payload.scorer, t)];
  }
  const name = sideNameOf(view.entrantNames, side, t);
  if ((state.outcome ?? null) !== null) return [t("pad.tennis.phone.last.match"), name];
  if (!setInProgressOf(state)) return [t("pad.tennis.phone.setName", { n: (state.sets ?? []).length }), name];
  // Between two games nobody has a point.
  return [t((state.points?.home ?? 0) + (state.points?.away ?? 0) === 0 ? "pad.tennis.phone.last.game" : "pad.tennis.action.point"), name];
}

/** What the scorer has to press after a penalty, which records no point and no game by itself. Null: nothing, or not at this recording level. */
function penaltyAsks(view: PadHostView, state: State, side: Side, level: unknown, t: TFn): string | null {
  const { levels } = ENGINE_NAMES;
  const name = sideNameOf(view.entrantNames, other(side), t);
  if (level === levels.point && withinBand(POINT_TYPE, view.band)) return t("pad.tennis.phone.last.tapPoint", { side: name });
  if (level !== levels.game || !withinBand(GAME_AWARD_TYPE, view.band)) return null;
  return tennisPadRules.breakerInForce(state) ? t("pad.tennis.phone.last.askOrganiser") : t("pad.tennis.phone.last.tapAward", { key: t("pad.tennis.phone.key.gameAward"), side: name });
}

/** The last entry in tennis's words: what it was, and who. Not that it was recorded: beside Add detail a small phone has room for two short lines.
 *  Undefined: it is not tennis's, or this pad's fold refuses it, and then the pad has words of its own. */
function lastOf(view: PadHostView, state: State, t: TFn): string | undefined {
  const entry = view.events.at(-1);
  // An answer that comes late is a correction, which until it is sent stands last here and before its void there.
  if (entry === undefined || !(view.foldedEvents ?? view.events).some(({ id }) => id === entry.id)) return undefined;
  const payload = (entry.payload ?? {}) as Payload;
  const said = (what: string, ...about: Parameters<typeof joined>) => (joined(...about) === "" ? what : t("pad.tennis.phone.last.line", { what, who: joined(...about) }));
  const side = sideOfEntrant(state, payload.by ?? payload.winner);
  if (entry.type === POINT_TYPE && side !== null) return said(...pointSays(view, state, side, payload, t));
  if (entry.type === GAME_AWARD_TYPE && side !== null) return said(t("pad.tennis.ribbon.game.award"), sideNameOf(view.entrantNames, side, t));
  if (entry.type === SANCTION_TYPE && side !== null) {
    return penaltyAsks(view, state, side, payload.level, t) ?? said(vocabText("level", payload.level, t) ?? t("pad.tennis.action.sanction"), whoOf(view, side, payload.person, t));
  }
  if (entry.type === INTERRUPTION_TYPE) {
    const minutes = Math.round(Number(payload.duration ?? 0) / 60);
    // "Other" by itself says nothing.
    const kind = payload.kind === ENGINE_NAMES.breaks.other ? null : vocabText("kind", payload.kind, t);
    return said(kind ?? t("pad.tennis.action.interruption"), side === null ? null : whoOf(view, side, payload.person, t), minutes > 0 ? t("pad.tennis.phone.last.minutes", { n: minutes }) : null);
  }
  const set = state.sets?.at(-1);
  return entry.type === SET_SUMMARY_TYPE && set !== undefined ? said(t("pad.tennis.action.setScore"), setText(set)) : undefined;
}

export function tennisPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  const phase = resolvePhase(view);
  if (phase === "pre") return null;
  const state = asState(view.state);
  const live = phase === "live";
  // An abandoned match is over without an outcome: its board stands as it was stopped.
  const ended = !live && (state.outcome ?? null) !== null;
  const winner = state.outcome?.kind === "win" ? sideOfEntrant(state, state.outcome.winner) : null;
  const sets = state.sets ?? [];
  const setWord = t("pad.tennis.scorebug.strip.sets");

  const serving = live ? servingInfo(view) : null;
  const court = serveCourt(state, view.cfg);
  const servingWord = court === null ? t("pad.badminton.scorebug.serving") : t(`pad.badminton.phone.serving.${court}`);
  const calls = pointCalls(view);
  const cards = cardsOf(view, state, ended, t);
  const [home, away] = buildScorebug(view, t).halves;

  const half = (side: Side): PhoneHalf => {
    const drawn = side === "home" ? home : away;
    const tap = drawn.tapEvent ?? null;
    const shared = {
      side,
      names: drawn.who.map(({ name }) => name),
      big: drawn.big,
      won: state.pointsWon?.[side] ?? 0,
      periods: sets.map((set) => ({ value: String(set[side] ?? 0), won: false })),
      card: cards[side],
      tap,
      hint: tap === null ? null : { text: t("pad.badminton.phone.tap"), says: t("pad.tennis.scorebug.point.hint") },
    };
    if (ended) return { ...shared, serving: winner === side ? t("pad.tennis.phone.won") : null, lit: winner === side, final: finalOf(state, side, winner, t) };
    const serves = serving?.side === side;
    const person = serves && onFieldPlayers(view.squads, side).length > 1 ? serving.personId : null;
    const call = calls[side];
    return {
      ...shared,
      serving: serves ? servingWord : null,
      lit: serves,
      server: person === null ? null : t("pad.tennis.phone.serves", { person: view.personNames[person] ?? t("eventCopy.unknownPerson") }),
      periodsWord: setWord,
      ...(state.points?.kind === "matchTiebreak" ? {} : { count: { label: t("pad.tennis.scorebug.strip.games"), value: String(state.games?.[side] ?? 0) } }),
      call: call === null ? null : t(`pad.tennis.phone.call.${call}`),
    };
  };

  const line: Pick<PhoneHalvesBoard, "left" | "middle" | "right"> = ended
    ? { left: t("pad.tennis.phone.final"), right: winner === null ? endingOf(view, state, t) : null }
    : {
        left: t("pad.tennis.phone.set", { set: sets.length + 1, bestOf: tennisPadRules.bestOf(view.cfg) }),
        middle: live ? middleOf(state, view.cfg, t) : null,
        right: tennisPadRules.endsChanged(view.state) ? t("pad.tennis.phone.endsChanged") : null,
      };
  const result = live ? null : outcomeLine(view, state, t);
  const last = lastOf(view, state, t);
  const row = live ? rowOf(view, state, t) : null;
  const opened = (row?.keys ?? []).flatMap((key) => ("board" in key && key.board.press !== null && "sheet" in key.board.press ? [key.board.press.sheet] : []));
  return {
    board: {
      kind: "halves",
      tally: `${state.setsWon?.home ?? 0}:${state.setsWon?.away ?? 0}`,
      periodsLabel: setWord,
      ...line,
      halves: [half("home"), half("away")],
    },
    rows: row === null ? [] : [row],
    ...(live ? { sheets: () => Object.fromEntries(Object.entries(sheetsOf(view, state, t)).filter(([key]) => opened.includes(key))) } : {}),
    undo: "line",
    ...(last === undefined ? {} : { last }),
    question: null,
    result: winner === null || result === null ? result : [result, ...sets.map(setText)].join(" "),
    extraActions: [],
    players: null,
  };
}
