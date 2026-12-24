// Fetch layer for the public live scoreboard, split out so the payload
// unwrapping is unit-testable (lib/client.ts's api() already returns the
// endpoint's `data` — unwrapping it twice was a live bug: every 15 s poll
// replaced the score with `undefined`).
import { api } from "@/lib/client";
import { OVERLAY_KEY_PARAM, OVERLAY_REALTIME_PURPOSE, REALTIME_PURPOSE_PARAM, type RealtimePurpose } from "@/lib/realtime-purpose";
import { OVERLAY_PREVIEW_PARAM, OVERLAY_PREVIEW_VALUE } from "@/lib/overlay-preview";
import type { MatchCentreDocT } from "@/server/public-site/match-centre-schema";
import type { RecentEvent, RecentPerson } from "@/lib/overlay-recent-types";
import type { ProgrammePhaseWire } from "@/lib/relay-phase";
import type { SponsorPlan } from "@/lib/sponsor-plan";
import type { OverlayCarromToss, OverlayTennisToss } from "@/lib/overlay-toss";
import type {
  OverlayClosedOver,
  OverlayCricketInningsBreak,
  OverlayCricketLive,
  OverlayCricketToss,
  OverlayHighlights,
} from "@/lib/overlay-cricket";
import type { MatchTimeCfg } from "@/components/v2/scorepad/v3/skins/football-match-time";
import { offsetSampleOf, type ServerOffset } from "@/components/v2/scorepad/server-offset";
import { overlayServerOffset } from "./overlay-server-offset";

export interface LiveFixtureData {
  status: string;
  /** #240: `in_play` and idle for 24 hours (`public_fixtures_v.live_stale`). Read through `isLiveFixture`. */
  live_stale?: boolean;
  summary: {
    headline?: string;
    perSide?: { entrantId: string; line: string }[];
    detail?: unknown;
  } | null;
  // R3.5/Task O — widened from `{ kind?; winner? }`, same gap and same fix as
  // `PublicFixture.outcome` (server/public-site/data.ts, R3.5/Task G): the
  // live polling endpoint (`/api/v1/public/fixtures/[id]`, `publicFixture()`
  // in server/usecases/public.ts) already selects the WHOLE `outcome` JSONB
  // off `public_fixtures_v`, so `method` was already arriving at runtime —
  // this hand-written client type was just under-declaring it. Without
  // `method` here, `LiveScore` cannot say HOW a fixture it is polling was
  // decided, only who won.
  outcome: { kind?: string; winner?: string; loser?: string; method?: string } | null;
  // Task 10 dispatch ruling 1 — the match-centre document `MatchCentre` reads
  // (`data.match_centre`).
  //
  // Task 14b update — the "later task" this comment used to point at has
  // shipped: Task 9 wired `getPublicFixture`'s own `matchCentre` field
  // (`server/public-site/data.ts`) and Task 14 wired BOTH real production
  // callers of this type — the fixture detail page's own
  // `initial.match_centre = data.matchCentre` (`page.tsx`) for first paint,
  // and this same `publicFixture()` (`server/usecases/public.ts:376-377`,
  // the `/api/v1/public/fixtures/[id]` polling endpoint `fetchLiveFixture`
  // below calls) for every poll tick after that. Both go through the
  // identical `loadMatchCentre`, which is non-nullable
  // (`Promise<MatchCentreDocT>`, `match-centre-load.ts:224`) — so in
  // production this field is always populated today, on first paint and on
  // every refresh.
  //
  // Still optional here (not `MatchCentreDocT` bare), not because a real
  // caller can omit it, but because `MatchCentre` itself guards on its
  // absence rather than asserting it non-null (`match-centre.tsx`'s
  // `if (!doc || …) return <fallback/>`) — kept for the deliberately
  // no-`matchCentre` fixtures `page.test.ts`'s `baseData()` still
  // constructs, which prove that fallback path (`mc-fallback`) stays intact.
  match_centre?: MatchCentreDocT;
}

/** The overlay's one poll target (design §3.2). `status`/`summary`/`outcome`
 *  are the SAME row `LiveFixtureData` reads (one authority: match_states);
 *  `clock` and `cricket` are projected server-side off the folded state.
 *  W2 reads `lastSeq` as its mount-seq.
 *
 *  `clock` is present only while the folded state's `asOf.period === phase`:
 *  during a play phase it anchors the stage's 1 Hz tick, and at half-time /
 *  full-time the field is ABSENT so the stage holds the last displayed value.
 *  `anchorAtWallMs` is the wall time of the LAST active envelope, so a viewer
 *  joining mid-half sees `anchorSeconds + (now − anchorAtWallMs)`. */
