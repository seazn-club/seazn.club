// The staff overlay gallery's snapshots (R2007 decision 6; spec 2026-10-15 §4.8). Every one is produced the way a
// real fixture's overlay payload is: a stream of ENGINE events — drawn from each module's own `arbitraryEvent`, never
// typed by hand — folded through the real `foldFrom`, its status derived by the write path's own rule
// (`nextStatus`, which is `fixtureStatusFromFold` for every event but a finalize), and projected through the real `projectOverlayLiveData` with the same
// recent-window and cricket-bundle builders `load.ts` uses. No DB: the gallery must render on a fresh environment, and
// a hand-built `OverlayLiveData` would prove the fixture rather than the overlay (AGENTS.md class 1).
//
// `gallery-snapshots.test.ts` runs every snapshot back through the overlay's model and `slateStateOf` (the card
// layer's own authority), so a snapshot that does not show the state its kind names fails there.
import "server-only";
import { mulberry32, type EventEnvelope, type Lineup, type LineupPair } from "@seazn/engine/core";
import { resolvePositions, type AnySportModule, type PositionCatalog } from "@seazn/engine/sport";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { RecentPerson } from "@/lib/overlay-recent-types";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import { designFor } from "@/components/overlay/designs";
import { breakCardMoment } from "@/lib/overlay-break-card";
import {
  GALLERY_CARD_SAMPLES,
  GALLERY_RESULT_VARIANT_SPORTS,
  type CardSample,
  type GallerySnapshotKind,
  type PreviewStateKind,
  type ResultVariant,
} from "@/components/overlay/gallery-matrix";
import { deriveCricketScorecard } from "@seazn/engine/sports/cricket";
import { resolveLatestModule } from "@/server/engine-db/registry";
import { foldFrom, type FoldedFixture } from "@/server/engine-db/fold";
import { nextStatus } from "@/server/engine-db/append-event";
import { buildOverlayRecent, nameCricketBundle, overlayCricketBundleIds, replayDerived } from "./recent";
import { wireScoringStarted } from "@/lib/overlay-toss";
import { projectOverlayLiveData } from "./project";
import { group1FoldOf, group1WireOf, periodPlanOf } from "./clock-sport";

/** The two sides every gallery cell shows. The second name is 43 characters: a realistic long club name is what
 *  exposed the `truncate`/`min-w-0` defect (AGENTS.md, the phone composition), so the gallery always carries one. */
export const GALLERY_SIDES = [
  { id: "home", name: "Ashgrove Rovers" },
  { id: "away", name: "Northbridge Athletic Football & Social Club" },
] as const;

/** The card's context pill, as the broadcast page passes it (competition name · stage name). Long on purpose: at the
 *  30 px floor a real competition name overflows the pill, and the gallery must show how it truncates. */
export const GALLERY_SLATE_META = {
  competition: "Ashgrove & District Midweek Twenty20 Championship",
  stage: "Quarter-finals",
} as const;

/** The declared preset each sport's sample is drawn under, where the bare schema default is not a format a club
 *  plays: generic has no default result mode (its schema refuses `{}`), and cricket's overlay is built around T20. */
const GALLERY_PRESET: Readonly<Record<string, string>> = { cricket: "t20", generic: "score" };

/** One seed for every walk: `mulberry32(7)` decides every shipped module by play (probe 2026-10-15: football in 8
 *  events, cricket 68, boardgame 3, carrom 20, generic 2, volleyball 7, badminton 4, tabletennis 7, tennis 5, icehockey
 *  7, hockey 9). A module that stops deciding is refused by name below, never drawn as a half-played "result". */
const SEED = 7;
const MAX_EVENTS = 1500;
/** Wall-clock spacing between sample events, so a clock read off the stream shows minutes, not days. */
const STEP_MS = 40_000;
const FIXTURE_ID = "gallery";

/** Fictional people, one per line-up slot, so a cricket crease, a scorer or a carded player is NAMED on the card
 *  the way a real fixture's consented line-up names them. Some are LONG on purpose (review a, PR #974): a name is the
 *  thing that yields on a full band, and the gallery's figures check can only see a figure cut when a name pushes it. */
