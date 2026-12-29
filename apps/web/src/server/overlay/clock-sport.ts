// Group 1 (football, hockey, ice hockey) facts the engine holds and the overlay wire lacked (per-sport overlay groups 1-2 G2,
// R18: "data the engine has and the overlay lacks is brought onto the wire, never designed around"). Pure: no I/O, no
// DB, so the production fold runs these non-DB (`foldOverlay`) and the gallery calls the very same functions.
//
// Every reading is the ENGINE'S own — the module's `playPhases`, `naturalBreaks`, `ruleKeys`, its folded state and its
// cfg — never a rule restated here; where the engine exports no reader (`pimOf`, `phaseLengths`) the reading is the
// engine's expression over the engine's own record, and the test pins it equal to the engine's own number.
//
// Two halves, on opposite sides of the cache boundary (`load.ts` `CachedOverlay`):
//   - IDS ONLY, inside the cache: `shootoutIdsOf`, `ScorerIds` — a person is named per read, outside it, because consent is
//     not keyed on `last_seq` (`nameShootout`, `nameScorers`), exactly as the cricket bundle and `serve` are;
//   - plain numbers and labels: the rest, carried through the cache as they are.
import { footballNextKicker } from "@seazn/engine/sports/football";
import type { EventEnvelope } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import type { FoldedFixture } from "@/server/engine-db/fold";
import type {
  OverlayIntermission,
  OverlayLiveData,
  OverlayScorer,
  OverlayShootout,
  OverlayShootoutKick,
} from "@/components/public-site/live-score-data";
import type { RecentPerson } from "@/lib/overlay-recent-types";
import { PHASES_WITHOUT_CLOCK } from "@/lib/period-clock";
import { clockPeriodsOf, matchMinuteFigures, minutePlayed } from "@/components/v2/scorepad/v3/skins/football-match-time";
import { matchTimeOf, nominalSecondsOf } from "./project";

/** Group 1: the clock-and-goal sports. Every field below is absent for any other registry sport. */
export const GROUP1_SPORTS: ReadonlySet<string> = new Set(["football", "hockey", "icehockey"]);
export const isGroup1 = (sportKey: string): boolean => GROUP1_SPORTS.has(sportKey);

/** The period kernel's two sports (hockey, ice hockey): suspension tables, `goalLog`, `asOf`, `*.shootout.attempt`. */
const isPeriodSport = (sportKey: string): boolean => sportKey === "hockey" || sportKey === "icehockey";

type Side = "home" | "away";
export type GameAt = { period: string; elapsed: number };
type PersonResolver = (id: unknown) => RecentPerson | undefined;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

/** A payload's `at` stamp (`{period, elapsed}`), or undefined when it carries none. */
export function atOf(payload: unknown): GameAt | undefined {
  const at = isRecord(payload) ? payload.at : undefined;
  if (!isRecord(at)) return undefined;
  return typeof at.period === "string" && typeof at.elapsed === "number" && Number.isFinite(at.elapsed)
    ? { period: at.period, elapsed: at.elapsed }
    : undefined;
}

