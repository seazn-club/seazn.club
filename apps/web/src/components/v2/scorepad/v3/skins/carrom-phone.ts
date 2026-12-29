// Carrom on the phone pad (`SkinDefV3.phoneBoard`): a square for each side with its score in it, which is also the key that says "this side won the
// board", and the sheets behind the two. Plain data, no React.
//
// It scores nothing itself. What a board will be worth, before it is recorded, is the engine's own answer to that entry, and what the last entry did to
// the match is what the engine's fold before it and after it say.
import type { EventEnvelope } from "@seazn/engine/core";
import { carromPadRules } from "@seazn/engine/pad";
import { carrom, type CarromBoardRecord, type CarromGameState, type CarromState } from "@seazn/engine/sports/carrom";
import type { MessageKey } from "@/lib/messages";
import { foldClient } from "../../module-client";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneFollowUp, PhoneSquare, PhoneSquaresBoard } from "../phone/types";
import type { GuidedSheetSpec, PadHostView } from "../types";
import { asCfg, asState, asSummary, entrantOf, nameOf, offerable, openScore, playersOf, resolvePhase, SIDE_LABEL, sideOfEntrant, SIDES, vocabKey, type Side, type TFn } from "./carrom";
import { standingOf } from "./period-shared";

const BOARD = "carrom.board.summary";
const ADJUST = "carrom.game.adjust";
/** Nobody covered the queen: the entry then names no side for her. */
const NOBODY = "nobody";

/** What the umpire adds or takes off: its place in the words, and its sign. */
const CHANGES = {
  add: { tile: "adjustCredit", title: "pad.carrom.phone.add", counted: "adding", sign: 1 },
  deduct: { tile: "adjustDeduct", title: "pad.carrom.phone.deduct", counted: "deducting", sign: -1 },
} as const;
type Change = keyof typeof CHANGES;

/** The words for the engine's reasons that this pad has of its own: on their row, and in the last-tap line. */
const REASONS: Readonly<Record<string, { row?: MessageKey; line: MessageKey }>> = {
  due_coins: { row: "pad.carrom.phone.reason.due_coins", line: "pad.carrom.phone.last.reason.due_coins" },
  foul: { line: "pad.carrom.phone.last.reason.foul" },
  other: { line: "pad.carrom.phone.last.reason.other" },
};

const otherSide = (side: Side): Side => (side === "home" ? "away" : "home");
const teamOf = (view: PadHostView, side: Side, t: TFn): string => view.entrantNames[side] ?? t(SIDE_LABEL[side]);
const counted = (words: "coins" | "points" | "games" | "boardCoins" | "adding" | "deducting", count: number, t: TFn, team = ""): string =>
  t(`pad.carrom.phone.${words}.${count === 1 ? "one" : "other"}`, { count, team });
const signed = (delta: number): string => (delta < 0 ? `−${-delta}` : `+${delta}`);
const isBoard = (side: string | undefined): side is Side => side === "home" || side === "away";

/** The player an entry can only mean: the one there is on that side. A pair is asked about afterwards (`carromPhoneFollowUp`). */
function onlyPlayer(view: PadHostView, side: Side | null): string | undefined {
  const players = side === null || !recordsPlayers(view) ? [] : playersOf(view, side);
  return players.length === 1 ? players[0]!.personId : undefined;
}
/** Below this level the wide pad asks for no player either (`buildDock`). */
const recordsPlayers = (view: PadHostView): boolean => offerable(ADJUST, view.band);

/** The side that breaks this board. Null: nobody can say, because some boards before it were made up to carry a player's report. */
function breaksNow(view: PadHostView): Side | null {
  if (view.reportedSpan !== undefined) return null;
  return sideOfEntrant(asState(view.state), (asSummary(view.summary).detail as { breaker?: string } | undefined)?.breaker);
}

const openGameOf = ({ games }: CarromState): CarromGameState => games.at(-1)!;

