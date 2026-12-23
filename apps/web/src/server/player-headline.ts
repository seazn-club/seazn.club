// The one number a public profile gives a sport (spec 2026-12-22 player home and public profile, Part 3 and settled item 7). It picks
// among the career's own figures (`groupCareerStatsBySport`) and counts nothing itself. Pure.
import { resolveLatestModule } from "@/server/engine-db";
import type { CareerSportStats } from "./player-stats";

/** The first of these the sport has a figure for, in this order. */
export type SportHeadline =
  /** Matches won, drawn and lost. `drawn` is null with no draw ("8-4", else "5-6-1"); `lost` is null for a sport that records wins alone. */
  | { kind: "results"; won: number; drawn: number | null; lost: number | null }
  /** Games or sets won and lost, by what the sport calls them. */
  | { kind: "games" | "sets"; won: number; lost: number }
  /** The first figure the sport declares, with its name in the reader's language ("Runs", "Goals"). */
  | { kind: "stat"; label: string; value: number }
  | { kind: "matches"; value: number };

/** What the sport's newest module says it records, by key, with the engine's own English name. */
function declaredBy(sportKey: string): ReadonlyMap<string, string> {
  try {
    const model = resolveLatestModule(sportKey).playerStats;
    return new Map([...(model?.folded?.keys ?? []), ...(model?.metrics ?? [])].map((x) => [x.key, x.label]));
  } catch {
    // A sport no longer in the registry keeps its matches, as its career card does.
    return new Map();
  }
}

export function sportHeadline(sport: Pick<CareerSportStats, "sport_key" | "matches" | "metrics">): SportHeadline {
  const declared = declaredBy(sport.sport_key);
  // A figure of nought is not in `metrics`.
  const figure = (key: string) => sport.metrics.find((x) => x.key === key)?.value ?? 0;

  const [won, drawn, lost] = [figure("wins"), figure("draws"), figure("losses")];
  if (won + drawn + lost > 0) {
    return { kind: "results", won, drawn: drawn > 0 ? drawn : null, lost: declared.has("losses") ? lost : null };
  }
  const [taken, given] = [figure("sets_won"), figure("sets_lost")];
  if (taken + given > 0) {
    // Badminton and table tennis score games under the engine's set keys; its own name for the figure says which word is right.
    return { kind: /^games\b/i.test(declared.get("sets_won") ?? "") ? "games" : "sets", won: taken, lost: given };
  }
  const first = sport.metrics[0];
  return first ? { kind: "stat", label: first.label, value: first.value } : { kind: "matches", value: sport.matches };
}
