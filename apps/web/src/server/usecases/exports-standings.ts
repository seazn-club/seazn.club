import "server-only";
// The organiser's standings document, one table: the PURE half of `buildDivisionDocModel`'s "standings" case, lifted out
// so the export and its parity sweep call the same function (standings export parity, 2026-10-29).
//
// The rule is one sentence: the PDF/XLSX prints what the public table prints. So nothing here decides a column or a cell:
//   - the columns are `tableColumns` (the selection both public tables call): result columns, the sport's displayed
//     metrics a row carries, Pts, then the derived columns the stage's cascade earns (NRR, a ratio, Buchholz, SB …);
//   - every cell is `cellText` (THE cell expression of both public tables: `resultColumnText`, `formatMetric` over the
//     column's declared decimals, `derivedMetricText`), so a team with no counted result prints the public "—", not 0;
//   - every header is `columnHeader` over the public dictionary, in the org's language.
// What this file owns is only the spreadsheet's typing of a cell (`exportCell`) and the pairing of cells with headers.
import { buildStandings, type BuildOpts, type DocSection, type ExportStandingsRow } from "@seazn/engine/exports";
import { isLevelTable, rankText, type StandingsRow } from "@seazn/engine/competition";
import type { StandingsColumn, MetricSpecLike } from "@/lib/public-site";
import type { TKey } from "@/lib/i18n-runtime";
import { bracketPlaceLabels, isBracketPlacement } from "@/lib/bracket-places";
import { arrangeStandings, entrantNounOf, hasLeft, jointPlaces } from "@/lib/standings-display";
import { NAME_HEADER_KEYS, cellText, columnHeader, resultColumnsOf, tableColumns, type DisplayLayout } from "@/server/public-site/standings-view";

/** The Pts column as `standingsColumns` declares it (always present, after the metrics and before the derived columns).
 *  Held to the public selection by the parity sweep: the exported header list equals the public one. */
const POINTS: StandingsColumn = { key: "points", label: "Pts", kind: "structural" };

/**
 * A printed cell as the document holds it: a NUMBER when printing the number gives back exactly the text the public table
 * prints ("13", "-12", "2.5"), so a spreadsheet's count columns stay numeric; otherwise the text itself ("—" for a value
 * nobody recorded, "3.0" under a declared decimal, "1½" for chess half-points, "+0.412"). Never a number that would print
 * differently than the public cell does.
 */
export function exportCell(text: string): string | number {
  const n = Number(text);
  return Number.isFinite(n) && String(n) === text ? n : text;
}

export interface StandingsExportInput {
  /** The document title (`<competition> — <division>`) and its chrome: description, branding, i18n, page breaks. */
  title: string;
  common: BuildOpts;
  liveUrl?: string;
  /** THIS table's stored rows (one pool, or the whole stage). */
  rows: readonly StandingsRow[];
  /** The sport module's metric declarations, the stage's order and its layout: the public table's three inputs. */
  metricSpecs: readonly MetricSpecLike[];
  cascade: readonly string[];
  /** `tableLayoutFor`'s answer, flags included: its `draws` is what prints D before any row holds a draw (P2 #218). */
  layout: DisplayLayout;
  /** The stage's kind. A bracket kind's rows are PLACES (X-TP-3): a place two rows share is printed in the org's words ("3 (shared)", `table.sharedRank`). Absent or any
   *  other kind: the public `#` as it was. */
  stageKind?: string;
  /** The stage is complete (`stages.status = 'complete'`): a tie the lots or the seeding settled prints the real places 1, 2, 3, not "1 (shared)"
   *  (owner, 2026-12-16, amending spec D6). Absent: the stage is still being played. */
  stageComplete?: boolean;
  /** entrant_id -> that entrant's `status`, so a withdrawn or disqualified player of a Swiss stage is printed below every active player, the places behind
   *  her closed up, as the table draws her (Task 18). Absent: nobody has left. */
  entrantStatuses?: Readonly<Record<string, string>>;
  nameOf: (entrantId: string) => string;
  /** Task 17 (#122): entrant_id -> `entrants.kind`, for the name column's word (Player / Pair / Entrant). Absent: "Team", as before. */
  entrantKinds?: Readonly<Record<string, string>>;
  /** The entrant's crest URL, already resolved; absent or null: none. */
  badgeOf?: (entrantId: string) => string | null | undefined;
  /** The public dictionary's lookup, in the org's language (`t(publicDict, key)`). */
  msg: (key: TKey, vars?: Record<string, string | number>) => string;
}

