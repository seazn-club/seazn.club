// Football on the phone pad (`SkinDefV3.phoneBoard`): the clock, a column for each team, and the key that ends the period. Plain data, no React.
// Which periods there are, which whistle is next, who may be booked and whether a substitution is left are the skin's own answers, and through them
// the engine's. This file only words them and puts them in place; it scores nothing.
import { compareGameTime } from "@seazn/engine/core";
import { footballPadRules } from "@seazn/engine/pad";
import { football as footballModule, footballNextKicker, shootoutTally } from "@seazn/engine/sports/football";
import { knownEvents } from "@/lib/ladder/reported-score";
import type { MessageKey } from "@/lib/messages";
import { gameTimeOf, type GameTimeStamp } from "../clock";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard, PhoneClockFace, PhoneColumn, PhoneFollowUp, PhoneFollowUpRow, PhoneKickMark, PhoneKickRow, PhoneKicksBoard, PhoneMark, PhoneQuestion } from "../phone/types";
import { byShirt, numberedName, shirtNumbersOf, type ShirtNumbers } from "../shirt-numbers";
import type { CandidateMeta, ContextSlot, GuidedSheetSpec, GuidedSheetStep, PadHostView, SwapSlot } from "../types";
import {
  asState,
  buildFootballClock,
  buildRetirementSlots,
  buildSwap,
  CARD_TONES,
  cardPool,
  cardSheetKey,
  entrantOf,
  footballCandidateMeta,
  inPlay,
  kickSheetKey,
  legalPeriodMarkers,
  nameOf,
  penaltySheet,
  periodEndSheet,
  phaseAllows,
  phaseLabel,
  readPhase,
  resolvePhase,
  SIDE_LABEL,
  SIDES,
  squadOf,
  swapSlotId,
  vocabKey,
  vocabText,
  withinBand,
  type CardColor,
  type FootballStateShape,
  type Side,
  type TFn,
} from "./football";
import { clockPeriodsOf, matchClock, matchMinute } from "./football-match-time";
import { matchTimeCfgOf } from "./football-match-time-cfg";
import { subCapsOf } from "./football-subs";
import { ownGoalPayload } from "./own-goal";

/** The cards a referee shows. */
const SHOWN = ["yellow", "red"] as const;
type Shown = (typeof SHOWN)[number];
type Entry = PadHostView["events"][number];

/** What was recorded and not taken back, with what is still held on this pad. */
function standingEntries({ foldedEvents, events }: PadHostView): Entry[] {
  const all = foldedEvents ?? events;
  const takenBack = new Set(all.map(({ voids }) => voids));
  return all.filter(({ id, type }) => type !== "core.void" && !takenBack.has(id));
}

/**
 * The whistle that the match is still in the break of. The engine has no break: a whistle opens the next period at once. So the break lasts until
 * the clock of that period is started or a goal is scored in it, whichever is first, and nothing else ends it.
 *
 * Their own time says which period they are of, wherever they stand. One of the next period can stand before the whistle, when the whistle was taken
 * back and given again. One of the period that ended can stand after it, when another device saved it late. An entry without a time is of the period it
 * was recorded in.
 */
function breakAfter(entries: readonly Entry[], phase: string): string | null {
  const whistle = entries.findLastIndex(({ type }) => type === "football.period");
  if (whistle === -1) return null;
  const playedOn = entries.some(({ type, payload }, i) => {
    const { at, running } = payload as { at?: unknown; running?: unknown };
    return (type === "football.goal" || (type === "football.clock" && running === true)) && (gameTimeOf(at)?.period ?? (i > whistle ? phase : null)) === phase;
  });
  return playedOn ? null : ((entries[whistle]!.payload as { phase?: string }).phase ?? null);
}

/** Where the clock stood when play ended. Without a time in the last period: where that period began, as the clock over it read all along. `timed`: there is one. */
function stoppedAt(state: FootballStateShape, periods: readonly string[]): { at: GameTimeStamp; timed: boolean } {
  const last = state.periods?.at(-1)?.phase ?? periods[0]!;
  return state.asOf?.period === last ? { at: state.asOf, timed: true } : { at: { period: last, elapsed: 0 }, timed: false };
}

