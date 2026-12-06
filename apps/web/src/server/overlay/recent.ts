// The surviving ledger tail → `OverlayLiveData.recent` (stream overlay W2
// Task 1, design §3.2). The overlay polls ONE endpoint, so anything the moment
// slab needs has to arrive on that payload or it does not arrive at all.
//
// WHY THIS EXISTS RATHER THAN REUSING THE TIMELINE. `buildTimeline`
// (server/public-site/timeline.ts) already produces a consent-resolved,
// void-resolved ledger projection, and `loadMatchCentre` already runs it on
// this very fixture inside the `publicFixture` call `load.ts` makes. It was
// measured against this need before this file was written and it cannot serve
// it: `TimelineLine` carries no raw event type, `TIMELINE_KEY_FOR` is
// deliberately many-to-one (the three set-based sports share one rally key,
// both hockeys share one goal key) so the key cannot be inverted, and cricket
// has NO entry in that table at all. A moment must tell a six from a four; the
// timeline is built to tell a sentence.
//
// WHAT IS AND IS NOT DONE HERE. This module projects; it never decides what is
// worth showing. Every surviving module event in the window is carried with the
// engine's own type string, including types no projector knows — the moment
// allowlist (`lib/overlay-moments.ts`, Task 2) is the only allowlist, and it
// runs on the client. A projector that silently dropped a type would make that
// allowlist unable to see it.
import "server-only";
import type postgres from "postgres";
import {
  CoreSettle,
  REPLAY_LINEUP_POLICY,
  initSquads,
  isLineupEventType,
  kernelOwnsEvent,
  outcomeOf,
  reduceLineupEventFor,
  resolveVoids,
  summaryOf,
  type EventEnvelope,
  type LevelWithdrawal,
  type LineupPair,
  type ScoreSummary,
  type Settlement,
  type SquadState,
  type TimeCall,
} from "@seazn/engine/core";
import { admittedLevelWithdrawal } from "@/lib/level-withdrawal";
import { foldedFactsOf, kernelFactsOf, timeCallOf } from "@/lib/folded-facts";
import { breakSizeOf, type AnySportModule } from "@seazn/engine/sport";
import type { BreakOpened } from "@/lib/sponsor-plan";
import { foldMatch } from "@seazn/engine/core";
import { activeInnings, chaseTarget, deriveCricketScorecard, type CricketScorecard, type CricketState } from "@seazn/engine/sports/cricket";
import {
  highlightsFromScorecard,
  lastClosedOverFromScorecard,
  liveFromScorecard,
  scoringStartedFromScorecard,
  tossFromScorecard,
  type OverlayClosedOver,
  type OverlayCricketCrease,
  type OverlayCricketInningsBreak,
  type OverlayCricketLive,
  type OverlayCricketToss,
  type OverlayHighlights,
} from "@/lib/overlay-cricket";
import { servingSide, setBreakdown } from "@/lib/public-site";
import { log } from "@/server/logger";
import { derivedHookOf } from "./board-derived";
import { readPublicLineups } from "@/server/public-site/public-lineups";
import { omit } from "@/lib/omit";
import type { OverlayIntermission } from "@/components/public-site/live-score-data";
import {
  atOf,
  isGroup1,
  isOwnGoal,
  isTimedEvent,
  minuteOf,
  periodPlanOf,
  periodTimeOf,
  phaseOf,
  scorerOfGoal,
  stepIntermission,
  suspensionMinutesOf,
  type ScorerIds,
} from "./clock-sport";
import {
  OVERLAY_RECENT_WINDOW,
  type RecentBreakOpened,
  type RecentDerived,
  type RecentEvent,
  type RecentPayload,
  type RecentPerson,
} from "@/lib/overlay-recent-types";

type Sql = ReturnType<typeof postgres>;

interface ProjectCtx {
  sideOf: (entrantId: unknown) => 0 | 1 | undefined;
  personOf: (id: unknown) => RecentPerson | undefined;
}
type Project = (payload: Record<string, unknown>, ctx: ProjectCtx) => RecentPayload;

/** Drops the keys a projector left `undefined`, so an absent fact is ABSENT on
 *  the wire rather than an explicit `null` the client has to re-test for. */
const strip = (o: RecentPayload): RecentPayload =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as RecentPayload;

/** `CricketBall` / the super-over's identical twin (cricket.ts: both keys share
 *  ONE schema object). It records a striker, a non-striker and a bowler but NO
 *  entrant, so there is no side to name — the batting side is a property of the
 *  innings, not of the delivery, and guessing one here would be a second
 *  authority for it. The person named is the DISMISSED batter: the only one of
 *  the three the moment line is about. Since per-sport overlay T6b a wicket also
 *  names its bowler (where credited) and its fielder, for the out panel. */
const ball: Project = (p, ctx) => {
  const bat = (p.runs as { bat?: unknown } | undefined)?.bat;
  const wicket = p.wicket as { kind?: unknown; out?: unknown; fielder?: unknown; bowlerCredited?: unknown } | undefined;
  return strip({
    runs: typeof bat === "number" ? bat : undefined,
    boundary: p.boundary === 4 || p.boundary === 6 ? p.boundary : undefined,
    wicketKind: typeof wicket?.kind === "string" ? wicket.kind : undefined,
    person: wicket === undefined ? undefined : ctx.personOf(wicket.out),
    // Per-sport overlay T6b (the out panel's second line): the bowler ONLY where the engine credits him — its own
    // `bowlerCredited`, never a re-typed list of modes — and the fielder the wicket names.
    bowler: wicket?.bowlerCredited === true ? ctx.personOf(p.bowler) : undefined,
    fielder: wicket === undefined ? undefined : ctx.personOf(wicket.fielder),
  });
};

/** `FootballGoal` and `PeriodGoal` in one projector, because the two schemas
 *  agree on everything this reads except the scorer's key: football calls it
 *  `scorer`, the period kernel calls it `person`. An own goal is football's
 *  `ownGoal: true` OR the period kernel's `kind: "og"` — both are declared, and
 *  `og` is valid there regardless of `cfg.goalKinds` (period/kernel.ts). */
const goal: Project = (p, ctx) =>
  strip({
    side: ctx.sideOf(p.by),
    person: ctx.personOf(p.scorer ?? p.person),
    kind: typeof p.kind === "string" ? p.kind : undefined,
    ownGoal: isOwnGoal(p),
    penalty: p.penalty === true,
  });

const card: Project = (p, ctx) =>
  strip({
    side: ctx.sideOf(p.by),
    person: ctx.personOf(p.person),
    colour: typeof p.color === "string" ? p.color : undefined,
  });

const suspension: Project = (p, ctx) =>
  strip({
    side: ctx.sideOf(p.by),
    person: ctx.personOf(p.person),
    class: typeof p.class === "string" ? p.class : undefined,
    // Groups 1-2 G2 (P9): the reason as the scorer wrote it; the awarded minutes ride `derived.suspensionMinutes`.
    reason: typeof p.reason === "string" ? p.reason : undefined,
  });

/** `FootballPenalty` (an open-play penalty; its `outcome` excludes `scored` — a scored one is a goal with `penalty: true`).
 *  The taker is the person named; the goalkeeper is not (the slab is about the taker). */
const penalty: Project = (p, ctx) =>
  strip({
    side: ctx.sideOf(p.by),
    person: ctx.personOf(p.taker),
    outcome: typeof p.outcome === "string" ? p.outcome : undefined,
  });

/** `<key>.set_piece` (FIH penalty corner / stroke, IIHF penalty shot): the kind and the outcome are both as recorded; the
 *  outcome is optional on the engine's schema, so it is absent on the wire when the scorer never resolved it. */
