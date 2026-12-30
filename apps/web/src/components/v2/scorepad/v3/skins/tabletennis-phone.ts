// Table tennis on the phone pad (`SkinDefV3.phoneBoard`, `phoneFollowUp`): what its two halves say, before and after the end, the keys under them, the rows
// of More, the sheets those open, the question about a point and the line of the last entry. Plain data, no React. It scores nothing: names, points and
// the tap are the desktop scorebug's own halves, and who may do what when is what the skin's tiles and the engine say.
import { tabletennisPadRules } from "@seazn/engine/pad";
import type { MessageKey } from "@/lib/messages";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneFollowUp, PhoneHalf, PhoneHalvesBoard } from "../phone/types";
import type { GuidedSheetSpec, GuidedSheetStep, PadHostView, SheetChoiceStep, TapEvent } from "../types";
import { bothScores, finalOf, finishedOf, newestEntry, otherSide, periodText, pointsWon, sheetsOf, withServer } from "./rally-phone";
import { SANCTION_LEVEL_STEP_ID, sideNameOf } from "./sanction-ending";
import { pickedServer, serveQuestion, serveSlot } from "./serve-pick";
import {
  asState,
  buildDock,
  buildScorebug,
  buildTiles,
  cfgOf,
  entrantOf,
  EXPEDITE_START_TILE_ID,
  EXPEDITE_TYPE,
  gameInProgress,
  gameNumber,
  needsServeAnchor,
  onFieldPlayers,
  openGame,
  RALLY_TYPE,
  resolvePhase,
  SANCTION_TYPE,
  sanctionSheetKey,
  SERVE_ANCHOR_TILE_ID,
  serveContextOf,
  servingInfo,
  SET_SCORE_TILE_ID,
  setScoreSheet,
  sideOfEntrant,
  SIDES,
  soleMemberOf,
  SUMMARY_TYPE,
  TIMEOUT_TYPE,
  timeoutTileId,
  withinBand,
  type Side,
  type TFn,
} from "./tabletennis";

type State = ReturnType<typeof asState>;
type Payload = Readonly<Record<string, unknown>>;

/** The engine's two steps are the umpire's two cards. The red one is held together with the yellow one, and with it goes a point to the other side (ITTF 3.5.2). */
const [YELLOW] = tabletennisPadRules.sanctionLevels;
const isYellow = (level: unknown) => level === YELLOW;
const cardName = (level: unknown, t: TFn) => t(isYellow(level) ? "pad.tabletennis.phone.card.yellow" : "pad.tabletennis.phone.card.red");

/** In the last possible game the ends change when one side has five points (ITTF law 2.13), ten in a game to 21: half of the game's points. */
const lastGameEnds = (cfg: unknown, index: number) => Math.floor(tabletennisPadRules.setTarget(cfg, index) / 2);

const sanctionsOf = (state: State, side: Side) => (state.sanctions ?? []).filter(({ by }) => by === side);
const timeoutsOf = (state: State, side: Side) => state.timeouts?.[side] ?? 0;

/** The worst card so far. A card is for the whole match. */
function cardOf(state: State, side: Side, t: TFn): PhoneHalf["card"] {
  const levels = sanctionsOf(state, side).map(({ level }) => level);
  if (levels.length === 0) return null;
  const red = levels.find((level) => !isYellow(level));
  return red === undefined ? { tone: "caution", label: cardName(YELLOW, t) } : { tone: "dismissal", label: cardName(red, t), over: "caution" };
}

function middleOf(state: State, cfg: unknown, t: TFn): string | null {
  const note = tabletennisPadRules.deuceNote(state, cfg);
  if (note === null) return null;
  return t(note === "goldenPoint" ? "pad.tabletennis.context.goldenPoint" : "pad.tabletennis.context.deuce");
}

/** At the start of every game after the first, and once in the last possible one. */
function endsChanged(state: State, cfg: unknown): boolean {
  const played = finishedOf(state).length;
  if (!gameInProgress(state)) return played > 0;
  const { home, away } = openGame(state)!;
  const [mark, last] = [lastGameEnds(cfg, played), tabletennisPadRules.bestOf(cfg) - 1];
  return played === last && Math.max(home, away) === mark && home !== away;
}

/** Who may still have to say it, and the slot his answer is in. Not in a match a player reported: its points are made up. */
function serveAsked(view: PadHostView, state: State): { slot: string; of: (t: TFn) => string } | null {
  if (view.reportedSpan !== undefined || !withinBand(RALLY_TYPE, view.band) || !needsServeAnchor(view, state)) return null;
  const { home, away } = openGame(state) ?? { home: 0, away: 0 };
  const game = gameNumber(state);
  return { slot: serveSlot(game, home, away), of: (t) => `${t("pad.tabletennis.phone.gameName", { n: game })}, ${home}–${away}` };
}

