// The folded state → OverlayLiveData (design §3.2). Pure. The two fields the
// overlay needs beyond ScoreSummary are read off the module's own STATE —
// which foldFixture already holds — by SHAPE, so no sport-key branch exists
// here and a twelfth sport that carries `asOf` or `innings` is covered by
// construction (owner ruling 4: "all sports").
import type { FoldedFixture } from "@/server/engine-db/fold";
import type { LiveFixtureData, OverlayLiveData } from "@/components/public-site/live-score-data";
import type { RecentEvent } from "@/lib/overlay-recent-types";
import type {
  OverlayClosedOver,
  OverlayCricketInningsBreak,
  OverlayCricketLive,
  OverlayCricketToss,
  OverlayHighlights,
} from "@/lib/overlay-cricket";
import { carromTossOf, tennisTossOf } from "@/lib/overlay-toss";
import { BoardgameCfg } from "@seazn/engine/sports/boardgame";
import { CarromCfg } from "@seazn/engine/sports/carrom";
import { findTimeControl } from "@/server/external-play/time-controls";
import { stripSummaryPersonIds } from "./summary-persons";
import type { Group1Wire } from "./clock-sport";
import { latestClockAnchor } from "@/components/v2/scorepad/v3/clock";
import { clockPeriodsOf, type MatchTimeCfg } from "@/components/v2/scorepad/v3/skins/football-match-time";
import { matchTimeCfgOf } from "@/components/v2/scorepad/v3/skins/football-match-time-cfg";

interface RowSnapshot {
  status: string;
  summary: LiveFixtureData["summary"];
  outcome: LiveFixtureData["outcome"];
  last_seq: number | null;
  /** Per-sport overlay T5: as the public view publishes it (null for a division in setup). Absent: a caller that reads
   *  no start (the gallery's fixtures). */
  scheduled_at?: Date | string | null;
  /** `notReadyWalkoverSql`. Absent: a caller that reads no ledger (the gallery's fixtures). */
  not_ready?: boolean;
}

/** The row's scheduled start as epoch ms, or undefined when it has none (or none that parses). */
function scheduledAtMsOf(at: Date | string | null | undefined): number | undefined {
  if (at === null || at === undefined) return undefined;
  const ms = (at instanceof Date ? at : new Date(at)).getTime();
  return Number.isFinite(ms) ? ms : undefined;
}

const minutesAt = (holder: unknown, key: string): number | undefined => {
  if (typeof holder !== "object" || holder === null) return undefined;
  const value = (holder as Record<string, unknown>)[key];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
};

/**
 * F16 (product ruling 2026-09-10, `_THEMES.md` §3) — the NOMINAL length of
 * `phase`, in seconds, so the stage has a ceiling to hold the clock against.
 * Driven live, a fixture left `in_play` displayed `1205:25`.
 *
 * THE LENGTH IS KNOWABLE, and by shape rather than by sport key: both
 * clock-bearing kernels carry their resolved cfg ON THE STATE
 * (`FootballState.cfg`, football.ts:564; `PeriodState.cfg`,
 * period/kernel.ts:530), and both fix every phase length with REQUIRED
 * scalars — `halfMinutes` / `extraTime.halfMinutes` (football.ts:773-788) and
 * `periods.minutes` / `overtime.minutes` (period/kernel.ts:760-772). Football's
 * `halfMinutes` covers its four quarters too ("the length of one play period,
 * not literally half", S5/#431).
 *
 * ONE KNOWN DIVERGENCE FROM THE ENGINE, deliberate and recorded: `phaseLengths`
 * also honours `cfg.periodSeconds`, the optional per-label override that exists
 * for periods of UNEQUAL length (and which LOSES to the scalar when it is
 * uniform). Resolving it correctly needs each kernel's own phase-group lists,
 * and the engine exports neither `phaseLengths` nor `otLabels`; `packages/engine`
 * is out of scope for this programme. A competition that declares unequal
 * periods therefore gets the group's scalar as its ceiling — the same number
 * every other phase in that group uses, never an absurd one — which is what
 * this ceiling exists to guarantee. Wiring the override belongs with an engine
 * export of `phaseLengths`, not with a second copy of it here.
 *
 * The overtime group is recognised by the LABEL both kernels generate for it —
 * football's `ET_H1`/`ET_H2` (football.ts:695-702) and the period kernel's
 * `OT`/`OT1..OTk` (period/kernel.ts:631-639). No regulation label either kernel
 * produces (`H1`/`H2`, `Q1..Q4`, `P1..Pn`) begins with those.
 */
