// Cricket on the phone pad (`SkinDefV3.phoneBoard`): what its board says and which of its tiles are keys. Plain data, no React.
// Every fact is one the skin already reads for the desktop pad, through the skin's own helpers, or a figure the fold already
// holds. This file only words them and puts them in place; it scores nothing.
import { resolveVoids } from "@seazn/engine/core";
import { cricketPadRules } from "@seazn/engine/pad";
import type { PhoneBoardSpec, PhoneChip, PhoneInningsBoard, PhoneKeyLook, PhonePerson, PhoneRow } from "../phone/types";
import type { PadHostView } from "../types";
import {
  asCfg,
  asState,
  BALL_EVENT_TYPES,
  ballEventType,
  ballsPerOverOf,
  buildContext,
  chaseTarget,
  currentInnings,
  foldFreeHitPending,
  inningsFidelity,
  nextOverNumber,
  overDots,
  oversText,
  resolvePeople,
  resolvePhase,
  runRate,
  scoringInnings,
  type TFn,
} from "./cricket";

const row = (height: PhoneRow["height"], look: PhoneKeyLook, ...tiles: string[]): PhoneRow => ({ height, keys: tiles.map((tile) => ({ tile, look })) });

const BALL_ROWS: readonly PhoneRow[] = [
  row("run", "run", "run0", "run1", "run2"),
  { height: "run", keys: [{ tile: "run3", look: "run" }, { tile: "run4", look: "boundary" }, { tile: "run6", look: "boundary" }] },
  row("extra", "extra", "wide", "extra-noball", "extra-bye", "extra-legbye"),
  { height: "action", keys: [{ tile: "wicket", look: "out" }, { control: "undo" }, { control: "more" }] },
];
const LAST_ROW: PhoneRow = { height: "action", keys: [{ control: "undo" }, { control: "more" }] };
const OVER_ROWS: readonly PhoneRow[] = [row("run", "run", "overSummary"), LAST_ROW];

/** Everything the board and the rows both need to know, read once. */
function read(view: PadHostView) {
  const state = asState(view.state);
  const cfg = asCfg(view.cfg);
  const scoring = scoringInnings(state, cfg);
  const people = resolvePeople(state, view.contextOverrides, cfg);
  const live = resolvePhase(view) === "live";
  // A ball names two batters and a bowler, so a side with nobody entered is scored over by over.
  const canName = (state.orders?.[people.battingSide] ?? []).length > 1 && (state.orders?.[people.bowlingSide] ?? []).length > 0;
  const byBall = live && view.band >= cricketPadRules.eventBands[ballEventType(state)]! && inningsFidelity(scoring) !== "coarse" && canName;
  return { state, cfg, scoring, people, live, byBall, bpo: ballsPerOverOf(view.cfg) };
}
type Read = ReturnType<typeof read>;

function toneOf(text: string, boundary: boolean): PhoneChip["tone"] {
  if (text === "W") return "wicket";
  if (text === "•") return "dot";
  if (/^\D/.test(text)) return "extra";
  return boundary ? "boundary" : "run";
}

/**
 * The balls of the over under way; once the match is over, of the one that ended it. Each ball's symbol is the skin's
 * (`overDots`, one ball at a time); which balls belong to the over is read from the balls themselves, with the taken back ones
 * out, so an over that opens with a wide shows it. Two innings can both be in their first over, so a ball also has to be the
 * batting side's.
 */
function strip(view: PadHostView, { state, scoring, people, live, bpo }: Read, t: TFn): PhoneInningsBoard["strip"] {
  const balls = resolveVoids(view.events).filter(({ type }) => BALL_EVENT_TYPES.has(type));
  const payloadOf = (ball: (typeof balls)[number]) => ball.payload as { over?: number; striker?: string; boundary?: number };
  const lastBall = balls.at(-1);
  const over = live || lastBall === undefined ? nextOverNumber(scoring, bpo) : (payloadOf(lastBall).over ?? 0) + 1;
  const order = state.orders?.[people.battingSide] ?? [];
  const chips: PhoneChip[] = [];
  for (let i = balls.length - 1; scoring !== null && i >= 0; i--) {
    const { over: bowledIn, striker, boundary } = payloadOf(balls[i]!);
    if (bowledIn !== over - 1 || striker === undefined || !order.includes(striker)) break;
    const text = overDots([balls[i]!], bpo)[0] ?? "•";
    chips.unshift({ text: text === "•" ? "·" : text, tone: toneOf(text, boundary !== undefined) });
  }
  return { label: `${t("scorepad.skin.cricket.context.over")} ${over}`, chips };
}

