// The overlay endpoint's read (design §3.2). Three reads, one authority each:
// the public row off `public_fixtures_v` (the view the match page's
// `publicFixture` reads — visibility decided THERE, never here — but UNCACHED:
// see `publicOverlayRow`); the venue zone through
// `venueTzForDivision` (the VENUE lane's one query, server/venue-tz.ts); and
// the fold, inside `unstable_cache` keyed on `last_seq`, so N polls at one
// ledger position cost one fold.
//
// R4 S5 adds a fourth, OUTSIDE the cache: the sponsor plan (`server/sponsors/assign.ts`), planned on every poll over
// the cached fold's natural breaks.
//
// Throw nothing new: a 404 from the row read is the 404 the route answers, and
// a fold that cannot run is NOT an error the viewer should see (see
// `cachedFold`'s catch).
import "server-only";
import { unstable_cache } from "next/cache";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { venueTzForDivision } from "@/server/venue-tz";
import { foldFrom, loadFoldInputs, type FoldedFixture, type FoldInputs } from "@/server/engine-db/fold";
import { notReadyWalkoverSql } from "@/server/engine-db/recorded-abandon";
import { isMadeUp, knownEvents, knownSummary, type ReportedMatch } from "@/lib/ladder/reported-score";
import { reportedSpanSql } from "@/server/usecases/ladder/reported-span";
import { HttpError } from "@/lib/errors";
import type { OverlayLiveData, OverlaySource } from "@/components/public-site/live-score-data";
import type { RecentDerived, RecentEvent, RecentPerson } from "@/lib/overlay-recent-types";
import type { BreakDecl, BreakOpened, SponsorPlan } from "@/lib/sponsor-plan";
import { loadFixtureSponsorPlan, type SponsorWrites } from "@/server/sponsors/assign";
import {
  buildOverlayRecent,
  correctionRootOf,
  cricketBundlePersonIdsIn,
  loadRecentPersonOf,
  nameCricketBundle,
  overlayCricketBundleIds,
  personIdsIn,
  recentWindow,
  replayDerived,
  type OverlayCricketBundleIds,
} from "./recent";
import { wireScoringStarted } from "@/lib/overlay-toss";
import { group1FoldOf, group1PersonIdsIn, group1WireOf, type Group1Fold, type ReplayFacts } from "./clock-sport";
import { projectOverlayLiveData } from "./project";
import { nameServe, serveIdsOf, servePersonIdsIn, type OverlayServeIds } from "./serve";

interface PublicRow {
  id: string;
  division_id: string;
  status: string;
  summary: OverlayLiveData["summary"];
  outcome: OverlayLiveData["outcome"];
  last_seq: number | null;
  /** Nullable on the view: a bye/TBD slot, or an entrant deleted after scoring
   *  (`on delete set null`). Both mean the ledger cannot be attributed to a
   *  side — see `recentOrEmpty`. */
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  /** Per-sport overlay T5: the raw scheduled start, for the countdown — as the PUBLIC view publishes it (null for a
   *  division in setup, `public_fixtures_v`), on both doors. */
  scheduled_at: Date | string | null;
  not_ready: boolean;
  /** The score came from a player's report (`reportedSpanSql`): the overlay shows it alone, and what the organiser entered themselves. */
  reported_span: ReportedMatch | null;
}

/** Folds once per (fixture, last_seq). The fold reads the whole ledger and
 *  every module the fixture pins; at ~1 event / 36 s per T20 that is once
 *  per ledger advance, and never once per 15 s poll across every viewer.
 *
 *  `unstable_cache` inside a Route Handler is an established pattern in this
 *  app — `calendar.ics/route.ts` calls `getPublicDivision`, which is wrapped
 *  the same way (`public-site/data.ts`). It has no incremental cache OUTSIDE
 *  the Next server runtime, so a plain vitest process gets
 *  `Invariant: incrementalCache missing`; the DB-backed route test therefore
 *  stubs `next/cache` passthrough, exactly as this repo's other
 *  `unstable_cache` tests do. */
/** What one cache entry holds: the fold, and the replay's set-won / point-state
 *  annotations for the window.
 *
 *  `derived` is a plain OBJECT keyed by the sequence number as a string, not
 *  the `Map` `replayDerived` returns. `unstable_cache` SERIALISES its value,
 *  and a Map crosses that boundary as `{}` — silently, and invisibly to every
 *  test in this repo, because they all double `unstable_cache` with a
 *  passthrough that preserves it. */
