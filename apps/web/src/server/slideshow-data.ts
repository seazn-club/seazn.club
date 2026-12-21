import "server-only";
// Slide builder for the noticeboard slideshow (v1 parity — the marketing page
// promises "Print & slideshow"). One slide deck per division; the competition
// slideshow concatenates the decks of every division with anything to show.
import { sql, withTenant } from "@/lib/db";
import { listStages, getStandings } from "@/server/usecases/stages";
import { listDivisionFixtures } from "@/server/usecases/fixtures";
import { listEntrants } from "@/server/usecases/entrants";
import { listEntrantLogoUrls } from "@/server/usecases/teams";
import { hasFeature } from "@/lib/entitlements";
import { anyOptedOut, resolvePersonDisplayName } from "@/lib/name-display";
import { arrangeStandings, hasLeft, jointPlaces } from "@/lib/standings-display";
import { BRACKET_SLIDE_KINDS, bracketSlideLaysOut } from "@/lib/bracket-slide-kinds";
import { isByeLine } from "@/lib/bye-line";
import { isLiveFixture, isStaleFixture } from "@/lib/live-staleness";
import { TABLE_KINDS } from "@/server/engine-db/competition/kinds";
import { liveStaleSql } from "@/server/engine-db/live-stale-sql";
import { resolveLogoUrl } from "@/server/public-site/data";
import type { AuthCtx } from "@/server/api-v1/auth";
import { resolveSlotLabel, type SlotLabelLookup } from "@/lib/slot-label";
import { bracketSeatFallbackKey } from "@/lib/bracket-bye-seat";
import { creditsNobody, forfeitLedgerOfReason, unseatedForfeitLoser } from "@/lib/forfeit-tag";
import { outcomeTagWords } from "@/lib/outcome-text";
import { isStoredVoidLine } from "@/lib/bye-line";
import { isIfNeededReset, resetFormOf, type ResetRowShape } from "@/lib/reset-row";
import { publicRoundNamer, type PublicRoundNamer } from "@/server/public-site/feeder-slot-label";
import { getDictionary, t } from "@/lib/i18n";
import { poolNaming, poolCaption } from "@/lib/pool-label";
import type { SlotLabel } from "@/server/usecases/stage-seeding";
import { DEFAULT_LOCALE, toLocale, type Dict, type Locale } from "@/lib/i18n-constants";
import { msgFor } from "@/lib/messages-i18n";
import {
  derivedMetricText,
  isLevelTable,
  pointsText,
  rankText,
  type OutcomeKey,
  type PointsRule,
  type StandingsRow,
} from "@seazn/engine/competition";
import { cellText, columnHeader, resultColumnsOf, tableColumns, tableLayoutFor, type DisplayLayout } from "@/server/public-site/standings-view";
import type { MetricSpecLike } from "@/lib/public-site";
import { slideTiebreakColumns, swissOnlyKeysOf } from "@/lib/slide-tiebreak-columns";
import type { TKey } from "@/lib/i18n-runtime";
import type { AnySportModule } from "@seazn/engine/sport";
import { resolveModule } from "@/server/engine-db/registry";
import { stageTableRulesDocs } from "@/server/engine-db/table-rules";
import { slideScoreOf, slideWords, type SlideScore, type SlideSide, type SlideWords } from "@/lib/slide-score";

/** The stages a board draws as a table, for BOTH builders: every one that is not drawn as its bracket (ST-G7). */
const drawsTable = (kind: string): boolean => !BRACKET_SLIDE_KINDS.has(kind);

/** All a board read asks of its caller: the organisation. A signed-in `AuthCtx` is one; so is a TV link's bare org id. */
export type BoardScope = Pick<AuthCtx, "orgId">;

/** The most rows the Results turn and the Up next turn hold. */
export const RESULT_ROWS = 5;
export const UP_NEXT_ROWS = 6;

/** The statuses that are a result: what the Results turn lists. */
export const RESULT_STATUSES: ReadonlySet<string> = new Set(["decided", "finalized", "forfeited"]);

export interface DivisionSlideOptions {
  /** The language of every word the builder writes. Absent: today's organiser words (English titles and headers, the org's
   *  own language for captions, seats and result tags). */
  locale?: Locale;
  /** Name each match's round and feeder ("Semi-finals") instead of the board's `R{n}` codes. */
  roundNames?: boolean;
  /** Which scheduled matches Up next may list, asked before the cap. */
  upNextOnly?: (f: { id: string; scheduled_at: string | null }) => boolean;
}

/** The result columns a standings slide prints between the entrant and Pts (W2d follow-up, final review m8; export review
 *  I2, round 2): the public table's own (`resultColumnsOf(tableColumns(…))` over the slide's rows) — P · W · L, D when a
 *  row holds a draw, and IIHF's P · W · OTW · OTL · L (RBG:343-344). */
export type StandingsSlideColumnKey = "played" | "won" | "otw" | "otl" | "drawn" | "lost";

export interface StandingsSlideColumn {
  key: StandingsSlideColumnKey;
}

export interface StandingsSlideRow {
  /** The rank as the public table prints it (`rankText`): the place, or "–" on a level table (X-TB-6). */
  rank: string;
  name: string;
  /** The result cells, paired by index with the slide's `columns`: the public table's own cell text (`cellText`), so
   *  IIHF's W and L leave out the overtime and shoot-out decisions that OTW and OTL hold. */
  results: string[];
  /** The points as the public table prints them (`pointsText` under the stage's unit): chess's half-points read
   *  "1½", never the stored 3 (RB2B-17: "on every surface"). */
  points: string;
  /** The "Pts ratio" cell, display-ready ("1.50", "∞", "—"): the engine's own
   *  `derivedMetricText` for `point_ratio`, the very text the normal standings
   *  table prints. Set on every row of a slide whose division ranks on
   *  `point_ratio` (the normal table shows the column under the same
   *  condition), and on none otherwise — the board shows the column exactly
   *  when a row carries this. */
  pointRatio?: string;
  /** W3 app-B T9 (ST-G21): the cells of the slide's `tiebreakColumns`, paired with them by index - the public table's own
   *  cell text (`cellText`, the Swiss format), so the board and the table cannot print different numbers in the same cell.
   *  Set on every row of a slide that has tie-break columns, on none otherwise. */
  tiebreaks?: string[];
}

/** One of a Swiss slide's tie-break columns (ST-G21): the engine key and the header the public table prints over it
 *  (`columnHeader`'s abbr, in the org's locale - notation such as "Buchholz Cut-1" is the same in every locale). */
export interface StandingsSlideTiebreakColumn {
  key: string;
  header: string;
}

/** The inputs the division page hands `standingsColumns`: the pinned module's
 *  metrics, and the cascade — since W2d Task 9 the STAGE's order (its table rules
 *  from the one loader: its pin, else its live layers), never the division's
 *  override or the module default re-read here. */
interface StandingsShape {
  metricSpecs: readonly MetricSpecLike[];
  cascade: readonly string[];
  /** W2d T17: the stage's table layout (`tableLayoutFor`, the public table's own) — its points unit; and, since W3 app-B T9,
   *  whether the stage is a Swiss (its ladders print in the Swiss spelling the public table gives them). */
  layout: DisplayLayout;
  /** W3 app-B T9 (ST-G21): the keys of the stage's order that the engine declares Swiss-only (`swissOnlyKeysOf`) - which of
   *  its columns may be tie-break columns on the board. */
  swissOnly: ReadonlySet<string>;
}

/** A stage's loaded rules as these builders receive them: the organiser's from `stageTableRulesDocs`, the public one's
 *  from `PublicStage.table_rules`. `points` and `reachable` are optional because hand-built inputs predate them, and
 *  read as no rules (whole points, the plain layout). */
interface StageRulesInput {
  readonly tiebreakers: readonly string[];
  readonly points?: PointsRule;
  readonly reachable?: readonly OutcomeKey[];
}

/** What a division says about its own standings. Every field is optional: a
 *  hand-built public input predates them, and reads as "no module". */
interface StandingsShapeInput {
  sport_key?: string;
  module_version?: string;
}