export function nominalSecondsOf(state: unknown, phase: string): number | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const cfg = (state as { cfg?: unknown }).cfg;
  if (typeof cfg !== "object" || cfg === null) return undefined;
  const c = cfg as Record<string, unknown>;
  const minutes = /^(ET_|OT)/.test(phase)
    ? // football's extra time, then the period kernel's overtime
      (minutesAt(c.extraTime, "halfMinutes") ?? minutesAt(c.overtime, "minutes"))
    : // football's halves/quarters, then the period kernel's regulation periods
      (minutesAt(c, "halfMinutes") ?? minutesAt(c.periods, "minutes"));
  return minutes === undefined ? undefined : Math.round(minutes * 60);
}

/**
 * Groups 1-2 G4a (P17, the countdown's half): true when the cfg's per-label `periodSeconds` gives `phase` a length that
 * DIFFERS from the scalar `nominalSecondsOf` answers with — the one case the scalar may be wrong. The engine's own
 * `phaseLengths` lets the override win for periods of unequal length and ignores a uniform map (the required scalar wins),
 * and the app cannot tell the two apart without the kernel's label lists, so a differing override is read as "this length
 * may be wrong". The `up` clock keeps counting against the scalar ceiling (a wrong ceiling there only moves where `15+`
 * appears); a COUNTDOWN reads `null` instead of a wrong number (`use-overlay-clock.ts` `labelFromReading`). An override
 * equal to the scalar, no override for this label, or no `periodSeconds` at all: the scalar is right, false.
 */
export function periodLengthMayDiffer(state: unknown, phase: string): boolean {
  if (typeof state !== "object" || state === null) return false;
  const cfg = (state as { cfg?: unknown }).cfg;
  if (typeof cfg !== "object" || cfg === null) return false;
  const overrides = (cfg as { periodSeconds?: unknown }).periodSeconds;
  if (typeof overrides !== "object" || overrides === null) return false;
  const own = (overrides as Record<string, unknown>)[phase];
  if (typeof own !== "number" || !Number.isFinite(own) || own <= 0) return false;
  const scalar = nominalSecondsOf(state, phase);
  return scalar !== undefined && own !== scalar;
}

/** A clock event's type, whatever the sport: the pad builds it as `${module.key}.clock` (`pad-host.tsx` `publishClock`),
 *  and `FoldedFixture` names no sport, so the stream is the authority. */
const CLOCK_SUFFIX = ".clock";
const FOOTBALL_CLOCK = "football.clock";
/** Every anchor the overlay reads is foreign: a row's `recordedAt` is the server's time. */
const NOT_OWN: ReadonlySet<string> = new Set();

/** The stream's clock event type — its newest event whose type ends `.clock` — or undefined when nobody has started,
 *  paused or corrected a clock in this match. */
export function clockTypeOf(active: FoldedFixture["active"]): string | undefined {
  for (let i = active.length - 1; i >= 0; i--) {
    const type = active[i]!.type;
    if (type.endsWith(CLOCK_SUFFIX)) return type;
  }
  return undefined;
}

/** A PLAY period of the period kernel (hockey, ice hockey), by the labels it generates (`Q1..Q4`, `P1..Pn`, `OT`,
 *  `OT1..OTk` — period/kernel.ts:631-639) or a bare half. A break, a shootout and the end are none of these. */
const PLAY_PERIOD = /^(?:[QPH]\d+|OT\d*)$/;

/** Where a period-kernel play period falls in the match, for ORDER only: regulation periods by their number, every
 *  overtime after all of them. `null` for a label that is no play period. */
function periodRank(label: string): number | null {
  const m = /^(?:[QPH](\d+)|OT(\d*))$/.exec(label);
  if (m === null) return null;
  return m[1] !== undefined ? Number(m[1]) : 1_000_000 + Number(m[2] || 0);
}

/** The fields match time reads, copied off the parsed cfg so the wire carries those and nothing else. */
export function matchTimeOf(cfg: unknown): MatchTimeCfg {
  const c = matchTimeCfgOf(cfg);
  return {
    halves: c.halves,
    halfMinutes: c.halfMinutes,
    extraTime: { enabled: c.extraTime.enabled, halfMinutes: c.extraTime.halfMinutes },
    ...(c.periodSeconds === undefined ? {} : { periodSeconds: { ...c.periodSeconds } }),
  };
}