export interface CachedOverlay {
  folded: FoldedFixture | null;
  derived: Record<string, RecentDerived>;
  /** Cricket scorecard projections WITHOUT names (person ids stand in). Toss /
   *  lastClosedOver / scoringStarted ship with the crease for openers + end-of-over. */
  cricket: OverlayCricketBundleIds;
  /** R4 S5: the whole fixture's natural breaks (`DerivedReplay.breaks`) — the sponsor planner's input, planned per poll
   *  OUTSIDE this cache (the fold is per `last_seq`; the settings, ticks and assignments are not). */
  breaks: BreakOpened[];
  /** `DerivedReplay.breaksComplete`. False wherever no complete replay ran — no events, no inputs, a fold that fell
   *  back — so a break missing from `breaks` is never taken for an undone one (R3). */
  breaksComplete: boolean;
  /** Per-sport overlay T3 (R40 rule 4): the sources whose catch fired INSIDE the fold's pass — `window` when the derived
   *  replay stopped (its set-won and point-state annotations are missing), `plan` when the natural breaks are incomplete
   *  on a folded read, `cricket` when the cricket bundle fell back. `["fold"]` for the fold's own catch (`foldOrNull`). */
  fellBack: readonly OverlaySource[];
  /** R56: each corrected event's ROOT seq (`correctionRootOf`), keyed by its own seq as a string (a plain object: the
   *  cache serialises its value). Absent seqs are their own root. */
  roots: Record<string, number>;
  /** R58: the sport's declared natural-break kinds and sizes (`naturalBreaks.kinds`), for the planner's freeze. */
  breakKinds: BreakDecl[];
  /** Per-sport overlay T5b (R18): who serves (set-based sports), off the engine's reader over this fold. IDS ONLY: the
   *  serving person is named per read, outside the cache (`nameServe`), because consent is not keyed on `last_seq`. */
  serve: OverlayServeIds | null;
  /** Groups 1-2 G2 (R18), loader source `fold`: the group 1 facts read off the folded state and stream (`group1FoldOf`) —
   *  IDS for the shoot-out, plain data for the rest. `{}` for any other sport and for nothing folded. */
  group1: Group1Fold;
  /** Groups 1-2 G2, loader source `window`: what `replayDerived` answers over the WHOLE void-resolved stream —
   *  `intermission` / `scorerIds` (group 1 only; `scorerIds` are IDS, named per read), `decidedSeq` / `decidedType` (every
   *  sport). Absent: nothing folded. A stopped replay answers null for each. */
  intermission?: ReplayFacts["intermission"];
  scorerIds?: ReplayFacts["scorerIds"];
  decidedSeq?: number | null;
  decidedType?: string | null;
}

const EMPTY_CRICKET: OverlayCricketBundleIds = {
  live: null,
  toss: null,
  lastClosedOver: null,
  scoringStarted: false,
  highlights: null,
  inningsBreak: null,
};

/** Nothing folded: no events yet, no fold inputs, or a fold that fell back. */
const UNFOLDED: CachedOverlay = {
  folded: null,
  derived: {},
  cricket: EMPTY_CRICKET,
  breaks: [],
  breaksComplete: false,
  fellBack: [],
  roots: {},
  breakKinds: [],
  serve: null,
  group1: {},
};