/** The point that this player has won by returning so often. */
function returnsPoint(view: PadHostView, state: State, winner: Side): Payload {
  const scorer = soleMemberOf(view.squads, winner);
  return { wonBy: entrantOf(state, winner), ...(scorer === null ? {} : { scorer }), returns: tabletennisPadRules.expediteReturns };
}

/** The receiver's, with who serves in it, which the engine checks: what the scorer has said, or what the engine knows. Null: nobody knows. */
function returnsEvent(view: PadHostView, state: State, picked: Side | null): { receiver: Side; event: TapEvent } | null {
  const serving = picked === null ? servingInfo(view, state) : { side: picked, personId: soleMemberOf(view.squads, picked) };
  if (serving === null) return null;
  const receiver = otherSide(serving.side);
  return { receiver, event: withServer({ type: RALLY_TYPE, payload: returnsPoint(view, state, receiver) }, entrantOf(state, serving.side), serving.personId) };
}

// ---------------------------------------------------------------------------
// The keys, More and the sheets
// ---------------------------------------------------------------------------

/** The names of the sheets. Each has in it how many entries of its kind there are, so it closes when another scorer has recorded the same. */
const cardSheet = (state: State, side: Side) => `phone-card-${side}:${sanctionsOf(state, side).length}`;
const gameSheet = (state: State) => `phone-game:${gameNumber(state)}`;
const EXPEDITE_SHEET = "phone-expedite";
/** By the points of the match: it is about one of them. */
const returnsSheet = (state: State) => `phone-returns:${SIDES.map((side) => pointsWon(state, side)).join("-")}`;

const tilesOf = (view: PadHostView): ReadonlySet<string> => new Set(buildTiles(view).map(({ id }) => id));

function keysOf(view: PadHostView, state: State, asked: ReturnType<typeof serveAsked>, t: TFn): PhoneBoardKey[] {
  const offered = tilesOf(view);
  const picked = asked === null ? null : pickedServer(view, asked.slot);
  const keys: PhoneBoardKey[] = [];
  if (offered.has(SET_SCORE_TILE_ID)) {
    const label = t("pad.tabletennis.action.setScore");
    // Where points are not recorded it is all there is to do.
    keys.push({ id: "setScore", label, says: label, press: { sheet: gameSheet(state) }, covers: [SET_SCORE_TILE_ID, SUMMARY_TYPE], ...(withinBand(RALLY_TYPE, view.band) ? {} : { filled: true }) });
  }
  if (offered.has(EXPEDITE_START_TILE_ID)) {
    keys.push({ id: "expedite", label: t("pad.tabletennis.scorebug.strip.expedite"), says: t("pad.tabletennis.action.expediteStart"), press: { sheet: EXPEDITE_SHEET }, covers: [EXPEDITE_START_TILE_ID, EXPEDITE_TYPE] });
  }
  if (state.expedite === true && withinBand(RALLY_TYPE, view.band) && view.reportedSpan === undefined) {
    const known = returnsEvent(view, state, picked);
    const n = tabletennisPadRules.expediteReturns;
    const label = t("pad.tabletennis.phone.returns", { n });
    // It gives the next point to the other player, so it rests after each of them.
    const key = { id: "returns", label, wide: true, rests: true } as const;
    if (known === null) keys.push({ ...key, says: label, press: { sheet: returnsSheet(state) } });
    else {
      const side = sideNameOf(view.entrantNames, known.receiver, t);
      keys.push({ ...key, says: t("pad.tabletennis.phone.returnsTo", { n, side }), under: side, press: { event: known.event } });
    }
  }
  if (asked !== null && picked === null) keys.push(serveKey(view, asked, t));
  return keys;
}

function serveKey(view: PadHostView, asked: NonNullable<ReturnType<typeof serveAsked>>, t: TFn): PhoneBoardKey {
  const { question } = questionOf(view, asked, t);
  return { id: "serve", label: question.title, says: question.title, press: { question } };
}

const questionOf = (view: PadHostView, { slot, of }: NonNullable<ReturnType<typeof serveAsked>>, t: TFn) =>
  serveQuestion(view, slot, of(t), { home: sideNameOf(view.entrantNames, "home", t), away: sideNameOf(view.entrantNames, "away", t) }, t);