/** Resolves a division's pinned module the way the division page does
 *  (`(public)/live/.../[divisionSlug]/page.tsx`): a module this build no
 *  longer carries degrades to structural columns only — it never throws. The
 *  cascade is each stage's own (`stageShape`). */
export function divisionModule(division: StandingsShapeInput): AnySportModule | null {
  if (division.sport_key === undefined || division.module_version === undefined) return null;
  try {
    return resolveModule(division.sport_key, division.module_version);
  } catch {
    return null;
  }
}

/** One stage's standings shape: the division's module (metrics) and the stage's order (none for a stage whose rules the loader
 *  refused, or a hand-built input that carries none). The layout takes no `ballsPerOver` (W2e T8c review M3): the slide
 *  prints result columns, points and the points ratio, and the over length moves only net run rate, which it never shows.
 *  W3 app-B T9: it takes the stage's KIND, because the tie-break columns it now prints (a Swiss's ladders) are spelled in the
 *  Swiss format only on a Swiss stage - the public table's own rule (`tableLayoutFor`). */
const stageShape = (sportModule: AnySportModule | null, rules: StageRulesInput | null | undefined, stageKind: string): StandingsShape => {
  const cascade = rules?.tiebreakers ?? [];
  return {
    metricSpecs: sportModule?.metrics ?? [],
    cascade,
    layout: tableLayoutFor(rules?.points === undefined || rules.reachable === undefined ? null : { points: rules.points, reachable: rules.reachable }, stageKind),
    swissOnly: swissOnlyKeysOf(sportModule, cascade),
  };
};

/** A snapshot row as `standings_snapshots` persists it. `metrics` is optional
 *  only because hand-built inputs predate it; a real snapshot always has it. */
interface StandingsSlideSnapshotRow {
  entrantId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  points: number;
  rank?: number;
  metrics?: Record<string, number>;
  /** W2d (X-TB-6): every row of a table with no counted fixture is level. */
  level?: boolean;
}

/**
 * One standings slide's rows, for BOTH builders. Its result columns and whether a
 * row carries the "Pts ratio" are asked of `tableColumns` itself — the function the
 * normal table picks its columns with — over the same module metrics, cascade, rows
 * and layout, so the two tables cannot disagree about which columns a table has; and its
 * text is `derivedMetricText`, the engine's, which is what the table's cell
 * prints. This file computes no ratio of its own.
 */
function standingsSlideRows(
  snapRows: readonly StandingsSlideSnapshotRow[],
  shape: StandingsShape,
  names: Record<string, string>,
  /** The board's words for the tie-break headers' abbreviations (`t(dict, key)`): the page's own locale - the org's on the public
   *  board, the board's label locale on the organiser's. */
  msg: (key: TKey) => string,
  /** What the slide needs of its stage to draw the table as the web table does (Task 17 and 18): a Swiss stage lists whoever has left below every
   *  active player (`statuses`: entrant id to `entrants.status`), and a COMPLETE stage (`stages.status = 'complete'`) prints the real places 1, 2, 3
   *  where the table was still saying "=1". */
  stage: { kind: string; status?: string; statuses: Readonly<Record<string, string | undefined>> },
): { columns: StandingsSlideColumn[]; rows: StandingsSlideRow[]; level: boolean; placesOnly?: true; tiebreakColumns?: StandingsSlideTiebreakColumn[] } {
  const engineRows: StandingsRow[] = snapRows.map((r) => ({ ...r, metrics: r.metrics ?? {} }));
  // The public table's own selection over the same rows, under the stage's layout (`tableColumns`).
  const shown = tableColumns(shape.metricSpecs, shape.cascade, engineRows, shape.layout);
  const showsPointRatio = shown.some((c) => c.kind === "derived" && c.key === "point_ratio");
  // W2d follow-up (final review m8; RBG §3.4; export review I2, round 2): the result columns are the public table's, and
  // each cell its own text — no second column list, no second W and no second rule for D: D exactly when a row of this
  // table holds a draw, as the public table.
  const results = resultColumnsOf(shown);
  const columns = results.map((c) => ({ key: c.key as StandingsSlideColumnKey }));
  // W2d T17 (X-TB-6, RB2B-17): the public table's own helpers — a level table has no places and no leader, and the
  // points print in the stage's unit.
  const level = isLevelTable(engineRows);
  // A finishing order with nothing counted behind it (`placementTable`): every row's count is zero by construction. A level
  // table is all zeros too, and says so itself.
  const placesOnly = !level && engineRows.every((r) => [r.played, r.won, r.drawn, r.lost, r.points].every((n) => n === 0));
  // W3 app-B T9 (ST-G21): a Swiss stage's first two ladders - chosen from the stage's own order and the engine's Swiss-only
  // declaration (`slideTiebreakColumns`), their cells the public table's (`cellText`), their headers the table's (`columnHeader`).
  const tiebreaks = slideTiebreakColumns(shown, shape.cascade, shape.swissOnly);
  // Task 17 (#286): a row still tied after every step prints its class's place ("=1"), as the public table does.
  // The web table's own arrangement (`arrangeStandings`) before its places: the stored order of a Swiss stage has the player who withdrew in her old
  // place and inside her old tie.
  const drawn = arrangeStandings(engineRows, { swiss: stage.kind === "swiss", departed: (id) => hasLeft(stage.statuses[id]) });
  const joint = level ? new Map<string, number>() : jointPlaces(drawn, stage.status === "complete");
  const rows = drawn.map((r, i) => ({
    rank: joint.has(r.entrantId) ? `=${joint.get(r.entrantId)}` : rankText({ ...r, rank: r.rank ?? i + 1 }, level),
    name: names[r.entrantId] ?? "—",
    results: results.map((c) => cellText(r, c, shape.layout)),
    points: pointsText(r.points, shape.layout.unit),
    ...(showsPointRatio ? { pointRatio: derivedMetricText(r, "point_ratio") ?? "—" } : {}),
    ...(tiebreaks.length > 0 ? { tiebreaks: tiebreaks.map((c) => cellText(r, c, shape.layout)) } : {}),
  }));
  return {
    columns,
    rows,
    level,
    ...(placesOnly ? { placesOnly: true as const } : {}),
    ...(tiebreaks.length > 0 ? { tiebreakColumns: tiebreaks.map((c) => ({ key: c.key, header: columnHeader(c, msg).abbr })) } : {}),
  };
}

export interface FixtureSlideItem {
  home: string;
  away: string;
  /** Team badge URLs (team → club via team_display_v) — the matchup slide is
   *  the one surface that may show both sides' badges at once (v3/03 §5). */
  homeLogo: string | null;
  awayLogo: string | null;
  /** The score as the board's TV scoreboard draws it (owner layout A, 2026-12-08; `lib/slide-score.ts`): each side's figure and
   *  one column per set or game, from the match summary's structured fields — never its headline string. Null when there is
   *  nothing to draw. */
  score: SlideScore | null;
  /** Which side the stored outcome names the winner (0 home, 1 away): drawn bold. Absent on an open or drawn match. */
  winner?: SlideSide;
  /** The scheduled start (ISO) and the court's name, where the match has them. */
  at?: string;
  court?: string;
  /** Design review I-1 (audit 3.1): a result that credits nobody (a double walkover) carries no `score` — its 0 / 0 would
   *  read as a played draw — and this, the forfeit tag in the org's locale, drawn where the score would be. Absent on
   *  every other row. */
  tag?: string | null;
  /** Loop R M-11 (UI-2): a credited result's house tag ("w/o", "ret.", "DQ", "Aband. · DLS") and its expansion, in the
   *  org's locale, drawn in the status cell in place of the status word — which said "Forfeit" for every reason and
   *  "Ended" for an abandon decided by DLS or the award policy. Read through the one reader (`statusTagOf`). Absent on
   *  a played result, a bye, and a double walkover, whose tag already stands in the score's place (`tag`). */
  statusTag?: { word: string; full: string };
  /** #240: the match is `in_play` on its row but has been idle for 24 hours (`isStaleFixture`): it is filed with the Results and
   *  the screen words it "Not finished" (`ChannelWords.notFinished`), never as live. `status` stays what is stored. Present only
   *  when true; every other row is exactly what it was. */
  notFinished?: true;
  /** W6 app PR B Task 11 fix round 1 (I1): the row is a double elimination's grand-final reset that is "if needed" (`isIfNeededReset`) - the slide draws the word where the two
   *  slot labels were. Present only when true; every other row is exactly what it was. */
  ifNeeded?: true;
  status: string;
  round: number;
  /** N1d d4 — the fixture's round NAME in the org's locale ("Losers' round 1"),
   *  from the one public round namer (`publicRoundNamer`). Set by the PUBLIC
   *  builder, and by the organiser's when asked (`roundNames`): otherwise the
   *  organiser board leaves it out and keeps its short code (`slideshow.round`,
   *  "R5"). Empty for a fixture whose stage the namer does not know, so a public
   *  row never falls back to the code. */
  roundName?: string;
}

