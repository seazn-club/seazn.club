// Chess on the phone pad (`SkinDefV3.phoneBoard`), after the capture app's chess pad: a tap on the winner's half asks how they won, and the button of
// that question records it. The wide pad records at the tap and asks afterwards. Plain data, no React. What may be answered, and what each answer
// sends, are the wide pad's own: its halves, its Draw tile and its tie-break sheet. This file words it for the phone and puts it in place.
//
// `boardgame.tsx` imports this file, so nothing here may read one of its constants before a function is called.
import { resolveVoids } from "@seazn/engine/core";
import { boardgame, effectiveRungs } from "@seazn/engine/sports/boardgame";
import type { MessageKey } from "@/lib/messages";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneHalf } from "../phone/types";
import type { GuidedSheetSpec, GuidedSheetStep, PadHostView } from "../types";
import {
  advancerOf,
  asState,
  BLACK_OPTION_PREFIX,
  buildScorebug,
  buildSheets,
  buildTiles,
  cfgOf,
  colorsOn,
  colourWordOf,
  DECISIVE_METHODS,
  DRAW_TILE_ID,
  DRAWN_METHODS,
  entrantOf,
  PAIRING_TILE_ID,
  PAIRING_TYPE,
  pointsOf,
  RESULT_OPTION_PREFIX,
  RESULT_TYPE,
  resolvePhase,
  settlementOf,
  sideNameOf,
  sideOfEntrant,
  SIDES,
  soleMemberOf,
  TIEBREAK_TILE_ID,
  TIEBREAK_TYPE,
  tiebreakPending,
  vocabKey,
  whiteSideOf,
  winnerSideOf,
  withinBand,
  type Side,
  type TFn,
} from "./boardgame";

/** Not `more`: that is the pad's own key, whose sheet lists what has no key. Chess has nothing to list. */
export const BOARD_SHEET = "board";
/** Not the wide pad's `TIEBREAK_TILE_ID`: its sheet is always there, and would stay open over a match that is decided. */
export const TIEBREAK_SHEET = "tiebreak-phone";
export const winSheet = (side: Side): string => `win-${side}`;

const RECORD: MessageKey = "pad.boardgame.phone.record";
/** Shorter than the history's words, which stand there without the question. */
const SHORT_METHOD: Readonly<Record<string, MessageKey>> = {
  time: "pad.boardgame.phone.method.time",
  agreement: "pad.boardgame.phone.method.agreement",
  repetition: "pad.boardgame.phone.method.repetition",
};

const other = (side: Side): Side => (side === "home" ? "away" : "home");
const methodKey = (method: string): string => SHORT_METHOD[method] ?? vocabKey("method", method) ?? method;
function rungWord(rung: string, t: TFn): string {
  const key = vocabKey("rung", rung);
  return key === null ? rung : t(key);
}
/** The one who goes through is the entrant, as the one who won is (`outcomeLine`): in a team match not the player on the half. */
function advances(view: PadHostView, side: Side, rung: string, t: TFn): string {
  return `${t("eventCopy.settled", { name: view.entrantNames[side] ?? sideNameOf(view, side, t) })} · ${rungWord(rung, t)}`;
}

/** How it ended, once it has. */
function resultOf(view: PadHostView, t: TFn): string | null {
  const state = asState(view.state);
  const settled = settlementOf(view);
  if (settled !== null) {
    const side = sideOfEntrant(state, settled.winner)!;
    return t(`eventCopy.settled.${settled.method}`, { name: view.entrantNames[side] ?? sideNameOf(view, side, t) });
  }
  const { outcome, tiebreak } = state;
  const winner = outcome?.kind === "win" ? sideOfEntrant(state, outcome.winner) : null;
  if (winner !== null && tiebreak?.rung !== undefined) return advances(view, winner, tiebreak.rung, t);
  return outcome?.kind === "draw" ? t("pad.boardgame.phone.drawn") : outcomeLine(view, state, t);
}

/** The newest entry that counts, in the words of the key that made it. Undefined: the history says it. */
function lastLine(view: PadHostView, t: TFn): string | undefined {
  const newest = resolveVoids(view.events).at(-1);
  const { board, method, winner } = (newest?.payload ?? {}) as { board?: unknown; method?: unknown; winner?: unknown };
  switch (newest?.type) {
    case "core.start":
      return t("pad.boardgame.phone.started");
    case PAIRING_TYPE:
      return typeof board === "number" ? t("pad.boardgame.context.board", { board }) : t("pad.boardgame.phone.swapped");
    case RESULT_TYPE: {
      const result = winner === null || winner === undefined ? t("pad.boardgame.phone.drawn") : resultOf(view, t);
      return [result, typeof method === "string" ? t(methodKey(method)) : null].filter((part) => part !== null).join(" · ");
    }
    case TIEBREAK_TYPE:
      return resultOf(view, t) ?? undefined;
    default:
      return undefined;
  }
}