function clockFace(view: PadHostView, state: FootballStateShape, entries: readonly Entry[], t: TFn): PhoneClockFace {
  const phase = readPhase(state);
  const cfg = matchTimeCfgOf(view.cfg);
  const face = (elapsed: number) => matchClock({ period: phase, elapsed }, cfg);
  const atFloor = (elapsed: number) => t("pad.phone.clock.atFloor", { minute: matchMinute({ period: phase, elapsed }, cfg) });
  const period = phaseLabel(phase, view.cfg, t);
  // Over, or in the kicks: nothing is played on the clock.
  if (!inPlay(phase)) {
    const { at, timed } = stoppedAt(state, clockPeriodsOf(cfg));
    // A player's report and no time since: the whistles were made up to carry the score, so there is no time to show.
    const shown = view.reportedSpan?.stands === true && !timed ? "–" : matchClock(at, cfg);
    return { face, atFloor, shown, words: period, started: false, button: null };
  }

  const marker = breakAfter(entries, phase);
  const started = marker === null && view.clockAt !== undefined;
  // A whistle was taken back and an entry after it was not: the engine takes no time here, and the key under these words is off until it is gone.
  const noClock = buildFootballClock(view) === null;
  // The last whistle before extra time is "end of the match" in three languages: right on its key, and wrong over the Start of what comes next.
  const pause = marker === "FT" ? t("pad.football.phone.normalTimeOver") : vocabText("phase", marker, t);
  return {
    face,
    atFloor,
    shown: marker === null ? null : face(view.clockAt?.elapsed ?? 0),
    words: noClock ? t("pad.phone.clock.noClock") : (pause ?? period),
    started,
    button: { stopped: t(started ? "pad.phone.clock.resume" : "scorepad.clock.start"), running: t("scorepad.clock.pause") },
  };
}

/** How many cards of each colour, then who is in the sin bin. A second yellow counts as the red it is; the yellow before it stays one. */
function marksOf(view: PadHostView, state: FootballStateShape, side: Side, t: TFn): PhoneMark[] {
  const cards = (state.cards ?? []).filter((card) => card.side === side);
  const counted = SHOWN.flatMap((colour): PhoneMark[] => {
    const look = CARD_TONES[colour].at(-1) as "caution" | "dismissal";
    const count = cards.filter(({ color }) => CARD_TONES[color as CardColor].at(-1) === look).length;
    return count === 0 ? [] : [{ look, text: String(count), says: `${vocabText("color", colour, t)}, ${count}` }];
  });

  const shirts = shirtNumbersOf(view.squads);
  const periods = clockPeriodsOf(matchTimeCfgOf(view.cfg));
  const binned = (state.squads?.[side]?.sinBin ?? []).map(({ person, expiresAt }): PhoneMark => {
    const bin = t("pad.football.panel.sinbin");
    const name = person === undefined ? null : nameOf(view, person, t);
    const shirt = person === undefined ? undefined : shirts[person];
    // The engine lets him back at the next entry with a time, so his place stays until then.
    const over = expiresAt !== undefined && view.clockAt !== undefined && compareGameTime(expiresAt, view.clockAt, [...periods, expiresAt.period]) <= 0;
    const served = over ? [t("pad.football.phone.binOver")] : [];
    return {
      look: "plain",
      text: [shirt === undefined ? (name ?? bin) : `#${shirt}`, ...served].join(" · "),
      says: [bin, ...(name === null ? [] : [numberedName(name, person!, shirts)]), ...served].join(", "),
    };
  });
  return [...counted, ...binned];
}

const teamOf = (view: PadHostView, side: Side, t: TFn): string => view.entrantNames[side] || t(SIDE_LABEL[side]);

/** The answer that leaves the offence out. */
const NO_REASON = "none";
const offenceStep = (when?: (answers: Readonly<Record<string, string>>) => boolean): GuidedSheetStep => ({
  id: "reason",
  when,
  kind: "choice",
  title: "pad.football.sheet.card.reason.title",
  options: [{ id: NO_REASON, label: "pad.phone.ask.noReason" }, ...footballPadRules.cardReasons.map((reason) => ({ id: reason, label: vocabKey("reason", reason) ?? reason }))],
});
const offenceOf = (reason: string | undefined) => (reason === undefined || reason === NO_REASON ? {} : { reason });

/** A sheet as the phone draws it: its people by shirt number, and its entry with the time of the press that opened it. */
const forPhone = ({ buildPayload, steps, ...sheet }: GuidedSheetSpec, at: GameTimeStamp | undefined, shirts: ShirtNumbers): GuidedSheetSpec => ({
  ...sheet,
  steps: steps.map((step) => {
    if (step.kind !== "person") return step;
    const { candidates, groups } = step;
    return { ...step, candidates: candidates && byShirt(candidates, shirts), groups: groups?.map(({ ids, ...group }) => ({ ...group, ids: byShirt(ids, shirts) })) };
  }),
  buildPayload: (answers) => ({ ...buildPayload(answers), ...(at === undefined ? {} : { at }) }),
});

const sheetKey = (side: Side, colour: Shown): string => `card:${side}:${colour}`;
const cardKey = (side: Side, colour: Shown): Pick<PhoneBoardKey, "press" | "covers"> => ({ press: { sheet: sheetKey(side, colour) }, covers: [cardSheetKey(side), "football.card"] });

/**
 * Who the card is for, and what it was for where there is no name: the team gave no line-up, or nobody knows. A named card is asked that after it is
 * recorded (`offenceQuestion`). *Don't know* is for a number nobody saw and for a coach, who is not in the list: that entry has no name, and a yellow
 * without one is nobody's second.
 */
