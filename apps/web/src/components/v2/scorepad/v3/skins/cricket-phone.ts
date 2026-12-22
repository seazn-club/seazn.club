// Cricket on the phone pad (`SkinDefV3.phoneBoard`): what its board says and which of its tiles are keys. Plain data, no React.
// Every fact is one the skin already reads for the desktop pad, through the skin's own helpers, or a figure the fold already
// holds. This file only words them and puts them in place; it scores nothing.
import { resolveVoids } from "@seazn/engine/core";
import { cricketPadRules } from "@seazn/engine/pad";
import { soEligibleBatters } from "@seazn/engine/sports/cricket";
import { outcomeText } from "@/lib/outcome-text";
import { summaryHeadline } from "../../view-model";
import type { PhoneBoardSpec, PhoneChip, PhoneInningsBoard, PhoneKeyLook, PhonePerson, PhoneQuestion, PhoneRow } from "../phone/types";
import type { ContextSlot, PadHostView } from "../types";
import {
  asCfg,
  asState,
  BALL_EVENT_TYPES,
  ballEventType,
  ballsPerOverOf,
  bowlerBlockReason,
  buildContext,
  buildTiles,
  chaseTarget,
  cricketHasNoInnings,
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
  swapCandidates,
  type TFn,
} from "./cricket";

const row = (height: PhoneRow["height"], look: PhoneKeyLook, ...tiles: string[]): PhoneRow => ({ height, keys: tiles.map((tile) => ({ tile, look })) });

const BALL_ROWS: readonly PhoneRow[] = [
  row("run", "run", "run0", "run1", "run2"),
  { height: "run", keys: [{ tile: "run3", look: "run" }, { tile: "run4", look: "boundary" }, { tile: "run6", look: "boundary" }] },
  row("extra", "extra", "wide", "extra-noball", "extra-bye", "extra-legbye"),
  { height: "action", keys: [{ tile: "wicket", look: "out" }, { control: "undo" }, { control: "more" }] },
];
const OVER_ROWS: readonly PhoneRow[] = [row("run", "run", "overSummary"), { height: "action", keys: [{ control: "undo" }, { control: "more" }] }];

/** Every ball that counts, in order. */
const ballsOf = (view: PadHostView) => resolveVoids(view.events).filter(({ type }) => BALL_EVENT_TYPES.has(type));

/**
 * The end a wicket in a super over has left empty, and who may walk in there. Only a super over has one: in an innings the fold
 * puts the wicket's own `incoming` in, and here the engine leaves that answer unread. It is `named`, and first of the `free`, so
 * his mark is in sight. The engine turns away anyone out in this super over or in an earlier one.
 */
function emptyEnd(view: PadHostView, state: ReturnType<typeof asState>, scoring: ReturnType<typeof scoringInnings>) {
  const fine = scoring?.fine;
  const battingSide = scoring?.battingSide;
  if (state.phase !== "super_over" || !fine || battingSide === undefined) return null;
  const crease = [fine.striker, fine.nonStriker].filter((id): id is string => typeof id === "string");
  if (crease.length !== 1) return null;
  const eligible = soEligibleBatters(state.orders?.[battingSide] ?? [], fine.dismissed ?? [], state.superOver?.dismissed?.[battingSide] ?? [], crease);
  const answer = (ballsOf(view).at(-1)?.payload as { wicket?: { incoming?: string } } | undefined)?.wicket?.incoming;
  const named = eligible.filter((id) => id === answer);
  return { slot: typeof fine.striker === "string" ? ("nonStriker" as const) : ("striker" as const), named, free: [...named, ...eligible.filter((id) => id !== answer)] };
}

/** Everything the board and the rows both need to know, read once. */
function read(view: PadHostView) {
  const state = asState(view.state);
  const cfg = asCfg(view.cfg);
  const scoring = scoringInnings(state, cfg);
  const empty = emptyEnd(view, state, scoring);
  // Today's pad puts the next in the order in. Here nobody is in until the scorer says who: `""` is the skin's own word for that.
  const unanswered = empty !== null && !empty.free.includes(view.contextOverrides[empty.slot] ?? "");
  const picks = unanswered ? { ...view.contextOverrides, [empty.slot]: "" } : view.contextOverrides;
  const people = resolvePeople(state, picks, cfg);
  const live = resolvePhase(view) === "live";
  // A ball names two batters and a bowler, so a side with nobody entered is scored over by over.
  const canName = (state.orders?.[people.battingSide] ?? []).length > 1 && (state.orders?.[people.bowlingSide] ?? []).length > 0;
  const byBall = live && view.band >= cricketPadRules.eventBands[ballEventType(state)]! && inningsFidelity(scoring) !== "coarse" && canName;
  return { state, cfg, scoring, people, picks, empty, live, byBall, bpo: ballsPerOverOf(view.cfg) };
}
type Read = ReturnType<typeof read>;

