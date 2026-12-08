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
import { foldMatchWithStoppage, mulberry32, summaryOf, type EventEnvelope, type Lineup, type LineupPair } from "@seazn/engine/core";
import { foldedFactsOf } from "@/lib/folded-facts";
import { resolvePositions, type AnySportModule, type PositionCatalog } from "@seazn/engine/sport";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { RecentPerson } from "@/lib/overlay-recent-types";
import { OVERLAY_SPORT_KEYS } from "@/components/overlay/overlay-tokens";
import { designFor } from "@/components/overlay/designs";
import { breakCardMoment } from "@/lib/overlay-break-card";
import { carromFactsOf, chessFactsOf } from "@/lib/overlay-board-facts";
import {
  GALLERY_CARD_SAMPLES,
  GALLERY_RESULT_VARIANT_SPORTS,
  GALLERY_STATE_SAMPLES,
  GROUP3_SPORTS,
  type CardSample,
  type GallerySnapshotKind,
  type PreviewStateKind,
  type ResultVariant,
  type StateSample,
} from "@/components/overlay/gallery-matrix";
import { deriveCricketScorecard } from "@seazn/engine/sports/cricket";
import { DECISIVE_METHODS, DRAWN_METHODS } from "@seazn/engine/sports/boardgame";
import { resolveLatestModule } from "@/server/engine-db/registry";
import { foldFrom, type FoldedFixture } from "@/server/engine-db/fold";
import { nextStatus } from "@/server/engine-db/append-event";
import { buildOverlayRecent, nameCricketBundle, overlayCricketBundleIds, replayDerived } from "./recent";
import { overlayTossOf, wireScoringStarted } from "@/lib/overlay-toss";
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

/** A sport whose sample needs a cfg no variant states. Chess (group 3 H2, R47): the module's variants name a family and no clock, but
 *  the staff gallery must draw the header's time-control label, so the sample is a rapid 15+10 game — a catalogue control
 *  (`SHIP1_TIME_CONTROLS`), read back through the loader's own `chessOf` (the gallery test pins the key to the catalogue's). */
const GALLERY_CFG: Readonly<Record<string, unknown>> = { boardgame: { variant: "rapid", clock: { base: 900, increment: 10 } } };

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

/** A sport's module, parsed cfg and line-ups with NO played events: the base every walk and every scripted state starts from. `raw` replaces the
 *  sample's own cfg (a state that needs another format: football's quarters, a hockey variant with a shoot-out). */
function bareSample(sportKey: string, raw?: unknown): Sample {
  const sportModule = resolveLatestModule(sportKey);
  const preset = GALLERY_PRESET[sportKey];
  const cfg = sportModule.configSchema.parse(raw ?? GALLERY_CFG[sportKey] ?? (preset === undefined ? {} : (sportModule.variants[preset] ?? {})));
  const catalog = resolvePositions(sportModule, cfg);
  const lineups: LineupPair = { home: lineupFor(catalog, "home"), away: lineupFor(catalog, "away") };
  return { sportKey, module: sportModule, cfg, lineups, played: [] };
}