function cardSheet(view: PadHostView, state: FootballStateShape, side: Side, colour: Shown, t: TFn): GuidedSheetSpec {
  // A red's people are everybody who is still in the match.
  const { pitch, bench, sinBin, noLineup } = cardPool(state, side, "red");
  const onYellow = cardPool(state, side, "second_yellow");
  const second = new Set(colour === "yellow" ? [...onYellow.pitch, ...onYellow.bench, ...onYellow.sinBin] : []);
  const meta: Record<string, CandidateMeta> = { ...footballCandidateMeta(view.squads, side, t) };
  for (const id of second) meta[id] = { ...meta[id], tag: t("pad.football.phone.secondYellow") };
  const title = "pad.hockey.dock.suspension.title";
  const who: GuidedSheetStep = {
    id: "person",
    kind: "person",
    title,
    pool: "all",
    side,
    groups: [{ ids: pitch }, { heading: t("pad.phone.bench"), ids: bench }, { heading: t("pad.football.panel.sinbin"), ids: sinBin }],
    candidateMeta: meta,
    optional: true,
    noneLabel: "pad.phone.ask.dontKnow",
  };
  // Everybody was sent off. It says so, and there is nothing to tap.
  const nobody: GuidedSheetStep = { id: "nobody", kind: "choice", title, options: [], hintKey: "pad.football.context.card.blocked.nobodyOnPitch" };
  return {
    event: "football.card",
    steps: noLineup ? [offenceStep()] : pitch.length + bench.length + sinBin.length === 0 ? [nobody] : [who, offenceStep(({ person }) => person === "")],
    buildPayload: ({ person, reason }) => ({
      by: entrantOf(state, side),
      color: person !== undefined && second.has(person) ? "second_yellow" : colour,
      ...(person ? { person } : {}),
      ...offenceOf(reason),
    }),
  };
}

/** Both cards of both teams, by the key that opens each. */
function cardSheets(view: PadHostView, state: FootballStateShape, at: GameTimeStamp | undefined, t: TFn): Record<string, GuidedSheetSpec> {
  const shirts = shirtNumbersOf(view.squads);
  return Object.fromEntries(SIDES.flatMap((side) => SHOWN.map((colour) => [sheetKey(side, colour), forPhone(cardSheet(view, state, side, colour, t), at, shirts)])));
}

/** The engine has these in every match, also where the rules have no sin bin. */
const SIN_BIN = ["football.sinbin.start", "football.sinbin.end"];

/** Whether the engine takes this entry now, at this level of detail. */
const isOffered = (view: PadHostView, phase: string) => (type: string) => phaseAllows(type, phase, view.cfg) && withinBand(type, view.band);

/**
 * More's rows, in the capture app's order, and the sheets they open. A row that could not be used is not among them: no sin bin in a match without one,
 * and nobody to send there or to call injured on an empty pitch. Whoever is in the bin has a way back, whatever the match's rules say.
 */