function toneOf(text: string, boundary: boolean): PhoneChip["tone"] {
  if (text === "W") return "wicket";
  if (text === "•") return "dot";
  if (/^\D/.test(text)) return "extra";
  return boundary ? "boundary" : "run";
}

/** What the strip reads of a ball. */
interface Ball {
  over?: number;
  runs?: { bat?: number; extras?: { kind?: string; runs?: number } };
  wicket?: unknown;
  boundary?: number;
}

/**
 * The balls of one innings: the last ones of the match that add up to its legal balls and its runs. Every ball adds to one of the
 * two (a wide and a no-ball are a run at least), so the count is used up exactly at the first ball of the innings. The side
 * and the ball's number cannot say where that is: the side that ends an innings may open the next (a super over, a follow-on),
 * and both balls may be numbered the first of the first over.
 */
function ballsOfInnings(view: PadHostView, { legalBalls = 0, runs = 0 }: NonNullable<Read["scoring"]>) {
  const balls = ballsOf(view);
  let first = balls.length;
  for (let [legal, scored] = [legalBalls, runs]; first > 0 && (legal > 0 || scored > 0); first--) {
    const { bat = 0, extras } = (balls[first - 1]!.payload as Ball).runs ?? {};
    if (extras?.kind !== "wide" && extras?.kind !== "noball") legal--;
    scored -= bat + (extras?.runs ?? 0);
  }
  return balls.slice(first);
}

/** One ball in the strip: the skin's symbol (`overDots`), with the runs of a penalty, which the desktop's strip draws as a dot. */
function chipOf(event: ReturnType<typeof ballsOf>[number], bpo: number): PhoneChip {
  const { runs, wicket, boundary } = event.payload as Ball;
  const penalty = runs?.extras?.kind === "penalty" && wicket === undefined;
  const text = penalty ? `p${runs.extras!.runs}` : (overDots([event], bpo)[0] ?? "•");
  return { text: text === "•" ? "·" : text, tone: toneOf(text, boundary !== undefined) };
}

/**
 * The balls of the over under way; once the match is over, of the one that ended it. Which balls belong to the over is read from
 * the balls themselves, with the taken back ones out, so an over that opens with a wide shows it.
 */
function strip(view: PadHostView, { scoring, live, bpo }: Read, t: TFn): PhoneInningsBoard["strip"] {
  const balls = scoring === null ? [] : ballsOfInnings(view, scoring);
  const overOf = (ball: (typeof balls)[number]) => ((ball.payload as Ball).over ?? 0) + 1;
  const lastBall = balls.at(-1);
  const over = live || lastBall === undefined ? nextOverNumber(scoring, bpo) : overOf(lastBall);
  return { label: `${t("scorepad.skin.cricket.context.over")} ${over}`, chips: balls.filter((ball) => overOf(ball) === over).map((ball) => chipOf(ball, bpo)) };
}

/** One person's line in the innings under way, as a batter and as a bowler. */
function linesOf(view: PadHostView, { scoring, bpo }: Read) {
  const fine = scoring?.fine;
  const name = (id: string) => view.personNames[id] ?? id;
  return {
    name,
    batter: (id: string): PhonePerson => ({ id, name: name(id), figures: `${fine?.batterRuns?.[id] ?? 0} (${fine?.batterBalls?.[id] ?? 0})` }),
    bowler: (id: string): PhonePerson => ({ id, name: name(id), figures: `${oversText(fine?.bowlerBalls?.[id] ?? 0, bpo)}-${fine?.bowlerRuns?.[id] ?? 0}-${fine?.bowlerWickets?.[id] ?? 0}` }),
  };
}

/** The two batters, the one on strike marked. An end nobody is picked for has no row. */
function batters(view: PadHostView, seen: Read): PhonePerson[] {
  const { batter } = linesOf(view, seen);
  const { striker, nonStriker } = seen.people;
  return [...(striker === "" ? [] : [{ ...batter(striker), mark: "on" as const }]), ...(nonStriker === "" ? [] : [batter(nonStriker)])];
}

function peopleIn(view: PadHostView, seen: Read): PhonePerson[] {
  if (inningsFidelity(seen.scoring) === "coarse") return [];
  const { bowler } = seen.people;
  return [...batters(view, seen), ...(bowler === "" ? [] : [{ ...linesOf(view, seen).bowler(bowler), quiet: true as const }])];
}

