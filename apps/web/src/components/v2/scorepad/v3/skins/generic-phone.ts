// Any other game on the phone pad (`SkinDefV3.phoneBoard`). It is two boards, and the division's rules say which. One counts points: a square for each side
// with its score in it, which is also the key that adds one. The other asks who won, and records nothing more. Plain data, no React.
//
// It decides no result itself. Whether the match can end now, and who wins it then, is the engine's own answer to that entry, asked before it is recorded.
import type { EventEnvelope } from "@seazn/engine/core";
import { genericPadRules } from "@seazn/engine/pad";
import { generic, type GenericState } from "@seazn/engine/sports/generic";
import { needsAWinner } from "@/lib/level-result-rule";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneChoicesBoard, PhoneFollowUp, PhoneSquare, PhoneSquaresBoard } from "../phone/types";
import type { GuidedSheetSpec, PadHostView, SkinDefV3 } from "../types";
import {
  allowsDraws,
  asState,
  bigOf,
  buildContext,
  cfgOf,
  CORRECTION_TILE_ID,
  DOCK_AMOUNTS,
  DRAW_TILE_ID,
  entrantOf,
  genericSkinV3,
  nameOf,
  onFieldPlayers,
  RESULT_TYPE,
  resolvePhase,
  resultModeOf,
  SCORE_ENTRY_TILE_ID,
  SCORE_TYPE,
  SETTLE_TILE_ID,
  SIDE_LABEL,
  sideOfEntrant,
  SIDES,
  tallyAvailable,
  tallyOf,
  type Side,
  type TFn,
} from "./generic";
import { standingOf } from "./period-shared";

const otherSide = (side: Side): Side => (side === "home" ? "away" : "home");
const teamOf = (view: PadHostView, side: Side, t: TFn): string => view.entrantNames[side] ?? t(SIDE_LABEL[side]);
const signed = (points: number): string => (points < 0 ? `−${-points}` : `+${points}`);
/** Home first, as the board has them. */
const scoreOf = (state: unknown): string => SIDES.map((side) => tallyOf(asState(state), side)).join("–");

// ---------------------------------------------------------------------------
// How the match would end
// ---------------------------------------------------------------------------

/** Who wins with this result, by the engine, were it recorded now. Null: it takes no such result, or this stage of the competition does not. */
function endsWith(view: PadHostView, payload: Record<string, unknown>): Side | "draw" | null {
  const state = view.state as GenericState;
  const last = view.events.at(-1);
  const entry: EventEnvelope = { id: "not-recorded", fixtureId: last?.fixtureId ?? "", seq: (last?.seq ?? 0) + 1, type: RESULT_TYPE, payload, recordedAt: last?.recordedAt ?? new Date(0).toISOString(), recordedBy: null };
  try {
    const { outcome } = generic.apply(state, entry as Parameters<typeof generic.apply>[1], { strict: true, squads: view.squads });
    if (outcome?.kind === "win") return sideOfEntrant(asState(state), outcome.winner);
    // The engine does not know the stage. A match of a bracket has to have a winner, whatever the division's rules say.
    return outcome?.kind === "draw" && !needsAWinner(view.stageKind) ? "draw" : null;
  } catch {
    return null;
  }
}

/** Tapping the result has a second step, which says what will be recorded. */
function endSheet(score: string, ends: Side | "draw", view: PadHostView, t: TFn): GuidedSheetSpec {
  const title = t("pad.generic.phone.endMatch");
  return {
    event: RESULT_TYPE,
    asks: title,
    steps: [
      {
        id: "end",
        kind: "confirm",
        title: "pad.generic.phone.endMatch",
        context: () => [{ text: t("pad.phone.end.match") }],
        summary: () => (ends === "draw" ? t("pad.generic.phone.level", { score }) : t("pad.generic.phone.wins", { score, team: teamOf(view, ends, t) })),
      },
    ],
    // No numbers: the engine takes the points that are in the match when this gets there, also one that another scorer has sent a moment before.
    // It does say how the match ends, so points that change that make the server refuse it: nobody confirmed the other end.
    buildPayload: () => (ends === "draw" ? { isDraw: true } : { winnerId: entrantOf(asState(view.state), ends) }),
  };
}