function moreOf(view: PadHostView, state: FootballStateShape, t: TFn): { rows: PhoneBoardKey[]; sheets: Record<string, GuidedSheetSpec> } {
  const phase = readPhase(state);
  const offered = isOffered(view, phase);
  const cfg = matchTimeCfgOf(view.cfg);
  const shirts = shirtNumbersOf(view.squads);
  const rows: PhoneBoardKey[] = [];
  const sheets: Record<string, GuidedSheetSpec> = {};
  const add = (kind: string, side: Side, what: string, rest: Pick<PhoneBoardKey, "press" | "covers">, who?: string) => {
    const team = teamOf(view, side, t);
    const says = t("pad.phone.forTeam", { what: who === undefined ? what : `${what}, ${who}`, team });
    rows.push({ id: `${kind}-${side}`, label: what, note: who ?? team, says, ...rest });
  };
  const ask = (kind: string, side: Side, what: string, sheet: GuidedSheetSpec, covers: string[]) => {
    sheets[`${kind}:${side}`] = sheet;
    add(kind, side, what, { press: { sheet: `${kind}:${side}` }, covers });
  };
  const fromPitch = (side: Side, title: MessageKey, id: string): GuidedSheetStep => ({
    id,
    kind: "person",
    title,
    pool: "onfield",
    side,
    candidates: squadOf(state, side).onPitch,
    candidateMeta: footballCandidateMeta(view.squads, side, t),
    optional: true,
    noneLabel: "pad.phone.ask.dontKnow",
  });

  // The board of the kicks has no place for the cards, and they are all that the engine still takes there.
  if (state.shootout && offered("football.card")) {
    for (const side of SIDES) {
      for (const colour of SHOWN) add(colour, side, vocabText("color", colour, t)!, cardKey(side, colour));
    }
  }
  if (offered("football.penalty")) {
    for (const side of SIDES) ask("penalty", side, t("pad.football.action.penalty"), penaltySheet(view, t, side), ["penalty", "football.penalty"]);
  }
  if (cfg.sinBinMinutes !== undefined && offered("football.sinbin.start")) {
    for (const side of SIDES) {
      const { noLineup } = cardPool(state, side, "red");
      if (!noLineup && squadOf(state, side).onPitch.length === 0) continue;
      const sheet: GuidedSheetSpec = {
        event: "football.sinbin.start",
        steps: [...(noLineup ? [] : [fromPitch(side, "pad.football.dock.person", "person")]), offenceStep()],
        buildPayload: ({ person, reason }) => ({ by: entrantOf(state, side), ...(person ? { person } : {}), ...offenceOf(reason) }),
      };
      ask("bin", side, t("pad.football.action.sinbinStart"), sheet, ["football.sinbin.start"]);
    }
  }
  if (offered("football.sinbin.end")) {
    for (const side of SIDES) {
      for (const [i, { person }] of (state.squads?.[side]?.sinBin ?? []).entries()) {
        const event = { type: "football.sinbin.end", payload: { by: entrantOf(state, side), ...(person === undefined ? {} : { person }) } };
        const who = person === undefined ? undefined : numberedName(nameOf(view, person, t), person, shirts);
        add(`back-${person ?? i}`, side, t("pad.football.phone.binBack"), { press: { event }, covers: ["football.sinbin.end"] }, who);
      }
    }
  }
  if (offered("football.shot")) {
    const outcomes = footballModule.padSpec!(cfg).panels.flatMap(({ actions }) => actions).filter(({ type }) => type === "football.shot")
      .flatMap(({ fields }) => fields.flatMap((field) => (field.kind === "enum" && field.path === "outcome" ? field.values : [])));
    // A goal has its own key. This is for the few who count it as a shot as well.
    const goalLast = [...outcomes.filter((outcome) => outcome !== "scored"), "scored"];
    for (const side of SIDES) {
      const sheet: GuidedSheetSpec = {
        event: "football.shot",
        steps: [
          ...(squadOf(state, side).onPitch.length === 0 ? [] : [fromPitch(side, "pad.phone.ask.whoTookIt", "taker")]),
          { id: "outcome", kind: "choice", title: "pad.football.sheet.penalty.outcome.title", options: goalLast.map((id) => ({ id, label: vocabKey("outcome", id) ?? id })) },
        ],
        buildPayload: ({ taker, outcome }) => ({ by: entrantOf(state, side), ...(taker ? { taker } : {}), outcome }),
      };
      ask("shot", side, t("pad.football.action.shot"), sheet, ["football.shot"]);
    }
  }
  for (const { id: tile, side } of buildRetirementSlots(view, t)) add("retire", side, t("pad.retirement.action"), { press: { tile } });
  return { rows, sheets };
}

/** Whether a team's substitutions can run out in this match: who was taken off may not come back, or the stops to change players are counted. */
const canRunOut = (cfg: unknown, phase: string): boolean => !footballPadRules.reentryAllowed(cfg) || subCapsOf(cfg, phase).subWindows !== undefined;

function columnOf(view: PadHostView, state: FootballStateShape, side: Side, swaps: readonly SwapSlot[], t: TFn): { column: PhoneColumn; hidden: string[] } {
  const phase = readPhase(state);
  const name = teamOf(view, side, t);
  const says = (what: string) => t("pad.phone.forTeam", { what, team: name });
  const offered = isOffered(view, phase);
  const goal = t("pad.football.action.goal");
  const column = {
    side,
    name,
    score: String(state.goals?.[side] ?? 0),
    marks: marksOf(view, state, side, t),
    main: offered("football.goal") ? { id: `goal-${side}`, label: goal, says: says(goal), press: { tile: `goal-${side}` } } : null,
  };

  const cards = (offered("football.card") ? SHOWN : []).map((colour): PhoneBoardKey => {
    const label = vocabText("color", colour, t)!;
    return {
      id: `${colour}-${side}`,
      label,
      says: says(label),
      mark: CARD_TONES[colour].at(-1) as "caution" | "dismissal",
      ...cardKey(side, colour),
    };
  });
  if (!offered("football.sub")) return { column: { ...column, small: cards, note: null }, hidden: [] };

  const tile = swapSlotId(side);
  const swap = swaps.find(({ id }) => id === tile);
  const canChange = swap?.policyOk === true && (swap.candidates ?? []).some((id) => swap.blocked?.[id] === undefined);
  if (canChange) {
    const key: PhoneBoardKey = { id: tile, label: t("pad.football.phone.sub"), says: says(t("pad.football.action.sub")), press: { tile }, glyph: "swap" };
    // The note's row is there before there is anything to say in it, so no key moves when there is.
    return { column: { ...column, small: [...cards, key], note: canRunOut(view.cfg, phase) ? "" : null }, hidden: [] };
  }
  // Nobody to name will not change, so the cards take the room. Substitutions used up can come back, with an Undo or in extra time: the place stays.
  const { noLineup } = cardPool(state, side, "red");
  return {
    column: { ...column, small: noLineup ? cards : [...cards, null], note: t(noLineup ? "pad.phone.noLineup" : "pad.football.phone.noSubs") },
    hidden: [tile, "football.sub"],
  };
}