/** One question, which may be left without an answer, and the button that records. */
function resultSheet(asks: string, methods: readonly string[], payload: Record<string, unknown>): GuidedSheetSpec {
  return {
    event: RESULT_TYPE,
    asks,
    steps: [{ id: "method", kind: "choice", title: "pad.boardgame.sheet.result.method.title", titleText: asks, options: methods.map((id) => ({ id, label: methodKey(id) })), submit: RECORD }],
    buildPayload: ({ method }) => ({ ...payload, ...(method ? { method } : {}) }),
  };
}

/** The board number, and who sits there as the wide pad's pairing card says it. Only once: the player figures count a game for each time it is said. */
function boardSheet(view: PadHostView, t: TFn): GuidedSheetSpec {
  const state = asState(view.state);
  const steps = buildSheets(view, t)[PAIRING_TILE_ID]!.steps.filter((step) => step.id === "board" && step.kind === "number");
  const [homePerson, awayPerson] = SIDES.map((side) => (state.players === undefined ? soleMemberOf(view.squads, side) : undefined));
  return {
    event: PAIRING_TYPE,
    asks: t("scorepad.skin.more"),
    steps: steps.map((step) => ({ ...step, title: "scorepad.skin.more", label: step.title, submit: "pad.boardgame.phone.save", ...(state.board === undefined ? { blank: true } : {}) }) as GuidedSheetStep),
    buildPayload: ({ board }) => ({ board: Number(board), ...(homePerson === undefined ? {} : { homePerson }), ...(awayPerson === undefined ? {} : { awayPerson }) }),
  };
}

/** The wide pad's own questions, in its order. What an answer of an Armageddon means has the names in it here, so nobody has to remember who had Black. */
function tiebreakSheet(view: PadHostView, t: TFn): GuidedSheetSpec {
  const sheet = buildSheets(view, t)[TIEBREAK_TILE_ID]!;
  const [first] = effectiveRungs(cfgOf(view));
  /** The question is left out when there is one only. */
  const rungOf = ({ rung = first! }: Readonly<Record<string, string>>): string => rung;

  const onPhone = (step: GuidedSheetStep): GuidedSheetStep[] => {
    if (step.kind === "confirm") return [{ ...step, context: undefined, summary: (a) => advances(view, advancerOf(a, rungOf(a)), rungOf(a), t), submit: RECORD }];
    if (step.kind !== "choice") return [step];
    if (step.id === "score") return [{ ...step, context: (a) => [{ text: `${rungWord(rungOf(a), t)} · ${sideNameOf(view, winnerSideOf(a), t)}` }], submit: RECORD }];
    if (step.id !== "result") return [step];
    return SIDES.map((black) => ({
      ...step,
      when: (a) => (step.when?.(a) ?? true) && a.black === `${BLACK_OPTION_PREFIX}${black}`,
      context: undefined,
      options: step.options.map(({ id, label }) => {
        const side = id === `${RESULT_OPTION_PREFIX}white` ? other(black) : id === `${RESULT_OPTION_PREFIX}black` ? black : null;
        return side === null ? { id, label } : { id, label, labelText: `${t(label)} · ${sideNameOf(view, side, t)}` };
      }),
    }));
  };
  return { ...sheet, asks: t("pad.boardgame.action.tiebreak"), steps: sheet.steps.flatMap(onPhone), buildPayload: (a) => sheet.buildPayload(a.score === "" ? { ...a, score: "none" } : a) };
}

/** Who has White before the game starts: as the pairing card says, else as the engine deals it out. */
export function boardgameStartPlates({ state, cfg }: { state: unknown; cfg: unknown }, t: TFn): Readonly<Record<Side, string>> | null {
  const rules = boardgame.configSchema.safeParse(cfg);
  if (!rules.success) return null;
  const seat = (entrantId: string) => ({ entrantId, slots: [] });
  const known = asState(state ?? boardgame.init(rules.data, { home: seat("home"), away: seat("away") }));
  const [home, away] = SIDES.map((side) => colourWordOf(known, side, t));
  return home == null || away == null ? null : { home, away };
}