/** The wire marker `BracketSlideFixture.reset` for a fixture: set for a grand-final reset that is "if needed" or not needed, otherwise nothing. Never throws (a public reader). */
function resetMark(f: ResetRowShape & { ext_key?: string | null }): { reset: "if_needed" | "not_owed" } | Record<string, never> {
  const form = resetFormOf(f);
  return form === "if_needed" || form === "not_owed" ? { reset: form } : {};
}

/** `BracketSlideFixture.home_short` / `away_short` for a line: only a side still waiting on a numbered match has one. A seated side
 *  has its name, and so has a seat a walkover was won over (`stoodIn`). */
function shortSidesOf(
  namer: PublicRoundNamer | null,
  f: { id: string; home_entrant_id: string | null; away_entrant_id: string | null; home_slot_label?: SlotLabel | null; away_slot_label?: SlotLabel | null },
  stoodIn: (which: "home" | "away") => boolean,
): { home_short?: string; away_short?: string } {
  const of = (which: "home" | "away"): string | null => {
    if (namer === null || (which === "home" ? f.home_entrant_id : f.away_entrant_id) || stoodIn(which)) return null;
    return namer.short(f.id, which, (which === "home" ? f.home_slot_label : f.away_slot_label) ?? null);
  };
  const [home, away] = [of("home"), of("away")];
  return { ...(home === null ? {} : { home_short: home }), ...(away === null ? {} : { away_short: away }) };
}

/** v13 (PROMPT-64): bracket-slide node — the geometry is computed client-side
 *  by the shared engine twoSidedBracket, so this carries structure + labels. */
export interface BracketSlideFixture {
  id: string;
  round_no: number;
  seq_in_round: number;
  home: string | null;
  away: string | null;
  /** D4b (P6) — {key, params} i18n pattern ref. BOTH server builders
   *  (buildDivisionSlides, buildPublicDivisionSlides) resolve a locale-aware
   *  `home`/`away` string for an unfilled slot before a bracket slide reaches
   *  the client (`resolveSlotLabel` never returns null), so a side is null only
   *  on an entrant-name miss, where the client <Slideshow> shows its own
   *  `labels.tbd` (R10e u1: the component no longer reads this pair). Kept on
   *  the wire. */
  home_slot_label: SlotLabel | null;
  away_slot_label: SlotLabel | null;
  /** The short form of a side waiting on a numbered match ("Winner of QF·2", `PublicRoundNamer.short`), beside the sentence in
   *  `home`/`away`: a hall screen takes it where the sentence would be cut. Absent on every other side. */
  home_short?: string;
  away_short?: string;
  /** As `FixtureSlideItem.score` and `.winner`. */
  score: SlideScore | null;
  winner?: SlideSide;
  /** As `FixtureSlideItem.tag` (review I-1): the double walkover's tag, its `score` null. */
  tag?: string | null;
  status: string;
  /** As `FixtureSlideItem.notFinished`: the node is a match idle for 24 hours, drawn without the live outline and worded "Not
   *  finished". Present only when true. */
  notFinished?: true;
  /** W6 Task 14c fix round 1 (I1): a stored void line (`isStoredVoidLine`) is no match. It stays on the wire so the client's bracket layout, which
   *  is computed from this list, keeps every other node where it is; the node itself is drawn as a blank slot. */
  noMatch?: true;
  /** W6 app PR B Task 11 (X-DE-11, R24 picks 3 and 4): which of its stored forms the grand-final RESET is in, for the two forms the big-screen slide draws differently
   *  (`lib/reset-row.ts`, told by the line's `ext_key` and never by `conditional`): `if_needed` - a dashed "If needed" tile before GF1 is settled; `not_owed` - the reset is
   *  not needed, so its tile, its "Reset" caption and its reserved column are removed. Absent on every other line, and on an owed or a played reset (an ordinary node). */
  reset?: "if_needed" | "not_owed";
}

/** Which page of a split list a slide is. */
export interface SlidePage {
  n: number;
  of: number;
}

export type Slide =
  | {
      kind: "standings";
      /** Stable across rebuilds, unique within a division's deck: `table:{stageId}:{poolId|-}:{page}`. */
      key: string;
      /** The qualification line, as the number of rows of THIS page above it: 0 on a page wholly under a line drawn on an
       *  earlier one. Absent where the table has no line, and on a page wholly above it. */
      cut?: number;
      /** A table longer than a slide (`STANDINGS_ROWS`) is split: each page says which it is. */
      page?: SlidePage;
      division: string;
      caption: string;
      /** The result columns, in order (W2d follow-up m8); each row's `results` holds their cells. */
      columns: StandingsSlideColumn[];
      rows: StandingsSlideRow[];
      /** W2d T17 (X-TB-6, anti-goal 3): no counted fixture yet — no row is drawn as first. */
      level: boolean;
      /** The stored table is a finishing order and nothing else (a completed ladder's `placementTable`): its zeros are not
       *  results, so the hall TV channel draws the places alone. Present only when true. */
      placesOnly?: true;
      /** W3 app-B T9 (ST-G21): a Swiss slide's tie-break columns (at most two, after Pts and the ratio), each row's cells in
       *  its `tiebreaks`. Absent on every slide whose stage holds no Swiss-only key in its order - a pinned older chain, a
       *  league: the slide is then exactly what it was. */
      tiebreakColumns?: StandingsSlideTiebreakColumn[];
    }
  | {
      kind: "fixtures";
      /** `results` or `upnext`. A match in play is no slide: the channel draws it from the live read (`ChannelData.live`). */
      key: string;
      scene: "results" | "upnext";
      division: string;
      title: string;
      items: FixtureSlideItem[];
    }
  | {
      kind: "bracket";
      /** `bracket:{stageId}`. */
      key: string;
      division: string;
      title: string;
      /** Which geometry the client draws — absent means knockout (old payloads). */
      stageKind?: "knockout" | "double_elim" | "stepladder" | "page_playoff";
      fixtures: BracketSlideFixture[];
    };

/**
 * Org chrome for the noticeboard masthead — brand color blob and logo URL,
 * entitlement-gated like the public pages (theme: dashboard.theme since V397,
 * logo: branding). `themed` is exposed so callers gate the OTHER links of the
 * theme chain (competition.branding) with the same read-entitlement — the
 * console read model doesn't empty branding the way the public views do.
 *
 * The theme key is NOT `dashboard.branding`. That key is badge removal alone
 * (staff-granted since V396); reading it here is what took Pro's brand colour off
 * its own noticeboard and left the "pro slideshow carries the org accent theme"
 * smoke check red. `entitlements-v18-theme.test.ts` drives this function.
 */
export async function orgBoardChrome(
  auth: BoardScope,
): Promise<{ branding: unknown; logo: string | null; themed: boolean }> {
  const [themed, logoBranded, [org]] = await Promise.all([
    hasFeature(auth.orgId, "dashboard.theme"),
    hasFeature(auth.orgId, "branding"),
    sql<{ branding: unknown; logo_url: string | null; logo_storage_path: string | null }[]>`
      select branding, logo_url, logo_storage_path
      from organizations where id = ${auth.orgId}`,
  ]);
  return {
    branding: themed ? (org?.branding ?? null) : null,
    logo: logoBranded ? resolveLogoUrl(org?.logo_storage_path, org?.logo_url) : null,
    themed,
  };
}