const setPiece: Project = (p, ctx) =>
  strip({
    side: ctx.sideOf(p.by),
    person: ctx.personOf(p.person),
    setPiece: typeof p.kind === "string" ? p.kind : undefined,
    outcome: typeof p.outcome === "string" ? p.outcome : undefined,
  });

/** `football.shootout.kick` and `<key>.shootout.attempt` share one projection: who took it, for which side, and whether it
 *  scored. Groups 1-2 G3: and whether it was a RETAKE — the period kernel's `void: true` (a defender's foul; the tally ignores
 *  it), carried only when true, so the moment layer airs nothing for a kick that did not count. */
const shootoutKick: Project = (p, ctx) =>
  strip({
    side: ctx.sideOf(p.by),
    person: ctx.personOf(p.person),
    scored: typeof p.scored === "boolean" ? p.scored : undefined,
    void: p.void === true ? true : undefined,
  });

/** `NestedPoint` — `meta.kind` is the SHOT type ("ace", "double_fault",
 *  "winner", "ue"), not the point's outcome. */
const point: Project = (p, ctx) => {
  const kind = (p.meta as { kind?: unknown } | undefined)?.kind;
  return strip({
    side: ctx.sideOf(p.by),
    person: ctx.personOf(p.scorer),
    kind: typeof kind === "string" ? kind : undefined,
  });
};

/** `SetBasedRally` — the side is `wonBy`, NOT `by`. `server` is a PersonId and
 *  is deliberately not read: the moment is about who won the rally. */
const rally: Project = (p, ctx) =>
  strip({ side: ctx.sideOf(p.wonBy), person: ctx.personOf(p.scorer) });

/** `SetBasedTimeout` — the side that CALLED it (`by`, an entrant). Groups 1-2 G5b I-1: the set design's timeout card names it. The FIVB
 *  TECHNICAL timeout (`technical: true`, automatic at 8 and 16) is no side's call: the pad still attributes it to a side, and naming that
 *  side on air would credit a side with a stoppage the rules took, so it carries no side. */
const timeout: Project = (p, ctx) => strip({ side: p.technical === true ? undefined : ctx.sideOf(p.by) });

/** `BoardgameResult` (chess) — group 3 H2 (R18). The side is the WINNER's (`winner`, an entrant id; absent or null for a draw), the
 *  method as recorded (`checkmate`, `agreement`, ...), and `outcome` the engine's own rule for what the event decides
 *  (`decideResult`): a named winner is a "win"; no winner is a "draw" — a drawn game the stage sends to the tie-break included,
 *  because the DRAW is what the result says and the tie-break is a later event — EXCEPT a double forfeit, which is a double
 *  walkover (nobody advances) and so no draw at all: no `outcome`. `winnerPerson` is NEVER read: the slab is about the game, and
 *  a person is asked of the consent resolver only for what a moment names (`personIdsIn` runs these very projectors). */
const chessResult: Project = (p, ctx) =>
  strip({
    side: ctx.sideOf(p.winner),
    method: typeof p.method === "string" ? p.method : undefined,
    outcome: p.method === "double_forfeit" ? undefined : typeof p.winner === "string" ? "win" : "draw",
  });

/** `CarromBoardSummary` — group 3 H3 (R18). The side is the board's WINNER (`winner`, an entrant id), the person the QUEEN COVERER
 *  (`queenBy`, consent-resolved; absent when the scorer named none or the resolver withholds). The BREAKER (`breaker`) is never
 *  read: the slab is about the board, and a person is asked of the consent resolver only for what a moment names — `personIdsIn`
 *  runs these very projectors, so the breaker's id is never collected, resolved or sent. A board's points and queen credit are
 *  engine facts the ledger does not record (the cap and the Law 53 rules decide them): they ride `derived.carromBoard`. */
const carromBoard: Project = (p, ctx) => strip({ side: ctx.sideOf(p.winner), person: ctx.personOf(p.queenBy) });

/** `CarromGameAdjust` — group 3 H3 (R18, R45). `side` is the side whose game score MOVED (`entrantId`), `delta` the signed change and
 *  `reason` the umpire's, all as recorded. `offender` is the side the adjustment is AGAINST, which is `side` only for a deduction:
 *  the scorer's `offendingEntrantId` when it names one of the fixture's sides (the engine's step 1), else the docked side for a
 *  deduction (`delta < 0`, step 2), else — a CREDIT — the OTHER side of the fixture (step 3). The engine's `discipline.extractCards`
 *  answers `entrantId` when its ledger names only one entrant (step 4, because it holds no fixture); the overlay holds both sides
 *  of its fixture and must not copy that, so it answers the other side. `person` is the player the adjustment concerns. */
const carromAdjust: Project = (p, ctx) => {
  const side = ctx.sideOf(p.entrantId);
  const delta = typeof p.delta === "number" && Number.isFinite(p.delta) && p.delta !== 0 ? p.delta : undefined;
  const named = ctx.sideOf(p.offendingEntrantId);
  const offender: 0 | 1 | undefined =
    named ?? (side === undefined || delta === undefined ? undefined : delta < 0 ? side : side === 0 ? 1 : 0);
  return strip({
    side,
    delta,
    reason: typeof p.reason === "string" && p.reason !== "" ? p.reason : undefined,
    offender,
    person: ctx.personOf(p.person),
  });
};

/** `GenericScore` — group 3 H4 (R18), generic's one scoring action. `side` is the side that pressed (`by`), `points` the press's
 *  SIGNED size as recorded (a correction of -2 is -2: the sign is the fact, so a consumer can tell a press from a take-back), and
 *  `person` the credited player — generic's `person` is a free string the engine never checks against a line-up, so only an id the
 *  consent resolver names is carried (`personIdsIn` runs this very projector, so the resolver sees the credited id and nothing
 *  else). The decided `generic.result` card has no projector: its outcome rides the producers. */
const genericScore: Project = (p, ctx) =>
  strip({
    side: ctx.sideOf(p.by),
    points: typeof p.points === "number" && Number.isFinite(p.points) && p.points !== 0 ? p.points : undefined,
    person: ctx.personOf(p.person),
  });

/**
 * Keyed by the ENGINE'S OWN recorded type string, never by a module's declared
 * `eventSchemas` — only eight of the eleven modules declare that record at all,
 * so a table derived from the declarations would silently cover part of the
 * catalogue (the same reasoning `lib/timeline-keys.ts` states for its table).
 *
 * A type ABSENT here is not dropped: it is carried with an empty payload (see
 * `projectRecent`), because the allowlist lives in the moment layer.
 */
export const RECENT_PROJECT: Readonly<Record<string, Project>> = {
  "cricket.ball": ball,
  "cricket.superover.ball": ball,
  "football.goal": goal,
  "football.card": card,
  "football.penalty": penalty,
  "football.shootout.kick": shootoutKick,
  "hockey.goal": goal,
  "hockey.suspension.start": suspension,
  "hockey.set_piece": setPiece,
  "hockey.shootout.attempt": shootoutKick,
  "icehockey.goal": goal,
  "icehockey.suspension.start": suspension,
  "icehockey.set_piece": setPiece,
  "icehockey.shootout.attempt": shootoutKick,
  "tennis.point": point,
  "badminton.rally": rally,
  "tabletennis.rally": rally,
  "volleyball.rally": rally,
  "badminton.timeout": timeout,
  "tabletennis.timeout": timeout,
  "volleyball.timeout": timeout,
  "boardgame.result": chessResult,
  "carrom.board.summary": carromBoard,
  "carrom.game.adjust": carromAdjust,
  "generic.score": genericScore,
};

