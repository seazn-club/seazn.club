import "server-only";
// What each division has to show on the hall TV channel: its slides (the two slide builders'), the qualification line on its
// tables, its champion, and whether and when it starts. No ranking, points or title rule lives here: the cut is
// `divisionQualification`'s over `stage_qualification_meta`, the champion `./crown`'s.
import { isLevelTable, type StandingsRow } from "@seazn/engine/competition";
import { sql } from "@/lib/db";
import { arrangeStandings, cutIndexAfterArranging, hasLeft } from "@/lib/standings-display";
import { getDictionary } from "@/lib/i18n";
import type { Locale } from "@/lib/i18n-constants";
import { stageFeedsOf, type ChampionFixture } from "@/server/public-site/champion";
import type { getPublicDivision } from "@/server/public-site/data";
import { divisionQualification, qualificationFixtures, type QualStage } from "@/server/public-site/division-qualification";
import {
  RESULT_STATUSES,
  buildPublicDivisionSlides,
  divisionModule,
  isBye,
  publicEntrantNames,
  readDivisionBoard,
  tableKey,
  withCutLines,
  type BoardScope,
  type ByeColumns,
  type DivisionSlideOptions,
  type Slide,
} from "@/server/slideshow-data";
import { listStageQualificationMeta } from "@/server/usecases/stage-qualification";
import { divisionCrown, type DivisionCrown } from "./crown";

export interface DivisionDeck {
  divisionId: string;
  divisionName: string;
  sportKey: string;
  timeZone: string;
  /** Its status says so, or a match of it (never a bye) is in play or finished. */
  started: boolean;
  /** The earliest scheduled start of any match not called off (ISO). */
  firstStartsAt: string | null;
  slides: Slide[];
  crown: DivisionCrown | null;
}

export type PublicDivisionData = NonNullable<Awaited<ReturnType<typeof getPublicDivision>>>;

/** Fixture id to finish time (`fixtures.finished_at`, stamped by the database), for ids a read has already answered with: the
 *  public fixtures view carries no finish time. An id with none is absent. */
export async function finishTimesOf(fixtureIds: readonly string[]): Promise<Map<string, Date>> {
  if (fixtureIds.length === 0) return new Map();
  const rows = await sql<{ id: string; finished_at: Date }[]>`
    select id, finished_at from fixtures where id = any(${[...fixtureIds]}::uuid[]) and finished_at is not null`;
  return new Map(rows.map((r) => [r.id, r.finished_at]));
}

/** The places above a table's qualification line, or null where the public table draws none: no view, a level table (nobody is
 *  through on a table nobody has played), or a line under the last row (`components/public-site/standings-table.tsx`). `drawn`: the slide
 *  draws a Swiss stage's departed last (`arrangeStandings`, as the web table does), so the line follows its ROW there
 *  (`cutIndexAfterArranging`) and the places above it are counted in the drawn order, not the stored one. */
export function cutLineOf(
  view: { table: { cutIndex: number } } | null,
  rows: readonly StandingsRow[],
  drawn?: { stageKind: string; statuses: Readonly<Record<string, string | undefined>> },
): number | null {
  if (view === null || isLevelTable(rows)) return null;
  const cutIndex =
    drawn === undefined
      ? view.table.cutIndex
      : cutIndexAfterArranging(
          view.table.cutIndex,
          [...rows].sort((a, b) => (a.rank ?? Number.MAX_SAFE_INTEGER) - (b.rank ?? Number.MAX_SAFE_INTEGER)),
          arrangeStandings(rows, { swiss: drawn.stageKind === "swiss", departed: (id) => hasLeft(drawn.statuses[id]) }),
        );
  return cutIndex < rows.length ? cutIndex : null;
}

function withQualificationCuts(
  slides: readonly Slide[],
  qualificationFor: ReturnType<typeof divisionQualification>,
  tables: readonly { stage: QualStage; poolId: string | null; rows: readonly StandingsRow[] }[],
  statuses: Readonly<Record<string, string | undefined>>,
): Slide[] {
  const cuts = new Map<string, number>();
  for (const { stage, poolId, rows } of tables) {
    const above = cutLineOf(qualificationFor(stage, { pool_id: poolId, rows }), rows, { stageKind: stage.kind, statuses });
    if (above !== null) cuts.set(tableKey(stage.id, poolId), above);
  }
  return withCutLines(slides, cuts);
}