function finalScoreSheet(view: PadHostView, t: TFn): GuidedSheetSpec {
  const state = asState(view.state);
  const typed = ([home, away]: readonly number[]) => ({ p1Score: home, p2Score: away });
  return {
    event: RESULT_TYPE,
    asks: t("pad.generic.phone.finalScore"),
    steps: [
      {
        id: "scores",
        kind: "scores",
        title: "pad.generic.phone.finalScore",
        rows: SIDES.map((side) => ({ side, label: teamOf(view, side, t), initial: tallyOf(state, side) })),
        max: genericPadRules.maxPlausibleScore,
        blocked: (scores) => (endsWith(view, typed(scores)) === null ? t("pad.generic.phone.levelFinal") : null),
        submit: "pad.generic.phone.save",
      },
    ],
    buildPayload: ({ scores = "" }) => typed(scores.split(" ").map(Number)),
  };
}

function recordSheet(title: string, payload: Record<string, unknown>): GuidedSheetSpec {
  return {
    event: RESULT_TYPE,
    asks: title,
    steps: [{ id: "record", kind: "confirm", title: "pad.generic.phone.record", titleText: title, summary: () => "", submit: "pad.generic.phone.record" }],
    buildPayload: () => payload,
  };
}

// ---------------------------------------------------------------------------
// How it ended, and the last-tap line
// ---------------------------------------------------------------------------

/** The side that won, by a score or by a walkover. Null: nobody did. */
function winnerOf(view: PadHostView): Side | null {
  const { outcome } = view.state as GenericState;
  return outcome?.kind === "win" || outcome?.kind === "award" ? sideOfEntrant(asState(view.state), outcome.winner) : null;
}

function resultLine(view: PadHostView, t: TFn): string | null {
  const state = asState(view.state);
  const { outcome, score } = view.state as GenericState;
  if (outcome?.kind === "draw" && score) return t("pad.generic.phone.drawn", { score: `${score.home}–${score.away}` });
  const winner = outcome?.kind === "win" ? sideOfEntrant(state, outcome.winner) : null;
  if (winner === null || !score) return outcomeLine(view, state, t);
  return t("pad.phone.won", { team: teamOf(view, winner, t), score: `${score[winner]}–${score[otherSide(winner)]}` });
}

/** The newest entry that stands, in a few words. Undefined: the history's own sentence says it. */
function lastLine(view: PadHostView, t: TFn): string | undefined {
  const state = asState(view.state);
  const entry = standingOf(view).at(-1);
  if (entry?.type === SCORE_TYPE) {
    const { by, points } = entry.payload as { by: string; points: number };
    const side = sideOfEntrant(state, by);
    return side === null ? undefined : `${signed(points)} · ${teamOf(view, side, t)} · ${scoreOf(state)}`;
  }
  if (entry?.type !== RESULT_TYPE) return undefined;
  if (resultModeOf(cfgOf(view)) === "score") return t("pad.generic.phone.ended", { score: SIDES.map((side) => bigOf(view, state, side)).join("–") });
  return resultLine(view, t) ?? undefined;
}

// ---------------------------------------------------------------------------
// The board that counts points
// ---------------------------------------------------------------------------