function moreOf(view: PadHostView, state: State, asked: ReturnType<typeof serveAsked>, t: TFn): PhoneBoardKey[] {
  const offered = tilesOf(view);
  const row = (id: string, what: string, side: Side, tile: string, type: string, press: PhoneBoardKey["press"], means?: string): PhoneBoardKey[] => {
    const note = sideNameOf(view.entrantNames, side, t);
    return offered.has(tile) ? [{ id: `${id}-${side}`, label: what, note, says: t("pad.phone.forTeam", { what, team: note }), press, covers: [tile, type], ...(means === undefined ? {} : { means }) }] : [];
  };
  return [
    ...SIDES.flatMap((side) => row("card", t("pad.tabletennis.phone.card"), side, sanctionSheetKey(side), SANCTION_TYPE, { sheet: cardSheet(state, side) })),
    ...SIDES.flatMap((side) =>
      row("timeout", t("pad.tabletennis.action.timeout"), side, timeoutTileId(side), TIMEOUT_TYPE, { event: { type: TIMEOUT_TYPE, payload: { by: entrantOf(state, side) } } }, `timeout-${side}:${timeoutsOf(state, side)}`),
    ),
    // While an answer waits for its point it can still be changed.
    ...(asked !== null && pickedServer(view, asked.slot) !== null ? [serveKey(view, asked, t)] : []),
  ];
}

const rows = (id: string, title: MessageKey, titleText: string, context: string, options: SheetChoiceStep["options"], more: Pick<SheetChoiceStep, "notes"> = {}): SheetChoiceStep => ({ id, kind: "choice", title, titleText, layout: "rows", options, context: () => [{ text: context }], ...more });

/** Which card, and in a pair who gets it. The one player of singles is in it without a question. */
function cardSteps(view: PadHostView, state: State, side: Side, t: TFn): GuidedSheetSpec {
  const name = sideNameOf(view.entrantNames, side, t);
  const players = onFieldPlayers(view.squads, side).map(({ personId }) => personId);
  const [levels, pair] = [tabletennisPadRules.sanctionLevels, players.length > 1];
  const title = t("pad.tabletennis.phone.card");
  return {
    event: SANCTION_TYPE,
    asks: t("pad.phone.forTeam", { what: title, team: name }),
    steps: [
      rows(
        SANCTION_LEVEL_STEP_ID,
        "pad.tabletennis.phone.card",
        title,
        name,
        levels.map((level) => ({ id: level, label: isYellow(level) ? "pad.tabletennis.phone.card.yellow" : "pad.tabletennis.phone.card.red", tone: [isYellow(level) ? "caution" : "dismissal"] })),
        { notes: () => Object.fromEntries(levels.map((level) => [level, t(isYellow(level) ? "sanction.warning" : "pad.tabletennis.phone.card.red.note")])) },
      ),
      // One for each card, which it has in its title.
      ...(pair ? levels : []).map((level): GuidedSheetStep => ({
        id: `person-${level}`,
        kind: "person",
        title: "pad.tabletennis.sheet.sanction.person.title",
        titleText: cardName(level, t),
        context: () => [{ text: t("pad.phone.whoOf", { names: name }) }],
        pool: "onfield",
        side,
        groups: [{ ids: players }],
        when: (answers) => answers[SANCTION_LEVEL_STEP_ID] === level,
      })),
    ],
    buildPayload: (answers) => {
      const level = answers[SANCTION_LEVEL_STEP_ID];
      const person = pair ? answers[`person-${level}`] : players[0];
      return { by: entrantOf(state, side), level, ...(person === undefined ? {} : { person }) };
    },
  };
}

function allSheets(view: PadHostView, state: State, t: TFn): Record<string, GuidedSheetSpec> {
  const title = t("pad.tabletennis.phone.expedite.title");
  const returns = t("pad.tabletennis.phone.returns", { n: tabletennisPadRules.expediteReturns });
  return {
    [gameSheet(state)]: bothScores(setScoreSheet(view), t("pad.tabletennis.phone.gameName", { n: gameNumber(state) })),
    [EXPEDITE_SHEET]: {
      event: EXPEDITE_TYPE,
      asks: title,
      steps: [rows("start", "pad.tabletennis.phone.expedite.title", title, t("pad.tabletennis.phone.expedite.note"), [{ id: "start", label: "pad.tabletennis.phone.expedite.start" }])],
      buildPayload: () => ({}),
    },
    // Only while nobody knows who serves, so nothing can be checked.
    [returnsSheet(state)]: {
      event: RALLY_TYPE,
      asks: returns,
      steps: [
        rows(
          "wonBy",
          "pad.tabletennis.sheet.serveAnchor.wonBy.title",
          returns,
          t("pad.tabletennis.sheet.serveAnchor.wonBy.title"),
          SIDES.map((side) => ({ id: side, label: side === "home" ? "scorepad.attribution.home" : "scorepad.attribution.away", labelText: sideNameOf(view.entrantNames, side, t) })),
        ),
      ],
      buildPayload: ({ wonBy }) => returnsPoint(view, state, wonBy === "away" ? "away" : "home"),
    },
    ...Object.fromEntries(SIDES.map((side) => [cardSheet(state, side), cardSteps(view, state, side, t)])),
  };
}