const PEOPLE: Readonly<Record<"home" | "away", readonly string[]>> = {
  home: [
    "Rashida Okonkwo",
    "Tomasz Wiśniewski",
    "Ada Okafor",
    "Ines van der Berg",
    "Mikko Lehtonen",
    "Elena Kovačević",
    "Priya Raghunathan",
    "Kwame Mensah-Boateng",
    "Siobhán Ní Dhuibhir",
    "Haruto Fujimoto",
    "Lucía Fernández",
  ],
  away: [
    "Callum MacLeod-Brennan",
    "Jean-Sébastien Tremblay-Desrosiers",
    "Amara Diallo",
    "Ravi Chandrasekhar",
    "Freya Lindqvist",
    "Mateus Carvalho",
    "Yasmin El-Amin",
    "Oskar Nowakowski",
    "Thandiwe Dlamini",
    "Bram de Vries",
    "Noor Haddad",
  ],
};

/** A catalog-valid starting line-up: group minimums first, then round-robin padding within group maximums, each
 *  declared role on one distinct slot. The same construction the engine's conformance harness uses
 *  (`testkit/helpers.ts` `lineupFromCatalog`), restated here because a production module does not import the testkit. */
function lineupFor(catalog: PositionCatalog, entrantId: "home" | "away"): Lineup {
  const positions: (string | undefined)[] = [];
  for (const group of catalog.groups) for (let i = 0; i < (group.min ?? 0); i++) positions.push(group.key);
  const counts = new Map<string, number>(catalog.groups.map((group) => [group.key, group.min ?? 0]));
  for (let cursor = 0; positions.length < catalog.lineup.size; cursor++) {
    if (catalog.groups.length === 0) {
      positions.push(undefined);
      continue;
    }
    const group = catalog.groups[cursor % catalog.groups.length]!;
    const used = counts.get(group.key) ?? 0;
    if (group.max !== undefined && used >= group.max) {
      // Every group full and the line-up still short: the catalog cannot be filled, and looping would never end.
      if (catalog.groups.every((g) => g.max !== undefined && (counts.get(g.key) ?? 0) >= g.max)) break;
      continue;
    }
    counts.set(group.key, used + 1);
    positions.push(group.key);
  }
  const roles = catalog.roles ?? [];
  return {
    entrantId,
    slots: positions.slice(0, catalog.lineup.size).map((positionKey, i) => ({
      personId: `${entrantId}-p${i + 1}`,
      ...(positionKey === undefined ? {} : { positionKey }),
      slot: "starting" as const,
      orderNo: i + 1,
      ...(roles[i] === undefined ? {} : { roles: [roles[i]!.key] }),
    })),
  };
}

const personOf = (id: unknown): RecentPerson | undefined => {
  if (typeof id !== "string") return undefined;
  const match = /^(home|away)-p(\d+)$/.exec(id);
  if (!match) return undefined;
  const name = PEOPLE[match[1] as "home" | "away"][Number(match[2]) - 1];
  return name === undefined ? undefined : { name, masked: false };
};

interface Sample {
  sportKey: string;
  module: AnySportModule;
  cfg: unknown;
  lineups: LineupPair;
  /** The walk, ending on the event that decided the match by play. */
  played: EventEnvelope[];
}

function envelope(seq: number, type: string, payload: unknown): EventEnvelope {
  return { id: `${FIXTURE_ID}-${seq}`, fixtureId: FIXTURE_ID, seq, type, payload, recordedAt: "", recordedBy: null };
}

/** Re-number and re-time a stream so it is gapless from 1 and its last event lands at `now`. */
function stamp(events: readonly { type: string; payload: unknown }[], now: number): EventEnvelope[] {
  return events.map((e, i) => ({
    ...envelope(i + 1, e.type, e.payload),
    recordedAt: new Date(now - (events.length - 1 - i) * STEP_MS).toISOString(),
  }));
}

function sampleFor(sportKey: string): Sample {
  const sportModule = resolveLatestModule(sportKey);
  const preset = GALLERY_PRESET[sportKey];
  const cfg = sportModule.configSchema.parse(preset === undefined ? {} : (sportModule.variants[preset] ?? {}));
  const catalog = resolvePositions(sportModule, cfg);
  const lineups: LineupPair = { home: lineupFor(catalog, "home"), away: lineupFor(catalog, "away") };
  return { sportKey, module: sportModule, cfg, lineups, played: walkToDecision(sportKey, sportModule, cfg, lineups) };
}