function pointsBoard(view: PadHostView, live: boolean, t: TFn): Pick<PhoneBoardSpec, "board" | "rows" | "note" | "more" | "sheets"> {
  const state = asState(view.state);
  const score = scoreOf(state);
  /** Points are counted here. Not when the scorer records results only: then the score is typed at the end. */
  const counts = live && tallyAvailable(view);

  const add = (side: Side, points: number): PhoneBoardKey => {
    const players = onFieldPlayers(view.squads, side);
    return {
      id: `add${points}-${side}`,
      label: signed(points),
      says: t("pad.generic.phone.add.says", { points, team: teamOf(view, side, t), score }),
      // One player alone can only be the one who scored. Of two or more, `genericPhoneFollowUp` asks.
      press: { event: { type: SCORE_TYPE, payload: { by: entrantOf(state, side), points, ...(players.length === 1 ? { person: players[0]!.personId } : {}) } } },
      covers: [SCORE_TYPE],
    };
  };
  const column = (side: Side): PhoneSquare => ({
    side,
    name: teamOf(view, side, t),
    score: live ? String(tallyOf(state, side)) : bigOf(view, state, side),
    main: counts ? add(side, 1) : null,
    ...(counts ? { small: DOCK_AMOUNTS.map((points) => add(side, points)) } : {}),
  });
  const board: PhoneSquaresBoard = {
    kind: "squares",
    title: placeTitle(view, live, "pad.generic.phone.inPlay", t),
    line: buildContext(view, t),
    columns: [column("home"), column("away")],
  };
  if (!live) return { board, rows: [] };

  // Both sheets are about the score as it stands. Their names say which, so they close when another scorer's points come in: what is asked, and what is
  // typed, is never about a score that is not there any more.
  const [endKey, finalKey] = [`phone-end:${score}`, `phone-final:${score}`];
  const typeIt: PhoneBoardKey = { id: "final", label: t("pad.generic.tile.scoreEntry"), says: t("pad.generic.tile.scoreEntry"), press: { sheet: finalKey }, means: "final", covers: [SCORE_ENTRY_TILE_ID, RESULT_TYPE] };
  const sheets = { [finalKey]: finalScoreSheet(view, t) };
  if (!counts) return { board, rows: [{ height: "action", keys: [{ board: { ...typeIt, filled: true } }] }], sheets: () => sheets };

  const scored = SIDES.some((side) => tallyOf(state, side) > 0);
  const ends = scored ? endsWith(view, {}) : null;
  const endMatch = t("pad.generic.phone.endMatch");
  const takeOff = SIDES.map((side): PhoneBoardKey => {
    const label = t("pad.generic.phone.takeOff", { team: teamOf(view, side, t) });
    return {
      id: `off-${side}`,
      label,
      says: label,
      press: tallyOf(state, side) === 0 ? null : { event: { type: SCORE_TYPE, payload: { by: entrantOf(state, side), points: -1 } } },
      means: `off-${side}`,
      covers: [CORRECTION_TILE_ID],
    };
  });
  return {
    board,
    rows: [{ height: "action", keys: [{ board: { id: "end", label: endMatch, says: endMatch, press: ends === null ? null : { sheet: endKey }, covers: [SETTLE_TILE_ID] } }, { control: "more" }] }],
    note: ends !== null ? "" : t(scored ? "pad.generic.phone.levelEnd" : "pad.generic.phone.noPoints"),
    more: [...takeOff, typeIt],
    sheets: () => ({ ...sheets, ...(ends === null ? {} : { [endKey]: endSheet(score, ends, view, t) }) }),
  };
}

// ---------------------------------------------------------------------------
// The board that asks who won
// ---------------------------------------------------------------------------

