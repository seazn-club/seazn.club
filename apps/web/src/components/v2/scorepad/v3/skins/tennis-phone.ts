// Tennis on the phone pad (`SkinDefV3.phoneBoard`): what its two halves say, before and after the end, and which keys stand under them. Plain data, no
// React. Names, points and the tap are the desktop scorebug's own halves; the rest comes from the skin's own helpers and the engine. It scores nothing.
import { foldMatch } from "@seazn/engine/core";
import { tennisPadRules } from "@seazn/engine/pad";
import { tennis as tennisModule } from "@seazn/engine/sports/tennis";
import type { MessageKey } from "@/lib/messages";
import { outcomeTagWords } from "@/lib/outcome-text";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneHalf, PhoneHalvesBoard, PhoneRow } from "../phone/types";
import type { PadHostView } from "../types";
import {
  asState,
  buildScorebug,
  buildTiles,
  GAME_AWARD_TYPE,
  gameAwardTileId,
  INTERRUPTION_TYPE,
  onFieldPlayers,
  resolvePhase,
  SANCTION_TYPE,
  sanctionSheetKey,
  servingInfo,
  setInProgressOf,
  sideOfEntrant,
  SIDES,
  vocabText,
  type Side,
  type TFn,
} from "./tennis";
import { deuceKind, pointCalls, serveCourt } from "./tennis-point-call";

type State = ReturnType<typeof asState>;
type ClosedSet = NonNullable<State["sets"]>[number];
type Final = NonNullable<PhoneHalf["final"]>;

const other = (side: Side): Side => (side === "home" ? "away" : "home");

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
    const heaviest = Math.max(...recorded.filter((one) => one.by === side && one.set === set).map(({ level }) => ladder.indexOf(level)));
    const level = ladder[heaviest];
    // Everything over the first step costs a point, a game or the match.
    return level === undefined ? null : { tone: heaviest === 0 ? "caution" : "dismissal", label: vocabText("level", level, t) ?? level };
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

/** One row of equal keys. A key of its own stands for the skin's tiles of both sides and is there while they are; Set score is the skin's tile, which
 *  is gone from the first point of a set to its last. The row keeps its height: the halves would grow under the scorer's thumb. */
function rowOf(view: PadHostView, state: State, t: TFn): PhoneRow {
  const offered = new Set(buildTiles(view).map(({ id }) => id));
  const own = (id: string, type: string, tiles: readonly string[], label: string): { board: PhoneBoardKey }[] =>
    tiles.some((tile) => offered.has(tile)) ? [{ board: { id, label: t(label), says: t(`pad.tennis.action.${id}`), press: { sheet: id }, covers: [...tiles, type] } }] : [];
  return {
    height: "action",
    keys: [
      ...own("sanction", SANCTION_TYPE, SIDES.map(sanctionSheetKey), "pad.tennis.phone.key.sanction"),
      ...own("interruption", INTERRUPTION_TYPE, ["interruption"], "pad.tennis.action.interruption"),
      ...own("gameAward", GAME_AWARD_TYPE, SIDES.map(gameAwardTileId), "pad.tennis.phone.key.gameAward"),
      { tile: "setScore", look: "plain" },
    ],
    ...(setInProgressOf(state) ? { stays: true } : {}),
  };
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
  return {
    board: {
      kind: "halves",
      tally: `${state.setsWon?.home ?? 0}:${state.setsWon?.away ?? 0}`,
      periodsLabel: setWord,
      ...line,
      halves: [half("home"), half("away")],
    },
    rows: live ? [rowOf(view, state, t)] : [],
    undo: "line",
    question: null,
    result: winner === null || result === null ? result : [result, ...sets.map(setText)].join(" "),
    extraActions: [],
    players: null,
  };
}