/** How many seeds the whole-over search below tries before it refuses by name. The walk is the module's own random generator, so
 *  an innings ends on an over boundary for roughly one seed in `ballsPerOver`; a bound this far past that is a changed generator. */
const WHOLE_OVER_SEARCH_SEEDS = 64;

/**
 * WBR m5 — a cricket sample whose FIRST innings closes on a WHOLE over (the engine scorecard writes "N.0"; the module's summary line
 * writes it bare, "(N)") and whose chase closes on a part over, so the Result card's overs boxes show the path T9 found and its positive
 * pair together. The first seed from 1 whose walk decides by play and whose innings' overs the ENGINE's scorecard
 * (`deriveCricketScorecard`, the same derivation `load.ts` folds) states so — a search, not a hand-typed ledger or a seed typed here,
 * so an engine whose generator moves finds another and a generator that never produces one is refused by name (the guard, with its
 * test). Only cricket writes overs, so only cricket asks.
 */
export function wholeOverSampleFor(sportKey: string, seeds: number = WHOLE_OVER_SEARCH_SEEDS): Sample {
  const base = sampleFor(sportKey);
  let undecided = 0;
  for (let seed = 1; seed <= seeds; seed++) {
    let played: EventEnvelope[];
    try {
      played = walkToDecision(sportKey, base.module, base.cfg, base.lineups, seed);
    } catch {
      // A walk that does not decide by play (or keeps drawing non-play events) is not a candidate; counted so the refusal says how many.
      undecided++;
      continue;
    }
    const [first, chase] = deriveCricketScorecard({ events: played as never, cfg: base.cfg as never, lineups: base.lineups }).innings;
    // The chase must close on a PART over: one card then shows both forms ("(N.0)" beside "(N.r)"), the positive pair.
    if (
      first !== undefined && first.total.legalBalls > 0 && /^\d+\.0$/.test(first.total.overs) &&
      chase !== undefined && /^\d+\.[1-9]$/.test(chase.total.overs)
    ) {
      return { ...base, played };
    }
  }
  throw new Error(
    `overlay gallery: no seed in 1..${seeds} gives ${sportKey} a whole-over first innings and a part-over chase (${undecided} walks did not decide)`,
  );
}

/**
 * The seeded walk to a decision BY PLAY: the module's own generated events, applied one at a time until the module
 * decides. Exported for its guard's test.
 *
 * It records play only: a sport event, or the start. Any other `core.*` draw is redrawn — a forfeit, an abandon or a
 * void would end or rewrite the match by something other than play, and a kernel-owned type (suspend, resume, settle,
 * the lineup family) is one the kernel folds itself and the module refuses (review I-1, `outcome-readers.test.ts`) —
 * as the conformance walk does for a decided-by-play stream; a generator that yields nothing else for 64 draws throws,
 * naming the type. ONE predicate covers both: every type `kernelOwnsEvent` can claim is a `core.*` type other than the
 * start, so asking it as well would be a second check that can never fire (review, PR #974) — the test file holds that
 * from the kernel's own `CORE_EVENT_SCHEMAS`. The stop test reads the module's outcome of its OWN state: the walk is not
 * a fold (no settle or withdrawal can be in it); the snapshot it feeds is folded through `foldFrom` and read through
 * `outcomeOf`.
 *
 * A sanction at a level the module declares as match-ending (W2e X-SE-1: a badminton black card, a tennis default) is
 * redrawn too: the generator answers it with its ending, a forfeit, so taking it would leave the walk nothing but
 * `core.forfeit` to draw, and the gallery's ended sample is a decision by play. `seed` is the gallery's own unless a test
 * sweeps it.
 */