function titleOf(view: PadHostView, state: CarromState, t: TFn): string {
  const game = state.games.length;
  // The boards of a player's report are made up, so their number says nothing.
  if (view.reportedSpan !== undefined) return `${t("pad.carrom.header.game")} ${game}`;
  const played = openGameOf(state).boards.length;
  return played >= carrom.configSchema.parse(view.cfg).maxBoards ? t("pad.carrom.phone.extraBoard", { game }) : t("pad.carrom.phone.board", { game, board: played + 1 });
}

function formatOf(view: PadHostView, t: TFn): string {
  const [bestOf, gameTo] = [carromPadRules.bestOf(asCfg(view.cfg)), carromPadRules.gameTo(asCfg(view.cfg))];
  return bestOf === 1 ? t("pad.carrom.phone.oneGame", { points: gameTo }) : t("pad.carrom.context.format", { bestOf, gameTo });
}

// ---------------------------------------------------------------------------
// The sheets
// ---------------------------------------------------------------------------

function boardPayload(view: PadHostView, state: CarromState, winner: Side, coins: number, queen: Side | null): Record<string, unknown> {
  const [breaker, queenBy] = [onlyPlayer(view, breaksNow(view)), onlyPlayer(view, queen)];
  return {
    winner: entrantOf(state, winner),
    opponentCoinsLeft: coins,
    ...(queen === null ? {} : { queenTo: entrantOf(state, queen) }),
    ...(breaker === undefined ? {} : { breaker }),
    ...(queenBy === undefined ? {} : { queenBy }),
  };
}

/** The board as the engine would score it, were it recorded now. Null: it would refuse it. */
function boardIf(view: PadHostView, state: CarromState, payload: Record<string, unknown>): CarromBoardRecord | null {
  const last = view.events.at(-1);
  const entry: EventEnvelope = { id: "not-recorded", fixtureId: last?.fixtureId ?? "", seq: (last?.seq ?? 0) + 1, type: BOARD, payload, recordedAt: last?.recordedAt ?? new Date(0).toISOString(), recordedBy: null };
  try {
    const { games } = carrom.apply(state, entry as Parameters<typeof carrom.apply>[1], { strict: true, squads: view.squads });
    return games.flatMap(({ boards }) => boards).at(-1) ?? null;
  } catch {
    return null;
  }
}

/** How many coins the other side has left, then who covered the queen. The second tap of the sheet, the third of the board, records it. */
function boardSheet(view: PadHostView, state: CarromState, winner: Side, t: TFn): GuidedSheetSpec {
  const [team, other] = [teamOf(view, winner, t), otherSide(winner)];
  const title = t("pad.carrom.phone.boardTo", { team });
  const queens: readonly (Side | null)[] = [winner, other, null];
  return {
    event: BOARD,
    asks: title,
    steps: [
      {
        id: "coins",
        kind: "choice",
        title: "pad.carrom.sheet.board.coins.title",
        titleText: title,
        layout: "keys",
        context: () => [{ text: t("pad.carrom.phone.coinsLeft", { team: teamOf(view, other, t) }) }],
        options: Array.from({ length: carromPadRules.opponentCoinsMax + 1 }, (_, coins) => ({ id: `${coins}`, label: "pad.carrom.sheet.board.coins.title", labelText: `${coins}` })),
      },
      {
        id: "queenTo",
        kind: "choice",
        title: "pad.carrom.phone.whoQueen",
        layout: "rows",
        context: ({ coins }) => [{ text: counted("boardCoins", Number(coins), t, team) }],
        options: queens.map((side) => (side === null ? { id: NOBODY, label: "pad.carrom.phone.nobody" } : { id: side, label: SIDE_LABEL[side], labelText: teamOf(view, side, t) })),
        notes: ({ coins }) => {
          const worth = (queen: Side | null) => boardIf(view, state, boardPayload(view, state, winner, Number(coins), queen));
          const without = worth(null)?.points ?? 0;
          return Object.fromEntries(
            queens.flatMap((side) => {
              const board = worth(side);
              if (board === null) return [];
              const { points, queenScored } = board;
              return [[side ?? NOBODY, queenScored ? t("pad.carrom.phone.queenScores", { queen: points - without, points }) : t("pad.carrom.phone.scores", { points })]];
            }),
          );
        },
      },
    ],
    buildPayload: ({ coins, queenTo }) => boardPayload(view, state, winner, Number(coins), isBoard(queenTo) ? queenTo : null),
  };
}