/** The organiser's one read of a division for a screen: its slides, and the rows they were built from, for a caller that asks
 *  more of the same division (`server/tv/channel/deck.ts`: the champion and the cut). */
export interface DivisionBoard {
  slides: Slide[];
  stages: Awaited<ReturnType<typeof listStages>>;
  fixtures: Awaited<ReturnType<typeof listDivisionFixtures>>;
  /** The table stages' pools. */
  pools: { id: string; stage_id: string; key: string }[];
  /** Each table the board draws, with the rows it was drawn from. */
  tables: { stageId: string; poolId: string | null; rows: StandingsRow[] }[];
  /** Entrant id to the name as the board prints it (masked), and to its status. */
  names: Record<string, string>;
  statuses: Record<string, string>;
  module_: AnySportModule | null;
  /** The division's own `config`, which a qualification cut reads. */
  config: unknown;
  /** The language of the board's copy, and its public dictionary. */
  locale: Locale;
  dict: Dict;
}

/** A stage's stored overall table, or no rows: a read that computes nothing. */
async function storedStandings(auth: BoardScope, stageId: string): Promise<{ rows: unknown[] }> {
  const [snap] = await withTenant(auth.orgId, (tx) =>
    tx<{ rows: unknown[] }[]>`select rows from standings_snapshots where stage_id = ${stageId} and pool_id is null`,
  );
  return { rows: snap?.rows ?? [] };
}

export async function buildDivisionSlides(
  auth: BoardScope,
  divisionId: string,
  divisionName: string,
  opts: DivisionSlideOptions = {},
): Promise<Slide[]> {
  return (await readDivisionBoard(auth, divisionId, divisionName, opts)).slides;
}