/** Folds once per (fixture, last_seq), and derives in the SAME pass. The fold
 *  reads the whole ledger and every module the fixture pins; at ~1 event / 36 s
 *  per T20 that is once per ledger advance, and never once per 15 s poll across
 *  every viewer.
 *
 *  The derivation shares this boundary rather than taking one of its own for
 *  two reasons: it needs the module, the cfg and the line-up pair, which
 *  `loadFoldInputs` has just read and which `FoldedFixture` cannot carry
 *  through a serialising cache; and a second cached call would be a second read
 *  of the same ledger.
 *
 *  `unstable_cache` inside a Route Handler is an established pattern in this
 *  app — `calendar.ics/route.ts` calls `getPublicDivision`, which is wrapped
 *  the same way (`public-site/data.ts`). It has no incremental cache OUTSIDE
 *  the Next server runtime, so a plain vitest process gets
 *  `Invariant: incrementalCache missing`; the DB-backed route test therefore
 *  stubs `next/cache` passthrough, exactly as this repo's other
 *  `unstable_cache` tests do.
 *
 *  The key is `overlay-fold-v8` (group 3 H2, over groups 1-2 G2's `-v7`): every window event's `derived` gained `resultHeadline` (chess's
 *  score text after that event), so a `-v7` entry served against this reader would answer none of them. Group 3 H3 (carrom's
 *  `derived.carromBoard` / `carromGame`) joins the SAME `-v8` — the two ship in one PR, so no `-v8` entry was ever written without them. G2's `-v7`: the VALUE's shape changed again — `group1`, `intermission`,
 *  `scorerIds` (person IDS, named per read), `decidedSeq`, `decidedType`, and every window event's `derived` gained `minute`,
 *  `periodTime`, `suspensionMinutes` and `breaksOpened` (each entry also names the `closedPhase` / `nextPhase` its opener
 *  closed and opened, batch A review I-1) — so a `-v6` entry served against this reader would answer none of them. T3's own note, kept: the VALUE's shape changed (`fellBack`, `roots`, `breakKinds`)
 *  and so did its MEANING — the fold is now BOUNDED at its key (R40 rule 6, r8-I3): it folds only the envelopes at or
 *  below the row's `last_seq` it is keyed on, so every machine serves the same window, positions and breaks for one
 *  `last_seq`, including the public door reading a row that lags the ledger. A v5 entry folded the live ledger.
 *  T5's cricket fields and T5b's `serve` change the shape again and ride the same bump: no `-v6` entry is deployed before
 *  they land. Shipped on its own, either would take the next key after every sibling plan's. */
/** R2005 change 1: the RELAY read (a composed session's compositor, `relay-access.ts`) folds under its own key,
 *  `overlay-fold-relay-v8`, so the bypass read never shares a cache entry with the public read — even where the VALUE
 *  would be the same, one namespace per door means no reasoning about which entries a public read may be handed. Two
 *  literal keys at two call sites, so the cache-site ledger (`public-not-found-uncached.test.ts`) classifies each. */
type FoldNamespace = "public" | "relay";

/**
 * The fold's pure body — everything `cachedFold` derives from one fixture's loaded inputs, with no I/O (groups 1-2 G2,
 * review-2 m11): the production fold the non-DB rows run, called by `cachedFold` inside its transaction and by nothing
 * else on the read path.
 *
 * R40 rule 6: the fold is bounded at its key. A ledger past the row's `last_seq` (a lagging public row, or a write
 * landing between the row read and this one) is not folded, so the answer for one key is one answer.
 */
export function foldOverlay(fixtureId: string, loaded: FoldInputs, lastSeq: number): CachedOverlay {
  const bounded = loaded.envelopes.filter((e) => e.seq <= lastSeq);
  if (bounded.length === 0) return UNFOLDED;
  const inputs = { ...loaded, envelopes: bounded };
  const folded = foldFrom(fixtureId, inputs);
  const rootOf = correctionRootOf(bounded);
  const replay = replayDerived({
    sportKey: inputs.sportKey,
    module: inputs.module,
    cfg: inputs.cfg,
    lineups: inputs.lineups,
    active: folded.active,
    rootOf,
  });
  const { bySeq, complete, breaks, breaksComplete } = replay;
  // T5: the innings break's seq is a break the replay opened — named only off a COMPLETE break list.
  const cricket = overlayCricketBundleIds(inputs, folded.active, breaksComplete ? breaks : null);
  const fellBack: OverlaySource[] = [];
  if (!complete) fellBack.push("window");
  if (!breaksComplete) fellBack.push("plan");
  if (cricket.fellBack === true) fellBack.push("cricket");
  const roots: Record<string, number> = {};
  for (const e of bounded) {
    const root = rootOf(e.seq);
    if (root !== e.seq) roots[String(e.seq)] = root;
  }
  return {
    folded,
    derived: Object.fromEntries([...bySeq].map(([seq, d]) => [String(seq), d])),
    cricket,
    breaks,
    breaksComplete,
    fellBack,
    roots,
    breakKinds: (inputs.module.naturalBreaks?.kinds ?? []).map((k) => ({ kind: k.kind, size: k.size })),
    // T5b: inside the cache, beside `cricket` — the reader replays the ledger, the expensive half.
    serve: serveIdsOf(inputs.module, folded),
    // Groups 1-2 G2: ids inside the cache, names per read (`group1WireOf`), exactly as `serve` and the cricket bundle.
    group1: group1FoldOf(inputs.module, folded),
    ...(replay.intermission === undefined ? {} : { intermission: replay.intermission }),
    ...(replay.scorerIds === undefined ? {} : { scorerIds: replay.scorerIds }),
    decidedSeq: replay.decidedSeq,
    decidedType: replay.decidedType,
  };
}