/** The phone's own picks in the shoot-out (`PadHostView.contextOverrides`). The first is a side, or `""` once it was cleared, and counts until a kick
 *  says it. The second has the number of kicks before it: an Undo gives a kick its taker back, and the next kick begins without one. */
const FIRST_KICKER = "firstKicker";
const takerSlot = (taken: number): string => `taker:${taken}`;

/** Whether this player was picked for a kick before it was recorded: the one that is about to be, or the last one there is. */
export function pickedToTake(view: PadHostView, state: FootballStateShape, person: unknown): boolean {
  const taken = state.shootout?.kicks.length ?? 0;
  return person !== undefined && [taken, taken - 1].some((before) => view.contextOverrides[takerSlot(before)] === person);
}

/**
 * Who of this team has kicked already, from the entries: the engine's state has the kicks without their takers. Once each has kicked they are all equal
 * again (Law 10), so only the kicks since then count. One without a name still counts as somebody's. `before`: not counting the team's last kick.
 */
export function kickersGone(view: PadHostView, state: FootballStateShape, side: Side, before = false): ReadonlySet<string> {
  const eligible = squadOf(state, side).onPitch;
  const takers = standingEntries(view)
    .filter(({ type, payload }) => type === "football.shootout.kick" && (payload as { by?: string }).by === entrantOf(state, side))
    .slice(0, before ? -1 : undefined)
    .map(({ payload }) => (payload as { person?: string }).person)
    .filter((person) => person === undefined || eligible.includes(person));
  const rounds = eligible.length === 0 ? 0 : Math.floor(takers.length / eligible.length);
  return new Set(takers.slice(rounds * eligible.length).filter((person) => person !== undefined));
}

/** Everybody on the pitch by shirt number, those who have kicked last. `before`: as it was before the team's last kick. */
function kickersOf(view: PadHostView, state: FootballStateShape, side: Side, t: TFn, before = false): { id: string; lead?: string; hasKicked: boolean }[] {
  const gone = kickersGone(view, state, side, before);
  const meta = footballCandidateMeta(view.squads, side, t);
  const people = byShirt(squadOf(state, side).onPitch, shirtNumbersOf(view.squads)).map((id) => ({ id, lead: meta[id]?.lead, hasKicked: gone.has(id) }));
  return [...people.filter(({ hasKicked }) => !hasKicked), ...people.filter(({ hasKicked }) => hasKicked)];
}

function takerSlotOf(view: PadHostView, state: FootballStateShape, side: Side, taken: number, t: TFn): ContextSlot {
  const people = kickersOf(view, state, side, t);
  const picked = view.contextOverrides[takerSlot(taken)];
  return {
    id: takerSlot(taken),
    label: "pad.phone.shootout.whoTakes",
    // One of the other team was picked before *Other team first*. One of this team can have been sent off since.
    ...(picked !== undefined && people.some(({ id }) => id === picked) ? { personId: picked } : {}),
    pool: "onfield",
    required: false,
    candidates: people.map(({ id }) => id),
    candidateMeta: Object.fromEntries(people.map(({ id, lead, hasKicked }) => [id, { lead, ...(hasKicked ? { tag: t("pad.football.phone.hasKicked") } : {}) }])),
  };
}

/** A shoot-out that a player reported, or some of it: only the kicks that somebody really entered, by team. Its others were made up to carry the score,
 *  so neither they nor how many there were is drawn. Null: every kick is known. */
function kicksKnown(view: PadHostView, state: FootballStateShape): ((side: Side) => PhoneKickMark[]) | null {
  if (view.reportedSpan === undefined) return null;
  const kicks = standingEntries(view).filter(({ type }) => type === "football.shootout.kick");
  const known = knownEvents("football", view.reportedSpan, kicks);
  if (known.length === kicks.length) return null;
  return (side) => known
    .map(({ payload }) => payload as { by?: string; scored?: boolean })
    .filter(({ by }) => by === entrantOf(state, side))
    .map(({ scored }) => (scored === true ? "scored" : "missed"));
}

/** The regular kicks, and after them a line with the last two rounds of sudden death, the same two in both rows. `rounds`: how many were begun. */
function kickMarks(kicks: readonly boolean[], next: boolean, sudden: boolean, attempts: number, rounds: number): PhoneKickMark[] {
  const drawn = (some: readonly boolean[]) => some.map((scored): PhoneKickMark => (scored ? "scored" : "missed"));
  const regular = drawn(kicks.slice(0, attempts));
  if (sudden) return [...regular, "gap", ...drawn(kicks.slice(Math.max(attempts, rounds - 2))), ...(next ? (["next"] as const) : [])];
  const open = Array.from({ length: attempts - regular.length }, (_, i): PhoneKickMark => (next && i === 0 ? "next" : "open"));
  return [...regular, ...open];
}

