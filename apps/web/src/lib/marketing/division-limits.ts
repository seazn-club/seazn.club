// How many teams or players one division holds on each plan, read from the plan table when a page renders, so a page that says it never types
// a number. part4-ticket.ts reads the same rows for the /for pages' ticket.
import { onSale } from "@/lib/on-sale";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";

const ENTRANTS_KEY = "entrants.per_division.max";

export interface DivisionLimits {
  free: number;
  pro: number;
  /** The Event Pass's, or null while it is not on sale or states no number. */
  pass: number | null;
}

/** Null when the free or the Pro number cannot be read (no database at build, or a plan with no limit): the page then says it in words. */
export async function loadDivisionLimits(): Promise<DivisionLimits | null> {
  const matrix = await loadPricingMatrix().catch(() => ({}) as Awaited<ReturnType<typeof loadPricingMatrix>>);
  const limit = (plan: string): number | null => {
    const v = matrix[ENTRANTS_KEY]?.[plan]?.int_value;
    return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
  };
  const free = limit("community");
  const pro = limit("pro");
  if (free === null || pro === null) return null;
  return { free, pro, pass: onSale("event_pass") ? limit("event_pass") : null };
}