/**
 * The surviving module events the overlay carries, oldest first.
 *
 * `resolveVoids` runs HERE even though the caller's usual source
 * (`FoldedFixture.active`) is already resolved. Resolving twice is a no-op —
 * nothing references a void once the pair is gone — and the alternative is a
 * projection whose correctness depends on a property of its argument that
 * nothing checks. A struck goal reaching the overlay would be announced on air.
 *
 * `core.*` and the five `core.lineup.*` types are excluded: a void, a note, a
 * suspension of play or a substitution is not a moment, and `core.void` in
 * particular must never be carried (it is what removed something).
 */
export function recentWindow(
  active: readonly EventEnvelope[],
  window = OVERLAY_RECENT_WINDOW,
): EventEnvelope[] {
  return resolveVoids(active)
    .filter((e) => !e.type.startsWith("core.") && !isLineupEventType(e.type))
    .slice(-window);
}

/**
 * Per-sport overlay T3 (R56, Calls R40 rule 9) — the ONE root function. R55's atomic Correct writes a `core.void` of the
 * old event and its replacement in one transaction, the replacement naming the event it replaces (`replaces_event_id`,
 * carried as the envelope's `replaces`). This follows those links over the ledger it is given (the BOUNDED fold's, so
 * every machine answers the same for one `last_seq`) to an event that replaces nothing, and answers that event's seq: a
 * correction of a correction lands on the original.
 *
 * Every seq a moment or a server key is derived from goes through it, at the place that key is minted: the window's
 * `rootSeq`, the natural breaks' seq (so the sponsor's moment id and its `sponsor_assignments` row stay the original
 * break's), the window seqs the planner reads, and the groups plan's `decidedSeq`. Never in the client.
 *
 * A link naming an event this ledger does not hold (impossible: the FK and the void sit in the same ledger) stops the
 * walk where it is, and so does a cycle — the seq it reached is answered rather than a loop.
 */
export function correctionRootOf(
  envelopes: readonly (EventEnvelope & { replaces?: string })[],
): (seq: number) => number {
  const seqOfId = new Map<string, number>();
  const replacedBy = new Map<number, string>();
  for (const e of envelopes) {
    seqOfId.set(e.id, e.seq);
    if (e.replaces !== undefined) replacedBy.set(e.seq, e.replaces);
  }
  return (seq) => {
    let at = seq;
    const visited = new Set<number>([at]);
    for (;;) {
      const link = replacedBy.get(at);
      const next = link === undefined ? undefined : seqOfId.get(link);
      if (next === undefined || visited.has(next)) return at;
      visited.add(next);
      at = next;
    }
  };
}

function projectRecent(
  window: readonly EventEnvelope[],
  sides: readonly [string, string],
  personOf: (id: unknown) => RecentPerson | undefined,
  derived?: ReadonlyMap<number, RecentDerived>,
  rootOf?: (seq: number) => number,
): RecentEvent[] {
  const sideOf = (id: unknown): 0 | 1 | undefined =>
    id === sides[0] ? 0 : id === sides[1] ? 1 : undefined;
  return window.map((e) => {
    const project = RECENT_PROJECT[e.type];
    const payload = project
      ? project((e.payload ?? {}) as Record<string, unknown>, { sideOf, personOf })
      : {};
    const d = derived?.get(e.seq);
    const root = rootOf?.(e.seq) ?? e.seq;
    return {
      seq: e.seq,
      type: e.type,
      at: e.recordedAt,
      payload,
      ...(d ? { derived: d } : {}),
      ...(root !== e.seq ? { rootSeq: root } : {}),
    };
  });
}

/**
 * The person ids this window will actually PUBLISH — collected by running the
 * projectors themselves with a resolver that records what it is asked for.
 *
 * Deliberately not a list of payload keys. A hand-maintained
 * `["scorer", "person", "striker", …]` drifts from the projectors in both
 * directions, and both are defects: too many ids is a privacy floor breached
 * (a cricket ball names a striker, a non-striker and a bowler, and only the
 * dismissed batter is ever spoken), too few is a moment that silently loses its
 * name. Running the real projectors makes the two impossible to disagree.
 */
export function personIdsIn(
  window: readonly EventEnvelope[],
  sides: readonly [string, string],
): string[] {
  const asked = new Set<string>();
  projectRecent(window, sides, (id) => {
    if (typeof id === "string") asked.add(id);
    return undefined;
  });
  return [...asked];
}

export function buildOverlayRecent(args: {
  active: readonly EventEnvelope[];
  sides: readonly [string, string];
  personOf: (id: unknown) => RecentPerson | undefined;
  window?: number;
  /** From `replayDerived`. Omitted for a sport with no sets, and for any caller
   *  that only needs the recorded facts. */
  derived?: ReadonlyMap<number, RecentDerived>;
  /** R56: `correctionRootOf` over the ledger the window came from. Each corrected event carries its root as `rootSeq`. */
  rootOf?: (seq: number) => number;
}): RecentEvent[] {
  return projectRecent(
    recentWindow(args.active, args.window),
    args.sides,
    args.personOf,
    args.derived,
    args.rootOf,
  );
}

// ---------------------------------------------------------------------------
// `derived` — the two facts the ledger does not record (W2 Task 1 Step 7).
//
// "Set point" is not an event at any fidelity band anyone streams at (W2-F4),
// so the only honest way to know one is to ASK THE MODULE what would happen if
// the next point went each way. That keeps every set rule, tiebreak length and
// deciding-set variation inside the engine, where they already live and are
// already tested — this file contains no scoring rule of any sport.
//
// The replay's SHAPE is `buildTimeline`'s derived pass, deliberately: one
// incremental walk applying each event once, diffing `module.summary`, and
// degrading by STOPPING where the module refuses rather than throwing. A
// per-prefix `foldMatch` would be O(n²) over the same ledger and would have no
// way to report where it gave up.
// ---------------------------------------------------------------------------

/** The synthetic "next point for this side", per kernel that records one. A
 *  sport absent here has no point to probe, and that is the whole answer for
 *  it — football's goal is not a point in this sense. */
const PROBE_POINT: Readonly<Record<string, (by: string) => { type: string; payload: Record<string, unknown> }>> = {
  tennis: (by) => ({ type: "tennis.point", payload: { by } }),
  badminton: (by) => ({ type: "badminton.rally", payload: { wonBy: by } }),
  tabletennis: (by) => ({ type: "tabletennis.rally", payload: { wonBy: by } }),
  volleyball: (by) => ({ type: "volleyball.rally", payload: { wonBy: by } }),
};

const closedCount = (summary: unknown, sportKey: string): number =>
  (setBreakdown(summary, sportKey)?.sets ?? []).filter((set) => set.closed).length;

/** Tennis only: `detail.games` is the running GAME score within the set, which
 *  is what a break is measured in (nested/kernel.ts). */
const gamesOf = (summary: unknown): { home: number; away: number } | null => {
  const detail = (summary as { detail?: unknown } | null)?.detail;
  if (typeof detail !== "object" || detail === null) return null;
  const games = (detail as { games?: unknown }).games;
  if (typeof games !== "object" || games === null) return null;
  const { home, away } = games as Record<string, unknown>;
  return typeof home === "number" && typeof away === "number" ? { home, away } : null;
};

/**
 * The set this event CLOSED, if any.
 *
 * Reads `setBreakdown` rather than `summary.detail.sets` directly, so the
 * overlay, the timeline, the Sets tab and the live score all agree on what
 * counts as a set for a given sport — `GAME_UNIT_SPORTS` lives there and
 * nowhere else.
 *
 * `home >= away` credits a drawn set to home, which is `derivedLines`'s own
 * convention in `timeline.ts`. A closed set cannot be level in any sport that
 * carries one, so the branch is unreachable; the two surfaces agreeing matters
 * more than picking a different unreachable answer.
 */