function cachedFold(fixtureId: string, lastSeq: number, ns: FoldNamespace): () => Promise<CachedOverlay> {
  const fold = async () =>
    sql.begin(async (tx) => {
      const loaded = await loadFoldInputs(tx, fixtureId);
      if (loaded === null) return UNFOLDED;
      return foldOverlay(fixtureId, loaded, lastSeq);
    }) as Promise<CachedOverlay>;
  return ns === "relay"
    ? unstable_cache(fold, ["overlay-fold-relay-v8", fixtureId, String(lastSeq)], { revalidate: 300 })
    : unstable_cache(fold, ["overlay-fold-v8", fixtureId, String(lastSeq)], { revalidate: 300 });
}

/**
 * Review 2026-09-09 (I5) — the fold is BEST EFFORT, and its failure must never
 * reach the wire.
 *
 * `loadFoldInputs` throws `EngineError("WRONG_PHASE")` for a fixture with an
 * unassigned entrant (reachable whenever an entrant is deleted after scoring —
 * the FK is `on delete set null`), and `resolveModule` can throw
 * `MODULE_NOT_FOUND` for a pinned module version this build no longer ships.
 * `v1()` maps any `EngineError` through `ENGINE_HTTP` (422 by default), so
 * without this catch the overlay would go DARK mid-broadcast on a fixture
 * whose sibling endpoint `/public/fixtures/{id}` still answers 200 — it does
 * not fold at all.
 *
 * Falling through to `null` is not silent: it is logged at error level, and
 * `projectOverlayLiveData` still returns the row's own snapshot fields, so the
 * scorebug keeps showing the score and simply loses the clock / innings block.
 * A wrong clock on air is worse than no clock; a blank overlay is worse still.
 */
async function foldOrNull(fixtureId: string, lastSeq: number, ns: FoldNamespace): Promise<CachedOverlay> {
  try {
    return await cachedFold(fixtureId, lastSeq, ns)();
  } catch (err) {
    log.error({ err, fixtureId, lastSeq }, "overlay: fold failed, serving the row without it");
    // R40 rule 4: every source is unknown on this read — nothing was folded to derive them from.
    return { ...UNFOLDED, fellBack: ["fold"] };
  }
}

type PersonResolver = (id: unknown) => RecentPerson | undefined;

/** R56: the cached roots as a function (`correctionRootOf`'s answer, carried through the cache as an object). */
const rootOfBundle =
  (bundle: CachedOverlay) =>
  (seq: number): number =>
    bundle.roots[String(seq)] ?? seq;

/**
 * W2 — the moment window, off the stream the fold ALREADY void-resolved
 * (`FoldedFixture.active`). No second ledger read: the events are in hand, and
 * a second `select … from score_events` would be a second authority for what
 * survived.
 *
 * BEST EFFORT, exactly like the fold above it. A missing name or an unreadable
 * line-up must cost the overlay its moments, never its scorebug — a club is on
 * air.
 *
 * The names arrive already resolved, from `overlayPersonOf` — ONE read shared
 * with the crease band. They used to be fetched here and again there, and
 * `loadRecentPersonOf` issues TWO queries (the division's display policy, then
 * the line-ups), so a cricket poll cost four and read the same line-up twice.
 *
 * Per-sport overlay T3 (R40 rule 4): it also says whether the window FELL BACK — an empty window because a catch fired,
 * which the page must not read as "nothing happened". No fold is the fold's own fallback, not the window's.
 */