/** The two batters, the one on strike marked, and the bowler. Somebody not picked yet has no row. */
function peopleIn(view: PadHostView, { scoring, people, bpo }: Read): PhonePerson[] {
  if (inningsFidelity(scoring) === "coarse") return [];
  const fine = scoring?.fine;
  const name = (id: string) => view.personNames[id] ?? id;
  const batter = (id: string) => ({ id, name: name(id), figures: `${fine?.batterRuns?.[id] ?? 0} (${fine?.batterBalls?.[id] ?? 0})` });
  const { striker, nonStriker, bowler } = people;
  return [
    ...(striker === "" ? [] : [{ ...batter(striker), mark: "on" as const }]),
    ...(nonStriker === "" ? [] : [batter(nonStriker)]),
    ...(bowler === ""
      ? []
      : [{ id: bowler, name: name(bowler), figures: `${oversText(fine?.bowlerBalls?.[bowler] ?? 0, bpo)}-${fine?.bowlerRuns?.[bowler] ?? 0}-${fine?.bowlerWickets?.[bowler] ?? 0}` }]),
  ];
}

/** Why no ball can be recorded, in the words of the desktop's context strip; else a free hit due. */
function notice(view: PadHostView, { state, scoring, live, byBall }: Read, t: TFn): string | null {
  if (!live) return null;
  if (byBall || scoring?.closed === true) {
    // The other two slots with words of their own are standing statements, not something that holds the next ball up.
    const waiting = buildContext(view, t)?.slots.find(({ id, message }) => message !== undefined && id !== "mode" && id !== "superOver");
    return waiting?.message ?? (foldFreeHitPending(state) ? t("scorepad.skin.cricket.header.freeHit") : null);
  }
  // Scored ball by ball so far, and the recording level has since gone below balls: the over key is refused too.
  return inningsFidelity(scoring) === "fine" ? t("pad.cricket.context.mode.fine.label") : null;
}

function board(view: PadHostView, seen: Read, t: TFn): PhoneInningsBoard {
  const { state, cfg, scoring, people, live, bpo } = seen;
  // Between innings the finished score stays until somebody is picked for the next one.
  const picked = [people.striker, people.nonStriker, people.bowler].some((id) => id !== "");
  const shown = scoring ?? (picked ? null : currentInnings(state));
  const between = scoring === null && shown !== null;
  const { runs = 0, wickets = 0, legalBalls = 0 } = shown ?? {};

  const main = state.innings ?? [];
  const which = state.superOver ? t("pad.cricket.context.superOver.label") : t("pad.cricket.phone.innings", { number: (shown === null ? main.length : main.indexOf(shown)) + 1 });
  const rate = runRate(runs, legalBalls, bpo);
  const target = live && !between ? chaseTarget(cfg, state) : null;
  const need = target === null ? 0 : target.value - runs;
  const lines = [rate === null ? which : `${which} · ${t("scorepad.skin.cricket.context.runRate")} ${rate.toFixed(1)}`];
  if (target !== null && need > 0) {
    const balls = shown?.ballsLimit == null ? null : shown.ballsLimit - legalBalls;
    const chase =
      balls === null ? t("pad.cricket.phone.needToWin", { runs: need }) : balls === 1 ? t("pad.cricket.phone.needOneBall", { runs: need }) : t("pad.cricket.phone.need", { runs: need, balls });
    // First, so it is what stays readable when the two lines are joined and cut.
    lines.unshift(target.isDls ? `${chase} · ${t("scorepad.skin.cricket.header.dlsPar")} ${target.value}` : chase);
  }

  return {
    kind: "innings",
    title: view.entrantNames[shown?.battingSide ?? people.battingSide] || t("scorepad.skin.cricket.scorebug.batting"),
    big: `${runs}/${wickets}`,
    bigNote: t("pad.cricket.phone.overs", { overs: oversText(legalBalls, bpo) }),
    lines,
    people: between ? [] : peopleIn(view, seen),
    strip: between || (live ? !seen.byBall : scoring?.fine == null) ? null : strip(view, seen, t),
    notice: notice(view, seen, t),
  };
}

/** Null before the start: there is no innings to show yet. */
export function cricketPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  if (resolvePhase(view) === "pre") return null;
  const seen = read(view);
  return {
    board: board(view, seen, t),
    rows: seen.byBall ? BALL_ROWS : seen.live ? OVER_ROWS : [LAST_ROW],
    undo: "key",
    question: null,
    result: null,
    extraActions: [],
    players: null,
  };
}
