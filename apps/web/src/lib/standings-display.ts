// What a standings table SHOWS, as opposed to what it STORES (Task 17 and 18 of the schedule-and-standings batch).
//
// Everything here is display. The stored rows - their ranks, their tie notes, their order - are the engine's, and they are what the
// Swiss pairing, the stage's seeding cut and the qualification line read. These helpers take those rows and hand back a NEW list or
// map; they never write to what they are given, and nothing they return flows back into a write. The table builders
// (`components/public-site/standings-table.tsx` and `server/public-site/standings-view.ts`'s `buildTableView`) are the only callers
// that matter, so the organiser's table, the public one, the embed and the hub cannot print a place or a tie differently.
//
// Pure and import-light on purpose: client-safe, no `server-only`, no database. The matrix's browser driver
// (`node --experimental-strip-types`) draws the API's rows through `arrangeStandings` and `jointPlaces` to know what the page
// shows, so an import here names its `.ts` file (the scripts' nodenext typecheck asks it of type imports too) and never goes
// through `@/`.
import type { StandingsRow } from "@seazn/engine/competition";
import { DEPARTED_STATUS_KEYS } from "./departed-status-keys.ts";
import type { DictionaryKey } from "./i18n-keys.ts";
import type { HubTabId } from "./matches-hub.ts";
import { departedRankedLast } from "./table-withdrawal.ts";

// ---------------------------------------------------------------- the entrant noun (#122)

/** The word a table or a tab uses for who is competing. `entrant` is the honest word for a mix. */
export type EntrantNoun = "team" | "player" | "pair" | "entrant";

/**
 * The noun for a field, from its entrants' KIND (`entrants.kind`: team / individual / pair), never from the sport: a chess
 * division is a division of individuals because its entrants are, and a padel division of pairs for the same reason. An empty field
 * is "team" - the word every table has always carried before anyone is listed.
 */
export function entrantNounOf(kinds: Iterable<string>): EntrantNoun {
  const seen = new Set<Exclude<EntrantNoun, "entrant">>();
  for (const kind of kinds) seen.add(kind === "individual" ? "player" : kind === "pair" ? "pair" : "team");
  if (seen.size === 0) return "team";
  return seen.size === 1 ? [...seen][0]! : "entrant";
}

/**
 * The dictionary key of a hub tab's label. Every tab but one is the same word whatever the competition holds; the `teams` tab lists
 * WHO IS COMPETING, so it reads Players for a field of individuals, Pairs for pairs, Teams for teams and Entrants for a mix - from
 * the entrants' kind (`entrants.kind`, on each team card), never the sport. The tab's id stays `teams`: it is the deep link
 * (`?tab=teams`) and the document's `tabs` list, neither of which may move. (Not in `lib/matches-hub.ts`, which a test loads in bare
 * Node and so cannot import a sibling.)
 */
export function hubTabLabelKey(id: HubTabId, teamKinds: Iterable<string>): `landing.tab.${HubTabId | "players" | "pairs" | "entrants"}` {
  if (id !== "teams") return `landing.tab.${id}`;
  const noun = entrantNounOf(teamKinds);
  return noun === "player" ? "landing.tab.players" : noun === "pair" ? "landing.tab.pairs" : noun === "entrant" ? "landing.tab.entrants" : "landing.tab.teams";
}

/**
 * The words of a "find a player" box, by the same noun (`entrantNounOf`) the table's name column and the hub's tab use: the hub's
 * placeholder, the paged Schedule's label, and the line under a search that found nobody. A field of players is not searched for
 * a team. Two of the paged Schedule's lines ("Every match for {team}", "{team} has no matches yet") carry a name and no noun, so
 * they have no variant.
 */
export const FIND_ENTRANT_KEYS = {
  team: "matchesHub.findTeam",
  player: "matchesHub.findPlayer",
  pair: "matchesHub.findPair",
  entrant: "matchesHub.findEntrant",
} as const satisfies Record<EntrantNoun, DictionaryKey>;
export const SEARCH_LABEL_KEYS = {
  team: "paging.search.label",
  player: "paging.search.labelPlayer",
  pair: "paging.search.labelPair",
  entrant: "paging.search.labelEntrant",
} as const satisfies Record<EntrantNoun, DictionaryKey>;
export const SEARCH_NONE_KEYS = {
  team: "paging.search.none",
  player: "paging.search.nonePlayer",
  pair: "paging.search.nonePair",
  entrant: "paging.search.noneEntrant",
} as const satisfies Record<EntrantNoun, DictionaryKey>;

// ---------------------------------------------------------------- honest ties (#286, #287)

/** The rows the engine marks as still tied after every step of the cascade (`tieUnbroken`, written together with a `tieBreak` that
 *  names the other rows of the class). The shape both `StandingsRow` and a stored `stage_completed` place fit. */
interface TieRow {
  entrantId: string;
  rank?: number;
  tieUnbroken?: boolean;
  tieBreak?: { with: readonly string[] };
}