/** How many points, then why. Never more than the side has, when they come off. */
function changeSheet(view: PadHostView, state: CarromState, side: Side, change: Change, t: TFn): GuidedSheetSpec {
  const { title, counted: words, sign } = CHANGES[change];
  const team = teamOf(view, side, t);
  const gameTo = carromPadRules.gameTo(asCfg(view.cfg));
  const most = sign > 0 ? gameTo : Math.min(gameTo, openScore(state, side));
  const name = t(title, { team });
  return {
    event: ADJUST,
    asks: name,
    steps: [
      {
        id: "points",
        kind: "choice",
        title: "pad.carrom.sheet.adjust.delta.title",
        titleText: name,
        layout: "keys",
        context: () => [{ text: t("pad.carrom.sheet.adjust.delta.title") }],
        options: Array.from({ length: most }, (_, i) => ({ id: `${i + 1}`, label: "pad.carrom.sheet.adjust.delta.title", labelText: `${i + 1}` })),
      },
      {
        id: "reason",
        kind: "choice",
        title: "pad.carrom.sheet.adjust.reason.title",
        layout: "rows",
        context: ({ points }) => [{ text: counted(words, Number(points), t, team) }],
        options: carromPadRules.adjustReasons.map((reason) => ({ id: reason, label: REASONS[reason]?.row ?? vocabKey("reason", reason) ?? reason })),
      },
    ],
    buildPayload: ({ points, reason }) => ({ entrantId: entrantOf(state, side), delta: sign * Number(points), reason }),
  };
}

// ---------------------------------------------------------------------------
// The last-tap line, and how it ended
// ---------------------------------------------------------------------------

/** What the newest entry closed, when it closed something. The entries before it were folded on the way to this state, so folding them again is safe. */
function closedBy(view: PadHostView, state: CarromState, standing: readonly EventEnvelope[], t: TFn): string | null {
  if (view.lineups === undefined) return null;
  const closed = ({ games }: CarromState) => games.filter(({ winner }) => winner !== null);
  const before = foldClient(carrom, carrom.configSchema.parse(view.cfg), view.lineups, standing.slice(0, -1));
  const now = closed(state);
  if (now.length === closed(before).length) return null;
  const { winner } = now.at(-1)!;
  if (state.outcome === null) return t(winner === "draw" ? "pad.carrom.phone.last.gameDrawn" : "pad.carrom.phone.last.game");
  return t(state.outcome.kind === "win" && winner !== "draw" ? "pad.carrom.phone.last.gameAndMatch" : "pad.carrom.phone.last.matchOver");
}