/** The side an entrant id is, over the fold's own `state.entrants` — undefined for an id that is neither. */
function sideOfEntrant(state: unknown, entrantId: unknown): Side | undefined {
  const entrants = isRecord(state) ? state.entrants : undefined;
  if (!isRecord(entrants)) return undefined;
  return entrantId === entrants.home ? "home" : entrantId === entrants.away ? "away" : undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// periodPlan — the ONE source every period label is read from (I5, M12; P19)
// ---------------------------------------------------------------------------------------------------------------------

/** The module's play periods in order: its `playPhases(cfg)` field minus `PHASES_WITHOUT_CLOCK` (football quarters iff it holds
 *  `Q2`; a quarter's number is its index + 1). Group 1 only; undefined for every other sport and for a module that declares
 *  none. `cfg` is the PARSED cfg (`state.cfg`), which `playPhases` reads. */
export function periodPlanOf(module: AnySportModule, cfg: unknown): string[] | undefined {
  if (!isGroup1(module.key) || cfg === undefined || typeof module.playPhases !== "function") return undefined;
  return module.playPhases(cfg as never).filter((p) => !PHASES_WITHOUT_CLOCK.has(p));
}

// ---------------------------------------------------------------------------------------------------------------------
// The event's own time (R33, R39)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The minute label of an event stamped `at`, WITHOUT the `'` the design adds (R33, R39). It is the minute BEING PLAYED
 * (`minutePlayed`), the pad's own (owner, 2026-12-27: a goal's minute reads the same everywhere): 23:10 on the clock is
 * the 24th minute. The stream overlay, the public live score and the public timeline read it here.
 *  - football — `38:05` → `"39"`, `45+2:10` → `"45+3"`, each quarter by the same table;
 *  - field hockey — over the whole match: the seconds before `at.period` are the nominal lengths of the plan's periods
 *    before it, from `nominalSecondsOf` (the clock cell's own source; P17), so OT2 includes OT1. Hockey plays no added
 *    time, so a capped `15+` clock stays in the period's last minute and never reads into the next period's;
 *  - ice hockey — none (`periodTimeOf` is its time).
 * `null` when the period is unknown to the plan, or a length is unknown.
 */
export function minuteOf(sportKey: string, state: unknown, at: GameAt, periodPlan: readonly string[] | undefined): string | null {
  if (sportKey === "football") {
    const cfg = isRecord(state) ? state.cfg : undefined;
    const matchTime = matchTimeOf(cfg);
    if (!clockPeriodsOf(matchTime).includes(at.period)) return null;
    return matchMinuteFigures(at, matchTime);
  }
  if (sportKey === "hockey") {
    const at1 = periodPlan?.indexOf(at.period) ?? -1;
    if (periodPlan === undefined || at1 < 0) return null;
    let start = 0;
    for (const period of periodPlan.slice(0, at1)) {
      const nominal = nominalSecondsOf(state, period);
      if (nominal === undefined) return null;
      start += nominal;
    }
    const length = nominalSecondsOf(state, at.period);
    if (length === undefined) return null;
    return String(minutePlayed({ start, length }, at.elapsed).minute);
  }
  return null;
}

/** R39, ice hockey: the event's own `at` — the period plus the seconds into it, drawn `P2 07:23` — as recorded. None in a phase without a
 *  match clock: a penalty before the start or in the shoot-out has no time of the match, as `minuteOf` has none there. */
export function periodTimeOf(sportKey: string, at: GameAt): { period: string; elapsed: number } | undefined {
  return sportKey === "icehockey" && !PHASES_WITHOUT_CLOCK.has(at.period) ? { period: at.period, elapsed: at.elapsed } : undefined;
}

/** A group 1 event type whose slab or scorer line draws its time: a goal, a card, a penalty, a suspension, a set piece. */
export function isTimedEvent(sportKey: string, type: string): boolean {
  if (sportKey === "football") return type === "football.goal" || type === "football.card" || type === "football.penalty";
  if (isPeriodSport(sportKey)) {
    return type === `${sportKey}.goal` || type === `${sportKey}.suspension.start` || type === `${sportKey}.set_piece`;
  }
  return false;
}

/** M4: the awarded minutes of a suspension start — the record's own ?? the resolved cfg's class minutes (the engine's
 *  precedence, `period/kernel.ts`), `null` for a rest-of-match class. `undefined` for an undeclared class with none awarded
 *  (the engine times it at 0; nothing honest to draw). */
export function suspensionMinutesOf(state: unknown, payload: unknown): number | null | undefined {
  if (!isRecord(payload)) return undefined;
  if (typeof payload.minutes === "number") return payload.minutes;
  const cfg = isRecord(state) ? state.cfg : undefined;
  const suspensions = isRecord(cfg) ? cfg.suspensions : undefined;
  const classes = isRecord(suspensions) ? suspensions.classes : undefined;
  const cls = isRecord(classes) && typeof payload.class === "string" ? classes[payload.class] : undefined;
  if (!isRecord(cls)) return undefined;
  return typeof cls.minutes === "number" ? cls.minutes : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// Counts read off the folded STATE (P4: football's `summary.detail` omits cards, so these cannot ride the summary)
// ---------------------------------------------------------------------------------------------------------------------

type CardCounts = NonNullable<OverlayLiveData["footballCards"]>;

/** Football's cards per colour per side, counted over `state.cards`; all zeros when there is none, `undefined` for every
 *  other sport. The YELLOW / RED rows the design draws come from the module's own `playerStats` predicates (R34): a
 *  `second_yellow` is counted under its own colour here and is a yellow AND a red there. */
export function footballCardsOf(sportKey: string, folded: Pick<FoldedFixture, "state">): CardCounts | undefined {
  if (sportKey !== "football") return undefined;
  const cards = isRecord(folded.state) && Array.isArray(folded.state.cards) ? folded.state.cards : [];
  const out: CardCounts = { yellow: [0, 0], second_yellow: [0, 0], red: [0, 0] };
  for (const card of cards) {
    if (!isRecord(card)) continue;
    const seat: 0 | 1 | undefined = card.side === "home" ? 0 : card.side === "away" ? 1 : undefined;
    const colour = card.color;
    if (seat === undefined || (colour !== "yellow" && colour !== "second_yellow" && colour !== "red")) continue;
    out[colour][seat]++;
  }
  return out;
}

/** I7 (P20): PIM per side — Σ over the folded `state.cardLog` of `cls.pim ?? cls.minutes ?? 0` by the cfg's class table, the
 *  expression of the engine's own `pimOf` (unexported) and `sideMetrics`; the test pins it equal to the module's own
 *  `standingsDelta(...).metrics.pim`. `undefined` for a sport with no suspension table (football) or a cfg with
 *  `suspensions: null`. */
export function penaltyMinutesOf(state: unknown): [number, number] | undefined {
  if (!isRecord(state) || !Array.isArray(state.cardLog)) return undefined;
  const cfg = state.cfg;
  const suspensions = isRecord(cfg) ? cfg.suspensions : undefined;
  const classes = isRecord(suspensions) ? suspensions.classes : undefined;
  if (!isRecord(classes)) return undefined;
  const pim: [number, number] = [0, 0];
  for (const entry of state.cardLog) {
    if (!isRecord(entry)) continue;
    const seat: 0 | 1 | undefined = entry.side === "home" ? 0 : entry.side === "away" ? 1 : undefined;
    const cls = typeof entry.classKey === "string" ? classes[entry.classKey] : undefined;
    if (seat === undefined || !isRecord(cls)) continue;
    pim[seat] += typeof cls.pim === "number" ? cls.pim : typeof cls.minutes === "number" ? cls.minutes : 0;
  }
  return pim;
}

/** M6: the period kernel's newest stamp, `state.asOf` — `null` before any stamped event; `undefined` for football (no timers
 *  this round, R35) and every other sport. */
export function clockAsOfOf(sportKey: string, state: unknown): GameAt | null | undefined {
  if (!isPeriodSport(sportKey)) return undefined;
  const asOf = isRecord(state) ? state.asOf : undefined;
  return isRecord(asOf) && typeof asOf.period === "string" && typeof asOf.elapsed === "number" ? { period: asOf.period, elapsed: asOf.elapsed } : null;
}

// ---------------------------------------------------------------------------------------------------------------------
// The shoot-out
// ---------------------------------------------------------------------------------------------------------------------

/** The shoot-out in IDS (the cache holds ids; `nameShootout` resolves them per read). */
export interface ShootoutIds {
  attempts: number;
  next: Side | null;
  kicks: { seq: number; side: Side; scored: boolean; taker?: string; keeper?: string }[];
}

const SHOOTOUT_TYPE = (sportKey: string): string => (sportKey === "football" ? "football.shootout.kick" : `${sportKey}.shootout.attempt`);

/** Kicks per side before sudden death, from the engine's own declarations: football `cfg.shootoutAttempts` else the rule
 *  key's `whenAbsent` (the module's reader of its private preset, `football.ruleKeys`); a period sport `cfg.shootout.attempts`. */
function shootoutAttemptsOf(module: AnySportModule, cfg: unknown): number | undefined {
  if (!isRecord(cfg)) return undefined;
  if (module.key === "football") {
    if (typeof cfg.shootoutAttempts === "number") return cfg.shootoutAttempts;
    const rule = (module.ruleKeys as Record<string, { whenAbsent?: unknown }> | undefined)?.shootoutAttempts;
    return typeof rule?.whenAbsent === "number" ? rule.whenAbsent : undefined;
  }
  const shootout = cfg.shootout;
  return isRecord(shootout) && typeof shootout.attempts === "number" ? shootout.attempts : undefined;
}

/**
 * The shoot-out, off the folded state and the void-resolved stream: non-null (with `kicks: []`) from the event that enters
 * `SHOOTOUT`, `null` before it and for every sport that is not group 1. A retaken attempt (`void: true`) is dropped — it
 * counts for nothing (`period/shootout.ts`). `next` is the engine's reader over the engine's own kicks (football
 * `footballNextKicker`; a period sport its summary's `shootoutNext`) and `null` once the outcome is decided: the reader is
 * pure over the kicks and would still name a side after the decision (M3).
 */
export function shootoutIdsOf(module: AnySportModule, folded: Pick<FoldedFixture, "state" | "active" | "outcome" | "summary">): ShootoutIds | null {
  if (!isGroup1(module.key)) return null;
  const state = folded.state;
  if (!isRecord(state) || !isRecord(state.shootout) || !Array.isArray(state.shootout.kicks)) return null;
  const attempts = shootoutAttemptsOf(module, state.cfg);
  if (attempts === undefined) return null;
  const type = SHOOTOUT_TYPE(module.key);
  const kicks: ShootoutIds["kicks"] = [];
  for (const event of folded.active) {
    if (event.type !== type || !isRecord(event.payload)) continue;
    const p = event.payload;
    if (p.void === true) continue;
    const side = sideOfEntrant(state, p.by);
    if (side === undefined || typeof p.scored !== "boolean") continue;
    kicks.push({
      seq: event.seq,
      side,
      scored: p.scored,
      ...(typeof p.person === "string" ? { taker: p.person } : {}),
      ...(typeof p.goalkeeper === "string" ? { keeper: p.goalkeeper } : {}),
    });
  }
  let next: Side | null;
  if (folded.outcome !== null) next = null;
  else if (module.key === "football") next = footballNextKicker(state.shootout.kicks as never);
  else {
    const detail = isRecord(folded.summary) ? folded.summary.detail : undefined;
    const raw = isRecord(detail) ? detail.shootoutNext : undefined;
    next = raw === "home" || raw === "away" ? raw : null;
  }
  return { attempts, next, kicks };
}

/** Every person id the shoot-out names, for `overlayPersonOf`'s ONE read. */
export function shootoutPersonIdsIn(ids: ShootoutIds | null | undefined): string[] {
  if (!ids) return [];
  const out = new Set<string>();
  for (const kick of ids.kicks) {
    if (kick.taker !== undefined) out.add(kick.taker);
    if (kick.keeper !== undefined) out.add(kick.keeper);
  }
  return [...out];
}

/** The shoot-out as the wire carries it: each id resolved through consent; an unresolved or withheld name is ABSENT, never an
 *  id. `null` stays `null`. */
export function nameShootout(ids: ShootoutIds | null | undefined, personOf: PersonResolver): OverlayShootout | null | undefined {
  if (ids === undefined) return undefined;
  if (ids === null) return null;
  return {
    attempts: ids.attempts,
    next: ids.next,
    kicks: ids.kicks.map((k): OverlayShootoutKick => {
      const taker = k.taker === undefined ? undefined : personOf(k.taker);
      const keeper = k.keeper === undefined ? undefined : personOf(k.keeper);
      return {
        seq: k.seq,
        side: k.side,
        scored: k.scored,
        ...(taker === undefined ? {} : { taker }),
        ...(keeper === undefined ? {} : { keeper }),
      };
    }),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The scorer list (R59 a, C18, P32)
// ---------------------------------------------------------------------------------------------------------------------

/** One applied goal that names a person, in IDS. Collected in `replayDerived`'s loop, over the whole void-resolved stream. */
export interface ScorerId {
  side: Side;
  personId: string;
  ownGoal?: true;
  minute?: string;
  periodTime?: { period: string; elapsed: number };
}
export type ScorerIds = ScorerId[];

/** An own goal: football's `ownGoal: true` or the period kernel's `kind: "og"` — the GOAL projector's own predicate, shared. */
export const isOwnGoal = (p: Record<string, unknown>): boolean => p.ownGoal === true || p.kind === "og";

/** The scorer entry of one applied goal, or undefined when the goal names nobody. The side is the CREDITED one, the side
 *  whose score the goal raised: the opponent of `by` for an own goal (C18). The time is the same event's own, from the one
 *  `minuteOf` / `periodTimeOf` call. */
export function scorerOfGoal(args: {
  sportKey: string;
  state: unknown;
  payload: unknown;
  periodPlan: readonly string[] | undefined;
}): ScorerId | undefined {
  const { sportKey, state, payload } = args;
  if (!isRecord(payload)) return undefined;
  const personId = sportKey === "football" ? payload.scorer : payload.person;
  const by = sideOfEntrant(state, payload.by);
  if (typeof personId !== "string" || by === undefined) return undefined;
  const own = isOwnGoal(payload);
  const side: Side = own ? (by === "home" ? "away" : "home") : by;
  const at = atOf(payload);
  const minute = at === undefined ? null : minuteOf(sportKey, state, at, args.periodPlan);
  const periodTime = at === undefined ? undefined : periodTimeOf(sportKey, at);
  return {
    side,
    personId,
    ...(own ? { ownGoal: true as const } : {}),
    ...(minute === null ? {} : { minute }),
    ...(periodTime === undefined ? {} : { periodTime }),
  };
}

export function scorerPersonIdsIn(ids: ScorerIds | null | undefined): string[] {
  return ids ? [...new Set(ids.map((s) => s.personId))] : [];
}

/** The scorers as the wire carries them. A goal whose name is unresolved or withheld has NO entry ("no name, no row"). */
export function nameScorers(ids: ScorerIds | null | undefined, personOf: PersonResolver): OverlayScorer[] | null | undefined {
  if (ids === undefined) return undefined;
  if (ids === null) return null;
  const out: OverlayScorer[] = [];
  for (const s of ids) {
    const person = personOf(s.personId);
    if (person === undefined) continue;
    out.push({
      side: s.side,
      person,
      ...(s.ownGoal ? { ownGoal: true as const } : {}),
      ...(s.minute === undefined ? {} : { minute: s.minute }),
      ...(s.periodTime === undefined ? {} : { periodTime: s.periodTime }),
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// intermission (reviews I4, I5, M2; P3, P15, C10)
// ---------------------------------------------------------------------------------------------------------------------

/** The period kernel's own phase on a module state (`state.phase`), or undefined for a sport whose state carries none. The ONE
 *  reader: the interval machine and `derived.breaksOpened` (the phases a break closed and opened) both read it. */
export const phaseOf = (state: unknown): string | undefined =>
  isRecord(state) && typeof state.phase === "string" ? state.phase : undefined;

/** The play events that show the NEXT period under way, whatever its clock says: a goal, a penalty or a shot; a period
 *  sport's goal, set piece or shot. */
function isPlayEvent(sportKey: string, type: string): boolean {
  if (sportKey === "football") return type === "football.goal" || type === "football.penalty" || type === "football.shot";
  return type === `${sportKey}.goal` || type === `${sportKey}.set_piece` || type === `${sportKey}.shot`;
}

/**
 * One step of the interval state machine, taken after the replay applied `event`. Football has no break phase: the HT
 * whistle pushes H2 in the SAME event and the wire then reads the next period at its start, paused (P3), so the clock cell
 * alone cannot say "half-time". This says it, from the engine's own `opensAt` and phase change:
 *  - SET: an applied event that opened a break of a kind other than `after_goal` AND changed `state.phase`, but only when
 *    the active ledger BEFORE it held a `.clock` event (C10: with none, nothing records the next period's start (P15), so
 *    an `HT` cell would sit through a goalless half);
 *  - CLEAR: a `.clock` with `running: true`; a play event; a shoot-out kick or attempt when the interval leads to the
 *    SHOOTOUT; the next phase-changing break (which replaces it); a decided outcome;
 *  - NEVER cleared by: a `.clock` with `running: false` (a Pause, or a Correct made while paused — the pad publishes the
 *    clock on Start, Pause AND Correct), a substitution, a card or a suspension (both legal while the teams are off, P15),
 *    a note.
 * Undo is free: the replay reads the void-resolved stream.
 */
export function stepIntermission(args: {
  sportKey: string;
  current: OverlayIntermission | null;
  event: EventEnvelope;
  /** The seq a break opened by `event` is keyed at (its correction ROOT, R56). */
  rootSeq: number;
  before: unknown;
  after: unknown;
  /** `naturalBreaks.opensAt(event, before, after)` — the SAME call `breaksOpened` reads. */
  opened: readonly string[];
  /** Whether the active ledger BEFORE this event held a `<sport>.clock` event. */
  sawClockBefore: boolean;
  decided: boolean;
}): OverlayIntermission | null {
  const { sportKey, event } = args;
  if (args.decided) return null;
  let next = args.current;
  if (next !== null) {
    const payload = event.payload;
    const startsClock = event.type.endsWith(".clock") && isRecord(payload) && payload.running === true;
    const showsPlay = isPlayEvent(sportKey, event.type);
    const shootoutPlay = next.nextPhase === "SHOOTOUT" && event.type === SHOOTOUT_TYPE(sportKey);
    if (startsClock || showsPlay || shootoutPlay) next = null;
  }
  const kind = args.opened.find((k) => k !== "after_goal");
  const closed = phaseOf(args.before);
  const opening = phaseOf(args.after);
  if (kind !== undefined && closed !== undefined && opening !== undefined && closed !== opening && args.sawClockBefore) {
    next = { seq: args.rootSeq, kind, closedPhase: closed, nextPhase: opening };
  }
  return next;
}

// ---------------------------------------------------------------------------------------------------------------------
// The group 1 bundle: what the cache holds, and the wire it becomes — ONE assembly for the loader and the gallery
// ---------------------------------------------------------------------------------------------------------------------

/** The fold-sourced group 1 facts (loader source `fold`): read off the folded state and the void-resolved stream. IDS inside
 *  (`shootout`); everything else is plain data the cache carries as it is. `{}` for any sport that is not group 1. */
export interface Group1Fold {
  periodPlan?: string[];
  shootout?: ShootoutIds | null;
  footballCards?: NonNullable<OverlayLiveData["footballCards"]>;
  penaltyMinutes?: [number, number];
  clockAsOf?: GameAt | null;
}

export function group1FoldOf(module: AnySportModule, folded: Pick<FoldedFixture, "state" | "active" | "outcome" | "summary">): Group1Fold {
  if (!isGroup1(module.key)) return {};
  const state = folded.state;
  const plan = periodPlanOf(module, isRecord(state) ? state.cfg : undefined);
  const cards = footballCardsOf(module.key, folded);
  const pim = penaltyMinutesOf(state);
  const asOf = clockAsOfOf(module.key, state);
  return {
    ...(plan === undefined ? {} : { periodPlan: plan }),
    shootout: shootoutIdsOf(module, folded),
    ...(cards === undefined ? {} : { footballCards: cards }),
    ...(pim === undefined ? {} : { penaltyMinutes: pim }),
    ...(asOf === undefined ? {} : { clockAsOf: asOf }),
  };
}

/** The window-sourced group 1 facts `replayDerived` answers (and `decidedSeq` / `decidedType`, which every sport has). */
export interface ReplayFacts {
  intermission?: OverlayIntermission | null;
  decidedSeq?: number | null;
  decidedType?: string | null;
  scorerIds?: ScorerIds | null;
}

export type Group1Wire = Pick<
  OverlayLiveData,
  | "intermission"
  | "shootout"
  | "footballCards"
  | "penaltyMinutes"
  | "periodPlan"
  | "clockAsOf"
  | "decidedSeq"
  | "decidedType"
  | "scorers"
>;

/** Every person id the group 1 wire will name, for `overlayPersonOf`'s ONE read. */
export function group1PersonIdsIn(fold: Group1Fold, replay: ReplayFacts): string[] {
  return [...new Set([...shootoutPersonIdsIn(fold.shootout), ...scorerPersonIdsIn(replay.scorerIds)])];
}

/** The group 1 wire for one read: the fold facts as they are, the replay facts as they are, and the two person-bearing ones
 *  named through consent. A key is present iff its fact is known (`undefined` = this sport has none / nothing folded). */
export function group1WireOf(args: { fold: Group1Fold; replay: ReplayFacts; personOf: PersonResolver }): Group1Wire {
  const { fold, replay, personOf } = args;
  const shootout = nameShootout(fold.shootout, personOf);
  const scorers = nameScorers(replay.scorerIds, personOf);
  return {
    ...(replay.intermission === undefined ? {} : { intermission: replay.intermission }),
    ...(shootout === undefined ? {} : { shootout }),
    ...(fold.footballCards === undefined ? {} : { footballCards: fold.footballCards }),
    ...(fold.penaltyMinutes === undefined ? {} : { penaltyMinutes: fold.penaltyMinutes }),
    ...(fold.periodPlan === undefined ? {} : { periodPlan: fold.periodPlan }),
    ...(fold.clockAsOf === undefined ? {} : { clockAsOf: fold.clockAsOf }),
    ...(replay.decidedSeq === undefined ? {} : { decidedSeq: replay.decidedSeq }),
    ...(replay.decidedType === undefined ? {} : { decidedType: replay.decidedType }),
    ...(scorers === undefined ? {} : { scorers }),
  };
}