/**
 * THE CLOCK ON AIR — one rule for every sport that has one (S2-5 ruling 110 for football; owner ruling 2026-11-17
 * extended it to hockey and ice hockey, which until then anchored on the newest stamp of ANY kind, so a goal typed ten
 * seconds late pulled the clock back ten seconds and a goal entered before a Start set a clock running).
 *
 * The anchor is the newest standing `<sport>.clock` event (Start, Pause or Correct, from any screen; a goal or a card
 * never moves it), at that row's `recordedAt` — the server's time, which the stage reads through its measured server
 * offset. Football's is spelled in match time (`matchTime`, §7.4); the others as elapsed time in the period.
 *
 *  - No clock event in the match yet: NO clock. A goal stamped before anyone started the clock is not a clock, and
 *    "a stale clock on air is worse than no clock".
 *  - The match in a phase that is no clock period (a break, a shootout, the end): no clock, so the stage holds what
 *    it last showed.
 *  - The anchor in the current period: its reading, running or paused.
 *  - The anchor in another period: this period has had no clock event yet, and a period marker stops the clock in the
 *    fold, so the period stands at its own start, paused (§7.2: "0, stopped") — `45:00` before the second half's
 *    Start, as on the console — when the anchor's period is EARLIER. An anchor in a LATER period than the fold's
 *    phase (a voided whistle) is no clock rather than a wrong one: football by its declared period order, the
 *    period kernel by its labels (`periodRank`).
 */
export function clockOf(state: unknown, active: FoldedFixture["active"]): OverlayLiveData["clock"] {
  if (typeof state !== "object" || state === null) return undefined;
  const s = state as { phase?: unknown; cfg?: unknown };
  if (typeof s.phase !== "string") return undefined;
  const clockType = clockTypeOf(active);
  if (clockType === undefined) return undefined;
  const anchor = latestClockAnchor(active, clockType, NOT_OWN);
  if (anchor === null) return undefined;
  const nominalSeconds = nominalSecondsOf(state, s.phase);
  const length = nominalSeconds === undefined ? {} : { nominalSeconds };
  if (clockType === FOOTBALL_CLOCK) {
    const matchTime = matchTimeOf(s.cfg);
    const periods = clockPeriodsOf(matchTime);
    const now = periods.indexOf(s.phase);
    if (now < 0) return undefined;
    const base = { phase: s.phase, anchorAtWallMs: anchor.recordedAtMs, matchTime, ...length };
    if (anchor.period === s.phase) return { ...base, anchorSeconds: anchor.elapsed, running: anchor.running };
    const then = periods.indexOf(anchor.period);
    if (then < 0 || then > now) return undefined;
    return { ...base, anchorSeconds: 0, running: false };
  }
  // G4a (P17): an unequal-period cfg may make the scalar length wrong; the countdown then reads nothing (see
  // `periodLengthMayDiffer`). Football (above) is never a countdown and never carries this.
  const base = {
    phase: s.phase,
    anchorAtWallMs: anchor.recordedAtMs,
    ...length,
    ...(periodLengthMayDiffer(state, s.phase) ? { unevenPeriods: true as const } : {}),
  };
  if (anchor.period === s.phase) return { ...base, anchorSeconds: anchor.elapsed, running: anchor.running };
  if (!PLAY_PERIOD.test(s.phase)) return undefined;
  // Only an anchor in an EARLIER period leaves this one standing at its start. One in a later period (a voided
  // whistle), or in a phase that is no play period, is no clock rather than a wrong one — football's rule above.
  const now = periodRank(s.phase);
  const then = periodRank(anchor.period);
  if (now === null || then === null || then > now) return undefined;
  return { ...base, anchorSeconds: 0, running: false };
}

/** When the match STARTED: the surviving `core.start`'s `recordedAt` (the server's time) — the event `fixtures.status`
 *  is derived from, so "started" has one authority. The stream is void-resolved, so a voided start is not here. Absent
 *  with no start, or with a stamp that does not parse: the corner timer then shows nothing rather than a wrong time. */
function matchStartedAtMsOf(active: FoldedFixture["active"]): number | undefined {
  const start = active.find((e) => e.type === "core.start");
  if (start === undefined) return undefined;
  const ms = Date.parse(start.recordedAt);
  return Number.isFinite(ms) ? ms : undefined;
}

/** Cricket's innings, by shape: an `innings[]` whose entries carry the four
 *  numbers. Anything else (no innings, or innings without `legalBalls`) is
 *  not cricket's state and yields nothing. */