function sampleFor(sportKey: string): Sample {
  const base = bareSample(sportKey);
  return { ...base, played: walkToDecision(sportKey, base.module, base.cfg, base.lineups) };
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
      // G7: a sample that names its break kind is drawn AT that break (the scripted ledger the interval cells use); one that names none keeps the
      // first carded break of the seeded walk.
      const brk = card.breakKind === undefined ? firstCardedBreakOf(sample, now) : breakStateOf(card.sportKey, card.breakKind, now);
      if (brk === null) throw new Error(`overlay gallery: ${card.sportKey}'s walk never reaches the ${card.state} state for ${card.id}`);
      out[card.id] = brk;
      continue;
    }
    if (card.state === "toss" && (card.sportKey === "tennis" || card.sportKey === "carrom")) {
      out[card.id] = card.sportKey === "tennis" ? tennisTossState(now) : carromTossState(now);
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

// ---------------------------------------------------------------------------------------------------------------------
// Groups 1-2 G7 — SCRIPTED STATES: the match at a break kind, in a shoot-out, with a suspension running, at deuce, decided.
//
// The seeded walk (`walkToDecision`) decides a match in a handful of events and never reaches most of these, so each state is a SCRIPT: a
// short ledger of the module's own events written the way the scorer's pad writes them. Every event is parsed by the module's own schema and
// folded under the write path's strict gate (`Rig.add`), so a script the engine would refuse fails here by name, and a script is steered by the
// engine's own readers — `legalPeriodMarkers` for football's next whistle, the period kernels' `nextAdvance`, the wire's `shootout.next`, the
// summary's `sets` — never a count typed here. What the gallery draws is then the loader's own projection of that ledger (`project`), so a state
// cell is what a live page would receive. SAMPLE VALUES ONLY: nothing here is read by a viewer.
// ---------------------------------------------------------------------------------------------------------------------

type Side = "home" | "away";

/** A ledger being scripted. */
interface Rig {
  sample: Sample;
  events: { type: string; payload: unknown }[];
  /** Appends one event: parsed by the module's own schema, then folded under the write path's strict gate. */
  add(type: string, payload?: unknown): void;
  /** The folded state, and the engine's own summary detail over the events so far. */
  state(): Record<string, unknown>;
  detail(): Record<string, unknown>;
}

function rigOf(sample: Sample): Rig {
  const events: Rig["events"] = [];
  const envelopes = () => events.map((e, i) => envelope(i + 1, e.type, e.payload));
  // The one read fold of the ledger so far (W7a, engine 12.0.0: the whole fold, so the summary reads its Time too).
  const fold = () => foldMatchWithStoppage(sample.module as never, sample.cfg as never, sample.lineups, envelopes());
  return {
    sample,
    events,
    add(type, payload = {}) {
      const schema = (sample.module.eventSchemas as Record<string, { parse(v: unknown): unknown }> | undefined)?.[type];
      if (schema !== undefined) schema.parse(payload);
      events.push({ type, payload });
      try {
        // The write path's own gate: a candidate the console would refuse (a goal kind the sport lacks, a whistle out of phase) throws here.
        foldMatchWithStoppage(sample.module as never, sample.cfg as never, sample.lineups, envelopes(), { strictFromSeq: events.length } as never);
      } catch (err) {
        events.pop(); // a refused event is never kept: the ledger stays what the engine accepted
        throw err;
      }
    },
    state: () => fold().state as unknown as Record<string, unknown>,
    // W7a (engine 12.0.0): the summary over the WHOLE fold's facts (`foldedFactsOf`), its Time included.
    detail: () => (summaryOf(sample.module as never, foldedFactsOf(fold())) as unknown as { detail: Record<string, unknown> }).detail,
  };
}

const personOfSide = (side: Side, n: number): string => `${side}-p${n}`;
const otherSide = (side: Side): Side => (side === "home" ? "away" : "home");

/** The period the clock stands in and a stamp inside it, strictly after every earlier stamp (the engine's `asOf` never runs backwards). */
function stampOf(rig: Rig): { period: string; elapsed: number } {
  const phase = rig.state().phase;
  if (typeof phase !== "string") throw new Error(`overlay gallery: ${rig.sample.sportKey}'s state names no phase`);
  return { period: phase, elapsed: 300 + rig.events.length * 15 };
}

// -- group 1 -----------------------------------------------------------------------------------------------------------------

/** A started match with its clock running in the first period of the module's own plan. */
function startG1(rig: Rig): void {
  const first = periodPlanOf(rig.sample.module, rig.sample.cfg)?.[0];
  if (first === undefined) throw new Error(`overlay gallery: ${rig.sample.sportKey} declares no period plan`);
  rig.add("core.start", {});
  rig.add(`${rig.sample.sportKey}.clock`, { running: true, at: { period: first, elapsed: 0 } });
}

/** One goal for `side`, by that side's `n`-th player, stamped in the period the match stands in. */
function goalG1(rig: Rig, side: Side, n: number): void {
  const at = stampOf(rig);
  const by = side;
  const person = personOfSide(side, n);
  if (rig.sample.sportKey === "football") rig.add("football.goal", { by, scorer: person, at });
  else if (rig.sample.sportKey === "hockey") rig.add("hockey.goal", { by, person, kind: "fg", at });
  else rig.add("icehockey.goal", { by, person, at });
}

/** The next whistle the ENGINE offers, written — or false when it offers none (the match is decided, or the kicks are next). */
function advanceG1(rig: Rig): boolean {
  if (rig.sample.sportKey === "football") {
    // Football's engine exports no "next whistle" reader to the app (`legalPeriodMarkers` is the pad's), so the ENGINE is asked the only way it
    // answers here: each marker its own `football.period` schema declares is offered in turn and the write path's gate takes the one it accepts.
    const markers = (rig.sample.module.eventSchemas as Record<string, { shape?: { phase?: { options?: readonly string[] } } }>)["football.period"]?.shape?.phase?.options;
    if (markers === undefined) throw new Error("overlay gallery: football's period schema declares no markers");
    for (const marker of markers) {
      try {
        rig.add("football.period", { phase: marker });
        return true;
      } catch {
        // refused in this phase: the next marker
      }
    }
    return false;
  }
  const next = rig.detail().nextAdvance;
  if (typeof next !== "string") return false;
  rig.add(`${rig.sample.sportKey}.period.advance`, { to: next });
  return true;
}

/** Has the LAST event opened a break of `kind`? Read off the loader's own replay (`derived.breaksOpened`), never off a rule restated here. */
function openedKind(rig: Rig, kind: string, now: number): boolean {
  const data = project(rig.sample, stamp(rig.events, now)).data;
  return data.recent?.at(-1)?.derived?.breaksOpened?.some((b) => b.kind === kind) === true;
}

/** Whistle after whistle, until the break of `kind` opens; false when the engine offers no more whistles first. */
function advanceUntilBreak(rig: Rig, kind: string, now: number): boolean {
  for (let n = 0; n < 16; n++) {
    if (!advanceG1(rig)) return false;
    if (openedKind(rig, kind, now)) return true;
  }
  return false;
}

/** The shoot-out reached: level at every whistle, so the engine's own plan walks to the kicks. */
function reachShootout(rig: Rig): void {
  startG1(rig);
  for (let n = 0; n < 16 && rig.state().phase !== "SHOOTOUT"; n++) {
    if (!advanceG1(rig)) break;
  }
  if (rig.state().phase !== "SHOOTOUT") throw new Error(`overlay gallery: ${rig.sample.sportKey}'s ledger never reached its shoot-out`);
}

/** One kick for `side`: football's `shootout.kick`, the period kernels' `shootout.attempt` (the keeper is the other side's first person). */
function kickG1(rig: Rig, side: Side, scored: boolean): void {
  const person = personOfSide(side, 9);
  if (rig.sample.sportKey === "football") rig.add("football.shootout.kick", { by: side, person, scored });
  else rig.add(`${rig.sample.sportKey}.shootout.attempt`, { by: side, person, goalkeeper: personOfSide(otherSide(side), 1), scored });
}

/** The kicks the wire (`group1WireOf`, the loader's own) reports so far, and whose turn it is. */
function shootoutOf(rig: Rig, now: number): { next: Side | null; kicks: number; attempts: number } {
  const so = project(rig.sample, stamp(rig.events, now)).data.shootout;
  if (so === null || so === undefined) throw new Error(`overlay gallery: ${rig.sample.sportKey}'s wire carries no shoot-out`);
  return { next: so.next, kicks: so.kicks.length, attempts: so.attempts };
}

/** Kicks until `done` says stop: whoever the engine says is next kicks; `scores(side, n)` is the script's result for the n-th kick. */
function kickUntil(rig: Rig, now: number, scores: (side: Side, n: number) => boolean, done: (so: ReturnType<typeof shootoutOf>) => boolean): void {
  for (let n = 0; n < 60; n++) {
    const so = shootoutOf(rig, now);
    if (done(so)) return;
    // Nobody has kicked first before the first kick (the wire answers null), so the first is the home side's; after it, the engine's.
    const side = so.kicks === 0 ? "home" : so.next;
    if (side === null) return;
    kickG1(rig, side, scores(side, so.kicks));
  }
  throw new Error(`overlay gallery: ${rig.sample.sportKey}'s shoot-out did not settle within 60 kicks`);
}

/** Group 1's three shoot-out states: running (three kicks in), sudden death (level after `attempts` each, one kick beyond), decided (home scores
 *  every kick, away misses every kick, to the engine's own decision). */
function shootoutState(sportKey: string, kind: "running" | "sudden-death" | "decided", now: number): Rig {
  const rig = rigOf(bareSample(sportKey, shootoutCfgOf(sportKey)));
  reachShootout(rig);
  if (kind === "running") {
    kickUntil(rig, now, (side) => side === "home", (so) => so.kicks >= 3);
  } else if (kind === "sudden-death") {
    // Every kick scores: level after `attempts` each, then the first sudden-death kick.
    const first = shootoutOf(rig, now);
    kickUntil(rig, now, () => true, (so) => so.kicks >= 2 * first.attempts + 1);
  } else {
    kickUntil(rig, now, (side) => side === "home", (so) => so.kicks > 0 && so.next === null);
  }
  return rig;
}

/** The cfg a group 1 sport needs for its shoot-out to be reachable (football's is knockout-only and off by default, hockey's lives in a variant). */
function shootoutCfgOf(sportKey: string): unknown {
  if (sportKey === "football") return { shootout: true, extraTime: { enabled: false, halfMinutes: 15 } };
  if (sportKey === "hockey") return resolveLatestModule("hockey").variants["fih-shootout"];
  return undefined;
}

/** The match at the break of `kind`: its own cfg where the default format never opens it (football's quarters, hockey's shoot-out). */
function breakCfgOf(sportKey: string, kind: string): unknown {
  if (kind === "shootout_break") return shootoutCfgOf(sportKey);
  if (sportKey === "football" && kind === "period_end") return resolveLatestModule("football").variants["mini-soccer"];
  return undefined;
}

// -- group 2 -----------------------------------------------------------------------------------------------------------------

/** One point (a rally) for `side`, as the console writes it: tennis `tennis.point { by }`, the others `<sport>.rally { wonBy }`, the first rally
 *  declaring HOME the server (the set-based sports know who serves only once a rally says so). */
function pointSet(rig: Rig, side: Side): void {
  if (rig.sample.sportKey === "tennis") {
    rig.add("tennis.point", { by: side });
    return;
  }
  const first = !rig.events.some((e) => e.type === `${rig.sample.sportKey}.rally`);
  rig.add(`${rig.sample.sportKey}.rally`, { wonBy: side, ...(first ? { serving: "home" } : {}) });
}

const startSet = (rig: Rig): void => rig.add("core.start", {});

/** A pattern of points ("HHA"…), `H` the home side's. */
function pointsSet(rig: Rig, pattern: string): void {
  for (const ch of pattern) pointSet(rig, ch === "H" ? "home" : "away");
}

/** One whole set (a tennis set is six love games) won by `side`, to the engine's own targets: the cfg's `setTo` (the deciding set's `finalSetTo`);
 *  a tennis match tie-break is the ten points the engine puts in play (`detail.gameKind`). Read off the summary's `sets`, never typed. */
function winSetSet(rig: Rig, side: Side): void {
  const ch = side === "home" ? "H" : "A";
  const d = rig.detail() as { sets: { home: number; away: number; closed: boolean }[]; gameKind?: string };
  const open = d.sets.find((x) => !x.closed);
  const have = open === undefined ? 0 : side === "home" ? open.home : open.away;
  if (rig.sample.sportKey === "tennis") {
    pointsSet(rig, d.gameKind === "matchTiebreak" ? ch.repeat(10 - have) : ch.repeat(4).repeat(6 - have));
    return;
  }
  const cfg = rig.sample.cfg as { bestOf: number; setTo: number; finalSetTo: number };
  const index = d.sets.filter((x) => x.closed).length;
  pointsSet(rig, ch.repeat((index === cfg.bestOf - 1 ? cfg.finalSetTo : cfg.setTo) - have));
}

/** Sets to `side` until the cfg's own `bestOf` says the match is theirs; the other side takes the opening set first when `trailing`, so the
 *  decided score is not a whitewash. */
function winMatchSet(rig: Rig, side: Side): void {
  const need = Math.ceil((rig.sample.cfg as { bestOf: number }).bestOf / 2);
  winSetSet(rig, otherSide(side));
  for (let i = 0; i < need; i++) winSetSet(rig, side);
}

/** The match at the break of `kind` for a set sport: a timeout is the called one, anything else the first point that opens it. */
function setBreakState(rig: Rig, kind: string, now: number): void {
  startSet(rig);
  if (kind === "timeout") {
    pointsSet(rig, "HAHHA");
    rig.add(`${rig.sample.sportKey}.timeout`, { by: "away" });
    return;
  }
  // Two points in three to the home side: the break opens with the other side on the board, never a love shutout.
  for (let n = 0; n < 120; n++) {
    pointsSet(rig, n % 3 === 2 ? "A" : "H");
    if (openedKind(rig, kind, now)) return;
  }
  throw new Error(`overlay gallery: ${rig.sample.sportKey}'s ledger never opened a ${kind} break`);
}

// -- group 3 -----------------------------------------------------------------------------------------------------------------

/** A started chess game paired on board 3, White on the board `white` names (the HOME side unless told) - the way the console writes it. */
function startChess(rig: Rig, white: Side = "home"): void {
  rig.add("boardgame.pairing", { white, board: 3 });
  rig.add("core.start", {});
}

/** One carrom board banked by `winner` with `coinsLeft` opponent coins on the board (the queen covered by `queenTo`, none by default). */
function bankCarrom(rig: Rig, winner: Side, coinsLeft: number, queenTo: Side | null = null): void {
  rig.add("carrom.board.summary", { winner, opponentCoinsLeft: coinsLeft, queenTo });
}

/** Boards for `winner` (queen covered, the opponent's nine coins left) until the ENGINE says one more game is closed - read off the module's own summary
 *  (`detail.games`: the game that decides the match closes too), never a board count typed here. A game that never closes is refused by name. */
function closeCarromGame(rig: Rig, winner: Side): void {
  const finished = () => (rig.detail().games as { winner: string | null }[]).filter((g) => g.winner !== null).length;
  const before = finished();
  for (let n = 0; n < 12; n++) {
    bankCarrom(rig, winner, 9, winner);
    if (finished() > before) return;
  }
  throw new Error("overlay gallery: carrom's ledger never closed a game");
}

/** Generic's started match; the score variant unless the sample is the win/loss fixture. */
const startGeneric = (rig: Rig): void => rig.add("core.start", {});

/** The "other" design's scripted states (group 3 H12): chess, carrom and generic, each the sport's own events in the module's own schemas, folded under the
 *  write path's strict gate. A kind a sport does not script is refused by name. */
function stateRigG3(sample: StateSample): Rig {
  const { sportKey, kind } = sample;
  const refuse = (): never => {
    throw new Error(`overlay gallery: ${sample.id}: ${sportKey} scripts no ${kind} state`);
  };
  if (sportKey === "boardgame") {
    const tiebreakCfg = { ...(GALLERY_CFG.boardgame as object), tiebreak: true };
    switch (kind) {
      case "black-home": {
        const rig = rigOf(bareSample(sportKey));
        startChess(rig, "away");
        return rig;
      }
      case "method-decisive":
      case "method-drawn":
      case "method-none":
      case "draw": {
        const rig = rigOf(bareSample(sportKey));
        startChess(rig);
        // The first method of the ENGINE's own decisive / drawn list; `method-none` is a win with no method recorded, `draw` a level result with none.
        if (kind === "method-decisive") rig.add("boardgame.result", { winner: "home", method: DECISIVE_METHODS[0] });
        else if (kind === "method-drawn") rig.add("boardgame.result", { winner: null, method: DRAWN_METHODS[0] });
        else if (kind === "method-none") rig.add("boardgame.result", { winner: "home" });
        else rig.add("boardgame.result", { winner: null });
        return rig;
      }
      case "tiebreak-pending":
      case "tiebreak-decided": {
        // A bracket game drawn on the board: the engine owes a tie-break (phase "tiebreak"), then the scorer records the rung's winner.
        const rig = rigOf(bareSample(sportKey, tiebreakCfg));
        startChess(rig);
        rig.add("boardgame.result", { winner: null, method: DRAWN_METHODS[0] });
        if (kind === "tiebreak-decided") rig.add("boardgame.tiebreak", { rung: "rapid", winner: "away" });
        return rig;
      }
      case "credited": {
        const rig = rigOf(bareSample(sportKey));
        startChess(rig);
        rig.add("core.forfeit", { by: "away", reason: "retired" });
        return rig;
      }
    }
    return refuse();
  }
  if (sportKey === "carrom") {
    switch (kind) {
      case "match-won":
      case "match-won-away": {
        // A best of three taken 2-1: the other side takes the opening game, so the decided score is no whitewash.
        const winner: Side = kind === "match-won" ? "home" : "away";
        const rig = rigOf(bareSample(sportKey));
        rig.add("carrom.toss", { firstBreak: "home" });
        rig.add("core.start", {});
        closeCarromGame(rig, otherSide(winner));
        closeCarromGame(rig, winner);
        closeCarromGame(rig, winner);
        return rig;
      }
      case "draw": {
        // The tie-board draw house rule, 4-4 over the two boards the game is played to: the engine closes the game level and the match drawn.
        const rig = rigOf(bareSample(sportKey, { tieBoard: "draw", maxBoards: 2, bestOf: 1 }));
        rig.add("core.start", {});
        bankCarrom(rig, "home", 4);
        bankCarrom(rig, "away", 4);
        return rig;
      }
      case "extra-board": {
        // Level after the boards the cfg allows (the ICF default plays on): the header reads EXTRA BOARD.
        const rig = rigOf(bareSample(sportKey, { maxBoards: 2 }));
        rig.add("core.start", {});
        bankCarrom(rig, "home", 4);
        bankCarrom(rig, "away", 4);
        return rig;
      }
      case "credited": {
        const rig = rigOf(bareSample(sportKey));
        rig.add("core.start", {});
        bankCarrom(rig, "home", 5);
        rig.add("core.forfeit", { by: "away", reason: "retired" });
        return rig;
      }
      case "interval": {
        // The match AT one of the engine's two carrom breaks (H9: K13 / K14), the break's own event the LAST of the ledger (`stateRefusal` holds it to that). A best
        // of three at 1-1 after game 2 (the mock's K14), and in the K13 shape a game 2 left open after a few boards: the card reads the finished games and the open one.
        const rig = rigOf(bareSample(sportKey));
        rig.add("carrom.toss", { firstBreak: "home" });
        rig.add("core.start", {});
        closeCarromGame(rig, "away");
        if (sample.breakKind === "board_end") {
          bankCarrom(rig, "home", 6);
          bankCarrom(rig, "away", 3);
          bankCarrom(rig, "home", 4, "home");
          return rig;
        }
        if (sample.breakKind === "game_end") {
          closeCarromGame(rig, "home");
          return rig;
        }
        throw new Error(`overlay gallery: ${sample.id}: carrom scripts no ${String(sample.breakKind)} break`);
      }
    }
    return refuse();
  }
  if (sportKey === "generic") {
    const winLoss = () => rigOf(bareSample(sportKey, resolveLatestModule("generic").variants["win_loss"]));
    switch (kind) {
      case "tally": {
        // The recorded presses, as the console writes them: the running tally both rows draw (before any press the cells read the em dash).
        const rig = rigOf(bareSample(sportKey));
        startGeneric(rig);
        rig.add("generic.score", { by: "home", points: 7 });
        rig.add("generic.score", { by: "away", points: 9 });
        rig.add("generic.score", { by: "home", points: 5 });
        return rig;
      }
      case "win-loss": {
        const rig = winLoss();
        startGeneric(rig);
        return rig;
      }
      case "win-loss-decided": {
        const rig = winLoss();
        startGeneric(rig);
        rig.add("generic.result", { winnerId: "home" });
        return rig;
      }
      case "match-won":
      case "match-won-away": {
        const home = kind === "match-won";
        const rig = rigOf(bareSample(sportKey));
        startGeneric(rig);
        rig.add("generic.result", { winnerId: home ? "home" : "away", p1Score: home ? 12 : 9, p2Score: home ? 9 : 12 });
        return rig;
      }
      case "draw": {
        const rig = rigOf(bareSample(sportKey));
        startGeneric(rig);
        rig.add("generic.result", { p1Score: 9, p2Score: 9, isDraw: true });
        return rig;
      }
      case "credited": {
        const rig = rigOf(bareSample(sportKey));
        startGeneric(rig);
        rig.add("generic.score", { by: "home", points: 3 });
        rig.add("core.forfeit", { by: "away", reason: "retired" });
        return rig;
      }
    }
    return refuse();
  }
  return refuse();
}

// -- the states --------------------------------------------------------------------------------------------------------------

/** A held clock where the sport has one (the bug's reading), at the fold's own stamp, so the cell reads the same every frame. */
function holdClock(rig: Rig): void {
  const clockType = `${rig.sample.sportKey}.clock`;
  if ((rig.sample.module.eventSchemas as Record<string, unknown> | undefined)?.[clockType] === undefined) return;
  rig.add(clockType, { running: false, at: stampOf(rig) });
}

/** A group 1 match decided by play: `side` ahead from the first period on, every whistle the engine offers written to its decision. */
function decidedG1(sportKey: string, winner: Side): Rig {
  const rig = rigOf(bareSample(sportKey));
  startG1(rig);
  goalG1(rig, winner, 4);
  goalG1(rig, winner, 5);
  goalG1(rig, otherSide(winner), 4);
  while (advanceG1(rig));
  return rig;
}

function stateRig(sample: StateSample, now: number): Rig {
  const { sportKey } = sample;
  if (GROUP3_SPORTS.includes(sportKey)) return stateRigG3(sample);
  const group1 = sportKey === "football" || sportKey === "hockey" || sportKey === "icehockey";
  switch (sample.kind) {
    case "interval": {
      const kind = sample.breakKind!;
      const rig = rigOf(bareSample(sportKey, breakCfgOf(sportKey, kind)));
      if (group1) {
        startG1(rig);
        if (!advanceUntilBreak(rig, kind, now)) throw new Error(`overlay gallery: ${sportKey}'s ledger never opened a ${kind} break`);
      } else {
        setBreakState(rig, kind, now);
      }
      return rig;
    }
    case "shootout-running":
      return shootoutState(sportKey, "running", now);
    case "shootout-sudden-death":
      return shootoutState(sportKey, "sudden-death", now);
    case "shootout-decided":
      return shootoutState(sportKey, "decided", now);
    case "match-won-shootout":
      return shootoutState(sportKey, "decided", now);
    case "match-won":
    case "match-won-away": {
      const winner: Side = sample.kind === "match-won" ? "home" : "away";
      if (group1) return decidedG1(sportKey, winner);
      const rig = rigOf(bareSample(sportKey));
      startSet(rig);
      winMatchSet(rig, winner);
      return rig;
    }
    case "draw": {
      // No goal in any period, every whistle the engine offers: the league match ends level (a knockout would go on to its shoot-out).
      const rig = rigOf(bareSample(sportKey));
      startG1(rig);
      while (advanceG1(rig));
      return rig;
    }
    case "credited": {
      // Credited AFTER play: a score is on the board, then the away side retires — the card states the award in a sentence, never a score.
      const rig = rigOf(bareSample(sportKey));
      if (group1) {
        startG1(rig);
        goalG1(rig, "home", 4);
      } else {
        startSet(rig);
        pointSet(rig, "home");
      }
      rig.add("core.forfeit", { by: "away", reason: "retired" });
      return rig;
    }
    case "suspension": {
      const rig = rigOf(bareSample(sportKey));
      startG1(rig);
      // A green card to the home side and a yellow to the away side, the module's own classes: two countdowns under the bug.
      rig.add(`${sportKey}.suspension.start`, { by: "home", person: personOfSide("home", 5), class: "green", at: stampOf(rig) });
      rig.add(`${sportKey}.suspension.start`, { by: "away", person: personOfSide("away", 5), class: "yellow", at: stampOf(rig) });
      holdClock(rig);
      return rig;
    }
    case "power-play": {
      const rig = rigOf(bareSample(sportKey));
      startG1(rig);
      rig.add(`${sportKey}.suspension.start`, { by: "away", person: personOfSide("away", 5), class: "minor", reason: "tripping", at: stampOf(rig) });
      holdClock(rig);
      return rig;
    }
    case "tiebreak":
    case "deuce":
    case "advantage": {
      const rig = rigOf(bareSample(sportKey));
      startSet(rig);
      if (sample.kind === "tiebreak") {
        // Five games each, then one apiece: 6-6, the engine opens the tie-break; two points into it.
        for (let g = 0; g < 5; g++) pointsSet(rig, "HHHHAAAA");
        pointsSet(rig, "HHHH");
        pointsSet(rig, "AAAA");
        pointsSet(rig, "HA");
      } else {
        // 40-40 is deuce; the next point is the engine's own advantage.
        pointsSet(rig, sample.kind === "deuce" ? "HAHAHA" : "HAHAHAH");
      }
      return rig;
    }
    // Group 3's own kinds are the "other" design's: a sport outside it that asks for one is refused by name (`stateRigG3`).
    case "black-home":
    case "method-decisive":
    case "method-drawn":
    case "method-none":
    case "tiebreak-pending":
    case "tiebreak-decided":
    case "extra-board":
    case "tally":
    case "win-loss":
    case "win-loss-decided":
      return stateRigG3(sample);
  }
}

/** What each state must show for its name to be true — checked once against the projected snapshot, refusing by name (a cell drawn from the wrong
 *  state would read as a design defect). `null` = holds. */
function stateRefusal(sample: StateSample, made: ReturnType<typeof project>): string | null {
  const data = made.data;
  const decided = made.derivedStatus === "decided";
  if (sample.kind === "credited") {
    // A credited result is a forfeit written AFTER play: the award names the side that stayed, and a score was already on the board.
    const award = data.outcome;
    return made.derivedStatus === "forfeited" && award?.kind === "award" && award.winner === "home" && data.scoringStarted === true
      ? null
      : `folds to ${made.derivedStatus} / ${JSON.stringify(award)}, expected a forfeit awarding home after play`;
  }
  const wantDecided = [
    "match-won",
    "match-won-away",
    "match-won-shootout",
    "shootout-decided",
    "draw",
    "method-decisive",
    "method-drawn",
    "method-none",
    "tiebreak-decided",
    "win-loss-decided",
  ].includes(sample.kind);
  if (decided !== wantDecided) return `folds to ${made.derivedStatus}, expected ${wantDecided ? "decided" : "in_play"}`;
  const so = data.shootout;
  switch (sample.kind) {
    case "interval":
      return data.recent?.at(-1)?.derived?.breaksOpened?.some((b) => b.kind === sample.breakKind) === true ? null : `its last event opens no ${sample.breakKind} break`;
    case "shootout-running":
      return so != null && so.kicks.length === 3 && so.next !== null ? null : "no shoot-out under way";
    case "shootout-sudden-death":
      return so != null && so.kicks.length > 2 * so.attempts && so.next !== null ? null : "no shoot-out in sudden death";
    case "shootout-decided":
    case "match-won-shootout":
      return so != null && so.kicks.length > 0 && so.next === null && made.data.outcome?.method === "shootout" ? null : "no shoot-out decided the match";
    case "match-won":
    case "match-won-away":
      return data.outcome?.kind === "win" && data.outcome.winner === (sample.kind === "match-won" ? "home" : "away") ? null : "the wrong side won";
    case "draw":
      return data.outcome?.kind === "draw" ? null : "the match did not end level";
    case "suspension":
      return (data.recent ?? []).filter((e) => e.type.endsWith(".suspension.start")).length === 2 ? null : "two suspensions are not running";
    case "power-play":
      return (data.recent ?? []).some((e) => e.type.endsWith(".suspension.start")) ? null : "no penalty is running";
    case "tiebreak":
    case "deuce":
    case "advantage":
      return null;
    // Group 3 H12: each state read off the WIRE the page receives (the engine's own detail and lines), never off the script that made it.
    case "black-home":
      return chessFactsOf(data.summary, data.outcome).colourOfHome === "B" ? null : "Black is not on the home board";
    case "method-decisive":
      return data.outcome?.kind === "win" && chessFactsOf(data.summary, data.outcome).method === DECISIVE_METHODS[0] ? null : "not a win by the first decisive method";
    case "method-drawn":
      return data.outcome?.kind === "draw" && chessFactsOf(data.summary, data.outcome).method === DRAWN_METHODS[0] ? null : "not a draw by the first drawn method";
    case "method-none":
      return data.outcome?.kind === "win" && chessFactsOf(data.summary, data.outcome).method === null ? null : "not a win with no method recorded";
    case "tiebreak-pending":
      return (made.folded?.state as { phase?: unknown } | undefined)?.phase === "tiebreak" ? null : "the game does not owe a tie-break";
    case "tiebreak-decided": {
      const facts = chessFactsOf(data.summary, data.outcome);
      return facts.tiebreakDecided && data.outcome?.kind === "win" && data.outcome.winner === "away" ? null : "the tie-break did not decide for the away side";
    }
    case "extra-board":
      return carromFactsOf(data.summary, data).extraBoard ? null : "no extra board is open";
    case "tally": {
      const lines = (data.summary?.perSide ?? []).map((p) => p.line);
      return lines.length === 2 && lines.every((l) => /^\d+$/.test(l)) ? null : `the lines ${JSON.stringify(lines)} are not two running tallies`;
    }
    case "win-loss":
      return (data.summary?.perSide ?? []).every((p) => p.line === "—") && made.derivedStatus === "in_play" ? null : "the win/loss fixture already reads a result";
    case "win-loss-decided":
      return data.outcome?.kind === "win" && data.outcome.winner === "home" && /^[WL]/.test(data.summary?.perSide?.[0]?.line ?? "") ? null : "the win/loss result is not the home side's W";
  }
}

/** The match at the break of `kind` (the interval state's own ledger): the snapshot a break card of that kind is drawn over. */
export function breakStateOf(sportKey: string, kind: string, now: number): OverlayLiveData {
  const rig = stateRig({ id: `${sportKey}-interval-${kind}`, sportKey, kind: "interval", breakKind: kind }, now);
  return project(rig.sample, stamp(rig.events, now)).data;
}

/** Carrom's toss card state (group 3 H12): the toss taken (the AWAY side breaks first, not the engine's default) and the match started, no board banked - `scoringStarted` still false. */
function carromTossState(now: number): OverlayLiveData {
  const rig = rigOf(bareSample("carrom"));
  rig.add("carrom.toss", { firstBreak: "away" });
  rig.add("core.start", {});
  const made = project(rig.sample, stamp(rig.events, now));
  const toss = overlayTossOf(made.data);
  if (made.derivedStatus !== "in_play" || toss === null || toss.sport !== "carrom" || toss.toss.firstBreakSide !== 1 || made.data.scoringStarted !== false) {
    throw new Error("overlay gallery: carrom's toss ledger does not fold to a started match with the away side breaking first and no board banked");
  }
  return made.data;
}

/** Tennis's toss card state: the toss taken (the side that serves first) and the match started, no point played — `scoringStarted` still false. */
function tennisTossState(now: number): OverlayLiveData {
  const rig = rigOf(bareSample("tennis"));
  rig.add("tennis.toss", { serving: "home" });
  rig.add("core.start", {});
  const made = project(rig.sample, stamp(rig.events, now));
  if (made.derivedStatus !== "in_play" || overlayTossOf(made.data) === null || made.data.scoringStarted !== false) {
    throw new Error("overlay gallery: tennis's toss ledger does not fold to a started match with its toss taken and no point played");
  }
  return made.data;
}

/**
 * Groups 1-2 G7 — the snapshot each state cell is drawn from, keyed by sample id: the sport's own ledger scripted to the state, folded through
 * `project` (the loader's own projection). A script the engine refuses, or one that does not reach the state its name claims, is refused by
 * name (the guard, with its test); the staff gallery's three snapshot kinds are untouched.
 */
export function galleryStateSnapshots(
  now: number = Date.now(),
  samples: readonly StateSample[] = GALLERY_STATE_SAMPLES,
): Record<string, OverlayLiveData> {
  const out: Record<string, OverlayLiveData> = {};
  for (const sample of samples) {
    if (!OVERLAY_SPORT_KEYS.includes(sample.sportKey)) throw new Error(`overlay gallery: ${sample.sportKey} is not an overlay sport`);
    const rig = stateRig(sample, now);
    const made = project(rig.sample, stamp(rig.events, now));
    const refusal = stateRefusal(sample, made);
    if (refusal !== null) throw new Error(`overlay gallery: ${sample.id}: ${refusal}`);
    out[sample.id] = made.data;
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