export async function readDivisionBoard(
  auth: BoardScope,
  divisionId: string,
  divisionName: string,
  opts: DivisionSlideOptions = {},
): Promise<DivisionBoard> {
  const [stages, fixtures, entrants, logos, priv, org, consentRows] = await Promise.all([
    listStages(auth, divisionId),
    listDivisionFixtures(auth, divisionId),
    listEntrants(auth, divisionId),
    listEntrantLogoUrls(auth, divisionId),
    withTenant(auth.orgId, (tx) =>
      tx<
        {
          youth: boolean;
          player_name_display: string | null;
          sport_key: string;
          module_version: string;
          config: unknown;
        }[]
      >`
        select youth, player_name_display, sport_key, module_version, config
        from divisions where id = ${divisionId}`,
    ),
    // P6 fix round 3, Important 4 — mirrors PublicSlideInput.orgLocale: the
    // doc comment this replaced claimed "no locale anywhere in this tree",
    // which was false (the RSC callers hold `auth`/`org` and resolveLocale()
    // is available) but also beside the point — this slideshow is already
    // treated as a PUBLIC surface for name-display purposes (the comment two
    // lines down), so its locale should be the org's own public default too,
    // the same source the public twin uses, NOT the specific signed-in
    // staff member's personal preference (that distinction is deliberate —
    // see resolve-locale.ts's "orgDefault... for public league pages only").
    // Self-fetched here (not threaded through as a caller-supplied param,
    // unlike the pure public builder below) because this function already
    // does its own ad hoc per-division queries and `auth.orgId` is on hand.
    withTenant(auth.orgId, (tx) =>
      tx<{ default_locale: string | null }[]>`
        select default_locale from organizations where id = ${auth.orgId}`,
    ),
    // RS008 — every roster member's own consent, keyed by entrant (fetched
    // for every entrant kind uniformly, including team: a team roster IS
    // people, even though the team's OWN display_name below never takes
    // this axis — same `kind === "team"` bypass public.ts's publicEntrants
    // already established). `listEntrants` stays untouched (a general,
    // widely-used usecase); this is a small, local, PARALLEL query instead.
    withTenant(auth.orgId, (tx) =>
      tx<{ entrant_id: string; consent: { public_name?: boolean } | null }[]>`
        select em.entrant_id, p.consent
        from entrant_members em
        join persons p on p.id = em.person_id
        join entrants e on e.id = em.entrant_id
        where e.division_id = ${divisionId}`,
    ),
  ]);
  const locale = opts.locale ?? toLocale(org[0]?.default_locale);
  const lookup: SlotLabelLookup = (k, v) => msgFor(locale, k, v);
  // The pool labels' words (`table.poolLabel`), same org locale as `lookup`.
  const publicDict = await getDictionary(locale, "public");
  // W3 app-B T9 (review m6): the board's HEADER words are `slideshowLabels(DEFAULT_LOCALE)` - the organiser board keeps the English
  // it always showed (`app/slideshow/divisions/[id]/page.tsx`) - so the tie-break headers, one more cell of the same row, are
  // spelled in that locale too: a Spanish org's header row reads "PTS ... BUCHHOLZ ... OPP DIFF", never half and half. The pool
  // captions above keep the org's locale (they are slide copy, not the header row). Public `/present` stays the org's on both sides.
  // A caller that names a language (`opts.locale`, the TV link) gets it on both: header, titles, score words and copy alike.
  const headerLocale = opts.locale ?? DEFAULT_LOCALE;
  const boardDict = locale === headerLocale ? publicDict : await getDictionary(headerLocale, "public");
  // RS008: "stricter wins" per entrant — ANY roster member's explicit
  // opt-out masks that entrant's own display_name (a solo "individual"
  // entrant has exactly one member; a "pair"/"team" can have several).
  const consentByEntrant = new Map<string, ({ public_name?: boolean } | null)[]>();
  for (const r of consentRows) {
    const list = consentByEntrant.get(r.entrant_id) ?? [];
    list.push(r.consent);
    consentByEntrant.set(r.entrant_id, list);
  }
  // Slideshow renders on venue screens — a public surface for name-display
  // purposes (v3/11 gap 8). Team names pass through; person names mask by
  // division youth policy OR the roster's own consent opt-out (RS008),
  // whichever is stricter — resolvePersonDisplayName is the single
  // canonical resolver for both axes at once.
  // W3 T15 review I4: a DISQUALIFIED entrant's cascade walkover expands as a plain one on the screen, never "withdrew".
  const statuses: Record<string, string> = Object.fromEntries(entrants.map((e) => [e.id, e.status]));
  const names = Object.fromEntries(
    entrants.map((e) => [
      e.id,
      e.kind === "team"
        ? e.display_name
        : resolvePersonDisplayName(
            e.display_name,
            anyOptedOut(consentByEntrant.get(e.id) ?? []) ? { public_name: false } : null,
            priv[0]?.player_name_display ?? null,
            priv[0]?.youth ?? false,
          ),
    ]),
  );
  const slides: Slide[] = [];
  // The division's own module and each stage's order decide its standings
  // columns, the same way they do on its public page (W2d Task 9: the order from
  // the one loader, `stageTableRulesDocs`).
  const sportModule = divisionModule(priv[0] ?? {});
  const tableRules = await withTenant(auth.orgId, (tx) => stageTableRulesDocs(tx, stages.map((s) => s.id)));
  const allPools: DivisionBoard["pools"] = [];
  const drawn: DivisionBoard["tables"] = [];

  // ── Standings — one slide per table stage (per pool when pooled) ──
  for (const stage of stages.filter((s) => drawsTable(s.kind))) {
    // A kind with a computed table has it computed when none is stored yet. A ladder's is never computed for a board: it shows
    // what is already stored (a standings read's table in play, the finishing order once complete), as the public does, and
    // never creates one by being watched.
    const standingsOf = TABLE_KINDS.has(stage.kind)
      ? (poolId?: string) => getStandings(auth, stage.id, poolId)
      : () => storedStandings(auth, stage.id);
    const pools = await withTenant(auth.orgId, (tx) =>
      tx<{ id: string; key: string }[]>`
        select id, key from pools where stage_id = ${stage.id} order by key`,
    );
    allPools.push(...pools.map((p) => ({ id: p.id, stage_id: stage.id, key: p.key })));
    // A stage of ONE pool is headed by its name alone (`poolNaming`, X-BD-7).
    const named = poolNaming(pools);
    const tables =
      pools.length > 0
        ? await Promise.all(
            pools.map(async (p) => ({
              // From the pool's KEY in the org's locale, never its stored
              // English name (`lib/pool-label.ts`).
              caption: poolCaption(publicDict, stage.name, p.id, named),
              poolId: p.id as string | null,
              snap: await standingsOf(p.id),
            })),
          )
        : [{ caption: stage.name, poolId: null, snap: await standingsOf() }];
    for (const { caption, poolId, snap } of tables) {
      const table = standingsSlideRows(
        snap.rows as StandingsSlideSnapshotRow[],
        stageShape(sportModule, tableRules[stage.id], stage.kind),
        names,
        (key) => t(boardDict, key),
        { kind: stage.kind, status: stage.status, statuses },
      );
      slides.push(...standingsSlides(divisionName, caption, table, tableKey(stage.id, poolId)));
      drawn.push({ stageId: stage.id, poolId, rows: snap.rows as StandingsRow[] });
    }
  }

  // ── Fixtures — scores come from match_states.summary, the Results order from the finish time ──
  const ids = fixtures.map((f) => f.id);
  const states =
    ids.length === 0
      ? []
      : await withTenant(auth.orgId, (tx) =>
          tx<{ fixture_id: string; summary: unknown; finished_at: Date | null; live_stale: boolean }[]>`
            select f.id as fixture_id, m.summary, f.finished_at, ${liveStaleSql(tx, "f", "m")} as live_stale
              from fixtures f
              left join match_states m on m.fixture_id = f.id
             where f.id = any(${ids})`,
        );
  const summaryOfFixture = new Map(states.map((s) => [s.fixture_id, s.summary]));
  // #240: a match idle for 24 hours (the rule is the public view's `live_stale`, asked of the same SQL): the rows below carry it,
  // as the public builder's rows do, so both builders read one flag.
  const staleIds = new Set(states.flatMap((s) => (s.live_stale ? [s.fixture_id] : [])));
  const rows = fixtures.map((f) => ({ ...f, live_stale: staleIds.has(f.id) }));
  const finishedAt = new Map(states.flatMap((s) => (s.finished_at === null ? [] : [[s.fixture_id, s.finished_at] as const])));
  // The board's own words (`boardDict` and the header locale's `ui`, as its column headers).
  const ui: SlotLabelLookup = (key, vars) => msgFor(headerLocale, key, vars);
  const words = slideWords(boardDict, ui);
  // Round and feeder NAMES, when asked for: the one public round namer, in the copy's locale.
  const namer = opts.roundNames
    ? publicRoundNamer({ ui: lookup, dict: publicDict, fixtures, stageKind: (stageId) => stages.find((s) => s.id === stageId)?.kind })
    : null;
  const scoreOf = (f: (typeof rows)[number]) => scoreFields(lookup, words, summaryOfFixture.get(f.id), f, statuses);

  // Fix round 3 (Important 4): `lookup` (this org's REAL locale, resolved
  // above from `orgLocale`) — was `msg` (client-safe English, always),
  // regardless of the org's own locale, even though the RSC callers
  // (slideshow/competitions/[id]/page.tsx, slideshow/divisions/[id]/page.tsx)
  // hold `org` and could always pass it through.
  // R116-1: an empty seat a walkover was won over (ruling 116's withdrawn winner) names her, never its bye label.
  const unseatedName = (f: (typeof fixtures)[number], which: "home" | "away"): string | null => {
    const id = unseatedForfeitLoser(f, which);
    return id === null ? null : (names[id] ?? resolveSlotLabel(null, lookup, "schedule.tbd"));
  };
  const seatText = (f: (typeof fixtures)[number], which: "home" | "away"): string => {
    const stored = which === "home" ? f.home_slot_label : f.away_slot_label;
    return unseatedName(f, which) ?? (namer ? namer.seat(f.id, which, stored) : resolveSlotLabel(stored, lookup, "schedule.tbd"));
  };
  // N-1 (rulings 116/117): a settled bye's unlabelled empty seat reads the bye's word, never "to be decided".
  const bracketSeat = (f: (typeof fixtures)[number], which: "home" | "away"): string => {
    const stood = unseatedName(f, which);
    if (stood !== null) return stood;
    const stored = (which === "home" ? f.home_slot_label : f.away_slot_label) ?? null;
    const label = namer ? namer.seatLabelOf(f.id, which, stored) : stored;
    return namer && label !== null ? namer.seat(f.id, which, label) : resolveSlotLabel(label, lookup, bracketSeatFallbackKey(f, which));
  };
  const shortSeats = (f: (typeof fixtures)[number]) => shortSidesOf(namer, f, (which) => unseatedName(f, which) !== null);
  const item = (f: (typeof rows)[number]): FixtureSlideItem => ({
    home: f.home_entrant_id
      ? (names[f.home_entrant_id] ?? resolveSlotLabel(null, lookup, "schedule.tbd"))
      : seatText(f, "home"),
    away: f.away_entrant_id
      ? (names[f.away_entrant_id] ?? resolveSlotLabel(null, lookup, "schedule.tbd"))
      : seatText(f, "away"),
    homeLogo: logos[f.home_entrant_id ?? ""] ?? null,
    awayLogo: logos[f.away_entrant_id ?? ""] ?? null,
    ...scoreOf(f),
    ...whenAndWhere(f),
    ...(isIfNeededReset(f) ? { ifNeeded: true as const } : {}),
    ...(isStaleFixture(f) ? { notFinished: true as const } : {}),
    status: f.status,
    round: f.round_no,
    ...(namer ? { roundName: namer.roundLabel(f.id) ?? "" } : {}),
  });

  const ordered = matchesInDrawOrder(stages, rows);
  const results = latestResults(ordered, finishedAt).map(item);
  const upcoming = upNext(ordered, opts.upNextOnly).map(item);

  slides.push(...listSlides(divisionName, "results", ui("slideshow.slide.latestResults"), results));
  slides.push(...listSlides(divisionName, "upnext", ui("slideshow.slide.comingUp"), upcoming));

  // ── Bracket — the knockout tree (v13/PROMPT-62 geometry), when it lays out ──
  for (const stage of stages.filter((s) => BRACKET_SLIDE_KINDS.has(s.kind))) {
    const stageFixtures = rows.filter((f) => f.stage_id === stage.id);
    const refs = stageFixtures.map((f) => ({
      id: f.id, round_no: f.round_no, seq_in_round: f.seq_in_round,
    }));
    if (stageFixtures.length > 0 && bracketSlideLaysOut(stage.kind, refs)) {
      slides.push({
        kind: "bracket",
        key: `bracket:${stage.id}`,
        division: divisionName,
        title: stage.name,
        stageKind: stage.kind as "knockout" | "double_elim" | "stepladder" | "page_playoff",
        // Fix round 3 (Important 4): home/away are fully resolved HERE (never
        // left null for an unfilled slot with a real label), mirroring
        // buildPublicDivisionSlides' fix round 1 finding #2. The client
        // <Slideshow> falls back to its own `labels.tbd` only on an
        // entrant-name miss (R10e u1). The raw *_slot_label fields stay on the
        // wire.
        fixtures: stageFixtures.map((f) => ({
          id: f.id,
          round_no: f.round_no,
          seq_in_round: f.seq_in_round,
          home: f.home_entrant_id ? (names[f.home_entrant_id] ?? null) : bracketSeat(f, "home"),
          away: f.away_entrant_id ? (names[f.away_entrant_id] ?? null) : bracketSeat(f, "away"),
          home_slot_label: f.home_slot_label,
          away_slot_label: f.away_slot_label,
          ...shortSeats(f),
          ...scoreOf(f),
          status: f.status,
          ...(isStaleFixture(f) ? { notFinished: true as const } : {}),
          ...(isStoredVoidLine(f) ? { noMatch: true as const } : {}),
          ...resetMark(f),
        })),
      });
    }
  }

  return {
    slides,
    stages,
    fixtures,
    pools: allPools,
    tables: drawn,
    names,
    statuses,
    module_: sportModule,
    config: priv[0]?.config ?? null,
    locale,
    dict: publicDict,
  };
}