/** The newest entry that stands, in a few words, where the history's sentence has more than fits. Undefined: the history says it. */
function lastLine(view: PadHostView, state: CarromState, t: TFn): string | undefined {
  const standing = standingOf(view);
  const entry = standing.at(-1);
  const payload = (entry?.payload ?? {}) as { entrantId?: string; delta?: number; reason?: string; opponentCoinsLeft?: number; firstBreak?: string };
  const team = (entrant: string | undefined) => {
    const side = sideOfEntrant(state, entrant);
    return side === null ? "" : teamOf(view, side, t);
  };
  const words = (): string | undefined => {
    if (entry?.type === ADJUST) {
      const line = REASONS[payload.reason ?? ""]?.line;
      return t("pad.carrom.phone.last.adjust", { delta: signed(payload.delta ?? 0), team: team(payload.entrantId), reason: line === undefined ? (payload.reason ?? "") : t(line) });
    }
    const board = entry?.type === BOARD ? state.games.flatMap(({ boards }) => boards).at(-1) : undefined;
    if (board === undefined) return undefined;
    const key = board.queenTo === null ? "pad.carrom.phone.last.board" : board.queenScored ? "pad.carrom.phone.last.boardQueen" : "pad.carrom.phone.last.boardQueenNone";
    return t(key, { team: teamOf(view, board.winner, t), coins: counted("coins", payload.opponentCoinsLeft ?? 0, t), points: counted("points", board.points, t) });
  };
  const said = words();
  if (said !== undefined) return [said, closedBy(view, state, standing, t)].filter((part) => part !== null).join(" · ");
  // The toss stands before the start, and is all there is to say until the first board.
  const toss = entry?.type === "core.start" ? standing.findLast(({ type }) => type === "carrom.toss") : undefined;
  return toss === undefined ? undefined : t("pad.carrom.phone.last.toss", { team: team((toss.payload as { firstBreak?: string }).firstBreak) });
}