/** The shoot-out: the two rows, whose kick it is, and its keys. */
function kicksBoard(view: PadHostView, state: FootballStateShape, kicks: NonNullable<FootballStateShape["shootout"]>["kicks"], over: boolean, t: TFn): Pick<PhoneBoardSpec, "context"> & { board: PhoneKicksBoard; bottom: PhoneBoardKey[] } {
  const cfg = matchTimeCfgOf(view.cfg);
  // What the engine plays where the rules have no number of their own.
  const attempts = cfg.shootoutAttempts ?? footballModule.ruleKeys!.shootoutAttempts!.whenAbsent!;
  const picked = SIDES.find((side) => side === view.contextOverrides[FIRST_KICKER]) ?? null;
  const next = over ? null : (footballNextKicker(kicks) ?? picked);
  const of = (side: Side) => kicks.filter((kick) => kick.side === side).map(({ scored }) => scored);
  const sudden = next === null ? SIDES.some((side) => of(side).length > attempts) : of(next).length >= attempts;
  const tally = shootoutTally(kicks);
  const rounds = Math.max(...SIDES.map((side) => of(side).length));
  const known = kicksKnown(view, state);
  const row = (side: Side): PhoneKickRow => ({
    side,
    name: teamOf(view, side, t),
    marks: known === null ? kickMarks(of(side), side === next, sudden, attempts, rounds) : [...known(side), ...(side === next ? (["next"] as const) : [])],
    score: String(tally[side]),
    says: known === null ? t("pad.phone.shootout.scoredOf", { scored: tally[side], taken: of(side).length }) : String(tally[side]),
  });
  const shared = {
    kind: "kicks",
    title: `${t("pad.football.panel.shootout")} · ${t("pad.phone.shootout.score", { home: state.goals?.home ?? 0, away: state.goals?.away ?? 0 })}`,
    rows: [row("home"), row("away")],
    taken: kicks.length,
  } as const;
  if (over) return { board: { ...shared, count: null, ask: "", taker: null, keys: null, rest: false }, bottom: [] };

  const count = known !== null ? null : sudden ? t("pad.phone.shootout.suddenDeath") : t("pad.football.phone.kickOf", { n: (next === null ? 0 : of(next).length) + 1, m: attempts });
  const covers = [...SIDES.map(kickSheetKey), "football.shootout.kick"];
  if (next === null) {
    const first = (side: Side): PhoneBoardKey => {
      const team = teamOf(view, side, t);
      return { id: `first-${side}`, label: team, says: team, press: { select: { slotId: FIRST_KICKER, value: side } }, covers };
    };
    return { board: { ...shared, count, ask: t("pad.football.phone.whoKicksFirst"), taker: null, keys: [first("home"), first("away")], rest: false }, bottom: [] };
  }

  const team = teamOf(view, next, t);
  // Below the level that records players there are no names to ask for.
  const slot = view.band >= 2 && squadOf(state, next).onPitch.length > 0 ? takerSlotOf(view, state, next, kicks.length, t) : null;
  const person = slot?.personId;
  const kick = (id: string, scored: boolean): PhoneBoardKey => {
    const label = vocabText("outcome", id, t) ?? id;
    const payload = { by: entrantOf(state, next), scored, ...(person === undefined ? {} : { person }) };
    return { id, label, says: t("pad.phone.forTeam", { what: label, team }), press: { event: { type: "football.shootout.kick", payload } }, covers };
  };
  const board: PhoneKicksBoard = {
    ...shared,
    count,
    ask: t("pad.football.phone.nextKicker", { team }),
    taker: slot === null ? null : takerKey(view, slot, person, team, t),
    keys: [kick("scored", true), kick("missed", false)],
    rest: true,
  };
  const other = t("pad.phone.shootout.otherFirst");
  const bottom: PhoneBoardKey[] = kicks.length > 0 ? [] : [{ id: "other-first", label: other, says: other, press: { select: { slotId: FIRST_KICKER, value: "" } } }];
  return { board, bottom, ...(slot === null ? {} : { context: { slots: [slot] } }) };
}

/** The newest entry, when it is a kick: whether it went in, whose it was, and who took it. */
function lastKick(view: PadHostView, state: FootballStateShape, t: TFn): string | undefined {
  const entry = view.events.at(-1);
  if (entry?.type !== "football.shootout.kick") return undefined;
  const { by, scored, person } = entry.payload as { by?: string; scored?: boolean; person?: string };
  const side = SIDES.find((one) => entrantOf(state, one) === by);
  return [
    vocabText("outcome", scored === true ? "scored" : "missed", t),
    side === undefined ? undefined : teamOf(view, side, t),
    person === undefined ? undefined : numberedName(nameOf(view, person, t), person, shirtNumbersOf(view.squads)),
  ].filter((part) => part !== undefined).join(" · ");
}