function recentOrEmpty(
  row: PublicRow,
  bundle: CachedOverlay,
  personOf: PersonResolver,
): { recent: RecentEvent[]; fellBack: boolean } {
  const { folded } = bundle;
  if (!folded) return { recent: [], fellBack: false };
  const { home_entrant_id: home, away_entrant_id: away } = row;
  // Not a degrade: `foldFixture` itself throws WRONG_PHASE for an unassigned
  // entrant, so reaching here with one is impossible today. Stated rather than
  // assumed, because `sideOf` would otherwise match `undefined === undefined`
  // and credit every event to the home side. Marked, so the answer stays total.
  if (!home || !away) return { recent: [], fellBack: true };
  try {
    const derived = new Map(Object.entries(bundle.derived).map(([seq, d]) => [Number(seq), d]));
    return {
      recent: buildOverlayRecent({ active: folded.active, sides: [home, away], personOf, derived, rootOf: rootOfBundle(bundle) }),
      fellBack: false,
    };
  } catch (err) {
    log.error({ err, fixtureId: row.id }, "overlay: recent window failed, serving without it");
    return { recent: [], fellBack: true };
  }
}

/**
 * The crease band's NAMES (and toss / closed-over), resolved outside the cache.
 *
 * The scorecard itself rides in the cached entry — it is the expensive half and
 * changes only when the ledger does. The names do not: consent can change with
 * no event to invalidate on, and a player who withdraws their name should stop
 * appearing on air at the next poll rather than at the next ball.
 */
function cricketBundleNamed(
  bundle: CachedOverlay,
  personOf: PersonResolver,
): OverlayCricketBundleIds {
  return nameCricketBundle(bundle.cricket, personOf);
}

/** Every person id either surface can put on air, resolved in ONE read.
 *
 *  SKIPPED ENTIRELY when neither names anybody, which is the ordinary case at
 *  fidelity bands 0 and 1 (a goal records its side and nothing else). Both id
 *  collectors answer that by running the real projectors, so neither can drift
 *  from what is actually published.
 *
 *  BEST EFFORT on its own, like everything else here: an unreadable line-up
 *  costs the overlay its NAMES, never its moments or its crease band — a club
 *  is on air, and a wicket with no batter named still beats no wicket. */
async function overlayPersonOf(row: PublicRow, bundle: CachedOverlay): Promise<PersonResolver> {
  const none: PersonResolver = () => undefined;
  try {
    const { home_entrant_id: home, away_entrant_id: away } = row;
    const ids = new Set(cricketBundlePersonIdsIn(bundle.cricket));
    // T5b: the serving person rides the SAME read, or the name never resolves.
    for (const id of servePersonIdsIn(bundle.serve)) ids.add(id);
    // Groups 1-2 G2: the shoot-out's takers and keepers and the scorers ride the SAME read, or no name ever resolves.
    for (const id of group1PersonIdsIn(bundle.group1, bundle)) ids.add(id);
    if (bundle.folded && home && away) {
      for (const id of personIdsIn(recentWindow(bundle.folded.active), [home, away])) ids.add(id);
    }
    if (ids.size === 0) return none;
    return await loadRecentPersonOf(sql, row.id, row.division_id, [...ids]);
  } catch (err) {
    log.error({ err, fixtureId: row.id }, "overlay: name resolution failed, serving unnamed");
    return none;
  }
}

/** The PUBLIC door's row (T2 review m9): the columns this loader reads, off `public_fixtures_v` — the view
 *  `publicFixture` reads, so the same visibility and the same 404 — but never through `publicFixture`'s cached document.
 *  Since T2 no overlay page polls: a browser source reads on join and once per pushed change. The cached document has a
 *  30 s TTL and no CAS fill, and two paths leave it BEHIND a push (an invalidation that failed before its DEL, which
 *  still pushes — `scoring.ts`, R10h — and the cache-aside race, a build that started before the commit SETting after
 *  the DEL). A push's one read landing on that copy would stay there until the next write, and after the DECIDING write
 *  forever. One indexed row read per join and per push; the fold stays cached, keyed on this row's `last_seq`. */
async function publicOverlayRow(fixtureId: string): Promise<PublicRow> {
  // `publicFixture`'s own guard: a malformed id is the 404 it always was, never a uuid cast error.
  if (!/^[0-9a-f-]{36}$/i.test(fixtureId)) throw new HttpError(404, "fixture not found");
  const [row] = await sql<PublicRow[]>`
    select id, division_id, status, outcome, summary, last_seq, home_entrant_id, away_entrant_id, scheduled_at,
           ${notReadyWalkoverSql(sql, "public_fixtures_v")} as not_ready,
           ${reportedSpanSql(sql, "public_fixtures_v")} as reported_span
    from public_fixtures_v where id = ${fixtureId} limit 1`;
  if (!row) throw new HttpError(404, "fixture not found");
  return row;
}

