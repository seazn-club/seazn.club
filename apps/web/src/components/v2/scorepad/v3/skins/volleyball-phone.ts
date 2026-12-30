// Volleyball on the phone pad (`SkinDefV3.phoneBoard`, `phoneFollowUp`), indoor and beach: what its two halves say, before and after the end, the keys
// under them, the rows of More, the sheets those open, the question about a point and the line of the last entry. Plain data, no React. It scores
// nothing: points and the tap are the desktop scorebug's own halves, and who may do what when is what the skin's tiles, its swap slots and the engine say.
import { foldMatch, type EventEnvelope, type SquadMember } from "@seazn/engine/core";
import { volleyballPadRules } from "@seazn/engine/pad";
import { volleyball as volleyballModule } from "@seazn/engine/sports/setbased";
import type { MessageKey } from "@/lib/messages";
import { outcomeLine } from "../phone/outcome-line";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneFollowUp, PhoneHalf, PhoneHalvesBoard } from "../phone/types";
import { RETIREMENT_TYPE } from "../retirement-slot";
import { byShirt, numberedName, shirtNumbersOf } from "../shirt-numbers";
import type { CandidateGroup, GuidedSheetSpec, GuidedSheetStep, PadHostView, SheetChoiceStep, SheetPersonStep, StepPredicate, SwapSlot } from "../types";
import { bothScores, finalOf, finishedOf, newestEntry, otherSide, periodText, pointsWon, sheetsOf, withServer } from "./rally-phone";
import { SANCTION_LEVEL_STEP_ID, sideNameOf } from "./sanction-ending";
import { pickedServer, serveQuestion, serveSlot } from "./serve-pick";
import {
  asState,
  buildRetirementSlots,
  buildScorebug,
  buildSheets,
  buildSwap,
  buildTiles,
  cfgOf,
  entrantOf,
  FIELD_SIX_STEP_ID,
  hasLiberoRole,
  LIBERO_TYPE,
  needsServeAnchor,
  onFieldPlayers,
  openSet,
  playersToField,
  RALLY_TYPE,
  recordsFlag,
  resolvePhase,
  SANCTION_TYPE,
  sanctionSheetKey,
  SERVE_ANCHOR_TILE_ID,
  serveContextOf,
  servingInfo,
  SET_SCORE_TILE_ID,
  setInProgress,
  setNumber,
  setScoreSheet,
  sideOfEntrant,
  SIDES,
  SUB_TYPE,
  SUMMARY_TYPE,
  TIMEOUT_TYPE,
  timeoutTileId,
  toneFor,
  vocabKey,
  vocabText,
  withinBand,
  type Side,
  type TFn,
} from "./volleyball";

type State = ReturnType<typeof asState>;
type Payload = Readonly<Record<string, unknown>>;
type Both = Readonly<Record<Side, number>>;

const NONE: Both = { home: 0, away: 0 };

/** Two to a side. */
const isBeach = (view: PadHostView) => playersToField(view) < volleyballPadRules.rotationCycle(cfgOf(view));

/** What a team may have in a set: two time-outs and six changes (FIVB 15.1), one time-out on the beach (FIVB beach 15.1). The engine counts and does not
 *  limit them, so these are only shown: nothing is refused for them. */
const allowed = (view: PadHostView) => (isBeach(view) ? { timeouts: 1, subs: 0 } : { timeouts: 2, subs: 6 });

/** Only this one gives the other team a point (FIVB 21.3.1). */
const [, PENALTY, EXPULSION, DISQUALIFICATION] = volleyballPadRules.sanctionLevels;
const NOTES: Readonly<Partial<Record<string, MessageKey>>> = {
  penalty: "pad.volleyball.phone.note.penalty",
  expulsion: "pad.volleyball.phone.note.expulsion",
  disqualification: "pad.volleyball.phone.note.disqualification",
};

const teamOf = (view: PadHostView, side: Side, t: TFn) => sideNameOf(view.entrantNames, side, t);
const levelName = (level: unknown, t: TFn) => vocabText("level", level, t) ?? String(level);

// ---------------------------------------------------------------------------
// The set that is on
// ---------------------------------------------------------------------------

interface SetFacts {
  timeouts: Both;
  subs: Both;
  /** Whose sanctions they are and how hard, in the order they came. */
  sanctions: NonNullable<State["sanctions"]>;
}

interface Before {
  timeouts: Both;
  sanctions: number;
}

/** What there was when this set began. */
function beforeSet(view: PadHostView, lineups: NonNullable<PadHostView["lineups"]>, events: readonly EventEnvelope[]): Before {
  let before: Before = { timeouts: NONE, sanctions: 0 };
  let set = 1;
  foldMatch(volleyballModule, view.cfg as Parameters<typeof volleyballModule.init>[0], lineups, events, {
    onFolded: (folded) => {
      const then = asState(folded);
      if (resolvePhase({ state: folded }) === "post" || setNumber(then) === set) return;
      set = setNumber(then);
      before = { timeouts: then.timeouts ?? NONE, sanctions: (then.sanctions ?? []).length };
    },
  });
  return before;
}