/** Per-sport overlay T3 (R40 rule 4): the overlay loader's four best-effort sources, each of which can fall back on a
 *  read. `fold` falling back makes the other three unknown too (nothing was folded to derive them from). */
export type OverlaySource = "fold" | "window" | "cricket" | "plan";

/** Groups 1-2 G2 (R18) — the group 1 facts the engine holds and the wire lacked, each beside the loader source it rides
 *  (R40 rule 4; `server/overlay/load.ts`). Group 1 = football, hockey, ice hockey. */
export interface OverlayIntermission {
  /** The ledger seq of the whistle that opened the interval (its correction ROOT's, R56). */
  seq: number;
  /** The engine's own break kind (`naturalBreaks.opensAt`): `half_time`, `period_end`, `quarter_end`, `shootout_break`. */
  kind: string;
  closedPhase: string;
  nextPhase: string;
}
export interface OverlayShootoutKick {
  seq: number;
  side: "home" | "away";
  scored: boolean;
  /** Consent-resolved, absent when the attempt names nobody or the line-up withholds the name (never an id). */
  taker?: RecentPerson;
  /** Period sports only: the goalkeeper the attempt recorded, resolved the same way. */
  keeper?: RecentPerson;
}
export interface OverlayShootout {
  /** Kicks per side before sudden death (the engine's own cfg rule). */
  attempts: number;
  /** The side to kick next, `null` once the shoot-out is decided. */
  next: "home" | "away" | null;
  /** In ledger order; a retaken attempt (`void: true`) is not here — it counts for nothing. */
  kicks: OverlayShootoutKick[];
}
export interface OverlayScorer {
  /** The side CREDITED with the goal (the opponent of the striker's for an own goal). */
  side: "home" | "away";
  person: RecentPerson;
  ownGoal?: true;
  /** The goal's `derived.minute` / `derived.periodTime` (R33/R39), from the one `minuteOf` call. */
  minute?: string;
  periodTime?: { period: string; elapsed: number };
}