function cricketOf(state: unknown): OverlayLiveData["cricket"] {
  if (typeof state !== "object" || state === null) return undefined;
  const raw = (state as { innings?: unknown }).innings;
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const innings: NonNullable<OverlayLiveData["cricket"]>["innings"] = [];
  for (const entry of raw) {
    if (typeof entry !== "object" || entry === null) return undefined;
    const e = entry as Record<string, unknown>;
    if (
      typeof e.runs !== "number" ||
      typeof e.wickets !== "number" ||
      typeof e.legalBalls !== "number"
    ) {
      return undefined;
    }
    if (!(e.ballsLimit === null || typeof e.ballsLimit === "number")) return undefined;
    innings.push({
      runs: e.runs,
      wickets: e.wickets,
      legalBalls: e.legalBalls,
      ballsLimit: e.ballsLimit,
    });
  }
  return { innings };
}

/** The engine's own validators for the two cfg fields the chess block reads — the family enum and the clock object — so a value
 *  the engine's schema would refuse (an unknown family, a clock with a string base) is refused here by the same declaration,
 *  never by a list typed in this file. */
const CHESS_FAMILY = BoardgameCfg.shape.variant.unwrap();
const CHESS_CLOCK = BoardgameCfg.shape.clock.unwrap();

/**
 * Group 3 H2 (R18, R41, R47) — chess's family and time control, off the folded state's cfg at PROJECT time, so the cached fold's
 * shape is unchanged. A time control is cfg METADATA (the engine's own words: "metadata only, no scoring effect"), never a
 * clock: it rides the wire as `control` (seconds, as stored) so no design can mistake it for one. `controlKey` is the catalogue's
 * answer for it ("10+5"), computed HERE because the catalogue module is server-side (C8); null for a clock the catalogue does not
 * hold and for any delay clock (the catalogue maps through Lichess, which refuses a delay).
 *
 * `boardgame` only, by the loader's sport key — never guessed from the state's shape. Absent for another sport, and for a state
 * whose family the engine would refuse (nothing true to say). A refused clock is `control: null`, not a refused block.
 */
function chessOf(sportKey: string | null, state: unknown): OverlayLiveData["chess"] {
  if (sportKey !== "boardgame") return undefined;
  const cfg = typeof state === "object" && state !== null ? (state as { cfg?: unknown }).cfg : undefined;
  if (typeof cfg !== "object" || cfg === null) return undefined;
  const { variant, clock } = cfg as { variant?: unknown; clock?: unknown };
  const family = CHESS_FAMILY.safeParse(variant);
  if (!family.success) return undefined;
  const parsed = CHESS_CLOCK.safeParse(clock);
  const control = parsed.success ? parsed.data : null;
  return { variant: family.data, control, controlKey: control === null ? null : (findTimeControl(control)?.key ?? null) };
}

/** The engine's own validators for the three cfg numbers the carrom block reads (`CarromCfg`'s declarations: positive integers), so a
 *  value the engine's schema would refuse is refused here by the same declaration, never by a rule typed in this file. */
const CARROM_NUMBER = {
  gameTo: CarromCfg.shape.gameTo.unwrap(),
  maxBoards: CarromCfg.shape.maxBoards.unwrap(),
  bestOf: CarromCfg.shape.bestOf.unwrap(),
} as const;

/**
 * Group 3 H3 (R18, C11) — carrom's match numbers off the folded state's cfg at PROJECT time (the cached fold's shape is unchanged,
 * the way `chessOf` reads its cfg): the target a game is played to, the board cap after which a level game is decided by the tie
 * rule (the header's "BOARD {b} OF {max}"), and the best-of the match is. `carrom` only, by the loader's sport key — never guessed
 * from the state's shape. Absent for another sport, before the first event is folded, and for a cfg the engine's schema would refuse
 * (nothing true to say).
 */
function carromOf(sportKey: string | null, state: unknown): OverlayLiveData["carrom"] {
  if (sportKey !== "carrom") return undefined;
  const cfg = typeof state === "object" && state !== null ? (state as { cfg?: unknown }).cfg : undefined;
  if (typeof cfg !== "object" || cfg === null) return undefined;
  const raw = cfg as Record<string, unknown>;
  const gameTo = CARROM_NUMBER.gameTo.safeParse(raw.gameTo);
  const maxBoards = CARROM_NUMBER.maxBoards.safeParse(raw.maxBoards);
  const bestOf = CARROM_NUMBER.bestOf.safeParse(raw.bestOf);
  if (!gameTo.success || !maxBoards.success || !bestOf.success) return undefined;
  return { gameTo: gameTo.data, maxBoards: maxBoards.data, bestOf: bestOf.data };
}