/** By the pad's list of entries, which is a new one after every entry: that folds the whole match, and the board is drawn far more often. */
const beforeSets = new WeakMap<readonly EventEnvelope[], { cfg: unknown; before: Before }>();

/** What was recorded in this set. The engine keeps time-outs and sanctions for the match, so the fold says how many there were when the set began. After
 *  the end it is the last set's. */
function setFactsOf(view: PadHostView, state: State): SetFacts {
  const all = { timeouts: state.timeouts ?? NONE, sanctions: state.sanctions ?? [] };
  let before: Before = { timeouts: NONE, sanctions: 0 };
  if (view.lineups !== undefined && all.timeouts.home + all.timeouts.away + all.sanctions.length > 0) {
    const events = view.foldedEvents ?? view.events;
    const known = beforeSets.get(events);
    before = known !== undefined && known.cfg === view.cfg ? known.before : beforeSet(view, view.lineups, events);
    beforeSets.set(events, { cfg: view.cfg, before });
  }
  return {
    timeouts: { home: all.timeouts.home - before.timeouts.home, away: all.timeouts.away - before.timeouts.away },
    subs: state.subs?.thisSet ?? NONE,
    sanctions: all.sanctions.slice(before.sanctions),
  };
}

function cardOf({ sanctions }: SetFacts, side: Side, t: TFn): PhoneHalf["card"] {
  const ladder: readonly string[] = volleyballPadRules.sanctionLevels;
  const level = ladder[Math.max(...sanctions.filter(({ by }) => by === side).map((one) => ladder.indexOf(one.level)))];
  return level === undefined ? null : { tone: toneFor(level).includes("caution") ? "caution" : "dismissal", label: levelName(level, t) };
}

const usedOf = (used: number, cap: number, t: TFn) => t("pad.volleyball.phone.used", { used, cap });

/** "T/O 1/2", "Subs 3/6". Only what the match records. */
function footOf(view: PadHostView, { timeouts, subs }: SetFacts, side: Side, t: TFn): NonNullable<PhoneHalf["foot"]> {
  const caps = allowed(view);
  const count = (label: string, what: string, used: number, cap: number) => ({ label, value: `${used}/${cap}`, says: t("pad.tennis.phone.last.line", { what, who: usedOf(used, cap, t) }), ...(used >= cap ? { used: true as const } : {}) });
  return [
    ...(recordsFlag(view, "timeouts") ? [count(t("pad.volleyball.phone.timeouts"), t("pad.volleyball.action.timeout"), timeouts[side], caps.timeouts)] : []),
    ...(recordsFlag(view, "substitutions") ? [count(t("pad.volleyball.phone.subs"), t("pad.volleyball.action.sub"), subs[side], caps.subs)] : []),
  ];
}

/** Indoor after every set but before the deciding one, which has a toss of its own, and there at eight points (FIVB 18.2). On the beach every seven points
 *  and in the deciding set every five (FIVB beach 18.2): a third of the set. */
function endsChanged(view: PadHostView, state: State): boolean {
  const played = finishedOf(state).length;
  const cfg = cfgOf(view);
  const target = volleyballPadRules.setTarget(cfg, played);
  const { home, away } = openSet(state) ?? NONE;
  if (isBeach(view)) return home + away > 0 && (home + away) % Math.round(target / 3) === 0;
  const deciding = played === volleyballPadRules.bestOf(cfg) - 1;
  if (home + away === 0) return played > 0 && !deciding;
  return deciding && Math.max(home, away) === Math.ceil(target / 2) && home !== away;
}

function middleOf(view: PadHostView, state: State, t: TFn): string | null {
  if (endsChanged(view, state)) return t("pad.tennis.phone.endsChanged");
  const cfg = cfgOf(view);
  const note = volleyballPadRules.deuceNote(state, cfg);
  if (note === null) return null;
  return note === "goldenPoint" ? t("pad.volleyball.context.goldenPoint") : t("pad.volleyball.phone.winBy", { n: cfg.winBy ?? 2 });
}

/** The slot of the answer to "who serves first in this set", while nobody has said it. Not in a match a player reported: its points are made up. */
function serveAsked(view: PadHostView, state: State): string | null {
  if (view.reportedSpan !== undefined || setInProgress(state) || !withinBand(RALLY_TYPE, view.band) || !needsServeAnchor(view, state)) return null;
  return serveSlot(setNumber(state), 0, 0);
}

// ---------------------------------------------------------------------------
// Who can be named
// ---------------------------------------------------------------------------

const playersOf = (view: PadHostView, side: Side): readonly SquadMember[] => view.squads[side].members.filter(({ role }) => role === "player");

/** Who is on court, as far as the match says: the six on the team sheet, with the changes of this set. The engine counts a substitution and leaves the squad
 *  as it was, and a new set starts with a new line-up (FIVB 7.3), so with the six again. A coach may start others, and no entry says that: every list here
 *  goes on with the bench. In shirt order. */
