// lib/billing-plan-rows.ts — the figure rows of the billing page's Community-vs-Pro comparison, built from `plan_entitlements`.
//
// The panel (Settings → Billing → "Upgrade to Pro") used to TYPE its caps into the dictionary ("3 active competitions", "256 entrants per
// division"), so every re-figuring of the plans left a false sentence behind and nothing failed. A row is now a dictionary key plus the
// figures it carries; the page fills the placeholders from the rows the resolver enforces (`loadPricingMatrix`), the same source the
// pricing cards read.
//
// ONE MEANING PER STATE (ruling F2-2). A cell is a number, a stored NULL (the plan sets no cap), or MISSING (no row: a data fault).
// Entrants NULL is the format's maximum, never "unlimited" (as on the pricing cards), and has its own sentence; a missing or unusable
// figure prints as a dash IN ITS PLACE, so the figures beside it keep their sentence. A row is dropped (null) only when nothing it
// quotes can be read, or when it carries a stored NULL it cannot say (a divisions cap of NULL is "unlimited", which no sentence here
// states: a dash would be a second meaning for it). The Pro sentence's "unlimited competitions" is typed, so it is built only for a
// stored NULL; a capped row gets the sentence that quotes the cap. This page also hosts payment recovery and must never throw over a
// sentence about a limit.
//
// Pure: no DB, no React, no i18n.
import type { MessageKey } from "@/lib/messages";
import type { MatrixData } from "@/lib/pricing-matrix";

/** What an unreadable figure prints as: the same dash the comparison tables use for a missing row. */
const DASH = "—";

/** A dictionary key and the figures its placeholders take (a number, or the dash for a figure that could not be read). */
export interface PlanRow {
  key: MessageKey;
  vars: Record<string, number | string>;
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

/** The figure a placeholder takes: the cap when it is one, the dash otherwise (missing, zero, fractional, negative). */
function figure(n: number | null | undefined): number | string {
  return isCap(n) ? n : DASH;
}

export function communityPlanRows(matrix: MatrixData): { f1: PlanRow | null; f2: PlanRow | null; f3: PlanRow | null } {
  const competitions = capOf(matrix, "competitions.max_active", "community");
  const divisions = capOf(matrix, "divisions.per_competition.max", "community");
  const entrants = capOf(matrix, "entrants.per_division.max", "community");
  const dashboards = capOf(matrix, "dashboard.public.max", "community");
  // f2 quotes two figures. The entrants cell has three readings (a cap, the format's maximum for a stored NULL, a dash), and a missing
  // divisions cell is a dash; the row goes only when neither figure says anything, or when divisions holds a NULL the sentence cannot say.
  const f2: PlanRow | null =
    divisions === null || (!isCap(divisions) && !isCap(entrants) && entrants !== null)
      ? null
      : entrants === null
        ? { key: "billing.community.f2.formatMax", vars: { divisions: figure(divisions) } }
        : { key: "billing.community.f2", vars: { divisions: figure(divisions), entrants: figure(entrants) } };
  return {
    f1: isCap(competitions) ? { key: "billing.community.f1", vars: { competitions } } : null,
    f2,
    f3: isCap(dashboards) ? { key: "billing.community.f3", vars: { dashboards } } : null,
  };
}

export function proPlanRows(matrix: MatrixData): { f1: PlanRow | null; f2: PlanRow } {
  const competitions = capOf(matrix, "competitions.max_active", "pro");
  const divisions = capOf(matrix, "divisions.per_competition.max", "pro");
  const entrants = capOf(matrix, "entrants.per_division.max", "pro");
  // f1: "Unlimited competitions" is typed in the sentence, so it is built only for the stored NULL it describes; a capped competitions row
  // keeps its divisions figure under the sentence that quotes the cap, and an unreadable one is a dash. Dropped when neither figure says
  // anything, or when divisions holds a NULL ("unlimited") the sentence cannot say.
  const f1: PlanRow | null =
    divisions === null || (!isCap(divisions) && !isCap(competitions) && competitions !== null)
      ? null
      : competitions === null
        ? { key: "billing.pro.f1", vars: { divisions: figure(divisions) } }
        : { key: "billing.pro.f1.capped", vars: { competitions: figure(competitions), divisions: figure(divisions) } };
  return {
    f1,
    // Always a row: the entrants figure is the one with a three-way reading, so a missing row says so (a dash) rather than vanish.
    f2:
      entrants === null
        ? { key: "billing.pro.f2.formatMax", vars: {} }
        : { key: "billing.pro.f2", vars: { entrants: figure(entrants) } },
  };
}
