// Badminton on the phone pad (`SkinDefV3.phoneBoard`): what its two halves say and which of its tiles are keys. Plain data, no React.
// Names, points and the tap are the desktop scorebug's own halves; the rest comes from the skin's own helpers and the engine's rules.
// This file only words it and puts it in place; it scores nothing.
import { badmintonPadRules } from "@seazn/engine/pad";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardSpec, PhoneHalf, PhoneRow } from "../phone/types";
import type { PadHostView } from "../types";
import {
  asState,
  buildScorebug,
  cfgOf,
  endgameNote,
  intervalHint,
  openGame,
  resolvePhase,
  sanctionSheetKey,
  serveContextOf,
  SET_SCORE_TILE_ID,
  shownGame,
  SIDES,
  toneFor,
  vocabText,
  type Side,
  type TFn,
} from "./badminton";

/** Set score is refused once a game has a rally in it. Its key stays, switched off, so nothing beside it moves. A function, because
 *  this file and `badminton.tsx` import each other: its constants are not there yet while this one loads. */
const keys = (): PhoneRow => ({
  height: "action",
  keys: [
    ...SIDES.map((side) => ({ tile: sanctionSheetKey(side), look: "plain" as const })),
    { tile: SET_SCORE_TILE_ID, look: "plain", standIn: { label: "pad.badminton.action.setScore" } },
  ],
});

type State = ReturnType<typeof asState>;

function worstCard(state: State, side: Side, t: TFn): PhoneHalf["card"] {
  const ladder = badmintonPadRules.sanctionLevels as readonly string[];
  const levels = (state.sanctions ?? []).filter(({ by }) => by === side).map(({ level }) => level);
  if (levels.length === 0) return null;
  const worst = levels.reduce((a, b) => (ladder.indexOf(b) > ladder.indexOf(a) ? b : a));
  return { tone: toneFor(worst).includes("caution") ? "caution" : "dismissal", label: vocabText("level", worst, t) ?? worst };
}

export function badmintonPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  const phase = resolvePhase(view);
  if (phase === "pre") return null;
  const state = asState(view.state);
  const cfg = cfgOf(view);
  const live = phase === "live";
  const serving = live ? (serveContextOf(view, state)?.side ?? null) : null;
  const sets = state.sets ?? [];
  const finished = sets.filter(({ closed }) => closed === true);
  // The last game of a decided match is the big number. One that was stopped in a game has that game's points there.
  const periods = live || openGame(state) !== null ? finished : finished.slice(0, -1);

  const [home, away] = buildScorebug(view, t).halves;

  const half = (side: Side): PhoneHalf => {
    const drawn = side === "home" ? home : away;
    const other = side === "home" ? "away" : "home";
    const tap = drawn.tapEvent ?? null;
    return {
      side,
      names: drawn.who.map(({ name }) => name),
      big: drawn.big,
      won: sets.reduce((total, set) => total + (set[side] ?? 0), 0),
      serving: serving === side ? t(`pad.badminton.phone.serving.${badmintonPadRules.serviceCourt(Number(drawn.big))}`) : null,
      lit: serving === side,
      periods: periods.map((set) => ({ value: String(set[side] ?? 0), won: (set[side] ?? 0) > (set[other] ?? 0) })),
      card: worstCard(state, side, t),
      tap,
      hint: tap === null ? null : { text: t("pad.badminton.phone.tap"), says: t("pad.badminton.scorebug.rally.hint") },
    };
  };

  const interval = live ? intervalHint(view, state, cfg, t) : null;
  return {
    board: {
      kind: "halves",
      tally: `${state.setsWon?.home ?? 0}:${state.setsWon?.away ?? 0}`,
      periodsLabel: t("pad.badminton.scorebug.strip.games"),
      left: t("pad.badminton.phone.game", { game: shownGame(state, cfg), bestOf: badmintonPadRules.bestOf(cfg) }),
      right: interval === null ? endgameNote(state, cfg, t) : [interval.label, interval.value].filter((word) => word !== undefined).join(" "),
      halves: [half("home"), half("away")],
    },
    rows: live ? [keys()] : [],
    undo: "line",
    question: null,
    result: live ? null : outcomeLine(view, state, t),
    extraActions: [],
    players: null,
  };
}
