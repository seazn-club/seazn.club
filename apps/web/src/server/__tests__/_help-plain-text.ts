// The plain-text pass the leak sweeps and a few help tests read a page through: switches and plan tokens resolved (with the matrix when
// one is given), then code blocks, pictures, link targets and Markdown marks taken out. It was `helpPlainText` in server/help-content.ts
// until the search index stopped using it (it reads the headings and the title now): nothing in production called it, so it moved here,
// to the only place that does.
import type { MatrixData } from "@/lib/pricing-matrix";
import { resolveHelpSwitches } from "@/server/help-switches";
import { resolveHelpTokens, resolveOnlineTokens } from "@/server/help-tokens";

/** Synchronous: plan tokens resolve only when the loaded matrix is passed, otherwise they stay as written. */
export function helpPlainText(markdown: string, matrix?: MatrixData): string {
  return resolveOnlineTokens(matrix ? resolveHelpTokens(markdown, matrix) : resolveHelpSwitches(markdown, undefined), matrix)
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[#>*_`|-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