export function walkToDecision(
  sportKey: string,
  sportModule: AnySportModule,
  cfg: unknown,
  lineups: LineupPair,
  seed: number = SEED,
): EventEnvelope[] {
  const rng = mulberry32(seed);
  let state = sportModule.init(cfg, lineups);
  const played: EventEnvelope[] = [];
  const ending = sportModule.sanctionEnding;
  const endsTheMatch = (e: { type: string; payload: unknown }) =>
    ending !== undefined && e.type === ending.eventType && ending.endLevels.includes((e.payload as { level?: string }).level ?? "");
  const isPlay = (e: { type: string; payload: unknown }) => (!e.type.startsWith("core.") || e.type === "core.start") && !endsTheMatch(e);
  for (let n = 1; n <= MAX_EVENTS; n++) {
    let next = sportModule.arbitraryEvent?.(state, rng) ?? null;
    for (let k = 0; k < 64 && next !== null && !isPlay(next); k++) {
      next = sportModule.arbitraryEvent?.(state, rng) ?? null;
    }
    if (next === null) break;
    if (!isPlay(next)) {
      throw new Error(`overlay gallery: ${sportKey}'s generator kept yielding ${next.type}; the walk records only play`);
    }
    const ev = envelope(n, next.type, next.payload);
    state = sportModule.apply(state, ev);
    played.push(ev);
    if (sportModule.outcome(state) !== null) return played;
  }
  throw new Error(`overlay gallery: ${sportKey} did not decide by play within ${MAX_EVENTS} events (seed ${seed})`);
}

/** Fold a stream and project it exactly as `load.ts` does: status from the write path's rule unless `status` is
 *  stated (a status no event writes), recent window with the replay's annotations, cricket bundle named. */
function project(
  sample: Sample,
  events: EventEnvelope[],
  opts: { stageKind?: string | null; status?: string } = {},
): { data: OverlayLiveData; folded: FoldedFixture | null; derivedStatus: string } {
  const { sportKey, module: sportModule, cfg, lineups } = sample;
  if (events.length === 0) {
    const status = opts.status ?? "scheduled";
    return {
      data: projectOverlayLiveData({
        row: { status, summary: null, outcome: null, last_seq: null },
        folded: null,
        venueTz: "UTC",
        sportKey,
      }),
      folded: null,
      derivedStatus: "scheduled",
    };
  }
  const stageKind = opts.stageKind ?? null;
  const folded = foldFrom(FIXTURE_ID, { sportKey, module: sportModule, cfg, lineups, envelopes: events, stageKind });
  const last = events[events.length - 1]!;
  const derivedStatus = nextStatus(last.type, folded.outcome, folded.active, stageKind);
  const replay = replayDerived({ sportKey, module: sportModule, cfg, lineups, active: folded.active });
  const { bySeq, breaks, breaksComplete } = replay;
  const recent = buildOverlayRecent({ active: folded.active, sides: ["home", "away"], personOf, derived: bySeq });
  // T5's innings break (`load.ts` does the same): proven only by the replay's COMPLETE break list, never a guessed seq.
  const cricket = nameCricketBundle(
    overlayCricketBundleIds({ sportKey, module: sportModule, cfg, lineups }, folded.active, breaksComplete ? breaks : null),
    personOf,
  );
  const data = projectOverlayLiveData({
    row: {
      status: opts.status ?? derivedStatus,
      summary: folded.summary as OverlayLiveData["summary"],
      outcome: folded.outcome as OverlayLiveData["outcome"],
      last_seq: folded.lastSeq,
    },
    folded,
    venueTz: "UTC",
    sportKey,
    recent,
    cricketLive: cricket.live,
    cricketToss: cricket.toss,
    lastClosedOver: cricket.lastClosedOver,
    // G1: the loader's own rule (`load.ts`), so the gallery projects a snapshot exactly as a live page would receive it.
    scoringStarted: wireScoringStarted(sportKey, cricket.scoringStarted, folded.active),
    highlights: cricket.highlights,
    cricketInningsBreak: cricket.inningsBreak,
    // G2: the group 1 facts through the loader's own assembly (`group1FoldOf` + `group1WireOf`), so a gallery frame carries
    // what a live page would receive — `personOf` here is the gallery's own stand-in for consent.
    group1: group1WireOf({ fold: group1FoldOf(sportModule, folded), replay, personOf }),
  });
  return { data, folded, derivedStatus };
}

function refuseUnless(cond: boolean, what: string): void {
  if (!cond) throw new Error(`overlay gallery: ${what}`);
}

/** The match in play: the longest prefix of the walk that leaves it undecided — the most score a live frame can show. */
const livePrefix = (sample: Sample) => sample.played.slice(0, -1).map(({ type, payload }) => ({ type, payload }));
const fullPlay = (sample: Sample) => sample.played.map(({ type, payload }) => ({ type, payload }));