// ---------------------------------------------------------------------------
// The question about a point, and the line of the last entry
// ---------------------------------------------------------------------------

/** Which of a pair won the point, when the scorer wants to say it. Not the thirteenth return, which has a key of its own. */
export function tabletennisFollowUp(eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  const side = eventType === RALLY_TYPE ? sideOfEntrant(asState(view.state), payload.wonBy) : null;
  if (side === null || payload.scorer !== undefined || onFieldPlayers(view.squads, side).length < 2) return null;
  const dock = buildDock(eventType, view, t, payload);
  if (dock === null) return null;
  return {
    id: "who",
    title: dock.title,
    note: t("pad.phone.note.pointRecorded", { side: sideNameOf(view.entrantNames, side, t) }),
    switches: [],
    groups: [{ rows: dock.chips.map(({ id, label, labelText, mutate }) => ({ id: id.replace("scorer:", ""), label: labelText ?? t(label), answer: mutate })) }],
    skip: t("pad.phone.ask.dontKnow"),
    onRequest: true,
  };
}

/** The wide pad's panel would ask for the thirteenth return, which is a key here. */
export const tabletennisAsksNothing = (eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn): boolean => eventType === RALLY_TYPE && tabletennisFollowUp(eventType, view, payload, t) === null;

/** In a pair the player, when he is known. */
function winnerName(view: PadHostView, side: Side, { scorer }: Payload, t: TFn): string {
  const alone = onFieldPlayers(view.squads, side).length < 2;
  return (alone || typeof scorer !== "string" ? undefined : view.personNames[scorer]) ?? sideNameOf(view.entrantNames, side, t);
}