/** The Players sheet: both sides of the innings under way, read from the fold. An empty group is left out. */
function players(view: PadHostView, seen: Read, t: TFn): PhoneBoardSpec["players"] {
  if (!seen.byBall) return null;
  const { state, scoring, people } = seen;
  const { name, batter, bowler } = linesOf(view, seen);
  const fine = scoring?.fine;
  const order = state.orders?.[people.battingSide] ?? [];
  const atCrease = batters(view, seen);
  // Out in this innings, or in an earlier super over, which ends his part in every one after it.
  const isOut = (id: string) => fine?.dismissed?.includes(id) === true || (state.superOver?.dismissed?.[people.battingSide] ?? []).includes(id);
  const isRetired = (id: string) => fine?.retiredNotOut?.includes(id) === true;
  const waiting = order.filter((id) => !atCrease.some((person) => person.id === id));
  const groups = [
    {
      heading: t("kind.batting"),
      people: [...atCrease, ...waiting.filter((id) => isRetired(id) && !isOut(id)).map((id) => ({ ...batter(id), figures: `${t("wicket.retired")} · ${batter(id).figures}` }))],
    },
    { heading: t("pad.cricket.sheet.retire.reason.out"), people: waiting.filter(isOut).map(batter) },
    { heading: t("pad.cricket.phone.yetToBat"), people: waiting.filter((id) => !isOut(id) && !isRetired(id)).map((id): PhonePerson => ({ id, name: name(id), figures: "" })) },
    {
      heading: t("kind.bowling"),
      people: (state.orders?.[people.bowlingSide] ?? []).filter((id) => id === people.bowler || fine?.bowlerBalls?.[id] !== undefined || fine?.bowlerRuns?.[id] !== undefined).map(bowler),
    },
  ];
  return groups.filter((group) => group.people.length > 0);
}

/** "Innings 2" or "Super over", of the innings `shown`; of the one to come for null. Two innings make a super over, and from the
 *  second one on they are numbered: a level one is followed by another, and nothing else would say so. */
function inningsName(state: Read["state"], shown: Read["scoring"], t: TFn): string {
  const list = state.superOver ? (state.superOver.innings ?? []) : (state.innings ?? []);
  const at = shown === null ? list.length : list.indexOf(shown);
  if (!state.superOver) return t("pad.cricket.phone.innings", { number: at + 1 });
  const number = Math.floor(at / 2) + 1;
  return number > 1 ? t("pad.cricket.phone.superOver", { number }) : t("pad.cricket.context.superOver.label");
}

/**
 * Who is needed before the next ball: the openers of an innings, who walks in after a super over's wicket, the bowler of each
 * over. Who may be picked, and why somebody may not, is the desktop strip's (`buildContext`). With nobody left who may be picked it asks nothing, and the
 * board's notice says why play has stopped.
 */
function question(view: PadHostView, seen: Read, t: TFn): PhoneQuestion | null {
  const { state, cfg, scoring, people, empty, byBall, bpo } = seen;
  if (!byBall || view.sheetOpen === true) return null;
  const slots = buildContext(view, t)?.slots ?? [];
  const free = (id: string) => {
    const slot = slots.find((s): s is ContextSlot & { candidates: string[] } => s.id === id && s.candidates !== undefined);
    return (slot?.candidates ?? []).filter((person) => slot?.blocked?.[person] === undefined);
  };
  const innings = inningsName(state, scoring, t);
  const inningsId = `${state.superOver ? "so" : "in"}${(state.superOver?.innings ?? state.innings ?? []).length + (scoring === null ? 1 : 0)}-${people.battingSide}`;
  const ends = [
    ["striker", people.striker],
    ["nonStriker", people.nonStriker],
  ] as const;

  if (people.striker === "" || people.nonStriker === "") {
    if (scoring !== null) {
      if (empty === null || empty.free.length === 0) return null;
      const { slot, named } = empty;
      return { id: `${inningsId}-next-${scoring.wickets ?? 0}-${slot}`, title: t("pad.cricket.sheet.wicket.incoming.title"), slots: [slot], preselect: Object.fromEntries(named.map((id) => [slot, id])) };
    }
    const preselect: Record<string, string> = {};
    for (const [slot, id] of ends) if (id !== "") preselect[slot] = id;
    for (const [slot, id] of ends) {
      if (id !== "") continue;
      const opener = free(slot).find((person) => !Object.values(preselect).includes(person));
      if (opener === undefined) return null;
      preselect[slot] = opener;
    }
    const side = view.entrantNames[people.battingSide] || t("scorepad.skin.cricket.scorebug.batting");
    return { id: `${inningsId}-openers`, title: t("pad.cricket.phone.question.openers", { innings, side }), slots: ends.map(([slot]) => slot), preselect };
  }

  if (bowlerBlockReason(state, people, cfg) === null || free("bowler").length === 0) return null;
  const done = nextOverNumber(scoring, bpo) - 1;
  const title = done === 0 ? t("pad.cricket.phone.question.firstBowler", { innings }) : t("pad.cricket.phone.question.bowler", { over: done });
  return { id: `${inningsId}-bowler-${done}`, title, slots: ["bowler"], preselect: {} };
}

