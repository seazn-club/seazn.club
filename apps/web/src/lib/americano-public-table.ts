// W7a T15 round 2 (re-review N2, TEAM header): what the PUBLIC standings table adds for an americano or mexicano stage, read by both
// public tables - the division page's / embed's `StandingsTable` and the hub's `buildTableView` - so the two cannot word it differently.
//
// The stored table's Pts is the panel's total: counted points plus the credit for rounds sat out (L4a). Without the panel's three
// explanations a spectator read "Pts 112.5" beside "For 90" with nothing to say why. So, with the panel's own semantics:
//   - the credit mark beside the name ("incl. 22.5 avg", its title the full sentence), one decimal, only when a credit was earned;
//   - a Byes column (rounds sat out; credits are never shown as byes);
//   - the ranking line under the table (points, then point difference, then matches won; a shared place shown as 2=);
//   - a shared place printed "2=", as the panel prints it and the line says;
//   - the name column headed "Player": every row of an americano table is one player.
// The copy is the panel's (ui.json `americano.*`), held in the public dictionary under `table.americano.*` / `table.player` because the
// public pages load only that one; `americano-public-table.test.ts` pins each locale's copy equal to the panel's.
import type { StandingsRow } from "@seazn/engine/competition";
import type { TKey } from "@/lib/i18n-runtime";
import type { RowMarkerT } from "@/server/public-site/competition-hub-schema";
import { AMERICANO_BYES_METRIC, AMERICANO_CREDIT_METRIC } from "./americano-standings";
import { PAIR_ROUND_KIND } from "./stage-decider-off";

type Msg = (key: TKey, vars?: Record<string, string | number>) => string;

/** An americano or mexicano stage's table: one row per player. */
export const isPlayerTable = (stageKind: string | null | undefined): boolean => stageKind === PAIR_ROUND_KIND;

/** The panel's number format for a credit: one decimal. */
export const oneDecimal = (n: number): string => n.toFixed(1);

const metric = (row: Pick<StandingsRow, "metrics">, key: string): number => {
  const v = (row.metrics as Record<string, unknown> | undefined)?.[key];
  return typeof v === "number" && Number.isFinite(v) ? v : 0;
};

/** Rounds the player sat out (the panel's Byes). */
export const byesOf = (row: Pick<StandingsRow, "metrics">): number => metric(row, AMERICANO_BYES_METRIC);

/** The credit included in the row's points, or null when none was earned (no mark). */
export const creditOf = (row: Pick<StandingsRow, "metrics">): number | null => {
  const c = metric(row, AMERICANO_CREDIT_METRIC);
  return c > 0 ? c : null;
};

/** The credit mark beside the name, as the panel words it; null when the row earned no credit. */
export function creditMarker(row: Pick<StandingsRow, "metrics">, msg: Msg): RowMarkerT | null {
  const credit = creditOf(row);
  if (credit === null) return null;
  const vars = { points: oneDecimal(credit) }; // not `credit`: the player-copy word sweep reads a {credit} placeholder as the word
  return { kind: "credit", text: msg("table.americano.credit", vars), title: msg("table.americano.creditTitle", vars) };
}

/** Is this row's place shared with another row (printed "2=")? A level table prints no place at all. */
export function isSharedPlace(row: Pick<StandingsRow, "rank">, rows: readonly Pick<StandingsRow, "rank">[]): boolean {
  if (row.rank === undefined) return false;
  return rows.filter((r) => r.rank === row.rank).length > 1;
}