/** R2005 change 1 — the RELAY read of the row `publicFixture` serves: the same columns, off the BASE tables (fixtures +
 *  match_states, the two `public_fixtures_v` reads them from), NOT visibility-filtered and UNCACHED. Call ONLY behind
 *  `relayPageAccess`. Unlike the view it publishes the row of a division still in setup — but no column read here is one
 *  the view masks for setup unmasked (`venue`, `court_label`, `stream_url` are not read; `scheduled_at`, per-sport overlay
 *  T5, is taken only where the view would publish it — its own rule, `d.status = 'setup'` ⇒ null — so both doors agree). */
async function relayFixtureRow(fixtureId: string): Promise<PublicRow> {
  const [row] = await sql<PublicRow[]>`
    select f.id, f.division_id, f.status, f.outcome, m.summary, m.last_seq, f.home_entrant_id, f.away_entrant_id,
           case when d.status = 'setup' then null else f.scheduled_at end as scheduled_at,
           ${notReadyWalkoverSql(sql)} as not_ready,
           ${reportedSpanSql(sql, "f")} as reported_span
    from fixtures f
    join divisions d on d.id = f.division_id
    left join match_states m on m.fixture_id = f.id
    where f.id = ${fixtureId}`;
  if (!row) throw new HttpError(404, "fixture not found");
  return row;
}

/**
 * R4 S5 — the fixture's sponsor plan (spec 2026-10-27 §3.2), planned on EVERY poll from the cached fold's breaks and
 * the live settings (`loadSponsorPlan`, which writes the assignments it hands out). The same call for the public and the
 * relay door, so OBS and the composed page air the same card at the same break.
 *
 * Planned with no events too: the scene carousel (Starting soon, before the first ball) shows the ticked cards.
 *
 * BEST EFFORT, like everything here: a sponsor failure costs the overlay its cards, never its scorebug.
 *
 * `foldedThrough` is the `last_seq` this bundle was folded at — the ROW's (fix round 1, I1): nothing past it is ever
 * taken for undone. Both doors now read their row uncached (T2 review m9), so neither trails the other by a cache TTL. `sponsors` says what the
 * read may write (`SponsorWrites`): the console's preview (`?preview=1`, fix round 1, m6) writes nothing.
 */
async function sponsorPlanOrNull(
  fixtureId: string,
  bundle: CachedOverlay,
  foldedThrough: number | null,
  sponsors: SponsorWrites,
): Promise<{ plan: SponsorPlan; fellBack: boolean }> {
  try {
    const rootOf = rootOfBundle(bundle);
    const plan = await loadFixtureSponsorPlan(
      {
        fixtureId,
        breaks: bundle.breaks,
        // The page's own window (`recent`), from the one authority for it — each seq at its ROOT (R56), as the breaks
        // are, so a corrected break is still in its window.
        windowSeqs: bundle.folded === null ? [] : recentWindow(bundle.folded.active).map((e) => rootOf(e.seq)),
        complete: bundle.breaksComplete,
        foldedThrough: bundle.folded === null ? null : foldedThrough,
        breakKinds: bundle.breakKinds,
      },
      { sponsors },
    );
    // `undefined`: the planner refused its input (logged there) — a fallback, unlike `null`, which is "rotation off".
    return plan === undefined ? { plan: null, fellBack: true } : { plan, fellBack: false };
  } catch (err) {
    log.error({ err, fixtureId }, "overlay: sponsor plan failed, serving no sponsor cards");
    return { plan: null, fellBack: true };
  }
}

export interface OverlayLoadOptions {
  /** The caller passed `relayPageAccess`: read the row off the base tables and fold under the relay namespace. */
  relay?: boolean;
  /** What the read may write to the sponsor tables. "read-only" is the console's preview (`?preview=1`). Default
   *  "record": every other read, the phone's included (its assignments move the rotation; it records no airing). */
  sponsors?: SponsorWrites;
}

/** The division's sport — the one fact the wire's `scoringStarted` needs beyond the row (groups 1-2 G1, P27): the same
 *  column `page-facts.ts` reads for the page. Null = no division row (never for a fixture that has one): `wireScoringStarted`
 *  then fails closed. */
