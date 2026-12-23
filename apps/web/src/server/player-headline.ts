// The one number a public profile gives a sport (spec 2026-12-22 player home and public profile, Part 3 and settled item 7). It picks
// among the career's own figures (`groupCareerStatsBySport`) and counts nothing itself. Pure.
//
// A figure is not credited for every match counted: a team's result is no player's own, and a game entered as a score (21-10, not who
// won it) credits nobody. "11 won, 0 lost" above a loss in the list would be untrue, so figures of winning and losing that do not add
// up to every match give way to the matches played.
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

export interface HeadlineSport extends Pick<CareerSportStats, "sport_key" | "matches" | "metrics"> {
  /** The games or sets of those matches, both sides', by the matches' own scores; asked only where the player has some won or lost. */
  unitsPlayed: number;
}

export function sportHeadline(sport: HeadlineSport): SportHeadline {
  const played: SportHeadline = { kind: "matches", value: sport.matches };
  const declared = declaredBy(sport.sport_key);
  // A figure of nought is not in `metrics`.
  const figure = (key: string) => sport.metrics.find((x) => x.key === key)?.value ?? 0;

  const [won, drawn, lost] = [figure("wins"), figure("draws"), figure("losses")];
  if (won + drawn + lost > 0) {
    // Wins alone say nothing of the rest, so there is nothing for them to leave out.
    if (!declared.has("losses")) return { kind: "results", won, drawn: null, lost: null };
    return won + drawn + lost === sport.matches ? { kind: "results", won, drawn: drawn > 0 ? drawn : null, lost } : played;
  }
  const [taken, given] = [figure("sets_won"), figure("sets_lost")];
  if (taken + given > 0) {
    if (taken + given !== sport.unitsPlayed) return played;
    // Badminton and table tennis score games under the engine's set keys; its own name for the figure says which word is right.
    return { kind: /^games\b/i.test(declared.get("sets_won") ?? "") ? "games" : "sets", won: taken, lost: given };
  }
  const first = sport.metrics[0];
  return first ? { kind: "stat", label: first.label, value: first.value } : played;
}