/** The table's document sections (one, for the standings kind), headed as the caller likes. */
export function standingsTableSections(input: StandingsExportInput): DocSection[] {
  const { layout, msg } = input;
  const shown = tableColumns(input.metricSpecs, input.cascade, input.rows, layout);
  const results = resultColumnsOf(shown);
  const metrics = shown.filter((c) => c.kind === "metric");
  const derived = shown.filter((c) => c.kind === "derived");
  const header = (c: { key: string; label: string }) => columnHeader(c, msg).abbr;
  // W2d concern 2 (anti-goal 3, X-TB-6): a LEVEL table — nothing counted — has no places, and `#` would print seed 1 first.
  const level = isLevelTable(input.rows);
  // X-TP-3: a bracket's shared place (two semi-final losers both 3rd) is marked in words - the chip the public table wears, as text.
  const places = !level && input.stageKind !== undefined && isBracketPlacement(input.stageKind) ? bracketPlaceLabels(input.rows, input.stageKind) : null;
  // The table's own arrangement first (`arrangeStandings`, the one the web table draws): best place first, and a Swiss stage's departed last.
  const printed = arrangeStandings(input.rows, { swiss: input.stageKind === "swiss", departed: (id) => hasLeft(input.entrantStatuses?.[id]) });
  // Task 17 (#286): rows the engine left tied share a place while the stage is played, as the public table prints them ("=1"). A spreadsheet
  // reads a cell that starts with "=" as a formula, so a printed document says it in words, as a bracket's shared place does: "1 (shared)".
  // Once the stage is complete nothing is shared and the sheet prints the real places (`jointPlaces`, owner 2026-12-16).
  const joint = level ? new Map<string, number>() : jointPlaces(printed, input.stageComplete === true);
  const rows: ExportStandingsRow[] = printed
    .map((r) => {
      const badge = input.badgeOf?.(r.entrantId);
      return {
        // the public `#` (`rankText`): the level dash, else the row's place; a row the ranking pass left no place keeps
        // the builder's position
        ...(level || r.rank !== undefined
          ? {
              rank: places?.get(r.entrantId)?.shared
                ? msg("table.sharedRank", { rank: rankText(r, level) })
                : joint.has(r.entrantId)
                  ? msg("table.sharedRank", { rank: joint.get(r.entrantId)! })
                  : exportCell(rankText(r, level)),
            }
          : {}),
        name: input.nameOf(r.entrantId),
        played: r.played,
        won: r.won,
        drawn: r.drawn,
        lost: r.lost,
        results: results.map((c) => exportCell(cellText(r, c, layout))),
        // whole points are a number cell; a half-point table (chess: "1", "½", "1½") is text throughout, one type to a column
        points: layout.unit === "whole" ? exportCell(cellText(r, POINTS, layout)) : cellText(r, POINTS, layout),
        metrics: r.metrics,
        metricCells: metrics.map((c) => exportCell(cellText(r, c, layout))),
        derived: derived.map((c) => cellText(r, c, layout)),
        ...(badge ? { badgeUrl: badge } : {}),
      };
    });
  // Task 17 (#122): the name column's word, from who is competing (the entrants' kind, never the sport).
  const kinds = input.entrantKinds;
  const noun = kinds === undefined ? "team" : entrantNounOf(input.rows.flatMap((r) => (kinds[r.entrantId] === undefined ? [] : [kinds[r.entrantId]!])));
  const { sections } = buildStandings(input.title, rows, {
    ...input.common,
    i18n: {
      ...input.common.i18n,
      standingsHeaders: {
        team: msg(NAME_HEADER_KEYS[noun]),
        points: header(POINTS),
        metrics: metrics.map(header),
      },
    },
    metricColumns: metrics.map((m) => m.key),
    resultColumns: results.map(header),
    derivedColumns: derived.map(header),
    ...(input.liveUrl !== undefined ? { liveUrl: input.liveUrl } : {}),
  });
  // W7b T7 (S9): the engine's builder always closes a standings table with Pts. A ladder's is places alone, so it is cut after the name.
  if (layout.placesOnly !== true) return sections;
  const placeAndName = <T,>(cells: readonly T[]) => cells.slice(0, 2);
  return sections.map((s) => (s.table === undefined ? s : { ...s, table: { ...s.table, columns: placeAndName(s.table.columns), rows: s.table.rows.map(placeAndName) } }));
}