function courtOf(view: PadHostView, state: State, side: Side): readonly string[] {
  const court = new Set(onFieldPlayers(view.squads, side).map(({ personId }) => personId));
  if (court.size === 0) return [];
  const changes = (state.subs?.log ?? []).filter(({ by }) => by === side);
  for (const { off, on } of changes.slice(changes.length - (state.subs?.thisSet?.[side] ?? 0))) {
    if (off !== undefined) court.delete(off);
    if (on !== undefined) court.add(on);
  }
  return byShirt([...court], shirtNumbersOf(view.squads));
}

interface Change {
  /** Somebody can come on, so the two are asked. */
  named: boolean;
  off: readonly CandidateGroup[];
  on: (off: string) => readonly CandidateGroup[];
}

/** Who can come off and who can come on. Without a six on the team sheet it is everybody, both times. The libero has a key of her own and is in neither, and
 *  nobody comes on who is out, for the match or for this set. She can still come off, from the bench list too: the coach may have started her. */
function changeOf(view: PadHostView, state: State, { sanctions }: SetFacts, side: Side, t: TFn): Change {
  const players = byShirt(playersOf(view, side).filter((member) => !hasLiberoRole(member)).map(({ personId }) => personId), shirtNumbersOf(view.squads));
  const is = (level: string | undefined) => (one: { by: Side; level: string }) => one.by === side && one.level === level;
  const out = [...(state.sanctions ?? []).filter(is(DISQUALIFICATION)), ...sanctions.filter(is(EXPULSION))].map(({ person }) => person);
  const free = (ids: readonly string[], off?: string) => ids.filter((id) => id !== off && !out.includes(id));
  const six = courtOf(view, state, side);
  if (six.length === 0) return { named: players.length > 1, off: [{ ids: players }], on: (off) => [{ ids: free(players, off) }] };
  const court = players.filter((id) => six.includes(id));
  const bench = players.filter((id) => !six.includes(id));
  return {
    named: free(bench).length > 0,
    off: [{ ids: court }, { heading: t("pad.phone.bench"), ids: bench }],
    on: (off) => [{ ids: free(bench, off) }, { heading: t("pad.volleyball.phone.onCourt"), ids: free(court, off) }],
  };
}

/** "#7 Yuki Ito". */
const playerName = (view: PadHostView, id: string, t: TFn) => numberedName(view.personNames[id] ?? t("eventCopy.unknownPerson"), id, shirtNumbersOf(view.squads));

/** The number before a name, and after it the position, or what an official is. */
function metaOf(view: PadHostView, side: Side, t: TFn): NonNullable<SheetPersonStep["candidateMeta"]> {
  return Object.fromEntries(
    view.squads[side].members.map(({ personId, squadNumber, role, positionKey, lastPositionKey }) => {
      const tag = role === "player" ? (positionKey ?? lastPositionKey) : t(`lineup.role.${role}`);
      return [personId, { ...(squadNumber === undefined ? {} : { lead: String(squadNumber) }), ...(tag === undefined ? {} : { tag }) }];
    }),
  );
}

// ---------------------------------------------------------------------------
// The keys and More
// ---------------------------------------------------------------------------

/** The names of the sheets. Each has in it how often its kind was recorded, so it closes when another scorer has recorded the same. */
const timeoutSheet = (state: State) => `phone-timeout:${SIDES.map((side) => state.timeouts?.[side] ?? 0).join("-")}`;
const setSheet = (state: State) => `phone-set:${setNumber(state)}`;
const openerSheet = (state: State, side: Side) => `phone-opener-${side}:${setNumber(state)}`;
const sanctionSheet = (state: State, side: Side) => `phone-sanction-${side}:${(state.sanctions ?? []).filter(({ by }) => by === side).length}`;
/** By who is on court, each as his place in the squad. */
const courtCode = (view: PadHostView, side: Side) => view.squads[side].members.flatMap(({ onField }, place) => (onField ? [place] : [])).join(".");
const bothCourts = (view: PadHostView) => SIDES.map((side) => courtCode(view, side)).join("-");
const liberoSheet = (view: PadHostView) => `phone-libero:${bothCourts(view)}`;
/** The change of a libero takes off somebody who is offered here. */
const subSheet = (view: PadHostView, state: State) => `phone-sub:${(state.subs?.log ?? []).length}:${bothCourts(view)}`;
const injuredSheet = (view: PadHostView, side: Side) => `phone-injured-${side}:${courtCode(view, side)}`;