/**
 * The live prefix with the sport's own clock event at its end, for a sport that declares one (owner 2026-11-18). The
 * on-air clock is anchored on that event and nothing else (`project.ts` `clockOf`), and the generated walk never yields
 * one, so without it football, hockey and ice hockey were drawn with no clock. HELD (`running: false`), at the fold's
 * own last stamp in the phase the sample stands in (0 with none), so every frame of the gallery reads the same. A sport
 * with no clock event, and a sample standing in a phase with no stamp to name, are returned as they came.
 */
function withHeldClock(sample: Sample, events: { type: string; payload: unknown }[]): { type: string; payload: unknown }[] {
  const clockType = `${sample.sportKey}.clock`;
  if ((sample.module.eventSchemas as Record<string, unknown> | undefined)?.[clockType] === undefined) return events;
  if (events.length === 0) return events;
  const state = project(sample, stamp(events, 0)).folded?.state as { phase?: unknown; asOf?: { period?: unknown; elapsed?: unknown } } | undefined;
  if (typeof state?.phase !== "string") return events;
  const elapsed = state.asOf?.period === state.phase && typeof state.asOf.elapsed === "number" ? state.asOf.elapsed : 0;
  return [...events, { type: clockType, payload: { at: { period: state.phase, elapsed }, running: false } }];
}

export type GallerySnapshots = Record<string, Record<GallerySnapshotKind, OverlayLiveData>>;

/** Every overlay sport × warming / live / ended. `now` anchors the event times (the live clock reads them). `sportKeys` narrows the
 *  walk to the sports a caller draws (the Streaming page's club-style preview draws only the club's own); a key the overlay does not
 *  render is refused by name, never drawn as a guess. Default: every overlay sport, the staff gallery's. */
export function gallerySnapshots(now: number = Date.now(), sportKeys: readonly string[] = OVERLAY_SPORT_KEYS): GallerySnapshots {
  const out: GallerySnapshots = {};
  for (const sportKey of sportKeys) {
    if (!OVERLAY_SPORT_KEYS.includes(sportKey)) throw new Error(`overlay gallery: ${sportKey} is not an overlay sport`);
    out[sportKey] = threeStatesOf(sampleFor(sportKey), now);
  }
  return out;
}

/** One sport's warming / live / ended, each the state it names by the write path's own rule (the guards, not comments). */
function threeStatesOf(sample: Sample, now: number): Record<GallerySnapshotKind, OverlayLiveData> {
  const { sportKey } = sample;
  const warming = project(sample, []);
  const live = project(sample, stamp(withHeldClock(sample, livePrefix(sample)), now));
  const ended = project(sample, stamp(fullPlay(sample), now));
  refuseUnless(live.derivedStatus === "in_play", `${sportKey} live prefix folds to ${live.derivedStatus}`);
  refuseUnless(ended.derivedStatus === "decided", `${sportKey} full play folds to ${ended.derivedStatus}`);
  return { warming: warming.data, live: live.data, ended: ended.data };
}

/** The abandoned state (WBR I2; the Result-card variant's own recipe): the match in play, then `core.abandon`, in a knockout stage —
 *  a cricket abandon with no result folds to a level no-result (CK-AB-2), which the status rule holds as "abandoned" only where a
 *  level result is forbidden. An ended fixture with NO verdict: the picture a phone or a browser source shows as its Final screen
 *  for a match that did not finish (mock cms29c01 §5c). */
function abandonedOf(sample: Sample, now: number): ReturnType<typeof project> {
  return project(sample, stamp([...livePrefix(sample), { type: "core.abandon", payload: { reason: "weather" } }], now), {
    stageKind: "knockout",
  });
}

/**
 * Every overlay sport's states for the Overlay preview card's six chips (WBR I2, m5): the gallery's three, plus ABANDONED — the Stream
 * ended chip's state, the one `final` picture a phone or a browser source can reach on a match that is not decided (`overlayPhaseFor`
 * gives `final` only on an ended slate) — and, for cricket, a Result (`ended`) sample whose first innings closes on a whole over, so
 * the N.0 path is on the card (`wholeOverSampleFor`). Same arguments and refusals as `gallerySnapshots`. The staff gallery keeps its
 * three kinds: no gallery cell draws an abandoned fixture except the Result variants, which have their own producer.
 */
