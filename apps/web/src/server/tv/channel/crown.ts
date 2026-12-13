// The channel's champion. PURE, and it holds no title rule: who won is `divisionTitleRead`'s (`server/public-site/champion.ts`,
// the one derivation behind the division page's banner and the hub), and the naming is the hub Champions panel's
// (`hubDivisionTitle`: a winner nobody can name is no title at all). This only drops what the channel has no scene for.
import {
  divisionTitleRead,
  type ChampionFixture,
  type ChampionPool,
  type ChampionStage,
  type ChampionStandings,
} from "@/server/public-site/champion";
import { hubDivisionTitle } from "@/server/public-site/hub-division-title";

export type DivisionCrown = { kind: "champion"; name: string } | { kind: "joint"; names: [string, string] };

/** Who the division's deciding stage crowned, or null: undecided, a vacant title, or groups with no single winner. */
export function divisionCrown(
  stages: readonly ChampionStage[],
  fixtures: readonly ChampionFixture[],
  standings: readonly ChampionStandings[],
  pools: readonly ChampionPool[],
  nameOf: (entrantId: string) => string | undefined,
): DivisionCrown | null {
  const title = hubDivisionTitle({ read: divisionTitleRead(stages, fixtures, standings, pools), nameOf, finalOf: () => undefined });
  if (title === null || title.kind === "vacant") return null;
  return title.kind === "joint" ? { kind: "joint", names: [title.names[0], title.names[1]] } : { kind: "champion", name: title.name };
}