export function diffClosedSets(
  before: unknown,
  after: unknown,
  sportKey: string,
): RecentDerived["setWon"] | undefined {
  const b = setBreakdown(before, sportKey)?.sets ?? [];
  const a = setBreakdown(after, sportKey)?.sets ?? [];
  for (let i = 0; i < a.length; i++) {
    const set = a[i]!;
    if (!set.closed || b[i]?.closed === true) continue;
    return { set: i + 1, winner: set.home >= set.away ? 0 : 1, home: set.home, away: set.away };
  }
  return undefined;
}

type PointState = Omit<NonNullable<RecentDerived["pointState"]>, "fresh">;
const RANK: Record<PointState["kind"], number> = { match: 3, set: 2, break: 1 };

function probePointState(args: {
  sportKey: string;
  module: AnySportModule;
  state: unknown;
  squads: SquadState;
  sides: readonly [string, string];
  after: EventEnvelope;
  /** W7a (engine 12.0.0): the replay's active Time. A time-called match is decided, so it is at no point state either. */
  timeCall: TimeCall | null;
}): PointState | undefined {
  const { sportKey, module, state, squads, sides, after, timeCall } = args;
  const make = PROBE_POINT[sportKey];
  if (!make) return undefined;
  // A decided match is at no point state: the slab must not announce a match
  // point after the handshake (W7a: nor after a Time, which the module never sees).
  if (timeCall !== null || module.outcome(state) !== null) return undefined;

  // `summaryOf` like every summary reader: no outcome above means no level result for a withdrawal to be admitted
  // over (PF-1), and a probe is a module-level hypothetical the kernel never folded — both carry no withdrawal.
  const now = summaryOf(module, foldedFactsOf({ state, settlement: null, levelWithdrawal: null, timeCall }));
  const closedNow = closedCount(now, sportKey);
  const serving = servingSide(now);
  const gamesNow = gamesOf(now);

  let best: PointState | undefined;
  for (const side of [0, 1] as const) {
    const probe = make(sides[side]!);
    // DERIVED FROM THE MODULE'S OWN DECLARATIONS. Only eight of the eleven
    // modules declare `eventSchemas` at all, and a probe of a type a module
    // never declared is a fabricated event — `apply` may accept it and fold
    // something meaningless.
    if (!(probe.type in (module.eventSchemas ?? {}))) return undefined;
    const env: EventEnvelope = {
      id: "overlay-probe",
      fixtureId: after.fixtureId,
      seq: after.seq + 1,
      type: probe.type,
      payload: probe.payload,
      recordedAt: after.recordedAt,
      recordedBy: null,
    };
    let next: unknown;
    try {
      next = module.apply(state as never, env as never, { strict: false, squads });
    } catch {
      // This side cannot legally take the next point from here (a tennis
      // game-award state, an expedite rule). Not a failure — just no answer.
      continue;
    }
    const then = summaryOf(module, foldedFactsOf({ state: next as never, settlement: null, levelWithdrawal: null, timeCall }));
    let kind: PointState["kind"] | undefined;
    if (module.outcome(next as never)?.kind === "win") kind = "match";
    else if (closedCount(then, sportKey) > closedNow) kind = "set";
    else if (
      sportKey === "tennis" &&
      serving !== null &&
      serving !== (side === 0 ? "home" : "away") &&
      gamesNow !== null
    ) {
      const key = side === 0 ? "home" : "away";
      if ((gamesOf(then)?.[key] ?? 0) > gamesNow[key]) kind = "break";
    }
    if (kind && (best === undefined || RANK[kind] > RANK[best.kind])) best = { kind, side };
  }
  return best;
}

/**
 * The dismissed batter's figures, read off the state AFTER the ball that got
 * them — so the dismissal delivery is counted, which is how a scorecard reads.
 *
 * `activeInnings` is the engine's own public mirror of "which innings is being
 * played" (exported for exactly this reason), so a super-over dismissal reads
 * the super over's innings rather than the main card's last one.
 *
 * `fine` is null on a COARSE innings, and `undefined` is then the whole answer:
 * a band-0 or band-1 ledger records no per-batter tally, and `0 (0)` on air
 * would be a fabricated score rather than a missing one.
 */
function batterFigures(
  sportKey: string,
  state: unknown,
  payload: unknown,
): { runs: number; balls: number } | undefined {
  if (sportKey !== "cricket") return undefined;
  const out = (payload as { wicket?: { out?: unknown } } | null)?.wicket?.out;
  if (typeof out !== "string") return undefined;
  const s = state as { innings?: unknown; superOver?: unknown } | null;
  if (typeof s !== "object" || s === null || !Array.isArray(s.innings)) return undefined;
  const innings = activeInnings(s as Parameters<typeof activeInnings>[0]).list.at(-1) as
    | { fine?: { batterRuns?: Record<string, number>; batterBalls?: Record<string, number> } | null }
    | undefined;
  const fine = innings?.fine;
  if (!fine) return undefined;
  return { runs: fine.batterRuns?.[out] ?? 0, balls: fine.batterBalls?.[out] ?? 0 };
}

export interface DerivedReplay {
  bySeq: Map<number, RecentDerived>;
  /** False when the module refused the ledger part-way: annotations beyond that
   *  point are ABSENT, not proven not to exist. Reported through the `log.warn`
   *  below as well; the overlay's moments read `bySeq` alone. */
  complete: boolean;
  /**
   * R4 sponsors on stream (spec 2026-10-27 §3.1, §3.2): every natural break the WHOLE fixture's surviving events opened,
   * ascending seq, each sized by the sport's own declaration (`breakSizeOf`). The sponsor planner's `breaks` input: the
   * Normal dial counts every minor of the fixture (plan P2), so this is not limited to the `recent` window. Empty for a
   * sport that declares none (boardgame, generic).
   */
  breaks: BreakOpened[];
  /**
   * True only when `breaks` is the WHOLE fixture's: the replay ran to the end AND every `opensAt` answered. A break
   * missing from an incomplete list is unproven, not undone, so the sponsor writer deletes nothing on it (ruling R3).
   * An `opensAt` that throws costs the breaks only — never the set-won and point-state annotations above.
   */
  breaksComplete: boolean;
  /** Groups 1-2 G2 (R18) — the interval that is open, football / hockey / ice hockey only (`undefined` for every other
   *  sport, `null` when none is open and when the replay stopped, m3). See `stepIntermission`. Loader source `window`. */
  intermission?: OverlayIntermission | null;
  /** Groups 1-2 G2 — the seq (its correction ROOT's, R56) and type of the applied event after which the fold's outcome
   *  became non-null, EVERY sport; `null` while undecided and when the replay stopped. Loader source `window`. */
  decidedSeq: number | null;
  decidedType: string | null;
  /** Groups 1-2 G2 (R59 a) — every applied goal of the whole void-resolved stream that names a person, football / hockey /
   *  ice hockey (IDS: the cache holds ids). `undefined` for every other sport, `null` when the replay stopped. */
  scorerIds?: ScorerIds | null;
}

/**
 * The settlement a `core.settle` records, derived the way the kernel derives it (the winner as named, the loser the other
 * side) so `outcomeOf` reads it exactly as the fold does. A winner naming neither side is refused as the kernel refuses
 * it: the replay stops (its own degrade path) rather than crediting a stranger.
 */
function settlementOf(event: Pick<EventEnvelope, "id" | "payload">, lineups: LineupPair): Settlement {
  const { winner, method } = CoreSettle.parse(event.payload);
  const home = lineups.home.entrantId;
  const away = lineups.away.entrantId;
  if (winner !== home && winner !== away) {
    throw new Error(`settlementOf: core.settle winner "${winner}" is neither side of this fixture`);
  }
  return { winner, loser: winner === home ? away : home, method, eventId: event.id };
}