// ---------------------------------------------------------------------------
// v13 (PROMPT-64): PUBLIC presentation mode. The no-login /present routes
// reuse the SAME <Slideshow> with slides built from the public read models
// (consent/visibility enforced by the public_* views) — pure over
// getPublicDivision output, so it unit-tests without a DB.
// ---------------------------------------------------------------------------

export interface PublicSlideInput {
  division: {
    id: string;
    name: string;
    /** RS008 review fix #2 — this builder's own youth/player_name_display
     *  policy for the `names` map below (`resolvePersonDisplayName`,
     *  mirroring `buildDivisionSlides`'s identical fields). Optional and
     *  defaults to "full" (false/null) so every existing caller/test that
     *  predates this keeps its current behaviour; every real /present page
     *  reads `PublicDivision.youth`/`player_name_display`
     *  (public-site/data.ts) and should pass both through. */
    youth?: boolean;
    player_name_display?: string | null;
    /** The division's pinned module (`PublicDivision`), whose metrics pick its
     *  standings columns exactly as its public page's table does. Optional:
     *  hand-built inputs predate them and read as "no module", i.e. no ratio
     *  column. Both /present pages spread `getPublicDivision`'s result
     *  wholesale, so the real values arrive through this type — a type that
     *  omitted them would ship the column inert. */
    sport_key?: string;
    module_version?: string;
  };
  /** W2d Task 9: each stage carries its table rules (`PublicStage.table_rules`, the one loader's); its order picks the
   *  columns with the module's metrics. Absent or null: no order (no ratio column). */
  stages: { id: string; kind: string; name: string; status?: string; table_rules?: StageRulesInput | null }[];
  /** A pool is labelled from its KEY (`lib/pool-label.ts`); the stored
   *  English `name` is deliberately not part of this input. */
  pools: { id: string; stage_id: string; key: string }[];
  fixtures: {
    id: string;
    stage_id: string;
    round_no: number;
    seq_in_round: number;
    home_entrant_id: string | null;
    away_entrant_id: string | null;
    /** Optional: several existing unit tests construct this input by hand
     *  without it — absent reads the same as null. */
    home_slot_label?: SlotLabel | null;
    away_slot_label?: SlotLabel | null;
    status: string;
    /** #240: in play and idle for 24 hours (`public_fixtures_v.live_stale`, V585). Both /present pages and the public channel spread
     *  `getPublicDivision`'s fixtures, which carry it. Optional: hand-built inputs predate it, and absent reads as not stale. */
    live_stale?: boolean | null;
    /** The scheduled start and the court, which order Up next and ride each row (`getPublicDivision` carries both, redacted for
     *  a division in setup). Optional: hand-built inputs predate them, and absent reads as untimed and courtless. */
    scheduled_at?: string | null;
    court_name?: string | null;
    /** The engine's summary, which the board's scoreboard is shaped from (`slideScoreOf`): `perSide` and `detail` as well as the
     *  headline. Both /present pages spread `getPublicDivision`'s fixtures, which carry it whole. */
    summary: { headline?: string; perSide?: unknown; detail?: unknown } | null;
    /** N1c c3 — the round ROLE the public round namer reads to name a waiting
     *  side's feeder round (`getPublicDivision` carries all five). Optional:
     *  hand-built inputs predate them, and absent reads as a plain lane. */
    lane?: "WB" | "LB" | "GF" | null;
    is_final?: boolean | null;
    third_place?: boolean | null;
    conditional?: boolean | null;
    ext_key?: string | null;
    /** The bracket feed edges, which name a seat a `timing: "setup"`
     *  progression left stored-null ("Winner of Semi-finals, match 1" instead
     *  of "TBD"). Optional for the same reason the five above are: hand-built
     *  inputs predate them, and absent reads as "no feed known".
     *
     *  Both real callers spread `getPublicDivision`'s fixtures wholesale
     *  (`{ ...data }` in each /present page), so widening the type is what
     *  actually delivers them — WITHOUT it the namer here builds an empty feed
     *  map and the kiosk keeps saying "TBD" while every other public surface
     *  names the seat. A type that omits a field the caller passes is exactly
     *  how a seam ships inert. */
    winner_to_fixture?: string | null;
    winner_to_slot?: number | null;
    loser_to_fixture?: string | null;
    loser_to_slot?: number | null;
    /** R116-1 — the stored outcome, from which `unseatedForfeitLoser` reads whom an empty seat names (ruling 116's
     *  withdrawn winner, never "Bye"). Optional for the reason the feed edges are; both /present pages spread
     *  `getPublicDivision`'s fixtures, which carry it. */
    outcome?: unknown;
    /** Loop R M-11 — the active abandon's reason (`activeAbandonReasonSql`), the ledger `statusTagOf` reads an abandon's
     *  tag from. Optional for the reason the outcome is; both /present pages spread `getPublicDivision`'s fixtures,
     *  which carry it. */
    abandon_reason?: string | null;
  }[];
  standings: { stage_id: string; pool_id: string | null; rows: StandingsSlideSnapshotRow[] }[];
  entrants: {
    id: string;
    display_name: string;
    badge_url?: string | null;
    /** RS008 review fix #2 — a `team`'s own declared name never takes the
     *  consent axis (public.ts/public_entrants_v precedent, established
     *  throughout this session). Optional: absent bypasses masking exactly
     *  like a genuine team entrant would, matching every existing test that
     *  predates this field. */
    kind?: string;
    /** RS008 review fix #2 — true when ANY current roster member of this
     *  entrant has explicitly opted out (`consent.public_name === false`).
     *  Computed by the caller (`public-site/data.ts`'s `getPublicDivision`/
     *  `getPublicFixture`, which already derive this same signal to mask
     *  `display_name` themselves before it ever reaches here) — this
     *  builder stays pure/DB-free, so it cannot derive it independently.
     *  Absent/false never masks, matching `resolvePersonDisplayName`'s own
     *  "absence is never an opt-out" contract. */
    opted_out?: boolean;
    /** W3 T15 review I4: the entrant's status (`public_entrants_v`, departed included since V412) — a DISQUALIFIED
     *  entrant's cascade walkover is never expanded as "withdrew". Optional: both /present pages spread
     *  `getPublicDivision`'s entrants, which carry it; absent reads the outcome alone. */
    status?: string;
  }[];
  /** P6 fix round 1, finding #2 (CRITICAL) — spectator-facing locale (v5
   *  i18n §4), `PublicOrg.default_locale` (same field data.ts:502-503
   *  already resolves from). Optional and defaults to English so every
   *  existing caller/test that predates this keeps its current behaviour;
   *  every real /present page has an `org` in scope and should pass it. */
  orgLocale?: string;
  /** Fixture id to finish time (`finishTimesOf`), which orders the Results turn newest first: the public view has no finish
   *  time. Absent: the later stage and round first. */
  finishedAt?: ReadonlyMap<string, Date>;
}

/** Loop R M-11 — a fixtures-slide row's status tag (`FixtureSlideItem.statusTag`), or nothing: `outcomeTagWords`, the
 *  one reader the organiser's result line uses, over the stored outcome, the active abandon's reason and the seats (an
 *  award stored before W2b names its reason only beside two seats). A double walkover never reaches here (its tag is
 *  the score's). */
function statusTagOf(
  lookup: SlotLabelLookup,
  f: { outcome: unknown; abandon_reason?: string | null; home_entrant_id: string | null; away_entrant_id: string | null },
  /** W3 T15 review I4: entrant id → status — a cascade walkover over a DISQUALIFIED entrant expands as a plain one. */
  statuses: Readonly<Record<string, string | undefined>>,
): { statusTag?: { word: string; full: string } } {
  const words = outcomeTagWords(lookup, f.outcome, forfeitLedgerOfReason(f.abandon_reason), f, statuses);
  return words === null ? {} : { statusTag: words };
}

/** The most rows one standings slide holds: what a 720px screen shows at the board's own sizes. */
const STANDINGS_ROWS = 8;