export interface OverlayLiveData extends LiveFixtureData {
  lastSeq: number | null;
  /** The match's walkover is of an online knockout's extra game: its loser was not ready in time (`PublicFixture.not_ready`). Absent: any other. */
  not_ready?: true;
  /** Per-sport overlay T3 (R40 rule 4): the loader sources whose catch fired on THIS read, written by the loader
   *  (`server/overlay/load.ts`) and by nothing else. ABSENT = nothing fell back. A source named here answered empty
   *  because it failed, not because it is empty — so the page pulls and forgets nothing on its evidence
   *  (`lib/overlay-incoming.ts` `stageRead`). Distinct from `recent` absent below, the panel's row seed, which the
   *  page reads as an unknown window too. */
  fellBack?: readonly OverlaySource[];
  venueTz: string;
  /** `nominalSeconds` — F16: the phase's declared length, from the cfg the
   *  fixture was folded under (`server/overlay/project.ts`'s
   *  `nominalSecondsOf`). The stage shows `45+` past it instead of counting on;
   *  ABSENT when the state declares no readable length, and the stage then
   *  HOLDS at the anchor rather than ticking without a bound. */
  clock?: {
    phase: string;
    anchorSeconds: number;
    anchorAtWallMs: number;
    nominalSeconds?: number;
    /** G4a (P17): the cfg's per-label `periodSeconds` gives THIS phase a length differing from `nominalSeconds` — periods
     *  of unequal length, which the scalar cannot express. A COUNTDOWN reads `null` rather than a wrong number; the `up`
     *  clock is unchanged. ABSENT otherwise (`server/overlay/project.ts` `periodLengthMayDiffer`). */
    unevenPeriods?: true;
    /** Absent/true = tick; false = hold at anchorSeconds (pad Pause). */
    running?: boolean;
    /** S2-5 ruling 110 — FOOTBALL ONLY: the cfg match time reads (`matchClock`), so its clock is shown in match time
     *  (`45:00` at the second half's start, `90+2:30` in added time). Absent for every other sport. EVERY sport's clock
     *  is anchored on its newest standing `<sport>.clock` event (never a goal), with `anchorAtWallMs` the server's
     *  `recorded_at`, read through the overlay's measured server offset (owner ruling 2026-11-17). */
    matchTime?: MatchTimeCfg;
  };
  cricket?: {
    innings: { runs: number; wickets: number; legalBalls: number; ballsLimit: number | null }[];
  };
  /** Group 3 H2 (R18, R41, R47) — chess's family and time control, off the folded state's cfg at project time (`server/overlay/
   *  project.ts` `chessOf`), `boardgame` only, ABSENT for every other sport and before the first event is folded. `control` is the
   *  cfg's clock in seconds as stored — a TIME CONTROL, never a clock (R41; it is named `control` on the wire so nothing mistakes it
   *  for the `clock` above) — null when the division configured none. `controlKey` is the catalogue's key for it ("10+5"), computed
   *  on the server (C8), null for a clock the catalogue does not hold and for any delay clock. Read through `timeControlText`
   *  (`lib/overlay-board-facts.ts`). */
  chess?: {
    variant: "classical" | "rapid" | "blitz";
    control: { base: number; increment?: number; delay?: number } | null;
    controlKey: string | null;
  } | null;
  /** Group 3 H3 (R18, C11) — carrom's match numbers, off the folded state's cfg at project time (`server/overlay/project.ts`
   *  `carromOf`), `carrom` only, ABSENT for every other sport and before the first event is folded: `gameTo` the points a game is
   *  played to, `maxBoards` the boards after which a level game is settled (the header's "BOARD {b} OF {max}"; a board past it is
   *  the extra board), `bestOf` the games the match is. Read through `carromFactsOf` (`lib/overlay-board-facts.ts`). */
  carrom?: { gameTo: number; maxBoards: number; bestOf: number } | null;
  /** The overlay's match timer (owner, 2026-11-17; the bug header's since R25): the server wall time (ms) of the
   *  surviving `core.start`. Every sport. ABSENT before the match starts, or when the fold is unavailable — the timer
   *  then shows nothing. */
  matchStartedAtMs?: number;
  /** W2 — the last `OVERLAY_RECENT_WINDOW` surviving module events, oldest
   *  first, with the engine's own type strings and a consent-resolved person
   *  where the payload names one (`server/overlay/recent.ts`). The moment slab
   *  derives from this and from nothing else; `match_centre` never arrives on
   *  this payload (it typechecks, because this interface extends
   *  `LiveFixtureData`, and is always `undefined` at runtime).
   *
   *  OPTIONAL here, ALWAYS EMITTED by the endpoint. The asymmetry is deliberate:
   *  `projectOverlayLiveData` always sets an array (possibly empty), but
   *  `fixture-stream-panel/panel.tsx` seeds an `OverlayLiveData` from a fixture ROW
   *  before any poll has happened, and `[]` there would assert "this fixture has
   *  no recent events" when the truth is "none have been loaded". */
  recent?: RecentEvent[];
  /** W2 Task 3 — the crease: who is batting with their figures, the bowler's
   *  analysis and this over's glyphs, from the engine's own scorecard. Absent
   *  for every sport but cricket, and for a cricket fixture between innings or
   *  before its first ball. `cricket` above carries the SCORE; this carries the
   *  people. */
  cricketLive?: OverlayCricketLive | null;
  /** Match openers — toss winner side + bat/bowl election. */
  cricketToss?: OverlayCricketToss | null;
  /** R2005 change 11 — carrom's toss: the side that breaks first. Absent (or null) = no toss taken. Its own shape:
   *  carrom's toss has no winner and no election, so it never rides `cricketToss`. */
  carromToss?: OverlayCarromToss | null;
  /** S2-7 (TN-TS-1) — tennis's toss: the side that serves first. Absent (or null) = no toss taken. */
  tennisToss?: OverlayTennisToss | null;
  /** End-of-over card — most recently completed over in the active innings. */
  lastClosedOver?: OverlayClosedOver | null;
  /** Per-sport overlay T5 — the interval between innings: `seq` the ledger seq of the innings break the replay opened (the
   *  innings card's id, shared with that break's sponsor), `inningsIndex` the closed innings, `target` what the engine
   *  states for the next innings (null unless it is the chase). Set iff the engine states no live innings, no result and
   *  a closed last innings; absent otherwise, and for every sport but cricket. */
  cricketInningsBreak?: OverlayCricketInningsBreak | null;
  /** Per-sport overlay T5b (R18) — who serves the next rally, for the SET-BASED sports only (badminton, table tennis,
   *  volleyball): the engine reader's side (`setBasedServeContext`, server-side off the fold), and `name`, the
   *  consent-resolved name of the person the engine names. `name` is absent when the engine names nobody (every badminton
   *  and indoor volleyball fixture, F14; singles; an undeclared pair order) or the line-up withholds it. ABSENT when the
   *  engine does not know (nothing declared yet, the match over, a deciding set's toss) and for every other sport —
   *  tennis's server rides `summary.detail.serving`. Read it through `serveOf` (`lib/overlay-serve.ts`), never directly. */
  serve?: { side: "home" | "away"; name?: string } | null;
  /** Per-sport overlay T5 — the fixture's raw scheduled start (epoch ms), for the countdown. ABSENT when it has none, and
   *  for a division in setup on BOTH doors (the public view masks it there; the relay door applies the view's rule). */
  scheduledAtMs?: number;
  /** True once play has begun (groups 1-2 G1): cricket's scorecard rule for cricket; for every other toss sport, a `<sport>.*`
   *  event other than the toss on the void-resolved ledger (`wireScoringStarted`, `lib/overlay-toss.ts`). A toss card airs only
   *  while this is false. A read the loader could not fold keeps the cricket bundle's value. */
  scoringStarted?: boolean;
  /** Ended match card — top batter / bowler from the cricket scorecard fold. */
  highlights?: OverlayHighlights | null;
  /** Groups 1-2 G2 (P3, C10) — an interval that is open: football has no break phase (the HT whistle pushes H2 in the
   *  same event), so the clock reads the next period at its start; this says it has not started yet. Football, hockey, ice
   *  hockey only (absent for every other sport); `null` when none is open; withheld on a ledger that ran no clock.
   *  Loader source `window` (computed in `replayDerived`). */
  intermission?: OverlayIntermission | null;
  /** Groups 1-2 G2 — the shoot-out, from the event that enters it (`kicks: []`); `null` before; absent off group 1.
   *  Loader source `fold`. */
  shootout?: OverlayShootout | null;
  /** Groups 1-2 G2 (R34) — football's cards per colour per side `[home, away]`, zeros before any card; absent off football.
   *  A `second_yellow` is counted under its own colour here: the design reads YELLOW / RED from the module's own
   *  predicates. Loader source `fold`. */
  footballCards?: { yellow: [number, number]; second_yellow: [number, number]; red: [number, number] } | null;
  /** Groups 1-2 G2 (I7) — PIM per side `[home, away]`, a period sport with a suspension table; absent otherwise. Loader
   *  source `fold`. */
  penaltyMinutes?: [number, number] | null;
  /** Groups 1-2 G2 — the module's play periods in order (`playPhases` minus `pre` / `SHOOTOUT`), group 1 only. Loader
   *  source `fold`. */
  periodPlan?: readonly string[];
  /** Groups 1-2 G2 (M6) — the period kernel's newest stamp (`state.asOf`), against which a suspension is timed; absent for
   *  football (no timers this round, R35) and every other sport. Loader source `fold`. */
  clockAsOf?: { period: string; elapsed: number } | null;
  /** Groups 1-2 G2 — the seq of the applied event after which the fold's outcome first became non-null (its correction
   *  ROOT's, R56), and that event's type (`core.forfeit` is no sport decision, C9). `null` while undecided and when the
   *  replay stopped. EVERY sport (group 3 reads both). Loader source `window`. */
  decidedSeq?: number | null;
  decidedType?: string | null;
  /** Groups 1-2 G2 (R59 a) — the whole match's named goals in play order, football / hockey / ice hockey: consent-resolved
   *  `{name, masked}`, never an id, and never limited to the recent window. A goal naming nobody, or whose name is
   *  withheld, has no entry. `null` when the replay stopped. Loader source `window`. */
  scorers?: OverlayScorer[] | null;
  /** R2005 fallback B (overlay templates spec 2026-10-15 §4.3): the programme phase the compositor last put on its
   *  heartbeat. Present ONLY on an answer to a verified composed relay page (`sid` + `st`), and only when that beat
   *  carried one — an absent key is absent, never defaulted. Every public answer omits it. */
  programmePhase?: ProgrammePhaseWire;
  /** R4 sponsors on stream (spec 2026-10-27 §3.2): the planner's plan for this fixture — `planSponsors(...).plan`, the
   *  break cards in the recent window and the cards they name. ABSENT or null: no card (rotation off, none ticked).
   *  S5 is the producer (the overlay read path); S7's stage turns `airings` into sponsor moments and puts the ticked
   *  cards (`onStream`) on the scene carousel. */
  sponsorPlan?: SponsorPlan;
}