/** Today's hand swap of the two ends (the strip's striker chip), as a row of its own. Tapped again it swaps them back. */
function swapStrike(view: PadHostView, { state, scoring, byBall }: Read, t: TFn): PhoneBoardSpec["extraActions"] {
  if (!byBall || (swapCandidates(scoring, "striker", state.phase) ?? []).length === 0) return [];
  const personId = buildContext(view, t)?.slots.find(({ id }) => id === "striker")?.candidates?.[0];
  return personId === undefined ? [] : [{ id: "swapStrike", label: t("pad.cricket.phone.swapStrike"), select: { slotId: "striker", personId } }];
}

/** Who won, in the words of the fixture list, and both scores on a line of their own. With no innings played there is no score:
 *  the engine's headline is then only dashes. */
function result(view: PadHostView, { state }: Read, t: TFn): string | null {
  if (resolvePhase(view) !== "post") return null;
  const names: Record<string, string> = {};
  for (const side of ["home", "away"] as const) {
    const [id, name] = [state.entrants?.[side], view.entrantNames[side]];
    if (id !== undefined && name !== undefined) names[id] = name;
  }
  const said = [outcomeText(t, state.outcome, names, view.stageKind), cricketHasNoInnings(view.state) ? null : summaryHeadline(view.summary)].filter((line) => line !== null);
  return said.length === 0 ? null : said.join("\n");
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
  // Between innings the finished score stays until somebody is picked for the next one. Scored over by over nobody is, so the
  // next one is on the board at once.
  const picked = [people.striker, people.nonStriker, people.bowler].some((id) => id !== "");
  const shown = scoring ?? (picked || (live && !seen.byBall) ? null : currentInnings(state));
  const between = scoring === null && shown !== null;
  const { runs = 0, wickets = 0, legalBalls = 0 } = shown ?? {};

  const which = inningsName(state, shown, t);
  const rate = runRate(runs, legalBalls, bpo);
  // An innings with no ball in it is not in the fold yet: the target is what the skin's own rule gives once it is, at 0 for 0.
  const chasing = shown === null && !state.superOver ? { ...state, innings: [...(state.innings ?? []), { battingSide: people.battingSide, runs: 0 }] } : state;
  const target = live && !between ? chaseTarget(cfg, chasing) : null;
  const limit = shown === null ? (state.superOver ? bpo : state.quota) : shown.ballsLimit;
  const need = target === null ? 0 : target.value - runs;
  let joined: string | undefined;
  const lines = [rate === null ? which : `${which} · ${t("scorepad.skin.cricket.context.runRate")} ${rate.toFixed(1)}`];
  if (target !== null && need > 0) {
    const balls = limit == null ? null : limit - legalBalls;
    const chase =
      balls === null ? t("pad.cricket.phone.needToWin", { runs: need }) : balls === 1 ? t("pad.cricket.phone.needOneBall", { runs: need }) : t("pad.cricket.phone.need", { runs: need, balls });
    // In one line there is no room for the run rate on a narrow screen, nor for the innings beside a DLS par. That one is always
    // the second: the engine revises only matches of one innings a side.
    const first = target.isDls ? `${chase} · ${t("scorepad.skin.cricket.header.dlsPar")} ${target.value}` : chase;
    joined = target.isDls ? first : `${first} · ${which}`;
    lines.unshift(first);
  }

  return {
    kind: "innings",
    title: view.entrantNames[shown?.battingSide ?? people.battingSide] || t("scorepad.skin.cricket.scorebug.batting"),
    big: `${runs}/${wickets}`,
    bigNote: t("pad.cricket.phone.overs", { overs: oversText(legalBalls, bpo) }),
    lines,
    ...(joined === undefined ? {} : { joined }),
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
    rows: seen.byBall ? BALL_ROWS : seen.live ? OVER_ROWS : [],
    undo: "key",
    question: question(view, seen, t),
    ...(seen.empty === null ? {} : { candidates: { [seen.empty.slot]: seen.empty.free } }),
    ...(seen.picks === view.contextOverrides ? {} : { waiting: buildTiles({ ...view, contextOverrides: seen.picks }, t).flatMap(({ id, disabled }) => (disabled === true ? [id] : [])) }),
    result: result(view, seen, t),
    extraActions: swapStrike(view, seen, t),
    players: players(view, seen, t),
  };
}