export function replayDerived(args: {
  sportKey: string;
  module: AnySportModule;
  cfg: unknown;
  lineups: LineupPair;
  active: readonly EventEnvelope[];
  window?: number;
  /** R56: `correctionRootOf` over the same ledger. A break opened by a correction takes its ROOT's seq (and says it was
   *  corrected), so its sponsor's moment id and assignment stay the original break's. Absent: every seq is its own. */
  rootOf?: (seq: number) => number;
}): DerivedReplay {
  const { sportKey, module, cfg, lineups } = args;
  const rootOf = args.rootOf ?? ((seq: number) => seq);
  // The probe's entrant ids come from the LINE-UP PAIR, which is the same
  // authority the fold itself was given — not from the fixture row read
  // separately, which could disagree with what was folded.
  const sides: readonly [string, string] = [lineups.home.entrantId, lineups.away.entrantId];
  const bySeq = new Map<number, RecentDerived>();
  const breaks: BreakOpened[] = [];
  const active = resolveVoids(args.active);
  const inWindow = new Set(recentWindow(active, args.window).map((e) => e.seq));
  const group1 = isGroup1(sportKey);
  // Nothing survives, so nothing was applied: none opened a break (`opensAt` is asked of applied events only), none decided
  // the match and none scored. A ledger of CORE events alone (a start, a walkover) is still replayed: `decidedSeq` is read
  // off it (C9).
  if (active.length === 0) {
    return {
      bySeq,
      complete: true,
      breaks,
      breaksComplete: true,
      ...(group1 ? { intermission: null, scorerIds: [] } : {}),
      decidedSeq: null,
      decidedType: null,
    };
  }
  const natural = module.naturalBreaks;
  let breaksFailed = false;
  // The probe is the expensive half (one `apply` per side per event), and it is
  // only needed inside the window — plus ONE event before it, so the window's
  // first entry knows whether its point state is a transition or a continuation.
  const firstWindowIndex = active.findIndex((e) => inWindow.has(e.seq));
  // No window event (a ledger of core events alone): nothing for a probe to annotate.
  const probeFrom = firstWindowIndex < 0 ? Number.POSITIVE_INFINITY : Math.max(0, firstWindowIndex - 1);

  // Groups 1-2 G2: the whole-stream facts the window cannot answer (an HT whistle ages out of it), accumulated by the loop.
  let intermission: OverlayIntermission | null = null;
  let sawClock = false;
  let decidedSeq: number | null = null;
  let decidedType: string | null = null;
  const scorerIds: ScorerIds = [];
  let periodPlan: string[] | undefined;

  let complete = true;
  let failedAt: number | null = null;
  try {
    let state: unknown = module.init(cfg as never, lineups);
    let squads: SquadState = initSquads(lineups);
    if (module.onLineup !== undefined) state = module.onLineup(state as never, squads);
    periodPlan = periodPlanOf(module, (state as { cfg?: unknown } | null)?.cfg);
    let prevPoint: PointState | undefined;
    // What the kernel keeps BESIDE module state, and `outcomeOf` reads: an organiser's settle, an expunging abandon, and a
    // withdrawal admitted over a held level result (W2b PF-1, the RESULT from then on). Tracked the way the fold tracks them.
    let settlement: Settlement | null = null;
    let expunged = false;
    let levelWithdrawal: LevelWithdrawal | null = null;
    // W7a (engine 12.0.0, RB7-T2): an active Time, tracked the way the fold tracks it (`timeCallOf`, the score played when it was
    // called). It decides the match: the summary after it reads that score, and the `core.finalize` after it is the kernel's.
    let timeCall: TimeCall | null = null;
    const summarise = (): ScoreSummary => summaryOf(module, foldedFactsOf({ state: state as never, settlement: null, levelWithdrawal, timeCall }));
    let previous: ScoreSummary = summarise();
    // Groups 1-2 G2 (R18, review I-1): the deciding event is the one after which the FOLD's outcome (`outcomeOf` — a settle
    // and a withdrawal included, never the bare module outcome) first became non-null in the void-resolved replay. A Correct
    // of it answers the ROOT's seq (R56). Asked after every event, so a decision the module later withdraws is none.
    const noteDecision = (event: EventEnvelope): void => {
      if (outcomeOf(module, foldedFactsOf({ state: state as never, settlement, expunged, levelWithdrawal, timeCall })) !== null) {
        if (decidedSeq === null) {
          decidedSeq = rootOf(event.seq);
          decidedType = event.type;
        }
      } else {
        decidedSeq = null;
        decidedType = null;
      }
    };

    for (let i = 0; i < active.length; i++) {
      const event = active[i]!;
      failedAt = event.seq;
      // Everything the kernel folds itself and never hands to a module — the
      // engine's own predicate (W2a I-1), never a list restated here: suspend,
      // resume, settle, the lineup family, and a settled fixture's finalize.
      // Of those only a lineup change moves anything this replay reads.
      if (kernelOwnsEvent(module, event, kernelFactsOf({ state, settled: settlement !== null, timeCall }))) {
        if (event.type === "core.settle") settlement = settlementOf(event, lineups);
        // W7a: the Time's score is the module's state BEFORE it (the module never sees the event).
        if (event.type === "core.time_called") {
          timeCall = timeCallOf(module, event, state, lineups);
          previous = summarise();
          prevPoint = undefined;
        }
        if (isLineupEventType(event.type)) {
          // Judged the way the fold judges it (W2e T32 fix round 2): on the module's own squads, a replay refusal there
          // falling back to these. One authority (`reduceLineupEventFor`), never the reducer restated on these squads.
          const reduced = reduceLineupEventFor(module, state as never, squads, event, REPLAY_LINEUP_POLICY, false);
          if (reduced.ok) {
            squads = reduced.squads;
            if (module.onLineup !== undefined) state = module.onLineup(state as never, squads);
          }
        }
        // W2b PF-1: the one kernel-owned event that changes the RESULT — every summary after it reads the award, and
        // a decided match is at no point state.
        const admitted = admittedLevelWithdrawal(event, lineups);
        if (admitted !== null) {
          levelWithdrawal = admitted;
          previous = summarise();
          prevPoint = undefined;
        }
        // The kernel's own decisions are the fold's outcome too (review I-1): a settle decides an abandoned match, and a
        // decided match is not between halves.
        if (event.type === "core.settle" || event.type === "core.time_called" || admitted !== null) {
          noteDecision(event);
          if (group1 && decidedSeq !== null) intermission = null;
        }
        continue;
      }
      const before = state;
      state = module.apply(state as never, event as never, { strict: false, squads });
      if (event.type === "core.abandon") expunged = (event.payload as { expunge?: unknown } | null)?.expunge === true;
      // The breaks THIS event opened, as `opensAt` answered them (groups 1-2 G2: `derived.breaksOpened` and the interval
      // read the same call the sponsor planner's list does).
      const opened: RecentBreakOpened[] = [];
      if (natural !== undefined && !breaksFailed) {
        // The REAL envelope and the states either side of `apply` (cricket reads `ev.type`). Isolated: a throw here (an
        // engine bug, or a kind the sport never declared — `breakSizeOf` refuses it) stops the BREAKS, not the replay.
        try {
          const root = rootOf(event.seq);
          // The phases either side of THIS event (batch A review I-1): the card's own title, whatever the interval does next.
          const closedPhase = phaseOf(before);
          const nextPhase = phaseOf(state);
          const phases = closedPhase !== undefined && nextPhase !== undefined ? { closedPhase, nextPhase } : {};
          for (const kind of natural.opensAt(event as never, before as never, state as never)) {
            const size = breakSizeOf(natural as never, kind);
            opened.push({ kind, size, ...phases });
            breaks.push({
              seq: root,
              at: event.recordedAt,
              kind,
              size,
              // T3 review I1: the replacement's OWN seq beside the root's — a page that mounted between the original
              // and its Correct compares a NEW break's card by it (`sponsorAfterMount`, lib/overlay-incoming.ts).
              ...(root !== event.seq ? { corrected: true as const, openedSeq: event.seq } : {}),
            });
          }
        } catch (err) {
          breaksFailed = true;
          log.warn(
            { sportKey, seq: event.seq, err: err instanceof Error ? err.message : String(err) },
            "overlay: natural breaks stopped; sponsor breaks beyond this seq are absent",
          );
        }
      }
      const summary = summarise();

      // Groups 1-2 G2: the deciding event and, for group 1, the interval and the scorers. After this event: the
      // void-resolved stream is replayed in order, so an undone event never counts.
      noteDecision(event);
      if (group1) {
        intermission = stepIntermission({
          sportKey,
          current: intermission,
          event,
          rootSeq: rootOf(event.seq),
          before,
          after: state,
          opened: opened.map((b) => b.kind),
          sawClockBefore: sawClock,
          decided: decidedSeq !== null,
        });
        if (event.type.endsWith(".clock")) sawClock = true;
        if (event.type === `${sportKey}.goal`) {
          const scorer = scorerOfGoal({ sportKey, state, payload: event.payload, periodPlan });
          if (scorer !== undefined) scorerIds.push(scorer);
        }
      }

      const point =
        i >= probeFrom
          ? probePointState({ sportKey, module, state, squads, sides, after: event, timeCall })
          : undefined;

      if (inWindow.has(event.seq)) {
        const derived: RecentDerived = {};
        const setWon = diffClosedSets(previous, summary, sportKey);
        if (setWon) derived.setWon = setWon;
        const batter = batterFigures(sportKey, state, event.payload);
        if (batter) derived.batter = batter;
        if (point) {
          const fresh = !(prevPoint && prevPoint.kind === point.kind && prevPoint.side === point.side);
          derived.pointState = { ...point, fresh };
        }
        // Groups 1-2 G2 (R33, R39, M4): the event's own time and awarded minutes, football / hockey / ice hockey.
        if (group1 && isTimedEvent(sportKey, event.type)) {
          const at = atOf(event.payload);
          if (at !== undefined) {
            const minute = minuteOf(sportKey, state, at, periodPlan);
            if (minute !== null) derived.minute = minute;
            const periodTime = periodTimeOf(sportKey, at);
            if (periodTime !== undefined) derived.periodTime = periodTime;
          }
          if (event.type === `${sportKey}.suspension.start`) {
            const minutes = suspensionMinutesOf(state, event.payload);
            if (minutes !== undefined) derived.suspensionMinutes = minutes;
          }
        }
        // Group 3 H2/H3: the sport's own per-event facts (chess's `resultHeadline`, carrom's `carromBoard` / `carromGame`), one
        // table call (`board-derived.ts`).
        const sportHook = derivedHookOf(sportKey);
        if (sportHook !== undefined) Object.assign(derived, sportHook({ ev: event, before, after: state, summary }));
        if (opened.length > 0) derived.breaksOpened = opened;
        if (Object.keys(derived).length > 0) bySeq.set(event.seq, derived);
      }
      previous = summary;
      prevPoint = point;
    }
    failedAt = null;
  } catch (err) {
    complete = false;
    log.warn(
      { sportKey, seq: failedAt, err: err instanceof Error ? err.message : String(err) },
      "overlay: derived replay stopped; set-won and point-state beyond this seq are absent",
    );
  }
  // R56: a corrected break sits at its ROOT's seq, which can be below breaks opened after it — the planner takes them in
  // ascending seq. Stable, so the breaks one event opened keep `opensAt`'s order.
  breaks.sort((a, b) => a.seq - b.seq);
  // Groups 1-2 G2 (m3): a stopped replay answers none of the whole-stream facts — an interval opened before the stop and
  // cleared after it would stay on air, and a decision past it would be missing, so none is claimed.
  if (!complete) {
    return {
      bySeq,
      complete,
      breaks,
      breaksComplete: false,
      ...(group1 ? { intermission: null, scorerIds: null } : {}),
      decidedSeq: null,
      decidedType: null,
    };
  }
  return {
    bySeq,
    complete,
    breaks,
    breaksComplete: !breaksFailed,
    ...(group1 ? { intermission, scorerIds } : {}),
    decidedSeq,
    decidedType,
  };
}