export interface PublicRealtimeToken {
  token: string;
  channel: string;
}

export async function fetchLiveFixture(fixtureId: string): Promise<LiveFixtureData> {
  // Live scores must never reuse a cached GET — the route's Cache-Control is
  // for shared CDNs; a browser default cache made a 15 s poll return the
  // pre-ball payload in 1 ms (measured 2026-09-12).
  return api<LiveFixtureData>(`/api/v1/public/fixtures/${fixtureId}`, { cache: "no-store" });
}

/** The overlay poll. R2005: a relay page passes its `sid` + `st` (the page's own, already verified server-side), so the
 *  route answers through the same check — `programmePhase` for fallback B, and a fixture that is not public. Without
 *  them the request is byte-for-byte today's. */
export async function fetchOverlayFixture(
  fixtureId: string,
  relay?: { sid: string; st: string },
  opts: { preview?: boolean; phoneKey?: string } = {},
): Promise<OverlayLiveData> {
  const sentAtMs = Date.now();
  return api<OverlayLiveData>(overlayPollPath(fixtureId, relay, opts), {
    cache: "no-store",
    onResponse: (res) => sampleServerOffset(overlayServerOffset, res, sentAtMs, Date.now()),
  });
}

/**
 * S2-5 ruling 110 — the overlay's server offset, sampled from its own polls by the pad's rule (`server-offset.ts`: the
 * `Date` header's second plus half a second, against the request's midpoint; a round trip over 5 s is dropped). A
 * measurement riding the call, never part of its outcome: nothing here throws.
 *
 * One rule the pad does not need: an answer a shared cache served (`Age` above 0) is not sampled. This poll is
 * `public, s-maxage=2` (the overlay route), so an edge may hand back a stored answer whose `Date` is when it was stored,
 * seconds behind the server's now. The pad's `/events` calls are never shared-cached.
 */