function keysOf(view: PadHostView, state: State, offered: ReadonlySet<string>, t: TFn): { before: PhoneBoardKey[]; after: PhoneBoardKey[] } {
  const live = withinBand(SUB_TYPE, view.band) && recordsFlag(view, "substitutions");
  const key = (id: string, label: string, says: string, sheet: string, covers: readonly string[], more: Partial<PhoneBoardKey> = {}): PhoneBoardKey => ({ id, label, says, press: { sheet }, covers: [...covers], ...more });
  const [timeout, sub, libero, setScore] = [t("pad.volleyball.action.timeout"), t("pad.volleyball.action.sub"), t("pad.volleyball.action.libero"), t("pad.volleyball.action.setScore")];
  return {
    before: [
      ...(SIDES.some((side) => offered.has(timeoutTileId(side))) ? [key("timeout", timeout, timeout, timeoutSheet(state), [...SIDES.map(timeoutTileId), TIMEOUT_TYPE])] : []),
      ...(live ? [key("sub", t("pad.volleyball.phone.sub"), sub, subSheet(view, state), [SUB_TYPE])] : []),
      ...(liberoSides(view, t).length > 0 ? [key("libero", libero, libero, liberoSheet(view), [])] : []),
    ],
    // Where points are not recorded it is all there is to do.
    after: offered.has(SET_SCORE_TILE_ID) ? [key("setScore", setScore, setScore, setSheet(state), [SET_SCORE_TILE_ID, SUMMARY_TYPE], withinBand(RALLY_TYPE, view.band) ? {} : { filled: true })] : [],
  };
}

function moreOf(view: PadHostView, state: State, offered: ReadonlySet<string>, slot: string | null, t: TFn): PhoneBoardKey[] {
  const row = (id: string, what: string, side: Side, sheet: string, covers: string[]): PhoneBoardKey => {
    const note = teamOf(view, side, t);
    return { id: `${id}-${side}`, label: what, note, says: t("pad.phone.forTeam", { what, team: note }), press: { sheet }, covers };
  };
  const question = slot === null || pickedServer(view, slot) === null ? null : askServer(view, state, slot, t).question;
  return [
    ...SIDES.flatMap((side) => (offered.has(sanctionSheetKey(side)) ? [row("sanction", t("pad.volleyball.action.sanction"), side, sanctionSheet(state, side), [sanctionSheetKey(side), SANCTION_TYPE])] : [])),
    ...buildRetirementSlots(view, t).map(({ id, side }) => row("injured", t("pad.retirement.action"), side, injuredSheet(view, side), [id])),
    // While an answer waits for its point it can still be changed.
    ...(question === null ? [] : [{ id: "serve", label: question.title, says: question.title, press: { question } }]),
  ];
}

const askServer = (view: PadHostView, state: State, slot: string, t: TFn) =>
  serveQuestion(view, slot, `${t("pad.tennis.phone.setName", { n: setNumber(state) })}, 0–0`, { home: teamOf(view, "home", t), away: teamOf(view, "away", t) }, t);

// ---------------------------------------------------------------------------
// The sheets
// ---------------------------------------------------------------------------

const rows = (id: string, title: MessageKey, titleText: string, context: string | null, options: SheetChoiceStep["options"], more: Pick<SheetChoiceStep, "notes" | "when"> = {}): SheetChoiceStep => ({
  id,
  kind: "choice",
  title,
  titleText,
  layout: "rows",
  options,
  ...(context === null ? {} : { context: () => [{ text: context }] }),
  ...more,
});
const teams = (view: PadHostView, t: TFn, sides: readonly Side[] = SIDES): SheetChoiceStep["options"] => sides.map((side) => ({ id: side, label: side === "home" ? "scorepad.attribution.home" : "scorepad.attribution.away", labelText: teamOf(view, side, t) }));
const sideIn = ({ by }: Payload): Side => (by === "away" ? "away" : "home");
const isBy = (side: Side): StepPredicate => (answers) => sideIn(answers) === side;

/** One of these people. */
const people = (view: PadHostView, side: Side, id: string, title: MessageKey, groups: readonly CandidateGroup[], context: SheetPersonStep["context"], more: Partial<SheetPersonStep> = {}, t: TFn): SheetPersonStep => ({
  id,
  kind: "person",
  title,
  pool: "all",
  side,
  groups,
  candidateMeta: metaOf(view, side, t),
  context,
  ...more,
});

/** "Falcons. #3 Lea Brandt comes off." */
const comesOff = (view: PadHostView, side: Side, off: string, t: TFn) => t("pad.volleyball.phone.comesOff", { team: teamOf(view, side, t), name: playerName(view, off, t) });

function timeoutSteps(view: PadHostView, state: State, facts: SetFacts, t: TFn): GuidedSheetSpec {
  const title = t("pad.volleyball.action.timeout");
  const cap = allowed(view).timeouts;
  return {
    event: TIMEOUT_TYPE,
    asks: title,
    steps: [rows("by", "pad.volleyball.action.timeout", title, t("pad.volleyball.phone.whichTeam"), teams(view, t), { notes: () => ({ home: usedOf(facts.timeouts.home, cap, t), away: usedOf(facts.timeouts.away, cap, t) }) })],
    buildPayload: (answers) => ({ by: entrantOf(state, sideIn(answers)) }),
  };
}