/**
 * The consent-resolved name resolver for one fixture's window.
 *
 * Goes through `readPublicLineups`, which is the single caller of
 * `resolvePersonDisplayName` on this surface — never a second masking
 * convention, and never the raw `full_name`.
 *
 * Someone the LINE-UP never named gets no name at all. That is a stale ledger
 * reference or a line-up gap, and the match centre's own resolver answers "?"
 * there because it must render a scorecard row; an overlay has no such
 * obligation, and an unnamed moment ("GOAL") reads correctly on air while a
 * "?" does not.
 *
 * Returns `undefined` WITHOUT querying when the window names nobody — the
 * common case at fidelity band 0/1, where a goal records only its side.
 */
export async function loadRecentPersonOf(
  sql: Sql,
  fixtureId: string,
  divisionId: string,
  ids: readonly string[],
): Promise<(id: unknown) => RecentPerson | undefined> {
  if (ids.length === 0) return () => undefined;
  const [division] = await sql<{ youth: boolean | null; player_name_display: string | null }[]>`
    select youth, player_name_display from divisions where id = ${divisionId}`;
  const lineups = await readPublicLineups(sql, fixtureId, {
    youth: division?.youth ?? false,
    player_name_display: division?.player_name_display ?? null,
  });
  const byId = new Map<string, RecentPerson>();
  for (const list of Object.values(lineups)) {
    for (const person of list) byId.set(person.personId, { name: person.name, masked: person.masked });
  }
  return (id: unknown) => (typeof id === "string" ? byId.get(id) : undefined);
}

/** Cricket overlay block cached WITHOUT consent names (ids stand in for names). */
export type OverlayCricketBundleIds = {
  live: OverlayCricketLive | null;
  toss: OverlayCricketToss | null;
  lastClosedOver: OverlayClosedOver | null;
  scoringStarted: boolean;
  /** Ended-card top batter / bowler; `name` holds person id until named. */
  highlights: OverlayHighlights | null;
  /** Per-sport overlay T5: the interval between innings (`inningsBreakOf`), null outside it. Names nobody. */
  inningsBreak: OverlayCricketInningsBreak | null;
  /** Per-sport overlay T3 (R40 rule 4): PRESENT when this cricket bundle is empty because a catch fired (the cfg did not
   *  parse, the scorecard threw) — not because the fixture has nothing to show. A non-cricket sport's empty bundle is
   *  not a fallback. The loader marks the read's `fellBack` with `cricket` from it. */
  fellBack?: true;
};