/**
 * W2 — `recent` is passed IN rather than derived here, because naming a person
 * needs the line-up and this projection is pure. It is always set, even to `[]`:
 * the overlay's moment layer reads `data.recent` on every poll, and an absent
 * field and an empty one would be two shapes for one fact.
 */
export function projectOverlayLiveData(input: {
  row: RowSnapshot;
  folded: FoldedFixture | null;
  venueTz: string;
  /** R38 (groups 1-2 G2, P27): the division's sport, resolved by the LOADER (the projector has no other source: the row
   *  carries none and the cache entry names no sport). The wire's `summary.detail` goes through the R38 table by it, so
   *  both doors, every cache read and a fold fallback strip. REQUIRED, so a caller that forgets fails `tsc`; `null` (a
   *  division the loader could not read) fails closed: the detail is dropped. */
  sportKey: string | null;
  recent?: readonly RecentEvent[];
  /** W2 Task 3. Passed IN for the same reason `recent` is: naming the people at
   *  the crease needs the line-up, which this projection cannot read. */
  cricketLive?: OverlayCricketLive | null;
  cricketToss?: OverlayCricketToss | null;
  lastClosedOver?: OverlayClosedOver | null;
  scoringStarted?: boolean;
  /** Ended-card top batter / bowler — from the same scorecard fold as the crease. */
  highlights?: OverlayHighlights | null;
  /** Per-sport overlay T5: the interval between innings, from the same scorecard fold. */
  cricketInningsBreak?: OverlayCricketInningsBreak | null;
  /** Per-sport overlay T5b (R18): who serves (set-based sports), passed IN for the reason `cricketLive` is — its name needs
   *  the line-up. Set on the wire iff non-null. */
  serve?: OverlayLiveData["serve"];
  /** Groups 1-2 G2 (R18): the group 1 facts, assembled by `group1WireOf` — set on the wire for each key that is present. */
  group1?: Group1Wire;
}): OverlayLiveData {
  const { row, folded, venueTz } = input;
  const out: OverlayLiveData = {
    status: row.status,
    // R38: no raw person id on the wire — the engine's `detail` passes through whole otherwise.
    summary: stripSummaryPersonIds(input.sportKey, row.summary),
    outcome: row.outcome,
    ...(row.not_ready === true ? { not_ready: true as const } : {}),
    lastSeq: row.last_seq,
    venueTz,
    recent: [...(input.recent ?? [])],
    ...(input.cricketLive ? { cricketLive: input.cricketLive } : {}),
    ...(input.cricketToss ? { cricketToss: input.cricketToss } : {}),
    ...(input.lastClosedOver ? { lastClosedOver: input.lastClosedOver } : {}),
    ...(input.scoringStarted !== undefined ? { scoringStarted: input.scoringStarted } : {}),
    ...(input.highlights && (input.highlights.batter || input.highlights.bowler)
      ? { highlights: input.highlights }
      : {}),
    ...(input.cricketInningsBreak ? { cricketInningsBreak: input.cricketInningsBreak } : {}),
    ...(input.serve ? { serve: input.serve } : {}),
    ...(input.group1 ?? {}),
  };
  const scheduledAtMs = scheduledAtMsOf(row.scheduled_at);
  if (scheduledAtMs !== undefined) out.scheduledAtMs = scheduledAtMs;
  if (!folded) return out;
  const startedAtMs = matchStartedAtMsOf(folded.active);
  if (startedAtMs !== undefined) out.matchStartedAtMs = startedAtMs;
  const clock = clockOf(folded.state, folded.active);
  if (clock) out.clock = clock;
  const cricket = cricketOf(folded.state);
  if (cricket) out.cricket = cricket;
  const chess = chessOf(input.sportKey, folded.state);
  if (chess) out.chess = chess;
  const carrom = carromOf(input.sportKey, folded.state);
  if (carrom) out.carrom = carrom;
  // R2005 change 11: carrom's toss, off its own folded state (the engine's `tossTaken` / `firstBreak`), beside
  // cricket's. Absent until a toss is taken — and again once one is voided, because the fold no longer holds it.
  const carromToss = carromTossOf(folded.state);
  if (carromToss) out.carromToss = carromToss;
  // S2-7 (TN-TS-1): tennis's toss, the side the fold seated to serve first — only while a `tennis.toss` survives.
  const tennisToss = tennisTossOf(folded.state, folded.active);
  if (tennisToss) out.tennisToss = tennisToss;
  return out;
}
