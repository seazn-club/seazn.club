// lib/billing-plan-rows.ts — the figure rows of the billing page's Community-vs-Pro comparison, built from `plan_entitlements`.
//
// The panel (Settings → Billing → "Upgrade to Pro") used to TYPE its caps into the dictionary ("3 active competitions", "256 entrants per
// division"), so every re-figuring of the plans left a false sentence behind and nothing failed. A row is now a dictionary key plus the
// figures it carries; the page fills the placeholders from the rows the resolver enforces (`loadPricingMatrix`), the same source the
// pricing cards read.
//
// FAIL SOFT, never wrong. A row whose cells are not the shape its sentence describes is NOT built (null) and the page draws nothing for
// it: the Pro sentence says "unlimited" about competitions, so it is built only while that cell is NULL; the Community sentence quotes
// a division and an entrant count, so it needs both finite. A missing row is unreadable, which is not the same as NULL (NULL is a
// stored "no cap"). This page also hosts payment recovery and must never throw over a sentence about a limit.
//
// Pure: no DB, no React, no i18n. Entrants NULL is the format's maximum (as on the pricing cards), never "unlimited".
import type { MatrixData } from "@/lib/pricing-matrix";

/** A dictionary key and the figures its placeholders take. */
export interface PlanRow {
  key: string;
  vars: Record<string, number>;
}

/** The stored cap: a number, NULL (stored "no cap"), or undefined (no row at all, which is unreadable). */
function capOf(matrix: MatrixData, feature: string, plan: string): number | null | undefined {
  const cell = matrix[feature]?.[plan];
  return cell === undefined ? undefined : cell.int_value;
}

/** A usable cap: a whole number above zero. */
function isCap(n: number | null | undefined): n is number {
  return typeof n === "number" && Number.isInteger(n) && n > 0;
}

export function communityPlanRows(matrix: MatrixData): { f1: PlanRow | null; f2: PlanRow | null; f3: PlanRow | null } {
  const competitions = capOf(matrix, "competitions.max_active", "community");
  const divisions = capOf(matrix, "divisions.per_competition.max", "community");
  const entrants = capOf(matrix, "entrants.per_division.max", "community");
  const dashboards = capOf(matrix, "dashboard.public.max", "community");
  return {
    f1: isCap(competitions) ? { key: "billing.community.f1", vars: { competitions } } : null,
    f2: isCap(divisions) && isCap(entrants) ? { key: "billing.community.f2", vars: { divisions, entrants } } : null,
    f3: isCap(dashboards) ? { key: "billing.community.f3", vars: { dashboards } } : null,
  };
}

export function proPlanRows(matrix: MatrixData): { f1: PlanRow | null; f2: PlanRow | null } {
  const competitions = capOf(matrix, "competitions.max_active", "pro");
  const divisions = capOf(matrix, "divisions.per_competition.max", "pro");
  const entrants = capOf(matrix, "entrants.per_division.max", "pro");
  return {
    // "Unlimited competitions" is typed in the sentence, so it is built only for the row it describes: a stored NULL.
    f1: competitions === null && isCap(divisions) ? { key: "billing.pro.f1", vars: { divisions } } : null,
    f2: entrants === null ? { key: "billing.pro.f2.formatMax", vars: {} } : isCap(entrants) ? { key: "billing.pro.f2", vars: { entrants } } : null,
  };
}
