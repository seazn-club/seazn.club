// The rules behind /me's header and tabs (spec docs/superpowers/specs/2026-12-22-player-home-and-public-profile-design.md,
// Part 1). Pure and client-safe: the page asks them on the server, the strip (me-tabs.tsx) asks `pickMeTab` in the browser.
import { lichessFlashCode } from "@/lib/lichess-link";
import { QUICK_MATCH_ACCOUNT_SECTION_ID } from "@/lib/quick-match-constants";
import { routes } from "@/lib/routes";
import type { MyPerson } from "@/server/usecases/me";

/** Every tab, in the order the strip shows them. The values are the `?tab=` address, never translated. */
export const ME_TABS = ["matches", "ladders", "stats", "teams", "settings", "officiating"] as const;
export type MeTab = (typeof ME_TABS)[number];

type PersonRecord = Pick<MyPerson, "org_id" | "lane" | "hasPhotoFeature">;

export function meTabHref(tab: MeTab): string {
  return `${routes.me()}?tab=${tab}`;
}

/** Officiating is only for someone with an accepted official record; an invite still waiting sits above the tabs instead. Ladders is only for
 *  someone who is on one (W7b PR 2). */
export function meTabsFor({ isOfficial, onLadder }: { isOfficial: boolean; onLadder: boolean }): MeTab[] {
  return ME_TABS.filter((tab) => (tab !== "officiating" || isOfficial) && (tab !== "ladders" || onLadder));
}

/** One account can hold a player record and official records in the same club (V348). An official's record counts as a
 *  player's only once it is on a roster (`hasPhotoFeature`), the same line V348 drew. */
export function isPlayerRecord(p: PersonRecord): boolean {
  return p.lane === "player" || (p.lane === "official" && p.hasPhotoFeature);
}

/** An official with no player record: their matches are the ones they officiate, none they play. */
export function onlyOfficiates(isOfficial: boolean, persons: readonly PersonRecord[]): boolean {
  return isOfficial && !persons.some(isPlayerRecord);
}

/** The tab that opens when the address names none: Ladders while something there waits for the reader (`waiting`), since not answering a
 *  challenge loses it. */
export function defaultMeTab(isOfficial: boolean, persons: readonly PersonRecord[], waiting: number): MeTab {
  if (waiting > 0) return "ladders";
  return onlyOfficiates(isOfficial, persons) ? "officiating" : "matches";
}

/** The tab on screen: the one the address names, if this account has it; else Settings on the way back from Lichess (its card
 *  is there); else Matches for `#quick-matches`, whose section is there; else the account's own first tab. */
export function pickMeTab(at: {
  tab: string | null;
  lichess: string | null;
  /** `location.hash`. The server never sees it, so there it is always "". */
  hash: string;
  available: readonly MeTab[];
  fallback: MeTab;
}): MeTab {
  const named = at.available.find((tab) => tab === at.tab);
  if (named) return named;
  if (lichessFlashCode(at.lichess) !== null) return "settings";
  if (at.hash === `#${QUICK_MATCH_ACCOUNT_SECTION_ID}`) return "matches";
  return at.fallback;
}

/** What the header counts. A club is counted once however many records the account holds there, by id: two clubs can share a
 *  name. Only clubs it plays at. */
export function meCounts(
  persons: readonly PersonRecord[],
  career: readonly { matches: number }[],
): { sports: number; matches: number; clubs: number } {
  return {
    sports: career.length,
    matches: career.reduce((sum, sport) => sum + sport.matches, 0),
    clubs: new Set(persons.filter(isPlayerRecord).map((p) => p.org_id)).size,
  };
}