/**
 * The cricket bar's second band (W2 Task 3) — the batters at the crease and the
 * bowler's analysis, through `deriveCricketScorecard`: the ENGINE'S own public
 * spectator seam, already used by the match centre.
 *
 * Returns the block WITHOUT names, carrying PERSON IDS, because the two halves
 * belong on opposite sides of the cache. The scorecard is the expensive half
 * and changes only when the ledger does, so it rides INSIDE the cached fold;
 * names do not, because consent can change with no event to invalidate on and a
 * player who withdraws theirs should stop appearing at the next poll rather
 * than at the next ball. An earlier shape had this whole function running per
 * poll — a second `loadFoldInputs` plus a full scorecard derivation for every
 * viewer, which made the file's own "N polls at one ledger position cost one
 * fold" promise false for cricket.
 *
 * THE CONFIG MUST BE PARSED. Measured 2026-09-11: handed the raw
 * `resolveFixtureCfg` output — which is exactly what `loadFoldInputs` carries,
 * because `foldMatch` takes it unparsed — `deriveCricketScorecard` throws
 * `Cannot read properties of undefined (reading 'enabled')`. `loadMatchCentre`
 * hit the same wall and answered it with `safeParse` plus a fallback to the raw
 * value; the fallback is NOT available here, because raw is precisely what
 * throws. So a config this module's schema rejects yields NO band rather than a
 * 500 on a live broadcast.
 *
 * Best effort throughout, like everything else on this path: a club is on air,
 * and a missing second band is a smaller loss than a dark overlay.
 *
 * Also projects toss / lastClosedOver / scoringStarted for match openers and
 * the end-of-over card (2026-09-12 design) from the SAME scorecard — one fold.
 */
export function overlayCricketBundleIds(
  inputs: { sportKey: string; module: AnySportModule; cfg: unknown; lineups: LineupPair },
  active: readonly EventEnvelope[],
  /** T5: the replay's natural breaks over the SAME stream — only when complete (`DerivedReplay.breaksComplete`); null or
   *  absent ⇒ the break's seq is unproven and no innings break is named. */
  breaks?: readonly BreakOpened[] | null,
): OverlayCricketBundleIds {
  const empty: OverlayCricketBundleIds = {
    live: null,
    toss: null,
    lastClosedOver: null,
    scoringStarted: false,
    highlights: null,
    inningsBreak: null,
  };
  if (inputs.sportKey !== "cricket") return empty;
  const parsed = inputs.module.configSchema.safeParse(inputs.cfg);
  if (!parsed.success) {
    log.warn({ sportKey: inputs.sportKey }, "overlay: cricket cfg did not parse, serving no crease band");
    return { ...empty, fellBack: true };
  }
  try {
    const scorecard = deriveCricketScorecard({
      events: active as never,
      cfg: parsed.data as never,
      lineups: inputs.lineups,
    });
    // The id IS the name at this stage; `nameOf` below swaps them for the
    // consent-resolved ones once the cache has been crossed.
    const idAsName = (id: string) => id;
    const sides: [string, string] = [inputs.lineups.home.entrantId, inputs.lineups.away.entrantId];
    return {
      live: liveFromScorecard(scorecard, idAsName),
      toss: tossFromScorecard(scorecard, sides),
      lastClosedOver: lastClosedOverFromScorecard(scorecard, idAsName),
      scoringStarted: scoringStartedFromScorecard(scorecard),
      highlights: highlightsFromScorecard(scorecard, idAsName),
      inningsBreak: inningsBreakOf(scorecard, breaks ?? null, sides, () =>
        foldMatch(inputs.module, parsed.data, inputs.lineups, active) as CricketState,
      ),
    };
  } catch (err) {
    log.warn({ err }, "overlay: cricket scorecard failed, serving no crease band");
    return { ...empty, fellBack: true };
  }
}

/** The engine's declared kind for the interval between innings (`cricket.naturalBreaks`: `innings_break`, a major). */
const INNINGS_BREAK_KIND = "innings_break";

/**
 * Per-sport overlay T5 — the interval between innings, or null.
 *
 * Set iff the engine states no live innings, no result, and a closed last innings. Its `seq` is the LAST break of the
 * declared innings-break kind the replay opened over the same stream (the closing event's, or its correction ROOT's —
 * the seq that break's sponsor is assigned at), so the card and the sponsor share one ledger seq. Without the replay's
 * complete break list there is no proven seq, and so no innings break: never a stale one.
 *
 * The TARGET (round 12): the scorecard states none at the break (`live` is null there), so it is read from the engine's
 * own authority, `chaseTarget` (DLS revisions and two-innings aggregates included — the value the scorecard's `live.target`
 * states once the chase opens), over a fold with the PARSED config (the raw one leaves `cfg.inningsPerSide` unset), and
 * null while the engine's DLS figure is still pending (`dlsTargetPending`, T5 review I1). Only
 * when the NEXT innings is the chase: the engine's own rule (`inningsPerSide * 2 - 1`, no super over), which the
 * scorecard mirrors for the same reason. The fold runs only here, at a break, once per cached ledger position.
 */
function inningsBreakOf(
  scorecard: CricketScorecard,
  breaks: readonly BreakOpened[] | null,
  sides: readonly [string, string],
  stateOf: () => CricketState,
): OverlayCricketInningsBreak | null {
  if (scorecard.live !== null || scorecard.result !== null) return null;
  const inningsIndex = scorecard.innings.length - 1;
  if (scorecard.innings[inningsIndex]?.closed !== true) return null;
  const brk = breaks?.filter((b) => b.kind === INNINGS_BREAK_KIND).at(-1);
  if (brk === undefined) return null;
  const state = stateOf();
  // `superOver === null` is kept though it is equivalent today (T5 review m5, MW11): a super over needs one innings a side
  // (the cfg refines it) and `state.innings` stays at 2 through it, so the length test alone is false there. It says the
  // rule — a super over's innings is never "the chase" of this target — rather than leaning on that coincidence.
  const chaseIsNext = state.superOver === null && state.innings.length === state.cfg.inningsPerSide * 2 - 1;
  const closed = scorecard.innings[inningsIndex]!;
  const row = sides.indexOf(closed.side);
  return {
    seq: brk.seq,
    // T5 review m1: a Correct that opened the break carries the replacement's own seq, for the card's mount test.
    ...(brk.openedSeq === undefined ? {} : { openedSeq: brk.openedSeq }),
    inningsIndex,
    target: chaseIsNext && !dlsTargetPending(state) ? chaseTarget(state) : null,
    ...(row === 0 || row === 1 ? { side: row } : {}),
    crease: lastCreaseOf(closed),
  };
}

/**
 * T6a review I1: a closed innings' last crease, every figure the scorecard's own. The batters are the ones it lists not
 * out; when fewer than two remain (all out), the batter whose fall closed the innings (`fallOfWickets`' last) joins
 * them, so the strip still shows the pair the innings ended with. Nobody is on strike between innings. The bowler is the
 * last over's last (a split over's, Law 17.8), with his innings figures; the balls are that over's, finished or not.
 */
function lastCreaseOf(innings: CricketScorecard["innings"][number]): OverlayCricketCrease {
  const notOut = innings.batting.filter((b) => b.dismissal.kind === "not_out");
  const lastOut = notOut.length >= 2 ? undefined : innings.fallOfWickets.at(-1)?.batter;
  const lastOutLine = lastOut === undefined ? undefined : innings.batting.find((b) => b.person === lastOut);
  const lines = [...notOut, ...(lastOutLine === undefined ? [] : [lastOutLine])].sort((a, b) => a.order - b.order);
  const over = innings.overs.at(-1);
  const bowlerId = over === undefined ? null : (over.bowlers?.at(-1) ?? over.bowler);
  const bowlLine = bowlerId === null ? undefined : innings.bowling.find((b) => b.person === bowlerId);
  return {
    batters: lines.map((b) => ({
      name: b.person,
      runs: b.runs,
      balls: b.balls,
      onStrike: false,
      order: b.order,
      fours: b.fours,
      sixes: b.sixes,
      strikeRate: b.strikeRate,
    })),
    ...(bowlLine === undefined
      ? {}
      : {
          bowler: {
            name: bowlLine.person,
            overs: bowlLine.overs,
            maidens: bowlLine.maidens,
            runs: bowlLine.runs,
            wickets: bowlLine.wickets,
          },
        }),
    thisOver: over?.balls ?? [],
  };
}

