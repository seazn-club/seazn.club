// Cricket on the phone pad (`SkinDefV3.phoneBoard`): what its board says and which of its tiles are keys. Plain data, no React.
// Every fact is one the skin already reads for the desktop pad, through the skin's own helpers, or a figure the engine already
// holds, in its fold or in its scorecard. This file only words them and puts them in place; it scores nothing.
import { resolveVoids } from "@seazn/engine/core";
import { cricketPadRules } from "@seazn/engine/pad";
import { deriveCricketScorecard, soEligibleBatters, type CricketCfg, type CricketScorecard } from "@seazn/engine/sports/cricket";
import { summaryHeadline } from "../../view-model";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneAction, PhoneBoardSpec, PhoneChip, PhoneFact, PhoneInningsBoard, PhoneKeyLook, PhonePerson, PhoneQuestion, PhoneRow } from "../phone/types";
import type { ContextSlot, PadHostView } from "../types";
import {
  asCfg,
  asState,
  BALL_EVENT_TYPES,
  ballEventType,
  ballsPerOverOf,
  BOWLER_CHANGE,
  bowlerBlockReason,
  bowlerChangeOpen,
  bowlerIsReadOnly,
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
const NO_SCORING_ROWS: readonly PhoneRow[] = [{ height: "action", keys: [{ control: "undo" }, { control: "more" }] }];
const OVER_ROWS: readonly PhoneRow[] = [row("run", "run", "overSummary"), ...NO_SCORING_ROWS];

/** Every ball in the score, in order. One the pad's own fold refuses is not, for as long as the server has not answered. */
const ballsOf = (view: PadHostView) => resolveVoids(view.foldedEvents ?? view.events).filter(({ type }) => BALL_EVENT_TYPES.has(type));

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
  runs?: { bat?: number; extras?: { kind?: string; runs?: number } };
  wicket?: unknown;
  boundary?: number;
}