/** A match that has been played, or is being played: one held level for the organiser's decision was played too. A match idle for 24
 *  hours (#240) is still `in_play` on its row and still counts: it was started, so its division has started; it is only not LIVE,
 *  which the channel's live list and the slides decide (`liveCourtMatches`, `isStaleFixture`). */
const hasBeenPlayed = (status: string): boolean => status === "in_play" || status === "needs_decision" || RESULT_STATUSES.has(status);

function startOf(divisionStatus: string, fixtures: readonly (ByeColumns & { scheduled_at?: string | null })[]): Pick<DivisionDeck, "started" | "firstStartsAt"> {
  const times = fixtures.flatMap((f) => (f.status !== "cancelled" && f.scheduled_at ? [new Date(f.scheduled_at).getTime()] : []));
  return {
    started: divisionStatus === "active" || divisionStatus === "completed" || fixtures.some((f) => !isBye(f) && hasBeenPlayed(f.status)),
    firstStartsAt: times.length === 0 ? null : new Date(Math.min(...times)).toISOString(),
  };
}

/** A division's deck for the organiser's own screens (signed in, or a TV link): names masked as the board masks them. */
export async function organiserDeck(
  scope: BoardScope,
  division: { id: string; name: string; sport_key: string; status: string },
  opts: DivisionSlideOptions & { timeZone: string },
): Promise<DivisionDeck> {
  const board = await readDivisionBoard(scope, division.id, division.name, opts);
  const stageIds = board.stages.map((s) => s.id);
  const meta = await listStageQualificationMeta(scope, stageIds);
  const qualificationFor = divisionQualification({
    module_: board.module_,
    division: { config: board.config },
    dict: board.dict,
    locale: board.locale,
    fixtures: await qualificationFixtures(board.fixtures, board.module_, [...meta.values()]),
    entrantStatuses: board.statuses,
    entrantNames: board.names,
  });
  const tables = board.tables.map(({ stageId, poolId, rows }) => {
    const stage = board.stages.find((s) => s.id === stageId)!;
    return { stage: { id: stage.id, kind: stage.kind, status: stage.status, ...meta.get(stage.id) } as QualStage, poolId, rows };
  });

  const feeds = stageFeedsOf(board.stages);
  return {
    divisionId: division.id,
    divisionName: division.name,
    sportKey: division.sport_key,
    timeZone: opts.timeZone,
    ...startOf(division.status, board.fixtures),
    slides: withQualificationCuts(board.slides, qualificationFor, tables, board.statuses),
    crown: divisionCrown(
      board.stages.map((s) => ({ id: s.id, seq: s.seq, kind: s.kind, status: s.status, feeds_from: feeds.get(s.id) })),
      board.fixtures.map((f) => ({ ...f, outcome: f.outcome as ChampionFixture["outcome"] })),
      // The champion is read off the very tables the board draws.
      board.tables.map((t) => ({ stage_id: t.stageId, pool_id: t.poolId, rows: t.rows })),
      board.pools,
      (id) => board.names[id],
    ),
  };
}

/** A division's deck from the public read: visibility, consent and redaction are that read's. */
export async function publicDeck(
  data: PublicDivisionData,
  opts: { locale: Locale; finishedAt: ReadonlyMap<string, Date> },
): Promise<DivisionDeck> {
  const slides = await buildPublicDivisionSlides({ ...data, orgLocale: opts.locale, finishedAt: opts.finishedAt });
  const module_ = divisionModule(data.division);
  const names = publicEntrantNames(data);
  const qualificationFor = divisionQualification({
    module_,
    division: data.division,
    dict: await getDictionary(opts.locale, "public"),
    locale: opts.locale,
    fixtures: await qualificationFixtures(data.fixtures, module_, data.stages),
    entrantStatuses: Object.fromEntries(data.entrants.map((e) => [e.id, e.status])),
    entrantNames: names,
  });
  const tables = data.standings.flatMap((snap) => {
    const stage = data.stages.find((s) => s.id === snap.stage_id);
    return stage ? [{ stage, poolId: snap.pool_id, rows: snap.rows }] : [];
  });
  return {
    divisionId: data.division.id,
    divisionName: data.division.name,
    sportKey: data.division.sport_key,
    timeZone: data.tz,
    ...startOf(data.division.status, data.fixtures),
    slides: withQualificationCuts(slides, qualificationFor, tables, Object.fromEntries(data.entrants.map((e) => [e.id, e.status]))),
    crown: divisionCrown(data.stages, data.fixtures, data.standings, data.pools, (id) => names[id]),
  };
}