/**
 * T5 review I1 (orchestrator decision 2026-12-01, app side, no engine release): true while the engine has yet to state
 * its DLS figure for the chase. It computes one only when the chase OPENS (`createInnings` index 1 sets `r2`, then
 * `maybeComputeDlsTarget`) or on a revise between innings, so until then `chaseTarget` answers total + 1, which a
 * shortened first innings makes wrong (83 against the engine's 88). The conditions are the engine's own preconditions for
 * computing it, read off its state: DLS on, no manual target (which always wins), one innings a side (the engine runs
 * DLS for no other shape), the chase's resources not yet set. Its `r1 !== null` precondition is not mirrored: the config
 * refuses DLS without a quota, so `r1` is always set, and were it not, null is the safe answer. The card then airs with
 * no target, and the chase's `live.target` states the figure once it opens. An engine-stated "target at the break"
 * would retire this.
 */
function dlsTargetPending(state: CricketState): boolean {
  return state.cfg.dls.enabled && state.targetSource !== "manual" && state.cfg.inningsPerSide === 1 && state.r2 === null;
}

/**
 * The names, applied OUTSIDE the cache — see `overlayCricketBundleIds`.
 *
 * A person the line-up never named loses their name and keeps their figures,
 * exactly as `liveFromScorecard` decides: the crease is a fact, the name is
 * consent.
 */
function nameLiveBlock(
  live: OverlayCricketCrease,
  personOf: (id: unknown) => RecentPerson | undefined,
): OverlayCricketCrease {
  // The consent layer's own `masked` marker rides with the name (T6a review I2): present only when masked, so an
  // unmasked person's wire shape is unchanged.
  const named = (id: string | undefined): { name: string; masked?: true } | undefined => {
    const person = id === undefined ? undefined : personOf(id);
    if (person === undefined) return undefined;
    return person.masked ? { name: person.name, masked: true } : { name: person.name };
  };
  return {
    // Field by field (T5): every batter field the wire carries is named here, or it dies between the cache and the wire.
    batters: live.batters.map((b) => {
      const name = named(b.name);
      return {
        ...(name ?? {}),
        runs: b.runs,
        balls: b.balls,
        onStrike: b.onStrike,
        order: b.order,
        fours: b.fours,
        sixes: b.sixes,
        strikeRate: b.strikeRate,
      };
    }),
    ...(live.bowler === undefined
      ? {}
      : (() => {
          const name = named(live.bowler.name);
          return name === undefined ? {} : { bowler: { ...live.bowler, ...name } };
        })()),
    thisOver: live.thisOver,
  };
}

export function nameCricketLive(
  live: OverlayCricketLive | null,
  personOf: (id: unknown) => RecentPerson | undefined,
): OverlayCricketLive | null {
  if (live === null) return null;
  // The crease is named; the innings' numbers name nobody and pass through, each one by name (T5).
  return {
    ...nameLiveBlock(live, personOf),
    inningsIndex: live.inningsIndex,
    partnership: live.partnership,
    crr: live.crr,
    rrr: live.rrr,
    needRuns: live.needRuns,
    ballsLeft: live.ballsLeft,
    target: live.target,
  };
}

function nameClosedOver(
  closed: OverlayClosedOver | null,
  personOf: (id: unknown) => RecentPerson | undefined,
): OverlayClosedOver | null {
  if (closed === null) return null;
  // `nameLiveBlock` takes a non-null block, so unlike `nameCricketLive` this
  // never has a null result to fall back on — there is no `batters: []` case
  // to write.
  const liveNamed = nameLiveBlock(
    { batters: closed.batters, bowler: closed.bowler, thisOver: closed.glyphs },
    personOf,
  );
  // A split over's bowlers (S2-4, CK-BC-1): each through the same consent lookup. One the line-up never named keeps
  // his figures and loses the id that stood in for his name (S2-4 Batch D): dropping him would credit his balls to
  // the others, and the id must never reach the wire.
  const bowlers = (closed.bowlers ?? []).map(
    (bowler) => nameLiveBlock({ batters: [], bowler, thisOver: [] }, personOf).bowler ?? omit(bowler, "name"),
  );
  return {
    ...omit(closed, "bowler", "bowlers"),
    batters: liveNamed.batters,
    ...(liveNamed.bowler === undefined ? {} : { bowler: liveNamed.bowler }),
    ...(bowlers.length === 0 ? {} : { bowlers }),
  };
}

function nameHighlights(
  highlights: OverlayHighlights | null,
  personOf: (id: unknown) => RecentPerson | undefined,
): OverlayHighlights | null {
  if (highlights === null) return null;
  const chip = (c: { name: string; line: string; detail?: string } | undefined) => {
    if (!c) return undefined;
    const person = personOf(c.name);
    // Unnamed: never put a bare id on the ended card. `masked` is NOT a
    // reason to drop the chip — it means "the display name was shortened for
    // consent", not "suppress entirely" (`nameCricketLive`, which puts the
    // same masked name on air in the crease band and the end-of-over card
    // with no masked check at all, is the proof this guard disagreed with).
    if (!person || !person.name) return undefined;
    return {
      name: person.name,
      line: c.line,
      ...(c.detail ? { detail: c.detail } : {}),
      ...(person.masked ? { masked: true as const } : {}),
    };
  };
  const batter = chip(highlights.batter);
  const bowler = chip(highlights.bowler);
  if (!batter && !bowler) return null;
  return { ...(batter ? { batter } : {}), ...(bowler ? { bowler } : {}) };
}

export function nameCricketBundle(
  bundle: OverlayCricketBundleIds,
  personOf: (id: unknown) => RecentPerson | undefined,
): OverlayCricketBundleIds {
  return {
    live: nameCricketLive(bundle.live, personOf),
    toss: bundle.toss,
    lastClosedOver: nameClosedOver(bundle.lastClosedOver, personOf),
    scoringStarted: bundle.scoringStarted,
    highlights: nameHighlights(bundle.highlights, personOf),
    // T6a review I1: the break's last crease is named like the live one; the rest of the break names nobody.
    inningsBreak:
      bundle.inningsBreak?.crease === undefined
        ? bundle.inningsBreak
        : { ...bundle.inningsBreak, crease: nameLiveBlock(bundle.inningsBreak.crease, personOf) },
  };
}

/** The person ids the cricket band will publish — the two at the crease and the
 *  bowler. Read off the id-carrying block itself, so the lookup cannot drift
 *  from what is rendered. */
export function cricketPersonIdsIn(live: OverlayCricketCrease | null): string[] {
  if (live === null) return [];
  const ids = [...live.batters.map((b) => b.name), live.bowler?.name];
  return [...new Set(ids.filter((id): id is string => typeof id === "string"))];
}

export function cricketBundlePersonIdsIn(bundle: OverlayCricketBundleIds): string[] {
  const ids = new Set(cricketPersonIdsIn(bundle.live));
  if (bundle.lastClosedOver) {
    for (const id of cricketPersonIdsIn({
      batters: bundle.lastClosedOver.batters,
      bowler: bundle.lastClosedOver.bowler,
      thisOver: bundle.lastClosedOver.glyphs,
    })) {
      ids.add(id);
    }
    for (const b of bundle.lastClosedOver.bowlers ?? []) if (b.name !== undefined) ids.add(b.name);
  }
  for (const id of cricketPersonIdsIn(bundle.inningsBreak?.crease ?? null)) ids.add(id);
  if (bundle.highlights?.batter?.name) ids.add(bundle.highlights.batter.name);
  if (bundle.highlights?.bowler?.name) ids.add(bundle.highlights.bowler.name);
  return [...ids];
}