export function boardgamePhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  const phase = resolvePhase(view);
  if (phase === "pre") return null;
  const state = asState(view.state);
  const owed = tiebreakPending(view);
  const live = phase === "live" && !owed;
  const [home, away] = buildScorebug(view, t).halves;
  const draw = buildTiles(view, t).find(({ id }) => id === DRAW_TILE_ID);
  const white = whiteSideOf(state);
  const pairs = live && withinBand(PAIRING_TYPE, view.band);
  const board = state.board === undefined ? null : t("pad.boardgame.context.board", { board: state.board });

  const half = (side: Side): PhoneHalf => {
    const { tapEvent } = side === "home" ? home : away;
    const name = sideNameOf(view, side, t);
    const plate = colourWordOf(state, side, t);
    const won = plate === null ? t("schedule.outcome.won", { name }) : `${t(white === side ? "pad.boardgame.armageddon.result.white" : "pad.boardgame.armageddon.result.black")} · ${name}`;
    return {
      side,
      names: [name],
      big: pointsOf(view, state, side) ?? "",
      won: 0,
      serving: null,
      lit: white === side,
      periods: [],
      card: null,
      tap: null,
      hint: tapEvent === undefined ? null : { text: won, says: won },
      ...(plate === null ? {} : { plate }),
      ...(tapEvent === undefined ? {} : { opens: winSheet(side) }),
    };
  };

  const keys: PhoneBoardKey[] = [
    ...(owed && withinBand(TIEBREAK_TYPE, view.band)
      ? [{ id: "tiebreak", label: t("pad.boardgame.action.tiebreak"), says: t("pad.boardgame.action.tiebreak"), press: { sheet: TIEBREAK_SHEET }, covers: [TIEBREAK_TILE_ID], filled: true as const }]
      : []),
    ...(draw === undefined ? [] : [{ id: "draw", label: t("pad.boardgame.phone.draw"), says: t("pad.boardgame.phone.draw"), press: { sheet: DRAW_TILE_ID }, covers: [DRAW_TILE_ID] }]),
    ...(pairs && white !== null && colorsOn(cfgOf(view))
      ? [{ id: "swap", label: t("pad.boardgame.phone.swap"), says: t("pad.boardgame.phone.swap"), press: { event: { type: PAIRING_TYPE, payload: { white: entrantOf(state, other(white)) } } } }]
      : []),
    ...(pairs ? [{ id: "board", label: t("scorepad.skin.more"), says: `${t("scorepad.skin.more")}: ${t("pad.boardgame.sheet.pairing.board.title")}`, press: { sheet: BOARD_SHEET } }] : []),
  ];

  // As a game is written down: White's points first, and a shared point once.
  const [first, second] = [white ?? "home", other(white ?? "home")].map((side) => pointsOf(view, state, side as Side));
  const level = state.tiebreak !== undefined || state.outcome?.kind === "draw";

  return {
    board: {
      kind: "halves",
      tally: first === null || second === null ? "" : level ? first! : `${first}–${second}`,
      periodsLabel: t("pad.boardgame.action.result"),
      left: live ? (board ?? "") : owed ? t("pad.boardgame.phone.drawn") : state.phase === "abandoned" ? "" : t("pad.boardgame.phone.final"),
      right: live ? t("pad.boardgame.phone.forfeits") : board,
      halves: [half("home"), half("away")],
    },
    rows: keys.length === 0 ? [] : [{ height: "action", keys: keys.map((key) => ({ board: key })) }],
    undo: "line",
    question: null,
    result: phase === "post" ? resultOf(view, t) : null,
    last: lastLine(view, t),
    extraActions: [],
    players: null,
    records: [PAIRING_TYPE],
    sheets: () => ({
      ...(home.tapEvent === undefined ? {} : { [winSheet("home")]: resultSheet(t("pad.boardgame.phone.howWon", { name: sideNameOf(view, "home", t) }), DECISIVE_METHODS, home.tapEvent.payload) }),
      ...(away.tapEvent === undefined ? {} : { [winSheet("away")]: resultSheet(t("pad.boardgame.phone.howWon", { name: sideNameOf(view, "away", t) }), DECISIVE_METHODS, away.tapEvent.payload) }),
      ...(draw !== undefined && "event" in draw.action ? { [DRAW_TILE_ID]: resultSheet(t("pad.boardgame.phone.howDrawn"), DRAWN_METHODS, draw.action.event.payload) } : {}),
      ...(pairs ? { [BOARD_SHEET]: boardSheet(view, t) } : {}),
      ...(owed ? { [TIEBREAK_SHEET]: tiebreakSheet(view, t) } : {}),
    }),
  };
}