function takerKey(view: PadHostView, slot: ContextSlot, person: string | undefined, team: string, t: TFn): PhoneBoardKey {
  const title = t("pad.phone.shootout.whoTakes");
  // The slot's name has the kick's number: another scorer's kick closes the question about this one.
  const press: { question: PhoneQuestion } = { question: { id: slot.id, title, of: team, slots: [slot.id], preselect: {} } };
  const note = t(person === undefined ? "pad.phone.shootout.optional" : "pad.phone.shootout.change");
  if (person === undefined) return { id: "taker", label: title, note, says: `${title} ${note}`, press };
  const name = nameOf(view, person, t);
  return { id: "taker", label: name, lead: slot.candidateMeta?.[person]?.lead, note, says: `${title} ${numberedName(name, person, shirtNumbersOf(view.squads))}. ${note}`, press };
}

/** How the match ended. A shoot-out says its own kicks, the winner's first: the score of the match is level. */
function resultLine(view: PadHostView, state: FootballStateShape & { outcome?: unknown }, t: TFn): string | null {
  const { kind, method, winner } = (state.outcome ?? {}) as { kind?: string; method?: string; winner?: string };
  const side = SIDES.find((one) => entrantOf(state, one) === winner);
  if (kind !== "win" || method !== "shootout" || side === undefined) return outcomeLine(view, state, t);
  const name = teamOf(view, side, t);
  if (!state.shootout) return t("fixture.decidedBy.shootoutPlain", { winner: name });
  const tally = shootoutTally(state.shootout.kicks);
  const [own, other] = side === "home" ? [tally.home, tally.away] : [tally.away, tally.home];
  return t("fixture.decidedBy.shootout", { winner: name, score: `${own}–${other}` });
}

export function footballPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  const padPhase = resolvePhase(view);
  if (padPhase === "pre") return null;
  const state = asState(view.state);
  const over = padPhase === "post";
  const shared = { undo: "line", question: null, extraActions: [], players: null } as const;
  if (state.shootout) {
    const { board, bottom, context } = kicksBoard(view, state, state.shootout.kicks, over, t);
    const last = lastKick(view, state, t);
    if (over) return { ...shared, board, rows: [], result: resultLine(view, state, t), last };
    const more = moreOf(view, state, t);
    return {
      ...shared,
      board,
      context,
      last,
      // The row stays when nothing is in it: the big keys over it must not move with the first kick.
      rows: [{ height: "action", keys: [...bottom.map((board) => ({ board })), ...(more.rows.length > 0 ? [{ control: "more" } as const] : [])], stays: true }],
      result: null,
      more: more.rows,
      hidden: SIN_BIN,
      sheets: (at) => cardSheets(view, state, at, t),
    };
  }
  const entries = standingEntries(view);
  const swaps = buildSwap(view, t);
  const [home, away] = [columnOf(view, state, "home", swaps, t), columnOf(view, state, "away", swaps, t)];
  const clock = clockFace(view, state, entries, t);
  const board: PhoneClockBoard = { kind: "clock", clock, columns: [home.column, away.column] };
  if (over) return { ...shared, board, rows: [], result: resultLine(view, state, t) };

  const [marker] = legalPeriodMarkers(readPhase(state), view.cfg);
  const markerName = vocabText("phase", marker, t) ?? "";
  const end: PhoneBoardKey[] = marker === undefined ? [] : [
    {
      id: "period-end",
      label: markerName,
      says: markerName,
      // Right after the start there is nothing to end, and a second tap of the one that started the match would land on it.
      press: entries.at(-1)?.type === "core.start" ? null : { sheet: `period-end:${marker}` },
      covers: ["period", "football.period"],
    },
  ];
  const more = moreOf(view, state, t);
  const covered = new Set(more.rows.flatMap(({ covers }) => covers ?? []));
  return {
    ...shared,
    board,
    rows: [{ height: "action", keys: [...end.map((board) => ({ board })), { control: "more" }] }],
    result: null,
    more: more.rows,
    hidden: [...home.hidden, ...away.hidden, ...SIN_BIN.filter((type) => !covered.has(type))],
    sheets: (at) => {
      const shirts = shirtNumbersOf(view.squads);
      const sheets = cardSheets(view, state, at, t);
      if (marker !== undefined) sheets[`period-end:${marker}`] = periodEndSheet(view, t, marker, at);
      for (const [key, sheet] of Object.entries(more.sheets)) sheets[key] = forPhone(sheet, at, shirts);
      return sheets;
    },
  };
}