/** Which team, who comes off and who comes on. For a team with nobody to name on its sheet the first answer is all. */
function subSteps(view: PadHostView, state: State, facts: SetFacts, t: TFn): GuidedSheetSpec {
  const title = t("pad.volleyball.action.sub");
  const { subs } = facts;
  const cap = allowed(view).subs;
  const change = { home: changeOf(view, state, facts, "home", t), away: changeOf(view, state, facts, "away", t) };
  return {
    event: SUB_TYPE,
    asks: title,
    steps: [
      rows("by", "pad.volleyball.action.sub", title, t("pad.volleyball.phone.whichTeam"), teams(view, t), { notes: () => ({ home: usedOf(subs.home, cap, t), away: usedOf(subs.away, cap, t) }) }),
      ...SIDES.filter((side) => change[side].named).flatMap((side): GuidedSheetStep[] => [
        people(view, side, `off-${side}`, "pad.volleyball.sheet.libero.off.title", change[side].off, () => [{ text: teamOf(view, side, t) }], { when: isBy(side) }, t),
        // One for each who can come off: she does not come on.
        ...change[side].off.flatMap(({ ids }) => ids).map((off) =>
          people(view, side, `on-${off}`, "pad.volleyball.sheet.libero.on.title", change[side].on(off), () => [{ text: comesOff(view, side, off, t) }], { when: (answers) => isBy(side)(answers) && answers[`off-${side}`] === off }, t),
        ),
      ]),
    ],
    buildPayload: (answers) => {
      const side = sideIn(answers);
      const off = answers[`off-${side}`];
      return { by: entrantOf(state, side), ...(change[side].named ? { off, on: answers[`on-${off}`] } : {}) };
    },
  };
}

/** The same questions for the wide pad, which has no key for a change: it is in More. */
export const substitutionSheet = (view: PadHostView, t: TFn): GuidedSheetSpec => subSteps(view, asState(view.state), setFactsOf(view, asState(view.state)), t);

interface LiberoSide {
  side: Side;
  slot: SwapSlot;
  /** On the bench, and on court. */
  waiting: readonly string[];
  playing: readonly string[];
  /** Who can come on for a libero. */
  back: readonly string[];
  court: readonly string[];
}

/** The teams with a change of the libero to make. Who may come on, and why somebody may not, is the wide pad's own list. Here it is the squad as the engine
 *  has it: it refuses this entry for somebody who came on in a substitution, which it only counts. */
function liberoSides(view: PadHostView, t: TFn): readonly LiberoSide[] {
  const shirts = shirtNumbersOf(view.squads);
  return buildSwap(view, t).flatMap((slot) => {
    const { side } = slot;
    const isLibero = (id: string) => playersOf(view, side).some((member) => member.personId === id && hasLiberoRole(member));
    const court = byShirt(onFieldPlayers(view.squads, side).map(({ personId }) => personId), shirts);
    const open = byShirt((slot.candidates ?? []).filter((id) => slot.blocked?.[id] === undefined), shirts);
    const one: LiberoSide = { side, slot, court, waiting: open.filter(isLibero), playing: court.filter(isLibero), back: open.filter((id) => !isLibero(id)) };
    return offFor(one).length > 0 ? [one] : [];
  });
}

/** With a libero on the bench anybody can make room for her. Otherwise only she comes off, when somebody can come back for her. */
const offFor = ({ waiting, playing, back, court }: LiberoSide): readonly string[] => (waiting.length > 0 ? court : back.length > 0 ? playing : []);
const onFor = ({ waiting, playing, back }: LiberoSide, off: string): readonly string[] => (playing.includes(off) ? [...back, ...waiting] : waiting);

function liberoSteps(view: PadHostView, sides: readonly LiberoSide[], t: TFn): GuidedSheetSpec {
  const title = t("pad.volleyball.action.libero");
  const sideOf = (answers: Payload): Side => (sides.length > 1 ? sideIn(answers) : sides[0]!.side);
  const steps = sides.flatMap((one): GuidedSheetStep[] => {
    const { side, waiting, playing } = one;
    const mine: StepPredicate = (answers) => sideOf(answers) === side;
    const [team, off] = [teamOf(view, side, t), `off-${side}`];
    // With one on the bench it is clear who comes on.
    const context = waiting.length === 1 && playing.length === 0 ? t("pad.volleyball.phone.liberoOn", { team, name: playerName(view, waiting[0]!, t) }) : team;
    const on = (id: string, ids: readonly string[], when: (off: string) => boolean) =>
      people(view, side, id, "pad.volleyball.sheet.libero.on.title", [{ ids }], (answers) => [{ text: comesOff(view, side, answers[off] ?? "", t) }], { when: (answers) => mine(answers) && when(answers[off] ?? "") }, t);
    return [
      people(view, side, off, "pad.volleyball.sheet.libero.off.title", [{ ids: offFor(one) }], () => [{ text: context }], { when: mine }, t),
      ...(playing.length > 0 ? [on(`back-${side}`, onFor(one, playing[0]!), (id) => playing.includes(id))] : []),
      ...(waiting.length > 1 ? [on(`on-${side}`, waiting, (id) => !playing.includes(id))] : []),
    ];
  });
  return {
    event: LIBERO_TYPE,
    asks: title,
    steps: [...(sides.length > 1 ? [rows("by", "pad.volleyball.action.libero", title, t("pad.volleyball.phone.whichTeam"), teams(view, t, sides.map(({ side }) => side)))] : []), ...steps],
    buildPayload: (answers) => {
      const { side, slot, waiting, playing } = sides.find((one) => one.side === sideOf(answers))!;
      const off = answers[`off-${side}`]!;
      const on = playing.includes(off) ? answers[`back-${side}`]! : (answers[`on-${side}`] ?? waiting[0]!);
      return slot.buildEvent(off, on).payload as Record<string, unknown>;
    },
  };
}