/** Whether a ball counts in its over. A wide and a no-ball are bowled again. */
function isLegal(event: ReturnType<typeof ballsOf>[number]): boolean {
  const kind = (event.payload as Ball).runs?.extras?.kind;
  return kind !== "wide" && kind !== "noball";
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
    if (isLegal(balls[first - 1]!)) legal--;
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
 * The number on the strip, that of the over under way (once the match is over, of the one that ended it), and the balls of any
 * over of this innings. The innings is cut the way the engine counts it: a ball belongs to the over given by the balls before it that
 * count. So a wide is in the over under way, and once a ball is taken back the ones after it move up. The over written on a ball is
 * the one it was bowled in, which is another one from then on.
 */
function oversOf(view: PadHostView, { scoring, live, bpo }: Read) {
  const overs: ReturnType<typeof ballsOf>[] = [];
  let legal = 0;
  for (const ball of scoring === null ? [] : ballsOfInnings(view, scoring)) {
    (overs[Math.floor(legal / bpo)] ??= []).push(ball);
    if (isLegal(ball)) legal++;
  }
  return {
    now: live || overs.length === 0 ? nextOverNumber(scoring, bpo) : overs.length,
    chips: (over: number) => (overs[over - 1] ?? []).map((ball) => chipOf(ball, bpo)),
  };
}
type Overs = ReturnType<typeof oversOf>;

const overLabel = (over: number, t: TFn) => `${t("scorepad.skin.cricket.context.over")} ${over}`;

/** The engine's scorecard of a ledger. It folds the ledger once more, and a board is drawn far more often than a ball is bowled. */
const CARDS = new WeakMap<PadHostView["events"], { cfg: unknown; lineups: unknown; card: CricketScorecard | null }>();
function cardOf({ events, cfg, lineups }: PadHostView): CricketScorecard | null {
  if (lineups === undefined) return null;
  const known = CARDS.get(events);
  if (known?.cfg === cfg && known?.lineups === lineups) return known.card;
  let card: CricketScorecard | null = null;
  try {
    card = deriveCricketScorecard({ events, cfg: cfg as CricketCfg, lineups });
  } catch {
    // An entry the pad's own fold has refused as well. The pad says so; here there is no card until it is gone.
  }
  CARDS.set(events, { cfg, lineups, card });
  return card;
}

/**
 * What the board has room for on a tall screen: the over before this one, and three figures. The fold keeps none of them, so they
 * are read off the engine's scorecard of the same ledger. The score on the screen can be another ledger's, while an entry is
 * refused or on its way: then there is nothing here, and nothing before the first ball, between innings, once the match is over or
 * in an innings that is not scored ball by ball.
 */
function detail(view: PadHostView, seen: Read, { now, chips }: Overs, t: TFn): Pick<PhoneInningsBoard, "previous" | "facts"> {
  const nothing = { previous: null, facts: [] };
  const { scoring } = seen;
  if (!seen.byBall || scoring === null) return nothing;
  const card = cardOf(view);
  const innings = card?.innings.at(-1);
  if (card == null || card.live === null || innings === undefined) return nothing;
  const { runs, wickets, legalBalls } = innings.total;
  if (runs !== scoring.runs || wickets !== scoring.wickets || legalBalls !== scoring.legalBalls) return nothing;

  const { name } = linesOf(view, seen);
  const { partnership, lastWicket } = card.live;
  // The shares hold the longest labels of the four languages whole on a screen 320 wide: "Partnerschap" and "Laatste wicket".
  const facts: PhoneFact[] = [
    // Between a wicket and the next ball of a super over nobody has walked in, and there is no stand.
    ...(partnership === null ? [] : [{ label: t("pad.cricket.phone.partnership"), value: `${partnership.runs} (${partnership.balls})`, share: 7.5 }]),
    { label: t("pad.cricket.phone.lastWicket"), share: 8.2, ...(lastWicket === null ? { value: t("pad.cricket.phone.noWicket") } : { who: name(lastWicket.batter), value: lastWicket.scoreAt }) },
    ...(innings.extras === null ? [] : [{ label: t("pad.cricket.panel.extras"), value: String(innings.extras.total), share: 4.3 }]),
  ];

  const over = innings.overs.find(({ number }) => number === now - 1);
  if (over === undefined) return { previous: null, facts };
  // After a change in the middle of it, whoever finished it.
  const bowler = over.bowlers?.at(-1) ?? over.bowler;
  const previous = {
    label: bowler === null ? overLabel(over.number, t) : `${overLabel(over.number, t)}, ${name(bowler)}`,
    total: over.runs === 1 ? t("pad.cricket.ribbon.ball.run") : t("pad.cricket.ribbon.ball.runs", { runs: over.runs }),
    chips: chips(over.number),
  };
  return { previous, facts };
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

function peopleIn(view: PadHostView, seen: Read, t: TFn): PhonePerson[] {
  if (inningsFidelity(seen.scoring) === "coarse") return [];
  const { bowler } = seen.people;
  if (bowler === "") return batters(view, seen);
  const action = changeBowler(view, seen, t);
  return [...batters(view, seen), { ...linesOf(view, seen).bowler(bowler), quiet: true, ...(action === null ? {} : { action }) }];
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

/** Who may be picked for a slot now, by the desktop strip (`buildContext`). */
function freeFor(slots: readonly ContextSlot[], id: string): string[] {
  const slot = slots.find((s) => s.id === id);
  return (slot?.candidates ?? []).filter((person) => slot?.blocked?.[person] === undefined);
}

/** The innings a question is asked in, for its id. */
const inningsId = ({ state, scoring, people }: Read) => `${state.superOver ? "so" : "in"}${(state.superOver?.innings ?? state.innings ?? []).length + (scoring === null ? 1 : 0)}-${people.battingSide}`;

function bowlerQuestion(seen: Read, t: TFn): PhoneQuestion {
  const done = nextOverNumber(seen.scoring, seen.bpo) - 1;
  const title = done === 0 ? t("pad.cricket.phone.question.firstBowler", { innings: inningsName(seen.state, seen.scoring, t) }) : t("pad.cricket.phone.question.bowler", { over: done });
  return { id: `${inningsId(seen)}-bowler-${done}`, title, slots: ["bowler"], preselect: {} };
}

/**
 * The button beside the bowler. Until he has bowled in this over he is only this pad's pick, so it asks for him again; from his
 * first ball on it is the change the engine records (MCC Law 17.8), exactly while More offers it, which is never in a super over.
 * Null when nobody else may bowl.
 */
function changeBowler(view: PadHostView, seen: Read, t: TFn): PhoneAction | null {
  const { state, cfg, scoring, people, byBall } = seen;
  if (!byBall) return null;
  const words = { label: t("pad.cricket.phone.change"), name: t("pad.cricket.phone.changeBowler", { name: linesOf(view, seen).name(people.bowler) }) };
  if (bowlerChangeOpen(state, cfg)) return { ...words, open: { event: BOWLER_CHANGE } };
  if (bowlerIsReadOnly(scoring) || !freeFor(buildContext(view, t)?.slots ?? [], "bowler").some((id) => id !== people.bowler)) return null;
  return { ...words, open: { question: bowlerQuestion(seen, t) } };
}

/**
 * Who is needed before the next ball: the openers of an innings, who walks in after a super over's wicket, the bowler of each
 * over. Who may be picked, and why somebody may not, is the desktop strip's (`buildContext`). With nobody left who may be picked it asks nothing, and the
 * board's notice says why play has stopped.
 */
function question(view: PadHostView, seen: Read, t: TFn): PhoneQuestion | null {
  const { state, cfg, scoring, people, empty, byBall } = seen;
  if (!byBall || view.sheetOpen === true) return null;
  const slots = buildContext(view, t)?.slots ?? [];
  const ends = [
    ["striker", people.striker],
    ["nonStriker", people.nonStriker],
  ] as const;

  if (people.striker === "" || people.nonStriker === "") {
    if (scoring !== null) {
      if (empty === null || empty.free.length === 0) return null;
      const { slot, named } = empty;
      return { id: `${inningsId(seen)}-next-${scoring.wickets ?? 0}-${slot}`, title: t("pad.cricket.sheet.wicket.incoming.title"), slots: [slot], preselect: Object.fromEntries(named.map((id) => [slot, id])) };
    }
    const preselect: Record<string, string> = {};
    for (const [slot, id] of ends) if (id !== "") preselect[slot] = id;
    for (const [slot, id] of ends) {
      if (id !== "") continue;
      const opener = freeFor(slots, slot).find((person) => !Object.values(preselect).includes(person));
      if (opener === undefined) return null;
      preselect[slot] = opener;
    }
    const side = view.entrantNames[people.battingSide] || t("scorepad.skin.cricket.scorebug.batting");
    return { id: `${inningsId(seen)}-openers`, title: t("pad.cricket.phone.question.openers", { innings: inningsName(state, scoring, t), side }), slots: ends.map(([slot]) => slot), preselect };
  }

  return bowlerBlockReason(state, people, cfg) === null || freeFor(slots, "bowler").length === 0 ? null : bowlerQuestion(seen, t);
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
  const said = [outcomeLine(view, state, t), cricketHasNoInnings(view.state) ? null : summaryHeadline(view.summary)].filter((line) => line !== null);
  return said.length === 0 ? null : said.join("\n");
}

/** Why no ball can be recorded, in the words of the desktop's context strip; else a free hit due. */
function notice(view: PadHostView, { state, scoring, live, byBall }: Read, t: TFn): string | null {
  if (!live) return null;
  // The engine takes a super over ball by ball only.
  if (!byBall && state.phase === "super_over") return t("pad.cricket.context.superOver.message");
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
  const overs = oversOf(view, seen);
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
    people: between ? [] : peopleIn(view, seen, t),
    strip: between || (live ? !seen.byBall : scoring?.fine == null) ? null : { label: overLabel(overs.now, t), chips: overs.chips(overs.now) },
    ...detail(view, seen, overs, t),
    notice: notice(view, seen, t),
  };
}

/** Null before the start: there is no innings to show yet. */
export function cricketPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  if (resolvePhase(view) === "pre") return null;
  const seen = read(view);
  return {
    board: board(view, seen, t),
    rows: seen.byBall ? BALL_ROWS : !seen.live ? [] : seen.state.phase === "super_over" ? NO_SCORING_ROWS : OVER_ROWS,
    undo: "key",
    question: question(view, seen, t),
    ...(seen.empty === null ? {} : { candidates: { [seen.empty.slot]: seen.empty.free } }),
    ...(seen.picks === view.contextOverrides ? {} : { waiting: buildTiles({ ...view, contextOverrides: seen.picks }, t).flatMap(({ id, disabled }) => (disabled === true ? [id] : [])) }),
    result: result(view, seen, t),
    extraActions: swapStrike(view, seen, t),
    players: players(view, seen, t),
  };
}