/** Who scored, then who assisted. An own goal is by the other team, so its own question has their players; it has no assist, and neither has a penalty. */
function goalQuestion(view: PadHostView, state: FootballStateShape, side: Side, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  const { scorer, assist, ownGoal, penalty } = payload;
  const other = side === "home" ? "away" : "home";
  // The engine takes a scorer from the pitch only. Nobody there: nothing to ask.
  const people = byShirt(squadOf(state, side).onPitch, shirtNumbersOf(view.squads)).filter((id) => id !== scorer);
  if (people.length === 0) return null;
  const meta = footballCandidateMeta(view.squads, side, t);
  const rowsFor = (field: "scorer" | "assist") =>
    people.map((id): PhoneFollowUpRow => ({ id, label: nameOf(view, id, t), lead: meta[id]?.lead, answer: (given) => ({ ...given, [field]: id }) }));
  const dontKnow = t("pad.phone.ask.dontKnow");

  if (scorer !== undefined) {
    if (assist !== undefined || ownGoal === true || penalty === true) return null;
    const note = t("pad.phone.note.scoredBy", { name: nameOf(view, String(scorer), t) });
    return { id: "assist", title: t("pad.football.dock.goal.assist.title"), note, switches: [], groups: [{ rows: rowsFor("assist") }], skip: t("pad.phone.ask.noAssist") };
  }
  if (ownGoal === true) {
    const note = t("pad.phone.note.goalFor", { team: teamOf(view, other, t) });
    return { id: "own-goal", title: t("pad.phone.ask.whoPutItIn"), note, switches: [], groups: [{ rows: rowsFor("scorer") }], skip: dontKnow };
  }
  const own: PhoneFollowUpRow = {
    id: "own-goal",
    label: t("pad.football.dock.ownGoal"),
    note: teamOf(view, other, t),
    answer: (given) => ownGoalPayload(given, { home: entrantOf(state, "home"), away: entrantOf(state, "away") }, { ownGoal: true }, ["scorer", "assist", "penalty"]),
  };
  return {
    id: "scorer",
    title: t("pad.phone.ask.whoScored"),
    note: `${teamOf(view, side, t)}. ${t("pad.phone.note.goalRecorded")}`,
    switches: [{ id: "penalty", label: t("pad.football.dock.penalty"), on: penalty === true, answer: ({ penalty: on, ...rest }) => (on === true ? rest : { ...rest, penalty: true }) }],
    groups: [{ rows: [...rowsFor("scorer"), own] }],
    skip: dontKnow,
  };
}

/**
 * What a card was for, once it is recorded. A card without a name was asked that before (`cardSheet`), and has no question here: what it lacks is the
 * name, and the names are behind *Add detail*.
 */
function offenceQuestion(view: PadHostView, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  if (typeof payload.person !== "string" || payload.reason !== undefined) return null;
  const rows = footballPadRules.cardReasons.map((reason): PhoneFollowUpRow => ({ id: reason, label: vocabText("reason", reason, t) ?? reason, answer: (given) => ({ ...given, reason }) }));
  const card = t("pad.phone.forTeam", { what: vocabText("color", payload.color, t) ?? "", team: nameOf(view, payload.person, t) });
  return { id: "offence", title: t("pad.football.sheet.card.reason.title"), note: `${card}. ${t("pad.phone.note.cardRecorded")}`, switches: [], groups: [{ rows }], skip: t("pad.phone.ask.noReason") };
}

/**
 * Who took a kick of the shoot-out, once it is recorded without him: the list there is before a kick (`takerSlotOf`). Not asked by itself: the next
 * kick is at hand, and whoever wanted to name him had the key for it.
 */
function kickerQuestion(view: PadHostView, state: FootballStateShape, side: Side, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  if (payload.person !== undefined) return null;
  const rows = kickersOf(view, state, side, t, true).map(({ id, lead, hasKicked }): PhoneFollowUpRow => ({
    id,
    label: nameOf(view, id, t),
    lead,
    ...(hasKicked ? { note: t("pad.football.phone.hasKicked") } : {}),
    answer: (given) => ({ ...given, person: id }),
  }));
  if (rows.length === 0) return null;
  const note = t("pad.phone.forTeam", { what: vocabText("outcome", payload.scored === true ? "scored" : "missed", t) ?? "", team: teamOf(view, side, t) });
  return { id: "taker", title: t("pad.phone.ask.whoTookIt"), note, switches: [], groups: [{ rows }], skip: t("pad.phone.ask.dontKnow"), onRequest: true };
}

/** What the pad asks after an entry that counts already (`SkinDefV3.phoneFollowUp`). Null: nothing, or nothing more. */
export function footballFollowUp(eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  const state = asState(view.state);
  const side = SIDES.find((one) => entrantOf(state, one) === payload.by);
  // Below the level that records players there are no names to ask for.
  if (side === undefined || view.band < 2) return null;
  if (eventType === "football.goal") return goalQuestion(view, state, side, payload, t);
  if (eventType === "football.card") return offenceQuestion(view, payload, t);
  if (eventType === "football.shootout.kick") return kickerQuestion(view, state, side, payload, t);
  return null;
}