/** The level, then who: the players, and after them the officials, who can be sanctioned too. Then the wide pad's own question about the team. */
function sanctionSteps(view: PadHostView, state: State, side: Side, wide: GuidedSheetSpec, t: TFn): GuidedSheetSpec {
  const team = teamOf(view, side, t);
  const title = t("pad.volleyball.action.sanction");
  const levels = volleyballPadRules.sanctionLevels;
  const players = byShirt(playersOf(view, side).map(({ personId }) => personId), shirtNumbersOf(view.squads));
  const officials = view.squads[side].members.filter(({ role }) => role !== "player").map(({ personId }) => personId);
  // The one player on a sheet without officials is in it unasked. An official is not: with no player on the sheet it can be one of them all the same.
  const asks = players.length > 1 || officials.length > 0;
  const personIn = (answers: Payload): unknown => (asks ? answers[`person-${String(answers[SANCTION_LEVEL_STEP_ID])}`] || undefined : players[0]);
  const orNobody: Partial<SheetPersonStep> = players.length > 0 ? {} : { optional: true, noneLabel: "pad.phone.ask.dontKnow" };
  const ending = wide.steps.find((step): step is SheetChoiceStep => step.kind === "choice" && step.id === FIELD_SIX_STEP_ID);
  return {
    ...wide,
    asks: t("pad.phone.forTeam", { what: title, team }),
    steps: [
      rows(SANCTION_LEVEL_STEP_ID, "pad.volleyball.sheet.sanction.level.title", title, team, levels.map((level) => ({ id: level, label: vocabKey("level", level) ?? level, tone: toneFor(level) })), {
        notes: () => Object.fromEntries(levels.flatMap((level) => (NOTES[level] === undefined ? [] : [[level, t(NOTES[level])]]))),
      }),
      // One for each level, which it has in its title.
      ...(asks ? levels : []).map((level) =>
        people(view, side, `person-${level}`, "pad.volleyball.sheet.sanction.person.title", [{ ids: [...players, ...officials] }], () => [{ text: t("pad.phone.whoOf", { names: team }) }], { ...orNobody, titleText: levelName(level, t), when: (answers) => answers[SANCTION_LEVEL_STEP_ID] === level }, t),
      ),
      ...(ending === undefined ? [] : [{ ...ending, context: (answers: Payload) => [{ text: whoSays(levelName(answers[SANCTION_LEVEL_STEP_ID], t), view, personIn(answers), team, t) }] }]),
    ],
    buildPayload: (answers) => {
      const person = personIn(answers);
      return { by: entrantOf(state, side), level: answers[SANCTION_LEVEL_STEP_ID], ...(person === undefined ? {} : { person }) };
    },
  };
}

/** "Expulsion: #17 Holly Baker", or the team where nobody is named. */
const whoSays = (what: string, view: PadHostView, person: unknown, team: string, t: TFn) => t("pad.tennis.phone.last.line", { what, who: typeof person === "string" ? playerName(view, person, t) : team });

/** Who served the first point of a set, which a tap has just given to one of them. After it the engine cannot be told any more. */
function openerSteps(view: PadHostView, state: State, winner: Side, t: TFn): GuidedSheetSpec {
  const title = t("pad.volleyball.phone.setFirst", { n: setNumber(state) });
  return {
    event: RALLY_TYPE,
    asks: title,
    steps: [rows("serving", "pad.volleyball.sheet.serveAnchor.serving.title", title, t("pad.volleyball.phone.firstPoint", { team: teamOf(view, winner, t) }), teams(view, t))],
    buildPayload: ({ serving }) => ({ wonBy: entrantOf(state, winner), serving: entrantOf(state, serving === "away" ? "away" : "home") }),
  };
}

function allSheets(view: PadHostView, state: State, facts: SetFacts, t: TFn): Record<string, GuidedSheetSpec> {
  const wide = buildSheets(view, t);
  const liberos = liberoSides(view, t);
  return {
    [timeoutSheet(state)]: timeoutSteps(view, state, facts, t),
    [subSheet(view, state)]: subSteps(view, state, facts, t),
    ...(liberos.length > 0 ? { [liberoSheet(view)]: liberoSteps(view, liberos, t) } : {}),
    [setSheet(state)]: bothScores(setScoreSheet(view), t("pad.tennis.phone.setName", { n: setNumber(state) })),
    ...Object.fromEntries(SIDES.map((side) => [openerSheet(state, side), openerSteps(view, state, side, t)])),
    ...Object.fromEntries(SIDES.map((side) => [sanctionSheet(state, side), sanctionSteps(view, state, side, wide[sanctionSheetKey(side)]!, t)])),
    ...Object.fromEntries(
      buildRetirementSlots(view, t).map(({ side, eventType, offCandidates = [], buildEvent }) => [
        injuredSheet(view, side),
        {
          event: eventType,
          steps: [people(view, side, "off", "pad.retirement.off", [{ ids: byShirt(offCandidates, shirtNumbersOf(view.squads)) }], () => [{ text: teamOf(view, side, t) }], {}, t)],
          buildPayload: ({ off }: Readonly<Record<string, string>>) => buildEvent(off!, "").payload as Record<string, unknown>,
        },
      ]),
    ),
  };
}