function resultLine(view: PadHostView, state: CarromState, t: TFn): string | null {
  const { outcome, gamesWon } = state;
  if (outcome?.kind === "draw") return t("pad.carrom.phone.drawn", { score: `${gamesWon.home}–${gamesWon.away}` });
  const winner = outcome?.kind === "win" ? sideOfEntrant(state, outcome.winner) : null;
  if (winner === null) return outcomeLine(view, state, t);
  return t("pad.phone.won", { team: teamOf(view, winner, t), score: `${gamesWon[winner]}–${gamesWon[otherSide(winner)]}` });
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

export function carromPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  const phase = resolvePhase(view);
  if (phase === "pre") return null;
  const state = view.state as CarromState;
  const live = phase === "live";
  const breaks = live ? breaksNow(view) : null;
  // A sheet is for one board, or for one decision of the umpire. Its name says which, so it closes when another scorer has recorded that one, and
  // nothing is in the match twice. What he records of the other kind leaves it open, but for one: the sheet for points off is also for the score they
  // come off, for it offers no more than there are.
  const game = state.games.length;
  const boardOf = (side: Side) => `phone-board-${side}:${game}-${openGameOf(state).boards.length}`;
  const decided = live ? standingOf(view).filter(({ type }) => type === ADJUST).length : 0;
  const changeOf = (change: Change, side: Side) => `phone-${change}-${side}:${game}-${decided}${CHANGES[change].sign < 0 ? `-${openScore(state, side)}` : ""}`;

  const square = (side: Side): PhoneSquare => {
    const [score, games, name] = [openGameOf(state)?.score[side] ?? 0, state.gamesWon[side], teamOf(view, side, t)];
    const says = t("pad.carrom.phone.won.says", { team: name, points: counted("points", score, t), games: counted("games", games, t) });
    return {
      side,
      name,
      mark: breaks === side ? t("pad.carrom.phone.break") : null,
      score: String(score),
      won: `(${games})`,
      main: live ? { id: `board-${side}`, label: t("pad.carrom.phone.won"), says, press: { sheet: boardOf(side) }, covers: ["board", "boardQueen", BOARD] } : null,
    };
  };

  const changes = live && offerable(ADJUST, view.band) ? (Object.keys(CHANGES) as Change[]) : [];
  const more: PhoneBoardKey[] = changes.flatMap((change) =>
    SIDES.map((side) => {
      const label = t(CHANGES[change].title, { team: teamOf(view, side, t) });
      const none = CHANGES[change].sign < 0 && openScore(state, side) === 0;
      return { id: `${change}-${side}`, label, says: label, press: none ? null : { sheet: changeOf(change, side) }, means: `${change}-${side}:${game}`, covers: [CHANGES[change].tile, ADJUST] };
    }),
  );

  const board: PhoneSquaresBoard = {
    kind: "squares",
    title: live ? titleOf(view, state, t) : state.outcome === null ? "" : t("pad.carrom.phone.final"),
    line: formatOf(view, t),
    columns: [square("home"), square("away")],
  };
  const last = lastLine(view, state, t);
  return {
    board,
    rows: more.length > 0 ? [{ height: "action", keys: [{ control: "more" }] }] : [],
    undo: "line",
    question: null,
    result: live ? null : resultLine(view, state, t),
    ...(last === undefined ? {} : { last }),
    extraActions: [],
    players: null,
    more,
    ...(live
      ? {
          sheets: () =>
            Object.fromEntries(
              SIDES.flatMap((side) => [
                [boardOf(side), boardSheet(view, state, side, t)] as const,
                ...changes.map((change) => [changeOf(change, side), changeSheet(view, state, side, change, t)] as const),
              ]),
            ),
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Add detail
// ---------------------------------------------------------------------------

/** The side that broke the board just recorded: the match has it in it already. Null: nobody can say, as in `breaksNow`. */
const brokeLast = (view: PadHostView): Side | null =>
  view.reportedSpan !== undefined ? null : ((view.state as Partial<CarromState>).games ?? []).flatMap(({ boards }) => boards).at(-1)?.breaker ?? null;

/** A board with both its players in it, or with nobody to name, goes at once. In singles that is every board of this pad (`onlyPlayer`). */
export function carromPhoneAsksNothing(eventType: string, view: PadHostView, payload: Record<string, unknown>): boolean {
  if (eventType !== BOARD) return false;
  const named = (person: unknown, side: Side | null) => person !== undefined || side === null || playersOf(view, side).length === 0;
  return !recordsPlayers(view) || (named(payload.breaker, brokeLast(view)) && named(payload.queenBy, sideOfEntrant(asState(view.state), payload.queenTo)));
}

/**
 * Who did what, asked only when the scorer wants to say it: who broke and who covered the queen, where a pair did it, and who the umpire's points were
 * for. The entry has counted already. One player alone on a side is in the entry from the start (`boardPayload`).
 */
export function carromPhoneFollowUp(eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  if (!recordsPlayers(view)) return null;
  const state = asState(view.state);
  const ask = (field: string, title: MessageKey, note: string, sides: readonly Side[]): PhoneFollowUp => ({
    id: field,
    title: t(title),
    note,
    switches: [],
    groups: [{ rows: sides.flatMap((side) => playersOf(view, side)).map(({ personId }) => ({ id: personId, label: nameOf(view, personId, t), answer: (entry) => ({ ...entry, [field]: personId }) })) }],
    skip: t("pad.phone.ask.dontKnow"),
    onRequest: true,
  });
  /** There are two or more to choose from. */
  const isPair = (side: Side | null): side is Side => side !== null && playersOf(view, side).length > 1;

  if (eventType === ADJUST) {
    const side = sideOfEntrant(state, payload.entrantId);
    if (side === null || payload.person !== undefined || SIDES.every((one) => playersOf(view, one).length === 0)) return null;
    return ask("person", "pad.carrom.dock.adjust.title", t("pad.carrom.phone.recorded.points", { delta: signed(Number(payload.delta)), team: teamOf(view, side, t) }), SIDES);
  }
  if (eventType !== BOARD) return null;
  const recorded = (side: Side) => t("pad.carrom.phone.recorded.board", { team: teamOf(view, side, t) });
  const askQueen = (entry: Record<string, unknown>): PhoneFollowUp | null => {
    const queen = sideOfEntrant(state, entry.queenTo);
    return entry.queenBy === undefined && isPair(queen) ? ask("queenBy", "pad.carrom.phone.whoQueen", recorded(queen), [queen]) : null;
  };
  const broke = brokeLast(view);
  if (payload.breaker === undefined && isPair(broke)) {
    return { ...ask("breaker", "pad.carrom.dock.breaker.title", recorded(broke), [broke]), afterSkip: askQueen };
  }
  return askQueen(payload);
}