async function divisionSportKey(divisionId: string): Promise<string | null> {
  const [row] = await sql<{ sport_key: string }[]>`select sport_key from divisions where id = ${divisionId}`;
  return row?.sport_key ?? null;
}

/** What the overlay may say of a match whose score came from a player's report: the score and the result, without the goals, periods, kicks, boards
 *  or toss that were made up to carry it. What the organiser entered since stays. Every other match as it is. */
function knownOnAir(row: PublicRow, sportKey: string | null, bundle: CachedOverlay): { row: PublicRow; bundle: CachedOverlay } {
  const span = row.reported_span;
  if (!span?.stands || sportKey === null) return { row, bundle };
  const known = { ...row, summary: knownSummary(sportKey, row.summary) };
  const { folded } = bundle;
  const active = folded === null ? [] : knownEvents(sportKey, span, folded.active);
  if (folded === null || active.length === folded.active.length) return { row: known, bundle };
  // A report names no scorer and holds no card, so those of a match the organiser has added to are theirs.
  const own = active.some((e) => e.seq > span.to && isMadeUp(sportKey, e.type));
  const { footballCards, penaltyMinutes } = bundle.group1;
  return {
    row: known,
    bundle: {
      ...bundle,
      folded: { ...folded, active },
      group1: own ? { footballCards, penaltyMinutes } : {},
      intermission: undefined,
      scorerIds: own ? bundle.scorerIds : undefined,
      cricket: { ...bundle.cricket, toss: null },
    },
  };
}

export async function loadOverlayLiveData(fixtureId: string, opts: OverlayLoadOptions = {}): Promise<OverlayLiveData> {
  const ns: FoldNamespace = opts.relay === true ? "relay" : "public";
  const row = ns === "relay" ? await relayFixtureRow(fixtureId) : await publicOverlayRow(fixtureId);
  // The venue zone and the sport, resolved together (two one-row reads of the division, no dependence between them).
  const [venueTz, sportKey] = await Promise.all([venueTzForDivision(row.division_id), divisionSportKey(row.division_id)]);
  const bundle: CachedOverlay = row.last_seq === null ? UNFOLDED : await foldOrNull(fixtureId, row.last_seq, ns);
  const personOf = await overlayPersonOf(row, bundle);
  const known = knownOnAir(row, sportKey, bundle);
  const window = recentOrEmpty(row, known.bundle, personOf);
  const recent = window.recent;
  const cricket = cricketBundleNamed(known.bundle, personOf);
  const sponsors = await sponsorPlanOrNull(fixtureId, bundle, row.last_seq, opts.sponsors ?? "record");
  const sponsorPlan = sponsors.plan;
  // R40 rule 4: every catch that fired on this read, once each, in `OverlaySource` order; set only when non-empty.
  const marked = new Set<OverlaySource>(bundle.fellBack);
  if (window.fellBack) marked.add("window");
  if (sponsors.fellBack) marked.add("plan");
  const fellBack = (["fold", "window", "cricket", "plan"] as const).filter((s) => marked.has(s));
  const live = projectOverlayLiveData({
    row: known.row,
    folded: known.bundle.folded,
    venueTz,
    sportKey,
    recent,
    cricketLive: cricket.live,
    cricketToss: cricket.toss,
    lastClosedOver: cricket.lastClosedOver,
    // G1 (review-3 I2): cricket's own scorecard rule for cricket; for every other toss sport, "has a `<sport>.*` event other than
    // the toss been recorded" over the void-resolved fold (`bundle.folded.active`, already read by `tennisTossOf`), so a mount
    // mid-match stages no toss card. `cricket.scoringStarted` alone is EMPTY_CRICKET's `false` for a non-cricket sport.
    scoringStarted: wireScoringStarted(sportKey, cricket.scoringStarted, bundle.folded?.active ?? null),
    highlights: cricket.highlights,
    cricketInningsBreak: cricket.inningsBreak,
    serve: nameServe(bundle.serve, personOf),
    group1: group1WireOf({ fold: known.bundle.group1, replay: known.bundle, personOf }),
  });
  // Always set, null included: one shape for "no cards", as `recent` is always set.
  return { ...live, sponsorPlan, ...(fellBack.length > 0 ? { fellBack } : {}) };
}