// ---------------------------------------------------------------------------
// The question about a point, and the line of the last entry
// ---------------------------------------------------------------------------

/** Which player won the point, when the scorer wants to say it: whoever is on court now, by number, and then the bench. */
export function volleyballFollowUp(eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn): PhoneFollowUp | null {
  const state = asState(view.state);
  const side = eventType === RALLY_TYPE ? sideOfEntrant(state, payload.wonBy) : null;
  const court = side === null ? [] : courtOf(view, state, side);
  if (side === null || payload.scorer !== undefined || court.length < 2) return null;
  const shirts = shirtNumbersOf(view.squads);
  const bench = byShirt(playersOf(view, side).map(({ personId }) => personId).filter((id) => !court.includes(id)), shirts);
  const rowOf = (id: string): PhoneFollowUp["groups"][number]["rows"][number] => ({
    id,
    label: view.personNames[id] ?? t("eventCopy.unknownPerson"),
    ...(shirts[id] === undefined ? {} : { lead: shirts[id] }),
    answer: (given) => ({ ...given, scorer: id }),
  });
  return {
    id: "who",
    title: t("pad.volleyball.dock.rally.scorer.title"),
    note: t("pad.phone.note.pointRecorded", { side: teamOf(view, side, t) }),
    switches: [],
    groups: [{ rows: court.map(rowOf) }, ...(bench.length > 0 ? [{ heading: t("pad.phone.bench"), rows: bench.map(rowOf) }] : [])],
    skip: t("pad.phone.ask.dontKnow"),
    onRequest: true,
  };
}

/** Nothing to ask: the point goes out at once. */
export const volleyballAsksNothing = (eventType: string, view: PadHostView, payload: Record<string, unknown>, t: TFn): boolean => eventType === RALLY_TYPE && volleyballFollowUp(eventType, view, payload, t) === null;

/** What it was, and who. Undefined: the pad has words of its own for it. */
function lastOf(view: PadHostView, state: State, t: TFn): string | undefined {
  const entry = newestEntry(view);
  if (entry === undefined) return undefined;
  const { type, payload } = entry;
  const said = (what: string, who: string) => t("pad.tennis.phone.last.line", { what, who });
  if (type === SUMMARY_TYPE) {
    const set = finishedOf(state).at(-1);
    return set === undefined ? undefined : said(t("pad.volleyball.action.setScore"), periodText(set));
  }
  const side = sideOfEntrant(state, payload.wonBy ?? payload.by ?? payload.side);
  if (side === null) return undefined;
  const team = teamOf(view, side, t);
  const change = (what: string, off: unknown, on: unknown) =>
    typeof off === "string" && typeof on === "string"
      ? said(t("pad.phone.forTeam", { what, team }), t("pad.volleyball.ribbon.sub.pair", { on: playerName(view, on, t), off: playerName(view, off, t) }))
      : said(what, team);
  switch (type) {
    case TIMEOUT_TYPE:
      return said(t("pad.volleyball.action.timeout"), team);
    case SUB_TYPE:
      return change(t("pad.volleyball.phone.sub"), payload.off, payload.on);
    case LIBERO_TYPE:
      return change(t("pad.volleyball.action.libero"), payload.off, (payload.on as { personId?: unknown } | undefined)?.personId);
    case RETIREMENT_TYPE:
      return whoSays(t("pad.retirement.action"), view, payload.personId, team, t);
    case SANCTION_TYPE: {
      const sanction = whoSays(levelName(payload.level, t), view, payload.person, team, t);
      // The point is not recorded by itself.
      const point = payload.level === PENALTY && resolvePhase(view) === "live" && withinBand(RALLY_TYPE, view.band);
      return point ? `${sanction}. ${t("pad.tennis.phone.last.tapPoint", { side: teamOf(view, otherSide(side), t) })}` : sanction;
    }
    case RALLY_TYPE: {
      if (resolvePhase(view) === "post") return said(t("pad.tennis.phone.last.match"), team);
      if (openSet(state) === null) return said(t("pad.volleyball.phone.last.set"), team);
      return whoSays(t("pad.tennis.action.point"), view, payload.scorer, team, t);
    }
    default:
      return undefined;
  }
}

// ---------------------------------------------------------------------------
// The board
// ---------------------------------------------------------------------------