export function galleryPreviewStates(
  now: number = Date.now(),
  sportKeys: readonly string[] = OVERLAY_SPORT_KEYS,
): Record<string, Record<PreviewStateKind, OverlayLiveData>> {
  const out: Record<string, Record<PreviewStateKind, OverlayLiveData>> = {};
  for (const sportKey of sportKeys) {
    if (!OVERLAY_SPORT_KEYS.includes(sportKey)) throw new Error(`overlay gallery: ${sportKey} is not an overlay sport`);
    const sample = sampleFor(sportKey);
    const three = threeStatesOf(sample, now);
    const abandoned = abandonedOf(sample, now);
    refuseUnless(abandoned.derivedStatus === "abandoned", `${sportKey}'s live prefix then core.abandon folds to ${abandoned.derivedStatus}`);
    let ended = three.ended;
    if (sportKey === "cricket") {
      const wholeSample = wholeOverSampleFor(sportKey);
      const whole = project(wholeSample, stamp(fullPlay(wholeSample), now));
      refuseUnless(whole.derivedStatus === "decided", `${sportKey}'s whole-over sample folds to ${whole.derivedStatus}`);
      ended = whole.data;
    }
    // The Break chip's break-card picture: the match at its first carded break; a design that cards none has no such picture, so the
    // state is the live one (the preview card draws no break-card step for it — `breakStepsOf`).
    out[sportKey] = { ...three, ended, abandoned: abandoned.data, break: firstCardedBreakOf(sample, now) ?? three.live };
  }
  return out;
}

/** The match at the FIRST break its design cards: the earliest prefix of the seeded walk whose recent window holds a break the design's
 *  `breakCards` names, judged by the card's OWN producer (`breakCardMoment`) over the real window — never a hand-set field. Null when the
 *  design cards no break or the walk never opens one (the caller refuses by name). A card drawn from the wrong state would read as a
 *  design defect. */
function firstCardedBreakOf(sample: Sample, now: number): OverlayLiveData | null {
  const breakCards = designFor(sample.sportKey).breakCards;
  if (breakCards.length === 0) return null;
  // A real match's scorer starts the clock before the whistle: the replay opens the interval (the bug's HT / END Q1 cell) only when the
  // ledger BEFORE the break held a `.clock` event (`stepIntermission`, C10) and the seeded walk holds none, so the clock is started at
  // the plan's first period right after the match starts — the same event the scorer's pad writes.
  const clockType = `${sample.sportKey}.clock`;
  const firstPeriod = periodPlanOf(sample.module, sample.cfg)?.[0];
  const hasClock = (sample.module.eventSchemas as Record<string, unknown> | undefined)?.[clockType] !== undefined && firstPeriod !== undefined;
  for (let n = 1; n < sample.played.length; n++) {
    const played = sample.played.slice(0, n).map(({ type, payload }) => ({ type, payload }));
    const at = played[0]?.type === "core.start" ? 1 : 0; // the engine refuses a clock before the match has started
    const prefix = hasClock ? [...played.slice(0, at), { type: clockType, payload: { at: { period: firstPeriod, elapsed: 0 }, running: true } }, ...played.slice(at)] : played;
    const made = project(sample, stamp(prefix, now));
    if (made.derivedStatus !== "in_play") continue;
    if (breakCardMoment({ recent: made.data.recent, baselineSeq: 0, breakCards, msg: (key) => key }).length > 0) return made.data;
  }
  return null;
}

/**
 * Per-sport overlay T8 — the states a gallery CARD cell is drawn from: the over and batter cards read the live sample, the
 * innings card the interval between innings, the toss card a match with its toss recorded and no ball bowled. One snapshot
 * per sample id, each folded through the same `project` as the three kinds above.
 *
 * The two states no kind names are the FIRST prefix of the seeded walk that shows them — the earliest the real fold, replay
 * and cricket bundle say it is a toss with no scoring / an innings break — never a hand-set field. A walk that never reaches
 * the state is refused by name (the guard, with its test): a card drawn from the wrong state would read as a design defect.
 */