/** What it was, and who: two short lines beside Add detail on a small phone. Undefined: the pad has words of its own for it. */
function lastOf(view: PadHostView, state: State, t: TFn): string | undefined {
  const entry = newestEntry(view);
  if (entry === undefined) return undefined;
  const { type, payload } = entry;
  const said = (what: string, who: string) => t("pad.tennis.phone.last.line", { what, who });
  const side = sideOfEntrant(state, payload.wonBy ?? payload.by);
  if (type === EXPEDITE_TYPE) return t("pad.tabletennis.ribbon.expedite.start");
  if (type === SUMMARY_TYPE) {
    const game = finishedOf(state).at(-1);
    return game === undefined ? undefined : said(t("pad.tabletennis.action.setScore"), periodText(game));
  }
  if (side === null) return undefined;
  const name = sideNameOf(view.entrantNames, side, t);
  if (type === TIMEOUT_TYPE) return said(t("pad.tabletennis.action.timeout"), name);
  if (type === SANCTION_TYPE) {
    const person = typeof payload.person === "string" && onFieldPlayers(view.squads, side).length > 1 ? view.personNames[payload.person] : undefined;
    const card = said(cardName(payload.level, t), person ?? name);
    // The red card records no point by itself.
    return isYellow(payload.level) || resolvePhase(view) !== "live" || !withinBand(RALLY_TYPE, view.band) ? card : `${card}. ${t("pad.tennis.phone.last.tapPoint", { side: sideNameOf(view.entrantNames, otherSide(side), t) })}`;
  }
  if (type !== RALLY_TYPE) return undefined;
  if (resolvePhase(view) === "post") return said(t("pad.tennis.phone.last.match"), name);
  if (openGame(state) === null) return said(t("pad.tennis.phone.last.game"), name);
  const who = winnerName(view, side, payload, t);
  return said(t("pad.tennis.action.point"), typeof payload.returns === "number" ? `${who}, ${t("pad.tabletennis.phone.returns", { n: payload.returns })}` : who);
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

export function tabletennisPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  const phase = resolvePhase(view);
  if (phase === "pre") return null;
  const [state, cfg] = [asState(view.state), cfgOf(view)];
  const live = phase === "live";
  // An abandoned match is over without an outcome: its board stands as it was stopped.
  const ended = !live && (state.outcome ?? null) !== null;
  const winner = state.outcome?.kind === "win" ? sideOfEntrant(state, state.outcome.winner) : null;
  const words = { period: (n: number) => t("pad.tabletennis.phone.gameName", { n }), total: t("pad.tabletennis.scorebug.strip.games") };

  const asked = live ? serveAsked(view, state) : null;
  const picked = asked === null ? null : pickedServer(view, asked.slot);
  const between = !gameInProgress(state);
  const known = live && view.reportedSpan === undefined ? servingInfo(view, state) : null;
  // In the middle of a game nobody knows yet whose first or second serve it is: the line says who serves, and the half after the point.
  const serving = known ?? (picked !== null && between ? { side: picked, personId: null } : null);
  const turn = known === null ? 1 : serveContextOf(view, state)?.serveNumber;
  const plate = turn === undefined ? t("pad.tabletennis.scorebug.serving") : t(turn === 1 ? "pad.tabletennis.phone.serving.first" : "pad.tabletennis.phone.serving.second");
  const [home, away] = buildScorebug(view, t).halves;

  const half = (side: Side): PhoneHalf => {
    const drawn = side === "home" ? home : away;
    const tap = drawn.tapEvent === undefined || picked === null ? (drawn.tapEvent ?? null) : withServer(drawn.tapEvent, entrantOf(state, picked), soleMemberOf(view.squads, picked));
    const shared = {
      side,
      names: drawn.who.map(({ name }) => name),
      big: drawn.big,
      won: pointsWon(state, side),
      periods: finishedOf(state).map((game) => ({ value: String(game[side] ?? 0), won: false })),
      card: cardOf(state, side, t),
      tap,
      hint: tap === null ? null : { text: t("pad.badminton.phone.tap"), says: t("pad.tabletennis.scorebug.rally.hint") },
    };
    if (ended) return { ...shared, serving: winner === side ? t("pad.tennis.phone.won") : null, lit: winner === side, final: finalOf(state, side, winner, words) };
    const serves = serving?.side === side;
    const person = serves && serving.personId !== null && drawn.who.length > 1 ? serving.personId : null;
    const used = timeoutsOf(state, side) > 0;
    return {
      ...shared,
      serving: serves ? plate : null,
      lit: serves,
      server: person === null ? null : t("pad.tennis.phone.serves", { person: view.personNames[person] ?? t("eventCopy.unknownPerson") }),
      periodsWord: words.total,
      call: drawn.call ?? null,
      foot: used ? [{ value: t("pad.tabletennis.phone.timeoutUsed"), says: t("pad.tabletennis.phone.timeoutUsed") }] : [],
      ...(state.expedite === true ? { timer: t("pad.tabletennis.phone.expedite.on") } : {}),
    };
  };

  const line: Pick<PhoneHalvesBoard, "left" | "middle" | "right"> = ended
    ? { left: t("pad.tennis.phone.final"), right: null }
    : {
        left: t("pad.badminton.phone.game", { game: gameNumber(state), bestOf: tabletennisPadRules.bestOf(cfg) }),
        middle: live ? middleOf(state, cfg, t) : null,
        right: live && endsChanged(state, cfg) ? t("pad.tennis.phone.endsChanged") : null,
      };
  const keys = live ? keysOf(view, state, asked, t) : [];
  const more = live ? moreOf(view, state, asked, t) : [];
  const result = live ? null : outcomeLine(view, state, t);
  const last = picked !== null && !between ? t("pad.phone.serve.next", { side: sideNameOf(view.entrantNames, picked, t) }) : lastOf(view, state, t);
  return {
    board: {
      kind: "halves",
      tally: `${state.setsWon?.home ?? 0}:${state.setsWon?.away ?? 0}`,
      periodsLabel: words.total,
      ...line,
      halves: [half("home"), half("away")],
    },
    // It keeps its height without a key: the halves would grow under the scorer's thumb.
    rows: live ? [{ height: "action", words: true, stays: true, keys: [...keys.map((board) => ({ board })), ...(more.length > 0 ? [{ control: "more" as const }] : [])] }] : [],
    ...(live ? { more, hidden: [SERVE_ANCHOR_TILE_ID], sheets: () => sheetsOf([...keys, ...more], allSheets(view, state, t)) } : {}),
    ...(asked === null ? {} : { context: questionOf(view, asked, t).context }),
    undo: "line",
    ...(last === undefined ? {} : { last }),
    question: null,
    result,
    ...(winner === null || result === null ? {} : { resultScores: finishedOf(state).map(periodText) }),
    extraActions: [],
    players: null,
  };
}