function whoWonBoard(view: PadHostView, live: boolean, t: TFn): Pick<PhoneBoardSpec, "board" | "rows" | "sheets"> {
  const state = asState(view.state);
  const score = scoreOf(state);
  // Once the match is over these are no answers any more, so each says only what is true: who won, or no more than the name.
  const [winner, drawn] = [winnerOf(view), (view.state as GenericState).outcome?.kind === "draw"];
  const answers = [
    ...SIDES.map((side) => {
      const team = teamOf(view, side, t);
      return { id: `won-${side}`, text: live || side === winner ? t("schedule.outcome.won", { name: team }) : team, asks: t("pad.generic.phone.recordWon", { team }), payload: { winnerId: entrantOf(state, side) }, quiet: {} };
    }),
    ...((live ? allowsDraws(cfgOf(view), view.stageKind) : drawn) ? [{ id: "draw", text: t("pad.generic.tile.draw"), asks: t("pad.generic.phone.recordDraw"), payload: { isDraw: true }, quiet: { quiet: true } as const }] : []),
  ].map((answer) => ({ ...answer, sheet: `phone-${answer.id}:${score}`, taken: live && endsWith(view, answer.payload) !== null }));
  const line =
    state.running === undefined ? buildContext(view, t)
    // Somebody has counted points in this match all the same. The engine then takes only the answer they agree with.
    : answers.some(({ taken }) => taken) ? t("pad.generic.phone.scoreIs", { score })
    : t("pad.generic.phone.levelFinal");
  const board: PhoneChoicesBoard = {
    kind: "choices",
    title: placeTitle(view, live, "pad.generic.phone.whoWon", t),
    line,
    choices: answers.map(({ id, text, sheet, taken, quiet }) => ({
      id,
      text,
      main: live ? { id, label: text, says: text, press: taken ? { sheet } : null, covers: [DRAW_TILE_ID, RESULT_TYPE] } : null,
      ...quiet,
    })),
  };
  if (!live) return { board, rows: [] };
  return { board, rows: [], sheets: () => Object.fromEntries(answers.flatMap(({ sheet, taken, asks, payload }) => (taken ? [[sheet, recordSheet(asks, payload)]] : []))) };
}

/** An abandoned match has no result, so nothing is final. */
const placeTitle = (view: PadHostView, live: boolean, playing: "pad.generic.phone.inPlay" | "pad.generic.phone.whoWon", t: TFn): string =>
  live ? t(playing) : asState(view.state).outcome === null ? "" : t("pad.generic.phone.final");

export function genericPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  const phase = resolvePhase(view);
  if (phase === "pre") return null;
  const live = phase === "live";
  const last = lastLine(view, t);
  return {
    ...(resultModeOf(cfgOf(view)) === "score" ? pointsBoard : whoWonBoard)(view, live, t),
    undo: "line",
    question: null,
    result: live ? null : resultLine(view, t),
    ...(last === undefined ? {} : { last }),
    extraActions: [],
    players: null,
  };
}

// ---------------------------------------------------------------------------
// Add detail
// ---------------------------------------------------------------------------

/** Who can have scored these points: two players or more. `[]`: there is nobody to ask about. */
function scorersOf(view: PadHostView, payload: Record<string, unknown>) {
  const side = sideOfEntrant(asState(view.state), payload.by);
  if (side === null || !tallyAvailable(view) || payload.person !== undefined || Number(payload.points) < 0) return [];
  const players = onFieldPlayers(view.squads, side);
  return players.length > 1 ? players : [];
}

/** Points nobody has to be asked about go at once: one player's, some with the player in them already, and one taken off. */
export function genericPhoneAsksNothing(eventType: string, view: PadHostView, payload: Record<string, unknown>): boolean {
  return eventType === SCORE_TYPE && scorersOf(view, payload).length === 0;
}

/** Who scored, asked only when the scorer wants to say it. The points have counted already. */
export function genericPhoneFollowUp(eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  const players = eventType === SCORE_TYPE ? scorersOf(view, payload) : [];
  const side = sideOfEntrant(asState(view.state), payload.by);
  if (players.length === 0 || side === null) return null;
  return {
    id: "person",
    title: t("pad.phone.ask.whoScored"),
    note: t("pad.generic.phone.recorded", { team: teamOf(view, side, t) }),
    switches: [],
    groups: [{ rows: players.map(({ personId }) => ({ id: personId, label: nameOf(view, personId, t), answer: (entry) => ({ ...entry, person: personId }) })) }],
    skip: t("pad.phone.ask.dontKnow"),
    onRequest: true,
  };
}

/** The wide pad's skin with this board. Put together here and not in generic.tsx: tools/bench loads that file outside the app, where "@/" is nothing. */
export const genericPadV3 = (t: TFn): SkinDefV3<PadHostView> => ({
  ...genericSkinV3(t),
  phoneBoard: genericPhoneBoard,
  phoneFollowUp: (eventType, view, payload) => genericPhoneFollowUp(eventType, view, payload, t),
  phoneAsksNothing: genericPhoneAsksNothing,
});