/** A list cut into pages of at most `size`: none for an empty list, and `page` only where there is more than one. */
function pagesOf<T>(list: readonly T[], size: number): { items: T[]; page?: SlidePage }[] {
  const of = Math.ceil(list.length / size);
  return Array.from({ length: of }, (_, i) => ({ items: list.slice(i * size, (i + 1) * size), ...(of > 1 ? { page: { n: i + 1, of } } : {}) }));
}

/** The Results or Up next slide: none for an empty list. */
function listSlides(division: string, scene: "results" | "upnext", title: string, items: FixtureSlideItem[]): Slide[] {
  return items.length === 0 ? [] : [{ kind: "fixtures", key: scene, scene, division, title, items }];
}

/** The columns that say a line is a bye, as either read gives them (the public input types some as optional). */
export interface ByeColumns {
  status: string;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  ext_key?: string | null;
  outcome?: unknown;
  home_slot_label?: unknown;
  away_slot_label?: unknown;
}

/** A bye line (`isByeLine`): nobody plays it, so no board lists it as a result or as a match to come, and it starts nothing.
 *  It is stored as a walkover with a finish time once awarded; a `withdrew` walkover is no bye. */
export const isBye = (f: ByeColumns): boolean =>
  isByeLine({
    status: f.status,
    home_entrant_id: f.home_entrant_id,
    away_entrant_id: f.away_entrant_id,
    ext_key: f.ext_key ?? null,
    outcome: f.outcome ?? null,
    home_slot_label: f.home_slot_label ?? null,
    away_slot_label: f.away_slot_label ?? null,
  });

/** The division's matches (byes left out) as drawn: by stage (the caller's stages are in `seq` order), then round, then place in
 *  the round. Both reads order differently, so the two builders settle their ties on this. */
function matchesInDrawOrder<F extends ByeColumns & { stage_id: string; round_no: number; seq_in_round: number }>(
  stages: readonly { id: string }[],
  fixtures: readonly F[],
): F[] {
  const rank = new Map(stages.map((s, i) => [s.id, i]));
  return fixtures.filter((f) => !isBye(f)).sort(
    (a, b) => (rank.get(a.stage_id) ?? 0) - (rank.get(b.stage_id) ?? 0) || a.round_no - b.round_no || a.seq_in_round - b.seq_in_round,
  );
}

/** The Results turn: newest first by finish time, at most `RESULT_ROWS`. A result with no known finish time follows the dated
 *  ones; ties and undated ones read the later match of the draw first. #240: a match idle for 24 hours is filed here too, as the
 *  public pages file it under Results: it was never finished, so it has no finish time and follows every dated result. */
function latestResults<F extends { id: string; status: string; live_stale?: boolean | null }>(drawn: readonly F[], finishedAt: ReadonlyMap<string, Date>): F[] {
  const when = (f: F) => finishedAt.get(f.id)?.getTime() ?? 0;
  return drawn.filter((f) => RESULT_STATUSES.has(f.status) || isStaleFixture(f)).reverse().sort((a, b) => when(b) - when(a)).slice(0, RESULT_ROWS);
}

/** A scheduled start as ISO, whichever way the read typed it. */
const isoStart = (at: string | null | undefined): string | null => (at ? new Date(at).toISOString() : null);

/** The Up next turn: earliest scheduled first, untimed last (in draw order), at most `UP_NEXT_ROWS`; `only` picks first. */
function upNext<F extends { id: string; status: string; scheduled_at?: string | null }>(drawn: readonly F[], only?: DivisionSlideOptions["upNextOnly"]): F[] {
  const when = (f: F) => (f.scheduled_at ? new Date(f.scheduled_at).getTime() : Number.MAX_SAFE_INTEGER);
  return drawn
    .filter((f) => f.status === "scheduled" && (only === undefined || only({ id: f.id, scheduled_at: isoStart(f.scheduled_at) })))
    .sort((a, b) => when(a) - when(b))
    .slice(0, UP_NEXT_ROWS);
}

/** A row's scheduled start and court, where it has them. */
function whenAndWhere(f: { scheduled_at?: string | null; court_name?: string | null }): { at?: string; court?: string } {
  const at = isoStart(f.scheduled_at);
  return { ...(at === null ? {} : { at }), ...(f.court_name ? { court: f.court_name } : {}) };
}

/** One table's slide keys, before the page number. */
export const tableKey = (stageId: string, poolId: string | null) => `table:${stageId}:${poolId ?? "-"}`;

/** One table's standings slides. The columns, tie-breaks and levelness are the whole table's, so every page repeats the header;
 *  the ranks were taken over the whole table, so they run on. */
function standingsSlides(division: string, caption: string, { rows, ...table }: ReturnType<typeof standingsSlideRows>, key: string): Slide[] {
  return pagesOf(rows, STANDINGS_ROWS).map(({ items, ...page }, i) => ({ kind: "standings", key: `${key}:${i + 1}`, division, caption, ...table, rows: items, ...page }));
}

/** Each standings slide with what the qualification line says about it. `cutOf` gives a table's line (by `tableKey`) as the
 *  places above it in the whole table. The page the line falls on carries it (under its last row included); a later page
 *  carries 0, so its places do not read as through; an earlier page carries nothing. */
export function withCutLines(slides: readonly Slide[], cutOf: ReadonlyMap<string, number>): Slide[] {
  return slides.map((s) => {
    if (s.kind !== "standings") return s;
    const through = cutOf.get(s.key.slice(0, s.key.lastIndexOf(":")));
    if (through === undefined || through < 1) return s;
    const above = through - ((s.page?.n ?? 1) - 1) * STANDINGS_ROWS;
    return above > s.rows.length ? s : { ...s, cut: Math.max(0, above) };
  });
}

/** What a row and a bracket node say about their score, for both builders. Design review I-1 (audit 3.1): a double walkover
 *  credits nobody — no 0 / 0 on the TV; its tag in the score's place. */
function scoreFields(
  lookup: SlotLabelLookup,
  words: SlideWords,
  summary: unknown,
  f: { status: string; live_stale?: boolean | null; outcome?: unknown; abandon_reason?: string | null; home_entrant_id: string | null; away_entrant_id: string | null },
  statuses: Readonly<Record<string, string | undefined>>,
): { score: SlideScore | null; winner?: SlideSide; tag?: string; statusTag?: { word: string; full: string } } {
  const outcome = f.outcome ?? null;
  if (creditsNobody(outcome)) return { score: null, tag: lookup("forfeit.tag.doubleWalkover") };
  const won = (outcome as { winner?: unknown } | null)?.winner;
  const winner: SlideSide | null = typeof won !== "string" ? null : won === f.home_entrant_id ? 0 : won === f.away_entrant_id ? 1 : null;
  return {
    // #240: only a match in play AND scored within 24 hours has a live set: a stale one reads as the stopped match it is.
    score: slideScoreOf(summary, { homeId: f.home_entrant_id, awayId: f.away_entrant_id, inPlay: isLiveFixture(f), words, outcome }),
    ...(winner === null ? {} : { winner }),
    ...statusTagOf(lookup, { ...f, outcome }, statuses),
  };
}

/** Entrant id to the name a public screen prints: a team's own, a person's masked by the division's policy or their opt-out. */
export function publicEntrantNames(data: Pick<PublicSlideInput, "division" | "entrants">): Record<string, string> {
  return Object.fromEntries(
    data.entrants.map((e) => [
      e.id,
      e.kind === "team"
        ? e.display_name
        : resolvePersonDisplayName(
            e.display_name,
            e.opted_out ? { public_name: false } : null,
            data.division.player_name_display ?? null,
            data.division.youth ?? false,
          ),
    ]),
  );
}