export function volleyballPhoneBoard(view: PadHostView, t: TFn): PhoneBoardSpec | null {
  const phase = resolvePhase(view);
  if (phase === "pre") return null;
  const [state, cfg] = [asState(view.state), cfgOf(view)];
  const live = phase === "live";
  // An abandoned match is over without an outcome: its board stands as it was stopped.
  const ended = !live && (state.outcome ?? null) !== null;
  const winner = state.outcome?.kind === "win" ? sideOfEntrant(state, state.outcome.winner) : null;
  const words = { period: (n: number) => t("pad.tennis.phone.setName", { n }), total: t("pad.volleyball.scorebug.strip.sets") };

  const slot = live ? serveAsked(view, state) : null;
  const picked = slot === null ? null : pickedServer(view, slot);
  const known = live && view.reportedSpan === undefined ? servingInfo(view, state) : null;
  const serving = picked !== null ? { side: picked, personId: null } : known;
  const rotation = known === null || picked !== null ? undefined : serveContextOf(view, state)?.rotation;
  const facts = setFactsOf(view, state);
  const beach = isBeach(view);
  const [home, away] = buildScorebug(view, t).halves;

  const half = (side: Side): PhoneHalf => {
    const drawn = side === "home" ? home : away;
    const event = drawn.tapEvent ?? null;
    const asks = event !== null && slot !== null && picked === null;
    const tap = event === null || asks ? null : picked === null ? event : withServer(event, entrantOf(state, picked), null);
    const pair = beach ? onFieldPlayers(view.squads, side).map(({ personId }) => view.personNames[personId] ?? t("eventCopy.unknownPerson")) : [];
    const shared = {
      side,
      names: pair.length === 2 ? pair : [teamOf(view, side, t)],
      big: drawn.big,
      won: pointsWon(state, side),
      periods: finishedOf(state).map((set) => ({ value: String(set[side] ?? 0), won: false })),
      card: cardOf(facts, side, t),
      tap,
      ...(asks ? { opens: openerSheet(state, side) } : {}),
      hint: event === null ? null : { text: t("pad.badminton.phone.tap"), says: t("pad.volleyball.scorebug.rally.hint") },
    };
    if (ended) return { ...shared, serving: winner === side ? t("pad.tennis.phone.won") : null, lit: winner === side, final: finalOf(state, side, winner, words) };
    const serves = serving?.side === side;
    const person = serves && beach ? serving.personId : null;
    const line = person !== null ? t("pad.tennis.phone.serves", { person: view.personNames[person] ?? t("eventCopy.unknownPerson") }) : serves && rotation !== undefined ? t("pad.volleyball.phone.rotation", { n: rotation }) : null;
    return {
      ...shared,
      serving: serves ? t("pad.volleyball.scorebug.strip.server") : null,
      lit: serves,
      server: line,
      periodsWord: words.total,
      call: drawn.call ?? null,
      foot: live ? footOf(view, facts, side, t) : [],
    };
  };

  const line: Pick<PhoneHalvesBoard, "left" | "middle" | "right"> = ended
    ? { left: t("pad.tennis.phone.final"), right: null }
    : {
        left: t("pad.tennis.phone.set", { set: setNumber(state), bestOf: volleyballPadRules.bestOf(cfg) }),
        middle: live ? middleOf(view, state, t) : null,
        right: live ? t("pad.volleyball.phone.to", { n: volleyballPadRules.setTarget(cfg, setNumber(state) - 1) }) : null,
      };
  const offered: ReadonlySet<string> = new Set(live ? buildTiles(view).map(({ id }) => id) : []);
  const { before, after } = live ? keysOf(view, state, offered, t) : { before: [], after: [] };
  const more = live ? moreOf(view, state, offered, slot, t) : [];
  const openers: PhoneBoardKey[] = live && slot !== null && picked === null ? SIDES.map((side) => ({ id: `opener-${side}`, label: "", says: "", press: { sheet: openerSheet(state, side) } })) : [];
  const result = live ? null : outcomeLine(view, state, t);
  const last = lastOf(view, state, t);
  return {
    board: {
      kind: "halves",
      tally: `${state.setsWon?.home ?? 0}:${state.setsWon?.away ?? 0}`,
      periodsLabel: words.total,
      ...line,
      halves: [half("home"), half("away")],
    },
    // It keeps its height without a key: the halves would grow under the scorer's thumb.
    rows: live
      ? [{ height: "action", words: true, stays: true, keys: [...before.map((board) => ({ board })), ...(more.length > 0 ? [{ control: "more" as const }] : []), ...after.map((board) => ({ board }))] }]
      : [],
    ...(live ? { more, hidden: [SERVE_ANCHOR_TILE_ID, ...buildSwap(view, t).map(({ id }) => id)], sheets: () => sheetsOf([...before, ...after, ...more, ...openers], allSheets(view, state, facts, t)) } : {}),
    ...(slot === null ? {} : { context: askServer(view, state, slot, t).context }),
    undo: "line",
    ...(last === undefined ? {} : { last }),
    question: null,
    result,
    ...(winner === null || result === null ? {} : { resultScores: finishedOf(state).map(periodText) }),
    extraActions: [],
    players: null,
  };
}