export function galleryCardSnapshots(
  now: number = Date.now(),
  samples: readonly CardSample[] = GALLERY_CARD_SAMPLES,
): Record<string, OverlayLiveData> {
  const out: Record<string, OverlayLiveData> = {};
  const walked = new Map<string, Sample>();
  for (const card of samples) {
    if (!OVERLAY_SPORT_KEYS.includes(card.sportKey)) throw new Error(`overlay gallery: ${card.sportKey} is not an overlay sport`);
    let sample = walked.get(card.sportKey);
    if (sample === undefined) {
      sample = sampleFor(card.sportKey);
      walked.set(card.sportKey, sample);
    }
    if (card.state === "live") {
      out[card.id] = project(sample, stamp(withHeldClock(sample, livePrefix(sample)), now)).data;
      continue;
    }
    if (card.state === "break") {
      const brk = firstCardedBreakOf(sample, now);
      if (brk === null) throw new Error(`overlay gallery: ${card.sportKey}'s walk never reaches the ${card.state} state for ${card.id}`);
      out[card.id] = brk;
      continue;
    }
    // A toss card airs over a match that has STARTED (a scheduled fixture shows the warming card, which owns the canvas and
    // stages no toss), so both states require the write path's own `in_play`.
    const reached = (data: OverlayLiveData, status: string) =>
      status === "in_play" && (card.state === "toss" ? data.cricketToss != null && data.scoringStarted === false : data.cricketInningsBreak != null);
    let found: OverlayLiveData | null = null;
    for (let n = 1; n < sample.played.length && found === null; n++) {
      const prefix = sample.played.slice(0, n).map(({ type, payload }) => ({ type, payload }));
      const made = project(sample, stamp(prefix, now));
      if (reached(made.data, made.derivedStatus)) found = made.data;
    }
    if (found === null) throw new Error(`overlay gallery: ${card.sportKey}'s walk never reaches the ${card.state} state for ${card.id}`);
    out[card.id] = found;
  }
  return out;
}

/** The Result-card variants other than "decided by play" (review m11), in display order. */
export const GALLERY_RESULT_STATUSES = ["finalized", "forfeited", "abandoned", "cancelled", "needs_decision"] as const;

/**
 * How each variant is produced. `derived` variants come out of the write path's status rule over real events; the
 * `stated` ones are statuses no event writes for the sport, so the row carries them over a real fold:
 *  - `cancelled` is written by the organiser and the import path, never by an event (`usecases/stages/`);
 *  - `needs_decision` is a LEVEL result in a bracket (ruling 79), and badminton cannot finish level; it is stated for
 *    both sports so the two cards are drawn over the same in-play fold.
 * `abandoned` runs in a knockout stage: a cricket abandon with no result folds to a level no-result (CK-AB-2), which
 * the status rule holds as "abandoned" only where a level result is forbidden.
 */
type Recipe = (sample: Sample, now: number) => ReturnType<typeof project> & { stated: boolean };

const RECIPES: Readonly<Record<(typeof GALLERY_RESULT_STATUSES)[number], Recipe>> = {
  finalized: (s, now) => ({
    ...project(s, stamp([...fullPlay(s), { type: "core.finalize", payload: {} }], now)),
    stated: false,
  }),
  forfeited: (s, now) => ({
    ...project(s, stamp([{ type: "core.forfeit", payload: { by: "away", reason: "walkover" } }], now)),
    stated: false,
  }),
  abandoned: (s, now) => ({ ...abandonedOf(s, now), stated: false }),
  cancelled: (s, now) => ({ ...project(s, stamp(livePrefix(s), now), { status: "cancelled" }), stated: true }),
  needs_decision: (s, now) => ({
    ...project(s, stamp(livePrefix(s), now), { status: "needs_decision" }),
    stated: true,
  }),
};

export interface GalleryResultVariant {
  variant: ResultVariant;
  snapshot: OverlayLiveData;
}

/** One snapshot per (variant sport, result status). A derived variant whose events do not produce its status is
 *  refused by name: the card would otherwise be drawn for a status the product never reaches that way. */
export function galleryResultVariants(now: number = Date.now()): GalleryResultVariant[] {
  const out: GalleryResultVariant[] = [];
  for (const sportKey of GALLERY_RESULT_VARIANT_SPORTS) {
    const sample = sampleFor(sportKey);
    for (const status of GALLERY_RESULT_STATUSES) {
      const made = RECIPES[status](sample, now);
      if (!made.stated) refuseUnless(made.derivedStatus === status, `${sportKey}/${status} folds to ${made.derivedStatus}`);
      out.push({ variant: { status, sportKey }, snapshot: made.data });
    }
  }
  return out;
}