/**
 * The shared place of every row that is STILL tied, by entrant id, WHILE ITS STAGE IS BEING PLAYED. The engine ranks every row
 * (`rank` is its position), so sixteen rows level on 1 point hold ranks 1 to 16 and a lot or the seed has only put them in a
 * line; until the stage is over the table says what is true instead: all sixteen are joint first, "=1", and the next row, whose
 * stored rank is 17, reads 17.
 *
 * Once the stage is COMPLETE (`stages.status = 'complete'`, the one fact the product has for it - `stageComplete`) nothing is
 * shared any more: the lots or the seeding put these rows in a line and the line is what went on (the champion, who qualified),
 * so the map is empty and every row prints its real place 1, 2, 3 (owner, 2026-12-16, amending spec D6). The tie popup still says
 * what set the order.
 *
 * A tie class is a row and the rows its `tieBreak.with` names. A name that is not in `rows` is not counted (a row taken out of
 * the list, a departed entrant), so a row left tied with nobody visible prints its own place. A row with no rank has no place to
 * share and is never in the map. A row shares a place only with the rows of its class whose ranks run on from its own with no gap
 * (the engine writes a class in consecutive ranks): an organiser's rank lock (`applyRankLocks`) moves a row to a rank of her own
 * choosing and leaves its tie note on it, and that row prints the rank it was pinned to, not the class's first place. The place
 * is the lowest rank of that unbroken run. Rows that are not tied are not in the map: absent means "prints its own rank".
 */
export function jointPlaces(rows: readonly TieRow[], stageComplete = false): Map<string, number> {
  const places = new Map<string, number>();
  if (stageComplete) return places;
  const rankOf = new Map<string, number>();
  for (const r of rows) if (r.rank !== undefined) rankOf.set(r.entrantId, r.rank);
  for (const r of rows) {
    if (r.tieUnbroken !== true || r.rank === undefined) continue;
    const classRanks = new Set<number>([r.rank]);
    for (const id of r.tieBreak?.with ?? []) {
      const mate = rankOf.get(id);
      if (id !== r.entrantId && mate !== undefined) classRanks.add(mate);
    }
    // the unbroken run of the class's ranks that holds this row's own
    let first = r.rank;
    while (classRanks.has(first - 1)) first -= 1;
    let last = r.rank;
    while (classRanks.has(last + 1)) last += 1;
    if (last > first) places.set(r.entrantId, first);
  }
  return places;
}

/** How many tied names a sentence lists before it counts the rest. */
export const TIE_NAMES_SHOWN = 3;

/**
 * The names a tie sentence lists and how many it leaves to a count: at most three names, then "and N more". A tie of 180 rows
 * named every one of them to every one of them.
 */
export function tieSummary(names: readonly string[]): { shown: string[]; others: number } {
  return { shown: names.slice(0, TIE_NAMES_SHOWN), others: Math.max(0, names.length - TIE_NAMES_SHOWN) };
}

// ---------------------------------------------------------------- who is listed where (#285, #288, #311)

/** Is this status one that has left the field (withdrawn, disqualified)? An unknown or absent status is not known to have left. */
export const hasLeft = (status: string | undefined): boolean =>
  status !== undefined && (DEPARTED_STATUS_KEYS as readonly string[]).includes(status);

/** A row made for an entrant who is in the field but holds no seat on the table yet: nothing played, nothing scored, no place. */
export function waitingRow(entrantId: string): StandingsRow {
  return { entrantId, played: 0, won: 0, drawn: 0, lost: 0, points: 0, metrics: {} };
}

const UNRANKED = Number.MAX_SAFE_INTEGER;

/**
 * The order a table is DRAWN in, from the stored rows (which it never changes).
 *
 *  - Best place first, by the engine's own rank (a row with none after the ranked ones).
 *  - A SWISS table (`swiss`): whoever has left (`departed`) is listed below every active player, and the places behind her close
 *    up - the same re-rank `departedRankedLast` gives a league's stored table, applied here to the view only, because a Swiss stored
 *    table keeps its own order (it is what the pairing reads). Her tie notes go with her and come off the rows she was tied with, so
 *    a joint place is counted among the players still in it. A league or group table keeps the stored order as it is: it is
 *    already written last-last where it is going to be.
 *  - `waiting` rows (a late player no round has seated yet) follow the last active player and come before the departed: they are
 *    in the field, on no place, and they neither join nor split a joint place, because nothing about them is tied to anyone.
 *
 * A level table (nothing counted) keeps the stored order: every place is a dash and there is nobody to put last.
 */
export function arrangeStandings(
  rows: readonly StandingsRow[],
  opts: { swiss: boolean; departed: (entrantId: string) => boolean; waiting?: readonly StandingsRow[] },
): StandingsRow[] {
  const sorted = rows
    .map((row, at) => ({ row, at }))
    .sort((a, b) => (a.row.rank ?? UNRANKED) - (b.row.rank ?? UNRANKED) || a.at - b.at)
    .map(({ row }) => row);
  const waiting = opts.waiting ?? [];
  if (!opts.swiss) return sorted;
  const level = sorted.length > 0 && sorted.every((r) => r.level === true);
  const ordered = level ? sorted : departedRankedLast(sorted, opts.departed);
  if (waiting.length === 0) return ordered;
  const firstGone = ordered.findIndex((r) => opts.departed(r.entrantId));
  return firstGone < 0 ? [...ordered, ...waiting] : [...ordered.slice(0, firstGone), ...waiting, ...ordered.slice(firstGone)];
}

/**
 * Where a cut line falls once the rows are drawn in another order than the stored one. The line is after a ROW, not at a position:
 * `cutIndex` counted that row's place in `stored`, and the row keeps the line wherever the arrangement moved it. Unchanged when
 * the row cannot be found (nothing moved it).
 */
export function cutIndexAfterArranging(cutIndex: number, stored: readonly { entrantId: string }[], drawn: readonly { entrantId: string }[]): number {
  const cutRow = stored[cutIndex - 1]?.entrantId;
  if (cutRow === undefined) return cutIndex;
  const at = drawn.findIndex((r) => r.entrantId === cutRow);
  return at < 0 ? cutIndex : at + 1;
}