export function sampleServerOffset(offset: ServerOffset, res: Response, sentAtMs: number, receivedAtMs: number): void {
  try {
    if (Number(res.headers.get("age") ?? "0") > 0) return;
    const sample = offsetSampleOf(res.headers.get("date"), sentAtMs, receivedAtMs);
    if (sample !== undefined) offset.add(sample);
  } catch {
    // A response whose headers cannot be read is still the poll's answer.
  }
}

/** The overlay poll's path. Exported for the telemetry scrub's test (`st` is a credential on every poll). */
export function overlayPollPath(
  fixtureId: string,
  relay?: { sid: string; st: string },
  opts: { preview?: boolean; phoneKey?: string } = {},
): string {
  const path = `/api/v1/public/fixtures/${fixtureId}/overlay`;
  // Stage A: the phone's door (`host=phone` + its key) — the route's `readDoor` is the one authority for it.
  if (opts.phoneKey) return `${path}?${new URLSearchParams({ host: "phone", [OVERLAY_KEY_PARAM]: opts.phoneKey }).toString()}`;
  if (relay) return `${path}?${new URLSearchParams({ sid: relay.sid, st: relay.st }).toString()}`;
  return opts.preview === true ? `${path}?${new URLSearchParams({ [OVERLAY_PREVIEW_PARAM]: OVERLAY_PREVIEW_VALUE }).toString()}` : path;
}

export { OVERLAY_REALTIME_PURPOSE, type RealtimePurpose };

/** The token route's path. A declared `purpose` (the stream overlay's) and its signed `key` (RT) travel as query
 *  parameters whose names and value live in lib/realtime-purpose.ts, the route's own source for them. Neither → the bare
 *  path, exactly as a spectator page has always asked. Per-sport overlay T2 (C4): the compositor's relay page access
 *  (`sid` + `st`) rides as the overlay read carries it, so the route grants the composed session's page realtime as it
 *  grants the key; `st` is a credential, masked by `scrubScoreUrl` on any path. */
export function realtimeTokenPath(
  fixtureId: string,
  purpose?: RealtimePurpose,
  key?: string,
  relay?: { sid: string; st: string },
): string {
  const path = `/api/v1/public/fixtures/${fixtureId}/realtime-token`;
  const q = new URLSearchParams();
  if (purpose) q.set(REALTIME_PURPOSE_PARAM, purpose);
  if (key) q.set(OVERLAY_KEY_PARAM, key);
  if (relay) {
    q.set("sid", relay.sid);
    q.set("st", relay.st);
  }
  const qs = q.toString();
  return qs ? `${path}?${qs}` : path;
}

export async function fetchPublicRealtimeToken(
  fixtureId: string,
  purpose?: RealtimePurpose,
  key?: string,
  relay?: { sid: string; st: string },
): Promise<PublicRealtimeToken> {
  return api<PublicRealtimeToken>(realtimeTokenPath(fixtureId, purpose, key, relay));
}