export async function buildPublicDivisionSlides(data: PublicSlideInput): Promise<Slide[]> {
  const orgLocale = toLocale(data.orgLocale);
  const lookup: SlotLabelLookup = (k, v) => msgFor(orgLocale, k, v);
  // N1c c3 — a side still waiting on a match reads its feeder's ROUND ("Winner
  // of Semi-finals, match 1") through the one public round namer the hub, the
  // match centre and the division page use, never the organiser board's
  // "Winner of R1·2". Its phrases live in the PUBLIC dictionary, loaded here
  // from the same `orgLocale` as `lookup`, so the two cannot disagree.
  const publicDict = await getDictionary(orgLocale, "public");
  const namer = publicRoundNamer({
    ui: lookup,
    dict: publicDict,
    fixtures: data.fixtures,
    stageKind: (stageId) => data.stages.find((s) => s.id === stageId)?.kind,
  });
  // RS008 review fix #2 — this "pure public twin" of buildDivisionSlides had
  // NO masking at all, not even by youth: the anonymous kiosk (/present)
  // could show an opted-out (or underage) person's full name where the
  // AUTHED noticeboard already masked it. Same resolver, same "team never
  // takes the consent axis" bypass; the caller (public-site/data.ts) already
  // masks display_name at the source too (belt and suspenders — see
  // PublicSlideInput's own doc comments), so this is correct even for a
  // caller that predates `kind`/`opted_out`/`youth`/`player_name_display`
  // and passes none of them (every field defaults to "never mask").
  // W3 T15 review I4: a DISQUALIFIED entrant's cascade walkover expands as a plain one on the screen, never "withdrew".
  const statuses: Record<string, string | undefined> = Object.fromEntries(data.entrants.map((e) => [e.id, e.status]));
  const names = publicEntrantNames(data);
  const stageById = new Map(data.stages.map((s) => [s.id, s]));
  const poolNamed = poolNaming(data.pools);
  const slides: Slide[] = [];
  const sportModule = divisionModule(data.division);

  for (const snap of data.standings) {
    const stage = stageById.get(snap.stage_id);
    if (!stage || snap.rows.length === 0) continue;
    // ST-G7 (W4 app A Task 23): a bracket stage is drawn as its bracket slide below, never as a table. Its standings
    // snapshot is the placement table it writes when it completes (rank only, every count zero), which read here as an
    // all-zero "table" beside the bracket.
    if (!drawsTable(stage.kind)) continue;
    const table = standingsSlideRows(snap.rows, stageShape(sportModule, stage.table_rules, stage.kind), names, (key) => t(publicDict, key), {
      kind: stage.kind,
      ...(stage.status !== undefined ? { status: stage.status } : {}),
      statuses,
    });
    // From the pool's KEY in the org's locale, never its stored English
    // name (`lib/pool-label.ts`).
    slides.push(...standingsSlides(data.division.name, poolCaption(publicDict, stage.name, snap.pool_id, poolNamed), table, tableKey(snap.stage_id, snap.pool_id)));
  }

  // The BRACKET slide owns its own "to be decided" word (`bracket.tbd`, a
  // different string from the namer's `schedule.tbd` in es/fr/nl), so it
  // cannot take a pre-resolved `seat()` string. It resolves the seat's LABEL
  // first — stored, else the feed edge — and falls back only when there is
  // genuinely none. Written this way because the obvious shape,
  // `f.home_slot_label ? namer.seat(...) : tbd`, short-circuits on exactly the
  // seat this exists for: a `timing: "setup"` bracket leaves a sibling-fed
  // seat's stored label NULL, so the namer was never reached and the kiosk
  // kept printing "TBD".
  // R116-1: an empty seat a walkover was won over (ruling 116's withdrawn winner) names her, never its bye label.
  const standIn = (f: PublicSlideInput["fixtures"][number], which: "home" | "away"): string | null => {
    const id = unseatedForfeitLoser({ ...f, outcome: f.outcome ?? null }, which);
    return id === null ? null : (names[id] ?? resolveSlotLabel(null, lookup, "schedule.tbd"));
  };
  const bracketSeat = (f: PublicSlideInput["fixtures"][number], which: "home" | "away"): string => {
    const named = standIn(f, which);
    if (named !== null) return named;
    const stored = (which === "home" ? f.home_slot_label : f.away_slot_label) ?? null;
    const label = namer.seatLabelOf(f.id, which, stored);
    // N-1 (rulings 116/117): a settled bye's empty seat with no label reads the bye's word, never "to be decided".
    return label === null
      ? resolveSlotLabel(null, lookup, bracketSeatFallbackKey({ ...f, outcome: f.outcome ?? null }, which))
      : namer.seat(f.id, which, label);
  };

  const words = slideWords(publicDict, lookup);
  const publicScoreOf = (f: PublicSlideInput["fixtures"][number]) => scoreFields(lookup, words, f.summary, f, statuses);
  const item = (f: PublicSlideInput["fixtures"][number]): FixtureSlideItem => ({
    home: f.home_entrant_id
      ? (names[f.home_entrant_id] ?? resolveSlotLabel(null, lookup, "schedule.tbd"))
      // `seat`, not `slot` — a setup bracket's sibling-fed seat has no stored
      // label, so the kiosk showed "TBD" on a match with a known feeder.
      : (standIn(f, "home") ?? namer.seat(f.id, "home", f.home_slot_label ?? null)),
    away: f.away_entrant_id
      ? (names[f.away_entrant_id] ?? resolveSlotLabel(null, lookup, "schedule.tbd"))
      : (standIn(f, "away") ?? namer.seat(f.id, "away", f.away_slot_label ?? null)),
    homeLogo: null,
    awayLogo: null,
    ...publicScoreOf(f),
    ...whenAndWhere(f),
    ...(isIfNeededReset(f) ? { ifNeeded: true as const } : {}),
    ...(isStaleFixture(f) ? { notFinished: true as const } : {}),
    status: f.status,
    round: f.round_no,
    // N1d d4 — the row's round as the hub's rail names it, never the board's
    // "R{round}" code over the raw round_no (a losers' round 1 read "R3").
    roundName: namer.roundLabel(f.id) ?? "",
  });
  const ordered = matchesInDrawOrder(data.stages, data.fixtures);
  const results = latestResults(ordered, data.finishedAt ?? new Map()).map(item);
  const upcoming = upNext(ordered).map(item);
  slides.push(...listSlides(data.division.name, "results", lookup("slideshow.slide.latestResults"), results));
  slides.push(...listSlides(data.division.name, "upnext", lookup("slideshow.slide.comingUp"), upcoming));

  for (const stage of data.stages.filter((s) => BRACKET_SLIDE_KINDS.has(s.kind))) {
    const stageFixtures = data.fixtures.filter((f) => f.stage_id === stage.id);
    const refs = stageFixtures.map((f) => ({ id: f.id, round_no: f.round_no, seq_in_round: f.seq_in_round }));
    if (stageFixtures.length > 0 && bracketSlideLaysOut(stage.kind, refs)) {
      slides.push({
        kind: "bracket",
        key: `bracket:${stage.id}`,
        division: data.division.name,
        title: stage.name,
        stageKind: stage.kind as "knockout" | "double_elim" | "stepladder" | "page_playoff",
        // P6 fix round 1, finding #2: home/away are fully resolved HERE, in
        // the org's locale (never left null for an unfilled slot with a real
        // label). The client <Slideshow> falls back to its own `labels.tbd`,
        // which the present page resolves in that same locale (R10e u1), only
        // on an entrant-name miss.
        //
        // N1c c3: a labelled side goes through the round namer; a side with NO
        // label keeps the bracket's own "to be decided" (`bracket.tbd`), which
        // differs from the namer's `schedule.tbd` in es/fr/nl — the same split
        // the public Bracket component makes (R10d n4).
        fixtures: stageFixtures.map((f) => ({
          id: f.id, round_no: f.round_no, seq_in_round: f.seq_in_round,
          home: f.home_entrant_id ? (names[f.home_entrant_id] ?? null) : bracketSeat(f, "home"),
          away: f.away_entrant_id ? (names[f.away_entrant_id] ?? null) : bracketSeat(f, "away"),
          home_slot_label: f.home_slot_label ?? null,
          away_slot_label: f.away_slot_label ?? null,
          ...shortSidesOf(namer, f, (which) => standIn(f, which) !== null),
          ...publicScoreOf(f),
          status: f.status,
          ...(isStaleFixture(f) ? { notFinished: true as const } : {}),
          ...(isStoredVoidLine(f) ? { noMatch: true as const } : {}),
          ...resetMark(f),
        })),
      });
    }
  }

  return slides;
}
